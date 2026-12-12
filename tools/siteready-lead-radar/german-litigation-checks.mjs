#!/usr/bin/env node
/**
 * SiteReady AI — German §3a UWG & BFSG Litigation-Grade Technical Pre-Check Engine
 * (`tools/siteready-lead-radar/german-litigation-checks.mjs`)
 *
 * Strictly confined to CLI / Node / Playwright-optional layer (`tools/siteready-lead-radar/`).
 * NEVER imported by the Cloudflare Workers Edge runtime bundle.
 *
 * Pipeline:
 * 0. Synchronous (<5ms) Negative ICP Enterprise Exclusion Gate (`GEMINI.md` §4).
 * 1. Check A (`§14 BFSG & Anlage 3 BFSGV` Statutory Statement): 4 mandatory German statutory clauses.
 * 2. Check B (Untagged Product PDF Liability — `PDF/UA` ISO 14289-1): `%PDF-` dictionary inspection
 *    (`/StructTreeRoot`, `/MarkInfo`, `/Marked true`, `/Lang`) with `url-guard` SSRF protection.
 * 3. Check C (WCAG 1.4.10 320px Viewport Reflow & Cookie Modal Equivalence): optional live Playwright
 *    `page` evaluation (`320x568`) + deterministic offline HTML/CSS/JSDOM static analysis.
 * 4. Check D (German Court `VDE-AR-N 4105:2026-03` Balcony Storage Ad-Claim Warning): `>800W` AC or
 *    `>960Wp` PV alongside `"Plug & Play"` / `"steckerfertig"` / `"einfach in die Steckdose"` /
 *    `"ohne Elektriker"` without VDE-AR-N 4105 / 800 W limit / Wieland / electrician disclosures.
 * 5. Deterministic SHA-256 `evidence_sha256` & `storefront_litigation_audits` D1 row builder/upsert.
 */

import crypto from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import {
  DEFAULT_TIMEOUT_MS,
  MAX_HTML_BYTES,
  UrlGuardError,
  validateOutboundUrl,
} from "../../packages/core-audit/dist/url-guard.js";
import {
  appendSkippedEnterpriseLog,
  checkEnterpriseDenylistSync,
} from "./qualify-smb-target.mjs";

export const BFSG_SEC14_ANNEX3_MANDATORY_CLAUSES = Object.freeze([
  "MLBF_MARKET_SURVEILLANCE_AUTHORITY",
  "ART_246_EGBGB_SERVICE_DESCRIPTION",
  "FEEDBACK_AND_CONTACT_MECHANISM",
  "CONFORMITY_SCOPE_EN_301_549",
]);

const AUTOMATED_PRECHECK_DISCLAIMER =
  "Automated technical pre-check covering ~35% of machine-testable WCAG 2.2 AA / BFSG / German §3a UWG storefront signals. Not legal advice and not a substitute for manual assistive-technology testing or qualified German legal counsel.";

const EXTRA_NEGATIVE_ICP_TOKEN_RE =
  /(?:^|[^a-z0-9])(?:ecoflow|anker|ankersolix|sigenergy|jackery|bluetti|bluettipower|zendure|byd|huawei|sungrow|sungrowpower|sunsharetek|growatt|goodwe|deye|deyeinverter|catl|sonnen|sonnenbatterie|senec|tesla|bosch-ebike|shimano|giant-bicycles|specialized)(?:$|[^a-z0-9])/i;

const PUBLIC_COMPANY_TICKER_RE = /\b(?:NYSE|NASDAQ|HKEX|SSE|SZSE)\s*:/i;

const MAX_PDF_REDIRECTS = 3;
const DEFAULT_MAX_PDFS_TO_INSPECT = 10;
const USER_AGENT =
  "SiteReadyAI-GermanLitigationPrecheck/1.0 (+https://siteready.agiscorecard.com; automated technical preflight)";

