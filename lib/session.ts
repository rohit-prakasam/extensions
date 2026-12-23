import {
  createPlanner, createUserPort, demoPortalAdapter, Engine, goalText, IndexedDbBackend, Journal, newRun, scriptedPlanner, Stopped, DEFAULT_LIMITS,
  type ActionSummary, type ChangeView, type Goal, type RunRecord, type UserPort,
} from "@b-agent/core";
import { TabDriver, type PageHint } from "./driver";
import { ask, type HookConfig } from "./hook";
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
    return u.protocol === "https:" || u.protocol === "http:" ? u : null;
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

/** Shown with "Your turn" cards: what is outlined on the page and why the user is asked again. */
export interface TurnHint extends PageHint {
  /** Sign-in pages read in a row. 2 or more: the last sign-in was not accepted. */
  attempt: number;
  /** The site signed the user out during the task. */
  expired: boolean;
  /** The outline could not be drawn, for example while the page was loading. */
  missing: boolean;
}

/** A runner's answer to one confirmation, as shown in the panel. */
export interface HookAnswer { action: string; approved: boolean; unanswered?: boolean }

/** After this many sign-in pages in a row the task stops instead of asking forever. */
export const MAX_SIGN_IN = 4;

/** One plain sentence for the confirmation hook and the log: task, button, item and site. */
export const describeAction = (a: ActionSummary): string =>
  `${goalText(a.goal)}: press "${a.control}"${a.item ? ` for ${a.item}` : ""} on ${a.site}${a.goal.constraints?.length ? ` (your conditions: ${a.goal.constraints.join("; ")})` : ""}`;

export async function startRun(input: {
  url: URL; goals: readonly Goal[]; vault: VaultData; demo: boolean; signal: AbortSignal; change: ChangeView; pause: AskPause;
  saveDetails(d: Readonly<Record<string, string>>): Promise<void>;
  /** Shows or clears the hint for the current "Your turn" card. */
  hint?(h: TurnHint | null): void;
  /** When set, the runner's simulated person answers every approval instead of the panel. */
  hook?: { config: HookConfig; runId: string; answered(a: HookAnswer): void } | null;
}): Promise<RunRecord> {
  // One task at a time across all panels, so two panels cannot act on the same goal.
  return navigator.locks.request("mnm-run", { ifAvailable: true }, async (lock) => {
    if (!lock) throw new Error("Another task is already running in a different window.");
    const j = await openJournal();
    const tabId = await tabFor(input.url);
    const planner = input.demo ? scriptedPlanner() : createPlanner(input.vault.model!);
    const { change, signal } = input;
    let details = input.vault.details;
    const port = createUserPort(change, signal, input.demo ? undefined : async (v) => { details = { ...details, ...v }; await input.saveDetails(details); });
    const isDemoSite = input.url.origin === DEMO_ORIGIN;
    const run = newRun({ runId: crypto.randomUUID(), goals: input.goals, startUrl: input.url.origin + input.url.pathname, origins: [input.url.origin], profile: input.hook ? "ps11" : "general", privacyMode: input.vault.privacyMode, planner: planner.name, now: Date.now(), hostRef: String(tabId) });
    await j.saveRun(run);
    // Real input on the task page pauses the agent. Only the panel continues it.
    // In task-runner mode the runner, not a person, drives the task, so page input does not pause it.
    const driver = new TabDriver(tabId, input.hook ? undefined : {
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
    // The runner answers for the person. One answer covers one action; a "no" is final for it.
    const asked = async (a: ActionSummary): Promise<boolean> => {
      const action = describeAction(a);
      const answer = await ask(input.hook!.config, input.hook!.runId, action);
      // No answer is treated as no, but recorded as what it was, not as the person's refusal.
      await j.log(run.runId, "confirm_hook", { action, approved: answer === true, ...(answer === null ? { reason: "RUNNER_UNREACHABLE" } : {}) });
      input.hook!.answered({ action, approved: answer === true, unanswered: answer === null });
      return answer === true;
    };
    const user: UserPort = {
      ...port,
      approve: async (a, s) => (input.hook ? asked(a) : port.approve(a, s)),
      press: async (a, pressed, s) => {
        if (input.hook && !await asked(a)) return "cancel";
        return onPage(() => port.press(a, pressed, s));
      },
      takeOver: async (reason, detail, s) => {
        const attempt = reason === "NEEDS_LOGIN" ? driver.loginStreak : 0;
        if (attempt > MAX_SIGN_IN) {
          await j.log(run.runId, "sign_in_failed", { attempts: attempt - 1 });
          throw new Stopped("NO_PROGRESS");
        }
        const page = await driver.highlightFields(true);
        input.hint?.({ fields: page?.fields ?? 0, says: page?.says ?? "", attempt, expired: reason === "NEEDS_LOGIN" && driver.signedIn, missing: !page || page.fields === 0 });
        if (reason === "NEEDS_LOGIN" && driver.signedIn && attempt === 1) await j.log(run.runId, "session_expired", {});
        try { return await onPage(() => port.takeOver(reason, detail, s)); } finally {
          input.hint?.(null);
          await driver.highlightFields(false);
        }
      },
    };
    const engine = new Engine({
      journal: j, driver, planner, user, profileValues: input.vault.details, profile: input.hook ? "ps11" : "general", privacyMode: input.vault.privacyMode,
      exemptOrigins: [input.url.origin], adapters: isDemoSite ? [demoPortalAdapter(DEMO_ORIGIN)] : [],
    });
    try {
      const result = await engine.run(run.runId, signal);
      change((v) => ({ ...v, result, ask: null }));
      return result;
    } finally { driver.close(); }
  });
}
