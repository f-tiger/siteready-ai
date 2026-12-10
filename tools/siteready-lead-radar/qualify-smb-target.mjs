#!/usr/bin/env node
/**
 * Deterministic Local Enterprise Filter & SMB EU Battery ICP Qualifier
 *
 * Enforces SiteReady AI's Negative ICP Mandate (`GEMINI.md` §4):
 * 1. Synchronous (<5ms, zero network calls) hard-block of Tier-1 / listed / unicorn
 *    energy & hardware brands across root domains, arbitrary regional subdomains,
 *    country-TLD variants, and brand tokens (including `思格` / `sigenergy`).
 * 2. Synchronous SSRF guard blocking private IPv4/IPv6 ranges, localhost, and non-HTTP(S) schemes.
 * 3. Lightweight `fetch()` pre-flight (5,000ms AbortController timeout, zero paid APIs)
 *    BEFORE Playwright ever launches, rejecting public-company IR/tickers, >15 hreflang
 *    country switchers, Demandware/SAP Hybris enterprise stacks, and already-deployed
 *    GS1 Digital Link `/01/{14}/(21|10)/` portals while scoring Shopify/WooCommerce/Shoplazza
 *    `.de`/`.eu`/`.at`/`.nl` SMB energy storefronts (0..100).
 */

