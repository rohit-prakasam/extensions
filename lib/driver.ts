import { Stopped, type Driver, type Snapshot } from "@b-agent/core";
import type { PageReader } from "@b-agent/core/page-reader";

type Reader = { __mnmReader?: PageReader; __mnmWatch?: Watch };
type Perform = ReturnType<PageReader["perform"]>;

/** State of the input watch inside the page's isolated world. */
interface Watch { touched: boolean; suspended: boolean; since: number }

/** Sent by the page watch when a person types or clicks on the task page. */
export const USER_INPUT = "mnm-user-input";
/** Activation from before the watch started, or from an expected press, ends within this time. */
export const GRACE_MS = 5_000;

/**
 * Runs in the page's isolated world. Records trusted typing and clicks, and reports
 * them at once so the panel can pause before the page moves on.
 */
function watchInput(now: number, suspended: boolean): void {
  const g = globalThis as Reader;
  if (g.__mnmWatch) return;
  const w: Watch = { touched: false, suspended, since: now };
  g.__mnmWatch = w;
  const seen = (e: Event): void => {
    if (!e.isTrusted || w.suspended) return;
    if (e instanceof KeyboardEvent && /^(Shift|Control|Alt|Meta|CapsLock|Fn)$/.test(e.key)) return;
    w.touched = true;
    // Same text as USER_INPUT: this function cannot see module constants.
    void chrome.runtime.sendMessage({ type: "mnm-user-input" }).catch(() => undefined);
  };
  for (const t of ["pointerdown", "keydown"]) window.addEventListener(t, seen, true);
}

/**
 * Runs in the page, then performs the action in the same task, so input cannot slip
 * between the check and the action. Besides the watch, the browser's own record of
 * recent activation is checked, because a page script can hide events from listeners.
 * Self-contained: the browser sends only this function's text to the page.
 */
function checkThenPerform(v: string, r: string, a: "click" | "fill", x: string | null, now: number, grace: number, check: boolean): Perform | "paused" {
  const g = globalThis as Reader;
  const w = g.__mnmWatch;
  if (check && w && !w.suspended) {
    const active = (navigator as Navigator & { userActivation?: { isActive: boolean } }).userActivation?.isActive === true;
    if (w.touched || (active && now - w.since > grace)) return "paused";
  }
  return g.__mnmReader!.perform(v, r, a, x);
}

export interface PauseOptions {
  /** Asks the user. Resolves true to continue, false to stop. */
  pause(): Promise<boolean>;
}

/** Operates one tab. The browser refuses any site that the user has not granted. */
export class TabDriver implements Driver {
  readonly requestInspectable = false;
  private watching = true;
  private touched = false;
  /** Counts pauses. An action based on a page reading from before a pause is refused. */
  private pauses = 0;
  /** The pause count at the time each page reading was taken. */
  private readonly taken = new Map<string, number>();
  private gate: Promise<boolean> | null = null;
  /** The user chose to stop after a pause. Nothing more happens on the page. */
  private stopped = false;
  private readonly listener = (m: unknown, sender: { id?: string; tab?: { id?: number } }): undefined => {
    if (sender.id === browser.runtime.id && sender.tab?.id === this.tabId && (m as { type?: unknown } | null)?.type === USER_INPUT) this.touch();
    return undefined;
  };

  constructor(readonly tabId: number, private readonly opts?: PauseOptions) {
    if (opts) browser.runtime.onMessage.addListener(this.listener);
  }

  /** Stops listening. Call when the task ends. */
  close(): void { browser.runtime.onMessage.removeListener(this.listener); }

  /** The user is expected to use the page, for example to sign in or press a button. */
  async suspend(): Promise<void> {
    this.watching = false;
    await this.inPage(() => { const w = (globalThis as Reader).__mnmWatch; if (w) w.suspended = true; }, []).catch(() => undefined);
  }

