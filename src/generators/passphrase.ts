import { pick, randInt, shuffle } from "../crypto/random";
import { buildReport, type EntropyReport } from "../crypto/entropy";

/**
 * Passphrase 2.0 Generator:
 * - Selectable wordlists: EFF Large (7,776), EFF Short (1,296), BIP-39 (2,048).
 * - Direct CSPRNG `randInt(words.length)` draws (exact Diceware entropy).
 * - Custom separators and casing rules.
 */

export type WordlistId = "eff-large" | "eff-short" | "bip39";
export type PassphraseSeparator =
  | "space"
  | "hyphen"
  | "underscore"
  | "dot"
  | "digit-symbol";
export type PassphraseCasing = "lower" | "title" | "camel" | "upper" | "random";

export interface PassphraseOptions {
  wordCount: number;
  wordlist: WordlistId;
  separator: PassphraseSeparator;
  casing: PassphraseCasing;
  entropicShuffle: boolean;
}

export const DEFAULT_PASSPHRASE_OPTIONS: PassphraseOptions = {
  wordCount: 4,
  wordlist: "eff-large",
  separator: "digit-symbol",
  casing: "title",
  entropicShuffle: true,
};

const WORDLIST_PATHS: Record<WordlistId, string> = {
  "eff-large": "/assets/data/eff_large_wordlist.txt",
  "eff-short": "/assets/data/eff_short_wordlist.txt",
  bip39: "/assets/data/bip39_wordlist.txt",
};

export const WORDLIST_NOMINAL_SIZES: Record<WordlistId, number> = {
  "eff-large": 7776,
  "eff-short": 1296,
  bip39: 2048,
};

const FALLBACK_WORDS = [
  "abandon", "ability", "able", "about", "above", "absent", "absorb", "abstract",
  "absurd", "abuse", "access", "accident", "account", "accuse", "achieve", "acid",
  "acoustic", "acquire", "across", "action", "actor", "actual", "adapt", "address",
  "adjust", "admit", "adult", "advance", "advice", "anchor", "ancient", "angle",
];

const SEPARATOR_DIGITS = "0123456789";
const SEPARATOR_SYMBOLS = "!@#$%^&*+-_=?:|";
const SEPARATOR_COMBO_SPACE = SEPARATOR_DIGITS.length * SEPARATOR_SYMBOLS.length; // 150

const wordlistCache = new Map<WordlistId, string[]>();

/** Parse raw wordlist text (`<dice>\t<word>` or one word per line). */
export function parseWordlistText(text: string): string[] {
  return text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith("#"))
    .map((line) => line.split(/\s+/).pop() ?? "")
    .filter((word) => word.length > 0);
}

/** Load and cache a wordlist by ID. */
export async function loadWordlist(id: WordlistId = "eff-large"): Promise<string[]> {
  const cached = wordlistCache.get(id);
  if (cached && cached.length > 0) return cached;

  try {
    const response = await fetch(WORDLIST_PATHS[id]);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const words = parseWordlistText(await response.text());
    if (words.length === 0) throw new Error("Empty wordlist");
    wordlistCache.set(id, words);
    return words;
  } catch {
    return FALLBACK_WORDS;
  }
}

/** Inject preloaded words (used by unit tests without HTTP fetch). */
export function setWordlistForTest(id: WordlistId, words: string[]): void {
  wordlistCache.set(id, words);
}

function applyCasing(word: string, index: number, casing: PassphraseCasing): string {
  const lower = word.toLowerCase();
  switch (casing) {
    case "upper":
      return lower.toUpperCase();
    case "title":
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    case "camel":
      return index === 0 ? lower : lower.charAt(0).toUpperCase() + lower.slice(1);
    case "random":
      return randInt(2) === 1
        ? lower.charAt(0).toUpperCase() + lower.slice(1)
        : lower;
    case "lower":
    default:
      return lower;
  }
}

function entropicShuffle<T>(items: readonly T[]): T[] {
  if (items.length < 2) return [...items];
  let result = shuffle(items);
  const primeOffsets = [3, 5, 7];

  primeOffsets.forEach((prime, idx) => {
    const offset = prime % result.length;
    const rotated = result.slice(offset).concat(result.slice(0, offset));
    const tweaked = idx % 2 === 0 ? rotated.toReversed() : rotated;
    result = shuffle(tweaked);
  });

  return result;
}

export function calculatePassphraseEntropy(
  wordCount: number,
  dictSize: number,
  separator: PassphraseSeparator,
  casing: PassphraseCasing
): EntropyReport {
  const safeWords = Math.max(1, wordCount);
  const safeDict = Math.max(2, dictSize);
  let bits = safeWords * Math.log2(safeDict);

  if (separator === "digit-symbol" && safeWords > 1) {
    bits += (safeWords - 1) * Math.log2(SEPARATOR_COMBO_SPACE);
  }
  if (casing === "random") {
    bits += safeWords; // 1 extra bit per word (lower vs Title)
  }

  return buildReport(bits, safeDict);
}

export interface PassphraseResult {
  value: string;
  words: string[];
  dictSize: number;
  report: EntropyReport;
}

/** Generate a passphrase directly using independent `randInt()` Diceware draws. */
export async function generatePassphrase(
  partialOptions: Partial<PassphraseOptions> = {}
): Promise<PassphraseResult> {
  const opts: PassphraseOptions = { ...DEFAULT_PASSPHRASE_OPTIONS, ...partialOptions };
  const wordCount = Math.min(Math.max(Math.round(opts.wordCount), 3), 10);
  const words = await loadWordlist(opts.wordlist);

  // Direct Diceware draws (sampling WITH replacement for true log2(N)*k entropy)
  let drawn: string[] = [];
  for (let i = 0; i < wordCount; i++) {
    drawn.push(words[randInt(words.length)]);
  }

  if (opts.entropicShuffle) {
    drawn = entropicShuffle(drawn);
  }

  const formatted = drawn.map((word, idx) => applyCasing(word, idx, opts.casing));

  let value = "";
  if (opts.separator === "digit-symbol") {
    for (let i = 0; i < formatted.length; i++) {
      value += formatted[i];
      if (i < formatted.length - 1) {
        value += pick(SEPARATOR_DIGITS) + pick(SEPARATOR_SYMBOLS);
      }
    }
  } else {
    const sepMap: Record<Exclude<PassphraseSeparator, "digit-symbol">, string> = {
      space: " ",
      hyphen: "-",
      underscore: "_",
      dot: ".",
    };
    value = formatted.join(sepMap[opts.separator]);
  }

  const report = calculatePassphraseEntropy(
    wordCount,
    words.length,
    opts.separator,
    opts.casing
  );

  return { value, words: formatted, dictSize: words.length, report };
}
