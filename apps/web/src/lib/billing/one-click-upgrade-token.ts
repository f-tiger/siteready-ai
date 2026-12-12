import { z } from "zod";
import {
  type D1DatabaseLike,
  type DppCloudflareEnv,
  type DppTenantRow,
  hmacSha256Hex,
  resolveDppEnv,
  sha256Hex,
  timingSafeHexEqual,
  timingSafeStringEqual,
} from "@/lib/dpp/runtime";
import { checkGtmNegativeIcp } from "@/lib/gtm/human-intent-guard";
import { normalizeDomainSlug } from "@/lib/site-config";

/**
 * Round-10 Web Crypto HMAC-SHA256 1-Click Ocean-Transit Net Upgrade Token & Anti-Bypass Guard
 *
 * Pure TypeScript for Cloudflare Workers Edge Runtime:
 * - Zero Node built-in modules, zero native binary addons, zero headless browser packages,
 *   and zero core-audit barrel imports.
 * - Enables 1-tap mobile checkout from `TRANSIT_UPGRADE_D3/D14/D25` emails via `?ut=<payloadBase64Url>.<sigHex>`
 *   without requiring buyers to copy/paste their raw `$79` license key on mobile devices.
 * - Strictly binds authorization to `DB_EU` (`dpp_tenants`, `lead_channel_attribution.upgrade_nonce`,
 *   and `gtm_leads`), blocking price-bypass attempts (`HTTP 403`) and double-redemptions (`HTTP 409`).
 */

export const UPGRADE_ONLY_SKUS = [
  "SINGLE_UPGRADE_420",
  "STD_UPGRADE_420",
  "PRO_UPGRADE_1420",
] as const;

export type UpgradeOnlySkuInput = (typeof UPGRADE_ONLY_SKUS)[number];
export type CanonicalUpgradeDppSku = "SINGLE_UPGRADE_420" | "PRO_UPGRADE_1420";

export const DEFAULT_UPGRADE_TOKEN_TTL_MS = 30 * 24 * 60 * 60 * 1000; // 30 days ocean transit window
const DEFAULT_LOCAL_UPGRADE_HMAC_SECRET = "siteready-dpp-local-hmac-secret";
const HEX_64_RE = /^[0-9a-f]{64}$/i;

export const OneClickUpgradeTokenPayloadSchema = z.object({
  domain: z.string().trim().min(3).max(253),
  tenant_id: z.string().trim().min(1).max(160),
  nonce: z.string().trim().min(4).max(160),
  exp: z.number().finite().positive(),
});

export type OneClickUpgradeTokenPayload = z.infer<
  typeof OneClickUpgradeTokenPayloadSchema
>;

export class OneClickUpgradeAuthError extends Error {
  public readonly status: 400 | 403 | 409;
  public readonly code: string;

  constructor(message: string, status: 400 | 403 | 409, code: string) {
    super(message);
    this.name = "OneClickUpgradeAuthError";
    this.status = status;
    this.code = code;
  }
}

export interface MintOneClickUpgradeTokenInput {
  domain: string;
  tenant_id?: string;
  tenantId?: string;
  nonce?: string;
  exp?: number;
  ttlMs?: number;
  nowMs?: number;
  secret?: string;
  env?: Partial<DppCloudflareEnv>;
}

export type VerifyOneClickUpgradeTokenResult =
  | {
      valid: true;
      status: 200;
      payload: OneClickUpgradeTokenPayload;
      expiresAtMs: number;
    }
  | {
      valid: false;
      status: 403;
      code:
        | "MISSING_UPGRADE_TOKEN"
        | "MALFORMED_UPGRADE_TOKEN"
        | "INVALID_UPGRADE_TOKEN_SIGNATURE"
        | "INVALID_UPGRADE_TOKEN_PAYLOAD"
        | "UPGRADE_TOKEN_EXPIRED"
        | "ENTERPRISE_OUT_OF_SCOPE";
      error: string;
    };

export interface AuthorizeNetUpgradeCheckoutInput {
  sku: string;
  upgradeToken?: string | null;
  licenseKey?: string | null;
  domain?: string | null;
  nowMs?: number;
}

