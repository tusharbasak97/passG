import { randBytes } from "./random";
import { getString, setString, removeKey } from "../utils/storage";

/**
 * Web Crypto AES-256-GCM + PBKDF2-SHA256 Encrypted Local History Vault.
 * Raw secrets are never persisted in plaintext to `localStorage`.
 */

export type CredentialType =
  | "password"
  | "passphrase"
  | "pronounceable"
  | "secrets"
  | "username";

export type VaultTTL = "session" | "15m" | "24h" | "7d";

export interface VaultEntry {
  id: string;
  type: CredentialType;
  value: string;
  entropy?: number;
  ts: number;
}

export interface EncryptedEnvelope {
  app?: string;
  v: 2;
  kdf: "PBKDF2-SHA256";
  iter: number;
  alg: "AES-256-GCM";
  salt: string;
  iv: string;
  ciphertext: string;
  ttl: VaultTTL;
  updatedAt: number;
}

export const VAULT_STORAGE_KEY = "passg_vault_v2";
export const VAULT_TTL_KEY = "passg_vault_ttl_v2";
const LEGACY_HISTORY_KEY = "passg_history_v1";
const PBKDF2_ITERATIONS = 310_000;
const MAX_ENTRIES = 200;

export const TTL_MS: Record<VaultTTL, number | null> = {
  session: null,
  "15m": 15 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  "7d": 7 * 24 * 60 * 60 * 1000,
};

function getSubtle(): SubtleCrypto {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto SubtleCrypto API is unavailable.");
  }
  return subtle;
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function toArrayBuffer(view: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(view.byteLength);
  copy.set(view);
  return copy.buffer;
}

/** Derive a non-extractable AES-256-GCM CryptoKey from a user passphrase/PIN and salt. */
export async function deriveVaultKey(
  passphrase: string,
  salt: Uint8Array,
  iterations = PBKDF2_ITERATIONS
): Promise<CryptoKey> {
  const subtle = getSubtle();
  const encoder = new TextEncoder();
  const keyMaterial = await subtle.importKey(
    "raw",
    toArrayBuffer(encoder.encode(passphrase)),
    "PBKDF2",
    false,
    ["deriveKey"]
  );

  return subtle.deriveKey(
    {
      name: "PBKDF2",
      salt: toArrayBuffer(salt),
      iterations,
      hash: "SHA-256",
    },
    keyMaterial,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"]
  );
}

/** Encrypt entries using a derived AES-256-GCM key and fresh 96-bit IV. */
export async function encryptEntriesWithKey(
  entries: readonly VaultEntry[],
  key: CryptoKey,
  salt: Uint8Array,
  ttl: VaultTTL
): Promise<EncryptedEnvelope> {
  const subtle = getSubtle();
  const iv = randBytes(12);
  const plaintext = new TextEncoder().encode(JSON.stringify(entries));
  const cipherBuffer = await subtle.encrypt(
    { name: "AES-GCM", iv: toArrayBuffer(iv) },
    key,
    toArrayBuffer(plaintext)
  );

  return {
    app: "PassG",
    v: 2,
    kdf: "PBKDF2-SHA256",
    iter: PBKDF2_ITERATIONS,
    alg: "AES-256-GCM",
    salt: bytesToBase64(salt),
    iv: bytesToBase64(iv),
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
    ttl,
    updatedAt: Date.now(),
  };
}

/** Encrypt entries directly from a passphrase (used for encrypted JSON exports and setup). */
export async function encryptPayload(
  entries: readonly VaultEntry[],
  passphrase: string,
  ttl: VaultTTL = "7d"
): Promise<EncryptedEnvelope> {
  const salt = randBytes(16);
  const key = await deriveVaultKey(passphrase, salt);
  return encryptEntriesWithKey(entries, key, salt, ttl);
}

/** Decrypt an encrypted vault envelope using a passphrase/PIN. */
export async function decryptPayload(
  envelope: EncryptedEnvelope,
  passphrase: string
): Promise<{ entries: VaultEntry[]; key: CryptoKey; salt: Uint8Array }> {
  const salt = base64ToBytes(envelope.salt);
  const key = await deriveVaultKey(passphrase, salt, envelope.iter || PBKDF2_ITERATIONS);
  const entries = await decryptEntriesWithKey(envelope, key);
  return { entries, key, salt };
}

