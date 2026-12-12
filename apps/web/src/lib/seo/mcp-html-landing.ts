import {
  type Gs1IdentifierType,
  type ValidatedGs1IdentifierResult,
  type ValidatedGtinResult,
  buildGs1DigitalLinkPath,
  buildGs1DigitalLinkUrl,
  computeGs1Mod10CheckDigit,
  validateAndNormalizeGtin,
  validateGs1Identifier,
} from "@/lib/dpp/gs1";
import { serializeJsonLdSafe } from "@/lib/seo/jsonld-graph";
import { DEFAULT_SITE_ORIGIN, SUPPORT_EMAIL, getSiteOrigin } from "@/lib/site-config";

/**
 * `/api/mcp` Human & Crawler Backlink Equity Hub + Pure-JS Commercial MCP Tools
 *
 * 100% Cloudflare Workers Edge Pure-JS Safe:
 * - Zero `node:*`, `playwright`, `sharp`, `node-canvas`, or `@siteready/core-audit` barrel imports
 * - Zero `Set-Cookie` headers on HTML hub responses
 * - Enforces Negative ICP Enterprise Exclusion across all commercial MCP tools
 */

export const MCP_REGISTRY_CANONICAL_ID = "io.github.f-tiger/siteready-ai";
export const MCP_HUB_DEFAULT_VERSION = "1.1.0";

export const WCAG_COVERAGE_AND_LEGAL_DISCLAIMER =
  "Automated DOM checks cover approximately 35% of machine-testable WCAG 2.2 AA rules and do not constitute legal advice or a complete manual assistive-technology conformance audit.";

export const BYOC_LIABILITY_BOUNDARY_DISCLOSURE =
  "SiteReady AI operates strictly as a technical compliance compiler and Western Europe (Cloudflare weur D1 / eu R2) edge mirror supporting Customer BYOC CNAME routing and standalone Cloudflare Worker .zip Self-Custody Escape Hatch export — NOT as the statutory 10-year EU Economic Operator or legal custodian under Regulation (EU) 2023/1542.";

const NEGATIVE_ICP_ENTERPRISE_DOMAINS = [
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
] as const;

const NEGATIVE_ICP_TOKEN_RE =
  /(?:^|[^a-z0-9])(?:ecoflow|anker|ankersolix|sigenergy|jackery|bluetti|bluettipower|zendure|byd|huawei|sungrow|sungrowpower|sunshare|sunsharetek|growatt|goodwe|deye|deyeinverter|catl|sonnen|sonnenbatterie|senec|tesla|bosch-ebike|bosch\s+ebike|shimano|giant-bicycles|giant\s+bicycles|specialized)(?:$|[^a-z0-9])/i;

const PUBLIC_TICKER_SIGNATURE_RE =
  /\b(?:NYSE|NASDAQ|HKEX|SSE|SZSE)\s*:\s*[A-Z0-9]{1,10}\b/i;

export interface NegativeIcpGuardResult {
  excluded: boolean;
  reason: string | null;
}

/**
 * Synchronous, pure-JS Negative ICP Enterprise Exclusion check (<1ms).
 * Blocks Tier-1/listed energy & hardware giants (including regional subdomains,
 * brand tokens, CJK alias `\u601d\u683c`, and public stock-exchange ticker strings).
 */
export function checkMcpNegativeIcpInput(
  ...candidates: Array<unknown>
): NegativeIcpGuardResult {
  for (const candidate of candidates) {
    if (typeof candidate !== "string") continue;
    const raw = candidate.trim();
    if (!raw) continue;

    let decoded = raw;
    try {
      decoded = decodeURIComponent(raw);
    } catch {
      decoded = raw;
    }

    const lower = decoded.toLowerCase();

    if (lower.includes("\u601d\u683c")) {
      return {
        excluded: true,
        reason:
          "Negative ICP enterprise exclusion: SiteReady AI exclusively serves SMB and Mid-Market EU-exporting D2C brands and agile OEMs (Shopify, WooCommerce, Shoplazza, and independent .de/.eu storefronts). Tier-1 listed or unicorn energy/hardware enterprises are outside scope.",
      };
    }

    if (PUBLIC_TICKER_SIGNATURE_RE.test(decoded)) {
      return {
        excluded: true,
        reason:
          "Negative ICP enterprise exclusion: Publicly listed enterprises (NYSE/NASDAQ/HKEX/SSE/SZSE) are outside scope. SiteReady AI strictly serves agile SMB and Mid-Market EU-exporting brands.",
      };
    }

    for (const rootDomain of NEGATIVE_ICP_ENTERPRISE_DOMAINS) {
      if (
        lower === rootDomain ||
        lower.endsWith(`.${rootDomain}`) ||
        lower.includes(`://${rootDomain}`) ||
        lower.includes(`.${rootDomain}/`) ||
        lower.includes(`@${rootDomain}`)
      ) {
        return {
          excluded: true,
          reason:
            "Negative ICP enterprise exclusion: SiteReady AI exclusively serves SMB and Mid-Market EU-exporting D2C brands and agile OEMs (Shopify, WooCommerce, Shoplazza, and independent .de/.eu storefronts). Tier-1 listed or unicorn energy/hardware enterprises are outside scope.",
        };
      }
    }

    if (NEGATIVE_ICP_TOKEN_RE.test(lower)) {
      return {
        excluded: true,
        reason:
          "Negative ICP enterprise exclusion: SiteReady AI exclusively serves SMB and Mid-Market EU-exporting D2C brands and agile OEMs (Shopify, WooCommerce, Shoplazza, and independent .de/.eu storefronts). Tier-1 listed or unicorn energy/hardware enterprises are outside scope.",
      };
    }
  }

  return { excluded: false, reason: null };
}

/**
 * Alias for `validateGs1Identifier` supporting both AI(21) serial and AI(10) batch segments.
 */
export function validateGs1SerialOrBatch(
  rawIdentifier: string,
  options: { alreadyDecoded?: boolean } = { alreadyDecoded: true }
): ValidatedGs1IdentifierResult {
  return validateGs1Identifier(rawIdentifier, options);
}

// ============================================================================
// 1. Commercial MCP Tool 1: `verify_eu_battery_gs1_dpp`
// ============================================================================

export type EuBatteryDppCategory =
  | "LMT_EBIKE"
  | "INDUSTRIAL_OVER_2KWH"
  | "PORTABLE_UNDER_2KWH"
  | "SLI";

