import { randBytes, randInt, shuffle } from "../crypto/random";
import { buildReport, calculateUniformEntropy, log2BigInt, type EntropyReport } from "../crypto/entropy";
import { getJSONArray, setJSON } from "../utils/storage";
import { isSafePrintableChar, sanitizeExcludedSymbols } from "../utils/sanitizer";

/**
 * Password Engine 2.0:
 * - Sampling WITH replacement via CSPRNG `randInt()`, guaranteeing >= 1 character
 *   from each active class before filling remaining slots uniformly and shuffling.
 * - Curated printable non-Latin character pool (zero unassigned/BiDi/control code points).
 * - Sanitized single-codepoint emoji pool.
 */

export const PASSWORD_LENGTH_SETTINGS = {
  basic: { min: 10, max: 20, default: 12, presets: [10, 12, 14, 16, 18, 20] as const },
  advanced: { min: 8, max: 18, default: 10, presets: [8, 10, 12, 14, 16, 18] as const },
} as const;

export const PASSWORD_LENGTH_MIN = 8;
export const PASSWORD_LENGTH_MAX = 128;
export const PASSWORD_LENGTH_DEFAULT = PASSWORD_LENGTH_SETTINGS.basic.default;

export interface PasswordOptions {
  length: number;
  mode: "basic" | "advanced";
  excludeLookalikes: boolean;
  lowercase: boolean;
  uppercase: boolean;
  numbers: boolean;
  symbols: boolean;
  extendedSymbols: boolean;
  nonLatin: boolean;
  emoji: boolean;
  excludeSymbols: string;
}

export const DEFAULT_PASSWORD_OPTIONS: PasswordOptions = {
  length: PASSWORD_LENGTH_DEFAULT,
  mode: "basic",
  excludeLookalikes: true,
  lowercase: true,
  uppercase: true,
  numbers: true,
  symbols: true,
  extendedSymbols: true,
  nonLatin: false,
  emoji: false,
  excludeSymbols: "",
};

const LOOKALIKES = new Set(["i", "I", "l", "L", "1", "|", "o", "O", "0"]);

const LOWERCASE_CHARS = Array.from("abcdefghijklmnopqrstuvwxyz");
const UPPERCASE_CHARS = Array.from("ABCDEFGHIJKLMNOPQRSTUVWXYZ");
const NUMBER_CHARS = Array.from("0123456789");
const SYMBOL_CHARS = Array.from("!@#$%^&*+-_=?:|");
const EXTENDED_SYMBOL_CHARS = Array.from("~`^[]{}()<>/\\;.,'\"");

/** Curated printable non-Latin characters across Greek, Cyrillic, Latin-1, Small Caps, Math, and Kana. */
const CURATED_NON_LATIN_CHARS: readonly string[] = Array.from(
  // Latin-1 & Latin Extended printable letters
  "ÀÁÂÃÄÅÆÇÈÉÊËÌÍÎÏÐÑÒÓÔÕÖØÙÚÛÜÝÞßàáâãäåæçèéêëìíîïðñòóôõöøùúûüýþÿĀāĆćČčĐđĒēĘęĞğĪīİıŁłŃńŌōŐőŒœŚśŞşŠšŤťŪūŮůŰűŹźŻżŽž" +
    // Greek letters (printable uppercase & lowercase, excluding deprecated/unassigned)
    "ΑΒΓΔΕΖΗΘΙΚΛΜΝΞΟΠΡΣΤΥΦΧΨΩαβγδεζηθικλμνξοπρςστυφχψω" +
    // Cyrillic printable letters
    "АБВГДЕЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯабвгдежзийклмнопрстуфхцчшщъыьэюя" +
    // Small caps & phonetic/math printable symbols
    "ᴀʙᴄᴅᴇꜰɢʜɪᴊᴋʟᴍɴᴏᴘʀꜱᴛᴜᴠᴡʏᴢ" +
    "±×÷∀∂∃∅∆∇∈∉∋∏∑−√∞∧∨∩∪∫≈≠≡≤≥⊕⊗⊥⋅" +
    // Hiragana & Katakana printable syllables
    "あいうえおかきくけこさしすせそたちつてとなにぬねのはひふへほまみむめもやゆよらりるれろわをん" +
    "アイウエオカキクケコサシスセソタチツテトナニヌネノハヒフヘホマミムメモヤユヨラリルレロワヲン"
).filter(isSafePrintableChar);

/** Reliable cross-platform symbol/emoji fallback (zero ZWJ or skin-tone modifiers). */
const DEFAULT_EMOJI_CHARS: readonly string[] = Array.from(
  "🔒🔑🛡⚡⭐☀❄✨🎯🔥🚀🧭💎🎲🎵⚙☕✈✅⚠"
);

const EMOJI_CACHE_KEY = "passg_emojis_v15";
let loadedEmojis: string[] | null = null;

