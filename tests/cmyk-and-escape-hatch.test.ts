import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { auditWcagHtml } from "@siteready/core-audit";
import {
  PDFDocument,
  QUIET_ZONE_MODULES,
  StandardFonts,
  generateCmykPrintPackZip,
  strFromU8,
  unzipSync,
} from "@/lib/dpp/cmyk-vector";
import { sha256Hex } from "@/lib/dpp/runtime";
import {
  type BatteryPassportPayload,
  canTransitionToPublished,
} from "@/lib/dpp/schema";
import {
  GEMINI_DPP_EXTRACTION_SYSTEM_PROMPT,
  GEMINI_MULTIMODAL_ENDPOINT,
  decodePdfEmbeddedText,
  extractBatteryPassportFromPdf,
} from "@/app/(marketing)/workspace/pdf-compiler";
import { renderWorkspacePageSsrHtml } from "@/app/(marketing)/workspace/ssr-preview";
import { createInitialWorkspaceDraftPayload } from "@/app/(marketing)/workspace/trilingual-catalog";
import {
  POST as postUploadUrl,
  PUT as putUploadStream,
} from "@/app/api/dpp/upload-url/route";
import { POST as postExtractPdf } from "@/app/api/dpp/extract-pdf/route";
import {
  GET as getQrPrintPack,
  POST as postQrPrintPack,
} from "@/app/api/dpp/qr-print-pack/route";
import { GET as getEscapeHatch } from "@/app/api/dpp/escape-hatch/route";
import {
  clearDppTestEnv,
  installSqlBackedDppTestEnv,
} from "./helpers/dpp-sql-env";

const TEST_LICENSE_KEY = "sr_dpp_live_agent_b_test_key_2026";
const VALID_GTIN14 = "04260123456788"; // Valid GS1 Mod-10 check digit = 8
const INVALID_GTIN14 = "04260123456789"; // Invalid GS1 Mod-10 check digit (9 != 8)

