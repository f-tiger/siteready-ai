import { z } from "zod";
import {
  authorizeNetUpgradeCheckoutFromTokenOrDb,
  mintOneClickUpgradeToken,
  normalizeUpgradeSkuAlias,
} from "@/lib/billing/one-click-upgrade-token";
import {
  CreemApiError,
  type CreemEnv,
  getCreemBaseUrl,
  getCreemMode,
  isCreemMockMode,
} from "@/lib/creem";
import { validateAndNormalizeGtin } from "@/lib/dpp/gs1";
import {
  normalizeShortlinkSlug,
  upsertPreGtinShortlinkAlias,
} from "@/lib/dpp/pre-gtin-resolver";
import {
  type DppCloudflareEnv,
  type DppTenantRow,
  hmacSha256Hex,
  resolveDppEnv,
  sha256Hex,
} from "@/lib/dpp/runtime";
import {
  cancelPendingStepsForPaidTier,
  enqueueStepIfEligible,
} from "@/lib/gtm/autonomy-controller";
import {
  GTM_TRANSIT_UPGRADE_STEP_TYPES,
  buildDripEmailTemplate,
  computeTransitUpgradeScheduleIsos,
} from "@/lib/gtm/drip-templates";
import {
  attributeGtmLeadPayment,
  checkGtmNegativeIcp,
} from "@/lib/gtm/human-intent-guard";
import {
  attributeGeoReferralConversion,
  isKnownBotOrCrawlerUserAgent,
} from "@/lib/seo/ai-referrer-tracker";
import { normalizeDomainSlug } from "@/lib/site-config";
import {
  recordEdgeFunnelEvent,
  sendSiteReadyGa4MpPurchase,
} from "@/lib/telemetry/edge-funnel-classifier";
import {
  SITEREADY_CHANNEL_ORIGINS,
  SITEREADY_COHORT_BUCKETS,
  type SiteReadyChannelOrigin,
  type SiteReadyCohortBucket,
  classifyChannelOrigin,
  classifyCohortBucket,
} from "@/lib/telemetry/siteready-analytics";

/**
 * Deterministic 5-SKU Creem Upgrade State Machine for SiteReady AI EU Battery DPP
 * Regulation (EU) 2023/1542 — $79 Pre-Shipment QR Lock -> $420/$499 Single -> $1,420/$1,499 Pro
 */

export const DPP_SKU_CODES = [
  "LOCK_79",
  "SINGLE_499",
  "SINGLE_UPGRADE_420",
  "PRO_1499",
  "PRO_UPGRADE_1420",
] as const;

export type DppSkuCode = (typeof DPP_SKU_CODES)[number];

export type DppTenantTier = "LOCK_79" | "SINGLE_499" | "PRO_1499";

export interface DppSkuDefinition {
  sku: DppSkuCode;
  envKey:
    | "CREEM_SKU_LOCK_79"
    | "CREEM_SKU_SINGLE_499"
    | "CREEM_SKU_SINGLE_UPGRADE_420"
    | "CREEM_SKU_PRO_1499"
    | "CREEM_SKU_PRO_UPGRADE_1420";
  defaultProductId: string;
  priceUsd: number;
  priceLabel: string;
  billing: "one-time" | "annual";
  targetTier: DppTenantTier;
  requiresLock79Credit: boolean;
  maxModelsQuota: number;
  includesEcoBackDePerk: boolean;
  label: string;
  summary: string;
}

export const DPP_SKU_CATALOG: Readonly<Record<DppSkuCode, DppSkuDefinition>> = {
  LOCK_79: {
    sku: "LOCK_79",
    envKey: "CREEM_SKU_LOCK_79",
    defaultProductId: "prod_dpp_lock_79",
    priceUsd: 79,
    priceLabel: "$79 one-time",
    billing: "one-time",
    targetTier: "LOCK_79",
    requiresLock79Credit: false,
    maxModelsQuota: 1,
    includesEcoBackDePerk: false,
    label: "Pre-Shipment CMYK K100 QR Lock",
    summary:
      "BYOC CNAME binding + GTIN route reservation + CMYK K100 (0 0 0 1 setcmykcolor) print-house QR pack. 100% credited toward Single or Pro.",
  },
  SINGLE_499: {
    sku: "SINGLE_499",
    envKey: "CREEM_SKU_SINGLE_499",
    defaultProductId: "prod_dpp_single_499",
    priceUsd: 499,
    priceLabel: "$499 / year",
    billing: "annual",
    targetTier: "SINGLE_499",
    requiresLock79Credit: false,
    maxModelsQuota: 1,
    includesEcoBackDePerk: false,
    label: "Standard Single Battery Line",
    summary:
      "Full Annex VI & Annex XIII 3-Tier RBAC passport hosting for 1 battery model line + VIES repairer gate + Worker .zip Escape Hatch.",
  },
  SINGLE_UPGRADE_420: {
    sku: "SINGLE_UPGRADE_420",
    envKey: "CREEM_SKU_SINGLE_UPGRADE_420",
    defaultProductId: "prod_dpp_single_upgrade_420",
    priceUsd: 420,
    priceLabel: "$420 / year (after $79 credit)",
    billing: "annual",
    targetTier: "SINGLE_499",
    requiresLock79Credit: true,
    maxModelsQuota: 1,
    includesEcoBackDePerk: false,
    label: "Single Battery Line Net Upgrade",
    summary:
      "Exclusively for $79 LOCK_79 holders when lab test reports arrive — 100% of your $79 Pre-Shipment Lock credited.",
  },
  PRO_1499: {
    sku: "PRO_1499",
    envKey: "CREEM_SKU_PRO_1499",
    defaultProductId: "prod_dpp_pro_1499",
    priceUsd: 1499,
    priceLabel: "$1,499 / year",
    billing: "annual",
    targetTier: "PRO_1499",
    requiresLock79Credit: false,
    maxModelsQuota: 25,
    includesEcoBackDePerk: true,
    label: "Flagship Multi-SKU Pro + EcoBack DE Perk",
    summary:
      "Up to 25 battery SKU lines + BYOC custom CNAME + verified feed syndication into getecoback.com German calculators & YouTube Shorts (Anzeige).",
  },
  PRO_UPGRADE_1420: {
    sku: "PRO_UPGRADE_1420",
    envKey: "CREEM_SKU_PRO_UPGRADE_1420",
    defaultProductId: "prod_dpp_pro_upgrade_1420",
    priceUsd: 1420,
    priceLabel: "$1,420 / year (after $79 credit)",
    billing: "annual",
    targetTier: "PRO_1499",
    requiresLock79Credit: true,
    maxModelsQuota: 25,
    includesEcoBackDePerk: true,
    label: "Flagship Multi-SKU Pro Net Upgrade",
    summary:
      "Exclusively for $79 LOCK_79 holders upgrading to Multi-SKU Pro + EcoBack DE channel perk — 100% of your $79 credited.",
  },
} as const;

export type DppSkuEnvLike = Partial<
  Pick<
    DppCloudflareEnv,
    | "CREEM_SKU_LOCK_79"
    | "CREEM_SKU_SINGLE_499"
    | "CREEM_SKU_SINGLE_UPGRADE_420"
    | "CREEM_SKU_PRO_1499"
    | "CREEM_SKU_PRO_UPGRADE_1420"
  >
> &
  Record<string, unknown>;

export function isDppSkuCode(value: unknown): value is DppSkuCode {
  return typeof value === "string" && (DPP_SKU_CODES as readonly string[]).includes(value);
}

export function isUpgradeDppSku(sku: DppSkuCode): boolean {
  return DPP_SKU_CATALOG[sku].requiresLock79Credit;
}

/**
 * Resolves all 5 concrete Creem Product IDs from environment bindings with
 * deterministic defaults matching `apps/web/wrangler.jsonc`.
 */
export function getDppProductIdMap(
  env: DppSkuEnvLike = process.env
): Record<DppSkuCode, string> {
  const resolveId = (def: DppSkuDefinition): string => {
    const raw = env?.[def.envKey];
    if (typeof raw === "string" && raw.trim().length > 0) {
      return raw.trim();
    }
    return def.defaultProductId;
  };

  return {
    LOCK_79: resolveId(DPP_SKU_CATALOG.LOCK_79),
    SINGLE_499: resolveId(DPP_SKU_CATALOG.SINGLE_499),
    SINGLE_UPGRADE_420: resolveId(DPP_SKU_CATALOG.SINGLE_UPGRADE_420),
    PRO_1499: resolveId(DPP_SKU_CATALOG.PRO_1499),
    PRO_UPGRADE_1420: resolveId(DPP_SKU_CATALOG.PRO_UPGRADE_1420),
  };
}

