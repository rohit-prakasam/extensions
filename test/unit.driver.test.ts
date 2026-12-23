// The pause rule of E-01: real input on the task page always wins over the agent.
// The browser is faked, but the functions that run in the page are the real ones.
import { Stopped } from "@b-agent/core";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { GRACE_MS, TabDriver } from "../lib/driver";

const TAB = 7;
type Listener = (e: unknown) => void;
/** Message sender as the browser reports a content script in a tab. */
const sender = (tab: number) => ({ id: fakeBrowser.runtime.id, tab: { id: tab } }) as never;
class FakeKey { constructor(readonly key: string, readonly isTrusted: boolean) {} }

let listeners: Map<string, Listener[]>;
let actions: string[];
let active: boolean;
const g = globalThis as Record<string, unknown>;

beforeEach(() => {
  fakeBrowser.reset();
  listeners = new Map();
  actions = [];
  active = false;
  delete g["__mnmWatch"];
  g["__mnmReader"] = { perform: (_v: string, r: string, a: string) => { actions.push(`${a} ${r}`); return "done"; }, armPress: () => true, snapshot: () => ({ viewId: "v1" }) };
  g["window"] = { addEventListener: (t: string, f: Listener) => listeners.set(t, [...(listeners.get(t) ?? []), f]) };
  g["KeyboardEvent"] = FakeKey;
  // Sent by the page watch. The panel receives it from this tab.
  g["chrome"] = { runtime: { sendMessage: (m: unknown) => fakeBrowser.runtime.onMessage.trigger(m, sender(TAB), () => undefined) } };
  Object.defineProperty(navigator, "userActivation", { configurable: true, get: () => ({ isActive: active }) });
  const b = fakeBrowser as unknown as { scripting: unknown; tabs: { get: unknown } };
  b.tabs.get = async () => ({ status: "complete" });
  b.scripting = {
    // Runs the given function as the page would. Files only load the reader, which is already here.
    executeScript: async (o: { func?: (...a: unknown[]) => unknown; args?: unknown[]; files?: string[] }) => (o.func ? [{ result: o.func(...(o.args ?? [])) }] : [{ result: undefined }]),
  };
});
afterEach(() => { vi.restoreAllMocks(); });

const press = async (type: "pointerdown" | "keydown", trusted = true): Promise<void> => {
  for (const f of listeners.get(type) ?? []) f(type === "keydown" ? new FakeKey("a", trusted) : { isTrusted: trusted });
  await new Promise((r) => setTimeout(r, 0));
};
/** A pause that the test answers. */
const asker = () => {
  let answer: (go: boolean) => void = () => undefined;
  const pause = vi.fn(() => new Promise<boolean>((r) => { answer = r; }));
  return { pause, answer: (go: boolean) => answer(go) };
};

describe("user takes over", () => {
  it("a click on the page pauses at once, and a step planned before it is refused after Continue", async () => {
    const a = asker();
    const d = new TabDriver(TAB, a);
    await d.observe();
    await press("pointerdown");
    expect(a.pause).toHaveBeenCalledTimes(1);
    const pending = d.perform("v1", "c1", "click", null);
    await new Promise((r) => setTimeout(r, 10));
    expect(actions).toEqual([]);
    a.answer(true);
    // The planner must look at the page again, so nothing is done.
    await expect(pending).resolves.toBe("stale");
    expect(actions).toEqual([]);
    // Still refused until the page is read again, as the engine does after "stale".
    await expect(d.perform("v1", "c1", "click", null)).resolves.toBe("stale");
    await d.observe();
    await expect(d.perform("v1", "c1", "click", null)).resolves.toBe("done");
    expect(actions).toEqual(["click c1"]);
    d.close();
  });

  it("stopping ends the task and no action happens", async () => {
    const a = asker();
    const d = new TabDriver(TAB, a);
    await d.observe();
    await press("keydown");
    const pending = d.perform("v1", "c1", "fill", "x");
    a.answer(false);
    await expect(pending).rejects.toThrow(Stopped);
    await expect(d.observe()).rejects.toThrow(Stopped);
    expect(actions).toEqual([]);
    d.close();
  });

  it("input caught only inside the action still pauses, and the action is not done", async () => {
    const a = asker();
    const d = new TabDriver(TAB, a);
    await d.observe();
    // A page script hid the events from listeners, but the browser saw a real activation.
    const now = Date.now();
    vi.spyOn(Date, "now").mockReturnValue(now + GRACE_MS + 1);
    active = true;
    const pending = d.perform("v1", "c1", "click", null);
    await new Promise((r) => setTimeout(r, 10));
    expect(a.pause).toHaveBeenCalledTimes(1);
    a.answer(true);
    await expect(pending).resolves.toBe("stale");
    expect(actions).toEqual([]);
    d.close();
  });

  it("activation from before the task started does not pause", async () => {
    const a = asker();
    const d = new TabDriver(TAB, a);
    active = true;
    await d.observe();
    await expect(d.perform("v1", "c1", "click", null)).resolves.toBe("done");
    expect(a.pause).not.toHaveBeenCalled();
    d.close();
  });

  it("a press the user was asked for, script events and modifier keys do not pause", async () => {
    const a = asker();
    const d = new TabDriver(TAB, a);
    await d.observe();
    await press("pointerdown", false);
    for (const f of listeners.get("keydown") ?? []) f(new FakeKey("Shift", true));
    await d.armPress("v1", "c1");
    await press("pointerdown");
    await d.resume();
    expect(a.pause).not.toHaveBeenCalled();
    await expect(d.perform("v1", "c2", "click", null)).resolves.toBe("done");
    d.close();
  });

  it("messages from another tab are ignored", async () => {
    const a = asker();
    const d = new TabDriver(TAB, a);
    await fakeBrowser.runtime.onMessage.trigger({ type: "mnm-user-input" }, sender(TAB + 1), () => undefined);
    expect(a.pause).not.toHaveBeenCalled();
    d.close();
  });
});
