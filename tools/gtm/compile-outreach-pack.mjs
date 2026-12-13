#!/usr/bin/env node
/**
 * SiteReady AI — Plaintext Live-200 Outreach Compiler (`tools/gtm/compile-outreach-pack.mjs`)
 *
 * Governance & Anti-Spam Boundaries (`AGENTS.md` & `GEMINI.md`):
 * 1. STRICTLY LOCAL COMPILER: Generates founder-reviewed plain-text email drafts (`CN_HK` only)
 *    and LinkedIn connection/peer notes (`DE_EU` & `CN_HK`). NEVER auto-sends unsolicited emails
 *    or messages to external recipients.
 * 2. Primary Domain Protection: Hard-aborts non-zero whenever `OUTREACH_SENDER_DOMAIN` equals
 *    `agiscorecard.com` or any `*.agiscorecard.com` subdomain (even in `--dry-run`), and aborts
 *    outside `--dry-run` when `OUTREACH_SENDER_DOMAIN` is unset.
 * 3. Negative ICP Mandate: Unconditionally drops Tier-1/listed/unicorn enterprises via
 *    `checkEnterpriseDenylistSync` (`ecoflow.com`, `anker.com`, `ankersolix.com`, `sigenergy.com`, etc.).
 * 4. Live-200 Scorecard Gate: Performs `GET ${PROD_BASE_URL}/scorecard/eu-audit/${domain}` and
 *    verifies HTTP 200 + rendered violation markers before emitting any outreach draft.
 * 5. Statutory UWG § 7 Jurisdiction Split:
 *    - `CN_HK` (`EMAIL_AND_LINKEDIN`): plain-text, single-link, `< 180` characters peer alert.
 *    - `DE_EU` (`LINKEDIN_ONLY`): `< 300` characters DE/EN LinkedIn peer note ONLY, ZERO cold emails.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  ENTERPRISE_DENYLIST,
  checkEnterpriseDenylistSync,
} from "../siteready-lead-radar/qualify-smb-target.mjs";

export const FORBIDDEN_SENDER_ROOTS = Object.freeze(["agiscorecard.com"]);

export const DEFAULT_PROD_BASE_URL = "https://siteready.agiscorecard.com";
export const DEFAULT_DRY_RUN_SAMPLE_LEADS_PATH = "/tmp/siteready-gtm-sample-leads.json";
export const DEFAULT_DRY_RUN_OUT_PATH = "/tmp/siteready-gtm-outreach-pack.json";

const THIRD_PARTY_EU_REP_DOMAINS = new Set([
  "apex-ce.com",
  "apexcespecialists.com",
  "prolinx.eu",
  "prolinx-global.com",
  "euhob.com",
  "sun-gmbh.de",
  "sungmbh.com",
  "vishtec.com",
  "ecrep.eu",
  "ce-marking.eu",
  "kingsmead-service.com",
  "bellacocool.de",
  "cstar-eu.com",
  "vatglobal.com",
  "avaskgroup.com",
]);

const BLOCKED_EMAIL_LOCAL_PREFIXES = [
  "datenschutz",
  "privacy",
  "gdpr",
  "dpo",
  "legal",
  "abuse",
  "noreply",
  "no-reply",
  "jobs",
  "careers",
  "returns",
];

const BLOCKED_BRAND_TOKENS_LOWER = ENTERPRISE_DENYLIST.blocked_brand_tokens.map((t) =>
  String(t).toLowerCase()
);

const HTML_TAG_RE = /<\/?[a-z][a-z0-9-]*(\s[^>]*)?>/i;
const MARKDOWN_LINK_RE = /\[[^\]]+\]\(\s*https?:\/\//i;
const URL_GLOBAL_RE = /https?:\/\/[^\s<>"')]+/gi;

const LIVE_AUDIT_OUT_OF_SCOPE_RE =
  /Enterprise Out-of-Scope|Ungültige Domain-Kennung|Zero Enterprise Scan Executed/i;
const LIVE_AUDIT_FRAMEWORK_RE = /\b(?:BFSG|WCAG|2023\/1542)\b/i;
const LIVE_AUDIT_FINDING_RE =
  /(?:Cut\s*1|\d+\s*Fehler|\d+\s*(?:critical\s*)?violations?|violations?|critical|Lückenanalyse|Lücken|missing_reason|gap|Diagnose\s*·)/i;

export const BUILTIN_SAMPLE_LEADS = Object.freeze([
  {
    domain: "rheinvolt-ebike.de",
    brand_name: "RheinVolt Mobility",
    legal_entity: "Shenzhen RheinVolt New Energy Technology Co., Ltd.",
    entity_region: "CN_HK",
    sub_vertical: "EBIKE",
    contact_email: "b2b@rheinvolt-ebike.de",
    email_role: "b2b",
    linkedin_url: "https://www.linkedin.com/company/rheinvolt-ebike",
    flagship_sku: "RV-540WH",
    wcag_critical_count: 4,
    mx_valid: 1,
    audit_live_verified: 1,
    outreach_channel: "EMAIL_AND_LINKEDIN",
    outreach_status: "READY",
  },
  {
    domain: "solarbalkon-direkt.de",
    brand_name: "SolarBalkon Direkt",
    legal_entity: "Dongguan SolarBalkon Energy Storage Co., Ltd.",
    entity_region: "CN_HK",
    sub_vertical: "BALCONY_STORAGE",
    contact_email: "product@solarbalkon-direkt.de",
    email_role: "product",
    linkedin_url: "https://www.linkedin.com/company/solarbalkon-direkt",
    flagship_sku: "SB-2560LFP",
    wcag_critical_count: 3,
    mx_valid: 1,
    audit_live_verified: 1,
    outreach_channel: "EMAIL_AND_LINKEDIN",
    outreach_status: "READY",
  },
  {
    domain: "bavaria-pedelec.de",
    brand_name: "Bavaria Pedelec Manufaktur",
    legal_entity: "Bavaria Pedelec Manufaktur GmbH",
    entity_region: "DE_EU",
    sub_vertical: "EBIKE",
    contact_email: "info@bavaria-pedelec.de",
    email_role: "info",
    linkedin_url: "https://www.linkedin.com/company/bavaria-pedelec-manufaktur",
    flagship_sku: "BPM-630",
    wcag_critical_count: 5,
    mx_valid: 1,
    audit_live_verified: 1,
    outreach_channel: "LINKEDIN_ONLY",
    outreach_status: "READY",
  },
  {
    domain: "de.ecoflow.com",
    brand_name: "EcoFlow",
    legal_entity: "EcoFlow Inc.",
    entity_region: "CN_HK",
    sub_vertical: "PORTABLE_POWER",
    contact_email: "sales@ecoflow.com",
    flagship_sku: "DELTA-2",
    wcag_critical_count: 2,
    mx_valid: 1,
    outreach_channel: "BLOCKED",
    outreach_status: "NEW",
  },
]);

/**
 * Extracts all HTTP(S) URLs from a plaintext message body.
 */
