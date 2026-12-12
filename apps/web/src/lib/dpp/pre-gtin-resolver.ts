import { PDFDocument, StandardFonts, cmyk } from "pdf-lib";
import { encode } from "uqr";
import { QUIET_ZONE_MODULES } from "@/lib/dpp/cmyk-vector";
import {
  type Gs1IdentifierType,
  encodeGs1Identifier,
  validateAndNormalizeGtin,
  validateGs1Identifier,
} from "@/lib/dpp/gs1";
import type { D1DatabaseLike } from "@/lib/dpp/runtime";
import {
  isPlatformDefaultHost,
  normalizeRequestHost,
} from "@/lib/dpp/tenant-host";

/**
 * Round-10 Pre-GTIN Shortlink Alias Resolver, Trilingual Pre-Shipment Card & CMYK K100 Preflight Generator
 *
 * Regulation (EU) 2023/1542 Annex VI & Annex XIII:
 * - Pure TypeScript for Cloudflare Workers Edge Runtime (zero Node built-ins, zero native binary addons,
 *   zero headless browser packages, and zero core-audit barrel imports).
 * - Enables $79 LOCK_79 pre_cny SMB buyers to print permanent CMYK K100 QR codes
 *   (`https://<cname_or_hosted>/p/<brand>/<sku>`) on carton runs immediately while waiting for GS1 GTIN-14
 *   allocation and IT DNS CNAME setup.
 * - Automatically transitions from an HTTP 200 cookie-free trilingual (DE / EN / FR) Pre-Shipment Model
 *   Identification & Technical Readiness card to an edge-cached HTTP 307 redirect to `/01/<gtin14>`
 *   (preserving `/10/<batch>` or `/21/<serial>`) the instant `gtin14_bound` is populated in `DB_EU`.
 */

export const DEFAULT_HOSTED_DPP_ORIGIN = "https://siteready.agiscorecard.com";
export const DEFAULT_DPP_EDGE_CNAME_TARGET = "dpp-edge.siteready.agiscorecard.com";
export const MIN_CARTON_BLEED_MM = 3;
export const MIN_TOTAL_QUIET_ZONE_FOOTPRINT_MM = 16;
export const DEFAULT_PREFLIGHT_QR_SIZE_MM = 24;

export const PRE_GTIN_BYOC_COMPILER_DISCLAIMER =
  "SiteReady AI operates strictly as a technical compliance compiler and edge mirror (supporting Customer BYOC CNAME routing and standalone Cloudflare Worker .zip Self-Custody Escape Hatch export), NOT as the statutory 10-year EU Economic Operator or legal custodian under Regulation (EU) 2023/1542." as const;

const PT_PER_MM = 72 / 25.4;
const DETERMINISTIC_PREFLIGHT_DATE = new Date("2026-01-01T00:00:00.000Z");

const EXTRA_NEGATIVE_ICP_TOKENS = [
  "ecoflow",
  "anker",
  "ankersolix",
  "sigenergy",
  "思格",
  "jackery",
  "bluetti",
  "bluettipower",
  "zendure",
  "byd",
  "huawei",
  "sungrow",
  "sungrowpower",
  "sunsharetek",
  "growatt",
  "goodwe",
  "deye",
  "deyeinverter",
  "catl",
  "sonnen",
  "sonnenbatterie",
  "senec",
  "tesla",
  "bosch-ebike",
  "shimano",
  "giant-bicycles",
  "specialized",
] as const;

const PUBLIC_TICKER_RE = /\b(?:NYSE|NASDAQ|HKEX|SSE|SZSE)\s*:/i;

const CONSUMED_GS1_QUERY_KEYS = new Set([
  "batch",
  "serial",
  "ai10",
  "ai21",
]);

export class PreGtinShortlinkError extends Error {
  public readonly status: number;
  public readonly code: string;

  constructor(message: string, status: number, code: string) {
    super(message);
    this.name = "PreGtinShortlinkError";
    this.status = status;
    this.code = code;
  }
}

export interface DppShortlinkAliasRow {
  alias_id: string;
  tenant_id: string;
  brand_slug: string;
  sku_slug: string;
  gtin14_bound: string | null;
  batch_or_serial_default: string | null;
  cname_host: string | null;
  cname_verified_at: string | null;
  hosted_fallback_active: number;
  created_at: string;
  updated_at: string;
}

interface JoinedShortlinkTenantRow extends DppShortlinkAliasRow {
  eu_operator_name: string | null;
  eu_operator_impressum_url: string | null;
  tenant_custom_hostname: string | null;
}

export interface UpsertPreGtinShortlinkAliasInput {
  aliasId?: string;
  tenantId: string;
  brandSlug: string;
  skuSlug: string;
  gtin14Bound?: string | null;
  batchOrSerialDefault?: string | null;
  cnameHost?: string | null;
  cnameVerifiedAt?: string | null;
  hostedFallbackActive?: boolean | number;
  nowIso?: string;
}

export interface BindGtin14ToShortlinkAliasInput {
  brandSlug: string;
  skuSlug: string;
  gtin14: string;
  batchOrSerialDefault?: string | null;
  nowIso?: string;
}

export interface ResolvePreGtinShortlinkInput {
  brandSlug: string;
  skuSlug: string;
  batch?: string | null;
  serial?: string | null;
  ai10?: string | null;
  ai21?: string | null;
  subpathSuffix?: string | null;
  queryParams?: URLSearchParams | Record<string, string | null | undefined>;
  requestOrigin?: string | null;
  requestHost?: string | null;
}

export type PreGtinShortlinkResolutionResult =
  | {
      kind: "FORBIDDEN_NEGATIVE_ICP";
      status: 403;
      reason: string;
      matchedRule: string;
    }
  | {
      kind: "NOT_FOUND";
      status: 404;
      reason: "INVALID_SLUG" | "ALIAS_NOT_FOUND" | "CROSS_TENANT_HOST_MISMATCH" | "HOSTED_FALLBACK_DISABLED";
    }
  | {
      kind: "PRE_GTIN_PASSPORT_CARD";
      status: 200;
      alias: DppShortlinkAliasRow;
      euOperatorName: string;
      euOperatorImpressumUrl: string | null;
      canonicalShortlinkUrl: string;
      itDnsTicketSnippet: string;
      jsonLd: Record<string, unknown>;
      html: string;
    }
  | {
      kind: "REDIRECT_GS1_DIGITAL_LINK";
      status: 307;
      alias: DppShortlinkAliasRow;
      gtin14: string;
      identifierType: Gs1IdentifierType | null;
      identifierValue: string | null;
      redirectPath: string;
      redirectUrl: string;
    };

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeWinAnsiText(raw: string): string {
  return raw.replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
}

/**
 * Synchronous (<1ms) Negative ICP check across brand slugs, SKU tokens, CNAMEs, and operator strings.
 */
