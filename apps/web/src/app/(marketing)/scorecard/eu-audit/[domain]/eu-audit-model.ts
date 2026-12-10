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

export interface ThreeCutSmbDiagnosticData {
  domain: string;
  liveFetchSucceeded: boolean;
  scanNotice: string | null;
  lock79Href: string;
  cut1: {
    passedChecks: number;
    totalChecks: number;
    errorCount: number;
    warningCount: number;
    disclaimer: string;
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

function parseNumberToken(raw: string | undefined): number | null {
  if (!raw) return null;
  const n = Number.parseFloat(raw.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? n : null;
}

export async function buildThreeCutSmbDiagnostic(
  domain: string,
  deps?: { fetchFn?: typeof fetch; lookupFn?: DnsLookupFn }
): Promise<{ enterpriseBlocked: EnterpriseScopeCheck | null; diagnostic: ThreeCutSmbDiagnosticData | null }> {
  const lock79Href = `/eu-battery?domain=${encodeURIComponent(domain)}`;
  let html = "";
  let finalUrl = `https://${domain}`;
  let liveFetchSucceeded = false;
  let scanNotice: string | null = null;
  let llmsTxtHttpStatus: number | null = null;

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

  const storefrontFindings = wcag.issues.slice(0, 4).map((iss) => ({
    area:
      iss.ruleId === "form-labels"
        ? "Checkout & Varianten-Formulare"
        : iss.ruleId === "html-lang"
          ? "Storefront Sprachdeklaration (BFSG)"
          : "Storefront Produkt-DOM",
    criterion: iss.wcagCriterion,
    severity: iss.severity,
    detail: iss.message,
  }));

  if (hasCookieDialogIssue) {
    storefrontFindings.unshift({
      area: "Cookie-Consent-Modal",
      criterion: "WCAG 4.1.2 / BFSG § 3",
      severity: "warning",
      detail:
        "Cookie-Banner erkannt ohne semantisches role=\"dialog\" / aria-modal Fokus-Landmark für Tastatur- & Screenreader-Nutzer.",
    });
  }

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
      cut1: {
        passedChecks: wcag.passedChecks,
        totalChecks: wcag.totalChecks,
        errorCount: wcag.issueCounts.errors,
        warningCount: wcag.issueCounts.warnings,
        disclaimer: WCAG_AUTOMATED_DISCLAIMER,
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
