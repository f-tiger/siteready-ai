import { getSiteOrigin } from "@/lib/site-config";

/**
 * Pure-JS Cloudflare Workers Edge Verifiable Citation & Attribution Snippet Builder
 * (`apps/web/src/lib/seo/verifiable-citation-snippet.ts`)
 *
 * Strictly complies with `GEMINI.md` §3, §4, §5, §6 & Google Search Essentials Link Spam Policy:
 * - 100% Pure TypeScript for Cloudflare Workers Edge (zero Node built-ins, zero native addons,
 *   zero headless browser packages, and zero core-audit barrel imports).
 * - Factual, non-manipulative technical verification attribution ONLY:
 *   * Clean brand/tool name anchor text (ZERO commercial keyword stuffing or hidden CSS links).
 *   * Uses clean `rel="noopener"` factual source attribution for copied technical outputs.
 *   * Preserves mandatory ~35% automated WCAG 2.2 AA check disclaimer (not legal advice)
 *     and BYOC technical compiler non-Economic-Operator regulatory boundary.
 * - Enforces Negative ICP Enterprise Exclusion: strictly rejects Tier-1 / listed giants
 *   (`ecoflow.com`, `anker.com`, `ankersolix.com`, `sigenergy.com` / `思格`, `jackery.com`, etc.).
 */

export type CitationMicroToolId = "gs1-battery-qr-checker" | "bfsg-statement-generator";