export type AuthorizeNetUpgradeCheckoutResult =
  | {
      authorized: true;
      ok: true;
      status: 200;
      canonicalSku: CanonicalUpgradeDppSku;
      authMethod: "ONE_CLICK_TOKEN" | "LICENSE_KEY";
      tenantId: string;
      licenseKeyHash: string;
      domain: string | null;
      nonce: string | null;
      euOperatorName: string;
      euOperatorImpressumUrl: string;
      customHostname: string | null;
    }
  | {
      authorized: false;
      ok: false;
      status: 400 | 403 | 409;
      code: string;
      error: string;
    };

interface KvLicenseSnapshot {
  status?: string;
  revoked?: boolean;
  active?: boolean;
  upgrade_credit_used?: boolean | number;
  tier?: string;
  eu_operator_name?: string;
  eu_operator_impressum_url?: string;
  custom_hostname?: string | null;
}

function encodeBase64UrlUtf8(raw: string): string {
  const bytes = new TextEncoder().encode(raw);
  let binary = "";
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function decodeBase64UrlUtf8(b64Url: string): string | null {
  if (!/^[A-Za-z0-9_-]+$/.test(b64Url)) return null;
  const padLen = (4 - (b64Url.length % 4)) % 4;
  const padded = b64Url.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat(padLen);
  try {
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return null;
  }
}

export function resolveUpgradeTokenSecret(
  env?: Partial<DppCloudflareEnv> | null,
  explicitSecret?: string | null
): string {
  if (typeof explicitSecret === "string" && explicitSecret.trim().length > 0) {
    return explicitSecret.trim();
  }
  const magic =
    typeof env?.DPP_MAGIC_LINK_SECRET === "string"
      ? env.DPP_MAGIC_LINK_SECRET.trim()
      : "";
  if (magic) return magic;

  const webhook =
    typeof env?.CREEM_WEBHOOK_SECRET === "string"
      ? env.CREEM_WEBHOOK_SECRET.trim()
      : "";
  if (webhook) return webhook;

  return DEFAULT_LOCAL_UPGRADE_HMAC_SECRET;
}

/**
 * Normalizes upgrade SKU aliases into canonical `DppSkuCode` upgrade SKUs:
 * - `SINGLE_UPGRADE_420` / `STD_UPGRADE_420` / `CREEM_SKU_STD_UPGRADE_420` / `CREEM_SKU_SINGLE_UPGRADE_420` -> `SINGLE_UPGRADE_420`
 * - `PRO_UPGRADE_1420` / `CREEM_SKU_PRO_UPGRADE_1420` -> `PRO_UPGRADE_1420`
 * Returns `null` for non-upgrade SKUs.
 */
export function normalizeUpgradeSkuAlias(
  rawSku: string | null | undefined
): CanonicalUpgradeDppSku | null {
  if (typeof rawSku !== "string") return null;
  const normalized = rawSku.trim().toUpperCase();
  if (!normalized) return null;

  if (
    normalized === "SINGLE_UPGRADE_420" ||
    normalized === "STD_UPGRADE_420" ||
    normalized === "CREEM_SKU_STD_UPGRADE_420" ||
    normalized === "CREEM_SKU_SINGLE_UPGRADE_420" ||
    normalized === "PROD_DPP_SINGLE_UPGRADE_420"
  ) {
    return "SINGLE_UPGRADE_420";
  }

  if (
    normalized === "PRO_UPGRADE_1420" ||
    normalized === "CREEM_SKU_PRO_UPGRADE_1420" ||
    normalized === "PROD_DPP_PRO_UPGRADE_1420"
  ) {
    return "PRO_UPGRADE_1420";
  }

  return null;
}

export function isUpgradeOnlySku(rawSku: string | null | undefined): boolean {
  return normalizeUpgradeSkuAlias(rawSku) !== null;
}

function toEpochMs(expValue: number): number {
  // Values < 1e11 represent Unix epoch seconds; >= 1e11 represent epoch milliseconds
  return expValue < 100_000_000_000 ? expValue * 1000 : expValue;
}

/**
 * Mints a Web Crypto `HMAC-SHA256` signed 1-click ocean-transit upgrade token
 * formatted as `<payloadBase64Url>.<sigHex>` encoding `{ domain, tenant_id, nonce, exp }`.
 */
export async function mintOneClickUpgradeToken(
  input: MintOneClickUpgradeTokenInput,
  envOrSecret?: Partial<DppCloudflareEnv> | string
): Promise<string> {
  const icp = checkGtmNegativeIcp(input.domain);
  if (icp.outOfScope) {
    throw new OneClickUpgradeAuthError(
      icp.reason ?? "Enterprise domain is excluded under Negative ICP Mandate.",
      403,
      "ENTERPRISE_OUT_OF_SCOPE"
    );
  }

  const normalizedDomain = normalizeDomainSlug(input.domain);
  if (!normalizedDomain) {
    throw new OneClickUpgradeAuthError(
      "A valid SMB storefront domain is required to mint an upgrade token.",
      400,
      "INVALID_UPGRADE_DOMAIN"
    );
  }

  const tenantId = (input.tenant_id ?? input.tenantId ?? "").trim();
  if (!tenantId) {
    throw new OneClickUpgradeAuthError(
      "tenant_id is required to mint a 1-click upgrade token.",
      400,
      "MISSING_TENANT_ID"
    );
  }

  const nowMs = input.nowMs ?? Date.now();
  const ttlMs = input.ttlMs ?? DEFAULT_UPGRADE_TOKEN_TTL_MS;
  const exp =
    typeof input.exp === "number" && Number.isFinite(input.exp)
      ? input.exp
      : Math.floor((nowMs + ttlMs) / 1000);
  const nonce =
    (input.nonce && input.nonce.trim()) || crypto.randomUUID().replace(/-/g, "");

  const payload: OneClickUpgradeTokenPayload = {
    domain: normalizedDomain,
    tenant_id: tenantId,
    nonce,
    exp,
  };

  const explicitSecret =
    typeof envOrSecret === "string" ? envOrSecret : input.secret;
  const envObj =
    typeof envOrSecret === "object" && envOrSecret !== null
      ? envOrSecret
      : input.env;
  const secret = resolveUpgradeTokenSecret(envObj, explicitSecret);

  const payloadBase64Url = encodeBase64UrlUtf8(JSON.stringify(payload));
  const sigHex = await hmacSha256Hex(secret, payloadBase64Url);
  return `${payloadBase64Url}.${sigHex}`;
}

/**
 * Verifies a 1-click upgrade token (`<payloadBase64Url>.<sigHex>`) using constant-time
 * HMAC-SHA256 hex comparison, strict payload validation, Negative ICP check, and expiry enforcement.
 */
export async function verifyOneClickUpgradeTokenSignature(
  token: string | null | undefined,
  optionsOrSecret?:
    | {
        secret?: string;
        env?: Partial<DppCloudflareEnv>;
        nowMs?: number;
      }
    | string
): Promise<VerifyOneClickUpgradeTokenResult> {
  if (typeof token !== "string" || token.trim().length === 0) {
    return {
      valid: false,
      status: 403,
      code: "MISSING_UPGRADE_TOKEN",
      error: "Missing 1-click upgrade token (?ut=).",
    };
  }

  const trimmed = token.trim();
  const parts = trimmed.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    return {
      valid: false,
      status: 403,
      code: "MALFORMED_UPGRADE_TOKEN",
      error: "Malformed 1-click upgrade token; expected <payloadBase64Url>.<sigHex>.",
    };
  }

  const [payloadBase64Url, sigHex] = parts;
  if (!HEX_64_RE.test(sigHex)) {
    return {
      valid: false,
      status: 403,
      code: "INVALID_UPGRADE_TOKEN_SIGNATURE",
      error: "Invalid HMAC-SHA256 signature encoding on upgrade token.",
    };
  }

  const opts =
    typeof optionsOrSecret === "string"
      ? { secret: optionsOrSecret }
      : optionsOrSecret ?? {};
  const secret = resolveUpgradeTokenSecret(opts.env, opts.secret);
  const expectedSig = await hmacSha256Hex(secret, payloadBase64Url);

  if (!timingSafeHexEqual(expectedSig, sigHex.toLowerCase())) {
    return {
      valid: false,
      status: 403,
      code: "INVALID_UPGRADE_TOKEN_SIGNATURE",
      error: "HMAC-SHA256 signature verification failed for upgrade token.",
    };
  }

  const decodedJson = decodeBase64UrlUtf8(payloadBase64Url);
  if (!decodedJson) {
    return {
      valid: false,
      status: 403,
      code: "MALFORMED_UPGRADE_TOKEN",
      error: "Unable to decode Base64URL upgrade token payload.",
    };
  }

  let parsedRaw: unknown;
  try {
    parsedRaw = JSON.parse(decodedJson);
  } catch {
    return {
      valid: false,
      status: 403,
      code: "INVALID_UPGRADE_TOKEN_PAYLOAD",
      error: "Upgrade token payload is not valid JSON.",
    };
  }

  const parsed = OneClickUpgradeTokenPayloadSchema.safeParse(parsedRaw);
  if (!parsed.success) {
    return {
      valid: false,
      status: 403,
      code: "INVALID_UPGRADE_TOKEN_PAYLOAD",
      error: "Upgrade token payload failed schema validation.",
    };
  }

  const icp = checkGtmNegativeIcp(parsed.data.domain);
  if (icp.outOfScope) {
    return {
      valid: false,
      status: 403,
      code: "ENTERPRISE_OUT_OF_SCOPE",
      error: icp.reason ?? "Enterprise domain is excluded under Negative ICP Mandate.",
    };
  }

  const normalizedDomain = normalizeDomainSlug(parsed.data.domain);
  if (!normalizedDomain) {
    return {
      valid: false,
      status: 403,
      code: "INVALID_UPGRADE_TOKEN_PAYLOAD",
      error: "Upgrade token contains an invalid domain slug.",
    };
  }

  const nowMs = opts.nowMs ?? Date.now();
  const expiresAtMs = toEpochMs(parsed.data.exp);
  if (expiresAtMs <= nowMs) {
    return {
      valid: false,
      status: 403,
      code: "UPGRADE_TOKEN_EXPIRED",
      error: "1-click ocean-transit upgrade token has expired.",
    };
  }

  return {
    valid: true,
    status: 200,
    payload: {
      ...parsed.data,
      domain: normalizedDomain,
    },
    expiresAtMs,
  };
}

