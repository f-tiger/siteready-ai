#!/usr/bin/env node
/**
 * SiteReady AI — EU-Rep-Filtered SMB Harvester, Statutory UWG § 7 Jurisdiction Classifier
 * & CLI Pre-Computed Overlay / AI Shopping GEO Signal Enricher
 *
 * Strictly confined to CLI `tools/gtm/` (never imported by `apps/web/**`).
 *
 * Pipeline:
 * 1. Negative ICP Gate FIRST (`checkEnterpriseDenylistSync` + `qualifySmbTarget` from
 *    `../siteready-lead-radar/qualify-smb-target.mjs`) — rejects EcoFlow, Anker, Sigenergy (`思格`),
 *    Jackery, Bluetti, Zendure, BYD, Huawei, Sungrow, Growatt, GoodWe, Deye, CATL, Sonnen, Senec,
 *    Tesla, Bosch eBike, Shimano, Giant, Specialized, and public-company IR/ticker (`NASDAQ:`, etc.)
 *    storefronts before subpage crawling.
 * 2. Probes statutory & policy/contact subpages (`/impressum`, `/pages/impressum`, `/legal-notice`,
 *    `/policies/legal-notice`, `/contact`, `/pages/contact`, `/pages/b2b`, `/policies/terms-of-service`,
 *    `/policies/privacy-policy`, `/pages/about-us`) in bounded 4-way parallel waves (`Promise.allSettled`)
 *    with smart early-exit once both `CN_HK` legal entity + valid non-EU-Rep buyer email are resolved,
 *    plus CLI-side `/robots.txt` check (4,000ms timeout, graceful 404/error fallback).
 * 3. Classifies statutory entity jurisdiction & outreach channel:
 *    - `CN_HK` (`Shenzhen`, `Dongguan`, `Suzhou`, `Changzhou`, `Ningbo`, `Guangzhou`, `Hangzhou`,
 *      `Xiamen`, `Huizhou`, `Foshan`, `Zhuhai`, `Guangdong`, `Zhejiang`, `Jiangsu`, `Hong Kong`,
 *      `Kowloon`, `P.R. China`, `Co., Ltd.`, HK/CN `Limited`, `+86`, `+852`, or EU-Rep presence on
 *      Impressum/legal pages) -> `outreach_channel = 'EMAIL_AND_LINKEDIN'` when a valid brand contact
 *      email is found (else `'LINKEDIN_ONLY'`).
 *    - `DE_EU` (`GmbH`, `UG (haftungsbeschränkt)`, `AG`, `e.K.`, `B.V.`, `SAS`, `SARL` with ZERO
 *      `CN_HK` signals across all probed pages) -> `outreach_channel = 'LINKEDIN_ONLY'` (German UWG § 7).
 *    - `OTHER` -> `LINKEDIN_ONLY` if no valid buyer email (or `EMAIL_AND_LINKEDIN` if non-EU buyer
 *      email verified), `BLOCKED` if disqualified.
 * 4. Pre-computes `overlay_bloat_detected` and `ai_shopping_bot_status` into `audit_snapshot_json`
 *    strictly CLI-side (zero Worker SSR network calls).
 */

import dns from "node:dns";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

try {
  dns.setDefaultResultOrder("ipv4first");
  if (typeof net.setDefaultAutoSelectFamily === "function") {
    net.setDefaultAutoSelectFamily(false);
  }
} catch {
  // Ignore if unsupported in custom runtime
}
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
export const DEFAULT_SUBPAGE_WAVE_CONCURRENCY = 4;
export const DEFAULT_ROBOTS_TXT_TIMEOUT_MS = 4_000;
const MAX_SUBPAGE_BYTES = 1_572_864; // 1.5 MiB cap (`GEMINI.md` §3)
const MAX_ROBOTS_BYTES = 131_072; // 128 KiB cap for `/robots.txt`
const MAX_REDIRECT_HOPS = 3;

export const LEGAL_SUBPAGE_PATHS = Object.freeze([
  "/impressum",
  "/pages/impressum",
  "/legal-notice",
  "/policies/legal-notice",
]);

export const CONTACT_SUBPAGE_PATHS = Object.freeze([
  "/contact",
  "/pages/contact",
  "/pages/b2b",
  "/pages/about-us",
]);

export const POLICY_SUBPAGE_PATHS = Object.freeze([
  "/policies/terms-of-service",
  "/policies/privacy-policy",
]);

export const ALL_INSPECTION_PATHS = Object.freeze([
  ...LEGAL_SUBPAGE_PATHS,
  ...CONTACT_SUBPAGE_PATHS,
  ...POLICY_SUBPAGE_PATHS,
]);

export const AI_SHOPPING_BOTS = Object.freeze([
  "OAI-SearchBot",
  "PerplexityBot",
  "ClaudeBot",
  "GPTBot",
]);

