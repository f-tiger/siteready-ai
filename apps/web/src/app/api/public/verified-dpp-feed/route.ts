import { NextResponse } from "next/server";
import { z } from "zod";
import { buildGs1DigitalLinkUrl, validateAndNormalizeGtin } from "@/lib/dpp/gs1";
import { resolveGs1PassportGraceState } from "@/lib/dpp/registry-export-pack";
import { resolveDppEnv } from "@/lib/dpp/runtime";

const VerifiedDppFeedItemSchema = z.object({
  brand: z.string().min(1),
  model: z.string().min(1),
  gtin14: z.string().regex(/^\d{14}$/),
  capacity_kwh: z.number().positive().nullable(),
  cycle_life: z.number().int().positive().nullable(),
  chemistry: z.string().min(1).nullable(),
  dpp_public_url: z.string().url(),
  de_store_utm_url: z.string().url().nullable(),
});

const VerifiedDppFeedEnvelopeSchema = z.object({
  version: z.literal("1.0"),
  generated_at: z.string().min(1),
  items: z.array(VerifiedDppFeedItemSchema),
});

interface JoinedVerifiedModelRow {
  model_id: string;
  tenant_id: string;
  gtin14: string;
  regulatory_mode: "ITEM_DPP" | "BATCH_QR";
  public_json: string;
  operator_confirmed: number;
  status: string;
  updated_at: string;
  license_key_hash?: string;
  tier: string;
  custom_hostname: string | null;
  eu_operator_name: string;
  eu_operator_impressum_url: string;
}

const FEED_CACHE_CONTROL =
  "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400";

function buildFeedHeaders(originHeader: string | null): Record<string, string> {
  const allowedSpecificOrigins = new Set([
    "https://getecoback.com",
    "https://www.getecoback.com",
    "https://agiscorecard.com",
    "https://siteready.agiscorecard.com",
  ]);
  const corsOrigin =
    originHeader && allowedSpecificOrigins.has(originHeader) ? originHeader : "*";

  return {
    "Cache-Control": FEED_CACHE_CONTROL,
    "Access-Control-Allow-Origin": corsOrigin,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Accept",
  };
}

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function nonEmptyString(val: unknown): string | null {
  if (typeof val !== "string") return null;
  const trimmed = val.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function validHttpUrl(val: unknown): string | null {
  const str = nonEmptyString(val);
  if (!str) return null;
  try {
    const parsed = new URL(str);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

function extractSlotString(slotOrVal: unknown): string | null {
  if (typeof slotOrVal === "string") return nonEmptyString(slotOrVal);
  if (isPlainObject(slotOrVal)) {
    return nonEmptyString(slotOrVal.value);
  }
  return null;
}

function extractSlotPositiveNumber(slotOrVal: unknown): number | null {
  if (typeof slotOrVal === "number" && Number.isFinite(slotOrVal) && slotOrVal > 0) {
    return slotOrVal;
  }
  if (isPlainObject(slotOrVal)) {
    const inner = slotOrVal.value;
    if (typeof inner === "number" && Number.isFinite(inner) && inner > 0) {
      return inner;
    }
  }
  return null;
}

function extractCycleLife(fieldsObj: Record<string, unknown>, rootObj: Record<string, unknown>): number | null {
  const slot = fieldsObj.expected_cycle_life;
  if (isPlainObject(slot)) {
    const val = slot.value;
    if (isPlainObject(val) && typeof val.cycles === "number" && Number.isFinite(val.cycles) && val.cycles > 0) {
      return Math.round(val.cycles);
    }
    if (typeof slot.cycles === "number" && Number.isFinite(slot.cycles) && slot.cycles > 0) {
      return Math.round(slot.cycles);
    }
  }
  if (typeof slot === "number" && Number.isFinite(slot) && slot > 0) {
    return Math.round(slot);
  }
  if (typeof rootObj.cycle_life === "number" && Number.isFinite(rootObj.cycle_life) && rootObj.cycle_life > 0) {
    return Math.round(rootObj.cycle_life);
  }
  return null;
}

function deriveFallbackDeStoreUtmUrl(impressumUrl: string): string | null {
  try {
    const parsed = new URL(impressumUrl);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return `${parsed.origin}/?utm_source=getecoback&utm_medium=verified_dpp_feed&utm_campaign=eu_dpp_pro`;
  } catch {
    return null;
  }
}

export async function OPTIONS(req: Request): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: buildFeedHeaders(req.headers.get("origin")),
  });
}

/**
 * GET /api/public/verified-dpp-feed
 *
 * Cross-repository verified EU Battery DPP syndication feed consumed by `agi-site`
 * (`getecoback.com` German solar/storage payback calculators & YouTube Shorts pipeline).
 * Strictly returns ONLY models where:
 *   - `dpp_models.status = 'PUBLISHED'`
 *   - `dpp_models.operator_confirmed = 1`
 *   - `dpp_tenants.tier = 'PRO_1499'`
 */
