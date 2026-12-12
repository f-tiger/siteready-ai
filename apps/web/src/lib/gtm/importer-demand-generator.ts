import { PDFDocument, PDFName, PDFString, StandardFonts, cmyk, rgb } from "pdf-lib";
import {
  type D1DatabaseLike,
  type DppCloudflareEnv,
  type DppModelRow,
  type DppTenantRow,
  sha256Hex,
} from "@/lib/dpp/runtime";
import { DEFAULT_SITE_ORIGIN } from "@/lib/site-config";

/**
 * Round-10 Plan C: EU Importer, Solar Installer & E-Bike Dealer Procurement Demand Loop
 *
 * Hard Architectural & Legal Invariants (`GEMINI.md` & German UWG § 7):
 * 1. 100% Pure-JS Cloudflare Workers Edge Runtime Safe:
 *    - Zero Node built-in modules, zero headless browsers, zero native binaries, zero server-only crawler barrel imports.
 *    - Uses pure-JS `pdf-lib` (`%PDF-1.7`) for 1-page Purchase Order EU Battery Compliance Rider generation.
 * 2. Zero Server-Side Email Relay (UWG § 7 & Anti-Abuse):
 *    - NEVER dispatches emails from SiteReady AI servers (zero Resend, zero SMTP, zero outbound messaging webhooks).
 *    - Demand packs are 100% buyer-dispatched via client `mailto:` URI, 1-click copyable WeChat/WhatsApp text,
 *      and buyer-downloaded 1-page PO Compliance Rider PDF.
 * 3. Hard Negative ICP Enterprise Exclusion (`GEMINI.md` §4):
 *    - Tier-1 / listed / unicorn energy & hardware giants are classified strictly as `GIANT_INFO_ONLY`
 *      (`is_blocked_giant = 1` in `importer_supplier_checks`) with a neutral enterprise informational notice,
 *      zero sales pitch / demand pack, and ZERO inserts or updates in `gtm_leads`, `gtm_send_queue`,
 *      or `lead_channel_attribution`.
 */

export const MAX_IMPORTER_SUPPLIERS_PER_BATCH = 10;
export const MAX_IMPORTER_BATCH_CHECKS_PER_HOUR = 20;
export const IMPORTER_EDGE_LITE_TIMEOUT_MS = 2_200;
export const IMPORTER_EDGE_LITE_MAX_HTML_BYTES = 256 * 1024;
export const PLAN_C_IMPORTER_PRIORITY_BOOST = 50;

export const DE_IMPORTER_ART41_CITATION_CAPSULE =
  "Ab dem 18.02.2027 verpflichtet Artikel 41 der EU-Batterieverordnung (EU) 2023/1542 alle deutschen Solarteure, E-Bike-Händler, Großhändler und Importeure zu einer zwingenden Vorabprüfung vor dem Bereitstellen von Batterien auf dem Unionsmarkt. Vertreiber müssen verifizieren, dass jeder Hersteller einen physischen GS1-konformen QR-Code nach Art. 13 Abs. 6, für LMT-E-Bike-Akkus sowie stationäre Heimspeicher >2kWh einen vollständigen digitalen Batteriepass gemäß Art. 77 und Anhang XIII sowie eine barrierefreie Darstellung nach §14 BFSG bereitstellt. Ohne Nachweis drohen Verkaufsverbote, Zollstopps und wettbewerbsrechtliche Abmahnungen in der deutschen Lieferkette.";

export const DE_IMPORTER_ART41_FAQS = [
  {
    question:
      "Welche Prüfpflichten treffen deutsche Solarteure, E-Bike-Händler und Importeure ab dem 18.02.2027 nach Art. 41 EU-Batterieverordnung?",
    answer:
      "Gemäß Art. 41 der Verordnung (EU) 2023/1542 müssen Vertreiber vor dem Bereitstellen einer Batterie auf dem EU-Markt prüfen, ob der Hersteller bzw. Einführer den optisch lesbaren QR-Code nach Art. 13 Abs. 6 aufgebracht hat und für LMT-Batterien (E-Bikes) sowie stationäre Energiespeicher >2 kWh ein digitaler Batteriepass nach Art. 77 und Anhang XIII abrufbar ist.",
  },
  {
    question:
      "Versendet SiteReady AI beim Lieferanten-BOM-Check automatisch E-Mails an meine Hersteller?",
    answer:
      "Nein. Zur Wahrung von § 7 UWG und Ihres Lieferantenschutzes versendet SiteReady AI keinerlei E-Mails von eigenen Servern. Bei fehlendem Batteriepass erhalten Sie ein rein käufergesteuertes Anforderungs-Paket (dreisprachiger mailto:-Entwurf DE/EN/ZH, kopierbare WeChat-/WhatsApp-Nachricht sowie einen einseitigen PDF-Einkaufszusatz für Ihre Bestellung).",
  },
  {
    question:
      "Worin unterscheidet sich eine $79 Pre-Shipment QR-Reservierung von einem vollständigen Jahres-Batteriepass?",
    answer:
      "Die Stufe-1-Reservierung ($79 LOCK_79) sichert dem Werk vor dem Kartondruck eine permanente GS1-/Kurzlink-URI in reiner CMYK-K100-Druckqualität; die Anhang-XIII-Labordaten müssen jedoch vor der EU-Zolleinfuhr nachgetragen werden. Erst ein aktives Jahresabonnement ($499 / $1.499) mit bestätigten Parametern erhält den Stempel FULL ANNEX XIII & §14 BFSG VERIFIED.",
  },
  {
    question:
      "Warum spielt § 14 BFSG (Barrierefreiheitsstärkungsgesetz) beim EU-Batteriepass für Händler eine Rolle?",
    answer:
      "Öffentliche Produkt- und Konformitätsdokumente im elektronischen Geschäftsverkehr mit Verbrauchern müssen in Deutschland barrierefrei gemäß § 14 BFSG / EN 301 549 / WCAG 2.2 AA sowie ohne erzwungene Tracking-Cookies bereitgestellt werden, um Abmahnrisiken zu vermeiden.",
  },
] as const;

export type ImporterSupplierDppStatus =
  | "VERIFIED_ACTIVE"
  | "LOCKED_PRE_SHIPMENT"
  | "MISSING_HIGH_RISK"
  | "GIANT_INFO_ONLY";

export interface ImporterSupplierRawEntryObject {
  domain?: string;
  url?: string;
  brand?: string;
  sku?: string;
  brand_or_sku?: string;
  queried_brand_or_sku?: string;
  supplier_email?: string;
}

export type ImporterSupplierRawEntry = string | ImporterSupplierRawEntryObject;

export interface ImporterEdgeLiteSnapshot {
  domain: string;
  scanned_at: string;
  reachable: boolean;
  http_status: number | null;
  timeout_ms: number;
  has_gs1_dpp_link: boolean;
  has_bfsg_statement_link: boolean;
  has_html_lang: boolean;
  has_jsonld_schema: boolean;
  pdf_link_count: number;
  missing_img_alt_count: number;
  note?: string;
}

