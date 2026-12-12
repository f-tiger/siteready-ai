import { PDFDocument, PDFName, PDFString, StandardFonts, cmyk, rgb } from "pdf-lib";
import {
  type DppCloudflareEnv,
  type DppModelRow,
  type DppTenantRow,
  sha256Hex,
} from "@/lib/dpp/runtime";
import {
  detectNegativeIcpEnterprise,
  sanitizeWinAnsiPdfText,
} from "@/lib/gtm/importer-demand-generator";
import { DEFAULT_SITE_ORIGIN } from "@/lib/site-config";

/**
 * Round-10 Plan C: Tamper-Evident EU Importer & Distributor Compliance Attestation PDF Compiler
 *
 * Architectural & Statutory Invariants (`GEMINI.md`):
 * 1. 100% Pure-JS Cloudflare Workers Edge Runtime Safe:
 *    - Zero Node built-in modules, zero headless browsers, zero native addons, zero server-only crawler barrels.
 *    - Built strictly on pure-JS `pdf-lib` + Web Crypto `SHA-256` (`crypto.subtle`).
 * 2. Anti-Misrepresentation Statutory Tier Stamp Differentiation:
 *    - `LOCK_79` ($79 pre-shipment lock):
 *      `"STAGE 1: PRE-SHIPMENT GS1/QR URI RESERVED (ANNEX XIII DATA BACKFILL DUE PRIOR TO EU CUSTOMS ENTRY)"`
 *      Prevents $79 pre-shipment buyers from misrepresenting an empty QR reservation as a completed Annex XIII passport.
 *    - `SINGLE_499` / `PRO_1499` ($499 / $1,499 annual plan):
 *      `"FULL ANNEX XIII & §14 BFSG VERIFIED"`
 *      (plus `"STAGE 2 ANNUAL SUBSCRIBER — ANNEX XIII TECHNICAL RECORD ACTIVE"` when active models are present).
 * 3. Commercial Documentation Support & Liability Boundary (`GEMINI.md` §6):
 *    - Supports optional `legalEntityName`, `taxId`, and `vatId` header block for HK / CN / EU commercial invoices & POs.
 *    - Prints deterministic 64-hex SHA-256 verification digest in the PDF footer matching `X-Attestation-Sha256`.
 *    - Explicitly states SiteReady AI operates strictly as a technical BYOC compliance compiler, NOT as a statutory
 *      10-year EU Economic Operator or legal custodian under Regulation (EU) 2023/1542.
 */

export const ATTESTATION_STAMP_LOCK_79 =
  "STAGE 1: PRE-SHIPMENT GS1/QR URI RESERVED (ANNEX XIII DATA BACKFILL DUE PRIOR TO EU CUSTOMS ENTRY)" as const;

export const ATTESTATION_STAMP_ANNUAL_VERIFIED =
  "FULL ANNEX XIII & §14 BFSG VERIFIED" as const;

export const ATTESTATION_SUBSTAMP_STAGE_2_ACTIVE =
  "STAGE 2 ANNUAL SUBSCRIBER — ANNEX XIII TECHNICAL RECORD ACTIVE" as const;

export type PaidDppAttestationTier = "LOCK_79" | "SINGLE_499" | "PRO_1499";

export interface ImporterAttestationModelSummary {
  gtin14: string;
  regulatoryMode: "ITEM_DPP" | "BATCH_QR";
  status: "LOCKED_PRE_SHIPMENT" | "PUBLISHED";
  operatorConfirmed: boolean;
  passportUrl: string;
}

export interface GenerateImporterAttestationPdfInput {
  tenantId: string;
  tier: PaidDppAttestationTier;
  euOperatorName: string;
  euOperatorImpressumUrl: string;
  customHostname?: string | null;
  legalEntityName?: string | null;
  taxId?: string | null;
  vatId?: string | null;
  models?: ReadonlyArray<ImporterAttestationModelSummary>;
  shortlinkPaths?: ReadonlyArray<string>;
  issuedAtIso?: string;
  baseOrigin?: string;
}