export async function GET(req: Request): Promise<NextResponse> {
  const env = await resolveDppEnv();
  const headers = buildFeedHeaders(req.headers.get("origin"));
  const appOrigin = (env.APP_URL?.trim() || "https://siteready.agiscorecard.com").replace(
    /\/+$/,
    ""
  );

  const queryResult = await env.DB_EU.prepare(
    `SELECT
      m.model_id,
      m.tenant_id,
      m.gtin14,
      m.regulatory_mode,
      m.public_json,
      m.operator_confirmed,
      m.status,
      m.updated_at,
      t.license_key_hash,
      t.tier,
      t.custom_hostname,
      t.eu_operator_name,
      t.eu_operator_impressum_url
    FROM dpp_models m
    INNER JOIN dpp_tenants t ON m.tenant_id = t.tenant_id
    WHERE m.status = 'PUBLISHED'
      AND m.operator_confirmed = 1
      AND t.tier = 'PRO_1499'
    ORDER BY m.updated_at DESC`
  ).all<JoinedVerifiedModelRow>();

  const rows = queryResult.results ?? [];
  const validatedItems: Array<z.infer<typeof VerifiedDppFeedItemSchema>> = [];

  for (const row of rows) {
    // Defense-in-depth runtime filter on top of SQL WHERE clause + GS1 Mod-10 check
    if (
      row.status !== "PUBLISHED" ||
      Number(row.operator_confirmed) !== 1 ||
      row.tier !== "PRO_1499" ||
      !validateAndNormalizeGtin(row.gtin14).valid
    ) {
      continue;
    }

    // Remove active getecoback.com directory boost if annual subscription lapsed (`FROZEN_ARCHIVAL_READONLY`)
    if (row.license_key_hash) {
      const rawKvLic = await env.KV_LICENSES.get(`license:${row.license_key_hash}`).catch(
        () => null
      );
      if (rawKvLic) {
        try {
          const parsedLic = JSON.parse(rawKvLic) as Record<string, unknown>;
          const grace = resolveGs1PassportGraceState({
            modelStatus: row.status,
            tenantTier: row.tier,
            licenseStatus:
              typeof parsedLic.status === "string" ? parsedLic.status : null,
            subscriptionStatus:
              typeof parsedLic.subscription_status === "string"
                ? parsedLic.subscription_status
                : null,
            expiresAtIso:
              typeof parsedLic.expires_at === "string" ? parsedLic.expires_at : null,
          });
          if (!grace.allowEcobackDirectoryBoost) {
            continue;
          }
        } catch {
          // ignore malformed KV entry
        }
      }
    }

    let parsedJson: Record<string, unknown>;
    try {
      const rawParsed = JSON.parse(row.public_json);
      if (!isPlainObject(rawParsed)) continue;
      parsedJson = rawParsed;
    } catch {
      continue;
    }

    const fieldsObj = isPlainObject(parsedJson.public_fields)
      ? parsedJson.public_fields
      : parsedJson;

    const brand =
      nonEmptyString(parsedJson.brand_name) ??
      nonEmptyString(parsedJson.brand) ??
      extractSlotString(fieldsObj.manufacturer_identification) ??
      nonEmptyString(row.eu_operator_name);

    const model =
      nonEmptyString(parsedJson.model_name) ??
      nonEmptyString(parsedJson.model) ??
      nonEmptyString(row.model_id);

    if (!brand || !model) continue;

    const capacityKwh =
      extractSlotPositiveNumber(fieldsObj.energy_capacity_kwh) ??
      extractSlotPositiveNumber(parsedJson.capacity_kwh);

    const cycleLife = extractCycleLife(fieldsObj, parsedJson);

    const chemistry =
      extractSlotString(fieldsObj.chemistry) ??
      nonEmptyString(parsedJson.chemistry);

    const passportOrigin = row.custom_hostname
      ? `https://${row.custom_hostname}`
      : appOrigin;

    let dppPublicUrl = validHttpUrl(parsedJson.dpp_public_url);
    if (!dppPublicUrl) {
      const unitRow = await env.DB_EU.prepare(
        "SELECT model_id, identifier_type, identifier_value FROM dpp_units WHERE model_id = ? LIMIT 1"
      )
        .bind(row.model_id)
        .first<{
          model_id: string;
          identifier_type: "SERIAL" | "BATCH";
          identifier_value: string;
        }>();

      const matchedUnit =
        unitRow && unitRow.model_id === row.model_id ? unitRow : null;

      try {
        dppPublicUrl = buildGs1DigitalLinkUrl({
          origin: passportOrigin,
          gtin: row.gtin14,
          identifierType:
            matchedUnit?.identifier_type ??
            (row.regulatory_mode === "ITEM_DPP" ? "SERIAL" : "BATCH"),
          identifierValue:
            matchedUnit?.identifier_value ??
            (row.regulatory_mode === "ITEM_DPP" ? "SPEC-001" : "LOT-001"),
        });
      } catch {
        continue;
      }
    }

    const deStoreUtmUrl =
      validHttpUrl(parsedJson.de_store_utm_url) ??
      deriveFallbackDeStoreUtmUrl(row.eu_operator_impressum_url);

    const candidate = {
      brand,
      model,
      gtin14: row.gtin14,
      capacity_kwh: capacityKwh,
      cycle_life: cycleLife,
      chemistry,
      dpp_public_url: dppPublicUrl,
      de_store_utm_url: deStoreUtmUrl,
    };

    const itemCheck = VerifiedDppFeedItemSchema.safeParse(candidate);
    if (itemCheck.success) {
      validatedItems.push(itemCheck.data);
    }
  }

  const feedPayload = VerifiedDppFeedEnvelopeSchema.parse({
    version: "1.0",
    generated_at: new Date().toISOString(),
    items: validatedItems,
  });

  return NextResponse.json(feedPayload, {
    status: 200,
    headers,
  });
}
