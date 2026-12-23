import { understandRequest, type ParsedRequest, learnedFields, toJsonl, type Catalog, type DetailsRequest, goalText, mask, ModelError, nameText, NEW_VIEW, parseRequest, providerBase, reasonText, STATUS_TEXT, testModel, DEFAULT_MODELS, type ActionSummary, type Goal, type ModelConfig, type OperationRecord, type ProviderId, type RunRecord, type RunView } from "@b-agent/core";
import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { DEMO_ORIGIN, openJournal, requestAccess, startRun, toUrl, type HookAnswer, type TurnHint } from "../../lib/session";
import { hookBase, loadRun, report, type HookRun } from "../../lib/hook";
import { EMPTY, extensionStore, Vault, WrongPassphrase, type VaultData } from "../../lib/vault";

type Screen = "chat" | "model" | "details" | "history";
const IDLE_MS = 15 * 60_000;

export function App() {
  const [hasVault, setHasVault] = useState<boolean | null>(null);
  const [vault, setVault] = useState<Vault | null>(null);
  const [demo, setDemo] = useState(false);
  const [data, setData] = useState<VaultData>(EMPTY);
  const [screen, setScreen] = useState<Screen>("chat");
  const [view, setView] = useState<RunView | null>(null);
  const abort = useRef<AbortController | null>(null);
  const busy = view !== null && view.result === null;

  useEffect(() => { void extensionStore.get().then((v) => setHasVault(v !== undefined)); }, []);
  // Lock after 15 idle minutes. A running task counts as use.
  useEffect(() => {
    if (!vault || busy) return;
    let timer = 0;
    const lock = (): void => { setVault(null); setData(EMPTY); setView(null); setScreen("chat"); };
    const reset = (): void => { clearTimeout(timer); timer = window.setTimeout(lock, IDLE_MS); };
    reset();
    window.addEventListener("pointerdown", reset); window.addEventListener("keydown", reset);
    return () => { clearTimeout(timer); window.removeEventListener("pointerdown", reset); window.removeEventListener("keydown", reset); };
  }, [vault, busy]);

  const opened = (v: Vault): void => { setVault(v); setData(v.data); setHasVault(true); if (!v.data.model) setScreen("model"); };
  const save = async (d: VaultData): Promise<void> => { await vault?.save(d); setData(d); };

  if (hasVault === null) return null;
  const ready = vault !== null || demo;
  return (
    <div className="app">
      <header>
        <span className={busy ? "pill on" : "pill"} aria-hidden="true"><i /><i /></span>
        <h1>M&amp;M</h1>
        {busy && <button onClick={() => abort.current?.abort()}>Stop</button>}
        {ready && !busy && <nav className="row">
          {screen !== "chat" ? <Icon label="Back to chat" d="M15 5l-7 7 7 7" onClick={() => setScreen("chat")} /> : <>
            {!demo && <Icon label="Saved details" d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6z" onClick={() => setScreen("details")} />}
            <Icon label="History" d="M4 12a8 8 0 1 0 3-6M4 4v4h4M12 8v4l3 2" onClick={() => setScreen("history")} />
            {!demo && <Icon label="Model settings" d="M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4" onClick={() => setScreen("model")} />}
          </>}
        </nav>}
      </header>
      {!ready ? <Gate hasVault={hasVault} onOpen={opened} onDemo={() => setDemo(true)} onForget={async () => { await extensionStore.clear(); setHasVault(false); }} />
        : screen === "model" ? <ModelScreen data={data} save={save} done={() => setScreen("chat")} />
        : screen === "details" ? <Details data={data} save={save} />
        : screen === "history" ? <History />
        : <Chat save={save} data={data} demo={demo} view={view} setView={setView} abort={abort} busy={busy} />}
    </div>
  );
}

function Icon({ label, d, onClick }: { label: string; d: string; onClick(): void }) {
  return <button className="icon" aria-label={label} title={label} onClick={onClick}><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={d} /></svg></button>;
}

/** Form with one busy state and one error line. */
function SafeForm({ children, onSubmit, label }: { children: ReactNode; onSubmit(f: FormData): Promise<void>; label: string }) {
  const [err, setErr] = useState("");
  const [wait, setWait] = useState(false);
  const go = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    setErr(""); setWait(true);
    try { await onSubmit(new FormData(e.currentTarget)); } catch (x) { setErr(x instanceof Error ? x.message : "Something went wrong."); } finally { setWait(false); }
  };
  return <form onSubmit={(e) => void go(e)}>{children}{err && <p className="err" role="alert">{err}</p>}<div><button className="primary" disabled={wait}>{wait ? "Please wait…" : label}</button></div></form>;
}

