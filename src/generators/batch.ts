import { encryptPayload, type CredentialType, type VaultEntry } from "../crypto/vault";

/**
 * Batch Credential Generation & Safe Export (.txt, .csv, .env, encrypted .json).
 */

export type ExportFormat = "txt" | "csv" | "env" | "encrypted-json";

export interface BatchItem {
  value: string;
  entropy?: number;
}

/** Generate `count` unique credentials from a producer function. */
export async function generateBatch(
  count: number,
  producer: () => Promise<BatchItem> | BatchItem
): Promise<BatchItem[]> {
  const target = Math.min(Math.max(Math.round(count), 1), 50);
  const seen = new Set<string>();
  const results: BatchItem[] = [];
  const maxAttempts = target * 8;
  let attempts = 0;

  while (results.length < target && attempts < maxAttempts) {
    attempts++;
    const item = await producer();
    if (!seen.has(item.value)) {
      seen.add(item.value);
      results.push(item);
    }
  }

  return results;
}

function escapeCsvCell(value: string): string {
  // Neutralize CSV formula injection (=, +, -, @) and quote RFC 4180 fields
  const safeVal = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value;
  return `"${safeVal.replace(/"/g, '""')}"`;
}

function escapeEnvValue(value: string): string {
  return `"${value.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n")}"`;
}

/** Format batch items as `.txt`, `.csv`, `.env`, or AES-256-GCM encrypted `.json`. */
export async function formatBatchExport(
  items: readonly BatchItem[],
  type: CredentialType,
  format: ExportFormat,
  passphrase?: string
): Promise<{ content: string; mimeType: string; filename: string }> {
  const stamp = new Date().toISOString().slice(0, 10);

  switch (format) {
    case "csv": {
      const header = "index,type,value,entropy_bits";
      const rows = items.map((item, i) =>
        [
          String(i + 1),
          escapeCsvCell(type),
          escapeCsvCell(item.value),
          item.entropy !== undefined ? String(item.entropy) : "",
        ].join(",")
      );
      return {
        content: [header, ...rows].join("\n") + "\n",
        mimeType: "text/csv;charset=utf-8",
        filename: `passg-${type}-${stamp}.csv`,
      };
    }

    case "env": {
      const prefix = type.toUpperCase();
      const lines = items.map(
        (item, i) => `PASSG_${prefix}_${i + 1}=${escapeEnvValue(item.value)}`
      );
      return {
        content: lines.join("\n") + "\n",
        mimeType: "text/plain;charset=utf-8",
        filename: `passg-${type}-${stamp}.env`,
      };
    }

    case "encrypted-json": {
      if (!passphrase || passphrase.length < 4) {
        throw new Error("Passphrase (min 4 chars) is required for encrypted export.");
      }
      const now = Date.now();
      const entries: VaultEntry[] = items.map((item, i) => ({
        id: `batch-${i + 1}`,
        type,
        value: item.value,
        entropy: item.entropy,
        ts: now,
      }));
      const envelope = await encryptPayload(entries, passphrase, "7d");
      return {
        content: JSON.stringify(envelope, null, 2) + "\n",
        mimeType: "application/json;charset=utf-8",
        filename: `passg-${type}-${stamp}.encrypted.json`,
      };
    }

    case "txt":
    default:
      return {
        content: items.map((i) => i.value).join("\n") + "\n",
        mimeType: "text/plain;charset=utf-8",
        filename: `passg-${type}-${stamp}.txt`,
      };
  }
}
