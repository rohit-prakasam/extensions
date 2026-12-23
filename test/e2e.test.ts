// Loads the built extension in full Chromium and runs a demo task on the demo portal.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { cpSync, readFileSync, writeFileSync } from "node:fs";
import { chromium, type BrowserContext, type Page } from "playwright-core";
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
// @ts-expect-error plain JavaScript module
import { startPortal } from "../node_modules/@b-agent/core/demo-portal/serve.mjs";

let ctx: BrowserContext, portal: { log: { path: string; fields: Record<string, string> }[]; close(): Promise<void> }, id: string;
beforeAll(async () => {
  // Permission prompts cannot be clicked by automation, so this copy is granted the demo portal only.
  const dir = mkdtempSync(join(tmpdir(), "mnm-ext-"));
  cpSync(resolve(".output/chrome-mv3"), dir, { recursive: true });
  const file = join(dir, "manifest.json");
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, "utf8")), host_permissions: ["http://127.0.0.1/*"] }));
  portal = await startPortal(4173);
  ctx = await chromium.launchPersistentContext("", { channel: "chromium", headless: true, args: [`--disable-extensions-except=${dir}`, `--load-extension=${dir}`] });
  const worker = ctx.serviceWorkers()[0] ?? await ctx.waitForEvent("serviceworker");
  id = new URL(worker.url()).host;
}, 60_000);
afterAll(async () => { await ctx?.close(); await portal?.close(); });

const errors: string[] = [];
afterEach(async (t) => {
  // Say what the user would have seen, then close everything so tests stay independent.
  for (const p of ctx.pages()) {
    if (t.task.result?.state === "fail") console.log(p.url(), "\n", await p.locator("body").innerText({ timeout: 2000 }).catch(String), "\n", errors.join("\n"));
    if (p.url().startsWith("chrome-extension:") || p.url().startsWith("http")) await p.close();
  }
  errors.length = 0;
});

async function task(text: string, address?: string): Promise<{ panel: Page; site: Page }> {
  const panel = await ctx.newPage();
  panel.setDefaultTimeout(12_000);
  panel.on("pageerror", (e) => errors.push(e.message));
  panel.on("console", (m) => errors.push(m.text()));
  await panel.goto(`chrome-extension://${id}/sidepanel.html`);
  await panel.getByText("Try the demo without a model key").click();
  if (address) await panel.getByLabel("Site").fill(address);
  await panel.getByLabel("Request").fill(text);
  await panel.getByLabel("Send").click();
  const opened = ctx.waitForEvent("page", { timeout: 12_000 });
  await panel.getByRole("button", { name: "Start" }).click();
  return { panel, site: await opened };
}

it("approves on the reviewed demo site and verifies the result", async () => {
  const { panel } = await task("Register for CS401");
  await panel.getByRole("button", { name: "Approve" }).click();
  await panel.getByText("The site confirms it.").waitFor();
  expect(portal.log.map((l) => `${l.path}:${l.fields["course"]}`)).toEqual(["/register:CS401"]);
}, 40_000);

it("lets the user press the button on a page without a reviewed adapter", async () => {
  portal.log.length = 0;
  const { panel, site } = await task("Register for CS301", "http://127.0.0.1:4173/");
  await panel.getByText("Press the highlighted button yourself").waitFor();
  expect(portal.log).toEqual([]);
  await site.bringToFront();
  await site.locator('button[value="CS301"]').click();
  await panel.getByText("The site confirms it.").waitFor();
  expect(portal.log).toHaveLength(1);
}, 40_000);

it("refusing sends nothing and history records it", async () => {
  portal.log.length = 0;
  const { panel } = await task("Register for CS401L");
  await panel.getByRole("button", { name: "Refuse" }).click();
  await panel.getByText("You chose not to continue.").waitFor();
  expect(portal.log).toEqual([]);
  await panel.getByLabel("History").click();
  await panel.getByText("Register for CS401L").first().waitFor();
}, 40_000);