/** Check whether a glyph renders distinctly from missing-glyph tofu on current browser canvas. */
function filterRenderableEmojis(candidates: readonly string[]): string[] {
  if (typeof document === "undefined") return [...candidates];
  try {
    const canvas = document.createElement("canvas");
    canvas.width = 24;
    canvas.height = 24;
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) return [...candidates];

    ctx.font = "18px sans-serif";
    ctx.textBaseline = "top";
    const renderBytes = (ch: string): string => {
      ctx.clearRect(0, 0, 24, 24);
      ctx.fillText(ch, 2, 2);
      return Array.from(ctx.getImageData(0, 0, 24, 24).data).join(",");
    };

    const tofuSampleA = renderBytes("\u{10FFFD}");
    const tofuSampleB = renderBytes("\u{10FFFC}");
    const emptySample = renderBytes("");

    const verified = candidates.filter((ch) => {
      const w = ctx.measureText(ch).width;
      if (w <= 0) return false;
      const bmp = renderBytes(ch);
      return bmp !== emptySample && bmp !== tofuSampleA && bmp !== tofuSampleB;
    });

    return verified.length >= 16 ? verified : [...DEFAULT_EMOJI_CHARS];
  } catch {
    return [...candidates];
  }
}

/** Fetch and cache sanitized single-codepoint emojis from `/assets/data/emojis.txt`. */
export async function loadEmojis(): Promise<string[]> {
  if (loadedEmojis && loadedEmojis.length > 0) return loadedEmojis;

  const cached = getJSONArray<string>(EMOJI_CACHE_KEY);
  if (cached.length > 0) {
    loadedEmojis = cached;
    return loadedEmojis;
  }

  try {
    const response = await fetch("/assets/data/emojis.txt");
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const text = await response.text();
    const parsed = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && isSafePrintableChar(line));

    const verified = filterRenderableEmojis(parsed);
    loadedEmojis = verified.length > 0 ? verified : [...DEFAULT_EMOJI_CHARS];
    setJSON(EMOJI_CACHE_KEY, loadedEmojis);
  } catch {
    loadedEmojis = [...DEFAULT_EMOJI_CHARS];
  }

  return loadedEmojis;
}

export interface PasswordResult {
  value: string;
  poolSize: number;
  length: number;
  report: EntropyReport;
}

function clampLength(len: number): number {
  if (!Number.isFinite(len)) return PASSWORD_LENGTH_DEFAULT;
  return Math.min(Math.max(Math.round(len), PASSWORD_LENGTH_MIN), PASSWORD_LENGTH_MAX);
}

/**
 * Generate a password with replacement using CSPRNG `randInt()`, guaranteeing
 * at least 1 character from each enabled pool and shuffling via Fisher-Yates.
 */
export function generatePassword(
  partialOptions: Partial<PasswordOptions> = {},
  customEmojiPool?: readonly string[]
): PasswordResult {
  const opts: PasswordOptions = { ...DEFAULT_PASSWORD_OPTIONS, ...partialOptions };
  const length = clampLength(opts.length);
  const excludeSet = new Set(Array.from(sanitizeExcludedSymbols(opts.excludeSymbols)));

  const filterPool = (chars: readonly string[], applyLookalikeFilter = false): string[] =>
    chars.filter((ch) => {
      if (excludeSet.has(ch)) return false;
      if (applyLookalikeFilter && opts.excludeLookalikes && LOOKALIKES.has(ch)) {
        return false;
      }
      return true;
    });

  const pools: string[][] = [];

  if (opts.mode === "basic") {
    const lower = filterPool(LOWERCASE_CHARS, true);
    const upper = filterPool(UPPERCASE_CHARS, true);
    const nums = filterPool(NUMBER_CHARS, true);
    const syms = filterPool(SYMBOL_CHARS, true);
    if (lower.length) pools.push(lower);
    if (upper.length) pools.push(upper);
    if (nums.length) pools.push(nums);
    if (syms.length) pools.push(syms);
  } else {
    const lower = opts.lowercase ? filterPool(LOWERCASE_CHARS, true) : [];
    const upper = opts.uppercase ? filterPool(UPPERCASE_CHARS, true) : [];
    const nums = opts.numbers ? filterPool(NUMBER_CHARS, true) : [];
    const syms = opts.symbols ? filterPool(SYMBOL_CHARS, true) : [];
    const extSyms = opts.extendedSymbols ? filterPool(EXTENDED_SYMBOL_CHARS, false) : [];
    const nonLatin = opts.nonLatin ? filterPool(CURATED_NON_LATIN_CHARS, false) : [];
    const emojiSource =
      customEmojiPool ??
      (loadedEmojis && loadedEmojis.length > 0 ? loadedEmojis : DEFAULT_EMOJI_CHARS);
    const emojis = opts.emoji ? filterPool(emojiSource, false) : [];

    if (lower.length) pools.push(lower);
    if (upper.length) pools.push(upper);
    if (nums.length) pools.push(nums);
    if (syms.length) pools.push(syms);
    if (extSyms.length) pools.push(extSyms);
    if (nonLatin.length) pools.push(nonLatin);
    if (emojis.length) pools.push(emojis);
  }

  // Fallback if user disabled every pool or excluded every character
  if (pools.length === 0) {
    pools.push(
      filterPool(LOWERCASE_CHARS, true),
      filterPool(UPPERCASE_CHARS, true),
      filterPool(NUMBER_CHARS, true)
    );
  }

  const combinedPool = Array.from(new Set(pools.flat()));
  const poolSize = combinedPool.length;

  let value: string;
  let report: EntropyReport;
  if (length >= pools.length) {
    const space = new ClassCoverageSpace(pools, combinedPool);
    value = space.sample(length);
    report = buildReport(log2BigInt(space.count(length, 0)), poolSize);
  } else {
    value = guaranteedClassFill(pools, combinedPool, length);
    report = calculateUniformEntropy(poolSize, length);
  }

  return { value, poolSize, length, report };
}

