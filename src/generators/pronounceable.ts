import { pick, randInt } from "../crypto/random";
import { buildReport, type EntropyReport } from "../crypto/entropy";

/**
 * Pronounceable / Syllabic Password Generator:
 * Produces readable alternating consonant-vowel syllable blocks with optional
 * capitalization, digits, and symbol endings (e.g., `Kavo-74-Muri-Zex!`).
 */

export interface PronounceableOptions {
  syllableCount: number; // 3 to 8 blocks
  includeDigits: boolean;
  includeSymbol: boolean;
  capitalize: boolean;
  separator: "-" | "_" | "." | "";
}

export const DEFAULT_PRONOUNCEABLE_OPTIONS: PronounceableOptions = {
  syllableCount: 5,
  includeDigits: true,
  includeSymbol: true,
  capitalize: true,
  separator: "-",
};

// Clear pronounceable consonants & vowels (avoiding ambiguous 'q', 'c', 'x' onsets)
const ONSETS = Array.from("bdfghjklmnprstvwz"); // 17
const VOWELS = Array.from("aeiou"); // 5
const CODAS = Array.from("bdfgklmnprstxz"); // 14
const SYMBOLS = "!@#$%&*?+";
const DIGITS = "0123456789";

export interface PronounceableResult {
  value: string;
  blocks: string[];
  report: EntropyReport;
}

export function generatePronounceable(
  partialOptions: Partial<PronounceableOptions> = {}
): PronounceableResult {
  const opts: PronounceableOptions = {
    ...DEFAULT_PRONOUNCEABLE_OPTIONS,
    ...partialOptions,
  };
  const count = Math.min(Math.max(Math.round(opts.syllableCount), 3), 8);

  const blocks: string[] = [];
  let entropyBits = 0;

  // Each syllable alternates CV-CV (4 chars) or CVC (3 chars) deterministically by block parity
  // Parity keeps exact combinatorial search space unambiguous
  const cvCombo = ONSETS.length * VOWELS.length; // 85
  const cvcCombo = ONSETS.length * VOWELS.length * CODAS.length; // 1190

  for (let i = 0; i < count; i++) {
    let block = "";
    if (i % 2 === 0) {
      // Two-syllable CV+CV block (e.g., "kavo")
      block =
        pick(ONSETS) +
        pick(VOWELS) +
        pick(ONSETS) +
        pick(VOWELS);
      entropyBits += Math.log2(cvCombo * cvCombo);
    } else {
      // CVC syllable (e.g., "zex")
      block = pick(ONSETS) + pick(VOWELS) + pick(CODAS);
      entropyBits += Math.log2(cvcCombo);
    }

    if (opts.capitalize && (i === 0 || randInt(2) === 1)) {
      block = block.charAt(0).toUpperCase() + block.slice(1);
    }
    if (opts.capitalize && i > 0) {
      entropyBits += 1;
    }
    blocks.push(block);
  }

  let digitToken = "";
  if (opts.includeDigits) {
    digitToken = String(randInt(90) + 10); // 10-99 (90 combos)
    entropyBits += Math.log2(90);
  }

  let symbolToken = "";
  if (opts.includeSymbol) {
    symbolToken = pick(SYMBOLS);
    entropyBits += Math.log2(SYMBOLS.length);
  }

  const parts = [...blocks];
  if (digitToken) {
    const insertAt = Math.min(1, parts.length);
    parts.splice(insertAt, 0, digitToken);
  }

  const sep = opts.separator;
  let value = parts.join(sep);
  if (symbolToken) {
    value += symbolToken;
  }

  // Ensure digit coverage even if user toggled digits off? No, respect exact user options.
  void DIGITS;

  const report = buildReport(entropyBits, cvCombo);
  return { value, blocks, report };
}