/**
 * Persists or rotates `upgrade_nonce` on `lead_channel_attribution` without overwriting `first_touch_channel`.
 */
export async function persistUpgradeNonceForDomain(
  db: D1DatabaseLike,
  params: {
    domain: string;
    nonce: string;
    channel?:
      | "PLAN_A_OUTBOUND"
      | "PLAN_B_MICROTOOL"
      | "PLAN_C_IMPORTER"
      | "PLAN_D_ECOSYSTEM";
    paid79ActivatedAt?: string | null;
    nowIso?: string;
  }
): Promise<void> {
  const normalizedDomain = normalizeDomainSlug(params.domain);
  if (!normalizedDomain) {
    throw new OneClickUpgradeAuthError(
      "Invalid domain for upgrade_nonce persistence.",
      400,
      "INVALID_UPGRADE_DOMAIN"
    );
  }
  const channel = params.channel ?? "PLAN_A_OUTBOUND";
  const nowIso = params.nowIso ?? new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO lead_channel_attribution (
         domain,
         first_touch_channel,
         last_touch_channel,
         paid_79_activated_at,
         upgrade_nonce,
         updated_at
       ) VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(domain) DO UPDATE SET
         paid_79_activated_at = COALESCE(lead_channel_attribution.paid_79_activated_at, excluded.paid_79_activated_at),
         upgrade_nonce = excluded.upgrade_nonce,
         updated_at = excluded.updated_at`
    )
    .bind(
      normalizedDomain,
      channel,
      channel,
      params.paid79ActivatedAt ?? nowIso,
      params.nonce.trim(),
      nowIso
    )
    .run();
}

function parseKvSnapshot(raw: string | null): KvLicenseSnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as unknown;
    return parsed && typeof parsed === "object"
      ? (parsed as KvLicenseSnapshot)
      : null;
  } catch {
    return null;
  }
}

function isCustomHostnameCompatibleWithDomain(
  customHostname: string | null | undefined,
  domain: string
): boolean {
  if (!customHostname || !customHostname.trim()) return true;
  const host = customHostname.trim().toLowerCase().replace(/\.+$/, "");
  return host === domain || host.endsWith(`.${domain}`);
}

/**
 * Authorizes a net-upgrade checkout (`SINGLE_UPGRADE_420` / `STD_UPGRADE_420` / `PRO_UPGRADE_1420`)
 * strictly against `DB_EU` (`dpp_tenants`, `lead_channel_attribution.upgrade_nonce`, and `gtm_leads`):
 * - Auto-resolves `{ tenantId, licenseKeyHash, domain, euOperatorName, euOperatorImpressumUrl, customHostname }`
 *   for 1-tap mobile upgrades from `TRANSIT_UPGRADE_D3/D14/D25` emails.
 * - Hard-rejects (`status: 403`) tampered/expired tokens, enterprise giants, or unpaid domains without a verified `LOCK_79` record.
 * - Hard-rejects (`status: 409`) double-redemption attempts when `$79` credit or `upgrade_nonce` was already redeemed.
 */
export async function authorizeNetUpgradeCheckoutFromTokenOrDb(
  overrideEnv: Partial<DppCloudflareEnv> | undefined,
  input: AuthorizeNetUpgradeCheckoutInput
): Promise<AuthorizeNetUpgradeCheckoutResult> {
  const canonicalSku = normalizeUpgradeSkuAlias(input.sku);
  if (!canonicalSku) {
    return {
      authorized: false,
      ok: false,
      status: 400,
      code: "NOT_AN_UPGRADE_SKU",
      error: `SKU "${String(input.sku)}" is not a discounted LOCK_79 net-upgrade SKU.`,
    };
  }

  if (input.domain && input.domain.trim().length > 0) {
    const icp = checkGtmNegativeIcp(input.domain);
    if (icp.outOfScope) {
      return {
        authorized: false,
        ok: false,
        status: 403,
        code: "ENTERPRISE_OUT_OF_SCOPE",
        error:
          icp.reason ??
          "Enterprise domain is excluded under SiteReady AI's Negative ICP Mandate.",
      };
    }
  }

  const env = await resolveDppEnv(overrideEnv);
  const suppliedToken =
    typeof input.upgradeToken === "string" ? input.upgradeToken.trim() : "";
  const suppliedLicenseKey =
    typeof input.licenseKey === "string" ? input.licenseKey.trim() : "";
  const suppliedDomain =
    typeof input.domain === "string" && input.domain.trim().length > 0
      ? normalizeDomainSlug(input.domain)
      : null;

  // Path 1: 1-Click HMAC-SHA256 Upgrade Token (`?ut=<payloadBase64Url>.<sigHex>`)
  if (suppliedToken.length > 0) {
    const verified = await verifyOneClickUpgradeTokenSignature(suppliedToken, {
      env,
      nowMs: input.nowMs,
    });
    if (!verified.valid) {
      return {
        authorized: false,
        ok: false,
        status: 403,
        code: verified.code,
        error: verified.error,
      };
    }

    const { domain: tokenDomain, tenant_id: tokenTenantId, nonce: tokenNonce } =
      verified.payload;

    if (suppliedDomain && suppliedDomain !== tokenDomain) {
      return {
        authorized: false,
        ok: false,
        status: 403,
        code: "UPGRADE_TOKEN_DOMAIN_MISMATCH",
        error: "Request domain does not match the signed 1-click upgrade token domain.",
      };
    }

    const tenant = await env.DB_EU.prepare(
      `SELECT
         tenant_id,
         license_key_hash,
         tier,
         custom_hostname,
         eu_operator_name,
         eu_operator_impressum_url,
         upgrade_credit_used,
         created_at
       FROM dpp_tenants
       WHERE tenant_id = ?`
    )
      .bind(tokenTenantId)
      .first<DppTenantRow>();

    if (!tenant) {
      return {
        authorized: false,
        ok: false,
        status: 403,
        code: "UNPAID_DOMAIN_NO_LOCK_79_TENANT",
        error: "No active $79 LOCK_79 tenant record exists in DB_EU for this upgrade token.",
      };
    }

    if (tenant.custom_hostname) {
      const hostIcp = checkGtmNegativeIcp(tenant.custom_hostname);
      if (hostIcp.outOfScope) {
        return {
          authorized: false,
          ok: false,
          status: 403,
          code: "ENTERPRISE_OUT_OF_SCOPE",
          error:
            hostIcp.reason ??
            "Enterprise custom_hostname is excluded under Negative ICP Mandate.",
        };
      }
      if (!isCustomHostnameCompatibleWithDomain(tenant.custom_hostname, tokenDomain)) {
        return {
          authorized: false,
          ok: false,
          status: 403,
          code: "TENANT_DOMAIN_MISMATCH",
          error: "Signed token domain does not match the registered tenant custom_hostname.",
        };
      }
    }

    const kvRaw = await env.KV_LICENSES.get(`license:${tenant.license_key_hash}`);
    const kvSnap = parseKvSnapshot(kvRaw);
    if (
      kvSnap &&
      (kvSnap.revoked === true ||
        kvSnap.active === false ||
        kvSnap.status === "revoked" ||
        kvSnap.status === "disputed")
    ) {
      return {
        authorized: false,
        ok: false,
        status: 403,
        code: "REVOKED_LOCK_79_LICENSE",
        error: "The underlying $79 LOCK_79 license has been revoked or disputed.",
      };
    }

    const creditUsedDb = Number(tenant.upgrade_credit_used) !== 0;
    const creditUsedKv =
      kvSnap?.upgrade_credit_used === true || kvSnap?.upgrade_credit_used === 1;
    if (creditUsedDb || creditUsedKv) {
      return {
        authorized: false,
        ok: false,
        status: 409,
        code: "UPGRADE_CREDIT_ALREADY_REDEEMED",
        error:
          "This $79 LOCK_79 upgrade credit has already been redeemed and cannot be applied twice.",
      };
    }

    // Optional GTM lead cross-check: block double-upgrade if already PAID_ANNUAL, or block explicitly unpaid lead
    try {
      const gtmLead = await env.DB_EU.prepare(
        "SELECT outreach_status FROM gtm_leads WHERE domain = ?"
      )
        .bind(tokenDomain)
        .first<{ outreach_status: string }>();

      if (gtmLead?.outreach_status === "PAID_ANNUAL") {
        return {
          authorized: false,
          ok: false,
          status: 409,
          code: "UPGRADE_CREDIT_ALREADY_REDEEMED",
          error: "Domain is already upgraded to PAID_ANNUAL in DB_EU.",
        };
      }
    } catch {
      // `gtm_leads` table optional in minimal test schemas
    }

    if (tenant.tier !== "LOCK_79") {
      if (tenant.tier === "SINGLE_499" || tenant.tier === "PRO_1499") {
        return {
          authorized: false,
          ok: false,
          status: 409,
          code: "UPGRADE_CREDIT_ALREADY_REDEEMED",
          error: `Tenant has already upgraded to annual tier ${tenant.tier}.`,
        };
      }
      return {
        authorized: false,
        ok: false,
        status: 403,
        code: "INELIGIBLE_TENANT_TIER",
        error: `Net upgrade SKU ${canonicalSku} requires tier LOCK_79 (found ${tenant.tier}).`,
      };
    }

    // Verify `lead_channel_attribution.upgrade_nonce` when set (prevents token replay after redemption/rotation)
    try {
      const attrRow = await env.DB_EU.prepare(
        "SELECT upgrade_nonce FROM lead_channel_attribution WHERE domain = ?"
      )
        .bind(tokenDomain)
        .first<{ upgrade_nonce: string | null }>();

      if (attrRow && typeof attrRow.upgrade_nonce === "string" && attrRow.upgrade_nonce.trim().length > 0) {
        const storedNonce = attrRow.upgrade_nonce.trim();
        if (
          storedNonce === "REDEEMED" ||
          storedNonce.startsWith("REDEEMED:")
        ) {
          return {
            authorized: false,
            ok: false,
            status: 409,
            code: "UPGRADE_NONCE_ALREADY_REDEEMED",
            error: "This 1-click upgrade token nonce has already been redeemed.",
          };
        }
        if (!timingSafeStringEqual(storedNonce, tokenNonce)) {
          return {
            authorized: false,
            ok: false,
            status: 403,
            code: "UPGRADE_NONCE_MISMATCH",
            error: "Upgrade token nonce does not match the active nonce in DB_EU.",
          };
        }
      }
    } catch {
      // `lead_channel_attribution` optional only if older schema without 0008 is queried
    }

    return {
      authorized: true,
      ok: true,
      status: 200,
      canonicalSku,
      authMethod: "ONE_CLICK_TOKEN",
      tenantId: tenant.tenant_id,
      licenseKeyHash: tenant.license_key_hash,
      domain: tokenDomain,
      nonce: tokenNonce,
      euOperatorName: tenant.eu_operator_name,
      euOperatorImpressumUrl: tenant.eu_operator_impressum_url,
      customHostname: tenant.custom_hostname ?? null,
    };
  }

  // Path 2: Explicit raw `licenseKey` verification against `DB_EU.dpp_tenants`
  if (suppliedLicenseKey.length > 0) {
    const licenseKeyHash = await sha256Hex(suppliedLicenseKey);
    const tenant = await env.DB_EU.prepare(
      `SELECT
         tenant_id,
         license_key_hash,
         tier,
         custom_hostname,
         eu_operator_name,
         eu_operator_impressum_url,
         upgrade_credit_used,
         created_at
       FROM dpp_tenants
       WHERE license_key_hash = ?`
    )
      .bind(licenseKeyHash)
      .first<DppTenantRow>();

    const kvRaw = await env.KV_LICENSES.get(`license:${licenseKeyHash}`);
    const kvSnap = parseKvSnapshot(kvRaw);

    if (!tenant) {
      return {
        authorized: false,
        ok: false,
        status: 403,
        code: "INVALID_LOCK_79_LICENSE",
        error: "Supplied licenseKey does not match any paid $79 LOCK_79 tenant in DB_EU.",
      };
    }

    if (
      kvSnap &&
      (kvSnap.revoked === true ||
        kvSnap.active === false ||
        kvSnap.status === "revoked" ||
        kvSnap.status === "disputed")
    ) {
      return {
        authorized: false,
        ok: false,
        status: 403,
        code: "REVOKED_LOCK_79_LICENSE",
        error: "Supplied $79 LOCK_79 license has been revoked or disputed.",
      };
    }

    if (
      Number(tenant.upgrade_credit_used) !== 0 ||
      kvSnap?.upgrade_credit_used === true ||
      kvSnap?.upgrade_credit_used === 1
    ) {
      return {
        authorized: false,
        ok: false,
        status: 409,
        code: "UPGRADE_CREDIT_ALREADY_REDEEMED",
        error:
          "This $79 LOCK_79 upgrade credit has already been redeemed and cannot be applied twice.",
      };
    }

    if (tenant.tier !== "LOCK_79") {
      return {
        authorized: false,
        ok: false,
        status: 403,
        code: "INELIGIBLE_TENANT_TIER",
        error: `Net upgrade SKU ${canonicalSku} requires tier LOCK_79 (found ${tenant.tier}).`,
      };
    }

    if (tenant.custom_hostname) {
      const hostIcp = checkGtmNegativeIcp(tenant.custom_hostname);
      if (hostIcp.outOfScope) {
        return {
          authorized: false,
          ok: false,
          status: 403,
          code: "ENTERPRISE_OUT_OF_SCOPE",
          error:
            hostIcp.reason ??
            "Enterprise custom_hostname is excluded under Negative ICP Mandate.",
        };
      }
    }

    const derivedDomain =
      suppliedDomain ||
      (tenant.custom_hostname
        ? normalizeDomainSlug(tenant.custom_hostname.replace(/^id\./i, ""))
        : null);

    return {
      authorized: true,
      ok: true,
      status: 200,
      canonicalSku,
      authMethod: "LICENSE_KEY",
      tenantId: tenant.tenant_id,
      licenseKeyHash: tenant.license_key_hash,
      domain: derivedDomain,
      nonce: null,
      euOperatorName: tenant.eu_operator_name,
      euOperatorImpressumUrl: tenant.eu_operator_impressum_url,
      customHostname: tenant.custom_hostname ?? null,
    };
  }

  // Path 3: Neither signed upgradeToken nor valid licenseKey provided -> HARD-REJECT (403)
  if (suppliedDomain) {
    try {
      const gtmLead = await env.DB_EU.prepare(
        "SELECT outreach_status FROM gtm_leads WHERE domain = ?"
      )
        .bind(suppliedDomain)
        .first<{ outreach_status: string }>();
      if (!gtmLead || gtmLead.outreach_status !== "PAID_79") {
        return {
          authorized: false,
          ok: false,
          status: 403,
          code: "UNPAID_DOMAIN_UPGRADE_FORBIDDEN",
          error: `Discounted upgrade SKU ${canonicalSku} is forbidden for unpaid domain "${suppliedDomain}". Purchase LOCK_79 ($79) or full annual tier first.`,
        };
      }
    } catch {
      // fall through to generic 403
    }
  }

  return {
    authorized: false,
    ok: false,
    status: 403,
    code: "MISSING_LOCK_79_UPGRADE_CREDENTIAL",
    error: `Upgrade SKU ${canonicalSku} ($420 / $1,420) requires a verified HMAC-signed 1-click upgrade token (?ut=) or valid $79 LOCK_79 licenseKey.`,
  };
}