/** Used when there are more classes than positions: picks `length` distinct classes. */
function guaranteedClassFill(pools: string[][], combinedPool: string[], length: number): string {
  const orderedPools = length < pools.length ? shuffle(pools).slice(0, length) : pools;
  const outputChars = orderedPools.map((pool) => pool[randInt(pool.length)]);
  while (outputChars.length < length) {
    outputChars.push(combinedPool[randInt(combinedPool.length)]);
  }
  return shuffle(outputChars).join("");
}

/** Uniform CSPRNG integer in [0, max) for BigInt bounds (rejection sampling on whole bytes). */
function randBigIntBelow(max: bigint): bigint {
  const bits = max.toString(2).length;
  const bytes = Math.ceil(bits / 8);
  const topMask = (1 << (bits - (bytes - 1) * 8)) - 1;
  for (;;) {
    const buf = randBytes(bytes);
    buf[0] &= topMask;
    let n = 0n;
    for (const b of buf) n = (n << 8n) | BigInt(b);
    if (n < max) return n;
  }
}

/**
 * Strings over `combinedPool` that contain >= 1 char of every class. `count` is exact
 * (inclusion-exclusion); `sample` draws uniformly from that set one position at a time.
 */
class ClassCoverageSpace {
  private readonly groups: { mask: number; chars: string[] }[];
  private readonly allowed: bigint[];
  private readonly full: number;
  private readonly memo = new Map<string, bigint>();
  private readonly pow = new Map<number, bigint[]>();

  constructor(pools: readonly (readonly string[])[], combinedPool: readonly string[]) {
    this.full = (1 << pools.length) - 1;
    const byMask = new Map<number, string[]>();
    for (const c of combinedPool) {
      let mask = 0;
      pools.forEach((pool, i) => {
        if (pool.includes(c)) mask |= 1 << i;
      });
      const list = byMask.get(mask) ?? [];
      list.push(c);
      byMask.set(mask, list);
    }
    this.groups = [...byMask].map(([mask, chars]) => ({ mask, chars }));
    this.allowed = Array.from({ length: this.full + 1 }, (_, banned) =>
      BigInt(this.groups.reduce((n, g) => (g.mask & banned ? n : n + g.chars.length), 0))
    );
  }

  private power(banned: number, r: number): bigint {
    let row = this.pow.get(banned);
    if (!row) {
      row = [1n];
      this.pow.set(banned, row);
    }
    while (row.length <= r) row.push(row[row.length - 1] * this.allowed[banned]);
    return row[r];
  }

  /** Number of length-r completions that cover every class not already in `covered`. */
  count(r: number, covered: number): bigint {
    const key = `${r},${covered}`;
    const hit = this.memo.get(key);
    if (hit !== undefined) return hit;
    const missing = this.full & ~covered;
    let total = 0n;
    for (let sub = missing; ; sub = (sub - 1) & missing) {
      let parity = 0;
      for (let m = sub; m; m &= m - 1) parity ^= 1;
      total += parity ? -this.power(sub, r) : this.power(sub, r);
      if (sub === 0) break;
    }
    this.memo.set(key, total);
    return total;
  }

  sample(length: number): string {
    let covered = 0;
    let out = "";
    for (let pos = 0; pos < length; pos++) {
      const rem = length - pos - 1;
      const weights = this.groups.map(
        (g) => BigInt(g.chars.length) * this.count(rem, covered | g.mask)
      );
      let r = randBigIntBelow(weights.reduce((a, b) => a + b, 0n));
      let i = 0;
      while (r >= weights[i]) r -= weights[i++];
      const g = this.groups[i];
      out += g.chars[randInt(g.chars.length)];
      covered |= g.mask;
    }
    return out;
  }
}

/** log2 of the number of length-n strings over `combinedPool` containing >= 1 char of every class. */
export function classConstrainedEntropyBits(
  pools: readonly (readonly string[])[],
  combinedPool: readonly string[],
  length: number
): number {
  const total = new ClassCoverageSpace(pools, combinedPool).count(length, 0);
  return total > 0n ? log2BigInt(total) : 0;
}

/** Compute exact pool entropy for a given set of options without mutating state. */
export function getPasswordOptionPoolSize(
  partialOptions: Partial<PasswordOptions> = {},
  customEmojiPool?: readonly string[]
): number {
  return generatePassword({ ...partialOptions, length: 8 }, customEmojiPool).poolSize;
}