function Gate({ hasVault, onOpen, onDemo, onForget }: { hasVault: boolean; onOpen(v: Vault): void; onDemo(): void; onForget(): Promise<void> }) {
  const [sure, setSure] = useState(false);
  return <main>
    <h2>{hasVault ? "Unlock" : "Create a passphrase"}</h2>
    {!hasVault && <p className="dim">It encrypts your model key and saved details on this device. It cannot be recovered. For adults only.</p>}
    <SafeForm key={String(hasVault)} label={hasVault ? "Unlock" : "Create"} onSubmit={async (f) => {
      const pass = String(f.get("pass"));
      if (hasVault) { try { onOpen(await Vault.unlock(extensionStore, pass)); } catch (e) { throw e instanceof WrongPassphrase ? new Error("Wrong passphrase.") : e; } return; }
      if (pass.length < 10) throw new Error("Use at least 10 characters.");
      if (pass !== f.get("again")) throw new Error("The passphrases do not match.");
      onOpen(await Vault.create(extensionStore, pass));
    }}>
      <label>Passphrase<input name="pass" type="password" autoFocus required autoComplete={hasVault ? "current-password" : "new-password"} /></label>
      {!hasVault && <label>Repeat passphrase<input name="again" type="password" required autoComplete="new-password" /></label>}
    </SafeForm>
    {!hasVault && <button className="link" onClick={onDemo}>Try the demo without a model key</button>}
    {hasVault && (sure
      ? <div className="card warn"><p>This permanently deletes your saved model key and details. It cannot be undone.</p><div className="row"><button onClick={() => void onForget()}>Delete and start again</button><button onClick={() => setSure(false)}>Keep</button></div></div>
      : <button className="link" onClick={() => setSure(true)}>Forgot passphrase</button>)}
  </main>;
}

const PROVIDERS: Record<ProviderId, string> = { anthropic: "Anthropic", openai: "OpenAI", gemini: "Google Gemini", groq: "Groq", compatible: "OpenAI-compatible address" };
const MODEL_ERRORS: Record<string, string> = { AUTH: "MODEL_AUTH", RATE_LIMIT: "MODEL_RATE_LIMIT", NETWORK: "MODEL_NETWORK", TIMEOUT: "MODEL_TIMEOUT", REJECTED: "MODEL_REJECTED", UNAVAILABLE: "MODEL_UNAVAILABLE" };