export function checkPreGtinNegativeIcp(
  ...candidates: Array<string | null | undefined>
): { blocked: boolean; reason: string | null; matchedRule: string | null } {
  for (const raw of candidates) {
    if (typeof raw !== "string" || raw.trim().length === 0) continue;
    const trimmed = raw.trim();
    if (trimmed.includes("思格")) {
      return {
        blocked: true,
        matchedRule: "brand_token:思格",
        reason: "Tier-1 enterprise token (Sigenergy / 思格) is excluded under Negative ICP Mandate.",
      };
    }
    const ticker = trimmed.match(PUBLIC_TICKER_RE);
    if (ticker) {
      return {
        blocked: true,
        matchedRule: `public_ticker:${ticker[0].trim()}`,
        reason: "Publicly listed enterprise ticker is excluded under Negative ICP Mandate.",
      };
    }

    const lower = trimmed.toLowerCase();
    const tokens = lower.split(/[^a-z0-9]+/).filter(Boolean);
    for (const restricted of EXTRA_NEGATIVE_ICP_TOKENS) {
      if (restricted === "思格") continue;
      if (lower === restricted || tokens.includes(restricted)) {
        return {
          blocked: true,
          matchedRule: `brand_token:${restricted}`,
          reason: `Enterprise brand "${restricted}" is excluded under SiteReady AI's Negative ICP Mandate.`,
        };
      }
      if (restricted.includes("-") || restricted.length >= 6) {
        if (lower.includes(restricted)) {
          return {
            blocked: true,
            matchedRule: `brand_composite:${restricted}`,
            reason: `Enterprise brand "${restricted}" is excluded under SiteReady AI's Negative ICP Mandate.`,
          };
        }
      }
    }
  }

  return { blocked: false, reason: null, matchedRule: null };
}

/**
 * Normalizes a brand or SKU identifier into a deterministic lowercase URL-safe path segment
 * (`[a-z0-9]+(?:-[a-z0-9]+)*`, max 80 chars, zero path traversal).
 */
export function normalizeShortlinkSlug(value: string): string {
  if (typeof value !== "string") return "";
  let decoded = value.trim();
  if (!decoded) return "";
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // preserve raw input if invalid percent sequence
  }
  if (decoded.includes("..") || decoded.includes("\0") || decoded.includes("\\")) {
    return "";
  }
  const stripped = decoded
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80)
    .replace(/-+$/g, "");

  return stripped;
}

function parseDefaultIdentifierSpec(
  rawSpec: string | null | undefined
): { identifierType: Gs1IdentifierType; identifierValue: string } | null {
  if (typeof rawSpec !== "string") return null;
  const trimmed = rawSpec.trim();
  if (!trimmed) return null;

  let identifierType: Gs1IdentifierType = "BATCH";
  let rawValue = trimmed;

  const prefixed = /^(?:(21|10|SERIAL|BATCH)[:/])(.+)$/i.exec(trimmed);
  if (prefixed?.[1] && prefixed[2]) {
    const tag = prefixed[1].toUpperCase();
    identifierType = tag === "21" || tag === "SERIAL" ? "SERIAL" : "BATCH";
    rawValue = prefixed[2].trim();
  }

  const check = validateGs1Identifier(rawValue, { alreadyDecoded: true });
  if (!check.valid || !check.decoded) {
    return null;
  }
  return {
    identifierType,
    identifierValue: check.decoded,
  };
}

/**
 * Generates a ready-to-copy 1-line DNS CNAME ticket snippet for an IT colleague,
 * highlighting that the hosted fallback is active immediately so physical carton printing requires zero wait.
 */
export function buildItColleagueDnsCnameTicket(params: {
  cnameHost: string;
  targetHost?: string;
}): string {
  const cleanCname =
    normalizeRequestHost(params.cnameHost) ||
    params.cnameHost.trim().toLowerCase().replace(/[\r\n]+/g, "");
  const cleanTarget =
    normalizeRequestHost(params.targetHost ?? DEFAULT_DPP_EDGE_CNAME_TARGET) ||
    DEFAULT_DPP_EDGE_CNAME_TARGET;

  const icp = checkPreGtinNegativeIcp(cleanCname);
  if (icp.blocked) {
    throw new PreGtinShortlinkError(
      icp.reason ?? "Enterprise hostname excluded by Negative ICP Mandate.",
      403,
      "NEGATIVE_ICP_EXCLUDED"
    );
  }

  return `IT DNS Ticket: Add record \`CNAME ${cleanCname} -> ${cleanTarget}\` (TTL 300, DNS-only) — hosted fallback active immediately so carton QR printing proceeds with zero IT delay.`;
}

/**
 * Inserts or updates a Pre-GTIN shortlink alias in `DB_EU.dpp_shortlink_aliases`.
 */
export async function upsertPreGtinShortlinkAlias(
  db: D1DatabaseLike,
  input: UpsertPreGtinShortlinkAliasInput
): Promise<DppShortlinkAliasRow> {
  const icp = checkPreGtinNegativeIcp(
    input.brandSlug,
    input.skuSlug,
    input.cnameHost,
    input.tenantId
  );
  if (icp.blocked) {
    throw new PreGtinShortlinkError(
      icp.reason ?? "Enterprise brand excluded by Negative ICP Mandate.",
      403,
      "NEGATIVE_ICP_EXCLUDED"
    );
  }

  const brandSlug = normalizeShortlinkSlug(input.brandSlug);
  const skuSlug = normalizeShortlinkSlug(input.skuSlug);
  if (!brandSlug || !skuSlug) {
    throw new PreGtinShortlinkError(
      "Both brandSlug and skuSlug must contain valid alphanumeric slug characters.",
      400,
      "INVALID_SHORTLINK_SLUG"
    );
  }

  const tenantId = typeof input.tenantId === "string" ? input.tenantId.trim() : "";
  if (!tenantId) {
    throw new PreGtinShortlinkError(
      "tenantId is required to register a Pre-GTIN shortlink alias.",
      400,
      "MISSING_TENANT_ID"
    );
  }

  let normalizedGtin14: string | null = null;
  if (input.gtin14Bound !== undefined && input.gtin14Bound !== null && input.gtin14Bound.trim() !== "") {
    const gtinCheck = validateAndNormalizeGtin(input.gtin14Bound);
    if (!gtinCheck.valid || !gtinCheck.gtin14) {
      throw new PreGtinShortlinkError(
        gtinCheck.error ?? "Invalid GS1 Modulo-10 GTIN check digit.",
        400,
        "INVALID_GTIN14"
      );
    }
    normalizedGtin14 = gtinCheck.gtin14;
  }

  let normalizedDefaultSpec: string | null = null;
  if (
    input.batchOrSerialDefault !== undefined &&
    input.batchOrSerialDefault !== null &&
    input.batchOrSerialDefault.trim() !== ""
  ) {
    const parsedDefault = parseDefaultIdentifierSpec(input.batchOrSerialDefault);
    if (!parsedDefault) {
      throw new PreGtinShortlinkError(
        "batchOrSerialDefault contains characters outside GS1 Character Set 82 or exceeds 20 chars.",
        400,
        "INVALID_GS1_DEFAULT_IDENTIFIER"
      );
    }
    normalizedDefaultSpec = input.batchOrSerialDefault.trim();
  }

  const normalizedCname =
    input.cnameHost && input.cnameHost.trim().length > 0
      ? normalizeRequestHost(input.cnameHost)
      : null;
  const cnameVerifiedAt =
    input.cnameVerifiedAt && input.cnameVerifiedAt.trim().length > 0
      ? input.cnameVerifiedAt.trim()
      : null;
  const hostedFallbackActive =
    input.hostedFallbackActive === undefined
      ? 1
      : input.hostedFallbackActive
        ? 1
        : 0;
  const nowIso = input.nowIso ?? new Date().toISOString();
  const aliasId =
    (input.aliasId && input.aliasId.trim()) || `alias_${brandSlug}_${skuSlug}`;

  await db
    .prepare(
      `INSERT INTO dpp_shortlink_aliases (
         alias_id,
         tenant_id,
         brand_slug,
         sku_slug,
         gtin14_bound,
         batch_or_serial_default,
         cname_host,
         cname_verified_at,
         hosted_fallback_active,
         created_at,
         updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(brand_slug, sku_slug) DO UPDATE SET
         tenant_id = excluded.tenant_id,
         gtin14_bound = COALESCE(excluded.gtin14_bound, dpp_shortlink_aliases.gtin14_bound),
         batch_or_serial_default = COALESCE(excluded.batch_or_serial_default, dpp_shortlink_aliases.batch_or_serial_default),
         cname_host = COALESCE(excluded.cname_host, dpp_shortlink_aliases.cname_host),
         cname_verified_at = COALESCE(excluded.cname_verified_at, dpp_shortlink_aliases.cname_verified_at),
         hosted_fallback_active = excluded.hosted_fallback_active,
         updated_at = excluded.updated_at`
    )
    .bind(
      aliasId,
      tenantId,
      brandSlug,
      skuSlug,
      normalizedGtin14,
      normalizedDefaultSpec,
      normalizedCname,
      cnameVerifiedAt,
      hostedFallbackActive,
      nowIso,
      nowIso
    )
    .run();

  const saved = await db
    .prepare(
      `SELECT
         alias_id,
         tenant_id,
         brand_slug,
         sku_slug,
         gtin14_bound,
         batch_or_serial_default,
         cname_host,
         cname_verified_at,
         hosted_fallback_active,
         created_at,
         updated_at
       FROM dpp_shortlink_aliases
       WHERE brand_slug = ? AND sku_slug = ?`
    )
    .bind(brandSlug, skuSlug)
    .first<DppShortlinkAliasRow>();

  if (!saved) {
    throw new PreGtinShortlinkError(
      "Failed to persist Pre-GTIN shortlink alias in DB_EU.",
      500,
      "D1_PERSIST_FAILED"
    );
  }
  return saved;
}