/** Decrypt an envelope with an already-derived key. */
export async function decryptEntriesWithKey(
  envelope: EncryptedEnvelope,
  key: CryptoKey
): Promise<VaultEntry[]> {
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);
  try {
    const plainBuffer = await getSubtle().decrypt(
      { name: "AES-GCM", iv: toArrayBuffer(iv) },
      key,
      toArrayBuffer(ciphertext)
    );
    const decoded = new TextDecoder("utf-8", { fatal: true }).decode(
      new Uint8Array(plainBuffer)
    );
    const parsed = JSON.parse(decoded);
    return Array.isArray(parsed) ? (parsed as VaultEntry[]) : [];
  } catch (err) {
    throw new Error("Incorrect Vault PIN or corrupted vault payload.", { cause: err });
  }
}

/** Filter out entries that have exceeded the active auto-burn TTL. */
export function pruneExpiredEntries(
  entries: readonly VaultEntry[],
  ttl: VaultTTL,
  now = Date.now()
): VaultEntry[] {
  const maxAge = TTL_MS[ttl];
  if (maxAge === null) {
    return [...entries].slice(0, MAX_ENTRIES);
  }
  return entries.filter((entry) => now - entry.ts < maxAge).slice(0, MAX_ENTRIES);
}

export class HistoryVault {
  private entries: VaultEntry[] = [];
  private activeKey: CryptoKey | null = null;
  private activeSalt: Uint8Array | null = null;
  private ttl: VaultTTL = "session";

  constructor() {
    // Purge any legacy plaintext history from v1 on startup
    removeKey(LEGACY_HISTORY_KEY);
    const savedTtl = getString(VAULT_TTL_KEY, "session") as VaultTTL;
    this.ttl = savedTtl in TTL_MS ? savedTtl : "session";
  }

  hasPersistedVault(): boolean {
    return getString(VAULT_STORAGE_KEY, "") !== "";
  }

  isUnlocked(): boolean {
    return this.activeKey !== null;
  }

  getTTL(): VaultTTL {
    return this.ttl;
  }

  async setTTL(nextTtl: VaultTTL): Promise<void> {
    this.ttl = nextTtl;
    setString(VAULT_TTL_KEY, nextTtl);
    this.entries = pruneExpiredEntries(this.entries, nextTtl);
    if (nextTtl === "session") {
      // Session-only TTL never leaves encrypted data in localStorage
      removeKey(VAULT_STORAGE_KEY);
      return;
    }
    if (this.activeKey && this.activeSalt) {
      await this.persist();
    }
  }

  getEntries(): VaultEntry[] {
    this.entries = pruneExpiredEntries(this.entries, this.ttl);
    return [...this.entries];
  }

  async addEntry(
    type: CredentialType,
    value: string,
    entropy?: number
  ): Promise<VaultEntry[]> {
    const entry: VaultEntry = {
      id: `${Date.now().toString(36)}-${bytesToBase64(randBytes(4))}`,
      type,
      value,
      entropy,
      ts: Date.now(),
    };
    this.entries = pruneExpiredEntries([entry, ...this.entries], this.ttl);
    if (this.ttl !== "session" && this.activeKey && this.activeSalt) {
      await this.persist();
    }
    return [...this.entries];
  }

  async setupPin(pin: string, ttl: VaultTTL = "24h"): Promise<void> {
    if (!pin || pin.length < 4) {
      throw new Error("Vault PIN must be at least 4 characters.");
    }
    const salt = randBytes(16);
    const key = await deriveVaultKey(pin, salt);
    this.activeSalt = salt;
    this.activeKey = key;
    this.ttl = ttl === "session" ? "24h" : ttl;
    setString(VAULT_TTL_KEY, this.ttl);
    await this.persist();
  }