export function getProductIdForDppSku(
  sku: DppSkuCode,
  env: DppSkuEnvLike = process.env
): string {
  return getDppProductIdMap(env)[sku];
}

/**
 * Reverse lookup: resolves a Creem `product_id` into its canonical `DppSkuCode`, or `null`
 * if the product belongs to existing core SiteReady plans (`starter` / `pro` / `agency`).
 */
export function resolveDppSkuFromProductId(
  productId: string | null | undefined,
  env: DppSkuEnvLike = process.env
): DppSkuCode | null {
  if (typeof productId !== "string") return null;
  const trimmed = productId.trim();
  if (!trimmed) return null;
  const map = getDppProductIdMap(env);
  for (const sku of DPP_SKU_CODES) {
    if (map[sku] === trimmed) {
      return sku;
    }
  }
  return null;
}

/**
 * Predicate used by `apps/web/src/app/api/webhooks/creem/route.ts` in Phase 2
 * to delegate matching EU Battery DPP events cleanly while preserving HTTP 200
 * compatibility for core SiteReady SKUs.
 */
export function isDppCreemProductId(
  productId: string | null | undefined,
  env: DppSkuEnvLike = process.env
): boolean {
  return resolveDppSkuFromProductId(productId, env) !== null;
}

export interface DppKvLicenseRecord {
  tenant_id: string;
  license_key_hash: string;
  tier: DppTenantTier;
  last_sku: DppSkuCode;
  status: "active" | "revoked" | "disputed";
  max_models_quota: number;
  upgrade_credit_used: boolean;
  includes_ecoback_de_perk: boolean;
  eu_operator_name: string;
  eu_operator_impressum_url: string;
  custom_hostname: string | null;
  reserved_gtin14?: string | null;
  updated_at: string;
}

const HOSTNAME_RE =
  /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/;

export const DppCheckoutRequestSchema = z.object({
  sku: z.enum(DPP_SKU_CODES),
  licenseKey: z.string().trim().min(1).max(256).optional(),
  euOperatorName: z.string().trim().min(1).max(200).optional(),
  euOperatorImpressumUrl: z
    .string()
    .trim()
    .url("euOperatorImpressumUrl must be a valid URL")
    .refine((u) => u.startsWith("https://") || u.startsWith("http://"), {
      message: "euOperatorImpressumUrl must use https:// or http://",
    })
    .optional(),
  customHostname: z
    .string()
    .trim()
    .toLowerCase()
    .refine((h) => h === "" || (HOSTNAME_RE.test(h) && !h.endsWith(".localhost")), {
      message: "customHostname must be a valid public domain name (e.g. id.yourbrand.de)",
    })
    .optional(),
  gtin: z.string().trim().min(1).max(32).optional(),
  email: z.string().trim().email().optional(),
  domain: z.string().trim().max(253).optional(),
  lead_domain: z.string().trim().max(253).optional(),
  lock_mode: z.enum(["standard", "pre_cny"]).optional(),
  lockMode: z.enum(["standard", "pre_cny"]).optional(),
  model_sku: z.string().trim().max(120).optional(),
  modelSku: z.string().trim().max(120).optional(),
  ut: z.string().trim().max(1024).optional(),
  upgrade_token: z.string().trim().max(1024).optional(),
  upgradeToken: z.string().trim().max(1024).optional(),
  ref: z.string().trim().max(120).optional(),
  attribution_channel: z
    .enum([
      "PLAN_A_OUTBOUND",
      "PLAN_B_MICROTOOL",
      "PLAN_C_IMPORTER",
      "PLAN_D_ECOSYSTEM",
    ])
    .optional(),
  geo_ref_id: z.string().trim().max(128).optional(),
  landing_path: z.string().trim().max(512).optional(),
  user_agent: z.string().trim().max(512).optional(),
  cohort_bucket: z.enum(SITEREADY_COHORT_BUCKETS).optional(),
  channel_origin: z.enum(SITEREADY_CHANNEL_ORIGINS).optional(),
  utm_source: z.string().trim().max(64).optional(),
  utm_medium: z.string().trim().max(64).optional(),
  utm_campaign: z.string().trim().max(120).optional(),
  utm_content: z.string().trim().max(64).optional(),
});

export type DppCheckoutRequestInput = z.infer<typeof DppCheckoutRequestSchema>;

function inferLeadTouchChannelFromSignals(params: {
  explicitChannel?: string | null;
  ref?: string | null;
  landingPath?: string | null;
}): "PLAN_A_OUTBOUND" | "PLAN_B_MICROTOOL" | "PLAN_C_IMPORTER" | "PLAN_D_ECOSYSTEM" {
  const explicit = (params.explicitChannel ?? "").trim().toUpperCase();
  if (
    explicit === "PLAN_A_OUTBOUND" ||
    explicit === "PLAN_B_MICROTOOL" ||
    explicit === "PLAN_C_IMPORTER" ||
    explicit === "PLAN_D_ECOSYSTEM"
  ) {
    return explicit;
  }
  const combined = `${params.ref ?? ""} ${params.landingPath ?? ""}`.toLowerCase();
  if (
    combined.includes("eu_importer_mandate") ||
    combined.includes("lieferanten-batteriepass-check") ||
    combined.includes("importer")
  ) {
    return "PLAN_C_IMPORTER";
  }
  if (
    combined.includes("storefront_badge") ||
    combined.includes("ecoback") ||
    combined.includes("ecosystem")
  ) {
    return "PLAN_D_ECOSYSTEM";
  }
  if (
    combined.includes("free_microtool") ||
    combined.includes("gs1-battery-qr-checker") ||
    combined.includes("bfsg-statement-generator")
  ) {
    return "PLAN_B_MICROTOOL";
  }
  return "PLAN_A_OUTBOUND";
}

export class DppCheckoutError extends Error {
  constructor(
    message: string,
    public readonly status: number,
    public readonly code: string
  ) {
    super(message);
    this.name = "DppCheckoutError";
  }
}

export interface DppPreCnyReservedSlot {
  slotKey: string;
  domain: string;
  modelSku: string;
  status: "LOCKED_PRE_SHIPMENT";
  lockMode: "pre_cny";
  reservedAt: string;
}

export interface DppCheckoutSessionResult {
  checkoutId: string;
  checkoutUrl: string;
  sku: DppSkuCode;
  productId: string;
  targetTier: DppTenantTier;
  priceUsd: number;
  mode: "mock" | "test" | "live";
  metadata: Record<string, string>;
  reservedSlot?: DppPreCnyReservedSlot | null;
}

function toCreemEnv(env: DppCloudflareEnv): CreemEnv {
  const out: CreemEnv = {};
  for (const [k, v] of Object.entries(env)) {
    if (typeof v === "string") {
      out[k] = v;
    }
  }
  return out;
}

function resolveAppOrigin(env: DppCloudflareEnv): string {
  const prodUrl = typeof env.PROD_BASE_URL === "string" ? env.PROD_BASE_URL.trim() : "";
  const appUrl = typeof env.APP_URL === "string" ? env.APP_URL.trim() : "";
  const raw = prodUrl || appUrl || "https://siteready.agiscorecard.com";
  return raw.replace(/\/+$/, "");
}

function encodeBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = "";
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

async function parseKvLicenseRecord(
  raw: string | null
): Promise<DppKvLicenseRecord | null> {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<DppKvLicenseRecord>;
    if (parsed && typeof parsed === "object" && typeof parsed.license_key_hash === "string") {
      return parsed as DppKvLicenseRecord;
    }
    return null;
  } catch {
    return null;
  }
}

/**
 * Validates the $79 LOCK_79 prerequisite for $420 / $1,420 upgrade SKUs (via raw licenseKey OR
 * 1-tap signed `?ut=` upgrade token) and creates a Creem checkout session.
 */
