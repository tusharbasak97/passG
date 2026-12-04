import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_PASSWORD_OPTIONS,
  PASSWORD_LENGTH_SETTINGS,
  generatePassword,
} from "../src/generators/password";
import { generatePassphrase, parseWordlistText, setWordlistForTest } from "../src/generators/passphrase";
import { generatePronounceable } from "../src/generators/pronounceable";
import { generateSecret, isWeakPin } from "../src/generators/secrets";
import { generateUsername } from "../src/generators/username";
import { generateBatch, formatBatchExport } from "../src/generators/batch";
import { splitGraphemes } from "../src/utils/phonetic";
import { isSafePrintableChar } from "../src/utils/sanitizer";

describe("Password Engine 2.0", () => {
  it("uses v1 mode-specific length defaults and bounds", () => {
    const res = generatePassword();
    expect(DEFAULT_PASSWORD_OPTIONS.length).toBe(12);
    expect(PASSWORD_LENGTH_SETTINGS.basic).toEqual({
      min: 10,
      max: 20,
      default: 12,
      presets: [10, 12, 14, 16, 18, 20],
    });
    expect(PASSWORD_LENGTH_SETTINGS.advanced).toEqual({
      min: 8,
      max: 18,
      default: 10,
      presets: [8, 10, 12, 14, 16, 18],
    });
    expect(splitGraphemes(res.value)).toHaveLength(12);
  });

  it("generates exact requested lengths (8, 16, 128) in basic mode without lookalikes", () => {
    for (const length of [8, 16, 64, 128]) {
      const res = generatePassword({ length, mode: "basic", excludeLookalikes: true });
      expect(splitGraphemes(res.value)).toHaveLength(length);
      expect(res.value).not.toMatch(/[il1Lo0O]/);
      expect(res.value).toMatch(/[a-z]/);
      expect(res.value).toMatch(/[A-Z]/);
      expect(res.value).toMatch(/[0-9]/);
    }
  });

  it("samples with replacement (repeats become natural across long outputs)", () => {
    const res = generatePassword({ length: 128, mode: "basic" });
    expect(res.value.length).toBe(128);
    expect(new Set(res.value).size).toBeLessThan(128);
  });

  it("respects excluded symbols and produces zero unsafe control/BiDi chars in universal mode", () => {
    const emojis = ["🔒", "✨", "⚡", "🔥"];
    for (let i = 0; i < 20; i++) {
      const res = generatePassword(
        {
          length: 32,
          mode: "advanced",
          symbols: true,
          extendedSymbols: true,
          nonLatin: true,
          emoji: true,
          excludeSymbols: "@#$%!~",
        },
        emojis
      );
      const tokens = splitGraphemes(res.value);
      expect(tokens).toHaveLength(32);
      for (const ch of tokens) {
        expect("@#$%!~").not.toContain(ch);
        expect(isSafePrintableChar(ch)).toBe(true);
      }
    }
  });

  it("falls back safely when every character set is disabled", () => {
    const res = generatePassword({
      length: 14,
      mode: "advanced",
      lowercase: false,
      uppercase: false,
      numbers: false,
      symbols: false,
      extendedSymbols: false,
      nonLatin: false,
      emoji: false,
    });
    expect(res.value).toHaveLength(14);
    expect(res.report.entropy).toBeGreaterThan(60);
  });
});

describe("Passphrase 2.0 & Wordlists", () => {
  it("parses EFF Large, EFF Short, BIP-39, and sanitized emojis.txt cleanly", () => {
    const root = process.cwd();
    const effLarge = parseWordlistText(
      fs.readFileSync(path.join(root, "public/assets/data/eff_large_wordlist.txt"), "utf8")
    );
    const effShort = parseWordlistText(
      fs.readFileSync(path.join(root, "public/assets/data/eff_short_wordlist.txt"), "utf8")
    );
    const bip39 = parseWordlistText(
      fs.readFileSync(path.join(root, "public/assets/data/bip39_wordlist.txt"), "utf8")
    );
    const emojis = fs
      .readFileSync(path.join(root, "public/assets/data/emojis.txt"), "utf8")
      .split(/\r?\n/)
      .filter((s) => s.length > 0);

    expect(effLarge).toHaveLength(7776);
    expect(effShort).toHaveLength(1296);
    expect(bip39).toHaveLength(2048);
    expect(emojis.length).toBeGreaterThan(1000);
    for (const e of emojis) {
      expect(e.trim().length).toBeGreaterThan(0);
      expect(isSafePrintableChar(e)).toBe(true);
    }

    setWordlistForTest("eff-large", effLarge);
  });

  it("generates exact word count with custom separator and casing", async () => {
    const res = await generatePassphrase({
      wordCount: 6,
      wordlist: "eff-large",
      separator: "hyphen",
      casing: "lower",
      entropicShuffle: true,
    });
    const parts = res.value.split("-");
    expect(parts).toHaveLength(6);
    expect(res.value).toBe(res.value.toLowerCase());
    expect(res.report.entropy).toBe(Math.round(6 * Math.log2(7776)));
  });
});

