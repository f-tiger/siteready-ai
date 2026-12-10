#!/usr/bin/env node
/**
 * SiteReady AI — EU-Rep-Filtered SMB Harvester & Statutory UWG § 7 Jurisdiction Classifier
 *
 * Strictly confined to CLI `tools/gtm/` (never imported by `apps/web/**`).
 *
 * Pipeline:
 * 1. Negative ICP Gate FIRST (`checkEnterpriseDenylistSync` + `qualifySmbTarget` from
 *    `../siteready-lead-radar/qualify-smb-target.mjs`) — rejects EcoFlow, Anker, Sigenergy (`思格`),
 *    Jackery, Bluetti, Zendure, BYD, Huawei, Sungrow, Growatt, GoodWe, Deye, CATL, Sonnen, Senec,
 *    Tesla, Bosch eBike, Shimano, Giant, Specialized, and public-company IR/ticker (`NASDAQ:`, etc.)
 *    storefronts before subpage crawling.
 * 2. Crawls `/impressum`, `/pages/impressum`, `/legal-notice`, `/contact`, `/pages/contact`,
 *    `/pages/b2b` under a strict 10,000ms `AbortController` timeout with injectable `fetchFn`.
 * 3. Classifies statutory entity jurisdiction & outreach channel:
 *    - `CN_HK` (`Shenzhen`, `Dongguan`, `Suzhou`, `Changzhou`, `Ningbo`, `Guangzhou`, `Hangzhou`,
 *      `Hong Kong`, `Kowloon`, `Co., Ltd.`, HK/CN `Limited`, `+86`, `+852`, or EU-Rep presence on
 *      `/impressum`) -> `outreach_channel = 'EMAIL_AND_LINKEDIN'`.
 *    - `DE_EU` (`GmbH`, `UG (haftungsbeschränkt)`, `AG`, `e.K.`, `B.V.`, `SAS`, `SARL` with ZERO
 *      `CN_HK` signals) -> `outreach_channel = 'LINKEDIN_ONLY'` (honoring German UWG § 7).
 *    - `OTHER` -> `LINKEDIN_ONLY` if no valid buyer email (or `EMAIL_AND_LINKEDIN` if non-EU buyer
 *      email verified), `BLOCKED` if disqualified.
 * 4. Applies EU-Rep Email Bypass Rule: retains `CN_HK` signal when an EU-Rep email (`apex-ce.com`,
 *    `prolinx.eu`, etc.) appears on `/impressum`, discards EU-Rep & non-buyer (`datenschutz@`, etc.)
 *    addresses, and selects the highest-ranked brand buyer contact (`b2b@`, `dealer@`, ...) from
 *    `/pages/b2b` or `/contact` + LinkedIn company URL.
 */

import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";
import {
  appendSkippedEnterpriseLog,
  checkEnterpriseDenylistSync,
  qualifySmbTarget,
} from "../siteready-lead-radar/qualify-smb-target.mjs";
import {
  extractPublicBatterySkuPreview,
  parseTargetsCsv,
  runEuEnergyRadar,
} from "../siteready-lead-radar/eu-energy-runner.mjs";
import {
  encodeCfEmailHex,
  extractAndDecodeEmailsFromHtml,
  extractDomainFromEmailOrHost,
  validateEmailDomainMx,
} from "./email-decoder.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const EU_REP_DENYLIST_PATH = path.join(__dirname, "eu-rep-denylist.json");

export const EU_REP_DENYLIST = Object.freeze(
  JSON.parse(fs.readFileSync(EU_REP_DENYLIST_PATH, "utf8"))
);

export const DEFAULT_SAMPLE_CACHE_PATH = "/tmp/siteready-gtm-sample-leads.json";
export const DEFAULT_HARVEST_FETCH_TIMEOUT_MS = 10_000;
const MAX_SUBPAGE_BYTES = 1_572_864; // 1.5 MiB cap (`GEMINI.md` §3)
const MAX_REDIRECT_HOPS = 3;

export const LEGAL_SUBPAGE_PATHS = Object.freeze([
  "/impressum",
  "/pages/impressum",
  "/legal-notice",
]);

export const CONTACT_SUBPAGE_PATHS = Object.freeze([
  "/contact",
  "/pages/contact",
  "/pages/b2b",
]);

export const ALL_INSPECTION_PATHS = Object.freeze([
  ...LEGAL_SUBPAGE_PATHS,
  ...CONTACT_SUBPAGE_PATHS,
]);

const USER_AGENT =
  "SiteReadyAI-GTMHarvester/1.0 (+https://siteready.agiscorecard.com; read-only SMB EU compliance lookup)";

const BLOCKED_EU_REP_DOMAINS = EU_REP_DENYLIST.blocked_eu_rep_domains.map((d) =>
  d.toLowerCase()
);

const BLOCKED_LOCAL_PREFIXES = EU_REP_DENYLIST.blocked_local_prefixes.map((p) =>
  p.toLowerCase()
);

const PRIORITIZED_BUYER_ROLES = EU_REP_DENYLIST.prioritized_buyer_roles.map((p) =>
  p.toLowerCase().replace(/@$/, "")
);

const PLATFORM_NOISE_DOMAINS = new Set([
  "example.com",
  "example.de",
  "example.org",
  "shopify.com",
  "myshopify.com",
  "sentry.io",
  "wixpress.com",
  "shoplazza.com",
  "woocommerce.com",
  "wordpress.org",
]);

