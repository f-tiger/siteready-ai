import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { handleGs1PassportRequest } from "@/app/(dpp)/_lib/dpp-view";
import * as attestRouteModule from "@/app/api/dpp/attest-and-export/route";
import {
  GET as getAttestAndExport,
  POST as postAttestAndExport,
} from "@/app/api/dpp/attest-and-export/route";
import { GET as getVerifiedDppFeed } from "@/app/api/public/verified-dpp-feed/route";
import {
  FROZEN_ARCHIVAL_MAINTENANCE_BANNER,
  ZERO_COOKIE_DPP_BADGE_LABEL,
  buildEuDppRegistryExportPack,
  buildZeroCookieDppStorefrontBadge,
  classifyEuBatteryRegulatoryArticle,
  resolveGs1PassportGraceState,
} from "@/lib/dpp/registry-export-pack";
import { computeGs1Mod10CheckDigit } from "@/lib/dpp/gs1";
import { type DppCloudflareEnv, sha256Hex } from "@/lib/dpp/runtime";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

function makeValidGtin14(prefix13: string): string {
  return `${prefix13}${computeGs1Mod10CheckDigit(prefix13)}`;
}

const PORTABLE_1KWH_GTIN14 = makeValidGtin14("0405555510240");
const LMT_EBIKE_720WH_GTIN14 = makeValidGtin14("0426000007200");
const BALCONY_5KWH_GTIN14 = makeValidGtin14("0401234551200");
const OTHER_TENANT_GTIN14 = makeValidGtin14("0409999988880");
const GIANT_TRAP_GTIN14 = makeValidGtin14("0407777766660");

const ACTIVE_SMB_LICENSE_KEY = "lic_live_rheinvolt_round6_active";
const LAPSED_SMB_LICENSE_KEY = "lic_live_nordrad_round6_lapsed";
const GIANT_TRAP_LICENSE_KEY = "lic_live_ecoflow_trap_blocked";