export function extractUrlsFromText(text) {
  return String(text || "").match(URL_GLOBAL_RE) ?? [];
}

function normalizeCandidateSenderDomain(rawSenderDomain) {
  let clean = String(rawSenderDomain ?? "").trim().toLowerCase();
  if (!clean) return "";

  clean = clean.replace(/^mailto:/i, "");
  if (/^https?:\/\//i.test(clean)) {
    try {
      clean = new URL(clean).hostname.toLowerCase();
    } catch {
      // keep raw string for validation error below
    }
  }
  if (clean.includes("@")) {
    clean = clean.split("@").pop() ?? "";
  }
  clean = clean.split("/")[0].split(":")[0].replace(/^\.+|\.+$/g, "");
  return clean;
}

/**
 * Validates `OUTREACH_SENDER_DOMAIN` to protect primary fleet domain reputation.
 *
 * Rules:
 * - ALWAYS rejects `agiscorecard.com` and any `*.agiscorecard.com` subdomain (even in `--dry-run`).
 * - Rejects empty/missing `OUTREACH_SENDER_DOMAIN` unless `dryRun === true` (which defaults to
 *   `dryrun-unset.invalid` with a warning).
 */
export function validateOutreachSenderDomain(rawSenderDomain, options = {}) {
  const dryRun = Boolean(options.dryRun);
  const normalized = normalizeCandidateSenderDomain(rawSenderDomain);

  if (!normalized) {
    if (dryRun) {
      return {
        ok: true,
        senderDomain: "dryrun-unset.invalid",
        warning:
          "OUTREACH_SENDER_DOMAIN is unset in --dry-run; defaulted to non-routable dryrun-unset.invalid.",
      };
    }
    const err = new Error(
      "OUTREACH_SENDER_DOMAIN is required outside --dry-run (must be an isolated outreach domain, never agiscorecard.com)."
    );
    err.code = "MISSING_SENDER_DOMAIN";
    throw err;
  }

  for (const forbidden of FORBIDDEN_SENDER_ROOTS) {
    if (normalized === forbidden || normalized.endsWith(`.${forbidden}`)) {
      const err = new Error(
        `FORBIDDEN_SENDER_DOMAIN: OUTREACH_SENDER_DOMAIN="${normalized}" is blocked. Primary domain "${forbidden}" (and subdomains) must NEVER be used for cold outreach.`
      );
      err.code = "FORBIDDEN_SENDER_DOMAIN";
      throw err;
    }
  }

  if (
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
      normalized
    )
  ) {
    const err = new Error(
      `INVALID_SENDER_DOMAIN: OUTREACH_SENDER_DOMAIN="${normalized}" is not a valid multi-label domain.`
    );
    err.code = "INVALID_SENDER_DOMAIN";
    throw err;
  }

  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized.endsWith(".local")
  ) {
    const err = new Error(
      `INVALID_SENDER_DOMAIN: Localhost sender domain "${normalized}" is not permitted.`
    );
    err.code = "INVALID_SENDER_DOMAIN";
    throw err;
  }

  return {
    ok: true,
    senderDomain: normalized,
    warning: null,
  };
}