  async unlock(pin: string): Promise<VaultEntry[]> {
    const raw = getString(VAULT_STORAGE_KEY, "");
    if (!raw) {
      await this.setupPin(pin, this.ttl === "session" ? "24h" : this.ttl);
      return [...this.entries];
    }
    const envelope = JSON.parse(raw) as EncryptedEnvelope;
    const { entries, key, salt } = await decryptPayload(envelope, pin);
    this.activeKey = key;
    this.activeSalt = salt;
    this.ttl = envelope.ttl in TTL_MS ? envelope.ttl : this.ttl;
    setString(VAULT_TTL_KEY, this.ttl);
    const knownIds = new Set(entries.map((e) => e.id));
    const unsaved = this.entries.filter((e) => !knownIds.has(e.id));
    const merged = pruneExpiredEntries([...unsaved, ...entries].sort((a, b) => b.ts - a.ts), this.ttl);
    this.entries = merged;
    if (unsaved.length > 0 || merged.length !== entries.length) {
      await this.persist();
    }
    return [...this.entries];
  }

  /**
   * Re-read the vault after another tab changed it. A removed blob (panic wipe, session TTL,
   * clear) drops this tab's key and entries so it cannot write the vault back; a re-keyed
   * blob locks this tab; otherwise entries are reloaded so later writes don't overwrite them.
   */
  async syncFromStorage(): Promise<"wiped" | "locked" | "reloaded" | "unchanged"> {
    const savedTtl = getString(VAULT_TTL_KEY, "session") as VaultTTL;
    const raw = getString(VAULT_STORAGE_KEY, "");
    if (!raw) {
      if (!this.activeKey) {
        this.ttl = savedTtl in TTL_MS ? savedTtl : "session";
        return "unchanged";
      }
      this.activeKey = null;
      this.activeSalt = null;
      this.entries = [];
      this.ttl = savedTtl in TTL_MS ? savedTtl : "session";
      return "wiped";
    }
    if (!this.activeKey || !this.activeSalt) {
      this.ttl = savedTtl in TTL_MS ? savedTtl : this.ttl;
      return "unchanged";
    }
    const key = this.activeKey;
    try {
      const envelope = JSON.parse(raw) as EncryptedEnvelope;
      if (envelope.salt !== bytesToBase64(this.activeSalt)) throw new Error("re-keyed");
      const entries = await decryptEntriesWithKey(envelope, key);
      // Discard if this tab was wiped, locked or re-keyed while decrypting.
      if (this.activeKey !== key) return "unchanged";
      this.ttl = envelope.ttl in TTL_MS ? envelope.ttl : this.ttl;
      this.entries = pruneExpiredEntries(entries, this.ttl);
      return "reloaded";
    } catch {
      if (this.activeKey !== key) return "unchanged";
      this.lock();
      return "locked";
    }
  }

  lock(): void {
    this.activeKey = null;
    this.activeSalt = null;
    this.entries = [];
  }

  async clearHistory(): Promise<void> {
    this.entries = [];
    if (this.hasPersistedVault() && this.activeKey && this.activeSalt && this.ttl !== "session") {
      await this.persist();
    } else {
      removeKey(VAULT_STORAGE_KEY);
    }
  }

  /** Drop this tab's key and entries without touching storage (another tab already wiped it). */
  forgetInMemory(): void {
    this.lock();
    const savedTtl = getString(VAULT_TTL_KEY, "session") as VaultTTL;
    this.ttl = savedTtl in TTL_MS ? savedTtl : "session";
  }

  /** Complete emergency wipe: forgets key, memory list, and encrypted localStorage blob. */
  panicWipe(): void {
    this.activeKey = null;
    this.activeSalt = null;
    this.entries = [];
    this.ttl = "session";
    removeKey(VAULT_STORAGE_KEY);
    removeKey(VAULT_TTL_KEY);
    removeKey(LEGACY_HISTORY_KEY);
  }

  private async persist(): Promise<void> {
    if (!this.activeKey || !this.activeSalt || this.ttl === "session") return;
    const envelope = await encryptEntriesWithKey(
      this.entries,
      this.activeKey,
      this.activeSalt,
      this.ttl
    );
    setString(VAULT_STORAGE_KEY, JSON.stringify(envelope));
  }
}