export async function createDppCreemCheckoutSession(
  rawInput: unknown,
  overrideEnv?: Partial<DppCloudflareEnv>,
  deps?: { fetchFn?: typeof fetch }
): Promise<DppCheckoutSessionResult> {
  let preNormalizedInput = rawInput;
  if (rawInput && typeof rawInput === "object" && !Array.isArray(rawInput)) {
    const candidate = { ...(rawInput as Record<string, unknown>) };
    if (typeof candidate.sku === "string") {
      const mappedUpgrade = normalizeUpgradeSkuAlias(candidate.sku);
      if (mappedUpgrade) {
        candidate.sku = mappedUpgrade;
      }
    }
    preNormalizedInput = candidate;
  }

  const parsed = DppCheckoutRequestSchema.safeParse(preNormalizedInput);
  if (!parsed.success) {
    throw new DppCheckoutError(
      parsed.error.issues.map((i) => `${i.path.join(".") || "body"}: ${i.message}`).join("; "),
      400,
      "INVALID_CHECKOUT_PAYLOAD"
    );
  }

  const input = parsed.data;
  const env = await resolveDppEnv(overrideEnv);
  const fetchFn = deps?.fetchFn ?? globalThis.fetch;
  const skuDef = DPP_SKU_CATALOG[input.sku];
  const productId = getProductIdForDppSku(input.sku, env);

  let normalizedGtin14: string | null = null;
  if (input.gtin) {
    const gtinCheck = validateAndNormalizeGtin(input.gtin);
    if (!gtinCheck.valid || !gtinCheck.gtin14) {
      throw new DppCheckoutError(
        gtinCheck.error ?? "Invalid GTIN check digit.",
        400,
        "INVALID_GTIN"
      );
    }
    normalizedGtin14 = gtinCheck.gtin14;
  }

  let parentLicenseHash = "";
  let inheritedOperatorName = input.euOperatorName ?? "";
  let inheritedImpressumUrl = input.euOperatorImpressumUrl ?? "";
  let inheritedCustomHostname = input.customHostname ?? "";
  let resolvedUpgradeTokenDomain = "";
  let resolvedUpgradeNonce = "";

  if (skuDef.requiresLock79Credit) {
    const suppliedKey = input.licenseKey?.trim();
    const suppliedUpgradeToken = (
      input.ut ??
      input.upgrade_token ??
      input.upgradeToken ??
      ""
    ).trim();

    if (suppliedUpgradeToken && !suppliedKey) {
      const tokenAuth = await authorizeNetUpgradeCheckoutFromTokenOrDb(env, {
        sku: input.sku,
        upgradeToken: suppliedUpgradeToken,
        domain: input.lead_domain ?? input.domain ?? null,
      });
      if (!tokenAuth.authorized) {
        throw new DppCheckoutError(tokenAuth.error, tokenAuth.status, tokenAuth.code);
      }
      parentLicenseHash = tokenAuth.licenseKeyHash;
      resolvedUpgradeTokenDomain = tokenAuth.domain ?? "";
      resolvedUpgradeNonce = tokenAuth.nonce ?? "";
      if (!inheritedOperatorName) {
        inheritedOperatorName = tokenAuth.euOperatorName;
      }
      if (!inheritedImpressumUrl) {
        inheritedImpressumUrl = tokenAuth.euOperatorImpressumUrl;
      }
      if (!inheritedCustomHostname && tokenAuth.customHostname) {
        inheritedCustomHostname = tokenAuth.customHostname;
      }
    } else {
      if (!suppliedKey) {
        throw new DppCheckoutError(
          `Upgrade SKU ${input.sku} requires a valid $79 LOCK_79 licenseKey or signed ?ut= upgrade token.`,
          403,
          "MISSING_LOCK_79_LICENSE"
        );
      }

      parentLicenseHash = await sha256Hex(suppliedKey);

      const dbTenant = await env.DB_EU.prepare(
        "SELECT tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used FROM dpp_tenants WHERE license_key_hash = ?"
      )
        .bind(parentLicenseHash)
        .first<DppTenantRow>();

      const kvRaw = await env.KV_LICENSES.get(`license:${parentLicenseHash}`);
      const kvRecord = await parseKvLicenseRecord(kvRaw);

      if (!dbTenant && !kvRecord) {
        throw new DppCheckoutError(
          "Supplied licenseKey does not match any active $79 LOCK_79 record.",
          403,
          "INVALID_LOCK_79_LICENSE"
        );
      }

      if (kvRecord && (kvRecord.status === "revoked" || kvRecord.status === "disputed")) {
        throw new DppCheckoutError(
          "Supplied $79 LOCK_79 license has been revoked or refunded.",
          403,
          "REVOKED_LOCK_79_LICENSE"
        );
      }

      const creditUsedInDb = dbTenant ? Number(dbTenant.upgrade_credit_used) !== 0 : false;
      const creditUsedInKv = kvRecord ? kvRecord.upgrade_credit_used === true : false;
      if (creditUsedInDb || creditUsedInKv) {
        throw new DppCheckoutError(
          "This $79 LOCK_79 upgrade credit has already been redeemed and cannot be used twice.",
          409,
          "UPGRADE_CREDIT_ALREADY_USED"
        );
      }

      const effectiveTier = dbTenant?.tier ?? kvRecord?.tier;
      if (effectiveTier !== "LOCK_79") {
        throw new DppCheckoutError(
          `Net upgrade SKU ${input.sku} is exclusively available to LOCK_79 holders (found tier: ${effectiveTier ?? "unknown"}).`,
          403,
          "INELIGIBLE_LICENSE_TIER"
        );
      }

      if (!inheritedOperatorName) {
        inheritedOperatorName = dbTenant?.eu_operator_name ?? kvRecord?.eu_operator_name ?? "";
      }
      if (!inheritedImpressumUrl) {
        inheritedImpressumUrl =
          dbTenant?.eu_operator_impressum_url ?? kvRecord?.eu_operator_impressum_url ?? "";
      }
      if (!inheritedCustomHostname) {
        inheritedCustomHostname =
          dbTenant?.custom_hostname ?? kvRecord?.custom_hostname ?? "";
      }
    }
  }

  const effectiveLockMode = input.lock_mode ?? input.lockMode ?? "standard";
  const effectiveModelSku = (input.model_sku ?? input.modelSku ?? "").trim();
  const rawLeadDomain = (
    input.lead_domain ??
    input.domain ??
    resolvedUpgradeTokenDomain
  ).trim();

  if (rawLeadDomain) {
    const icpCheck = checkGtmNegativeIcp(rawLeadDomain);
    if (icpCheck.outOfScope) {
      throw new DppCheckoutError(
        icpCheck.reason ?? "Enterprise domain is outside SiteReady AI SMB scope.",
        403,
        "ENTERPRISE_OUT_OF_SCOPE"
      );
    }
  }
  if (inheritedCustomHostname) {
    const hostIcpCheck = checkGtmNegativeIcp(inheritedCustomHostname);
    if (hostIcpCheck.outOfScope) {
      throw new DppCheckoutError(
        hostIcpCheck.reason ?? "Enterprise customHostname is outside SiteReady AI SMB scope.",
        403,
        "ENTERPRISE_OUT_OF_SCOPE"
      );
    }
  }

  const normalizedLeadDomain = rawLeadDomain
    ? normalizeDomainSlug(rawLeadDomain)
    : "";

  let reservedSlot: DppPreCnyReservedSlot | null = null;
  if (effectiveLockMode === "pre_cny") {
    if (input.sku !== "LOCK_79") {
      throw new DppCheckoutError(
        "lock_mode='pre_cny' GTIN-optional reservation is exclusively valid for CREEM_SKU_LOCK_79.",
        400,
        "INVALID_PRE_CNY_SKU"
      );
    }
    const slotDomain =
      normalizedLeadDomain ||
      (inheritedCustomHostname
        ? normalizeDomainSlug(inheritedCustomHostname.replace(/^id\./i, ""))
        : "");
    if (!slotDomain) {
      throw new DppCheckoutError(
        "lock_mode='pre_cny' requires a valid SMB storefront domain.",
        400,
        "MISSING_PRE_CNY_DOMAIN"
      );
    }
    if (!inheritedCustomHostname && HOSTNAME_RE.test(`id.${slotDomain}`)) {
      inheritedCustomHostname = `id.${slotDomain}`;
    }

    const resolvedModelSku = effectiveModelSku || "FLAGSHIP-PRE-CNY";
    const safeSkuToken = resolvedModelSku
      .toUpperCase()
      .replace(/[^A-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 64) || "FLAGSHIP-PRE-CNY";
    const slotKey = `pre_cny_slot:${slotDomain}:${safeSkuToken}`;
    const reservedAt = new Date().toISOString();

    reservedSlot = {
      slotKey,
      domain: slotDomain,
      modelSku: resolvedModelSku,
      status: "LOCKED_PRE_SHIPMENT",
      lockMode: "pre_cny",
      reservedAt,
    };

    await env.KV_LICENSES.put(
      slotKey,
      JSON.stringify({
        ...reservedSlot,
        custom_hostname: inheritedCustomHostname || null,
        gtin14: normalizedGtin14,
      }),
      { expirationTtl: 15_552_000 }
    );
  }

  const metadata: Record<string, string> = {
    dpp_sku: input.sku,
    target_tier: skuDef.targetTier,
    parent_license_hash: parentLicenseHash,
    eu_operator_name: inheritedOperatorName,
    eu_operator_impressum_url: inheritedImpressumUrl,
    custom_hostname: inheritedCustomHostname,
  };
  if (normalizedGtin14) {
    metadata.gtin14 = normalizedGtin14;
  }
  if (input.domain) {
    metadata.domain = input.domain;
  }
  const metadataLeadDomain =
    reservedSlot?.domain || normalizedLeadDomain || resolvedUpgradeTokenDomain;
  if (metadataLeadDomain) {
    metadata.lead_domain = metadataLeadDomain;
  }
  if (resolvedUpgradeNonce) {
    metadata.upgrade_nonce = resolvedUpgradeNonce;
  }
  if (input.attribution_channel || input.ref || input.landing_path) {
    metadata.attribution_channel = inferLeadTouchChannelFromSignals({
      explicitChannel: input.attribution_channel,
      ref: input.ref,
      landingPath: input.landing_path,
    });
  }
  if (effectiveModelSku) {
    metadata.model_sku = effectiveModelSku;
  }
  if (reservedSlot) {
    metadata.lock_mode = "pre_cny";
    metadata.reserved_slot_status = "LOCKED_PRE_SHIPMENT";
    metadata.reserved_slot_key = reservedSlot.slotKey;
    if (!metadata.model_sku) {
      metadata.model_sku = reservedSlot.modelSku;
    }
  }
  if (input.geo_ref_id) {
    metadata.geo_ref_id = input.geo_ref_id;
  }
  if (input.landing_path) {
    metadata.landing_path = input.landing_path;
  }
  if (input.user_agent) {
    metadata.user_agent = input.user_agent;
  }
  if (input.cohort_bucket) {
    metadata.cohort_bucket = input.cohort_bucket;
  }
  if (input.channel_origin) {
    metadata.channel_origin = input.channel_origin;
  }
  if (input.utm_source) {
    metadata.utm_source = input.utm_source;
  }
  if (input.utm_medium) {
    metadata.utm_medium = input.utm_medium;
  }
  if (input.utm_campaign) {
    metadata.utm_campaign = input.utm_campaign;
  }
  if (input.utm_content) {
    metadata.utm_content = input.utm_content;
  }

  const creemEnv = toCreemEnv(env);
  const appOrigin = resolveAppOrigin(env);
  const requestId = `dpp_${crypto.randomUUID()}`;
  const successUrl = `${appOrigin}/eu-battery?checkout=success&sku=${encodeURIComponent(input.sku)}`;

  if (isCreemMockMode(creemEnv)) {
    const mockSecret =
      env.DPP_MAGIC_LINK_SECRET?.trim() ||
      env.CREEM_WEBHOOK_SECRET?.trim() ||
      "siteready-dpp-local-hmac-secret";
    const encoded = encodeBase64Url(
      JSON.stringify({
        p: productId,
        s: input.sku,
        r: requestId,
        h: parentLicenseHash || null,
        iat: Date.now(),
      })
    );
    const sig = await hmacSha256Hex(mockSecret, `dpp-creem-mock.${encoded}`);
    const checkoutId = `mock_dpp_ch_${encoded}.${sig}`;
    return {
      checkoutId,
      checkoutUrl: `${successUrl}&checkout_id=${encodeURIComponent(checkoutId)}`,
      sku: input.sku,
      productId,
      targetTier: skuDef.targetTier,
      priceUsd: skuDef.priceUsd,
      mode: "mock",
      metadata,
      ...(reservedSlot ? { reservedSlot } : {}),
    };
  }

  const apiKey = env.CREEM_API_KEY?.trim();
  if (!apiKey) {
    throw new DppCheckoutError(
      "Server misconfiguration: CREEM_API_KEY is not set.",
      500,
      "MISSING_CREEM_API_KEY"
    );
  }

  const baseUrl = getCreemBaseUrl(creemEnv);
  const requestBody: Record<string, unknown> = {
    product_id: productId,
    request_id: requestId,
    success_url: successUrl,
    metadata,
  };
  if (input.email) {
    requestBody.customer = { email: input.email };
  }

  let response: Response;
  try {
    response = await fetchFn(`${baseUrl}/v1/checkouts`, {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(requestBody),
    });
  } catch {
    throw new DppCheckoutError(
      "Unable to reach Creem checkout endpoint.",
      502,
      "CREEM_UPSTREAM_UNREACHABLE"
    );
  }

  if (!response.ok) {
    const errBody = await response.text().catch(() => "");
    const status = response.status === 400 ? 400 : 502;
    throw new CreemApiError(
      `Creem DPP checkout failed (HTTP ${response.status}): ${errBody.slice(0, 240)}`,
      status
    );
  }

  const checkoutJson = (await response.json()) as {
    id?: string;
    checkout_url?: string;
  };
  if (!checkoutJson.id || !checkoutJson.checkout_url) {
    throw new DppCheckoutError(
      "Creem API did not return a valid checkout session URL.",
      502,
      "CREEM_MALFORMED_RESPONSE"
    );
  }

  return {
    checkoutId: checkoutJson.id,
    checkoutUrl: checkoutJson.checkout_url,
    sku: input.sku,
    productId,
    targetTier: skuDef.targetTier,
    priceUsd: skuDef.priceUsd,
    mode: getCreemMode(creemEnv),
    metadata,
    ...(reservedSlot ? { reservedSlot } : {}),
  };
}

export interface DppCreemWebhookEvent {
  id: string;
  eventType: string;
  created_at?: number;
  object?: {
    id?: string;
    object?: string;
    request_id?: string;
    status?: string;
    mode?: string;
    product?: string | { id?: string; name?: string };
    product_id?: string;
    order?: {
      id?: string;
      product?: string;
      amount?: number;
      amount_paid?: number;
      currency?: string;
    };
    customer?: {
      id?: string;
      email?: string;
    };
    license_keys?: Array<{
      id?: string;
      key?: string;
      product_id?: string;
      status?: string;
    }>;
    license?: {
      id?: string;
      key?: string;
      product_id?: string;
      status?: string;
    };
    metadata?: Record<string, string | undefined>;
  };
}

export interface DppWebhookResult {
  handled: boolean;
  ok: boolean;
  status: number;
  eventId: string;
  eventType: string;
  sku: DppSkuCode | null;
  targetTier?: DppTenantTier;
  tenantId?: string;
  licenseKeyHash?: string;
  upgradeRedeemed?: boolean;
  ga4Sent?: boolean;
  telegramSent?: boolean;
  code?: string;
  error?: string;
}

export function extractProductIdFromCreemEvent(
  event: DppCreemWebhookEvent
): string | null {
  const obj = event.object;
  if (!obj) return null;
  if (typeof obj.product === "string" && obj.product.trim()) {
    return obj.product.trim();
  }
  if (obj.product && typeof obj.product === "object" && typeof obj.product.id === "string") {
    return obj.product.id.trim();
  }
  if (typeof obj.product_id === "string" && obj.product_id.trim()) {
    return obj.product_id.trim();
  }
  if (typeof obj.order?.product === "string" && obj.order.product.trim()) {
    return obj.order.product.trim();
  }
  const firstKeyProd = obj.license_keys?.[0]?.product_id ?? obj.license?.product_id;
  if (typeof firstKeyProd === "string" && firstKeyProd.trim()) {
    return firstKeyProd.trim();
  }
  return null;
}

async function resolveLicenseKeyHashFromEvent(
  event: DppCreemWebhookEvent
): Promise<string> {
  const obj = event.object;
  const metaHash = obj?.metadata?.license_key_hash?.trim();
  if (metaHash && /^[0-9a-f]{64}$/i.test(metaHash)) {
    return metaHash.toLowerCase();
  }
  const rawKey =
    obj?.license_keys?.[0]?.key?.trim() ||
    obj?.license?.key?.trim() ||
    obj?.metadata?.license_key?.trim();
  if (rawKey) {
    return sha256Hex(rawKey);
  }
  return sha256Hex(`creem_event_license:${obj?.id ?? event.id}`);
}

async function sendDppGa4PurchaseEvent(params: {
  event: DppCreemWebhookEvent;
  skuDef: DppSkuDefinition;
  productId: string;
  tenantId: string;
  env: DppCloudflareEnv;
  fetchFn: typeof fetch;
}): Promise<boolean> {
  const dedicatedGaId =
    params.env.NEXT_PUBLIC_SITEREADY_GA_ID?.trim() ||
    process.env.NEXT_PUBLIC_SITEREADY_GA_ID?.trim() ||
    "";
  const dedicatedMpSecret =
    params.env.GA4_MP_API_SECRET?.trim() ||
    process.env.GA4_MP_API_SECRET?.trim() ||
    "";
  if (dedicatedGaId && dedicatedMpSecret) {
    // Dedicated SiteReady GA4 stream (`G-PJXS6PG6EG`) handles MP reporting via `recordDppFunnelPaidAndSiteReadyMp`
    // so SiteReady purchases never cross-stream into `G-FZXLMBB5QB`.
    return false;
  }

  const apiSecret = params.env.GA4_API_SECRET?.trim();
  if (!apiSecret) return false;
  if (isKnownBotOrCrawlerUserAgent(params.event.object?.metadata?.user_agent)) {
    return false;
  }

  const measurementId = params.env.GA4_MEASUREMENT_ID?.trim() || "G-FZXLMBB5QB";
  const url = `https://www.google-analytics.com/mp/collect?measurement_id=${encodeURIComponent(
    measurementId
  )}&api_secret=${encodeURIComponent(apiSecret)}`;

  const transactionId =
    params.event.object?.order?.id?.trim() ||
    params.event.object?.id?.trim() ||
    params.event.id;

  const payload = {
    client_id: `dpp_server.${params.tenantId}`,
    non_personalized_ads: true,
    events: [
      {
        name: "dpp_purchase",
        params: {
          transaction_id: transactionId,
          value: params.skuDef.priceUsd,
          currency: "USD",
          dpp_sku: params.skuDef.sku,
          target_tier: params.skuDef.targetTier,
          is_upgrade: params.skuDef.requiresLock79Credit ? 1 : 0,
          property_label: "OPC 真实变现雷达（agiscorecard）",
          items: [
            {
              item_id: params.productId,
              item_name: params.skuDef.label,
              price: params.skuDef.priceUsd,
              quantity: 1,
            },
          ],
        },
      },
    ],
  };

  try {
    const res = await params.fetchFn(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    return res.ok;
  } catch {
    return false;
  }
}

async function recordDppFunnelPaidAndSiteReadyMp(params: {
  event: DppCreemWebhookEvent;
  sku: DppSkuCode;
  skuDef: DppSkuDefinition;
  productId: string;
  metadata: Record<string, string | undefined>;
  env: DppCloudflareEnv;
  fetchFn: typeof fetch;
  nowIso: string;
}): Promise<boolean> {
  const { event, sku, skuDef, productId, metadata, env, fetchFn, nowIso } = params;
  const leadDomain =
    metadata.lead_domain?.trim() ||
    metadata.domain?.trim() ||
    (metadata.custom_hostname
      ? metadata.custom_hostname.trim().replace(/^id\./i, "")
      : null);

  const explicitCohort = metadata.cohort_bucket?.trim();
  const cohortBucket: SiteReadyCohortBucket =
    explicitCohort &&
    (SITEREADY_COHORT_BUCKETS as readonly string[]).includes(explicitCohort)
      ? (explicitCohort as SiteReadyCohortBucket)
      : classifyCohortBucket({
          pathname: metadata.landing_path ?? "/eu-battery",
          auditedDomain: leadDomain,
          explicitCohort:
            metadata.attribution_channel === "PLAN_C_IMPORTER" ||
            metadata.ref === "eu_importer_mandate"
              ? "plan_c_importer"
              : undefined,
        });

  const explicitChannel = metadata.channel_origin?.trim();
  const channelOrigin: SiteReadyChannelOrigin =
    explicitChannel &&
    (SITEREADY_CHANNEL_ORIGINS as readonly string[]).includes(explicitChannel)
      ? (explicitChannel as SiteReadyChannelOrigin)
      : metadata.attribution_channel === "PLAN_C_IMPORTER" ||
          metadata.ref === "eu_importer_mandate"
        ? "PLAN_C_IMPORTER"
        : metadata.attribution_channel === "PLAN_A_OUTBOUND"
          ? "OUTREACH_EMAIL"
          : classifyChannelOrigin({
              pathname: metadata.landing_path ?? "/eu-battery",
              search: metadata.utm_source
                ? `utm_source=${encodeURIComponent(
                    metadata.utm_source
                  )}&utm_medium=${encodeURIComponent(
                    metadata.utm_medium ?? ""
                  )}&utm_campaign=${encodeURIComponent(metadata.utm_campaign ?? "")}`
                : "",
            });

  await recordEdgeFunnelEvent(env.DB_EU, {
    eventName: "sr_purchase_paid",
    auditedDomain: leadDomain,
    cohortBucket,
    channelOrigin,
    tierUsd: skuDef.priceUsd,
    skuCode: sku,
    utmSource: metadata.utm_source ?? null,
    utmMedium: metadata.utm_medium ?? null,
    utmCampaign: metadata.utm_campaign ?? null,
    utmContent: metadata.utm_content ?? null,
    forceTrafficClass: "human_icp_buyer",
    dedupeKey: `creem_paid:${event.id}`,
    nowIso,
  }).catch(() => null);

  const dedicatedGaId =
    env.NEXT_PUBLIC_SITEREADY_GA_ID?.trim() ||
    process.env.NEXT_PUBLIC_SITEREADY_GA_ID?.trim() ||
    "";
  const mpSecret =
    env.GA4_MP_API_SECRET?.trim() || process.env.GA4_MP_API_SECRET?.trim() || "";

  if (!dedicatedGaId || !mpSecret) {
    return false;
  }

  const transactionId =
    event.object?.order?.id?.trim() || event.object?.id?.trim() || event.id;

  const mpRes = await sendSiteReadyGa4MpPurchase({
    env: {
      ...env,
      NEXT_PUBLIC_SITEREADY_GA_ID: dedicatedGaId,
      GA4_MP_API_SECRET: mpSecret,
    },
    transactionId,
    valueUsd: skuDef.priceUsd,
    skuCode: sku,
    itemName: skuDef.label,
    itemId: productId,
    cohortBucket,
    channelOrigin,
    icpGate: "QUALIFIED",
    userAgent: metadata.user_agent,
    fetchFn,
  }).catch(() => ({ sent: false }));

  return mpRes.sent;
}

async function sendDppTelegramAlert(params: {
  event: DppCreemWebhookEvent;
  skuDef: DppSkuDefinition;
  tenantId: string;
  upgradeRedeemed: boolean;
  env: DppCloudflareEnv;
  fetchFn: typeof fetch;
}): Promise<boolean> {
  const botToken = params.env.TELEGRAM_BOT_TOKEN?.trim();
  const chatId =
    params.env.TELEGRAM_CRO_CHAT_ID?.trim() ||
    params.env.TELEGRAM_CHAT_ID?.trim();
  if (!botToken || !chatId) return false;

  const text = [
    `[SiteReady EU-DPP] ${params.skuDef.sku} ($${params.skuDef.priceUsd})`,
    `Tier: ${params.skuDef.targetTier}${params.upgradeRedeemed ? " ($79 Credit Redeemed)" : ""}`,
    `Tenant: ${params.tenantId}`,
    `Event: ${params.event.id}`,
  ].join("\n");

  try {
    const res = await params.fetchFn(
      `https://api.telegram.org/bot${encodeURIComponent(botToken)}/sendMessage`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: chatId,
          text,
          disable_web_page_preview: true,
        }),
      }
    );
    return res.ok;
  } catch {
    return false;
  }
}

