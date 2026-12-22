import { Stopped, type Driver, type Snapshot } from "@b-agent/core";
import type { PageReader } from "@b-agent/core/page-reader";

type Reader = { __aegisReader?: PageReader };

/** Operates one tab. The browser refuses any site that the user has not granted. */
export class TabDriver implements Driver {
  readonly requestInspectable = false;
  constructor(readonly tabId: number) {}

  private async loaded(): Promise<void> {
    for (let i = 0; i < 75; i++) {
      const tab = await browser.tabs.get(this.tabId).catch(() => { throw new Stopped("TAB_CLOSED"); });
      if (tab.status === "complete") return;
      await new Promise((r) => setTimeout(r, 200));
    }
  }
  private async exec<A extends unknown[], T>(func: (...a: A) => T, args: A): Promise<T> {
    const target = { tabId: this.tabId };
    try {
      await browser.scripting.executeScript({ target, files: ["/page-reader.js"] });
      const [r] = await browser.scripting.executeScript({ target, func: func as (...a: unknown[]) => T, args });
      return r?.result as T;
    } catch (e) {
      // The browser reports a missing site grant as an error.
      if (/access|permission|host/i.test(String(e))) throw new Stopped("NO_SITE_ACCESS");
      throw e;
    }
  }
  async observe(): Promise<Snapshot> {
    await this.loaded();
    const s = await this.exec(() => (globalThis as Reader).__aegisReader?.snapshot(), []);
    if (!s) throw new Stopped("PAGE_NOT_READABLE");
    return s;
  }
  perform(v: string, r: string, a: "click" | "fill", x: string | null) {
    return this.exec((v, r, a, x) => (globalThis as Reader).__aegisReader!.perform(v, r, a, x), [v, r, a, x] as [string, string, "click" | "fill", string | null]);
  }
  armPress(v: string, r: string) { return this.exec((v, r) => (globalThis as Reader).__aegisReader!.armPress(v, r), [v, r] as [string, string]); }
  async pressState() {
    // Does not inject: after navigation the reader is gone, which means the page moved on.
    const [r] = await browser.scripting.executeScript({ target: { tabId: this.tabId }, func: () => (globalThis as Reader).__aegisReader?.pressState() ?? "none" });
    return (r?.result ?? "none") as ReturnType<PageReader["pressState"]>;
  }
  async disarm() { await browser.scripting.executeScript({ target: { tabId: this.tabId }, func: () => (globalThis as Reader).__aegisReader?.disarm() }); }
}