describe("Pronounceable, Developer Secrets, Username & Batch", () => {
  it("generates pronounceable credentials with accurate entropy", () => {
    const res = generatePronounceable({
      syllableCount: 4,
      includeDigits: true,
      includeSymbol: true,
      capitalize: true,
      separator: "-",
    });
    expect(res.blocks).toHaveLength(4);
    expect(res.value.endsWith("!") || /[!@#$%&*?+]$/.test(res.value)).toBe(true);
    expect(res.report.entropy).toBeGreaterThan(40);
  });

  it("generates valid UUID v4, UUID v7, Hex, Base64URL, WPA3, Smart PIN, and Recovery Grid", () => {
    const v4 = generateSecret({ kind: "uuid-v4" });
    expect(v4.value).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    const v7 = generateSecret({ kind: "uuid-v7" });
    expect(v7.value).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    const hex256 = generateSecret({ kind: "hex", bitStrength: 256 });
    expect(hex256.value).toMatch(/^[0-9a-f]{64}$/);
    expect(hex256.report.entropy).toBe(256);

    const b64 = generateSecret({ kind: "base64url", bitStrength: 256 });
    expect(b64.value).toMatch(/^[A-Za-z0-9_-]{43}$/);

    const wpa3 = generateSecret({ kind: "wpa3" });
    expect(wpa3.value).toHaveLength(63);

    expect(isWeakPin("1111")).toBe(true);
    expect(isWeakPin("123456")).toBe(true);
    expect(isWeakPin("9876")).toBe(true);
    for (let i = 0; i < 30; i++) {
      const pin = generateSecret({ kind: "pin", pinLength: 6 });
      expect(pin.value).toMatch(/^\d{6}$/);
      expect(isWeakPin(pin.value)).toBe(false);
    }

    const grid = generateSecret({ kind: "recovery-grid", recoveryCount: 10 });
    expect(grid.items).toHaveLength(10);
    expect(new Set(grid.items).size).toBe(10);
  });

  it("sanitizes unsafe keywords and enforces platform rules in Username Studio", () => {
    const xss = generateUsername({ keyword: "<script>alert(1)</script>", styles: ["random"] });
    expect(xss).not.toMatch(/[<>()]/);

    const gh = generateUsername({ keyword: "Tushar__Basak!!", styles: ["custom"], pattern: "{kw}--{2d}", platform: "github" });
    expect(gh).toMatch(/^[a-zA-Z0-9]([a-zA-Z0-9-]{0,37}[a-zA-Z0-9])?$/);
    expect(gh).not.toContain("--");

    const dc = generateUsername({ keyword: "Tushar..Basak", styles: ["professional"], platform: "discord" });
    expect(dc).toMatch(/^[a-z0-9_.]{2,32}$/);
    expect(dc).not.toContain("..");

    const xHandle = generateUsername({ keyword: "Tushar Basak", styles: ["gamer"], platform: "x" });
    expect(xHandle).toMatch(/^[a-zA-Z0-9_]{4,15}$/);
  });

  it("generates unique batches and safe .csv / .env / encrypted .json exports", async () => {
    const items = await generateBatch(10, () => {
      const r = generatePassword({ length: 16 });
      return { value: r.value, entropy: r.report.entropy };
    });
    expect(items).toHaveLength(10);
    expect(new Set(items.map((i) => i.value)).size).toBe(10);

    const envExport = await formatBatchExport(items, "password", "env");
    expect(envExport.content.split("\n").filter(Boolean)).toHaveLength(10);

    const encExport = await formatBatchExport(items, "password", "encrypted-json", "batch-pass-2027");
    const parsed = JSON.parse(encExport.content);
    expect(parsed.alg).toBe("AES-256-GCM");
  });
});
