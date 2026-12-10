import { strToU8, zipSync } from "fflate";
import { PDFDocument, StandardFonts, cmyk, degrees } from "pdf-lib";
import {
  DEFAULT_PHYSICAL_QR_MM,
  type QrMatrixWithQuietZone,
  buildValidatedGs1QrMatrix,
  renderPrintPreflightHtml,
  renderPrintPreflightPdf,
  renderQrCmykEps,
  renderQrHighContrastSvg,
} from "@/lib/dpp/cmyk-vector";
import { resolveDppEnv } from "@/lib/dpp/runtime";
import { checkGtmNegativeIcp } from "@/lib/gtm/human-intent-guard";
import { DEFAULT_SITE_ORIGIN, normalizeDomainSlug } from "@/lib/site-config";

export const dynamic = "force-dynamic";

export const SAMPLE_SPECIMEN_WATERMARK =
  "SAMPLE PREFLIGHT SPECIMEN — NOT FOR COMMERCIAL PACKAGING";
export const SAMPLE_SPECIMEN_WATERMARK_ASCII =
  "SAMPLE PREFLIGHT SPECIMEN - NOT FOR COMMERCIAL PACKAGING";
export const CANONICAL_SAMPLE_GTIN14 = "06291041500213";
export const CANONICAL_SAMPLE_SERIAL = "DEMO01";

const DETERMINISTIC_SPECIMEN_DATE = new Date("2026-01-01T00:00:00.000Z");

type SampleExportFormat = "pdf" | "eps" | "zip";

function jsonErrorNoCookie(body: unknown, status: number): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  headers.delete("set-cookie");
  return new Response(JSON.stringify(body), { status, headers });
}

function sanitizePsText(input: string): string {
  return input
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\\/g, "\\\\")
    .replace(/\(/g, "\\(")
    .replace(/\)/g, "\\)")
    .replace(/[^\x20-\x7E]/g, "-");
}

/**
 * Wraps the pure-CMYK K100 QR EPS (`0 0 0 1 setcmykcolor`, zero RGB) with an unobstructed
 * lower K100 specimen strip so pre-press engineers see the specimen disclaimer in Illustrator
 * while preserving the 4-module quiet zone above `y = 0`.
 */
export function buildWatermarkedSampleEps(
  matrix: QrMatrixWithQuietZone,
  domain: string,
  sizeMm = DEFAULT_PHYSICAL_QR_MM
): string {
  const baseEps = renderQrCmykEps(matrix, sizeMm);
  const bannerHeightPt = 16;

  // Expand %%BoundingBox and %%HiResBoundingBox downward by -bannerHeightPt so the 4-module QR quiet zone at [0..sizePt] stays untouched
  const withUpdatedBbox = baseEps
    .replace(
      /^%%BoundingBox:\s*0\s+0\s+(\d+)\s+(\d+)$/m,
      (_m, w, h) => `%%BoundingBox: 0 -${bannerHeightPt} ${w} ${h}`
    )
    .replace(
      /^%%HiResBoundingBox:\s*0\.0000\s+0\.0000\s+([0-9.]+)\s+([0-9.]+)$/m,
      (_m, w, h) =>
        `%%HiResBoundingBox: 0.0000 -${bannerHeightPt.toFixed(4)} ${w} ${h}`
    )
    .replace(
      "%%EndComments",
      [
        `%%SiteReadySpecimenDomain: (${sanitizePsText(domain)})`,
        `% Watermark: ${SAMPLE_SPECIMEN_WATERMARK}`,
        "%%EndComments",
      ].join("\n")
    );

  const widthMatch = /%%HiResBoundingBox:\s*0\.0000\s+-[0-9.]+\s+([0-9.]+)/.exec(
    withUpdatedBbox
  );
  const totalWidthPt = widthMatch ? Number.parseFloat(widthMatch[1]!) : 68.0315;

  const specimenPsBlock = [
    "% Pure CMYK K100 Specimen Preflight Strip (zero RGB operators)",
    "0 0 0 0 setcmykcolor",
    `0.0000 -${bannerHeightPt.toFixed(4)} ${totalWidthPt.toFixed(4)} ${bannerHeightPt.toFixed(4)} rectfill`,
    "0 0 0 1 setcmykcolor",
    "/Helvetica-Bold findfont 2.15 scalefont setfont",
    `1.5000 -5.5000 moveto (${sanitizePsText(SAMPLE_SPECIMEN_WATERMARK_ASCII)}) show`,
    "/Courier-Bold findfont 2.05 scalefont setfont",
    `1.5000 -11.5000 moveto (${sanitizePsText(`DOMAIN: ${domain} | GS1 (01) ${matrix.gtin14} (21) ${matrix.identifierValue}`)}) show`,
    "grestore",
  ].join("\n");

  return withUpdatedBbox.replace(/\ngrestore\n%%EOF/, `\n${specimenPsBlock}\n%%EOF`);
}

