import { describe, expect, it, vi } from "vitest";
import { calculateUniformEntropy, estimateCrackTimes } from "../src/crypto/entropy";
import { auditPasswordOffline, checkHibpPwned } from "../src/generators/audit";
import { encodeQrMatrix, formatWifiQrPayload } from "../src/utils/qr";
import { toNatoPhonetic } from "../src/utils/phonetic";

describe("Entropy, Crack Times, Auditor, QR & Phonetic", () => {
  it("increases entropy monotonically with length and pool size", () => {
    const e12 = calculateUniformEntropy(80, 12);
    const e16 = calculateUniformEntropy(80, 16);
    const e32 = calculateUniformEntropy(80, 32);
    expect(e16.entropy).toBeGreaterThan(e12.entropy);
    expect(e32.entropy).toBeGreaterThan(e16.entropy);
    expect(e32.label).toBe("Quantum Resistant");

    const times64 = estimateCrackTimes(64);
    expect(times64.offlineGpuCluster).toBe("3 years");
    expect(times64.offlineSlowHash).toContain("M years");

    const times98 = estimateCrackTimes(98);
    expect(times98.offlineGpuCluster).toContain("B years");

    const times128 = estimateCrackTimes(128);
    expect(times128.offlineGpuCluster).toBe("Universe lifetimes+");
  });

  it("flags common weak patterns, keyboard walks, leetspeak, and years in offline Auditor", () => {
    const weak1 = auditPasswordOffline("password123");
    expect(weak1.findings.some((f) => f.severity === "critical")).toBe(true);
    expect(weak1.score).toBeLessThan(40);

    const weak2 = auditPasswordOffline("qwerty2027");
    expect(weak2.findings.some((f) => f.message.includes("keyboard walk"))).toBe(true);
    expect(weak2.findings.some((f) => f.message.includes("calendar year"))).toBe(true);

    const strong = auditPasswordOffline("K9$mP2vQ!8xR#4tL");
    expect(strong.score).toBeGreaterThanOrEqual(75);

    const padded = auditPasswordOffline("StrongPass99! ");
    expect(padded.findings.some((f) => f.message.includes("whitespace"))).toBe(true);
  });

  it("retries HIBP lookup cleanly if custom CORS preflight fails and matches CRLF suffixes", async () => {
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValueOnce(new TypeError("CORS preflight blocked"))
      .mockResolvedValueOnce(
        new Response("00000:0\r\n1e4c9b93f3f0682250b6cf8331b7ee68fd8:52373976\r\n", { status: 200 })
      );
    try {
      const res = await checkHibpPwned("password");
      expect(fetchSpy).toHaveBeenCalledTimes(2);
      expect(res.prefix).toBe("5BAA6");
      expect(res.pwnedCount).toBe(52373976);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("renders valid QR matrices and Wi-Fi payloads", () => {
    expect(formatWifiQrPayload(" Guest ", "pw", "WPA", false)).toContain("S: Guest ;");
    const wifi = formatWifiQrPayload('Home;Net"5G', "P@ss\\word:1", "WPA", true);
    expect(wifi).toBe('WIFI:T:WPA;S:Home\\;Net\\"5G;P:P@ss\\\\word\\:1;H:true;;');

    const matrix = encodeQrMatrix(wifi);
    expect(matrix.size).toBeGreaterThan(21);
    expect(matrix.data.length).toBe(matrix.size);
  });

  it("generates accurate NATO phonetic tokens", () => {
    expect(toNatoPhonetic("Ab7!")).toEqual([
      "UPPER Alpha",
      "bravo",
      "seven",
      "exclamation",
    ]);
  });
});
