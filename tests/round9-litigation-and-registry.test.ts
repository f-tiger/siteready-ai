import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { computeGs1Mod10CheckDigit } from "@/lib/dpp/gs1";
import {
  AI_EXTRACTED_DRAFT_WATERMARK,
  AntiDelveEvidentiaryError,
  BYOC_STATUTORY_CUSTODIAN_DISCLAIMER,
  EC_NOV2026_DPP_REGISTRY_SPEC_VERSION,
  EU_DPP_REGISTRY_PRECHECK_FILENAME,
  Nov2026RegistryNegativeIcpError,
  buildNov2026RegistryPrecheck,
  checkNov2026RegistryNegativeIcp,
  getDppRegistryReadiness,
  serializeNov2026RegistryPrecheckJson,
  transitionDraftToOperatorAttestedPrecheck,
  upsertDppRegistryReadiness,
  validateEuEoriNumber,
  verifyRegistryAuditHashChain,
} from "@/lib/dpp/nov2026-registry-pack";
import { sha256Hex } from "@/lib/dpp/runtime";
import {
  BFSG_SEC14_ANNEX3_MANDATORY_CLAUSES,
  check320pxReflowAndCookieModal,
  checkBfsgSec14Annex3Statement,
  checkUntaggedProductPdfs,
  checkVde4105BalconyStorageAdClaims,
  inspectPdfBufferForPdfUaMarkers,
  runGermanLitigationAudit,
} from "../tools/siteready-lead-radar/german-litigation-checks.mjs";
import { SqliteD1Adapter, clearDppTestEnv } from "./helpers/dpp-sql-env";

function makeValidGtin14(prefix13: string): string {
  return `${prefix13}${computeGs1Mod10CheckDigit(prefix13)}`;
}

const SMB_BALCONY_GTIN14 = makeValidGtin14("0401234551200");
const SMB_EBIKE_GTIN14 = makeValidGtin14("0426000007200");
const SMB_PORTABLE_GTIN14 = makeValidGtin14("0405555510240");

