import { describe, expect, it, beforeEach } from "vitest";
import { pick, randBytes, randFloat, randInt, sample, shuffle } from "../src/crypto/random";
import {
  HistoryVault,
  VAULT_STORAGE_KEY,
  decryptPayload,
  encryptPayload,
  pruneExpiredEntries,
} from "../src/crypto/vault";

describe("CSPRNG primitives", () => {
  it("randInt respects strict bounds [0, n) and exhibits roughly uniform distribution", () => {
    const buckets = new Array(10).fill(0);
    const trials = 10_000;
    for (let i = 0; i < trials; i++) {
      const val = randInt(10);
      expect(val).toBeGreaterThanOrEqual(0);
      expect(val).toBeLessThan(10);
      expect(Number.isInteger(val)).toBe(true);
      buckets[val]++;
    }
    // Chi-squared goodness-of-fit test (df=9, critical p=0.001 is 27.88)
    const expected = trials / 10;
    const chiSq = buckets.reduce(
      (acc, count) => acc + Math.pow(count - expected, 2) / expected,
      0
    );
    expect(chiSq).toBeLessThan(35);
  });

  it("randFloat returns values in [0, 1) and randBytes returns exact byte length", () => {
    for (let i = 0; i < 200; i++) {
      const f = randFloat();
      expect(f).toBeGreaterThanOrEqual(0);
      expect(f).toBeLessThan(1);
    }
    expect(randBytes(32)).toHaveLength(32);
    expect(randBytes(0)).toHaveLength(0);
  });

  it("pick handles unicode surrogate strings intact, shuffle & sample preserve elements", () => {
    const emojis = "🔒🔑✨⭐";
    for (let i = 0; i < 30; i++) {
      const ch = pick(emojis);
      expect(["🔒", "🔑", "✨", "⭐"]).toContain(ch);
    }
    const base = [1, 2, 3, 4, 5, 6, 7, 8];
    expect(shuffle(base).toSorted((a, b) => a - b)).toEqual(base);
    const sampled = sample(base, 4);
    expect(sampled).toHaveLength(4);
    expect(new Set(sampled).size).toBe(4);
  });
});

describe("Encrypted History Vault (Web Crypto AES-256-GCM + PBKDF2)", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("encrypts and decrypts entries round-trip and rejects wrong PIN", async () => {
    const entries = [
      { id: "1", type: "password" as const, value: "S3cure!Pass#99", entropy: 92, ts: Date.now() },
      { id: "2", type: "secrets" as const, value: "sk_live_abc123", entropy: 140, ts: Date.now() },
    ];
    const envelope = await encryptPayload(entries, "my-secret-pin", "24h");
    expect(envelope.alg).toBe("AES-256-GCM");
    expect(envelope.ciphertext).not.toContain("S3cure!Pass#99");

    const decrypted = await decryptPayload(envelope, "my-secret-pin");
    expect(decrypted.entries).toEqual(entries);

    await expect(decryptPayload(envelope, "wrong-pin")).rejects.toThrow();
  });

  it("persists ciphertext only (zero plaintext) and panicWipe destroys all storage", async () => {
    const vault = new HistoryVault();
    await vault.setupPin("vault-1234", "24h");
    await vault.addEntry("password", "UniqueSecretValue!2027", 104);

    const stored = localStorage.getItem(VAULT_STORAGE_KEY);
    expect(stored).toBeTruthy();
    expect(stored).not.toContain("UniqueSecretValue!2027");

    vault.lock();
    expect(vault.getEntries()).toHaveLength(0);

    const unlocked = await vault.unlock("vault-1234");
    expect(unlocked).toHaveLength(1);
    expect(unlocked[0].value).toBe("UniqueSecretValue!2027");

    vault.panicWipe();
    expect(localStorage.getItem(VAULT_STORAGE_KEY)).toBeNull();
    expect(vault.getEntries()).toHaveLength(0);
  });

  it("syncs with another tab: reloads its entries and cannot resurrect a wiped vault", async () => {
    const a = new HistoryVault();
    await a.setupPin("tabs-1234", "24h");
    const b = new HistoryVault();
    await b.unlock("tabs-1234");

    await a.addEntry("password", "FromTabA", 80);
    expect(await b.syncFromStorage()).toBe("reloaded");
    await b.addEntry("password", "FromTabB", 80);
    const fresh = new HistoryVault();
    expect((await fresh.unlock("tabs-1234")).map((e) => e.value)).toEqual(["FromTabB", "FromTabA"]);

    a.panicWipe();
    expect(await b.syncFromStorage()).toBe("wiped");
    await b.addEntry("password", "AfterWipe", 80);
    expect(b.hasPersistedVault()).toBe(false);
  });

  it("a remote panic wipe only forgets memory and keeps a newer vault", async () => {
    const a = new HistoryVault();
    await a.setupPin("tabs-1234", "24h");
    await a.addEntry("password", "Newer", 80);
    const b = new HistoryVault();
    await b.unlock("tabs-1234");
    b.forgetInMemory();
    expect(b.isUnlocked()).toBe(false);
    expect(a.hasPersistedVault()).toBe(true);
  });

  it("discards a reload that finishes after the tab was wiped", async () => {
    const a = new HistoryVault();
    await a.setupPin("tabs-1234", "24h");
    await a.addEntry("password", "Secret", 80);
    const b = new HistoryVault();
    await b.unlock("tabs-1234");
    const pending = b.syncFromStorage();
    b.panicWipe();
    expect(await pending).toBe("unchanged");
    expect(b.getEntries()).toEqual([]);
  });

  it("keeps entries generated while locked when the vault is unlocked", async () => {
    const vault = new HistoryVault();
    await vault.setupPin("vault-5678", "24h");
    await vault.addEntry("password", "SavedBeforeLock", 80);
    vault.lock();
    await vault.addEntry("passphrase", "Made-While-Locked", 70);

    const unlocked = await vault.unlock("vault-5678");
    expect(unlocked.map((e) => e.value)).toEqual(["Made-While-Locked", "SavedBeforeLock"]);

    vault.lock();
    expect((await vault.unlock("vault-5678")).map((e) => e.value)).toContain("Made-While-Locked");
    vault.panicWipe();
  });

  it("prunes expired entries based on TTL", () => {
    const now = Date.now();
    const list = [
      { id: "fresh", type: "password" as const, value: "a", ts: now - 5 * 60 * 1000 },
      { id: "stale", type: "password" as const, value: "b", ts: now - 20 * 60 * 1000 },
    ];
    const pruned = pruneExpiredEntries(list, "15m", now);
    expect(pruned.map((e) => e.id)).toEqual(["fresh"]);
  });
});