function normalizeLeadDomain(rawDomain) {
  const clean = String(rawDomain || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//i, "")
    .split("/")[0]
    .split(":")[0]
    .replace(/^www\./, "")
    .replace(/\.+$/, "");
  return clean;
}

function hasEnterpriseBrandTokenInMetadata(lead) {
  const haystack = `${lead?.brand_name || ""} ${lead?.legal_entity || ""}`.toLowerCase();
  if (!haystack.trim()) return null;
  if (haystack.includes("思格")) return "brand_token:思格";
  for (const token of BLOCKED_BRAND_TOKENS_LOWER) {
    if (!token || token.length < 3) continue;
    const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const wordRe = new RegExp(`(?:^|[^a-z0-9])${escaped}(?:$|[^a-z0-9])`, "i");
    if (wordRe.test(haystack)) {
      return `metadata_brand_token:${token}`;
    }
  }
  return null;
}

function isBlockedRecipientEmail(rawEmail) {
  const email = String(rawEmail || "").trim().toLowerCase();
  if (!email || !email.includes("@")) {
    return { blocked: true, reason: "missing_or_malformed_email" };
  }
  const [localPart, emailDomain] = email.split("@");
  if (!localPart || !emailDomain || !emailDomain.includes(".")) {
    return { blocked: true, reason: "missing_or_malformed_email" };
  }

  // Block enterprise-denylisted email domains
  const ent = checkEnterpriseDenylistSync(emailDomain);
  if (ent.blocked) {
    return { blocked: true, reason: "enterprise_email_domain" };
  }

  // Block 15 third-party EU Authorized Rep ("欧代") domains + subdomains
  for (const repDomain of THIRD_PARTY_EU_REP_DOMAINS) {
    if (emailDomain === repDomain || emailDomain.endsWith(`.${repDomain}`)) {
      return { blocked: true, reason: `third_party_eu_rep_email:${repDomain}` };
    }
  }

  // Block non-buyer GDPR/DPO/no-reply prefixes
  for (const prefix of BLOCKED_EMAIL_LOCAL_PREFIXES) {
    if (
      localPart === prefix ||
      localPart.startsWith(`${prefix}.`) ||
      localPart.startsWith(`${prefix}_`) ||
      localPart.startsWith(`${prefix}-`) ||
      localPart.startsWith(`${prefix}+`)
    ) {
      return { blocked: true, reason: `blocked_role_prefix:${prefix}` };
    }
  }

  return { blocked: false, reason: null, normalizedEmail: email };
}

/**
 * Compacts a raw SKU identifier into a clean URL-safe token so `?domain=...&sku=...&lock_mode=pre_cny`
 * stays crisp and never blows up the `< 180` character CN_HK plaintext ceiling.
 */
export function compactSkuSlug(rawSku, maxLen = 12) {
  const cleaned = String(rawSku || "DPP-SKU1")
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");
  const fallback = cleaned || "DPP-SKU1";
  return fallback.slice(0, Math.max(3, maxLen));
}

/**
 * Builds standard GA4 Default Channel Grouping lowercase outreach UTM query parameters.
 */
export function buildOutreachUtmParams({ cohortBucket = "battery_70", hookId = "cny_print", medium = "email" } = {}) {
  const bucket = cohortBucket === "digital_30" || cohortBucket === "PURE_DIGITAL_30" ? "digital_30" : "battery_70";
  const cleanHook = String(hookId || "cny_print")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "_")
    .replace(/^_+|_+$/g, "") || "cny_print";
  const cleanMedium = String(medium || "email").trim().toLowerCase();
  return `utm_source=siteready_outreach&utm_medium=${encodeURIComponent(cleanMedium)}&utm_campaign=eu_v4_${bucket}&utm_content=${encodeURIComponent(cleanHook)}`;
}

export function stripOutreachUtmFromText(text) {
  return String(text || "").replace(URL_GLOBAL_RE, (matchedUrl) => {
    try {
      const parsed = new URL(matchedUrl);
      for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]) {
        parsed.searchParams.delete(k);
      }
      return parsed.toString();
    } catch {
      return matchedUrl;
    }
  });
}

/**
 * Builds the single canonical pre-CNY scorecard URL carrying `domain`, `sku`, `lock_mode=pre_cny`,
 * and standardized GA4 lowercase UTMs (`utm_source=siteready_outreach&utm_medium=email&utm_campaign=eu_v4_{cohort_bucket}&utm_content={hook_id}`).
 */
export function buildPreCnyAuditUrl(prodBaseUrl, domain, rawSku, maxSkuLen = 12, utmOpts = {}) {
  const base = String(prodBaseUrl || DEFAULT_PROD_BASE_URL).replace(/\/+$/, "");
  const cleanDomain = normalizeLeadDomain(domain);
  const skuSlug = compactSkuSlug(rawSku, maxSkuLen);
  const hookAngle = utmOpts.hookAngle ? `&h=${encodeURIComponent(String(utmOpts.hookAngle).trim().toLowerCase())}` : "";
  const utmQuery = buildOutreachUtmParams({
    cohortBucket: utmOpts.cohortBucket ?? "battery_70",
    hookId: utmOpts.hookId ?? utmOpts.hookAngle ?? "cny_print",
    medium: utmOpts.medium ?? "email",
  });
  return `${base}/scorecard/eu-audit/${encodeURIComponent(cleanDomain)}?domain=${encodeURIComponent(
    cleanDomain
  )}&sku=${encodeURIComponent(skuSlug)}&lock_mode=pre_cny${hookAngle}&${utmQuery}`;
}

/**
 * Verifies that `${PROD_BASE_URL}/scorecard/eu-audit/${domain}` returns HTTP 200 AND contains
 * rendered 3-Cut violation/diagnostic markers (not 404, empty shell, or Enterprise Out-of-Scope).
 */