import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { domainToUnicode, fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const DENYLIST_PATH = path.join(__dirname, "enterprise-denylist.json");

export const ENTERPRISE_DENYLIST = Object.freeze(
  JSON.parse(fs.readFileSync(DENYLIST_PATH, "utf8"))
);

const BLOCKED_DOMAINS_SET = new Set(
  ENTERPRISE_DENYLIST.blocked_domains.map((d) => d.toLowerCase())
);

const BLOCKED_BRAND_TOKENS = ENTERPRISE_DENYLIST.blocked_brand_tokens.map((t) =>
  t.toLowerCase()
);

// Unambiguous multi-character brand prefixes (>=6 chars) that safely match compound labels like `ecoflowshop.de`
const UNAMBIGUOUS_BRAND_SUBSTRINGS = BLOCKED_BRAND_TOKENS.filter(
  (token) => token.length >= 6 || /[^\x00-\x7f]/.test(token)
);

const DEFAULT_PREFLIGHT_TIMEOUT_MS = 5_000;
const MAX_PREFLIGHT_BYTES = 1_572_864; // 1.5 MiB cap (`GEMINI.md` §3)
const MAX_PREFLIGHT_REDIRECTS = 3;
const USER_AGENT =
  "SiteReadyAI-EURadar/1.0 (+https://siteready.agiscorecard.com; read-only SMB compliance preflight)";

// GS1 Digital Link canonical EU Battery DPP path pattern: `/01/{14-digit GTIN}/21/{serial}` or `/10/{batch}`
const GS1_DPP_PORTAL_RE =
  /(?:^|[\s"'`(=<>]|https?:\/\/[^/\s"'`<>]+)\/01\/\d{14}\/(?:21|10)\/[!"%&'()*+,\-./0-9:;<=>?_A-Za-z%]+/i;

const PUBLIC_COMPANY_TICKER_RE = /\b(?:NYSE|NASDAQ|HKEX|SSE|SZSE)\s*:/i;
const INVESTOR_RELATIONS_RE = /\/investor-relations(?:\b|\/|\?|#|"|')/i;

/**
 * Checks whether an IPv4 address is in a blocked private, loopback, link-local, or reserved range.
 */
export function isBlockedPrivateIpv4(ip) {
  const parts = String(ip).split(".").map((s) => Number.parseInt(s, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // Multicast / reserved
  return false;
}

/**
 * Checks whether an IPv4 or IPv6 literal is blocked by SSRF policy.
 */
export function isBlockedIpLiteral(rawHost) {
  const clean = String(rawHost || "")
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, "")
    .split("%")[0];
  const version = net.isIP(clean);
  if (version === 4) {
    return isBlockedPrivateIpv4(clean);
  }
  if (version === 6) {
    if (clean === "::" || clean === "::1" || clean === "0:0:0:0:0:0:0:1" || clean === "0:0:0:0:0:0:0:0") {
      return true;
    }
    const v4Mapped = clean.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
    if (v4Mapped) {
      return isBlockedPrivateIpv4(v4Mapped[1]);
    }
    if (
      clean.startsWith("fe8") ||
      clean.startsWith("fe9") ||
      clean.startsWith("fea") ||
      clean.startsWith("feb") ||
      clean.startsWith("fc") ||
      clean.startsWith("fd") ||
      clean.startsWith("ff") ||
      clean.startsWith("2001:db8:")
    ) {
      return true;
    }
    return false;
  }
  return false;
}

/**
 * Parses a raw domain or URL into `{ ok, hostname, normalizedUrl, errorReason, errorDetail }`
 * while enforcing synchronous SSRF scheme, localhost, and private-IP guards.
 */
export function parseAndGuardTargetSync(rawTarget) {
  const raw = typeof rawTarget === "string" ? rawTarget.trim() : "";
  if (!raw) {
    return {
      ok: false,
      hostname: "",
      normalizedUrl: null,
      reason: "invalid_target",
      detail: "Target domain or URL must be a non-empty string.",
    };
  }

  // Detect explicit URL scheme if provided
  const schemeMatch = raw.match(/^([a-zA-Z][a-zA-Z0-9+.-]*):/);
  let candidateUrlString = raw;
  if (schemeMatch) {
    const proto = schemeMatch[1].toLowerCase();
    if (proto !== "http" && proto !== "https") {
      return {
        ok: false,
        hostname: raw.toLowerCase(),
        normalizedUrl: null,
        reason: "ssrf_blocked_scheme",
        detail: `Blocked non-HTTP(S) scheme "${proto}:".`,
      };
    }
  } else if (raw.startsWith("//")) {
    candidateUrlString = `https:${raw}`;
  } else {
    candidateUrlString = `https://${raw}`;
  }

  let parsed;
  try {
    parsed = new URL(candidateUrlString);
  } catch {
    return {
      ok: false,
      hostname: raw.toLowerCase(),
      normalizedUrl: null,
      reason: "invalid_target",
      detail: `Malformed URL or domain "${raw}".`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      hostname: parsed.hostname.toLowerCase(),
      normalizedUrl: null,
      reason: "ssrf_blocked_credentials",
      detail: "URLs containing embedded credentials are blocked.",
    };
  }

  const host = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (!host) {
    return {
      ok: false,
      hostname: "",
      normalizedUrl: null,
      reason: "invalid_target",
      detail: "Missing hostname.",
    };
  }

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "localhost.localdomain" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return {
      ok: false,
      hostname: host,
      normalizedUrl: null,
      reason: "ssrf_blocked_host",
      detail: `Loopback/internal hostname "${host}" is blocked by SSRF guard.`,
    };
  }

  const unbracketed = host.replace(/^\[|\]$/g, "");
  if (net.isIP(unbracketed) !== 0) {
    if (isBlockedIpLiteral(unbracketed)) {
      return {
        ok: false,
        hostname: unbracketed,
        normalizedUrl: null,
        reason: "ssrf_blocked_ip",
        detail: `Private or reserved IP "${unbracketed}" is blocked by SSRF guard.`,
      };
    }
  } else if (!host.includes(".")) {
    return {
      ok: false,
      hostname: host,
      normalizedUrl: null,
      reason: "ssrf_blocked_host",
      detail: `Single-label internal host "${host}" is blocked.`,
    };
  }

  return {
    ok: true,
    hostname: host,
    normalizedUrl: parsed.toString(),
    reason: null,
    detail: null,
  };
}

/**
 * Synchronous (<0.1ms, zero network calls) check against the Enterprise Denylist.
 * Catches root domains (`ecoflow.com`), arbitrary regional subdomains (`de.ecoflow.com`,
 * `eu.ankersolix.com`, `shop.de.sigenergy.com`), country-TLD variants (`ecoflow.de`,
 * `jackery.de`, `bluetti.de`), and brand tokens (`思格`, `sigenergy`, etc.).
 */
export function checkEnterpriseDenylistSync(rawTarget) {
  const rawLower = String(rawTarget || "").trim().toLowerCase();

  // Direct CJK / brand token check on raw input before URL normalization (e.g. "思格" / "思格新能源")
  if (rawLower.includes("思格")) {
    return {
      blocked: true,
      hostname: rawLower,
      matchedRule: "brand_token:思格",
      reason: "enterprise_denylist",
      detail: 'Blocked Tier-1 enterprise brand token "思格" (Sigenergy).',
    };
  }

  const guard = parseAndGuardTargetSync(rawTarget);
  if (!guard.ok) {
    // Even if URL failed (or raw string had non-ASCII characters), still inspect unicode hostname if any
    return {
      blocked: true,
      hostname: guard.hostname || rawLower,
      matchedRule: guard.reason,
      reason: guard.reason,
      detail: guard.detail,
    };
  }

  const host = guard.hostname;
  const unicodeHost = domainToUnicode(host).toLowerCase();

  if (unicodeHost.includes("思格")) {
    return {
      blocked: true,
      hostname: host,
      matchedRule: "brand_token:思格",
      reason: "enterprise_denylist",
      detail: `Hostname "${host}" (${unicodeHost}) matches blocked enterprise token "思格".`,
    };
  }

  // 1. Exact root domain or regional subdomain match (`de.ecoflow.com`, `eu.ankersolix.com`)
  if (BLOCKED_DOMAINS_SET.has(host)) {
    return {
      blocked: true,
      hostname: host,
      matchedRule: `domain:${host}`,
      reason: "enterprise_denylist",
      detail: `Domain "${host}" is explicitly denylisted under the Negative ICP Mandate.`,
    };
  }
  for (const blockedDomain of BLOCKED_DOMAINS_SET) {
    if (host.endsWith(`.${blockedDomain}`)) {
      return {
        blocked: true,
        hostname: host,
        matchedRule: `subdomain:${blockedDomain}`,
        reason: "enterprise_denylist",
        detail: `Subdomain "${host}" belongs to denylisted enterprise root "${blockedDomain}".`,
      };
    }
  }

  // 2. Country-TLD brand variant & label token matching (`ecoflow.de`, `bluetti.fr`, `anker-store.de`)
  const labels = unicodeHost.split(".").filter(Boolean);
  // Exclude the final TLD segment from brand matching so `.de`/`.com` isn't inspected
  const domainLabels = labels.length > 1 ? labels.slice(0, -1) : labels;

  for (const label of domainLabels) {
    if (BLOCKED_BRAND_TOKENS.includes(label)) {
      return {
        blocked: true,
        hostname: host,
        matchedRule: `brand_label:${label}`,
        reason: "enterprise_denylist",
        detail: `Hostname "${host}" matches blocked enterprise brand label "${label}".`,
      };
    }

    // Check hyphenated segments inside label (e.g. `byd-energy.de`, `anker-solix.de`, `bosch-ebike-shop.de`)
    const subParts = label.split("-").filter(Boolean);
    for (const part of subParts) {
      if (BLOCKED_BRAND_TOKENS.includes(part)) {
        return {
          blocked: true,
          hostname: host,
          matchedRule: `brand_subtoken:${part}`,
          reason: "enterprise_denylist",
          detail: `Hostname "${host}" contains blocked enterprise brand token "${part}".`,
        };
      }
    }

    // Check unambiguous multi-char brand substrings (e.g. `ecoflowgermany.de`, `sigenergysolar.eu`)
    for (const brandSub of UNAMBIGUOUS_BRAND_SUBSTRINGS) {
      if (label.includes(brandSub)) {
        return {
          blocked: true,
          hostname: host,
          matchedRule: `brand_substring:${brandSub}`,
          reason: "enterprise_denylist",
          detail: `Hostname "${host}" contains blocked enterprise brand "${brandSub}".`,
        };
      }
    }
  }

  return {
    blocked: false,
    hostname: host,
    normalizedUrl: guard.normalizedUrl,
    matchedRule: null,
    reason: null,
    detail: null,
  };
}

/**
 * Appends a structured JSONL skip event to `skipped-enterprise.log` when configured.
 */
export function appendSkippedEnterpriseLog(entry, skippedLogPath) {
  if (skippedLogPath === false || skippedLogPath === null) return;
  const targetPath =
    typeof skippedLogPath === "string" && skippedLogPath.trim().length > 0
      ? path.resolve(skippedLogPath)
      : path.resolve(process.cwd(), "skipped-enterprise.log");

  const payload = {
    timestamp: new Date().toISOString(),
    domain: entry.domain,
    reason: entry.reason,
    matchedRule: entry.matchedRule ?? null,
    detail: entry.detail ?? "",
  };

  try {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.appendFileSync(targetPath, `${JSON.stringify(payload)}\n`, "utf8");
  } catch {
    // Non-fatal in read-only filesystems
  }
}

function normalizeHeadersRecord(headers) {
  const out = {};
  if (!headers) return out;
  if (typeof headers.entries === "function") {
    for (const [k, v] of headers.entries()) {
      out[String(k).toLowerCase()] = String(v);
    }
  } else if (typeof headers === "object") {
    for (const [k, v] of Object.entries(headers)) {
      if (v !== undefined && v !== null) {
        out[String(k).toLowerCase()] = Array.isArray(v) ? v.join("; ") : String(v);
      }
    }
  }
  return out;
}

export function countHreflangAlternates(html) {
  let count = 0;
  for (const match of String(html || "").matchAll(/<link\b([^>]*)>/gi)) {
    const attrs = match[1] || "";
    if (/\brel\s*=\s*["']?alternate["'\s>]/i.test(attrs) && /\bhreflang\s*=\s*["'][^"']+["']/i.test(attrs)) {
      count++;
    }
  }
  return count;
}

/**
 * Evaluates pre-flight HTML & response headers for enterprise disqualifiers and SMB priority signals.
 */
export function evaluateHtmlHeuristics(html, headers, domain) {
  const rawHtml = String(html || "");
  const headerMap = normalizeHeadersRecord(headers);
  const combinedHeaders = Object.entries(headerMap)
    .map(([k, v]) => `${k}: ${v}`)
    .join("\n");
  const combinedLower = `${combinedHeaders}\n${rawHtml}`.toLowerCase();

  // 0. Defense-in-depth CJK Sigenergy (`思格`) brand signature in title/header
  if (rawHtml.includes("思格")) {
    return {
      qualified: false,
      reason: "enterprise_denylist_content",
      matchedRule: "content_token:思格",
      detail: 'HTML content identifies denylisted enterprise "思格" (Sigenergy).',
      score: 0,
      platform: null,
      verticals: [],
      signals: [],
      hreflangCount: 0,
    };
  }

  // 1. Public-company ticker / Investor Relations signature
  const tickerMatch = rawHtml.match(PUBLIC_COMPANY_TICKER_RE);
  if (tickerMatch || INVESTOR_RELATIONS_RE.test(rawHtml)) {
    const matched = tickerMatch ? tickerMatch[0].trim() : "/investor-relations";
    return {
      qualified: false,
      reason: "public_company_ir_ticker",
      matchedRule: `ir_or_ticker:${matched}`,
      detail: `Rejected public-company Investor Relations / stock ticker signature (${matched}).`,
      score: 0,
      platform: null,
      verticals: [],
      signals: [],
      hreflangCount: 0,
    };
  }

  // 2. > 15 `<link rel="alternate" hreflang="...">` multinational country switchers
  const hreflangCount = countHreflangAlternates(rawHtml);
  if (hreflangCount > ENTERPRISE_DENYLIST.max_hreflang_alternates) {
    return {
      qualified: false,
      reason: "excessive_hreflang_enterprise",
      matchedRule: `hreflang_count:${hreflangCount}`,
      detail: `Rejected multinational enterprise footprint (${hreflangCount} hreflang alternates > ${ENTERPRISE_DENYLIST.max_hreflang_alternates}).`,
      score: 0,
      platform: null,
      verticals: [],
      signals: [],
      hreflangCount,
    };
  }

  // 3. Enterprise commerce headers / DOM signatures (Demandware / SFCC / SAP Hybris)
  for (const sig of ENTERPRISE_DENYLIST.enterprise_commerce_signatures) {
    if (combinedLower.includes(sig.toLowerCase())) {
      return {
        qualified: false,
        reason: "enterprise_commerce_stack",
        matchedRule: `enterprise_stack:${sig}`,
        detail: `Rejected Tier-1 enterprise commerce stack signature ("${sig}").`,
        score: 0,
        platform: null,
        verticals: [],
        signals: [],
        hreflangCount,
      };
    }
  }

  // 4. Already-deployed GS1 Digital Link `/01/{gtin14}/(21|10)/...` DPP portal link
  const dppMatch = rawHtml.match(GS1_DPP_PORTAL_RE);
  if (dppMatch) {
    return {
      qualified: false,
      reason: "existing_gs1_dpp_portal",
      matchedRule: "gs1_digital_link:/01/",
      detail: `Target already exposes a live GS1 Digital Link Battery Passport URI (${dppMatch[0].trim().slice(0, 64)}).`,
      score: 0,
      platform: null,
      verticals: [],
      signals: [],
      hreflangCount,
    };
  }

  // 5. Compute SMB Priority Score (0..100)
  let score = 30;
  let platform = "custom-smb";
  const signals = [];
  const verticals = [];

  const isShopify =
    combinedLower.includes("cdn.shopify.com") ||
    combinedLower.includes("shopify.theme") ||
    Boolean(headerMap["x-shopid"]) ||
    Boolean(headerMap["x-shopify-stage"]);
  const isWooCommerce =
    combinedLower.includes("wp-content/plugins/woocommerce") ||
    combinedLower.includes("woocommerce-params") ||
    combinedLower.includes('class="woocommerce');
  const isShoplazza = combinedLower.includes("shoplazza");

  if (isShopify) {
    platform = "shopify";
    score += 25;
    signals.push("platform:shopify");
  } else if (isWooCommerce) {
    platform = "woocommerce";
    score += 25;
    signals.push("platform:woocommerce");
  } else if (isShoplazza) {
    platform = "shoplazza";
    score += 25;
    signals.push("platform:shoplazza");
  }

  const hostLower = String(domain || "").toLowerCase();
  const isTargetEuTld =
    hostLower.endsWith(".de") ||
    hostLower.endsWith(".eu") ||
    hostLower.endsWith(".at") ||
    hostLower.endsWith(".nl");
  const isGermanLang = /<html\b[^>]*\blang\s*=\s*["']de(?:-DE|-AT|-CH)?["']/i.test(rawHtml);

  if (isTargetEuTld) {
    score += 15;
    signals.push(`eu_tld:${hostLower.split(".").pop()}`);
  } else if (isGermanLang) {
    score += 10;
    signals.push("html_lang:de");
  }

  if (/\b(?:e-bike|ebike|pedelec|fahrradakku|akku)\b/i.test(rawHtml) || /\b\d{3,4}\s*wh\b/i.test(rawHtml)) {
    verticals.push("LMT_EBIKE");
    score += 15;
    signals.push("vertical:ebike_lmt");
  }

  if (/\b(?:balkonkraftwerk|heimspeicher|solarspeicher|speicher|lifepo4|lfp)\b/i.test(rawHtml) || /\b\d+(?:[.,]\d+)?\s*kwh\b/i.test(rawHtml)) {
    verticals.push("INDUSTRIAL_OVER_2KWH");
    score += 15;
    signals.push("vertical:balcony_home_storage");
  }

  if (/\b(?:powerstation|portable\s+power\s+station|solargenerator)\b/i.test(rawHtml)) {
    verticals.push("PORTABLE_UNDER_2KWH");
    score += 10;
    signals.push("vertical:portable_power_station");
  }

  score = Math.max(0, Math.min(100, score));

  return {
    qualified: true,
    reason: "qualified_smb_eu_energy",
    matchedRule: null,
    detail: "Passed Negative ICP Mandate & SMB EU energy pre-flight.",
    score,
    platform,
    verticals,
    signals,
    hreflangCount,
  };
}

async function readBoundedResponseText(response, maxBytes = MAX_PREFLIGHT_BYTES) {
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
 * Full two-stage SMB target qualifier:
 * 1. Synchronous (<5ms) SSRF + Enterprise Denylist rejection (ZERO network call!).
 * 2. Lightweight `fetch()` pre-flight (5,000ms timeout) rejecting public companies,
 *    >15 hreflang switchers, enterprise commerce stacks, and existing `/01/` DPP portals.
 */
export async function qualifySmbTarget(rawTarget, options = {}) {
  const startedAt = performance.now();
  const skippedLogPath =
    options.skippedLogPath !== undefined ? options.skippedLogPath : undefined;

  const syncCheck = checkEnterpriseDenylistSync(rawTarget);
  if (syncCheck.blocked) {
    const elapsedMs = Number((performance.now() - startedAt).toFixed(3));
    if (syncCheck.reason === "enterprise_denylist") {
      appendSkippedEnterpriseLog(
        {
          domain: syncCheck.hostname,
          reason: syncCheck.reason,
          matchedRule: syncCheck.matchedRule,
          detail: syncCheck.detail,
        },
        skippedLogPath
      );
    }
    return {
      qualified: false,
      skipped: true,
      domain: syncCheck.hostname,
      reason: syncCheck.reason,
      matchedRule: syncCheck.matchedRule,
      detail: syncCheck.detail,
      score: 0,
      platform: null,
      verticals: [],
      signals: [],
      elapsedMs,
    };
  }

  const domain = syncCheck.hostname;
  if (options.skipPreflight === true) {
    return {
      qualified: true,
      skipped: false,
      domain,
      url: syncCheck.normalizedUrl,
      reason: "passed_local_denylist",
      matchedRule: null,
      detail: "Passed synchronous enterprise denylist (pre-flight skipped by option).",
      score: 50,
      platform: "unknown",
      verticals: [],
      signals: ["local_denylist_only"],
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    };
  }

  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const timeoutMs = Math.min(
    Math.max(100, Number(options.timeoutMs) || DEFAULT_PREFLIGHT_TIMEOUT_MS),
    DEFAULT_PREFLIGHT_TIMEOUT_MS
  );

  let currentUrl = syncCheck.normalizedUrl;
  let response = null;

  for (let hop = 0; hop <= MAX_PREFLIGHT_REDIRECTS; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      response = await fetchFn(currentUrl, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
          "User-Agent": USER_AGENT,
        },
      });
    } catch (err) {
      clearTimeout(timer);
      const isAbort =
        err && (err.name === "AbortError" || err.name === "TimeoutError");
      return {
        qualified: false,
        skipped: true,
        domain,
        reason: isAbort ? "preflight_timeout" : "preflight_fetch_error",
        matchedRule: null,
        detail: isAbort
          ? `Pre-flight HTTP GET timed out after ${timeoutMs}ms.`
          : `Pre-flight HTTP GET failed: ${err?.message || String(err)}`,
        score: 0,
        platform: null,
        verticals: [],
        signals: [],
        elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
      };
    } finally {
      clearTimeout(timer);
    }

    if (response.status >= 300 && response.status < 400) {
      const loc = response.headers?.get?.("location");
      if (!loc) break;
      let nextUrl;
      try {
        nextUrl = new URL(loc, currentUrl).toString();
      } catch {
        return {
          qualified: false,
          skipped: true,
          domain,
          reason: "invalid_redirect",
          matchedRule: null,
          detail: "Malformed redirect Location header.",
          score: 0,
          platform: null,
          verticals: [],
          signals: [],
          elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
        };
      }

      // Re-check redirect target against BOTH SSRF and Enterprise Denylist!
      const redirectCheck = checkEnterpriseDenylistSync(nextUrl);
      if (redirectCheck.blocked) {
        if (redirectCheck.reason === "enterprise_denylist") {
          appendSkippedEnterpriseLog(
            {
              domain: redirectCheck.hostname,
              reason: "enterprise_denylist_redirect",
              matchedRule: redirectCheck.matchedRule,
              detail: `Domain "${domain}" redirected to denylisted enterprise "${redirectCheck.hostname}".`,
            },
            skippedLogPath
          );
        }
        return {
          qualified: false,
          skipped: true,
          domain,
          reason: redirectCheck.reason,
          matchedRule: redirectCheck.matchedRule,
          detail: redirectCheck.detail,
          score: 0,
          platform: null,
          verticals: [],
          signals: [],
          elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
        };
      }
      currentUrl = redirectCheck.normalizedUrl;
      continue;
    }
    break;
  }

  if (!response || response.status < 200 || response.status >= 400) {
    return {
      qualified: false,
      skipped: true,
      domain,
      reason: `preflight_http_${response ? response.status : "none"}`,
      matchedRule: null,
      detail: `Target returned HTTP ${response ? response.status : "no response"}.`,
      score: 0,
      platform: null,
      verticals: [],
      signals: [],
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    };
  }

  const html = await readBoundedResponseText(response);
  const evaluation = evaluateHtmlHeuristics(html, response.headers, domain);
  const elapsedMs = Number((performance.now() - startedAt).toFixed(3));

  if (!evaluation.qualified) {
    appendSkippedEnterpriseLog(
      {
        domain,
        reason: evaluation.reason,
        matchedRule: evaluation.matchedRule,
        detail: evaluation.detail,
      },
      skippedLogPath
    );
    return {
      qualified: false,
      skipped: true,
      domain,
      reason: evaluation.reason,
      matchedRule: evaluation.matchedRule,
      detail: evaluation.detail,
      score: 0,
      platform: null,
      verticals: [],
      signals: [],
      hreflangCount: evaluation.hreflangCount,
      elapsedMs,
    };
  }

  return {
    qualified: true,
    skipped: false,
    domain,
    url: currentUrl,
    reason: evaluation.reason,
    matchedRule: null,
    detail: evaluation.detail,
    score: evaluation.score,
    platform: evaluation.platform,
    verticals: evaluation.verticals,
    signals: evaluation.signals,
    hreflangCount: evaluation.hreflangCount,
    html,
    headers: normalizeHeadersRecord(response.headers),
    elapsedMs,
  };
}
