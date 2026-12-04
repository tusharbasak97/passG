/**
 * OWASP-aligned input sanitization and Unicode/BiDi safety utilities.
 */

const DISALLOWED_CONTROL_OR_BIDI_RE =
  /[\u0000-\u001F\u007F-\u009F\u00AD\u0300-\u036F\u061C\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0E\uFEFF]/u;

/** Sanitize user-entered username keywords: keep ASCII alphanumeric + single spaces. */
export function sanitizeKeyword(value: string): string {
  return value.replace(/[^a-zA-Z0-9\s]/g, "").replace(/\s+/g, " ").trim();
}

/** Strictly allow lowercase ASCII letters and digits for handle segments. */
export function sanitizeHandleToken(value = ""): string {
  return value.toLowerCase().replace(/[^a-z0-9]/g, "");
}

/** Strip ASCII alphanumeric characters, whitespace, and control/BiDi chars for excluded symbols. */
export function sanitizeExcludedSymbols(value = ""): string {
  return Array.from(value)
    .filter(
      (ch) =>
        !/[a-zA-Z0-9\s]/.test(ch) &&
        !DISALLOWED_CONTROL_OR_BIDI_RE.test(ch) &&
        ch !== "\uFE0F"
    )
    .join("");
}

/** Verify a generated character has no control, zero-width, combining, or BiDi override code points. */
export function isSafePrintableChar(ch: string): boolean {
  if (!ch) return false;
  // Allow trailing emoji variation selector-16 (U+FE0F) when paired with a printable base char
  const base = ch.endsWith("\uFE0F") && ch.length > 1 ? ch.slice(0, -1) : ch;
  if (!base || base === "\uFE0F") return false;
  if (DISALLOWED_CONTROL_OR_BIDI_RE.test(base) || base.includes("\uFE0F")) return false;
  const cp = base.codePointAt(0);
  if (cp === undefined) return false;
  // Reject lone UTF-16 surrogates (0xD800-0xDFFF) and noncharacters
  if (cp >= 0xd800 && cp <= 0xdfff) return false;
  if (cp >= 0xfdd0 && cp <= 0xfdef) return false;
  if ((cp & 0xffff) === 0xfffe || (cp & 0xffff) === 0xffff) return false;
  return true;
}