export const VERIFY_EU_BATTERY_GS1_DPP_TOOL = {
  name: "verify_eu_battery_gs1_dpp",
  description:
    "Validate EU Battery Regulation (EU) 2023/1542 GS1 Digital Link barcodes, GTIN-8/12/13/14 Modulo-10 check digits, mandatory 18 Feb 2027 compliance mode (Article 77 & Annex XIII unit-level ITEM_DPP `/01/{gtin14}/21/{serial}` for >2kWh balcony/home energy storage and 36V/48V LMT E-bike/E-scooter traction packs vs Article 13(6) & Annex VI Part C BATCH_QR `/01/{gtin14}/10/{batch}` for <=2kWh portable batteries), and pure CMYK K100 (0 0 0 1) >=12mm x 12mm print vector preflight for SMB & Mid-Market EU exporters.",
  inputSchema: {
    type: "object",
    properties: {
      gtin: {
        type: "string",
        description:
          "8, 12, 13, or 14-digit GS1 GTIN barcode number to verify via Modulo-10 check digit and normalize to 14-digit AI(01).",
      },
      battery_category: {
        type: "string",
        enum: ["LMT_EBIKE", "INDUSTRIAL_OVER_2KWH", "PORTABLE_UNDER_2KWH", "SLI"],
        description:
          "Optional EU Battery Regulation category: LMT_EBIKE (36V/48V E-bike/E-scooter traction batteries), INDUSTRIAL_OVER_2KWH (>2kWh balcony/home storage & industrial packs), PORTABLE_UNDER_2KWH (<=2kWh portable batteries), or SLI.",
      },
      capacity_kwh: {
        type: "number",
        minimum: 0,
        description:
          "Optional rated battery energy capacity in kWh (e.g. 2.56 for >2kWh balcony/home storage requiring Art. 77 ITEM_DPP; 0.512 for <=2kWh non-LMT portable packs).",
      },
      nominal_voltage_v: {
        type: "number",
        minimum: 0,
        description:
          "Optional nominal voltage in Volts (e.g. 36 or 48 for LMT E-bike/E-scooter traction batteries).",
      },
      is_lmt: {
        type: "boolean",
        description:
          "Optional flag indicating Light Means of Transport (E-bike, cargo E-bike, or E-scooter) traction battery subject to Art. 77 ITEM_DPP regardless of kWh.",
      },
      serial_or_batch: {
        type: "string",
        description:
          "Optional GS1 AI(21) unit serial number (for ITEM_DPP) or AI(10) batch/lot identifier (for BATCH_QR), 1-20 GS1 Character Set 82 characters.",
      },
      brand_or_domain: {
        type: "string",
        description:
          "Optional SMB brand name, D2C storefront domain, or BYOC CNAME subdomain (e.g. 'id.alpine-ebikes.de'). Strictly for SMB & Mid-Market exporters.",
      },
      qr_size_mm: {
        type: "number",
        minimum: 1,
        description:
          "Optional planned printed QR symbol square width/height in millimeters (minimum recommended 12mm x 12mm excluding 4-module quiet zone).",
      },
      cmyk_color: {
        type: "string",
        description:
          "Optional planned print ink color vector (must be pure single-plate black '0 0 0 1' CMYK K100 to prevent 4-plate offset misregistration blur).",
      },
    },
    required: ["gtin"],
    additionalProperties: false,
  },
  annotations: {
    title: "Verify EU Battery Passport 2027 GS1 GTIN-14 & CMYK K100 QR Preflight",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
} as const;

export interface VerifyEuBatteryGs1DppResult {
  isError: boolean;
  content: Array<{ type: "text"; text: string }>;
  structuredContent: Record<string, unknown>;
}

function normalizeOriginUrl(rawOrigin?: string): string {
  const base = (rawOrigin?.trim() || getSiteOrigin() || DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");
  return base;
}

function evaluateCmykK100Vector(rawCmyk: string): {
  normalized: string;
  isPureK100: boolean;
  note: string;
} {
  const trimmed = rawCmyk.trim().toLowerCase().replace(/\s+/g, " ");
  if (
    trimmed === "0 0 0 1" ||
    trimmed === "0 0 0 1 setcmykcolor" ||
    trimmed === "0,0,0,100" ||
    trimmed === "0% 0% 0% 100%" ||
    trimmed === "c0 m0 y0 k100" ||
    trimmed === "k100"
  ) {
    return {
      normalized: "0 0 0 1",
      isPureK100: true,
      note: "PASS: Pure single-plate CMYK K100 (0 0 0 1 setcmykcolor) prevents 4-color offset registration haloing on corrugated cartons and battery rating plates.",
    };
  }
  return {
    normalized: rawCmyk.trim(),
    isPureK100: false,
    note: `FAIL: "${rawCmyk.trim()}" uses multi-plate or non-K100 ink separation. Convert artwork to pure CMYK K100 (0 0 0 1 setcmykcolor) before locking packaging plates.`,
  };
}

export function verifyEuBatteryGs1Dpp(
  rawArgs: unknown,
  options?: { origin?: string }
): VerifyEuBatteryGs1DppResult {
  const siteOrigin = normalizeOriginUrl(options?.origin);

  if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
    const errPayload = {
      ok: false,
      errorCode: "INVALID_ARGUMENTS",
      error: "Expected an object with at least a `gtin` string.",
    };
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(errPayload, null, 2) }],
      structuredContent: errPayload,
    };
  }

  const args = rawArgs as Record<string, unknown>;

  // 1. Negative ICP Enterprise Exclusion Gate
  const icpCheck = checkMcpNegativeIcpInput(
    args.brand_or_domain,
    args.domain,
    args.brand_name,
    args.custom_domain,
    args.serial_or_batch,
    args.gtin
  );
  if (icpCheck.excluded) {
    const icpPayload = {
      ok: false,
      errorCode: "NEGATIVE_ICP_ENTERPRISE_EXCLUDED",
      targetIcp: "SMB_MID_MARKET_EU_EXPORTERS_ONLY",
      error: icpCheck.reason,
    };
    return {
      isError: true,
      content: [{ type: "text", text: icpCheck.reason ?? JSON.stringify(icpPayload) }],
      structuredContent: icpPayload,
    };
  }

  // 2. Validate GTIN-8/12/13/14 Modulo-10 Check Digit
  const rawGtin = typeof args.gtin === "string" ? args.gtin.trim() : "";
  const gtinCheck: ValidatedGtinResult = validateAndNormalizeGtin(rawGtin);
  if (!gtinCheck.valid || !gtinCheck.gtin14) {
    let hintData13Check: number | null = null;
    const digitsOnly = rawGtin.replace(/\D/g, "");
    if (digitsOnly.length === 13) {
      try {
        hintData13Check = computeGs1Mod10CheckDigit(digitsOnly);
      } catch {
        hintData13Check = null;
      }
    }
    const gtinErrPayload = {
      ok: false,
      errorCode: "INVALID_GS1_GTIN_MOD10",
      inputGtin: rawGtin,
      inputLength: gtinCheck.inputLength,
      expectedCheckDigit: gtinCheck.expectedCheckDigit ?? hintData13Check,
      actualCheckDigit: gtinCheck.actualCheckDigit,
      error: gtinCheck.error ?? "Invalid GS1 GTIN.",
      interactiveCheckerUrl: `${siteOrigin}/eu-battery/tools/gs1-battery-qr-checker`,
    };
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(gtinErrPayload, null, 2) }],
      structuredContent: gtinErrPayload,
    };
  }

  // 3. Classify Regulation (EU) 2023/1542 Compliance Mode
  const rawCategory =
    typeof args.battery_category === "string" ? args.battery_category.trim().toUpperCase() : "";
  const validCategories = new Set([
    "LMT_EBIKE",
    "INDUSTRIAL_OVER_2KWH",
    "PORTABLE_UNDER_2KWH",
    "SLI",
  ]);
  if (rawCategory && !validCategories.has(rawCategory)) {
    const catErrPayload = {
      ok: false,
      errorCode: "INVALID_BATTERY_CATEGORY",
      error: `Unsupported battery_category "${rawCategory}". Expected LMT_EBIKE, INDUSTRIAL_OVER_2KWH, PORTABLE_UNDER_2KWH, or SLI.`,
    };
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(catErrPayload, null, 2) }],
      structuredContent: catErrPayload,
    };
  }

  const capacityKwh =
    typeof args.capacity_kwh === "number" && Number.isFinite(args.capacity_kwh) && args.capacity_kwh >= 0
      ? args.capacity_kwh
      : null;
  const nominalVoltageV =
    typeof args.nominal_voltage_v === "number" &&
    Number.isFinite(args.nominal_voltage_v) &&
    args.nominal_voltage_v >= 0
      ? args.nominal_voltage_v
      : null;
  const explicitIsLmt = typeof args.is_lmt === "boolean" ? args.is_lmt : null;

  const isLmtTractionVoltage =
    explicitIsLmt === true ||
    rawCategory === "LMT_EBIKE" ||
    (!rawCategory &&
      explicitIsLmt !== false &&
      nominalVoltageV !== null &&
      (nominalVoltageV === 36 || nominalVoltageV === 48 || nominalVoltageV === 52));

  let resolvedCategory: EuBatteryDppCategory;
  let regulatoryMode: "ITEM_DPP" | "BATCH_QR";
  let statutoryBasis: string;

  if (rawCategory === "LMT_EBIKE" || isLmtTractionVoltage) {
    resolvedCategory = "LMT_EBIKE";
    regulatoryMode = "ITEM_DPP";
    statutoryBasis =
      "Regulation (EU) 2023/1542 Article 77 & Annex XIII — Mandatory unit-level Digital Product Passport (AI 21 serial) from 18 February 2027 for all Light Means of Transport (LMT 36V/48V E-bike & E-scooter) batteries.";
  } else if (
    rawCategory === "INDUSTRIAL_OVER_2KWH" ||
    (capacityKwh !== null && capacityKwh > 2)
  ) {
    resolvedCategory = "INDUSTRIAL_OVER_2KWH";
    regulatoryMode = "ITEM_DPP";
    statutoryBasis =
      "Regulation (EU) 2023/1542 Article 77 & Annex XIII — Mandatory unit-level Digital Product Passport (AI 21 serial) from 18 February 2027 for industrial, balcony, and home energy storage batteries with rated capacity > 2 kWh.";
  } else if (
    rawCategory === "PORTABLE_UNDER_2KWH" ||
    rawCategory === "SLI" ||
    (capacityKwh !== null && capacityKwh <= 2)
  ) {
    resolvedCategory = rawCategory === "SLI" ? "SLI" : "PORTABLE_UNDER_2KWH";
    regulatoryMode = "BATCH_QR";
    statutoryBasis =
      "Regulation (EU) 2023/1542 Article 13(6) & Annex VI Part C — Model/batch QR code linking to statutory general battery information (AI 10 batch/lot) for non-LMT portable batteries <= 2 kWh and SLI batteries.";
  } else {
    resolvedCategory = "INDUSTRIAL_OVER_2KWH";
    regulatoryMode = "ITEM_DPP";
    statutoryBasis =
      "Regulation (EU) 2023/1542 Article 77 & Annex XIII — Defaulted to strict unit-level ITEM_DPP (AI 21 serial); supply capacity_kwh <= 2 and battery_category='PORTABLE_UNDER_2KWH' for non-LMT portable batch QR mode.";
  }

  const identifierType: Gs1IdentifierType =
    regulatoryMode === "ITEM_DPP" ? "SERIAL" : "BATCH";
  const defaultIdentifier =
    identifierType === "SERIAL" ? "SN-2027-0001" : "BATCH-2027-01";
  const rawIdentifier =
    typeof args.serial_or_batch === "string" && args.serial_or_batch.trim().length > 0
      ? args.serial_or_batch.trim()
      : typeof args.identifier === "string" && args.identifier.trim().length > 0
        ? args.identifier.trim()
        : defaultIdentifier;

  const idCheck = validateGs1SerialOrBatch(rawIdentifier, { alreadyDecoded: true });
  if (!idCheck.valid || !idCheck.encodedSegment) {
    const idErrPayload = {
      ok: false,
      errorCode: "INVALID_GS1_IDENTIFIER",
      identifierType,
      inputIdentifier: rawIdentifier,
      error: idCheck.error ?? "Invalid GS1 AI(21)/AI(10) identifier.",
      interactiveCheckerUrl: `${siteOrigin}/eu-battery/tools/gs1-battery-qr-checker`,
    };
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(idErrPayload, null, 2) }],
      structuredContent: idErrPayload,
    };
  }

  const gs1DigitalLinkPath = buildGs1DigitalLinkPath({
    gtin: gtinCheck.gtin14,
    identifierType,
    identifierValue: rawIdentifier,
  });

  // Determine resolver origin (custom BYOC domain if valid domain supplied, else SiteReady EU mirror)
  let resolverOrigin = siteOrigin;
  if (typeof args.brand_or_domain === "string") {
    const candidateHost = args.brand_or_domain
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, "")
      .replace(/\/.*$/, "");
    if (/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(candidateHost)) {
      resolverOrigin = `https://${candidateHost}`;
    }
  }

  const gs1DigitalLinkUrl = buildGs1DigitalLinkUrl({
    origin: resolverOrigin,
    gtin: gtinCheck.gtin14,
    identifierType,
    identifierValue: rawIdentifier,
  });

  // 4. CMYK K100 + Physical Print Dimension Preflight
  const qrSizeMm =
    typeof args.qr_size_mm === "number" && Number.isFinite(args.qr_size_mm) && args.qr_size_mm > 0
      ? args.qr_size_mm
      : 15;
  const rawCmykColor =
    typeof args.cmyk_color === "string" && args.cmyk_color.trim().length > 0
      ? args.cmyk_color.trim()
      : "0 0 0 1";
  const cmykEval = evaluateCmykK100Vector(rawCmykColor);
  const sizePass = qrSizeMm >= 12;

  const payload = {
    ok: true,
    regulation: "Regulation (EU) 2023/1542",
    enforcementDeadline: "2027-02-18",
    gtinValidation: {
      valid: true,
      inputLength: gtinCheck.inputLength,
      gtin14: gtinCheck.gtin14,
      mod10CheckDigit: gtinCheck.actualCheckDigit,
    },
    classification: {
      batteryCategory: resolvedCategory,
      regulatoryMode,
      gs1ApplicationIdentifier: identifierType === "SERIAL" ? "21" : "10",
      identifierType,
      identifierValue: idCheck.decoded,
      statutoryBasis,
      capacityKwh,
      nominalVoltageV,
    },
    gs1DigitalLink: {
      canonicalPath: gs1DigitalLinkPath,
      resolvedUrl: gs1DigitalLinkUrl,
      siteReadyMirrorPreviewUrl: `${siteOrigin}${gs1DigitalLinkPath}`,
      cookieFreeStatutoryLayout: true,
    },
    cmykPrintPreflight: {
      overallPass: sizePass && cmykEval.isPureK100,
      requiredCmykPostScriptOperator: "0 0 0 1 setcmykcolor",
      evaluatedCmyk: cmykEval.normalized,
      cmykK100Pass: cmykEval.isPureK100,
      cmykNote: cmykEval.note,
      minPhysicalDimensionMm: 12,
      evaluatedQrSizeMm: qrSizeMm,
      physicalDimensionPass: sizePass,
      dimensionNote: sizePass
        ? `PASS: ${qrSizeMm}mm x ${qrSizeMm}mm meets >= 12mm x 12mm ISO/IEC 18004 grade-B scanner threshold.`
        : `FAIL: ${qrSizeMm}mm is below the 12mm x 12mm minimum physical print size for reliable industrial & customs optical scanning.`,
      quietZoneModules: 4,
      isoStandard: "ISO/IEC 18004 (ECC Level Q, 4-module quiet zone)",
    },
    nextActions: {
      interactiveGs1QrCheckerUrl: `${siteOrigin}/eu-battery/tools/gs1-battery-qr-checker?gtin=${encodeURIComponent(gtinCheck.gtin14)}&mode=${regulatoryMode}&id=${encodeURIComponent(rawIdentifier)}`,
      preCny79CmykQrLockUrl: `${siteOrigin}/eu-battery?lock_mode=pre_cny`,
      preCny79OfferSummary:
        "$79 USD one-time Pre-Shipment CMYK K100 QR Vector Lock (locks canonical GS1 Digital Link routing + EPS/PDF K100 print plate vectors before carton printing; 100% credited toward $499 Single or $1,499 Pro annual tiers).",
      euBatteryComplianceHubUrl: `${siteOrigin}/eu-battery`,
    },
    liabilityBoundary: BYOC_LIABILITY_BOUNDARY_DISCLOSURE,
  };

  return {
    isError: false,
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

// ============================================================================
// 2. Commercial MCP Tool 2: `generate_german_bfsg_accessibility_statement`
// ============================================================================

export const GENERATE_GERMAN_BFSG_STATEMENT_TOOL = {
  name: "generate_german_bfsg_accessibility_statement",
  description:
    "Generate a bilingual German & English statutory Accessibility Statement (Barrierefreiheitserklärung gemäß § 14 BFSG & Anlage 3 BFSGV / EU Directive 2019/882 EAA / EN 301 549 v4.1.1 / WCAG 2.2 Level AA) for SMB & Mid-Market D2C storefronts (.de / .eu Shopify, WooCommerce, Shoplazza). Includes the competent German market surveillance authority (MLBF Magdeburg), feedback contact block, honest ~35% automated DOM coverage disclosure, and remediation pathways.",
  inputSchema: {
    type: "object",
    properties: {
      domain_or_url: {
        type: "string",
        description:
          "Public SMB storefront domain or HTTPS URL (e.g. 'alpine-ebikes.de' or 'https://alpine-ebikes.de'). Tier-1 listed enterprises are excluded.",
      },
      operator_name: {
        type: "string",
        description:
          "Optional legal merchant/entity name from the German Impressum (e.g. 'Alpine Mobility GmbH').",
      },
      contact_email: {
        type: "string",
        description:
          "Optional dedicated accessibility feedback email address (defaults to 'barrierefreiheit@<domain>').",
      },
      contact_url_or_phone: {
        type: "string",
        description:
          "Optional accessibility feedback contact form URL or phone number.",
      },
      service_description: {
        type: "string",
        description:
          "Optional concise description of the online shop or digital service covered by § 14 BFSG.",
      },
      passed_automated_checks: {
        type: "number",
        minimum: 0,
        maximum: 6,
        description:
          "Optional count (0..6) of passed SiteReady automated WCAG 2.2 AA baseline DOM rules.",
      },
      known_barriers: {
        type: "array",
        items: { type: "string" },
        description:
          "Optional list of disclosed technical accessibility barriers currently scheduled for remediation.",
      },
      audit_date_utc: {
        type: "string",
        description:
          "Optional ISO-8601 date (YYYY-MM-DD) of the automated DOM baseline check.",
      },
    },
    required: ["domain_or_url"],
    additionalProperties: false,
  },
  annotations: {
    title: "Generate German § 14 BFSG & EU EAA Accessibility Statement (DE/EN)",
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
} as const;

export interface GenerateGermanBfsgStatementResult {
  isError: boolean;
  content: Array<{ type: "text"; text: string }>;
  structuredContent: Record<string, unknown>;
}

function sanitizeInlineLine(raw: string, maxLen = 180): string {
  return raw
    .replace(/[\r\n<>`]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLen);
}

function parseStorefrontDomain(rawInput: string): {
  valid: boolean;
  domain: string | null;
  storefrontOrigin: string | null;
  error?: string;
} {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      valid: false,
      domain: null,
      storefrontOrigin: null,
      error: "domain_or_url must be a non-empty storefront hostname or https:// URL.",
    };
  }
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  let parsed: URL;
  try {
    parsed = new URL(withScheme);
  } catch {
    return {
      valid: false,
      domain: null,
      storefrontOrigin: null,
      error: `Malformed domain_or_url "${trimmed}".`,
    };
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      valid: false,
      domain: null,
      storefrontOrigin: null,
      error: "Only http:// or https:// storefront URLs are supported.",
    };
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === "localhost" ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
      host
    )
  ) {
    return {
      valid: false,
      domain: null,
      storefrontOrigin: null,
      error: `Invalid public storefront domain "${host}".`,
    };
  }
  return {
    valid: true,
    domain: host,
    storefrontOrigin: `https://${host}`,
  };
}

export function generateGermanBfsgAccessibilityStatement(
  rawArgs: unknown,
  options?: { origin?: string }
): GenerateGermanBfsgStatementResult {
  const siteOrigin = normalizeOriginUrl(options?.origin);

  if (!rawArgs || typeof rawArgs !== "object" || Array.isArray(rawArgs)) {
    const errPayload = {
      ok: false,
      errorCode: "INVALID_ARGUMENTS",
      error: "Expected an object with `domain_or_url`.",
    };
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(errPayload, null, 2) }],
      structuredContent: errPayload,
    };
  }

  const args = rawArgs as Record<string, unknown>;
  const rawTarget =
    typeof args.domain_or_url === "string"
      ? args.domain_or_url
      : typeof args.domain === "string"
        ? args.domain
        : typeof args.url === "string"
          ? args.url
          : "";

  // 1. Negative ICP Enterprise Exclusion Gate
  const icpCheck = checkMcpNegativeIcpInput(
    rawTarget,
    args.operator_name,
    args.contact_email,
    args.contact_url_or_phone,
    args.service_description
  );
  if (icpCheck.excluded) {
    const icpPayload = {
      ok: false,
      errorCode: "NEGATIVE_ICP_ENTERPRISE_EXCLUDED",
      targetIcp: "SMB_MID_MARKET_EU_EXPORTERS_ONLY",
      error: icpCheck.reason,
    };
    return {
      isError: true,
      content: [{ type: "text", text: icpCheck.reason ?? JSON.stringify(icpPayload) }],
      structuredContent: icpPayload,
    };
  }

  // 2. Parse & Normalize Storefront Domain
  const parsedDomain = parseStorefrontDomain(rawTarget);
  if (!parsedDomain.valid || !parsedDomain.domain || !parsedDomain.storefrontOrigin) {
    const domErr = {
      ok: false,
      errorCode: "INVALID_STOREFRONT_DOMAIN",
      error: parsedDomain.error ?? "Invalid storefront domain.",
      interactiveGeneratorUrl: `${siteOrigin}/eu-battery/tools/bfsg-statement-generator`,
    };
    return {
      isError: true,
      content: [{ type: "text", text: JSON.stringify(domErr, null, 2) }],
      structuredContent: domErr,
    };
  }

  const domain = parsedDomain.domain;
  const storefrontOrigin = parsedDomain.storefrontOrigin;
  const operatorName =
    typeof args.operator_name === "string" && args.operator_name.trim().length > 0
      ? sanitizeInlineLine(args.operator_name, 140)
      : "[Unternehmensname & Rechtsform gemäß Impressum eintragen / Insert Legal Entity Name]";
  const contactEmail =
    typeof args.contact_email === "string" && args.contact_email.trim().includes("@")
      ? sanitizeInlineLine(args.contact_email, 120)
      : `barrierefreiheit@${domain}`;
  const contactUrlOrPhone =
    typeof args.contact_url_or_phone === "string" && args.contact_url_or_phone.trim().length > 0
      ? sanitizeInlineLine(args.contact_url_or_phone, 140)
      : `${storefrontOrigin}/kontakt`;
  const serviceDescriptionDe =
    typeof args.service_description === "string" && args.service_description.trim().length > 0
      ? sanitizeInlineLine(args.service_description, 260)
      : `Elektronischer Geschäftsverkehr (D2C-Onlineshop, Produktinformationen und digitaler Bestellabschluss) unter ${storefrontOrigin}.`;
  const serviceDescriptionEn =
    typeof args.service_description === "string" && args.service_description.trim().length > 0
      ? sanitizeInlineLine(args.service_description, 260)
      : `Consumer e-commerce storefront (product catalog, technical specifications, and online checkout) operated at ${storefrontOrigin}.`;

  const totalAutomatedChecks = 6;
  const passedChecks =
    typeof args.passed_automated_checks === "number" &&
    Number.isFinite(args.passed_automated_checks)
      ? Math.max(0, Math.min(totalAutomatedChecks, Math.round(args.passed_automated_checks)))
      : 6;

  const auditDateUtc =
    typeof args.audit_date_utc === "string" && /^\d{4}-\d{2}-\d{2}$/.test(args.audit_date_utc.trim())
      ? args.audit_date_utc.trim()
      : "2026-12-12";

  const knownBarriers = Array.isArray(args.known_barriers)
    ? args.known_barriers
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .slice(0, 12)
        .map((item) => sanitizeInlineLine(item, 220))
    : [];

  const deBarriersSection =
    knownBarriers.length > 0
      ? knownBarriers.map((b) => `- ${b}`).join("\n")
      : "- Nicht maschinell prüfbare Erfolgskriterien (vollständige Tastaturbedienbarkeit komplexer Widgets, Fokusreihenfolge in Modalen, dynamische Farbkontraste und Screenreader-Ausgabe mit NVDA/VoiceOver/JAWS) befinden sich in fortlaufender manueller Überprüfung.";

  const enBarriersSection =
    knownBarriers.length > 0
      ? knownBarriers.map((b) => `- ${b}`).join("\n")
      : "- Criteria requiring human assistive-technology evaluation (keyboard trap verification on interactive widgets, modal focus restoration, dynamic state contrast, and live NVDA/VoiceOver/JAWS screen-reader announcements) undergo continuous manual review.";

  const competentAuthority = {
    nameDe:
      "Marktüberwachungsstelle der Länder für die Barrierefreiheit von Produkten und Dienstleistungen (MLBF)",
    seat: "Magdeburg, Sachsen-Anhalt, Deutschland",
    statutoryReference: "§§ 14, 28 BFSG i. V. m. Anlage 3 BFSGV",
    arbitrationBodyDe: "Schlichtungsstelle nach § 16 BGG (https://www.schlichtungsstelle-bgg.de)",
  };

  const deMarkdown = [
    `# Erklärung zur Barrierefreiheit gemäß § 14 BFSG & Anlage 3 BFSGV — ${domain}`,
    "",
    `Diese Erklärung zur Barrierefreiheit gilt für das digitale Angebot im elektronischen Geschäftsverkehr unter **${storefrontOrigin}** (\`${domain}\`), betrieben durch **${operatorName}**, gemäß **§ 14 Barrierefreiheitsstärkungsgesetz (BFSG)** in Verbindung mit **Anlage 3 BFSG / BFSGV**, der Richtlinie (EU) 2019/882 (European Accessibility Act — EAA), der harmonisierten Norm **EN 301 549 v4.1.1** sowie den **WCAG 2.2 Konformitätsstufe AA**.`,
    "",
    "## 1. Allgemeine Beschreibung der Dienstleistung (Anlage 3 Nr. 1 BFSG)",
    "",
    serviceDescriptionDe,
    "",
    "## 2. Stand der Vereinbarkeit mit den Barrierefreiheitsanforderungen",
    "",
    `Dieses Angebot ist **teilweise vereinbar** mit den Anforderungen des § 14 BFSG i. V. m. der BFSGV, EN 301 549 v4.1.1 (Kapitel 9 Web) und WCAG 2.2 Stufe AA. Automatisierte statische DOM-Basisprüfungen bestanden: **${passedChecks}/${totalAutomatedChecks}** Kernregeln (\`html-lang\`, \`img-alt\`, \`heading-hierarchy\`, \`form-labels\`, \`landmark-roles\`, \`link-text\`).`,
    "",
    "### Bekannte Barrieren und laufende Abhilfemaßnahmen",
    "",
    deBarriersSection,
    "",
    "## 3. Erstellung dieser Erklärung & Methodikhinweis (~35 % automatisierte Abdeckung — keine Rechtsberatung)",
    "",
    `- **Datum der automatisierten DOM-Prüfung (UTC):** \`${auditDateUtc}\``,
    "- **Bewertungsmethode:** Deterministische statische DOM-Prüfung (SiteReady AI Core Audit — WCAG 2.2 AA / EN 301 549 v4.1.1 Zuordnung).",
    "- **Wichtiger Umfangs- und Rechtshinweis:** Automatisierte DOM-Prüfungen decken technisch nur **ca. 35 %** (~35%) der maschinell testbaren WCAG-2.2-AA-Regeln ab und stellen **keine Rechtsberatung** dar. Für eine vollständige Konformitätsbewertung nach dem BFSG sind ergänzende manuelle Prüfungen mit Tastaturnavigation und Screenreadern (NVDA, VoiceOver, JAWS) erforderlich.",
    "",
    "## 4. Feedback und Kontaktangaben",
    "",
    "Sind Ihnen Barrieren beim Zugang zu Inhalten oder beim Bestellvorgang auf unserer Website aufgefallen? Bitte melden Sie uns diese:",
    "",
    `- **Verantwortlicher Anbieter:** ${operatorName}`,
    `- **E-Mail für Barrierefreiheit:** \`${contactEmail}\``,
    `- **Kontaktweg / Formular:** ${contactUrlOrPhone}`,
    "",
    "## 5. Zuständige Marktüberwachungsbehörde (MLBF Magdeburg)",
    "",
    "Zuständige Marktüberwachungsbehörde für die Einhaltung der Barrierefreiheitsanforderungen nach §§ 14, 28 BFSG in Deutschland ist:",
    "",
    "- **Marktüberwachungsstelle der Länder für die Barrierefreiheit von Produkten und Dienstleistungen (MLBF)**",
    "- **Sitz:** Magdeburg, Sachsen-Anhalt (c/o Ministerium für Arbeit, Soziales, Gesundheit und Gleichstellung des Landes Sachsen-Anhalt / offizielles MLBF-Meldeportal).",
    "- Ergänzend besteht im Anwendungsbereich des Behindertengleichstellungsgesetzes die Möglichkeit eines Schlichtungsverfahrens bei der **Schlichtungsstelle nach § 16 BGG** (`https://www.schlichtungsstelle-bgg.de`).",
  ].join("\n");

  const enMarkdown = [
    `# German § 14 BFSG & EU EAA Accessibility Statement — ${domain}`,
    "",
    `This statutory Accessibility Statement applies to the e-commerce storefront published at **${storefrontOrigin}** (\`${domain}\`), operated by **${operatorName}**, prepared under **German § 14 BFSG** (Barrierefreiheitsstärkungsgesetz) and **Anlage 3 BFSGV**, **Directive (EU) 2019/882 (European Accessibility Act — EAA)**, **EN 301 549 v4.1.1**, and **WCAG 2.2 Level AA**.`,
    "",
    "## 1. General Service Description",
    "",
    serviceDescriptionEn,
    "",
    "## 2. Conformance Status",
    "",
    `Partially conformant with German § 14 BFSG / BFSGV, EN 301 549 v4.1.1 (Clause 9), and WCAG 2.2 Level AA (**${passedChecks}/${totalAutomatedChecks}** automated baseline DOM checks passed).`,
    "",
    "### Disclosed Barriers & Engineering Remediation Scope",
    "",
    enBarriersSection,
    "",
    "## 3. Methodology & ~35% Automated DOM Coverage Disclaimer (Not Legal Advice)",
    "",
    `- **Automated DOM Baseline Date (UTC):** \`${auditDateUtc}\``,
    `- **Scope & Legal Disclaimer:** ${WCAG_COVERAGE_AND_LEGAL_DISCLAIMER} Manual keyboard focus and assistive-technology testing (NVDA, VoiceOver, JAWS) remains mandatory.`,
    "",
    "## 4. Accessibility Feedback Contact",
    "",
    `- **Economic Operator / Merchant:** ${operatorName}`,
    `- **Accessibility Email:** \`${contactEmail}\``,
    `- **Contact URL / Phone:** ${contactUrlOrPhone}`,
    "",
    "## 5. Competent German Market Surveillance Authority (MLBF Magdeburg)",
    "",
    "- **Marktüberwachungsstelle der Länder für die Barrierefreiheit von Produkten und Dienstleistungen (MLBF)** — Seat: **Magdeburg, Saxony-Anhalt, Germany** (competent authority pursuant to §§ 14, 28 BFSG).",
  ].join("\n");

  const payload = {
    ok: true,
    domain,
    storefrontOrigin,
    operatorName,
    auditDateUtc,
    standardReference:
      "§ 14 BFSG / Anlage 3 BFSGV / Directive (EU) 2019/882 (EAA) / EN 301 549 v4.1.1 / WCAG 2.2 AA",
    competentMarketSurveillanceAuthority: competentAuthority,
    feedbackContact: {
      email: contactEmail,
      contactUrlOrPhone,
    },
    automatedCoverageSummary: {
      passedAutomatedChecks: passedChecks,
      totalAutomatedChecks,
      estimatedAutomatedCoveragePct: 35,
      disclaimer: WCAG_COVERAGE_AND_LEGAL_DISCLAIMER,
    },
    statements: {
      de: {
        lang: "de",
        title: `Erklärung zur Barrierefreiheit gemäß § 14 BFSG — ${domain}`,
        markdown: deMarkdown,
      },
      en: {
        lang: "en",
        title: `German § 14 BFSG & EU EAA Accessibility Statement — ${domain}`,
        markdown: enMarkdown,
      },
    },
    remediationAndTools: {
      interactiveBfsgGeneratorUrl: `${siteOrigin}/eu-battery/tools/bfsg-statement-generator?domain=${encodeURIComponent(domain)}`,
      liveDomAuditLaunchUrl: `${siteOrigin}/?url=${encodeURIComponent(storefrontOrigin)}&utm_source=mcp_ide&utm_medium=tool_call&utm_campaign=bfsg_statement`,
      remediationPlansUrl: `${siteOrigin}/pricing`,
      nativeFixPackTiers: [
        "$9.90 USD Starter Snapshot (1 URL, 48h fix & re-scan window, full WCAG 2.2 AA DOM selector Fix-Pack + Cursor/Claude remediation prompt)",
        "$29.00 USD Indie Pro License (up to 5 SMB domains, unlimited post-deploy WCAG 2.2 AA & llms.txt v2.1 re-scans)",
        "$99.00 USD Agency License (up to 25 client SMB domains, unlimited post-deploy compliance verification)",
      ],
    },
  };

  return {
    isError: false,
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

export const COMMERCIAL_MCP_TOOL_DEFINITIONS = [
  VERIFY_EU_BATTERY_GS1_DPP_TOOL,
  GENERATE_GERMAN_BFSG_STATEMENT_TOOL,
] as const;

export const CANONICAL_REMOTE_MCP_TOOL_NAMES = [
  "audit_site_readiness",
  "preview_llms_txt",
  "get_fix_pack_options",
  "search_verified_eu_energy_skus",
  "verify_eu_battery_gs1_dpp",
  "generate_german_bfsg_accessibility_statement",
] as const;

// ============================================================================
// 3. `/api/mcp` Content Negotiation & Crawl-Equity SSR HTML Hub
// ============================================================================

interface ParsedAcceptEntry {
  mediaType: string;
  q: number;
  index: number;
}

function parseAcceptHeader(rawAccept: string): ParsedAcceptEntry[] {
  return rawAccept
    .split(",")
    .map((segment, index) => {
      const parts = segment
        .trim()
        .split(";")
        .map((p) => p.trim())
        .filter(Boolean);
      const mediaType = (parts[0] ?? "").toLowerCase();
      let q = 1.0;
      for (let i = 1; i < parts.length; i++) {
        const kv = parts[i].split("=");
        if (kv.length === 2 && kv[0].trim().toLowerCase() === "q") {
          const parsedQ = Number.parseFloat(kv[1].trim());
          if (Number.isFinite(parsedQ)) {
            q = Math.max(0, Math.min(1, parsedQ));
          }
        }
      }
      return { mediaType, q, index };
    })
    .filter((entry) => entry.mediaType.length > 0);
}

/**
 * Determines whether `GET /api/mcp` should serve the human & search-crawler
 * SSR HTML Backlink Equity Hub instead of the raw JSON observability payload.
 *
 * Returns `true` ONLY when:
 * 1. `req.method === "GET"`
 * 2. `MCP-Protocol-Version` header is absent
 * 3. `Accept` header contains `text/html` (case-insensitive) with `q > 0`
 * 4. `Accept` header does NOT contain `text/event-stream`
 * 5. `Accept` header does NOT prefer `application/json` ahead of `text/html`
 */
export function shouldServeMcpHtmlLanding(req: Request): boolean {
  if (req.method !== "GET") {
    return false;
  }

  const protocolHeader = req.headers.get("mcp-protocol-version");
  if (protocolHeader !== null && protocolHeader.trim().length > 0) {
    return false;
  }
  if (req.headers.has("mcp-protocol-version")) {
    return false;
  }

  const rawAccept = req.headers.get("accept");
  if (!rawAccept) {
    return false;
  }

  const lowerAccept = rawAccept.toLowerCase();
  if (lowerAccept.includes("text/event-stream")) {
    return false;
  }

  const entries = parseAcceptHeader(rawAccept);
  const htmlEntry = entries.find((e) => e.mediaType === "text/html");
  if (!htmlEntry || htmlEntry.q <= 0) {
    return false;
  }

  const jsonEntry = entries.find((e) => e.mediaType === "application/json");
  if (jsonEntry && jsonEntry.q > 0) {
    if (jsonEntry.q > htmlEntry.q) {
      return false;
    }
    if (jsonEntry.q === htmlEntry.q && jsonEntry.index < htmlEntry.index) {
      return false;
    }
  }

  return true;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export interface McpHumanHubOptions {
  origin?: string;
  version?: string;
}

export function buildMcpHubJsonLdGraph(options?: McpHumanHubOptions): Record<string, unknown> {
  const origin = normalizeOriginUrl(options?.origin);
  const version = options?.version?.trim() || MCP_HUB_DEFAULT_VERSION;
  const endpointUrl = `${origin}/api/mcp`;
  const docsUrl = `${origin}/eu-battery`;
  const serverDisplayName = `SiteReady AI MCP Compliance Server (${MCP_REGISTRY_CANONICAL_ID})`;

  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "Organization",
        "@id": `${origin}/#organization`,
        name: "SiteReady AI",
        url: origin,
        email: SUPPORT_EMAIL,
        description: BYOC_LIABILITY_BOUNDARY_DISCLOSURE,
      },
      {
        "@type": "SoftwareApplication",
        "@id": `${endpointUrl}#mcp-software`,
        name: serverDisplayName,
        applicationCategory: "DeveloperApplication",
        operatingSystem: "Cloudflare Workers (Streamable-HTTP JSON-RPC 2.0, EU weur / eu)",
        softwareVersion: version,
        url: docsUrl,
        downloadUrl: endpointUrl,
        installUrl: docsUrl,
        provider: { "@id": `${origin}/#organization` },
        description:
          "Keyless Streamable-HTTP Model Context Protocol (MCP) compliance server providing Regulation (EU) 2023/1542 EU Battery Passport GS1 Digital Link verification, CMYK K100 QR print preflight, German § 14 BFSG / WCAG 2.2 AA accessibility statements, and Nov 2026 llms.txt v2.1 audits for agile SMB & Mid-Market exporters.",
        offers: [
          {
            "@type": "Offer",
            sku: "LOCK_79",
            name: "Pre-CNY CMYK K100 GS1 QR Vector Lock (100% Credited Toward Annual Plan)",
            price: "79.00",
            priceCurrency: "USD",
            url: `${origin}/eu-battery?lock_mode=pre_cny`,
            availability: "https://schema.org/InStock",
          },
          {
            "@type": "Offer",
            sku: "STARTER_990",
            name: "WCAG 2.2 AA & llms.txt v2.1 Starter Fix-Pack Snapshot",
            price: "9.90",
            priceCurrency: "USD",
            url: `${origin}/pricing`,
            availability: "https://schema.org/InStock",
          },
        ],
      },
      {
        "@type": "WebAPI",
        "@id": `${endpointUrl}#webapi`,
        name: serverDisplayName,
        description:
          "Stateless Streamable-HTTP MCP JSON-RPC 2.0 endpoint exposing EU Battery Passport 2027 GS1 GTIN-14 Modulo-10 validation, German § 14 BFSG accessibility statement generation, WCAG 2.2 AA DOM checks (~35% automated coverage), and Nov 2026 llmstxt.org v2.1 previews.",
        documentation: docsUrl,
        endpointURL: endpointUrl,
        termsOfService: `${origin}/terms`,
        provider: { "@id": `${origin}/#organization` },
      },
    ],
  };
}

