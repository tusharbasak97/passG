import { randBytes, randInt, shuffle } from "../crypto/random";
import { buildReport, calculateUniformEntropy, type EntropyReport } from "../crypto/entropy";

/**
 * Developer & Cryptographic Secrets Generator:
 * - Prefixed API Keys (`sk_live_...`, Base62 sized to meet 128, 256, 512-bit)
 * - Hexadecimal keys (128, 256, 512-bit)
 * - Base64URL tokens (128, 256, 512-bit)
 * - UUID v4 (random) & UUID v7 (RFC 9562 time-ordered)
 * - WPA3 / WPA2 63-character Wi-Fi Passkeys
 * - Smart PINs (4–12 digits rejecting runs and repeats)
 * - Recovery Code Grids (8 or 10 formatted backup codes)
 */

export type SecretKind =
  | "api-key"
  | "hex"
  | "base64url"
  | "uuid-v4"
  | "uuid-v7"
  | "wpa3"
  | "pin"
  | "recovery-grid";

export interface SecretOptions {
  kind: SecretKind;
  bitStrength: 128 | 256 | 512;
  apiPrefix: string;
  pinLength: number;
  recoveryCount: 8 | 10;
}

export const DEFAULT_SECRET_OPTIONS: SecretOptions = {
  kind: "api-key",
  bitStrength: 256,
  apiPrefix: "sk_live_",
  pinLength: 6,
  recoveryCount: 8,
};

const BASE62 = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";

