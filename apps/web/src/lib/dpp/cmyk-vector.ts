import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { PDFDocument, StandardFonts, cmyk } from "pdf-lib";
import { encode } from "uqr";

export { PDFDocument, StandardFonts, strFromU8, unzipSync };
import {
  type Gs1IdentifierType,
  buildGs1DigitalLinkUrl,
  validateAndNormalizeGtin,
  validateGs1Identifier,
} from "@/lib/dpp/gs1";

/**
 * Pure-JS CMYK K100 Vector QR & Print Preflight Pack Compiler
 *
 * Regulation (EU) 2023/1542 Annex VI Part C & ISO/IEC 18004:
 * - Strict GS1 Modulo-10 & AI(21)/AI(10) validation BEFORE QR matrix creation
 * - Explicit 4-module quiet zone on all 4 sides
 * - Pure CMYK Key Black (`0 0 0 1 setcmykcolor` / `cmyk(0, 0, 0, 1)`) with ZERO RGB rich-black drift
 * - Minimum 12mm x 12mm physical battery casing print specification
 * - 100% Cloudflare Worker pure-JS runtime safe (zero canvas/sharp/fs/pdfkit)
 */

export const QUIET_ZONE_MODULES = 4;
export const MIN_PHYSICAL_QR_MM = 12;
export const DEFAULT_PHYSICAL_QR_MM = 24;
const PT_PER_MM = 72 / 25.4;
const DETERMINISTIC_ZIP_DATE = new Date("2026-01-01T00:00:00.000Z");

export type QrEccLevel = "M" | "Q";

export class Gs1PrintPackValidationError extends Error {
  readonly statusCode = 400;
  readonly code: string;

  constructor(message: string, code = "INVALID_GS1_IDENTIFIER") {
    super(message);
    this.name = "Gs1PrintPackValidationError";
    this.code = code;
  }
}

export interface CmykQrPrintPackInput {
  gtin: string;
  identifierType: Gs1IdentifierType;
  identifierValue: string;
  origin?: string;
  ecc?: QrEccLevel;
  sizeMm?: number;
  brandName?: string;
  modelName?: string;
}

export interface QrMatrixWithQuietZone {
  gs1Url: string;
  gtin14: string;
  identifierType: Gs1IdentifierType;
  identifierValue: string;
  hriCaption: string;
  ecc: QrEccLevel;
  version: number;
  coreModules: number;
  quietZoneModules: number;
  totalModules: number;
  /** Core matrix without border (`coreModules x coreModules`), `true` = dark K100 module */
  coreData: boolean[][];
  /** Padded matrix including 4-module quiet zone (`totalModules x totalModules`) */
  paddedData: boolean[][];
}

export interface CmykPrintPackArtifacts {
  matrix: QrMatrixWithQuietZone;
  sizeMm: number;
  epsText: string;
  svgText: string;
  preflightHtml: string;
  qrPdfBytes: Uint8Array;
  preflightPdfBytes: Uint8Array;
  zipBytes: Uint8Array;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizePostScriptLiteral(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/[^\x20-\x7E]/g, "?");
}

function sanitizeWinAnsiPdfText(raw: string): string {
  return raw.replace(/[^\x20-\x7E\xA0-\xFF]/g, "?");
}

/**
 * Validates GS1 GTIN check digit & AI(21)/AI(10) identifier BEFORE computing the
 * ISO/IEC 18004 QR matrix via `uqr` with an explicit 4-module quiet zone.
 */
