import { sanitizeMarkdownText } from "@siteready/core-audit";
import { strToU8, zipSync } from "fflate";
import {
  type Gs1IdentifierType,
  buildGs1DigitalLinkPath,
  encodeGs1Identifier,
  validateAndNormalizeGtin,
  validateGs1Identifier,
} from "@/lib/dpp/gs1";
import {
  type BatteryPassportPayload,
  type RedactedPassportView,
  redactPassportForViewer,
} from "@/lib/dpp/schema";
import { DPP_COOKIE_FREE_CSP } from "@/lib/dpp/tenant-host";
import { compileWcagManualHtml } from "./pdf-compiler";

const DETERMINISTIC_ESCAPE_ZIP_DATE = new Date("2026-01-01T00:00:00.000Z");

export interface EscapeHatchUnitRecord {
  identifierType: Gs1IdentifierType;
  identifierValue: string;
  lifecycleStatus?: string;
}

export interface EscapeHatchModelBundleInput {
  passport: BatteryPassportPayload;
  manualWcagHtml?: string | null;
  units?: EscapeHatchUnitRecord[];
}

export interface BuildEscapeHatchZipOptions {
  tenantId: string;
  euOperatorName: string;
  baseOrigin: string;
  customHostname?: string | null;
  models: EscapeHatchModelBundleInput[];
}

