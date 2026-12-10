import {
  type DppCloudflareEnv,
  type DppModelRow,
  type DppTenantRow,
  hmacSha256Hex,
  sha256Hex,
  timingSafeHexEqual,
} from "@/lib/dpp/runtime";
import {
  type AuthorityTierFields,
  type BatteryPassportPayload,
  BatteryPassportSchema,
  type LegitimateInterestTierFields,
  type PublicTierFields,
} from "@/lib/dpp/schema";

export const MAX_PDF_UPLOAD_BYTES = 25 * 1024 * 1024; // 25 MB exact ceiling
export const DEFAULT_UPLOAD_TTL_SECONDS = 900; // 15 minutes

export interface VerifiedLicenseAuth {
  ok: true;
  tenant: DppTenantRow;
  licenseKeyHash: string;
}

export interface FailedLicenseAuth {
  ok: false;
  status: 401 | 403;
  error: string;
}

export type LicenseAuthResult = VerifiedLicenseAuth | FailedLicenseAuth;

interface KvLicenseRecord {
  tenant_id?: string;
  tenantId?: string;
  tier?: string;
  active?: boolean;
  status?: string;
  revoked?: boolean;
  custom_hostname?: string | null;
  eu_operator_name?: string;
  eu_operator_impressum_url?: string;
  upgrade_credit_used?: number;
}

function normalizeTier(raw: string | undefined): DppTenantRow["tier"] {
  if (raw === "LOCK_79" || raw === "SINGLE_499" || raw === "PRO_1499") {
    return raw;
  }
  return "SINGLE_499";
}

export function extractLicenseKeyFromRequest(req: Request): string | null {
  const direct = req.headers.get("x-license-key")?.trim();
  if (direct) return direct;

  const authHeader = req.headers.get("authorization")?.trim();
  if (authHeader && /^bearer\s+/i.test(authHeader)) {
    const token = authHeader.replace(/^bearer\s+/i, "").trim();
    if (token.length > 0) return token;
  }
  return null;
}

function isKvRecordRevoked(rawKv: string): { revoked: boolean; parsed: KvLicenseRecord | null } {
  const trimmed = rawKv.trim();
  if (!trimmed) return { revoked: true, parsed: null };
  if (trimmed.toLowerCase() === "revoked" || trimmed.toLowerCase() === "inactive") {
    return { revoked: true, parsed: null };
  }
  if (trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed) as KvLicenseRecord;
      const isRevoked =
        parsed.active === false ||
        parsed.revoked === true ||
        (typeof parsed.status === "string" &&
          ["revoked", "inactive", "expired", "canceled"].includes(parsed.status.toLowerCase()));
      return { revoked: isRevoked, parsed };
    } catch {
      return { revoked: false, parsed: null };
    }
  }
  return {
    revoked: false,
    parsed: {
      tier: normalizeTier(trimmed),
      active: true,
    },
  };
}

/**
 * Verifies an active License Key (`x-license-key` or `Authorization: Bearer <key>`)
 * against `KV_LICENSES` or `dpp_tenants.license_key_hash` via `sha256Hex`.
 */
