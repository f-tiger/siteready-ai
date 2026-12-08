import crypto from "node:crypto";

export const UNLOCK_COOKIE_NAME = "siteready_unlock";
export const STARTER_UNLOCK_WINDOW_SECONDS = 60 * 60 * 48; // 48-hour Starter fix & verify window
const DEFAULT_TTL_SECONDS = STARTER_UNLOCK_WINDOW_SECONDS;

export interface UnlockTokenPayload {
  checkoutId: string;
  targetUrl: string;
  iat: number;
  exp: number;
}

export function getUnlockTokenSecret(env: NodeJS.ProcessEnv = process.env): string {
  const secret = env.UNLOCK_TOKEN_SECRET?.trim() || env.CREEM_WEBHOOK_SECRET?.trim();
  if (!secret) {
    throw new Error(
      "Server misconfiguration: UNLOCK_TOKEN_SECRET or CREEM_WEBHOOK_SECRET must be set."
    );
  }
  return secret;
}

/**
 * Signs a stateless unlock payload using HMAC-SHA256.
 * Format: base64url(JSON(payload)).hmac_sha256_hex
 */
export function signUnlockToken(
  input: { checkoutId: string; targetUrl: string },
  secret: string,
  options?: { ttlSeconds?: number; nowEpochSec?: number }
): string {
  const now = options?.nowEpochSec ?? Math.floor(Date.now() / 1000);
  const ttl = options?.ttlSeconds ?? DEFAULT_TTL_SECONDS;

  const payload: UnlockTokenPayload = {
    checkoutId: input.checkoutId,
    targetUrl: input.targetUrl,
    iat: now,
    exp: now + ttl,
  };

  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  const sig = crypto.createHmac("sha256", secret).update(encoded).digest("hex");
  return `${encoded}.${sig}`;
}

/**
 * Verifies a signed stateless unlock token and enforces expiration.
 * Returns null if invalid, tampered, or expired.
 */
export function verifyUnlockToken(
  token: string | null | undefined,
  secret: string,
  options?: { nowEpochSec?: number }
): UnlockTokenPayload | null {
  if (!token || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;

  const [encoded, sig] = parts;
  if (!encoded || !sig || !/^[0-9a-f]+$/i.test(sig)) return null;

  const expected = crypto.createHmac("sha256", secret).update(encoded).digest("hex");
  if (sig.length !== expected.length) return null;

  const validSig = crypto.timingSafeEqual(
    Buffer.from(expected, "hex"),
    Buffer.from(sig.toLowerCase(), "hex")
  );
  if (!validSig) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as Partial<UnlockTokenPayload>;

    if (
      typeof parsed.checkoutId !== "string" ||
      typeof parsed.targetUrl !== "string" ||
      typeof parsed.iat !== "number" ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }

    const now = options?.nowEpochSec ?? Math.floor(Date.now() / 1000);
    if (now > parsed.exp) return null;

    return parsed as UnlockTokenPayload;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Stateless license session (HttpOnly cookie)
// ---------------------------------------------------------------------------

export const LICENSE_COOKIE_NAME = "siteready_license";
export const LICENSE_SESSION_TTL_SECONDS = 60 * 60 * 24 * 30; // 30 days
const MAX_LICENSE_INSTANCES = 50;

export interface LicenseSessionPayload {
  /** Customer's own Creem license key (never the server CREEM_API_KEY). */
  licenseKey: string;
  /** Map of audited domain -> Creem license instance ID. */
  instances: Record<string, string>;
  iat: number;
  exp: number;
}

function hmacHex(data: string, secret: string): string {
  return crypto.createHmac("sha256", secret).update(data).digest("hex");
}

function verifyHmacHex(data: string, sig: string, secret: string): boolean {
  if (!/^[0-9a-f]+$/i.test(sig)) return false;
  const expected = hmacHex(data, secret);
  if (sig.length !== expected.length) return false;
  return crypto.timingSafeEqual(Buffer.from(expected, "hex"), Buffer.from(sig.toLowerCase(), "hex"));
}

export function signLicenseSession(
  input: { licenseKey: string; instances: Record<string, string> },
  secret: string,
  options?: { ttlSeconds?: number; nowEpochSec?: number }
): string {
  const now = options?.nowEpochSec ?? Math.floor(Date.now() / 1000);
  const ttl = options?.ttlSeconds ?? LICENSE_SESSION_TTL_SECONDS;
  const entries = Object.entries(input.instances).slice(-MAX_LICENSE_INSTANCES);
  const payload: LicenseSessionPayload = {
    licenseKey: input.licenseKey,
    instances: Object.fromEntries(entries),
    iat: now,
    exp: now + ttl,
  };
  const encoded = Buffer.from(JSON.stringify(payload), "utf8").toString("base64url");
  return `${encoded}.${hmacHex(`license.${encoded}`, secret)}`;
}

export function verifyLicenseSession(
  token: string | null | undefined,
  secret: string,
  options?: { nowEpochSec?: number }
): LicenseSessionPayload | null {
  if (!token || !secret) return null;
  const parts = token.split(".");
  if (parts.length !== 2) return null;
  const [encoded, sig] = parts;
  if (!encoded || !sig) return null;
  // Domain-separated HMAC so an unlock token can never be replayed as a license session.
  if (!verifyHmacHex(`license.${encoded}`, sig, secret)) return null;

  try {
    const parsed = JSON.parse(
      Buffer.from(encoded, "base64url").toString("utf8")
    ) as Partial<LicenseSessionPayload>;
    if (
      typeof parsed.licenseKey !== "string" ||
      typeof parsed.instances !== "object" ||
      parsed.instances === null ||
      typeof parsed.iat !== "number" ||
      typeof parsed.exp !== "number"
    ) {
      return null;
    }
    const now = options?.nowEpochSec ?? Math.floor(Date.now() / 1000);
    if (now > parsed.exp) return null;

    const instances: Record<string, string> = {};
    for (const [domain, id] of Object.entries(parsed.instances)) {
      if (typeof id === "string") instances[domain] = id;
    }
    return { ...(parsed as LicenseSessionPayload), instances };
  } catch {
    return null;
  }
}

/** Minimal RFC 6265 cookie header reader (route handlers stay framework-agnostic & testable). */
export function readCookie(cookieHeader: string | null | undefined, name: string): string | null {
  if (!cookieHeader) return null;
  for (const part of cookieHeader.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) {
      const value = part.slice(idx + 1).trim();
      try {
        return decodeURIComponent(value);
      } catch {
        return value;
      }
    }
  }
  return null;
}