const PUBLIC_COMPANY_TICKER_RE = /\b(?:NYSE|NASDAQ|HKEX|SSE|SZSE)\s*:/i;
const INVESTOR_RELATIONS_RE = /\/investor-relations(?:\b|\/|\?|#|"|')/i;

const CN_HK_CITY_PATTERNS = [
  { key: "shenzhen", re: /\bshenzhen\b/i },
  { key: "dongguan", re: /\bdongguan\b/i },
  { key: "suzhou", re: /\bsuzhou\b/i },
  { key: "changzhou", re: /\bchangzhou\b/i },
  { key: "ningbo", re: /\bningbo\b/i },
  { key: "guangzhou", re: /\bguangzhou\b/i },
  { key: "hangzhou", re: /\bhangzhou\b/i },
  { key: "hong_kong", re: /\bhong\s*kong\b/i },
  { key: "kowloon", re: /\bkowloon\b/i },
];

const EU_REP_TEXT_SIGNATURE_RE =
  /\b(?:EU[-\s]*Authorized\s+Representative|EU[-\s]*Bevollm(?:ä|ae)chtigter|EC\s+REP\b|Apex\s+CE\s+Specialists|Prolinx\s+GmbH|SUN\s+GmbH|BellaCocool\s+GmbH|Kingsmead\s+Service|VISHTEC\b|AVASK\b|Cstar\s+EU|Euhob\b)/i;

/**
 * Checks whether an email address or domain belongs to a blocked third-party EU Authorized Representative ("欧代").
 * Matches both exact domains (`apex-ce.com`) and subdomains (`ec.prolinx.eu`).
 *
 * @param {string} domainOrEmail
 * @returns {boolean}
 */
export function isBlockedEuRepDomain(domainOrEmail) {
  const domain = extractDomainFromEmailOrHost(domainOrEmail);
  if (!domain) return false;
  for (const repDomain of BLOCKED_EU_REP_DOMAINS) {
    if (domain === repDomain || domain.endsWith(`.${repDomain}`)) {
      return true;
    }
  }
  return false;
}

/**
 * Checks whether an email address uses a blocked non-buyer local-part prefix
 * (`datenschutz@`, `privacy@`, `gdpr@`, `dpo@`, `legal@`, `abuse@`, `noreply@`, `no-reply@`, `jobs@`, `careers@`, `returns@`).
 *
 * @param {string} email
 * @returns {boolean}
 */
export function isBlockedNonBuyerEmail(email) {
  const clean = String(email || "").trim().toLowerCase();
  const atIdx = clean.indexOf("@");
  if (atIdx <= 0) return true;
  const local = clean.slice(0, atIdx);

  for (const prefixWithAt of BLOCKED_LOCAL_PREFIXES) {
    const base = prefixWithAt.replace(/@$/, "");
    if (
      clean.startsWith(prefixWithAt) ||
      local === base ||
      local.startsWith(`${base}+`) ||
      local.startsWith(`${base}.`) ||
      local.startsWith(`${base}-`) ||
      local.startsWith(`${base}_`)
    ) {
      return true;
    }
  }
  return false;
}

function isPlatformNoiseEmail(email) {
  const domain = extractDomainFromEmailOrHost(email);
  if (!domain) return true;
  for (const noise of PLATFORM_NOISE_DOMAINS) {
    if (domain === noise || domain.endsWith(`.${noise}`)) {
      return true;
    }
  }
  return false;
}

/**
 * Determines buyer role name and priority rank (0 = highest commercial priority `b2b`).
 *
 * @param {string} email
 * @returns {{ role: string; rank: number }}
 */
export function classifyBuyerEmailRole(email) {
  const clean = String(email || "").trim().toLowerCase();
  const atIdx = clean.indexOf("@");
  const local = atIdx > 0 ? clean.slice(0, atIdx) : clean;

  for (let idx = 0; idx < PRIORITIZED_BUYER_ROLES.length; idx++) {
    const roleBase = PRIORITIZED_BUYER_ROLES[idx];
    if (
      local === roleBase ||
      local.startsWith(`${roleBase}+`) ||
      local.startsWith(`${roleBase}-`) ||
      local.startsWith(`${roleBase}.`) ||
      local.startsWith(`${roleBase}_`)
    ) {
      return { role: roleBase, rank: idx };
    }
  }

  return { role: "general", rank: PRIORITIZED_BUYER_ROLES.length };
}

function computeEmailCandidateScore(email, targetDomain, sourcePath) {
  const emailDomain = extractDomainFromEmailOrHost(email);
  const cleanTarget = String(targetDomain || "").toLowerCase();
  const targetBrandStem = cleanTarget.split(".")[0].replace(/[^a-z0-9]/g, "");
  const emailBrandStem = emailDomain.split(".")[0].replace(/[^a-z0-9]/g, "");

  let domainAffinity = 0;
  if (
    emailDomain === cleanTarget ||
    emailDomain.endsWith(`.${cleanTarget}`) ||
    cleanTarget.endsWith(`.${emailDomain}`)
  ) {
    domainAffinity = 1000;
  } else if (targetBrandStem.length >= 4 && emailBrandStem.includes(targetBrandStem)) {
    domainAffinity = 500;
  }

  const { role, rank } = classifyBuyerEmailRole(email);
  const roleScore = (PRIORITIZED_BUYER_ROLES.length + 2 - rank) * 25;

  let pageBonus = 5;
  if (sourcePath === "/pages/b2b") pageBonus = 40;
  else if (sourcePath === "/contact" || sourcePath === "/pages/contact") pageBonus = 30;
  else if (LEGAL_SUBPAGE_PATHS.includes(sourcePath)) pageBonus = 15;

  return {
    role,
    rank,
    score: domainAffinity + roleScore + pageBonus,
  };
}

function stripHtmlToText(html) {
  return String(html || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(?:p|div|li|tr|h[1-6]|section|article)>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&auml;/gi, "ä")
    .replace(/&ouml;/gi, "ö")
    .replace(/&uuml;/gi, "ü")
    .replace(/&Auml;/g, "Ä")
    .replace(/&Ouml;/g, "Ö")
    .replace(/&Uuml;/g, "Ü")
    .replace(/&szlig;/gi, "ß")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

/**
 * Extracts first company or founder LinkedIn URL from inspected HTML pages.
 *
 * @param {Array<{ path: string; html: string }>} pages
 * @returns {string | null}
 */
export function extractLinkedinUrl(pages) {
  const companyRe =
    /https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/company\/[a-zA-Z0-9._%-]+/i;
  const profileRe =
    /https?:\/\/(?:[a-z]{2,3}\.)?linkedin\.com\/in\/[a-zA-Z0-9._%-]+/i;

  for (const page of pages) {
    const m = String(page?.html || "").match(companyRe);
    if (m) return m[0].replace(/\/+$/, "");
  }
  for (const page of pages) {
    const m = String(page?.html || "").match(profileRe);
    if (m) return m[0].replace(/\/+$/, "");
  }
  return null;
}

/**
 * Classifies statutory jurisdiction (`CN_HK` | `DE_EU` | `OTHER`) & UWG § 7 outreach channel
 * from crawled Impressum/legal and contact subpages.
 *
 * @param {Array<{ path: string; html: string; emails?: string[] }>} pages
 * @returns {{
 *   entityRegion: 'CN_HK' | 'DE_EU' | 'OTHER';
 *   outreachChannel: 'EMAIL_AND_LINKEDIN' | 'LINKEDIN_ONLY' | 'BLOCKED';
 *   cnHkSignals: string[];
 *   deEuSignals: string[];
 *   euRepDetected: boolean;
 *   euRepDomainsFound: string[];
 *   legalEntity: string | null;
 * }}
 */
export function classifyJurisdictionFromPages(pages) {
  const legalPages = pages.filter((p) => LEGAL_SUBPAGE_PATHS.includes(p.path));
  const primaryPages = legalPages.length > 0 ? legalPages : pages;

  const legalText = primaryPages.map((p) => stripHtmlToText(p.html)).join("\n");
  const allText = pages.map((p) => stripHtmlToText(p.html)).join("\n");
  const legalRawHtml = primaryPages.map((p) => String(p.html || "")).join("\n");

  const cnHkSignals = [];
  const euRepDomainsSet = new Set();

  // 1. Check geographic CN/HK cities
  for (const { key, re } of CN_HK_CITY_PATTERNS) {
    if (re.test(allText)) {
      cnHkSignals.push(`city:${key}`);
    }
  }

  // 2. Check corporate suffixes (`Co., Ltd.`, HK/CN `Limited`)
  if (/\bCo\.?\s*,\s*Ltd\.?(?:\b|$)|\bCo\.\s+Ltd\.?(?:\b|$)/i.test(allText)) {
    cnHkSignals.push("suffix:co_ltd");
  }
  if (
    /\b(?:Shenzhen|Dongguan|Suzhou|Changzhou|Ningbo|Guangzhou|Hangzhou|Hong\s*Kong|Kowloon|HK|China|[A-Z][A-Za-z0-9&-]+\s+(?:Technology|New\s+Energy|Electronics?|Power|Innovation|Trading|Industrial))\s+[A-Za-z0-9&.\- ]{0,40}\bLimited\b/i.test(
      allText
    )
  ) {
    cnHkSignals.push("suffix:hk_cn_limited");
  }

  // 3. Check `+86` / `+852` phone country codes
  if (/(?:^|[^\d])\+86[\s\-()/0-9]/.test(allText)) {
    cnHkSignals.push("phone:+86");
  }
  if (/(?:^|[^\d])\+852[\s\-()/0-9]/.test(allText)) {
    cnHkSignals.push("phone:+852");
  }

  // 4. Check EU Authorized Representative presence on `/impressum` / `/pages/impressum` / `/legal-notice`
  for (const repDomain of BLOCKED_EU_REP_DOMAINS) {
    if (legalRawHtml.toLowerCase().includes(repDomain)) {
      euRepDomainsSet.add(repDomain);
    }
  }
  for (const p of primaryPages) {
    const emails = Array.isArray(p.emails) ? p.emails : extractAndDecodeEmailsFromHtml(p.html);
    for (const em of emails) {
      if (isBlockedEuRepDomain(em)) {
        euRepDomainsSet.add(extractDomainFromEmailOrHost(em));
      }
    }
  }
  if (euRepDomainsSet.size > 0) {
    for (const d of euRepDomainsSet) {
      cnHkSignals.push(`eu_rep_domain:${d}`);
    }
  } else if (EU_REP_TEXT_SIGNATURE_RE.test(legalText)) {
    cnHkSignals.push("eu_rep_marker:impressum");
  }

  const euRepDetected = euRepDomainsSet.size > 0 || EU_REP_TEXT_SIGNATURE_RE.test(legalText);

  // Domestic European legal form signals (evaluated for reporting & strict `ZERO CN_HK` UWG § 7 routing)
  const deEuSignals = [];
  if (/\bGmbH\b/.test(allText)) deEuSignals.push("legal_form:GmbH");
  if (/\bUG\s*\(\s*haftungsbeschr(?:ä|ae)nkt\s*\)/i.test(allText)) {
    deEuSignals.push("legal_form:UG");
  }
  if (/\b[A-ZÄÖÜ][A-Za-zÄÖÜäöüß0-9&.\-]{1,40}\s+AG\b/.test(allText)) {
    deEuSignals.push("legal_form:AG");
  }
  if (/\be\.\s*K\.(?:\b|$)/.test(allText)) deEuSignals.push("legal_form:e.K.");
  if (/\bB\.\s*V\.(?:\b|$)/.test(allText)) deEuSignals.push("legal_form:B.V.");
  if (/\bS\.?A\.?S\.?\b/.test(allText)) deEuSignals.push("legal_form:SAS");
  if (/\bS\.?A\.?R\.?L\.?\b/.test(allText)) deEuSignals.push("legal_form:SARL");

  const legalEntity = extractLegalEntityName(legalText || allText, cnHkSignals.length > 0);

  if (cnHkSignals.length > 0) {
    return {
      entityRegion: "CN_HK",
      outreachChannel: "EMAIL_AND_LINKEDIN",
      cnHkSignals,
      deEuSignals,
      euRepDetected,
      euRepDomainsFound: Array.from(euRepDomainsSet),
      legalEntity,
    };
  }

  if (deEuSignals.length > 0) {
    return {
      entityRegion: "DE_EU",
      outreachChannel: "LINKEDIN_ONLY",
      cnHkSignals: [],
      deEuSignals,
      euRepDetected: false,
      euRepDomainsFound: [],
      legalEntity,
    };
  }

  return {
    entityRegion: "OTHER",
    outreachChannel: "LINKEDIN_ONLY",
    cnHkSignals: [],
    deEuSignals: [],
    euRepDetected: false,
    euRepDomainsFound: [],
    legalEntity,
  };
}

function extractLegalEntityName(text, preferCnHk) {
  const lines = String(text || "")
    .split(/\r?\n|[|•·]/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 4 && l.length <= 180);

  if (preferCnHk) {
    const cnEntityRe =
      /([A-Z][A-Za-z0-9&.,'()\- ]{2,85}?(?:Co\.?\s*,\s*Ltd\.?|Co\.\s+Ltd\.?|Technology\s+Limited|New\s+Energy\s+Limited|Limited))/;
    for (const line of lines) {
      if (EU_REP_TEXT_SIGNATURE_RE.test(line)) continue;
      const m = line.match(cnEntityRe);
      if (m) {
        return m[1]
          .replace(/^(?:Manufacturer|Hersteller|Company|Firma|Betreiber|Operator)\s*:\s*/i, "")
          .trim();
      }
    }
  }

  const euEntityRe =
    /([A-ZÄÖÜ][A-Za-zÄÖÜäöüß0-9&.,'()\- ]{2,85}?(?:GmbH(?:\s*&\s*Co\.\s*KG)?|UG\s*\(\s*haftungsbeschr(?:ä|ae)nkt\s*\)|AG|e\.\s*K\.|B\.\s*V\.|SAS|SARL))/;
  for (const line of lines) {
    if (EU_REP_TEXT_SIGNATURE_RE.test(line)) continue;
    const m = line.match(euEntityRe);
    if (m) {
      return m[1]
        .replace(/^(?:Angaben\s+gem(?:äß|aess)\s+§\s*5\s*(?:TMG|DDG)|Betreiber|Firma)\s*:?\s*/i, "")
        .trim();
    }
  }

  return null;
}

/**
 * Infers one of the 3 D1 schema `sub_vertical` cohorts: `'EBIKE' | 'BALCONY_STORAGE' | 'PORTABLE_POWER'`.
 *
 * @param {string} combinedText
 * @param {string} domain
 * @param {string[]} [qualVerticals]
 * @returns {'EBIKE' | 'BALCONY_STORAGE' | 'PORTABLE_POWER'}
 */
export function inferSubVertical(combinedText, domain, qualVerticals = []) {
  const text = `${domain} ${combinedText}`.toLowerCase();

  let ebikeScore = qualVerticals.includes("LMT_EBIKE") ? 2 : 0;
  let balconyScore = qualVerticals.includes("INDUSTRIAL_OVER_2KWH") ? 2 : 0;
  let portableScore = qualVerticals.includes("PORTABLE_UNDER_2KWH") ? 2 : 0;

  for (const kw of [
    "e-bike",
    "ebike",
    "pedelec",
    "fahrradakku",
    "rahmenakku",
    "lastenrad",
    "cargobike",
    "velo",
  ]) {
    if (text.includes(kw)) ebikeScore += 3;
  }
  for (const kw of [
    "balkonkraftwerk",
    "balkonspeicher",
    "heimspeicher",
    "solarspeicher",
    "speicher",
    "2.56 kwh",
    "2,56 kwh",
    "5.12 kwh",
    "5,12 kwh",
  ]) {
    if (text.includes(kw)) balconyScore += 3;
  }
  for (const kw of [
    "powerstation",
    "portable power",
    "solargenerator",
    "tragbare",
    "camping",
  ]) {
    if (text.includes(kw)) portableScore += 3;
  }

  if (ebikeScore >= balconyScore && ebikeScore >= portableScore && ebikeScore > 0) {
    return "EBIKE";
  }
  if (balconyScore >= portableScore && balconyScore > 0) {
    return "BALCONY_STORAGE";
  }
  if (portableScore > 0) {
    return "PORTABLE_POWER";
  }
  return "BALCONY_STORAGE";
}

function compactFlagshipSku(extractedSku, domain) {
  if (typeof extractedSku?.sku === "string" && extractedSku.sku.trim().length > 0) {
    return extractedSku.sku.trim().slice(0, 32);
  }
  if (typeof extractedSku?.model_name === "string" && extractedSku.model_name.trim().length > 0) {
    const cleaned = extractedSku.model_name
      .trim()
      .replace(/\s+/g, "-")
      .replace(/[^A-Za-z0-9._-]/g, "")
      .replace(/-+/g, "-")
      .slice(0, 28);
    if (cleaned) return cleaned;
  }
  return `${String(domain || "sku").split(".")[0].toUpperCase().slice(0, 12)}-DPP1`;
}

async function readBoundedText(response, maxBytes = MAX_SUBPAGE_BYTES) {
  if (!response.body || typeof response.body.getReader !== "function") {
    const text = await response.text();
    return text.slice(0, maxBytes);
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
          const keep = value.subarray(0, Math.max(0, value.byteLength - (total - maxBytes)));
          if (keep.byteLength > 0) chunks.push(keep);
          await reader.cancel().catch(() => undefined);
          break;
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const c of chunks) {
    merged.set(c, offset);
    offset += c.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

/**
 * Fetches a single subpage with a hard 10,000ms `AbortController` timeout and SSRF/denylist redirect guard.
 */
async function fetchSubpageWithGuard(baseOrigin, subPath, options = {}) {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const timeoutMs = Math.min(
    Math.max(100, Number(options.fetchTimeoutMs) || DEFAULT_HARVEST_FETCH_TIMEOUT_MS),
    DEFAULT_HARVEST_FETCH_TIMEOUT_MS
  );

  let currentUrl = new URL(subPath, baseOrigin).toString();

  for (let hop = 0; hop <= MAX_REDIRECT_HOPS; hop++) {
    const guard = checkEnterpriseDenylistSync(currentUrl);
    if (guard.blocked) {
      return {
        path: subPath,
        status: 0,
        ok: false,
        html: "",
        blockedRedirect: guard,
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res;
    try {
      res = await fetchFn(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
          "User-Agent": USER_AGENT,
        },
      });
    } catch {
      clearTimeout(timer);
      return { path: subPath, status: 0, ok: false, html: "", blockedRedirect: null };
    } finally {
      clearTimeout(timer);
    }

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers?.get?.("location");
      if (!loc) break;
      try {
        currentUrl = new URL(loc, currentUrl).toString();
        continue;
      } catch {
        return { path: subPath, status: res.status, ok: false, html: "", blockedRedirect: null };
      }
    }

    if (res.status >= 200 && res.status < 300) {
      const html = await readBoundedText(res);
      return { path: subPath, status: res.status, ok: true, html, blockedRedirect: null };
    }

    return { path: subPath, status: res.status, ok: false, html: "", blockedRedirect: null };
  }

  return { path: subPath, status: 0, ok: false, html: "", blockedRedirect: null };
}

/**
 * Built-in deterministic `--sample --dry-run` fixtures:
 * 1. `rheinvolt-ebike.de`: `CN_HK` Shenzhen E-bike exporter with `info@prolinx.eu` + `datenschutz@rheinvolt-ebike.de`
 *    on `/impressum` and Cloudflare `data-cfemail` XOR-encoded `b2b@rheinvolt-ebike.de` on `/pages/b2b`.
 * 2. `isar-solarspeicher.de`: Domestic German `GmbH` (`München`, HRB, zero CN/HK/EU-Rep signals) routed strictly
 *    to `DE_EU` / `LINKEDIN_ONLY` under German UWG § 7.
 * 3. `de.ecoflow.com`: Denylisted Tier-1 enterprise subdomain rejected synchronously in <5ms.
 */
export const SAMPLE_CANDIDATE_DOMAINS = Object.freeze([
  "rheinvolt-ebike.de",
  "isar-solarspeicher.de",
  "de.ecoflow.com",
]);

export function createSampleFixtureFetchFn() {
  const cfEncodedB2b = encodeCfEmailHex("b2b@rheinvolt-ebike.de", 0x4c);

  const pagesByOriginAndPath = new Map([
    [
      "https://rheinvolt-ebike.de/",
      {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8", "x-shopid": "9102831" },
        body: `<!doctype html>
<html>
  <head>
    <meta charset="utf-8" />
    <title>RheinVolt E-Bike Store Deutschland — 48V 720Wh Trekking Pedelecs</title>
    <link rel="stylesheet" href="https://cdn.shopify.com/s/files/1/0910/2831/t/1/assets/base.css" />
    <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "Product",
        "name": "RheinVolt Trekking Pro 720Wh",
        "brand": { "@type": "Brand", "name": "RheinVolt" },
        "sku": "RV-EB720",
        "description": "48V 15Ah (720 Wh) Li-Ion Trekking E-Bike Pedelec mit herausnehmbarem Rahmenakku, 3.8 kg."
      }
    </script>
  </head>
  <body>
    <header>
      <a href="/"><img src="/cdn/rheinvolt-logo.svg" /></a>
      <button type="button" class="menu-btn"></button>
    </header>
    <main>
      <h1>RheinVolt Trekking Pro 48V 720Wh E-Bike</h1>
      <img src="/cdn/rheinvolt-trekking-720.jpg" />
      <form action="/newsletter" method="post">
        <input type="email" name="email" placeholder="Newsletter" />
        <button type="submit"></button>
      </form>
      <a href="/impressum">Impressum</a>
      <a href="/pages/b2b">Händler &amp; B2B</a>
    </main>
  </body>
</html>`,
      },
    ],
    [
      "https://rheinvolt-ebike.de/impressum",
      {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
        body: `<!doctype html>
<html lang="de">
  <head><meta charset="utf-8" /><title>Impressum — RheinVolt</title></head>
  <body>
    <main>
      <h1>Impressum</h1>
      <p>Hersteller / Manufacturer: Shenzhen RheinVolt New Energy Technology Co., Ltd.</p>
      <p>Anschrift: No. 18 Keji South 12th Road, Nanshan District, Shenzhen, 518055, P.R. China</p>
      <p>Telefon: +86 755 8690 1120</p>
      <p>EU-Bevollmächtigter (EC REP): Prolinx GmbH, Brehmstr. 56, 40239 Düsseldorf, Deutschland</p>
      <p>EU-Rep Kontakt: <a href="mailto:info@prolinx.eu">info@prolinx.eu</a></p>
      <p>Datenschutzanfragen: <a href="mailto:datenschutz@rheinvolt-ebike.de">datenschutz@rheinvolt-ebike.de</a></p>
    </main>
  </body>
</html>`,
      },
    ],
    [
      "https://rheinvolt-ebike.de/pages/b2b",
      {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
        body: `<!doctype html>
<html lang="de">
  <head><meta charset="utf-8" /><title>B2B &amp; Fachhändler — RheinVolt</title></head>
  <body>
    <main>
      <h1>B2B Fachhändler &amp; EU-Flottenpartner</h1>
      <p>Direkter Händlersupport: <a href="/cdn-cgi/l/email-protection" class="__cf_email__" data-cfemail="${cfEncodedB2b}">[email&#160;protected]</a></p>
      <p>Allgemeiner Service: support [at] rheinvolt-ebike [dot] de</p>
      <p><a href="https://www.linkedin.com/company/rheinvolt-ebike">RheinVolt auf LinkedIn</a></p>
    </main>
  </body>
</html>`,
      },
    ],
    [
      "https://isar-solarspeicher.de/",
      {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
        body: `<!doctype html>
<html lang="de">
  <head>
    <meta charset="utf-8" />
    <title>Isar SolarSpeicher München — 2.56 kWh LiFePO4 Balkonkraftwerk-Speicher</title>
    <link rel="stylesheet" href="/wp-content/plugins/woocommerce/assets/css/woocommerce.css" />
    <script type="application/ld+json">
      {
        "@context": "https://schema.org",
        "@type": "Product",
        "name": "IsarSpeicher Balkon 2560 LiFePO4",
        "brand": { "@type": "Brand", "name": "Isar SolarSpeicher" },
        "sku": "ISS-2560",
        "description": "Modularer 2.56 kWh 51.2V 50Ah LiFePO4 Balkonkraftwerk-Speicher aus München, 25 kg."
      }
    </script>
  </head>
  <body>
    <main>
      <h1>IsarSpeicher Balkon 2.56 kWh LiFePO4</h1>
      <img src="/uploads/isarspeicher-2560.jpg" />
      <form action="/anfrage" method="post">
        <input type="text" name="plz" />
        <button type="submit"></button>
      </form>
      <a href="/impressum">Impressum</a>
      <a href="/contact">Kontakt</a>
    </main>
  </body>
</html>`,
      },
    ],
    [
      "https://isar-solarspeicher.de/impressum",
      {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
        body: `<!doctype html>
<html lang="de">
  <head><meta charset="utf-8" /><title>Impressum — Isar SolarSpeicher Manufaktur GmbH</title></head>
  <body>
    <main>
      <h1>Impressum</h1>
      <p>Angaben gemäß § 5 DDG: Isar SolarSpeicher Manufaktur GmbH</p>
      <p>Leopoldstraße 84, 80802 München, Deutschland</p>
      <p>Registergericht: Amtsgericht München, HRB 284910</p>
      <p>Geschäftsführer: Dipl.-Ing. Lukas Obermeier</p>
      <p>USt-IdNr.: DE349182736</p>
      <p>Kontakt: info&#64;isar-solarspeicher.de | Datenschutz: datenschutz&#64;isar-solarspeicher.de</p>
    </main>
  </body>
</html>`,
      },
    ],
    [
      "https://isar-solarspeicher.de/contact",
      {
        status: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
        body: `<!doctype html>
<html lang="de">
  <head><meta charset="utf-8" /><title>Kontakt — Isar SolarSpeicher</title></head>
  <body>
    <main>
      <h1>Kontakt</h1>
      <p>Folgen Sie uns auf <a href="https://www.linkedin.com/company/isar-solarspeicher-gmbh">LinkedIn</a>.</p>
    </main>
  </body>
</html>`,
      },
    ],
  ]);

  return async function sampleFetchFn(input) {
    const rawUrl = typeof input === "string" ? input : input?.url || String(input);
    const parsed = new URL(rawUrl);
    const normalizedKey = `${parsed.origin}${parsed.pathname}`;
    const hit = pagesByOriginAndPath.get(normalizedKey);
    if (!hit) {
      return new Response("Not Found", {
        status: 404,
        headers: { "content-type": "text/plain; charset=utf-8" },
      });
    }
    return new Response(hit.body, {
      status: hit.status,
      headers: hit.headers,
    });
  };
}

/**
 * Harvests & classifies a single SMB candidate domain into a schema-ready `gtm_leads` record.
 *
 * @param {string} candidateDomain
 * @param {{
 *   fetchFn?: typeof fetch;
 *   fetchTimeoutMs?: number;
 *   preflightTimeoutMs?: number;
 *   skippedLogPath?: string | false | null;
 *   dryRun?: boolean;
 *   runAudit?: boolean;
 *   resolveMxFn?: (domain: string) => Promise<Array<{ exchange: string; priority?: number }>>;
 *   offlineMockMx?: any;
 *   mxCache?: Map<string, any>;
 *   mxTimeoutMs?: number;
 * }} [options]
 */
export async function harvestSingleSmbDomain(candidateDomain, options = {}) {
  const startedAt = performance.now();
  const dryRun = Boolean(options.dryRun);

  // STEP 1A: Synchronous (<1ms, zero network) Enterprise Denylist + SSRF Guard FIRST!
  const syncDeny = checkEnterpriseDenylistSync(candidateDomain);
  if (syncDeny.blocked) {
    if (syncDeny.reason === "enterprise_denylist") {
      appendSkippedEnterpriseLog(
        {
          domain: syncDeny.hostname,
          reason: syncDeny.reason,
          matchedRule: syncDeny.matchedRule,
          detail: syncDeny.detail,
        },
        options.skippedLogPath
      );
    }
    return {
      skipped: true,
      domain: syncDeny.hostname || String(candidateDomain || "").trim().toLowerCase(),
      reason: syncDeny.reason,
      matchedRule: syncDeny.matchedRule,
      detail: syncDeny.detail,
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    };
  }

  // STEP 1B: Pre-flight `qualifySmbTarget` check (rejects public-company IR `NASDAQ:`/`NYSE:`/etc., >15 hreflang, Demandware/Hybris, existing `/01/` DPP)
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const qualification = await qualifySmbTarget(syncDeny.hostname, {
    fetchFn,
    skippedLogPath: options.skippedLogPath,
    timeoutMs: options.preflightTimeoutMs ?? 5_000,
  });

  if (!qualification.qualified || qualification.skipped) {
    return {
      skipped: true,
      domain: qualification.domain || syncDeny.hostname,
      reason: qualification.reason,
      matchedRule: qualification.matchedRule ?? null,
      detail: qualification.detail,
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    };
  }

  const domain = qualification.domain;
  const baseOrigin = `https://${domain}`;

  // STEP 2: Fetch homepage + all 6 statutory & B2B/contact subpages (10,000ms AbortController timeout)
  const pathsToFetch = ["/", ...ALL_INSPECTION_PATHS];
  const fetchedResults = await Promise.all(
    pathsToFetch.map((subPath) =>
      fetchSubpageWithGuard(baseOrigin, subPath, {
        fetchFn,
        fetchTimeoutMs: options.fetchTimeoutMs ?? DEFAULT_HARVEST_FETCH_TIMEOUT_MS,
      })
    )
  );

  // Check if any subpage redirected to an enterprise-denylisted host or exposed public-company IR/tickers
  for (const res of fetchedResults) {
    if (res.blockedRedirect && res.blockedRedirect.reason === "enterprise_denylist") {
      appendSkippedEnterpriseLog(
        {
          domain,
          reason: "enterprise_denylist_subpage_redirect",
          matchedRule: res.blockedRedirect.matchedRule,
          detail: `Subpage ${res.path} redirected to denylisted enterprise ${res.blockedRedirect.hostname}.`,
        },
        options.skippedLogPath
      );
      return {
        skipped: true,
        domain,
        reason: "enterprise_denylist",
        matchedRule: res.blockedRedirect.matchedRule,
        detail: res.blockedRedirect.detail,
        elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
      };
    }

    if (res.ok && res.html) {
      const tickerMatch = res.html.match(PUBLIC_COMPANY_TICKER_RE);
      if (tickerMatch || INVESTOR_RELATIONS_RE.test(res.html)) {
        const matched = tickerMatch ? tickerMatch[0].trim() : "/investor-relations";
        appendSkippedEnterpriseLog(
          {
            domain,
            reason: "public_company_ir_ticker",
            matchedRule: `ir_or_ticker:${matched}`,
            detail: `Subpage ${res.path} exposed public-company IR/ticker signature (${matched}).`,
          },
          options.skippedLogPath
        );
        return {
          skipped: true,
          domain,
          reason: "public_company_ir_ticker",
          matchedRule: `ir_or_ticker:${matched}`,
          detail: `Rejected public-company IR/ticker signature (${matched}) on ${res.path}.`,
          elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
        };
      }
    }
  }

  const okPages = fetchedResults
    .filter((r) => r.ok && r.html)
    .map((r) => ({
      path: r.path,
      html: r.html,
      emails: extractAndDecodeEmailsFromHtml(r.html),
    }));

  // STEP 3: Jurisdiction & Statutory UWG § 7 Routing Classification
  const jurisdiction = classifyJurisdictionFromPages(okPages);

  // STEP 4: EU-Rep Bypass & Commercial Buyer Email Selection
  const discardedEuRepEmails = new Set();
  const discardedRoleEmails = new Set();
  /** @type {Map<string, { email: string; role: string; rank: number; score: number; sourcePath: string }>} */
  const candidateMap = new Map();

  for (const page of okPages) {
    for (const email of page.emails) {
      if (isBlockedEuRepDomain(email)) {
        discardedEuRepEmails.add(email);
        continue;
      }
      if (isBlockedNonBuyerEmail(email)) {
        discardedRoleEmails.add(email);
        continue;
      }
      if (isPlatformNoiseEmail(email)) {
        continue;
      }

      const scored = computeEmailCandidateScore(email, domain, page.path);
      const existing = candidateMap.get(email);
      if (!existing || scored.score > existing.score) {
        candidateMap.set(email, {
          email,
          role: scored.role,
          rank: scored.rank,
          score: scored.score,
          sourcePath: page.path,
        });
      }
    }
  }

  const rankedCandidates = Array.from(candidateMap.values()).sort(
    (a, b) => b.score - a.score || a.rank - b.rank
  );

  const linkedinUrl = extractLinkedinUrl(okPages);

  // Enforce statutory UWG § 7 cold-email suppression for domestic European `DE_EU` entities
  let selectedEmail = null;
  let selectedRole = null;
  let mxValid = 0;

  if (jurisdiction.entityRegion !== "DE_EU" && rankedCandidates.length > 0) {
    const effectiveOfflineMock =
      options.offlineMockMx !== undefined
        ? options.offlineMockMx
        : dryRun && !options.resolveMxFn
          ? true
          : undefined;

    for (const cand of rankedCandidates) {
      const mxRes = await validateEmailDomainMx(cand.email, {
        timeoutMs: options.mxTimeoutMs ?? 4_000,
        cache: options.mxCache,
        resolveMxFn: options.resolveMxFn,
        offlineMockMx: effectiveOfflineMock,
      });
      if (mxRes.valid) {
        selectedEmail = cand.email;
        selectedRole = cand.role;
        mxValid = 1;
        break;
      }
    }

    // If none passed MX (e.g. DNS offline/unconfigured), retain top candidate with `mx_valid: 0`
    if (!selectedEmail) {
      selectedEmail = rankedCandidates[0].email;
      selectedRole = rankedCandidates[0].role;
      mxValid = 0;
    }
  }

  // Finalize `outreach_channel`
  let outreachChannel = jurisdiction.outreachChannel;
  if (jurisdiction.entityRegion === "DE_EU") {
    outreachChannel = "LINKEDIN_ONLY";
  } else if (jurisdiction.entityRegion === "CN_HK") {
    outreachChannel = "EMAIL_AND_LINKEDIN";
  } else {
    // `OTHER`
    outreachChannel = selectedEmail && mxValid === 1 ? "EMAIL_AND_LINKEDIN" : "LINKEDIN_ONLY";
  }

  // STEP 5: Infer `sub_vertical`, `brand_name`, `flagship_sku`, and optional 3-Cut WCAG/DPP audit snapshot
  const homepageHtml = okPages.find((p) => p.path === "/")?.html || okPages[0]?.html || "";
  const combinedText = okPages.map((p) => stripHtmlToText(p.html)).join("\n");
  const skuPreview = extractPublicBatterySkuPreview(homepageHtml, domain);
  const subVertical = inferSubVertical(combinedText, domain, qualification.verticals);
  const brandName = skuPreview.extractedSku.brand_name || domain;
  const flagshipSku = compactFlagshipSku(skuPreview.extractedSku, domain);

  let wcagCriticalCount = 0;
  let auditSnapshotJson = null;
  let auditLiveVerified = 0;

  if (options.runAudit) {
    const radarReport = await runEuEnergyRadar({
      domain,
      dryRun: true,
      fetchFn,
      skippedLogPath: options.skippedLogPath,
    });
    if (!radarReport.skipped && radarReport.cut1_bfsg_eaa) {
      const allViews = [
        ...(radarReport.cut1_bfsg_eaa.views?.homepage?.violations || []),
        ...(radarReport.cut1_bfsg_eaa.views?.cookieModal?.violations || []),
        ...(radarReport.cut1_bfsg_eaa.views?.productView?.violations || []),
      ];
      const criticalOrSerious = allViews.filter(
        (v) => v.impact === "critical" || v.impact === "serious"
      ).length;
      wcagCriticalCount =
        criticalOrSerious > 0 ? criticalOrSerious : radarReport.cut1_bfsg_eaa.totalViolations || 0;
      auditSnapshotJson = JSON.stringify(radarReport);
      auditLiveVerified = dryRun ? 1 : 0;
    }
  }

  const lead = {
    domain,
    brand_name: brandName,
    legal_entity: jurisdiction.legalEntity,
    entity_region: jurisdiction.entityRegion,
    sub_vertical: subVertical,
    contact_email: selectedEmail,
    email_role: selectedRole,
    linkedin_url: linkedinUrl,
    flagship_sku: flagshipSku,
    wcag_critical_count: wcagCriticalCount,
    mx_valid: mxValid,
    audit_snapshot_json: auditSnapshotJson,
    audit_live_verified: auditLiveVerified,
    outreach_channel: outreachChannel,
    outreach_status: auditSnapshotJson ? "READY" : "NEW",
  };

  return {
    skipped: false,
    lead,
    diagnostics: {
      inspectedPaths: okPages.map((p) => p.path),
      cnHkSignals: jurisdiction.cnHkSignals,
      deEuSignals: jurisdiction.deEuSignals,
      euRepDetected: jurisdiction.euRepDetected,
      discardedEuRepEmails: Array.from(discardedEuRepEmails),
      discardedRoleEmails: Array.from(discardedRoleEmails),
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    },
  };
}

/**
 * Batch harvester entrypoint supporting `--sample`, `--domain`, `--csv`, `--dry-run`, and `--sync`.
 */
export async function harvestSmbContacts(options = {}) {
  const startedAt = performance.now();
  const dryRun = Boolean(options.dryRun);
  const sample = Boolean(options.sample);
  const sync = Boolean(options.sync);

  let domains = [];
  if (Array.isArray(options.domains) && options.domains.length > 0) {
    domains = options.domains;
  } else if (options.domain) {
    domains = [options.domain];
  } else if (options.csvPath) {
    const csvContent = fs.readFileSync(path.resolve(options.csvPath), "utf8");
    domains = parseTargetsCsv(csvContent).map((r) => r.domain);
  } else if (sample) {
    domains = [...SAMPLE_CANDIDATE_DOMAINS];
  } else {
    throw new Error("Provide `domains`, `domain`, `csvPath`, or `sample: true` to harvestSmbContacts.");
  }

  const effectiveFetchFn =
    sample && !options.fetchFn ? createSampleFixtureFetchFn() : options.fetchFn;
  const runAudit = options.runAudit !== undefined ? Boolean(options.runAudit) : sample;

  const leads = [];
  const skipped = [];
  const diagnosticsByDomain = {};
  const concurrency = !dryRun && !sample && !options.fetchFn ? 4 : 1;

  for (let i = 0; i < domains.length; i += concurrency) {
    const batchDomains = domains.slice(i, i + concurrency);
    const batchOutcomes = await Promise.all(
      batchDomains.map(async (rawDomain) => {
        try {
          return await harvestSingleSmbDomain(rawDomain, {
            fetchFn: effectiveFetchFn,
            fetchTimeoutMs: options.fetchTimeoutMs,
            preflightTimeoutMs: options.preflightTimeoutMs,
            skippedLogPath: options.skippedLogPath,
            dryRun,
            runAudit,
            resolveMxFn: options.resolveMxFn,
            offlineMockMx: options.offlineMockMx,
            mxCache: options.mxCache,
            mxTimeoutMs: options.mxTimeoutMs,
          });
        } catch (err) {
          return {
            skipped: true,
            domain: String(rawDomain || ""),
            reason: "harvest_domain_timeout_or_error",
            detail: err instanceof Error ? err.message : String(err),
          };
        }
      })
    );

    for (const outcome of batchOutcomes) {
      if (outcome.skipped) {
        skipped.push(outcome);
      } else {
        leads.push(outcome.lead);
        diagnosticsByDomain[outcome.lead.domain] = outcome.diagnostics;
      }
    }
  }

  let syncResult = {
    attempted: false,
    synced: false,
    skippedReason: dryRun ? "dry_run" : sync ? null : "sync_flag_not_set",
    status: null,
  };

  // Sync harvested leads to `${PROD_BASE_URL}/api/internal/gtm-telemetry` in 10-lead chunks ONLY when `--sync` AND NOT `--dry-run`
  if (sync && !dryRun && leads.length > 0) {
    const prodBaseUrl = String(
      options.prodBaseUrl ||
        process.env.PROD_BASE_URL ||
        process.env.APP_URL ||
        "https://siteready.agiscorecard.com"
    ).replace(/\/+$/, "");
    const gtmAdminToken = String(options.gtmAdminToken || process.env.GTM_ADMIN_TOKEN || "").trim();
    if (!gtmAdminToken) {
      throw new Error("GTM_ADMIN_TOKEN is required when `--sync` is enabled outside `--dry-run`.");
    }

    const syncFetchFn = options.syncFetchFn ?? options.fetchFn ?? globalThis.fetch;
    syncResult.attempted = true;
    const SYNC_CHUNK_SIZE = 10;
    for (let offset = 0; offset < leads.length; offset += SYNC_CHUNK_SIZE) {
      const chunk = leads.slice(offset, offset + SYNC_CHUNK_SIZE);
      const res = await syncFetchFn(`${prodBaseUrl}/api/internal/gtm-telemetry`, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${gtmAdminToken}`,
          "Content-Type": "application/json",
          "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-GtmHarvester/1.0",
        },
        body: JSON.stringify({ leads: chunk }),
        signal: AbortSignal.timeout(30_000),
      });

      syncResult.status = res.status;
      if (!res.ok) {
        const errBody = await res.text().catch(() => "");
        throw new Error(
          `GTM telemetry sync failed with HTTP ${res.status}: ${errBody.slice(0, 240)}`
        );
      }
    }
    syncResult.synced = true;
    syncResult.skippedReason = null;
  }

  const report = {
    mode: "gtm-harvester",
    sample,
    dryRun,
    generatedAt: new Date().toISOString(),
    elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    summary: {
      totalCandidates: domains.length,
      harvestedCount: leads.length,
      skippedCount: skipped.length,
      cnHkCount: leads.filter((l) => l.entity_region === "CN_HK").length,
      deEuCount: leads.filter((l) => l.entity_region === "DE_EU").length,
      otherCount: leads.filter((l) => l.entity_region === "OTHER").length,
    },
    leads,
    skipped,
    diagnostics: diagnosticsByDomain,
    sync: syncResult,
  };

  // Cache `--sample --dry-run` output to `/tmp/siteready-gtm-sample-leads.json` so `compile-outreach-pack.mjs --dry-run` chains seamlessly
  if (sample && dryRun && options.sampleCachePath !== false) {
    const cacheTarget =
      typeof options.sampleCachePath === "string" && options.sampleCachePath.trim().length > 0
        ? path.resolve(options.sampleCachePath)
        : DEFAULT_SAMPLE_CACHE_PATH;
    try {
      fs.mkdirSync(path.dirname(cacheTarget), { recursive: true });
      fs.writeFileSync(cacheTarget, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    } catch {
      // Non-fatal on restricted filesystems
    }
  }

  return report;
}

async function main() {
  const { values } = parseArgs({
    options: {
      sample: { type: "boolean", default: false },
      domain: { type: "string", default: "" },
      csv: { type: "string", default: "" },
      "dry-run": { type: "boolean", default: false },
      "with-audit": { type: "boolean", default: false },
      sync: { type: "boolean", default: false },
      out: { type: "string", default: "" },
      "skipped-log": { type: "string", default: "" },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    process.stdout.write(
      [
        "Usage: node tools/gtm/harvest-smb-contacts.mjs [options]",
        "",
        "Options:",
        "  --sample               Harvest built-in CN_HK + DE_EU SMB fixtures & verify enterprise rejection",
        "  --domain <domain>      Harvest a single candidate SMB domain (Negative ICP enforced first)",
        "  --csv <path>           Harvest a batch of candidate domains from CSV",
        "  --with-audit           Attach 3-Cut WCAG 2.2 AA & EU Battery DPP diagnostic snapshot",
        "  --dry-run              Offline deterministic mode (zero external telemetry writes, cached to /tmp on --sample)",
        "  --sync                 POST harvested gtm_leads to ${PROD_BASE_URL}/api/internal/gtm-telemetry",
        "  --out <file.json>      Write JSON output to file (also prints JSON to stdout unless --out is set)",
        "  --skipped-log <path>   Custom output path for skipped-enterprise.log",
        "  -h, --help             Show this help message",
        "",
      ].join("\n")
    );
    return;
  }

  const report = await harvestSmbContacts({
    sample: Boolean(values.sample),
    domain: values.domain || undefined,
    csvPath: values.csv || undefined,
    dryRun: Boolean(values["dry-run"]),
    runAudit: values["with-audit"] ? true : undefined,
    sync: Boolean(values.sync),
    skippedLogPath: values["skipped-log"] || undefined,
  });

  const serialized = `${JSON.stringify(report, null, 2)}\n`;
  if (values.out) {
    const outPath = path.resolve(values.out);
    fs.mkdirSync(path.dirname(outPath), { recursive: true });
    fs.writeFileSync(outPath, serialized, "utf8");
  }
  process.stdout.write(serialized);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    process.stderr.write(`GTM SMB Harvester error: ${err?.message || err}\n`);
    process.exit(1);
  });
}