/**
 * Stamps the 1-page A4 pure-CMYK K100 Print Preflight PDF with a clear specimen header bar
 * and diagonal watermark using pure `cmyk(...)` process colors via `pdf-lib`.
 */
export async function buildWatermarkedSamplePdf(
  matrix: QrMatrixWithQuietZone,
  domain: string,
  sizeMm = DEFAULT_PHYSICAL_QR_MM
): Promise<Uint8Array> {
  const basePdfBytes = await renderPrintPreflightPdf({
    matrix,
    sizeMm,
    brandName: domain,
    modelName: `${CANONICAL_SAMPLE_SERIAL} (Specimen)`,
  });

  const pdfDoc = await PDFDocument.load(basePdfBytes);
  pdfDoc.setTitle(
    `${SAMPLE_SPECIMEN_WATERMARK} — ${domain} — ${matrix.hriCaption}`
  );
  pdfDoc.setSubject(
    `${SAMPLE_SPECIMEN_WATERMARK} | DeviceCMYK K100 (0,0,0,1) Preflight Proof for ${domain}`
  );
  pdfDoc.setKeywords([
    SAMPLE_SPECIMEN_WATERMARK,
    SAMPLE_SPECIMEN_WATERMARK_ASCII,
    domain,
    "CMYK K100",
    matrix.gtin14,
    CANONICAL_SAMPLE_SERIAL,
  ]);
  pdfDoc.setModificationDate(DETERMINISTIC_SPECIMEN_DATE);

  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const page = pdfDoc.getPages()[0]!;

  // Top specimen banner in pure CMYK (K100 text + CMYK alert border)
  page.drawRectangle({
    x: 40,
    y: 812,
    width: 515,
    height: 22,
    color: cmyk(0, 0.1, 0.25, 0),
    borderColor: cmyk(0, 0.85, 0.85, 0.15),
    borderWidth: 1.25,
  });

  page.drawText(
    `${SAMPLE_SPECIMEN_WATERMARK} (${domain})`,
    {
      x: 48,
      y: 819,
      size: 8.5,
      font: fontBold,
      color: cmyk(0, 0, 0, 1),
    }
  );

  // Subtle diagonal pure-K tint specimen stamp in page margin/footer zone
  page.drawText(SAMPLE_SPECIMEN_WATERMARK, {
    x: 72,
    y: 94,
    size: 13,
    font: fontBold,
    color: cmyk(0, 0, 0, 0.28),
    rotate: degrees(8),
  });

  page.drawText(
    `Zero-Gate CMYK K100 Separation Specimen for ${domain} — Reserve production GTIN route via $79 Pre-Shipment QR Lock.`,
    {
      x: 40,
      y: 36,
      size: 8,
      font: fontBold,
      color: cmyk(0, 0, 0, 1),
    }
  );

  return pdfDoc.save({ useObjectStreams: false });
}

function buildWatermarkedSampleSvg(
  matrix: QrMatrixWithQuietZone,
  domain: string,
  sizeMm = DEFAULT_PHYSICAL_QR_MM
): string {
  const baseSvg = renderQrHighContrastSvg(matrix, sizeMm);
  return baseSvg.replace(
    "</svg>",
    `  <!-- ${SAMPLE_SPECIMEN_WATERMARK} (${domain}) -->\n</svg>`
  );
}