export type ImporterLiteAuditFn = (
  domain: string,
  options?: { timeoutMs?: number; fetchFn?: typeof fetch }
) => Promise<ImporterEdgeLiteSnapshot>;

export interface BuyerDispatchedDemandPack {
  dispatch_mode: "BUYER_CLIENT_ONLY";
  server_email_dispatched: false;
  supplier_domain: string;
  queried_sku: string | null;
  importer_country: string;
  audit_url: string;
  po_rider_pdf_url: string;
  mailto_subject: string;
  mailto_body: string;
  mailto_uri: string;
  wechat_whatsapp_text: string;
  languages: readonly ["DE", "EN", "ZH-CN"];
}

export interface ImporterPoComplianceRiderInput {
  supplierDomain: string;
  queriedSku?: string | null;
  importerCountry?: string;
  auditUrl?: string;
  baseOrigin?: string;
  generatedAtIso?: string;
}

export interface ImporterBatchSupplierResult {
  check_id: string;
  input: string;
  supplier_domain: string;
  queried_brand_or_sku: string | null;
  is_blocked_giant: boolean;
  dpp_status: ImporterSupplierDppStatus;
  status_label_de: string;
  summary_de: string;
  matched_rule?: string | null;
  verified_passport_url?: string | null;
  edge_lite_snapshot?: ImporterEdgeLiteSnapshot | null;
  demand_pack: BuyerDispatchedDemandPack | null;
}

export interface ClassifiedSupplierCandidate {
  ok: boolean;
  errorCode?: "EMPTY_ENTRY" | "SSRF_BLOCKED_HOST" | "INVALID_DOMAIN";
  errorMessage?: string;
  rawSummary: string;
  supplierDomain: string;
  queriedBrandOrSku: string | null;
  supplierEmailHint: string | null;
  isBlockedGiant: boolean;
  matchedGiantRule: string | null;
}

const HARD_GIANT_ROOT_DOMAINS = [
  "ecoflow.com",
  "ecoflow.de",
  "ecoflow.eu",
  "anker.com",
  "anker.de",
  "anker.eu",
  "ankersolix.com",
  "ankersolix.de",
  "ankersolix.eu",
  "sigenergy.com",
  "sigenergy.de",
  "sigenergy.eu",
  "jackery.com",
  "jackery.de",
  "jackery.eu",
  "bluettipower.com",
  "bluettipower.eu",
  "bluettipower.de",
  "bluetti.com",
  "bluetti.de",
  "bluetti.eu",
  "zendure.com",
  "zendure.de",
  "zendure.eu",
  "byd.com",
  "byd.de",
  "byd.eu",
  "huawei.com",
  "huawei.de",
  "huawei.eu",
  "sungrowpower.com",
  "sungrowpower.de",
  "sungrow.com",
  "sunsharetek.com",
  "sunsharetek.de",
  "sunsharetek.eu",
  "growatt.com",
  "growatt.de",
  "goodwe.com",
  "goodwe.de",
  "deyeinverter.com",
  "deye.com",
  "deye.de",
  "catl.com",
  "catl.de",
  "sonnen.de",
  "sonnenbatterie.de",
  "senec.com",
  "senec.de",
  "tesla.com",
  "tesla.de",
  "bosch-ebike.com",
  "bosch-ebike.de",
  "shimano.com",
  "shimano.de",
  "giant-bicycles.com",
  "giant-bicycles.de",
  "specialized.com",
  "specialized.de",
] as const;

const GIANT_SUBSTRING_TOKENS = [
  "ecoflow",
  "ankersolix",
  "anker solix",
  "sigenergy",
  "思格",
  "jackery",
  "bluettipower",
  "bluetti",
  "zendure",
  "huawei",
  "sungrow",
  "sunsharetek",
  "growatt",
  "goodwe",
  "deyeinverter",
  "sonnenbatterie",
  "bosch-ebike",
  "bosch ebike",
  "bosch e-bike",
  "shimano",
  "giant-bicycles",
  "specialized",
] as const;

const GIANT_BRAND_WORD_RE =
  /\b(?:ecoflow|anker|ankersolix|sigenergy|jackery|bluetti|bluettipower|zendure|byd|huawei|sungrow|sungrowpower|sunsharetek|growatt|goodwe|deye|deyeinverter|catl|sonnen|senec|tesla|shimano|specialized)\b/i;

const PUBLIC_STOCK_TICKER_RE = /\b(?:NYSE|NASDAQ|HKEX|SSE|SZSE)\s*:\s*[A-Z0-9]{1,10}\b/i;

const BLOCKED_INTERNAL_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".home.arpa",
  ".intranet",
  ".corp",
  ".lan",
  ".invalid",
  ".onion",
] as const;

const DOMAIN_HOSTNAME_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

const SIMPLE_EMAIL_RE = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/;

function cleanBaseOrigin(rawOrigin?: string): string {
  const candidate = (rawOrigin ?? DEFAULT_SITE_ORIGIN).trim().replace(/\/+$/, "");
  return candidate || DEFAULT_SITE_ORIGIN;
}

/**
 * Checks whether a hostname or IPv4/IPv6 literal targets localhost or RFC1918 / link-local space.
 */
export function isSsrfBlockedHost(rawHost: string): boolean {
  const host = rawHost.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!host) return true;
  if (host === "localhost" || host === "0.0.0.0" || host === "::1" || host === "::") {
    return true;
  }
  for (const suffix of BLOCKED_INTERNAL_SUFFIXES) {
    if (host.endsWith(suffix)) return true;
  }

  // Block raw IPv6 literals
  if (host.includes(":")) {
    return true;
  }

  // Block raw IPv4 literals (including localhost 127/8, private 10/8, 172.16/12, 192.168/16, link-local 169.254/16)
  if (/^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)) {
    return true;
  }
  if (/^0x[0-9a-f]+$/i.test(host) || /^\d+$/.test(host)) {
    return true;
  }
  return false;
}

/**
 * Evaluates Negative ICP enterprise exclusion (`GEMINI.md` §4) across domains, regional subdomains,
 * brand tokens (including CJK `思格`), and public stock ticker signatures.
 */