function ModelScreen({ data, save, done }: { data: VaultData; save(d: VaultData): Promise<void>; done(): void }) {
  const [provider, setProvider] = useState<ProviderId>(data.model?.provider ?? "anthropic");
  const saved = data.model?.provider === provider ? data.model : null;
  return <main>
    <h2>Model</h2>
    <p className="dim">Requests go from this browser straight to the provider you choose, using your key. Your provider may charge you.</p>
    <SafeForm key={provider} label="Test and save" onSubmit={async (f) => {
      const text = (k: string): string => String(f.get(k) ?? "").trim();
      const model: ModelConfig = { provider, model: text("model"), apiKey: text("key") || (saved?.apiKey ?? ""), ...(provider === "compatible" ? { baseUrl: text("base") } : {}) };
      let origin: string;
      try { origin = new URL(providerBase(model)).origin; } catch { throw new Error("Use a public https address, or http://localhost for a local model."); }
      if (!await requestAccess([origin])) throw new Error("Allow access to the model provider to continue.");
      try { await testModel(model); } catch (e) {
        const local = provider === "compatible" && /^http:\/\/(localhost|127\.0\.0\.1|\[::1\])(:|\/|$)/.test(model.baseUrl ?? "");
        // Local servers such as Ollama refuse browser extensions unless allowed, and report it like a bad key.
        if (local && e instanceof ModelError && e.code === "AUTH") throw new Error("The local model server refused this extension. For Ollama, set OLLAMA_ORIGINS=chrome-extension://* (or moz-extension://* in Firefox), restart Ollama and test again.");
        throw new Error(e instanceof ModelError ? reasonText(MODEL_ERRORS[e.code] ?? "MODEL_BAD_OUTPUT") : "The test failed.");
      }
      await save({ ...data, model, privacyMode: f.get("text") ? "standard" : "strict" });
      done();
    }}>
      <label>Provider<select value={provider} onChange={(e) => setProvider(e.target.value as ProviderId)}>{Object.entries(PROVIDERS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></label>
      {provider === "compatible" && <label>Address<input name="base" type="url" required defaultValue={saved?.baseUrl} placeholder="https://example.com/v1" /></label>}
      <label>Model name<input name="model" required defaultValue={saved?.model ?? DEFAULT_MODELS[provider]} spellCheck={false} /></label>
      <label>API key<input name="key" type="password" autoComplete="off" required={!saved && provider !== "compatible"} placeholder={saved ? "Saved. Leave empty to keep it." : ""} /></label>
      <label className="row"><input name="text" type="checkbox" style={{ width: "auto" }} defaultChecked={data.privacyMode === "standard"} />Also send page text, with private data removed</label>
    </SafeForm>
    <h2>Task runner (optional)</h2>
    <p className="dim">For practice and evaluation runs only. The runner then answers every “Approve this action?” for you, and receives the report and action log when a task ends. Leave it empty for normal use.</p>
    <SafeForm key={data.hook?.base ?? "none"} label="Save task runner" onSubmit={async (f) => {
      const base = hookBase(String(f.get("hbase") ?? ""));
      const team = String(f.get("hteam") ?? "").trim() || (data.hook?.team ?? "");
      if (!base) throw new Error("Use an https address, or http only on this computer or a local network.");
      if (!team) throw new Error("Enter the team code.");
      if (!await requestAccess([base.origin])) throw new Error("Allow access to the task runner to continue.");
      await save({ ...data, hook: { base: base.origin, team } });
    }}>
      <label>Runner address<input name="hbase" type="url" required defaultValue={data.hook?.base} placeholder="http://192.168.1.10:8000" spellCheck={false} /></label>
      <label>Team code<input name="hteam" type="password" autoComplete="off" required={!data.hook} placeholder={data.hook ? "Saved. Leave empty to keep it." : ""} /></label>
    </SafeForm>
    {data.hook && <button className="link" onClick={() => void save({ ...data, hook: null })}>Remove task runner</button>}
  </main>;
}

function Details({ data, save }: { data: VaultData; save(d: VaultData): Promise<void> }) {
  const [shown, setShown] = useState<string | null>(null);
  const names = Object.keys(data.details);
  return <main>
    <h2>Saved details</h2>
    <p className="dim">Hidden from AI. The website receives the real value only after you allow it.</p>
    {names.map((k) => <div className="card" key={k}><div className="row" style={{ justifyContent: "space-between" }}>
      <span><span className="dim">{nameText(k)}</span><br />{shown === k ? data.details[k] : mask(data.details[k] ?? "")}</span>
      <span className="row"><button onClick={() => setShown(shown === k ? null : k)}>{shown === k ? "Hide" : "Show"}</button>
        <button aria-label={`Delete ${nameText(k)}`} onClick={() => { const { [k]: _gone, ...rest } = data.details; void save({ ...data, details: rest }); }}>Delete</button></span></div></div>)}
    <SafeForm key={names.length} label="Add" onSubmit={async (f) => {
      const words = String(f.get("name")).trim().toLowerCase().replace(/[^a-z0-9 ]/g, "").split(/\s+/).filter(Boolean);
      const key = words.map((w, i) => (i ? w.charAt(0).toUpperCase() + w.slice(1) : w)).join("");
      if (!/^[a-z][a-zA-Z0-9]{0,39}$/.test(key)) throw new Error("Use a short name in English letters, such as Full name.");
      if (/password|passcode|\botp\b|\bpin\b|cvv|card/i.test(words.join(" ")) && !/pin ?code/i.test(words.join(" "))) throw new Error("Passwords, codes and card numbers cannot be saved here.");
      await save({ ...data, details: { ...data.details, [key]: String(f.get("value")).trim() } });
    }}>
      <label>Name<input name="name" required placeholder="Full name" list="names" /></label>
      <datalist id="names">{["Full name", "Email", "Phone", "Address", "City", "Pin code"].map((n) => <option key={n} value={n} />)}</datalist>
      <label>Value<input name="value" required autoComplete="off" /></label>
    </SafeForm>
  </main>;
}

function History() {
  const [learned, setLearned] = useState<Catalog[]>([]);
  const [items, setItems] = useState<{ run: RunRecord; open: OperationRecord[] }[] | null>(null);
  const load = useCallback(async () => {
    const j = await openJournal();
    setLearned(await j.knowledge.list());
    setItems(await Promise.all((await j.listRuns()).map(async (run) => ({ run, open: await j.unresolved({ runId: run.runId }) }))));
  }, []);
  useEffect(() => { void load(); }, [load]);
  const resolve = async (op: OperationRecord, happened: boolean): Promise<void> => {
    const j = await openJournal();
    await j.transition(op.operationId, happened ? "VERIFIED" : "NOT_APPLIED");
    const run = await j.getRun(op.runId);
    if (run) await j.updateRun(op.runId, { status: happened ? "DONE" : "NOT_DONE", outcomes: { ...run.outcomes, [op.goalId]: { status: happened ? "DONE" : "NOT_DONE", reason: happened ? "APPLIED" : "NOT_APPLIED", evidence: ["Confirmed by you"] } } });
    await load();
  };
  const download = async (run: RunRecord): Promise<void> => {
    const url = URL.createObjectURL(new Blob([toJsonl(run, await (await openJournal()).events(run.runId))], { type: "application/x-ndjson" }));
    const a = Object.assign(document.createElement("a"), { href: url, download: `action-log-${run.runId.slice(0, 8)}.jsonl` });
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
  };
  return <main>
    <h2>History</h2>
    {items?.length === 0 && <p className="dim">No tasks yet. Tasks are kept on this device for 30 days.</p>}
    {items?.map(({ run, open }) => <div className={open.length ? "card warn" : "card"} key={run.runId}>
      <p><strong>{run.goals.map(goalText).join(", ")}</strong><br /><span className="dim">{new URL(run.startUrl).host} · {new Date(run.createdAt).toLocaleString()}</span></p>
      <p>{STATUS_TEXT[run.status]}</p>
      {open.map((op) => <div key={op.operationId}><p>Check the site. Did “{goalText(op)}” happen?</p><div className="row"><button onClick={() => void resolve(op, true)}>Yes, it did</button><button onClick={() => void resolve(op, false)}>No, it did not</button></div></div>)}
      <div className="row"><button onClick={() => void download(run)}>Action log</button>
        {open.length === 0 && <button onClick={() => void openJournal().then((j) => j.deleteRun(run.runId)).then(load)}>Delete</button>}</div>
    </div>)}
    <h2>Learned forms</h2>
    <p className="dim">Page order and field names from finished tasks. Your answers are not part of this.</p>
    {learned.map((c) => <details className="card" key={c.id}><summary>{goalText({ operation: c.operation, resource: c.topic })} · {new URL(c.origin).host}</summary>
      <ol>{c.workflow.map((p) => <li key={p.page}>{p.title}{c.form.filter((f) => f.page === p.page).map((f) => <span className="dim" key={f.page}>: {f.fields.map((x) => x.label).join(", ")}</span>)}</li>)}</ol>
      <p className="dim">{learnedFields(c).length} fields · used {c.runs} {c.runs === 1 ? "time" : "times"} · version {c.version}</p>
      <button onClick={() => void openJournal().then((j) => j.knowledge.remove(c.id)).then(load)}>Forget</button></details>)}
  </main>;
}

function Chat({ save, data, demo, view, setView, abort, busy }: { save(d: VaultData): Promise<void>; data: VaultData; demo: boolean; view: RunView | null; setView: React.Dispatch<React.SetStateAction<RunView | null>>; abort: React.RefObject<AbortController | null>; busy: boolean }) {
  const [site, setSite] = useState(demo ? `${DEMO_ORIGIN}/courses` : "");
  const [text, setText] = useState("");
  const [plan, setPlan] = useState<{ text: string; goals: readonly Goal[]; questions: readonly string[]; secrets: number } | null>(null);
  const [err, setErr] = useState("");
  /** Set while the agent waits after the user used the task page. */
  const [paused, setPaused] = useState<((go: boolean) => void) | null>(null);
  /** What is outlined on the page while it is the user's turn. */
  const [hint, setHint] = useState<TurnHint | null>(null);
  /** The model is reading a request that the rules did not fully understand. */
  const [reading, setReading] = useState(false);
  /** Task-runner mode: the loaded run, the runner's answers, and whether the report was sent. */
  const [runId, setRunId] = useState("");
  const [hookRun, setHookRun] = useState<HookRun | null>(null);
  const [answers, setAnswers] = useState<HookAnswer[]>([]);
  const [sent, setSent] = useState("");
  const end = useRef<HTMLDivElement>(null);
  const model = demo ? "Demo, no AI" : data.model ? `${PROVIDERS[data.model.provider]} · ${data.model.model}` : "No model";

  useEffect(() => {
    if (demo) return;
    const syncSite = (): void => {
      // Once a plan is shown the site is fixed, so switching tabs cannot change the target.
      if (busy || plan || hookRun) return;
      void browser.tabs.query({ active: true, lastFocusedWindow: true }).then(([t]) => {
        if (t?.url && /^https?:/.test(t.url)) {
          const u = new URL(t.url);
          setSite(u.origin + u.pathname);
        }
      });
    };
    syncSite();
    const onUpd = (_id: number, info: { url?: string; status?: string }, tab: { active?: boolean }): void => {
      if (tab.active && (info.url || info.status === "complete")) syncSite();
    };
    browser.tabs.onActivated.addListener(syncSite);
    browser.tabs.onUpdated.addListener(onUpd);
    return () => {
      browser.tabs.onActivated.removeListener(syncSite);
      browser.tabs.onUpdated.removeListener(onUpd);
    };
  }, [demo, busy, plan, hookRun]);
  useEffect(() => { if (view?.ask?.kind !== "details") end.current?.scrollIntoView({ block: "end" }); }, [view, plan, paused]);

  const pause = (signal: AbortSignal): Promise<boolean> => new Promise((ok) => {
    let done = false;
    const answer = (go: boolean): void => {
      if (done) return;
      done = true;
      signal.removeEventListener("abort", stop);
      setPaused(null);
      ok(go);
    };
    const stop = (): void => answer(false);
    if (signal.aborted) { stop(); return; }
    signal.addEventListener("abort", stop, { once: true });
    setPaused(() => answer);
  });

  const send = (): void => {
    if (!text.trim() || busy || reading) return;
    // A reply to open questions adds to the earlier request instead of replacing it.
    const followUp = plan !== null && view === null && (plan.questions.length > 0 || plan.goals.length === 0);
    const p = parseRequest(followUp ? `${plan.text} ${text.trim()}` : text);
    const secrets = p.secretsRemoved + (followUp ? plan.secrets : 0);
    setErr(""); setView(null); setText("");
    const show = (r: ParsedRequest): void => setPlan({ text: r.text, goals: r.goals, questions: r.questions, secrets });
    // What the fixed rules leave unclear is read once more by the model, checked against the user's own words.
    if ((p.questions.length > 0 || p.goals.length === 0) && !demo && data.model) {
      setReading(true);
      show(p);
      void understandRequest(data.model, p).then(show, () => show(p)).finally(() => setReading(false));
      return;
    }
    show(p);
  };
  const load = async (): Promise<void> => {
    if (!data.hook) return;
    try {
      const r = await loadRun(data.hook, runId.trim());
      setHookRun(r); setSite(r.portalUrl); setText(r.request); setAnswers([]); setSent(""); setPlan(null); setView(null); setErr("");
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not load the run."); }
  };
  /** Sends the honest result to the task runner: status from the run record, never from the model. */
  const sendReport = async (r: HookRun, status: "done" | "not_done", summary: string, runRecordId: string | null): Promise<void> => {
    if (!data.hook) return;
    try {
      const j = await openJournal();
      const rec = runRecordId ? await j.getRun(runRecordId) : null;
      const jsonl = rec ? toJsonl(rec, await j.events(rec.runId)) : "";
      const actions = jsonl.split("\n").filter(Boolean).map((l) => {
        const { t: _t, run_id: _r, step: _s, ...o } = JSON.parse(l) as Record<string, unknown>;
        return Object.entries(o).map(([k, v]) => (k === "action" ? String(v) : `${k}=${typeof v === "string" ? v : JSON.stringify(v)}`)).join(" ").slice(0, 300);
      });
      await report(data.hook, r, { status, summary: summary.slice(0, 1500), actions, jsonl });
      setSent(`Report sent to the task runner: ${status === "done" ? "done" : "not done"}.`);
    } catch (e) { setSent(`The report was not sent: ${e instanceof Error ? e.message : "unknown error"}`); }
  };
  const start = async (): Promise<void> => {
    const url = toUrl(site);
    if (!plan || !url) { setErr("Enter the site address, for example example.com."); return; }
    if (!demo && !data.model) { setErr("Set up a model first."); return; }
    try {
      if (!await requestAccess([url.origin])) { setErr("The assistant needs access to this site to help."); return; }
    } catch (e) { setErr(e instanceof Error ? e.message : "Could not request access to this site."); return; }
    setErr("");
    abort.current = new AbortController();
    setView(NEW_VIEW);
    const r = hookRun;
    try {
      const rec = await startRun({
        url, goals: plan.goals, vault: data, saveDetails: (details) => save({ ...data, details }), demo, signal: abort.current.signal, pause, hint: setHint,
        change: (f) => setView((v) => (v ? f(v) : v)),
        hook: r && data.hook ? { config: data.hook, runId: r.runId, answered: (a) => setAnswers((x) => [...x, a]) } : null,
      });
      if (r) {
        const lines = rec.goals.map((g) => { const o = rec.outcomes[g.goalId]; return `${goalText(g)}: ${o ? `${o.status === "DONE" ? "done" : "not done"}. ${reasonText(o.reason)}` : "not finished."}${o?.evidence.length ? ` Evidence: ${o.evidence.join("; ")}` : ""}`; });
        await sendReport(r, rec.status === "DONE" ? "done" : "not_done", `${resultTitle(rec, STATUS_TEXT[rec.status] ?? rec.status)}. ${lines.join(" ")}`, rec.runId);
      }
    } catch (e) {
      setView(null); setErr(e instanceof Error ? e.message : "The task could not start.");
      if (r) await sendReport(r, "not_done", `The task could not run: ${e instanceof Error ? e.message : "unknown error"}. Nothing was submitted.`, null);
    } finally { setHint(null); }
  };

  // While paused, the pause is the only question, so an old approval cannot be pressed by mistake.
  const ask = paused ? null : view?.ask;
  const http = toUrl(site)?.protocol === "http:" && !demo;
  const cannotStart = plan !== null && (plan.questions.length > 0 || plan.goals.length === 0);
  return <>
    <main aria-live="polite">
      <label className="site"><span aria-hidden="true">⛨</span><input aria-label="Site" value={site} onChange={(e) => setSite(e.target.value)} disabled={busy} placeholder="Site address" spellCheck={false} /><span>{http ? "Not secure (http)" : data.privacyMode === "strict" ? "Hidden from AI" : "Private data hidden"}</span></label>
      {data.hook && !busy && <div className="row"><input aria-label="Run ID" value={runId} onChange={(e) => setRunId(e.target.value)} placeholder="Run ID from the task runner" spellCheck={false} /><button onClick={() => void load()} disabled={!runId.trim()}>Load</button></div>}
      {hookRun && <p className="dim">Run {hookRun.runId} · task {hookRun.taskId}. The task runner answers approvals and gets the report.</p>}
      {!plan && <p className="dim">Say what to do, for example “Register for CS401” or “Add Blue Notebook to my cart”. You press the final button.</p>}
      {plan && <div className="me">{plan.text}</div>}
      {plan && plan.secrets > 0 && <div className="card warn"><strong>You will sign in yourself.</strong> A password or code was removed from your request and not stored. When the site asks for it, I will outline the fields on the task page and wait for you.</div>}
      {plan && http && <div className="card warn">This site does not use https. Others on the same network can read and change what is sent, including anything you type on it.</div>}
      {reading && <p className="dim" role="status">Reading your request more carefully…</p>}
      {plan && !reading && plan.questions.length > 0 && <div className="card ask">{plan.questions.map((q) => <p key={q}>{q}</p>)}<span className="dim">Type your answer below. I will add it to your request.</span>{hookRun && !sent && <div className="row"><button onClick={() => void sendReport(hookRun, "not_done", `The request could not be understood, so nothing was done. Open question: ${plan.questions.join(" ")}`, null)}>Report: could not do it</button></div>}</div>}
      {plan && !reading && plan.questions.length === 0 && !view && <div className="card ask"><p>I will do only this:</p><ul>{plan.goals.map((g) => <li key={g.goalId}>{goalText(g)}{g.constraints.length > 0 && <span className="dim"> · your conditions: {g.constraints.join("; ")}</span>}</li>)}</ul><div className="row"><button className="primary" onClick={() => void start()}>Start</button><button onClick={() => { setText(plan.text); setPlan(null); }}>Edit</button></div></div>}
      {err && <p className="err" role="alert">{err}</p>}
      {view && <div className="card"><ul className="steps">{view.steps.length > 6 && <li className="dim">{view.steps.length - 6} earlier steps</li>}{view.steps.slice(-6).map((s, i, shown) => { const now = busy && i === shown.length - 1; return <li key={i} className={now ? "now" : ""}><span className="mark" aria-hidden="true">{now ? "●" : "✓"}</span>{STATUS_TEXT[s]}</li>; })}</ul></div>}
      {answers.length > 0 && <div className="card"><h2>Task runner answers</h2>{answers.map((a, i) => <p key={i}>{a.approved ? "Yes" : a.unanswered ? "No answer (the task runner could not be reached, so nothing was done)" : "No"}: {a.action}</p>)}</div>}
      {view && view.notices.length > 0 && <details className="card warn"><summary>This page contains text that tries to instruct the AI. It was withheld.</summary>{view.notices.map((n) => <p key={n} className="dim">“{n.slice(0, 300)}”</p>)}</details>}
      {paused && <div className="card ask" role="group" aria-label="Paused"><h2>Paused because you used the page</h2><p>I will not type or click until you continue. Then I read the page again and ask before anything important.</p><div className="row"><button className="primary" onClick={() => paused(true)}>Continue</button><button onClick={() => { paused(false); abort.current?.abort(); }}>Stop the task</button></div></div>}
      {ask?.kind === "press" && <Action a={ask.action} title={isPayment(ask.action) ? "Are you sure you want to proceed with this payment? Check it on the page, then press the highlighted button yourself" : "Press the highlighted button yourself"}><button onClick={() => ask.answer("continue")}>I pressed it</button><button onClick={() => ask.answer("cancel")}>Do not do this</button></Action>}
      {ask?.kind === "approve" && <Action a={ask.action} title={isPayment(ask.action) ? "Are you sure you want to proceed with this payment?" : "Approve this action?"}><button className="primary" onClick={() => ask.answer(true)}>Approve</button><button onClick={() => ask.answer(false)}>Refuse</button></Action>}
      {ask?.kind === "release" && <div className="card ask" role="group"><h2>Share saved details?</h2><p>{new URL(ask.site).host} will receive your {ask.names.map(nameText).join(", ")}.</p>{new URL(ask.site).protocol === "http:" && <p><strong>This site does not use https.</strong> Others on the network could read these details.</p>}<div className="row"><button className="primary" onClick={() => ask.answer(true)}>Share</button><button onClick={() => ask.answer(false)}>Do not share</button></div></div>}
      {ask?.kind === "details" && <DetailsForm key={ask.request.fields.map((f) => f.name).join()} r={ask.request} demo={demo} answer={ask.answer} />}
      {ask?.kind === "takeOver" && <TakeOver reason={ask.reason} hint={hint} answer={() => ask.answer(true)} stop={() => abort.current?.abort()} />}
      {view?.result && <div className={view.status === "DONE" ? "card" : "card warn"}><h2>{resultTitle(view.result, STATUS_TEXT[view.status])}</h2>
        {view.result.goals.map((g) => { const o = view.result!.outcomes[g.goalId]; return <div key={g.goalId}><p>{goalText(g)}: {o ? reasonText(o.reason) : reasonText(view.reason) || "Not finished."}</p>{o?.evidence.map((e) => <p key={e} className="dim">{e}</p>)}</div>; })}</div>}
      {sent && <p className={sent.startsWith("Report sent") ? "dim" : "err"} role="status">{sent}</p>}
      <div ref={end} />
    </main>
    <div className="box">
      <textarea aria-label="Request" rows={2} value={text} disabled={busy} placeholder="What would you like to do?" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); send(); } }} />
      <div className="row"><span className="dim">{model}</span><button className="send" aria-label="Send" onClick={send} disabled={busy || !text.trim()}>↑</button></div>
    </div>
  </>;
}

