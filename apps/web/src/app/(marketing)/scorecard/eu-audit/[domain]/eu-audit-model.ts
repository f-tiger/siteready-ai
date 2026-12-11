import {
  type DnsLookupFn,
  UrlGuardError,
  WCAG_AUTOMATED_DISCLAIMER,
  auditWcagHtml,
  generateLlmsTxt,
  guardedFetchHtml,
} from "@siteready/core-audit";

/**
 * Pure-TS Cloudflare Workers Edge-Safe Enterprise Filter & 3-Cut EU SMB Diagnostic Builder
 *
 * ZERO Playwright, ZERO JSDOM, ZERO Node `fs` or C++ addons — 100% compatible with
 * `@opennextjs/cloudflare` Worker bundle (`.open-next/worker.js`).
 */

export const EDGE_BLOCKED_ENTERPRISE_DOMAINS = [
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

export const EDGE_BLOCKED_BRAND_TOKENS = [
  "ecoflow",
  "anker",
  "ankersolix",
  "sigenergy",
  "思格",
  "jackery",
  "bluetti",
  "bluettipower",
  "zendure",
  "byd",
  "huawei",
  "sungrow",
  "sungrowpower",
  "growatt",
  "goodwe",
  "deye",
  "deyeinverter",
  "catl",
  "sonnen",
  "sonnenbatterie",
  "senec",
  "tesla",
  "bosch-ebike",
  "shimano",
  "giant-bicycles",
  "specialized",
] as const;

const BLOCKED_DOMAIN_SET = new Set<string>(EDGE_BLOCKED_ENTERPRISE_DOMAINS);
const UNAMBIGUOUS_SUBSTRINGS = EDGE_BLOCKED_BRAND_TOKENS.filter(
  (t) => t.length >= 6 || /[^\x00-\x7f]/.test(t)
);

export interface EnterpriseScopeCheck {
  outOfScope: boolean;
  matchedRule: string | null;
  reason: string | null;
}

/**
 * Synchronous (<1ms, zero network calls) check rejecting Tier-1 / listed / unicorn enterprises.
 */
export function checkEnterpriseScopeSync(rawInput: string): EnterpriseScopeCheck {
  let decoded = rawInput;
  try {
    decoded = decodeURIComponent(rawInput);
  } catch {
    // keep rawInput
  }
  const lower = decoded.trim().toLowerCase();
  if (lower.includes("思格")) {
    return {
      outOfScope: true,
      matchedRule: "brand_token:思格",
      reason: "Tier-1 / unicorn enterprise token detected (Sigenergy / 思格).",
    };
  }

  const host = lower
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.+$/, "");

  if (!host) {
    return { outOfScope: false, matchedRule: null, reason: null };
  }

  if (BLOCKED_DOMAIN_SET.has(host)) {
    return {
      outOfScope: true,
      matchedRule: `domain:${host}`,
      reason: `Tier-1 enterprise domain "${host}" is excluded by SiteReady AI's SMB Negative ICP Mandate.`,
    };
  }

  for (const blocked of BLOCKED_DOMAIN_SET) {
    if (host.endsWith(`.${blocked}`)) {
      return {
        outOfScope: true,
        matchedRule: `subdomain:${blocked}`,
        reason: `Regional enterprise subdomain "${host}" belongs to excluded root "${blocked}".`,
      };
    }
  }

  const labels = host.split(".").filter(Boolean);
  const bodyLabels = labels.length > 1 ? labels.slice(0, -1) : labels;

  for (const label of bodyLabels) {
    if ((EDGE_BLOCKED_BRAND_TOKENS as readonly string[]).includes(label)) {
      return {
        outOfScope: true,
        matchedRule: `brand_label:${label}`,
        reason: `Brand hostname "${host}" matches excluded Tier-1 enterprise "${label}".`,
      };
    }
    for (const part of label.split("-").filter(Boolean)) {
      if ((EDGE_BLOCKED_BRAND_TOKENS as readonly string[]).includes(part)) {
        return {
          outOfScope: true,
          matchedRule: `brand_subtoken:${part}`,
          reason: `Hostname "${host}" contains excluded Tier-1 enterprise token "${part}".`,
        };
      }
    }
    for (const sub of UNAMBIGUOUS_SUBSTRINGS) {
      if (label.includes(sub)) {
        return {
          outOfScope: true,
          matchedRule: `brand_substring:${sub}`,
          reason: `Hostname "${host}" matches excluded Tier-1 enterprise "${sub}".`,
        };
      }
    }
  }

  return { outOfScope: false, matchedRule: null, reason: null };
}

