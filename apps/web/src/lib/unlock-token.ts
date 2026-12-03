import crypto from "node:crypto";

export const UNLOCK_COOKIE_NAME = "siteready_unlock";
const DEFAULT_TTL_SECONDS = 60 * 60 * 24; // 24 hours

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
