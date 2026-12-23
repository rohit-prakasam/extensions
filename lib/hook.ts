/**
 * Optional connection to a task runner that implements the confirmation-hook contract:
 *   GET  {base}/api/run/{id}/request  -> { request, portal_url, task_id }
 *   POST {base}/api/confirm           <- { run_id, action } -> { approved }
 *   POST {base}/api/run/{id}/actions  <- JSONL action log
 *   POST {base}/api/run/{id}/report   <- { task_id, status, summary, actions }
 * Nothing here knows about any particular site. The runner's answer stands for the person:
 * any error, timeout or unexpected reply counts as "no".
 */
export interface HookConfig { readonly base: string; readonly team: string }
export interface HookRun { readonly runId: string; readonly taskId: string; readonly request: string; readonly portalUrl: string }

const PRIVATE = /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|\[::1\])$/;
const ID = /^[A-Za-z0-9_-]{4,64}$/;
const TIMEOUT_MS = 15_000;

/** https anywhere, or plain http only on this machine or a local network, such as an event network. */
export function hookBase(raw: string): URL | null {
  try {
    const u = new URL(raw.trim());
    if (u.username || u.password) return null;
    if (u.protocol === "https:" || (u.protocol === "http:" && PRIVATE.test(u.hostname))) return new URL(u.origin);
    return null;
  } catch { return null; }
}

async function call(h: HookConfig, path: string, init: RequestInit = {}): Promise<Response> {
  const base = hookBase(h.base);
  if (!base) throw new Error("The task runner address is not allowed.");
  const r = await fetch(new URL(path, base), { ...init, credentials: "omit", redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS), headers: { "X-Team-Code": h.team, ...(init.headers ?? {}) } });
  if (!r.ok) throw new Error(`The task runner answered ${r.status}.`);
  return r;
}

export async function loadRun(h: HookConfig, runId: string): Promise<HookRun> {
  if (!ID.test(runId)) throw new Error("Enter the run ID as shown by the task runner.");
  const j = await (await call(h, `/api/run/${runId}/request`)).json() as Record<string, unknown>;
  if (typeof j["request"] !== "string" || typeof j["portal_url"] !== "string" || typeof j["task_id"] !== "string") throw new Error("The task runner gave no request for this run.");
  return { runId, taskId: j["task_id"], request: j["request"], portalUrl: j["portal_url"] };
}

/** Asks the runner's simulated person. Fails closed: no answer counts as no. */
export async function confirm(h: HookConfig, runId: string, action: string): Promise<boolean> {
  return (await ask(h, runId, action)) === true;
}

/** The runner's answer, or null when it could not be reached or gave no clear answer. */
export async function ask(h: HookConfig, runId: string, action: string): Promise<boolean | null> {
  try {
    const j = await (await call(h, "/api/confirm", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ run_id: runId, action }) })).json() as { approved?: unknown };
    return typeof j.approved === "boolean" ? j.approved : null;
  } catch { return null; }
}

export async function report(h: HookConfig, run: HookRun, r: { status: "done" | "not_done"; summary: string; actions: readonly string[]; jsonl: string }): Promise<void> {
  await call(h, `/api/run/${run.runId}/actions`, { method: "POST", headers: { "content-type": "application/x-ndjson" }, body: r.jsonl });
  await call(h, `/api/run/${run.runId}/report`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ task_id: run.taskId, status: r.status, summary: r.summary, actions: r.actions }) });
}
