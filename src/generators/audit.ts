import { buildReport, type EntropyReport } from "../crypto/entropy";
import { splitGraphemes } from "../utils/phonetic";

/**
 * Offline Password Auditor + Explicitly Opt-In HIBP k-Anonymity Breach Checker.
 */

export interface AuditFinding {
  severity: "critical" | "warning" | "ok";
  message: string;
}

export interface AuditResult {
  length: number;
  report: EntropyReport;
  findings: AuditFinding[];
  score: number; // 0 to 100
}

const KEYBOARD_WALKS = [
  "qwertyuiop",
  "poiuytrewq",
  "asdfghjkl",
  "lkjhgfdsa",
  "zxcvbnm",
  "mnbvcxz",
  "1234567890",
  "0987654321",
  "qazwsxedc",
  "qwertzuiop",
  "azertyuiop",
];

const COMMON_WEAK_WORDS = [
  "password", "passwort", "passw0rd", "admin", "administrator", "welcome",
  "letmein", "qwerty", "dragon", "monkey", "football", "baseball", "iloveyou",
  "sunshine", "princess", "master", "shadow", "superman", "trustno1",
  "passg", "login", "secret", "changeme", "default", "root", "user",
  "hunter2", "batman", "pokemon", "starwars", "access", "summer", "winter",
  "ashley", "michael", "charlie", "mustang", "jordan", "jennifer",
];

const NON_ASCII_BITS_PER_UNIQUE = 7;
const NON_ASCII_BITS_PER_REPEAT = 1;

/** Strip diacritics so `pässwörd` or `café` cannot dodge dictionary and sequence checks. */
function foldDiacritics(input: string): string {
  return input.normalize("NFKD").replace(/[\u0300-\u036f]/g, "");
}

function normalizeLeet(input: string): string {
  return input
    .toLowerCase()
    .replace(/0/g, "o")
    .replace(/1|!/g, "i")
    .replace(/3/g, "e")
    .replace(/4|@/g, "a")
    .replace(/5|\$/g, "s")
    .replace(/7|\+/g, "t");
}

function hasSequentialRun(str: string, minLen = 4): boolean {
  const lower = str.toLowerCase();
  let asc = 1;
  let desc = 1;
  for (let i = 1; i < lower.length; i++) {
    const prev = lower.charCodeAt(i - 1);
    const curr = lower.charCodeAt(i);
    if (/[a-z0-9]/.test(lower[i]) && /[a-z0-9]/.test(lower[i - 1])) {
      if (curr === prev + 1) {
        asc++;
        desc = 1;
      } else if (curr === prev - 1) {
        desc++;
        asc = 1;
      } else {
        asc = 1;
        desc = 1;
      }
      if (asc >= minLen || desc >= minLen) return true;
    } else {
      asc = 1;
      desc = 1;
    }
  }
  return false;
}

