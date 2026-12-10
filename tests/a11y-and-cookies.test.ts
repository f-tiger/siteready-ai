import React from "react";
import { auditWcagHtml } from "@siteready/core-audit";
import axe from "axe-core";
import { JSDOM } from "jsdom";
import { NextRequest } from "next/server";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import DppCookieFreeRootLayout from "@/app/(dpp)/layout";
import { handleGs1PassportRequest } from "@/app/(dpp)/_lib/dpp-view";
import { extractBatteryPassportFromPdf } from "@/app/(marketing)/workspace/pdf-compiler";
import type { DppCloudflareEnv } from "@/lib/dpp/runtime";
import type { BatteryPassportPayload } from "@/lib/dpp/schema";
import { middleware } from "@/middleware";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

// Valid GS1 Mod-10 GTIN-14 identifiers:
// 0629104150021 -> check digit 3 => 06291041500213
// 0003600029145 -> check digit 2 => 00036000291452
const GTIN_BRAND_A = "06291041500213";
const GTIN_BRAND_B = "00036000291452";

function buildPublishedSamplePassport(gtin14: string, tenantId: string): BatteryPassportPayload {
  const confirmedPublic = <T,>(value: T) => ({
    value,
    visibility_tier: "PUBLIC" as const,
    confidence_score: 0.99,
    missing_reason: null,
    operator_confirmed: true,
  });

  return {
    schema_version: "eu-2023-1542-v1",
    model_id: `mdl_${tenantId}`,
    tenant_id: tenantId,
    gtin14,
    regulatory_mode: "ITEM_DPP",
    battery_category: "INDUSTRIAL_OVER_2KWH",
    status: "PUBLISHED",
    brand_name: "AlpenSpeicher Manufaktur",
    model_name: "AlpenVolt 5.12 kWh LiFePO4",
    eu_operator_name: "AlpenSpeicher Manufaktur GmbH",
    eu_operator_address: "Landsberger Str. 110, 80339 München, Deutschland",
    eu_operator_impressum_url: "https://alpenspeicher.example.de/impressum",
    de_store_utm_url: "https://alpenspeicher.example.de/products/alpenvolt-5120?utm_source=ecoback",
    operator_confirmed: true,
    economic_operator_tos_accepted: true,
    public_fields: {
      manufacturer_identification: confirmedPublic(
        "AlpenSpeicher Manufaktur GmbH, München (WEEE DE-44112233)"
      ),
      manufacturing_place_and_date: confirmedPublic("Augsburg Assembly Plant · 2026-11"),
      battery_mass_kg: confirmedPublic(46.5),
      rated_capacity_ah: confirmedPublic(100),
      energy_capacity_kwh: confirmedPublic(5.12),
      nominal_voltage_v: confirmedPublic(51.2),
      chemistry: confirmedPublic("LiFePO4 (LFP)"),
      hazardous_substances: confirmedPublic("Hg < 0.0005%, Cd < 0.002%, Pb < 0.004% (Compliant)"),
      extinguishing_agent: confirmedPublic("Water mist, Class D dry powder, or CO2 cooling"),
      critical_raw_materials: confirmedPublic("Lithium (Li > 0.1% w/w), Natural Graphite (> 0.1% w/w)"),
      separate_collection_and_return_info: confirmedPublic(
        "Free municipal collection via Stiftung GRS Batterien / Händler-Rücknahme gemäß BattG."
      ),
      warranty_and_compatibility_summary: confirmedPublic({
        warranty_url: "https://alpenspeicher.example.de/garantie",
        compatible_inverters_or_chargers: "48V CAN/RS485 (Victron, Hoymiles MS, Deye 48V)",
        expected_lifetime_years: 12,
      }),
      eu_declaration_of_conformity_url: confirmedPublic(
        "https://alpenspeicher.example.de/ce-doc-alpenvolt-5120.pdf"
      ),
      carbon_footprint_kg_co2e_per_kwh: confirmedPublic(61.4),
      carbon_footprint_performance_class: confirmedPublic("Class B (ISO 14067 Verified)"),
      recycled_content_shares_pct: confirmedPublic({
        cobalt_pct: 0,
        lead_pct: 0,
        lithium_pct: 6.5,
        nickel_pct: 0,
      }),
      expected_cycle_life: confirmedPublic({
        cycles: 6000,
        reference_test: "IEC 62619 @ 25°C, 0.5C/0.5C, 80% DoD",
        capacity_retention_pct: 80,
      }),
    },
    legitimate_interest_fields: {
      detailed_composition_bom: {
        value: "Cathode: LiFePO4; Anode: Graphite; Electrolyte: LiPF6 carbonate.",
        visibility_tier: "LEGITIMATE_INTEREST",
        confidence_score: 1,
        missing_reason: null,
        operator_confirmed: true,
        external_vault_url: null,
      },
      disassembly_and_part_numbers: {
        value: {
          part_catalog_summary: "BMS-48V-100A-V2, 16x Prismatic LFP-100Ah-3.2V",
          tool_sequence: "1. Isolate main DC breaker -> 2. Torx T20 lid screws -> 3. Unplug BMS harness",
          diagram_svg_or_ref: "DIAG-ALPENVOLT-5120-REV2",
        },
        visibility_tier: "LEGITIMATE_INTEREST",
        confidence_score: 1,
        missing_reason: null,
        operator_confirmed: true,
        external_vault_url: null,
      },
      safety_measures_for_disassembly: {
        value: "1000V VDE insulated tools, HV Class 0 gloves, discharge below 30% SoC.",
        visibility_tier: "LEGITIMATE_INTEREST",
        confidence_score: 1,
        missing_reason: null,
        operator_confirmed: true,
        external_vault_url: null,
      },
    },
    authority_fields: {
      test_reports_compliance_proof: {
        value: "TÜV Süd UN38.3 Report #TS-2026-88412 & IEC 62619 Cert #DE-62619-991",
        visibility_tier: "AUTHORITY",
        confidence_score: 1,
        missing_reason: null,
        operator_confirmed: true,
        external_vault_url: null,
      },
    },
  };
}