export function detectNegativeIcpEnterprise(
  candidateText: string,
  extractedDomain?: string | null
): { isGiant: boolean; matchedRule: string | null; canonicalGiantDomain: string | null } {
  const rawHost = (extractedDomain ?? "").trim().toLowerCase().replace(/^www\./, "");
  const validHost = DOMAIN_HOSTNAME_RE.test(rawHost) ? rawHost : "";
  if (validHost) {
    for (const root of HARD_GIANT_ROOT_DOMAINS) {
      if (validHost === root || validHost.endsWith(`.${root}`)) {
        return {
          isGiant: true,
          matchedRule: `denylist_domain:${root}`,
          canonicalGiantDomain: validHost,
        };
      }
    }
    for (const label of validHost.split(".")) {
      if (GIANT_BRAND_WORD_RE.test(label) && label.length >= 3) {
        return {
          isGiant: true,
          matchedRule: `denylist_subdomain_token:${label}`,
          canonicalGiantDomain: validHost,
        };
      }
    }
  }

  const normalizedText = candidateText.trim();
  const lower = normalizedText.toLowerCase();

  if (PUBLIC_STOCK_TICKER_RE.test(normalizedText)) {
    return {
      isGiant: true,
      matchedRule: "public_listed_ticker",
      canonicalGiantDomain: validHost || "listed-enterprise.invalid",
    };
  }

  for (const token of GIANT_SUBSTRING_TOKENS) {
    if (lower.includes(token)) {
      const matchedRoot =
        HARD_GIANT_ROOT_DOMAINS.find((d) => d.startsWith(token.replace(/\s+/g, ""))) ??
        (token === "思格" ? "sigenergy.com" : `${token.replace(/[^a-z0-9-]+/g, "-")}.com`);
      return {
        isGiant: true,
        matchedRule: `denylist_brand:${token}`,
        canonicalGiantDomain: validHost || matchedRoot,
      };
    }
  }

  const wordMatch = GIANT_BRAND_WORD_RE.exec(normalizedText);
  if (wordMatch?.[0]) {
    const tok = wordMatch[0].toLowerCase();
    const matchedRoot =
      HARD_GIANT_ROOT_DOMAINS.find((d) => d.startsWith(tok)) ?? `${tok}.com`;
    return {
      isGiant: true,
      matchedRule: `denylist_brand_word:${tok}`,
      canonicalGiantDomain: validHost || matchedRoot,
    };
  }

  return { isGiant: false, matchedRule: null, canonicalGiantDomain: null };
}

function extractDomainAndSkuFromText(raw: string): {
  schemeError: boolean;
  extractedHost: string | null;
  skuHint: string | null;
} {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { schemeError: false, extractedHost: null, skuHint: null };
  }

  // Reject non-HTTP(S) URI schemes such as file://, ftp://, javascript:, data:, gopher://
  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
  if (schemeMatch) {
    const scheme = schemeMatch[1]!.toLowerCase();
    if (scheme !== "http" && scheme !== "https") {
      return { schemeError: true, extractedHost: null, skuHint: null };
    }
  }

  // Split optional "domain.de | SKU-123" or "domain.de — Brand Model" delimiters
  const parts = trimmed
    .split(/\s*(?:\||—|–|,|;|\t)\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  const primaryToken = parts[0] ?? trimmed;
  const secondarySku = parts.length > 1 ? parts.slice(1).join(" / ").slice(0, 140) : null;

  let hostCandidate = primaryToken;
  let pathSkuHint: string | null = null;

  if (/^https?:\/\//i.test(primaryToken)) {
    try {
      const parsed = new URL(primaryToken);
      hostCandidate = parsed.hostname.toLowerCase();
      const cleanPath = parsed.pathname.replace(/^\/+|\/+$/g, "");
      if (cleanPath && !secondarySku) {
        pathSkuHint = cleanPath.slice(0, 120);
      }
    } catch {
      return { schemeError: false, extractedHost: null, skuHint: secondarySku };
    }
  } else {
    // Handle bare domain or domain/path or whitespace-separated "alpenspeicher.de AlpenVolt-5120"
    const wsTokens = primaryToken.split(/\s+/).filter(Boolean);
    const firstToken = wsTokens[0] ?? "";
    const slashIdx = firstToken.indexOf("/");
    const rawHostPart = (slashIdx >= 0 ? firstToken.slice(0, slashIdx) : firstToken)
      .toLowerCase()
      .replace(/:\d+$/, "")
      .replace(/\.+$/, "");
    hostCandidate = rawHostPart;
    if (!secondarySku && wsTokens.length > 1) {
      pathSkuHint = wsTokens.slice(1).join(" ").slice(0, 140);
    } else if (!secondarySku && slashIdx >= 0) {
      const afterSlash = firstToken.slice(slashIdx + 1).replace(/^\/+|\/+$/g, "");
      if (afterSlash) pathSkuHint = afterSlash.slice(0, 120);
    }
  }

  const normalizedHost = hostCandidate.replace(/^www\./, "").trim();
  return {
    schemeError: false,
    extractedHost: normalizedHost || null,
    skuHint: secondarySku ?? pathSkuHint,
  };
}

/**
 * Classifies a raw supplier BOM entry into:
 * - Blocked SSRF / invalid input (`ok: false`),
 * - Negative ICP giant (`ok: true`, `isBlockedGiant: true`), or
 * - Normalized SMB supplier domain (`ok: true`, `isBlockedGiant: false`).
 */
export function classifyImporterSupplierEntry(
  entry: ImporterSupplierRawEntry
): ClassifiedSupplierCandidate {
  let rawDomainOrUrl = "";
  let explicitSku: string | null = null;
  let supplierEmailHint: string | null = null;

  if (typeof entry === "string") {
    rawDomainOrUrl = entry.trim();
  } else if (entry && typeof entry === "object") {
    rawDomainOrUrl = String(
      entry.domain ?? entry.url ?? entry.brand ?? entry.brand_or_sku ?? ""
    ).trim();
    const skuRaw =
      entry.queried_brand_or_sku ?? entry.brand_or_sku ?? entry.sku ?? entry.brand;
    if (typeof skuRaw === "string" && skuRaw.trim()) {
      explicitSku = skuRaw.trim().slice(0, 140);
    }
    if (
      typeof entry.supplier_email === "string" &&
      SIMPLE_EMAIL_RE.test(entry.supplier_email.trim())
    ) {
      supplierEmailHint = entry.supplier_email.trim().toLowerCase();
    }
  }

  const combinedText = [rawDomainOrUrl, explicitSku ?? ""].filter(Boolean).join(" ").trim();
  if (!combinedText) {
    return {
      ok: false,
      errorCode: "EMPTY_ENTRY",
      errorMessage: "Supplier entry must not be empty.",
      rawSummary: "",
      supplierDomain: "",
      queriedBrandOrSku: null,
      supplierEmailHint: null,
      isBlockedGiant: false,
      matchedGiantRule: null,
    };
  }

  const extracted = extractDomainAndSkuFromText(rawDomainOrUrl || combinedText);
  if (extracted.schemeError) {
    return {
      ok: false,
      errorCode: "SSRF_BLOCKED_HOST",
      errorMessage: "Only public HTTP(S) domains or URLs are permitted.",
      rawSummary: combinedText,
      supplierDomain: "",
      queriedBrandOrSku: explicitSku,
      supplierEmailHint: null,
      isBlockedGiant: false,
      matchedGiantRule: null,
    };
  }

  if (extracted.extractedHost && isSsrfBlockedHost(extracted.extractedHost)) {
    return {
      ok: false,
      errorCode: "SSRF_BLOCKED_HOST",
      errorMessage: `Blocked private, loopback, or internal host: ${extracted.extractedHost}`,
      rawSummary: combinedText,
      supplierDomain: "",
      queriedBrandOrSku: explicitSku ?? extracted.skuHint,
      supplierEmailHint: null,
      isBlockedGiant: false,
      matchedGiantRule: null,
    };
  }

  // Check Negative ICP Enterprise Denylist BEFORE requiring a valid SMB storefront domain
  // so brand-only entries like "思格 Sigenergy" or "EcoFlow Delta Pro" also classify as GIANT_INFO_ONLY.
  const giantCheck = detectNegativeIcpEnterprise(combinedText, extracted.extractedHost);
  if (giantCheck.isGiant) {
    return {
      ok: true,
      rawSummary: combinedText,
      supplierDomain:
        extracted.extractedHost && DOMAIN_HOSTNAME_RE.test(extracted.extractedHost)
          ? extracted.extractedHost
          : (giantCheck.canonicalGiantDomain ?? "tier1-enterprise.invalid"),
      queriedBrandOrSku: explicitSku ?? extracted.skuHint,
      supplierEmailHint: null,
      isBlockedGiant: true,
      matchedGiantRule: giantCheck.matchedRule,
    };
  }

  const host = extracted.extractedHost;
  if (!host || host.length > 253 || !DOMAIN_HOSTNAME_RE.test(host)) {
    return {
      ok: false,
      errorCode: "INVALID_DOMAIN",
      errorMessage: `Invalid supplier domain "${rawDomainOrUrl}". Please enter a valid supplier domain (e.g. alpenspeicher.de).`,
      rawSummary: combinedText,
      supplierDomain: "",
      queriedBrandOrSku: explicitSku ?? extracted.skuHint,
      supplierEmailHint: null,
      isBlockedGiant: false,
      matchedGiantRule: null,
    };
  }

  return {
    ok: true,
    rawSummary: combinedText,
    supplierDomain: host,
    queriedBrandOrSku: explicitSku ?? extracted.skuHint,
    supplierEmailHint,
    isBlockedGiant: false,
    matchedGiantRule: null,
  };
}