export function buildValidatedGs1QrMatrix(input: CmykQrPrintPackInput): QrMatrixWithQuietZone {
  const gtinCheck = validateAndNormalizeGtin(input.gtin);
  if (!gtinCheck.valid || !gtinCheck.gtin14) {
    throw new Gs1PrintPackValidationError(
      gtinCheck.error ?? "Invalid GTIN Modulo-10 check digit.",
      "INVALID_GTIN"
    );
  }

  if (input.identifierType !== "SERIAL" && input.identifierType !== "BATCH") {
    throw new Gs1PrintPackValidationError(
      'identifierType must be "SERIAL" (AI 21) or "BATCH" (AI 10).',
      "INVALID_IDENTIFIER_TYPE"
    );
  }

  const idCheck = validateGs1Identifier(input.identifierValue, { alreadyDecoded: true });
  if (!idCheck.valid || !idCheck.decoded) {
    throw new Gs1PrintPackValidationError(
      idCheck.error ?? "Invalid GS1 AI(21)/AI(10) identifier.",
      "INVALID_GS1_AI_VALUE"
    );
  }

  const ecc: QrEccLevel = input.ecc === "Q" ? "Q" : "M";
  const origin = (input.origin ?? "https://siteready.agiscorecard.com").trim();

  let gs1Url: string;
  try {
    gs1Url = buildGs1DigitalLinkUrl({
      origin,
      gtin: gtinCheck.gtin14,
      identifierType: input.identifierType,
      identifierValue: idCheck.decoded,
    });
  } catch (err) {
    throw new Gs1PrintPackValidationError(
      err instanceof Error ? err.message : "Invalid GS1 Digital Link origin.",
      "INVALID_GS1_ORIGIN"
    );
  }

  const encoded = encode(gs1Url, {
    ecc,
    border: 0,
  });

  const coreModules = encoded.size;
  const quietZoneModules = QUIET_ZONE_MODULES;
  const totalModules = coreModules + quietZoneModules * 2;

  const paddedData: boolean[][] = Array.from({ length: totalModules }, () =>
    Array<boolean>(totalModules).fill(false)
  );

  for (let r = 0; r < coreModules; r++) {
    for (let c = 0; c < coreModules; c++) {
      if (encoded.data[r]?.[c]) {
        paddedData[r + quietZoneModules]![c + quietZoneModules] = true;
      }
    }
  }

  const aiCode = input.identifierType === "SERIAL" ? "21" : "10";
  const hriCaption = `(01) ${gtinCheck.gtin14} (${aiCode}) ${idCheck.decoded}`;

  return {
    gs1Url,
    gtin14: gtinCheck.gtin14,
    identifierType: input.identifierType,
    identifierValue: idCheck.decoded,
    hriCaption,
    ecc,
    version: encoded.version,
    coreModules,
    quietZoneModules,
    totalModules,
    coreData: encoded.data,
    paddedData,
  };
}

/**
 * Generates deterministic ASCII PostScript EPSF-3.0 using strictly CMYK process colors:
 * - Quiet zone substrate: `0 0 0 0 setcmykcolor`
 * - Dark QR modules: `0 0 0 1 setcmykcolor` (100% Key Black, 0% C/M/Y)
 * - Zero RGB operators anywhere in the output.
 */
export function renderQrCmykEps(
  matrix: QrMatrixWithQuietZone,
  sizeMm = DEFAULT_PHYSICAL_QR_MM
): string {
  const effectiveMm = Math.max(MIN_PHYSICAL_QR_MM, sizeMm);
  const totalSizePt = effectiveMm * PT_PER_MM;
  const modulePt = totalSizePt / matrix.totalModules;
  const bboxCeil = Math.ceil(totalSizePt);

  const lines: string[] = [
    "%!PS-Adobe-3.0 EPSF-3.0",
    `%%Title: (${sanitizePostScriptLiteral(`EU Battery DPP GS1 QR ${matrix.hriCaption}`)})`,
    "%%Creator: (SiteReady AI Pure-JS CMYK K100 Vector Compiler)",
    "%%CreationDate: (2026-01-01T00:00:00Z)",
    `%%BoundingBox: 0 0 ${bboxCeil} ${bboxCeil}`,
    `%%HiResBoundingBox: 0.0000 0.0000 ${totalSizePt.toFixed(4)} ${totalSizePt.toFixed(4)}`,
    "%%DocumentProcessColors: Black",
    "%%LanguageLevel: 2",
    "%%Pages: 0",
    `%%SiteReadyQuietZoneModules: ${matrix.quietZoneModules}`,
    `%%SiteReadyCoreModules: ${matrix.coreModules}`,
    `%%SiteReadyTotalModules: ${matrix.totalModules}`,
    `%%SiteReadyPhysicalMm: ${effectiveMm.toFixed(2)}`,
    "%%EndComments",
    "%%BeginProlog",
    "/m { rectfill } bind def",
    "%%EndProlog",
    "gsave",
    "% 4-module ISO/IEC 18004 quiet zone substrate (0% C, 0% M, 0% Y, 0% K)",
    "0 0 0 0 setcmykcolor",
    `0.0000 0.0000 ${totalSizePt.toFixed(4)} ${totalSizePt.toFixed(4)} rectfill`,
    "% Pure K100 Key Black modules (0% C, 0% M, 0% Y, 100% K)",
    "0 0 0 1 setcmykcolor",
  ];

  for (let row = 0; row < matrix.totalModules; row++) {
    const rowArr = matrix.paddedData[row]!;
    // PostScript Y-axis starts at bottom-left; QR row 0 is top
    const yPt = (matrix.totalModules - 1 - row) * modulePt;
    for (let col = 0; col < matrix.totalModules; col++) {
      if (!rowArr[col]) continue;
      const xPt = col * modulePt;
      lines.push(
        `${xPt.toFixed(4)} ${yPt.toFixed(4)} ${modulePt.toFixed(4)} ${modulePt.toFixed(4)} m`
      );
    }
  }

  lines.push("grestore", "%%EOF", "");
  return lines.join("\n");
}

