/**
 * Grapheme segmentation, syntax classification, and NATO phonetic readout.
 */

export type TokenKind = "lower" | "upper" | "digit" | "symbol" | "unicode" | "space";

export interface OutputToken {
  char: string;
  kind: TokenKind;
}

const NATO_MAP: Record<string, string> = {
  a: "Alpha",
  b: "Bravo",
  c: "Charlie",
  d: "Delta",
  e: "Echo",
  f: "Foxtrot",
  g: "Golf",
  h: "Hotel",
  i: "India",
  j: "Juliet",
  k: "Kilo",
  l: "Lima",
  m: "Mike",
  n: "November",
  o: "Oscar",
  p: "Papa",
  q: "Quebec",
  r: "Romeo",
  s: "Sierra",
  t: "Tango",
  u: "Uniform",
  v: "Victor",
  w: "Whiskey",
  x: "X-ray",
  y: "Yankee",
  z: "Zulu",
};

const DIGIT_WORDS: Record<string, string> = {
  "0": "zero",
  "1": "one",
  "2": "two",
  "3": "three",
  "4": "four",
  "5": "five",
  "6": "six",
  "7": "seven",
  "8": "eight",
  "9": "nine",
};

const SYMBOL_WORDS: Record<string, string> = {
  "!": "exclamation",
  "@": "at",
  "#": "hash",
  $: "dollar",
  "%": "percent",
  "^": "caret",
  "&": "ampersand",
  "*": "asterisk",
  "+": "plus",
  "-": "hyphen",
  _: "underscore",
  "=": "equals",
  "?": "question",
  ":": "colon",
  ";": "semicolon",
  "|": "pipe",
  "~": "tilde",
  "`": "backtick",
  "[": "open-bracket",
  "]": "close-bracket",
  "{": "open-brace",
  "}": "close-brace",
  "(": "open-paren",
  ")": "close-paren",
  "<": "less-than",
  ">": "greater-than",
  "/": "slash",
  "\\": "backslash",
  ".": "dot",
  ",": "comma",
  "'": "apostrophe",
  '"': "quote",
};

const segmenter =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter("en", { granularity: "grapheme" })
    : null;

/** Split a string into visual grapheme clusters safely (handling emojis & astral code points). */
export function splitGraphemes(text: string): string[] {
  if (!text) return [];
  if (segmenter) {
    return Array.from(segmenter.segment(text), (s) => s.segment);
  }
  return Array.from(text);
}

/** Classify each grapheme for color-coded syntax highlighting in the output display. */
export function segmentOutputTokens(text: string): OutputToken[] {
  return splitGraphemes(text).map((char) => {
    if (char === " ") return { char, kind: "space" };
    if (/^[a-z]$/.test(char)) return { char, kind: "lower" };
    if (/^[A-Z]$/.test(char)) return { char, kind: "upper" };
    if (/^[0-9]$/.test(char)) return { char, kind: "digit" };
    if (/^[\x21-\x7e]$/.test(char)) return { char, kind: "symbol" };
    return { char, kind: "unicode" };
  });
}

/** Convert a credential string into a spoken NATO/symbol breakdown array. */
export function toNatoPhonetic(text: string): string[] {
  return splitGraphemes(text).map((char) => {
    if (char === " ") return "space";
    if (/^[A-Z]$/.test(char)) return `UPPER ${NATO_MAP[char.toLowerCase()]}`;
    if (/^[a-z]$/.test(char)) return NATO_MAP[char].toLowerCase();
    if (DIGIT_WORDS[char]) return DIGIT_WORDS[char];
    if (SYMBOL_WORDS[char]) return SYMBOL_WORDS[char];
    const cp = char.codePointAt(0);
    return cp !== undefined && cp > 0x7f
      ? `${char} (U+${cp.toString(16).toUpperCase()})`
      : char;
  });
}