async function appendModelAuditLogIfPresent(params: {
  env: DppCloudflareEnv;
  tenantId: string;
  action: string;
  summaryJson: string;
  nowIso: string;
}): Promise<void> {
  const firstModel = await params.env.DB_EU.prepare(
    "SELECT model_id FROM dpp_models WHERE tenant_id = ? LIMIT 1"
  )
    .bind(params.tenantId)
    .first<{ model_id: string }>();

  if (!firstModel?.model_id) return;

  const prevLog = await params.env.DB_EU.prepare(
    "SELECT payload_sha256 FROM dpp_audit_logs WHERE model_id = ? ORDER BY created_at DESC LIMIT 1"
  )
    .bind(firstModel.model_id)
    .first<{ payload_sha256: string }>();

  const payloadHash = await sha256Hex(params.summaryJson);
  await params.env.DB_EU.prepare(
    "INSERT INTO dpp_audit_logs (log_id, model_id, actor, action, payload_sha256, prev_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)"
  )
    .bind(
      `log_${crypto.randomUUID()}`,
      firstModel.model_id,
      "creem-webhook",
      params.action,
      payloadHash,
      prevLog?.payload_sha256 ?? null,
      params.nowIso
    )
    .run();
}

/**
 * Processes Creem webhook events (`checkout.completed`, `subscription.paid`,
 * `refund.created`, `dispute.created`) for all 5 EU Battery DPP SKUs.
 */