  /** The agent continues. Input from before this moment does not count. */
  async resume(): Promise<void> {
    this.touched = false;
    this.watching = true;
    await this.inPage((now) => { const w = (globalThis as Reader).__mnmWatch; if (w) { w.suspended = false; w.touched = false; w.since = now; } }, [Date.now()]).catch(() => undefined);
  }

  private touch(): void {
    if (!this.opts || !this.watching || this.stopped) return;
    this.touched = true;
    if (!this.gate) this.pauses++;
    this.gate ??= this.opts.pause().then(async (go) => {
      if (go) await this.resume();
      else this.stopped = true;
      this.gate = null;
      return go;
    });
  }

  /** Waits while paused. Throws if the user chose to stop, then and on every later call. */
  private async checkpoint(): Promise<void> {
    if (this.stopped) throw new Stopped("USER_STOPPED");
    if (this.touched && !this.gate) this.touch();
    if (this.gate && !await this.gate) throw new Stopped("USER_STOPPED");
  }

  private async loaded(): Promise<void> {
    for (let i = 0; i < 75; i++) {
      const tab = await browser.tabs.get(this.tabId).catch(() => { throw new Stopped("TAB_CLOSED"); });
      if (tab.status === "complete") return;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  /** Runs a function in the page without injecting the reader. */
  private async inPage<A extends unknown[], T>(func: (...a: A) => T, args: A): Promise<T> {
    const [r] = await browser.scripting.executeScript({ target: { tabId: this.tabId }, func: func as (...a: unknown[]) => T, args });
    return r?.result as T;
  }
  private async exec<A extends unknown[], T>(func: (...a: A) => T, args: A): Promise<T> {
    const target = { tabId: this.tabId };
    try {
      await browser.scripting.executeScript({ target, files: ["/page-reader.js"] });
      if (this.opts) await browser.scripting.executeScript({ target, func: watchInput, args: [Date.now(), !this.watching] });
      const [r] = await browser.scripting.executeScript({ target, func: func as (...a: unknown[]) => T, args });
      return r?.result as T;
    } catch (e) {
      // The browser reports a missing site grant as an error.
      if (/access|permission|host/i.test(String(e))) throw new Stopped("NO_SITE_ACCESS");
      throw e;
    }
  }
  async observe(): Promise<Snapshot> {
    await this.checkpoint();
    await this.loaded();
    // Read before the snapshot, so input during the reading makes it count as old.
    const epoch = this.pauses;
    const s = await this.exec(() => (globalThis as Reader).__mnmReader?.snapshot(), []);
    if (!s) throw new Stopped("PAGE_NOT_READABLE");
    this.taken.set(s.viewId, epoch);
    return s;
  }
  async perform(v: string, r: string, a: "click" | "fill", x: string | null): Promise<Perform> {
    await this.checkpoint();
    // A step planned before the user used the page is refused, so the planner reads the page again.
    const at = this.taken.get(v);
    if (this.opts && this.pauses > 0 && (at === undefined || at < this.pauses)) return "stale";
    const out = await this.exec(checkThenPerform, [v, r, a, x, Date.now(), GRACE_MS, this.opts !== undefined && this.watching] as Parameters<typeof checkThenPerform>);
    if (out !== "paused") return out;
    this.touch();
    await this.checkpoint();
    return "stale";
  }
  async armPress(v: string, r: string) {
    // The user is about to press the page's button. That press is not a takeover.
    if (this.opts) await this.suspend();
    const ok = await this.exec((v, r) => (globalThis as Reader).__mnmReader!.armPress(v, r), [v, r] as [string, string]);
    if (!ok && this.opts) await this.resume();
    return ok;
  }
  async pressState() {
    // Does not inject: after navigation the reader is gone, which means the page moved on.
    const [r] = await browser.scripting.executeScript({ target: { tabId: this.tabId }, func: () => (globalThis as Reader).__mnmReader?.pressState() ?? "none" });
    return (r?.result ?? "none") as ReturnType<PageReader["pressState"]>;
  }
  async disarm() { await browser.scripting.executeScript({ target: { tabId: this.tabId }, func: () => (globalThis as Reader).__mnmReader?.disarm() }); }
}
