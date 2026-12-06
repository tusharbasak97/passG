/**
 * Exact combinatorial entropy and multi-threat crack-time estimation.
 */

export type StrengthLabel =
  | "Very Weak"
  | "Weak"
  | "Strong"
  | "Very Strong"
  | "Quantum Resistant";

export interface CrackTimes {
  /** Rate-limited online authentication (100 guesses / hour ≈ 0.0278 guesses/sec). */
  onlineThrottled: string;
  /** Offline slow KDF / Argon2 / bcrypt cluster (10^4 guesses / sec). */
  offlineSlowHash: string;
  /** High-end multi-GPU cluster on raw/unsalted hash (10^11 guesses / sec). */
  offlineGpuCluster: string;
}

export interface EntropyReport {
  entropy: number;
  label: StrengthLabel;
  poolSize: number;
  crackTimes: CrackTimes;
}

const SECONDS_PER_MINUTE = 60;
const SECONDS_PER_HOUR = 3_600;
const SECONDS_PER_DAY = 86_400;
const SECONDS_PER_YEAR = 31_557_600; // Julian year (365.25d)

/** Map entropy bits to a human-readable strength tier. */
export function classifyStrength(bits: number): StrengthLabel {
  if (bits >= 150) return "Quantum Resistant";
  if (bits >= 100) return "Very Strong";
  if (bits >= 60) return "Strong";
  if (bits >= 45) return "Weak";
  return "Very Weak";
}

/** Format log2(seconds) safely across astronomical timescales without floating-point Infinity. */
export function formatDurationFromLog2Seconds(log2Seconds: number): string {
  if (!Number.isFinite(log2Seconds) || log2Seconds < 0) {
    return "Instant";
  }

  const seconds = log2Seconds < 50 ? Math.pow(2, log2Seconds) : Infinity;
  if (seconds < 1) return "< 1 sec";
  if (seconds < SECONDS_PER_MINUTE) return `${Math.round(seconds)} sec`;
  if (seconds < SECONDS_PER_HOUR) return `${Math.round(seconds / SECONDS_PER_MINUTE)} min`;
  if (seconds < SECONDS_PER_DAY) return `${Math.round(seconds / SECONDS_PER_HOUR)} hours`;
  if (seconds < SECONDS_PER_YEAR) return `${Math.round(seconds / SECONDS_PER_DAY)} days`;

  const log10Years = (log2Seconds - Math.log2(SECONDS_PER_YEAR)) * Math.log10(2);
  if (log10Years < 3) {
    return `${Math.round(Math.pow(10, log10Years))} years`;
  }
  if (log10Years < 6) {
    return `${Math.round(Math.pow(10, log10Years - 3))}k years`;
  }
  if (log10Years < 9) {
    return `${Math.round(Math.pow(10, log10Years - 6))}M years`;
  }
  if (log10Years < 12) {
    return `${Math.round(Math.pow(10, log10Years - 9))}B years`;
  }
  if (log10Years < 15) {
    return `${Math.round(Math.pow(10, log10Years - 12))}T years`;
  }
  return "Universe lifetimes+";
}

/** Estimate average (50% search space = 2^(bits - 1)) crack times for three threat models. */
export function estimateCrackTimes(entropyBits: number): CrackTimes {
  if (entropyBits <= 0) {
    return {
      onlineThrottled: "Instant",
      offlineSlowHash: "Instant",
      offlineGpuCluster: "Instant",
    };
  }

  const avgLog2Guesses = Math.max(0, entropyBits - 1);
  // 100 guesses / hour = 100 / 3600 guesses / sec
  const onlineRateLog2 = Math.log2(100 / 3_600);
  // 10^4 guesses / sec (slow bcrypt/Argon2 cluster)
  const slowHashRateLog2 = Math.log2(10_000);
  // 10^11 guesses / sec (8x RTX-class cluster on fast hash)
  const gpuClusterRateLog2 = Math.log2(1e11);

  return {
    onlineThrottled: formatDurationFromLog2Seconds(avgLog2Guesses - onlineRateLog2),
    offlineSlowHash: formatDurationFromLog2Seconds(avgLog2Guesses - slowHashRateLog2),
    offlineGpuCluster: formatDurationFromLog2Seconds(avgLog2Guesses - gpuClusterRateLog2),
  };
}

/** Exact combinatorial entropy for a uniform pool of size `poolSize` and length `length`. */
export function calculateUniformEntropy(poolSize: number, length: number): EntropyReport {
  if (poolSize <= 1 || length <= 0) {
    return buildReport(0, Math.max(0, poolSize));
  }
  const bits = Math.round(length * Math.log2(poolSize));
  return buildReport(bits, poolSize);
}

/** log2 of a positive BigInt without overflowing doubles. */
export function log2BigInt(value: bigint): number {
  if (value <= 0n) return 0;
  const bitLength = value.toString(2).length;
  const shift = Math.max(0, bitLength - 53);
  return Math.log2(Number(value >> BigInt(shift))) + shift;
}

/** Exact combinatorial entropy from a precomputed bit count and effective space label. */
export function buildReport(bits: number, poolSize = 0): EntropyReport {
  const safeBits = Math.max(0, Math.round(bits));
  return {
    entropy: safeBits,
    label: classifyStrength(safeBits),
    poolSize,
    crackTimes: estimateCrackTimes(safeBits),
  };
}
