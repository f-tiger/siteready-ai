/**
 * GS1 Digital Link & Modulo-10 Check-Digit Validator (ISO/IEC 15459 & GS1 General Specifications)
 *
 * Canonical EU Battery Passport URI forms:
 * - ITEM_DPP (>2kWh storage & LMT E-bikes): `/01/{gtin14}/21/{serial}`
 * - BATCH_QR (<=2kWh portable batteries):  `/01/{gtin14}/10/{batch}`
 */

export type Gs1IdentifierType = "SERIAL" | "BATCH";

export interface ValidatedGtinResult {
  valid: boolean;
  gtin14: string | null;
  inputLength: number;
  expectedCheckDigit: number | null;
  actualCheckDigit: number | null;
  error?: string;
}

export interface ValidatedGs1IdentifierResult {
  valid: boolean;
  decoded: string | null;
  encodedSegment: string | null;
  error?: string;
}

const SUPPORTED_GTIN_LENGTHS = new Set([8, 12, 13, 14]);

/**
 * GS1 Character Set 82 (Figure 7.11-1 of GS1 General Specifications):
 * ! " % & ' ( ) * + , - . / 0-9 : ; < = > ? _ A-Z a-z
 */
const GS1_CHARSET_82_RE = /^[!"%&'()*+,\-./0-9:;<=>?_A-Za-z]{1,20}$/;

/**
 * Computes the official GS1 Modulo-10 check digit for a 13-digit left-zero-padded data prefix.
 * Weights from left to right on the 13 data digits of GTIN-14: [3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3, 1, 3].
 */
export function computeGs1Mod10CheckDigit(data13: string): number {
  if (!/^\d{13}$/.test(data13)) {
    throw new Error("computeGs1Mod10CheckDigit requires exactly 13 numeric digits.");
  }
  let sum = 0;
  for (let i = 0; i < 13; i++) {
    const digit = data13.charCodeAt(i) - 48;
    const weight = i % 2 === 0 ? 3 : 1;
    sum += digit * weight;
  }
  return (10 - (sum % 10)) % 10;
}

/**
 * Validates any GTIN-8, GTIN-12, GTIN-13, or GTIN-14 string against GS1 Modulo-10
 * and normalizes it into canonical 14-digit GTIN (`01`).
 */
export function validateAndNormalizeGtin(rawInput: string): ValidatedGtinResult {
  const trimmed = typeof rawInput === "string" ? rawInput.trim() : "";
  if (!/^\d+$/.test(trimmed)) {
    return {
      valid: false,
      gtin14: null,
      inputLength: trimmed.length,
      expectedCheckDigit: null,
      actualCheckDigit: null,
      error: "GTIN must contain only ASCII digits (0-9).",
    };
  }

  if (!SUPPORTED_GTIN_LENGTHS.has(trimmed.length)) {
    return {
      valid: false,
      gtin14: null,
      inputLength: trimmed.length,
      expectedCheckDigit: null,
      actualCheckDigit: null,
      error: `Unsupported GTIN length ${trimmed.length}; expected 8, 12, 13, or 14 digits.`,
    };
  }

  const padded14 = trimmed.padStart(14, "0");
  if (padded14 === "00000000000000") {
    return {
      valid: false,
      gtin14: null,
      inputLength: trimmed.length,
      expectedCheckDigit: null,
      actualCheckDigit: 0,
      error: "All-zero GTIN is prohibited by GS1 General Specifications.",
    };
  }

  const data13 = padded14.slice(0, 13);
  const actualCheckDigit = padded14.charCodeAt(13) - 48;
  const expectedCheckDigit = computeGs1Mod10CheckDigit(data13);

  if (actualCheckDigit !== expectedCheckDigit) {
    return {
      valid: false,
      gtin14: null,
      inputLength: trimmed.length,
      expectedCheckDigit,
      actualCheckDigit,
      error: `Invalid GS1 Modulo-10 check digit: expected ${expectedCheckDigit}, got ${actualCheckDigit}.`,
    };
  }

  return {
    valid: true,
    gtin14: padded14,
    inputLength: trimmed.length,
    expectedCheckDigit,
    actualCheckDigit,
  };
}

/**
 * RFC 3986 strict percent-encoding for GS1 AI(21) serial or AI(10) batch path segments.
 * Preserves unreserved characters (`A-Z a-z 0-9 - . _ ~`) and percent-encodes delimiters
 * (including `/`, `?`, `#`, `&`, `+`, `%`) so Next.js/Cloudflare routing never splits or traverses paths.
 */
export function encodeGs1Identifier(rawIdentifier: string): string {
  return encodeURIComponent(rawIdentifier).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

/**
 * Decodes and validates a GS1 AI(21) serial or AI(10) batch identifier (max 20 chars,
 * GS1 Character Set 82, zero path-traversal sequences).
 */
export function validateGs1Identifier(
  rawOrEncodedInput: string,
  options: { alreadyDecoded?: boolean } = {}
): ValidatedGs1IdentifierResult {
  if (typeof rawOrEncodedInput !== "string" || rawOrEncodedInput.length === 0) {
    return {
      valid: false,
      decoded: null,
      encodedSegment: null,
      error: "GS1 identifier must be a non-empty string.",
    };
  }

  // Reject raw unencoded backslash or null byte immediately
  if (rawOrEncodedInput.includes("\\") || rawOrEncodedInput.includes("\0")) {
    return {
      valid: false,
      decoded: null,
      encodedSegment: null,
      error: "Backslashes and null bytes are forbidden in GS1 identifiers.",
    };
  }

  let decoded: string;
  if (options.alreadyDecoded) {
    decoded = rawOrEncodedInput;
  } else {
    try {
      decoded = decodeURIComponent(rawOrEncodedInput);
    } catch {
      return {
        valid: false,
        decoded: null,
        encodedSegment: null,
        error: "Malformed RFC 3986 percent-encoding in GS1 identifier.",
      };
    }
  }

  if (decoded.length < 1 || decoded.length > 20) {
    return {
      valid: false,
      decoded: null,
      encodedSegment: null,
      error: `GS1 AI(10)/AI(21) identifier length must be 1..20 characters (got ${decoded.length}).`,
    };
  }

  // Block path traversal segments (`.`, `..`, or `..` adjacent to slashes)
  if (
    decoded === "." ||
    decoded === ".." ||
    decoded.includes("..") ||
    decoded.includes("\\")
  ) {
    return {
      valid: false,
      decoded: null,
      encodedSegment: null,
      error: "Path traversal token detected in GS1 identifier.",
    };
  }

  if (!GS1_CHARSET_82_RE.test(decoded)) {
    return {
      valid: false,
      decoded: null,
      encodedSegment: null,
      error:
        "GS1 identifier contains characters outside GS1 Character Set 82 (ISO/IEC 646 invariant subset).",
    };
  }

  return {
    valid: true,
    decoded,
    encodedSegment: encodeGs1Identifier(decoded),
  };
}

/**
 * Builds a validated canonical GS1 Digital Link URI path:
 * - SERIAL -> `/01/{gtin14}/21/{encodedSerial}`
 * - BATCH  -> `/01/{gtin14}/10/{encodedBatch}`
 */
export function buildGs1DigitalLinkPath(params: {
  gtin: string;
  identifierType: Gs1IdentifierType;
  identifierValue: string;
}): string {
  const gtinCheck = validateAndNormalizeGtin(params.gtin);
  if (!gtinCheck.valid || !gtinCheck.gtin14) {
    throw new Error(gtinCheck.error ?? "Invalid GTIN.");
  }
  const idCheck = validateGs1Identifier(params.identifierValue, { alreadyDecoded: true });
  if (!idCheck.valid || !idCheck.encodedSegment) {
    throw new Error(idCheck.error ?? "Invalid GS1 identifier.");
  }
  const aiKey = params.identifierType === "SERIAL" ? "21" : "10";
  return `/01/${gtinCheck.gtin14}/${aiKey}/${idCheck.encodedSegment}`;
}

/**
 * Builds a full HTTPS (or custom origin) GS1 Digital Link URL for QR encoding.
 */
export function buildGs1DigitalLinkUrl(params: {
  origin: string;
  gtin: string;
  identifierType: Gs1IdentifierType;
  identifierValue: string;
}): string {
  const parsedOrigin = new URL(params.origin);
  if (parsedOrigin.protocol !== "https:" && parsedOrigin.protocol !== "http:") {
    throw new Error("GS1 Digital Link origin must use https:// or http://.");
  }
  const cleanOrigin = `${parsedOrigin.protocol}//${parsedOrigin.host}`;
  return `${cleanOrigin}${buildGs1DigitalLinkPath(params)}`;
}