export const NEGATIVE_ICP_CITATION_DOMAINS = [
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

const NEGATIVE_ICP_BRAND_TOKEN_RE =
  /(?:^|[^a-z0-9])(?:ecoflow|anker|ankersolix|sigenergy|jackery|bluetti|bluettipower|zendure|byd|huawei|sungrow|sungrowpower|sunsharetek|growatt|goodwe|deye|deyeinverter|catl|sonnen|sonnenbatterie|senec|tesla|bosch-ebike|shimano|giant-bicycles|specialized)(?:$|[^a-z0-9])/i;

const PUBLIC_LISTED_TICKER_RE = /\b(?:NYSE|NASDAQ|HKEX|SSE|SZSE)\s*:/i;

/**
 * Synchronous Negative ICP guard for any domain, brand name, GTIN note, or copied text.
 */
export function isNegativeIcpCitationSubject(rawInput: string | null | undefined): boolean {
  if (typeof rawInput !== "string") return false;
  const trimmed = rawInput.trim();
  if (!trimmed) return false;

  let decoded = trimmed;
  try {
    decoded = decodeURIComponent(trimmed);
  } catch {
    // keep raw input when percent-decoding fails
  }

  if (decoded.includes("思格") || trimmed.includes("思格")) {
    return true;
  }
  if (PUBLIC_LISTED_TICKER_RE.test(decoded)) {
    return true;
  }
  if (NEGATIVE_ICP_BRAND_TOKEN_RE.test(decoded.toLowerCase())) {
    return true;
  }

  const lower = decoded.toLowerCase();
  for (const domain of NEGATIVE_ICP_CITATION_DOMAINS) {
    if (lower === domain || lower.endsWith(`.${domain}`) || lower.includes(domain)) {
      return true;
    }
  }

  return false;
}

function escapeHtmlSafe(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sanitizeHtmlCommentSafe(value: string): string {
  return value
    .replace(/--+/g, "-")
    .replace(/[<>]/g, "")
    .replace(/[\r\n]+/g, " ")
    .trim();
}

/**
 * Sanitizes `[`, `]`, `(`, `)`, and `#` against Markdown link/heading injection (`GEMINI.md` §5).
 */
export function sanitizeCitationMarkdownText(value: string): string {
  return value
    .replace(/[\[\]()#]/g, "")
    .replace(/[\r\n]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function normalizeIsoDateOnly(rawDate?: string | null): string {
  if (typeof rawDate === "string" && /^\d{4}-\d{2}-\d{2}/.test(rawDate.trim())) {
    return rawDate.trim().slice(0, 10);
  }
  return new Date().toISOString().slice(0, 10);
}

function normalizeCleanOrigin(rawOrigin?: string | null): string {
  const candidate = (rawOrigin?.trim() || getSiteOrigin()).replace(/\/+$/, "");
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return `${parsed.protocol}//${parsed.host}`;
    }
  } catch {
    // fallback to default site origin
  }
  return "https://siteready.agiscorecard.com";
}

export interface VerifiableCitationInput {
  toolId: CitationMicroToolId;
  origin?: string;
  subjectDomainOrBrand?: string | null;
  gtin14?: string | null;
  regulatoryMode?: "ITEM_DPP" | "BATCH_QR" | null;
  locale?: "de" | "en";
  verifiedDateIso?: string;
}

export interface VerifiableCitationSuccess {
  ok: true;
  toolId: CitationMicroToolId;
  toolPath: string;
  toolUrl: string;
  anchorText: string;
  verifiedDateIso: string;
  disclaimer: string;
  plainText: string;
  markdown: string;
  htmlComment: string;
  htmlAttribution: string;
}

export interface VerifiableCitationRejected {
  ok: false;
  code: "NEGATIVE_ICP_EXCLUDED";
  toolId: CitationMicroToolId;
  error: string;
  plainText: "";
  markdown: "";
  htmlComment: "";
  htmlAttribution: "";
}

export type VerifiableCitationResult = VerifiableCitationSuccess | VerifiableCitationRejected;

interface ToolCitationSpec {
  path: string;
  anchorTextEn: string;
  anchorTextDe: string;
  summaryEn: (ctx: { gtin14?: string; mode?: string; subject?: string }) => string;
  summaryDe: (ctx: { gtin14?: string; mode?: string; subject?: string }) => string;
  disclaimerEn: string;
  disclaimerDe: string;
}

const TOOL_CITATION_SPECS: Record<CitationMicroToolId, ToolCitationSpec> = {
  "gs1-battery-qr-checker": {
    path: "/eu-battery/tools/gs1-battery-qr-checker",
    anchorTextEn: "SiteReady AI GS1 Battery QR Verifier",
    anchorTextDe: "SiteReady AI GS1-Batterie-QR-Prüfwerkzeug",
    summaryEn: ({ gtin14, mode }) => {
      const gtinNote = gtin14 ? ` (GTIN-14: ${gtin14})` : "";
      const modeNote =
        mode === "ITEM_DPP"
          ? " — Art. 77 / Annex XIII Item-Level DPP (/01/{gtin14}/21/{serial})"
          : mode === "BATCH_QR"
            ? " — Art. 13(6) / Annex VI Part C Model/Batch QR (/01/{gtin14}/10/{batch})"
            : "";
      return `Technical GS1 Modulo-10 check-digit & Regulation (EU) 2023/1542 ISO/IEC 18004 preflight verification${gtinNote}${modeNote}`;
    },
    summaryDe: ({ gtin14, mode }) => {
      const gtinNote = gtin14 ? ` (GTIN-14: ${gtin14})` : "";
      const modeNote =
        mode === "ITEM_DPP"
          ? " — Art. 77 / Anhang XIII Einzelstück-DPP (/01/{gtin14}/21/{serial})"
          : mode === "BATCH_QR"
            ? " — Art. 13 Abs. 6 / Anhang VI Teil C Modell-/Chargen-QR (/01/{gtin14}/10/{batch})"
            : "";
      return `Technische GS1-Modulo-10-Prüfziffer- und Verordnung (EU) 2023/1542 ISO/IEC 18004 Druckvorstufen-Prüfung${gtinNote}${modeNote}`;
    },
    disclaimerEn:
      "SiteReady AI operates strictly as a BYOC technical compliance compiler, not as the statutory EU Economic Operator under Regulation (EU) 2023/1542.",
    disclaimerDe:
      "SiteReady AI fungiert ausschließlich als technischer BYOC-Compliance-Compiler, nicht als gesetzlicher EU-Wirtschaftsakteur gemäß Verordnung (EU) 2023/1542.",
  },
  "bfsg-statement-generator": {
    path: "/eu-battery/tools/bfsg-statement-generator",
    anchorTextEn: "SiteReady AI BFSG § 14 Statement Generator",
    anchorTextDe: "SiteReady AI BFSG § 14 Generator für Barrierefreiheitserklärungen",
    summaryEn: ({ subject }) => {
      const domainNote = subject ? ` for ${subject}` : "";
      return `Technical § 14 BFSG / Anlage 3 BFSGV / EN 301 549 (WCAG 2.2 AA) accessibility statement baseline${domainNote}`;
    },
    summaryDe: ({ subject }) => {
      const domainNote = subject ? ` für ${subject}` : "";
      return `Technische Basis-Barrierefreiheitserklärung nach § 14 BFSG / Anlage 3 BFSGV / EN 301 549 (WCAG 2.2 AA)${domainNote}`;
    },
    disclaimerEn:
      "Automated DOM checks cover ~35% of machine-testable WCAG 2.2 AA rules and do not constitute legal advice; manual keyboard and screen-reader testing remains required.",
    disclaimerDe:
      "Automatisierte DOM-Prüfungen decken ca. 35 % der maschinell prüfbaren WCAG-2.2-AA-Kriterien ab und stellen keine Rechtsberatung dar; manuelle Tastatur- und Screenreader-Tests bleiben erforderlich.",
  },
};

/**
 * Generates Google-Link-Spam-compliant, factual technical verification attribution blocks
 * (HTML comment, plain-text, Markdown, and clean `rel="noopener"` HTML source link)
 * while strictly rejecting Negative ICP enterprise brands/domains.
 */
export function buildVerifiableCitationSnippet(
  input: VerifiableCitationInput
): VerifiableCitationResult {
  const { toolId } = input;
  const candidatesToCheck = [
    input.subjectDomainOrBrand,
    input.gtin14,
    input.origin,
  ];

  for (const candidate of candidatesToCheck) {
    if (isNegativeIcpCitationSubject(candidate)) {
      return {
        ok: false,
        code: "NEGATIVE_ICP_EXCLUDED",
        toolId,
        error:
          "Enterprise Tier-1 / listed hardware brands are outside SiteReady AI SMB / Mid-Market D2C scope; verifiable citation snippet suppressed.",
        plainText: "",
        markdown: "",
        htmlComment: "",
        htmlAttribution: "",
      };
    }
  }

  const spec = TOOL_CITATION_SPECS[toolId];
  const origin = normalizeCleanOrigin(input.origin);
  const toolUrl = `${origin}${spec.path}`;
  const locale = input.locale === "de" ? "de" : "en";
  const verifiedDateIso = normalizeIsoDateOnly(input.verifiedDateIso);

  const cleanSubject = input.subjectDomainOrBrand
    ? sanitizeCitationMarkdownText(input.subjectDomainOrBrand).slice(0, 120)
    : undefined;
  const cleanGtin =
    typeof input.gtin14 === "string" && /^\d{8,14}$/.test(input.gtin14.trim())
      ? input.gtin14.trim()
      : undefined;
  const cleanMode =
    input.regulatoryMode === "ITEM_DPP" || input.regulatoryMode === "BATCH_QR"
      ? input.regulatoryMode
      : undefined;

  const anchorText = locale === "de" ? spec.anchorTextDe : spec.anchorTextEn;
  const summary =
    locale === "de"
      ? spec.summaryDe({ gtin14: cleanGtin, mode: cleanMode, subject: cleanSubject })
      : spec.summaryEn({ gtin14: cleanGtin, mode: cleanMode, subject: cleanSubject });
  const disclaimer = locale === "de" ? spec.disclaimerDe : spec.disclaimerEn;

  const verifiedLabel = locale === "de" ? "Geprüft am" : "Verified on";
  const sourceLabel = locale === "de" ? "Technische Referenz" : "Technical Reference";

  const plainText = [
    `${summary}.`,
    `${sourceLabel}: ${anchorText} (${toolUrl}) · ${verifiedLabel} ${verifiedDateIso}.`,
    disclaimer,
  ].join("\n");

  const safeMdSummary = sanitizeCitationMarkdownText(summary);
  const safeMdAnchor = sanitizeCitationMarkdownText(anchorText);
  const safeMdDisclaimer = sanitizeCitationMarkdownText(disclaimer);

  const markdown = `> ${safeMdSummary}. ${sourceLabel}: [${safeMdAnchor}](${toolUrl}) (${verifiedLabel} ${verifiedDateIso}). ${safeMdDisclaimer}`;

  const htmlCommentBody = sanitizeHtmlCommentSafe(
    `${summary} | ${sourceLabel}: ${anchorText} (${toolUrl}) | ${verifiedLabel}: ${verifiedDateIso} | ${disclaimer}`
  );
  const htmlComment = `<!-- ${htmlCommentBody} -->`;

  const htmlAttribution = `<p class="siteready-verification-reference">${escapeHtmlSafe(summary)}. ${escapeHtmlSafe(sourceLabel)}: <a href="${escapeHtmlSafe(toolUrl)}" rel="noopener">${escapeHtmlSafe(anchorText)}</a> (${escapeHtmlSafe(verifiedLabel)} ${escapeHtmlSafe(verifiedDateIso)}). ${escapeHtmlSafe(disclaimer)}</p>`;

  return {
    ok: true,
    toolId,
    toolPath: spec.path,
    toolUrl,
    anchorText,
    verifiedDateIso,
    disclaimer,
    plainText,
    markdown,
    htmlComment,
    htmlAttribution,
  };
}

export function buildGs1QrVerifiableCitation(
  options: Omit<VerifiableCitationInput, "toolId"> = {}
): VerifiableCitationResult {
  return buildVerifiableCitationSnippet({
    ...options,
    toolId: "gs1-battery-qr-checker",
  });
}

export function buildBfsgStatementVerifiableCitation(
  options: Omit<VerifiableCitationInput, "toolId"> = {}
): VerifiableCitationResult {
  return buildVerifiableCitationSnippet({
    ...options,
    toolId: "bfsg-statement-generator",
  });
}

/**
 * Appends a factual verification snippet to copied free microtool output (`markdown`, `html`,
 * `html-comment`, or `text`). Throws an explicit `NEGATIVE_ICP_EXCLUDED` error if either the
 * subject or raw content references a Negative ICP enterprise brand/domain.
 */
export function appendVerifiableCitationToCopiedOutput(
  rawContent: string,
  options: VerifiableCitationInput & {
    format?: "markdown" | "html" | "html-comment" | "text";
  }
): string {
  if (isNegativeIcpCitationSubject(rawContent)) {
    throw new Error(
      "NEGATIVE_ICP_EXCLUDED: Copied output references an excluded Tier-1 / listed enterprise brand."
    );
  }

  const citation = buildVerifiableCitationSnippet(options);
  if (!citation.ok) {
    throw new Error(`${citation.code}: ${citation.error}`);
  }

  const base = (rawContent || "").trimEnd();
  const format = options.format ?? "markdown";

  const suffix =
    format === "html"
      ? `${citation.htmlComment}\n${citation.htmlAttribution}`
      : format === "html-comment"
        ? citation.htmlComment
        : format === "text"
          ? citation.plainText
          : citation.markdown;

  return base ? `${base}\n\n${suffix}\n` : `${suffix}\n`;
}
