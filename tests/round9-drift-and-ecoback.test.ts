import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import * as React from "react";
import { auditWcagHtml } from "@siteready/core-audit";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import {
  CANONICAL_SITEREADY_WORKSPACE_ORIGIN,
  type ComplianceDriftRetentionAlert,
  type StorefrontLitigationAuditRow,
  computeEvidenceSha256Sync,
  evaluateStorefrontComplianceDrift,
  isNegativeIcpStorefrontDomain,
  isPaidAnnualRetentionCustomer,
  runPaidCustomerWeeklyDriftSweep,
} from "@/lib/gtm/compliance-drift-monitor";
import type * as VdeAndDppTrustFilterModule from "../bridges/round9-ecoback-trust/VdeAndDppTrustFilter";
import { SqliteD1Adapter } from "./helpers/dpp-sql-env";

type VdeTrustMod = typeof VdeAndDppTrustFilterModule;

interface Round9EcobackBridgeManifest {
  schema_version: string;
  generated_at: string;
  canonical_siteready_origin: string;
  canonical_siteready_eu_battery_url: string;
  default_german_household_tariff_eur_per_kwh: number;
  trust_filter_label: string;
  surfaces: Array<{
    id: string;
    upstream_path: string;
    mirror_path: string;
    mirror_mode: "full";
    sha256: string;
  }>;
}

const SITEREADY_ROOT = path.resolve(__dirname, "..");
const BRIDGE_DIR = path.join(SITEREADY_ROOT, "bridges/round9-ecoback-trust");
const BRIDGE_COMPONENT_PATH = path.join(BRIDGE_DIR, "VdeAndDppTrustFilter.tsx");
const BRIDGE_MANIFEST_PATH = path.join(BRIDGE_DIR, "manifest.json");
const SIBLING_AGI_SITE_ROOT = path.resolve(SITEREADY_ROOT, "../agi-site");
const UPSTREAM_ECOBACK_COMPONENT_PATH = path.join(
  SIBLING_AGI_SITE_ROOT,
  "sites/getecoback/components/VdeAndDppTrustFilter.tsx"
);
const HAS_MOUNTED_AGI_SITE = fs.existsSync(UPSTREAM_ECOBACK_COMPONENT_PATH);

function sha256FileUtf8(absPath: string): string {
  const content = fs.readFileSync(absPath, "utf8");
  return crypto.createHash("sha256").update(content, "utf8").digest("hex");
}

async function loadVdeAndDppTrustFilterModule(options?: {
  forceStandaloneFallback?: boolean;
}): Promise<{
  mod: VdeTrustMod;
  resolvedPath: string;
  source: "agi-site" | "bridge-mirror";
}> {
  if (!options?.forceStandaloneFallback && HAS_MOUNTED_AGI_SITE) {
    const mod = (await import(
      pathToFileURL(UPSTREAM_ECOBACK_COMPONENT_PATH).href
    )) as VdeTrustMod;
    return {
      mod,
      resolvedPath: UPSTREAM_ECOBACK_COMPONENT_PATH,
      source: "agi-site",
    };
  }
  const mod = (await import(pathToFileURL(BRIDGE_COMPONENT_PATH).href)) as VdeTrustMod;
  return {
    mod,
    resolvedPath: BRIDGE_COMPONENT_PATH,
    source: "bridge-mirror",
  };
}

function createRound9LitigationAndGtmDb(): SqliteD1Adapter {
  const sql0002 = fs.readFileSync(
    path.join(SITEREADY_ROOT, "migrations/0002_gtm_telemetry.sql"),
    "utf8"
  );
  const sql0007 = fs.readFileSync(
    path.join(SITEREADY_ROOT, "migrations/0007_round9_litigation_and_agent_feed.sql"),
    "utf8"
  );
  return new SqliteD1Adapter(`${sql0002}\n${sql0007}`);
}

function computeGs1Mod10(prefix13: string): string {
  let sum = 0;
  for (let i = 0; i < 13; i += 1) {
    sum += (prefix13.charCodeAt(i) - 48) * (i % 2 === 0 ? 3 : 1);
  }
  const check = (10 - (sum % 10)) % 10;
  return `${prefix13}${check}`;
}

const GTIN_ALPEN = computeGs1Mod10("0426011100001");
const GTIN_RHEIN = computeGs1Mod10("0426022200002");
const GTIN_HANSE = computeGs1Mod10("0426033300003");
const GTIN_GIANT = computeGs1Mod10("0426099900009");

