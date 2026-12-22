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
  const dir = mkdtempSync(join(tmpdir(), "aegis-ext-"));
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