function stripHtmlToText(rawHtml) {
  return String(rawHtml || "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&uuml;/gi, "ü")
    .replace(/&Uuml;/gi, "Ü")
    .replace(/&auml;/gi, "ä")
    .replace(/&Auml;/gi, "Ä")
    .replace(/&ouml;/gi, "ö")
    .replace(/&Ouml;/gi, "Ö")
    .replace(/&szlig;/gi, "ß")
    .replace(/&sect;/gi, "§")
    .replace(/\s+/g, " ")
    .trim();
}

function canonicalizeValue(val) {
  if (val === null || val === undefined) return null;
  if (Array.isArray(val)) {
    return val.map((item) => canonicalizeValue(item));
  }
  if (typeof val === "object") {
    const sorted = {};
    for (const key of Object.keys(val).sort()) {
      if (val[key] !== undefined) {
        sorted[key] = canonicalizeValue(val[key]);
      }
    }
    return sorted;
  }
  return val;
}

function sha256CanonicalHex(payload) {
  const serialized = JSON.stringify(canonicalizeValue(payload));
  return crypto.createHash("sha256").update(serialized, "utf8").digest("hex");
}

/**
 * Synchronous (<5ms) Negative ICP & SSRF gate.
 */
function evaluateNegativeIcpSync(rawDomainOrUrl, htmlSamples = [], skippedLogPath = false) {
  const startedAt = performance.now();
  const candidate = typeof rawDomainOrUrl === "string" ? rawDomainOrUrl.trim() : "";
  let resolvedDomain = "";

  if (candidate) {
    const syncCheck = checkEnterpriseDenylistSync(candidate);
    resolvedDomain = syncCheck.hostname || candidate.toLowerCase();

    if (
      syncCheck.blocked ||
      candidate.includes("思格") ||
      EXTRA_NEGATIVE_ICP_TOKEN_RE.test(candidate.toLowerCase())
    ) {
      const isSsrf =
        syncCheck.blocked && String(syncCheck.reason || "").startsWith("ssrf_");
      const isInvalid =
        syncCheck.blocked &&
        syncCheck.reason === "invalid_target" &&
        !candidate.includes("思格") &&
        !EXTRA_NEGATIVE_ICP_TOKEN_RE.test(candidate.toLowerCase());
      const isEnterprise = !isSsrf && !isInvalid;
      const reason =
        syncCheck.detail ||
        `Enterprise target "${resolvedDomain}" is excluded under SiteReady AI's Negative ICP Mandate.`;

      if (isEnterprise && skippedLogPath) {
        appendSkippedEnterpriseLog(
          {
            domain: resolvedDomain,
            reason: "enterprise_denylist",
            matchedRule: syncCheck.matchedRule || "negative_icp_token",
            detail: reason,
          },
          skippedLogPath
        );
      }

      return {
        blocked: true,
        response: {
          ok: false,
          skipped: true,
          code: isEnterprise
            ? "NEGATIVE_ICP_EXCLUDED"
            : isSsrf
              ? "SSRF_BLOCKED"
              : "INVALID_TARGET",
          domain: resolvedDomain,
          reason,
          matchedRule: syncCheck.matchedRule || "negative_icp_token",
          elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
        },
      };
    }
  }

  for (const sample of htmlSamples) {
    if (typeof sample !== "string" || sample.length === 0) continue;
    if (sample.includes("思格")) {
      return {
        blocked: true,
        response: {
          ok: false,
          skipped: true,
          code: "NEGATIVE_ICP_EXCLUDED",
          domain: resolvedDomain || "unknown",
          reason: 'HTML content identifies denylisted Tier-1 enterprise "思格" (Sigenergy).',
          matchedRule: "content_token:思格",
          elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
        },
      };
    }
    const tickerMatch = sample.match(PUBLIC_COMPANY_TICKER_RE);
    if (tickerMatch) {
      return {
        blocked: true,
        response: {
          ok: false,
          skipped: true,
          code: "NEGATIVE_ICP_EXCLUDED",
          domain: resolvedDomain || "unknown",
          reason: `Rejected public-company stock ticker signature (${tickerMatch[0].trim()}).`,
          matchedRule: `public_ticker:${tickerMatch[0].trim()}`,
          elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
        },
      };
    }
  }

  return {
    blocked: false,
    domain: resolvedDomain,
    response: null,
  };
}

/**
 * Check A (`§14 BFSG & Anlage 3 BFSGV` Statutory Statement):
 * Inspects footer/legal links and statement HTML on `.de` storefronts for the 4 mandatory components:
 * 1. `MLBF_MARKET_SURVEILLANCE_AUTHORITY` (MLBF Magdeburg designation)
 * 2. `ART_246_EGBGB_SERVICE_DESCRIPTION` (`Art. 246 EGBGB` / accessible service & product description)
 * 3. `FEEDBACK_AND_CONTACT_MECHANISM` (`Barriere melden` / `barrierefreiheit@` / dedicated feedback channel)
 * 4. `CONFORMITY_SCOPE_EN_301_549` (explicit conformance status against `EN 301 549` / `WCAG 2.2 AA` / `BITV` / `BFSGV`)
 */
export function checkBfsgSec14Annex3Statement(input) {
  const isStringInput = typeof input === "string";
  const opts = isStringInput ? { statementHtml: input } : input || {};

  const targetCandidate = opts.domain || opts.url || "";
  const rawHomepageHtml = typeof opts.homepageHtml === "string" ? opts.homepageHtml : "";
  const rawStatementHtml =
    typeof opts.statementHtml === "string"
      ? opts.statementHtml
      : typeof opts.html === "string"
        ? opts.html
        : "";

  const icpGate = evaluateNegativeIcpSync(targetCandidate, [rawHomepageHtml, rawStatementHtml]);
  if (icpGate.blocked) {
    return icpGate.response;
  }

  let statementLinkHref = null;
  const linkSourceHtml = rawHomepageHtml || rawStatementHtml;
  if (linkSourceHtml) {
    const anchorRe = /<a\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
    for (const match of linkSourceHtml.matchAll(anchorRe)) {
      const href = (match[1] || "").trim();
      const label = stripHtmlToText(match[2] || "");
      const combined = `${href} ${label}`.toLowerCase();
      if (
        /barrierefrei|erklaerung-zur-barrierefreiheit|erklärung\s+zur\s+barrierefreiheit|accessibility[-\s]*statement|\bbfsg\b|\bbitv\b/i.test(
          combined
        )
      ) {
        statementLinkHref = href;
        break;
      }
    }
  }

  // Evaluate statement HTML (or fallback to homepage HTML if statement is embedded inline)
  const effectiveHtml = rawStatementHtml || rawHomepageHtml;
  const normalizedText = stripHtmlToText(effectiveHtml);
  const rawLower = String(effectiveHtml || "").toLowerCase();

  // (1) MLBF Magdeburg Market Surveillance Authority
  const hasMlbfFullTitle =
    /marktüberwachungs(?:behörde|stelle)\s+der\s+länder\s+für\s+die\s+barrierefreiheit(?:\s+von\s+produkten\s+und\s+dienstleistungen)?/i.test(
      normalizedText
    );
  const hasMlbfMagdeburg =
    /\bmlbf\b/i.test(normalizedText) &&
    /\b(?:magdeburg|sachsen-anhalt|marktüberwachung)\b/i.test(normalizedText);
  const hasClauseMlbf = hasMlbfFullTitle || hasMlbfMagdeburg;

  // (2) Art. 246 EGBGB Service & Product Description in accessible format
  const hasArt246Explicit = /\bart(?:ikel|\.)?\s*246[a-d]?\s*egbgb\b/i.test(normalizedText);
  const hasAnnex3ServiceDesc =
    /\b(?:allgemeine\s+beschreibung\s+der\s+dienstleistung|beschreibung\s+der\s+dienstleistung\s+und\s+erläuterungen|erläuterungen\s+zur\s+durchführung\s+der\s+dienstleistung)\b/i.test(
      normalizedText
    ) && /\b(?:anlage\s*3|§\s*14\s*bfsg|art(?:ikel|\.)?\s*246|egbgb)\b/i.test(normalizedText);
  const hasClauseArt246 = hasArt246Explicit || hasAnnex3ServiceDesc;

  // (3) Dedicated Accessibility Feedback & Contact Mechanism
  const hasDedicatedEmail =
    /\b(?:barrierefreiheit|accessibility|barriere)@[a-z0-9.-]+\.[a-z]{2,}\b/i.test(
      `${normalizedText} ${rawLower}`
    );
  const hasBarriereMelden =
    /\b(?:barrieren?\s+melden|barriere-melden|mängel\s+beim\s+barrierefreien\s+zugang|barrierefreiheits[-\s]*feedback|feedback[-\s]*mechanismus)\b/i.test(
      normalizedText
    );
  const hasFeedbackHeadingWithContact =
    /\bfeedback\s+und\s+kontakt(?:angaben)?\b/i.test(normalizedText) &&
    (/mailto:/i.test(rawLower) || /@[a-z0-9.-]+\.[a-z]{2,}/i.test(normalizedText));
  const hasClauseFeedback =
    hasDedicatedEmail || hasBarriereMelden || hasFeedbackHeadingWithContact;

  // (4) Explicit Conformity Scope & Status against EN 301 549 / WCAG 2.2 AA / BITV / BFSGV
  const hasStandardRef =
    /\b(?:en\s*301\s*549|wcag\s*2\.[12]\s*(?:stufe\s*|level\s*)?aa|bitv\s*2\.0|bfsgv)\b/i.test(
      normalizedText
    );
  const hasConformanceStatus =
    /\b(?:vollständig\s+vereinbar|teilweise\s+vereinbar|nicht\s+vereinbar|stand\s+der\s+vereinbarkeit|konform(?:ität)?|partially\s+conformant|fully\s+conformant|non-conformant)\b/i.test(
      normalizedText
    );
  const hasClauseConformity = hasStandardRef && hasConformanceStatus;

  const clausePresenceMap = {
    MLBF_MARKET_SURVEILLANCE_AUTHORITY: hasClauseMlbf,
    ART_246_EGBGB_SERVICE_DESCRIPTION: hasClauseArt246,
    FEEDBACK_AND_CONTACT_MECHANISM: hasClauseFeedback,
    CONFORMITY_SCOPE_EN_301_549: hasClauseConformity,
  };

  const presentClauses = [];
  const missingFields = [];
  for (const clauseId of BFSG_SEC14_ANNEX3_MANDATORY_CLAUSES) {
    if (clausePresenceMap[clauseId]) {
      presentClauses.push(clauseId);
    } else {
      missingFields.push(clauseId);
    }
  }

  return {
    ok: true,
    compliant: missingFields.length === 0,
    statement_link_detected: Boolean(statementLinkHref || rawStatementHtml.trim().length > 0),
    statement_link_href: statementLinkHref,
    present_clauses: presentClauses,
    bfsg_sec14_annex3_missing_fields: missingFields,
    disclaimer: AUTOMATED_PRECHECK_DISCLAIMER,
  };
}

/**
 * Check B (Part 1): Pure buffer/string PDF dictionary scanner for ISO 14289-1 (`PDF/UA`) markers:
 * `/StructTreeRoot`, `/MarkInfo`, `/Marked true`, and `/Lang`.
 */
export function inspectPdfBufferForPdfUaMarkers(pdfBytes, pdfUrl = "") {
  let rawLatin1 = "";
  let byteLength = 0;

  if (typeof pdfBytes === "string") {
    rawLatin1 = pdfBytes;
    byteLength = Buffer.byteLength(pdfBytes, "latin1");
  } else if (pdfBytes instanceof Uint8Array) {
    byteLength = pdfBytes.byteLength;
    rawLatin1 = new TextDecoder("latin1").decode(pdfBytes);
  } else if (pdfBytes && typeof pdfBytes.byteLength === "number") {
    const view = new Uint8Array(pdfBytes);
    byteLength = view.byteLength;
    rawLatin1 = new TextDecoder("latin1").decode(view);
  }

  const headerSlice = rawLatin1.slice(0, 1024);
  const headerMatch = headerSlice.match(/%PDF-(\d+\.\d+)/);
  const isPdf = Boolean(headerMatch);
  const pdfVersion = headerMatch ? headerMatch[1] : null;

  const hasStructTreeRoot = /\/StructTreeRoot\b/.test(rawLatin1);
  const hasMarkInfo = /\/MarkInfo\b/.test(rawLatin1);
  const hasMarkedTrue =
    /\/MarkInfo\s*<<[\s\S]{0,512}?\/Marked\s+true\b/.test(rawLatin1) ||
    /\/Marked\s+true\b/.test(rawLatin1);
  const langMatch = rawLatin1.match(
    /\/Lang\s*(?:\(\s*([A-Za-z]{2,3}(?:[-_][A-Za-z0-9]{2,8})*)\s*\)|<([0-9A-Fa-f\s]{4,})>)/
  );
  const hasLang = Boolean(langMatch);
  const detectedLang = langMatch ? (langMatch[1] || langMatch[2] || "").trim() : null;
  const hasPdfUaXmp = /pdfuaid:part\b/i.test(rawLatin1);

  const missingMarkers = [];
  if (!isPdf) {
    missingMarkers.push("%PDF-");
  }
  if (!hasStructTreeRoot) {
    missingMarkers.push("/StructTreeRoot");
  }
  if (!hasMarkInfo) {
    missingMarkers.push("/MarkInfo");
  }
  if (!hasMarkedTrue) {
    missingMarkers.push("/Marked true");
  }
  if (!hasLang) {
    missingMarkers.push("/Lang");
  }

  const isTaggedPdfUa = isPdf && missingMarkers.length === 0;

  return {
    pdf_url: pdfUrl || null,
    byte_length: byteLength,
    is_pdf: isPdf,
    pdf_version: pdfVersion,
    is_tagged_pdf_ua: isTaggedPdfUa,
    untagged: !isTaggedPdfUa,
    markers: {
      struct_tree_root: hasStructTreeRoot,
      mark_info: hasMarkInfo,
      marked_true: hasMarkedTrue,
      lang: hasLang,
      detected_lang: detectedLang,
      pdfua_xmp: hasPdfUaXmp,
    },
    missing_markers: missingMarkers,
    uwg_sec3a_risk: isTaggedPdfUa ? "LOW" : "HIGH",
    remediation_target: isTaggedPdfUa ? null : "manual_wcag_html",
  };
}

function extractPdfLinksFromHtml(rawHtml, baseOrigin) {
  const html = String(rawHtml || "");
  if (!html) return [];
  const seen = new Set();
  const urls = [];

  const anchorRe = /<a\b([^>]*)>/gi;
  for (const match of html.matchAll(anchorRe)) {
    const attrs = match[1] || "";
    const hrefMatch = attrs.match(/\bhref\s*=\s*["']([^"']+)["']/i);
    if (!hrefMatch) continue;
    const rawHref = hrefMatch[1].trim();
    if (!rawHref || rawHref.startsWith("#") || /^javascript:/i.test(rawHref) || /^mailto:/i.test(rawHref)) {
      continue;
    }
    const isPdfType = /\btype\s*=\s*["']application\/pdf["']/i.test(attrs);
    const isPdfPath = /\.pdf(?:$|[?#])/i.test(rawHref);
    if (!isPdfPath && !isPdfType) continue;

    let resolved;
    try {
      resolved = new URL(rawHref, baseOrigin).toString();
    } catch {
      continue;
    }
    if (!seen.has(resolved)) {
      seen.add(resolved);
      urls.push(resolved);
    }
  }
  return urls;
}

function lookupPdfFixture(pdfUrl, pdfFixtures) {
  if (!pdfFixtures) return null;
  if (pdfFixtures instanceof Map) {
    if (pdfFixtures.has(pdfUrl)) return pdfFixtures.get(pdfUrl);
    try {
      const u = new URL(pdfUrl);
      if (pdfFixtures.has(u.pathname)) return pdfFixtures.get(u.pathname);
      const base = path.posix.basename(u.pathname);
      if (pdfFixtures.has(base)) return pdfFixtures.get(base);
    } catch {
      // ignore malformed URL
    }
    return null;
  }
  if (typeof pdfFixtures === "object") {
    if (pdfFixtures[pdfUrl] !== undefined) return pdfFixtures[pdfUrl];
    try {
      const u = new URL(pdfUrl);
      const noQuery = `${u.origin}${u.pathname}`;
      if (pdfFixtures[noQuery] !== undefined) return pdfFixtures[noQuery];
      if (pdfFixtures[u.pathname] !== undefined) return pdfFixtures[u.pathname];
      const base = path.posix.basename(u.pathname);
      if (pdfFixtures[base] !== undefined) return pdfFixtures[base];
    } catch {
      // ignore malformed URL
    }
  }
  return null;
}

async function readBoundedPdfBytes(response, maxBytes) {
  const cl = response.headers?.get?.("content-length");
  if (cl) {
    const declared = Number.parseInt(cl, 10);
    if (!Number.isNaN(declared) && declared > maxBytes) {
      await response.body?.cancel?.().catch(() => undefined);
      throw new UrlGuardError(
        "BODY_TOO_LARGE",
        `PDF response exceeds maximum inspection limit of ${maxBytes} bytes.`
      );
    }
  }

  if (!response.body || typeof response.body.getReader !== "function") {
    const ab = await response.arrayBuffer();
    if (ab.byteLength > maxBytes) {
      throw new UrlGuardError(
        "BODY_TOO_LARGE",
        `PDF response exceeds maximum inspection limit of ${maxBytes} bytes.`
      );
    }
    return new Uint8Array(ab);
  }

  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new UrlGuardError(
            "BODY_TOO_LARGE",
            `PDF stream exceeded maximum inspection limit of ${maxBytes} bytes.`
          );
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return merged;
}

async function guardedFetchPdfBytes(rawPdfUrl, options = {}) {
  const timeoutMs = Math.min(
    Math.max(100, Number(options.timeoutMs) || DEFAULT_TIMEOUT_MS),
    DEFAULT_TIMEOUT_MS
  );
  const maxBytes = Math.min(
    Math.max(1024, Number(options.maxPdfBytes) || MAX_HTML_BYTES),
    MAX_HTML_BYTES
  );
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const lookupFn = options.lookupFn;

  let currentUrl = await validateOutboundUrl(rawPdfUrl, lookupFn ? { lookupFn } : undefined);

  for (let hop = 0; hop <= MAX_PDF_REDIRECTS; hop++) {
    const denylistCheck = checkEnterpriseDenylistSync(currentUrl.toString());
    if (denylistCheck.blocked) {
      throw new UrlGuardError(
        denylistCheck.reason === "enterprise_denylist" ? "BLOCKED_HOST" : "BLOCKED_IP",
        denylistCheck.detail || `Blocked outbound PDF host "${currentUrl.hostname}".`
      );
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response;
    try {
      response = await fetchFn(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          Accept: "application/pdf,application/octet-stream;q=0.9,*/*;q=0.1",
          "User-Agent": USER_AGENT,
        },
      });
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof UrlGuardError) throw err;
      const isAbort = err && (err.name === "AbortError" || err.name === "TimeoutError");
      throw new UrlGuardError(
        isAbort ? "TIMEOUT" : "FETCH_ERROR",
        isAbort
          ? `PDF fetch timed out after ${timeoutMs}ms.`
          : `PDF fetch failed: ${err?.message || String(err)}`
      );
    }

    if (response.status >= 300 && response.status < 400) {
      clearTimeout(timer);
      await response.body?.cancel?.().catch(() => undefined);
      const loc = response.headers?.get?.("location");
      if (!loc) {
        throw new UrlGuardError("FETCH_ERROR", "PDF redirect missing Location header.");
      }
      if (hop === MAX_PDF_REDIRECTS) {
        throw new UrlGuardError("TOO_MANY_REDIRECTS", "Exceeded maximum PDF redirect limit.");
      }
      const nextUrl = new URL(loc, currentUrl).toString();
      currentUrl = await validateOutboundUrl(nextUrl, lookupFn ? { lookupFn } : undefined);
      continue;
    }

    if (response.status < 200 || response.status >= 300) {
      clearTimeout(timer);
      await response.body?.cancel?.().catch(() => undefined);
      throw new UrlGuardError("FETCH_ERROR", `PDF endpoint returned HTTP ${response.status}.`);
    }

    try {
      return await readBoundedPdfBytes(response, maxBytes);
    } finally {
      clearTimeout(timer);
    }
  }

  throw new UrlGuardError("TOO_MANY_REDIRECTS", "Exceeded maximum PDF redirect limit.");
}

/**
 * Check B (Part 2): Discovers linked `.pdf` product manuals/datasheets on flagship battery / E-bike
 * HTML and inspects PDF buffers for `PDF/UA` (ISO 14289-1) tag structure, enforcing `url-guard` SSRF safety.
 */
export async function checkUntaggedProductPdfs(input = {}) {
  const targetCandidate = input.domain || input.baseUrl || "";
  const rawHtml =
    typeof input.productHtml === "string"
      ? input.productHtml
      : typeof input.html === "string"
        ? input.html
        : "";

  const icpGate = evaluateNegativeIcpSync(targetCandidate, [rawHtml]);
  if (icpGate.blocked) {
    return icpGate.response;
  }

  let baseOrigin = "https://example.de";
  if (typeof input.baseUrl === "string" && input.baseUrl.trim()) {
    try {
      const parsed = new URL(
        /^https?:\/\//i.test(input.baseUrl.trim())
          ? input.baseUrl.trim()
          : `https://${input.baseUrl.trim()}`
      );
      baseOrigin = parsed.origin;
    } catch {
      baseOrigin = "https://example.de";
    }
  } else if (icpGate.domain) {
    baseOrigin = `https://${icpGate.domain}`;
  }

  const discoveredFromHtml = extractPdfLinksFromHtml(rawHtml, baseOrigin);
  const explicitUrls = Array.isArray(input.pdfUrls)
    ? input.pdfUrls
        .map((u) => {
          try {
            return new URL(String(u), baseOrigin).toString();
          } catch {
            return String(u || "").trim();
          }
        })
        .filter(Boolean)
    : [];

  const allDiscovered = [];
  const seen = new Set();
  for (const u of [...discoveredFromHtml, ...explicitUrls]) {
    if (!seen.has(u)) {
      seen.add(u);
      allDiscovered.push(u);
    }
  }

  const maxPdfs = Math.max(
    1,
    Math.min(Number(input.maxPdfsToInspect) || DEFAULT_MAX_PDFS_TO_INSPECT, 25)
  );
  const candidateUrls = allDiscovered.slice(0, maxPdfs);

  const inspectedPdfs = [];
  const untaggedPdfUrls = [];
  const taggedPdfUrls = [];
  const blockedSsrfPdfUrls = [];
  const fetchErrors = [];

  for (const pdfUrl of candidateUrls) {
    const fixtureBytes = lookupPdfFixture(pdfUrl, input.pdfFixtures);
    if (fixtureBytes !== null && fixtureBytes !== undefined) {
      const report = inspectPdfBufferForPdfUaMarkers(fixtureBytes, pdfUrl);
      inspectedPdfs.push({ ...report, source: "fixture" });
      if (report.is_tagged_pdf_ua) {
        taggedPdfUrls.push(pdfUrl);
      } else {
        untaggedPdfUrls.push(pdfUrl);
      }
      continue;
    }

    if (input.dryRun === true && !input.fetchFn) {
      continue;
    }

    try {
      const pdfBytes = await guardedFetchPdfBytes(pdfUrl, {
        fetchFn: input.fetchFn,
        lookupFn: input.lookupFn,
        timeoutMs: input.timeoutMs,
        maxPdfBytes: input.maxPdfBytes,
      });
      const report = inspectPdfBufferForPdfUaMarkers(pdfBytes, pdfUrl);
      inspectedPdfs.push({ ...report, source: "http" });
      if (report.is_tagged_pdf_ua) {
        taggedPdfUrls.push(pdfUrl);
      } else {
        untaggedPdfUrls.push(pdfUrl);
      }
    } catch (err) {
      const code = err instanceof UrlGuardError ? err.code : "FETCH_ERROR";
      if (
        code === "BLOCKED_SCHEME" ||
        code === "BLOCKED_HOST" ||
        code === "BLOCKED_IP" ||
        code === "INVALID_URL"
      ) {
        blockedSsrfPdfUrls.push({
          pdf_url: pdfUrl,
          code,
          reason: err.message,
        });
      } else {
        fetchErrors.push({
          pdf_url: pdfUrl,
          code,
          reason: err?.message || String(err),
        });
      }
    }
  }

  return {
    ok: true,
    discovered_pdf_urls: allDiscovered,
    inspected_pdfs: inspectedPdfs,
    untagged_pdf_urls: untaggedPdfUrls,
    tagged_pdf_urls: taggedPdfUrls,
    blocked_ssrf_pdf_urls: blockedSsrfPdfUrls,
    fetch_errors: fetchErrors,
    remediation_target: "manual_wcag_html",
    uwg_sec3a_risk: untaggedPdfUrls.length > 0 ? "HIGH" : "LOW",
    disclaimer: AUTOMATED_PRECHECK_DISCLAIMER,
  };
}

/**
 * Strips `@media (min-width: <N>px)` CSS blocks where `N > 320` so desktop-only
 * breakpoint widths are never misclassified as 320px mobile viewport overflow.
 */
function stripDesktopMinWidthMediaBlocks(rawCss) {
  let css = String(rawCss || "").replace(/\/\*[\s\S]*?\*\//g, "");
  const mediaHeaderRe = /@media[^{]+\{/gi;
  let result = "";
  let cursor = 0;

  while (cursor < css.length) {
    mediaHeaderRe.lastIndex = cursor;
    const match = mediaHeaderRe.exec(css);
    if (!match) {
      result += css.slice(cursor);
      break;
    }

    const blockStart = match.index;
    const headerText = match[0];
    result += css.slice(cursor, blockStart);

    // Find matching closing brace
    let depth = 0;
    let endIdx = blockStart;
    for (let i = blockStart; i < css.length; i++) {
      if (css[i] === "{") depth++;
      else if (css[i] === "}") {
        depth--;
        if (depth === 0) {
          endIdx = i + 1;
          break;
        }
      }
    }
    if (endIdx <= blockStart) {
      result += css.slice(blockStart);
      break;
    }

    const minWidthMatch = headerText.match(/min-width\s*:\s*(\d+(?:\.\d+)?)\s*px/i);
    const minWidthPx = minWidthMatch ? Number.parseFloat(minWidthMatch[1]) : 0;
    if (minWidthPx > 320) {
      // Skip desktop/tablet media query block
      cursor = endIdx;
    } else {
      // Keep rules inside <= 320px or max-width media blocks
      const innerStart = blockStart + headerText.length;
      const innerCss = css.slice(innerStart, endIdx - 1);
      result += `\n${innerCss}\n`;
      cursor = endIdx;
    }
  }

  return result;
}

function hasResponsiveContainmentInStyle(styleStr) {
  const s = String(styleStr || "").toLowerCase();
  if (/max-width\s*:\s*(?:100%|100vw)\b/.test(s)) return true;
  if (/overflow(?:-x)?\s*:\s*(?:auto|scroll|hidden)\b/.test(s)) return true;
  return false;
}

function inspectStatic320pxReflow(doc, extraCss = "") {
  const reflowIssues = [];

  // 1. Check `<meta name="viewport">` fixed width > 320
  const viewportMetas = Array.from(doc.querySelectorAll('meta[name="viewport" i]'));
  for (const meta of viewportMetas) {
    const content = String(meta.getAttribute("content") || "");
    const fixedWidthMatch = content.match(/\bwidth\s*=\s*(\d+)\b/i);
    if (fixedWidthMatch) {
      const vpWidth = Number.parseInt(fixedWidthMatch[1], 10);
      if (vpWidth > 320) {
        reflowIssues.push({
          rule: "FIXED_VIEWPORT_META_OVER_320PX",
          detail: `<meta name="viewport"> forces width=${vpWidth}px (> 320px).`,
        });
      }
    }
  }

  // 2. Check `<style>` blocks + extraCss (excluding `@media (min-width: >320px)`)
  const styleTexts = [
    ...Array.from(doc.querySelectorAll("style")).map((el) => el.textContent || ""),
    String(extraCss || ""),
  ].join("\n");
  const mobileApplicableCss = stripDesktopMinWidthMediaBlocks(styleTexts);

  const cssRuleRe = /([^{}]+)\{([^{}]+)\}/g;
  for (const ruleMatch of mobileApplicableCss.matchAll(cssRuleRe)) {
    const selector = (ruleMatch[1] || "").trim();
    const decls = (ruleMatch[2] || "").trim();

    const minWMatch = decls.match(/(?:^|;|\s)min-width\s*:\s*(\d+(?:\.\d+)?)\s*px\b/i);
    if (minWMatch && Number.parseFloat(minWMatch[1]) > 320) {
      reflowIssues.push({
        rule: "CSS_MIN_WIDTH_OVER_320PX",
        selector,
        widthPx: Number.parseFloat(minWMatch[1]),
        detail: `CSS rule "${selector}" sets fixed min-width: ${minWMatch[1]}px (> 320px).`,
      });
    }

    const fixedWMatch = decls.match(/(?:^|;|\s)width\s*:\s*(\d+(?:\.\d+)?)\s*px\b/i);
    if (
      fixedWMatch &&
      Number.parseFloat(fixedWMatch[1]) > 320 &&
      !hasResponsiveContainmentInStyle(decls)
    ) {
      reflowIssues.push({
        rule: "CSS_FIXED_WIDTH_OVER_320PX",
        selector,
        widthPx: Number.parseFloat(fixedWMatch[1]),
        detail: `CSS rule "${selector}" sets fixed width: ${fixedWMatch[1]}px (> 320px) without responsive max-width/overflow containment.`,
      });
    }
  }

  // 3. Check inline styles & HTML `width` attributes across DOM elements
  const allElements = Array.from(doc.querySelectorAll("*"));
  for (const el of allElements) {
    const tag = el.tagName.toLowerCase();
    if (tag === "svg" || tag === "script" || tag === "style") continue;

    const inlineStyle = String(el.getAttribute("style") || "");
    let ancestorHasScrollWrap = false;
    let parent = el.parentElement;
    while (parent) {
      const ps = String(parent.getAttribute("style") || "");
      if (/overflow(?:-x)?\s*:\s*(?:auto|scroll)\b/i.test(ps)) {
        ancestorHasScrollWrap = true;
        break;
      }
      parent = parent.parentElement;
    }

    if (inlineStyle) {
      const minW = inlineStyle.match(/(?:^|;|\s)min-width\s*:\s*(\d+(?:\.\d+)?)\s*px\b/i);
      if (minW && Number.parseFloat(minW[1]) > 320 && !ancestorHasScrollWrap) {
        reflowIssues.push({
          rule: "INLINE_MIN_WIDTH_OVER_320PX",
          selector: `${tag}${el.id ? `#${el.id}` : ""}`,
          widthPx: Number.parseFloat(minW[1]),
          detail: `Inline min-width: ${minW[1]}px (> 320px) without responsive scroll wrapper.`,
        });
      }

      const fixedW = inlineStyle.match(/(?:^|;|\s)width\s*:\s*(\d+(?:\.\d+)?)\s*px\b/i);
      if (
        fixedW &&
        Number.parseFloat(fixedW[1]) > 320 &&
        !hasResponsiveContainmentInStyle(inlineStyle) &&
        !ancestorHasScrollWrap
      ) {
        reflowIssues.push({
          rule: "INLINE_FIXED_WIDTH_OVER_320PX",
          selector: `${tag}${el.id ? `#${el.id}` : ""}`,
          widthPx: Number.parseFloat(fixedW[1]),
          detail: `Inline width: ${fixedW[1]}px (> 320px) without max-width: 100% or responsive wrapper.`,
        });
      }
    }

    if (tag === "table" || tag === "iframe" || tag === "div") {
      const attrWidth = Number.parseFloat(String(el.getAttribute("width") || ""));
      if (
        Number.isFinite(attrWidth) &&
        attrWidth > 320 &&
        !hasResponsiveContainmentInStyle(inlineStyle) &&
        !ancestorHasScrollWrap
      ) {
        reflowIssues.push({
          rule: "HTML_ATTR_WIDTH_OVER_320PX",
          selector: `${tag}${el.id ? `#${el.id}` : ""}`,
          widthPx: attrWidth,
          detail: `<${tag} width="${attrWidth}"> exceeds 320px viewport without responsive containment.`,
        });
      }
    }
  }

  return reflowIssues;
}

function getAccessibleControlName(el, doc) {
  const ariaLabel = String(el.getAttribute("aria-label") || "").trim();
  if (ariaLabel) return ariaLabel;

  const labelledBy = String(el.getAttribute("aria-labelledby") || "").trim();
  if (labelledBy) {
    const parts = labelledBy
      .split(/\s+/)
      .map((id) => doc.getElementById(id)?.textContent?.trim() || "")
      .filter(Boolean);
    if (parts.length > 0) return parts.join(" ");
  }

  const text = String(el.textContent || "")
    .replace(/\s+/g, " ")
    .trim();
  if (text) return text;

  const title = String(el.getAttribute("title") || "").trim();
  if (title) return title;

  const imgAlts = Array.from(el.querySelectorAll("img[alt]"))
    .map((img) => String(img.getAttribute("alt") || "").trim())
    .filter(Boolean);
  if (imgAlts.length > 0) return imgAlts.join(" ");

  const svgTitles = Array.from(el.querySelectorAll("svg title"))
    .map((t) => String(t.textContent || "").trim())
    .filter(Boolean);
  if (svgTitles.length > 0) return svgTitles.join(" ");

  const inputVal =
    el.tagName.toLowerCase() === "input" ? String(el.getAttribute("value") || "").trim() : "";
  return inputVal;
}

function isElementVisiblyHidden(el) {
  if (el.hasAttribute("hidden")) return true;
  if (String(el.getAttribute("aria-hidden") || "").toLowerCase() === "true") return true;
  const style = String(el.getAttribute("style") || "").toLowerCase();
  if (/display\s*:\s*none\b/.test(style)) return true;
  if (/visibility\s*:\s*hidden\b/.test(style)) return true;
  if (/opacity\s*:\s*0(?:\b|;|$)/.test(style)) return true;
  return false;
}

function inspectCookieModalDom(doc) {
  const issues = [];
  const candidateModals = new Set();

  const selectors = [
    '[id*="cookie" i]',
    '[class*="cookie" i]',
    '[id*="consent" i]',
    '[class*="consent" i]',
    '[data-testid*="cookie" i]',
    '[role="dialog"]',
    '[aria-modal="true"]',
  ];

  for (const sel of selectors) {
    for (const el of doc.querySelectorAll(sel)) {
      const text = String(el.textContent || "").toLowerCase();
      const idClass = `${el.id || ""} ${el.className || ""}`.toLowerCase();
      const looksLikeCookieOrConsent =
        /cookie|consent|datenschutz|einwilligung|privatsphäre|tracking|cmp|analyse/i.test(
          `${idClass} ${text}`
        );
      if (looksLikeCookieOrConsent) {
        candidateModals.add(el);
      }
    }
  }

  // Deduplicate nested matches (keep outermost dialog/banner roots)
  const roots = Array.from(candidateModals).filter((el) => {
    for (const other of candidateModals) {
      if (other !== el && other.contains(el)) return false;
    }
    return true;
  });

  const ACCEPT_RE =
    /\b(?:alle\s+akzeptieren|alles\s+akzeptieren|akzeptieren|zustimmen|einverstanden|accept(?:\s+all)?|allow(?:\s+all)?|agree)\b/i;
  const REJECT_RE =
    /\b(?:alle\s+ablehnen|ablehnen|nur\s+notwendige[n]?|nur\s+erforderliche[n]?|nur\s+essenzielle[n]?|ohne\s+einwilligung\s+fortfahren|reject(?:\s+all)?|decline(?:\s+all)?|essential\s+only|necessary\s+only)\b/i;

  for (const modal of roots) {
    const modalDesc = `${modal.tagName.toLowerCase()}${modal.id ? `#${modal.id}` : ""}`;

    // 1. Check keyboard Escape suppression / focus trap attributes
    const onkeydownAttr = String(modal.getAttribute("onkeydown") || "");
    const dataKeyboard = String(modal.getAttribute("data-keyboard") || "").toLowerCase();
    if (
      (/escape/i.test(onkeydownAttr) && /preventdefault|return\s+false/i.test(onkeydownAttr)) ||
      dataKeyboard === "false"
    ) {
      issues.push({
        rule: "COOKIE_MODAL_ESCAPE_KEY_BLOCKED",
        target: modalDesc,
        detail: `Cookie modal "${modalDesc}" suppresses keyboard Escape dismissal (WCAG 2.1.2 No Keyboard Trap).`,
      });
    }

    const interactiveEls = Array.from(
      modal.querySelectorAll(
        'button, a[href], input[type="button"], input[type="submit"], [role="button"]'
      )
    );

    const visibleButtons = [];
    let hasVisibleAcceptButton = false;
    let hasVisibleRejectButtonParity = false;
    let hasHiddenOrDegradedReject = false;
    let keyboardReachableButtonCount = 0;

    for (const ctrl of interactiveEls) {
      const hidden = isElementVisiblyHidden(ctrl);
      const name = getAccessibleControlName(ctrl, doc);
      const tag = ctrl.tagName.toLowerCase();
      const role = String(ctrl.getAttribute("role") || "").toLowerCase();
      const isButtonEquivalent =
        tag === "button" ||
        role === "button" ||
        (tag === "input" &&
          ["button", "submit"].includes(String(ctrl.getAttribute("type") || "").toLowerCase()));

      const tabIdxRaw = ctrl.getAttribute("tabindex");
      const tabIdx = tabIdxRaw !== null ? Number.parseInt(tabIdxRaw, 10) : 0;

      if (!hidden && !ctrl.hasAttribute("disabled") && tabIdx >= 0) {
        keyboardReachableButtonCount++;
      }

      if (!hidden && !name) {
        issues.push({
          rule: "COOKIE_MODAL_UNLABELED_CONTROL",
          target: `${modalDesc} > ${tag}${ctrl.className ? `.${String(ctrl.className).trim().split(/\s+/)[0]}` : ""}`,
          detail: `Interactive control inside cookie modal "${modalDesc}" has no accessible name (WCAG 4.1.2).`,
        });
      }

      if (!hidden) {
        visibleButtons.push({ name, isButtonEquivalent, tabIdx });
      }

      if (ACCEPT_RE.test(name) && !hidden) {
        hasVisibleAcceptButton = true;
      }

      if (REJECT_RE.test(name)) {
        if (hidden || tabIdx < 0) {
          hasHiddenOrDegradedReject = true;
        } else if (isButtonEquivalent) {
          hasVisibleRejectButtonParity = true;
        } else {
          // Non-button anchor link while accept is a primary button
          hasHiddenOrDegradedReject = true;
        }
      }
    }

    const hasOptinInputs = modal.querySelectorAll('input[type="checkbox"]').length > 0;
    if ((hasVisibleAcceptButton || hasOptinInputs) && !hasVisibleRejectButtonParity) {
      issues.push({
        rule: hasHiddenOrDegradedReject
          ? "COOKIE_MODAL_DEGRADED_REJECT_PARITY"
          : "COOKIE_MODAL_MISSING_REJECT_BUTTON_PARITY",
        target: modalDesc,
        detail: `Cookie modal "${modalDesc}" lacks an equivalent first-layer Reject / Essential-Only button (§25 TDDDG / §3a UWG).`,
      });
    }

    const isModalBlocking =
      String(modal.getAttribute("aria-modal") || "").toLowerCase() === "true" ||
      String(modal.getAttribute("role") || "").toLowerCase() === "dialog";

    if (isModalBlocking && (keyboardReachableButtonCount === 0 || !hasVisibleRejectButtonParity)) {
      if (keyboardReachableButtonCount === 0) {
        issues.push({
          rule: "COOKIE_MODAL_NO_KEYBOARD_FOCUSABLE_ACTION",
          target: modalDesc,
          detail: `Blocking dialog "${modalDesc}" exposes zero keyboard-focusable controls (tabindex trap).`,
        });
      }
    }
  }

  return {
    modals_inspected: roots.length,
    issues,
  };
}

/**
 * Check C (WCAG 1.4.10 320px Viewport Reflow & Cookie Modal Equivalence):
 * Supports BOTH optional live Playwright `page` evaluation (`viewport: { width: 320, height: 568 }`)
 * AND deterministic offline HTML/CSS/JSDOM static heuristic analysis.
 */
export async function check320pxReflowAndCookieModal(input = {}) {
  const targetCandidate = input.domain || input.url || "";
  const rawHtml =
    typeof input.html === "string"
      ? input.html
      : typeof input.homepageHtml === "string"
        ? input.homepageHtml
        : typeof input.productHtml === "string"
          ? input.productHtml
          : "";
  const rawCookieHtml = typeof input.cookieModalHtml === "string" ? input.cookieModalHtml : "";
  const extraCss = typeof input.css === "string" ? input.css : "";

  const icpGate = evaluateNegativeIcpSync(targetCandidate, [rawHtml, rawCookieHtml]);
  if (icpGate.blocked) {
    return icpGate.response;
  }

  let playwrightEvaluation = null;
  let liveOverflowDetected = false;
  let liveCookieTrapDetected = false;

  if (input.page && typeof input.page.evaluate === "function") {
    if (typeof input.page.setViewportSize === "function") {
      await input.page.setViewportSize({ width: 320, height: 568 });
    }
    playwrightEvaluation = await input.page.evaluate(() => {
      const scrollWidth = document.documentElement ? document.documentElement.scrollWidth : 320;
      const innerWidth = window.innerWidth || 320;
      const overflowPx = Math.max(0, scrollWidth - innerWidth);

      const modalNodes = Array.from(
        document.querySelectorAll(
          '[id*="cookie" i], [class*="cookie" i], [id*="consent" i], [role="dialog"], [aria-modal="true"]'
        )
      );
      let liveCookieIssue = false;
      const acceptRe =
        /\b(?:alle\s+akzeptieren|alles\s+akzeptieren|akzeptieren|zustimmen|einverstanden|accept(?:\s+all)?|allow(?:\s+all)?)\b/i;
      const rejectRe =
        /\b(?:alle\s+ablehnen|ablehnen|nur\s+notwendige[n]?|nur\s+erforderliche[n]?|nur\s+essenzielle[n]?|reject(?:\s+all)?|decline(?:\s+all)?|essential\s+only)\b/i;

      for (const m of modalNodes) {
        const text = (m.textContent || "").toLowerCase();
        const idCls = `${m.id || ""} ${m.className || ""}`.toLowerCase();
        if (!/cookie|consent|datenschutz|einwilligung|tracking/i.test(`${idCls} ${text}`)) {
          continue;
        }
        const buttons = Array.from(m.querySelectorAll('button, [role="button"]'));
        const hasAccept = buttons.some((b) =>
          acceptRe.test(`${b.textContent || ""} ${b.getAttribute("aria-label") || ""}`)
        );
        const hasReject = buttons.some((b) =>
          rejectRe.test(`${b.textContent || ""} ${b.getAttribute("aria-label") || ""}`)
        );
        const hasUnlabeled = Array.from(m.querySelectorAll("button, a[href]")).some((el) => {
          const label = `${el.textContent || ""} ${el.getAttribute("aria-label") || ""} ${el.getAttribute("title") || ""}`.trim();
          const imgAlt = el.querySelector("img[alt]")?.getAttribute("alt")?.trim() || "";
          return !label && !imgAlt;
        });
        if ((hasAccept && !hasReject) || hasUnlabeled || buttons.length === 0) {
          liveCookieIssue = true;
        }
      }

      return {
        scrollWidth,
        innerWidth,
        overflowPx,
        hasHorizontalOverflow: scrollWidth > innerWidth,
        liveCookieIssue,
      };
    });

    liveOverflowDetected = Boolean(playwrightEvaluation?.hasHorizontalOverflow);
    liveCookieTrapDetected = Boolean(playwrightEvaluation?.liveCookieIssue);
  }

  const mainDom = new JSDOM(rawHtml || "<!doctype html><html><body></body></html>");
  let reflowIssues = [];
  let cookieReport = { modals_inspected: 0, issues: [] };

  try {
    reflowIssues = inspectStatic320pxReflow(mainDom.window.document, extraCss);
    cookieReport = inspectCookieModalDom(mainDom.window.document);
  } finally {
    mainDom.window.close();
  }

  if (rawCookieHtml.trim().length > 0) {
    const cookieDom = new JSDOM(rawCookieHtml);
    try {
      const extraCookie = inspectCookieModalDom(cookieDom.window.document);
      cookieReport = {
        modals_inspected: cookieReport.modals_inspected + extraCookie.modals_inspected,
        issues: [...cookieReport.issues, ...extraCookie.issues],
      };
    } finally {
      cookieDom.window.close();
    }
  }

  const reflowOverflow = liveOverflowDetected || reflowIssues.length > 0;
  const cookieModalFocusTrap = liveCookieTrapDetected || cookieReport.issues.length > 0;

  return {
    ok: true,
    evaluation_mode: playwrightEvaluation ? "playwright_plus_static" : "static_jsdom",
    viewport: { width: 320, height: 568 },
    playwright_metrics: playwrightEvaluation,
    reflow_320px_overflow: reflowOverflow,
    reflow_issues: reflowIssues,
    cookie_modal_focus_trap: cookieModalFocusTrap,
    cookie_modals_inspected: cookieReport.modals_inspected,
    cookie_modal_issues: cookieReport.issues,
    disclaimer: AUTOMATED_PRECHECK_DISCLAIMER,
  };
}

function parseGermanOrEnglishNumber(rawNumStr) {
  const s = String(rawNumStr || "").trim();
  if (!s) return Number.NaN;
  // e.g. "1.600" or "2.400" (thousands separator with 3 digits after dot and no comma)
  if (/^\d{1,2}\.\d{3}$/.test(s)) {
    return Number.parseFloat(s.replace(/\./g, ""));
  }
  // e.g. "1,600" (English thousands separator with 3 digits)
  if (/^\d{1,2},\d{3}$/.test(s)) {
    return Number.parseFloat(s.replace(/,/g, ""));
  }
  // Decimal comma -> dot (e.g. "1,6" -> 1.6, "2,4" -> 2.4)
  return Number.parseFloat(s.replace(",", "."));
}

/**
 * Check D (German Court `VDE-AR-N 4105:2026-03` Balcony Storage Ad-Claim Warning):
 * Detects `BALCONY_STORAGE` pages advertising `>800W` AC inverter/output OR `>960Wp` PV module input
 * alongside `"Plug & Play"`, `"steckerfertig"`, `"einfach in die Steckdose"`, or `"ohne Elektriker"`
 * WITHOUT explicit overload-protection / electrician / `VDE-AR-N 4105` / `Wieland` /
 * `800 W Einspeisegrenze` disclosures.
 */
export function checkVde4105BalconyStorageAdClaims(input = {}) {
  const isStringInput = typeof input === "string";
  const opts = isStringInput ? { html: input, category: "BALCONY_STORAGE" } : input || {};

  const targetCandidate = opts.domain || opts.url || "";
  const rawHtml =
    typeof opts.productHtml === "string"
      ? opts.productHtml
      : typeof opts.html === "string"
        ? opts.html
        : typeof opts.homepageHtml === "string"
          ? opts.homepageHtml
          : "";

  const icpGate = evaluateNegativeIcpSync(targetCandidate, [rawHtml]);
  if (icpGate.blocked) {
    return icpGate.response;
  }

  const text = stripHtmlToText(rawHtml);
  const explicitCategory = String(
    opts.category || opts.productCategory || opts.vertical || ""
  ).toUpperCase();

  const hasBalconyKeyword =
    /\b(?:balkonkraftwerk\w*|balkonspeicher\w*|balkon[-\s]*pv|stecker[-\s]*solargerät\w*|steckersolargerät\w*|mikrowechselrichter\w*|balcony\s+(?:storage|solar|power))\b/i.test(
      text
    );

  const isBalconyStorage =
    explicitCategory === "BALCONY_STORAGE" ||
    (!explicitCategory && hasBalconyKeyword) ||
    (explicitCategory === "INDUSTRIAL_OVER_2KWH" && hasBalconyKeyword);

  if (!isBalconyStorage) {
    return {
      ok: true,
      applicable: false,
      category: explicitCategory || "NON_BALCONY",
      risk_detected: false,
      vde_4105_plug_play_risk_claims: [],
      not_legal_advice: true,
      disclaimer: AUTOMATED_PRECHECK_DISCLAIMER,
    };
  }

  // 1. Extract PV peak ratings (`Wp` / `kWp`) > 960 Wp
  const over960WpClaims = [];
  const pvWpRe = /\b(\d{1,2}[.,]\d{3}|\d{3,5}|\d{1,2}(?:[.,]\d{1,2})?)\s*(k?wp)\b/gi;
  for (const m of text.matchAll(pvWpRe)) {
    const num = parseGermanOrEnglishNumber(m[1]);
    const unit = m[2].toLowerCase();
    if (!Number.isFinite(num)) continue;
    const wattsPeak = unit === "kwp" ? Math.round(num * 1000) : Math.round(num);
    if (wattsPeak > 960 && wattsPeak <= 30_000) {
      over960WpClaims.push({
        raw: m[0].trim(),
        watts_peak: wattsPeak,
      });
    }
  }

  // 2. Extract AC power / inverter output ratings (`W` / `kW`, strictly NOT `Wh`/`kWh` or `Wp`/`kWp`) > 800 W
  const over800WAcClaims = [];
  const acWRe = /\b(\d{1,2}[.,]\d{3}|\d{3,5}|\d{1,2}(?:[.,]\d{1,2})?)\s*(kw|w)(?![a-zA-Z])/gi;
  for (const m of text.matchAll(acWRe)) {
    const num = parseGermanOrEnglishNumber(m[1]);
    const unit = m[2].toLowerCase();
    if (!Number.isFinite(num)) continue;
    const watts = unit === "kw" ? Math.round(num * 1000) : Math.round(num);
    if (watts > 800 && watts <= 20_000) {
      over800WAcClaims.push({
        raw: m[0].trim(),
        watts_ac: watts,
      });
    }
  }

  // 3. Detect DIY socket / "Plug & Play" / "ohne Elektriker" claims
  const plugPlayPatterns = [
    { label: "Plug & Play", re: /\bplug\s*(?:&|\+|and)\s*play\b/i },
    { label: "steckerfertig", re: /\bsteckerfertig\w*\b/i },
    {
      label: "einfach in die Steckdose",
      re: /\b(?:einfach|direkt)\s+in\s+die\s+(?:haushalts[-\s]*)?steckdose\b/i,
    },
    {
      label: "ohne Elektriker",
      re: /\b(?:ohne|kein(?:en)?)\s+(?:elektriker|elektrofachkraft|elektroinstallateur)\b/i,
    },
  ];

  const matchedPlugPlayPhrases = [];
  for (const p of plugPlayPatterns) {
    const hit = text.match(p.re);
    if (hit) {
      matchedPlugPlayPhrases.push(hit[0].trim());
    }
  }

  // 4. Check for explicit VDE-AR-N 4105 / 800 W limit / Wieland / electrician / overload-protection disclosures
  const sanitizedWithoutNegatedElectrician = text.replace(
    /\b(?:ohne|kein(?:en)?|nicht\s+durch)\s+(?:einen?\s+)?(?:elektriker|elektrofachkraft|elektroinstallateur)\b/gi,
    " "
  );

  const hasVde4105Ref =
    /\bvde[-\s]*ar[-\s]*n\s*4105(?::2026-03)?\b|\bdin\s*vde\s*v\s*0126[-\s]*95\b|\bdin\s*vde\s*v?\s*0100[-\s]*551\b/i.test(
      text
    );
  const hasWielandDisclosure =
    /\bwieland\b|\benergiesteckvorrichtung\b|\bspezialsteckdose\b/i.test(text);
  const has800wFeedInLimitDisclosure =
    /\b800\s*w[-\s]*(?:einspeisegrenze|wechselrichtergrenze|begrenzung|drosselung|limit|maximalleistung)\b|\b(?:gedrosselt|begrenzt|limitiert)\s+auf\s+800\s*w\b|\bmax(?:imal|\.)?\s*800\s*w\s+(?:ac[-\s]*)?(?:einspeisung|ausgangsleistung|netzeinspeisung)\b/i.test(
      text
    );
  const hasOverloadOrElectricianDisclosure =
    /\b(?:elektrofachkraft|eingetragene[rn]?\s+elektroinstallateur|installation\s+durch\s+(?:einen?\s+)?(?:elektriker|fachbetrieb)|überlastschutz|leitungsschutz(?:schalter)?|separater?\s+endstromkreis)\b/i.test(
      sanitizedWithoutNegatedElectrician
    );

  // If the page explicitly claims "ohne Elektriker" alongside >800W AC, require BOTH an explicit 800W feed-in limit
  // AND VDE/Wieland/overload/electrician qualification to avoid misleading DIY >800W claims.
  const claimsNoElectrician = /\b(?:ohne|kein(?:en)?)\s+(?:elektriker|elektrofachkraft)\b/i.test(
    text
  );
  const hasQualifyingSafetyDisclosure = claimsNoElectrician
    ? has800wFeedInLimitDisclosure &&
      (hasVde4105Ref || hasWielandDisclosure || hasOverloadOrElectricianDisclosure)
    : (hasVde4105Ref && (has800wFeedInLimitDisclosure || hasOverloadOrElectricianDisclosure || hasWielandDisclosure)) ||
      (has800wFeedInLimitDisclosure && (hasWielandDisclosure || hasOverloadOrElectricianDisclosure)) ||
      (hasWielandDisclosure && hasOverloadOrElectricianDisclosure);

  const hasExcessPowerClaim = over800WAcClaims.length > 0 || over960WpClaims.length > 0;
  const riskDetected =
    hasExcessPowerClaim &&
    matchedPlugPlayPhrases.length > 0 &&
    !hasQualifyingSafetyDisclosure;

  const claims = [];
  if (riskDetected) {
    const matchedPowerStrings = [
      ...new Set([
        ...over800WAcClaims.map((c) => c.raw),
        ...over960WpClaims.map((c) => c.raw),
      ]),
    ];
    const missingDisclosures = [];
    if (!has800wFeedInLimitDisclosure) {
      missingDisclosures.push("800 W Einspeisegrenze (800 W AC feed-in limit)");
    }
    if (!hasVde4105Ref) {
      missingDisclosures.push("VDE-AR-N 4105:2026-03 / DIN VDE V 0126-95 technical grid standard");
    }
    if (!hasWielandDisclosure && !hasOverloadOrElectricianDisclosure) {
      missingDisclosures.push(
        "Wieland Energiesteckvorrichtung / overload protection / Elektrofachkraft requirement"
      );
    }

    claims.push({
      code: "VDE_4105_2026_03_PLUG_PLAY_OVER_LIMIT",
      severity: "HIGH_URGENCY",
      statutory_basis: "§ 3a UWG i.V.m. § 5 UWG & VDE-AR-N 4105:2026-03",
      enforcement_trend:
        "May–June 2026 German regional court (Landgericht) preliminary injunction enforcement against unqualified >800 W AC / >960 Wp 'Plug & Play' / 'ohne Elektriker' balcony storage ad claims.",
      matched_ac_over_800w: over800WAcClaims.map((c) => c.raw),
      matched_pv_over_960wp: over960WpClaims.map((c) => c.raw),
      matched_power_claims: matchedPowerStrings,
      matched_plug_play_phrases: matchedPlugPlayPhrases,
      missing_disclosures: missingDisclosures,
      warning_de: `Technischer § 3a UWG Vorprüfungs-Warnhinweis (Landgericht-Verfügungspraxis Mai/Juni 2026): Leistungsangabe (${matchedPowerStrings.join(", ")}) in Verbindung mit "${matchedPlugPlayPhrases.join('", "')}" ohne ausdrückliche Offenlegung von VDE-AR-N 4105:2026-03, 800-W-Einspeisegrenze, Wieland-Steckvorrichtung / Überlastschutz bzw. Elektrofachkraft-Pflicht. Automatisierte technische Vorprüfung — ausdrücklich keine Rechtsberatung.`,
      warning_en: `High-urgency German § 3a UWG technical pre-check warning (May–June 2026 Landgericht enforcement trend): Balcony storage power claim (${matchedPowerStrings.join(", ")}) paired with "${matchedPlugPlayPhrases.join('", "')}" without explicit VDE-AR-N 4105:2026-03, 800 W feed-in limit, Wieland connector, overload-protection, or qualified electrician disclosures. Automated technical pre-check only — NOT legal advice.`,
      not_legal_advice: true,
    });
  }

  return {
    ok: true,
    applicable: true,
    category: "BALCONY_STORAGE",
    risk_detected: riskDetected,
    detected_ac_over_800w: over800WAcClaims,
    detected_pv_over_960wp: over960WpClaims,
    detected_plug_play_phrases: matchedPlugPlayPhrases,
    disclosures_present: {
      vde_4105_ref: hasVde4105Ref,
      wieland_connector: hasWielandDisclosure,
      feed_in_limit_800w: has800wFeedInLimitDisclosure,
      overload_or_electrician: hasOverloadOrElectricianDisclosure,
    },
    vde_4105_plug_play_risk_claims: claims,
    not_legal_advice: true,
    disclaimer: AUTOMATED_PRECHECK_DISCLAIMER,
  };
}

/**
 * Full German §3a UWG & BFSG Litigation-Grade Technical Audit Runner.
 * Enforces Negative ICP (<5ms) first, runs Checks A–D, computes deterministic `evidence_sha256`,
 * emits the exact `storefront_litigation_audits` DB row, and optionally persists to `input.db`.
 */
export async function runGermanLitigationAudit(input = {}) {
  const startedAt = performance.now();
  const rawTarget = input.domain || input.url || input.baseUrl || "";
  if (!String(rawTarget).trim()) {
    return {
      ok: false,
      skipped: true,
      code: "INVALID_TARGET",
      domain: "",
      reason: "Target domain or URL is required.",
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    };
  }

  const htmlSamples = [
    input.homepageHtml,
    input.statementHtml,
    input.productHtml,
    input.cookieModalHtml,
    input.html,
  ];
  const skippedLogPath = input.skippedLogPath !== undefined ? input.skippedLogPath : false;
  const icpGate = evaluateNegativeIcpSync(rawTarget, htmlSamples, skippedLogPath);
  if (icpGate.blocked) {
    return icpGate.response;
  }

  const domain = icpGate.domain;
  const auditedAt =
    typeof input.auditedAt === "string" && input.auditedAt.trim()
      ? input.auditedAt.trim()
      : new Date().toISOString();

  const checkA = checkBfsgSec14Annex3Statement({
    domain,
    homepageHtml: input.homepageHtml || input.html || "",
    statementHtml: input.statementHtml || "",
  });

  const checkB = await checkUntaggedProductPdfs({
    domain,
    baseUrl: input.baseUrl || `https://${domain}`,
    productHtml: input.productHtml || input.html || input.homepageHtml || "",
    pdfUrls: input.pdfUrls,
    pdfFixtures: input.pdfFixtures,
    fetchFn: input.fetchFn,
    lookupFn: input.lookupFn,
    timeoutMs: input.timeoutMs,
    maxPdfBytes: input.maxPdfBytes,
    maxPdfsToInspect: input.maxPdfsToInspect,
    dryRun: input.dryRun,
  });

  const checkC = await check320pxReflowAndCookieModal({
    domain,
    page: input.page,
    homepageHtml: input.homepageHtml || input.html || "",
    productHtml: input.productHtml || "",
    cookieModalHtml: input.cookieModalHtml || "",
    css: input.css || "",
  });

  const checkD = checkVde4105BalconyStorageAdClaims({
    domain,
    category: input.category || input.productCategory || input.vertical,
    productHtml: input.productHtml || input.html || input.homepageHtml || "",
  });

  const reflowFlag = checkC.reflow_320px_overflow ? 1 : 0;
  const cookieTrapFlag = checkC.cookie_modal_focus_trap ? 1 : 0;
  const missingClauses = [...(checkA.bfsg_sec14_annex3_missing_fields || [])];
  const untaggedPdfUrls = [...(checkB.untagged_pdf_urls || [])];
  const vdeClaims = [...(checkD.vde_4105_plug_play_risk_claims || [])];

  const canonicalEvidencePayload = {
    schema: "siteready-german-litigation-audit-v1",
    domain,
    bfsg_sec14_annex3_missing_fields: missingClauses,
    untagged_pdf_urls: [...untaggedPdfUrls].sort(),
    reflow_320px_overflow: reflowFlag,
    cookie_modal_focus_trap: cookieTrapFlag,
    vde_4105_plug_play_risk_claims: vdeClaims,
  };
  const evidenceSha256 = sha256CanonicalHex(canonicalEvidencePayload);

  const row = {
    domain,
    bfsg_sec14_annex3_missing_fields_json: JSON.stringify(missingClauses),
    untagged_pdf_urls_json: JSON.stringify(untaggedPdfUrls),
    reflow_320px_overflow: reflowFlag,
    cookie_modal_focus_trap: cookieTrapFlag,
    vde_4105_plug_play_risk_claims_json: JSON.stringify(vdeClaims),
    evidence_sha256: evidenceSha256,
    audited_at: auditedAt,
  };

  let persisted = false;
  if (input.db && typeof input.db.prepare === "function") {
    await input.db
      .prepare(
        `INSERT INTO storefront_litigation_audits (
          domain,
          bfsg_sec14_annex3_missing_fields_json,
          untagged_pdf_urls_json,
          reflow_320px_overflow,
          cookie_modal_focus_trap,
          vde_4105_plug_play_risk_claims_json,
          evidence_sha256,
          audited_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(domain) DO UPDATE SET
          bfsg_sec14_annex3_missing_fields_json = excluded.bfsg_sec14_annex3_missing_fields_json,
          untagged_pdf_urls_json = excluded.untagged_pdf_urls_json,
          reflow_320px_overflow = excluded.reflow_320px_overflow,
          cookie_modal_focus_trap = excluded.cookie_modal_focus_trap,
          vde_4105_plug_play_risk_claims_json = excluded.vde_4105_plug_play_risk_claims_json,
          evidence_sha256 = excluded.evidence_sha256,
          audited_at = excluded.audited_at`
      )
      .bind(
        row.domain,
        row.bfsg_sec14_annex3_missing_fields_json,
        row.untagged_pdf_urls_json,
        row.reflow_320px_overflow,
        row.cookie_modal_focus_trap,
        row.vde_4105_plug_play_risk_claims_json,
        row.evidence_sha256,
        row.audited_at
      )
      .run();
    persisted = true;
  }

  return {
    ok: true,
    skipped: false,
    domain,
    audited_at: auditedAt,
    evidence_sha256: evidenceSha256,
    persisted,
    bfsg_sec14_annex3_missing_fields: missingClauses,
    untagged_pdf_urls: untaggedPdfUrls,
    reflow_320px_overflow: Boolean(reflowFlag),
    cookie_modal_focus_trap: Boolean(cookieTrapFlag),
    vde_4105_plug_play_risk_claims: vdeClaims,
    row,
    storefront_litigation_audit_row: row,
    checks: {
      bfsg_sec14_annex3: checkA,
      untagged_pdfs: checkB,
      reflow_and_cookie_modal: checkC,
      vde_4105_balcony_claims: checkD,
    },
    not_legal_advice: true,
    disclaimer: AUTOMATED_PRECHECK_DISCLAIMER,
    elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const domainArgIdx = process.argv.indexOf("--domain");
  const targetDomain = domainArgIdx !== -1 ? process.argv[domainArgIdx + 1] : "";
  if (!targetDomain) {
    process.stderr.write(
      "Usage: node tools/siteready-lead-radar/german-litigation-checks.mjs --domain <domain>\n"
    );
    process.exit(1);
  }
  runGermanLitigationAudit({ domain: targetDomain, dryRun: true })
    .then((res) => {
      process.stdout.write(`${JSON.stringify(res, null, 2)}\n`);
    })
    .catch((err) => {
      process.stderr.write(`German litigation audit error: ${err?.message || err}\n`);
      process.exit(1);
    });
}