const TURN: Record<string, string> = {
  NEEDS_LOGIN: "Sign in on the page", NEEDS_OTP: "Enter the code on the page", NEEDS_CAPTCHA: "Complete the check on the page", NEEDS_DETAILS: "Fill in the missing details on the page",
};
/** The user's turn on the page: what to do, where, and why again. */
function TakeOver({ reason, hint, answer, stop }: { reason: string; hint: TurnHint | null; answer(): void; stop(): void }) {
  const again = reason === "NEEDS_LOGIN" && (hint?.attempt ?? 0) >= 2;
  const title = hint?.expired && !again ? "The site signed you out. Sign in again" : again ? "The sign-in did not work. Try again" : TURN[reason] ?? STATUS_TEXT[reason as keyof typeof STATUS_TEXT];
  return <div className="card ask" role="group" aria-label="Your turn">
    <h2>Your input is needed: {title}</h2>
    {hint?.says && <p>The site says: “{hint.says}”</p>}
    <p>{hint && !hint.missing ? `I outlined ${hint.fields === 1 ? "the field" : `${hint.fields} fields`} on the task page in orange.` : "I could not outline the fields. Look for them on the task page."} Type there yourself; I cannot read what you type. Then press Resume.</p>
    {hint?.expired && <p className="dim">After you sign in, I read the page again and continue. Steps already done are not repeated.</p>}
    {again && <p className="dim">Attempt {hint!.attempt}. I stop after a few failed attempts.</p>}
    <div className="row"><button className="primary" onClick={answer}>Resume</button><button onClick={stop}>Stop the task</button></div>
  </div>;
}

