import { describe, expect, it } from "vitest";
import { EMPTY, Vault, WrongPassphrase, type VaultStore } from "../lib/vault";
import { mask, reasonText } from "@b-agent/core";
import { toUrl } from "../lib/session";

const mem = () => { let v: Awaited<ReturnType<VaultStore["get"]>>; const s: VaultStore & { raw(): string } = { get: async () => v, set: async (x) => { v = x; }, clear: async () => { v = undefined; }, raw: () => JSON.stringify(v) }; return s; };
describe("vault", () => {
  it("stores nothing readable, reopens, and rejects a wrong passphrase or changed data", async () => {
    const s = mem();
    const v = await Vault.create(s, "correct horse battery");
    await v.save({ ...EMPTY, details: { email: "asha@example.com" }, model: { provider: "openai", model: "m", apiKey: "TOPSECRET" } });
    expect(s.raw()).not.toMatch(/asha|TOPSECRET|openai/);
    expect((await Vault.unlock(s, "correct horse battery")).data.details["email"]).toBe("asha@example.com");
    await expect(Vault.unlock(s, "wrong")).rejects.toThrow(WrongPassphrase);
    const x = (await s.get())!; await s.set({ ...x, data: x.data.replace(/^./, (c) => (c === "A" ? "B" : "A")) });
    await expect(Vault.unlock(s, "correct horse battery")).rejects.toThrow(WrongPassphrase);
    await expect(Vault.create(s, "another")).rejects.toThrow("exists");
  }, 20_000);
  it("uses a new nonce for every save", async () => { const s = mem(); const v = await Vault.create(s, "x"); const a = (await s.get())!.iv; await v.save(EMPTY); expect((await s.get())!.iv).not.toBe(a); });
});
describe("addresses and words", () => {
  it("accepts http and https only", () => { expect(toUrl("example.com/a")?.href).toBe("https://example.com/a"); expect(toUrl("http://example.com")?.href).toBe("http://example.com/"); expect(toUrl("http://127.0.0.1:4173/courses")).not.toBeNull(); expect(toUrl("javascript:alert(1)")).toBeNull(); expect(toUrl("")).toBeNull(); });
  it("masks and explains", () => { expect(mask("asha@example.com")).toBe("a••••om"); expect(reasonText("ANYTHING")).toContain("Nothing will be repeated"); });
});