async function seedRound6Fixtures(env: DppCloudflareEnv): Promise<void> {
  const activeHash = await sha256Hex(ACTIVE_SMB_LICENSE_KEY);
  const lapsedHash = await sha256Hex(LAPSED_SMB_LICENSE_KEY);
  const giantHash = await sha256Hex(GIANT_TRAP_LICENSE_KEY);

  // 1. Active German/EU SMB tenant (PRO_1499)
  await env.DB_EU.prepare(
    `INSERT INTO dpp_tenants (
      tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      "ten_rheinvolt_r6",
      activeHash,
      "PRO_1499",
      "dpp.rheinvolt-energy.de",
      "RheinVolt Speichertechnik GmbH",
      "https://rheinvolt-energy.de/impressum",
      0
    )
    .run();

  await env.KV_LICENSES.put(
    `license:${activeHash}`,
    JSON.stringify({
      tenant_id: "ten_rheinvolt_r6",
      license_key_hash: activeHash,
      tier: "PRO_1499",
      last_sku: "PRO_1499",
      status: "active",
      subscription_status: "active",
      expires_at: "2028-02-18T00:00:00.000Z",
      max_models_quota: 25,
      upgrade_credit_used: false,
      includes_ecoback_de_perk: true,
      eu_operator_name: "RheinVolt Speichertechnik GmbH",
      eu_operator_impressum_url: "https://rheinvolt-energy.de/impressum",
      custom_hostname: "dpp.rheinvolt-energy.de",
      updated_at: "2026-12-11T00:00:00.000Z",
    })
  );

  // 2. Lapsed SMB tenant (annual subscription expired -> FROZEN_ARCHIVAL_READONLY)
  await env.DB_EU.prepare(
    `INSERT INTO dpp_tenants (
      tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      "ten_nordrad_lapsed",
      lapsedHash,
      "SINGLE_499",
      "dpp.nordrad-bikes.de",
      "NordRad Mobility GmbH",
      "https://nordrad-bikes.de/impressum",
      0
    )
    .run();

  await env.KV_LICENSES.put(
    `license:${lapsedHash}`,
    JSON.stringify({
      tenant_id: "ten_nordrad_lapsed",
      license_key_hash: lapsedHash,
      tier: "SINGLE_499",
      last_sku: "SINGLE_499",
      status: "active",
      subscription_status: "past_due",
      expires_at: "2026-06-01T00:00:00.000Z",
      max_models_quota: 1,
      upgrade_credit_used: false,
      includes_ecoback_de_perk: false,
      eu_operator_name: "NordRad Mobility GmbH",
      eu_operator_impressum_url: "https://nordrad-bikes.de/impressum",
      custom_hostname: "dpp.nordrad-bikes.de",
      updated_at: "2026-06-02T00:00:00.000Z",
    })
  );

  // 3. Negative ICP enterprise giant trap tenant (must be blocked 403)
  await env.DB_EU.prepare(
    `INSERT INTO dpp_tenants (
      tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      "ten_giant_trap",
      giantHash,
      "PRO_1499",
      "dpp.ecoflow.com",
      "EcoFlow Europe",
      "https://ecoflow.com/impressum",
      0
    )
    .run();

  // SKU A: <= 2kWh Portable Power Station (1.024 kWh, null carbon footprint -> ART_13_6_QR_ONLY)
  await env.DB_EU.prepare(
    `INSERT INTO dpp_models (
      model_id, tenant_id, gtin14, regulatory_mode, public_json, restricted_json, authority_json, operator_confirmed, status
    ) VALUES (?, ?, ?, ?, ?, '{}', '{}', 1, 'PUBLISHED')`
  )
    .bind(
      "mdl_portable_1kwh",
      "ten_rheinvolt_r6",
      PORTABLE_1KWH_GTIN14,
      "BATCH_QR",
      JSON.stringify({
        brand_name: "RheinVolt",
        model_name: "RV-Camp-1024",
        battery_category: "PORTABLE_UNDER_2KWH",
        eu_operator_name: "RheinVolt Speichertechnik GmbH",
        public_fields: {
          manufacturer_identification: {
            value: "RheinVolt Shenzhen Manufacturing Co., Ltd.",
            visibility_tier: "PUBLIC",
            confidence_score: 0.99,
            missing_reason: null,
            operator_confirmed: true,
          },
          energy_capacity_kwh: {
            value: 1.024,
            visibility_tier: "PUBLIC",
            confidence_score: 0.99,
            missing_reason: null,
            operator_confirmed: true,
          },
          nominal_voltage_v: {
            value: 25.6,
            visibility_tier: "PUBLIC",
            confidence_score: 0.99,
            missing_reason: null,
            operator_confirmed: true,
          },
          chemistry: {
            value: "LiFePO4",
            visibility_tier: "PUBLIC",
            confidence_score: 0.99,
            missing_reason: null,
            operator_confirmed: true,
          },
          carbon_footprint_kg_co2e_per_kwh: {
            value: null,
            visibility_tier: "PUBLIC",
            confidence_score: null,
            missing_reason: "Pending EU Delegated Act calculation format",
            operator_confirmed: true,
          },
        },
      })
    )
    .run();

  await env.DB_EU.prepare(
    `INSERT INTO dpp_units (unit_id, model_id, gtin14, identifier_type, identifier_value, lifecycle_status)
     VALUES (?, ?, ?, 'BATCH', 'LOT-2026Q4', 'ORIGINAL')`
  )
    .bind("unit_portable_batch_1", "mdl_portable_1kwh", PORTABLE_1KWH_GTIN14)
    .run();

  // SKU B: LMT E-bike battery (0.72 kWh < 2kWh, but LMT_EBIKE -> MUST be ART_77_PASSPORT, null carbon footprint)
  await env.DB_EU.prepare(
    `INSERT INTO dpp_models (
      model_id, tenant_id, gtin14, regulatory_mode, public_json, restricted_json, authority_json, operator_confirmed, status
    ) VALUES (?, ?, ?, ?, ?, '{}', '{}', 1, 'PUBLISHED')`
  )
    .bind(
      "mdl_lmt_ebike_720wh",
      "ten_rheinvolt_r6",
      LMT_EBIKE_720WH_GTIN14,
      "ITEM_DPP",
      JSON.stringify({
        brand_name: "RheinVolt Mobility",
        model_name: "RV-CityBike-720Wh",
        battery_category: "LMT_EBIKE",
        eu_operator_name: "RheinVolt Speichertechnik GmbH",
        public_fields: {
          manufacturer_identification: {
            value: "RheinVolt Mobility Pack Assembly GmbH",
            visibility_tier: "PUBLIC",
            confidence_score: 0.99,
            missing_reason: null,
            operator_confirmed: true,
          },
          energy_capacity_kwh: {
            value: 0.72,
            visibility_tier: "PUBLIC",
            confidence_score: 0.99,
            missing_reason: null,
            operator_confirmed: true,
          },
          nominal_voltage_v: {
            value: 36,
            visibility_tier: "PUBLIC",
            confidence_score: 0.99,
            missing_reason: null,
            operator_confirmed: true,
          },
          chemistry: {
            value: "NMC 811",
            visibility_tier: "PUBLIC",
            confidence_score: 0.98,
            missing_reason: null,
            operator_confirmed: true,
          },
          carbon_footprint_kg_co2e_per_kwh: {
            value: null,
            visibility_tier: "PUBLIC",
            confidence_score: null,
            missing_reason: "Pending Feb 2027 EU Delegated Act methodology for LMT",
            operator_confirmed: true,
          },
        },
      })
    )
    .run();

  await env.DB_EU.prepare(
    `INSERT INTO dpp_units (unit_id, model_id, gtin14, identifier_type, identifier_value, lifecycle_status)
     VALUES (?, ?, ?, 'SERIAL', 'SN-EBIKE-0001', 'ORIGINAL')`
  )
    .bind("unit_ebike_serial_1", "mdl_lmt_ebike_720wh", LMT_EBIKE_720WH_GTIN14)
    .run();

  // SKU C: > 2kWh Balcony Storage (5.12 kWh, declared carbon footprint -> ART_77_PASSPORT + DECLARED)
  await env.DB_EU.prepare(
    `INSERT INTO dpp_models (
      model_id, tenant_id, gtin14, regulatory_mode, public_json, restricted_json, authority_json, operator_confirmed, status
    ) VALUES (?, ?, ?, ?, ?, '{}', '{}', 1, 'PUBLISHED')`
  )
    .bind(
      "mdl_balcony_5kwh",
      "ten_rheinvolt_r6",
      BALCONY_5KWH_GTIN14,
      "ITEM_DPP",
      JSON.stringify({
        brand_name: "RheinVolt Storage",
        model_name: "RV-Balkon-5120",
        battery_category: "INDUSTRIAL_OVER_2KWH",
        eu_operator_name: "RheinVolt Speichertechnik GmbH",
        public_fields: {
          manufacturer_identification: {
            value: "RheinVolt Speichertechnik GmbH",
            visibility_tier: "PUBLIC",
            confidence_score: 0.99,
            missing_reason: null,
            operator_confirmed: true,
          },
          energy_capacity_kwh: {
            value: 5.12,
            visibility_tier: "PUBLIC",
            confidence_score: 0.99,
            missing_reason: null,
            operator_confirmed: true,
          },
          nominal_voltage_v: {
            value: 51.2,
            visibility_tier: "PUBLIC",
            confidence_score: 0.99,
            missing_reason: null,
            operator_confirmed: true,
          },
          chemistry: {
            value: "LiFePO4 (Prismatic)",
            visibility_tier: "PUBLIC",
            confidence_score: 0.99,
            missing_reason: null,
            operator_confirmed: true,
          },
          carbon_footprint_kg_co2e_per_kwh: {
            value: 61.4,
            visibility_tier: "PUBLIC",
            confidence_score: 0.95,
            missing_reason: null,
            operator_confirmed: true,
          },
        },
      })
    )
    .run();

  await env.DB_EU.prepare(
    `INSERT INTO dpp_units (unit_id, model_id, gtin14, identifier_type, identifier_value, lifecycle_status)
     VALUES (?, ?, ?, 'SERIAL', 'SN-BALKON-5120A', 'ORIGINAL')`
  )
    .bind("unit_balcony_serial_1", "mdl_balcony_5kwh", BALCONY_5KWH_GTIN14)
    .run();

  // SKU D: Model owned by lapsed tenant
  await env.DB_EU.prepare(
    `INSERT INTO dpp_models (
      model_id, tenant_id, gtin14, regulatory_mode, public_json, restricted_json, authority_json, operator_confirmed, status
    ) VALUES (?, ?, ?, 'ITEM_DPP', ?, '{}', '{}', 1, 'PUBLISHED')`
  )
    .bind(
      "mdl_lapsed_tenant",
      "ten_nordrad_lapsed",
      OTHER_TENANT_GTIN14,
      JSON.stringify({
        brand_name: "NordRad",
        model_name: "NR-720",
        battery_category: "LMT_EBIKE",
        eu_operator_name: "NordRad Mobility GmbH",
      })
    )
    .run();

  // SKU E: Model owned by giant trap tenant
  await env.DB_EU.prepare(
    `INSERT INTO dpp_models (
      model_id, tenant_id, gtin14, regulatory_mode, public_json, restricted_json, authority_json, operator_confirmed, status
    ) VALUES (?, ?, ?, 'ITEM_DPP', ?, '{}', '{}', 1, 'PUBLISHED')`
  )
    .bind(
      "mdl_giant_trap",
      "ten_giant_trap",
      GIANT_TRAP_GTIN14,
      JSON.stringify({
        brand_name: "EcoFlow",
        model_name: "Delta Pro",
        battery_category: "INDUSTRIAL_OVER_2KWH",
        eu_operator_name: "EcoFlow Europe",
      })
    )
    .run();
}

describe("Round-6 EU Battery DPP Grace Mode, CE/DoC Attestation Gate & ISO/IEC 15459 Registry Export Pack", () => {
  let env: DppCloudflareEnv;

  beforeEach(async () => {
    env = installSqlBackedDppTestEnv({
      APP_URL: "https://siteready.agiscorecard.com",
    });
    await seedRound6Fixtures(env);
  });

  afterEach(() => {
    clearDppTestEnv();
  });

  it("enforces Next.js 15 App Router strict export hygiene on /api/dpp/attest-and-export/route.ts", () => {
    expect(Object.keys(attestRouteModule).sort()).toEqual(["GET", "POST", "dynamic"]);
    expect(attestRouteModule.dynamic).toBe("force-dynamic");
  });

  it("blocks unattested GET and unconfirmed POST requests with 403 CE_ATTESTATION_REQUIRED and zero Set-Cookie", async () => {
    // 1. Unauthenticated request -> 401
    const unauthRes = await getAttestAndExport(
      new Request(`https://siteready.agiscorecard.com/api/dpp/attest-and-export?gtin=${PORTABLE_1KWH_GTIN14}`)
    );
    expect(unauthRes.status).toBe(401);
    expect(unauthRes.headers.get("set-cookie")).toBeNull();

    // 2. GET before operator CE/DoC attestation -> 403 CE_ATTESTATION_REQUIRED
    const getUnattestedRes = await getAttestAndExport(
      new Request(
        `https://siteready.agiscorecard.com/api/dpp/attest-and-export?gtin=${PORTABLE_1KWH_GTIN14}`,
        {
          headers: { "x-license-key": ACTIVE_SMB_LICENSE_KEY },
        }
      )
    );
    expect(getUnattestedRes.status).toBe(403);
    expect(getUnattestedRes.headers.get("set-cookie")).toBeNull();
    expect(getUnattestedRes.headers.get("cache-control")).toBe("private, no-store");
    const getUnattestedBody = (await getUnattestedRes.json()) as Record<string, unknown>;
    expect(getUnattestedBody.error).toBe("CE_ATTESTATION_REQUIRED");

    // 3. POST with confirmed_ce_doc_match missing -> 403 CE_ATTESTATION_REQUIRED
    const postMissingCeRes = await postAttestAndExport(
      new Request("https://siteready.agiscorecard.com/api/dpp/attest-and-export", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-license-key": ACTIVE_SMB_LICENSE_KEY,
        },
        body: JSON.stringify({
          gtin: PORTABLE_1KWH_GTIN14,
          operator_email: "compliance@rheinvolt-energy.de",
        }),
      })
    );
    expect(postMissingCeRes.status).toBe(403);
    expect(postMissingCeRes.headers.get("set-cookie")).toBeNull();
    const postMissingBody = (await postMissingCeRes.json()) as Record<string, unknown>;
    expect(postMissingBody.error).toBe("CE_ATTESTATION_REQUIRED");
    expect(String(postMissingBody.message)).toContain("confirmed_ce_doc_match = true");

    // 4. POST with confirmed_ce_doc_match: false -> 403 CE_ATTESTATION_REQUIRED
    const postFalseCeRes = await postAttestAndExport(
      new Request("https://siteready.agiscorecard.com/api/dpp/attest-and-export", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${ACTIVE_SMB_LICENSE_KEY}`,
        },
        body: JSON.stringify({
          gtin: PORTABLE_1KWH_GTIN14,
          operator_email: "compliance@rheinvolt-energy.de",
          confirmed_ce_doc_match: false,
        }),
      })
    );
    expect(postFalseCeRes.status).toBe(403);
    const postFalseBody = (await postFalseCeRes.json()) as Record<string, unknown>;
    expect(postFalseBody.error).toBe("CE_ATTESTATION_REQUIRED");

    // Confirm nothing was written to dpp_operator_attestations
    const countRow = await env.DB_EU.prepare(
      "SELECT COUNT(*) AS cnt FROM dpp_operator_attestations WHERE gtin = ?"
    )
      .bind(PORTABLE_1KWH_GTIN14)
      .first<{ cnt: number }>();
    expect(Number(countRow?.cnt ?? 0)).toBe(0);
  });

  it("persists SHA-256 hashed operator email on confirmed POST and unlocks JSON, RFC-4180 CSV & zero-cookie SVG badge", async () => {
    const operatorEmailRaw = "  Compliance.Lead@RheinVolt-Energy.de ";
    const expectedEmailHash = await sha256Hex("compliance.lead@rheinvolt-energy.de");

    const postRes = await postAttestAndExport(
      new Request("https://siteready.agiscorecard.com/api/dpp/attest-and-export", {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          license_key: ACTIVE_SMB_LICENSE_KEY,
          gtin: PORTABLE_1KWH_GTIN14,
          operator_email: operatorEmailRaw,
          confirmed_ce_doc_match: true,
          frozen_grace_enabled: true,
        }),
      })
    );

    expect(postRes.status).toBe(200);
    expect(postRes.headers.get("set-cookie")).toBeNull();
    expect(postRes.headers.get("cache-control")).toBe("private, no-store");

    const payload = (await postRes.json()) as {
      ok: boolean;
      attestation: {
        attestation_id: string;
        tenant_id: string;
        gtin14: string;
        attested_email_hash: string;
        confirmed_ce_doc_match: boolean;
        frozen_grace_enabled: boolean;
      };
      export_pack: ReturnType<typeof buildEuDppRegistryExportPack>;
    };

    expect(payload.ok).toBe(true);
    expect(payload.attestation.attested_email_hash).toBe(expectedEmailHash);
    expect(payload.attestation.confirmed_ce_doc_match).toBe(true);
    expect(payload.attestation.frozen_grace_enabled).toBe(true);

    // Verify SQLite row in dpp_operator_attestations stores only SHA-256 hash (no raw PII email)
    const dbRow = await env.DB_EU.prepare(
      "SELECT * FROM dpp_operator_attestations WHERE tenant_id = ? AND gtin = ?"
    )
      .bind("ten_rheinvolt_r6", PORTABLE_1KWH_GTIN14)
      .first<{
        attestation_id: string;
        attested_email_hash: string;
        confirmed_ce_doc_match: number;
        frozen_grace_enabled: number;
      }>();

    expect(dbRow).not.toBeNull();
    expect(dbRow?.attested_email_hash).toBe(expectedEmailHash);
    expect(dbRow?.attested_email_hash).not.toContain("@");
    expect(dbRow?.confirmed_ce_doc_match).toBe(1);
    expect(dbRow?.frozen_grace_enabled).toBe(1);

    // Verify zero-cookie storefront SVG badge
    const badge = payload.export_pack.storefront_badge;
    expect(badge.label).toBe(ZERO_COOKIE_DPP_BADGE_LABEL);
    expect(badge.svg).toContain("<svg");
    expect(badge.svg).toContain(PORTABLE_1KWH_GTIN14);
    expect(badge.svg).toContain("Art. 13(6) QR");
    expect(badge.svg).not.toMatch(/<script/i);
    expect(badge.svg).not.toMatch(/fonts\.googleapis\.com/i);
    expect(badge.embedHtml).toContain(
      `https://dpp.rheinvolt-energy.de/01/${PORTABLE_1KWH_GTIN14}/10/LOT-2026Q4`
    );
    expect(badge.embedHtml).not.toMatch(/<script/i);

    // Verify subsequent GET ?format=csv now succeeds and serves downloadable RFC-4180 CSV
    const csvGetRes = await getAttestAndExport(
      new Request(
        `https://siteready.agiscorecard.com/api/dpp/attest-and-export?gtin=${PORTABLE_1KWH_GTIN14}&format=csv`,
        {
          headers: { "x-license-key": ACTIVE_SMB_LICENSE_KEY },
        }
      )
    );
    expect(csvGetRes.status).toBe(200);
    expect(csvGetRes.headers.get("set-cookie")).toBeNull();
    expect(csvGetRes.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(csvGetRes.headers.get("content-disposition")).toBe(
      `attachment; filename="eu-dpp-registry-${PORTABLE_1KWH_GTIN14}.csv"`
    );

    const csvText = await csvGetRes.text();
    expect(csvText).toContain("\r\n");
    const lines = csvText.trim().split("\r\n");
    expect(lines).toHaveLength(2);
    expect(lines[0]).toBe(
      "iso_15459_issuing_agency,unique_product_identifier_gtin14,gs1_digital_link_uri,regulatory_article,identifier_granularity,eu_economic_operator,manufacturer_name,battery_category,chemistry,rated_capacity_kwh,nominal_voltage_v,carbon_footprint_kg_co2e_per_kwh,carbon_footprint_delegated_status,ce_doc_confirmed,attestation_id,attested_at"
    );
    expect(lines[1]).toContain(`GS1,${PORTABLE_1KWH_GTIN14},`);
    expect(lines[1]).toContain(",ART_13_6_QR_ONLY,BATCH_AI_10,");
    expect(lines[1]).toContain(",,Pending EU Delegated Format,true,");

    // Verify idempotent ON CONFLICT(tenant_id, gtin) update when operator rotates email
    const updatedEmailHash = await sha256Hex("qa-director@rheinvolt-energy.de");
    const secondPostRes = await postAttestAndExport(
      new Request("https://siteready.agiscorecard.com/api/dpp/attest-and-export", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-license-key": ACTIVE_SMB_LICENSE_KEY,
          accept: "text/csv",
        },
        body: JSON.stringify({
          gtin: PORTABLE_1KWH_GTIN14,
          operator_email: "qa-director@rheinvolt-energy.de",
          confirmed_ce_doc_match: 1,
        }),
      })
    );
    expect(secondPostRes.status).toBe(200);
    expect(secondPostRes.headers.get("content-type")).toBe("text/csv; charset=utf-8");

    const updatedDbRow = await env.DB_EU.prepare(
      "SELECT attested_email_hash FROM dpp_operator_attestations WHERE tenant_id = ? AND gtin = ?"
    )
      .bind("ten_rheinvolt_r6", PORTABLE_1KWH_GTIN14)
      .first<{ attested_email_hash: string }>();
    expect(updatedDbRow?.attested_email_hash).toBe(updatedEmailHash);
  });

  it("accurately differentiates ART_13_6_QR_ONLY (<=2kWh portable) vs ART_77_PASSPORT (0.72kWh LMT E-bike & 5.12kWh balcony storage) with honest carbon footprint status", async () => {
    // Pure classifier checks across all EU Battery Regulation categories
    expect(
      classifyEuBatteryRegulatoryArticle({
        batteryCategory: "PORTABLE_UNDER_2KWH",
        regulatoryMode: "BATCH_QR",
        ratedCapacityKwh: 1.024,
      })
    ).toBe("ART_13_6_QR_ONLY");
    expect(
      classifyEuBatteryRegulatoryArticle({
        batteryCategory: "LMT_EBIKE",
        regulatoryMode: "BATCH_QR",
        ratedCapacityKwh: 0.5,
      })
    ).toBe("ART_77_PASSPORT");
    expect(
      classifyEuBatteryRegulatoryArticle({
        batteryCategory: "EV_BATTERY",
        ratedCapacityKwh: 55,
      })
    ).toBe("ART_77_PASSPORT");
    expect(
      classifyEuBatteryRegulatoryArticle({
        batteryCategory: "INDUSTRIAL_OVER_2KWH",
        ratedCapacityKwh: 5.12,
      })
    ).toBe("ART_77_PASSPORT");
    expect(
      classifyEuBatteryRegulatoryArticle({
        batteryCategory: null,
        regulatoryMode: "BATCH_QR",
        ratedCapacityKwh: 2.4,
      })
    ).toBe("ART_77_PASSPORT");

    // 1. 1.024 kWh Portable Power -> ART_13_6_QR_ONLY, BATCH_AI_10, null carbon -> "Pending EU Delegated Format"
    const portableRes = await postAttestAndExport(
      new Request("https://siteready.agiscorecard.com/api/dpp/attest-and-export", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-license-key": ACTIVE_SMB_LICENSE_KEY,
        },
        body: JSON.stringify({
          gtin: PORTABLE_1KWH_GTIN14,
          operator_email: "ce@rheinvolt-energy.de",
          confirmed_ce_doc_match: true,
        }),
      })
    );
    const portableBody = (await portableRes.json()) as {
      export_pack: ReturnType<typeof buildEuDppRegistryExportPack>;
    };
    expect(portableBody.export_pack.record.regulatory_article).toBe("ART_13_6_QR_ONLY");
    expect(portableBody.export_pack.record.identifier_granularity).toBe("BATCH_AI_10");
    expect(portableBody.export_pack.record.rated_capacity_kwh).toBe(1.024);
    expect(portableBody.export_pack.record.carbon_footprint_kg_co2e_per_kwh).toBeNull();
    expect(portableBody.export_pack.record.carbon_footprint_delegated_status).toBe(
      "Pending EU Delegated Format"
    );

    // 2. 0.72 kWh LMT E-bike -> ART_77_PASSPORT (despite < 2kWh!), SERIAL_AI_21, null carbon -> "Pending EU Delegated Format"
    const ebikeRes = await postAttestAndExport(
      new Request("https://siteready.agiscorecard.com/api/dpp/attest-and-export", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-license-key": ACTIVE_SMB_LICENSE_KEY,
        },
        body: JSON.stringify({
          gtin: LMT_EBIKE_720WH_GTIN14,
          operator_email: "ce@rheinvolt-energy.de",
          confirmed_ce_doc_match: true,
        }),
      })
    );
    expect(ebikeRes.status).toBe(200);
    const ebikeBody = (await ebikeRes.json()) as {
      export_pack: ReturnType<typeof buildEuDppRegistryExportPack>;
    };
    const ebikeJsonParsed = JSON.parse(ebikeBody.export_pack.json) as Record<string, unknown>;
    expect(ebikeBody.export_pack.record.iso_15459_issuing_agency).toBe("GS1");
    expect(ebikeBody.export_pack.record.regulatory_article).toBe("ART_77_PASSPORT");
    expect(ebikeBody.export_pack.record.identifier_granularity).toBe("SERIAL_AI_21");
    expect(ebikeBody.export_pack.record.gs1_digital_link_uri).toBe(
      `https://dpp.rheinvolt-energy.de/01/${LMT_EBIKE_720WH_GTIN14}/21/SN-EBIKE-0001`
    );
    expect(ebikeBody.export_pack.record.rated_capacity_kwh).toBe(0.72);
    expect(ebikeBody.export_pack.record.carbon_footprint_kg_co2e_per_kwh).toBeNull();
    expect(ebikeBody.export_pack.record.carbon_footprint_delegated_status).toBe(
      "Pending EU Delegated Format"
    );
    expect(ebikeJsonParsed.carbon_footprint_kg_co2e_per_kwh).toBeNull();
    expect(ebikeJsonParsed.carbon_footprint_delegated_status).toBe(
      "Pending EU Delegated Format"
    );
    expect(ebikeBody.export_pack.storefront_badge.svg).toContain("Art. 77 DPP");

    // 3. 5.12 kWh Balcony Storage -> ART_77_PASSPORT, SERIAL_AI_21, numeric carbon 61.4 -> "DECLARED"
    const balconyRes = await postAttestAndExport(
      new Request("https://siteready.agiscorecard.com/api/dpp/attest-and-export", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-license-key": ACTIVE_SMB_LICENSE_KEY,
        },
        body: JSON.stringify({
          gtin: BALCONY_5KWH_GTIN14,
          operator_email: "ce@rheinvolt-energy.de",
          confirmed_ce_doc_match: true,
        }),
      })
    );
    expect(balconyRes.status).toBe(200);
    const balconyBody = (await balconyRes.json()) as {
      export_pack: ReturnType<typeof buildEuDppRegistryExportPack>;
    };
    expect(balconyBody.export_pack.record.regulatory_article).toBe("ART_77_PASSPORT");
    expect(balconyBody.export_pack.record.identifier_granularity).toBe("SERIAL_AI_21");
    expect(balconyBody.export_pack.record.rated_capacity_kwh).toBe(5.12);
    expect(balconyBody.export_pack.record.nominal_voltage_v).toBe(51.2);
    expect(balconyBody.export_pack.record.carbon_footprint_kg_co2e_per_kwh).toBe(61.4);
    expect(balconyBody.export_pack.record.carbon_footprint_delegated_status).toBe("DECLARED");
    expect(balconyBody.export_pack.record.ce_doc_confirmed).toBe(true);
  });

  it("resolves HTTP 200 FROZEN_ARCHIVAL_READONLY (never 404!) with quadrilingual banner on subscription lapse and blocks new edits via 403 TENANT_FROZEN_ARCHIVAL_READONLY", async () => {
    // 1. Pre-shipment lock mode
    const preShipment = resolveGs1PassportGraceState({
      modelStatus: "LOCKED_PRE_SHIPMENT",
      tenantTier: "LOCK_79",
      licenseStatus: "active",
    });
    expect(preShipment).toEqual({
      mode: "LOCKED_PRE_SHIPMENT",
      httpStatus: 200,
      isArchivalFrozen: false,
      allowSkuEdits: true,
      allowRegistryExport: true,
      allowEcobackDirectoryBoost: false,
      maintenanceBanner: null,
    });

    // 2. Active annual subscription
    const activeState = resolveGs1PassportGraceState({
      modelStatus: "PUBLISHED",
      tenantTier: "PRO_1499",
      licenseStatus: "active",
      subscriptionStatus: "active",
      expiresAtIso: "2027-12-31T00:00:00.000Z",
      nowIso: "2026-12-11T12:00:00.000Z",
    });
    expect(activeState).toEqual({
      mode: "ACTIVE",
      httpStatus: 200,
      isArchivalFrozen: false,
      allowSkuEdits: true,
      allowRegistryExport: true,
      allowEcobackDirectoryBoost: true,
      maintenanceBanner: null,
    });

    // 3. Lapsed / revoked / expired statuses -> HTTP 200 FROZEN_ARCHIVAL_READONLY (never 404!)
    for (const statusSignal of [
      "expired",
      "lapsed",
      "past_due",
      "canceled",
      "cancelled",
      "revoked",
      "disputed",
      "unpaid",
    ]) {
      const frozenByStatus = resolveGs1PassportGraceState({
        modelStatus: "PUBLISHED",
        tenantTier: "SINGLE_499",
        subscriptionStatus: statusSignal.toUpperCase(),
      });
      expect(frozenByStatus.httpStatus).toBe(200);
      expect(frozenByStatus.mode).toBe("FROZEN_ARCHIVAL_READONLY");
      expect(frozenByStatus.isArchivalFrozen).toBe(true);
      expect(frozenByStatus.allowSkuEdits).toBe(false);
      expect(frozenByStatus.allowRegistryExport).toBe(false);
      expect(frozenByStatus.allowEcobackDirectoryBoost).toBe(false);
      expect(frozenByStatus.maintenanceBanner).toEqual(FROZEN_ARCHIVAL_MAINTENANCE_BANNER);
      expect(frozenByStatus.maintenanceBanner?.en).toContain("Archival Compliance Snapshot");
      expect(frozenByStatus.maintenanceBanner?.de).toContain("Archiviertes Konformitäts-Datenblatt");
      expect(frozenByStatus.maintenanceBanner?.fr).toContain("Instantané de conformité archivé");
      expect(frozenByStatus.maintenanceBanner?.nl).toContain("Gearchiveerde conformiteitsopname");
    }

    // 4. Timestamp expiry (`expiresAtIso <= nowIso`) with active string status still triggers HTTP 200 FROZEN_ARCHIVAL_READONLY
    const frozenByExpiry = resolveGs1PassportGraceState({
      modelStatus: "PUBLISHED",
      tenantTier: "PRO_1499",
      licenseStatus: "active",
      expiresAtIso: "2026-12-01T00:00:00.000Z",
      nowIso: "2026-12-11T00:00:00.000Z",
    });
    expect(frozenByExpiry.httpStatus).toBe(200);
    expect(frozenByExpiry.mode).toBe("FROZEN_ARCHIVAL_READONLY");
    expect(frozenByExpiry.isArchivalFrozen).toBe(true);
    expect(frozenByExpiry.allowSkuEdits).toBe(false);
    expect(frozenByExpiry.allowEcobackDirectoryBoost).toBe(false);

    // 5. POST /api/dpp/attest-and-export blocks lapsed tenant edits with 403 TENANT_FROZEN_ARCHIVAL_READONLY
    const lapsedPostRes = await postAttestAndExport(
      new Request("https://siteready.agiscorecard.com/api/dpp/attest-and-export", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-license-key": LAPSED_SMB_LICENSE_KEY,
        },
        body: JSON.stringify({
          gtin: OTHER_TENANT_GTIN14,
          operator_email: "ops@nordrad-bikes.de",
          confirmed_ce_doc_match: true,
        }),
      })
    );
    expect(lapsedPostRes.status).toBe(403);
    expect(lapsedPostRes.headers.get("set-cookie")).toBeNull();
    const lapsedBody = (await lapsedPostRes.json()) as Record<string, unknown>;
    expect(lapsedBody.error).toBe("TENANT_FROZEN_ARCHIVAL_READONLY");
    expect(lapsedBody.grace_mode).toBe("FROZEN_ARCHIVAL_READONLY");

    // 6. Negative ICP enterprise giant tenant is blocked with 403
    const giantPostRes = await postAttestAndExport(
      new Request("https://siteready.agiscorecard.com/api/dpp/attest-and-export", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-license-key": GIANT_TRAP_LICENSE_KEY,
        },
        body: JSON.stringify({
          gtin: GIANT_TRAP_GTIN14,
          operator_email: "compliance@ecoflow.com",
          confirmed_ce_doc_match: true,
        }),
      })
    );
    expect(giantPostRes.status).toBe(403);
    const giantBody = (await giantPostRes.json()) as Record<string, unknown>;
    expect(giantBody.error).toBe("NEGATIVE_ICP_EXCLUDED");

    // 7. Cross-tenant GTIN lookup returns 404
    const crossTenantRes = await postAttestAndExport(
      new Request("https://siteready.agiscorecard.com/api/dpp/attest-and-export", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "x-license-key": ACTIVE_SMB_LICENSE_KEY,
        },
        body: JSON.stringify({
          gtin: OTHER_TENANT_GTIN14,
          operator_email: "ce@rheinvolt-energy.de",
          confirmed_ce_doc_match: true,
        }),
      })
    );
    expect(crossTenantRes.status).toBe(404);
  });

  it("builds standalone zero-cookie storefront badge sanitizing dangerous href schemes", () => {
    const badge = buildZeroCookieDppStorefrontBadge({
      gtin14: BALCONY_5KWH_GTIN14,
      regulatoryArticle: "ART_77_PASSPORT",
      passportUrl: "javascript:alert(1)",
      verifiedDate: "2026-12-11T10:20:30Z",
    });
    expect(badge.label).toBe("EU Battery Art. 13/77 & BFSG Preflight Verified");
    expect(badge.embedHtml).not.toContain("javascript:");
    expect(badge.svg).toContain("2026-12-11");
  });

  it("serves HTTP 200 FROZEN_ARCHIVAL_READONLY (zero Set-Cookie, never 404) on /01/[gtin]/21/[serial] HTML & JSON-LD when an annual tenant subscription lapses, while removing active getecoback.com feed boost", async () => {
    // 1. HTML request to lapsed tenant's printed GS1 QR route -> HTTP 200 + FROZEN_ARCHIVAL_READONLY banner + zero cookies
    const htmlRes = await handleGs1PassportRequest(
      new Request(
        `https://dpp.nordrad-bikes.de/01/${OTHER_TENANT_GTIN14}/21/SN-CARTON-009?lang=de`,
        {
          headers: {
            Host: "dpp.nordrad-bikes.de",
            Accept: "text/html",
          },
        }
      ),
      {
        gtin: OTHER_TENANT_GTIN14,
        identifierType: "SERIAL",
        identifierValue: "SN-CARTON-009",
      }
    );
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("set-cookie")).toBeNull();
    expect(htmlRes.headers.get("x-dpp-grace-mode")).toBe("FROZEN_ARCHIVAL_READONLY");
    const htmlText = await htmlRes.text();
    expect(htmlText).toContain('data-dpp-grace-mode="FROZEN_ARCHIVAL_READONLY"');
    expect(htmlText).toContain(FROZEN_ARCHIVAL_MAINTENANCE_BANNER.de);

    // 2. JSON-LD content-negotiated request -> HTTP 200 + grace_mode === "FROZEN_ARCHIVAL_READONLY"
    const jsonLdRes = await handleGs1PassportRequest(
      new Request(
        `https://dpp.nordrad-bikes.de/01/${OTHER_TENANT_GTIN14}/21/SN-CARTON-009`,
        {
          headers: {
            Host: "dpp.nordrad-bikes.de",
            Accept: "application/ld+json",
          },
        }
      ),
      {
        gtin: OTHER_TENANT_GTIN14,
        identifierType: "SERIAL",
        identifierValue: "SN-CARTON-009",
      }
    );
    expect(jsonLdRes.status).toBe(200);
    expect(jsonLdRes.headers.get("set-cookie")).toBeNull();
    expect(jsonLdRes.headers.get("x-dpp-grace-mode")).toBe("FROZEN_ARCHIVAL_READONLY");
    const jsonLd = (await jsonLdRes.json()) as Record<string, unknown>;
    expect(jsonLd.grace_mode).toBe("FROZEN_ARCHIVAL_READONLY");
    expect(jsonLd.archival_maintenance_notice).toMatchObject({
      de: FROZEN_ARCHIVAL_MAINTENANCE_BANNER.de,
    });

    // 3. If an active PRO_1499 tenant lapses in KV_LICENSES, /api/public/verified-dpp-feed drops its active directory boost
    const activeHash = await sha256Hex(ACTIVE_SMB_LICENSE_KEY);
    const feedActiveRes = await getVerifiedDppFeed(
      new Request("https://siteready.agiscorecard.com/api/public/verified-dpp-feed")
    );
    const feedActiveJson = (await feedActiveRes.json()) as {
      items: Array<{ gtin14: string }>;
    };
    expect(feedActiveJson.items.map((i) => i.gtin14)).toContain(BALCONY_5KWH_GTIN14);

    // Flip active PRO_1499 license to expired in KV_LICENSES
    await env.KV_LICENSES.put(
      `license:${activeHash}`,
      JSON.stringify({
        tenant_id: "ten_rheinvolt_r6",
        license_key_hash: activeHash,
        tier: "PRO_1499",
        status: "expired",
        expires_at: "2026-05-01T00:00:00.000Z",
      })
    );

    const feedLapsedRes = await getVerifiedDppFeed(
      new Request("https://siteready.agiscorecard.com/api/public/verified-dpp-feed")
    );
    const feedLapsedJson = (await feedLapsedRes.json()) as {
      items: Array<{ gtin14: string }>;
    };
    expect(feedLapsedJson.items.map((i) => i.gtin14)).not.toContain(BALCONY_5KWH_GTIN14);

    // Yet its printed physical battery carton QR route STILL returns HTTP 200 in FROZEN_ARCHIVAL_READONLY!
    const cartonAfterLapseRes = await handleGs1PassportRequest(
      new Request(
        `https://dpp.rheinvolt-energy.de/01/${BALCONY_5KWH_GTIN14}/21/SN-BALKON-5120A`,
        {
          headers: { Host: "dpp.rheinvolt-energy.de" },
        }
      ),
      {
        gtin: BALCONY_5KWH_GTIN14,
        identifierType: "SERIAL",
        identifierValue: "SN-BALKON-5120A",
      }
    );
    expect(cartonAfterLapseRes.status).toBe(200);
    expect(cartonAfterLapseRes.headers.get("x-dpp-grace-mode")).toBe(
      "FROZEN_ARCHIVAL_READONLY"
    );
  });
});