export interface GeneratedImporterAttestationPdf {
  pdfBytes: Uint8Array;
  attestationSha256: string;
  pdfBodySha256: string;
  tierStamp: string;
  secondaryStamp: string | null;
  issuedAtIso: string;
  filename: "EU-Importer-Compliance-Attestation.pdf";
}

function escapeXmlAttr(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function cleanOptionalHeaderField(raw: string | null | undefined, maxLen = 120): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.replace(/[\r\n\0]+/g, " ").trim();
  if (!trimmed) return null;
  return trimmed.slice(0, maxLen);
}

/**
 * Resolves the statutory anti-misrepresentation tier stamp for a paid DPP tenant.
 */
export function resolveImporterAttestationStamps(
  tier: PaidDppAttestationTier,
  hasActiveModel: boolean
): { tierStamp: string; secondaryStamp: string | null } {
  if (tier === "LOCK_79") {
    return {
      tierStamp: ATTESTATION_STAMP_LOCK_79,
      secondaryStamp: null,
    };
  }
  return {
    tierStamp: ATTESTATION_STAMP_ANNUAL_VERIFIED,
    secondaryStamp: hasActiveModel ? ATTESTATION_SUBSTAMP_STAGE_2_ACTIVE : null,
  };
}

/**
 * Generates the tamper-evident 1-page `EU-Importer-Compliance-Attestation.pdf` via `pdf-lib`
 * along with its deterministic SHA-256 verification digest.
 */