export function detectEnterpriseHtmlDisqualifier(html: string): EnterpriseScopeCheck {
  if (html.includes("思格")) {
    return {
      outOfScope: true,
      matchedRule: "content:思格",
      reason: "Storefront identifies excluded Tier-1 enterprise (Sigenergy / 思格).",
    };
  }
  const tickerMatch = html.match(/\b(?:NYSE|NASDAQ|HKEX|SSE|SZSE)\s*:/i);
  if (tickerMatch || /\/investor-relations(?:\b|\/|\?|#|"|')/i.test(html)) {
    return {
      outOfScope: true,
      matchedRule: tickerMatch ? `ticker:${tickerMatch[0]}` : "path:/investor-relations",
      reason: "Publicly listed enterprise detected via Investor Relations / stock exchange ticker disclosure.",
    };
  }
  let hreflangCount = 0;
  for (const m of html.matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = m[1] ?? "";
    if (/\brel\s*=\s*["']?alternate["'\s>]/i.test(attrs) && /\bhreflang\s*=\s*["'][^"']+["']/i.test(attrs)) {
      hreflangCount++;
    }
  }
  if (hreflangCount > 15) {
    return {
      outOfScope: true,
      matchedRule: `hreflang:${hreflangCount}`,
      reason: `Multinational enterprise storefront detected (${hreflangCount} hreflang country alternates > 15).`,
    };
  }
  return { outOfScope: false, matchedRule: null, reason: null };
}

export interface DppPreviewSlotView {
  key: string;
  labelDe: string;
  statutoryRef: string;
  valueDisplay: string | null;
  missingReasonDe: string | null;
}

export interface OverlayBloatDiagnosticView {
  detected: boolean;
  vendors: string[];
  estimatedAnnualWasteUsd: string | null;
  scriptMatches: string[];
}

export interface AiShoppingBotDiagnosticView {
  robotsTxtChecked: boolean;
  blockedBots: string[];
  allowsAllAiShoppingBots: boolean;
  hasProductJsonLd: boolean;
  hasOffersJsonLd: boolean;
  hasGtinJsonLd: boolean;
  status: "READY" | "PARTIAL_GAP" | "BOT_BLOCKED";
}

/**
 * Safe-Harbor Public Masking: strips raw vulnerable CSS selector paths and raw HTML tag snippets
 * from unclaimed public diagnostic summaries while preserving high-level WCAG 2.2 AA category guidance.
 */
export function maskSafeHarborFindingDetail(rawDetail: string): {
  text: string;
  masked: boolean;
} {
  if (!rawDetail || typeof rawDetail !== "string") {
    return { text: "", masked: false };
  }
  let masked = false;
  let cleaned = rawDetail;

  // 1. Mask raw HTML tags with attributes (allow benign generic mentions like `<html lang="de">` or `<label for>` only when no selector/id/class payload)
  const htmlAttrTagRe =
    /<\s*(?:input|button|form|div|span|section|iframe|img|a|select|textarea)\b[^>]*(?:\bid=|\bclass=|\bname=|\bdata-|\bsrc=|\bhref=)[^>]*>/gi;
  if (htmlAttrTagRe.test(cleaned)) {
    masked = true;
    cleaned = cleaned.replace(htmlAttrTagRe, "[Safe-Harbor Masked DOM Element]");
  }

  // 2. Mask compound CSS selector chains (`#checkout > input.email`, `form.cart button[data-id]`, `.foo__bar > .baz:nth-child(2)`)
  const cssChainRe =
    /(?:(?:[a-z0-9_-]+)?(?:#[a-zA-Z_][\w-]*|\.[a-zA-Z_][\w-]{2,}|\[data-[\w-]+(?:=[^\]]+)?\])(?:\s*(?:>|~|\+|\s)\s*(?:[a-z0-9_-]+)?(?:#[a-zA-Z_][\w-]*|\.[a-zA-Z_][\w-]{2,}|:[a-z-]+(?:\([^)]*\))?|\[[^\]]+\]))+)|(?:#[a-zA-Z_][\w-]{2,}(?:\.[a-zA-Z_][\w-]+|:nth-child\([^)]+\)))/g;
  if (cssChainRe.test(cleaned)) {
    masked = true;
    cleaned = cleaned.replace(cssChainRe, "[Safe-Harbor Masked CSS Selector]");
  }

  // 3. Mask standalone attribute/ID/BEM selectors (`[data-testid="..."]`, `#shopify-section-...`, `.shopify-payment-button__...`)
  const standaloneSelectorRe =
    /\[(?:data-[\w-]+|aria-[\w-]+|id|name)\s*[~|^$*]?=\s*["'][^"']+["']\]|#[a-zA-Z][\w-]{3,}|\.[a-zA-Z][\w-]*__[\w-]+/g;
  if (standaloneSelectorRe.test(cleaned)) {
    masked = true;
    cleaned = cleaned.replace(standaloneSelectorRe, "[Safe-Harbor Masked Selector]");
  }

  return { text: cleaned.replace(/\s+/g, " ").trim(), masked };
}

function detectInlineOverlayBloatFromHtml(html: string): OverlayBloatDiagnosticView {
  if (!html) {
    return {
      detected: false,
      vendors: [],
      estimatedAnnualWasteUsd: null,
      scriptMatches: [],
    };
  }
  const rules: Array<{ vendor: string; token: string; re: RegExp }> = [
    { vendor: "accessiBe", token: "acsbapp.com", re: /acsbapp\.com|acsbjs\.com/i },
    { vendor: "UserWay", token: "userway.org", re: /userway\.org/i },
    { vendor: "EqualWeb", token: "equalweb.com", re: /equalweb\.com|nagich\.co\.il/i },
    { vendor: "Nagish", token: "nagish.com", re: /nagish\.com/i },
  ];
  const vendors: string[] = [];
  const scriptMatches: string[] = [];
  for (const r of rules) {
    if (r.re.test(html)) {
      vendors.push(r.vendor);
      scriptMatches.push(r.token);
    }
  }
  return {
    detected: vendors.length > 0,
    vendors,
    estimatedAnnualWasteUsd: vendors.length > 0 ? "~$490-$1,490/yr" : null,
    scriptMatches,
  };
}

export interface ThreeCutSmbDiagnosticData {
  domain: string;
  liveFetchSucceeded: boolean;
  syncedSnapshotApplied?: boolean;
  scanNotice: string | null;
  lock79Href: string;
  modelSku: string;
  overlayBloat?: OverlayBloatDiagnosticView;
  aiShoppingBotStatus?: AiShoppingBotDiagnosticView;
  cut1: {
    passedChecks: number;
    totalChecks: number;
    errorCount: number;
    warningCount: number;
    disclaimer: string;
    safeHarborMasked?: boolean;
    storefrontFindings: Array<{ area: string; criterion: string; severity: "error" | "warning"; detail: string }>;
  };
  cut2: {
    brandName: string;
    modelName: string;
    regulatoryMode: "ITEM_DPP" | "BATCH_QR";
    batteryCategoryLabel: string;
    detectedCapacityKwh: number | null;
    slots: DppPreviewSlotView[];
  };
  cut3: {
    llmsTxtHttpStatus: number | null;
    hasProductJsonLd: boolean;
    generatedLlmsPreview: string;
    linkCount: number;
    sections: string[];
    missingAiProcurementSignals: string[];
    ecobackTariffEurPerKwh: number;
  };
}

export interface SyncedGtmLeadAuditRow {
  domain?: string;
  brand_name?: string | null;
  flagship_sku?: string | null;
  sub_vertical?: string | null;
  wcag_critical_count?: number | null;
  audit_snapshot_json?: string | null;
}

export function buildPreCnyLock79Href(domain: string, modelSku?: string | null): string {
  const cleanSku = (modelSku ?? "").trim();
  const params = new URLSearchParams();
  params.set("domain", domain);
  if (cleanSku) {
    params.set("sku", cleanSku);
  }
  params.set("lock_mode", "pre_cny");
  return `/eu-battery?${params.toString()}`;
}

function parseNumberToken(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number.parseFloat(raw.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}

export async function buildThreeCutSmbDiagnostic(
  domain: string,
  deps?: { fetchFn?: typeof fetch; lookupFn?: DnsLookupFn; skipLiveFetch?: boolean }
): Promise<{ enterpriseBlocked: EnterpriseScopeCheck | null; diagnostic: ThreeCutSmbDiagnosticData | null }> {
  let html = "";
  let finalUrl = `https://${domain}`;
  let liveFetchSucceeded = false;
  let scanNotice: string | null = null;
  let llmsTxtHttpStatus: number | null = null;

  if (!deps?.skipLiveFetch) {
    try {
      const fetched = await guardedFetchHtml(`https://${domain}`, undefined, deps);
      html = fetched.html;
      finalUrl = fetched.finalUrl;
      liveFetchSucceeded = true;

      const enterpriseHtmlCheck = detectEnterpriseHtmlDisqualifier(html);
      if (enterpriseHtmlCheck.outOfScope) {
        return { enterpriseBlocked: enterpriseHtmlCheck, diagnostic: null };
      }

      const fetchFn = deps?.fetchFn ?? globalThis.fetch;
      try {
        const llmsRes = await fetchFn(`${fetched.origin}/llms.txt`, {
          method: "GET",
          redirect: "manual",
          signal: AbortSignal.timeout(3_500),
        });
        const ct = (llmsRes.headers.get("content-type") ?? "").toLowerCase();
        llmsTxtHttpStatus =
          llmsRes.status === 200 && !ct.includes("text/html")
            ? 200
            : llmsRes.status === 200
              ? 404
              : llmsRes.status;
      } catch {
        llmsTxtHttpStatus = null;
      }
    } catch (err) {
      scanNotice =
        err instanceof UrlGuardError
          ? `Live-Abruf Hinweis (${err.code}): ${err.message} — Zeige deterministische VO (EU) 2023/1542 Pflichtfeld-Matrix ohne erfundene Messwerte.`
          : `Live-Abruf von https://${domain} derzeit nicht erreichbar — Zeige deterministische VO (EU) 2023/1542 Pflichtfeld-Matrix ohne erfundene Messwerte.`;
    }
  }

  const wcag = liveFetchSucceeded
    ? auditWcagHtml(html)
    : {
        passedChecks: 0,
        totalChecks: 6,
        issueCounts: { errors: 0, warnings: 0 },
        issues: [],
        disclaimer: WCAG_AUTOMATED_DISCLAIMER,
      };

  const llms = liveFetchSucceeded
    ? generateLlmsTxt(html, finalUrl)
    : {
        specVersion: "2.1-nov-2026" as const,
        title: domain,
        summary: `EU-exporting energy & battery storefront (${domain})`,
        baseUrl: `https://${domain}`,
        sections: ["Products & Technical Datasheets", "EU Compliance & Legal"],
        linkCount: 2,
        content: [
          `# ${domain}`,
          `> EU-exporting energy & battery storefront (${domain}) — technical datasheets & GS1 Digital Link readiness.`,
          `Base URL: https://${domain}`,
          "",
          "## Products & Technical Datasheets",
          "- [Flagship Battery Datasheet](/products): Public rated energy (kWh), voltage (V), and cell chemistry",
          "",
          "## EU Compliance & Legal",
          "- [Impressum & EU Economic Operator](/impressum): Statutory EU Economic Operator disclosure",
        ].join("\n"),
      };

  const stripTags = (s: string) => s.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  const h1Match = html.match(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i);
  const titleMatch = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
  const plainText = stripTags(html);

  const brandName = domain
    .split(".")[0]
    .replace(/-/g, " ")
    .replace(/\b\w/g, (c) => c.toUpperCase());
  const modelName =
    (h1Match && stripTags(h1Match[1]).slice(0, 80)) ||
    (titleMatch && stripTags(titleMatch[1]).split(/[—|–-]/)[0]?.trim().slice(0, 80)) ||
    `${brandName} EU-Batteriemodell`;
  const modelSku =
    modelName
      .toUpperCase()
      .replace(/[^A-Z0-9._-]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 32) || "EU-BATTERY-SKU";
  const lock79Href = `/eu-battery?domain=${encodeURIComponent(domain)}`;

  const kwhMatch = plainText.match(/\b(\d{1,3}(?:[.,]\d{1,3})?)\s*kwh\b/i);
  const whMatch = plainText.match(/\b(\d{2,5}(?:[.,]\d{1,2})?)\s*wh\b/i);
  let capacityKwh = kwhMatch ? parseNumberToken(kwhMatch[1]) : null;
  if (capacityKwh === null && whMatch) {
    const wh = parseNumberToken(whMatch[1]);
    if (wh !== null) capacityKwh = Number((wh / 1000).toFixed(3));
  }

  const voltMatch = plainText.match(/\b(\d{2,3}(?:[.,]\d{1,2})?)\s*v(?:olt)?\b/i);
  const voltageV = voltMatch ? parseNumberToken(voltMatch[1]) : null;
  const ahMatch = plainText.match(/\b(\d{1,4}(?:[.,]\d{1,2})?)\s*ah\b/i);
  const capacityAh = ahMatch ? parseNumberToken(ahMatch[1]) : null;
  const hasLifepo4 = /\blifepo4\b|\blfp\b|\blithium[-\s]*eisenphosphat\b/i.test(plainText);
  const hasNmc = /\bnmc\b|\bnickel[-\s]*mangan[-\s]*kobalt\b/i.test(plainText);
  const chemistry = hasLifepo4 ? "LiFePO4" : hasNmc ? "NMC" : null;

  const isEbike = /\b(?:e-bike|ebike|pedelec|fahrradakku)\b/i.test(plainText + " " + domain);
  const isOver2Kwh =
    (capacityKwh !== null && capacityKwh > 2) ||
    /\b(?:balkonkraftwerk|heimspeicher|balkonspeicher|solarspeicher)\b/i.test(plainText + " " + domain);

  const regulatoryMode: "ITEM_DPP" | "BATCH_QR" =
    isEbike || isOver2Kwh ? "ITEM_DPP" : "BATCH_QR";
  const batteryCategoryLabel = isEbike
    ? "LMT / E-Bike-Batterie (Art. 77 — Einzel-Batteriepass /01/…/21/…)"
    : isOver2Kwh
      ? "Stationärer Speicher > 2 kWh (Art. 77 — Einzel-Batteriepass /01/…/21/…)"
      : "Geräte-/Portabelbatterie ≤ 2 kWh (Anhang VI — Modell-/Chargen-QR /01/…/10/…)";

  const hasCookieDialogIssue =
    liveFetchSucceeded &&
    /(?:cookie|consent)/i.test(html) &&
    !/role\s*=\s*["'](?:dialog|alertdialog)["']/i.test(html);

  const rawStorefrontFindings = wcag.issues.slice(0, 4).map((iss) => ({
    area:
      iss.ruleId === "form-labels"
        ? "Checkout & Varianten-Formulare"
        : iss.ruleId === "html-lang"
          ? "Storefront Sprachdeklaration (BFSG)"
          : "Storefront Produkt-DOM",
    criterion: iss.wcagCriterion,
    severity: iss.severity,
    detail: maskSafeHarborFindingDetail(iss.message).text,
  }));

  if (hasCookieDialogIssue) {
    rawStorefrontFindings.unshift({
      area: "Cookie-Consent-Modal",
      criterion: "WCAG 4.1.2 / BFSG § 3",
      severity: "warning",
      detail:
        "Cookie-Banner erkannt ohne semantisches role=\"dialog\" / aria-modal Fokus-Landmark für Tastatur- & Screenreader-Nutzer.",
    });
  }
  const storefrontFindings = rawStorefrontFindings;

  // Strictly truthful slots: unverified lab values are ALWAYS null (`GEMINI.md` §6)
  const slots: DppPreviewSlotView[] = [
    {
      key: "energy_capacity_kwh",
      labelDe: "Nennenergie (kWh)",
      statutoryRef: "Anhang VI Teil A Nr. 4",
      valueDisplay: capacityKwh !== null ? `${capacityKwh} kWh (öffentlich erkannt)` : null,
      missingReasonDe:
        capacityKwh !== null
          ? null
          : "null — Keine maschinenlesbare Nennenergie (kWh/Wh) im öffentlichen Shop-DOM gefunden.",
    },
    {
      key: "nominal_voltage_and_ah",
      labelDe: "Nennspannung (V) & Kapazität (Ah)",
      statutoryRef: "Anhang VI Teil A Nr. 4",
      valueDisplay:
        voltageV !== null || capacityAh !== null
          ? `${voltageV !== null ? `${voltageV} V` : "V fehlt"} / ${capacityAh !== null ? `${capacityAh} Ah` : "Ah fehlt"}`
          : null,
      missingReasonDe:
        voltageV !== null || capacityAh !== null
          ? null
          : "null — Nennspannung (V) und Amperestunden (Ah) nicht strukturiert im Produkt-DOM deklariert.",
    },
    {
      key: "chemistry",
      labelDe: "Zellchemie & kritische Rohstoffe",
      statutoryRef: "Anhang VI Teil A Nr. 5–6",
      valueDisplay: chemistry ? `${chemistry} (unbestätigter Shop-Text)` : null,
      missingReasonDe: chemistry
        ? null
        : "null — Zellchemie (LiFePO4 / NMC) und kritische Rohstoffe fehlen im öffentlichen Datenblatt.",
    },
    {
      key: "carbon_footprint_kg_co2e_per_kwh",
      labelDe: "CO2-Fußabdruck (kg CO2e / kWh) & Leistungsklasse",
      statutoryRef: "Art. 7 VO (EU) 2023/1542",
      valueDisplay: null,
      missingReasonDe:
        "null — Pflichtlaborwert fehlt (kein verifiziertes Lebenszyklus-CO2-Prüfzertifikat im öffentlichen DOM; wird niemals geschätzt).",
    },
    {
      key: "recycled_content_shares_pct",
      labelDe: "Rezyklatanteile (Kobalt / Lithium / Nickel / Blei %)",
      statutoryRef: "Art. 8 VO (EU) 2023/1542",
      valueDisplay: null,
      missingReasonDe:
        "null — Pflichtangabe fehlt (keine Lieferketten-/Schmelzhütten-Nachweise veröffentlicht; wird niemals fabriziert).",
    },
    {
      key: "eu_declaration_of_conformity_url",
      labelDe: "EU-Konformitätserklärung (CE / Art. 18 PDF-URI)",
      statutoryRef: "Art. 18 & Anhang XIII",
      valueDisplay: null,
      missingReasonDe:
        "null — Keine öffentlich verlinkte EU-Konformitätserklärung unter einer dauerhaften GS1 Digital Link URI gefunden.",
    },
  ];

  const hasProductJsonLd =
    liveFetchSucceeded &&
    /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>[\s\S]*?"@type"\s*:\s*"Product"/i.test(
      html
    );
  const hasOffersJsonLd =
    hasProductJsonLd && /"offers"\s*:/i.test(html);
  const hasGtinJsonLd =
    hasProductJsonLd && /"gtin(?:8|12|13|14)?"\s*:/i.test(html);

  const inlineOverlayBloat = detectInlineOverlayBloatFromHtml(html);
  const inlineAiBotStatus: AiShoppingBotDiagnosticView = {
    robotsTxtChecked: false,
    blockedBots: [],
    allowsAllAiShoppingBots: true,
    hasProductJsonLd,
    hasOffersJsonLd,
    hasGtinJsonLd,
    status:
      hasProductJsonLd && hasOffersJsonLd && hasGtinJsonLd
        ? "READY"
        : "PARTIAL_GAP",
  };

  const missingAiProcurementSignals: string[] = [];
  if (llmsTxtHttpStatus !== 200) {
    missingAiProcurementSignals.push(
      `Root /llms.txt fehlt (HTTP ${llmsTxtHttpStatus ?? "nicht erreichbar"}) — B2B-Einkaufsagenten (ChatGPT, Claude, Perplexity) finden keinen verifizierten Datenblatt-Index nach llmstxt.org v2.1.`
    );
  }
  if (!hasProductJsonLd) {
    missingAiProcurementSignals.push(
      "Schema.org/Product JSON-LD fehlt oder enthält keine kanonische GTIN-14 + GS1 Digital Link (/01/{gtin14}/21/{serial}) Verknüpfung."
    );
  }
  missingAiProcurementSignals.push(
    "Kein öffentlicher VO (EU) 2023/1542 Feed-Eintrag für unabhängige deutsche Amortisationsrechner (getecoback.com) aktiv."
  );

  return {
    enterpriseBlocked: null,
    diagnostic: {
      domain,
      liveFetchSucceeded,
      scanNotice,
      lock79Href,
      modelSku,
      overlayBloat: inlineOverlayBloat,
      aiShoppingBotStatus: inlineAiBotStatus,
      cut1: {
        passedChecks: wcag.passedChecks,
        totalChecks: wcag.totalChecks,
        errorCount: wcag.issueCounts.errors,
        warningCount: wcag.issueCounts.warnings,
        disclaimer: WCAG_AUTOMATED_DISCLAIMER,
        safeHarborMasked: true,
        storefrontFindings,
      },
      cut2: {
        brandName,
        modelName,
        regulatoryMode,
        batteryCategoryLabel,
        detectedCapacityKwh: capacityKwh,
        slots,
      },
      cut3: {
        llmsTxtHttpStatus,
        hasProductJsonLd,
        generatedLlmsPreview: llms.content.split("\n").slice(0, 14).join("\n"),
        linkCount: llms.linkCount,
        sections: llms.sections,
        missingAiProcurementSignals,
        ecobackTariffEurPerKwh: 0.34,
      },
    },
  };
}

/**
 * Fallback & enrichment layer hydrating `/scorecard/eu-audit/[domain]` from
 * `DB_EU.gtm_leads.audit_snapshot_json` (synced via `POST /api/internal/gtm-telemetry`
 * by CLI runners) when static artifacts or live storefront fetches are unavailable,
 * while preserving truthful `null` lab metrics (`GEMINI.md` §6).
 */
export function applySyncedGtmAuditSnapshot(
  base: ThreeCutSmbDiagnosticData,
  leadRow: SyncedGtmLeadAuditRow | null | undefined,
  querySkuOverride?: string | null
): ThreeCutSmbDiagnosticData {
  const overrideSku = (querySkuOverride ?? "").trim();
  const maskedBaseFindings = base.cut1.storefrontFindings.map((f) => ({
    ...f,
    detail: maskSafeHarborFindingDetail(f.detail).text,
  }));

  if (!leadRow && !overrideSku) {
    return {
      ...base,
      lock79Href: buildPreCnyLock79Href(base.domain, base.modelSku),
      cut1: {
        ...base.cut1,
        safeHarborMasked: true,
        storefrontFindings: maskedBaseFindings,
      },
    };
  }

  let parsedSnapshot: Record<string, unknown> | null = null;
  if (typeof leadRow?.audit_snapshot_json === "string" && leadRow.audit_snapshot_json.trim()) {
    try {
      const candidate = JSON.parse(leadRow.audit_snapshot_json) as unknown;
      if (candidate && typeof candidate === "object" && !Array.isArray(candidate)) {
        parsedSnapshot = candidate as Record<string, unknown>;
      }
    } catch {
      parsedSnapshot = null;
    }
  }

  const syncedBrand =
    (typeof leadRow?.brand_name === "string" && leadRow.brand_name.trim()) ||
    base.cut2.brandName;
  const syncedFlagshipSku =
    overrideSku ||
    (typeof leadRow?.flagship_sku === "string" && leadRow.flagship_sku.trim()) ||
    base.modelSku;

  const syncedFindings: Array<{
    area: string;
    criterion: string;
    severity: "error" | "warning";
    detail: string;
  }> = [];

  let syncedOverlayBloat = base.overlayBloat;
  let syncedAiBotStatus = base.aiShoppingBotStatus;

  if (parsedSnapshot) {
    // Hydrate pre-computed CLI `overlay_bloat_detected` (<0.1ms, zero SSR fetch)
    const rawOverlay = parsedSnapshot.overlay_bloat_detected as Record<string, unknown> | undefined;
    if (rawOverlay && typeof rawOverlay === "object" && !Array.isArray(rawOverlay)) {
      const detected = Boolean(rawOverlay.detected);
      const vendors = Array.isArray(rawOverlay.vendors)
        ? rawOverlay.vendors.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        : [];
      const scriptMatches = Array.isArray(rawOverlay.script_matches)
        ? rawOverlay.script_matches.filter((v): v is string => typeof v === "string" && v.trim().length > 0)
        : [];
      const waste =
        typeof rawOverlay.estimated_annual_waste_usd === "string" &&
        rawOverlay.estimated_annual_waste_usd.trim()
          ? rawOverlay.estimated_annual_waste_usd.trim()
          : detected
            ? "~$490-$1,490/yr"
            : null;
      syncedOverlayBloat = {
        detected,
        vendors,
        estimatedAnnualWasteUsd: waste,
        scriptMatches,
      };
    }

    // Hydrate pre-computed CLI `ai_shopping_bot_status` (<0.1ms, zero SSR fetch)
    const rawAiBot = parsedSnapshot.ai_shopping_bot_status as Record<string, unknown> | undefined;
    if (rawAiBot && typeof rawAiBot === "object" && !Array.isArray(rawAiBot)) {
      const blockedBots = Array.isArray(rawAiBot.blocked_bots)
        ? rawAiBot.blocked_bots.filter((b): b is string => typeof b === "string" && b.trim().length > 0)
        : [];
      const hasProduct = Boolean(rawAiBot.has_product_jsonld);
      const hasOffers = Boolean(rawAiBot.has_offers_jsonld);
      const hasGtin = Boolean(rawAiBot.has_gtin_jsonld);
      const rawStatus = typeof rawAiBot.status === "string" ? rawAiBot.status : "";
      const resolvedStatus: AiShoppingBotDiagnosticView["status"] =
        rawStatus === "BOT_BLOCKED" || rawStatus === "READY" || rawStatus === "PARTIAL_GAP"
          ? rawStatus
          : blockedBots.length > 0
            ? "BOT_BLOCKED"
            : hasProduct && hasOffers && hasGtin
              ? "READY"
              : "PARTIAL_GAP";
      syncedAiBotStatus = {
        robotsTxtChecked: Boolean(rawAiBot.robots_txt_checked ?? true),
        blockedBots,
        allowsAllAiShoppingBots:
          typeof rawAiBot.allows_all_ai_shopping_bots === "boolean"
            ? rawAiBot.allows_all_ai_shopping_bots
            : blockedBots.length === 0,
        hasProductJsonLd: hasProduct,
        hasOffersJsonLd: hasOffers,
        hasGtinJsonLd: hasGtin,
        status: resolvedStatus,
      };
    }

    // Format A: `eu-energy-runner.mjs` 3-Cut report (`cut1_bfsg_eaa.views.*`)
    const cut1Obj = parsedSnapshot.cut1_bfsg_eaa as Record<string, unknown> | undefined;
    const views = cut1Obj?.views as Record<string, { violations?: Array<Record<string, unknown>> }> | undefined;
    if (views && typeof views === "object") {
      const viewEntries: Array<[string, string]> = [
        ["homepage", "Storefront & Produkt-DOM"],
        ["cookieModal", "Cookie-Consent-Modal"],
        ["productView", "Variantenwahl & Checkout"],
      ];
      for (const [viewKey, areaLabel] of viewEntries) {
        const list = views[viewKey]?.violations;
        if (!Array.isArray(list)) continue;
        for (const v of list.slice(0, 3)) {
          const rawDetail =
            (typeof v.help === "string" && v.help.trim()) ||
            (typeof v.description === "string" && v.description.trim()) ||
            (typeof v.id === "string" && `Befund: ${v.id}`) ||
            "";
          if (!rawDetail) continue;
          const detail = maskSafeHarborFindingDetail(rawDetail).text;
          const criterion =
            (typeof v.id === "string" && v.id.trim()) || "WCAG 2.2 AA / BFSG";
          const impact = typeof v.impact === "string" ? v.impact : "serious";
          syncedFindings.push({
            area: areaLabel,
            criterion,
            severity: impact === "minor" || impact === "moderate" ? "warning" : "error",
            detail,
          });
        }
      }
    }

    // Format B: Direct `storefrontFindings` or `violations` array in synced telemetry snapshot
    const flatList = Array.isArray(parsedSnapshot.storefrontFindings)
      ? parsedSnapshot.storefrontFindings
      : Array.isArray(parsedSnapshot.violations)
        ? parsedSnapshot.violations
        : [];
    for (const item of flatList.slice(0, 5)) {
      if (!item || typeof item !== "object") continue;
      const rec = item as Record<string, unknown>;
      const rawDetail =
        (typeof rec.detail === "string" && rec.detail.trim()) ||
        (typeof rec.message === "string" && rec.message.trim()) ||
        (typeof rec.help === "string" && rec.help.trim()) ||
        "";
      if (!rawDetail) continue;
      const detail = maskSafeHarborFindingDetail(rawDetail).text;
      syncedFindings.push({
        area:
          (typeof rec.area === "string" && rec.area.trim()) ||
          "Synchronisierter BFSG / WCAG-Befund",
        criterion:
          (typeof rec.criterion === "string" && rec.criterion.trim()) ||
          (typeof rec.id === "string" && rec.id.trim()) ||
          "WCAG 2.2 AA",
        severity: rec.severity === "warning" ? "warning" : "error",
        detail,
      });
    }
  }

  const useSyncedFindings =
    (!base.liveFetchSucceeded || maskedBaseFindings.length === 0) &&
    syncedFindings.length > 0;
  const effectiveFindings = useSyncedFindings
    ? syncedFindings.slice(0, 6)
    : maskedBaseFindings;

  const syncedCriticalCount =
    typeof leadRow?.wcag_critical_count === "number" && leadRow.wcag_critical_count > 0
      ? leadRow.wcag_critical_count
      : 0;
  const effectiveErrorCount =
    base.cut1.errorCount > 0
      ? base.cut1.errorCount
      : Math.max(
          syncedCriticalCount,
          effectiveFindings.filter((f) => f.severity === "error").length
        );

  const effectiveModelName =
    !base.liveFetchSucceeded && leadRow?.flagship_sku?.trim()
      ? `${syncedBrand} — ${leadRow.flagship_sku.trim()}`
      : base.cut2.modelName;

  const snapshotApplied = Boolean(
    parsedSnapshot && (!base.liveFetchSucceeded || useSyncedFindings)
  );

  let effectiveSlots = base.cut2.slots;
  let effectiveCapacityKwh = base.cut2.detectedCapacityKwh;
  if (!base.liveFetchSucceeded && parsedSnapshot) {
    const cut2Preview = parsedSnapshot.cut2_dpp_preview as Record<string, unknown> | undefined;
    const pubFields = cut2Preview?.public_fields as Record<string, { value?: unknown }> | undefined;
    if (pubFields && typeof pubFields === "object") {
      const snapKwh =
        typeof pubFields.energy_capacity_kwh?.value === "number"
          ? pubFields.energy_capacity_kwh.value
          : null;
      const snapVolt =
        typeof pubFields.nominal_voltage_v?.value === "number"
          ? pubFields.nominal_voltage_v.value
          : null;
      const snapAh =
        typeof pubFields.rated_capacity_ah?.value === "number"
          ? pubFields.rated_capacity_ah.value
          : null;
      const snapChem =
        typeof pubFields.chemistry?.value === "string" && pubFields.chemistry.value.trim()
          ? pubFields.chemistry.value.trim()
          : null;
      if (snapKwh !== null) {
        effectiveCapacityKwh = snapKwh;
      }
      effectiveSlots = base.cut2.slots.map((slot) => {
        if (slot.key === "energy_capacity_kwh" && snapKwh !== null) {
          return {
            ...slot,
            valueDisplay: `${snapKwh} kWh (öffentlich erkannt)`,
            missingReasonDe: null,
          };
        }
        if (slot.key === "nominal_voltage_and_ah" && (snapVolt !== null || snapAh !== null)) {
          return {
            ...slot,
            valueDisplay: `${snapVolt !== null ? `${snapVolt} V` : "V fehlt"} / ${snapAh !== null ? `${snapAh} Ah` : "Ah fehlt"}`,
            missingReasonDe: null,
          };
        }
        if (slot.key === "chemistry" && snapChem) {
          return {
            ...slot,
            valueDisplay: `${snapChem} (unbestätigter Shop-Text)`,
            missingReasonDe: null,
          };
        }
        return slot;
      });
    }
  }

  // Enrich Cut 3 signals with pre-computed AI shopping bot status without extra fetches
  const effectiveMissingSignals = [...base.cut3.missingAiProcurementSignals];
  if (syncedAiBotStatus?.blockedBots && syncedAiBotStatus.blockedBots.length > 0) {
    effectiveMissingSignals.unshift(
      `/robots.txt blockiert KI-Shopping-Crawler (${syncedAiBotStatus.blockedBots.join(", ")}) — Storefront wird von ChatGPT Shopping & Perplexity Produkt-Antworten ausgeschlossen.`
    );
  } else if (syncedAiBotStatus && (!syncedAiBotStatus.hasOffersJsonLd || !syncedAiBotStatus.hasGtinJsonLd)) {
    effectiveMissingSignals.unshift(
      `KI-Shopping Schema-Lücke: ${!syncedAiBotStatus.hasOffersJsonLd ? "offers" : ""}${!syncedAiBotStatus.hasOffersJsonLd && !syncedAiBotStatus.hasGtinJsonLd ? " & " : ""}${!syncedAiBotStatus.hasGtinJsonLd ? "gtin14" : ""} fehlen im Schema.org/Product JSON-LD für OAI-SearchBot / PerplexityBot.`
    );
  }

  return {
    ...base,
    syncedSnapshotApplied: snapshotApplied,
    scanNotice: snapshotApplied
      ? "Synchronisierter CLI-Audit-Snapshot (DB_EU) aktiv — verifizierte Storefront-Befunde geladen; Laborpflichtwerte (CO2 / Rezyklate) bleiben wahrheitsgemäß null."
      : base.scanNotice,
    modelSku: syncedFlagshipSku,
    lock79Href: buildPreCnyLock79Href(base.domain, syncedFlagshipSku),
    overlayBloat: syncedOverlayBloat,
    aiShoppingBotStatus: syncedAiBotStatus,
    cut1: {
      ...base.cut1,
      errorCount: effectiveErrorCount,
      passedChecks:
        !base.liveFetchSucceeded && effectiveErrorCount > 0
          ? Math.max(0, base.cut1.totalChecks - Math.min(base.cut1.totalChecks, effectiveErrorCount))
          : base.cut1.passedChecks,
      safeHarborMasked: true,
      storefrontFindings: effectiveFindings,
    },
    cut2: {
      ...base.cut2,
      brandName: syncedBrand,
      modelName: effectiveModelName,
      detectedCapacityKwh: effectiveCapacityKwh,
      slots: effectiveSlots,
    },
    cut3: {
      ...base.cut3,
      hasProductJsonLd: syncedAiBotStatus?.hasProductJsonLd || base.cut3.hasProductJsonLd,
      missingAiProcurementSignals: effectiveMissingSignals,
    },
  };
}