describe("Round 9 Stage 1 — German §3a UWG & BFSG Litigation Pre-Checks & Nov-2026 EC DPP Registry Readiness", () => {
  afterEach(() => {
    clearDppTestEnv();
    vi.restoreAllMocks();
  });

  it("enforces 100% Pure-JS Cloudflare Workers Edge bundle safety on nov2026-registry-pack.ts (zero node:*, playwright, sharp, canvas, or @siteready/core-audit imports)", () => {
    const absPath = path.resolve(
      __dirname,
      "../apps/web/src/lib/dpp/nov2026-registry-pack.ts"
    );
    const src = fs.readFileSync(absPath, "utf8");

    expect(src).not.toMatch(/from\s+["']node:/);
    expect(src).not.toMatch(/require\(\s*["']node:/);
    expect(src).not.toMatch(/from\s+["']@siteready\/core-audit/);
    expect(src).not.toMatch(/\b(?:playwright|puppeteer|sharp|node-canvas|canvas|archiver|pdfkit)\b/i);
  });

  it("detects exact missing §14 BFSG & Anlage 3 BFSGV statutory clauses (MLBF Magdeburg & Art. 246 EGBGB) vs a complete compliant German statement", () => {
    expect(BFSG_SEC14_ANNEX3_MANDATORY_CLAUSES).toEqual([
      "MLBF_MARKET_SURVEILLANCE_AUTHORITY",
      "ART_246_EGBGB_SERVICE_DESCRIPTION",
      "FEEDBACK_AND_CONTACT_MECHANISM",
      "CONFORMITY_SCOPE_EN_301_549",
    ]);

    // Partial statement: mentions WCAG 2.2 AA / EN 301 549 conformance and barrierefreiheit@ email,
    // but omits MLBF Magdeburg market surveillance authority and Art. 246 EGBGB service description
    const partialHtml = `<!doctype html>
      <html lang="de">
        <body>
          <h1>Erklärung zur Barrierefreiheit</h1>
          <p>Unser Online-Shop ist teilweise vereinbar mit EN 301 549 und WCAG 2.2 Stufe AA.</p>
          <p>Barriere melden: Schreiben Sie uns an <a href="mailto:barrierefreiheit@rheinvolt-speicher.de">barrierefreiheit@rheinvolt-speicher.de</a>.</p>
        </body>
      </html>`;

    const partialResult = checkBfsgSec14Annex3Statement({
      domain: "rheinvolt-speicher.de",
      homepageHtml: '<footer><a href="/pages/barrierefreiheit">Barrierefreiheit</a></footer>',
      statementHtml: partialHtml,
    });

    expect(partialResult.ok).toBe(true);
    expect(partialResult.compliant).toBe(false);
    expect(partialResult.statement_link_detected).toBe(true);
    expect(partialResult.statement_link_href).toBe("/pages/barrierefreiheit");
    expect(partialResult.bfsg_sec14_annex3_missing_fields).toEqual([
      "MLBF_MARKET_SURVEILLANCE_AUTHORITY",
      "ART_246_EGBGB_SERVICE_DESCRIPTION",
    ]);

    // Complete compliant §14 BFSG & Anlage 3 BFSGV statement
    const compliantHtml = `<!doctype html>
      <html lang="de">
        <body>
          <h1>Erklärung zur Barrierefreiheit gemäß § 14 BFSG i.V.m. Anlage 3 BFSGV</h1>
          <h2>1. Allgemeine Beschreibung der Dienstleistung (Art. 246 EGBGB)</h2>
          <p>Gemäß Art. 246 EGBGB und § 14 BFSG beschreiben wir unser E-Commerce-Angebot für LiFePO4-Heimspeicher in barrierefreiem Format.</p>
          <h2>2. Stand der Vereinbarkeit mit den Anforderungen</h2>
          <p>Diese Website ist mit den Anforderungen der EN 301 549 v4.1.1, der BFSGV und den WCAG 2.2 AA teilweise vereinbar.</p>
          <h2>3. Feedback und Kontaktangaben — Barriere melden</h2>
          <p>Mängel beim barrierefreien Zugang melden Sie bitte an <a href="mailto:barrierefreiheit@rheinvolt-speicher.de">barrierefreiheit@rheinvolt-speicher.de</a>.</p>
          <h2>4. Marktüberwachungsbehörde</h2>
          <p>Zuständige Behörde ist die Marktüberwachungsbehörde der Länder für die Barrierefreiheit von Produkten und Dienstleistungen (MLBF) mit Sitz in Magdeburg, Sachsen-Anhalt.</p>
        </body>
      </html>`;

    const compliantResult = checkBfsgSec14Annex3Statement({
      domain: "rheinvolt-speicher.de",
      statementHtml: compliantHtml,
    });

    expect(compliantResult.ok).toBe(true);
    expect(compliantResult.compliant).toBe(true);
    expect(compliantResult.bfsg_sec14_annex3_missing_fields).toEqual([]);
    expect(compliantResult.present_clauses).toEqual([
      "MLBF_MARKET_SURVEILLANCE_AUTHORITY",
      "ART_246_EGBGB_SERVICE_DESCRIPTION",
      "FEEDBACK_AND_CONTACT_MECHANISM",
      "CONFORMITY_SCOPE_EN_301_549",
    ]);
  });

  it("flags untagged %PDF-1.7 manuals missing /StructTreeRoot while passing PDF/UA tagged manuals and blocking SSRF PDF links", async () => {
    const untaggedPdfBytes = Buffer.from(
      [
        "%PDF-1.7",
        "1 0 obj",
        "<< /Type /Catalog /Pages 2 0 R >>",
        "endobj",
        "%%EOF",
      ].join("\n"),
      "latin1"
    );

    const taggedPdfUaBytes = Buffer.from(
      [
        "%PDF-1.7",
        "1 0 obj",
        "<< /Type /Catalog /Pages 2 0 R /StructTreeRoot 10 0 R /MarkInfo << /Marked true >> /Lang (de-DE) >>",
        "endobj",
        "%%EOF",
      ].join("\n"),
      "latin1"
    );

    const untaggedInspection = inspectPdfBufferForPdfUaMarkers(
      untaggedPdfBytes,
      "https://rheinvolt-speicher.de/manuals/rv-2560-handbuch.pdf"
    );
    expect(untaggedInspection.is_pdf).toBe(true);
    expect(untaggedInspection.is_tagged_pdf_ua).toBe(false);
    expect(untaggedInspection.untagged).toBe(true);
    expect(untaggedInspection.missing_markers).toContain("/StructTreeRoot");
    expect(untaggedInspection.remediation_target).toBe("manual_wcag_html");

    const taggedInspection = inspectPdfBufferForPdfUaMarkers(
      taggedPdfUaBytes,
      "https://rheinvolt-speicher.de/manuals/rv-2560-barrierefrei-pdfua.pdf"
    );
    expect(taggedInspection.is_pdf).toBe(true);
    expect(taggedInspection.is_tagged_pdf_ua).toBe(true);
    expect(taggedInspection.untagged).toBe(false);
    expect(taggedInspection.missing_markers).toEqual([]);
    expect(taggedInspection.markers.detected_lang).toBe("de-DE");

    const mockFetch = vi.fn(async () => {
      throw new Error("SSRF URLs must never reach fetchFn");
    });

    const productHtml = `<!doctype html>
      <html lang="de">
        <body>
          <a href="/manuals/rv-2560-handbuch.pdf">Bedienungsanleitung (PDF)</a>
          <a href="/manuals/rv-2560-barrierefrei-pdfua.pdf">Barrierefreies Datenblatt (PDF/UA)</a>
          <a href="http://127.0.0.1/internal-secret.pdf">SSRF Loopback Trap</a>
          <a href="http://169.254.169.254/latest/meta-data.pdf">SSRF Metadata Trap</a>
        </body>
      </html>`;

    const pdfCheck = await checkUntaggedProductPdfs({
      domain: "rheinvolt-speicher.de",
      productHtml,
      pdfFixtures: {
        "rv-2560-handbuch.pdf": untaggedPdfBytes,
        "rv-2560-barrierefrei-pdfua.pdf": taggedPdfUaBytes,
      },
      fetchFn: mockFetch,
    });

    expect(pdfCheck.ok).toBe(true);
    expect(pdfCheck.untagged_pdf_urls).toEqual([
      "https://rheinvolt-speicher.de/manuals/rv-2560-handbuch.pdf",
    ]);
    expect(pdfCheck.tagged_pdf_urls).toEqual([
      "https://rheinvolt-speicher.de/manuals/rv-2560-barrierefrei-pdfua.pdf",
    ]);
    expect(pdfCheck.blocked_ssrf_pdf_urls).toHaveLength(2);
    expect(mockFetch).not.toHaveBeenCalled();
  });

  it("detects WCAG 1.4.10 320px viewport reflow overflow and cookie modal focus-trap / missing reject-button parity (static JSDOM + Playwright page support)", async () => {
    const violatingHtml = `<!doctype html>
      <html lang="de">
        <head>
          <style>
            .comparison-spec-grid { min-width: 540px; }
          </style>
        </head>
        <body>
          <div class="comparison-spec-grid">Unresponsive table container</div>
          <div id="cookie-consent-banner" role="dialog" aria-modal="true" data-keyboard="false">
            <h3>Cookies &amp; Datenschutz</h3>
            <p>Wir verwenden Tracking-Cookies.</p>
            <button type="button" class="btn-accept">Alle akzeptieren</button>
            <button type="button" class="close-icon"><img src="/icons/close.svg" /></button>
          </div>
        </body>
      </html>`;

    const failingCheck = await check320pxReflowAndCookieModal({
      domain: "rheinvolt-speicher.de",
      html: violatingHtml,
    });

    expect(failingCheck.ok).toBe(true);
    expect(failingCheck.reflow_320px_overflow).toBe(true);
    expect(failingCheck.cookie_modal_focus_trap).toBe(true);
    expect(
      failingCheck.cookie_modal_issues.map((i: { rule: string }) => i.rule)
    ).toEqual(
      expect.arrayContaining([
        "COOKIE_MODAL_ESCAPE_KEY_BLOCKED",
        "COOKIE_MODAL_UNLABELED_CONTROL",
        "COOKIE_MODAL_MISSING_REJECT_BUTTON_PARITY",
      ])
    );

    // Responsive 320px layout (with desktop-only @media min-width: 768px) + compliant first-layer Reject parity
    const compliantHtml = `<!doctype html>
      <html lang="de">
        <head>
          <meta name="viewport" content="width=device-width, initial-scale=1" />
          <style>
            .spec-card { width: 100%; max-width: 100%; }
            @media (min-width: 768px) {
              .spec-card { width: 720px; }
            }
          </style>
        </head>
        <body>
          <div class="spec-card">Responsive mobile layout</div>
          <div id="cookie-dialog" role="dialog" aria-modal="true" aria-label="Cookie-Auswahl">
            <p>Wir respektieren Ihre Privatsphäre.</p>
            <button type="button">Alle ablehnen</button>
            <button type="button">Alle akzeptieren</button>
          </div>
        </body>
      </html>`;

    const passingCheck = await check320pxReflowAndCookieModal({
      domain: "rheinvolt-speicher.de",
      html: compliantHtml,
    });

    expect(passingCheck.ok).toBe(true);
    expect(passingCheck.reflow_320px_overflow).toBe(false);
    expect(passingCheck.cookie_modal_focus_trap).toBe(false);

    // Optional live Playwright page adapter evaluation at 320x568
    const setViewportSize = vi.fn(async () => undefined);
    const evaluate = vi.fn(async () => ({
      scrollWidth: 488,
      innerWidth: 320,
      overflowPx: 168,
      hasHorizontalOverflow: true,
      liveCookieIssue: false,
    }));

    const livePageCheck = await check320pxReflowAndCookieModal({
      domain: "rheinvolt-speicher.de",
      html: compliantHtml,
      page: { setViewportSize, evaluate },
    });

    expect(setViewportSize).toHaveBeenCalledWith({ width: 320, height: 568 });
    expect(livePageCheck.evaluation_mode).toBe("playwright_plus_static");
    expect(livePageCheck.reflow_320px_overflow).toBe(true);
  });

  it("emits high-urgency German §3a UWG VDE-AR-N 4105:2026-03 warnings on >800W / >960Wp 'Plug & Play' / 'ohne Elektriker' BALCONY_STORAGE claims and passes properly disclosed 800W pages", () => {
    const riskyBalconyHtml = `<!doctype html>
      <html lang="de">
        <body>
          <h1>RheinSolar Balkonkraftwerk Komplettset 2000Wp mit 1600W Wechselrichter &amp; 2,56 kWh Speicher</h1>
          <p>100% Plug &amp; Play — steckerfertig einfach in die Steckdose einstecken, komplett ohne Elektriker!</p>
        </body>
      </html>`;

    const warningRes = checkVde4105BalconyStorageAdClaims({
      domain: "rheinsolar-balkon.de",
      category: "BALCONY_STORAGE",
      productHtml: riskyBalconyHtml,
    });

    expect(warningRes.ok).toBe(true);
    expect(warningRes.risk_detected).toBe(true);
    expect(warningRes.not_legal_advice).toBe(true);
    expect(warningRes.vde_4105_plug_play_risk_claims).toHaveLength(1);
    const claim = warningRes.vde_4105_plug_play_risk_claims[0];
    expect(claim.severity).toBe("HIGH_URGENCY");
    expect(claim.matched_power_claims).toEqual(expect.arrayContaining(["1600W", "2000Wp"]));
    expect(claim.matched_plug_play_phrases.length).toBeGreaterThanOrEqual(2);
    expect(claim.enforcement_trend).toMatch(/May–June 2026.*Landgericht/i);
    expect(claim.warning_en).toMatch(/NOT legal advice/i);

    // Clean pass when explicit 800 W feed-in limit + VDE-AR-N 4105:2026-03 + Wieland / Elektrofachkraft disclosure is present
    const disclosedBalconyHtml = `<!doctype html>
      <html lang="de">
        <body>
          <h1>RheinSolar Balkonkraftwerk 1600Wp PV / 2,56 kWh LiFePO4 Speicher</h1>
          <p>Werkseitig fest begrenzt auf 800 W Einspeisegrenze gemäß VDE-AR-N 4105:2026-03 (Plug &amp; Play im 800-W-Modus über Wieland-Energiesteckvorrichtung). Eine Entdrosselung über 800 W AC erfordert Überlastschutz und Installation durch eine eingetragene Elektrofachkraft.</p>
        </body>
      </html>`;

    const cleanRes = checkVde4105BalconyStorageAdClaims({
      domain: "rheinsolar-balkon.de",
      category: "BALCONY_STORAGE",
      productHtml: disclosedBalconyHtml,
    });

    expect(cleanRes.ok).toBe(true);
    expect(cleanRes.risk_detected).toBe(false);
    expect(cleanRes.vde_4105_plug_play_risk_claims).toEqual([]);
  });

  it("enforces anti-Delve evidentiary separation (AI_EXTRACTED_DRAFT vs OPERATOR_ATTESTED_RECORD), hash-chain tamper detection, Nov 2026 EC Registry JSON schema, and SQLite persistence", async () => {
    const db = new SqliteD1Adapter();

    expect(validateEuEoriNumber("DE123456789012345").valid).toBe(true);
    expect(validateEuEoriNumber("de-invalid!").valid).toBe(false);
    expect(validateEuEoriNumber("123456789").valid).toBe(false);

    // 1. AI_EXTRACTED_DRAFT MUST NEVER claim registry readiness (even if EORI & backup are provided)
    const draftPrecheck = await buildNov2026RegistryPrecheck({
      model_id: "mdl_rheinvolt_5120",
      gtin: SMB_BALCONY_GTIN14,
      granularity: "ITEM",
      serial_number: "RV-2027-0001",
      economic_operator: {
        legal_name: "RheinVolt Speichertechnik GmbH",
        eori_number: "DE987654321012345",
        eu_impressum_url: "https://rheinvolt-speicher.de/impressum",
        role: "MANUFACTURER",
      },
      backup_and_portability: {
        backup_arrangement_declared: true,
        byoc_cname_hostname: "dpp.rheinvolt-speicher.de",
        self_custody_escape_hatch_ready: true,
      },
      draft_extracted_at: "2026-12-12T01:00:00.000Z",
      updated_at: "2026-12-12T01:00:00.000Z",
    });

    expect(draftPrecheck.spec_version).toBe(EC_NOV2026_DPP_REGISTRY_SPEC_VERSION);
    expect(draftPrecheck.download_filename).toBe(EU_DPP_REGISTRY_PRECHECK_FILENAME);
    expect(draftPrecheck.unique_product_id_uri).toBe(
      `https://dpp.rheinvolt-speicher.de/01/${SMB_BALCONY_GTIN14}/21/RV-2027-0001`
    );
    expect(draftPrecheck.evidentiary_integrity.state).toBe("AI_EXTRACTED_DRAFT");
    expect(draftPrecheck.evidentiary_integrity.provenance_watermark).toBe(
      AI_EXTRACTED_DRAFT_WATERMARK
    );
    expect(draftPrecheck.evidentiary_integrity.audit_chain_length).toBe(1);
    expect(draftPrecheck.nov2026_ec_guideline_pass).toBe(false);
    expect(draftPrecheck.blocking_reasons).toContain(
      "EVIDENTIARY_STATE_IS_AI_EXTRACTED_DRAFT"
    );
    expect(draftPrecheck.backup_and_portability.statutory_custodian_disclaimer).toBe(
      BYOC_STATUTORY_CUSTODIAN_DISCLAIMER
    );

    const draftRow = await upsertDppRegistryReadiness(db, draftPrecheck);
    expect(draftRow.nov2026_ec_guideline_pass).toBe(0);

    // 2. Reject invalid transition attempts (missing CE/DoC confirmation or invalid EORI)
    const operatorEmailHash = await sha256Hex("compliance@rheinvolt-speicher.de");
    await expect(
      transitionDraftToOperatorAttestedPrecheck(draftPrecheck, {
        confirmed_ce_doc_match: false,
        attested_by_email_hash: operatorEmailHash,
      })
    ).rejects.toBeInstanceOf(AntiDelveEvidentiaryError);

    await expect(
      transitionDraftToOperatorAttestedPrecheck(draftPrecheck, {
        confirmed_ce_doc_match: true,
        attested_by_email_hash: operatorEmailHash,
        eori_number: "bad_eori",
      })
    ).rejects.toBeInstanceOf(AntiDelveEvidentiaryError);

    // 3. Valid operator attestation produces distinct SHA-256 hash-chained audit trail
    const attestedPrecheck = await transitionDraftToOperatorAttestedPrecheck(
      draftPrecheck,
      {
        confirmed_ce_doc_match: true,
        attested_by_email_hash: operatorEmailHash,
        attested_at: "2026-12-12T02:00:00.000Z",
      }
    );

    expect(attestedPrecheck.evidentiary_integrity.state).toBe(
      "OPERATOR_ATTESTED_RECORD"
    );
    expect(attestedPrecheck.nov2026_ec_guideline_pass).toBe(true);
    expect(attestedPrecheck.blocking_reasons).toEqual([]);
    expect(attestedPrecheck.evidentiary_integrity.audit_chain_length).toBe(2);
    expect(attestedPrecheck.evidentiary_integrity.tamper_hash_root).not.toBe(
      draftPrecheck.evidentiary_integrity.tamper_hash_root
    );
    expect(
      attestedPrecheck.evidentiary_integrity.audit_chain[1]?.prev_hash
    ).toBe(
      attestedPrecheck.evidentiary_integrity.audit_chain[0]?.payload_sha256
    );

    const chainCheck = await verifyRegistryAuditHashChain(attestedPrecheck);
    expect(chainCheck.valid).toBe(true);
    expect(chainCheck.verified_links).toBe(2);

    // Verify downloadable JSON serialization & BATCH / MODEL canonical GS1 URIs
    const jsonDownload = JSON.parse(
      serializeNov2026RegistryPrecheckJson(attestedPrecheck)
    );
    expect(jsonDownload.spec_version).toBe("EC-DPP-REGISTRY-2026-11-16");
    expect(jsonDownload.granularity).toBe("ITEM");

    const batchDraft = await buildNov2026RegistryPrecheck({
      model_id: "mdl_portable_batch",
      gtin: SMB_PORTABLE_GTIN14,
      granularity: "BATCH",
      batch_number: "LOT-2027-Q1",
      economic_operator: {
        legal_name: "RheinVolt Speichertechnik GmbH",
        eu_impressum_url: "https://rheinvolt-speicher.de/impressum",
      },
    });
    expect(batchDraft.unique_product_id_path).toBe(
      `/01/${SMB_PORTABLE_GTIN14}/10/LOT-2027-Q1`
    );

    const modelDraft = await buildNov2026RegistryPrecheck({
      model_id: "mdl_ebike_model",
      gtin: SMB_EBIKE_GTIN14,
      granularity: "MODEL",
      economic_operator: {
        legal_name: "NordRad Manufaktur GmbH",
        eu_impressum_url: "https://nordrad-manufaktur.de/impressum",
      },
    });
    expect(modelDraft.unique_product_id_path).toBe(`/01/${SMB_EBIKE_GTIN14}`);

    // 4. Tamper detection: mutating prev_hash, payload field, or top-level EORI MUST fail verification
    const tamperedLinkChain = structuredClone(attestedPrecheck);
    tamperedLinkChain.evidentiary_integrity.audit_chain[1]!.prev_hash =
      "0".repeat(64);
    const brokenLinkVerify = await verifyRegistryAuditHashChain(tamperedLinkChain);
    expect(brokenLinkVerify.valid).toBe(false);
    expect(brokenLinkVerify.reason).toBe("BROKEN_PREV_HASH_LINK_AT_1");

    const tamperedPayloadPrecheck = structuredClone(attestedPrecheck);
    tamperedPayloadPrecheck.evidentiary_integrity.audit_chain[0]!.payload.gtin14 =
      SMB_EBIKE_GTIN14;
    const tamperedPayloadVerify = await verifyRegistryAuditHashChain(
      tamperedPayloadPrecheck
    );
    expect(tamperedPayloadVerify.valid).toBe(false);
    expect(tamperedPayloadVerify.reason).toBe("PAYLOAD_HASH_TAMPERED_AT_0");

    const tamperedTopField = structuredClone(attestedPrecheck);
    tamperedTopField.economic_operator.eori_number = "DE000000000000000";
    expect((await verifyRegistryAuditHashChain(tamperedTopField)).valid).toBe(
      false
    );
    await expect(
      upsertDppRegistryReadiness(db, tamperedTopField)
    ).rejects.toBeInstanceOf(AntiDelveEvidentiaryError);

    // 5. Persist valid OPERATOR_ATTESTED_RECORD into dpp_registry_readiness & storefront_litigation_audits in SQLite
    const persistedAttested = await upsertDppRegistryReadiness(
      db,
      attestedPrecheck
    );
    expect(persistedAttested.nov2026_ec_guideline_pass).toBe(1);
    expect(persistedAttested.economic_operator_eori_present).toBe(1);
    expect(persistedAttested.backup_arrangement_declared).toBe(1);

    const fetchedReadiness = await getDppRegistryReadiness(
      db,
      "mdl_rheinvolt_5120"
    );
    expect(fetchedReadiness).toEqual(persistedAttested);

    const untaggedManualBytes = Buffer.from(
      "%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n%%EOF",
      "latin1"
    );
    const auditRun1 = await runGermanLitigationAudit({
      domain: "rheinvolt-speicher.de",
      auditedAt: "2026-12-12T03:00:00.000Z",
      category: "BALCONY_STORAGE",
      homepageHtml:
        '<html><head><style>.wide{min-width:500px;}</style></head><body><div id="cookie-box" role="dialog"><p>Cookie</p><button>Akzeptieren</button></div><footer><a href="/barrierefreiheit">Barrierefreiheit</a></footer></body></html>',
      statementHtml:
        "<html><body><p>Teilweise vereinbar mit WCAG 2.2 AA. Kontakt: barrierefreiheit@rheinvolt-speicher.de</p></body></html>",
      productHtml:
        '<html><body><h1>Balkonkraftwerk 1600W Wechselrichter 2000Wp</h1><p>Plug &amp; Play ohne Elektriker!</p><a href="/docs/manual.pdf">PDF</a></body></html>',
      pdfFixtures: {
        "manual.pdf": untaggedManualBytes,
      },
      db,
    });

    const auditRun2 = await runGermanLitigationAudit({
      domain: "rheinvolt-speicher.de",
      auditedAt: "2026-12-12T04:00:00.000Z",
      category: "BALCONY_STORAGE",
      homepageHtml:
        '<html><head><style>.wide{min-width:500px;}</style></head><body><div id="cookie-box" role="dialog"><p>Cookie</p><button>Akzeptieren</button></div><footer><a href="/barrierefreiheit">Barrierefreiheit</a></footer></body></html>',
      statementHtml:
        "<html><body><p>Teilweise vereinbar mit WCAG 2.2 AA. Kontakt: barrierefreiheit@rheinvolt-speicher.de</p></body></html>",
      productHtml:
        '<html><body><h1>Balkonkraftwerk 1600W Wechselrichter 2000Wp</h1><p>Plug &amp; Play ohne Elektriker!</p><a href="/docs/manual.pdf">PDF</a></body></html>',
      pdfFixtures: {
        "manual.pdf": untaggedManualBytes,
      },
    });

    expect(auditRun1.ok).toBe(true);
    expect(auditRun1.persisted).toBe(true);
    expect(auditRun1.evidence_sha256).toMatch(/^[a-f0-9]{64}$/);
    // Deterministic SHA-256 over canonical findings regardless of auditedAt timestamp
    expect(auditRun2.evidence_sha256).toBe(auditRun1.evidence_sha256);

    const savedAuditRow = await db
      .prepare("SELECT * FROM storefront_litigation_audits WHERE domain = ?")
      .bind("rheinvolt-speicher.de")
      .first<Record<string, unknown>>();

    expect(savedAuditRow).not.toBeNull();
    expect(savedAuditRow?.domain).toBe("rheinvolt-speicher.de");
    expect(
      JSON.parse(String(savedAuditRow?.bfsg_sec14_annex3_missing_fields_json))
    ).toEqual([
      "MLBF_MARKET_SURVEILLANCE_AUTHORITY",
      "ART_246_EGBGB_SERVICE_DESCRIPTION",
    ]);
    expect(JSON.parse(String(savedAuditRow?.untagged_pdf_urls_json))).toEqual([
      "https://rheinvolt-speicher.de/docs/manual.pdf",
    ]);
    expect(savedAuditRow?.reflow_320px_overflow).toBe(1);
    expect(savedAuditRow?.cookie_modal_focus_trap).toBe(1);
    expect(
      JSON.parse(String(savedAuditRow?.vde_4105_plug_play_risk_claims_json))
    ).toHaveLength(1);
    expect(savedAuditRow?.evidence_sha256).toBe(auditRun1.evidence_sha256);
  });

  it("unconditionally blocks Negative ICP Tier-1 enterprises (de.ecoflow.com, ankersolix.com, sigenergy.com / 思格, sunsharetek.com, and public tickers) across both modules in <5ms", async () => {
    const enterpriseTargets = [
      "de.ecoflow.com",
      "ankersolix.com",
      "sigenergy.com",
      "思格新能源",
      "sunsharetek.com",
    ];

    for (const target of enterpriseTargets) {
      const auditRes = await runGermanLitigationAudit({
        domain: target,
        dryRun: true,
      });
      expect(auditRes.ok).toBe(false);
      expect(auditRes.skipped).toBe(true);
      expect(auditRes.code).toBe("NEGATIVE_ICP_EXCLUDED");
      expect(auditRes.elapsedMs).toBeLessThan(5);

      const icpCheck = checkNov2026RegistryNegativeIcp(target);
      expect(icpCheck.blocked).toBe(true);
      expect(icpCheck.code).toBe("NEGATIVE_ICP_EXCLUDED");

      await expect(
        buildNov2026RegistryPrecheck({
          model_id: "mdl_blocked_enterprise",
          gtin: SMB_BALCONY_GTIN14,
          granularity: "ITEM",
          serial_number: "SN-001",
          domain: target,
          economic_operator: {
            legal_name: `Enterprise ${target}`,
            eu_impressum_url: "https://example.de/impressum",
          },
        })
      ).rejects.toBeInstanceOf(Nov2026RegistryNegativeIcpError);
    }

    const tickerAudit = await runGermanLitigationAudit({
      domain: "listed-energy-holding.de",
      homepageHtml: "<html><body><footer>Investor Relations · NYSE: ENRG</footer></body></html>",
      dryRun: true,
    });
    expect(tickerAudit.ok).toBe(false);
    expect(tickerAudit.code).toBe("NEGATIVE_ICP_EXCLUDED");
    expect(checkNov2026RegistryNegativeIcp("Listed Corp (NASDAQ: BATT)").blocked).toBe(true);
  });
});