async function seedTestTenant(env: ReturnType<typeof installSqlBackedDppTestEnv>) {
  const keyHash = await sha256Hex(TEST_LICENSE_KEY);
  await env.DB_EU.prepare(
    `INSERT INTO dpp_tenants (
      tenant_id,
      license_key_hash,
      tier,
      custom_hostname,
      eu_operator_name,
      eu_operator_impressum_url,
      upgrade_credit_used
    ) VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      "tenant_alpenvolt_de",
      keyHash,
      "PRO_1499",
      "id.alpenvolt-storage.de",
      "AlpenVolt Storage GmbH",
      "https://alpenvolt-storage.de/impressum",
      0
    )
    .run();

  await env.KV_LICENSES.put(
    `license:${keyHash}`,
    JSON.stringify({
      tenant_id: "tenant_alpenvolt_de",
      tier: "PRO_1499",
      active: true,
    })
  );
}

async function createSampleDatasheetPdfBytes(lines: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle("UN38.3 & Technical Battery Datasheet");
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const page = doc.addPage([595, 842]);
  lines.forEach((line, idx) => {
    page.drawText(line, {
      x: 42,
      y: 790 - idx * 20,
      size: 11,
      font,
    });
  });
  return doc.save({ useObjectStreams: false });
}

describe("Agent B — CMYK K100 Print Pack, R2 Streaming Upload, Truthful PDF Extractor, WCAG Manual & Self-Custody Escape Hatch", () => {
  let env: ReturnType<typeof installSqlBackedDppTestEnv>;

  beforeEach(async () => {
    env = installSqlBackedDppTestEnv();
    await seedTestTenant(env);
  });

  afterEach(() => {
    clearDppTestEnv();
  });

  it("generates deterministic CMYK K100 EPSF-3.0 with explicit 0 0 0 1 setcmykcolor, 4-module quiet zone, and ZERO setrgbcolor leakage", async () => {
    const pack = await generateCmykPrintPackZip({
      gtin: VALID_GTIN14,
      identifierType: "SERIAL",
      identifierValue: "SN-2026-0042",
      origin: "https://id.alpenvolt-storage.de",
      ecc: "Q",
      sizeMm: 24,
      brandName: "AlpenVolt",
      modelName: "BalkonSpeicher 2.56kWh",
    });

    // 1. Verify 4-module quiet zone matrix geometry
    expect(pack.matrix.quietZoneModules).toBe(4);
    expect(QUIET_ZONE_MODULES).toBe(4);
    expect(pack.matrix.totalModules).toBe(pack.matrix.coreModules + 8);

    for (let r = 0; r < pack.matrix.totalModules; r++) {
      for (let c = 0; c < pack.matrix.totalModules; c++) {
        const inQuietZone =
          r < 4 ||
          r >= pack.matrix.totalModules - 4 ||
          c < 4 ||
          c >= pack.matrix.totalModules - 4;
        if (inQuietZone) {
          expect(pack.matrix.paddedData[r]?.[c]).toBe(false);
        }
      }
    }

    // 2. Unpack ZIP via fflate and inspect EPS
    const unpacked = unzipSync(pack.zipBytes);
    expect(Object.keys(unpacked).sort()).toEqual([
      "print-preflight-sheet.html",
      "print-preflight-sheet.pdf",
      "qr-cmyk-k100.eps",
      "qr-cmyk-k100.pdf",
      "qr-high-contrast.svg",
    ]);

    const epsText = strFromU8(unpacked["qr-cmyk-k100.eps"]!);
    expect(epsText.startsWith("%!PS-Adobe-3.0 EPSF-3.0")).toBe(true);
    expect(epsText).toContain("%%BoundingBox: 0 0 ");
    expect(epsText).toContain("%%DocumentProcessColors: Black");
    expect(epsText).toContain("%%SiteReadyQuietZoneModules: 4");
    expect(epsText).toContain("0 0 0 1 setcmykcolor");
    expect(epsText.toLowerCase()).not.toContain("setrgbcolor");

    // Verify every drawn module rectangle in EPS stays strictly inside the 4-module quiet zone margin
    const totalSizePt = 24 * (72 / 25.4);
    const modPt = totalSizePt / pack.matrix.totalModules;
    const minCoord = 4 * modPt - 0.002;
    const maxCoord = (pack.matrix.totalModules - 4) * modPt + 0.002;
    const moduleRectLines = epsText
      .split("\n")
      .filter((line) => /^\d+\.\d+\s+\d+\.\d+\s+\d+\.\d+\s+\d+\.\d+\s+m$/.test(line));
    expect(moduleRectLines.length).toBeGreaterThan(50);
    for (const line of moduleRectLines) {
      const [x, y, w, h] = line.split(/\s+/).map(Number);
      expect(x!).toBeGreaterThanOrEqual(minCoord);
      expect(y!).toBeGreaterThanOrEqual(minCoord);
      expect(x! + w!).toBeLessThanOrEqual(maxCoord);
      expect(y! + h!).toBeLessThanOrEqual(maxCoord);
    }

    // 3. Determinism check: identical inputs produce byte-identical ZIP
    const packSecond = await generateCmykPrintPackZip({
      gtin: VALID_GTIN14,
      identifierType: "SERIAL",
      identifierValue: "SN-2026-0042",
      origin: "https://id.alpenvolt-storage.de",
      ecc: "Q",
      sizeMm: 24,
      brandName: "AlpenVolt",
      modelName: "BalkonSpeicher 2.56kWh",
    });
    expect(packSecond.epsText).toBe(pack.epsText);
    expect(Buffer.from(packSecond.zipBytes).equals(Buffer.from(pack.zipBytes))).toBe(true);
  });

  it("parses CMYK vector PDFs cleanly via PDFDocument.load, verifies 12mm x 12mm & 4-module preflight callouts, and rejects malformed GTIN check digits with HTTP 400", async () => {
    // 1. Malformed GTIN check digit MUST reject with HTTP 400 BEFORE QR creation
    const badRes = await postQrPrintPack(
      new Request("https://siteready.agiscorecard.com/api/dpp/qr-print-pack", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          gtin: INVALID_GTIN14,
          identifierType: "SERIAL",
          identifierValue: "SN-BAD-01",
        }),
      })
    );
    expect(badRes.status).toBe(400);
    const badJson = (await badRes.json()) as { code?: string; error?: string };
    expect(badJson.error).toMatch(/check digit/i);

    // 2. Valid GS1 request via GET route produces valid PDF deliverables
    const okRes = await getQrPrintPack(
      new Request(
        `https://siteready.agiscorecard.com/api/dpp/qr-print-pack?gtin=${VALID_GTIN14}&identifierType=BATCH&identifierValue=LOT-2026-11&ecc=M`,
        {
          headers: { "x-license-key": TEST_LICENSE_KEY },
        }
      )
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("Content-Type")).toBe("application/zip");
    expect(okRes.headers.get("X-QR-Quiet-Zone-Modules")).toBe("4");

    const zipBytes = new Uint8Array(await okRes.arrayBuffer());
    const unpacked = unzipSync(zipBytes);

    const qrPdfBytes = unpacked["qr-cmyk-k100.pdf"]!;
    const qrPdfDoc = await PDFDocument.load(qrPdfBytes);
    expect(qrPdfDoc.getPageCount()).toBe(1);

    // Inflate pdf-lib's FlateDecode page content stream to verify pure CMYK `0 0 0 1 k` & zero RGB `rg`
    const rawQrPdfLatin1 = new TextDecoder("latin1").decode(qrPdfBytes);
    const inflatedStreams: string[] = [];
    const streamRe = /stream\r?\n/g;
    let match: RegExpExecArray | null;
    while ((match = streamRe.exec(rawQrPdfLatin1)) !== null) {
      const start = match.index + match[0].length;
      const end = rawQrPdfLatin1.indexOf("endstream", start);
      let sliceEnd = end;
      if (rawQrPdfLatin1[sliceEnd - 1] === "\n") sliceEnd--;
      if (rawQrPdfLatin1[sliceEnd - 1] === "\r") sliceEnd--;
      try {
        inflatedStreams.push(
          zlib.inflateSync(qrPdfBytes.subarray(start, sliceEnd)).toString("latin1")
        );
      } catch {
        // Ignore non-zlib stream blocks
      }
    }
    const qrContentStream = inflatedStreams.join("\n");
    expect(qrContentStream).toContain("0 0 0 0 k");
    expect(qrContentStream).toContain("0 0 0 1 k");
    expect(qrContentStream).not.toMatch(/\b\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+rg\b/i);

    const preflightPdfDoc = await PDFDocument.load(unpacked["print-preflight-sheet.pdf"]!);
    expect(preflightPdfDoc.getPageCount()).toBe(1);
    const decodedPreflightPdfText = decodePdfEmbeddedText(
      unpacked["print-preflight-sheet.pdf"]!
    );
    expect(decodedPreflightPdfText).toContain("12mm x 12mm");
    expect(decodedPreflightPdfText).toContain("4-module quiet zone");
    expect(decodedPreflightPdfText).toContain(`(01) ${VALID_GTIN14} (10) LOT-2026-11`);
    expect(decodedPreflightPdfText).toContain("Dark Anthracite Battery Casing");
    expect(decodedPreflightPdfText).toContain("Light Brushed-Aluminum Casing");

    const preflightHtml = strFromU8(unpacked["print-preflight-sheet.html"]!);
    expect(preflightHtml).toContain("12mm x 12mm");
    expect(preflightHtml).toContain("4-module quiet zone");
    expect(preflightHtml).toContain(`(01) ${VALID_GTIN14} (10) LOT-2026-11`);
    expect(preflightHtml).toContain("Dark Anthracite Battery Casing");
    expect(preflightHtml).toContain("Light Brushed-Aluminum Casing");
  });

  it("enforces 25MB streaming cap with HTTP 413 on upload-url and streams valid PDFs into BUCKET_EU", async () => {
    // 1. Missing license key -> 401
    const unauthRes = await postUploadUrl(
      new Request("https://siteready.agiscorecard.com/api/dpp/upload-url", {
        method: "POST",
      })
    );
    expect(unauthRes.status).toBe(401);

    // 2. Oversized pre-flight declaration (>25MB) -> 413
    const oversizedBytes = 25 * 1024 * 1024 + 1;
    const preflight413 = await postUploadUrl(
      new Request("https://siteready.agiscorecard.com/api/dpp/upload-url", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-license-key": TEST_LICENSE_KEY,
        },
        body: JSON.stringify({
          filename: "huge-manual.pdf",
          contentLength: oversizedBytes,
          contentType: "application/pdf",
        }),
      })
    );
    expect(preflight413.status).toBe(413);

    // 3. Issue signed upload URL for valid PDF
    const signedRes = await postUploadUrl(
      new Request("https://siteready.agiscorecard.com/api/dpp/upload-url", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-license-key": TEST_LICENSE_KEY,
        },
        body: JSON.stringify({
          filename: "un38-3-report.pdf",
          contentType: "application/pdf",
        }),
      })
    );
    expect(signedRes.status).toBe(200);
    const signedJson = (await signedRes.json()) as {
      ok: boolean;
      uploadEndpoint: string;
      objectKey: string;
      jurisdiction: string;
    };
    expect(signedJson.ok).toBe(true);
    expect(signedJson.jurisdiction).toBe("eu");

    // 4. PUT with Content-Length > 25MB rejects immediately with 413
    const header413Res = await putUploadStream(
      new Request(signedJson.uploadEndpoint, {
        method: "PUT",
        headers: {
          "Content-Type": "application/pdf",
          "Content-Length": String(oversizedBytes),
        },
        body: "%PDF-1.4 stub",
      })
    );
    expect(header413Res.status).toBe(413);

    // 5. PUT chunked stream > 25MB WITHOUT Content-Length aborts mid-stream with 413 without persisting
    const oneMbChunk = new Uint8Array(1024 * 1024).fill(65);
    let chunksSent = 0;
    const oversizedChunkedStream = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (chunksSent >= 26) {
          controller.close();
          return;
        }
        chunksSent++;
        controller.enqueue(oneMbChunk);
      },
    });
    const stream413Res = await putUploadStream(
      new Request(signedJson.uploadEndpoint, {
        method: "PUT",
        headers: { "Content-Type": "application/pdf" },
        body: oversizedChunkedStream,
        // @ts-expect-error Node fetch duplex option for ReadableStream body
        duplex: "half",
      })
    );
    expect(stream413Res.status).toBe(413);
    expect(await env.BUCKET_EU.get(signedJson.objectKey)).toBeNull();

    // 6. Valid PDF streams cleanly into BUCKET_EU
    const samplePdf = await createSampleDatasheetPdfBytes([
      "UN38.3 Test Summary - AlpenVolt LFP-2560",
      "Manufacturer: AlpenVolt Storage GmbH",
    ]);
    const validPutRes = await putUploadStream(
      new Request(signedJson.uploadEndpoint, {
        method: "PUT",
        headers: {
          "Content-Type": "application/pdf",
          "Content-Length": String(samplePdf.byteLength),
        },
        body: new Uint8Array(samplePdf),
      })
    );
    expect(validPutRes.status).toBe(200);
    const validPutJson = (await validPutRes.json()) as {
      ok: boolean;
      objectKey: string;
      byteLength: number;
      jurisdiction: string;
    };
    expect(validPutJson.ok).toBe(true);
    expect(validPutJson.byteLength).toBe(samplePdf.byteLength);
    expect(validPutJson.jurisdiction).toBe("eu");

    const storedObj = await env.BUCKET_EU.get(signedJson.objectKey);
    expect(storedObj).not.toBeNull();
    expect(storedObj?.size).toBe(samplePdf.byteLength);
  });

  it("extracts PDF without fabricating missing carbon footprint or recycled cobalt shares and compiles valid WCAG 2.2 AA HTML with bilingual Barrierefreiheitserklärung", async () => {
    // Datasheet explicitly provides physical electrical ratings, but OMITS carbon footprint & recycled metal shares
    const pdfBytes = await createSampleDatasheetPdfBytes([
      "Regulation (EU) 2023/1542 Technical Datasheet",
      `GTIN: ${VALID_GTIN14}`,
      "Manufacturer: AlpenVolt Storage GmbH",
      "Manufacturing Place: Munich Pack Assembly / 2026-10",
      "Battery Mass: 24.5 kg",
      "Rated Capacity: 50 Ah",
      "Energy Capacity: 2.56 kWh",
      "Nominal Voltage: 51.2 V",
      "Chemistry: LiFePO4 (Lithium Iron Phosphate)",
      "Extinguishing Agent: Water mist or dry powder D",
      "Critical Raw Materials: Lithium (>0.1%), Natural Graphite (>0.1%)",
    ]);

    const objectKey = "eu-dpp/tenant_alpenvolt_de/uploads/lfp-2560-datasheet.pdf";
    await env.BUCKET_EU.put(objectKey, pdfBytes, {
      httpMetadata: { contentType: "application/pdf" },
    });

    const res = await postExtractPdf(
      new Request("https://siteready.agiscorecard.com/api/dpp/extract-pdf", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Authorization": `Bearer ${TEST_LICENSE_KEY}`,
        },
        body: JSON.stringify({
          objectKey,
          gtin: VALID_GTIN14,
          regulatoryMode: "ITEM_DPP",
          batteryCategory: "INDUSTRIAL_OVER_2KWH",
          brandName: "AlpenVolt",
          modelName: "BalkonSpeicher LFP-2560",
        }),
      })
    );

    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok: boolean;
      status: string;
      operatorConfirmed: boolean;
      passportDraft: BatteryPassportPayload;
      manualWcagHtml: string;
      blockingFields: string[];
    };

    expect(json.ok).toBe(true);
    expect(json.status).toBe("LOCKED_PRE_SHIPMENT");
    expect(json.operatorConfirmed).toBe(false);

    // Extracted explicit figures are populated accurately
    const pf = json.passportDraft.public_fields;
    expect(pf.battery_mass_kg.value).toBe(24.5);
    expect(pf.rated_capacity_ah.value).toBe(50);
    expect(pf.energy_capacity_kwh.value).toBe(2.56);
    expect(pf.nominal_voltage_v.value).toBe(51.2);
    expect(pf.chemistry.value).toContain("LiFePO4");

    // STRICT TRUTHFULNESS INVARIANT: Missing lab numbers MUST remain null with concrete missing_reason!
    expect(pf.carbon_footprint_kg_co2e_per_kwh.value).toBeNull();
    expect(pf.carbon_footprint_kg_co2e_per_kwh.operator_confirmed).toBe(false);
    expect(pf.carbon_footprint_kg_co2e_per_kwh.missing_reason).toMatch(/ISO 14067|Art\. 7/i);

    expect(pf.recycled_content_shares_pct.value).toBeNull();
    expect(pf.recycled_content_shares_pct.operator_confirmed).toBe(false);
    expect(pf.recycled_content_shares_pct.missing_reason).toMatch(/recycled|Art\. 8/i);

    expect(canTransitionToPublished(json.passportDraft)).toBe(false);
    expect(json.blockingFields).toContain("public_fields.carbon_footprint_kg_co2e_per_kwh");
    expect(json.blockingFields).toContain("public_fields.recycled_content_shares_pct");

    // Verify D1 persistence row is LOCKED_PRE_SHIPMENT with operator_confirmed = 0
    const dbRow = await env.DB_EU.prepare("SELECT * FROM dpp_models WHERE gtin14 = ?")
      .bind(VALID_GTIN14)
      .first<{ status: string; operator_confirmed: number; manual_wcag_html: string }>();
    expect(dbRow?.status).toBe("LOCKED_PRE_SHIPMENT");
    expect(dbRow?.operator_confirmed).toBe(0);

    // Verify compiled WCAG 2.2 AA HTML5 manual & bilingual BFSG § 14 Barrierefreiheitserklärung
    const manualHtml = json.manualWcagHtml;
    expect(manualHtml).toContain('<!DOCTYPE html>\n<html lang="de">');
    expect(manualHtml).toContain("<header>");
    expect(manualHtml).toContain("<main id=\"hauptinhalt\">");
    expect(manualHtml).toContain('nav aria-label="Inhaltsverzeichnis des Batteriehandbuchs"');
    expect(manualHtml).toContain('<th scope="col">');
    expect(manualHtml).toContain(":focus-visible");
    expect(manualHtml).toContain("min-width: 24px; min-height: 24px");
    expect(manualHtml).toContain("Barrierefreiheitserklärung");
    expect(manualHtml).toContain("BFSG");
    expect(manualHtml).toContain("EN 301 549");
    expect(manualHtml).toContain("Accessibility Statement");
    expect(manualHtml).toContain("35%");

    const wcagCheck = auditWcagHtml(manualHtml);
    expect(wcagCheck.passedChecks).toBe(6);
    expect(wcagCheck.totalChecks).toBe(6);
    expect(wcagCheck.issueCounts.errors).toBe(0);
    expect(wcagCheck.issueCounts.warnings).toBe(0);

    // Verify live Gemini REST fetch branch & system prompt contract
    expect(GEMINI_DPP_EXTRACTION_SYSTEM_PROMPT).toContain("NEVER fabricate");
    let calledUrl = "";
    const liveResult = await extractBatteryPassportFromPdf({
      pdfBytes,
      tenantId: "tenant_alpenvolt_de",
      gtin: VALID_GTIN14,
      env: { ...env, GEMINI_API_KEY: "test-gemini-key" },
      forceLiveGemini: true,
      fetchFn: (async (input: RequestInfo | URL) => {
        calledUrl = String(input);
        return new Response(
          JSON.stringify({
            candidates: [
              {
                content: {
                  parts: [
                    {
                      text: JSON.stringify({
                        brand_name: "AlpenVolt",
                        model_name: "BalkonSpeicher LFP-2560",
                        public_fields: {
                          carbon_footprint_kg_co2e_per_kwh: {
                            value: null,
                            missing_reason: "Absent from UN38.3 report",
                            operator_confirmed: true, // Sanitizer must reset to false!
                          },
                        },
                      }),
                    },
                  ],
                },
              },
            ],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        );
      }) as typeof fetch,
    });
    expect(calledUrl).toBe(GEMINI_MULTIMODAL_ENDPOINT);
    expect(liveResult.extractionMode).toBe("gemini-2.5-flash-live");
    expect(
      liveResult.passportDraft.public_fields.carbon_footprint_kg_co2e_per_kwh.value
    ).toBeNull();
    expect(
      liveResult.passportDraft.public_fields.carbon_footprint_kg_co2e_per_kwh.operator_confirmed
    ).toBe(false);
  });

  it("exports Self-Custody Escape Hatch .zip with PUBLIC-only JSON-LD, Nov 2026 llms.txt v2.1 (no ## Optional), and executes standalone worker.js fetch() in-process", async () => {
    const restrictedSecret = "PROPRIETARY-CATHODE-FORMULA-NDA-SECRET-991";
    const authoritySecret = "AUTHORITY-ONLY-NOTIFIED-BODY-REPORT-772";

    const draft = createInitialWorkspaceDraftPayload();
    const seededPassport: BatteryPassportPayload = {
      ...draft,
      tenant_id: "tenant_alpenvolt_de",
      model_id: "mdl_escape_01",
      gtin14: VALID_GTIN14,
      status: "PUBLISHED",
      operator_confirmed: true,
      economic_operator_tos_accepted: true,
      legitimate_interest_fields: {
        ...draft.legitimate_interest_fields,
        detailed_composition_bom: {
          value: restrictedSecret,
          visibility_tier: "LEGITIMATE_INTEREST",
          confidence_score: 1,
          missing_reason: null,
          operator_confirmed: true,
          external_vault_url: "https://vault.alpenvolt-nda.eu/bom-991",
        },
      },
      authority_fields: {
        test_reports_compliance_proof: {
          value: authoritySecret,
          visibility_tier: "AUTHORITY",
          confidence_score: 1,
          missing_reason: null,
          operator_confirmed: true,
          external_vault_url: "https://vault.alpenvolt-nda.eu/un38-3-772",
        },
      },
    };

    await env.DB_EU.prepare(
      `INSERT INTO dpp_models (
        model_id,
        tenant_id,
        gtin14,
        regulatory_mode,
        public_json,
        restricted_json,
        authority_json,
        manual_wcag_html,
        operator_confirmed,
        status
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
      .bind(
        seededPassport.model_id,
        seededPassport.tenant_id,
        seededPassport.gtin14,
        seededPassport.regulatory_mode,
        JSON.stringify({
          ...seededPassport.public_fields,
          public_fields: seededPassport.public_fields,
          brand_name: seededPassport.brand_name,
          model_name: seededPassport.model_name,
          battery_category: seededPassport.battery_category,
          eu_operator_name: seededPassport.eu_operator_name,
          eu_operator_address: seededPassport.eu_operator_address,
          eu_operator_impressum_url: seededPassport.eu_operator_impressum_url,
        }),
        JSON.stringify(seededPassport.legitimate_interest_fields),
        JSON.stringify(seededPassport.authority_fields),
        null,
        1,
        "PUBLISHED"
      )
      .run();

    await env.DB_EU.prepare(
      `INSERT INTO dpp_units (
        unit_id,
        model_id,
        gtin14,
        identifier_type,
        identifier_value,
        lifecycle_status
      ) VALUES (?, ?, ?, ?, ?, ?)`
    )
      .bind(
        "unit_sn_9001",
        seededPassport.model_id,
        VALID_GTIN14,
        "SERIAL",
        "SN-9001",
        "ORIGINAL"
      )
      .run();

    const escapeRes = await getEscapeHatch(
      new Request(
        `https://siteready.agiscorecard.com/api/dpp/escape-hatch?gtin=${VALID_GTIN14}`,
        {
          headers: { "x-license-key": TEST_LICENSE_KEY },
        }
      )
    );
    expect(escapeRes.status).toBe(200);
    expect(escapeRes.headers.get("Content-Type")).toBe("application/zip");

    const zipBytes = new Uint8Array(await escapeRes.arrayBuffer());
    const unpacked = unzipSync(zipBytes);
    const paths = Object.keys(unpacked);

    expect(paths).toContain("worker.js");
    expect(paths).toContain("wrangler.jsonc");
    expect(paths).toContain("README-DEPLOY.md");
    expect(paths).toContain("llms.txt");
    expect(paths).toContain("llms-full.txt");
    expect(paths).toContain("manual/index.html");
    expect(paths).toContain(`public/01/${VALID_GTIN14}/21/SN-9001/index.html`);
    expect(paths).toContain(`public/01/${VALID_GTIN14}/21/SN-9001/passport.jsonld`);

    // Verify Nov 2026 llmstxt.org v2.1 compliance & ZERO `## Optional`
    const llmsTxt = strFromU8(unpacked["llms.txt"]!);
    expect(llmsTxt).toMatch(/^# /);
    expect(llmsTxt).toContain("\n> ");
    expect(llmsTxt).toContain("Base URL: https://id.alpenvolt-storage.de");
    expect(llmsTxt).toContain(`(/01/${VALID_GTIN14}/21/SN-9001)`);
    expect(llmsTxt).not.toMatch(/##\s+Optional/i);

    const readmeDeploy = strFromU8(unpacked["README-DEPLOY.md"]!);
    expect(readmeDeploy).toContain("wrangler");
    expect(readmeDeploy).toContain("CNAME");

    // Verify PUBLIC-only RBAC isolation across every single exported file in the Escape Hatch ZIP
    for (const [filePath, fileBytes] of Object.entries(unpacked)) {
      const content = strFromU8(fileBytes);
      expect(content, `Secret BOM leaked in ${filePath}`).not.toContain(restrictedSecret);
      expect(content, `Secret Authority report leaked in ${filePath}`).not.toContain(
        authoritySecret
      );
      expect(content, `Vault URL leaked in ${filePath}`).not.toContain(
        "vault.alpenvolt-nda.eu"
      );
    }

    // Execute standalone `worker.js` exported `fetch(request)` handler in-process!
    const workerSource = strFromU8(unpacked["worker.js"]!);
    const workerDataUrl = `data:text/javascript;base64,${Buffer.from(workerSource, "utf-8").toString("base64")}`;
    const workerModule = (await import(workerDataUrl)) as {
      fetch: (req: Request) => Promise<Response>;
      default: { fetch: (req: Request) => Promise<Response> };
    };

    expect(typeof workerModule.fetch).toBe("function");
    expect(typeof workerModule.default.fetch).toBe("function");

    // A) HTML content negotiation
    const htmlRes = await workerModule.default.fetch(
      new Request(`https://id.alpenvolt-storage.de/01/${VALID_GTIN14}/21/SN-9001`, {
        headers: { Accept: "text/html,application/xhtml+xml" },
      })
    );
    expect(htmlRes.status).toBe(200);
    expect(htmlRes.headers.get("Content-Type")).toContain("text/html");
    expect(htmlRes.headers.get("Set-Cookie")).toBeNull();
    expect(htmlRes.headers.get("Content-Security-Policy")).toContain("default-src 'self'");
    const servedHtml = await htmlRes.text();
    expect(servedHtml).toContain("AlpenVolt");
    expect(servedHtml).not.toContain(restrictedSecret);
    expect(auditWcagHtml(servedHtml).issueCounts.errors).toBe(0);

    // B) Accept: application/ld+json content negotiation
    const jsonLdRes = await workerModule.fetch(
      new Request(`https://id.alpenvolt-storage.de/01/${VALID_GTIN14}/21/SN-9001`, {
        headers: { Accept: "application/ld+json" },
      })
    );
    expect(jsonLdRes.status).toBe(200);
    expect(jsonLdRes.headers.get("Content-Type")).toContain("application/ld+json");
    expect(jsonLdRes.headers.get("Set-Cookie")).toBeNull();
    const jsonLdDoc = (await jsonLdRes.json()) as {
      gtin14: string;
      visibilityTier: string;
      identifierValue: string;
      legitimate_interest_fields?: unknown;
      authority_fields?: unknown;
    };
    expect(jsonLdDoc.gtin14).toBe(VALID_GTIN14);
    expect(jsonLdDoc.visibilityTier).toBe("PUBLIC");
    expect(jsonLdDoc.identifierValue).toBe("SN-9001");
    expect(jsonLdDoc.legitimate_interest_fields).toBeUndefined();
    expect(jsonLdDoc.authority_fields).toBeUndefined();

    // C) /llms.txt route on standalone worker
    const workerLlmsRes = await workerModule.fetch(
      new Request("https://id.alpenvolt-storage.de/llms.txt")
    );
    expect(workerLlmsRes.status).toBe(200);
    expect(await workerLlmsRes.text()).toBe(llmsTxt);

    // D) Invalid GTIN check digit on standalone worker returns 400
    const workerBadGtin = await workerModule.fetch(
      new Request(`https://id.alpenvolt-storage.de/01/${INVALID_GTIN14}/21/SN-9001`)
    );
    expect(workerBadGtin.status).toBe(400);
  });

  it("renders Trilingual Engineer Workspace SSR (中文释义 | EN Regulatory Field | DE Public View) and keeps Publish disabled until canTransitionToPublished === true", () => {
    // 1. Default draft has null lab fields -> Publish button MUST be disabled and red missing_reason badges rendered
    const ssrBlockedHtml = renderWorkspacePageSsrHtml();
    expect(ssrBlockedHtml).toContain("中文释义");
    expect(ssrBlockedHtml).toContain("EN Regulatory Field");
    expect(ssrBlockedHtml).toContain("DE Public View");
    expect(ssrBlockedHtml).toContain("MISSING / NULL — BLOCKS PUBLISH");
    expect(ssrBlockedHtml).toContain("requires ISO 14067");
    expect(ssrBlockedHtml).toContain("external_vault_url");
    expect(ssrBlockedHtml).toContain("Economic Operator Liability");
    expect(ssrBlockedHtml).toContain("NOT as the statutory 10-year EU Economic Operator");
    expect(ssrBlockedHtml).toMatch(
      /<button[^>]*data-testid="publish-passport-button"[^>]*disabled=""/
    );

    // Verify full workspace markup passes automated WCAG 2.2 AA form-label & landmark checks
    const workspaceDoc = `<!DOCTYPE html><html lang="en"><head><title>Workspace</title></head><body>${ssrBlockedHtml}</body></html>`;
    const workspaceWcag = auditWcagHtml(workspaceDoc);
    expect(workspaceWcag.issueCounts.errors).toBe(0);

    // 2. Construct fully verified & confirmed payload (using HTTPS external_vault_url on NDA/Authority slots)
    const draft = createInitialWorkspaceDraftPayload();
    const confirmedPublic = { ...draft.public_fields };
    confirmedPublic.carbon_footprint_kg_co2e_per_kwh = {
      ...confirmedPublic.carbon_footprint_kg_co2e_per_kwh,
      value: 61.8,
      confidence_score: 1,
      missing_reason: null,
      operator_confirmed: true,
    };
    confirmedPublic.carbon_footprint_performance_class = {
      ...confirmedPublic.carbon_footprint_performance_class,
      value: "Class B",
      confidence_score: 1,
      missing_reason: null,
      operator_confirmed: true,
    };
    confirmedPublic.recycled_content_shares_pct = {
      ...confirmedPublic.recycled_content_shares_pct,
      value: { cobalt_pct: 0, lead_pct: 0, lithium_pct: 6.5, nickel_pct: 0 },
      confidence_score: 1,
      missing_reason: null,
      operator_confirmed: true,
    };
    for (const k of Object.keys(confirmedPublic) as Array<keyof typeof confirmedPublic>) {
      confirmedPublic[k] = {
        ...confirmedPublic[k],
        operator_confirmed: true,
      } as never;
    }

    const readyPayload: BatteryPassportPayload = {
      ...draft,
      operator_confirmed: true,
      economic_operator_tos_accepted: true,
      public_fields: confirmedPublic,
      legitimate_interest_fields: {
        detailed_composition_bom: {
          value: null,
          visibility_tier: "LEGITIMATE_INTEREST",
          confidence_score: null,
          missing_reason: null,
          operator_confirmed: true,
          external_vault_url: "https://vault.alpenvolt-nda.eu/dpp/bom-lfp2560",
        },
        disassembly_and_part_numbers: {
          value: null,
          visibility_tier: "LEGITIMATE_INTEREST",
          confidence_score: null,
          missing_reason: null,
          operator_confirmed: true,
          external_vault_url: "https://vault.alpenvolt-nda.eu/dpp/disassembly-lfp2560",
        },
        safety_measures_for_disassembly: {
          value: null,
          visibility_tier: "LEGITIMATE_INTEREST",
          confidence_score: null,
          missing_reason: null,
          operator_confirmed: true,
          external_vault_url: "https://vault.alpenvolt-nda.eu/dpp/hv-safety-lfp2560",
        },
      },
      authority_fields: {
        test_reports_compliance_proof: {
          value: null,
          visibility_tier: "AUTHORITY",
          confidence_score: null,
          missing_reason: null,
          operator_confirmed: true,
          external_vault_url: "https://vault.alpenvolt-nda.eu/dpp/un38-3-iec62619",
        },
      },
    };

    expect(canTransitionToPublished(readyPayload)).toBe(true);

    const ssrReadyHtml = renderWorkspacePageSsrHtml(readyPayload);
    expect(ssrReadyHtml).not.toMatch(
      /<button[^>]*data-testid="publish-passport-button"[^>]*disabled=""/
    );
  });
});