export async function verifyActiveDppLicense(
  req: Request,
  env: DppCloudflareEnv
): Promise<LicenseAuthResult> {
  const rawKey = extractLicenseKeyFromRequest(req);
  if (!rawKey) {
    return {
      ok: false,
      status: 401,
      error: "Missing active License Key. Provide x-license-key or Authorization: Bearer <key>.",
    };
  }

  const licenseKeyHash = await sha256Hex(rawKey);

  const kvCandidates = [
    `license:${licenseKeyHash}`,
    licenseKeyHash,
    `license:${rawKey}`,
    rawKey,
  ];

  let matchedKvRaw: string | null = null;
  for (const kvKey of kvCandidates) {
    const val = await env.KV_LICENSES.get(kvKey);
    if (val !== null) {
      matchedKvRaw = val;
      break;
    }
  }

  if (matchedKvRaw !== null) {
    const kvCheck = isKvRecordRevoked(matchedKvRaw);
    if (kvCheck.revoked) {
      return {
        ok: false,
        status: 403,
        error: "License key has been revoked or deactivated.",
      };
    }
  }

  const dbTenant = await env.DB_EU.prepare(
    "SELECT * FROM dpp_tenants WHERE license_key_hash = ?"
  )
    .bind(licenseKeyHash)
    .first<DppTenantRow>();

  if (dbTenant) {
    return {
      ok: true,
      tenant: dbTenant,
      licenseKeyHash,
    };
  }

  if (matchedKvRaw !== null) {
    const { parsed } = isKvRecordRevoked(matchedKvRaw);
    const tenantId =
      parsed?.tenant_id ?? parsed?.tenantId ?? `tenant_${licenseKeyHash.slice(0, 12)}`;

    const existingById = await env.DB_EU.prepare(
      "SELECT * FROM dpp_tenants WHERE tenant_id = ?"
    )
      .bind(tenantId)
      .first<DppTenantRow>();

    if (existingById) {
      return {
        ok: true,
        tenant: existingById,
        licenseKeyHash,
      };
    }

    const synthesizedTenant: DppTenantRow = {
      tenant_id: tenantId,
      license_key_hash: licenseKeyHash,
      tier: normalizeTier(parsed?.tier),
      custom_hostname: parsed?.custom_hostname ?? null,
      eu_operator_name: parsed?.eu_operator_name ?? "Verified EU Economic Operator",
      eu_operator_impressum_url:
        parsed?.eu_operator_impressum_url ?? "https://example.de/impressum",
      upgrade_credit_used: Number(parsed?.upgrade_credit_used ?? 0),
      created_at: new Date().toISOString(),
    };

    await env.DB_EU.prepare(
      `INSERT OR REPLACE INTO dpp_tenants (
        tenant_id,
        license_key_hash,
        tier,
        custom_hostname,
        eu_operator_name,
        eu_operator_impressum_url,
        upgrade_credit_used,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        synthesizedTenant.tenant_id,
        synthesizedTenant.license_key_hash,
        synthesizedTenant.tier,
        synthesizedTenant.custom_hostname,
        synthesizedTenant.eu_operator_name,
        synthesizedTenant.eu_operator_impressum_url,
        synthesizedTenant.upgrade_credit_used,
        synthesizedTenant.created_at
      )
      .run();

    return {
      ok: true,
      tenant: synthesizedTenant,
      licenseKeyHash,
    };
  }

  return {
    ok: false,
    status: 401,
    error: "Invalid or unrecognized EU DPP License Key.",
  };
}

function resolveSigningSecret(env: DppCloudflareEnv): string {
  return (
    env.DPP_MAGIC_LINK_SECRET ||
    env.CREEM_WEBHOOK_SECRET ||
    "siteready-dpp-local-hmac-secret"
  );
}

export async function signDppUploadToken(params: {
  env: DppCloudflareEnv;
  tenantId: string;
  objectKey: string;
  expiresAtEpochSec: number;
  maxBytes?: number;
}): Promise<string> {
  const maxBytes = params.maxBytes ?? MAX_PDF_UPLOAD_BYTES;
  const canonical = `dpp-upload-v1:${params.tenantId}:${params.objectKey}:${params.expiresAtEpochSec}:${maxBytes}:application/pdf`;
  return hmacSha256Hex(resolveSigningSecret(params.env), canonical);
}

export async function verifyDppUploadToken(params: {
  env: DppCloudflareEnv;
  tenantId: string;
  objectKey: string;
  expiresAtEpochSec: number;
  signatureHex: string;
  maxBytes?: number;
}): Promise<{ valid: boolean; reason?: string }> {
  if (!Number.isFinite(params.expiresAtEpochSec)) {
    return { valid: false, reason: "Invalid upload token expiration timestamp." };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (params.expiresAtEpochSec < nowSec) {
    return { valid: false, reason: "Signed upload URL has expired." };
  }
  if (!params.objectKey.startsWith(`eu-dpp/${params.tenantId}/`)) {
    return { valid: false, reason: "Object key does not match signed tenant scope." };
  }
  const expected = await signDppUploadToken({
    env: params.env,
    tenantId: params.tenantId,
    objectKey: params.objectKey,
    expiresAtEpochSec: params.expiresAtEpochSec,
    maxBytes: params.maxBytes ?? MAX_PDF_UPLOAD_BYTES,
  });
  if (!timingSafeHexEqual(expected, params.signatureHex.toLowerCase())) {
    return { valid: false, reason: "Invalid HMAC signature on upload URL." };
  }
  return { valid: true };
}

/**
 * Reconstructs a validated `BatteryPassportPayload` from a `dpp_models` + `dpp_tenants` row pair,
 * supporting both pure `PublicTierFields` JSON and enriched metadata + `public_fields` JSON in `public_json`.
 */
export function reconstructPassportFromModelRow(
  model: DppModelRow,
  tenant: DppTenantRow
): BatteryPassportPayload {
  const parsedPublicRaw = JSON.parse(model.public_json || "{}") as Record<string, unknown>;
  const parsedRestrictedRaw = JSON.parse(model.restricted_json || "{}") as Record<string, unknown>;
  const parsedAuthorityRaw = JSON.parse(model.authority_json || "{}") as Record<string, unknown>;

  const publicFieldsCandidate = (parsedPublicRaw.public_fields ??
    parsedPublicRaw) as PublicTierFields;
  const restrictedFieldsCandidate = (parsedRestrictedRaw.legitimate_interest_fields ??
    parsedRestrictedRaw) as LegitimateInterestTierFields;
  const authorityFieldsCandidate = (parsedAuthorityRaw.authority_fields ??
    parsedAuthorityRaw) as AuthorityTierFields;

  const defaultCategory =
    model.regulatory_mode === "ITEM_DPP" ? "INDUSTRIAL_OVER_2KWH" : "PORTABLE_UNDER_2KWH";

  const candidate = {
    schema_version: "eu-2023-1542-v1" as const,
    model_id: model.model_id,
    tenant_id: model.tenant_id,
    gtin14: model.gtin14,
    regulatory_mode: model.regulatory_mode,
    battery_category:
      typeof parsedPublicRaw.battery_category === "string"
        ? parsedPublicRaw.battery_category
        : defaultCategory,
    status: model.status,
    brand_name:
      typeof parsedPublicRaw.brand_name === "string" && parsedPublicRaw.brand_name.trim()
        ? parsedPublicRaw.brand_name
        : tenant.eu_operator_name,
    model_name:
      typeof parsedPublicRaw.model_name === "string" && parsedPublicRaw.model_name.trim()
        ? parsedPublicRaw.model_name
        : `Battery Model ${model.gtin14}`,
    eu_operator_name:
      typeof parsedPublicRaw.eu_operator_name === "string" &&
      parsedPublicRaw.eu_operator_name.trim()
        ? parsedPublicRaw.eu_operator_name
        : tenant.eu_operator_name,
    eu_operator_address:
      typeof parsedPublicRaw.eu_operator_address === "string" &&
      parsedPublicRaw.eu_operator_address.trim()
        ? parsedPublicRaw.eu_operator_address
        : "EU Authorised Representative / Economic Operator Address",
    eu_operator_impressum_url:
      typeof parsedPublicRaw.eu_operator_impressum_url === "string" &&
      parsedPublicRaw.eu_operator_impressum_url.startsWith("http")
        ? parsedPublicRaw.eu_operator_impressum_url
        : tenant.eu_operator_impressum_url,
    de_store_utm_url:
      typeof parsedPublicRaw.de_store_utm_url === "string"
        ? parsedPublicRaw.de_store_utm_url
        : null,
    operator_confirmed: model.operator_confirmed === 1,
    economic_operator_tos_accepted:
      parsedPublicRaw.economic_operator_tos_accepted === true || model.operator_confirmed === 1,
    public_fields: publicFieldsCandidate,
    legitimate_interest_fields: restrictedFieldsCandidate,
    authority_fields: authorityFieldsCandidate,
  };

  const validated = BatteryPassportSchema.safeParse(candidate);
  if (validated.success) {
    return validated.data;
  }

  // Fallback fill for partially seeded rows in DB_EU where restricted/authority JSON was left as '{}'
  const fallbackRestricted: LegitimateInterestTierFields = {
    detailed_composition_bom: {
      value: null,
      visibility_tier: "LEGITIMATE_INTEREST",
      confidence_score: null,
      missing_reason: "Pending detailed BOM entry or NDA external_vault_url.",
      operator_confirmed: false,
      external_vault_url: null,
    },
    disassembly_and_part_numbers: {
      value: null,
      visibility_tier: "LEGITIMATE_INTEREST",
      confidence_score: null,
      missing_reason: "Pending disassembly sequence & part catalog or NDA external_vault_url.",
      operator_confirmed: false,
      external_vault_url: null,
    },
    safety_measures_for_disassembly: {
      value: null,
      visibility_tier: "LEGITIMATE_INTEREST",
      confidence_score: null,
      missing_reason: "Pending high-voltage isolation & PPE disassembly instructions.",
      operator_confirmed: false,
      external_vault_url: null,
    },
    ...(Object.keys(parsedRestrictedRaw).length > 0 ? restrictedFieldsCandidate : {}),
  };

  const fallbackAuthority: AuthorityTierFields = {
    test_reports_compliance_proof: {
      value: null,
      visibility_tier: "AUTHORITY",
      confidence_score: null,
      missing_reason: "Pending UN38.3 / IEC 62619 test report reference or external_vault_url.",
      operator_confirmed: false,
      external_vault_url: null,
    },
    ...(Object.keys(parsedAuthorityRaw).length > 0 ? authorityFieldsCandidate : {}),
  };

  return BatteryPassportSchema.parse({
    ...candidate,
    legitimate_interest_fields: fallbackRestricted,
    authority_fields: fallbackAuthority,
  });
}