/**
 * Binds a validated 14-digit GS1 Modulo-10 GTIN (and optional default batch/serial) to an existing
 * Pre-GTIN shortlink alias. Immediately flips `/p/[brand]/[sku]` from the HTTP 200 Pre-Shipment card
 * to an edge-cached HTTP 307 GS1 Digital Link redirect without reprinting physical cartons.
 */
export async function bindGtin14ToShortlinkAlias(
  db: D1DatabaseLike,
  input: BindGtin14ToShortlinkAliasInput
): Promise<DppShortlinkAliasRow> {
  const icp = checkPreGtinNegativeIcp(input.brandSlug, input.skuSlug);
  if (icp.blocked) {
    throw new PreGtinShortlinkError(
      icp.reason ?? "Enterprise brand excluded by Negative ICP Mandate.",
      403,
      "NEGATIVE_ICP_EXCLUDED"
    );
  }

  const brandSlug = normalizeShortlinkSlug(input.brandSlug);
  const skuSlug = normalizeShortlinkSlug(input.skuSlug);
  if (!brandSlug || !skuSlug) {
    throw new PreGtinShortlinkError(
      "Invalid brandSlug or skuSlug.",
      400,
      "INVALID_SHORTLINK_SLUG"
    );
  }

  const gtinCheck = validateAndNormalizeGtin(input.gtin14);
  if (!gtinCheck.valid || !gtinCheck.gtin14) {
    throw new PreGtinShortlinkError(
      gtinCheck.error ?? "Invalid GS1 Modulo-10 GTIN check digit.",
      400,
      "INVALID_GTIN14"
    );
  }

  let normalizedDefaultSpec: string | null = null;
  if (
    input.batchOrSerialDefault !== undefined &&
    input.batchOrSerialDefault !== null &&
    input.batchOrSerialDefault.trim() !== ""
  ) {
    const parsedDefault = parseDefaultIdentifierSpec(input.batchOrSerialDefault);
    if (!parsedDefault) {
      throw new PreGtinShortlinkError(
        "batchOrSerialDefault contains invalid GS1 AI(10)/AI(21) characters.",
        400,
        "INVALID_GS1_DEFAULT_IDENTIFIER"
      );
    }
    normalizedDefaultSpec = input.batchOrSerialDefault.trim();
  }

  const nowIso = input.nowIso ?? new Date().toISOString();
  const res = await db
    .prepare(
      `UPDATE dpp_shortlink_aliases
       SET gtin14_bound = ?,
           batch_or_serial_default = COALESCE(?, batch_or_serial_default),
           updated_at = ?
       WHERE brand_slug = ? AND sku_slug = ?`
    )
    .bind(gtinCheck.gtin14, normalizedDefaultSpec, nowIso, brandSlug, skuSlug)
    .run();

  if (Number(res.meta?.changes ?? 0) === 0) {
    throw new PreGtinShortlinkError(
      `No Pre-GTIN shortlink alias found for /p/${brandSlug}/${skuSlug}.`,
      404,
      "ALIAS_NOT_FOUND"
    );
  }

  const updated = await db
    .prepare(
      `SELECT
         alias_id,
         tenant_id,
         brand_slug,
         sku_slug,
         gtin14_bound,
         batch_or_serial_default,
         cname_host,
         cname_verified_at,
         hosted_fallback_active,
         created_at,
         updated_at
       FROM dpp_shortlink_aliases
       WHERE brand_slug = ? AND sku_slug = ?`
    )
    .bind(brandSlug, skuSlug)
    .first<DppShortlinkAliasRow>();

  if (!updated) {
    throw new PreGtinShortlinkError(
      `Updated alias /p/${brandSlug}/${skuSlug} could not be reloaded.`,
      404,
      "ALIAS_NOT_FOUND"
    );
  }
  return updated;
}

