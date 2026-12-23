import type { ModelConfig, PrivacyMode } from "@b-agent/core";
import type { HookConfig } from "./hook";

export interface VaultData {
  readonly model: ModelConfig | null;
  readonly details: Readonly<Record<string, string>>;
  readonly privacyMode: PrivacyMode;
  /** Optional task runner that answers confirmations and receives reports. Kept encrypted, never sent to the model. */
  readonly hook?: HookConfig | null;
}
interface Stored { v: 1; salt: string; iv: string; data: string }
export interface VaultStore { get(): Promise<Stored | undefined>; set(v: Stored): Promise<void>; clear(): Promise<void> }

export const EMPTY: VaultData = { model: null, details: {}, privacyMode: "strict" };
export const ITERATIONS = 600_000;
export class WrongPassphrase extends Error {}

const b64 = (b: ArrayBuffer | Uint8Array): string => btoa(String.fromCharCode(...new Uint8Array(b)));
const un64 = (s: string): Uint8Array<ArrayBuffer> => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
const AAD = new TextEncoder().encode("mnm-vault-v1");

async function derive(pass: string, salt: Uint8Array<ArrayBuffer>): Promise<CryptoKey> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pass.normalize("NFKC")), "PBKDF2", false, ["deriveKey"]);
  return crypto.subtle.deriveKey({ name: "PBKDF2", hash: "SHA-256", salt, iterations: ITERATIONS }, base, { name: "AES-GCM", length: 256 }, false, ["encrypt", "decrypt"]);
}

/** Unlocked vault. The key cannot be exported and exists only in this page's memory. */
export class Vault {
  private constructor(private readonly store: VaultStore, private readonly key: CryptoKey, private readonly salt: string, private current: VaultData) {}
  get data(): VaultData { return this.current; }

  static async create(store: VaultStore, pass: string): Promise<Vault> {
    if (await store.get()) throw new Error("vault exists");
    const salt = crypto.getRandomValues(new Uint8Array(16));
    const v = new Vault(store, await derive(pass, salt), b64(salt), EMPTY);
    await v.save(EMPTY);
    return v;
  }
  static async unlock(store: VaultStore, pass: string): Promise<Vault> {
    const s = await store.get();
    if (!s) throw new Error("no vault");
    const key = await derive(pass, un64(s.salt));
    let plain: ArrayBuffer;
    try { plain = await crypto.subtle.decrypt({ name: "AES-GCM", iv: un64(s.iv), additionalData: AAD }, key, un64(s.data)); } catch { throw new WrongPassphrase(); }
    return new Vault(store, key, s.salt, { ...EMPTY, ...(JSON.parse(new TextDecoder().decode(plain)) as VaultData) });
  }
  async save(data: VaultData): Promise<void> {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const enc = await crypto.subtle.encrypt({ name: "AES-GCM", iv, additionalData: AAD }, this.key, new TextEncoder().encode(JSON.stringify(data)));
    await this.store.set({ v: 1, salt: this.salt, iv: b64(iv), data: b64(enc) });
    this.current = data;
  }
}

export const extensionStore: VaultStore = {
  get: async () => (await browser.storage.local.get("vault"))["vault"] as Stored | undefined,
  set: (v) => browser.storage.local.set({ vault: v }),
  clear: () => browser.storage.local.remove("vault"),
};