function DetailsForm({ r, demo, answer }: { r: DetailsRequest; demo: boolean; answer(v: { values: Record<string, string>; save: boolean } | null): void }) {
  const types: Record<string, string> = { date: "date", email: "email", tel: "tel", number: "number", time: "time", month: "month" };
  const submit = (e: FormEvent<HTMLFormElement>): void => {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    answer({ values: Object.fromEntries(r.fields.map((x) => [x.name, String(f.get(x.name) ?? "").trim()]).filter(([, v]) => v !== "")), save: f.get("save-to-vault") !== null });
  };
  return <div className="card ask" role="group" aria-label="Details needed">
    <h2>{r.whole ? `Everything for all ${r.pages} ${r.pages === 1 ? "page" : "pages"}` : "Details for this page"}</h2>
    <p>{new URL(r.site).host} will receive these. The AI sees only the names.{r.whole ? " I will press Next on pages that have not changed. You press the final button." : ""}</p>
    <form onSubmit={submit}>
      {r.fields.map((f, i) => <div key={f.name}>{r.whole && f.page !== r.fields[i - 1]?.page && <p className="dim">{f.page}</p>}
        <label>{f.label}{f.required ? "" : " (optional)"}{f.options.length > 0
          ? <select name={f.name} autoFocus={i === 0} required={f.required} defaultValue={f.options.includes(f.value) ? f.value : ""}><option value="">Choose</option>{f.options.map((o) => <option key={o}>{o}</option>)}</select>
          : <input name={f.name} autoFocus={i === 0} type={types[f.format] ?? "text"} step={f.format === "number" ? "any" : undefined} required={f.required} defaultValue={f.value} autoComplete="off" />}</label></div>)}
      {!demo && <label className="row"><input name="save-to-vault" type="checkbox" defaultChecked style={{ width: "auto" }} />Save in the encrypted vault for next time</label>}
      <div className="row"><button className="primary">Continue</button><button type="button" onClick={() => answer(null)}>Stop</button></div>
    </form></div>;
}