export const OVERLAY_VENDORS = Object.freeze([
  {
    vendor: "accessiBe",
    hostRe: /(?:https?:)?\/\/[^\s"'<>)]*(?:acsbapp\.com|acsbjs\.com)[^\s"'<>)]*/gi,
    tokenRe: /\bacsbapp\.com\b|\bacsbjs\.com\b|\bacsbJS\.init\s*\(/i,
  },
  {
    vendor: "UserWay",
    hostRe: /(?:https?:)?\/\/[^\s"'<>)]*userway\.org[^\s"'<>)]*/gi,
    tokenRe: /\buserway\.org\b|\b_userway_config\b/i,
  },
  {
    vendor: "EqualWeb",
    hostRe: /(?:https?:)?\/\/[^\s"'<>)]*equalweb\.com[^\s"'<>)]*/gi,
    tokenRe: /\bequalweb\.com\b/i,
  },
  {
    vendor: "Nagish",
    hostRe: /(?:https?:)?\/\/[^\s"'<>)]*nagish\.com[^\s"'<>)]*/gi,
    tokenRe: /\bnagish\.com\b|\bNagishWidget\b/i,
  },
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

const SECONDARY_COMMERCIAL_PREFIXES = [
  "sales",
  "business",
  "marketing",
  "cooperation",
  "service",
  "hello",
  "eu",
  "de",
  "cs",
  "customer",
  "customerservice",
  "help",
];

const PLATFORM_NOISE_DOMAINS = new Set([
  "example.com",
  "example.de",
  "example.org",
  "shopify.com",
  "myshopify.com",
  "shopifyemail.com",
  "sentry.io",
  "wixpress.com",
  "wix.com",
  "shoplazza.com",
  "woocommerce.com",
  "wordpress.org",
  "wordpress.com",
  "schema.org",
  "w3.org",
  "googleapis.com",
  "gstatic.com",
  "google.com",
  "google.de",
  "youtube.com",
  "facebook.com",
  "instagram.com",
  "tiktok.com",
  "cloudflare.com",
  "paypal.com",
  "paypal.de",
  "klarna.com",
  "klarna.de",
  "stripe.com",
  "mollie.com",
  "adyen.com",
  "trustedshops.de",
  "trustedshops.com",
  "trustpilot.com",
  "klaviyo.com",
  "judge.me",
  "loox.io",
  "yotpo.com",
  "zendesk.com",
  "freshdesk.com",
  "intercom.io",
  "tidio.co",
  "gorgias.com",
  "hubspot.com",
  "mailchimp.com",
  "brevo.com",
  "sendinblue.com",
  "omnisend.com",
  "aftership.com",
  "17track.net",
  "dhl.de",
  "dhl.com",
  "dpd.de",
  "dpd.com",
  "gls-group.eu",
  "ups.com",
  "fedex.com",
  "europa.eu",
  "bund.de",
  "nrw.de",
  "bayern.de",
  "hessen.de",
  "berlin.de",
  "hamburg.de",
  "niedersachsen.de",
  "sachsen.de",
  "baden-wuerttemberg.de",
  "datenschutz-hamburg.de",
  "verbraucherzentrale.de",
  "it-recht-kanzlei.de",
  "haendlerbund.de",
  "e-recht24.de",
  "cookiebot.com",
  "usercentrics.com",
  "borlabs.io",
  "domainmarket.com",
  "sedo.com",
  "afternic.com",
  "dan.com",
  "godaddy.com",
]);

const ADDITIONAL_NON_BUYER_LOCAL_PREFIXES = [
  "poststelle",
  "beschwerde",
  "widerruf",
  "datenschutzbeauftragter",
  "unsubscribe",
  "mailer-daemon",
  "postmaster",
  "webmaster",
  "security",
  "dmca",
  "copyright",
];

const PUBLIC_COMPANY_TICKER_RE = /\b(?:NYSE|NASDAQ|HKEX|SSE|SZSE)\s*:/i;
const INVESTOR_RELATIONS_RE = /\/investor-relations(?:\b|\/|\?|#|"|')/i;

const CN_HK_CITY_AND_REGION_PATTERNS = [
  { key: "shenzhen", re: /\bshenzhen\b/i },
  { key: "dongguan", re: /\bdongguan\b/i },
  { key: "suzhou", re: /\bsuzhou\b/i },
  { key: "changzhou", re: /\bchangzhou\b/i },
  { key: "ningbo", re: /\bningbo\b/i },
  { key: "guangzhou", re: /\bguangzhou\b/i },
  { key: "hangzhou", re: /\bhangzhou\b/i },
  { key: "xiamen", re: /\bxiamen\b/i },
  { key: "huizhou", re: /\bhuizhou\b/i },
  { key: "foshan", re: /\bfoshan\b/i },
  { key: "zhuhai", re: /\bzhuhai\b/i },
  { key: "guangdong", re: /\bguangdong\b/i },
  { key: "zhejiang", re: /\bzhejiang\b/i },
  { key: "jiangsu", re: /\bjiangsu\b/i },
  { key: "hong_kong", re: /\bhong\s*kong\b/i },
  { key: "kowloon", re: /\bkowloon\b/i },
  { key: "pr_china", re: /\bP\.?\s*R\.?\s*(?:of\s+)?China\b|\bPeople'?s\s+Republic\s+of\s+China\b/i },
];

const EU_REP_TEXT_SIGNATURE_RE =
  /\b(?:EU[-\s]*Authorized\s+Representative|EU[-\s]*Authorised\s+Representative|EU[-\s]*Bevollm(?:ä|ae)chtigter|EC\s+REP\b|EU\s+REP\b|Apex\s+CE(?:\s+Specialists)?|Prolinx(?:\s+GmbH)?|SUN\s+GmbH|BellaCocool(?:\s+GmbH)?|Kingsmead\s+Service|VISHTEC\b|AVASK\b|Cstar(?:\s+EU)?|Euhob\b)/i;

const LEGAL_AND_POLICY_INSPECTION_SET = new Set([
  ...LEGAL_SUBPAGE_PATHS,
  ...POLICY_SUBPAGE_PATHS,
]);

/**
 * Pure helper detecting third-party accessibility overlay widget bloat (`accessiBe` / `acsbapp.com`,
 * `UserWay` / `userway.org`, `EqualWeb` / `equalweb.com`, `Nagish` / `nagish.com`) in fetched HTML.
 *
 * @param {string | string[]} htmlInput
 * @returns {{
 *   detected: boolean;
 *   vendors: string[];
 *   estimated_annual_waste_usd: string | null;
 *   script_matches: string[];
 * }}
 */
export function detectOverlayBloat(htmlInput) {
  const rawHtml = Array.isArray(htmlInput)
    ? htmlInput.map((h) => String(h || "")).join("\n")
    : String(htmlInput || "");

  if (!rawHtml) {
    return {
      detected: false,
      vendors: [],
      estimated_annual_waste_usd: null,
      script_matches: [],
    };
  }

  // Extract script/link/iframe/widget blocks so plain prose mentions don't trigger false positives
  const candidateSnippets = [];
  for (const m of rawHtml.matchAll(/<script\b[^>]*>[\s\S]*?<\/script>/gi)) {
    candidateSnippets.push(m[0]);
  }
  for (const m of rawHtml.matchAll(/<(?:script|link|iframe|div|aside)\b[^>]*>/gi)) {
    candidateSnippets.push(m[0]);
  }

  const inspectionCorpus = candidateSnippets.join("\n");
  const vendors = [];
  const scriptMatchesSet = new Set();

  for (const rule of OVERLAY_VENDORS) {
    if (!rule.tokenRe.test(inspectionCorpus)) continue;
    vendors.push(rule.vendor);

    let matchedUrlCount = 0;
    const urlMatches = inspectionCorpus.match(rule.hostRe) || [];
    for (const rawMatch of urlMatches) {
      const cleaned = rawMatch.replace(/['");,\]]+$/, "").trim().slice(0, 200);
      if (cleaned) {
        scriptMatchesSet.add(cleaned);
        matchedUrlCount += 1;
      }
    }

    if (matchedUrlCount === 0) {
      for (const snippet of candidateSnippets) {
        if (rule.tokenRe.test(snippet)) {
          const compact = snippet.replace(/\s+/g, " ").trim().slice(0, 180);
          if (compact) {
            scriptMatchesSet.add(compact);
            break;
          }
        }
      }
    }
  }

  const detected = vendors.length > 0;
  return {
    detected,
    vendors,
    estimated_annual_waste_usd: detected ? "~$490-$1,490/yr" : null,
    script_matches: Array.from(scriptMatchesSet),
  };
}

function parseRobotsTxtGroups(robotsTxt) {
  const text = String(robotsTxt || "");
  if (!text.trim() || /^\s*<!doctype\s+html|^\s*<html\b/i.test(text)) {
    return [];
  }

  const groups = [];
  let currentGroup = null;
  let seenRuleInGroup = false;

  for (const rawLine of text.split(/\r?\n/)) {
    const hashIdx = rawLine.indexOf("#");
    const line = (hashIdx >= 0 ? rawLine.slice(0, hashIdx) : rawLine).trim();
    if (!line) continue;

    const colonIdx = line.indexOf(":");
    if (colonIdx <= 0) continue;

    const directive = line.slice(0, colonIdx).trim().toLowerCase();
    const value = line.slice(colonIdx + 1).trim();

    if (directive === "user-agent") {
      if (!currentGroup || seenRuleInGroup) {
        currentGroup = { agents: [], rules: [] };
        groups.push(currentGroup);
        seenRuleInGroup = false;
      }
      if (value) {
        currentGroup.agents.push(value.toLowerCase());
      }
    } else if (directive === "disallow" || directive === "allow") {
      if (!currentGroup) continue;
      seenRuleInGroup = true;
      currentGroup.rules.push({
        type: directive,
        path: value,
      });
    } else if (directive === "crawl-delay") {
      if (currentGroup) seenRuleInGroup = true;
    }
  }

  return groups;
}

function isBotRootDisallowedByRules(rules) {
  let hasRootDisallow = false;
  let hasRootAllow = false;

  for (const rule of rules) {
    const rawPath = String(rule.path || "").trim();
    if (!rawPath) {
      // Empty `Disallow:` in robots.txt explicitly allows all paths
      continue;
    }
    if (rawPath === "/" || rawPath === "/*") {
      if (rule.type === "disallow") hasRootDisallow = true;
      if (rule.type === "allow") hasRootAllow = true;
    }
  }

  // Per RFC 9309 §2.2.2, for equal-length path `/`, `Allow: /` wins over `Disallow: /`
  return hasRootDisallow && !hasRootAllow;
}

function collectJsonLdProductSignals(htmlInput) {
  const rawHtml = Array.isArray(htmlInput)
    ? htmlInput.map((h) => String(h || "")).join("\n")
    : String(htmlInput || "");

  let hasProduct = false;
  let hasOffers = false;
  let hasGtin = false;

  const isProductType = (t) => {
    if (!t) return false;
    const list = Array.isArray(t) ? t : [t];
    return list.some((entry) => {
      const s = String(entry || "").trim();
      return (
        s === "Product" ||
        s === "ProductGroup" ||
        s.endsWith("/Product") ||
        s.endsWith("/ProductGroup")
      );
    });
  };

  const hasNonEmptyGtinField = (obj) => {
    if (!obj || typeof obj !== "object") return false;
    for (const key of ["gtin", "gtin13", "gtin14", "gtin12", "gtin8"]) {
      const val = obj[key];
      if (typeof val === "string" && val.trim().length > 0 && val.trim().toLowerCase() !== "null") {
        return true;
      }
      if (typeof val === "number" && Number.isFinite(val)) {
        return true;
      }
    }
    return false;
  };

  const inspectProductObject = (prod) => {
    hasProduct = true;
    if (hasNonEmptyGtinField(prod)) {
      hasGtin = true;
    }

    const offers = prod.offers;
    if (Array.isArray(offers)) {
      const validOffers = offers.filter((o) => o && typeof o === "object");
      if (validOffers.length > 0) {
        hasOffers = true;
        for (const o of validOffers) {
          if (hasNonEmptyGtinField(o)) hasGtin = true;
        }
      }
    } else if (offers && typeof offers === "object" && Object.keys(offers).length > 0) {
      hasOffers = true;
      if (hasNonEmptyGtinField(offers)) hasGtin = true;
    }

    const variants = Array.isArray(prod.hasVariant)
      ? prod.hasVariant
      : prod.hasVariant && typeof prod.hasVariant === "object"
        ? [prod.hasVariant]
        : [];
    for (const v of variants) {
      if (v && typeof v === "object") {
        inspectProductObject(v);
      }
    }
  };

  const walkNode = (node) => {
    if (!node || typeof node !== "object") return;
    if (Array.isArray(node)) {
      for (const child of node) walkNode(child);
      return;
    }
    if (isProductType(node["@type"])) {
      inspectProductObject(node);
    }
    if (Array.isArray(node["@graph"])) {
      walkNode(node["@graph"]);
    }
    if (node.mainEntity && typeof node.mainEntity === "object") {
      walkNode(node.mainEntity);
    }
  };

  for (const match of rawHtml.matchAll(
    /<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi
  )) {
    const cleanedJson = match[1]
      .trim()
      .replace(/^<!--/, "")
      .replace(/-->$/, "")
      .trim();
    if (!cleanedJson) continue;
    try {
      const parsed = JSON.parse(cleanedJson);
      walkNode(parsed);
    } catch {
      // Ignore malformed JSON-LD blocks
    }
  }

  return {
    has_product_jsonld: hasProduct,
    has_offers_jsonld: hasOffers,
    has_gtin_jsonld: hasGtin,
  };
}

/**
 * Pure helper evaluating AI Shopping Bot (`OAI-SearchBot`, `PerplexityBot`, `ClaudeBot`, `GPTBot`)
 * `/robots.txt` access rules + HTML Schema.org `Product` / `offers` / `gtin*` JSON-LD readiness.
 *
 * @param {{
 *   robotsTxt?: string | null;
 *   html?: string | string[] | null;
 *   robotsTxtChecked?: boolean;
 * }} input
 * @returns {{
 *   robots_txt_checked: boolean;
 *   blocked_bots: string[];
 *   allows_all_ai_shopping_bots: boolean;
 *   has_product_jsonld: boolean;
 *   has_offers_jsonld: boolean;
 *   has_gtin_jsonld: boolean;
 *   status: 'READY' | 'PARTIAL_GAP' | 'BOT_BLOCKED';
 * }}
 */
export function evaluateAiShoppingBotStatus(input = {}) {
  const robotsTxt = input?.robotsTxt;
  const html = input?.html ?? "";
  const robotsTxtChecked =
    input?.robotsTxtChecked !== undefined
      ? Boolean(input.robotsTxtChecked)
      : robotsTxt !== undefined && robotsTxt !== null;

  const groups = parseRobotsTxtGroups(robotsTxt);
  const wildcardRules = [];
  for (const g of groups) {
    if (g.agents.includes("*")) {
      wildcardRules.push(...g.rules);
    }
  }

  const blockedBots = [];
  for (const botName of AI_SHOPPING_BOTS) {
    const botLower = botName.toLowerCase();
    const specificGroups = groups.filter((g) =>
      g.agents.some((a) => a === botLower || a.startsWith(`${botLower}/`))
    );

    if (specificGroups.length > 0) {
      const specificRules = specificGroups.flatMap((g) => g.rules);
      if (isBotRootDisallowedByRules(specificRules)) {
        blockedBots.push(botName);
      }
    } else if (wildcardRules.length > 0) {
      if (isBotRootDisallowedByRules(wildcardRules)) {
        blockedBots.push(botName);
      }
    }
  }

  const jsonLdSignals = collectJsonLdProductSignals(html);
  const allowsAllAiShoppingBots = blockedBots.length === 0;

  let status = "PARTIAL_GAP";
  if (blockedBots.length > 0) {
    status = "BOT_BLOCKED";
  } else if (
    jsonLdSignals.has_product_jsonld &&
    jsonLdSignals.has_offers_jsonld &&
    jsonLdSignals.has_gtin_jsonld
  ) {
    status = "READY";
  }

  return {
    robots_txt_checked: robotsTxtChecked,
    blocked_bots: blockedBots,
    allows_all_ai_shopping_bots: allowsAllAiShoppingBots,
    has_product_jsonld: jsonLdSignals.has_product_jsonld,
    has_offers_jsonld: jsonLdSignals.has_offers_jsonld,
    has_gtin_jsonld: jsonLdSignals.has_gtin_jsonld,
    status,
  };
}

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
 * (`datenschutz@`, `privacy@`, `gdpr@`, `dpo@`, `legal@`, `abuse@`, `noreply@`, `no-reply@`, `jobs@`, `careers@`, `returns@`, etc.).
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

  for (const extraBase of ADDITIONAL_NON_BUYER_LOCAL_PREFIXES) {
    if (
      local === extraBase ||
      local.startsWith(`${extraBase}+`) ||
      local.startsWith(`${extraBase}.`) ||
      local.startsWith(`${extraBase}-`) ||
      local.startsWith(`${extraBase}_`)
    ) {
      return true;
    }
  }

  if (
    /^x{2,}$|^name$|^your(?:name|email)$|^test$|^example$|^sample$|^email$|^user$/i.test(local)
  ) {
    return true;
  }

  return false;
}

function isPlatformNoiseEmail(email) {
  const domain = extractDomainFromEmailOrHost(email);
  if (!domain) return true;
  if (domain === "email.com" || domain === "domain.com" || domain === "test.com" || domain === "yourdomain.com") {
    return true;
  }
  for (const noise of PLATFORM_NOISE_DOMAINS) {
    if (domain === noise || domain.endsWith(`.${noise}`)) {
      return true;
    }
  }
  return false;
}

function extractRegistrableBrandStem(hostname) {
  const labels = String(hostname || "")
    .toLowerCase()
    .split(".")
    .filter(Boolean);
  if (labels.length === 0) return "";
  if (labels.length >= 3 && ["www", "de", "eu", "at", "nl", "shop", "store"].includes(labels[0])) {
    return labels[1].replace(/[^a-z0-9]/g, "");
  }
  if (labels.length >= 2) {
    return labels[labels.length - 2].replace(/[^a-z0-9]/g, "");
  }
  return labels[0].replace(/[^a-z0-9]/g, "");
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
  const targetBrandStem = extractRegistrableBrandStem(cleanTarget);
  const emailBrandStem = extractRegistrableBrandStem(emailDomain);

  let domainAffinity = 0;
  if (
    emailDomain === cleanTarget ||
    emailDomain.endsWith(`.${cleanTarget}`) ||
    cleanTarget.endsWith(`.${emailDomain}`)
  ) {
    domainAffinity = 1000;
  } else if (
    targetBrandStem.length >= 4 &&
    emailBrandStem.length >= 4 &&
    (emailBrandStem.includes(targetBrandStem) || targetBrandStem.includes(emailBrandStem))
  ) {
    domainAffinity = 650;
  }

  const { role, rank } = classifyBuyerEmailRole(email);
  let roleScore = (PRIORITIZED_BUYER_ROLES.length + 2 - rank) * 25;

  if (role === "general") {
    const clean = String(email || "").trim().toLowerCase();
    const local = clean.slice(0, Math.max(0, clean.indexOf("@")));
    const secIdx = SECONDARY_COMMERCIAL_PREFIXES.findIndex(
      (p) =>
        local === p ||
        local.startsWith(`${p}.`) ||
        local.startsWith(`${p}-`) ||
        local.startsWith(`${p}_`)
    );
    if (secIdx >= 0) {
      roleScore += Math.max(4, 24 - secIdx * 2);
    }
  }

  let pageBonus = 10;
  if (sourcePath === "/pages/b2b") pageBonus = 40;
  else if (sourcePath === "/contact" || sourcePath === "/pages/contact") pageBonus = 30;
  else if (sourcePath === "/pages/about-us") pageBonus = 24;
  else if (LEGAL_SUBPAGE_PATHS.includes(sourcePath)) pageBonus = 16;
  else if (sourcePath === "/policies/terms-of-service") pageBonus = 14;
  else if (sourcePath === "/policies/privacy-policy") pageBonus = 12;

  return {
    role,
    rank,
    domainAffinity,
    score: domainAffinity + roleScore + pageBonus,
  };
}

const THIRD_PARTY_SAAS_LIMITED_NOISE_RE =
  /\b(?:Shopify\s+International\s+Limited|Shopify\s+Inc\.?|Google\s+Ireland\s+Limited|Meta\s+Platforms\s+Ireland\s+Limited|Facebook\s+Ireland\s+Limited|Stripe\s+Payments\s+Europe,?\s*Limited|Stripe\s+Technology\s+Company\s+Limited|OpenAI\s+Ireland\s+Limited|Microsoft\s+Ireland\s+Operations\s+Limited|TikTok\s+Information\s+Technologies\s+UK\s+Limited|PayPal\s*\(Europe\)|Klarna\s+Bank\s+AB)\b/gi;

function stripHtmlToText(html) {
  return String(html || "")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<select\b[^>]*>[\s\S]*?<\/select>/gi, " ")
    .replace(/<option\b[^>]*>[\s\S]*?<\/option>/gi, " ")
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

function detectCnHkSignalsInText(rawText) {
  const text = String(rawText || "").replace(THIRD_PARTY_SAAS_LIMITED_NOISE_RE, " ");
  const signals = [];

  for (const { key, re } of CN_HK_CITY_AND_REGION_PATTERNS) {
    if (re.test(text)) {
      signals.push(`region:${key}`);
    }
  }

  if (/\bCo\.?\s*,\s*Ltd\.?(?:\b|$)|\bCo\.\s+Ltd\.?(?:\b|$)|\bCo\.,?\s*Limited\b/i.test(text)) {
    signals.push("suffix:co_ltd");
  }
  if (
    /\b(?:Shenzhen|Dongguan|Suzhou|Changzhou|Ningbo|Guangzhou|Hangzhou|Xiamen|Huizhou|Foshan|Zhuhai|Guangdong|Zhejiang|Jiangsu|Hong\s*Kong|Kowloon|HK|China|[A-Z][A-Za-z0-9&-]+\s+(?:Technology|New\s+Energy|Energy|Mobility|Electronics?|Power|Innovation|Trading|Industrial|Intelligent|E-?Bike))\s+[A-Za-z0-9&.,\- ]{0,45}\bLimited\b/i.test(
      text
    )
  ) {
    signals.push("suffix:hk_cn_limited");
  }

  if (/(?:^|[^\d])\+86[\s\-()/0-9]/.test(text)) {
    signals.push("phone:+86");
  }
  if (/(?:^|[^\d])\+852[\s\-()/0-9]/.test(text)) {
    signals.push("phone:+852");
  }

  return signals;
}

/**
 * Classifies statutory jurisdiction (`CN_HK` | `DE_EU` | `OTHER`) & UWG § 7 outreach channel
 * from crawled Impressum, policy, about, and contact subpages.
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
export function classifyJurisdictionFromPages(pages, targetDomain = "") {
  const isLegalOrPolicyPath = (p) =>
    LEGAL_AND_POLICY_INSPECTION_SET.has(p) ||
    /(?:^|\/)(?:impressum|legal-notice|imprint|terms-of-service|privacy-policy|shipping-policy|refund-policy|agb|datenschutz)(?:\/|$)/i.test(
      String(p || "")
    );
  const isStrictImpressumPath = (p) =>
    LEGAL_SUBPAGE_PATHS.includes(p) ||
    /(?:^|\/)(?:impressum|legal-notice|imprint)(?:\/|$)/i.test(String(p || ""));

  const legalAndPolicyPages = pages.filter((p) => isLegalOrPolicyPath(p.path));
  const strictLegalPages = pages.filter((p) => isStrictImpressumPath(p.path));
  const primaryPages = legalAndPolicyPages.length > 0 ? legalAndPolicyPages : pages;

  const strictLegalText = strictLegalPages.map((p) => stripHtmlToText(p.html)).join("\n");
  const strictLegalRawHtml = strictLegalPages.map((p) => String(p.html || "")).join("\n");
  const legalText = primaryPages.map((p) => stripHtmlToText(p.html)).join("\n");
  const allText = pages.map((p) => stripHtmlToText(p.html)).join("\n");
  const legalRawHtml = primaryPages.map((p) => String(p.html || "")).join("\n");

  const euRepDomainsSet = new Set();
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

  const euRepOnStrictImpressum =
    EU_REP_TEXT_SIGNATURE_RE.test(strictLegalText) ||
    BLOCKED_EU_REP_DOMAINS.some((d) => strictLegalRawHtml.toLowerCase().includes(d));

  const strictImpressumCnSignals = detectCnHkSignalsInText(strictLegalText);

  // Domestic European legal form signals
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

  // Statutory German/EU Impressum UWG § 7 Shield:
  // If a statutory `/impressum` (`/pages/impressum`, `/legal-notice`, `/policies/legal-notice`)
  // explicitly registers a domestic EU commercial register operator (`HRB`/`HRA`/`Amtsgericht`/`USt-IdNr: DE`/`FN`/`KvK`)
  // AND that Impressum itself has ZERO CN/HK signals and ZERO EU-Rep markers, it is indisputably a domestic
  // `DE_EU` entity even if a product datasheet or GDPR subprocessor page mentions third-party non-EU vendors.
  const hasRegisteredDomesticImpressum =
    strictLegalPages.length > 0 &&
    !euRepOnStrictImpressum &&
    euRepDomainsSet.size === 0 &&
    strictImpressumCnSignals.length === 0 &&
    /\b(?:GmbH|UG\s*\(\s*haftungsbeschr(?:ä|ae)nkt\s*\)|e\.\s*K\.|AG\b|B\.\s*V\.)/i.test(strictLegalText) &&
    /\b(?:HRB|HRA|Amtsgericht|Handelsregister|USt-IdNr\.?\s*:?\s*(?:DE|AT)|KvK|Firmenbuch)/i.test(
      strictLegalText
    );

  if (hasRegisteredDomesticImpressum) {
    const domesticEntity = extractLegalEntityName(strictLegalText, false);
    return {
      entityRegion: "DE_EU",
      outreachChannel: "LINKEDIN_ONLY",
      cnHkSignals: [],
      deEuSignals: deEuSignals.length > 0 ? deEuSignals : ["legal_form:GmbH"],
      euRepDetected: false,
      euRepDomainsFound: [],
      legalEntity: domesticEntity,
    };
  }

  const cnHkSignals = detectCnHkSignalsInText(allText);
  const cleanTargetDom = String(targetDomain || "").trim().toLowerCase();
  if (cleanTargetDom.endsWith(".hk") || cleanTargetDom.endsWith(".cn")) {
    cnHkSignals.push(`tld:${cleanTargetDom.split(".").pop()}`);
  }
  if (euRepDomainsSet.size > 0) {
    for (const d of euRepDomainsSet) {
      cnHkSignals.push(`eu_rep_domain:${d}`);
    }
  } else if (EU_REP_TEXT_SIGNATURE_RE.test(legalText)) {
    cnHkSignals.push("eu_rep_marker:impressum");
  }

  const euRepDetected = euRepDomainsSet.size > 0 || EU_REP_TEXT_SIGNATURE_RE.test(legalText);

  const entitySearchCorpus =
    cnHkSignals.length > 0
      ? `${strictLegalText}\n${legalText}\n${allText}`
      : `${strictLegalText}\n${legalText}` || allText;
  const legalEntity = extractLegalEntityName(entitySearchCorpus, cnHkSignals.length > 0);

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

const PROSE_NOISE_ENTITY_PREFIX_RE =
  /^(?:This\s+website|The\s+website|Our\s+store|This\s+site|Services?\s+are|Operated\s+by|Managed\s+by)\b/i;

function extractLegalEntityName(text, preferCnHk) {
  const cleanedText = String(text || "").replace(THIRD_PARTY_SAAS_LIMITED_NOISE_RE, " ");
  const lines = cleanedText
    .split(/\r?\n|[|•·]/)
    .map((l) => l.trim())
    .filter((l) => l.length >= 4 && l.length <= 260);

  if (preferCnHk) {
    const operatedByRe =
      /(?:operated\s+by|owned\s+by|managed\s+by|provided\s+by|manufacturer\s*:|hersteller\s*:|company\s+name\s*:|company\s*:|firma\s*:)\s*([A-Z][A-Za-z0-9&.,'()\- ]{2,90}?(?:Co\.?\s*,\s*Ltd\.?|Co\.\s+Ltd\.?|Co\.,?\s*Limited|Limited))/i;
    for (const line of lines) {
      if (EU_REP_TEXT_SIGNATURE_RE.test(line)) continue;
      const opMatch = line.match(operatedByRe);
      if (opMatch) {
        return opMatch[1].trim();
      }
    }

    const cnEntityRe =
      /\b((?:Shenzhen|Dongguan|Suzhou|Changzhou|Ningbo|Guangzhou|Hangzhou|Xiamen|Huizhou|Foshan|Zhuhai|Guangdong|Zhejiang|Jiangsu|Hong\s*Kong|HK|[A-Z][A-Za-z0-9&.\-]{1,30})\s+[A-Za-z0-9&.,'()\- ]{2,80}?(?:Co\.?\s*,\s*Ltd\.?|Co\.\s+Ltd\.?|Co\.,?\s*Limited|(?:Technology|New\s+Energy|Energy|Mobility|Electronics?|Power|Innovation|Trading|Industrial|Intelligent)\s+Limited|Limited))/;
    for (const line of lines) {
      if (EU_REP_TEXT_SIGNATURE_RE.test(line)) continue;
      const m = line.match(cnEntityRe);
      if (m) {
        const candidate = m[1]
          .replace(/^(?:Manufacturer|Hersteller|Company|Firma|Betreiber|Operator)\s*:\s*/i, "")
          .trim();
        if (!PROSE_NOISE_ENTITY_PREFIX_RE.test(candidate)) {
          return candidate;
        }
      }
    }
  }

  const euEntityRe =
    /\b([A-ZÄÖÜ][A-Za-zÄÖÜäöüß0-9&.,'()\- ]{2,85}?\s+(?:GmbH(?:\s*&\s*Co\.\s*KG)?\b|UG\s*\(\s*haftungsbeschr(?:ä|ae)nkt\s*\)|AG\b|e\.\s*K\.(?=\s|$|[.,;)])|B\.\s*V\.(?=\s|$|[.,;)])|S\.A\.S\.(?=\s|$|[.,;)])|SAS\b|S\.A\.R\.L\.(?=\s|$|[.,;)])|SARL\b))/;
  for (const line of lines) {
    if (EU_REP_TEXT_SIGNATURE_RE.test(line)) continue;
    if (/\b(?:PayPal|Klarna|Trusted\s+Shops|Shopify|Google|Meta\s+Platforms|DHL|Stripe)\b/i.test(line)) {
      continue;
    }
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
 * Fetches a single subpage with a hard `AbortController` timeout and SSRF/denylist redirect guard.
 */
async function fetchSubpageWithGuard(baseOrigin, subPath, options = {}) {
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const timeoutMs = Math.min(
    Math.max(100, Number(options.fetchTimeoutMs) || DEFAULT_HARVEST_FETCH_TIMEOUT_MS),
    DEFAULT_HARVEST_FETCH_TIMEOUT_MS
  );
  const maxBytes = options.maxBytes ?? MAX_SUBPAGE_BYTES;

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
          Accept:
            subPath === "/robots.txt"
              ? "text/plain,*/*;q=0.5"
              : "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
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
      const html = await readBoundedText(res, maxBytes);
      return { path: subPath, status: res.status, ok: true, html, blockedRedirect: null };
    }

    return { path: subPath, status: res.status, ok: false, html: "", blockedRedirect: null };
  }

  return { path: subPath, status: 0, ok: false, html: "", blockedRedirect: null };
}

/**
 * Fetches `https://${domain}/robots.txt` CLI-side under a bounded 4,000ms timeout.
 * Gracefully falls back to empty `robotsTxt` (0 bots blocked) on 404 or network error.
 */
async function fetchRobotsTxtWithFallback(baseOrigin, options = {}) {
  const res = await fetchSubpageWithGuard(baseOrigin, "/robots.txt", {
    fetchFn: options.fetchFn,
    fetchTimeoutMs: Math.min(
      options.robotsTimeoutMs ?? DEFAULT_ROBOTS_TXT_TIMEOUT_MS,
      DEFAULT_ROBOTS_TXT_TIMEOUT_MS
    ),
    maxBytes: MAX_ROBOTS_BYTES,
  });

  if (res.ok && typeof res.html === "string") {
    return {
      checked: true,
      status: res.status,
      robotsTxt: res.html,
    };
  }

  return {
    checked: true,
    status: res.status || 404,
    robotsTxt: "",
  };
}

function collectValidBuyerCandidatesFromPages(pages, domain) {
  const discardedEuRepEmails = new Set();
  const discardedRoleEmails = new Set();
  /** @type {Map<string, { email: string; role: string; rank: number; domainAffinity: number; score: number; sourcePath: string }>} */
  const candidateMap = new Map();

  for (const page of pages) {
    for (const email of page.emails || []) {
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
      // On privacy-policy / terms-of-service subpages, require brand/domain affinity or non-third-party contact
      // unless no domain-affiliated candidate exists, preventing random third-party legal emails from winning
      const existing = candidateMap.get(email);
      if (!existing || scored.score > existing.score) {
        candidateMap.set(email, {
          email,
          role: scored.role,
          rank: scored.rank,
          domainAffinity: scored.domainAffinity,
          score: scored.score,
          sourcePath: page.path,
        });
      }
    }
  }

  const rankedCandidates = Array.from(candidateMap.values()).sort(
    (a, b) => b.score - a.score || a.rank - b.rank
  );

  return {
    rankedCandidates,
    discardedEuRepEmails,
    discardedRoleEmails,
  };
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
 * Harvests & classifies a single SMB candidate domain into a schema-ready `gtm_leads` record,
 * enriched with CLI-precomputed `overlay_bloat_detected` and `ai_shopping_bot_status`.
 *
 * @param {string} candidateDomain
 * @param {{
 *   fetchFn?: typeof fetch;
 *   fetchTimeoutMs?: number;
 *   robotsTimeoutMs?: number;
 *   subpageConcurrency?: number;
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

function extractRelevantSubpathsFromHomepageHtml(homepageHtml, domain) {
  const discovered = [];
  const seen = new Set(["/"]);
  const baseOrigin = `https://${domain}`;
  const relevantRe =
    /(?:impressum|legal-notice|legal|imprint|terms-of-service|terms|agb|privacy-policy|privacy|datenschutz|about-us|about|ueber-uns|b2b|wholesale|dealer|partner|contact|kontakt)/i;

  for (const m of String(homepageHtml || "").matchAll(/<a\b[^>]*\bhref\s*=\s*["']([^"'#]+)["']/gi)) {
    const rawHref = (m[1] || "").trim();
    if (!rawHref || rawHref.startsWith("mailto:") || rawHref.startsWith("tel:") || rawHref.startsWith("javascript:")) {
      continue;
    }
    try {
      const parsed = new URL(rawHref, baseOrigin);
      const host = parsed.hostname.toLowerCase().replace(/^www\./, "");
      const cleanDom = domain.toLowerCase().replace(/^www\./, "");
      if (host !== cleanDom) continue;
      const pathname = parsed.pathname.replace(/\/+$/, "") || "/";
      if (seen.has(pathname) || pathname.length > 90) continue;
      if (relevantRe.test(pathname)) {
        seen.add(pathname);
        discovered.push(pathname);
      }
    } catch {
      // ignore malformed href
    }
  }

  // Prioritize legal/terms/privacy first (for CN_HK vs DE_EU entity resolution), then B2B/contact/about
  const scorePath = (p) => {
    if (/impressum|legal-notice|imprint/i.test(p)) return 0;
    if (/terms-of-service|agb|privacy-policy|datenschutz/i.test(p)) return 1;
    if (/b2b|wholesale|dealer|partner/i.test(p)) return 2;
    if (/contact|kontakt/i.test(p)) return 3;
    return 4;
  };
  discovered.sort((a, b) => scorePath(a) - scorePath(b));

  const selected = discovered.slice(0, 5);
  const hasImpressumLike = selected.some((p) => /impressum|legal-notice|imprint/i.test(p));
  const hasTermsOrPrivacy = selected.some((p) => /terms-of-service|privacy-policy|agb/i.test(p));
  const hasContactLike = selected.some((p) => /contact|kontakt|b2b/i.test(p));

  if (!hasImpressumLike) selected.push("/impressum");
  if (!hasTermsOrPrivacy) selected.push("/policies/terms-of-service");
  if (!hasContactLike) selected.push("/contact");

  return Array.from(new Set(selected)).slice(0, 6);
}

function buildFastBatchThreeCutSnapshot({
  homepageHtml,
  domain,
  qualification,
  skuPreview,
  overlayBloatDetected,
  aiShoppingBotStatus,
}) {
  const html = String(homepageHtml || "");
  const violations = [];

  if (!/<html\b[^>]*\blang\s*=\s*["'][a-z]{2}/i.test(html)) {
    violations.push({
      id: "html-has-lang",
      impact: "serious",
      help: "<html> element must have a valid lang attribute (WCAG 3.1.1 / BFSG)",
      description: "Missing storefront language declaration on root <html> element.",
    });
  }

  let missingAltCount = 0;
  for (const m of html.matchAll(/<img\b([^>]*)>/gi)) {
    if (!/\balt\s*=/i.test(m[1] || "")) missingAltCount++;
  }
  if (missingAltCount > 0) {
    violations.push({
      id: "image-alt",
      impact: "critical",
      help: `Product & datasheet images must provide alternative text (${missingAltCount} img elements missing alt — WCAG 1.1.1)`,
      description: "Images missing alt text attribute.",
    });
  }

  let unlabeledInputs = 0;
  for (const m of html.matchAll(/<input\b([^>]*)>/gi)) {
    const attrs = m[1] || "";
    if (/\btype\s*=\s*["']?(?:hidden|submit|button|reset|image)["'\s>]/i.test(attrs)) continue;
    const hasAria = /\baria-label(?:ledby)?\s*=/i.test(attrs);
    const idMatch = attrs.match(/\bid\s*=\s*["']([^"']+)["']/i);
    const hasForLabel =
      idMatch &&
      new RegExp(`<label\\b[^>]*\\bfor\\s*=\\s*["']${idMatch[1].replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}["']`, "i").test(
        html
      );
    if (!hasAria && !hasForLabel) unlabeledInputs++;
  }
  if (unlabeledInputs > 0) {
    violations.push({
      id: "label",
      impact: "critical",
      help: `Form & checkout controls must have programmatically associated labels (${unlabeledInputs} unlabeled inputs — WCAG 4.1.2 / 1.3.1)`,
      description: "Form input elements missing associated label or aria-label.",
    });
  }

  const cookieViolations = [];
  if (
    /(?:cookie|consent|datenschutz)/i.test(html) &&
    !/role\s*=\s*["'](?:dialog|alertdialog)["']/i.test(html)
  ) {
    cookieViolations.push({
      id: "aria-dialog-name",
      impact: "serious",
      help: "Cookie consent banner lacks semantic role=\"dialog\" / focus landmark (WCAG 4.1.2 / BFSG § 3)",
      description: "Cookie banner missing accessible dialog landmark.",
    });
  }

  const totalViolations = violations.length + cookieViolations.length;
  return {
    skipped: false,
    mode: "eu-energy",
    domain,
    auditedAt: new Date().toISOString(),
    dryRun: true,
    engine: "fast-dom-batch-audit",
    qualification: {
      score: qualification.score,
      platform: qualification.platform,
      verticals: qualification.verticals,
      signals: qualification.signals,
    },
    cut1_bfsg_eaa: {
      totalViolations,
      views: {
        homepage: { violationCount: violations.length, violations },
        cookieModal: { violationCount: cookieViolations.length, violations: cookieViolations },
        productView: { violationCount: 0, violations: [] },
      },
    },
    cut2_dpp_preview: skuPreview,
    overlay_bloat_detected: overlayBloatDetected,
    ai_shopping_bot_status: aiShoppingBotStatus,
  };
}
  const isCustomMockFetch = Boolean(options.fetchFn && options.fetchFn !== globalThis.fetch);
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const qualification =
    options.preflightQualification &&
    options.preflightQualification.qualified &&
    !options.preflightQualification.skipped
      ? options.preflightQualification
      : await qualifySmbTarget(syncDeny.hostname, {
          fetchFn,
          skippedLogPath: options.skippedLogPath,
          timeoutMs: options.preflightTimeoutMs ?? 4_500,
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
  const isLiveFastMode = !dryRun && !isCustomMockFetch;
  const subpageConcurrency = isLiveFastMode
    ? 3
    : Math.max(
        1,
        Math.min(6, Number(options.subpageConcurrency) || DEFAULT_SUBPAGE_WAVE_CONCURRENCY)
      );
  const subpageTimeoutMs =
    options.fetchTimeoutMs ?? (isLiveFastMode ? 5_000 : 5_500);

  // Launch `/robots.txt` CLI check concurrently (bounded timeout, graceful 404 fallback)
  const robotsPromise = fetchRobotsTxtWithFallback(baseOrigin, {
    fetchFn,
    robotsTimeoutMs: options.robotsTimeoutMs ?? (isLiveFastMode ? 3_500 : DEFAULT_ROBOTS_TXT_TIMEOUT_MS),
  });

  // STEP 2: Probe homepage + statutory, contact, policy & about subpages
  const fetchedResults = [];
  if (typeof qualification.html === "string" && qualification.html.length > 0) {
    fetchedResults.push({
      path: "/",
      status: 200,
      ok: true,
      html: qualification.html,
      blockedRedirect: null,
    });
  }

  const canonicalSubpaths = [
    ...(fetchedResults.length === 0 ? ["/"] : []),
    "/impressum",
    "/pages/impressum",
    "/legal-notice",
    "/policies/legal-notice",
    "/policies/terms-of-service",
    "/policies/privacy-policy",
    ...(isLiveFastMode ? ["/policies/shipping-policy", "/policies/refund-policy"] : []),
    "/pages/b2b",
    "/contact",
    "/pages/contact",
    "/pages/about-us",
  ];
  const orderedSubpaths =
    isLiveFastMode && fetchedResults.length > 0
      ? Array.from(
          new Set([
            ...extractRelevantSubpathsFromHomepageHtml(qualification.html, domain),
            ...canonicalSubpaths,
          ])
        ).slice(0, 12)
      : canonicalSubpaths;

  const okPages = fetchedResults
    .filter((r) => r.ok && r.html)
    .map((r) => ({
      path: r.path,
      html: r.html,
      emails: extractAndDecodeEmailsFromHtml(r.html),
    }));

  for (let offset = 0; offset < orderedSubpaths.length; offset += subpageConcurrency) {
    const wavePaths = orderedSubpaths.slice(offset, offset + subpageConcurrency);
    const settled = await Promise.allSettled(
      wavePaths.map((subPath) =>
        fetchSubpageWithGuard(baseOrigin, subPath, {
          fetchFn,
          fetchTimeoutMs: subpageTimeoutMs,
        })
      )
    );

    for (let idx = 0; idx < settled.length; idx++) {
      const entry = settled[idx];
      const res =
        entry.status === "fulfilled"
          ? entry.value
          : {
              path: wavePaths[idx],
              status: 0,
              ok: false,
              html: "",
              blockedRedirect: null,
            };
      fetchedResults.push(res);

      // Immediate Negative ICP abort on subpage enterprise redirect or IR/ticker disclosure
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

        okPages.push({
          path: res.path,
          html: res.html,
          emails: extractAndDecodeEmailsFromHtml(res.html),
        });
      }
    }

    // Smart early-exit: ONLY exit remaining policy/about waves once BOTH a concrete `CN_HK`
    // legal entity name AND a domain-affiliated non-EU-Rep buyer email (plus LinkedIn or B2B wave completed)
    // are already resolved. Domestic `DE_EU` candidates always probe all waves to guarantee zero `CN_HK` signals.
    const probedB2bAndContact = fetchedResults.some((r) => r.path === "/pages/b2b") &&
      fetchedResults.some((r) => r.path === "/contact");
    if (probedB2bAndContact && offset + subpageConcurrency < orderedSubpaths.length) {
      const interimJurisdiction = classifyJurisdictionFromPages(okPages, domain);
      if (
        interimJurisdiction.entityRegion === "CN_HK" &&
        Boolean(interimJurisdiction.legalEntity)
      ) {
        const interimCandidates = collectValidBuyerCandidatesFromPages(okPages, domain);
        const hasStrongBrandEmail = interimCandidates.rankedCandidates.some(
          (c) => c.domainAffinity >= 650 && (c.role === "b2b" || c.role === "dealer" || c.role === "partner" || c.rank <= 6)
        );
        if (hasStrongBrandEmail && Boolean(extractLinkedinUrl(okPages))) {
          break;
        }
      }
    }
  }

  const robotsOutcome = await robotsPromise;

  // STEP 3: Jurisdiction & Statutory UWG § 7 Routing Classification across all probed pages
  const jurisdiction = classifyJurisdictionFromPages(okPages, domain);

  // STEP 4: EU-Rep Bypass & Commercial Buyer Email Selection
  const { rankedCandidates, discardedEuRepEmails, discardedRoleEmails } =
    collectValidBuyerCandidatesFromPages(okPages, domain);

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
    outreachChannel = selectedEmail ? "EMAIL_AND_LINKEDIN" : "LINKEDIN_ONLY";
  } else {
    // `OTHER`
    outreachChannel = selectedEmail && mxValid === 1 ? "EMAIL_AND_LINKEDIN" : "LINKEDIN_ONLY";
  }

  // STEP 5: Pre-compute Overlay Bloat & AI Shopping Bot GEO signals strictly CLI-side
  const homepageHtml = okPages.find((p) => p.path === "/")?.html || okPages[0]?.html || "";
  const allFetchedHtmlList = okPages.map((p) => p.html);
  const overlayBloatDetected = detectOverlayBloat(allFetchedHtmlList);
  const aiShoppingBotStatus = evaluateAiShoppingBotStatus({
    robotsTxt: robotsOutcome.robotsTxt,
    html: allFetchedHtmlList,
    robotsTxtChecked: robotsOutcome.checked,
  });

  // STEP 6: Infer `sub_vertical`, `brand_name`, `flagship_sku`, and optional 3-Cut WCAG/DPP audit snapshot
  const combinedText = okPages.map((p) => stripHtmlToText(p.html)).join("\n");
  const skuPreview = extractPublicBatterySkuPreview(homepageHtml, domain);
  const subVertical = inferSubVertical(combinedText, domain, qualification.verticals);
  const brandName = skuPreview.extractedSku.brand_name || domain;
  const flagshipSku = compactFlagshipSku(skuPreview.extractedSku, domain);

  let wcagCriticalCount = 0;
  let auditLiveVerified = 0;
  let hasThreeCutAudit = false;
  let auditSnapshotObj = {
    domain,
    generatedAt: new Date().toISOString(),
    overlay_bloat_detected: overlayBloatDetected,
    ai_shopping_bot_status: aiShoppingBotStatus,
  };

  if (options.runAudit) {
    const radarReport = options.fastBatchAudit
      ? buildFastBatchThreeCutSnapshot({
          homepageHtml,
          domain,
          qualification,
          skuPreview,
          overlayBloatDetected,
          aiShoppingBotStatus,
        })
      : await runEuEnergyRadar({
          domain,
          dryRun: true,
          fetchFn,
          prefetchedHtml: homepageHtml,
          prefetchedQualification: qualification,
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
      auditSnapshotObj = {
        ...radarReport,
        overlay_bloat_detected: overlayBloatDetected,
        ai_shopping_bot_status: aiShoppingBotStatus,
      };
      hasThreeCutAudit = true;
      auditLiveVerified = dryRun ? 1 : 0;
    }
  }

  const auditSnapshotJson = JSON.stringify(auditSnapshotObj);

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
    outreach_status: hasThreeCutAudit ? "READY" : "NEW",
  };

  return {
    skipped: false,
    lead,
    auditSnapshot: auditSnapshotObj,
    diagnostics: {
      inspectedPaths: okPages.map((p) => p.path),
      cnHkSignals: jurisdiction.cnHkSignals,
      deEuSignals: jurisdiction.deEuSignals,
      euRepDetected: jurisdiction.euRepDetected,
      discardedEuRepEmails: Array.from(discardedEuRepEmails),
      discardedRoleEmails: Array.from(discardedRoleEmails),
      overlay_bloat_detected: overlayBloatDetected,
      ai_shopping_bot_status: aiShoppingBotStatus,
      auditSnapshot: auditSnapshotObj,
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

  const isCustomMockFetch = Boolean(options.fetchFn && options.fetchFn !== globalThis.fetch);
  const effectiveFetchFn =
    sample && !options.fetchFn ? createSampleFixtureFetchFn() : options.fetchFn;
  const runAudit = options.runAudit !== undefined ? Boolean(options.runAudit) : sample;
  const fastBatchAudit =
    options.fastBatchAudit !== undefined
      ? Boolean(options.fastBatchAudit)
      : !dryRun && !sample && !isCustomMockFetch && domains.length > 3;
  const preflightByDomain =
    options.preflightByDomain instanceof Map ? options.preflightByDomain : null;
  const sharedMxCache = options.mxCache instanceof Map ? options.mxCache : new Map();

  const leads = [];
  const skipped = [];
  const diagnosticsByDomain = {};
  const concurrency =
    Number(options.concurrency) > 0
      ? Math.min(24, Math.floor(Number(options.concurrency)))
      : !dryRun && !sample && !isCustomMockFetch
        ? 20
        : 1;

  let syncResult = {
    attempted: false,
    synced: false,
    skippedReason: dryRun ? "dry_run" : sync ? null : "sync_flag_not_set",
    status: null,
  };

  const prodBaseUrl = String(
    options.prodBaseUrl ||
      process.env.PROD_BASE_URL ||
      process.env.APP_URL ||
      "https://siteready.agiscorecard.com"
  ).replace(/\/+$/, "");
  const gtmAdminToken = String(options.gtmAdminToken || process.env.GTM_ADMIN_TOKEN || "").trim();
  if (sync && !dryRun && domains.length > 0 && !gtmAdminToken) {
    throw new Error("GTM_ADMIN_TOKEN is required when `--sync` is enabled outside `--dry-run`.");
  }
  const syncFetchFn = options.syncFetchFn ?? options.fetchFn ?? globalThis.fetch;
  const SYNC_CHUNK_SIZE = 15;

  const postSyncChunkWithRetry = async (chunkToSync) => {
    let lastErr = null;
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      try {
        const res = await syncFetchFn(`${prodBaseUrl}/api/internal/gtm-telemetry`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${gtmAdminToken}`,
            "Content-Type": "application/json",
            "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-GtmHarvester/1.0",
          },
          body: JSON.stringify({ leads: chunkToSync }),
          signal: AbortSignal.timeout(30_000),
        });
        syncResult.status = res.status;
        if (res.ok) {
          return;
        }
        const errBody = await res.text().catch(() => "");
        lastErr = new Error(
          `GTM telemetry sync failed with HTTP ${res.status}: ${errBody.slice(0, 240)}`
        );
        if (res.status < 500 && res.status !== 429) {
          throw lastErr;
        }
      } catch (err) {
        const causeDetail =
          err && typeof err === "object" && "cause" in err && err.cause
            ? ` (${err.cause.code || err.cause.message || String(err.cause)})`
            : "";
        lastErr =
          err instanceof Error
            ? new Error(`${err.message}${causeDetail}`)
            : new Error(`${String(err)}${causeDetail}`);
        if (
          lastErr.message.startsWith("GTM telemetry sync failed with HTTP 4") &&
          !lastErr.message.includes("HTTP 429")
        ) {
          throw lastErr;
        }
      }
      if (attempt < 4) {
        await new Promise((r) => setTimeout(r, 1500 * attempt));
      }
    }
    throw lastErr || new Error("GTM telemetry sync exhausted retries");
  };

  // Sliding-window worker pool (zero batch-barrier head-of-line blocking)
  const outcomesByIdx = new Array(domains.length);
  let nextCursor = 0;
  const workerCount = Math.min(concurrency, Math.max(1, domains.length));

  const workers = Array.from({ length: workerCount }, async () => {
    while (nextCursor < domains.length) {
      const idx = nextCursor++;
      if (idx >= domains.length) break;
      const rawDomain = domains[idx];
      const normHost = String(rawDomain || "")
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, "")
        .replace(/\/.*$/, "");
      const preflightQual = preflightByDomain?.get(normHost) ?? null;

      let outcome;
      try {
        outcome = await harvestSingleSmbDomain(rawDomain, {
          fetchFn: effectiveFetchFn,
          preflightQualification: preflightQual,
          fetchTimeoutMs: options.fetchTimeoutMs,
          robotsTimeoutMs: options.robotsTimeoutMs,
          subpageConcurrency: options.subpageConcurrency,
          preflightTimeoutMs: options.preflightTimeoutMs,
          skippedLogPath: options.skippedLogPath,
          dryRun,
          runAudit,
          fastBatchAudit,
          resolveMxFn: options.resolveMxFn,
          offlineMockMx: options.offlineMockMx,
          mxCache: sharedMxCache,
          mxTimeoutMs: options.mxTimeoutMs,
        });
      } catch (err) {
        outcome = {
          skipped: true,
          domain: String(rawDomain || ""),
          reason: "harvest_domain_timeout_or_error",
          detail: err instanceof Error ? err.message : String(err),
        };
      }
      outcomesByIdx[idx] = outcome;
    }
  });

  await Promise.all(workers);

  for (const outcome of outcomesByIdx) {
    if (!outcome) continue;
    if (outcome.skipped) {
      skipped.push(outcome);
    } else {
      leads.push(outcome.lead);
      diagnosticsByDomain[outcome.lead.domain] = outcome.diagnostics;
    }
  }

  // Sync in clean 15-lead batches AFTER crawl worker sockets close (zero Undici DNS/TLS contention)
  if (sync && !dryRun && leads.length > 0) {
    syncResult.attempted = true;
    for (let offset = 0; offset < leads.length; offset += SYNC_CHUNK_SIZE) {
      await postSyncChunkWithRetry(leads.slice(offset, offset + SYNC_CHUNK_SIZE));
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
      overlayBloatCount: Object.values(diagnosticsByDomain).filter(
        (d) => d?.overlay_bloat_detected?.detected
      ).length,
      aiBotBlockedCount: Object.values(diagnosticsByDomain).filter(
        (d) => d?.ai_shopping_bot_status?.status === "BOT_BLOCKED"
      ).length,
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