/** Audit any password locally with zero network requests. */
export function auditPasswordOffline(pwd: string): AuditResult {
  const graphemes = splitGraphemes(pwd);
  const length = graphemes.length;
  const findings: AuditFinding[] = [];

  if (length === 0) {
    return {
      length: 0,
      report: buildReport(0, 0),
      findings: [{ severity: "warning", message: "Enter a password above to analyze its security." }],
      score: 0,
    };
  }

  // ASCII positions are scored against the observed ASCII pool; non-ASCII graphemes get a
  // conservative per-position credit instead of inflating the pool for every character.
  const asciiGraphemes = graphemes.filter((g) => /^[\x00-\x7f]$/.test(g));
  const nonAsciiGraphemes = graphemes.filter((g) => !/^[\x00-\x7f]$/.test(g));
  const asciiText = asciiGraphemes.join("");

  let asciiPool = 0;
  if (/[a-z]/.test(asciiText)) asciiPool += 26;
  if (/[A-Z]/.test(asciiText)) asciiPool += 26;
  if (/[0-9]/.test(asciiText)) asciiPool += 10;
  if (/[\x21-\x2f\x3a-\x40\x5b-\x60\x7b-\x7e]/.test(asciiText)) asciiPool += 33;
  const observedPool = asciiPool + (nonAsciiGraphemes.length > 0 ? 128 : 0);

  const uniqueCount = new Set(graphemes).size;
  const uniqueNonAscii = new Set(nonAsciiGraphemes).size;
  let effectiveBits =
    asciiGraphemes.length * Math.log2(Math.max(2, asciiPool)) +
    uniqueNonAscii * NON_ASCII_BITS_PER_UNIQUE +
    (nonAsciiGraphemes.length - uniqueNonAscii) * NON_ASCII_BITS_PER_REPEAT;
  let penaltyBits = 0;

  if (length < 12) {
    findings.push({
      severity: length < 8 ? "critical" : "warning",
      message: `Short length (${length} characters). Aim for at least 12–16 characters.`,
    });
    if (length < 8) penaltyBits += 24;
    else penaltyBits += 10;
  } else {
    findings.push({
      severity: "ok",
      message: `Good length (${length} characters).`,
    });
  }

  if (pwd !== pwd.trim()) {
    findings.push({
      severity: "warning",
      message: "Leading or trailing whitespace alters the password and SHA-1 breach hash.",
    });
  }

  // Check repeated characters or low uniqueness
  const repeatedChars = /(.)\1{2,}/.test(pwd);
  const uniqueRatio = uniqueCount / length;
  if (repeatedChars || uniqueRatio < 0.5) {
    findings.push({
      severity: "warning",
      message: "Heavy character repetition reduces unpredictability.",
    });
    penaltyBits += Math.round((1 - uniqueRatio) * 30);
  }

  // Check keyboard walks
  const folded = foldDiacritics(pwd);
  const lower = folded.toLowerCase();
  const walkFound = KEYBOARD_WALKS.some((row) => {
    for (let i = 0; i <= row.length - 4; i++) {
      if (lower.includes(row.slice(i, i + 4))) return true;
    }
    return false;
  });
  if (walkFound) {
    findings.push({
      severity: "critical",
      message: "Contains a predictable keyboard walk (e.g., qwerty, asdf, 1234).",
    });
    penaltyBits += 28;
  }

  // Check sequential runs
  if (hasSequentialRun(folded, 4)) {
    findings.push({
      severity: "warning",
      message: "Contains sequential characters or digits (e.g., abcd or 4321).",
    });
    penaltyBits += 18;
  }

  // Check year/date patterns (1950..2039)
  if (/(?:19[5-9]\d|20[0-3]\d)/.test(pwd)) {
    findings.push({
      severity: "warning",
      message: "Contains a recognizable calendar year (easy dictionary guess).",
    });
    penaltyBits += 14;
  }

  // Check common breached dictionary words + leetspeak normalization
  const leetNorm = normalizeLeet(folded);
  const matchedWord = COMMON_WEAK_WORDS.find(
    (word) => lower.includes(word) || leetNorm.includes(word)
  );
  if (matchedWord) {
    findings.push({
      severity: "critical",
      message: `Matches or embeds a common weak word ("${matchedWord}") even after leetspeak normalization.`,
    });
    penaltyBits += 36;
  }

  if (observedPool <= 36 && length < 20) {
    findings.push({
      severity: "warning",
      message: "Limited character variety. Add uppercase, numbers, or symbols (or use a longer passphrase).",
    });
  }

  const finalBits = Math.max(4, Math.round(effectiveBits - penaltyBits));
  const report = buildReport(finalBits, observedPool);
  const score = Math.min(100, Math.max(0, Math.round((finalBits / 128) * 100)));

  return { length, report, findings, score };
}

export interface HibpResult {
  pwnedCount: number;
  prefix: string;
}

/**
 * Explicitly opt-in Have I Been Pwned k-Anonymity check.
 * Computes SHA-1 locally and transmits ONLY the first 5 hex characters.
 */
export async function checkHibpPwned(password: string): Promise<HibpResult> {
  if (!password) {
    throw new Error("Enter a password before checking breach exposure.");
  }
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) {
    throw new Error("Web Crypto SubtleCrypto API is unavailable.");
  }

  const encoded = new TextEncoder().encode(password);
  const digest = await subtle.digest("SHA-1", encoded);
  const hex = Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0")
  )
    .join("")
    .toUpperCase();

  const prefix = hex.slice(0, 5);
  const suffix = hex.slice(5);
  const rangeUrl = `https://api.pwnedpasswords.com/range/${prefix}`;

  let response: Response;
  try {
    response = await fetch(rangeUrl, {
      headers: { "Add-Padding": "true" },
      cache: "no-store",
      signal: AbortSignal.timeout(8_000),
    });
  } catch (err) {
    // Fallback without custom preflight header if blocked by strict CORS proxy/extension
    if (err instanceof TypeError) {
      response = await fetch(rangeUrl, {
        cache: "no-store",
        signal: AbortSignal.timeout(8_000),
      });
    } else {
      throw err;
    }
  }

  if (!response.ok) {
    throw new Error(`HIBP API responded with HTTP ${response.status}.`);
  }

  const body = await response.text();
  for (const line of body.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const colon = trimmed.indexOf(":");
    if (colon <= 0) continue;
    const hashSuffix = trimmed.slice(0, colon).toUpperCase();
    const countStr = trimmed.slice(colon + 1);
    if (hashSuffix === suffix) {
      return { pwnedCount: parseInt(countStr || "0", 10) || 0, prefix };
    }
  }

  return { pwnedCount: 0, prefix };
}