/**
 * Generates a vector CMYK K100 PDF (`cmyk(0, 0, 0, 1)`) via `pdf-lib` with explicit 4-module quiet zone.
 */
export async function renderQrCmykPdf(
  matrix: QrMatrixWithQuietZone,
  sizeMm = DEFAULT_PHYSICAL_QR_MM
): Promise<Uint8Array> {
  const effectiveMm = Math.max(MIN_PHYSICAL_QR_MM, sizeMm);
  const totalSizePt = effectiveMm * PT_PER_MM;
  const modulePt = totalSizePt / matrix.totalModules;

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`EU Battery DPP CMYK K100 QR — ${matrix.hriCaption}`);
  pdfDoc.setSubject(
    `GS1 Digital Link ${matrix.gs1Url} | Quiet Zone: ${matrix.quietZoneModules} modules | Physical: ${effectiveMm}mm x ${effectiveMm}mm (min 12mm x 12mm)`
  );
  pdfDoc.setCreator("SiteReady AI Pure-JS CMYK Vector Compiler");
  pdfDoc.setProducer("SiteReady AI (pdf-lib pure CMYK K100)");
  pdfDoc.setCreationDate(DETERMINISTIC_ZIP_DATE);
  pdfDoc.setModificationDate(DETERMINISTIC_ZIP_DATE);

  const page = pdfDoc.addPage([totalSizePt, totalSizePt]);

  // White 4-module quiet-zone pad in pure CMYK(0,0,0,0)
  page.drawRectangle({
    x: 0,
    y: 0,
    width: totalSizePt,
    height: totalSizePt,
    color: cmyk(0, 0, 0, 0),
  });

  const k100 = cmyk(0, 0, 0, 1);
  for (let row = 0; row < matrix.totalModules; row++) {
    const rowArr = matrix.paddedData[row]!;
    const yPt = (matrix.totalModules - 1 - row) * modulePt;
    for (let col = 0; col < matrix.totalModules; col++) {
      if (!rowArr[col]) continue;
      page.drawRectangle({
        x: col * modulePt,
        y: yPt,
        width: modulePt,
        height: modulePt,
        color: k100,
      });
    }
  }

  return pdfDoc.save({ useObjectStreams: false });
}

/**
 * Generates crisp-edges high-contrast SVG with explicit 4-module quiet zone white background
 * and `#000000` vector modules.
 */
export function renderQrHighContrastSvg(
  matrix: QrMatrixWithQuietZone,
  sizeMm = DEFAULT_PHYSICAL_QR_MM
): string {
  const effectiveMm = Math.max(MIN_PHYSICAL_QR_MM, sizeMm);
  const pathSegments: string[] = [];

  for (let row = 0; row < matrix.totalModules; row++) {
    const rowArr = matrix.paddedData[row]!;
    for (let col = 0; col < matrix.totalModules; col++) {
      if (!rowArr[col]) continue;
      pathSegments.push(`M${col} ${row}h1v1h-1z`);
    }
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${matrix.totalModules} ${matrix.totalModules}" width="${effectiveMm}mm" height="${effectiveMm}mm" shape-rendering="crispEdges" role="img" aria-label="${escapeXml(`EU Battery Passport GS1 QR ${matrix.hriCaption}`)}">`,
    `  <title>${escapeXml(`EU Battery DPP GS1 QR ${matrix.hriCaption}`)}</title>`,
    `  <desc>${escapeXml(`ISO/IEC 18004 QR (${matrix.coreModules}x${matrix.coreModules} core + ${matrix.quietZoneModules}-module quiet zone = ${matrix.totalModules}x${matrix.totalModules} modules). Minimum print size: 12mm x 12mm.`)}</desc>`,
    `  <rect x="0" y="0" width="${matrix.totalModules}" height="${matrix.totalModules}" fill="#FFFFFF" data-quiet-zone-modules="${matrix.quietZoneModules}"/>`,
    `  <path d="${pathSegments.join("")}" fill="#000000"/>`,
    "</svg>",
    "",
  ].join("\n");
}

