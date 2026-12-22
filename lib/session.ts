import {
  createPlanner, demoPortalAdapter, Engine, IndexedDbBackend, Journal, newRun, scriptedPlanner, DEFAULT_LIMITS,
  type ActionSummary, type Goal, type RunRecord, type Status, type UserPort,
} from "@b-agent/core";
import { TabDriver } from "./driver";
import type { VaultData } from "./vault";

export const DEMO_ORIGIN = "http://127.0.0.1:4173";

export type Ask =
  | { kind: "approve"; action: ActionSummary; answer(ok: boolean): void }
  | { kind: "press"; action: ActionSummary; answer(r: "continue" | "cancel"): void }
  | { kind: "release"; site: string; names: readonly string[]; answer(ok: boolean): void }
  | { kind: "takeOver"; reason: Status; answer(ok: boolean): void };

export interface RunView {
  readonly status: Status;
  readonly reason: string;
  readonly steps: readonly string[];
  readonly notices: readonly string[];
  readonly ask: Ask | null;
  readonly result: RunRecord | null;
}

let journal: Promise<Journal> | null = null;
export const openJournal = (): Promise<Journal> => (journal ??= IndexedDbBackend.open().then(async (b) => { const j = new Journal(b); await j.purge(DEFAULT_LIMITS.historyMs); return j; }));

/** Accepts "example.com/page" and returns a full address, or null. */
export function toUrl(raw: string): URL | null {
  const s = raw.trim();
  if (!s) return null;
  try {
    const u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`);
    return u.protocol === "https:" || u.origin === DEMO_ORIGIN ? u : null;
  } catch { return null; }
}

/** Must be called from a click, because the browser shows its own permission prompt. */
export const requestAccess = (origins: string[]): Promise<boolean> =>
  browser.permissions.request({ origins: origins.map((o) => { const u = new URL(o); return `${u.protocol}//${u.hostname}/*`; }) });

async function tabFor(url: URL): Promise<number> {
  const [tab] = await browser.tabs.query({ active: true, lastFocusedWindow: true });
  if (tab?.id !== undefined && tab.url && new URL(tab.url).origin === url.origin) return tab.id;
  const created = await browser.tabs.create({ url: url.href });
  if (created.id === undefined) throw new Error("no tab");
  return created.id;
}

export async function startRun(input: { url: URL; goals: readonly Goal[]; vault: VaultData; demo: boolean; signal: AbortSignal; change(f: (v: RunView) => RunView): void }): Promise<void> {
  // One task at a time across all panels, so two panels cannot act on the same goal.
  await navigator.locks.request("aegis-run", { ifAvailable: true }, async (lock) => {
    if (!lock) throw new Error("Another task is already running in a different window.");
    const j = await openJournal();
    const tabId = await tabFor(input.url);
    const planner = input.demo ? scriptedPlanner() : createPlanner(input.vault.model!);
    const { change, signal } = input;
    const ask = <T>(make: (answer: (v: T) => void) => Ask): Promise<T> => new Promise<T>((ok, no) => {
      const stop = (): void => { change((v) => ({ ...v, ask: null })); no(new Error("stopped")); };
      if (signal.aborted) { stop(); return; }
      signal.addEventListener("abort", stop, { once: true });
      let done = false;
      const answer = (v: T): void => { if (done || signal.aborted) return; done = true; signal.removeEventListener("abort", stop); change((x) => ({ ...x, ask: null })); ok(v); };
      change((v) => ({ ...v, ask: make(answer) }));
    });
    const user: UserPort = {
      status: (status, reason) => change((v) => ({ ...v, status, reason, steps: v.status === status ? v.steps : [...v.steps, status] })),
      approve: (action) => ask<boolean>((answer) => ({ kind: "approve", action, answer })),
      press: (action, pressed) => ask<"continue" | "cancel">((answer) => { void pressed.then(() => answer("continue"), () => undefined); return { kind: "press", action, answer }; }),
      release: (site, names) => ask<boolean>((answer) => ({ kind: "release", site, names, answer })),
      takeOver: (reason) => ask<boolean>((answer) => ({ kind: "takeOver", reason, answer })),
      notices: (t) => change((v) => ({ ...v, notices: [...new Set([...v.notices, ...t])].slice(0, 20) })),
    };
    const isDemoSite = input.url.origin === DEMO_ORIGIN;
    const run = newRun({ runId: crypto.randomUUID(), goals: input.goals, startUrl: input.url.origin + input.url.pathname, origins: [input.url.origin], profile: "general", privacyMode: input.vault.privacyMode, planner: planner.name, now: Date.now(), hostRef: String(tabId) });
    await j.saveRun(run);
    const engine = new Engine({
      journal: j, driver: new TabDriver(tabId), planner, user, profileValues: input.vault.details, profile: "general", privacyMode: input.vault.privacyMode,
      exemptOrigins: isDemoSite ? [DEMO_ORIGIN] : [], adapters: isDemoSite ? [demoPortalAdapter(DEMO_ORIGIN)] : [],
    });
    const result = await engine.run(run.runId, signal);
    change((v) => ({ ...v, result, ask: null }));
  });
}