export async function handleDppCreemWebhook(
  event: DppCreemWebhookEvent,
  overrideEnv?: Partial<DppCloudflareEnv>,
  deps?: { fetchFn?: typeof fetch }
): Promise<DppWebhookResult> {
  const env = await resolveDppEnv(overrideEnv);
  const fetchFn = deps?.fetchFn ?? globalThis.fetch;

  const productId = extractProductIdFromCreemEvent(event);
  let sku = resolveDppSkuFromProductId(productId, env);
  if (!sku && isDppSkuCode(event.object?.metadata?.dpp_sku)) {
    sku = event.object!.metadata!.dpp_sku;
  }

  if (!sku) {
    return {
      handled: false,
      ok: true,
      status: 200,
      eventId: event.id,
      eventType: event.eventType,
      sku: null,
    };
  }

  const skuDef = DPP_SKU_CATALOG[sku];
  const resolvedProductId = productId ?? getProductIdForDppSku(sku, env);
  const metadata = event.object?.metadata ?? {};
  const nowIso = new Date().toISOString();

  if (event.eventType === "refund.created" || event.eventType === "dispute.created") {
    const targetHash =
      (metadata.parent_license_hash?.trim() || undefined) ??
      (await resolveLicenseKeyHashFromEvent(event));
    const existingKv = await parseKvLicenseRecord(
      await env.KV_LICENSES.get(`license:${targetHash}`)
    );
    if (existingKv) {
      const nextStatus = event.eventType === "dispute.created" ? "disputed" : "revoked";
      await env.KV_LICENSES.put(
        `license:${targetHash}`,
        JSON.stringify({
          ...existingKv,
          status: nextStatus,
          updated_at: nowIso,
        } satisfies DppKvLicenseRecord)
      );
    }
    return {
      handled: true,
      ok: true,
      status: 200,
      eventId: event.id,
      eventType: event.eventType,
      sku,
      targetTier: skuDef.targetTier,
      licenseKeyHash: targetHash,
    };
  }

  if (event.eventType !== "checkout.completed" && event.eventType !== "subscription.paid") {
    return {
      handled: true,
      ok: true,
      status: 200,
      eventId: event.id,
      eventType: event.eventType,
      sku,
      targetTier: skuDef.targetTier,
    };
  }

  // Upgrade SKUs ($420 Single Upgrade / $1,420 Pro Upgrade) — Atomic single-use redemption
  if (skuDef.requiresLock79Credit) {
    let parentLicenseHash = metadata.parent_license_hash?.trim() ?? "";
    if (!parentLicenseHash && metadata.parent_license_key?.trim()) {
      parentLicenseHash = await sha256Hex(metadata.parent_license_key.trim());
    }

    if (!parentLicenseHash || !/^[0-9a-f]{64}$/i.test(parentLicenseHash)) {
      return {
        handled: true,
        ok: false,
        status: 400,
        eventId: event.id,
        eventType: event.eventType,
        sku,
        targetTier: skuDef.targetTier,
        code: "MISSING_PARENT_LICENSE_HASH",
        error: "Upgrade webhook is missing a valid parent_license_hash in metadata.",
      };
    }
    parentLicenseHash = parentLicenseHash.toLowerCase();

    if (event.eventType === "subscription.paid") {
      // Subsequent annual renewal on an already-upgraded tenant
      const tenant = await env.DB_EU.prepare(
        "SELECT tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used FROM dpp_tenants WHERE license_key_hash = ?"
      )
        .bind(parentLicenseHash)
        .first<DppTenantRow>();

      if (tenant) {
        const kvPayload: DppKvLicenseRecord = {
          tenant_id: tenant.tenant_id,
          license_key_hash: parentLicenseHash,
          tier: skuDef.targetTier,
          last_sku: sku,
          status: "active",
          max_models_quota: skuDef.maxModelsQuota,
          upgrade_credit_used: true,
          includes_ecoback_de_perk: skuDef.includesEcoBackDePerk,
          eu_operator_name: tenant.eu_operator_name,
          eu_operator_impressum_url: tenant.eu_operator_impressum_url,
          custom_hostname: tenant.custom_hostname,
          updated_at: nowIso,
        };
        await env.KV_LICENSES.put(`license:${parentLicenseHash}`, JSON.stringify(kvPayload));
        return {
          handled: true,
          ok: true,
          status: 200,
          eventId: event.id,
          eventType: event.eventType,
          sku,
          targetTier: skuDef.targetTier,
          tenantId: tenant.tenant_id,
          licenseKeyHash: parentLicenseHash,
          upgradeRedeemed: false,
        };
      }
    }

    // Atomic conditional UPDATE prevents double-spend / concurrent webhook replay
    const updateResult = await env.DB_EU.prepare(
      "UPDATE dpp_tenants SET tier = ?, upgrade_credit_used = 1 WHERE license_key_hash = ? AND upgrade_credit_used = 0"
    )
      .bind(skuDef.targetTier, parentLicenseHash)
      .run();

    const changes = updateResult.meta?.changes ?? 0;
    if (changes !== 1) {
      return {
        handled: true,
        ok: false,
        status: 409,
        eventId: event.id,
        eventType: event.eventType,
        sku,
        targetTier: skuDef.targetTier,
        licenseKeyHash: parentLicenseHash,
        upgradeRedeemed: false,
        code: "UPGRADE_CREDIT_ALREADY_USED",
        error:
          "Atomic upgrade redemption rejected: $79 LOCK_79 credit was already redeemed or parent tenant does not exist.",
      };
    }

    const upgradedTenant = await env.DB_EU.prepare(
      "SELECT tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used FROM dpp_tenants WHERE license_key_hash = ?"
    )
      .bind(parentLicenseHash)
      .first<DppTenantRow>();

    const tenantId = upgradedTenant?.tenant_id ?? `tnt_${parentLicenseHash.slice(0, 16)}`;
    const existingKv = await parseKvLicenseRecord(
      await env.KV_LICENSES.get(`license:${parentLicenseHash}`)
    );

    const updatedKv: DppKvLicenseRecord = {
      tenant_id: tenantId,
      license_key_hash: parentLicenseHash,
      tier: skuDef.targetTier,
      last_sku: sku,
      status: "active",
      max_models_quota: skuDef.maxModelsQuota,
      upgrade_credit_used: true,
      includes_ecoback_de_perk: skuDef.includesEcoBackDePerk,
      eu_operator_name:
        upgradedTenant?.eu_operator_name ??
        metadata.eu_operator_name?.trim() ??
        existingKv?.eu_operator_name ??
        "Pending EU Economic Operator",
      eu_operator_impressum_url:
        upgradedTenant?.eu_operator_impressum_url ??
        metadata.eu_operator_impressum_url?.trim() ??
        existingKv?.eu_operator_impressum_url ??
        "https://siteready.agiscorecard.com/eu-battery#operator-pending",
      custom_hostname:
        upgradedTenant?.custom_hostname ??
        (metadata.custom_hostname?.trim() || null) ??
        existingKv?.custom_hostname ??
        null,
      reserved_gtin14: metadata.gtin14?.trim() ?? existingKv?.reserved_gtin14 ?? null,
      updated_at: nowIso,
    };

    await env.KV_LICENSES.put(`license:${parentLicenseHash}`, JSON.stringify(updatedKv));

    // If Creem also issued a child subscription license key, index it to the same upgraded tenant
    const childRawKey =
      event.object?.license_keys?.[0]?.key?.trim() || event.object?.license?.key?.trim();
    if (childRawKey) {
      const childHash = await sha256Hex(childRawKey);
      if (childHash !== parentLicenseHash) {
        await env.KV_LICENSES.put(
          `license:${childHash}`,
          JSON.stringify({ ...updatedKv, license_key_hash: childHash })
        );
      }
    }

    const auditSummary = JSON.stringify({
      event_id: event.id,
      sku,
      from_tier: "LOCK_79",
      to_tier: skuDef.targetTier,
      parent_license_hash: parentLicenseHash,
      at: nowIso,
    });
    await env.KV_LICENSES.put(`billing_audit:${tenantId}:${event.id}`, auditSummary);
    await appendModelAuditLogIfPresent({
      env,
      tenantId,
      action: `CREEM_UPGRADE_${sku}`,
      summaryJson: auditSummary,
      nowIso,
    });

    await attributeWebhookPaymentToGtmLead({
      env,
      sku,
      tenantId,
      metadata,
      customerEmail: event.object?.customer?.email,
      tenantCustomHostname: updatedKv.custom_hostname,
      nowIso,
    });

    const [legacyGa4Sent, srMpSent] = await Promise.all([
      sendDppGa4PurchaseEvent({
        event,
        skuDef,
        productId: resolvedProductId,
        tenantId,
        env,
        fetchFn,
      }),
      recordDppFunnelPaidAndSiteReadyMp({
        event,
        sku,
        skuDef,
        productId: resolvedProductId,
        metadata,
        env,
        fetchFn,
        nowIso,
      }),
    ]);
    const ga4Sent = legacyGa4Sent || srMpSent;
    const telegramSent = await sendDppTelegramAlert({
      event,
      skuDef,
      tenantId,
      upgradeRedeemed: true,
      env,
      fetchFn,
    });

    return {
      handled: true,
      ok: true,
      status: 200,
      eventId: event.id,
      eventType: event.eventType,
      sku,
      targetTier: skuDef.targetTier,
      tenantId,
      licenseKeyHash: parentLicenseHash,
      upgradeRedeemed: true,
      ga4Sent,
      telegramSent,
    };
  }

  // Direct purchase SKUs: LOCK_79 ($79), SINGLE_499 ($499/yr), PRO_1499 ($1,499/yr)
  const licenseKeyHash = await resolveLicenseKeyHashFromEvent(event);
  const euOperatorName =
    metadata.eu_operator_name?.trim() || "Pending EU Economic Operator";
  const euOperatorImpressumUrl =
    metadata.eu_operator_impressum_url?.trim() ||
    "https://siteready.agiscorecard.com/eu-battery#operator-pending";
  const rawHostname = metadata.custom_hostname?.trim().toLowerCase() ?? "";
  const customHostname =
    rawHostname && HOSTNAME_RE.test(rawHostname) ? rawHostname : null;

  const existingTenant = await env.DB_EU.prepare(
    "SELECT tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used FROM dpp_tenants WHERE license_key_hash = ?"
  )
    .bind(licenseKeyHash)
    .first<DppTenantRow>();

  const existingByHostname =
    !existingTenant && customHostname
      ? await env.DB_EU.prepare(
          "SELECT tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used FROM dpp_tenants WHERE custom_hostname = ?"
        )
          .bind(customHostname)
          .first<DppTenantRow>()
      : null;

  let tenantId: string;
  let upgradeCreditUsed = 0;
  let effectiveCustomHostname: string | null = customHostname;
  let matchedBaseTenant: DppTenantRow | null = existingTenant ?? null;

  if (existingTenant) {
    tenantId = existingTenant.tenant_id;
    upgradeCreditUsed = Number(existingTenant.upgrade_credit_used ?? 0);
    effectiveCustomHostname = existingTenant.custom_hostname ?? customHostname;
    if (existingTenant.tier !== skuDef.targetTier) {
      await env.DB_EU.prepare("UPDATE dpp_tenants SET tier = ? WHERE license_key_hash = ?")
        .bind(skuDef.targetTier, licenseKeyHash)
        .run();
    }
  } else if (existingByHostname && existingByHostname.tier === "LOCK_79" && skuDef.targetTier !== "LOCK_79") {
    matchedBaseTenant = existingByHostname;
    tenantId = existingByHostname.tenant_id;
    upgradeCreditUsed = Number(existingByHostname.upgrade_credit_used ?? 0);
    effectiveCustomHostname = existingByHostname.custom_hostname;
    await env.DB_EU.prepare("UPDATE dpp_tenants SET tier = ? WHERE tenant_id = ?")
      .bind(skuDef.targetTier, tenantId)
      .run();
  } else {
    if (existingByHostname) {
      // Another active tenant already bound this custom_hostname; avoid UNIQUE constraint crash
      effectiveCustomHostname = null;
    }
    tenantId = `tnt_${licenseKeyHash.slice(0, 16)}`;
    await env.DB_EU.prepare(
      "INSERT INTO dpp_tenants (tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
    )
      .bind(
        tenantId,
        licenseKeyHash,
        skuDef.targetTier,
        effectiveCustomHostname,
        euOperatorName,
        euOperatorImpressumUrl,
        0,
        nowIso
      )
      .run();
  }

  const kvRecord: DppKvLicenseRecord = {
    tenant_id: tenantId,
    license_key_hash: licenseKeyHash,
    tier: skuDef.targetTier,
    last_sku: sku,
    status: "active",
    max_models_quota: skuDef.maxModelsQuota,
    upgrade_credit_used: upgradeCreditUsed === 1,
    includes_ecoback_de_perk: skuDef.includesEcoBackDePerk,
    eu_operator_name: matchedBaseTenant?.eu_operator_name ?? euOperatorName,
    eu_operator_impressum_url:
      matchedBaseTenant?.eu_operator_impressum_url ?? euOperatorImpressumUrl,
    custom_hostname: effectiveCustomHostname,
    reserved_gtin14: metadata.gtin14?.trim() || null,
    updated_at: nowIso,
  };

  await env.KV_LICENSES.put(`license:${licenseKeyHash}`, JSON.stringify(kvRecord));

  await attributeWebhookPaymentToGtmLead({
    env,
    sku,
    tenantId,
    metadata,
    customerEmail: event.object?.customer?.email,
    tenantCustomHostname: kvRecord.custom_hostname ?? customHostname,
    nowIso,
  });

  const [legacyDirectGa4Sent, srDirectMpSent] = await Promise.all([
    sendDppGa4PurchaseEvent({
      event,
      skuDef,
      productId: resolvedProductId,
      tenantId,
      env,
      fetchFn,
    }),
    recordDppFunnelPaidAndSiteReadyMp({
      event,
      sku,
      skuDef,
      productId: resolvedProductId,
      metadata,
      env,
      fetchFn,
      nowIso,
    }),
  ]);
  const ga4Sent = legacyDirectGa4Sent || srDirectMpSent;
  const telegramSent = await sendDppTelegramAlert({
    event,
    skuDef,
    tenantId,
    upgradeRedeemed: false,
    env,
    fetchFn,
  });

  return {
    handled: true,
    ok: true,
    status: 200,
    eventId: event.id,
    eventType: event.eventType,
    sku,
    targetTier: skuDef.targetTier,
    tenantId,
    licenseKeyHash,
    upgradeRedeemed: false,
    ga4Sent,
    telegramSent,
  };
}