function buildPreGtinTrilingualPassportHtml(params: {
  alias: DppShortlinkAliasRow;
  euOperatorName: string;
  euOperatorImpressumUrl: string | null;
  canonicalShortlinkUrl: string;
  jsonLd: Record<string, unknown>;
}): string {
  const { alias, euOperatorName, euOperatorImpressumUrl, canonicalShortlinkUrl, jsonLd } = params;
  const brandUpper = alias.brand_slug.toUpperCase();
  const skuUpper = alias.sku_slug.toUpperCase();
  const safeJsonLd = JSON.stringify(jsonLd).replace(/</g, "\\u003c");

  return [
    "<!DOCTYPE html>",
    '<html lang="de">',
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    '  <meta name="robots" content="noindex, nofollow">',
    `  <title>${escapeHtml(`${brandUpper} · ${skuUpper} — EU Battery Regulation (EU) 2023/1542 Pre-Shipment Readiness Passport`)}</title>`,
    `  <script type="application/ld+json">${safeJsonLd}</script>`,
    "  <style>",
    "    * { box-sizing: border-box; }",
    "    body { margin: 0; padding: 24px 16px; background: #f8fafc; color: #0f172a; font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; line-height: 1.55; }",
    "    .card { max-width: 880px; margin: 0 auto; background: #ffffff; border: 2px solid #0f172a; border-radius: 14px; padding: 28px; }",
    "    .badges { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 16px; }",
    "    .badge { font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 999px; border: 1px solid #0f172a; background: #f1f5f9; }",
    "    .badge-primary { background: #0f172a; color: #ffffff; }",
    "    .badge-ready { background: #ecfdf5; border-color: #047857; color: #065f46; }",
    "    h1 { font-size: 22px; margin: 0 0 8px; }",
    "    .meta-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 12px; margin: 18px 0; padding: 16px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; }",
    "    .meta-item strong { display: block; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: #475569; }",
    "    .meta-item span, .meta-item code { font-size: 14px; font-weight: 600; color: #0f172a; word-break: break-all; }",
    "    .lang-grid { display: grid; grid-template-columns: 1fr; gap: 16px; margin-top: 20px; }",
    "    .lang-box { border: 1px solid #cbd5e1; border-left: 4px solid #0f172a; border-radius: 8px; padding: 16px 18px; background: #ffffff; }",
    "    .lang-box h2 { font-size: 15px; margin: 0 0 6px; }",
    "    .lang-box p { margin: 0; font-size: 14px; color: #1e293b; }",
    "    .truth-note { margin-top: 18px; padding: 14px 16px; border-radius: 8px; background: #fffbeb; border: 1px solid #b45309; color: #78350f; font-size: 13px; }",
    "    footer { margin-top: 22px; padding-top: 16px; border-top: 1px solid #cbd5e1; font-size: 12px; color: #475569; }",
    "    a { color: #0f172a; font-weight: 600; }",
    "  </style>",
    "</head>",
    "<body>",
    '  <main class="card" id="main-content">',
    '    <div class="badges">',
    '      <span class="badge badge-primary">Regulation (EU) 2023/1542 · Annex VI &amp; XIII</span>',
    '      <span class="badge badge-ready">STATUS: LOCKED_PRE_SHIPMENT (PRE-GTIN RESERVATION)</span>',
    '      <span class="badge">Zero-Cookie GDPR Clean · DE / EN / FR</span>',
    "    </div>",
    `    <h1>${escapeHtml(`${brandUpper} — Modell / Model / Modèle ${skuUpper}`)}</h1>`,
    '    <section class="meta-grid" aria-label="Model identification metadata">',
    '      <div class="meta-item">',
    "        <strong>Brand / Marke / Marque</strong>",
    `        <span>${escapeHtml(brandUpper)}</span>`,
    "      </div>",
    '      <div class="meta-item">',
    "        <strong>Model SKU / Modellkennung</strong>",
    `        <code>${escapeHtml(skuUpper)}</code>`,
    "      </div>",
    '      <div class="meta-item">',
    "        <strong>EU Economic Operator / Wirtschaftsakteur</strong>",
    `        <span>${escapeHtml(euOperatorName)}</span>`,
    "      </div>",
    '      <div class="meta-item">',
    "        <strong>Permanent Carton QR Endpoint</strong>",
    `        <code>${escapeHtml(canonicalShortlinkUrl)}</code>`,
    "      </div>",
    '      <div class="meta-item">',
    "        <strong>GS1 GTIN-14 Digital Link Binding</strong>",
    "        <span>PENDING_GS1_ALLOCATION (Auto-307 -> /01/{gtin14})</span>",
    "      </div>",
    '      <div class="meta-item">',
    "        <strong>Carbon &amp; Recycled Lab Metrics</strong>",
    "        <span>null (missing_reason: AWAITING_CE_DOC_OPERATOR_ATTESTATION)</span>",
    "      </div>",
    "    </section>",
    '    <div class="lang-grid">',
    '      <section class="lang-box" lang="de" aria-label="Deutsche Vorversand-Bereitschaftserklärung">',
    "        <h2>[DE] Vorversand-Modellidentifikation &amp; Technische Bereitschaftskarte (EU-Batterieverordnung (EU) 2023/1542)</h2>",
    `        <p>Dieser dauerhafte CMYK-K100-QR-Endpunkt identifiziert die Produktlinie <strong>${escapeHtml(brandUpper)} ${escapeHtml(skuUpper)}</strong> während der Verpackungsproduktion und Seefracht. Sobald der Wirtschaftsakteur die offizielle 14-stellige GS1-GTIN hinterlegt und die CE-/Konformitätsdaten bestätigt, leitet diese Adresse ohne Neudruck der Kartonagen automatisch per HTTP 307 auf den kanonischen GS1 Digital Link (<code>/01/&lt;gtin14&gt;</code>) weiter.</p>`,
    "      </section>",
    '      <section class="lang-box" lang="en" aria-label="English Pre-Shipment Technical Readiness Notice">',
    "        <h2>[EN] Pre-Shipment Model Identification &amp; Technical Readiness Passport (Regulation (EU) 2023/1542)</h2>",
    `        <p>This permanent CMYK K100 QR endpoint identifies battery product line <strong>${escapeHtml(brandUpper)} ${escapeHtml(skuUpper)}</strong> during pre-shipment carton printing and ocean transit. As soon as the designated EU Economic Operator binds the 14-digit GS1 GTIN and attests CE/DoC test records, this URL automatically issues an edge-cached HTTP 307 redirect to canonical GS1 Digital Link <code>/01/&lt;gtin14&gt;</code> with zero packaging reprint.</p>`,
    "      </section>",
    '      <section class="lang-box" lang="fr" aria-label="Avis français d’identification du modèle avant expédition">',
    "        <h2>[FR] Passeport d’identification du modèle avant expédition &amp; préparation technique (Règlement (UE) 2023/1542)</h2>",
    `        <p>Ce point de terminaison QR permanent CMJN K100 identifie la gamme de batteries <strong>${escapeHtml(brandUpper)} ${escapeHtml(skuUpper)}</strong> lors de l’impression des emballages et du transit maritime. Dès que l’opérateur économique de l’UE lie le code GS1 GTIN-14 et atteste la documentation CE/DoC, cette URL redirige automatiquement via HTTP 307 vers le lien numérique GS1 canonique <code>/01/&lt;gtin14&gt;</code> sans réimpression des cartons.</p>`,
    "      </section>",
    "    </div>",
    '    <div class="truth-note">',
    "      <strong>Evidentiary Integrity Notice:</strong> Statutory laboratory parameters (lifecycle carbon footprint kg CO2e/kWh, recycled cobalt/lithium/nickel/lead shares) remain explicitly <code>null</code> (<code>missing_reason: AWAITING_CE_DOC_OPERATOR_ATTESTATION</code>) until verified test reports are bound by the EU Economic Operator.",
    "    </div>",
    "    <footer>",
    `      <p><strong>Technical Compiler Liability Boundary (BYOC):</strong> ${escapeHtml(PRE_GTIN_BYOC_COMPILER_DISCLAIMER)}</p>`,
    euOperatorImpressumUrl
      ? `      <p><strong>EU Economic Operator Impressum:</strong> <a href="${escapeHtml(euOperatorImpressumUrl)}" rel="noopener noreferrer">${escapeHtml(euOperatorImpressumUrl)}</a></p>`
      : "",
    "    </footer>",
    "  </main>",
    "</body>",
    "</html>",
    "",
  ]
    .filter(Boolean)
    .join("\n");
}