export async function verifyLiveAuditScorecard(domain, options = {}) {
  const cleanDomain = normalizeLeadDomain(domain);
  const prodBaseUrl = String(options.prodBaseUrl || DEFAULT_PROD_BASE_URL).replace(/\/+$/, "");
  const auditPageUrl = `${prodBaseUrl}/scorecard/eu-audit/${encodeURIComponent(cleanDomain)}`;
  const timeoutMs = Number(options.timeoutMs ?? 8_000);
  const fetchFn = options.fetchFn ?? globalThis.fetch;

  if (typeof fetchFn !== "function") {
    return {
      ok: false,
      status: 0,
      url: auditPageUrl,
      reason: "missing_fetch_implementation",
    };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchFn(auditPageUrl, {
      method: "GET",
      headers: {
        Accept: "text/html,application/xhtml+xml",
        "User-Agent":
          "FleetAnalyticsProbe/1.0 SiteReadyAI-OutreachCompiler/1.0 (+live-200-verification)",
        "X-SiteReady-Preflight": "1",
      },
      signal: controller.signal,
    });

    const html = typeof response.text === "function" ? await response.text() : "";
    const cfMitigated =
      typeof response?.headers?.get === "function"
        ? String(response.headers.get("cf-mitigated") ?? "")
        : "";
    const isWafChallenged =
      cfMitigated.toLowerCase().includes("challenge") ||
      /<title>\s*Just a moment\.\.\.\s*<\/title>/i.test(html.slice(0, 1200));

    if (isWafChallenged) {
      const snippet = html.replace(/\s+/g, " ").trim().slice(0, 240);
      return {
        ok: false,
        status: response.status,
        url: auditPageUrl,
        reason: "live_audit_waf_challenged",
        detail: `Cloudflare WAF Managed Challenge intercepted GET ${auditPageUrl} (HTTP ${response.status}): ${snippet}`,
        error_body: snippet,
      };
    }

    if (response.status !== 200) {
      const snippet = html.replace(/\s+/g, " ").trim().slice(0, 240) || "(empty body)";
      return {
        ok: false,
        status: response.status,
        url: auditPageUrl,
        reason: "live_audit_not_200",
        detail: `GET ${auditPageUrl} returned HTTP ${response.status}: ${snippet}`,
        error_body: snippet,
      };
    }

    if (!html || !html.trim()) {
      return {
        ok: false,
        status: 200,
        url: auditPageUrl,
        reason: "live_audit_empty_body",
      };
    }

    if (LIVE_AUDIT_OUT_OF_SCOPE_RE.test(html)) {
      return {
        ok: false,
        status: 200,
        url: auditPageUrl,
        reason: "live_audit_enterprise_out_of_scope",
      };
    }

    const hasFrameworkMarker = LIVE_AUDIT_FRAMEWORK_RE.test(html);
    const hasFindingMarker = LIVE_AUDIT_FINDING_RE.test(html);
    if (!hasFrameworkMarker || !hasFindingMarker) {
      return {
        ok: false,
        status: 200,
        url: auditPageUrl,
        reason: "live_audit_missing_violation_markers",
      };
    }

    return {
      ok: true,
      status: 200,
      url: auditPageUrl,
      reason: null,
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      url: auditPageUrl,
      reason: err?.name === "AbortError" ? "live_audit_timeout" : "live_audit_network_error",
      detail: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

function createDryRunScorecardFetch(leads) {
  const byDomain = new Map();
  for (const item of leads) {
    const d = normalizeLeadDomain(item?.domain);
    if (d) byDomain.set(d, item);
  }

  return async function dryRunFetch(url) {
    const parsed = new URL(String(url));
    const parts = parsed.pathname.split("/").filter(Boolean);
    const domain = decodeURIComponent(parts[parts.length - 1] || "").toLowerCase();
    const ent = checkEnterpriseDenylistSync(domain);
    if (ent.blocked) {
      return new Response(
        "<!DOCTYPE html><html><body><h1>Enterprise Out-of-Scope</h1></body></html>",
        { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
      );
    }

    const lead = byDomain.get(domain);
    if (lead?.simulate_live_status && lead.simulate_live_status !== 200) {
      return new Response("Not Found", { status: Number(lead.simulate_live_status) });
    }
    if (lead?.audit_live_verified === 0 || lead?.audit_live_verified === false) {
      return new Response("Not Found", { status: 404 });
    }

    const wcagErrors = Math.max(1, Number(lead?.wcag_critical_count ?? 3));
    const html = [
      "<!DOCTYPE html><html lang=\"de\"><body>",
      `<h1>${domain} — EU-Batteriepass (VO 2023/1542) & BFSG Diagnose</h1>`,
      `<section><span>Cut 1 · Barrierefreiheitsstärkungsgesetz (BFSG)</span>`,
      `<h2>WCAG 2.2 AA Storefront Check</h2>`,
      `<p>${wcagErrors} Fehler · VO 2023/1542 Lückenanalyse</p></section>`,
      "</body></html>",
    ].join("");
    return new Response(html, {
      status: 200,
      headers: { "content-type": "text/html; charset=utf-8" },
    });
  };
}

/**
 * Asserts strict plaintext, single-link, and max-character invariants on an emitted draft text.
 */
function assertPlaintextSingleLinkInvariant(text, maxCharsExclusive, label, options = {}) {
  if (HTML_TAG_RE.test(text) || MARKDOWN_LINK_RE.test(text)) {
    throw new Error(`${label} violated plain-text invariant (HTML or Markdown link detected).`);
  }
  const urls = extractUrlsFromText(text);
  if (urls.length !== 1) {
    throw new Error(`${label} violated single-link invariant (expected 1 URL, got ${urls.length}).`);
  }
  const measured = options.excludeUtmQuery ? stripOutreachUtmFromText(text) : text;
  const utf16Len = measured.length;
  const codePointLen = Array.from(measured).length;
  if (utf16Len >= maxCharsExclusive || codePointLen >= maxCharsExclusive) {
    throw new Error(
      `${label} violated < ${maxCharsExclusive} character limit (utf16=${utf16Len}, codePoints=${codePointLen}).`
    );
  }
}

/**
 * Compiles a `< 180` net-character, plain-text, single-link Chinese/English peer technical alert
 * for `CN_HK` exporters (`outreach_channel === 'EMAIL_AND_LINKEDIN'`) carrying standardized GA4 UTMs.
 *
 * Anchors:
 * - pre-Feb 6 CNY print-house cutoff (`2/6春节印厂`)
 * - Feb 18 EU Battery QR enforcement (`2/18欧盟电池QR`)
 * - `$79` own-domain CMYK K100 lock + `.zip` offline self-custody escape hatch + `$1499` EcoBack perk
 * - Single scorecard link carrying `domain=`, `sku=`, `lock_mode=pre_cny`, and standard GA4 UTMs.
 */
export function buildCnHkPlaintextDraft(lead, options = {}) {
  const domain = normalizeLeadDomain(lead.domain);
  const prodBaseUrl = options.prodBaseUrl || DEFAULT_PROD_BASE_URL;
  const senderDomain = options.senderDomain;
  const recipientCheck = isBlockedRecipientEmail(lead.contact_email);
  if (recipientCheck.blocked) {
    return null;
  }

  const cohortBucket =
    lead.cohort_track === "PURE_DIGITAL_30" || lead.cohort_bucket === "digital_30"
      ? "digital_30"
      : "battery_70";
  const hookId = lead.hook_angle || options.hookId || "cny_print";

  let auditUrl = buildPreCnyAuditUrl(prodBaseUrl, domain, lead.flagship_sku, 10, {
    cohortBucket,
    hookId,
    medium: "email",
  });
  if (stripOutreachUtmFromText(auditUrl).length > 142) {
    auditUrl = buildPreCnyAuditUrl(prodBaseUrl, domain, lead.flagship_sku, 4, {
      cohortBucket,
      hookId,
      medium: "email",
    });
  }

  const candidatePrefixes = [
    "Feb6春节印厂截单前锁Feb18欧盟电池QR:$79自有域名CMYK K100+.zip逃生舱+$1499 EcoBack ",
    "2/6春节印厂截单前锁2/18欧盟电池QR:$79自有域CMYK K100/.zip+$1499 EcoBack ",
    "2/6春节印厂前锁2/18欧盟电池QR:$79自有域CMYK/.zip+$1499EcoBack ",
    "2/6春节印厂锁2/18欧盟QR:$79自有域CMYK/.zip+$1499EcoBack ",
    "2/6印厂锁2/18欧标QR:$79CMYK/.zip/$1499EcoBack ",
    "2/6锁2/18欧标QR:$79CMYK/.zip/$1499 ",
    "2/6锁2/18QR:$79CMYK/.zip ",
  ];

  let body = "";
  for (const prefix of candidatePrefixes) {
    const candidate = `${prefix}${auditUrl}`;
    const netCandidate = stripOutreachUtmFromText(candidate);
    if (netCandidate.length < 180 && Array.from(netCandidate).length < 180) {
      body = candidate;
      break;
    }
  }

  if (!body) {
    throw new Error(
      `CN_HK_LENGTH_BUDGET_EXCEEDED: Unable to fit single URL (${auditUrl.length} chars) under 180 net characters for domain "${domain}".`
    );
  }

  assertPlaintextSingleLinkInvariant(body, 180, `CN_HK draft (${domain})`, {
    excludeUtmQuery: true,
  });

  const skuLabel = compactSkuSlug(lead.flagship_sku, 16);
  const subject = `[${domain}] 2/6春节印厂截单前 EU Battery QR (${skuLabel}) CMYK K100 预检`;

  return {
    domain,
    brand_name: String(lead.brand_name || domain),
    entity_region: "CN_HK",
    sub_vertical: String(lead.sub_vertical || "EBIKE"),
    channel: "PLAINTEXT_PEER_EMAIL",
    from: `eu-dpp-peer@${senderDomain}`,
    sender_domain: senderDomain,
    to: recipientCheck.normalizedEmail,
    subject,
    body,
    char_count: body.length,
    link_count: 1,
    audit_url: auditUrl,
    lock_mode: "pre_cny",
  };
}

/**
 * Compiles a `< 300` character DE/EN LinkedIn connection/peer note (no HTML, single scorecard link).
 * Used exclusively (`LINKEDIN_ONLY`, zero cold email) for `DE_EU` entities per German UWG § 7,
 * and optionally as a peer LinkedIn note for `CN_HK` leads when `linkedin_url` is available.
 */
export function buildDeEuLinkedinNote(lead, options = {}) {
  const domain = normalizeLeadDomain(lead.domain);
  const prodBaseUrl = options.prodBaseUrl || DEFAULT_PROD_BASE_URL;
  const entityRegion = String(lead.entity_region || "DE_EU");
  const wcagCount = Math.max(1, Number(lead.wcag_critical_count ?? 3));
  const cohortBucket =
    lead.cohort_track === "PURE_DIGITAL_30" || lead.cohort_bucket === "digital_30"
      ? "digital_30"
      : "battery_70";
  const hookId = lead.hook_angle || options.hookId || "linkedin_peer";

  let auditUrl = buildPreCnyAuditUrl(prodBaseUrl, domain, lead.flagship_sku, 10, {
    cohortBucket,
    hookId,
    medium: "social",
  });
  if (auditUrl.length > 235) {
    auditUrl = buildPreCnyAuditUrl(prodBaseUrl, domain, lead.flagship_sku, 4, {
      cohortBucket,
      hookId,
      medium: "social",
    });
  }

  const candidateTemplates =
    entityRegion === "CN_HK"
      ? [
          `Peer note (${domain}): Pre-Feb 6 CNY print cutoff for Feb 18 EU Battery QR (2023/1542) & BFSG (${wcagCount} checks). $79 own-domain CMYK K100 + .zip escape hatch + $1499 EcoBack perk: ${auditUrl}`,
          `Pre-Feb 6 CNY print lock for Feb 18 EU Battery QR & BFSG on ${domain} ($79 BYOC CMYK K100 + .zip): ${auditUrl}`,
          `EU Battery QR (Feb 18) & BFSG check for ${domain} ($79 CMYK + .zip): ${auditUrl}`,
          `EU Battery QR & BFSG ($79 CMYK/.zip): ${auditUrl}`,
          `EU DPP & BFSG ($79): ${auditUrl}`,
        ]
      : [
          `Kurzer Technik-Hinweis zu VO (EU) 2023/1542 (QR-Pflicht 18.02.) & BFSG für ${domain} (${wcagCount} DOM/DPP-Punkte): $79 eigene Domain CMYK K100 QR + .zip Self-Custody Escape Hatch. Diagnose: ${auditUrl}`,
          `Peer-Check zu VO 2023/1542 (18.02. Batterie-QR) & BFSG für ${domain} ($79 BYOC CMYK K100 + .zip Self-Custody): ${auditUrl}`,
          `VO 2023/1542 & BFSG Peer-Diagnose (${domain}, $79 CMYK K100 + .zip): ${auditUrl}`,
          `VO 2023/1542 & BFSG ($79 CMYK/.zip): ${auditUrl}`,
          `VO 2023/1542 & BFSG: ${auditUrl}`,
        ];

  let note = "";
  for (const candidate of candidateTemplates) {
    if (candidate.length < 300 && Array.from(candidate).length < 300) {
      note = candidate;
      break;
    }
  }

  if (!note) {
    throw new Error(
      `LINKEDIN_NOTE_LENGTH_EXCEEDED: Unable to fit LinkedIn note under 300 chars for "${domain}".`
    );
  }

  assertPlaintextSingleLinkInvariant(note, 300, `LinkedIn note (${domain})`);

  return {
    domain,
    brand_name: String(lead.brand_name || domain),
    entity_region: entityRegion,
    sub_vertical: String(lead.sub_vertical || "EBIKE"),
    channel: "LINKEDIN_PEER_NOTE",
    uwg_section_7_cold_email_blocked: entityRegion === "DE_EU",
    linkedin_url: lead.linkedin_url ? String(lead.linkedin_url) : null,
    note,
    char_count: note.length,
    link_count: 1,
    audit_url: auditUrl,
    lock_mode: "pre_cny",
  };
}

function escapeCsvCell(value) {
  const str = String(value ?? "");
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

function serializeColdEmailsCsv(emailDrafts) {
  const headers = [
    "domain",
    "entity_region",
    "sub_vertical",
    "from",
    "to",
    "subject",
    "body",
    "char_count",
    "audit_url",
  ];
  const lines = [headers.join(",")];
  for (const draft of emailDrafts) {
    // Defense-in-depth statutory guard: NEVER serialize DE_EU into cold email CSV
    if (draft.entity_region === "DE_EU") {
      throw new Error(
        `STATUTORY_UWG7_VIOLATION: Attempted to serialize DE_EU domain "${draft.domain}" into cold email CSV.`
      );
    }
    lines.push(
      [
        draft.domain,
        draft.entity_region,
        draft.sub_vertical,
        draft.from,
        draft.to,
        draft.subject,
        draft.body,
        draft.char_count,
        draft.audit_url,
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }
  return lines.join("\n");
}

function extractLeadArrayFromJsonPayload(parsed) {
  if (Array.isArray(parsed)) return parsed;
  if (parsed && typeof parsed === "object") {
    for (const key of ["leads", "qualifiedLeads", "qualified", "records", "items", "results"]) {
      if (Array.isArray(parsed[key])) return parsed[key];
    }
  }
  return [];
}

function loadInputLeads({ leads, inPath, dryRun }) {
  if (Array.isArray(leads)) {
    return { leads, source: "memory" };
  }

  if (inPath) {
    const resolved = path.resolve(inPath);
    const raw = fs.readFileSync(resolved, "utf8");
    const parsed = JSON.parse(raw);
    return { leads: extractLeadArrayFromJsonPayload(parsed), source: resolved };
  }

  if (dryRun && fs.existsSync(DEFAULT_DRY_RUN_SAMPLE_LEADS_PATH)) {
    try {
      const raw = fs.readFileSync(DEFAULT_DRY_RUN_SAMPLE_LEADS_PATH, "utf8");
      const parsed = JSON.parse(raw);
      const extracted = extractLeadArrayFromJsonPayload(parsed);
      if (extracted.length > 0) {
        return { leads: extracted, source: DEFAULT_DRY_RUN_SAMPLE_LEADS_PATH };
      }
    } catch {
      // Fall back deterministically to BUILTIN_SAMPLE_LEADS
    }
  }

  if (dryRun) {
    return { leads: [...BUILTIN_SAMPLE_LEADS], source: "builtin_dry_run_fixture" };
  }

  const err = new Error(
    "Missing input leads: pass --in <json_path> (or --dry-run to compile deterministic sample leads)."
  );
  err.code = "MISSING_INPUT_LEADS";
  throw err;
}

/**
 * Main compiler entry point: validates `OUTREACH_SENDER_DOMAIN`, filters Negative ICP enterprises,
 * enforces Live-200 violation-marker verification on `/scorecard/eu-audit/[domain]`, and emits
 * jurisdiction-routed plain-text drafts for manual founder review (NEVER auto-sending).
 */
export async function compileOutreachPack(options = {}) {
  const dryRun = Boolean(options.dryRun);
  const verifyRemote = Boolean(options.verifyRemote);
  const prodBaseUrl = String(
    options.prodBaseUrl ??
      process.env.PROD_BASE_URL ??
      process.env.APP_URL ??
      DEFAULT_PROD_BASE_URL
  ).replace(/\/+$/, "");

  let rawSenderDomain =
    options.senderDomain !== undefined ? options.senderDomain : process.env.OUTREACH_SENDER_DOMAIN;
  if (
    (rawSenderDomain === undefined || String(rawSenderDomain).trim() === "") &&
    options.senderDomain === undefined &&
    process.env.OUTREACH_FROM_EMAIL
  ) {
    const rawFrom = String(process.env.OUTREACH_FROM_EMAIL).trim();
    const angle = rawFrom.match(/<([^<>]+)>/);
    const addr = (angle ? angle[1] : rawFrom).trim();
    if (addr.includes("@")) {
      rawSenderDomain = addr.split("@").pop().trim();
    }
  }

  // 1. Primary Domain Reputation Guard (aborts even in --dry-run if agiscorecard.com is passed!)
  const validatedSender = validateOutreachSenderDomain(rawSenderDomain, { dryRun });

  // 2. Load candidate leads
  const { leads: rawLeads, source: inputSource } = loadInputLeads({
    leads: options.leads,
    inPath: options.inPath,
    dryRun,
  });

  const fetchFn =
    options.fetchFn ??
    (dryRun && !verifyRemote ? createDryRunScorecardFetch(rawLeads) : globalThis.fetch);

  const emailDrafts = [];
  const linkedinNotes = [];
  const rejected = [];
  const seenDomains = new Set();

  let rejectedEnterpriseCount = 0;
  let rejectedLive200Count = 0;
  let rejectedOtherCount = 0;

  for (const rawLead of rawLeads) {
    const rawDomain = String(rawLead?.domain || "").trim();
    const cleanDomain = normalizeLeadDomain(rawDomain);

    if (!cleanDomain) {
      rejectedOtherCount += 1;
      rejected.push({
        domain: rawDomain,
        reason: "invalid_domain",
        detail: "Empty or malformed domain.",
      });
      continue;
    }

    if (seenDomains.has(cleanDomain)) {
      continue;
    }
    seenDomains.add(cleanDomain);

    // 3. Negative ICP Hard Block (synchronous domain + brand metadata check BEFORE any network call)
    const enterpriseCheck = checkEnterpriseDenylistSync(cleanDomain);
    const metadataBrandHit = hasEnterpriseBrandTokenInMetadata(rawLead);
    if (enterpriseCheck.blocked || metadataBrandHit) {
      rejectedEnterpriseCount += 1;
      rejected.push({
        domain: cleanDomain,
        reason: "negative_icp_enterprise_denylist",
        matchedRule: enterpriseCheck.matchedRule ?? metadataBrandHit,
        detail:
          enterpriseCheck.detail ??
          `Blocked enterprise brand token "${metadataBrandHit}" in lead metadata.`,
      });
      continue;
    }

    const entityRegion = String(rawLead?.entity_region || "OTHER").toUpperCase();
    const outreachChannel = String(rawLead?.outreach_channel || "").toUpperCase();

    if (outreachChannel === "BLOCKED") {
      rejectedOtherCount += 1;
      rejected.push({
        domain: cleanDomain,
        reason: "channel_blocked",
        detail: "Lead outreach_channel is marked BLOCKED.",
      });
      continue;
    }

    if (
      rawLead?.outreach_status === "PAID_79" ||
      rawLead?.outreach_status === "PAID_ANNUAL"
    ) {
      rejectedOtherCount += 1;
      rejected.push({
        domain: cleanDomain,
        reason: "already_paid_customer",
        detail: `Lead already converted (${rawLead.outreach_status}); excluded from cold outreach.`,
      });
      continue;
    }

    // 4. Live-200 Verification Gate against `/scorecard/eu-audit/${domain}`
    const liveCheck = await verifyLiveAuditScorecard(cleanDomain, {
      prodBaseUrl,
      fetchFn,
      timeoutMs: options.timeoutMs,
    });

    if (!liveCheck.ok) {
      rejectedLive200Count += 1;
      rejected.push({
        domain: cleanDomain,
        reason: liveCheck.reason,
        status: liveCheck.status,
        url: liveCheck.url,
        detail: liveCheck.detail ?? `Scorecard verification failed (${liveCheck.reason}).`,
      });
      continue;
    }

    // 5. Jurisdiction-Specific Statutory Routing
    if (entityRegion === "DE_EU" || outreachChannel === "LINKEDIN_ONLY") {
      // German UWG § 7: ZERO cold email entries — emit <300-char LinkedIn peer note ONLY
      const note = buildDeEuLinkedinNote(
        { ...rawLead, domain: cleanDomain, entity_region: entityRegion === "CN_HK" ? "CN_HK" : "DE_EU" },
        { prodBaseUrl }
      );
      linkedinNotes.push(note);
      continue;
    }

    if (entityRegion === "CN_HK" && outreachChannel === "EMAIL_AND_LINKEDIN") {
      const emailDraft = buildCnHkPlaintextDraft(
        { ...rawLead, domain: cleanDomain },
        {
          prodBaseUrl,
          senderDomain: validatedSender.senderDomain,
        }
      );

      if (emailDraft) {
        emailDrafts.push(emailDraft);
      }

      if (rawLead?.linkedin_url || !emailDraft) {
        linkedinNotes.push(
          buildDeEuLinkedinNote(
            { ...rawLead, domain: cleanDomain, entity_region: "CN_HK" },
            { prodBaseUrl }
          )
        );
      }

      if (!emailDraft && !rawLead?.linkedin_url) {
        // Still emitted a LinkedIn manual-search peer note above, no cold email emitted
      }
      continue;
    }

    // Fallback for `OTHER` region: strictly LinkedIn peer note only (zero unsolicited cold email)
    linkedinNotes.push(
      buildDeEuLinkedinNote(
        { ...rawLead, domain: cleanDomain, entity_region: entityRegion },
        { prodBaseUrl }
      )
    );
  }

  const coldEmailsCsv = serializeColdEmailsCsv(emailDrafts);
  const deEuColdEmailCount = emailDrafts.filter((d) => d.entity_region === "DE_EU").length;

  const pack = {
    ok: true,
    generatedAt: new Date().toISOString(),
    dryRun,
    mode: "FOUNDER_REVIEW_LOCAL_ONLY",
    autoSendExecuted: false,
    inputSource,
    senderDomain: validatedSender.senderDomain,
    senderWarning: validatedSender.warning,
    prodBaseUrl,
    summary: {
      inputCount: rawLeads.length,
      compiledEmailCount: emailDrafts.length,
      compiledLinkedinCount: linkedinNotes.length,
      rejectedEnterpriseCount,
      rejectedLive200Count,
      rejectedOtherCount,
      deEuColdEmailCount,
    },
    emailDrafts,
    linkedinNotes,
    coldEmailsCsv,
    rejected,
  };

  if (options.outPath) {
    const targetPath = path.resolve(options.outPath);
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    fs.writeFileSync(targetPath, `${JSON.stringify(pack, null, 2)}\n`, "utf8");
  }

  if (options.csvOutPath) {
    const csvTarget = path.resolve(options.csvOutPath);
    fs.mkdirSync(path.dirname(csvTarget), { recursive: true });
    fs.writeFileSync(csvTarget, `${coldEmailsCsv}\n`, "utf8");
  }

  return pack;
}

function parseCliArgs(argv) {
  const opts = {
    dryRun: false,
    verifyRemote: false,
    inPath: undefined,
    outPath: undefined,
    csvOutPath: undefined,
    senderDomain: undefined,
    prodBaseUrl: undefined,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--verify-remote") {
      opts.verifyRemote = true;
    } else if (arg === "--in" && argv[i + 1]) {
      opts.inPath = argv[i + 1];
      i += 1;
    } else if (arg === "--out" && argv[i + 1]) {
      opts.outPath = argv[i + 1];
      i += 1;
    } else if (arg === "--csv-out" && argv[i + 1]) {
      opts.csvOutPath = argv[i + 1];
      i += 1;
    } else if (arg === "--sender-domain" && argv[i + 1]) {
      opts.senderDomain = argv[i + 1];
      i += 1;
    } else if (arg === "--prod-base-url" && argv[i + 1]) {
      opts.prodBaseUrl = argv[i + 1];
      i += 1;
    }
  }

  if (opts.dryRun && !opts.outPath) {
    opts.outPath = DEFAULT_DRY_RUN_OUT_PATH;
  }

  return opts;
}

async function runCli() {
  try {
    const cliOpts = parseCliArgs(process.argv.slice(2));
    const pack = await compileOutreachPack(cliOpts);
    if (pack.senderWarning) {
      process.stderr.write(`[compile-outreach-pack] WARN: ${pack.senderWarning}\n`);
    }
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: pack.ok,
          dryRun: pack.dryRun,
          mode: pack.mode,
          autoSendExecuted: pack.autoSendExecuted,
          senderDomain: pack.senderDomain,
          inputSource: pack.inputSource,
          outPath: cliOpts.outPath ?? null,
          summary: pack.summary,
          sampleEmailDraft: pack.emailDrafts[0] ?? null,
          sampleLinkedinNote: pack.linkedinNotes[0] ?? null,
        },
        null,
        2
      )}\n`
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[compile-outreach-pack] ABORT: ${message}\n`);
    process.exitCode = 1;
  }
}

const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  runCli();
}