/** "Partly done: 1 of 2" when some goals finished and others did not, so a finished part is not hidden. */
const resultTitle = (r: RunRecord, plain: string): string => {
  const done = r.goals.filter((g) => r.outcomes[g.goalId]?.status === "DONE").length;
  return done > 0 && done < r.goals.length ? `Partly done: ${done} of ${r.goals.length}` : plain;
};

/** Money leaves the user's account. The card says so plainly. */
const isPayment = (a: ActionSummary): boolean => /^(PAY_FEE|PAY_BILL|REACH_PAYMENT)$/.test(a.goal.operation);

function Action({ a, title, children }: { a: ActionSummary; title: string; children: ReactNode }) {
  const risky = a.evidence === "L3" || a.quarantined;
  return <div className={risky ? "card warn" : "card ask"} role="group" aria-label={title}>
    <h2>{title}</h2>
    <dl><dt>Task</dt><dd>{goalText(a.goal)}</dd><dt>Site</dt><dd>{a.site}</dd><dt>Button</dt><dd>{a.control}</dd>{a.item && <><dt>Item</dt><dd>{a.item}</dd></>}{(a.goal.constraints?.length ?? 0) > 0 && <><dt>Your conditions</dt><dd>{a.goal.constraints.join("; ")}</dd></>}</dl>
    {(a.goal.constraints?.length ?? 0) > 0 && <p><strong>Check that the page meets your conditions before you agree.</strong></p>}
    {risky && <p>Check carefully. {a.quarantined ? "This page tries to instruct the AI." : `${a.why}.`}</p>}
    <div className="row">{children}</div>
  </div>;
}