export interface EscapeHatchZipOutput {
  zipBytes: Uint8Array;
  filePaths: string[];
  llmsTxt: string;
  llmsFullTxt: string;
  workerJs: string;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatPublicFieldDisplay(value: unknown, missingReason: string | null): string {
  if (value === null || value === undefined) {
    return `Nicht deklariert (${missingReason ?? "Nachweis ausstehend"})`;
  }
  if (typeof value === "string" || typeof value === "number") {
    return String(value);
  }
  if (typeof value === "object") {
    return Object.entries(value as Record<string, unknown>)
      .map(([k, v]) => `${k}: ${String(v)}`)
      .join(" · ");
  }
  return String(value);
}

/**
 * Builds machine-readable GS1 / W3C Verifiable Credential aligned JSON-LD strictly from
 * the `PUBLIC` viewer tier (`redactPassportForViewer(passport, "PUBLIC")`) so restricted
 * BOM and authority test reports are NEVER included in public self-custody exports.
 */
export function renderPublicPassportJsonLd(params: {
  publicView: RedactedPassportView;
  baseOrigin: string;
  identifierType: Gs1IdentifierType;
  identifierValue: string;
  lifecycleStatus: string;
}): string {
  const { publicView, baseOrigin, identifierType, identifierValue, lifecycleStatus } = params;
  const gs1Path = buildGs1DigitalLinkPath({
    gtin: publicView.gtin14,
    identifierType,
    identifierValue,
  });
  const canonicalUrl = `${baseOrigin}${gs1Path}`;
  const pf = publicView.public_fields;

  const doc = {
    "@context": [
      "https://www.w3.org/ns/credentials/v2",
      "https://gs1.org/voc/",
      "https://schema.org/",
    ],
    "@type": ["DigitalProductPassport", "gs1:Product", "Product"],
    "@id": canonicalUrl,
    regulation: "Regulation (EU) 2023/1542",
    schemaVersion: publicView.schema_version,
    visibilityTier: "PUBLIC",
    gtin14: publicView.gtin14,
    gs1DigitalLink: canonicalUrl,
    identifierType,
    identifierValue,
    lifecycleStatus,
    regulatoryMode: publicView.regulatory_mode,
    batteryCategory: publicView.battery_category,
    passportStatus: publicView.status,
    brand: {
      "@type": "Brand",
      name: publicView.brand_name,
    },
    name: `${publicView.brand_name} ${publicView.model_name}`,
    model: publicView.model_name,
    economicOperator: {
      "@type": "Organization",
      name: publicView.eu_operator_name,
      address: publicView.eu_operator_address,
      url: publicView.eu_operator_impressum_url,
    },
    publicAttributes: {
      manufacturer_identification: pf.manufacturer_identification.value,
      manufacturing_place_and_date: pf.manufacturing_place_and_date.value,
      battery_mass_kg: pf.battery_mass_kg.value,
      rated_capacity_ah: pf.rated_capacity_ah.value,
      energy_capacity_kwh: pf.energy_capacity_kwh.value,
      nominal_voltage_v: pf.nominal_voltage_v.value,
      chemistry: pf.chemistry.value,
      hazardous_substances: pf.hazardous_substances.value,
      extinguishing_agent: pf.extinguishing_agent.value,
      critical_raw_materials: pf.critical_raw_materials.value,
      separate_collection_and_return_info: pf.separate_collection_and_return_info.value,
      warranty_and_compatibility_summary: pf.warranty_and_compatibility_summary.value,
      eu_declaration_of_conformity_url: pf.eu_declaration_of_conformity_url.value,
      carbon_footprint_kg_co2e_per_kwh: pf.carbon_footprint_kg_co2e_per_kwh.value,
      carbon_footprint_performance_class: pf.carbon_footprint_performance_class.value,
      recycled_content_shares_pct: pf.recycled_content_shares_pct.value,
      expected_cycle_life: pf.expected_cycle_life.value,
    },
  };

  return JSON.stringify(doc, null, 2) + "\n";
}

/**
 * Renders a standalone, cookie-free, zero-tracking WCAG 2.2 AA HTML5 EU Battery Passport page
 * strictly from the `PUBLIC` tier view.
 */
export function renderPublicPassportWcagHtml(params: {
  publicView: RedactedPassportView;
  jsonLdString: string;
  identifierType: Gs1IdentifierType;
  identifierValue: string;
  lifecycleStatus: string;
  manualHref: string;
}): string {
  const {
    publicView,
    jsonLdString,
    identifierType,
    identifierValue,
    lifecycleStatus,
    manualHref,
  } = params;
  const pf = publicView.public_fields;
  const aiLabel = identifierType === "SERIAL" ? "21 (Seriennummer)" : "10 (Chargennummer)";
  const aiNum = identifierType === "SERIAL" ? "21" : "10";
  const hri = `(01) ${publicView.gtin14} (${aiNum}) ${identifierValue}`;

  const rows: Array<[string, string]> = [
    [
      "Herstelleridentifikation",
      formatPublicFieldDisplay(
        pf.manufacturer_identification.value,
        pf.manufacturer_identification.missing_reason
      ),
    ],
    [
      "Fertigungsort & Produktionsdatum",
      formatPublicFieldDisplay(
        pf.manufacturing_place_and_date.value,
        pf.manufacturing_place_and_date.missing_reason
      ),
    ],
    [
      "Batteriemasse (kg)",
      formatPublicFieldDisplay(pf.battery_mass_kg.value, pf.battery_mass_kg.missing_reason),
    ],
    [
      "Nennkapazität (Ah)",
      formatPublicFieldDisplay(pf.rated_capacity_ah.value, pf.rated_capacity_ah.missing_reason),
    ],
    [
      "Nennenergieinhalt (kWh)",
      formatPublicFieldDisplay(
        pf.energy_capacity_kwh.value,
        pf.energy_capacity_kwh.missing_reason
      ),
    ],
    [
      "Nennspannung (V)",
      formatPublicFieldDisplay(pf.nominal_voltage_v.value, pf.nominal_voltage_v.missing_reason),
    ],
    [
      "Zellchemie",
      formatPublicFieldDisplay(pf.chemistry.value, pf.chemistry.missing_reason),
    ],
    [
      "Gefährliche Stoffe (Anhang VI)",
      formatPublicFieldDisplay(
        pf.hazardous_substances.value,
        pf.hazardous_substances.missing_reason
      ),
    ],
    [
      "Geeignetes Löschmittel",
      formatPublicFieldDisplay(
        pf.extinguishing_agent.value,
        pf.extinguishing_agent.missing_reason
      ),
    ],
    [
      "Kritische Rohstoffe (> 0,1 %)",
      formatPublicFieldDisplay(
        pf.critical_raw_materials.value,
        pf.critical_raw_materials.missing_reason
      ),
    ],
    [
      "Getrennte Sammlung & Rücknahme",
      formatPublicFieldDisplay(
        pf.separate_collection_and_return_info.value,
        pf.separate_collection_and_return_info.missing_reason
      ),
    ],
    [
      "Garantie & Kompatibilität",
      formatPublicFieldDisplay(
        pf.warranty_and_compatibility_summary.value,
        pf.warranty_and_compatibility_summary.missing_reason
      ),
    ],
    [
      "EU-Konformitätserklärung (Art. 18)",
      formatPublicFieldDisplay(
        pf.eu_declaration_of_conformity_url.value,
        pf.eu_declaration_of_conformity_url.missing_reason
      ),
    ],
    [
      "CO2-Fußabdruck (kg CO2e / kWh)",
      formatPublicFieldDisplay(
        pf.carbon_footprint_kg_co2e_per_kwh.value,
        pf.carbon_footprint_kg_co2e_per_kwh.missing_reason
      ),
    ],
    [
      "CO2-Leistungsklasse",
      formatPublicFieldDisplay(
        pf.carbon_footprint_performance_class.value,
        pf.carbon_footprint_performance_class.missing_reason
      ),
    ],
    [
      "Rezyklatanteile Co / Pb / Li / Ni (%)",
      formatPublicFieldDisplay(
        pf.recycled_content_shares_pct.value,
        pf.recycled_content_shares_pct.missing_reason
      ),
    ],
    [
      "Erwartete Zyklenlebensdauer",
      formatPublicFieldDisplay(
        pf.expected_cycle_life.value,
        pf.expected_cycle_life.missing_reason
      ),
    ],
  ];

  const safeJsonLdScript = jsonLdString.replace(/<\//g, "<\\/");

  return [
    "<!DOCTYPE html>",
    '<html lang="de">',
    "<head>",
    '  <meta charset="utf-8">',
    '  <meta name="viewport" content="width=device-width, initial-scale=1">',
    `  <title>${escapeHtml(`EU-Batteriepass — ${publicView.brand_name} ${publicView.model_name} ${hri}`)}</title>`,
    `  <script type="application/ld+json">${safeJsonLdScript}</script>`,
    "  <style>",
    "    :root { color-scheme: light; }",
    "    * { box-sizing: border-box; }",
    "    body { font-family: system-ui, -apple-system, Segoe UI, Roboto, sans-serif; margin: 0; padding: 0; color: #0f172a; background: #ffffff; line-height: 1.6; }",
    "    .wrap { max-width: 900px; margin: 0 auto; padding: 1.5rem 1.25rem 3.5rem; }",
    "    a, button { min-width: 24px; min-height: 24px; display: inline-flex; align-items: center; }",
    "    a:focus-visible, button:focus-visible { outline: 3px solid #1d4ed8; outline-offset: 3px; border-radius: 4px; scroll-margin-top: 4rem; }",
    "    header { border-bottom: 2px solid #0f172a; padding-bottom: 1rem; margin-bottom: 1.25rem; }",
    "    .badge { display: inline-block; padding: 0.25rem 0.65rem; border-radius: 999px; background: #dcfce7; color: #14532d; border: 1px solid #14532d; font-weight: 700; font-size: 0.84rem; }",
    "    h1 { font-size: 1.8rem; margin: 0.5rem 0; color: #0f172a; }",
    "    h2 { font-size: 1.3rem; margin: 1.75rem 0 0.75rem; color: #0f172a; }",
    "    nav { background: #f8fafc; border: 1px solid #475569; border-radius: 8px; padding: 0.75rem 1rem; margin-bottom: 1.5rem; display: flex; flex-wrap: wrap; gap: 1rem; }",
    "    nav a { color: #1e3a8a; font-weight: 600; text-decoration: underline; padding: 0.25rem 0.5rem; }",
    "    table { width: 100%; border-collapse: collapse; margin: 1rem 0; }",
    "    caption { text-align: left; font-weight: 700; margin-bottom: 0.5rem; }",
    "    th, td { border: 1px solid #475569; padding: 0.65rem 0.85rem; text-align: left; }",
    "    th { background: #f1f5f9; font-weight: 700; }",
    "    footer { margin-top: 2rem; border-top: 1px solid #94a3b8; padding-top: 1rem; font-size: 0.9rem; color: #1e293b; }",
    "  </style>",
    "</head>",
    "<body>",
    '  <div class="wrap">',
    "    <header>",
    `      <span class="badge">EU Digital Product Passport · Verordnung (EU) 2023/1542 · ${escapeHtml(lifecycleStatus)}</span>`,
    `      <h1>${escapeHtml(publicView.brand_name)} ${escapeHtml(publicView.model_name)}</h1>`,
    `      <p><strong>GS1 Kennung:</strong> <code>${escapeHtml(hri)}</code> · <strong>AI ${escapeHtml(aiLabel)}</strong> · <strong>Kategorie:</strong> ${escapeHtml(publicView.battery_category)}</p>`,
    "    </header>",
    '    <nav aria-label="Batteriepass Navigation">',
    '      <a href="#oeffentliche-daten">Öffentliche Pflichtangaben (Anhang VI &amp; XIII)</a>',
    `      <a href="${escapeHtml(manualHref)}">Barrierefreies Produkthandbuch (WCAG 2.2 AA)</a>`,
    '      <a href="/llms.txt">KI-Index (/llms.txt v2.1)</a>',
    "    </nav>",
    '    <main id="hauptinhalt">',
    '      <section id="oeffentliche-daten" aria-labelledby="h2-pub">',
    '        <h2 id="h2-pub">Öffentliche Batteriepass-Attribute (PUBLIC Tier)</h2>',
    "        <table>",
    `          <caption>Öffentliche Produktdaten gemäß Verordnung (EU) 2023/1542 für GTIN ${escapeHtml(publicView.gtin14)}</caption>`,
    "          <thead>",
    "            <tr>",
    '              <th scope="col">Attribut</th>',
    '              <th scope="col">Verifizierter Wert</th>',
    "            </tr>",
    "          </thead>",
    "          <tbody>",
    ...rows.map(
      ([label, val]) =>
        `            <tr><td>${escapeHtml(label)}</td><td>${escapeHtml(val)}</td></tr>`
    ),
    "          </tbody>",
    "        </table>",
    "      </section>",
    "    </main>",
    "    <footer>",
    `      <p><strong>Verantwortlicher EU-Wirtschaftsakteur:</strong> ${escapeHtml(publicView.eu_operator_name)}, ${escapeHtml(publicView.eu_operator_address)} · <a href="${escapeHtml(publicView.eu_operator_impressum_url)}">Impressum des Wirtschaftsakteurs</a></p>`,
    "      <p><small>Cookie-freie Bereitstellung gemäß DSGVO Art. 5 Abs. 1 lit. c (null Tracking-Skripte, null Cookies).</small></p>",
    "    </footer>",
    "  </div>",
    "</body>",
    "</html>",
    "",
  ].join("\n");
}

function buildNov2026LlmsTxt(params: {
  euOperatorName: string;
  baseOrigin: string;
  passportLinks: Array<{ label: string; relativePath: string; summary: string }>;
  manualLinks: Array<{ label: string; relativePath: string }>;
}): string {
  const cleanOrigin = new URL(params.baseOrigin).origin;
  const title =
    sanitizeMarkdownText(`${params.euOperatorName} — EU Battery Digital Product Passports`) ||
    "EU Battery Digital Product Passports";
  const summary = sanitizeMarkdownText(
    `Regulation EU 2023/1542 Annex VI and Annex XIII public battery passports, GS1 Digital Link JSON-LD endpoints, and WCAG 2.2 AA accessible product manuals for ${params.euOperatorName}.`
  );

  const lines: string[] = [
    `# ${title}`,
    "",
    `> ${summary}`,
    "",
    `Base URL: ${cleanOrigin}`,
    "",
    "## EU Battery Digital Product Passports",
    "",
  ];

  for (const link of params.passportLinks) {
    const safePath = link.relativePath.replace(/\(/g, "%28").replace(/\)/g, "%29");
    lines.push(
      `- [${sanitizeMarkdownText(link.label)}](${safePath}): ${sanitizeMarkdownText(link.summary)}`
    );
  }

  lines.push("", "## WCAG 2.2 AA Manuals and Machine Digests", "");
  for (const m of params.manualLinks) {
    const safePath = m.relativePath.replace(/\(/g, "%28").replace(/\)/g, "%29");
    lines.push(`- [${sanitizeMarkdownText(m.label)}](${safePath})`);
  }
  lines.push(
    `- [${sanitizeMarkdownText("Full Public EU Battery Passport Digest")}](/llms-full.txt)`
  );
  lines.push("");

  return lines.join("\n");
}

function renderStandaloneWorkerJs(params: {
  htmlRoutes: Record<string, string>;
  jsonLdRoutes: Record<string, string>;
  modelFallbacks: Record<
    string,
    {
      regulatoryMode: string;
      defaultHtml: string;
      defaultJsonLd: string;
      manualHtml: string;
    }
  >;
  primaryManualHtml: string;
  llmsTxt: string;
  llmsFullTxt: string;
}): string {
  return `/**
 * Self-Custody EU Battery Digital Product Passport Router (Zero Dependencies)
 * Regulation (EU) 2023/1542 · GS1 Digital Link · Content Negotiation (HTML + JSON-LD)
 * Cookie-Free & Analytics-Free GDPR Art. 5(1)(c) Edge Worker
 */

const DPP_CSP = ${JSON.stringify(DPP_COOKIE_FREE_CSP)};
const HTML_ROUTES = ${JSON.stringify(params.htmlRoutes)};
const JSONLD_ROUTES = ${JSON.stringify(params.jsonLdRoutes)};
const MODEL_FALLBACKS = ${JSON.stringify(params.modelFallbacks)};
const PRIMARY_MANUAL_HTML = ${JSON.stringify(params.primaryManualHtml)};
const LLMS_TXT = ${JSON.stringify(params.llmsTxt)};
const LLMS_FULL_TXT = ${JSON.stringify(params.llmsFullTxt)};

const GS1_CHARSET_82_RE = /^[!"%&'()*+,\\-./0-9:;<=>?_A-Za-z]{1,20}$/;
const SUPPORTED_GTIN_LENGTHS = new Set([8, 12, 13, 14]);

function computeMod10(data13) {
  let sum = 0;
  for (let i = 0; i < 13; i++) {
    const digit = data13.charCodeAt(i) - 48;
    sum += digit * (i % 2 === 0 ? 3 : 1);
  }
  return (10 - (sum % 10)) % 10;
}

function normalizeGtin14(raw) {
  if (typeof raw !== "string" || !/^\\d+$/.test(raw)) return null;
  if (!SUPPORTED_GTIN_LENGTHS.has(raw.length)) return null;
  const padded = raw.padStart(14, "0");
  if (padded === "00000000000000") return null;
  const expected = computeMod10(padded.slice(0, 13));
  const actual = padded.charCodeAt(13) - 48;
  return expected === actual ? padded : null;
}

function encodeIdentifier(raw) {
  return encodeURIComponent(raw).replace(/[!'()*]/g, (c) => "%" + c.charCodeAt(0).toString(16).toUpperCase());
}

function validateIdentifierSegment(seg) {
  if (!seg || seg.includes("\\\\") || seg.includes("\\0")) return null;
  let decoded;
  try {
    decoded = decodeURIComponent(seg);
  } catch {
    return null;
  }
  if (decoded.length < 1 || decoded.length > 20) return null;
  if (decoded === "." || decoded === ".." || decoded.includes("..") || decoded.includes("\\\\")) return null;
  if (!GS1_CHARSET_82_RE.test(decoded)) return null;
  return { decoded, encoded: encodeIdentifier(decoded) };
}

function buildSecurityHeaders(contentType) {
  return {
    "Content-Type": contentType,
    "Content-Security-Policy": DPP_CSP,
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "X-Frame-Options": "DENY",
    "Permissions-Policy": "interest-cohort=(), browsing-topics=(), geolocation=(), camera=(), microphone=()",
    "Cache-Control": "public, max-age=300",
    "Vary": "Accept",
  };
}

function wantsJsonLd(request, url) {
  if (url.pathname.endsWith("/passport.jsonld") || url.searchParams.get("format") === "jsonld") {
    return true;
  }
  const accept = (request.headers.get("accept") || "").toLowerCase();
  return accept.includes("application/ld+json");
}

export async function fetch(request) {
  if (request.method !== "GET" && request.method !== "HEAD") {
    return new Response(JSON.stringify({ error: "Method Not Allowed" }), {
      status: 405,
      headers: buildSecurityHeaders("application/json; charset=utf-8"),
    });
  }

  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\\/+$/, "") || "/";

  if (pathname === "/llms.txt") {
    return new Response(request.method === "HEAD" ? null : LLMS_TXT, {
      status: 200,
      headers: buildSecurityHeaders("text/plain; charset=utf-8"),
    });
  }

  if (pathname === "/llms-full.txt") {
    return new Response(request.method === "HEAD" ? null : LLMS_FULL_TXT, {
      status: 200,
      headers: buildSecurityHeaders("text/plain; charset=utf-8"),
    });
  }

  if (pathname === "/manual" || pathname === "/manual/index.html") {
    return new Response(request.method === "HEAD" ? null : PRIMARY_MANUAL_HTML, {
      status: 200,
      headers: buildSecurityHeaders("text/html; charset=utf-8"),
    });
  }

  // Match GS1 Digital Link: /01/{gtin}/(21|10)/{id}[/index.html|/passport.jsonld] or /01/{gtin}/manual[/index.html]
  const rawParts = pathname.split("/").filter(Boolean);
  if (rawParts[0] === "01" && rawParts.length >= 2) {
    const gtin14 = normalizeGtin14(rawParts[1]);
    if (!gtin14) {
      return new Response(JSON.stringify({ error: "Invalid GS1 GTIN Modulo-10 check digit." }), {
        status: 400,
        headers: buildSecurityHeaders("application/json; charset=utf-8"),
      });
    }

    if (rawParts[2] === "manual") {
      const modelEntry = MODEL_FALLBACKS[gtin14];
      if (!modelEntry) {
        return new Response(JSON.stringify({ error: "GTIN manual not found." }), {
          status: 404,
          headers: buildSecurityHeaders("application/json; charset=utf-8"),
        });
      }
      return new Response(request.method === "HEAD" ? null : modelEntry.manualHtml, {
        status: 200,
        headers: buildSecurityHeaders("text/html; charset=utf-8"),
      });
    }

    const aiCode = rawParts[2];
    const rawIdSeg = rawParts[3];
    const trailingFile = rawParts[4];
    if (
      (aiCode === "21" || aiCode === "10") &&
      rawIdSeg &&
      (rawParts.length === 4 ||
        (rawParts.length === 5 && (trailingFile === "index.html" || trailingFile === "passport.jsonld")))
    ) {
      const idValidated = validateIdentifierSegment(rawIdSeg);
      if (!idValidated) {
        return new Response(JSON.stringify({ error: "Invalid GS1 AI(21)/AI(10) identifier." }), {
          status: 400,
          headers: buildSecurityHeaders("application/json; charset=utf-8"),
        });
      }

      const canonicalKey = "/01/" + gtin14 + "/" + aiCode + "/" + idValidated.encoded;
      const serveJsonLd = wantsJsonLd(request, url);

      if (serveJsonLd) {
        const exactJsonLd = JSONLD_ROUTES[canonicalKey];
        if (exactJsonLd) {
          return new Response(request.method === "HEAD" ? null : exactJsonLd, {
            status: 200,
            headers: buildSecurityHeaders("application/ld+json; charset=utf-8"),
          });
        }
        const fallback = MODEL_FALLBACKS[gtin14];
        if (fallback) {
          const parsed = JSON.parse(fallback.defaultJsonLd);
          parsed["@id"] = url.origin + canonicalKey;
          parsed.gs1DigitalLink = url.origin + canonicalKey;
          parsed.identifierType = aiCode === "21" ? "SERIAL" : "BATCH";
          parsed.identifierValue = idValidated.decoded;
          const body = JSON.stringify(parsed, null, 2) + "\\n";
          return new Response(request.method === "HEAD" ? null : body, {
            status: 200,
            headers: buildSecurityHeaders("application/ld+json; charset=utf-8"),
          });
        }
      } else {
        const exactHtml = HTML_ROUTES[canonicalKey];
        if (exactHtml) {
          return new Response(request.method === "HEAD" ? null : exactHtml, {
            status: 200,
            headers: buildSecurityHeaders("text/html; charset=utf-8"),
          });
        }
        const fallback = MODEL_FALLBACKS[gtin14];
        if (fallback) {
          return new Response(request.method === "HEAD" ? null : fallback.defaultHtml, {
            status: 200,
            headers: buildSecurityHeaders("text/html; charset=utf-8"),
          });
        }
      }

      return new Response(JSON.stringify({ error: "Battery Passport GTIN not found." }), {
        status: 404,
        headers: buildSecurityHeaders("application/json; charset=utf-8"),
      });
    }
  }

  return new Response(JSON.stringify({ error: "Not Found" }), {
    status: 404,
    headers: buildSecurityHeaders("application/json; charset=utf-8"),
  });
}

export default { fetch };
`;
}

function renderReadmeDeployMd(params: {
  tenantId: string;
  euOperatorName: string;
  customHostname?: string | null;
  baseOrigin: string;
  modelCount: number;
}): string {
  const hostExample = params.customHostname || "id.your-battery-brand.de";
  return `# Self-Custody Escape Hatch — EU Battery Digital Product Passport

**Economic Operator:** ${params.euOperatorName} (\`${params.tenantId}\`)
**Exported Models:** ${params.modelCount}
**Target GS1 Resolver Hostname:** \`${hostExample}\`

## 1. Liability & Statutory 10-Year Custody Notice (Regulation (EU) 2023/1542)

SiteReady AI operates strictly as a technical compliance compiler and edge mirror. Under **Regulation (EU) 2023/1542 Articles 77–78**, the EU Economic Operator placing the battery on the market remains legally responsible for maintaining 10-year availability of the GS1 Digital Link URI printed on physical battery casings.

This **Self-Custody Escape Hatch** bundle contains zero external npm dependencies, zero database lock-in, zero tracking scripts, and zero cookies. You can deploy it to your own Cloudflare account in under 2 minutes so physical QR codes printed on 10-year batteries continue resolving forever.

## 2. Archive Contents

- \`worker.js\` — Zero-dependency ES Module Cloudflare Worker handling:
  - \`/01/{gtin14}/21/{serial}\` (ITEM_DPP) & \`/01/{gtin14}/10/{batch}\` (BATCH_QR)
  - \`Accept: application/ld+json\` machine-readable content negotiation
  - \`/manual/index.html\` (WCAG 2.2 AA accessible product manual + bilingual BFSG § 14 statement)
  - \`/llms.txt\` (Nov 2026 \`llmstxt.org\` v2.1 compliant index) & \`/llms-full.txt\`
- \`wrangler.jsonc\` — Ready-to-deploy Cloudflare Worker configuration
- \`public/01/{gtin14}/.../index.html\` — Static cookie-free WCAG 2.2 AA HTML5 passports (\`PUBLIC\` tier only)
- \`public/01/{gtin14}/.../passport.jsonld\` — Static GS1/W3C JSON-LD documents (\`PUBLIC\` tier only; restricted BOM and authority test reports are never exposed publicly)
- \`manual/index.html\` — Static WCAG 2.2 AA battery manual

## 3. Step-by-Step Deployment & BYOC CNAME Cutover

1. **Unpack this archive:**
   \`\`\`bash
   unzip dpp-self-custody-escape-hatch.zip -d eu-battery-dpp-worker
   cd eu-battery-dpp-worker
   \`\`\`

2. **Authenticate Wrangler with your own Cloudflare account:**
   \`\`\`bash
   npx wrangler@4 whoami
   \`\`\`

3. **Deploy the zero-dependency Worker:**
   \`\`\`bash
   npx wrangler@4 deploy
   \`\`\`

4. **Cut over your BYOC Custom Domain (\`${hostExample}\`):**
   - In your Cloudflare Dashboard -> **Workers & Pages** -> \`eu-battery-dpp-self-custody\` -> **Settings -> Domains & Routes**, attach Custom Domain \`${hostExample}\`.
   - Remove the previous CNAME pointing \`${hostExample}\` to the SiteReady edge mirror. Cloudflare automatically issues a TLS certificate with zero QR URL changes!

5. **Verify Live Resolution (HTML + JSON-LD Content Negotiation):**
   \`\`\`bash
   curl -i https://${hostExample}/llms.txt
   curl -i -H "Accept: application/ld+json" https://${hostExample}/01/<YOUR_GTIN14>/21/<SERIAL>
   \`\`\`
`;
}

/**
 * Compiles the complete standalone Self-Custody Escape Hatch `.zip` bundle via `fflate.zipSync`.
 */
export function buildSelfCustodyEscapeHatchZip(
  options: BuildEscapeHatchZipOptions
): EscapeHatchZipOutput {
  if (options.models.length === 0) {
    throw new Error("At least one battery model is required to build an Escape Hatch bundle.");
  }

  const cleanOrigin = new URL(options.baseOrigin).origin;
  const zipEntries: Record<string, [Uint8Array, { level: 6; mtime: Date }]> = {};
  const addEntry = (path: string, content: string) => {
    zipEntries[path] = [
      strToU8(content),
      { level: 6, mtime: DETERMINISTIC_ESCAPE_ZIP_DATE },
    ];
  };

  const htmlRoutes: Record<string, string> = {};
  const jsonLdRoutes: Record<string, string> = {};
  const modelFallbacks: Record<
    string,
    {
      regulatoryMode: string;
      defaultHtml: string;
      defaultJsonLd: string;
      manualHtml: string;
    }
  > = {};

  const llmsPassportLinks: Array<{ label: string; relativePath: string; summary: string }> = [];
  const llmsManualLinks: Array<{ label: string; relativePath: string }> = [
    {
      label: "Primary WCAG 2.2 AA Battery Safety Manual and BFSG 14 Statement",
      relativePath: "/manual/index.html",
    },
  ];
  const fullDigestSections: string[] = [
    `# ${sanitizeMarkdownText(options.euOperatorName)} — Public EU Battery Passport Digest`,
    "",
    `> Complete PUBLIC-tier Regulation (EU) 2023/1542 technical digest. Restricted BOM and authority compliance files are excluded by design.`,
    "",
    `Base URL: ${cleanOrigin}`,
  ];

  let primaryManualHtml = "";

  for (const item of options.models) {
    const gtinCheck = validateAndNormalizeGtin(item.passport.gtin14);
    if (!gtinCheck.valid || !gtinCheck.gtin14) {
      throw new Error(`Invalid GTIN in Escape Hatch export: ${item.passport.gtin14}`);
    }
    const gtin14 = gtinCheck.gtin14;

    // Enforce Annex XIII 3-Tier RBAC: strictly PUBLIC tier only!
    const publicView = redactPassportForViewer(item.passport, "PUBLIC");
    const manualHtml =
      item.manualWcagHtml && item.manualWcagHtml.trim().length > 0
        ? item.manualWcagHtml
        : compileWcagManualHtml(item.passport, { origin: cleanOrigin });

    if (!primaryManualHtml) {
      primaryManualHtml = manualHtml;
    }

    addEntry(`public/01/${gtin14}/manual/index.html`, manualHtml);
    llmsManualLinks.push({
      label: `${publicView.brand_name} ${publicView.model_name} WCAG 2.2 AA Manual`,
      relativePath: `/01/${gtin14}/manual/index.html`,
    });

    const effectiveUnits: EscapeHatchUnitRecord[] =
      item.units && item.units.length > 0
        ? item.units
        : [
            {
              identifierType: publicView.regulatory_mode === "ITEM_DPP" ? "SERIAL" : "BATCH",
              identifierValue:
                publicView.regulatory_mode === "ITEM_DPP" ? "SN-0001" : "BATCH-001",
              lifecycleStatus: "ORIGINAL",
            },
          ];

    let firstUnitHtml = "";
    let firstUnitJsonLd = "";

    for (const unit of effectiveUnits) {
      const idValidated = validateGs1Identifier(unit.identifierValue, { alreadyDecoded: true });
      if (!idValidated.valid || !idValidated.decoded) {
        continue;
      }
      const encodedId = encodeGs1Identifier(idValidated.decoded);
      const aiSegment = unit.identifierType === "SERIAL" ? "21" : "10";
      const gs1Path = `/01/${gtin14}/${aiSegment}/${encodedId}`;
      const lifecycleStatus = unit.lifecycleStatus ?? "ORIGINAL";

      const jsonLdString = renderPublicPassportJsonLd({
        publicView,
        baseOrigin: cleanOrigin,
        identifierType: unit.identifierType,
        identifierValue: idValidated.decoded,
        lifecycleStatus,
      });

      const passportHtml = renderPublicPassportWcagHtml({
        publicView,
        jsonLdString,
        identifierType: unit.identifierType,
        identifierValue: idValidated.decoded,
        lifecycleStatus,
        manualHref: `/01/${gtin14}/manual/index.html`,
      });

      addEntry(`public${gs1Path}/index.html`, passportHtml);
      addEntry(`public${gs1Path}/passport.jsonld`, jsonLdString);

      htmlRoutes[gs1Path] = passportHtml;
      jsonLdRoutes[gs1Path] = jsonLdString;

      if (!firstUnitHtml) {
        firstUnitHtml = passportHtml;
        firstUnitJsonLd = jsonLdString;
      }

      llmsPassportLinks.push({
        label: `${publicView.brand_name} ${publicView.model_name} GTIN ${gtin14} ${unit.identifierType} ${idValidated.decoded}`,
        relativePath: gs1Path,
        summary: `${publicView.regulatory_mode} (${publicView.battery_category}) public EU Battery Passport`,
      });
    }

    modelFallbacks[gtin14] = {
      regulatoryMode: publicView.regulatory_mode,
      defaultHtml: firstUnitHtml,
      defaultJsonLd: firstUnitJsonLd,
      manualHtml,
    };

    const pf = publicView.public_fields;
    fullDigestSections.push(
      "",
      `## ${sanitizeMarkdownText(`${publicView.brand_name} ${publicView.model_name} — GTIN ${gtin14}`)}`,
      "",
      `- Regulatory Mode: ${publicView.regulatory_mode}`,
      `- Battery Category: ${publicView.battery_category}`,
      `- Chemistry: ${formatPublicFieldDisplay(pf.chemistry.value, pf.chemistry.missing_reason)}`,
      `- Energy Capacity (kWh): ${formatPublicFieldDisplay(pf.energy_capacity_kwh.value, pf.energy_capacity_kwh.missing_reason)}`,
      `- Nominal Voltage (V): ${formatPublicFieldDisplay(pf.nominal_voltage_v.value, pf.nominal_voltage_v.missing_reason)}`,
      `- Battery Mass (kg): ${formatPublicFieldDisplay(pf.battery_mass_kg.value, pf.battery_mass_kg.missing_reason)}`,
      `- Carbon Footprint (kg CO2e/kWh): ${formatPublicFieldDisplay(pf.carbon_footprint_kg_co2e_per_kwh.value, pf.carbon_footprint_kg_co2e_per_kwh.missing_reason)}`,
      `- EU Economic Operator: ${sanitizeMarkdownText(publicView.eu_operator_name)} (${publicView.eu_operator_impressum_url})`
    );
  }

  addEntry("manual/index.html", primaryManualHtml);

  const llmsTxt = buildNov2026LlmsTxt({
    euOperatorName: options.euOperatorName,
    baseOrigin: cleanOrigin,
    passportLinks: llmsPassportLinks,
    manualLinks: llmsManualLinks,
  });
  const llmsFullTxt = fullDigestSections.join("\n") + "\n";

  addEntry("llms.txt", llmsTxt);
  addEntry("llms-full.txt", llmsFullTxt);

  const workerJs = renderStandaloneWorkerJs({
    htmlRoutes,
    jsonLdRoutes,
    modelFallbacks,
    primaryManualHtml,
    llmsTxt,
    llmsFullTxt,
  });
  addEntry("worker.js", workerJs);

  const wranglerJsonc = JSON.stringify(
    {
      $schema: "node_modules/wrangler/config-schema.json",
      name: "eu-battery-dpp-self-custody",
      main: "worker.js",
      compatibility_date: "2026-12-01",
      observability: { enabled: true },
    },
    null,
    2
  ) + "\n";
  addEntry("wrangler.jsonc", wranglerJsonc);

  const readmeMd = renderReadmeDeployMd({
    tenantId: options.tenantId,
    euOperatorName: options.euOperatorName,
    customHostname: options.customHostname,
    baseOrigin: cleanOrigin,
    modelCount: options.models.length,
  });
  addEntry("README-DEPLOY.md", readmeMd);

  const zipBytes = zipSync(zipEntries, {
    level: 6,
    mtime: DETERMINISTIC_ESCAPE_ZIP_DATE,
  });

  return {
    zipBytes,
    filePaths: Object.keys(zipEntries),
    llmsTxt,
    llmsFullTxt,
    workerJs,
  };
}