async function attributeWebhookPaymentToGtmLead(params: {
  env: DppCloudflareEnv;
  sku: DppSkuCode;
  tenantId: string;
  metadata: Record<string, string | undefined>;
  customerEmail?: string | null;
  tenantCustomHostname: string | null | undefined;
  nowIso: string;
}): Promise<void> {
  // Attribute verified Creem $79 / $420 / $499 / $1,420 / $1,499 revenue back to Round-7 SEO/GEO referrals
  try {
    await attributeGeoReferralConversion(params.env.DB_EU, {
      refId: params.metadata.geo_ref_id ?? params.metadata.ref_id ?? null,
      landingPath: params.metadata.landing_path ?? null,
      stage: "PAID",
      nowIso: params.nowIso,
    });
  } catch {
    // Non-fatal if `seo_geo_referrals` table is absent in an isolated Round 1-6 test DB
  }

  const paidTier = params.sku === "LOCK_79" ? "PAID_79" : "PAID_ANNUAL";
  const rawCandidates = [
    params.metadata.lead_domain,
    params.metadata.domain,
    params.tenantCustomHostname
      ? params.tenantCustomHostname.replace(/^(?:id|dpp|gs1)\./i, "")
      : undefined,
    params.tenantCustomHostname ?? undefined,
  ];

  let matchedDomain: string | null = null;
  let fallbackNormalizedDomain: string | null = null;

  const tried = new Set<string>();
  for (const raw of rawCandidates) {
    const trimmed = typeof raw === "string" ? raw.trim().toLowerCase() : "";
    if (!trimmed || tried.has(trimmed)) continue;
    tried.add(trimmed);

    if (!fallbackNormalizedDomain && !checkGtmNegativeIcp(trimmed).outOfScope) {
      fallbackNormalizedDomain = normalizeDomainSlug(trimmed);
    }

    try {
      const res = await attributeGtmLeadPayment(params.env.DB_EU, {
        leadDomain: trimmed,
        paidTier,
        nowIso: params.nowIso,
      });
      if (res.updated || res.previousStatus !== null) {
        matchedDomain = res.domain;
        break;
      }
    } catch {
      // Non-fatal if `gtm_leads` table is not present in an isolated Round-1 migration-only test DB.
      break;
    }
  }

  const targetDomain = matchedDomain ?? fallbackNormalizedDomain;
  if (!targetDomain) return;

  const touchChannel = inferLeadTouchChannelFromSignals({
    explicitChannel: params.metadata.attribution_channel ?? null,
    ref: params.metadata.ref ?? null,
    landingPath: params.metadata.landing_path ?? null,
  });

  const paidAtMs = Date.parse(params.nowIso);
  const safeNowMs = Number.isFinite(paidAtMs) ? paidAtMs : Date.now();
  let mintedUpgradeToken: string | null = null;

  // Round-10 4-Channel Attribution, Pre-GTIN Shortlink Alias Minting & 1-Tap Upgrade Nonce Lifecycle
  try {
    if (paidTier === "PAID_79") {
      const upgradeNonce = crypto.randomUUID().replace(/-/g, "");
      await params.env.DB_EU.prepare(
        `INSERT INTO lead_channel_attribution (
           domain,
           first_touch_channel,
           last_touch_channel,
           upgrade_nonce,
           updated_at
         ) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(domain) DO UPDATE SET
           first_touch_channel = COALESCE(lead_channel_attribution.first_touch_channel, excluded.first_touch_channel),
           last_touch_channel = CASE
             WHEN ? != 'PLAN_A_OUTBOUND' THEN ?
             ELSE COALESCE(lead_channel_attribution.last_touch_channel, 'PLAN_A_OUTBOUND')
           END,
           upgrade_nonce = excluded.upgrade_nonce,
           updated_at = excluded.updated_at`
      )
        .bind(
          targetDomain,
          touchChannel,
          touchChannel,
          upgradeNonce,
          params.nowIso,
          touchChannel,
          touchChannel
        )
        .run();

      mintedUpgradeToken = await mintOneClickUpgradeToken(
        {
          domain: targetDomain,
          tenant_id: params.tenantId,
          nonce: upgradeNonce,
          nowMs: safeNowMs,
        },
        params.env
      );

      const brandLabel = targetDomain.split(".")[0] || targetDomain;
      const brandSlug = normalizeShortlinkSlug(brandLabel) || "smb-brand";
      const skuSlug =
        normalizeShortlinkSlug(params.metadata.model_sku || "flagship-pre-cny") ||
        "flagship-pre-cny";
      await upsertPreGtinShortlinkAlias(params.env.DB_EU, {
        tenantId: params.tenantId,
        brandSlug,
        skuSlug,
        gtin14Bound: params.metadata.gtin14?.trim() || null,
        cnameHost: params.tenantCustomHostname ?? null,
        hostedFallbackActive: 1,
        nowIso: params.nowIso,
      }).catch(() => null);
    } else {
      const clearNonce = DPP_SKU_CATALOG[params.sku].requiresLock79Credit;
      await params.env.DB_EU.prepare(
        `INSERT INTO lead_channel_attribution (
           domain,
           first_touch_channel,
           last_touch_channel,
           paid_79_activated_at,
           upgrade_nonce,
           updated_at
         ) VALUES (?, ?, ?, ?, NULL, ?)
         ON CONFLICT(domain) DO UPDATE SET
           first_touch_channel = COALESCE(lead_channel_attribution.first_touch_channel, excluded.first_touch_channel),
           last_touch_channel = CASE
             WHEN ? != 'PLAN_A_OUTBOUND' THEN ?
             ELSE COALESCE(lead_channel_attribution.last_touch_channel, 'PLAN_A_OUTBOUND')
           END,
           paid_79_activated_at = COALESCE(lead_channel_attribution.paid_79_activated_at, excluded.paid_79_activated_at),
           upgrade_nonce = CASE WHEN ? = 1 THEN NULL ELSE lead_channel_attribution.upgrade_nonce END,
           updated_at = excluded.updated_at`
      )
        .bind(
          targetDomain,
          touchChannel,
          touchChannel,
          params.nowIso,
          params.nowIso,
          touchChannel,
          touchChannel,
          clearNonce ? 1 : 0
        )
        .run();
    }
  } catch {
    // Non-fatal if Round-10 migration 0008 tables are absent in an isolated Round 1-9 test DB
  }

  try {
    await cancelPendingStepsForPaidTier(params.env.DB_EU, {
      domain: targetDomain,
      paidTier,
    });

    if (paidTier === "PAID_79") {
      const leadRow = await params.env.DB_EU.prepare(
        "SELECT brand_name, entity_region, contact_email, flagship_sku, wcag_critical_count FROM gtm_leads WHERE domain = ?"
      )
        .bind(targetDomain)
        .first<{
          brand_name: string;
          entity_region: string;
          contact_email: string | null;
          flagship_sku: string | null;
          wcag_critical_count: number | null;
        }>();

      const recipientEmail =
        params.customerEmail?.trim().toLowerCase() ||
        leadRow?.contact_email?.trim().toLowerCase() ||
        "";

      if (recipientEmail && leadRow?.entity_region !== "DE_EU") {
        const schedules = computeTransitUpgradeScheduleIsos(safeNowMs);

        for (const stepType of GTM_TRANSIT_UPGRADE_STEP_TYPES) {
          const tpl = await buildDripEmailTemplate({
            stepType,
            domain: targetDomain,
            recipientEmail,
            entityRegion: leadRow?.entity_region ?? "CN_HK",
            brandName: leadRow?.brand_name ?? params.metadata.eu_operator_name ?? targetDomain,
            flagshipSku: params.metadata.model_sku ?? leadRow?.flagship_sku ?? null,
            wcagCriticalCount: leadRow?.wcag_critical_count ?? null,
            upgradeToken: mintedUpgradeToken,
            env: params.env,
          });

          await enqueueStepIfEligible(
            params.env.DB_EU,
            {
              domain: targetDomain,
              recipientEmail,
              stepType,
              subject: tpl.subject,
              textBody: tpl.textBody,
              scheduledFor: schedules[stepType],
              nowIso: params.nowIso,
            },
            params.env
          );
        }
      }
    }
  } catch {
    // Non-fatal if `gtm_send_queue` is absent in an isolated Round-1/Round-2 migration-only test DB.
  }
}