it("pauses when the user uses the page, sends nothing, and asks again after Continue", async () => {
  portal.log.length = 0;
  const { panel, site } = await task("Register for CS401L");
  const approve = panel.getByRole("button", { name: "Approve" });
  await approve.waitFor();
  // A real click on the task page, while the approval is still open.
  await site.bringToFront();
  await site.locator("h1").click();
  await panel.getByText("Paused because you used the page").waitFor();
  await expect(approve.count()).resolves.toBe(0);
  expect(portal.log).toEqual([]);
  // Continue shows the question again. Nothing is sent until the user answers it.
  await panel.getByRole("button", { name: "Continue" }).click();
  await approve.waitFor();
  await new Promise((r) => setTimeout(r, 500));
  expect(portal.log).toEqual([]);
  await approve.click();
  await panel.getByText("The site confirms it.").waitFor();
  expect(portal.log.map((l) => `${l.path}:${l.fields["course"]}`)).toEqual(["/register:CS401L"]);
}, 40_000);

it("stopping after a pause sends nothing and the log records the pause", async () => {
  portal.log.length = 0;
  const { panel, site } = await task("Fill the admission form", "http://127.0.0.1:4173/admission/1");
  await panel.getByText("Details for this page").waitFor();
  await site.bringToFront();
  await site.locator("input").first().click();
  await site.keyboard.type("x");
  await panel.getByText("Paused because you used the page").waitFor();
  await expect(panel.getByText("Details for this page").count()).resolves.toBe(0);
  await panel.getByRole("button", { name: "Stop the task" }).click();
  await panel.getByText("You stopped the task.").first().waitFor();
  expect(portal.log).toEqual([]);
  await panel.getByLabel("History").click();
  const saved = panel.waitForEvent("download");
  await panel.getByRole("button", { name: "Action log" }).first().click();
  const actions = readFileSync(await (await saved).path(), "utf8").trim().split("\n").map((l) => JSON.parse(l) as { action: string; reason?: string });
  expect(actions.some((a) => a.action === "user_took_over" && a.reason === "USER_INPUT")).toBe(true);
  expect(actions.some((a) => a.action === "click" || a.action === "submit")).toBe(false);
}, 40_000);

it("asks page by page the first time, then once, and exports a log without values", async () => {
  const fill = async (panel: Page): Promise<void> => {
    const form = panel.getByRole("group", { name: "Details needed" });
    for (const box of await form.locator("input:not([type=checkbox])").all()) {
      const type = await box.getAttribute("type");
      await box.fill(type === "date" ? "2008-04-09" : type === "email" ? "asha@example.com" : type === "tel" ? "9876543210" : type === "number" ? "91" : "Asha Example");
    }
    for (const list of await form.locator("select").all()) await list.selectOption({ index: 1 });
    await form.getByRole("button", { name: "Continue" }).click();
  };
  portal.log.length = 0;
  const first = await task("Fill the admission form", "http://127.0.0.1:4173/admission/1");
  for (let n = 1; n <= 8; n++) {
    await first.panel.getByText("Details for this page").waitFor();
    await fill(first.panel);
    await first.panel.getByText("Details for this page").waitFor({ state: "detached" });
  }
  await first.panel.getByRole("button", { name: "Approve" }).click();
  await first.panel.getByText("The site confirms it.").waitFor();
  expect(portal.log).toHaveLength(9);
  await first.site.close(); await first.panel.close();

  portal.log.length = 0;
  const second = await task("Fill the admission form", "http://127.0.0.1:4173/admission/1");
  await second.panel.getByText("Everything for all 8 pages").waitFor();
  expect(portal.log).toEqual([]);
  await fill(second.panel);
  await second.panel.getByRole("button", { name: "Approve" }).click({ timeout: 40_000 });
  await second.panel.getByText("The site confirms it.").waitFor();
  expect(portal.log).toHaveLength(9);
  await second.panel.getByLabel("History").click();
  await second.panel.getByText("15 fields").waitFor({ state: "attached" });
  const saved = second.panel.waitForEvent("download");
  await second.panel.getByRole("button", { name: "Action log" }).first().click();
  const log = readFileSync(await (await saved).path(), "utf8");
  expect(log.trim().split("\n").map((l) => (JSON.parse(l) as { action: string }).action)).toContain("submit");
  expect(log).not.toMatch(/Asha|asha@|9876543210/);
}, 150_000);