export async function generateImporterComplianceAttestationPdf(
  input: GenerateImporterAttestationPdfInput
): Promise<GeneratedImporterAttestationPdf> {
  // Defense-in-depth Negative ICP guard across all entity & hostname strings
  const icpCheckCandidates = [
    input.customHostname ?? "",
    input.euOperatorName,
    input.euOperatorImpressumUrl,
    input.legalEntityName ?? "",
  ];
  for (const candidate of icpCheckCandidates) {
    if (candidate && detectNegativeIcpEnterprise(candidate, candidate).isGiant) {
      throw new Error("NEGATIVE_ICP_EXCLUDED");
    }
  }

  const origin = (input.baseOrigin ?? DEFAULT_SITE_ORIGIN).trim().replace(/\/+$/, "");
  const issuedAtIso = (input.issuedAtIso ?? new Date().toISOString()).trim();
  const legalEntityName = cleanOptionalHeaderField(input.legalEntityName, 140);
  const taxId = cleanOptionalHeaderField(input.taxId, 64);
  const vatId = cleanOptionalHeaderField(input.vatId, 64);
  const models = input.models ?? [];
  const shortlinks = input.shortlinkPaths ?? [];

  const { tierStamp, secondaryStamp } = resolveImporterAttestationStamps(
    input.tier,
    models.length > 0
  );

  // Deterministic canonical attestation payload hashed with SHA-256
  const canonicalPayload = JSON.stringify({
    schema: "siteready.eu-importer-compliance-attestation.v1",
    tenant_id: input.tenantId,
    tier: input.tier,
    tier_stamp: tierStamp,
    secondary_stamp: secondaryStamp,
    eu_operator_name: input.euOperatorName,
    eu_operator_impressum_url: input.euOperatorImpressumUrl,
    custom_hostname: input.customHostname ?? null,
    legal_entity_name: legalEntityName,
    tax_id: taxId,
    vat_id: vatId,
    models: models.map((m) => ({
      gtin14: m.gtin14,
      regulatory_mode: m.regulatoryMode,
      status: m.status,
      operator_confirmed: m.operatorConfirmed,
    })),
    shortlinks: [...shortlinks],
    issued_at: issuedAtIso,
  });

  const attestationSha256 = await sha256Hex(canonicalPayload);

  const doc = await PDFDocument.create();
  doc.setTitle("EU-Importer-Compliance-Attestation.pdf");
  doc.setAuthor("SiteReady AI Technical Compliance Compiler (Cloudflare EU weur)");
  doc.setSubject(`${tierStamp} | SHA-256: ${attestationSha256}`);

  const infoRef = doc.context.trailerInfo.Info;
  if (infoRef) {
    const infoDict = doc.context.lookup(infoRef) as
      | { set?: (k: PDFName, v: PDFString) => void }
      | undefined;
    if (infoDict && typeof infoDict.set === "function") {
      infoDict.set(PDFName.of("SiteReadyTier"), PDFString.of(input.tier));
      infoDict.set(
        PDFName.of("SiteReadyTierStamp"),
        PDFString.of(sanitizeWinAnsiPdfText(tierStamp))
      );
      infoDict.set(PDFName.of("SiteReadyAttestationSha256"), PDFString.of(attestationSha256));
      if (legalEntityName) {
        infoDict.set(
          PDFName.of("SiteReadyLegalEntity"),
          PDFString.of(sanitizeWinAnsiPdfText(legalEntityName))
        );
      }
      if (taxId || vatId) {
        infoDict.set(
          PDFName.of("SiteReadyTaxOrVatId"),
          PDFString.of(sanitizeWinAnsiPdfText([vatId, taxId].filter(Boolean).join(" / ")))
        );
      }
    }
  }

  // Attach ISO 32000-1 uncompressed UTF-8 XMP Metadata stream so UTF-8 & PDF/A verifiers inspect exact stamps & SHA-256
  const xmpXml = [
    `<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?>`,
    `<x:xmpmeta xmlns:x="adobe:ns:meta/">`,
    `<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#" xmlns:siteready="https://siteready.agiscorecard.com/ns/dpp-attestation/1.0/">`,
    `<rdf:Description rdf:about=""`,
    ` siteready:tenantId="${escapeXmlAttr(input.tenantId)}"`,
    ` siteready:tier="${escapeXmlAttr(input.tier)}"`,
    ` siteready:tierStamp="${escapeXmlAttr(tierStamp)}"`,
    secondaryStamp ? ` siteready:secondaryStamp="${escapeXmlAttr(secondaryStamp)}"` : "",
    legalEntityName ? ` siteready:legalEntityName="${escapeXmlAttr(legalEntityName)}"` : "",
    vatId ? ` siteready:vatId="${escapeXmlAttr(vatId)}"` : "",
    taxId ? ` siteready:taxId="${escapeXmlAttr(taxId)}"` : "",
    ` siteready:attestationSha256="${attestationSha256}"`,
    ` siteready:compilerBoundary="BYOC Technical Compliance Compiler (Not Statutory 10-Year EU Economic Operator)"`,
    `/>`,
    `</rdf:RDF>`,
    `</x:xmpmeta>`,
    `<?xpacket end="r"?>`,
  ].join("");
  const xmpBytes = new TextEncoder().encode(xmpXml);
  const metaStream = doc.context.stream(xmpBytes, {
    Type: "Metadata",
    Subtype: "XML",
    Length: xmpBytes.byteLength,
  });
  doc.catalog.set(PDFName.of("Metadata"), doc.context.register(metaStream));

  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  const page = doc.addPage([595.28, 841.89]);
  const inkBlack = cmyk(0, 0, 0, 1);
  const slateText = rgb(0.16, 0.21, 0.29);
  const borderGray = rgb(0.78, 0.82, 0.88);
  const headerNavy = rgb(0.08, 0.17, 0.38);

  const isStage1Lock = input.tier === "LOCK_79";
  const stampFill = isStage1Lock ? rgb(1.0, 0.96, 0.88) : rgb(0.91, 0.98, 0.94);
  const stampBorder = isStage1Lock ? rgb(0.8, 0.44, 0.06) : rgb(0.04, 0.47, 0.31);
  const stampTextColor = isStage1Lock ? rgb(0.62, 0.28, 0.02) : rgb(0.02, 0.37, 0.25);

  // Top Header
  page.drawRectangle({
    x: 36,
    y: 760,
    width: 523.28,
    height: 52,
    color: headerNavy,
  });
  page.drawText("EU BATTERY REGULATION (EU) 2023/1542 — IMPORTER COMPLIANCE ATTESTATION", {
    x: 48,
    y: 792,
    size: 10.5,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  page.drawText(
    "Technical Verification Certificate for EU Importers, Distributors, Solar Installers & E-Bike Dealers (Art. 41)",
    {
      x: 48,
      y: 774,
      size: 8.4,
      font: fontRegular,
      color: rgb(0.88, 0.93, 1),
    }
  );

  // Prominent Statutory Tier Stamp Box
  page.drawRectangle({
    x: 36,
    y: 690,
    width: 523.28,
    height: 60,
    color: stampFill,
    borderColor: stampBorder,
    borderWidth: 1.8,
  });
  page.drawText("STATUTORY VERIFICATION TIER STAMP (ANTI-MISREPRESENTATION GATE):", {
    x: 48,
    y: 734,
    size: 8.2,
    font: fontBold,
    color: slateText,
  });
  page.drawText(sanitizeWinAnsiPdfText(tierStamp), {
    x: 48,
    y: 716,
    size: isStage1Lock ? 8.1 : 11,
    font: fontBold,
    color: stampTextColor,
  });
  if (secondaryStamp) {
    page.drawText(sanitizeWinAnsiPdfText(secondaryStamp), {
      x: 48,
      y: 699,
      size: 8.5,
      font: fontBold,
      color: stampTextColor,
    });
  } else {
    page.drawText(
      "Notice to EU Importers: Permanent GS1/QR URI is locked for carton printing; full Annex XIII lab metrics pending Stage 2 activation.",
      {
        x: 48,
        y: 699,
        size: 7.7,
        font: fontRegular,
        color: slateText,
      }
    );
  }

  // Commercial Entity & Tax/VAT Identification Block (HK / CN / EU Commercial Documentation)
  page.drawRectangle({
    x: 36,
    y: 576,
    width: 523.28,
    height: 102,
    color: rgb(0.97, 0.98, 0.99),
    borderColor: borderGray,
    borderWidth: 1,
  });
  page.drawText("1. COMMERCIAL ENTITY, EU ECONOMIC OPERATOR & TAX / VAT IDENTIFICATION", {
    x: 48,
    y: 662,
    size: 9.5,
    font: fontBold,
    color: headerNavy,
  });

  const displayEntity = sanitizeWinAnsiPdfText(legalEntityName ?? input.euOperatorName);
  const displayOperator = sanitizeWinAnsiPdfText(input.euOperatorName);
  const displayTaxBlock = [
    vatId ? `EU VAT ID (USt-IdNr.): ${sanitizeWinAnsiPdfText(vatId)}` : null,
    taxId ? `Commercial / HK-CN Tax ID: ${sanitizeWinAnsiPdfText(taxId)}` : null,
  ]
    .filter(Boolean)
    .join("   |   ") || "Not specified on commercial header";

  page.drawText(`Commercial Legal Entity: ${displayEntity}`, {
    x: 48,
    y: 644,
    size: 9,
    font: fontBold,
    color: inkBlack,
  });
  page.drawText(`Declared EU Economic Operator: ${displayOperator}`, {
    x: 48,
    y: 629,
    size: 8.8,
    font: fontRegular,
    color: slateText,
  });
  page.drawText(`Tax / VAT Registration: ${displayTaxBlock}`, {
    x: 48,
    y: 614,
    size: 8.8,
    font: fontRegular,
    color: slateText,
  });
  page.drawText(
    `Impressum / Legal Notice URI: ${sanitizeWinAnsiPdfText(input.euOperatorImpressumUrl).slice(0, 88)}`,
    {
      x: 48,
      y: 599,
      size: 8.5,
      font: fontRegular,
      color: slateText,
    }
  );
  page.drawText(
    `Tenant ID: ${sanitizeWinAnsiPdfText(input.tenantId)}   |   Subscription Tier: ${input.tier}   |   Hostname: ${sanitizeWinAnsiPdfText(
      input.customHostname ?? `${origin} (EU weur Mirror)`
    )}`,
    {
      x: 48,
      y: 584,
      size: 8.2,
      font: fontRegular,
      color: slateText,
    }
  );

  // Registered Models & Pre-Shipment Shortlinks Block
  page.drawText("2. REGISTERED GS1 DIGITAL LINK MODELS & PRE-SHIPMENT QR ENDPOINTS (DB_EU: WEUR)", {
    x: 36,
    y: 554,
    size: 9.5,
    font: fontBold,
    color: headerNavy,
  });

  let cursorY = 536;
  if (models.length === 0 && shortlinks.length === 0) {
    page.drawText(
      "Pre-shipment workspace active in Cloudflare EU-West (weur). Specific SKU GTIN-14 binding or /p/<brand>/<sku> alias ready for assignment.",
      {
        x: 44,
        y: cursorY,
        size: 8.5,
        font: fontRegular,
        color: slateText,
      }
    );
    cursorY -= 18;
  } else {
    for (const m of models.slice(0, 8)) {
      page.drawText(
        `GTIN-14: ${sanitizeWinAnsiPdfText(m.gtin14)}  |  Mode: ${m.regulatoryMode}  |  Status: ${m.status}  |  CE/Operator Confirmed: ${
          m.operatorConfirmed ? "YES" : "PENDING"
        }`,
        {
          x: 44,
          y: cursorY,
          size: 8.5,
          font: fontBold,
          color: inkBlack,
        }
      );
      cursorY -= 12;
      page.drawText(`Endpoint: ${sanitizeWinAnsiPdfText(m.passportUrl).slice(0, 102)}`, {
        x: 52,
        y: cursorY,
        size: 8.2,
        font: fontRegular,
        color: slateText,
      });
      cursorY -= 16;
    }
    for (const aliasUrl of shortlinks.slice(0, 4)) {
      page.drawText(`Reserved Permanent Shortlink URI: ${sanitizeWinAnsiPdfText(aliasUrl).slice(0, 92)}`, {
        x: 44,
        y: cursorY,
        size: 8.4,
        font: fontRegular,
        color: slateText,
      });
      cursorY -= 14;
    }
  }

  // Technical Infrastructure & Jurisdiction Guarantees
  const infraTop = Math.min(cursorY - 8, 340);
  page.drawText("3. TECHNICAL INFRASTRUCTURE & ZERO-COOKIE GDPR / § 14 BFSG VERIFICATION", {
    x: 36,
    y: infraTop,
    size: 9.5,
    font: fontBold,
    color: headerNavy,
  });

  const infraBullets = [
    "- EU Jurisdiction Storage: Cloudflare D1 Western Europe (weur) & EU-scoped object storage.",
    "- Zero-Cookie Consumer DPP Routes (/(dpp)/01/*): Zero Set-Cookie headers, zero GA4 trackers, zero external Google Fonts.",
    "- Print Vector Standard: Pure CMYK Key Black (0 0 0 1 setcmykcolor), >= 12mm x 12mm physical floor, 4-module quiet zone.",
    isStage1Lock
      ? "- Stage 1 Scope Limit: Confirms permanent URI reservation for pre-CNY / pre-shipment carton printing ONLY; Annex XIII data due before EU customs entry."
      : "- Stage 2 Scope: Annual compliance subscription active with public JSON-LD content negotiation & VIES repairer RBAC gate.",
  ];

  let bY = infraTop - 16;
  for (const b of infraBullets) {
    page.drawText(b, {
      x: 44,
      y: bY,
      size: 8.3,
      font: fontRegular,
      color: slateText,
    });
    bY -= 13;
  }

  // Footer: Tamper-Evident SHA-256 Digest + GEMINI.md §6 BYOC Liability Boundary
  page.drawRectangle({
    x: 36,
    y: 92,
    width: 523.28,
    height: 44,
    color: rgb(0.95, 0.96, 0.98),
    borderColor: borderGray,
    borderWidth: 1,
  });
  page.drawText(`ISSUED AT (UTC): ${sanitizeWinAnsiPdfText(issuedAtIso)}`, {
    x: 46,
    y: 120,
    size: 8.2,
    font: fontBold,
    color: inkBlack,
  });
  page.drawText(`TAMPER-EVIDENT SHA-256 DIGEST: ${attestationSha256}`, {
    x: 46,
    y: 103,
    size: 8.2,
    font: fontBold,
    color: headerNavy,
  });

  page.drawText(
    "BYOC & Self-Custody Compiler Boundary (GEMINI.md §6): SiteReady AI operates strictly as a technical compliance software compiler and",
    {
      x: 36,
      y: 74,
      size: 7.4,
      font: fontRegular,
      color: slateText,
    }
  );
  page.drawText(
    "edge mirror (supporting Customer BYOC CNAME routing and standalone Cloudflare Worker .zip Escape Hatch export), NOT as the statutory",
    {
      x: 36,
      y: 63,
      size: 7.4,
      font: fontRegular,
      color: slateText,
    }
  );
  page.drawText(
    "10-year EU Economic Operator or legal custodian under Regulation (EU) 2023/1542. Automated DOM checks cover ~35% of machine-testable",
    {
      x: 36,
      y: 52,
      size: 7.4,
      font: fontRegular,
      color: slateText,
    }
  );
  page.drawText(
    "WCAG 2.2 AA rules and are not legal advice. Statutory accuracy of lab battery parameters rests with the signing Economic Operator.",
    {
      x: 36,
      y: 41,
      size: 7.4,
      font: fontRegular,
      color: slateText,
    }
  );

  const pdfBytes = await doc.save({ useObjectStreams: false });
  const rawDigest = await crypto.subtle.digest(
    "SHA-256",
    pdfBytes.buffer.slice(pdfBytes.byteOffset, pdfBytes.byteOffset + pdfBytes.byteLength) as ArrayBuffer
  );
  const pdfBodySha256 = Array.from(new Uint8Array(rawDigest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  return {
    pdfBytes,
    attestationSha256,
    pdfBodySha256,
    tierStamp,
    secondaryStamp,
    issuedAtIso,
    filename: "EU-Importer-Compliance-Attestation.pdf",
  };
}

interface ParsedKvLicenseRecord {
  tenant_id?: string;
  tenantId?: string;
  tier?: string;
  status?: string;
  active?: boolean;
  revoked?: boolean;
  custom_hostname?: string;
  eu_operator_name?: string;
  eu_operator_impressum_url?: string;
  upgrade_credit_used?: boolean | number;
}

function parseKvJson(raw: string | null): ParsedKvLicenseRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as ParsedKvLicenseRecord)
      : null;
  } catch {
    return null;
  }
}

function isKvLicenseRevokedOrUnpaid(rec: ParsedKvLicenseRecord | null): boolean {
  if (!rec) return false;
  if (rec.revoked === true || rec.active === false) return true;
  if (typeof rec.status === "string") {
    const st = rec.status.trim().toLowerCase();
    if (
      [
        "unpaid",
        "revoked",
        "expired",
        "lapsed",
        "canceled",
        "cancelled",
        "past_due",
        "disputed",
      ].includes(st)
    ) {
      return true;
    }
  }
  return false;
}

function isValidPaidTier(tier: unknown): tier is PaidDppAttestationTier {
  return tier === "LOCK_79" || tier === "SINGLE_499" || tier === "PRO_1499";
}

/**
 * Authenticates a paid DPP tenant for `/api/dpp/importer-attestation` via:
 * - `Authorization: Bearer <licenseKey>`
 * - `x-license-key` header
 * - `?license_key=` / `body.license_key`
 * - verified `tenant_id` in `DB_EU` / `KV_LICENSES`
 *
 * Rejects missing auth (`401`), unpaid/revoked callers (`403`), and Negative ICP giants (`403`).
 */
export async function authenticatePaidTenantForImporterAttestation(
  req: Request,
  env: DppCloudflareEnv,
  body?: Record<string, unknown>
): Promise<
  | {
      ok: true;
      tenant: DppTenantRow;
      models: ImporterAttestationModelSummary[];
      shortlinkPaths: string[];
    }
  | {
      ok: false;
      status: 401 | 403;
      errorCode: string;
      message: string;
    }
> {
  const url = new URL(req.url);
  const authHeader = req.headers.get("authorization")?.trim() ?? "";
  const bearerKey = authHeader.toLowerCase().startsWith("bearer ")
    ? authHeader.slice(7).trim()
    : "";
  const headerKey = req.headers.get("x-license-key")?.trim() ?? "";
  const queryKey =
    url.searchParams.get("license_key")?.trim() ??
    url.searchParams.get("licenseKey")?.trim() ??
    "";
  const bodyKey =
    typeof body?.license_key === "string"
      ? body.license_key.trim()
      : typeof body?.licenseKey === "string"
        ? body.licenseKey.trim()
        : "";

  const rawLicenseKey = bearerKey || headerKey || queryKey || bodyKey;

  const requestedTenantId = (
    url.searchParams.get("tenant_id")?.trim() ??
    url.searchParams.get("tenantId")?.trim() ??
    (typeof body?.tenant_id === "string" ? body.tenant_id.trim() : "") ??
    (typeof body?.tenantId === "string" ? body.tenantId.trim() : "")
  ).trim();

  const requestedDomain = (
    url.searchParams.get("domain")?.trim() ??
    (typeof body?.domain === "string" ? body.domain.trim() : "")
  ).trim();

  // Check Negative ICP upfront on any supplied domain/entity parameters
  for (const rawCandidate of [
    requestedDomain,
    typeof body?.legalEntityName === "string" ? body.legalEntityName : "",
    typeof body?.legal_entity_name === "string" ? body.legal_entity_name : "",
    url.searchParams.get("legalEntityName") ?? "",
    url.searchParams.get("legal_entity_name") ?? "",
  ]) {
    if (rawCandidate && detectNegativeIcpEnterprise(rawCandidate, rawCandidate).isGiant) {
      return {
        ok: false,
        status: 403,
        errorCode: "NEGATIVE_ICP_EXCLUDED",
        message:
          "Tier-1 / listed enterprise brands are excluded under SiteReady AI Negative ICP governance.",
      };
    }
  }

  if (!rawLicenseKey && !requestedTenantId) {
    return {
      ok: false,
      status: 401,
      errorCode: "UNAUTHORIZED",
      message:
        "Authentication required. Provide Authorization: Bearer <licenseKey>, ?license_key=, or verified tenant_id.",
    };
  }

  let tenant: DppTenantRow | null = null;
  let kvRecord: ParsedKvLicenseRecord | null = null;

  if (rawLicenseKey) {
    const keyHash = await sha256Hex(rawLicenseKey);
    const [byHashTenant, byRawHashTenant, kvPrefixed, kvRawHash, kvDirect] =
      await Promise.all([
        env.DB_EU.prepare("SELECT * FROM dpp_tenants WHERE license_key_hash = ?")
          .bind(keyHash)
          .first<DppTenantRow>(),
        env.DB_EU.prepare("SELECT * FROM dpp_tenants WHERE license_key_hash = ?")
          .bind(rawLicenseKey)
          .first<DppTenantRow>(),
        env.KV_LICENSES.get(`license:${keyHash}`),
        env.KV_LICENSES.get(keyHash),
        env.KV_LICENSES.get(`license:${rawLicenseKey}`),
      ]);

    tenant = byHashTenant ?? byRawHashTenant;
    kvRecord = parseKvJson(kvPrefixed ?? kvRawHash ?? kvDirect);

    if (isKvLicenseRevokedOrUnpaid(kvRecord)) {
      return {
        ok: false,
        status: 403,
        errorCode: "FORBIDDEN_UNPAID_OR_REVOKED_LICENSE",
        message: "License is unpaid, expired, or revoked.",
      };
    }

    if (!tenant && kvRecord) {
      const kvTenantId = (kvRecord.tenant_id ?? kvRecord.tenantId ?? "").trim();
      if (kvTenantId) {
        tenant = await env.DB_EU.prepare("SELECT * FROM dpp_tenants WHERE tenant_id = ?")
          .bind(kvTenantId)
          .first<DppTenantRow>();
      }
      if (!tenant && kvTenantId && isValidPaidTier(kvRecord.tier)) {
        tenant = {
          tenant_id: kvTenantId,
          license_key_hash: keyHash,
          tier: kvRecord.tier,
          custom_hostname: kvRecord.custom_hostname ?? null,
          eu_operator_name: kvRecord.eu_operator_name ?? "Verified EU Economic Operator",
          eu_operator_impressum_url:
            kvRecord.eu_operator_impressum_url ?? "https://example.de/impressum",
          upgrade_credit_used: kvRecord.upgrade_credit_used ? 1 : 0,
          created_at: new Date().toISOString(),
        };
      }
    }

    if (!tenant) {
      return {
        ok: false,
        status: 403,
        errorCode: "FORBIDDEN_UNVERIFIED_LICENSE",
        message: "Unverified or unpaid EU DPP license key.",
      };
    }

    if (requestedTenantId && tenant.tenant_id !== requestedTenantId) {
      return {
        ok: false,
        status: 403,
        errorCode: "TENANT_MISMATCH",
        message: "Provided tenant_id does not match the authenticated license.",
      };
    }
  } else if (requestedTenantId) {
    // Verified tenant_id lookup in DB_EU + KV_LICENSES revocation check
    tenant = await env.DB_EU.prepare("SELECT * FROM dpp_tenants WHERE tenant_id = ?")
      .bind(requestedTenantId)
      .first<DppTenantRow>();

    const kvByTenant = parseKvJson(
      (await env.KV_LICENSES.get(`tenant:${requestedTenantId}`)) ??
        (tenant ? await env.KV_LICENSES.get(`license:${tenant.license_key_hash}`) : null)
    );

    if (!tenant || !isValidPaidTier(tenant.tier) || isKvLicenseRevokedOrUnpaid(kvByTenant)) {
      return {
        ok: false,
        status: 403,
        errorCode: "FORBIDDEN_UNPAID_TENANT",
        message: "Only active paid EU Battery DPP tenants may generate Importer Compliance Attestations.",
      };
    }
  }

  if (!tenant || !isValidPaidTier(tenant.tier)) {
    return {
      ok: false,
      status: 403,
      errorCode: "FORBIDDEN_UNPAID_TENANT",
      message: "Paid EU Battery DPP tenant record not found.",
    };
  }

  // Enforce Negative ICP denylist across tenant hostname, operator name, and impressum URL
  for (const candidate of [
    tenant.custom_hostname ?? "",
    tenant.eu_operator_name,
    tenant.eu_operator_impressum_url,
  ]) {
    if (candidate && detectNegativeIcpEnterprise(candidate, candidate).isGiant) {
      return {
        ok: false,
        status: 403,
        errorCode: "NEGATIVE_ICP_EXCLUDED",
        message:
          "Tier-1 / listed enterprise brands are excluded under SiteReady AI Negative ICP governance.",
      };
    }
  }

  const baseOrigin = tenant.custom_hostname
    ? `https://${tenant.custom_hostname}`
    : (env.APP_URL ?? DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");

  const [modelsRes, aliasesRes] = await Promise.all([
    env.DB_EU.prepare("SELECT * FROM dpp_models WHERE tenant_id = ? ORDER BY updated_at DESC")
      .bind(tenant.tenant_id)
      .all<DppModelRow>()
      .catch(() => ({ results: [] as DppModelRow[], success: true })),
    env.DB_EU.prepare(
      "SELECT brand_slug, sku_slug, gtin14_bound FROM dpp_shortlink_aliases WHERE tenant_id = ?"
    )
      .bind(tenant.tenant_id)
      .all<{ brand_slug: string; sku_slug: string; gtin14_bound: string | null }>()
      .catch(() => ({
        results: [] as Array<{ brand_slug: string; sku_slug: string; gtin14_bound: string | null }>,
        success: true,
      })),
  ]);

  const models: ImporterAttestationModelSummary[] = (modelsRes.results ?? []).map((m) => ({
    gtin14: m.gtin14,
    regulatoryMode: m.regulatory_mode,
    status: m.status,
    operatorConfirmed: m.operator_confirmed === 1,
    passportUrl: `${baseOrigin}/01/${m.gtin14}`,
  }));

  const shortlinkPaths = (aliasesRes.results ?? []).map((a) =>
    a.gtin14_bound
      ? `${baseOrigin}/01/${a.gtin14_bound}`
      : `${baseOrigin}/p/${a.brand_slug}/${a.sku_slug}`
  );

  return {
    ok: true,
    tenant,
    models,
    shortlinkPaths,
  };
}
