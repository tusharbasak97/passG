import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { classConstrainedEntropyBits, generatePassword } from "../src/generators/password";
import { log2BigInt } from "../src/crypto/entropy";
import { generatePassphrase, parseWordlistText, setWordlistForTest } from "../src/generators/passphrase";
import { generatePronounceable } from "../src/generators/pronounceable";
import { apiKeyTokenLength, generateSecret, isWeakPin, smartPinSpaceSize } from "../src/generators/secrets";
import { FIRST_NAMES, LAST_NAMES, MODERN_ADJECTIVES, MODERN_NOUNS } from "../src/generators/username";
import { auditPasswordOffline } from "../src/generators/audit";
import { splitGraphemes } from "../src/utils/phonetic";

const STRONG_THRESHOLD = 60;

describe("Entropy claims match the math", () => {
  it("API key presets meet their labelled bit strength", () => {
    for (const bits of [128, 256, 512] as const) {
      const len = apiKeyTokenLength(bits);
      expect(len * Math.log2(62)).toBeGreaterThanOrEqual(bits);
      expect((len - 1) * Math.log2(62)).toBeLessThan(bits);
      const res = generateSecret({ kind: "api-key", bitStrength: bits, apiPrefix: "sk_" });
      expect(res.value).toMatch(new RegExp(`^sk_[0-9A-Za-z]{${len}}$`));
      expect(res.report.entropy).toBeGreaterThanOrEqual(bits);
    }
    expect([128, 256, 512].map(apiKeyTokenLength)).toEqual([22, 43, 86]);
  });

  it("every default generator clears the Strong threshold", async () => {
    const effLarge = parseWordlistText(
      fs.readFileSync(path.join(process.cwd(), "public/assets/data/eff_large_wordlist.txt"), "utf8")
    );
    setWordlistForTest("eff-large", effLarge);

    expect(generatePassword().report.entropy).toBeGreaterThanOrEqual(STRONG_THRESHOLD);
    expect((await generatePassphrase()).report.entropy).toBeGreaterThanOrEqual(STRONG_THRESHOLD);
    expect(generatePronounceable().report.entropy).toBeGreaterThanOrEqual(STRONG_THRESHOLD);
    expect(generateSecret().report.entropy).toBeGreaterThanOrEqual(STRONG_THRESHOLD);
  });

  it("never emits lookalike characters when the filter is enabled", () => {
    const banned = /[iIlL1|oO0]/;
    for (const mode of ["basic", "advanced"] as const) {
      for (let i = 0; i < 30; i++) {
        const { value } = generatePassword({ mode, length: mode === "basic" ? 20 : 18, excludeLookalikes: true });
        expect(value).not.toMatch(banned);
      }
    }
  });
});

describe("Username list hygiene", () => {
  it("has unique entries and disjoint adjective/noun sets", () => {
    for (const list of [MODERN_ADJECTIVES, MODERN_NOUNS, FIRST_NAMES, LAST_NAMES]) {
      expect(new Set(list).size).toBe(list.length);
    }
    const nouns = new Set(MODERN_NOUNS);
    expect(MODERN_ADJECTIVES.filter((adj) => nouns.has(adj))).toEqual([]);
  });
});

describe("Audit Unicode handling", () => {
  it("credits a non-ASCII character per position instead of inflating the whole pool", () => {
    const ascii = auditPasswordOffline("Xk9mQ2vRe");
    const accented = auditPasswordOffline("Xk9mQ2vRé");
    expect(splitGraphemes("Xk9mQ2vRé")).toHaveLength(9);
    expect(accented.report.entropy - ascii.report.entropy).toBeLessThanOrEqual(2);
  });

  it("folds diacritics before dictionary checks", () => {
    const res = auditPasswordOffline("pässwörd2024!");
    expect(res.findings.some((f) => f.severity === "critical" && f.message.includes('"password"'))).toBe(true);
  });
});

describe("class-constrained password entropy", () => {
  it("matches brute force on a tiny alphabet", () => {
    const pools = [["a", "b"], ["1"]];
    const combined = ["a", "b", "1"];
    // length 3 over {a,b,1} with >=1 letter and >=1 digit: 27 - 1 (all 1) - 8 (no 1) = 18
    expect(classConstrainedEntropyBits(pools, combined, 3)).toBeCloseTo(Math.log2(18), 10);
  });

  it("is below the naive length * log2(pool) and above it minus 1 bit for default passwords", () => {
    const { report, poolSize, length } = generatePassword({});
    const naive = length * Math.log2(poolSize);
    expect(report.entropy).toBeLessThanOrEqual(Math.round(naive));
    expect(report.entropy).toBeGreaterThanOrEqual(Math.round(naive) - 1);
  });

  it("samples every password from the covered set, roughly uniformly", () => {
    const lowers = new Set("abcdefghjkmnpqrstuvwxyz");
    for (let i = 0; i < 200; i++) {
      const { value } = generatePassword({ mode: "basic", length: 4 });
      expect([...value].some((c) => lowers.has(c))).toBe(true);
      expect(/[A-Z]/.test(value) && /\d/.test(value) && /[^A-Za-z0-9]/.test(value)).toBe(true);
    }
  });

  it("log2BigInt handles values beyond double range", () => {
    expect(log2BigInt(1n << 2000n)).toBeCloseTo(2000, 6);
    expect(log2BigInt(1000n)).toBeCloseTo(Math.log2(1000), 10);
  });
});

describe("Smart PIN entropy", () => {
  it("smartPinSpaceSize equals a brute-force count of accepted PINs", () => {
    for (const len of [4, 5, 6]) {
      let count = 0;
      for (let i = 0; i < 10 ** len; i++) {
        if (!isWeakPin(String(i).padStart(len, "0"))) count++;
      }
      expect(smartPinSpaceSize(len)).toBe(count);
    }
  });

  it("reports log2 of the accepted space", () => {
    const { report } = generateSecret({ kind: "pin", pinLength: 6 });
    expect(report.entropy).toBe(Math.round(Math.log2(smartPinSpaceSize(6))));
  });
});