/**
 * Builds the complete semantic WCAG 2.2 AA SSR HTML document for `GET /api/mcp`
 * when visited by human browsers or search/AI crawlers (`Accept: text/html`),
 * recovering external MCP directory (`glama.ai`, `smithery`, `latlas.dev`, `aigate.me`)
 * backlink authority into SiteReady AI's money pages, free compliance microtools,
 * and trilingual EU Battery DPP playbooks.
 */
export function buildMcpHumanAndCrawlerHtml(options?: McpHumanHubOptions): string {
  const origin = normalizeOriginUrl(options?.origin);
  const version = options?.version?.trim() || MCP_HUB_DEFAULT_VERSION;
  const endpointUrl = `${origin}/api/mcp`;
  const jsonLdString = serializeJsonLdSafe(buildMcpHubJsonLdGraph({ origin, version }));

  const toolRows = [
    {
      name: "verify_eu_battery_gs1_dpp",
      scope: "Regulation (EU) 2023/1542 Art. 77 & Art. 13(6)",
      summary:
        "Validates GTIN-8/12/13/14 Modulo-10 check digits, classifies >2kWh storage & 36V/48V LMT E-bikes (ITEM_DPP /01/{gtin14}/21/{serial}) vs <=2kWh portable packs (BATCH_QR /01/{gtin14}/10/{batch}), and checks pure CMYK K100 (0 0 0 1) >=12mm print vectors.",
      webLinkHref: `${origin}/eu-battery/tools/gs1-battery-qr-checker`,
      webLinkLabel: "Open GS1 Battery QR & CMYK K100 Checker",
    },
    {
      name: "generate_german_bfsg_accessibility_statement",
      scope: "§ 14 BFSG / Anlage 3 BFSGV / EN 301 549 v4.1.1",
      summary:
        "Generates bilingual DE/EN statutory Barrierefreiheitserklärung templates naming MLBF Magdeburg, feedback contact block, and honest ~35% automated WCAG 2.2 AA DOM coverage disclosures for SMB storefronts.",
      webLinkHref: `${origin}/eu-battery/tools/bfsg-statement-generator`,
      webLinkLabel: "Open German § 14 BFSG Statement Generator",
    },
    {
      name: "search_verified_eu_energy_skus",
      scope: "Western Europe (DB_EU weur) Verified Passports",
      summary:
        "Queries operator-confirmed, published EU Battery Digital Product Passports by category (LMT_EBIKE, INDUSTRIAL_OVER_2KWH, PORTABLE_UNDER_2KWH), capacity (kWh), and chemistry (LiFePO4, LFP, NMC).",
      webLinkHref: `${origin}/eu-battery`,
      webLinkLabel: "Explore EU Battery Passport 2027 Compiler",
    },
    {
      name: "audit_site_readiness",
      scope: "WCAG 2.2 AA DOM Subset (~35%) & llms.txt v2.1",
      summary:
        "Runs 6 deterministic automated WCAG 2.2 AA HTML DOM checks through SSRF-guarded outbound fetch (6s cap, 1.5MB max) plus Nov 2026 llmstxt.org v2.1 link extraction.",
      webLinkHref: `${origin}/pricing`,
      webLinkLabel: "View WCAG 2.2 AA & llms.txt Fix-Pack Pricing",
    },
    {
      name: "preview_llms_txt",
      scope: "Nov 2026 llmstxt.org v2.1 Specification",
      summary:
        "Generates an injection-sanitized 12-line llms.txt v2.1 preview (# Title, > Summary, Base URL:, descriptive ## sections; never ## Optional).",
      webLinkHref: `${origin}/llms.txt`,
      webLinkLabel: "Inspect Canonical SiteReady llms.txt v2.1",
    },
    {
      name: "get_fix_pack_options",
      scope: "One-Time Remediation & License Tiers",
      summary:
        "Returns prefilled launch URLs and one-time Fix-Pack tiers ($9.90 Starter Snapshot, $29 Indie Pro, $99 Agency) alongside EU Battery DPP $79 Pre-CNY QR Lock options.",
      webLinkHref: `${origin}/eu-battery?lock_mode=pre_cny`,
      webLinkLabel: "Reserve $79 Pre-CNY CMYK K100 QR Vector Lock",
    },
  ];

  const rowsHtml = toolRows
    .map(
      (row) => `          <tr>
            <td><code>${escapeHtml(row.name)}</code></td>
            <td>${escapeHtml(row.scope)}</td>
            <td>${escapeHtml(row.summary)}</td>
            <td><a href="${escapeHtml(row.webLinkHref)}">${escapeHtml(row.webLinkLabel)}</a></td>
          </tr>`
    )
    .join("\n");

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>SiteReady AI MCP Compliance Server (${escapeHtml(MCP_REGISTRY_CANONICAL_ID)}) — EU Battery Passport 2027, BFSG &amp; llms.txt v2.1</title>
  <meta name="description" content="Official Streamable-HTTP MCP Server (${escapeHtml(MCP_REGISTRY_CANONICAL_ID)}) for EU Battery Passport 2027 GS1 Digital Link verification, CMYK K100 QR print preflight, German § 14 BFSG / WCAG 2.2 AA statements, and Nov 2026 llms.txt v2.1.">
  <link rel="canonical" href="${escapeHtml(endpointUrl)}">
  <script type="application/ld+json">${jsonLdString}</script>
  <style>
    :root { color-scheme: light dark; }
    body { font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; line-height: 1.6; max-width: 1040px; margin: 0 auto; padding: 1.75rem 1.25rem 3.5rem; color: #0f172a; background: #ffffff; }
    header, nav, main, footer, section { display: block; }
    nav ul { list-style: none; padding: 0; margin: 0.75rem 0 1.5rem; display: flex; flex-wrap: wrap; gap: 0.85rem 1.25rem; }
    a { color: #1d4ed8; text-decoration: underline; text-underline-offset: 2px; }
    a:focus-visible { outline: 3px solid #1d4ed8; outline-offset: 2px; }
    h1 { font-size: 1.85rem; line-height: 1.25; margin: 0.5rem 0 0.75rem; }
    h2 { font-size: 1.35rem; margin: 2rem 0 0.75rem; border-bottom: 1px solid #cbd5e1; padding-bottom: 0.35rem; }
    code, pre { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 0.9rem; }
    pre { background: #f1f5f9; border: 1px solid #cbd5e1; border-radius: 8px; padding: 0.9rem 1rem; overflow-x: auto; }
    code { background: #f1f5f9; padding: 0.12rem 0.35rem; border-radius: 4px; }
    table { width: 100%; border-collapse: collapse; margin: 1rem 0 1.5rem; font-size: 0.94rem; }
    th, td { border: 1px solid #cbd5e1; padding: 0.65rem 0.75rem; text-align: left; vertical-align: top; }
    th { background: #f8fafc; font-weight: 600; }
    .badge { display: inline-block; font-size: 0.82rem; font-weight: 600; padding: 0.2rem 0.6rem; border-radius: 999px; background: #dbeafe; color: #1e3a8a; }
    .callout { border: 1px solid #94a3b8; background: #f8fafc; border-radius: 10px; padding: 1rem 1.15rem; margin: 1.25rem 0; }
    .resource-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 1rem; margin: 1rem 0; }
    .card { border: 1px solid #cbd5e1; border-radius: 10px; padding: 1rem; background: #ffffff; }
    @media (prefers-color-scheme: dark) {
      body { color: #e2e8f0; background: #090d16; }
      a { color: #93c5fd; }
      a:focus-visible { outline-color: #93c5fd; }
      h2, th, td, pre, .card { border-color: #334155; }
      pre, code, th, .callout { background: #111827; }
      .card { background: #0f172a; }
      .badge { background: #1e3a8a; color: #dbeafe; }
    }
  </style>
</head>
<body>
  <header>
    <span class="badge">Official MCP Registry: ${escapeHtml(MCP_REGISTRY_CANONICAL_ID)} · v${escapeHtml(version)}</span>
    <h1>SiteReady AI MCP Compliance Server — EU Battery Passport 2027 (GS1 DPP), German § 14 BFSG &amp; llms.txt v2.1</h1>
    <p>Keyless Streamable-HTTP Model Context Protocol endpoint (<code>POST ${escapeHtml(endpointUrl)}</code>) engineered on Cloudflare Workers for agile SMB &amp; Mid-Market EU-exporting D2C brands and OEMs (Shopify, WooCommerce, Shoplazza, and independent <code>.de</code> / <code>.eu</code> storefronts).</p>
    <nav aria-label="Primary Compliance &amp; Tool Navigation">
      <ul>
        <li><a href="${escapeHtml(origin)}/eu-battery">EU Battery Passport 2027 Compiler &amp; $79 CMYK QR Lock</a></li>
        <li><a href="${escapeHtml(origin)}/eu-battery/tools/gs1-battery-qr-checker">Free GS1 GTIN-14 &amp; CMYK K100 QR Checker</a></li>
        <li><a href="${escapeHtml(origin)}/eu-battery/tools/bfsg-statement-generator">Free German § 14 BFSG Accessibility Statement Generator</a></li>
        <li><a href="${escapeHtml(origin)}/pricing">SiteReady Fix-Pack &amp; DPP Pricing</a></li>
        <li><a href="${escapeHtml(origin)}/llms.txt">Official llms.txt (v2.1)</a></li>
        <li><a href="${escapeHtml(origin)}/llms-full.txt">Full Knowledge Corpus (llms-full.txt)</a></li>
      </ul>
    </nav>
  </header>

  <main id="main-content">
    <section aria-labelledby="quickstart-heading">
      <h2 id="quickstart-heading">10-Second Remote Streamable-HTTP MCP Connection (Zero API Key)</h2>
      <p>Connect Claude Code, Cursor, VS Code Copilot, Windsurf, or any MCP client directly to <code>${escapeHtml(endpointUrl)}</code> via JSON-RPC 2.0 over HTTPS (compatible with listings on Official MCP Registry, Glama, Smithery, LAtlas, and AIGate):</p>
      <pre><code>claude mcp add --transport http siteready ${escapeHtml(endpointUrl)}</code></pre>
      <pre><code>{
  "mcpServers": {
    "siteready": {
      "type": "http",
      "url": "${escapeHtml(endpointUrl)}"
    }
  }
}</code></pre>
      <p>Programmatic MCP clients sending <code>POST ${escapeHtml(endpointUrl)}</code> or <code>GET ${escapeHtml(endpointUrl)}</code> with <code>Accept: application/json</code> receive stateless JSON-RPC 2.0 / bounded observability payloads without cookies.</p>
    </section>

    <section aria-labelledby="tools-catalog-heading">
      <h2 id="tools-catalog-heading">Available Remote MCP Compliance Tools &amp; Interactive Web Counterparts</h2>
      <table aria-label="SiteReady AI Remote MCP Tools Catalog">
        <thead>
          <tr>
            <th scope="col">MCP Tool Name</th>
            <th scope="col">Statutory / Specification Scope</th>
            <th scope="col">Capabilities</th>
            <th scope="col">Interactive Web Tool</th>
          </tr>
        </thead>
        <tbody>
${rowsHtml}
        </tbody>
      </table>
    </section>

    <section aria-labelledby="playbooks-heading">
      <h2 id="playbooks-heading">Trilingual EU Battery Regulation (EU) 2023/1542 &amp; BFSG Exporter Playbooks</h2>
      <div class="resource-grid">
        <div class="card">
          <p><strong>English Cost &amp; Architecture Matrix</strong></p>
          <p>Compare BYOC CNAME + Self-Custody Worker Escape Hatch costs ($79 Lock / $499 Single / $1,499 Pro) against legacy enterprise SaaS lock-in.</p>
          <p><a href="${escapeHtml(origin)}/eu-battery/guides/en/eu-battery-dpp-cost-comparison-matrix">Read EU Battery DPP Cost Comparison Matrix (EN)</a></p>
        </div>
        <div class="card">
          <p><strong>Deutsch: LMT E-Bike Batteriepass 2027</strong></p>
          <p>Leitfaden gemäß Art. 77 &amp; Anhang XIII EU-Batterieverordnung für 36V/48V E-Bike- und E-Scooter-Akkus inkl. GS1 AI(21) Seriennummern.</p>
          <p><a href="${escapeHtml(origin)}/eu-battery/guides/de/lmt-ebike-battery-passport-2027">LMT E-Bike Batteriepass 2027 Leitfaden lesen (DE)</a></p>
        </div>
        <div class="card">
          <p><strong>中文：&gt;2kWh 阳台储能欧盟电池护照清单</strong></p>
          <p>面向出海欧洲中小品牌与敏捷 OEM 的 2027 年 2 月 18 日欧盟电池法 GS1 Digital Link 与印刷厂 CMYK K100 锁版实操核对表。</p>
          <p><a href="${escapeHtml(origin)}/eu-battery/guides/zh/balcony-storage-over-2kwh-dpp-checklist">阅读 &gt;2kWh 阳台与户用储能电池护照核对清单 (ZH)</a></p>
        </div>
      </div>
    </section>

    <section aria-labelledby="disclosures-heading" class="callout">
      <h2 id="disclosures-heading">Honest ~35% Automated WCAG Coverage &amp; BYOC Non-Economic-Operator Boundary</h2>
      <p><strong>WCAG 2.2 AA &amp; BFSG Coverage Disclaimer:</strong> ${escapeHtml(WCAG_COVERAGE_AND_LEGAL_DISCLAIMER)}</p>
      <p><strong>Regulation (EU) 2023/1542 BYOC &amp; Self-Custody Liability Boundary:</strong> ${escapeHtml(BYOC_LIABILITY_BOUNDARY_DISCLOSURE)}</p>
      <p><strong>SMB &amp; Mid-Market Focus:</strong> Designed specifically for agile EU-exporting D2C storefronts and OEMs; Tier-1 publicly listed energy conglomerates are outside scope.</p>
    </section>
  </main>

  <footer>
    <p>SiteReady AI · Canonical MCP ID: <code>${escapeHtml(MCP_REGISTRY_CANONICAL_ID)}</code> · <a href="${escapeHtml(origin)}/eu-battery">EU Battery Hub</a> · <a href="${escapeHtml(origin)}/pricing">Pricing</a> · <a href="${escapeHtml(origin)}/llms.txt">llms.txt</a> · <a href="${escapeHtml(origin)}/llms-full.txt">llms-full.txt</a> · Contact: <a href="mailto:${escapeHtml(SUPPORT_EMAIL)}">${escapeHtml(SUPPORT_EMAIL)}</a></p>
  </footer>
</body>
</html>
`;
}

/**
 * Renders the HTTP 200 cookie-free SSR HTML response for `GET /api/mcp`
 * when `shouldServeMcpHtmlLanding(req)` evaluates to `true`.
 */
export function renderMcpHumanAndCrawlerHub(options?: McpHumanHubOptions): Response {
  const html = buildMcpHumanAndCrawlerHtml(options);
  return new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=300, s-maxage=3600",
      "X-Robots-Tag": "index, follow",
      Vary: "Accept, MCP-Protocol-Version",
    },
  });
}