/**
 * Self-contained pure-JS Edge 2.2s HTML lite check fallback (`edge_lite_snapshot_json`).
 * Enforces SSRF & Negative ICP guards and 256KB max response buffer (< 1.5MB cap).
 * Never throws on unreachable/offline domains.
 */
export async function runSelfContainedEdgeLiteHtmlCheck(
  domain: string,
  options?: { timeoutMs?: number; fetchFn?: typeof fetch }
): Promise<ImporterEdgeLiteSnapshot> {
  const scannedAt = new Date().toISOString();
  const timeoutMs = options?.timeoutMs ?? IMPORTER_EDGE_LITE_TIMEOUT_MS;
  const normalized = domain.trim().toLowerCase().replace(/^www\./, "");

  if (
    !normalized ||
    !DOMAIN_HOSTNAME_RE.test(normalized) ||
    isSsrfBlockedHost(normalized) ||
    detectNegativeIcpEnterprise(normalized, normalized).isGiant
  ) {
    return {
      domain: normalized,
      scanned_at: scannedAt,
      reachable: false,
      http_status: null,
      timeout_ms: timeoutMs,
      has_gs1_dpp_link: false,
      has_bfsg_statement_link: false,
      has_html_lang: false,
      has_jsonld_schema: false,
      pdf_link_count: 0,
      missing_img_alt_count: 0,
      note: "Skipped outbound fetch due to domain guard.",
    };
  }

  const fetchImpl = options?.fetchFn ?? globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return {
      domain: normalized,
      scanned_at: scannedAt,
      reachable: false,
      http_status: null,
      timeout_ms: timeoutMs,
      has_gs1_dpp_link: false,
      has_bfsg_statement_link: false,
      has_html_lang: false,
      has_jsonld_schema: false,
      pdf_link_count: 0,
      missing_img_alt_count: 0,
      note: "Fetch unavailable in runtime.",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchImpl(`https://${normalized}/`, {
      method: "GET",
      redirect: "manual",
      signal: controller.signal,
      headers: {
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
        "User-Agent": "SiteReady-EU-Art41-Preflight-Lite/1.0 (+https://siteready.agiscorecard.com)",
      },
    });

    let html = "";
    if (res.body) {
      const reader = res.body.getReader();
      const decoder = new TextDecoder("utf-8", { fatal: false });
      let totalBytes = 0;
      while (totalBytes < IMPORTER_EDGE_LITE_MAX_HTML_BYTES) {
        const { done, value } = await reader.read();
        if (done || !value) break;
        const slice =
          totalBytes + value.byteLength > IMPORTER_EDGE_LITE_MAX_HTML_BYTES
            ? value.subarray(0, IMPORTER_EDGE_LITE_MAX_HTML_BYTES - totalBytes)
            : value;
        html += decoder.decode(slice, { stream: true });
        totalBytes += slice.byteLength;
        if (totalBytes >= IMPORTER_EDGE_LITE_MAX_HTML_BYTES) {
          await reader.cancel().catch(() => undefined);
          break;
        }
      }
      html += decoder.decode();
    } else {
      html = (await res.text()).slice(0, IMPORTER_EDGE_LITE_MAX_HTML_BYTES);
    }

    const hasGs1DppLink = /\/01\/\d{14}\b|\/p\/[a-z0-9-]+\/[a-z0-9-]+/i.test(html);
    const hasBfsgLink = /barrierefreiheit|accessibility-statement|bfsg/i.test(html);
    const hasHtmlLang = /<html\b[^>]*\blang\s*=\s*["']?[a-z]{2}/i.test(html);
    const hasJsonLd = /application\/ld\+json/i.test(html);
    const pdfMatches = html.match(/href\s*=\s*["'][^"']+\.pdf(?:\?[^"']*)?["']/gi);
    const imgTags = html.match(/<img\b[^>]*>/gi) ?? [];
    const missingAltCount = imgTags.filter((tag) => !/\balt\s*=/i.test(tag)).length;

    return {
      domain: normalized,
      scanned_at: scannedAt,
      reachable: res.status >= 200 && res.status < 400,
      http_status: res.status,
      timeout_ms: timeoutMs,
      has_gs1_dpp_link: hasGs1DppLink,
      has_bfsg_statement_link: hasBfsgLink,
      has_html_lang: hasHtmlLang,
      has_jsonld_schema: hasJsonLd,
      pdf_link_count: pdfMatches ? pdfMatches.length : 0,
      missing_img_alt_count: missingAltCount,
    };
  } catch {
    return {
      domain: normalized,
      scanned_at: scannedAt,
      reachable: false,
      http_status: null,
      timeout_ms: timeoutMs,
      has_gs1_dpp_link: false,
      has_bfsg_statement_link: false,
      has_html_lang: false,
      has_jsonld_schema: false,
      pdf_link_count: 0,
      missing_img_alt_count: 0,
      note: "Unreachable or timed out within 2.2s Edge budget.",
    };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Builds the deterministic buyer-dispatched procurement demand pack (`mailto:`, WeChat/WhatsApp
 * factory-sales message, and PO Rider PDF download link) for an unpaid `MISSING_HIGH_RISK` SMB supplier.
 *
 * ZERO server-side email dispatch!
 */
export function buildImporterBuyerDemandPack(params: {
  supplierDomain: string;
  queriedSku?: string | null;
  importerCountry?: string;
  recipientEmail?: string | null;
  baseOrigin?: string;
}): BuyerDispatchedDemandPack {
  const domain = params.supplierDomain.trim().toLowerCase();
  const giantCheck = detectNegativeIcpEnterprise(
    `${domain} ${params.queriedSku ?? ""}`,
    domain
  );
  if (giantCheck.isGiant) {
    throw new Error(
      `Negative ICP Enterprise (${domain}) is strictly excluded from procurement demand generation.`
    );
  }

  const origin = cleanBaseOrigin(params.baseOrigin);
  const importerCountry = (params.importerCountry ?? "DE").trim().toUpperCase() || "DE";
  const skuLabel = params.queriedSku?.trim() ? params.queriedSku.trim() : null;
  const targetDescriptor = skuLabel ? `${domain} (SKU: ${skuLabel})` : domain;

  const auditUrl = `${origin}/scorecard/eu-audit/${encodeURIComponent(domain)}?ref=eu_importer_mandate`;
  const poRiderPdfUrl = `${origin}/api/public/importer-check?rider_pdf=1&domain=${encodeURIComponent(
    domain
  )}${skuLabel ? `&sku=${encodeURIComponent(skuLabel)}` : ""}&importer_country=${encodeURIComponent(
    importerCountry
  )}`;

  const mailtoSubject = `[EU Reg (EU) 2023/1542 Art. 41 PO Compliance] Digital Battery Passport & GS1 QR Required by 18.02.2027 — ${targetDescriptor}`;

  const mailtoBody = [
    `[DE — Pflichtnachweis gemäß Art. 41 EU-Batterieverordnung (EU) 2023/1542]`,
    `Sehr geehrtes Lieferanten- und Produktcompliance-Team (${targetDescriptor}),`,
    `im Rahmen unserer Einkaufs- und BOM-Freigabe (${importerCountry}) prüfen wir alle Batterie-, E-Bike- (LMT) und Heimspeicher-Lieferanten (>2 kWh) auf die ab 18.02.2027 geltende Händler-Prüfpflicht nach Art. 41 Verordnung (EU) 2023/1542.`,
    `Aktuell liegt für ${targetDescriptor} noch kein öffentlich verifizierter GS1-QR-Endpunkt (Art. 13 Abs. 6), kein digitaler EU-Batteriepass (Art. 77 / Anhang XIII) bzw. keine § 14 BFSG Barrierefreiheitserklärung vor. Ohne diesen Nachweis drohen ab Februar 2027 Verkaufsstopps und Zollverzögerungen in der EU.`,
    ``,
    `Bitte schließen Sie vor Kartondruck / Container-Verschiffung die technische Vorab-Reservierung ($79 Pre-Shipment QR Lock, 100 % auf das Jahresabo anrechenbar) oder die vollständige Anhang-XIII-Freischaltung über Ihren technischen Prüfbericht ab:`,
    `${auditUrl}`,
    ``,
    `---`,
    `[EN — Mandatory EU Importer & Distributor Procurement Notice (Reg. (EU) 2023/1542 Art. 41)]`,
    `Dear Export Sales & Compliance Team (${targetDescriptor}),`,
    `Under EU Battery Regulation (EU) 2023/1542 Article 41 (Distributor Verification Obligations effective 18 February 2027), EU distributors, solar installers, and E-bike dealers cannot place battery SKUs on the EU market without verifying:`,
    `1. Physical ISO/IEC 18004 / GS1 Digital Link CMYK K100 QR marking (Art. 13(6), min. 12mm x 12mm);`,
    `2. Public zero-cookie Digital Battery Passport for LMT E-bikes and >2 kWh storage (Art. 77 & Annex XIII);`,
    `3. Accessible consumer documentation (§ 14 BFSG / EN 301 549 / WCAG 2.2 AA).`,
    ``,
    `Please review your live technical preflight report and reserve your permanent GS1/shortlink QR before carton printing:`,
    `${auditUrl}`,
    ``,
    `---`,
    `[简体中文 — 欧盟进口商/经销商采购合规核验通知（工厂管理层摘要）]`,
    `致 ${targetDescriptor} 外贸及合规负责人：`,
    `依据欧盟新电池法规 (EU) 2023/1542 第41条（欧盟经销商与进口商强制核验义务），自 2027年2月18日 起，未配置第13(6)条合规 GS1 印刷二维码（纯黑 CMYK K100，>=12x12mm）及第77条数字电池护照 (DPP) 的 >2kWh 户储/阳台储能与电动自行车 (LMT) 电池，在欧盟将面临清关受阻与渠道禁售风险。`,
    `为保障 2027 订单顺利排产发运，请贵司在印制外箱前打开以下专属合规预检链接，完成 $79 出货前二维码锁定（100%抵扣年度合规包）或完整欧盟建档：`,
    `${auditUrl}`,
  ].join("\n");

  const safeRecipient =
    params.recipientEmail && SIMPLE_EMAIL_RE.test(params.recipientEmail.trim())
      ? params.recipientEmail.trim()
      : "";

  const mailtoUri = `mailto:${safeRecipient}?subject=${encodeURIComponent(
    mailtoSubject
  )}&body=${encodeURIComponent(mailtoBody)}`;

  const wechatWhatsappText = [
    `【EU 2027 Battery PO Compliance / Art. 41 Händler-Prüfpflicht】`,
    `Supplier / ブランド: ${targetDescriptor}`,
    `DE/EN: Before releasing our 2027 EU Purchase Order, EU Reg (EU) 2023/1542 Art. 41 requires verified Art. 13(6) CMYK K100 QR marking + Art. 77 Digital Battery Passport (customs & EU dealer sales freeze risk from 18.02.2027).`,
    `中文摘要：欧盟经销商依据 (EU) 2023/1542 第41条进行采购合规核验。为避免2027年2月起欧盟清关延误与禁售，请出货前点击下方预检链接锁定合规 GS1 二维码（$79印前锁定可100%抵扣年费）或完成第77条数字电池护照建档：`,
    `-> ${auditUrl}`,
  ].join("\n");

  return {
    dispatch_mode: "BUYER_CLIENT_ONLY",
    server_email_dispatched: false,
    supplier_domain: domain,
    queried_sku: skuLabel,
    importer_country: importerCountry,
    audit_url: auditUrl,
    po_rider_pdf_url: poRiderPdfUrl,
    mailto_subject: mailtoSubject,
    mailto_body: mailtoBody,
    mailto_uri: mailtoUri,
    wechat_whatsapp_text: wechatWhatsappText,
    languages: ["DE", "EN", "ZH-CN"],
  };
}

/**
 * Sanitizes text to WinAnsi-compatible codepoints so `pdf-lib` StandardFonts
 * never throw on unexpected CJK or emoji input while preserving German umlauts (`äöüÄÖÜß§€`).
 */
export function sanitizeWinAnsiPdfText(input: string): string {
  let out = "";
  for (let i = 0; i < input.length; i++) {
    const code = input.charCodeAt(i);
    if (code === 0x2013 || code === 0x2014) {
      out += "-";
    } else if (code === 0x2022 || code === 0x00b7) {
      out += " | ";
    } else if (code === 0x20ac) {
      out += "EUR";
    } else if ((code >= 0x20 && code <= 0x7e) || (code >= 0xa0 && code <= 0xff)) {
      out += input[i];
    } else if (code === 0x09 || code === 0x0a) {
      out += " ";
    } else {
      out += "?";
    }
  }
  return out;
}

function wrapTextLines(text: string, maxChars: number): string[] {
  const clean = sanitizeWinAnsiPdfText(text).replace(/\s+/g, " ").trim();
  if (!clean) return [];
  const words = clean.split(" ");
  const lines: string[] = [];
  let current = "";
  for (const word of words) {
    if (!current) {
      current = word;
    } else if (current.length + 1 + word.length <= maxChars) {
      current += ` ${word}`;
    } else {
      lines.push(current);
      current = word;
    }
  }
  if (current) lines.push(current);
  return lines;
}

/**
 * Generates a 1-page pure-JS `pdf-lib` (`%PDF-1.7`) Purchase Order EU Battery Compliance Rider
 * (`Purchase-Order-EU-Battery-Compliance-Rider.pdf`) for EU distributors, solar installers,
 * and E-bike importers to attach directly to 2027 supplier Purchase Orders.
 */
export async function generateImporterPoComplianceRiderPdf(
  input: ImporterPoComplianceRiderInput
): Promise<Uint8Array> {
  const domain = input.supplierDomain.trim().toLowerCase();
  if (!domain || !DOMAIN_HOSTNAME_RE.test(domain) || isSsrfBlockedHost(domain)) {
    throw new Error("Invalid supplierDomain for PO Compliance Rider PDF.");
  }
  if (detectNegativeIcpEnterprise(`${domain} ${input.queriedSku ?? ""}`, domain).isGiant) {
    throw new Error("Negative ICP Enterprise is excluded from PO Compliance Rider generation.");
  }

  const origin = cleanBaseOrigin(input.baseOrigin);
  const importerCountry = sanitizeWinAnsiPdfText(
    (input.importerCountry ?? "DE").trim().toUpperCase() || "DE"
  );
  const skuText = input.queriedSku?.trim()
    ? sanitizeWinAnsiPdfText(input.queriedSku.trim()).slice(0, 90)
    : "All 2027 EU-Bound Battery / Storage / LMT E-Bike SKUs";
  const generatedAtIso = (input.generatedAtIso ?? new Date().toISOString()).slice(0, 19) + "Z";
  const auditUrl =
    input.auditUrl?.trim() ||
    `${origin}/scorecard/eu-audit/${encodeURIComponent(domain)}?ref=eu_importer_mandate`;

  const doc = await PDFDocument.create();
  doc.setTitle(`Purchase-Order-EU-Battery-Compliance-Rider (${domain})`);
  doc.setAuthor("SiteReady AI Technical Compliance Compiler (BYOC)");
  doc.setSubject(
    "Regulation (EU) 2023/1542 Art. 13(6), Art. 41, Art. 77 & § 14 BFSG Purchase Order Compliance Rider"
  );

  // Also record uncompressed PDFString metadata so raw byte readers & document indexers can inspect key clauses
  const infoRef = doc.context.trailerInfo.Info;
  if (infoRef) {
    const infoDict = doc.context.lookup(infoRef) as
      | { set?: (k: PDFName, v: PDFString) => void }
      | undefined;
    if (infoDict && typeof infoDict.set === "function") {
      infoDict.set(
        PDFName.of("SiteReadyDocumentType"),
        PDFString.of("Purchase-Order-EU-Battery-Compliance-Rider")
      );
      infoDict.set(PDFName.of("SiteReadySupplierDomain"), PDFString.of(domain));
      infoDict.set(
        PDFName.of("SiteReadyStatutoryBasis"),
        PDFString.of("Regulation (EU) 2023/1542 Art. 13(6), Art. 41, Art. 77 & Sec. 14 BFSG")
      );
      infoDict.set(PDFName.of("SiteReadyRemediationUrl"), PDFString.of(auditUrl));
    }
  }

  const fontRegular = await doc.embedFont(StandardFonts.Helvetica);
  const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);

  // Single A4 page (595.28 x 841.89 pt)
  const page = doc.addPage([595.28, 841.89]);
  const inkBlack = cmyk(0, 0, 0, 1);
  const slateText = rgb(0.15, 0.2, 0.28);
  const accentBlue = rgb(0.11, 0.23, 0.54);
  const borderGray = rgb(0.78, 0.82, 0.88);
  const boxFill = rgb(0.96, 0.97, 0.99);
  const warnFill = rgb(1.0, 0.97, 0.92);
  const warnBorder = rgb(0.78, 0.42, 0.08);

  // Header Banner
  page.drawRectangle({
    x: 36,
    y: 760,
    width: 523.28,
    height: 52,
    color: accentBlue,
  });
  page.drawText("PURCHASE ORDER COMPLIANCE RIDER — EU BATTERY REGULATION (EU) 2023/1542", {
    x: 48,
    y: 792,
    size: 10.5,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  page.drawText(
    "Einkaufs-Zusatzvereinbarung (DE / EN): Art. 41 Haendler-Pruefpflicht, Art. 13(6) QR, Art. 77 DPP & § 14 BFSG",
    {
      x: 48,
      y: 774,
      size: 8.5,
      font: fontRegular,
      color: rgb(0.9, 0.94, 1),
    }
  );

  // Metadata Box
  page.drawRectangle({
    x: 36,
    y: 682,
    width: 523.28,
    height: 68,
    color: boxFill,
    borderColor: borderGray,
    borderWidth: 1,
  });
  page.drawText(`Supplier Domain / Lieferant: ${sanitizeWinAnsiPdfText(domain)}`, {
    x: 48,
    y: 733,
    size: 9.5,
    font: fontBold,
    color: inkBlack,
  });
  page.drawText(`Covered SKU / Modellreihe: ${skuText}`, {
    x: 48,
    y: 718,
    size: 9,
    font: fontRegular,
    color: slateText,
  });
  page.drawText(
    `EU Destination Market: ${importerCountry}   |   Statutory Enforcement Date: 18 February 2027   |   Generated: ${generatedAtIso}`,
    {
      x: 48,
      y: 703,
      size: 8.5,
      font: fontRegular,
      color: slateText,
    }
  );
  page.drawText(
    "Status at PO Preflight: MISSING_HIGH_RISK (No verified public EU Battery Passport or pre-shipment GS1 QR lock found)",
    {
      x: 48,
      y: 689,
      size: 8.5,
      font: fontBold,
      color: rgb(0.68, 0.14, 0.14),
    }
  );

  const clauses: ReadonlyArray<{ title: string; body: string }> = [
    {
      title:
        "1. Art. 41 (EU) 2023/1542 — Mandatory Distributor & Importer Verification Condition Precedent",
      body:
        "Pursuant to Article 41 of Regulation (EU) 2023/1542 (Haendler-Pruefpflicht), EU distributors, solar installers, and E-bike dealers are legally prohibited from making batteries available on the EU market from 18.02.2027 unless physical QR marking (Art. 13(6)) and Digital Battery Passport readiness (Art. 77) are verified prior to distribution. Compliance below is a condition precedent to container release.",
    },
    {
      title:
        "2. Art. 13(6) & Annex VI Part C — Physical CMYK K100 GS1 / ISO/IEC 18004 QR Print Specification",
      body:
        "Supplier warrants that every battery unit and outer carton bears an optical-grade ISO/IEC 18004 QR code printed in pure Key Black (CMYK K100: 0 0 0 1, zero rich-black RGB plate drift), minimum 12mm x 12mm physical dimension with a 4-module quiet zone, resolving to a permanent GS1 Digital Link (/01/<GTIN-14>) or permanent pre-shipment URI.",
    },
    {
      title:
        "3. Art. 77 & Annex XIII — EU Digital Battery Passport (LMT E-Bikes & >2 kWh Stationary/Balcony Storage)",
      body:
        "For Light Means of Transport (LMT E-bike) batteries and stationary/balcony energy storage systems >2 kWh, Supplier shall maintain an EU-hosted (Western Europe jurisdiction), zero-cookie public Annex XIII technical passport plus VIES-gated legitimate-interest repairer disassembly & safety documentation.",
    },
    {
      title:
        "4. § 14 BFSG (German Accessibility Strengthening Act) & EN 301 549 / WCAG 2.2 AA Consumer Access",
      body:
        "All public QR target pages and German consumer-facing battery compliance datasheets must render with semantic WCAG 2.2 AA HTML landmarks, zero tracking cookies, zero consent walls, and a published German Barrierefreiheitserklaerung (§ 14 BFSG / Anlage 3).",
    },
  ];

  let cursorY = 660;
  for (const clause of clauses) {
    page.drawText(sanitizeWinAnsiPdfText(clause.title), {
      x: 36,
      y: cursorY,
      size: 9.5,
      font: fontBold,
      color: accentBlue,
    });
    cursorY -= 14;
    const wrapped = wrapTextLines(clause.body, 96);
    for (const line of wrapped) {
      page.drawText(line, {
        x: 44,
        y: cursorY,
        size: 8.5,
        font: fontRegular,
        color: slateText,
      });
      cursorY -= 11.5;
    }
    cursorY -= 8;
  }

  // Supplier Self-Serve Remediation Callout Box
  const remBoxTop = cursorY - 4;
  page.drawRectangle({
    x: 36,
    y: remBoxTop - 74,
    width: 523.28,
    height: 74,
    color: warnFill,
    borderColor: warnBorder,
    borderWidth: 1.2,
  });
  page.drawText(
    "SUPPLIER TECHNICAL PREFLIGHT & PRE-SHIPMENT QR LOCK ($79 CREDITED 100% TOWARD ANNUAL PLAN):",
    {
      x: 48,
      y: remBoxTop - 18,
      size: 9,
      font: fontBold,
      color: inkBlack,
    }
  );
  page.drawText(
    "Complete pre-carton CMYK K100 QR reservation or full Annex XIII onboarding and generate an SHA-256 Importer Attestation PDF:",
    {
      x: 48,
      y: remBoxTop - 33,
      size: 8.3,
      font: fontRegular,
      color: slateText,
    }
  );
  page.drawText(sanitizeWinAnsiPdfText(auditUrl).slice(0, 108), {
    x: 48,
    y: remBoxTop - 49,
    size: 8.5,
    font: fontBold,
    color: accentBlue,
  });
  page.drawText(
    "Buyer Signature / Datum: ___________________________     Supplier Stamp & Sign-Off: ___________________________",
    {
      x: 48,
      y: remBoxTop - 66,
      size: 8.2,
      font: fontRegular,
      color: inkBlack,
    }
  );

  // Legal & BYOC Compiler Boundary Footer (GEMINI.md §6)
  page.drawLine({
    start: { x: 36, y: 74 },
    end: { x: 559.28, y: 74 },
    thickness: 0.75,
    color: borderGray,
  });
  page.drawText(
    "Disclaimer (GEMINI.md §6): SiteReady AI operates strictly as a technical BYOC compliance compiler and EU edge mirror, NOT as a law firm or",
    {
      x: 36,
      y: 60,
      size: 7.4,
      font: fontRegular,
      color: slateText,
    }
  );
  page.drawText(
    "statutory 10-year EU Economic Operator under Regulation (EU) 2023/1542. Automated DOM checks cover ~35% of machine-testable WCAG 2.2 AA rules",
    {
      x: 36,
      y: 49,
      size: 7.4,
      font: fontRegular,
      color: slateText,
    }
  );
  page.drawText(
    "and do not constitute legal advice. Dispatched strictly by the purchasing distributor/importer (zero SiteReady server-side email relay).",
    {
      x: 36,
      y: 38,
      size: 7.4,
      font: fontRegular,
      color: slateText,
    }
  );

  return doc.save({ useObjectStreams: false });
}

function extractRootDomainFromUrlLike(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== "string") return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  try {
    const withProto = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const host = new URL(withProto).hostname.toLowerCase().replace(/^www\./, "");
    return host || null;
  } catch {
    return null;
  }
}

function hostMatchesSupplierDomain(candidateHost: string | null, supplierDomain: string): boolean {
  if (!candidateHost) return false;
  const cleanHost = candidateHost.toLowerCase().replace(/^www\./, "");
  return cleanHost === supplierDomain || cleanHost.endsWith(`.${supplierDomain}`);
}

/**
 * Resolves an SMB supplier domain's verified EU Battery DPP status across
 * `dpp_tenants`, `dpp_models`, `dpp_shortlink_aliases`, and `gtm_leads` in `DB_EU`.
 */
export async function resolveSmbSupplierDppStatusInDb(
  db: D1DatabaseLike,
  supplierDomain: string,
  baseOrigin = DEFAULT_SITE_ORIGIN
): Promise<{
  dppStatus: "VERIFIED_ACTIVE" | "LOCKED_PRE_SHIPMENT" | "MISSING_HIGH_RISK";
  verifiedPassportUrl: string | null;
}> {
  const domain = supplierDomain.trim().toLowerCase();
  const origin = cleanBaseOrigin(baseOrigin);

  const [tenantsRes, aliasesRes, leadRow] = await Promise.all([
    db
      .prepare(
        `SELECT tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at
         FROM dpp_tenants`
      )
      .all<DppTenantRow>()
      .catch(() => ({ results: [] as DppTenantRow[], success: true })),
    db
      .prepare(
        `SELECT alias_id, tenant_id, brand_slug, sku_slug, gtin14_bound, cname_host
         FROM dpp_shortlink_aliases`
      )
      .all<{
        alias_id: string;
        tenant_id: string;
        brand_slug: string;
        sku_slug: string;
        gtin14_bound: string | null;
        cname_host: string | null;
      }>()
      .catch(() => ({
        results: [] as Array<{
          alias_id: string;
          tenant_id: string;
          brand_slug: string;
          sku_slug: string;
          gtin14_bound: string | null;
          cname_host: string | null;
        }>,
        success: true,
      })),
    db
      .prepare(`SELECT domain, outreach_status FROM gtm_leads WHERE domain = ?`)
      .bind(domain)
      .first<{ domain: string; outreach_status: string }>()
      .catch(() => null),
  ]);

  const matchedTenantIds = new Set<string>();
  const matchedTenants: DppTenantRow[] = [];

  for (const t of tenantsRes.results ?? []) {
    const customHost = extractRootDomainFromUrlLike(t.custom_hostname);
    const impressumHost = extractRootDomainFromUrlLike(t.eu_operator_impressum_url);
    if (
      hostMatchesSupplierDomain(customHost, domain) ||
      hostMatchesSupplierDomain(impressumHost, domain)
    ) {
      matchedTenantIds.add(t.tenant_id);
      matchedTenants.push(t);
    }
  }

  let matchedAliasPath: string | null = null;
  for (const alias of aliasesRes.results ?? []) {
    const aliasHost = extractRootDomainFromUrlLike(alias.cname_host);
    if (
      hostMatchesSupplierDomain(aliasHost, domain) ||
      matchedTenantIds.has(alias.tenant_id)
    ) {
      matchedTenantIds.add(alias.tenant_id);
      if (!matchedAliasPath) {
        matchedAliasPath = alias.gtin14_bound
          ? `${origin}/01/${alias.gtin14_bound}`
          : `${origin}/p/${alias.brand_slug}/${alias.sku_slug}`;
      }
    }
  }

  // Pull any additional tenant records matched via shortlink aliases
  for (const t of tenantsRes.results ?? []) {
    if (matchedTenantIds.has(t.tenant_id) && !matchedTenants.some((m) => m.tenant_id === t.tenant_id)) {
      matchedTenants.push(t);
    }
  }

  // Check dpp_models belonging to matched tenants OR referencing domain in public_json
  const allModelsRes = await db
    .prepare(
      `SELECT model_id, tenant_id, gtin14, regulatory_mode, public_json, operator_confirmed, status, updated_at
       FROM dpp_models`
    )
    .all<DppModelRow>()
    .catch(() => ({ results: [] as DppModelRow[], success: true }));

  const matchedModels: DppModelRow[] = [];
  for (const m of allModelsRes.results ?? []) {
    if (matchedTenantIds.has(m.tenant_id)) {
      matchedModels.push(m);
      continue;
    }
    if (m.public_json && m.public_json.toLowerCase().includes(domain)) {
      try {
        const parsed = JSON.parse(m.public_json) as Record<string, unknown>;
        const storeHost = extractRootDomainFromUrlLike(
          typeof parsed.de_store_utm_url === "string" ? parsed.de_store_utm_url : null
        );
        const opHost = extractRootDomainFromUrlLike(
          typeof parsed.eu_operator_impressum_url === "string"
            ? parsed.eu_operator_impressum_url
            : null
        );
        if (
          hostMatchesSupplierDomain(storeHost, domain) ||
          hostMatchesSupplierDomain(opHost, domain)
        ) {
          matchedModels.push(m);
          matchedTenantIds.add(m.tenant_id);
          const ownerTenant = (tenantsRes.results ?? []).find((t) => t.tenant_id === m.tenant_id);
          if (ownerTenant && !matchedTenants.some((mt) => mt.tenant_id === ownerTenant.tenant_id)) {
            matchedTenants.push(ownerTenant);
          }
        }
      } catch {
        // Ignore malformed JSON
      }
    }
  }

  const publishedModel = matchedModels.find((m) => m.status === "PUBLISHED");
  const hasAnnualPaidTenant = matchedTenants.some(
    (t) => t.tier === "SINGLE_499" || t.tier === "PRO_1499"
  );
  const isGtmPaidAnnual = leadRow?.outreach_status === "PAID_ANNUAL";

  if (hasAnnualPaidTenant || publishedModel || isGtmPaidAnnual) {
    const passportUrl = publishedModel
      ? `${origin}/01/${publishedModel.gtin14}`
      : matchedAliasPath;
    return {
      dppStatus: "VERIFIED_ACTIVE",
      verifiedPassportUrl: passportUrl,
    };
  }

  const lockedModel = matchedModels.find((m) => m.status === "LOCKED_PRE_SHIPMENT");
  const hasLock79Tenant = matchedTenants.some((t) => t.tier === "LOCK_79");
  const isGtmPaid79 = leadRow?.outreach_status === "PAID_79";

  if (hasLock79Tenant || lockedModel || isGtmPaid79) {
    const passportUrl = lockedModel
      ? `${origin}/01/${lockedModel.gtin14}`
      : matchedAliasPath;
    return {
      dppStatus: "LOCKED_PRE_SHIPMENT",
      verifiedPassportUrl: passportUrl,
    };
  }

  return {
    dppStatus: "MISSING_HIGH_RISK",
    verifiedPassportUrl: null,
  };
}

export function extractClientIpForRateLimit(req: Request): string {
  const cfIp = req.headers.get("cf-connecting-ip")?.trim();
  if (cfIp) return cfIp;
  const xff = req.headers.get("x-forwarded-for")?.split(",")[0]?.trim();
  if (xff) return xff;
  const realIp = req.headers.get("x-real-ip")?.trim();
  if (realIp) return realIp;
  return "anonymous-edge-client";
}

export async function enforceImporterKvRateLimit(
  env: DppCloudflareEnv,
  clientIp: string,
  maxPerHour = MAX_IMPORTER_BATCH_CHECKS_PER_HOUR,
  now = new Date()
): Promise<{
  allowed: boolean;
  count: number;
  limit: number;
  retryAfterSeconds: number;
}> {
  const hourBucket = now.toISOString().slice(0, 13); // YYYY-MM-DDTHH
  const ipHash = await sha256Hex(`siteready-importer-rl:${clientIp}`);
  const kvKey = `ratelimit:importer-check:${hourBucket}:${ipHash.slice(0, 24)}`;

  const existingRaw = await env.KV_LICENSES.get(kvKey);
  const existingCount = existingRaw ? Number.parseInt(existingRaw, 10) || 0 : 0;

  const secondsIntoHour = now.getUTCMinutes() * 60 + now.getUTCSeconds();
  const retryAfterSeconds = Math.max(60, 3600 - secondsIntoHour);

  if (existingCount >= maxPerHour) {
    return {
      allowed: false,
      count: existingCount,
      limit: maxPerHour,
      retryAfterSeconds,
    };
  }

  const nextCount = existingCount + 1;
  await env.KV_LICENSES.put(kvKey, String(nextCount), { expirationTtl: 3600 });
  return {
    allowed: true,
    count: nextCount,
    limit: maxPerHour,
    retryAfterSeconds,
  };
}