/**
 * Generates the 1-page HTML Print Preflight Sheet with:
 * - 4-module quiet-zone rulers
 * - Minimum `12mm x 12mm` physical dimension callout
 * - Human-readable `(01) GTIN (21)/(10)` HRI caption
 * - Dark vs. light battery casing contrast preview
 */
export function renderPrintPreflightHtml(params: {
  matrix: QrMatrixWithQuietZone;
  svgText: string;
  sizeMm?: number;
  brandName?: string;
  modelName?: string;
}): string {
  const { matrix, svgText } = params;
  const effectiveMm = Math.max(MIN_PHYSICAL_QR_MM, params.sizeMm ?? DEFAULT_PHYSICAL_QR_MM);
  const productLabel = [params.brandName, params.modelName].filter(Boolean).join(" · ") || "EU Battery SKU";

  return [
    "<!DOCTYPE html>",
    '<html lang="en">',
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    `  <title>${escapeXml(`Print Preflight Sheet — ${matrix.hriCaption}`)}</title>`,
    "  <style>",
    "    * { box-sizing: border-box; }",
    "    body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; margin: 0; padding: 24px; color: #0f172a; background: #f8fafc; line-height: 1.5; }",
    "    .sheet { max-width: 860px; margin: 0 auto; background: #ffffff; border: 2px solid #0f172a; border-radius: 12px; padding: 28px; }",
    "    .badge-row { display: flex; flex-wrap: wrap; gap: 10px; margin-bottom: 16px; }",
    "    .badge { font-size: 12px; font-weight: 700; padding: 4px 10px; border-radius: 999px; border: 1px solid #0f172a; background: #f1f5f9; }",
    "    .badge-k100 { background: #0f172a; color: #ffffff; }",
    "    h1 { font-size: 22px; margin: 0 0 6px; }",
    "    h2 { font-size: 16px; margin: 20px 0 10px; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; }",
    "    .callout { border: 2px solid #b91c1c; background: #fef2f2; color: #7f1d1d; padding: 12px 16px; border-radius: 8px; font-weight: 600; margin: 14px 0; }",
    "    .ruler-stage { display: inline-flex; flex-direction: column; align-items: center; padding: 16px; border: 1px dashed #334155; border-radius: 8px; background: #f8fafc; }",
    "    .ruler-label { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 12px; color: #1e293b; font-weight: 700; margin: 4px 0; }",
    "    .qr-box { width: 164px; height: 164px; border: 2px dashed #2563eb; display: flex; align-items: center; justify-content: center; background: #ffffff; }",
    "    .qr-box svg { width: 100%; height: 100%; display: block; }",
    "    .hri { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 14px; font-weight: 700; background: #f1f5f9; padding: 8px 12px; border-radius: 6px; border: 1px solid #94a3b8; display: inline-block; margin-top: 8px; }",
    "    .casing-grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 18px; margin-top: 12px; }",
    "    .casing-card { border-radius: 10px; padding: 18px; border: 1px solid #64748b; display: flex; flex-direction: column; align-items: center; gap: 10px; }",
    "    .casing-light { background: #f1f5f9; color: #0f172a; }",
    "    .casing-dark { background: #111827; color: #f8fafc; }",
    "    .casing-qr { width: 132px; height: 132px; }",
    "    .casing-qr svg { width: 100%; height: 100%; display: block; }",
    "    table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 13px; }",
    "    th, td { text-align: left; padding: 8px 10px; border: 1px solid #cbd5e1; }",
    "    th { background: #f8fafc; font-weight: 700; }",
    "  </style>",
    "</head>",
    "<body>",
    '  <main class="sheet">',
    '    <div class="badge-row">',
    '      <span class="badge badge-k100">CMYK K100 (0% C · 0% M · 0% Y · 100% K)</span>',
    '      <span class="badge">Regulation (EU) 2023/1542 Annex VI</span>',
    `      <span class="badge">ISO/IEC 18004 ECC ${escapeXml(matrix.ecc)} · v${matrix.version}</span>`,
    "    </div>",
    `    <h1>EU Battery Digital Product Passport — Packaging Print Preflight Sheet</h1>`,
    `    <p><strong>Product:</strong> ${escapeXml(productLabel)} &nbsp;|&nbsp; <strong>Target Print Dimension:</strong> ${effectiveMm}mm x ${effectiveMm}mm</p>`,
    '    <div class="callout">',
    "      MANDATORY PHYSICAL DIMENSION &amp; QUIET ZONE FLOOR: Minimum <strong>12mm x 12mm</strong> printed QR size on battery casing/nameplate with an unobstructed <strong>4-module quiet zone</strong> (4X white margin on all 4 sides). Print dark modules strictly on the Black (K100) plate to eliminate 4-color registration blur.",
    "    </div>",
    "    <h2>1. 4-Module Quiet-Zone Ruler &amp; Human-Readable Interpretation (HRI)</h2>",
    '    <div class="ruler-stage">',
    `      <div class="ruler-label">TOP QUIET ZONE: ${matrix.quietZoneModules} MODULES (4X CLEAR MARGIN)</div>`,
    `      <div class="qr-box">${svgText.trim()}</div>`,
    `      <div class="ruler-label">LEFT / RIGHT / BOTTOM QUIET ZONE: ${matrix.quietZoneModules} MODULES (${matrix.coreModules}x${matrix.coreModules} CORE -> ${matrix.totalModules}x${matrix.totalModules} TOTAL)</div>`,
    `      <div class="hri" aria-label="GS1 Human Readable Interpretation">${escapeXml(matrix.hriCaption)}</div>`,
    "    </div>",
    "    <h2>2. Dark vs. Light Battery Casing Contrast Preview</h2>",
    '    <div class="casing-grid">',
    '      <section class="casing-card casing-light" aria-label="Light battery casing contrast preview">',
    "        <strong>Light Brushed-Aluminum Casing (#F1F5F9)</strong>",
    `        <div class="casing-qr">${svgText.trim()}</div>`,
    `        <span>${escapeXml(matrix.hriCaption)}</span>`,
    "        <small>Contrast ratio &gt; 16:1 · Pure K100 key plate</small>",
    "      </section>",
    '      <section class="casing-card casing-dark" aria-label="Dark battery casing contrast preview">',
    "        <strong>Dark Anthracite Battery Casing (#111827)</strong>",
    `        <div class="casing-qr">${svgText.trim()}</div>`,
    `        <span>${escapeXml(matrix.hriCaption)}</span>`,
    "        <small>Mandatory 4-module white quiet-zone knockout pad prevents finder-pattern inversion failure</small>",
    "      </section>",
    "    </div>",
    "    <h2>3. Pre-Press Verification Parameters</h2>",
    "    <table>",
    "      <thead>",
    "        <tr>",
    '          <th scope="col">Parameter</th>',
    '          <th scope="col">Specification</th>',
    "        </tr>",
    "      </thead>",
    "      <tbody>",
    `        <tr><td>GS1 Digital Link URI</td><td><code>${escapeXml(matrix.gs1Url)}</code></td></tr>`,
    `        <tr><td>GS1 HRI Caption</td><td><code>${escapeXml(matrix.hriCaption)}</code></td></tr>`,
    `        <tr><td>Minimum Physical Dimension</td><td><strong>12mm x 12mm</strong> (configured export: ${effectiveMm}mm x ${effectiveMm}mm)</td></tr>`,
    `        <tr><td>Quiet Zone Geometry</td><td><strong>4-module quiet zone</strong> on all four sides (${matrix.coreModules} core + 8 border = ${matrix.totalModules} modules)</td></tr>`,
    "        <tr><td>Process Ink Separation</td><td><strong>CMYK K100</strong> (<code>0 0 0 1 setcmykcolor</code>) — 0% Cyan, 0% Magenta, 0% Yellow</td></tr>",
    "      </tbody>",
    "    </table>",
    "  </main>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

function drawQrOnPdfPage(params: {
  page: Awaited<ReturnType<typeof PDFDocument.create>> extends PDFDocument
    ? ReturnType<PDFDocument["addPage"]>
    : never;
  matrix: QrMatrixWithQuietZone;
  originX: number;
  originY: number;
  boxSizePt: number;
}): void {
  const { page, matrix, originX, originY, boxSizePt } = params;
  const modPt = boxSizePt / matrix.totalModules;

  // White 4-module quiet-zone pad
  page.drawRectangle({
    x: originX,
    y: originY,
    width: boxSizePt,
    height: boxSizePt,
    color: cmyk(0, 0, 0, 0),
  });

  const k100 = cmyk(0, 0, 0, 1);
  for (let row = 0; row < matrix.totalModules; row++) {
    const rowArr = matrix.paddedData[row]!;
    const y = originY + (matrix.totalModules - 1 - row) * modPt;
    for (let col = 0; col < matrix.totalModules; col++) {
      if (!rowArr[col]) continue;
      page.drawRectangle({
        x: originX + col * modPt,
        y,
        width: modPt,
        height: modPt,
        color: k100,
      });
    }
  }
}

/**
 * Generates a 1-page A4 vector PDF Print Preflight Sheet via `pdf-lib` using pure CMYK colors,
 * embedding 4-module quiet-zone rulers, minimum `12mm x 12mm` physical dimension callout,
 * `(01) GTIN (21)/(10)` HRI caption, and dark vs. light battery casing contrast preview.
 */
export async function renderPrintPreflightPdf(params: {
  matrix: QrMatrixWithQuietZone;
  sizeMm?: number;
  brandName?: string;
  modelName?: string;
}): Promise<Uint8Array> {
  const { matrix } = params;
  const effectiveMm = Math.max(MIN_PHYSICAL_QR_MM, params.sizeMm ?? DEFAULT_PHYSICAL_QR_MM);
  const productLabel = sanitizeWinAnsiPdfText(
    [params.brandName, params.modelName].filter(Boolean).join(" - ") || "EU Battery SKU"
  );

  const pdfDoc = await PDFDocument.create();
  pdfDoc.setTitle(`EU Battery DPP Print Preflight Sheet - ${matrix.hriCaption}`);
  pdfDoc.setSubject(
    `Minimum 12mm x 12mm physical QR dimension | 4-module quiet zone | CMYK K100 (0,0,0,1) | ${matrix.hriCaption}`
  );
  pdfDoc.setCreator("SiteReady AI Pure-JS CMYK Preflight Compiler");
  pdfDoc.setProducer("SiteReady AI (pdf-lib)");
  pdfDoc.setCreationDate(DETERMINISTIC_ZIP_DATE);
  pdfDoc.setModificationDate(DETERMINISTIC_ZIP_DATE);

  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const fontMono = await pdfDoc.embedFont(StandardFonts.CourierBold);

  // Single A4 portrait page (595.28 x 841.89 pt)
  const page = pdfDoc.addPage([595.28, 841.89]);
  const black = cmyk(0, 0, 0, 1);
  const darkSlate = cmyk(0, 0, 0, 0.88);
  const midGray = cmyk(0, 0, 0, 0.45);
  const lightGray = cmyk(0, 0, 0, 0.08);
  const alertRed = cmyk(0, 0.85, 0.85, 0.15);

  page.drawText("EU Battery DPP - Packaging Print Preflight Sheet", {
    x: 40,
    y: 792,
    size: 18,
    font: fontBold,
    color: black,
  });

  page.drawText(
    `Regulation (EU) 2023/1542 Annex VI | CMYK K100 (0% C, 0% M, 0% Y, 100% K) | Product: ${productLabel}`,
    {
      x: 40,
      y: 772,
      size: 9.5,
      font: fontRegular,
      color: darkSlate,
    }
  );

  // Mandatory 12mm x 12mm & 4-module quiet zone callout box
  page.drawRectangle({
    x: 40,
    y: 716,
    width: 515,
    height: 44,
    color: cmyk(0, 0.08, 0.08, 0),
    borderColor: alertRed,
    borderWidth: 1.5,
  });

  page.drawText(
    "MANDATORY FLOOR: Minimum 12mm x 12mm physical dimension + 4-module quiet zone (4X margin).",
    {
      x: 50,
      y: 742,
      size: 10,
      font: fontBold,
      color: alertRed,
    }
  );
  page.drawText(
    `Configured export size: ${effectiveMm}mm x ${effectiveMm}mm | Matrix: ${matrix.coreModules}x${matrix.coreModules} core + 4-module quiet zone = ${matrix.totalModules}x${matrix.totalModules} total`,
    {
      x: 50,
      y: 726,
      size: 9,
      font: fontRegular,
      color: black,
    }
  );

  // Section 1: Quiet-zone ruler diagram
  page.drawText("1. 4-Module Quiet-Zone Ruler & Human-Readable Interpretation (HRI)", {
    x: 40,
    y: 690,
    size: 12,
    font: fontBold,
    color: black,
  });

  page.drawRectangle({
    x: 40,
    y: 492,
    width: 515,
    height: 188,
    color: lightGray,
    borderColor: midGray,
    borderWidth: 1,
  });

  drawQrOnPdfPage({
    page,
    matrix,
    originX: 64,
    originY: 522,
    boxSizePt: 132,
  });

  // Outer ruler ticks around the QR box
  page.drawRectangle({
    x: 64,
    y: 522,
    width: 132,
    height: 132,
    borderColor: midGray,
    borderWidth: 0.75,
  });
  page.drawText("4-module quiet zone (TOP / BOTTOM / LEFT / RIGHT)", {
    x: 64,
    y: 660,
    size: 8.5,
    font: fontBold,
    color: black,
  });

  page.drawText("GS1 HRI Caption:", {
    x: 220,
    y: 632,
    size: 10,
    font: fontBold,
    color: black,
  });
  page.drawText(sanitizeWinAnsiPdfText(matrix.hriCaption), {
    x: 220,
    y: 614,
    size: 12,
    font: fontMono,
    color: black,
  });
  page.drawText("Encoded GS1 Digital Link URL:", {
    x: 220,
    y: 590,
    size: 9.5,
    font: fontBold,
    color: black,
  });
  page.drawText(sanitizeWinAnsiPdfText(matrix.gs1Url.slice(0, 62)), {
    x: 220,
    y: 575,
    size: 8.5,
    font: fontMono,
    color: darkSlate,
  });
  if (matrix.gs1Url.length > 62) {
    page.drawText(sanitizeWinAnsiPdfText(matrix.gs1Url.slice(62, 124)), {
      x: 220,
      y: 563,
      size: 8.5,
      font: fontMono,
      color: darkSlate,
    });
  }
  page.drawText(
    `ISO/IEC 18004 ECC ${matrix.ecc} (Version ${matrix.version}) | Pure K100 Black Plate (0 0 0 1 CMYK)`,
    {
      x: 220,
      y: 540,
      size: 8.5,
      font: fontRegular,
      color: black,
    }
  );
  page.drawText("Minimum physical print dimension: 12mm x 12mm", {
    x: 220,
    y: 524,
    size: 9,
    font: fontBold,
    color: black,
  });

  // Section 2: Dark vs. Light Battery Casing Contrast Preview
  page.drawText("2. Dark vs. Light Battery Casing Contrast Preview", {
    x: 40,
    y: 464,
    size: 12,
    font: fontBold,
    color: black,
  });

  // Light casing preview card
  page.drawRectangle({
    x: 40,
    y: 250,
    width: 248,
    height: 202,
    color: cmyk(0, 0, 0, 0.06),
    borderColor: midGray,
    borderWidth: 1,
  });
  page.drawText("Light Brushed-Aluminum Casing", {
    x: 56,
    y: 432,
    size: 10,
    font: fontBold,
    color: black,
  });
  drawQrOnPdfPage({
    page,
    matrix,
    originX: 104,
    originY: 298,
    boxSizePt: 120,
  });
  page.drawText(sanitizeWinAnsiPdfText(matrix.hriCaption), {
    x: 56,
    y: 276,
    size: 8.5,
    font: fontMono,
    color: black,
  });
  page.drawText("K100 black on white substrate (>16:1 contrast)", {
    x: 56,
    y: 260,
    size: 8,
    font: fontRegular,
    color: darkSlate,
  });

  // Dark casing preview card
  page.drawRectangle({
    x: 307,
    y: 250,
    width: 248,
    height: 202,
    color: cmyk(0, 0, 0, 0.92),
    borderColor: black,
    borderWidth: 1,
  });
  page.drawText("Dark Anthracite Battery Casing", {
    x: 323,
    y: 432,
    size: 10,
    font: fontBold,
    color: cmyk(0, 0, 0, 0),
  });
  drawQrOnPdfPage({
    page,
    matrix,
    originX: 371,
    originY: 298,
    boxSizePt: 120,
  });
  page.drawText(sanitizeWinAnsiPdfText(matrix.hriCaption), {
    x: 323,
    y: 276,
    size: 8.5,
    font: fontMono,
    color: cmyk(0, 0, 0, 0),
  });
  page.drawText("Mandatory 4-module white quiet-zone pad preserved", {
    x: 323,
    y: 260,
    size: 8,
    font: fontRegular,
    color: cmyk(0, 0, 0, 0.12),
  });

  // Footer pre-press checklist
  page.drawText("3. Packaging Print-House Sign-off Checklist", {
    x: 40,
    y: 222,
    size: 11,
    font: fontBold,
    color: black,
  });
  const checklist = [
    "[ ] Verify artwork uses qr-cmyk-k100.eps or qr-cmyk-k100.pdf on 100% Black (K) channel only (0% C, 0% M, 0% Y).",
    "[ ] Confirm final printed QR code including 4-module quiet zone measures >= 12mm x 12mm on curved or flat casing.",
    "[ ] Print human-readable GS1 HRI caption adjacent to QR symbol for manual fallback entry if label is abraded.",
    "[ ] Scan physical pre-production sample under 300 lux shop lighting before mass thermal-transfer / laser run.",
  ];
  checklist.forEach((line, idx) => {
    page.drawText(line, {
      x: 44,
      y: 202 - idx * 18,
      size: 8.8,
      font: fontRegular,
      color: darkSlate,
    });
  });

  return pdfDoc.save({ useObjectStreams: false });
}

/**
 * Generates all Pure-JS CMYK K100 Print Pack deliverables and bundles them into a deterministic `.zip`:
 * - `qr-cmyk-k100.eps`
 * - `qr-cmyk-k100.pdf`
 * - `qr-high-contrast.svg`
 * - `print-preflight-sheet.html`
 * - `print-preflight-sheet.pdf`
 */
export async function generateCmykPrintPackZip(
  input: CmykQrPrintPackInput
): Promise<CmykPrintPackArtifacts> {
  if (input.sizeMm !== undefined && (!Number.isFinite(input.sizeMm) || input.sizeMm < MIN_PHYSICAL_QR_MM)) {
    throw new Gs1PrintPackValidationError(
      `Physical QR sizeMm must be >= ${MIN_PHYSICAL_QR_MM}mm (got ${String(input.sizeMm)}).`,
      "SIZE_BELOW_12MM_MINIMUM"
    );
  }

  // Validates GTIN Mod-10 check digit & GS1 AI(21)/AI(10) BEFORE QR generation
  const matrix = buildValidatedGs1QrMatrix(input);
  const sizeMm = input.sizeMm ?? DEFAULT_PHYSICAL_QR_MM;

  const epsText = renderQrCmykEps(matrix, sizeMm);
  const svgText = renderQrHighContrastSvg(matrix, sizeMm);
  const preflightHtml = renderPrintPreflightHtml({
    matrix,
    svgText,
    sizeMm,
    brandName: input.brandName,
    modelName: input.modelName,
  });
  const [qrPdfBytes, preflightPdfBytes] = await Promise.all([
    renderQrCmykPdf(matrix, sizeMm),
    renderPrintPreflightPdf({
      matrix,
      sizeMm,
      brandName: input.brandName,
      modelName: input.modelName,
    }),
  ]);

  const zipBytes = zipSync(
    {
      "qr-cmyk-k100.eps": [strToU8(epsText), { level: 6, mtime: DETERMINISTIC_ZIP_DATE }],
      "qr-cmyk-k100.pdf": [qrPdfBytes, { level: 6, mtime: DETERMINISTIC_ZIP_DATE }],
      "qr-high-contrast.svg": [strToU8(svgText), { level: 6, mtime: DETERMINISTIC_ZIP_DATE }],
      "print-preflight-sheet.html": [strToU8(preflightHtml), { level: 6, mtime: DETERMINISTIC_ZIP_DATE }],
      "print-preflight-sheet.pdf": [preflightPdfBytes, { level: 6, mtime: DETERMINISTIC_ZIP_DATE }],
    },
    { level: 6, mtime: DETERMINISTIC_ZIP_DATE }
  );

  return {
    matrix,
    sizeMm,
    epsText,
    svgText,
    preflightHtml,
    qrPdfBytes,
    preflightPdfBytes,
    zipBytes,
  };
}