describe("Round-9 Track R9-3: Paid SMB Compliance Drift Monitor & EcoBack VDE-4105 / EU-DPP Trust Filter", () => {
  it("enforces 100% pure-JS Cloudflare Workers runtime safety, zero Amazon links, and verbatim SHA-256 bridge parity", () => {
    expect(fs.existsSync(BRIDGE_MANIFEST_PATH)).toBe(true);
    expect(fs.existsSync(BRIDGE_COMPONENT_PATH)).toBe(true);

    const manifest = JSON.parse(
      fs.readFileSync(BRIDGE_MANIFEST_PATH, "utf8")
    ) as Round9EcobackBridgeManifest;
    expect(manifest.schema_version).toBe("round9-ecoback-trust.v1");
    expect(manifest.surfaces).toHaveLength(1);

    const mirrorSha = sha256FileUtf8(BRIDGE_COMPONENT_PATH);
    expect(mirrorSha).toBe(manifest.surfaces[0].sha256);

    if (HAS_MOUNTED_AGI_SITE) {
      const upstreamSha = sha256FileUtf8(UPSTREAM_ECOBACK_COMPONENT_PATH);
      expect(upstreamSha).toBe(mirrorSha);
      expect(fs.readFileSync(UPSTREAM_ECOBACK_COMPONENT_PATH, "utf8")).toBe(
        fs.readFileSync(BRIDGE_COMPONENT_PATH, "utf8")
      );
    }

    const driftMonitorSource = fs.readFileSync(
      path.join(SITEREADY_ROOT, "apps/web/src/lib/gtm/compliance-drift-monitor.ts"),
      "utf8"
    );
    const ecobackComponentSource = fs.readFileSync(BRIDGE_COMPONENT_PATH, "utf8");

    for (const [label, src] of [
      ["compliance-drift-monitor.ts", driftMonitorSource],
      ["VdeAndDppTrustFilter.tsx", ecobackComponentSource],
    ] as const) {
      expect(src, `${label} must have zero node:* imports`).not.toMatch(/from\s+["']node:/);
      expect(src, `${label} must have zero node:* requires`).not.toMatch(/require\(\s*["']node:/);
      expect(
        src,
        `${label} must have zero @siteready/core-audit barrel imports`
      ).not.toMatch(/@siteready\/core-audit/);
      expect(
        src,
        `${label} must have zero native/browser packages`
      ).not.toMatch(
        /(?:from|require\()\s*["'](?:@axe-core\/)?(?:playwright|puppeteer|sharp|canvas|node-canvas|pdfkit|archiver)["']/
      );
    }

    // EcoBack check_storage_veto.py invariant: zero Amazon affiliate domains or tag= anywhere in VdeAndDppTrustFilter.tsx
    expect(ecobackComponentSource).not.toMatch(/amazon\.de|amzn\.to|tag=/i);
    expect(ecobackComponentSource).not.toMatch(/amazon\./i);
    expect(ecobackComponentSource).toContain("https://siteready.agiscorecard.com/eu-battery");

    // Verify pure-JS synchronous SHA-256 matches Node crypto SHA-256 across UTF-8 German & CJK inputs
    for (const sample of [
      "",
      "alpenspeicher.de",
      "§ 14 BFSG / Anlage 3 · VDE-AR-N 4105 · 0,34 €/kWh",
      "思格 Sigenergy Negative ICP Test",
    ]) {
      const expectedHex = crypto.createHash("sha256").update(sample, "utf8").digest("hex");
      expect(computeEvidenceSha256Sync(sample)).toBe(expectedHex);
    }
  });

  it("evaluates SQLite 0007 + 0002 weekly compliance drift: NO_DRIFT silence, Shopify theme regression alert, IMPROVED_BASELINE ratchet, unpaid lead exclusion, and Negative ICP blocking", async () => {
    const db = createRound9LitigationAndGtmDb();
    const baselineIso = "2026-12-05T08:00:00.000Z";
    const rescanIso = "2026-12-12T08:00:00.000Z";

    // Paid tier helper validation
    expect(isPaidAnnualRetentionCustomer("PAID_ANNUAL")).toBe(true);
    expect(isPaidAnnualRetentionCustomer("SINGLE_499")).toBe(true);
    expect(isPaidAnnualRetentionCustomer("PRO_1499")).toBe(true);
    expect(isPaidAnnualRetentionCustomer("PAID_79")).toBe(false);
    expect(isPaidAnnualRetentionCustomer("LOCK_79")).toBe(false);
    expect(isPaidAnnualRetentionCustomer("WARM_VISITED")).toBe(false);
    expect(isPaidAnnualRetentionCustomer(null)).toBe(false);

    async function insertLead(params: {
      domain: string;
      brandName: string;
      status:
        | "NEW"
        | "READY"
        | "SENT"
        | "WARM_VISITED"
        | "SAMPLE_DOWNLOADED"
        | "PAID_79"
        | "PAID_ANNUAL";
      email?: string;
    }) {
      await db
        .prepare(
          `INSERT INTO gtm_leads (
             domain,
             brand_name,
             legal_entity,
             entity_region,
             sub_vertical,
             contact_email,
             flagship_sku,
             audit_live_verified,
             outreach_channel,
             outreach_status,
             created_at,
             updated_at
           ) VALUES (?, ?, ?, 'DE_EU', 'BALCONY_STORAGE', ?, ?, 1, 'EMAIL_AND_LINKEDIN', ?, ?, ?)`
        )
        .bind(
          params.domain,
          params.brandName,
          `${params.brandName} GmbH`,
          params.email ?? `compliance@${params.domain}`,
          `${params.brandName} 2560Wh`,
          params.status,
          baselineIso,
          baselineIso
        )
        .run();
    }

    async function insertBaselineAudit(row: StorefrontLitigationAuditRow) {
      await db
        .prepare(
          `INSERT INTO storefront_litigation_audits (
             domain,
             bfsg_sec14_annex3_missing_fields_json,
             untagged_pdf_urls_json,
             reflow_320px_overflow,
             cookie_modal_focus_trap,
             vde_4105_plug_play_risk_claims_json,
             evidence_sha256,
             audited_at
           ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .bind(
          row.domain,
          row.bfsg_sec14_annex3_missing_fields_json,
          row.untagged_pdf_urls_json,
          row.reflow_320px_overflow,
          row.cookie_modal_focus_trap,
          row.vde_4105_plug_play_risk_claims_json,
          row.evidence_sha256,
          row.audited_at
        )
        .run();
    }

    // 1. Paid annual customer #1: NO_DRIFT
    await insertLead({
      domain: "nordvolt-speicher.de",
      brandName: "NordVolt Speichertechnik",
      status: "PAID_ANNUAL",
    });
    const cleanShaNord = computeEvidenceSha256Sync("nordvolt-clean-v1");
    await insertBaselineAudit({
      domain: "nordvolt-speicher.de",
      bfsg_sec14_annex3_missing_fields_json: "[]",
      untagged_pdf_urls_json: "[]",
      reflow_320px_overflow: 0,
      cookie_modal_focus_trap: 0,
      vde_4105_plug_play_risk_claims_json: "[]",
      evidence_sha256: cleanShaNord,
      audited_at: baselineIso,
    });

    // 2. Paid annual customer #2: Shopify theme & app edit introduces untagged PDF + cookie modal focus trap + VDE 4105 >800W Plug & Play claim + BFSG clause + 320px overflow
    await insertLead({
      domain: "alpenspeicher.de",
      brandName: "AlpenSpeicher Manufaktur",
      status: "PAID_ANNUAL",
      email: "cto@alpenspeicher.de",
    });
    const cleanShaAlpen = computeEvidenceSha256Sync("alpenspeicher-clean-baseline");
    await insertBaselineAudit({
      domain: "alpenspeicher.de",
      bfsg_sec14_annex3_missing_fields_json: "[]",
      untagged_pdf_urls_json: "[]",
      reflow_320px_overflow: 0,
      cookie_modal_focus_trap: 0,
      vde_4105_plug_play_risk_claims_json: "[]",
      evidence_sha256: cleanShaAlpen,
      audited_at: baselineIso,
    });

    // 3. Paid annual customer #3: IMPROVED_BASELINE (fixes previously untagged PDF & missing §14 BFSG clause)
    await insertLead({
      domain: "rheinsolar-akku.de",
      brandName: "RheinSolar Akkutechnik",
      status: "PAID_ANNUAL",
    });
    await insertBaselineAudit({
      domain: "rheinsolar-akku.de",
      bfsg_sec14_annex3_missing_fields_json: JSON.stringify([
        "marktueberwachungsbehoerde_kontakt",
      ]),
      untagged_pdf_urls_json: JSON.stringify([
        "https://rheinsolar-akku.de/files/manual-2026-legacy.pdf",
      ]),
      reflow_320px_overflow: 1,
      cookie_modal_focus_trap: 0,
      vde_4105_plug_play_risk_claims_json: "[]",
      evidence_sha256: computeEvidenceSha256Sync("rheinsolar-initial-debt"),
      audited_at: baselineIso,
    });

    // 4. Unpaid warm lead & $79 pre-shipment lock lead: NEVER receive retention drift alerts even on regression
    await insertLead({
      domain: "unpaid-balkonbau.de",
      brandName: "BalkonBau Direkt",
      status: "WARM_VISITED",
    });
    await insertBaselineAudit({
      domain: "unpaid-balkonbau.de",
      bfsg_sec14_annex3_missing_fields_json: "[]",
      untagged_pdf_urls_json: "[]",
      reflow_320px_overflow: 0,
      cookie_modal_focus_trap: 0,
      vde_4105_plug_play_risk_claims_json: "[]",
      evidence_sha256: computeEvidenceSha256Sync("unpaid-baseline"),
      audited_at: baselineIso,
    });

    await insertLead({
      domain: "lock79-velorad.de",
      brandName: "VeloRad Manufaktur",
      status: "PAID_79",
    });
    await insertBaselineAudit({
      domain: "lock79-velorad.de",
      bfsg_sec14_annex3_missing_fields_json: "[]",
      untagged_pdf_urls_json: "[]",
      reflow_320px_overflow: 0,
      cookie_modal_focus_trap: 0,
      vde_4105_plug_play_risk_claims_json: "[]",
      evidence_sha256: computeEvidenceSha256Sync("lock79-baseline"),
      audited_at: baselineIso,
    });

    const dispatchedAlerts: ComplianceDriftRetentionAlert[] = [];
    const dispatchSpy = vi.fn(async (alert: ComplianceDriftRetentionAlert) => {
      dispatchedAlerts.push(alert);
    });

    const sweepResult = await runPaidCustomerWeeklyDriftSweep({
      db,
      nowIso: rescanIso,
      dispatchAlertFn: dispatchSpy,
      rescans: [
        // NO_DRIFT (matching SHA-256)
        {
          domain: "nordvolt-speicher.de",
          bfsg_sec14_annex3_missing_fields_json: "[]",
          untagged_pdf_urls_json: "[]",
          reflow_320px_overflow: 0,
          cookie_modal_focus_trap: 0,
          vde_4105_plug_play_risk_claims_json: "[]",
          evidence_sha256: cleanShaNord,
          audited_at: rescanIso,
        },
        // REGRESSION_DETECTED after Shopify theme + cookie app edit
        {
          domain: "alpenspeicher.de",
          bfsg_sec14_annex3_missing_fields: ["schlichtungsstelle_bfsg_link"],
          untagged_pdf_urls: [
            "https://alpenspeicher.de/cdn/shop/files/alpenvolt-5120-manual-v3.pdf",
          ],
          reflow_320px_overflow: 1,
          cookie_modal_focus_trap: 1,
          vde_4105_plug_play_risk_claims: [
            "2400W / 2000Wp Balkonkraftwerk Speicher 100% Plug & Play ohne Elektriker",
          ],
          evidence_sha256: computeEvidenceSha256Sync("alpenspeicher-regressed-theme-v3"),
          audited_at: rescanIso,
        },
        // IMPROVED_BASELINE (all baseline issues remediated)
        {
          domain: "rheinsolar-akku.de",
          bfsg_sec14_annex3_missing_fields_json: "[]",
          untagged_pdf_urls_json: "[]",
          reflow_320px_overflow: 0,
          cookie_modal_focus_trap: 0,
          vde_4105_plug_play_risk_claims_json: "[]",
          evidence_sha256: computeEvidenceSha256Sync("rheinsolar-all-fixed-v2"),
          audited_at: rescanIso,
        },
        // Unpaid lead with regression -> MUST NOT alert
        {
          domain: "unpaid-balkonbau.de",
          bfsg_sec14_annex3_missing_fields_json: "[]",
          untagged_pdf_urls_json: JSON.stringify([
            "https://unpaid-balkonbau.de/datasheet-untagged.pdf",
          ]),
          reflow_320px_overflow: 0,
          cookie_modal_focus_trap: 1,
          vde_4105_plug_play_risk_claims_json: "[]",
          evidence_sha256: computeEvidenceSha256Sync("unpaid-regressed"),
          audited_at: rescanIso,
        },
        // PAID_79 pre-shipment lock lead with regression -> MUST NOT fire annual retention alert
        {
          domain: "lock79-velorad.de",
          bfsg_sec14_annex3_missing_fields_json: "[]",
          untagged_pdf_urls_json: JSON.stringify([
            "https://lock79-velorad.de/ebike-battery-manual.pdf",
          ]),
          reflow_320px_overflow: 0,
          cookie_modal_focus_trap: 0,
          vde_4105_plug_play_risk_claims_json: "[]",
          evidence_sha256: computeEvidenceSha256Sync("lock79-regressed"),
          audited_at: rescanIso,
        },
        // Negative ICP enterprise giants -> unconditionally blocked
        {
          domain: "ecoflow.com",
          customerTier: "PAID_ANNUAL",
          snapshot: {
            domain: "ecoflow.com",
            cookie_modal_focus_trap: 1,
          },
        },
        {
          domain: "de.anker.com",
          customerTier: "PRO_1499",
          snapshot: {
            domain: "de.anker.com",
            cookie_modal_focus_trap: 1,
          },
        },
        {
          domain: "sigenergy.com",
          brandName: "Sigenergy 思格",
          customerTier: "PRO_1499",
          snapshot: {
            domain: "sigenergy.com",
            cookie_modal_focus_trap: 1,
          },
        },
      ],
    });

    // Only alpenspeicher.de (PAID_ANNUAL with regressions) triggers an alert!
    expect(sweepResult.alertsTriggeredCount).toBe(1);
    expect(dispatchSpy).toHaveBeenCalledTimes(1);
    expect(sweepResult.noDriftCount).toBe(1);
    expect(sweepResult.improvedBaselineCount).toBe(1);
    expect(sweepResult.skippedUnpaidDomains).toEqual([
      "unpaid-balkonbau.de",
      "lock79-velorad.de",
    ]);
    expect(sweepResult.blockedNegativeIcpDomains).toEqual([
      "ecoflow.com",
      "de.anker.com",
      "sigenergy.com",
    ]);

    // Verify exact regression codes & Vanta-style bilingual alert payload for alpenspeicher.de
    const alpenAlert = dispatchedAlerts[0];
    expect(alpenAlert.domain).toBe("alpenspeicher.de");
    expect(alpenAlert.recipientEmail).toBe("cto@alpenspeicher.de");
    expect(alpenAlert.customerTier).toBe("PAID_ANNUAL");
    expect(alpenAlert.severity).toBe("CRITICAL");
    expect(alpenAlert.regressionCodes).toEqual([
      "NEW_BFSG_SEC14_CLAUSE_REGRESSION",
      "NEW_UNTAGGED_PDF_UPLOADED",
      "NEW_COOKIE_MODAL_FOCUS_TRAP",
      "NEW_320PX_REFLOW_OVERFLOW",
      "NEW_VDE_4105_AD_CLAIM_RISK",
    ]);
    expect(alpenAlert.workspaceUrl).toBe(
      `${CANONICAL_SITEREADY_WORKSPACE_ORIGIN}/workspace?domain=alpenspeicher.de&tab=compliance-drift`
    );
    expect(alpenAlert.bilingualBodyText).toContain("alpenvolt-5120-manual-v3.pdf");
    expect(alpenAlert.bilingualBodyText).toContain("VDE-AR-N 4105");
    expect(alpenAlert.bilingualBodyText).toContain("35%");
    expect(alpenAlert.bilingualBodyText).toContain("35 %");

    // Verify clean baseline for alpenspeicher.de was NOT overwritten by the regressed snapshot
    const alpenDbRow = await db
      .prepare("SELECT evidence_sha256, cookie_modal_focus_trap FROM storefront_litigation_audits WHERE domain = ?")
      .bind("alpenspeicher.de")
      .first<{ evidence_sha256: string; cookie_modal_focus_trap: number }>();
    expect(alpenDbRow?.evidence_sha256).toBe(cleanShaAlpen);
    expect(alpenDbRow?.cookie_modal_focus_trap).toBe(0);

    // Verify IMPROVED_BASELINE ratcheted rheinsolar-akku.de forward in SQLite DB_EU
    const rheinDbRow = await db
      .prepare(
        `SELECT
           bfsg_sec14_annex3_missing_fields_json,
           untagged_pdf_urls_json,
           reflow_320px_overflow,
           evidence_sha256,
           audited_at
         FROM storefront_litigation_audits
         WHERE domain = ?`
      )
      .bind("rheinsolar-akku.de")
      .first<StorefrontLitigationAuditRow>();
    expect(rheinDbRow?.bfsg_sec14_annex3_missing_fields_json).toBe("[]");
    expect(rheinDbRow?.untagged_pdf_urls_json).toBe("[]");
    expect(rheinDbRow?.reflow_320px_overflow).toBe(0);
    expect(rheinDbRow?.evidence_sha256).toBe(
      computeEvidenceSha256Sync("rheinsolar-all-fixed-v2")
    );
    expect(rheinDbRow?.audited_at).toBe(rescanIso);

    // Direct Negative ICP unit checks across full denylist sample
    for (const giant of [
      "ecoflow.com",
      "anker.com",
      "ankersolix.com",
      "sigenergy.com",
      "jackery.com",
      "bluettipower.com",
      "bluettipower.eu",
      "zendure.com",
      "byd.com",
      "huawei.com",
      "sungrowpower.com",
      "sunsharetek.com",
      "growatt.com",
      "goodwe.com",
      "deyeinverter.com",
      "catl.com",
      "sonnen.de",
      "senec.com",
      "tesla.com",
      "bosch-ebike.com",
      "shimano.com",
      "giant-bicycles.com",
      "specialized.com",
    ]) {
      expect(isNegativeIcpStorefrontDomain(giant), `${giant} must be excluded`).toBe(true);
      const blockedEval = evaluateStorefrontComplianceDrift({
        domain: giant,
        customerTier: "PRO_1499",
        baseline: { cookie_modal_focus_trap: 0 },
        current: { cookie_modal_focus_trap: 1 },
      });
      expect(blockedEval.status).toBe("BLOCKED_NEGATIVE_ICP");
      expect(blockedEval.shouldSendRetentionAlert).toBe(false);
    }
  });

  for (const mode of ["auto-mounted-or-fallback", "standalone-ci-fallback"] as const) {
    const forceStandaloneFallback = mode === "standalone-ci-fallback";

    it(`computes exact 0,34 €/kWh payback math, preserves 100% formula sort neutrality, filters Negative ICP & Amazon links, and passes WCAG 2.2 AA audit [${mode}]`, async () => {
      const loaded = await loadVdeAndDppTrustFilterModule({ forceStandaloneFallback });
      if (forceStandaloneFallback) {
        expect(loaded.source).toBe("bridge-mirror");
      } else if (HAS_MOUNTED_AGI_SITE) {
        expect(loaded.source).toBe("agi-site");
      }

      const {
        VDE_DPP_TRUST_FILTER_LABEL,
        VdeAndDppTrustFilter,
        computeObjectiveBalconyPayback,
        filterAndSortBalconyStorageEntries,
        resolveVerifiedGs1DppUrl,
        verifyBalconySortNeutrality,
      } = loaded.mod;

      expect(VDE_DPP_TRUST_FILTER_LABEL).toBe(
        "Nur VDE-4105 & EU-Batteriepass 2027 verifizierte Datenblätter"
      );

      // 1. Exact 0,34 €/kWh German household electricity payback & EUR/kWh math
      const payback = computeObjectiveBalconyPayback({
        price_eur: 960,
        capacity_kwh: 2.56,
        annual_full_cycles: 220,
        round_trip_efficiency: 0.9,
      });
      expect(payback.household_tariff_eur_per_kwh).toBe(0.34);
      expect(payback.eur_per_kwh).toBe(375);
      expect(payback.annual_usable_kwh).toBe(506.88);
      expect(payback.annual_savings_eur).toBe(172.34);
      expect(payback.payback_years).toBe(5.57);

      // Reject affiliate/marketplace query links or non-GS1 URLs
      expect(
        resolveVerifiedGs1DppUrl(
          `https://www.amazon.de/dp/B00123?tag=getecoback-21`,
          GTIN_ALPEN
        )
      ).toBeNull();
      expect(resolveVerifiedGs1DppUrl("https://amzn.to/3xyz", GTIN_ALPEN)).toBeNull();
      expect(
        resolveVerifiedGs1DppUrl(
          `http://siteready.agiscorecard.com/01/${GTIN_ALPEN}`,
          GTIN_ALPEN
        )
      ).toBeNull();
      expect(
        resolveVerifiedGs1DppUrl(
          `https://siteready.agiscorecard.com/01/${GTIN_ALPEN}`,
          GTIN_ALPEN
        )
      ).toBe(`https://siteready.agiscorecard.com/01/${GTIN_ALPEN}`);

      // 2. Dataset mixing unverified cheaper SMB, verified $1,499 Pro SMBs, partially verified SMB, and Negative ICP giants
      const sampleEntries: VdeAndDppTrustFilterModule.BalconyStorageEntryInput[] = [
        // Pricier verified $1,499 Pro SMB (960 EUR / 2.56 kWh -> payback 5.57 yrs)
        {
          id: "alpen-2560-verified",
          brand_name: "AlpenSpeicher Manufaktur",
          model_name: "AlpenVolt 2.56",
          domain: "alpenspeicher.de",
          price_eur: 960,
          capacity_kwh: 2.56,
          annual_full_cycles: 220,
          round_trip_efficiency: 0.9,
          vde_4105_2026_03_verified: true,
          eu_dpp_2027_verified: true,
          gtin14: GTIN_ALPEN,
          dpp_url: `https://siteready.agiscorecard.com/01/${GTIN_ALPEN}`,
        },
        // Cheaper UNVERIFIED SMB (749 EUR / 2.56 kWh -> payback 4.35 yrs) -> MUST outrank verified SMBs when toggle is OFF!
        {
          id: "nordspeicher-2560-unverified",
          brand_name: "NordSpeicher Direkt",
          model_name: "NordPack 2.56",
          domain: "nordspeicher-direkt.de",
          price_eur: 749,
          capacity_kwh: 2.56,
          annual_full_cycles: 220,
          round_trip_efficiency: 0.9,
          vde_4105_2026_03_verified: false,
          eu_dpp_2027_verified: false,
          gtin14: null,
          dpp_url: null,
        },
        // Mid-priced verified $1,499 Pro SMB (860 EUR / 2.56 kWh -> payback 4.99 yrs)
        {
          id: "rheinsolar-2560-verified",
          brand_name: "RheinSolar Akkutechnik",
          model_name: "RheinBox 2.56",
          domain: "rheinsolar-akku.de",
          price_eur: 860,
          capacity_kwh: 2.56,
          annual_full_cycles: 220,
          round_trip_efficiency: 0.9,
          vde_4105_2026_03_verified: true,
          eu_dpp_2027_verified: true,
          gtin14: GTIN_RHEIN,
          dpp_url: `https://siteready.agiscorecard.com/01/${GTIN_RHEIN}/21/RS-2027-01`,
        },
        // Tie-breaker verified SMB (also 960 EUR / 2.56 kWh -> payback 5.57 yrs, brand "HanseVolt" sorts after "AlpenSpeicher")
        {
          id: "hansevolt-2560-verified",
          brand_name: "HanseVolt Speicherbau",
          model_name: "HanseCube 2.56",
          domain: "hansevolt.de",
          price_eur: 960,
          capacity_kwh: 2.56,
          annual_full_cycles: 220,
          round_trip_efficiency: 0.9,
          vde_4105_2026_03_verified: true,
          eu_dpp_2027_verified: true,
          gtin14: GTIN_HANSE,
          dpp_url: `https://id.hansevolt.de/01/${GTIN_HANSE}`,
        },
        // Partially verified SMB (has VDE-4105 only, missing EU-DPP 2027 -> excluded when onlyVerified === true)
        {
          id: "spreewerk-2560-partial",
          brand_name: "SpreeWerk Energie",
          model_name: "Spree800",
          domain: "spreewerk-energie.de",
          price_eur: 810,
          capacity_kwh: 2.56,
          annual_full_cycles: 220,
          round_trip_efficiency: 0.9,
          vde_4105_2026_03_verified: true,
          eu_dpp_2027_verified: false,
          gtin14: null,
          dpp_url: null,
        },
        // Poisoned Negative ICP Enterprise Giants (even with ultra-low price & verified flags -> ALWAYS excluded)
        {
          id: "giant-ecoflow",
          brand_name: "EcoFlow",
          model_name: "STREAM Ultra",
          domain: "ecoflow.com",
          price_eur: 499,
          capacity_kwh: 2.56,
          vde_4105_2026_03_verified: true,
          eu_dpp_2027_verified: true,
          gtin14: GTIN_GIANT,
          dpp_url: `https://siteready.agiscorecard.com/01/${GTIN_GIANT}`,
        },
        {
          id: "giant-anker",
          brand_name: "Anker SOLIX",
          model_name: "Solarbank 2 Pro",
          domain: "ankersolix.com",
          price_eur: 520,
          capacity_kwh: 2.56,
          vde_4105_2026_03_verified: true,
          eu_dpp_2027_verified: true,
          gtin14: GTIN_GIANT,
          dpp_url: `https://siteready.agiscorecard.com/01/${GTIN_GIANT}`,
        },
        {
          id: "giant-sigenergy",
          brand_name: "Sigenergy 思格",
          model_name: "SigenStor",
          domain: "sigenergy.com",
          price_eur: 530,
          capacity_kwh: 2.56,
          vde_4105_2026_03_verified: true,
          eu_dpp_2027_verified: true,
          gtin14: GTIN_GIANT,
          dpp_url: `https://siteready.agiscorecard.com/01/${GTIN_GIANT}`,
        },
        {
          id: "giant-sunsharetek",
          brand_name: "Sunsharetek",
          model_name: "Ray Balcony",
          domain: "sunsharetek.com",
          price_eur: 540,
          capacity_kwh: 2.56,
          vde_4105_2026_03_verified: true,
          eu_dpp_2027_verified: true,
          gtin14: GTIN_GIANT,
          dpp_url: `https://siteready.agiscorecard.com/01/${GTIN_GIANT}`,
        },
      ];

      // Toggle OFF: unverified cheaper SMB (#1 NordSpeicher 4.35 yrs) & partial (#2 SpreeWerk 4.70 yrs) outrank verified SMBs!
      const allSmbSorted = filterAndSortBalconyStorageEntries(sampleEntries, {
        onlyVerified: false,
      });
      expect(allSmbSorted.map((e) => e.id)).toEqual([
        "nordspeicher-2560-unverified",
        "spreewerk-2560-partial",
        "rheinsolar-2560-verified",
        "alpen-2560-verified",
        "hansevolt-2560-verified",
      ]);

      const neutralityProof = verifyBalconySortNeutrality(sampleEntries);
      expect(neutralityProof.orderPreserved).toBe(true);

      // Toggle ON: strictly VDE-4105 + EU-DPP 2027 verified SMBs sorted purely by formula
      const verifiedOnlySorted = filterAndSortBalconyStorageEntries(sampleEntries, {
        onlyVerified: true,
      });
      expect(verifiedOnlySorted.map((e) => e.id)).toEqual([
        "rheinsolar-2560-verified",
        "alpen-2560-verified",
        "hansevolt-2560-verified",
      ]);

      // 3. Automated WCAG 2.2 AA DOM check via auditWcagHtml(renderToStaticMarkup(...))
      for (const toggleState of [false, true] as const) {
        const htmlDoc = `<!DOCTYPE html>${renderToStaticMarkup(
          React.createElement(
            "html",
            { lang: "de" },
            React.createElement(
              "head",
              null,
              React.createElement("meta", { charSet: "utf-8" }),
              React.createElement(
                "title",
                null,
                "EcoBack Balkonkraftwerk-Speicher VDE-4105 & EU-Batteriepass Rechner"
              )
            ),
            React.createElement(
              "body",
              null,
              React.createElement(
                "main",
                null,
                React.createElement(VdeAndDppTrustFilter, {
                  entries: sampleEntries,
                  onlyVerified: toggleState,
                })
              )
            )
          )
        )}`;

        const wcagReport = auditWcagHtml(htmlDoc);
        expect(wcagReport.issueCounts.errors).toBe(0);
        expect(wcagReport.issueCounts.warnings).toBe(0);
        expect(wcagReport.passedChecks).toBe(wcagReport.totalChecks);

        // Verify semantic controls, 0,34 €/kWh disclosure, ~35% disclaimer, SiteReady B2B2C onboarding link, 0 Amazon links & 0 Negative ICP giants
        expect(htmlDoc).toContain(
          "Nur VDE-4105 &amp; EU-Batteriepass 2027 verifizierte Datenblätter"
        );
        expect(htmlDoc).toContain('<table aria-label="Objektiver Balkonkraftwerk-Speicher');
        expect(htmlDoc).toContain('<th scope="col"');
        expect(htmlDoc).toContain('type="checkbox"');
        expect(htmlDoc).toContain("0,34 €/kWh");
        expect(htmlDoc).toContain("~35 %");
        expect(htmlDoc).toContain("https://siteready.agiscorecard.com/eu-battery");
        expect(htmlDoc).not.toMatch(/amazon\.de|amzn\.to|tag=/i);
        expect(htmlDoc).not.toContain("思格");
        expect(htmlDoc).not.toMatch(
          /\b(?:ecoflow|anker|ankersolix|sigenergy|jackery|bluetti|bluettipower|zendure|byd|huawei|sungrow|sunsharetek|tesla)\b/i
        );

        if (toggleState) {
          expect(htmlDoc).not.toContain("NordSpeicher Direkt");
          expect(htmlDoc).not.toContain("SpreeWerk Energie");
          expect(htmlDoc).toContain("RheinSolar Akkutechnik");
          expect(htmlDoc).toContain("AlpenSpeicher Manufaktur");
        } else {
          expect(htmlDoc).toContain("NordSpeicher Direkt");
          expect(htmlDoc).toContain("RheinSolar Akkutechnik");
        }
      }
    });
  }
});