export async function GET(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const rawDomainParam = url.searchParams.get("domain");

  let domain = "sample-smb-exporter.de";
  if (rawDomainParam !== null) {
    const trimmed = rawDomainParam.trim();
    if (!trimmed) {
      return jsonErrorNoCookie(
        {
          error: "domain query parameter cannot be empty.",
          code: "INVALID_DOMAIN",
        },
        400
      );
    }

    // Immediate Negative ICP Enterprise Exclusion -> HTTP 403
    const icpCheck = checkGtmNegativeIcp(trimmed);
    if (icpCheck.outOfScope) {
      return jsonErrorNoCookie(
        {
          error:
            icpCheck.reason ??
            "Excluded Tier-1 enterprise domain under SiteReady AI Negative ICP Mandate.",
          code: "ENTERPRISE_OUT_OF_SCOPE",
          matchedRule: icpCheck.matchedRule,
        },
        403
      );
    }

    const normalized = normalizeDomainSlug(trimmed);
    if (!normalized) {
      return jsonErrorNoCookie(
        {
          error: "Invalid public SMB domain parameter.",
          code: "INVALID_DOMAIN",
        },
        400
      );
    }
    domain = normalized;
  }

  const rawFormat = (url.searchParams.get("format") ?? "pdf").trim().toLowerCase();
  if (rawFormat !== "pdf" && rawFormat !== "eps" && rawFormat !== "zip") {
    return jsonErrorNoCookie(
      {
        error: 'Unsupported format parameter. Expected "pdf", "eps", or "zip".',
        code: "INVALID_FORMAT",
      },
      400
    );
  }
  const format: SampleExportFormat = rawFormat;

  const requestedGtin = url.searchParams.get("gtin")?.trim();
  const sampleGtin =
    requestedGtin === "04012345678901" || requestedGtin === CANONICAL_SAMPLE_GTIN14
      ? requestedGtin
      : CANONICAL_SAMPLE_GTIN14;

  const env = await resolveDppEnv();
  const origin = (
    env.PROD_BASE_URL?.trim() ||
    env.APP_URL?.trim() ||
    DEFAULT_SITE_ORIGIN
  ).replace(/\/+$/, "");

  const matrix = buildValidatedGs1QrMatrix({
    gtin: sampleGtin,
    identifierType: "SERIAL",
    identifierValue: CANONICAL_SAMPLE_SERIAL,
    origin,
    ecc: "M",
    sizeMm: DEFAULT_PHYSICAL_QR_MM,
    brandName: domain,
    modelName: `${CANONICAL_SAMPLE_SERIAL} Specimen`,
  });

  const commonHeaders: Record<string, string> = {
    "Cache-Control": "public, max-age=300",
    "X-Content-Type-Options": "nosniff",
    "X-Robots-Tag": "noindex, nofollow",
    "X-SiteReady-Specimen": SAMPLE_SPECIMEN_WATERMARK_ASCII,
  };

  if (format === "eps") {
    const epsText = buildWatermarkedSampleEps(matrix, domain);
    const headers = new Headers({
      ...commonHeaders,
      "Content-Type": "application/postscript; charset=utf-8",
      "Content-Disposition": `attachment; filename="siteready-${domain}-cmyk-k100-specimen.eps"`,
    });
    headers.delete("set-cookie");
    return new Response(epsText, { status: 200, headers });
  }

  if (format === "pdf") {
    const pdfBytes = await buildWatermarkedSamplePdf(matrix, domain);
    const headers = new Headers({
      ...commonHeaders,
      "Content-Type": "application/pdf",
      "Content-Disposition": `inline; filename="siteready-${domain}-cmyk-k100-specimen.pdf"`,
    });
    headers.delete("set-cookie");
    return new Response(pdfBytes as unknown as BodyInit, { status: 200, headers });
  }

  // format === "zip"
  const epsText = buildWatermarkedSampleEps(matrix, domain);
  const svgText = buildWatermarkedSampleSvg(matrix, domain);
  const pdfBytes = await buildWatermarkedSamplePdf(matrix, domain);
  const preflightHtml = renderPrintPreflightHtml({
    matrix,
    svgText,
    sizeMm: DEFAULT_PHYSICAL_QR_MM,
    brandName: `${domain} — ${SAMPLE_SPECIMEN_WATERMARK}`,
    modelName: CANONICAL_SAMPLE_SERIAL,
  });

  const zipBytes = zipSync(
    {
      "specimen-qr-cmyk-k100.eps": [
        strToU8(epsText),
        { level: 6, mtime: DETERMINISTIC_SPECIMEN_DATE },
      ],
      "specimen-print-preflight-sheet.pdf": [
        pdfBytes,
        { level: 6, mtime: DETERMINISTIC_SPECIMEN_DATE },
      ],
      "specimen-qr-high-contrast.svg": [
        strToU8(svgText),
        { level: 6, mtime: DETERMINISTIC_SPECIMEN_DATE },
      ],
      "specimen-print-preflight-sheet.html": [
        strToU8(preflightHtml),
        { level: 6, mtime: DETERMINISTIC_SPECIMEN_DATE },
      ],
    },
    { level: 6, mtime: DETERMINISTIC_SPECIMEN_DATE }
  );

  const headers = new Headers({
    ...commonHeaders,
    "Content-Type": "application/zip",
    "Content-Disposition": `attachment; filename="siteready-${domain}-cmyk-k100-specimen.zip"`,
  });
  headers.delete("set-cookie");
  return new Response(zipBytes as unknown as BodyInit, { status: 200, headers });
}
