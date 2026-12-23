// Task-runner hook, sign-in tracking and the site-access stop.
import { Stopped } from "@b-agent/core";
import { fakeBrowser } from "wxt/testing/fake-browser";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TabDriver } from "../lib/driver";
import { confirm, hookBase, loadRun, report } from "../lib/hook";
import { describeAction } from "../lib/session";

const H = { base: "http://10.0.0.5:8000", team: "T-1" };
afterEach(() => { vi.unstubAllGlobals(); });

describe("task runner address", () => {
  it("allows https anywhere and http only on this computer or a local network", () => {
    expect(hookBase("https://runner.example/x")?.origin).toBe("https://runner.example");
    expect(hookBase("http://10.0.0.5:8000/")?.origin).toBe("http://10.0.0.5:8000");
    expect(hookBase("http://192.168.1.2")).not.toBeNull();
    expect(hookBase("http://localhost:9000")).not.toBeNull();
    expect(hookBase("http://example.com")).toBeNull();
    expect(hookBase("http://user:pw@10.0.0.5")).toBeNull();
    expect(hookBase("javascript:alert(1)")).toBeNull();
  });
});

describe("confirmation hook", () => {
  it("sends the action and the team code, and follows the answer", async () => {
    const seen: { url: string; body: unknown; team: string | undefined }[] = [];
    vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
      seen.push({ url: String(url), body: JSON.parse(String(init.body)), team: (init.headers as Record<string, string>)["X-Team-Code"] });
      return new Response(JSON.stringify({ approved: true }));
    });
    expect(await confirm(H, "run1", "Register for OE1: press \"Enrol\"")).toBe(true);
    expect(seen).toEqual([{ url: "http://10.0.0.5:8000/api/confirm", body: { run_id: "run1", action: "Register for OE1: press \"Enrol\"" }, team: "T-1" }]);
  });
  it("counts errors, odd replies and truthy non-booleans as no", async () => {
    for (const reply of [() => { throw new Error("down"); }, () => new Response("x", { status: 500 }), () => new Response("{}"), () => new Response(JSON.stringify({ approved: "yes" }))]) {
      vi.stubGlobal("fetch", async () => reply());
      expect(await confirm(H, "run1", "a")).toBe(false);
    }
  });
  it("loads a run and rejects odd run IDs", async () => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify({ request: "Do x", portal_url: "http://10.0.0.5:8000/r/a/", task_id: "p1" })));
    expect(await loadRun(H, "abc123")).toEqual({ runId: "abc123", taskId: "p1", request: "Do x", portalUrl: "http://10.0.0.5:8000/r/a/" });
    await expect(loadRun(H, "../x")).rejects.toThrow();
  });
  it("uploads the log before the report, because the report ends the run", async () => {
    const order: string[] = [];
    vi.stubGlobal("fetch", async (url: URL) => { order.push(new URL(url).pathname); return new Response("{}"); });
    await report(H, { runId: "r1", taskId: "p1", request: "", portalUrl: "" }, { status: "not_done", summary: "s", actions: [], jsonl: "{}\n" });
    expect(order).toEqual(["/api/run/r1/actions", "/api/run/r1/report"]);
  });
  it("puts the user's conditions into the confirmation text", () => {
    const a = { goal: { goalId: "g", operation: "SUBMIT_LEAVE", resource: "medical leave", constraints: ["only if my medical leave balance is enough"] }, control: "Apply", item: null, site: "portal.example" } as never;
    expect(describeAction(a)).toContain("(your conditions: only if my medical leave balance is enough)");
  });
  it("describes an action in one plain sentence", () => {
    const a = { goal: { goalId: "g", operation: "REGISTER_COURSE", resource: "OE162" }, control: "Enrol", item: "Digital Marketing", site: "portal.example" } as never;
    expect(describeAction(a)).toMatch(/OE162.*press "Enrol" for Digital Marketing on portal\.example/);
  });
});

describe("sign-in tracking and site access", () => {
  let pages: { login: boolean }[];
  let fail: string | null;
  beforeEach(() => {
    fakeBrowser.reset();
    pages = [];
    fail = null;
    let n = 0;
    (globalThis as Record<string, unknown>)["__mnmReader"] = { snapshot: () => ({ viewId: `v${n++}`, signals: pages.shift() }) };
    const b = fakeBrowser as unknown as { scripting: unknown; tabs: { get: unknown } };
    b.tabs.get = async () => ({ status: "complete" });
    b.scripting = { executeScript: async (o: { func?: (...a: unknown[]) => unknown; args?: unknown[] }) => { if (fail) throw new Error(fail); return [{ result: o.func ? o.func(...(o.args ?? [])) : undefined }]; } };
  });
  it("counts sign-in pages in a row and notices a sign-out after a sign-in", async () => {
    const d = new TabDriver(1);
    pages = [{ login: true }, { login: true }, { login: false }, { login: true }];
    await d.observe(); await d.observe();
    expect([d.loginStreak, d.signedIn]).toEqual([2, false]);
    await d.observe();
    expect([d.loginStreak, d.signedIn]).toEqual([0, true]);
    await d.observe();
    expect([d.loginStreak, d.signedIn]).toEqual([1, true]);
  });
  it("stops with NO_SITE_ACCESS when the browser refuses the site", async () => {
    fail = "Cannot access contents of the page. Extension manifest must request permission to access the respective host.";
    await expect(new TabDriver(1).observe()).rejects.toEqual(new Stopped("NO_SITE_ACCESS"));
  });
});
