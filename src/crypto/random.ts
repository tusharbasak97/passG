/**
 * Cryptographically secure pseudo-random utilities backed exclusively
 * by Web Crypto `crypto.getRandomValues()`.
 */

function getCrypto(): Crypto {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== "function") {
    throw new Error("Secure random number generation (Web Crypto API) is unavailable.");
  }
  return cryptoApi;
}

/** Fill and return a new Uint8Array with `length` cryptographically random bytes. */
export function randBytes(length: number): Uint8Array {
  if (length <= 0) return new Uint8Array(0);
  const bytes = new Uint8Array(length);
  getCrypto().getRandomValues(bytes);
  return bytes;
}

/**
 * Return a cryptographically uniform integer in `[0, max)` using rejection
 * sampling over 32-bit unsigned integers to eliminate modulo bias.
 */
export function randInt(max: number): number {
  if (!Number.isFinite(max) || max <= 0) return 0;
  const n = Math.floor(max);
  if (n <= 1) return 0;
  if (n > 0x1_0000_0000) {
    throw new RangeError("randInt max must not exceed 2^32.");
  }

  const cryptoApi = getCrypto();
  const limit = Math.floor(0x1_0000_0000 / n) * n;
  const buf = new Uint32Array(1);
  let candidate: number;
  do {
    cryptoApi.getRandomValues(buf);
    candidate = buf[0];
  } while (candidate >= limit);
  return candidate % n;
}

/** Return a uniform floating-point number in `[0, 1)`. */
export function randFloat(): number {
  const buf = new Uint32Array(1);
  getCrypto().getRandomValues(buf);
  return buf[0] / 0x1_0000_0000;
}

/** Pick one random element from an array or grapheme-split string. */
export function pick<T>(collection: readonly T[]): T;
export function pick(collection: string): string;
export function pick<T>(collection: readonly T[] | string): T | string {
  if (typeof collection === "string") {
    const chars = Array.from(collection);
    if (chars.length === 0) return "";
    return chars[randInt(chars.length)];
  }
  if (collection.length === 0) {
    throw new RangeError("Cannot pick from an empty collection.");
  }
  return collection[randInt(collection.length)];
}

/** Return a new array shuffled uniformly via Fisher-Yates. */
export function shuffle<T>(array: readonly T[]): T[] {
  const arr = [...array];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

/** Pick `size` unique elements without replacement. */
export function sample<T>(array: readonly T[], size: number): T[] {
  const n = array.length;
  if (n === 0 || size <= 0) return [];
  if (size >= n) return shuffle(array);

  if (size * 4 < n) {
    const result: T[] = [];
    const seen = new Set<number>();
    while (result.length < size) {
      const idx = randInt(n);
      if (!seen.has(idx)) {
        seen.add(idx);
        result.push(array[idx]);
      }
    }
    return result;
  }

  const copy = [...array];
  for (let i = 0; i < size; i++) {
    const j = i + randInt(n - i);
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy.slice(0, size);
}