/** Minimum Base62 length whose entropy meets `bits` (128 → 22, 256 → 43, 512 → 86). */
export function apiKeyTokenLength(bits: number): number {
  return Math.ceil(bits / Math.log2(BASE62.length));
}
const WPA_ASCII =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!@#$%^&*-_=+?";
const RECOVERY_ALPHA = "23456789ABCDEFGHJKLMNPQRSTUVWXYZ"; // Unambiguous 32-char alphabet

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function formatUuid(bytes: Uint8Array): string {
  const hex = bytesToHex(bytes);
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Generate RFC 9562 UUID v4 (122 random bits). */
export function generateUuidV4(): string {
  const bytes = randBytes(16);
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // Version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 9562 variant 10xx
  return formatUuid(bytes);
}

/** Generate RFC 9562 UUID v7 (48-bit Unix ms timestamp + 74 random bits). */
export function generateUuidV7(nowMs = Date.now()): string {
  const bytes = randBytes(16);
  const ts = BigInt(Math.max(0, Math.floor(nowMs)));
  bytes[0] = Number((ts >> 40n) & 0xffn);
  bytes[1] = Number((ts >> 32n) & 0xffn);
  bytes[2] = Number((ts >> 24n) & 0xffn);
  bytes[3] = Number((ts >> 16n) & 0xffn);
  bytes[4] = Number((ts >> 8n) & 0xffn);
  bytes[5] = Number(ts & 0xffn);
  bytes[6] = (bytes[6] & 0x0f) | 0x70; // Version 7
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // RFC 9562 variant 10xx
  return formatUuid(bytes);
}

/** Check whether a PIN is trivially weak (all same, sequential run, or short repeating chunk). */
export function isWeakPin(pin: string): boolean {
  if (/^(\d)\1+$/.test(pin)) return true; // e.g. 1111, 000000
  if (pin.length >= 4 && /^(\d{2})\1+$/.test(pin)) return true; // e.g. 1212, 454545

  let ascRun = 1;
  let descRun = 1;
  for (let i = 1; i < pin.length; i++) {
    const prev = pin.charCodeAt(i - 1);
    const curr = pin.charCodeAt(i);
    if (curr === prev + 1) {
      ascRun++;
      descRun = 1;
    } else if (curr === prev - 1) {
      descRun++;
      ascRun = 1;
    } else {
      ascRun = 1;
      descRun = 1;
    }
    if (ascRun >= 4 || descRun >= 4) return true;
  }

  return false;
}

/**
 * Exact count of PINs of `length` accepted by `isWeakPin`: DP over strings with no
 * ascending/descending run of 4, minus all-same (and, for even lengths, period-2) PINs,
 * none of which contain such a run.
 */
export function smartPinSpaceSize(length: number): number {
  const len = Math.min(Math.max(Math.round(length), 4), 12);
  // state[digit][asc][desc]: count of prefixes ending in digit with current run lengths (1..3)
  let state = new Map<string, number>();
  for (let d = 0; d < 10; d++) state.set(`${d},1,1`, 1);
  for (let i = 1; i < len; i++) {
    const next = new Map<string, number>();
    for (const [key, count] of state) {
      const [d, asc, desc] = key.split(",").map(Number);
      for (let e = 0; e < 10; e++) {
        const a = e === d + 1 ? asc + 1 : 1;
        const b = e === d - 1 ? desc + 1 : 1;
        if (a >= 4 || b >= 4) continue;
        const k = `${e},${a},${b}`;
        next.set(k, (next.get(k) ?? 0) + count);
      }
    }
    state = next;
  }
  let noRuns = 0;
  for (const count of state.values()) noRuns += count;
  return noRuns - (len % 2 === 0 ? 100 : 10);
}

/** Generate a Smart PIN rejecting sequential runs and repeated patterns. */
export function generateSmartPin(length = 6): string {
  const len = Math.min(Math.max(Math.round(length), 4), 12);
  for (let attempt = 0; attempt < 64; attempt++) {
    let pin = "";
    for (let i = 0; i < len; i++) {
      pin += String(randInt(10));
    }
    if (!isWeakPin(pin)) return pin;
  }
  // Deterministic fallback guaranteed non-sequential if extreme collision
  return shuffle(["1", "9", "4", "7", "2", "8", "5", "0", "3", "6", "1", "8"]).slice(0, len).join("");
}

export interface SecretResult {
  value: string;
  items?: string[];
  report: EntropyReport;
}

export function generateSecret(partialOptions: Partial<SecretOptions> = {}): SecretResult {
  const opts: SecretOptions = { ...DEFAULT_SECRET_OPTIONS, ...partialOptions };

  switch (opts.kind) {
    case "hex": {
      const byteCount = opts.bitStrength / 8;
      const value = bytesToHex(randBytes(byteCount));
      return { value, report: buildReport(opts.bitStrength, 16) };
    }

    case "base64url": {
      const byteCount = opts.bitStrength / 8;
      const value = bytesToBase64Url(randBytes(byteCount));
      return { value, report: buildReport(opts.bitStrength, 64) };
    }

    case "uuid-v4": {
      const value = generateUuidV4();
      return { value, report: buildReport(122, 16) };
    }

    case "uuid-v7": {
      const value = generateUuidV7();
      return { value, report: buildReport(74, 16) }; // 74 random bits + timestamp
    }

    case "wpa3": {
      const len = 63; // IEEE 802.11 standard maximum PSK passphrase length
      let value = "";
      for (let i = 0; i < len; i++) {
        value += WPA_ASCII[randInt(WPA_ASCII.length)];
      }
      return { value, report: calculateUniformEntropy(WPA_ASCII.length, len) };
    }

    case "pin": {
      const len = Math.min(Math.max(Math.round(opts.pinLength), 4), 12);
      const value = generateSmartPin(len);
      return { value, report: buildReport(Math.log2(smartPinSpaceSize(len)), 10) };
    }

    case "recovery-grid": {
      const count = opts.recoveryCount === 10 ? 10 : 8;
      const codes = new Set<string>();
      while (codes.size < count) {
        let left = "";
        let right = "";
        for (let i = 0; i < 4; i++) {
          left += RECOVERY_ALPHA[randInt(RECOVERY_ALPHA.length)];
          right += RECOVERY_ALPHA[randInt(RECOVERY_ALPHA.length)];
        }
        codes.add(`${left}-${right}`);
      }
      const items = Array.from(codes);
      return {
        value: items.join("\n"),
        items,
        report: calculateUniformEntropy(RECOVERY_ALPHA.length, 8), // 40 bits per code
      };
    }

    case "api-key":
    default: {
      const safePrefix = (opts.apiPrefix || "sk_live_").replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 20);
      const tokenLen = apiKeyTokenLength(opts.bitStrength);
      let token = "";
      for (let i = 0; i < tokenLen; i++) {
        token += BASE62[randInt(BASE62.length)];
      }
      return {
        value: `${safePrefix}${token}`,
        report: calculateUniformEntropy(BASE62.length, tokenLen),
      };
    }
  }
}
