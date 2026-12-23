import {
  createPlanner, createUserPort, demoPortalAdapter, Engine, IndexedDbBackend, Journal, newRun, scriptedPlanner, DEFAULT_LIMITS,
  type ChangeView, type Goal, type UserPort,
} from "@b-agent/core";
import { TabDriver } from "./driver";
import type { VaultData } from "./vault";

export const DEMO_ORIGIN = "http://127.0.0.1:4173";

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

/**
 * Asks the user how to go on after they used the task page.
 * Resolves true to continue and false to stop. Stopping the task also resolves false.
 */
export type AskPause = (signal: AbortSignal) => Promise<boolean>;

export async function startRun(input: { url: URL; goals: readonly Goal[]; vault: VaultData; demo: boolean; signal: AbortSignal; change: ChangeView; pause: AskPause; saveDetails(d: Readonly<Record<string, string>>): Promise<void> }): Promise<void> {
  // One task at a time across all panels, so two panels cannot act on the same goal.
  await navigator.locks.request("mnm-run", { ifAvailable: true }, async (lock) => {
    if (!lock) throw new Error("Another task is already running in a different window.");
    const j = await openJournal();
    const tabId = await tabFor(input.url);
    const planner = input.demo ? scriptedPlanner() : createPlanner(input.vault.model!);
    const { change, signal } = input;
    let details = input.vault.details;
    const port = createUserPort(change, signal, input.demo ? undefined : async (v) => { details = { ...details, ...v }; await input.saveDetails(details); });
    const isDemoSite = input.url.origin === DEMO_ORIGIN;
    const run = newRun({ runId: crypto.randomUUID(), goals: input.goals, startUrl: input.url.origin + input.url.pathname, origins: [input.url.origin], profile: "general", privacyMode: input.vault.privacyMode, planner: planner.name, now: Date.now(), hostRef: String(tabId) });
    await j.saveRun(run);
    // Real input on the task page pauses the agent. Only the panel continues it.
    const driver = new TabDriver(tabId, {
      pause: async () => {
        await j.log(run.runId, "user_took_over", { reason: "USER_INPUT" });
        const go = await input.pause(signal);
        if (go) await j.log(run.runId, "resume", { by: "user" });
        return go;
      },
    });
    // While the user is asked to use the page, their input is expected and does not pause.
    const onPage = async <T>(ask: () => Promise<T>): Promise<T> => {
      await driver.suspend();
      try { return await ask(); } finally { await driver.resume(); }
    };
    const user: UserPort = {
      ...port,
      press: (a, pressed, s) => onPage(() => port.press(a, pressed, s)),
      takeOver: (reason, detail, s) => onPage(() => port.takeOver(reason, detail, s)),
    };
    const engine = new Engine({
      journal: j, driver, planner, user, profileValues: input.vault.details, profile: "general", privacyMode: input.vault.privacyMode,
      exemptOrigins: isDemoSite ? [DEMO_ORIGIN] : [], adapters: isDemoSite ? [demoPortalAdapter(DEMO_ORIGIN)] : [],
    });
    try {
      const result = await engine.run(run.runId, signal);
      change((v) => ({ ...v, result, ask: null }));
    } finally { driver.close(); }
  });
}