async function runAxeWcag22AaInJsdom(html: string) {
  const dom = new JSDOM(html, {
    pretendToBeVisual: true,
    runScripts: "outside-only",
    url: "https://id.alpenspeicher.de/01/06291041500213/21/SN-2027-001",
  });
  try {
    // Evaluate axe-core directly inside the JSDOM window context so all DOM instanceof checks work
    dom.window.eval(axe.source);
    const axeInWindow = (
      dom.window as unknown as {
        axe: {
          run: (
            ctx: Document,
            opts: Record<string, unknown>
          ) => Promise<{ violations: Array<{ id: string; help: string; nodes: unknown[] }> }>;
        };
      }
    ).axe;
    const results = await axeInWindow.run(dom.window.document, {
      runOnly: {
        type: "tag",
        values: ["wcag2a", "wcag2aa", "wcag21aa", "wcag22aa"],
      },
      rules: {
        // JSDOM does not implement Canvas 2D pixel rendering for computed background gradients
        "color-contrast": { enabled: false },
      },
    });
    return results.violations;
  } finally {
    dom.window.close();
  }
}

describe("Gate 7: GDPR Zero-Cookie & Native WCAG 2.2 AA Zero-Violation Gate", () => {
  let env: DppCloudflareEnv;

  beforeEach(async () => {
    env = installSqlBackedDppTestEnv();
    const now = "2026-12-10T12:00:00.000Z";

    await env.DB_EU.prepare(
      `INSERT INTO dpp_tenants (tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        "tnt_brand_a",
        "hash_brand_a_0001",
        "PRO_1499",
        "id.alpenspeicher.de",
        "AlpenSpeicher Manufaktur GmbH",
        "https://alpenspeicher.example.de/impressum",
        0,
        now
      )
      .run();

    await env.DB_EU.prepare(
      `INSERT INTO dpp_tenants (tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        "tnt_brand_b",
        "hash_brand_b_0002",
        "LOCK_79",
        "id.nordrad.de",
        "NordRad E-Mobility GmbH",
        "https://nordrad.example.de/impressum",
        0,
        now
      )
      .run();

    const passportA = buildPublishedSamplePassport(GTIN_BRAND_A, "tnt_brand_a");
    await env.DB_EU.prepare(
      `INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, restricted_json, authority_json, manual_wcag_html, operator_confirmed, status, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        passportA.model_id,
        passportA.tenant_id,
        GTIN_BRAND_A,
        "ITEM_DPP",
        JSON.stringify(passportA),
        JSON.stringify(passportA.legitimate_interest_fields),
        JSON.stringify(passportA.authority_fields),
        null,
        1,
        "PUBLISHED",
        now
      )
      .run();

    const passportB = {
      ...buildPublishedSamplePassport(GTIN_BRAND_B, "tnt_brand_b"),
      status: "LOCKED_PRE_SHIPMENT" as const,
      operator_confirmed: false,
    };
    await env.DB_EU.prepare(
      `INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, restricted_json, authority_json, manual_wcag_html, operator_confirmed, status, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        "mdl_tnt_brand_b",
        "tnt_brand_b",
        GTIN_BRAND_B,
        "ITEM_DPP",
        JSON.stringify(passportB),
        JSON.stringify(passportB.legitimate_interest_fields),
        JSON.stringify(passportB.authority_fields),
        null,
        0,
        "LOCKED_PRE_SHIPMENT",
        now
      )
      .run();
  });

  afterEach(() => {
    clearDppTestEnv();
  });

  it("renders (dpp)/layout.tsx and GS1 DPP views in EN, DE, FR, NL with zero cookies, zero tracking scripts, zero Google Fonts, and 0 WCAG 2.2 AA violations", async () => {
    const shellHtml = renderToStaticMarkup(
      React.createElement(
        DppCookieFreeRootLayout,
        null,
        React.createElement("main", null, React.createElement("h1", null, "DPP Shell"))
      )
    );
    expect(shellHtml).not.toContain("googletagmanager");
    expect(shellHtml).not.toContain("gtag(");
    expect(shellHtml).not.toContain("fonts.googleapis.com");
    expect(shellHtml).not.toContain("fonts.gstatic.com");

    for (const lang of ["EN", "DE", "FR", "NL"] as const) {
      const res = await handleGs1PassportRequest(
        new Request(
          `https://id.alpenspeicher.de/01/${GTIN_BRAND_A}/21/SN-2027_DE.01?lang=${lang}`,
          {
            headers: {
              Host: "id.alpenspeicher.de",
              Accept: "text/html",
            },
          }
        ),
        {
          gtin: GTIN_BRAND_A,
          identifierType: "SERIAL",
          identifierValue: "SN-2027_DE.01",
        },
        env
      );

      expect(res.status).toBe(200);
      expect(res.headers.get("set-cookie")).toBeNull();
      expect(res.headers.get("content-security-policy")).toContain("connect-src 'self'");

      const html = await res.text();
      expect(html).not.toContain("googletagmanager");
      expect(html).not.toContain("google-analytics");
      expect(html).not.toContain("fleet-ga4-loader");
      expect(html).not.toContain("fonts.googleapis.com");
      expect(html).not.toContain("fonts.gstatic.com");
      expect(html).not.toContain("TÜV Süd UN38.3 Report"); // AUTHORITY tier strictly hidden

      const coreAudit = auditWcagHtml(html);
      expect(coreAudit.issueCounts.errors).toBe(0);
      expect(coreAudit.passedChecks).toBe(coreAudit.totalChecks);

      const axeViolations = await runAxeWcag22AaInJsdom(html);
      expect(axeViolations).toEqual([]);
    }

    // Also verify LOCKED_PRE_SHIPMENT trilingual view passes WCAG 2.2 AA & zero-cookie rules
    const preShipmentRes = await handleGs1PassportRequest(
      new Request(`https://id.nordrad.de/01/${GTIN_BRAND_B}/21/OCEAN-LOT-01`, {
        headers: { Host: "id.nordrad.de", Accept: "text/html" },
      }),
      {
        gtin: GTIN_BRAND_B,
        identifierType: "SERIAL",
        identifierValue: "OCEAN-LOT-01",
      },
      env
    );
    expect(preShipmentRes.status).toBe(200);
    expect(preShipmentRes.headers.get("set-cookie")).toBeNull();
    const preHtml = await preShipmentRes.text();
    expect(auditWcagHtml(preHtml).issueCounts.errors).toBe(0);
    expect(await runAxeWcag22AaInJsdom(preHtml)).toEqual([]);
  });

  it("compiles PDF battery manuals into WCAG 2.2 AA HTML5 with 0 axe-core violations, bilingual Barrierefreiheitserklärung, and zero cookies/trackers", async () => {
    const rawPdfText = `%PDF-1.4
1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj
2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj
3 0 obj << /Type /Page /Parent 2 0 R /Contents 4 0 R >> endobj
4 0 obj << /Length 168 >> stream
BT
(AlpenVolt 5.12 kWh LiFePO4 Home Storage Manual) Tj
(Nominal Voltage: 51.2 V) Tj
(Rated Capacity: 100 Ah) Tj
(Energy Capacity: 5.12 kWh) Tj
(Chemistry: LiFePO4) Tj
ET
endstream endobj
%%EOF`;

    const compiled = await extractBatteryPassportFromPdf({
      pdfBytes: new TextEncoder().encode(rawPdfText),
      tenantId: "tnt_brand_a",
      gtin: GTIN_BRAND_A,
      brandName: "AlpenSpeicher Manufaktur",
      modelName: "AlpenVolt 5.12 kWh",
      regulatoryMode: "ITEM_DPP",
      batteryCategory: "INDUSTRIAL_OVER_2KWH",
      euOperatorName: "AlpenSpeicher Manufaktur GmbH",
      euOperatorAddress: "Landsberger Str. 110, 80339 München",
      euOperatorImpressumUrl: "https://alpenspeicher.example.de/impressum",
      offlineMode: true,
      env,
    });

    // Strict truthfulness invariant: lab metrics missing from PDF must remain null
    expect(compiled.passportDraft.public_fields.carbon_footprint_kg_co2e_per_kwh.value).toBeNull();
    expect(
      compiled.passportDraft.public_fields.carbon_footprint_kg_co2e_per_kwh.missing_reason
    ).toBeTruthy();

    const manualHtml = compiled.manualWcagHtml;
    expect(manualHtml).toContain("Barrierefreiheitserklärung");
    expect(manualHtml).not.toContain("googletagmanager");
    expect(manualHtml).not.toContain("fonts.googleapis.com");

    const coreWcag = auditWcagHtml(manualHtml);
    expect(coreWcag.issueCounts.errors).toBe(0);
    expect(coreWcag.passedChecks).toBe(coreWcag.totalChecks);

    const axeViolations = await runAxeWcag22AaInJsdom(manualHtml);
    expect(axeViolations).toEqual([]);
  });

  it("enforces Edge middleware BYOC CNAME isolation, JSON-LD content negotiation rewrite, and strict CSP + zero Set-Cookie headers", async () => {
    // 1. Valid tenant BYOC host on its own GTIN passes with strict CSP & zero Set-Cookie
    const okReq = new NextRequest(
      `https://id.alpenspeicher.de/01/${GTIN_BRAND_A}/21/SN-2027-01`,
      {
        headers: { host: "id.alpenspeicher.de", accept: "text/html" },
      }
    );
    const okRes = await middleware(okReq);
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("set-cookie")).toBeNull();
    expect(okRes.headers.get("content-security-policy")).toContain("connect-src 'self'");

    // 2. Cross-tenant GTIN probing on id.alpenspeicher.de for Brand B's GTIN returns 404
    const crossProbeReq = new NextRequest(
      `https://id.alpenspeicher.de/01/${GTIN_BRAND_B}/21/OCEAN-LOT-01`,
      {
        headers: { host: "id.alpenspeicher.de", accept: "text/html" },
      }
    );
    const crossProbeRes = await middleware(crossProbeReq);
    expect(crossProbeRes.status).toBe(404);
    expect(crossProbeRes.headers.get("set-cookie")).toBeNull();

    // 3. Probing marketing root on customer BYOC CNAME returns 404
    const marketingOnByocReq = new NextRequest("https://id.alpenspeicher.de/pricing", {
      headers: { host: "id.alpenspeicher.de" },
    });
    const marketingOnByocRes = await middleware(marketingOnByocReq);
    expect(marketingOnByocRes.status).toBe(404);

    // 4. Accept: application/ld+json triggers transparent JSON-LD rewrite with CSP & zero Set-Cookie
    const jsonLdReq = new NextRequest(
      `https://id.alpenspeicher.de/01/${GTIN_BRAND_A}/21/SN-2027-01`,
      {
        headers: {
          host: "id.alpenspeicher.de",
          accept: "application/ld+json",
        },
      }
    );
    const jsonLdRes = await middleware(jsonLdReq);
    expect(jsonLdRes.status).toBe(200);
    expect(jsonLdRes.headers.get("set-cookie")).toBeNull();
    expect(jsonLdRes.headers.get("x-middleware-rewrite")).toContain(
      `/01/${GTIN_BRAND_A}/jsonld`
    );
  });
});