function resolveIdentifierForRedirect(params: {
  alias: DppShortlinkAliasRow;
  input: ResolvePreGtinShortlinkInput;
}): { identifierType: Gs1IdentifierType | null; encodedValue: string | null; decodedValue: string | null } {
  const { alias, input } = params;

  const getQueryParam = (key: string): string | null => {
    if (!input.queryParams) return null;
    if (input.queryParams instanceof URLSearchParams) {
      return input.queryParams.get(key);
    }
    const val = input.queryParams[key];
    return typeof val === "string" ? val : null;
  };

  // 1. Subpath suffix `/21/<serial>` or `/10/<batch>`
  if (input.subpathSuffix) {
    const cleanSub = input.subpathSuffix.replace(/^\/+/, "");
    const m = /^(21|10)\/([^/?#]+)/.exec(cleanSub);
    if (m?.[1] && m[2]) {
      const idCheck = validateGs1Identifier(m[2]);
      if (idCheck.valid && idCheck.encodedSegment && idCheck.decoded) {
        return {
          identifierType: m[1] === "21" ? "SERIAL" : "BATCH",
          encodedValue: idCheck.encodedSegment,
          decodedValue: idCheck.decoded,
        };
      }
    }
  }

  // 2. Explicit serial / ai21 parameter
  const rawSerial =
    input.serial ?? input.ai21 ?? getQueryParam("serial") ?? getQueryParam("ai21");
  if (rawSerial && rawSerial.trim().length > 0) {
    const idCheck = validateGs1Identifier(rawSerial.trim(), { alreadyDecoded: true });
    if (idCheck.valid && idCheck.encodedSegment && idCheck.decoded) {
      return {
        identifierType: "SERIAL",
        encodedValue: idCheck.encodedSegment,
        decodedValue: idCheck.decoded,
      };
    }
  }

  // 3. Explicit batch / ai10 parameter
  const rawBatch =
    input.batch ?? input.ai10 ?? getQueryParam("batch") ?? getQueryParam("ai10");
  if (rawBatch && rawBatch.trim().length > 0) {
    const idCheck = validateGs1Identifier(rawBatch.trim(), { alreadyDecoded: true });
    if (idCheck.valid && idCheck.encodedSegment && idCheck.decoded) {
      return {
        identifierType: "BATCH",
        encodedValue: idCheck.encodedSegment,
        decodedValue: idCheck.decoded,
      };
    }
  }

  // 4. Stored `batch_or_serial_default` on `dpp_shortlink_aliases`
  const defaultSpec = parseDefaultIdentifierSpec(alias.batch_or_serial_default);
  if (defaultSpec) {
    return {
      identifierType: defaultSpec.identifierType,
      encodedValue: encodeGs1Identifier(defaultSpec.identifierValue),
      decodedValue: defaultSpec.identifierValue,
    };
  }

  return {
    identifierType: null,
    encodedValue: null,
    decodedValue: null,
  };
}

function buildPreservedQueryString(
  queryParams: ResolvePreGtinShortlinkInput["queryParams"]
): string {
  if (!queryParams) return "";
  const out = new URLSearchParams();
  const appendSafe = (k: string, v: string) => {
    if (CONSUMED_GS1_QUERY_KEYS.has(k.toLowerCase())) return;
    if (/[\r\n\0]/.test(k) || /[\r\n\0]/.test(v)) return;
    if (k.length > 64 || v.length > 256) return;
    out.append(k, v);
  };

  if (queryParams instanceof URLSearchParams) {
    queryParams.forEach((v, k) => appendSafe(k, v));
  } else {
    for (const [k, v] of Object.entries(queryParams)) {
      if (typeof v === "string") {
        appendSafe(k, v);
      }
    }
  }

  const serialized = out.toString();
  return serialized ? `?${serialized}` : "";
}

/**
 * Resolves `/p/[brand]/[sku]` from `DB_EU.dpp_shortlink_aliases`:
 * - Negative ICP enterprise brand/host -> HTTP 403
 * - Missing alias or cross-tenant BYOC host mismatch -> HTTP 404
 * - `gtin14_bound IS NULL` -> HTTP 200 trilingual (DE/EN/FR) Pre-Shipment Passport HTML + Product JSON-LD
 * - `gtin14_bound` valid 14-digit GS1 Mod-10 -> HTTP 307 redirect to `/01/<gtin14>[/10/<batch>|/21/<serial>]`
 */
export async function resolvePreGtinShortlink(
  db: D1DatabaseLike,
  input: ResolvePreGtinShortlinkInput
): Promise<PreGtinShortlinkResolutionResult> {
  const icp = checkPreGtinNegativeIcp(
    input.brandSlug,
    input.skuSlug,
    input.requestHost,
    input.requestOrigin
  );
  if (icp.blocked) {
    return {
      kind: "FORBIDDEN_NEGATIVE_ICP",
      status: 403,
      reason: icp.reason ?? "Enterprise target excluded by Negative ICP Mandate.",
      matchedRule: icp.matchedRule ?? "negative_icp",
    };
  }

  const brandSlug = normalizeShortlinkSlug(input.brandSlug);
  const skuSlug = normalizeShortlinkSlug(input.skuSlug);
  if (!brandSlug || !skuSlug) {
    return {
      kind: "NOT_FOUND",
      status: 404,
      reason: "INVALID_SLUG",
    };
  }

  const row = await db
    .prepare(
      `SELECT
         a.alias_id,
         a.tenant_id,
         a.brand_slug,
         a.sku_slug,
         a.gtin14_bound,
         a.batch_or_serial_default,
         a.cname_host,
         a.cname_verified_at,
         a.hosted_fallback_active,
         a.created_at,
         a.updated_at,
         t.eu_operator_name,
         t.eu_operator_impressum_url,
         t.custom_hostname AS tenant_custom_hostname
       FROM dpp_shortlink_aliases a
       LEFT JOIN dpp_tenants t ON t.tenant_id = a.tenant_id
       WHERE a.brand_slug = ? AND a.sku_slug = ?`
    )
    .bind(brandSlug, skuSlug)
    .first<JoinedShortlinkTenantRow>();

  if (!row) {
    return {
      kind: "NOT_FOUND",
      status: 404,
      reason: "ALIAS_NOT_FOUND",
    };
  }

  const storedIcp = checkPreGtinNegativeIcp(
    row.cname_host,
    row.tenant_custom_hostname,
    row.eu_operator_name
  );
  if (storedIcp.blocked) {
    return {
      kind: "FORBIDDEN_NEGATIVE_ICP",
      status: 403,
      reason: storedIcp.reason ?? "Enterprise record excluded by Negative ICP Mandate.",
      matchedRule: storedIcp.matchedRule ?? "negative_icp",
    };
  }

  const normalizedReqHost = normalizeRequestHost(input.requestHost);
  const isDefaultHost =
    isPlatformDefaultHost(normalizedReqHost) ||
    normalizedReqHost === DEFAULT_DPP_EDGE_CNAME_TARGET;

  const expectedCname = normalizeRequestHost(
    row.cname_host ?? row.tenant_custom_hostname ?? ""
  );

  if (isDefaultHost) {
    if (Number(row.hosted_fallback_active ?? 1) === 0 && expectedCname) {
      return {
        kind: "NOT_FOUND",
        status: 404,
        reason: "HOSTED_FALLBACK_DISABLED",
      };
    }
  } else if (!expectedCname || expectedCname !== normalizedReqHost) {
    return {
      kind: "NOT_FOUND",
      status: 404,
      reason: "CROSS_TENANT_HOST_MISMATCH",
    };
  }

  const alias: DppShortlinkAliasRow = {
    alias_id: row.alias_id,
    tenant_id: row.tenant_id,
    brand_slug: row.brand_slug,
    sku_slug: row.sku_slug,
    gtin14_bound: row.gtin14_bound,
    batch_or_serial_default: row.batch_or_serial_default,
    cname_host: row.cname_host,
    cname_verified_at: row.cname_verified_at,
    hosted_fallback_active: Number(row.hosted_fallback_active ?? 1),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };

  let baseOrigin = DEFAULT_HOSTED_DPP_ORIGIN;
  if (expectedCname) {
    baseOrigin = `https://${expectedCname}`;
  } else if (input.requestOrigin) {
    try {
      const parsedOrigin = new URL(input.requestOrigin);
      if (parsedOrigin.protocol === "https:" || parsedOrigin.protocol === "http:") {
        baseOrigin = `${parsedOrigin.protocol}//${parsedOrigin.host}`;
      }
    } catch {
      baseOrigin = DEFAULT_HOSTED_DPP_ORIGIN;
    }
  }

  if (alias.gtin14_bound && alias.gtin14_bound.trim().length > 0) {
    const gtinCheck = validateAndNormalizeGtin(alias.gtin14_bound);
    if (gtinCheck.valid && gtinCheck.gtin14) {
      const resolvedId = resolveIdentifierForRedirect({ alias, input });
      let gs1Path = `/01/${gtinCheck.gtin14}`;
      if (resolvedId.identifierType && resolvedId.encodedValue) {
        const aiSegment = resolvedId.identifierType === "SERIAL" ? "21" : "10";
        gs1Path = `/01/${gtinCheck.gtin14}/${aiSegment}/${resolvedId.encodedValue}`;
      }

      const preservedQs = buildPreservedQueryString(input.queryParams);
      const redirectPath = `${gs1Path}${preservedQs}`;

      let redirectOrigin = baseOrigin;
      if (input.requestOrigin) {
        try {
          const parsedReq = new URL(input.requestOrigin);
          if (parsedReq.protocol === "https:" || parsedReq.protocol === "http:") {
            redirectOrigin = `${parsedReq.protocol}//${parsedReq.host}`;
          }
        } catch {
          // keep baseOrigin
        }
      }

      return {
        kind: "REDIRECT_GS1_DIGITAL_LINK",
        status: 307,
        alias,
        gtin14: gtinCheck.gtin14,
        identifierType: resolvedId.identifierType,
        identifierValue: resolvedId.decodedValue,
        redirectPath,
        redirectUrl: `${redirectOrigin}${redirectPath}`,
      };
    }
  }

  const euOperatorName =
    (row.eu_operator_name && row.eu_operator_name.trim()) ||
    `${alias.brand_slug.toUpperCase()} (EU Economic Operator Designation Pending)`;
  const euOperatorImpressumUrl =
    row.eu_operator_impressum_url && row.eu_operator_impressum_url.trim()
      ? row.eu_operator_impressum_url.trim()
      : null;

  const canonicalShortlinkUrl = `${baseOrigin}/p/${alias.brand_slug}/${alias.sku_slug}`;
  const cnameForTicket = expectedCname || `id.${alias.brand_slug}.de`;
  const itDnsTicketSnippet = buildItColleagueDnsCnameTicket({
    cnameHost: cnameForTicket,
    targetHost: DEFAULT_DPP_EDGE_CNAME_TARGET,
  });

  const jsonLd: Record<string, unknown> = {
    "@context": "https://schema.org",
    "@type": "Product",
    name: `${alias.brand_slug.toUpperCase()} ${alias.sku_slug.toUpperCase()}`,
    sku: alias.sku_slug.toUpperCase(),
    mpn: alias.sku_slug.toUpperCase(),
    url: canonicalShortlinkUrl,
    brand: {
      "@type": "Brand",
      name: alias.brand_slug.toUpperCase(),
    },
    manufacturer: {
      "@type": "Organization",
      name: euOperatorName,
      ...(euOperatorImpressumUrl ? { url: euOperatorImpressumUrl } : {}),
    },
    additionalProperty: [
      {
        "@type": "PropertyValue",
        name: "EU_Battery_Regulation_2023_1542_Status",
        value: "LOCKED_PRE_SHIPMENT_PRE_GTIN_READY",
      },
      {
        "@type": "PropertyValue",
        name: "Technical_Compiler_Liability_Boundary",
        value: PRE_GTIN_BYOC_COMPILER_DISCLAIMER,
      },
    ],
  };

  const html = buildPreGtinTrilingualPassportHtml({
    alias,
    euOperatorName,
    euOperatorImpressumUrl,
    canonicalShortlinkUrl,
    jsonLd,
  });

  return {
    kind: "PRE_GTIN_PASSPORT_CARD",
    status: 200,
    alias,
    euOperatorName,
    euOperatorImpressumUrl,
    canonicalShortlinkUrl,
    itDnsTicketSnippet,
    jsonLd,
    html,
  };
}

export interface PrintHousePreflightInput {
  brandSlug: string;
  skuSlug: string;
  cnameHost?: string | null;
  hostedOrigin?: string;
  targetCnameHost?: string;
  bleedMm?: number;
  quietZoneFootprintMm?: number;
  qrSizeMm?: number;
}

function buildPreGtinQrMatrix(shortlinkUrl: string): {
  shortlinkUrl: string;
  coreModules: number;
  quietZoneModules: number;
  totalModules: number;
  paddedData: boolean[][];
  svgMarkup: string;
  epsText: string;
} {
  const encoded = encode(shortlinkUrl, { ecc: "M", border: 0 });
  const coreModules = encoded.size;
  const quietZoneModules = QUIET_ZONE_MODULES;
  const totalModules = coreModules + quietZoneModules * 2;

  const paddedData: boolean[][] = Array.from({ length: totalModules }, () =>
    Array<boolean>(totalModules).fill(false)
  );
  const svgPaths: string[] = [];

  for (let r = 0; r < coreModules; r++) {
    for (let c = 0; c < coreModules; c++) {
      if (encoded.data[r]?.[c]) {
        const pr = r + quietZoneModules;
        const pc = c + quietZoneModules;
        paddedData[pr]![pc] = true;
        svgPaths.push(`M${pc} ${pr}h1v1h-1z`);
      }
    }
  }

  const svgMarkup = [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${totalModules} ${totalModules}" shape-rendering="crispEdges" role="img" aria-label="${escapeHtml(`Pre-GTIN CMYK K100 QR ${shortlinkUrl}`)}">`,
    `  <rect x="0" y="0" width="${totalModules}" height="${totalModules}" fill="#FFFFFF" data-quiet-zone-modules="${quietZoneModules}"/>`,
    `  <path d="${svgPaths.join("")}" fill="#000000"/>`,
    "</svg>",
  ].join("");

  const sizePt = DEFAULT_PREFLIGHT_QR_SIZE_MM * PT_PER_MM;
  const modPt = sizePt / totalModules;
  const epsLines: string[] = [
    "%!PS-Adobe-3.0 EPSF-3.0",
    "%%DocumentProcessColors: Black",
    `%%BoundingBox: 0 0 ${Math.ceil(sizePt)} ${Math.ceil(sizePt)}`,
    "%%EndComments",
    "gsave",
    "0 0 0 0 setcmykcolor",
    `0 0 ${sizePt.toFixed(4)} ${sizePt.toFixed(4)} rectfill`,
    "0 0 0 1 setcmykcolor",
  ];
  for (let row = 0; row < totalModules; row++) {
    const yPt = (totalModules - 1 - row) * modPt;
    for (let col = 0; col < totalModules; col++) {
      if (!paddedData[row]![col]) continue;
      epsLines.push(
        `${(col * modPt).toFixed(4)} ${yPt.toFixed(4)} ${modPt.toFixed(4)} ${modPt.toFixed(4)} rectfill`
      );
    }
  }
  epsLines.push("grestore", "%%EOF", "");

  return {
    shortlinkUrl,
    coreModules,
    quietZoneModules,
    totalModules,
    paddedData,
    svgMarkup,
    epsText: epsLines.join("\n"),
  };
}

/**
 * Builds the Pre-GTIN Print-House Preflight Instruction Sheet HTML specifying:
 * - Carton die-line bleed (`>= 3mm`)
 * - Total clear quiet-zone box (`>= 16mm` footprint / `4X` module quiet zone on all 4 sides)
 * - `DeviceCMYK (0 0 0 1)` / `0 0 0 1 setcmykcolor` K100 pure black plate overprint (zero rich-black 4-plate registration blur)
 * - Ready-to-copy 1-line IT colleague DNS CNAME ticket
 */
export function buildPrintHousePreflightSheetHtml(input: PrintHousePreflightInput): string {
  const icp = checkPreGtinNegativeIcp(input.brandSlug, input.skuSlug, input.cnameHost);
  if (icp.blocked) {
    throw new PreGtinShortlinkError(
      icp.reason ?? "Enterprise target excluded by Negative ICP Mandate.",
      403,
      "NEGATIVE_ICP_EXCLUDED"
    );
  }

  const brandSlug = normalizeShortlinkSlug(input.brandSlug);
  const skuSlug = normalizeShortlinkSlug(input.skuSlug);
  if (!brandSlug || !skuSlug) {
    throw new PreGtinShortlinkError(
      "Valid brandSlug and skuSlug are required for preflight sheet generation.",
      400,
      "INVALID_SHORTLINK_SLUG"
    );
  }

  const bleedMm = Math.max(MIN_CARTON_BLEED_MM, input.bleedMm ?? MIN_CARTON_BLEED_MM);
  const quietZoneMm = Math.max(
    MIN_TOTAL_QUIET_ZONE_FOOTPRINT_MM,
    input.quietZoneFootprintMm ?? MIN_TOTAL_QUIET_ZONE_FOOTPRINT_MM
  );
  const qrSizeMm = Math.max(quietZoneMm, input.qrSizeMm ?? DEFAULT_PREFLIGHT_QR_SIZE_MM);

  const cleanCname = input.cnameHost ? normalizeRequestHost(input.cnameHost) : "";
  const effectiveOrigin = cleanCname
    ? `https://${cleanCname}`
    : (input.hostedOrigin ?? DEFAULT_HOSTED_DPP_ORIGIN).replace(/\/+$/, "");
  const shortlinkUrl = `${effectiveOrigin}/p/${brandSlug}/${skuSlug}`;
  const qr = buildPreGtinQrMatrix(shortlinkUrl);

  const itTicket = buildItColleagueDnsCnameTicket({
    cnameHost: cleanCname || `id.${brandSlug}.de`,
    targetHost: input.targetCnameHost ?? DEFAULT_DPP_EDGE_CNAME_TARGET,
  });

  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    `  <title>${escapeHtml(`Print-House Preflight Instruction Sheet — ${brandSlug.toUpperCase()} ${skuSlug.toUpperCase()}`)}</title>`,
    "  <style>",
    "    * { box-sizing: border-box; }",
    "    body { font-family: system-ui, -apple-system, sans-serif; margin: 0; padding: 24px; background: #f8fafc; color: #0f172a; line-height: 1.5; }",
    "    .sheet { max-width: 860px; margin: 0 auto; background: #ffffff; border: 2px solid #0f172a; border-radius: 12px; padding: 28px; }",
    "    .qr-preview { width: 176px; height: 176px; border: 2px dashed #0f172a; padding: 8px; background: #ffffff; }",
    "    .qr-preview svg { width: 100%; height: 100%; display: block; }",
    "    table { width: 100%; border-collapse: collapse; margin-top: 14px; font-size: 13px; }",
    "    th, td { border: 1px solid #cbd5e1; padding: 8px 10px; text-align: left; }",
    "    th { background: #f1f5f9; }",
    "    pre { background: #0f172a; color: #f8fafc; padding: 12px 14px; border-radius: 8px; overflow-x: auto; font-size: 12px; }",
    "  </style>",
    "</head>",
    "<body>",
    '  <main class="sheet">',
    `    <h1>Packaging Print-House Preflight Instruction Sheet (${escapeHtml(brandSlug.toUpperCase())} · ${escapeHtml(skuSlug.toUpperCase())})</h1>`,
    "    <p><strong>Regulation (EU) 2023/1542 Pre-Shipment Carton Run Specification</strong> — Print immediately on 5,000+ carton boxes; GS1 GTIN-14 binds dynamically in cloud storage.</p>",
    `    <div class="qr-preview">${qr.svgMarkup}</div>`,
    "    <table>",
    "      <thead><tr><th>Pre-Press Parameter</th><th>Mandatory Print-House Tolerance</th></tr></thead>",
    "      <tbody>",
    `        <tr><td>Permanent Encoded QR URL</td><td><code>${escapeHtml(shortlinkUrl)}</code></td></tr>`,
    `        <tr><td>Die-Line Carton Bleed</td><td><strong>&gt;= ${bleedMm}mm</strong> (&gt;= 3mm minimum trim bleed clearance around label die-cut)</td></tr>`,
    `        <tr><td>Quiet Zone Footprint</td><td><strong>&gt;= ${quietZoneMm}mm</strong> total clear white knockout box (&gt;= 16mm total with 4X / ${qr.quietZoneModules}-module ISO/IEC 18004 quiet zone; target ${qrSizeMm}mm x ${qrSizeMm}mm)</td></tr>`,
    "        <tr><td>Process Color Separation</td><td><strong>DeviceCMYK (0 0 0 1)</strong> / <code>0 0 0 1 setcmykcolor</code> — <strong>K100 pure black plate overprint</strong> (0% Cyan, 0% Magenta, 0% Yellow; ZERO rich-black 4-plate registration blur)</td></tr>",
    "      </tbody>",
    "    </table>",
    "    <h2>1-Line IT Colleague DNS CNAME Ticket (Optional Async Setup)</h2>",
    `    <pre>${escapeHtml(itTicket)}</pre>`,
    "  </main>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

/**
 * Generates a pure-JS vector PDF Print-House Preflight Instruction Sheet via `pdf-lib` using
 * strict `DeviceCMYK` `cmyk(0, 0, 0, 1)` K100 pure black plate vectors, `>= 3mm` bleed spec,
 * and `>= 16mm` (`4X` module) quiet-zone callouts.
 */
export async function generatePrintHousePreflightPdfBytes(
  input: PrintHousePreflightInput
): Promise<Uint8Array> {
  const icp = checkPreGtinNegativeIcp(input.brandSlug, input.skuSlug, input.cnameHost);
  if (icp.blocked) {
    throw new PreGtinShortlinkError(
      icp.reason ?? "Enterprise target excluded by Negative ICP Mandate.",
      403,
      "NEGATIVE_ICP_EXCLUDED"
    );
  }

  const brandSlug = normalizeShortlinkSlug(input.brandSlug);
  const skuSlug = normalizeShortlinkSlug(input.skuSlug);
  if (!brandSlug || !skuSlug) {
    throw new PreGtinShortlinkError(
      "Valid brandSlug and skuSlug are required for preflight PDF generation.",
      400,
      "INVALID_SHORTLINK_SLUG"
    );
  }

  const bleedMm = Math.max(MIN_CARTON_BLEED_MM, input.bleedMm ?? MIN_CARTON_BLEED_MM);
  const quietZoneMm = Math.max(
    MIN_TOTAL_QUIET_ZONE_FOOTPRINT_MM,
    input.quietZoneFootprintMm ?? MIN_TOTAL_QUIET_ZONE_FOOTPRINT_MM
  );
  const qrSizeMm = Math.max(quietZoneMm, input.qrSizeMm ?? DEFAULT_PREFLIGHT_QR_SIZE_MM);

  const cleanCname = input.cnameHost ? normalizeRequestHost(input.cnameHost) : "";
  const effectiveOrigin = cleanCname
    ? `https://${cleanCname}`
    : (input.hostedOrigin ?? DEFAULT_HOSTED_DPP_ORIGIN).replace(/\/+$/, "");
  const shortlinkUrl = `${effectiveOrigin}/p/${brandSlug}/${skuSlug}`;
  const qr = buildPreGtinQrMatrix(shortlinkUrl);

  const itTicket = buildItColleagueDnsCnameTicket({
    cnameHost: cleanCname || `id.${brandSlug}.de`,
    targetHost: input.targetCnameHost ?? DEFAULT_DPP_EDGE_CNAME_TARGET,
  });

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(
    `EU Battery DPP Print-House Preflight Sheet - ${brandSlug.toUpperCase()} ${skuSlug.toUpperCase()}`
  );
  pdfDoc.setSubject(
    `Bleed >= ${bleedMm}mm | Quiet Zone >= ${quietZoneMm}mm (4X modules) | DeviceCMYK (0 0 0 1) K100 pure black plate`
  );
  pdfDoc.setCreator("SiteReady AI Pure-JS CMYK K100 Preflight Compiler");
  pdfDoc.setProducer("SiteReady AI (pdf-lib DeviceCMYK 0 0 0 1)");
  pdfDoc.setCreationDate(DETERMINISTIC_PREFLIGHT_DATE);
  pdfDoc.setModificationDate(DETERMINISTIC_PREFLIGHT_DATE);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.CourierBold);

  const page = pdfDoc.addPage([595.28, 841.89]);
  const k100 = cmyk(0, 0, 0, 1);
  const k0 = cmyk(0, 0, 0, 0);
  const k75 = cmyk(0, 0, 0, 0.75);
  const k10 = cmyk(0, 0, 0, 0.1);

  page.drawText("EU Battery DPP - Carton Print-House Preflight Sheet", {
    x: 40,
    y: 792,
    size: 17,
    font: fontBold,
    color: k100,
  });

  page.drawText(
    sanitizeWinAnsiText(
      `SKU: ${brandSlug.toUpperCase()} / ${skuSlug.toUpperCase()} | Bleed >= ${bleedMm}mm | Quiet Zone >= ${quietZoneMm}mm (4X) | DeviceCMYK (0 0 0 1) K100`
    ),
    {
      x: 40,
      y: 772,
      size: 9.5,
      font: fontRegular,
      color: k75,
    }
  );

  // Draw pure CMYK(0,0,0,0) white knockout + CMYK(0,0,0,1) K100 QR modules
  const boxSizePt = 148;
  const originX = 44;
  const originY = 596;
  const modPt = boxSizePt / qr.totalModules;

  page.drawRectangle({
    x: originX,
    y: originY,
    width: boxSizePt,
    height: boxSizePt,
    color: k0,
    borderColor: k100,
    borderWidth: 1,
  });

  for (let row = 0; row < qr.totalModules; row++) {
    const y = originY + (qr.totalModules - 1 - row) * modPt;
    for (let col = 0; col < qr.totalModules; col++) {
      if (!qr.paddedData[row]![col]) continue;
      page.drawRectangle({
        x: originX + col * modPt,
        y,
        width: modPt,
        height: modPt,
        color: k100,
      });
    }
  }

  const specs = [
    `Permanent QR URL: ${shortlinkUrl}`,
    `Die-Line Bleed: >= ${bleedMm}mm (>= 3mm trim bleed clearance)`,
    `Quiet Zone Box: >= ${quietZoneMm}mm total (>= 16mm / 4X module quiet zone; export ${qrSizeMm}mm)`,
    "Ink Separation: DeviceCMYK (0 0 0 1) K100 pure black plate overprint",
    "Registration Rule: 0% C, 0% M, 0% Y, 100% K (zero 4-plate rich-black blur)",
  ];

  specs.forEach((line, idx) => {
    page.drawText(sanitizeWinAnsiText(line), {
      x: 208,
      y: 726 - idx * 22,
      size: 9,
      font: idx === 0 ? fontMono : fontBold,
      color: k100,
    });
  });

  page.drawRectangle({
    x: 40,
    y: 510,
    width: 515,
    height: 58,
    color: k10,
    borderColor: k100,
    borderWidth: 1,
  });

  page.drawText("1-Line IT Colleague DNS CNAME Ticket (Hosted Fallback Active Immediately):", {
    x: 50,
    y: 548,
    size: 9.5,
    font: fontBold,
    color: k100,
  });

  page.drawText(sanitizeWinAnsiText(itTicket.slice(0, 96)), {
    x: 50,
    y: 532,
    size: 8,
    font: fontMono,
    color: k100,
  });
  if (itTicket.length > 96) {
    page.drawText(sanitizeWinAnsiText(itTicket.slice(96, 192)), {
      x: 50,
      y: 519,
      size: 8,
      font: fontMono,
      color: k100,
    });
  }

  return pdfDoc.save({ useObjectStreams: false });
}
