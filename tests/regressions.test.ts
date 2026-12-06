import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { generatePassword } from "../src/generators/password";
import { generatePassphrase, parseWordlistText, setWordlistForTest } from "../src/generators/passphrase";
import { generatePronounceable } from "../src/generators/pronounceable";
import { apiKeyTokenLength, generateSecret } from "../src/generators/secrets";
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
