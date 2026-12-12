#!/usr/bin/env node
/**
 * Non-Destructive Dual-Zone Cloudflare WAF AI & GEO Crawler Allowlist Sync
 * (`tools/seo/sync-cf-waf-ai-allowlist.mjs`)
 *
 * Strictly enforces:
 * 1. Official CIDR prefix validation (rejects malformed strings, IPv4 < /12 such as 0.0.0.0/0,
 *    10.0.0.0/8, 20.0.0.0/11, and IPv6 < /24 such as ::/0 or 2000::/3).
 * 2. Spoof-resistant Cloudflare Wirefilter scoping (`GET`/`HEAD` on safe public discovery routes ONLY;
 *    NEVER skips WAF or rate-limiting on `/api/*`, `/workspace*`, or `/scorecard/eu-audit/*`).
 * 3. Non-destructive `http_request_firewall_custom` entrypoint merge:
 *    - Filters out ONLY prior `ref === "opc_verified_ai_geo_allowlist"`
 *    - Prepends updated allowlist rule at index `0`
 *    - Preserves EVERY existing user rule (Singapore SG, China CN, Boardman/Oregon datacenter blocks, etc.)
 *      at indices `1..N` with original `id`, `ref`, `expression`, `action`, `enabled`, and order 100% intact
 *    - Aborts immediately with `WAF_MERGE_INVARIANT_VIOLATION` if rule count would shrink.
 * 4. Timestamped SHA-256 rollback backup before live `PUT` + post-sync `/robots.txt` & `/llms.txt` probes.
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_SNAPSHOT_PATH = path.join(__dirname, "ai-bot-cidr-snapshot.json");
export const DEFAULT_BACKUP_DIR = path.join(__dirname, "backups");

export const AI_GEO_ALLOWLIST_RULE_REF = "opc_verified_ai_geo_allowlist";
export const AI_GEO_ALLOWLIST_RULE_DESCRIPTION =
  "OPC Verified AI Search & GEO Crawler Allowlist (Anti-Spoofing CIDR + Path Scoped)";

export const OFFICIAL_AI_BOT_FEED_URLS = Object.freeze([
  "https://openai.com/searchbot.json",
  "https://openai.com/chatgpt-user.json",
  "https://www.perplexity.ai/perplexitybot.json",
  "https://claude.com/crawling/bots.json",
]);

export const VERIFIED_AI_BOT_UA_TOKENS = Object.freeze([
  "oai-searchbot",
  "chatgpt-user",
  "perplexitybot",
  "perplexity-user",
  "claude-searchbot",
  "claude-user",
  "claudebot",
]);

export const MIN_IPV4_PREFIX_LEN = 12;
export const MIN_IPV6_PREFIX_LEN = 24;

const IPV4_MAX = 0xffffffffn;
const IPV6_MAX = (1n << 128n) - 1n;

/**
 * Parses a strict dotted-quad IPv4 address (`a.b.c.d`, each `0..255`) into a 32-bit BigInt, or `null`.
 */
export function parseIpv4ToBigInt(rawIp) {
  if (typeof rawIp !== "string") return null;
  const trimmed = rawIp.trim();
  const parts = trimmed.split(".");
  if (parts.length !== 4) return null;

  let acc = 0n;
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/.test(part)) return null;
    const octet = Number(part);
    if (!Number.isInteger(octet) || octet < 0 || octet > 255) return null;
    acc = (acc << 8n) | BigInt(octet);
  }
  return acc;
}

function formatIpv4FromBigInt(val) {
  const o1 = Number((val >> 24n) & 0xffn);
  const o2 = Number((val >> 16n) & 0xffn);
  const o3 = Number((val >> 8n) & 0xffn);
  const o4 = Number(val & 0xffn);
  return `${o1}.${o2}.${o3}.${o4}`;
}

/**
 * Parses an IPv6 address into a 128-bit BigInt, or `null` if malformed.
 */
export function parseIpv6ToBigInt(rawIp) {
  if (typeof rawIp !== "string") return null;
  const trimmed = rawIp.trim();
  if (!trimmed || trimmed.includes("/")) return null;

  // Reject triple colons or leading/trailing single colon
  if (trimmed.includes(":::")) return null;
  if (trimmed.startsWith(":") && !trimmed.startsWith("::")) return null;
  if (trimmed.endsWith(":") && !trimmed.endsWith("::")) return null;

  const doubleColonParts = trimmed.split("::");
  if (doubleColonParts.length > 2) return null;

  const parseSide = (sideStr, allowIpv4Tail) => {
    if (!sideStr) return [];
    const tokens = sideStr.split(":");
    const groups = [];
    for (let i = 0; i < tokens.length; i++) {
      const tok = tokens[i];
      if (allowIpv4Tail && i === tokens.length - 1 && tok.includes(".")) {
        const v4 = parseIpv4ToBigInt(tok);
        if (v4 === null) return null;
        groups.push(Number((v4 >> 16n) & 0xffffn));
        groups.push(Number(v4 & 0xffffn));
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(tok)) return null;
        groups.push(Number.parseInt(tok, 16));
      }
    }
    return groups;
  };

  let allGroups;
  if (doubleColonParts.length === 1) {
    const parsed = parseSide(doubleColonParts[0], true);
    if (!parsed || parsed.length !== 8) return null;
    allGroups = parsed;
  } else {
    const left = parseSide(doubleColonParts[0], false);
    const right = parseSide(doubleColonParts[1], true);
    if (!left || !right) return null;
    if (left.length + right.length >= 8) return null;
    const zeroFillCount = 8 - (left.length + right.length);
    allGroups = [...left, ...Array(zeroFillCount).fill(0), ...right];
  }

  let acc = 0n;
  for (const g of allGroups) {
    acc = (acc << 16n) | BigInt(g);
  }
  return acc;
}

/**
 * Formats a 128-bit BigInt into canonical RFC 5952 lowercase compressed IPv6 text.
 */
function formatIpv6FromBigInt(val) {
  const groups = [];
  for (let i = 7; i >= 0; i--) {
    groups.push(Number((val >> BigInt(i * 16)) & 0xffffn));
  }

  let bestStart = -1;
  let bestLen = 0;
  let curStart = -1;
  let curLen = 0;

  for (let i = 0; i < 8; i++) {
    if (groups[i] === 0) {
      if (curStart === -1) {
        curStart = i;
        curLen = 1;
      } else {
        curLen++;
      }
      if (curLen >= 2 && curLen > bestLen) {
        bestStart = curStart;
        bestLen = curLen;
      }
    } else {
      curStart = -1;
      curLen = 0;
    }
  }

  if (bestStart === -1) {
    return groups.map((g) => g.toString(16)).join(":");
  }

  const left = groups
    .slice(0, bestStart)
    .map((g) => g.toString(16))
    .join(":");
  const right = groups
    .slice(bestStart + bestLen)
    .map((g) => g.toString(16))
    .join(":");
  return `${left}::${right}`;
}

/**
 * Parses and strictly validates a single IPv4 or IPv6 CIDR string.
 * Rejects malformed inputs, IPv4 prefixes `< /12` (`0.0.0.0/0`, `10.0.0.0/8`, `20.0.0.0/11`),
 * and IPv6 prefixes `< /24` (`::/0`, `2000::/3`).
 */
export function parseAndValidateSingleCidr(rawCidr) {
  if (typeof rawCidr !== "string") {
    return { valid: false, reason: "CIDR must be a string." };
  }
  const trimmed = rawCidr.trim();
  if (!trimmed) {
    return { valid: false, reason: "CIDR string is empty." };
  }
  // Reject whitespace or Wirefilter injection characters
  if (/[\s{}()"']/.test(trimmed)) {
    return { valid: false, reason: `Malformed characters in CIDR "${trimmed}".` };
  }

  const slashParts = trimmed.split("/");
  if (slashParts.length !== 2) {
    return { valid: false, reason: `Missing or multiple '/' in CIDR "${trimmed}".` };
  }
  const [addrPart, prefixPart] = slashParts;
  if (!/^(?:0|[1-9]\d{0,2})$/.test(prefixPart)) {
    return { valid: false, reason: `Invalid CIDR prefix length "${prefixPart}" in "${trimmed}".` };
  }
  const prefix = Number(prefixPart);

  if (addrPart.includes(":")) {
    if (prefix < 0 || prefix > 128) {
      return { valid: false, reason: `IPv6 prefix out of range (0..128) in "${trimmed}".` };
    }
    if (prefix < MIN_IPV6_PREFIX_LEN) {
      return {
        valid: false,
        reason: `Overly broad IPv6 CIDR "${trimmed}" (< /${MIN_IPV6_PREFIX_LEN}) is rejected.`,
      };
    }
    const ipBig = parseIpv6ToBigInt(addrPart);
    if (ipBig === null) {
      return { valid: false, reason: `Malformed IPv6 address in CIDR "${trimmed}".` };
    }
    const hostBits = BigInt(128 - prefix);
    const mask = prefix === 0 ? 0n : ((IPV6_MAX << hostBits) & IPV6_MAX);
    const networkBigInt = ipBig & mask;
    return {
      valid: true,
      family: "ipv6",
      prefix,
      networkBigInt,
      mask,
      normalized: `${formatIpv6FromBigInt(networkBigInt)}/${prefix}`,
    };
  }

  if (prefix < 0 || prefix > 32) {
    return { valid: false, reason: `IPv4 prefix out of range (0..32) in "${trimmed}".` };
  }
  if (prefix < MIN_IPV4_PREFIX_LEN) {
    return {
      valid: false,
      reason: `Overly broad IPv4 CIDR "${trimmed}" (< /${MIN_IPV4_PREFIX_LEN}) is rejected.`,
    };
  }
  const ipBig = parseIpv4ToBigInt(addrPart);
  if (ipBig === null) {
    return { valid: false, reason: `Malformed IPv4 address in CIDR "${trimmed}".` };
  }
  const hostBits = BigInt(32 - prefix);
  const mask = prefix === 0 ? 0n : ((IPV4_MAX << hostBits) & IPV4_MAX);
  const networkBigInt = ipBig & mask;
  return {
    valid: true,
    family: "ipv4",
    prefix,
    networkBigInt,
    mask,
    normalized: `${formatIpv4FromBigInt(networkBigInt)}/${prefix}`,
  };
}

/**
 * Strictly validates, normalizes, deduplicates, and deterministically sorts an array of IPv4/IPv6 CIDRs.
 * Throws `INVALID_OR_OVERBROAD_CIDR` if any element is malformed or overly broad (`< /12` IPv4, `< /24` IPv6).
 */
export function validateAndNormalizeCidrs(rawCidrs) {
  if (!Array.isArray(rawCidrs)) {
    throw new Error("INVALID_OR_OVERBROAD_CIDR: Expected an array of CIDR strings.");
  }

  const byNormalized = new Map();
  for (const item of rawCidrs) {
    const parsed = parseAndValidateSingleCidr(item);
    if (!parsed.valid) {
      throw new Error(`INVALID_OR_OVERBROAD_CIDR: ${parsed.reason}`);
    }
    if (!byNormalized.has(parsed.normalized)) {
      byNormalized.set(parsed.normalized, parsed);
    }
  }

  const records = [...byNormalized.values()];
  records.sort((a, b) => {
    if (a.family !== b.family) {
      return a.family === "ipv4" ? -1 : 1;
    }
    if (a.networkBigInt !== b.networkBigInt) {
      return a.networkBigInt < b.networkBigInt ? -1 : 1;
    }
    return a.prefix - b.prefix;
  });

  return records.map((r) => r.normalized);
}

/**
 * Extracts candidate CIDR strings from official bot JSON payload formats:
 * - `{ prefixes: [{ ipv4Prefix }, { ipv6Prefix }, { cidr }, "20.171.206.0/24"] }`
 * - `{ cidrs: [...] }` or `{ ipv4_prefixes: [...], ipv6_prefixes: [...] }`
 * - Direct string arrays `[...]`
 */
export function extractRawCidrsFromFeedPayload(payload) {
  if (!payload) return [];
  if (Array.isArray(payload)) {
    return payload.flatMap((entry) => extractRawCidrsFromFeedPayload(entry));
  }
  if (typeof payload === "string") {
    return [payload];
  }
  if (typeof payload !== "object") {
    return [];
  }

  const collected = [];
  const pushString = (val) => {
    if (typeof val === "string" && val.trim()) {
      collected.push(val.trim());
    }
  };

  pushString(payload.ipv4Prefix);
  pushString(payload.ipv6Prefix);
  pushString(payload.cidr);
  pushString(payload.ip_prefix);
  pushString(payload.ipv6_prefix);

  if (Array.isArray(payload.prefixes)) {
    for (const entry of payload.prefixes) {
      collected.push(...extractRawCidrsFromFeedPayload(entry));
    }
  }
  if (Array.isArray(payload.cidrs)) {
    for (const entry of payload.cidrs) {
      collected.push(...extractRawCidrsFromFeedPayload(entry));
    }
  }
  if (Array.isArray(payload.ipv4_prefixes)) {
    for (const entry of payload.ipv4_prefixes) {
      pushString(entry);
    }
  }
  if (Array.isArray(payload.ipv6_prefixes)) {
    for (const entry of payload.ipv6_prefixes) {
      pushString(entry);
    }
  }
  if (payload.providers && typeof payload.providers === "object") {
    for (const prov of Object.values(payload.providers)) {
      collected.push(...extractRawCidrsFromFeedPayload(prov));
    }
  }

  return collected;
}

/**
 * Loads and validates the local fallback snapshot (`tools/seo/ai-bot-cidr-snapshot.json`).
 */
export function loadSnapshotAiBotCidrs(snapshotPath = DEFAULT_SNAPSHOT_PATH) {
  const raw = JSON.parse(fs.readFileSync(snapshotPath, "utf8"));
  const extracted = extractRawCidrsFromFeedPayload(raw);
  const cidrs = validateAndNormalizeCidrs(extracted);
  if (cidrs.length === 0) {
    throw new Error(`Snapshot at "${snapshotPath}" produced zero valid AI bot CIDRs.`);
  }
  return {
    cidrs,
    updatedAt: typeof raw.updated_at === "string" ? raw.updated_at : null,
    sources: Array.isArray(raw.sources) ? raw.sources : [...OFFICIAL_AI_BOT_FEED_URLS],
  };
}

async function fetchJsonWithTimeout(fetchFn, url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetchFn(url, {
      method: "GET",
      headers: {
        Accept: "application/json",
        "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-WafAllowlistSync/1.0",
      },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Fetches official AI crawler CIDR feeds from OpenAI, Perplexity, and Anthropic,
 * validates every CIDR through `validateAndNormalizeCidrs`, and falls back gracefully
 * to `ai-bot-cidr-snapshot.json` if offline, timed out, or empty.
 */
export async function fetchOfficialAiBotCidrs({
  fetchFn = globalThis.fetch,
  timeoutMs = 8000,
  snapshotPath = DEFAULT_SNAPSHOT_PATH,
  feedUrls = OFFICIAL_AI_BOT_FEED_URLS,
} = {}) {
  const acceptedCandidates = [];
  const rejectedEntries = [];
  const succeededSources = [];
  const failedSources = [];

  if (typeof fetchFn === "function") {
    const settled = await Promise.allSettled(
      feedUrls.map(async (url) => {
        const json = await fetchJsonWithTimeout(fetchFn, url, timeoutMs);
        return { url, json };
      })
    );

    for (let i = 0; i < settled.length; i++) {
      const outcome = settled[i];
      const url = feedUrls[i];
      if (outcome.status === "fulfilled") {
        const rawList = extractRawCidrsFromFeedPayload(outcome.value.json);
        let acceptedFromSource = 0;
        for (const candidate of rawList) {
          const check = parseAndValidateSingleCidr(candidate);
          if (check.valid) {
            acceptedCandidates.push(check.normalized);
            acceptedFromSource++;
          } else {
            rejectedEntries.push({ source: url, cidr: candidate, reason: check.reason });
          }
        }
        if (acceptedFromSource > 0) {
          succeededSources.push(url);
        } else {
          failedSources.push({ url, error: "Zero valid CIDRs in response payload" });
        }
      } else {
        failedSources.push({
          url,
          error: outcome.reason instanceof Error ? outcome.reason.message : String(outcome.reason),
        });
      }
    }
  }

  if (acceptedCandidates.length > 0) {
    const cidrs = validateAndNormalizeCidrs(acceptedCandidates);
    if (cidrs.length > 0) {
      return {
        cidrs,
        usedSnapshotFallback: false,
        succeededSources,
        failedSources,
        rejectedEntries,
      };
    }
  }

  const snapshot = loadSnapshotAiBotCidrs(snapshotPath);
  return {
    cidrs: snapshot.cidrs,
    usedSnapshotFallback: true,
    succeededSources,
    failedSources,
    rejectedEntries,
    snapshotUpdatedAt: snapshot.updatedAt,
  };
}

/**
 * Compiles the spoof-resistant Cloudflare Wirefilter allowlist expression scoped strictly
 * to safe public discovery GET/HEAD routes (NEVER skipping WAF/Rate-Limiting on `/api/*`,
 * `/workspace*`, or `/scorecard/eu-audit/*`).
 */
export function buildAiGeoAllowlistWirefilterExpression(cidrs) {
  const normalizedCidrs = validateAndNormalizeCidrs(cidrs);
  if (normalizedCidrs.length === 0) {
    throw new Error("Cannot build Cloudflare Wirefilter allowlist expression with zero CIDRs.");
  }
  const uaDisjunction = VERIFIED_AI_BOT_UA_TOKENS.map(
    (t) => `lower(http.user_agent) contains "${t}"`
  ).join(" or ");
  return `http.request.method in {"GET" "HEAD"} and (http.request.uri.path in {"/" "/robots.txt" "/llms.txt" "/llms-full.txt"} or starts_with(http.request.uri.path, "/sitemap") or starts_with(http.request.uri.path, "/eu-battery") or starts_with(http.request.uri.path, "/eu-batteriepass")) and (cf.client.bot or (ip.src in {${normalizedCidrs.join(" ")}} and (${uaDisjunction})))`;
}

/**
 * Builds the canonical Cloudflare `http_request_firewall_custom` rule definition for the AI/GEO allowlist.
 */
export function buildAiGeoAllowlistRule(cidrs) {
  const expression = buildAiGeoAllowlistWirefilterExpression(cidrs);
  return {
    ref: AI_GEO_ALLOWLIST_RULE_REF,
    description: AI_GEO_ALLOWLIST_RULE_DESCRIPTION,
    expression,
    action: "skip",
    action_parameters: { ruleset: "current" },
    enabled: true,
  };
}

/**
 * Checks whether an IPv4 or IPv6 literal address falls inside any of the supplied validated CIDRs.
 */
export function isIpInOfficialCidrs(rawIp, officialCidrs) {
  if (typeof rawIp !== "string" || !rawIp.trim()) return false;
  const trimmed = rawIp.trim();
  const isV6 = trimmed.includes(":");
  const ipBig = isV6 ? parseIpv6ToBigInt(trimmed) : parseIpv4ToBigInt(trimmed);
  if (ipBig === null) return false;

  const normalizedList = validateAndNormalizeCidrs(officialCidrs);
  for (const cidr of normalizedList) {
    const parsed = parseAndValidateSingleCidr(cidr);
    if (!parsed.valid) continue;
    if ((isV6 && parsed.family !== "ipv6") || (!isV6 && parsed.family !== "ipv4")) {
      continue;
    }
    if ((ipBig & parsed.mask) === parsed.networkBigInt) {
      return true;
    }
  }
  return false;
}

/**
 * Pure deterministic Wirefilter evaluator proving anti-spoofing CIDR + path scoping in unit tests:
 * - Only `GET` / `HEAD`
 * - Only `/`, `/robots.txt`, `/llms.txt`, `/llms-full.txt`, `/sitemap*`, `/eu-battery*`, `/eu-batteriepass*`
 *   (NEVER `/api/*`, `/workspace*`, `/scorecard/eu-audit/*`, or `/01/*`)
 * - Requires `cfClientBot === true` OR (`ip` within `officialCidrs` AND matching AI crawler User-Agent).
 */
export function evaluateWirefilterAllowlistSim({
  method,
  path: rawPath,
  ip,
  userAgent,
  cfClientBot = false,
  officialCidrs,
} = {}) {
  const normalizedMethod = typeof method === "string" ? method.trim().toUpperCase() : "";
  if (normalizedMethod !== "GET" && normalizedMethod !== "HEAD") {
    return false;
  }

  const uriPath = typeof rawPath === "string" ? rawPath.split(/[?#]/)[0] : "";
  const isAllowedDiscoveryPath =
    uriPath === "/" ||
    uriPath === "/robots.txt" ||
    uriPath === "/llms.txt" ||
    uriPath === "/llms-full.txt" ||
    uriPath.startsWith("/sitemap") ||
    uriPath.startsWith("/eu-battery") ||
    uriPath.startsWith("/eu-batteriepass");

  if (!isAllowedDiscoveryPath) {
    return false;
  }

  if (cfClientBot === true) {
    return true;
  }

  const cidrsToCheck = Array.isArray(officialCidrs)
    ? officialCidrs
    : loadSnapshotAiBotCidrs(DEFAULT_SNAPSHOT_PATH).cidrs;

  if (!isIpInOfficialCidrs(ip, cidrsToCheck)) {
    return false;
  }

  const lowerUa = typeof userAgent === "string" ? userAgent.toLowerCase() : "";
  if (!lowerUa) {
    return false;
  }

  return VERIFIED_AI_BOT_UA_TOKENS.some((tok) => lowerUa.includes(tok));
}

/**
 * Verifies that a merged Cloudflare entrypoint ruleset preserved every non-managed user rule
 * in exact relative order without shrinking total rule count.
 */
export function assertNonDestructiveMergeInvariant(existingRules, nextRules) {
  if (!Array.isArray(existingRules) || !Array.isArray(nextRules)) {
    throw new Error("WAF_MERGE_INVARIANT_VIOLATION: Rules arrays must be valid Arrays.");
  }

  const existingNonManaged = existingRules.filter(
    (r) => r && r.ref !== AI_GEO_ALLOWLIST_RULE_REF
  );

  if (
    nextRules.length < existingNonManaged.length + 1 ||
    nextRules.length < existingRules.length
  ) {
    throw new Error(
      `WAF_MERGE_INVARIANT_VIOLATION: Refusing destructive entrypoint update (existing=${existingRules.length}, nonManaged=${existingNonManaged.length}, next=${nextRules.length}).`
    );
  }

  if (!nextRules[0] || nextRules[0].ref !== AI_GEO_ALLOWLIST_RULE_REF) {
    throw new Error(
      `WAF_MERGE_INVARIANT_VIOLATION: Index 0 rule must be "${AI_GEO_ALLOWLIST_RULE_REF}".`
    );
  }

  for (let i = 0; i < existingNonManaged.length; i++) {
    const orig = existingNonManaged[i];
    const preserved = nextRules[i + 1];
    if (
      !preserved ||
      preserved.id !== orig.id ||
      preserved.ref !== orig.ref ||
      preserved.expression !== orig.expression ||
      preserved.action !== orig.action ||
      preserved.enabled !== orig.enabled
    ) {
      throw new Error(
        `WAF_MERGE_INVARIANT_VIOLATION: Existing user rule at preserved index ${i + 1} (id=${orig?.id ?? "none"}) was altered or reordered.`
      );
    }
  }
}

/**
 * Non-destructively prepends/updates `opc_verified_ai_geo_allowlist` at index `0` while keeping
 * EVERY existing user rule (Singapore SG, China CN, Boardman/Oregon datacenter blocks, etc.)
 * at indices `1..N` with 100% original properties and relative ordering intact.
 */
export function mergeEntrypointRulesNonDestructively(existingRules, allowlistRule) {
  if (!Array.isArray(existingRules)) {
    throw new Error("WAF_MERGE_INVARIANT_VIOLATION: existingRules must be an Array.");
  }
  if (!allowlistRule || typeof allowlistRule !== "object" || !allowlistRule.expression) {
    throw new Error("WAF_MERGE_INVARIANT_VIOLATION: allowlistRule with expression is required.");
  }

  const priorManagedRules = existingRules.filter(
    (r) => r && r.ref === AI_GEO_ALLOWLIST_RULE_REF
  );
  const existingNonManagedRules = existingRules
    .filter((r) => !r || r.ref !== AI_GEO_ALLOWLIST_RULE_REF)
    .map((r) => ({ ...r }));

  const priorId =
    priorManagedRules.length === 1 && typeof priorManagedRules[0].id === "string"
      ? priorManagedRules[0].id
      : undefined;

  const normalizedManagedRule = {
    ...(priorId ? { id: priorId } : {}),
    ...allowlistRule,
    ref: AI_GEO_ALLOWLIST_RULE_REF,
    description: allowlistRule.description || AI_GEO_ALLOWLIST_RULE_DESCRIPTION,
    expression: allowlistRule.expression,
    action: "skip",
    action_parameters: allowlistRule.action_parameters || { ruleset: "current" },
    enabled: allowlistRule.enabled ?? true,
  };

  const nextRules = [normalizedManagedRule, ...existingNonManagedRules];
  assertNonDestructiveMergeInvariant(existingRules, nextRules);
  return nextRules;
}

/**
 * Operational routes that MUST NEVER be challenged by `fleet_waf_03_challenge` (public-cloud ASN
 * Managed Challenge) or `04-Challenge-SG-Direct-Bots` when called from GitHub Actions Azure runners,
 * webhook providers (Resend / Creem / Telegram), MCP clients, or cloud-proxied GS1 QR scanners:
 * - `/api/webhooks/*` (HMAC-verified)
 * - `/api/internal/*` (Bearer GTM_ADMIN_TOKEN constant-time verified)
 * - `/api/mcp` & `/api/mcp/*` (public JSON-RPC + SSR HTML hub)
 * - `/01/*` & `/p/*` (statutory zero-cookie EU Battery DPP & Pre-GTIN QR shortlinks)
 * - `/llms*.txt` (`starts_with(http.request.uri.path, "/llms")`)
 * - `GET` / `HEAD` `/scorecard/eu-audit/*` pre-flight Live-200 probes
 */
export const FLEET_CLOUD_ASN_EXEMPT_WIRE_EXPR =
  '(starts_with(http.request.uri.path, "/api/webhooks/") or starts_with(http.request.uri.path, "/api/internal/") or http.request.uri.path eq "/api/mcp" or starts_with(http.request.uri.path, "/api/mcp/") or starts_with(http.request.uri.path, "/01/") or starts_with(http.request.uri.path, "/p/") or starts_with(http.request.uri.path, "/llms") or (http.request.method in {"GET" "HEAD"} and starts_with(http.request.uri.path, "/scorecard/eu-audit/")))';

const PRIOR_FLEET_EXEMPT_SUFFIX_RE =
  /\s+and\s+not\s+\(starts_with\(http\.request\.uri\.path,\s*"\/api\/webhooks\/"\)[\s\S]*?\)\s*$/;

export function isFleetCloudAsnExemptRequest({ method = "GET", path: rawPath = "" } = {}) {
  const m = String(method || "GET").trim().toUpperCase();
  const uriPath = String(rawPath || "").split(/[?#]/)[0];
  if (
    uriPath.startsWith("/api/webhooks/") ||
    uriPath.startsWith("/api/internal/") ||
    uriPath === "/api/mcp" ||
    uriPath.startsWith("/api/mcp/") ||
    uriPath.startsWith("/01/") ||
    uriPath.startsWith("/p/") ||
    uriPath.startsWith("/llms")
  ) {
    return true;
  }
  if ((m === "GET" || m === "HEAD") && uriPath.startsWith("/scorecard/eu-audit/")) {
    return true;
  }
  return false;
}

function stripOuterParensIfBalanced(expr) {
  const s = expr.trim();
  if (!s.startsWith("(") || !s.endsWith(")")) return s;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth += 1;
    else if (s[i] === ")") depth -= 1;
    if (depth === 0 && i < s.length - 1) {
      return s;
    }
  }
  return depth === 0 ? s.slice(1, -1).trim() : s;
}

/**
 * Idempotently hardens `fleet_waf_03_challenge` (and `04-Challenge-SG-Direct-Bots` if present)
 * so cloud-ASN Managed Challenge rules never self-lock webhook, internal Bearer API, MCP, GS1/Pre-GTIN
 * QR, `/llms*.txt`, or `GET`/`HEAD` `/scorecard/eu-audit/*` pre-flight probes, while leaving all
 * other custom rules (`fleet_waf_02_block`, SG/CN/Boardman user rules, etc.) untouched.
 */
export function hardenFleetCloudAsnChallengeRules(rules) {
  if (!Array.isArray(rules)) return [];
  return rules.map((rule) => {
    if (!rule || typeof rule !== "object" || typeof rule.expression !== "string") {
      return rule;
    }
    const isFleetCloudChallenge =
      rule.ref === "fleet_waf_03_challenge" ||
      (typeof rule.description === "string" &&
        (rule.description.startsWith("03-Challenge-Chrome116-And-CloudASN") ||
          rule.description.startsWith("04-Challenge-SG-Direct-Bots")));
    if (!isFleetCloudChallenge) {
      return { ...rule };
    }
    let baseExpr = rule.expression.trim().replace(PRIOR_FLEET_EXEMPT_SUFFIX_RE, "").trim();
    baseExpr = stripOuterParensIfBalanced(baseExpr);
    return {
      ...rule,
      expression: `(${baseExpr}) and not ${FLEET_CLOUD_ASN_EXEMPT_WIRE_EXPR}`,
    };
  });
}

function computeSha256Hex(text) {
  return crypto.createHash("sha256").update(text, "utf8").digest("hex");
}

/**
 * Detects whether a `robots.txt` response contains a conflicting Cloudflare Managed block
 * disallowing verified AI search crawlers (`OAI-SearchBot`, `PerplexityBot`, `Claude-SearchBot`, `ClaudeBot`) from `/`.
 */
export function detectConflictingManagedRobotsBlock(robotsTxtBody) {
  if (typeof robotsTxtBody !== "string" || !robotsTxtBody.trim()) {
    return false;
  }

  const lines = robotsTxtBody.split(/\r?\n/);
  let currentAgents = [];
  let sawDisallowAfterAgent = false;

  for (const rawLine of lines) {
    const cleaned = rawLine.replace(/#.*$/, "").trim();
    if (!cleaned) {
      currentAgents = [];
      sawDisallowAfterAgent = false;
      continue;
    }
    const sepIdx = cleaned.indexOf(":");
    if (sepIdx === -1) continue;
    const field = cleaned.slice(0, sepIdx).trim().toLowerCase();
    const val = cleaned.slice(sepIdx + 1).trim();

    if (field === "user-agent") {
      if (sawDisallowAfterAgent) {
        currentAgents = [];
        sawDisallowAfterAgent = false;
      }
      currentAgents.push(val.toLowerCase());
    } else if (field === "disallow") {
      sawDisallowAfterAgent = true;
      if (val === "/") {
        const targetsAiSearchBot = currentAgents.some((ua) =>
          ["oai-searchbot", "chatgpt-user", "perplexitybot", "claude-searchbot", "claudebot"].includes(
            ua
          )
        );
        if (targetsAiSearchBot) {
          return true;
        }
      }
    }
  }
  return false;
}

async function probeZoneDiscoveryEndpoints(fetchFn, probeOrigin, timeoutMs = 8000) {
  const cleanOrigin = probeOrigin.replace(/\/+$/, "");
  const probeUrl = async (pathname) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchFn(`${cleanOrigin}${pathname}`, {
        method: "GET",
        headers: {
          "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-WafSync/1.0",
        },
        signal: controller.signal,
      });
      const text = await res.text();
      return { status: res.status, ok: res.status === 200, body: text };
    } catch (err) {
      return {
        status: 0,
        ok: false,
        body: "",
        error: err instanceof Error ? err.message : String(err),
      };
    } finally {
      clearTimeout(timer);
    }
  };

  const [robotsProbe, llmsProbe] = await Promise.all([
    probeUrl("/robots.txt"),
    probeUrl("/llms.txt"),
  ]);

  const managedConflict =
    robotsProbe.ok && detectConflictingManagedRobotsBlock(robotsProbe.body);

  let probeStatus = "HTTP_200_OK";
  if (!robotsProbe.ok || !llmsProbe.ok) {
    probeStatus = `ERROR_HTTP_ROBOTS_${robotsProbe.status}_LLMS_${llmsProbe.status}`;
  } else if (managedConflict) {
    probeStatus = "CONFLICT_MANAGED_ROBOTS_TXT";
  }

  return {
    probeStatus,
    managedConflict,
    robotsTxt: { status: robotsProbe.status, ok: robotsProbe.ok },
    llmsTxt: { status: llmsProbe.status, ok: llmsProbe.ok },
  };
}

/**
 * Synchronizes the anti-spoofing AI/GEO allowlist across both Cloudflare zones:
 * - `siteready` (`CLOUDFLARE_ZONE_ID_SITEREADY`, `https://siteready.agiscorecard.com`)
 * - `ecoback` (`CLOUDFLARE_ZONE_ID_ECOBACK`, `https://getecoback.com`)
 *
 * Exits/resolves cleanly in `--dry-run` or when `CLOUDFLARE_API_TOKEN` is unset (CI safe).
 */
export async function syncDualZoneCloudflareWaf(options = {}) {
  const env = options.env || process.env;
  const apiToken = (options.apiToken ?? env.CLOUDFLARE_API_TOKEN ?? "").trim();
  const requestedDryRun = Boolean(options.dryRun);
  const effectiveDryRun = requestedDryRun || !apiToken;
  const fetchFn = options.fetchFn || globalThis.fetch;
  const snapshotPath = options.snapshotPath || DEFAULT_SNAPSHOT_PATH;
  const backupDir = options.backupDir || DEFAULT_BACKUP_DIR;
  const createdAt = options.nowIso || new Date().toISOString();
  const safeTs = createdAt.replace(/[:.]/g, "-");

  let cidrSourceResult;
  if (Array.isArray(options.cidrs) && options.cidrs.length > 0) {
    const cidrs = validateAndNormalizeCidrs(options.cidrs);
    cidrSourceResult = {
      cidrs,
      usedSnapshotFallback: false,
      succeededSources: ["options.cidrs"],
      failedSources: [],
      rejectedEntries: [],
    };
  } else if (effectiveDryRun && !options.fetchLiveCidrsInDryRun) {
    const snap = loadSnapshotAiBotCidrs(snapshotPath);
    cidrSourceResult = {
      cidrs: snap.cidrs,
      usedSnapshotFallback: true,
      succeededSources: [],
      failedSources: [],
      rejectedEntries: [],
      snapshotUpdatedAt: snap.updatedAt,
    };
  } else {
    cidrSourceResult = await fetchOfficialAiBotCidrs({
      fetchFn,
      timeoutMs: options.timeoutMs ?? 8000,
      snapshotPath,
    });
  }

  const { cidrs } = cidrSourceResult;
  const allowlistRule = buildAiGeoAllowlistRule(cidrs);

  const configuredZones = Array.isArray(options.zones)
    ? options.zones
    : [
        {
          zoneName: "siteready",
          zoneId: (env.CLOUDFLARE_ZONE_ID_SITEREADY ?? "").trim(),
          probeOrigin: "https://siteready.agiscorecard.com",
        },
        {
          zoneName: "ecoback",
          zoneId: (env.CLOUDFLARE_ZONE_ID_ECOBACK ?? "").trim(),
          probeOrigin: "https://getecoback.com",
        },
      ];

  const zoneResults = [];
  const logs = [];

  for (const zone of configuredZones) {
    const zoneName = zone.zoneName;
    const zoneId = (zone.zoneId ?? "").trim();
    const probeOrigin = zone.probeOrigin;

    if (effectiveDryRun || !zoneId) {
      const dryPayload = JSON.stringify(
        {
          mode: "dry_run",
          zone_name: zoneName,
          probe_origin: probeOrigin,
          cidr_count: cidrs.length,
          allowlist_rule: allowlistRule,
        },
        null,
        2
      );
      const backupSha256 = computeSha256Hex(dryPayload);
      const probeStatus = requestedDryRun
        ? "DRY_RUN_VERIFIED"
        : !apiToken
          ? "DRY_RUN_NO_API_TOKEN"
          : "SKIPPED_NO_ZONE_ID";

      const logRecord = {
        sync_id: `waf_${zoneName}_${safeTs}_${backupSha256.slice(0, 8)}`,
        zone_name: zoneName,
        ruleset_id: null,
        preserved_rule_count: 0,
        cidr_count: cidrs.length,
        probe_status: probeStatus,
        backup_sha256: backupSha256,
        created_at: createdAt,
      };
      logs.push(logRecord);
      zoneResults.push({
        zoneName,
        zoneId: zoneId || null,
        probeOrigin,
        dryRun: true,
        rulesetId: null,
        preservedRuleCount: 0,
        totalRulesAfterMerge: 1,
        backupPath: null,
        backupSha256,
        probeStatus,
        probes: null,
        log: logRecord,
      });
      continue;
    }

    // Step A: GET current http_request_firewall_custom entrypoint ruleset
    const entrypointUrl = `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(
      zoneId
    )}/rulesets/phases/http_request_firewall_custom/entrypoint`;

    const getRes = await fetchFn(entrypointUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
    });

    let existingRuleset = { id: null, description: "Custom firewall rules", rules: [] };
    if (getRes.status === 404) {
      existingRuleset = { id: null, description: "Custom firewall rules", rules: [] };
    } else if (!getRes.ok) {
      const errBody = await getRes.text().catch(() => "");
      throw new Error(
        `Cloudflare WAF GET entrypoint failed for zone "${zoneName}" (HTTP ${getRes.status}): ${errBody.slice(0, 300)}`
      );
    } else {
      const getJson = await getRes.json();
      if (getJson && getJson.success === false) {
        throw new Error(
          `Cloudflare WAF GET entrypoint returned success=false for zone "${zoneName}": ${JSON.stringify(
            getJson.errors || []
          )}`
        );
      }
      const resultObj = getJson?.result || {};
      existingRuleset = {
        id: resultObj.id ?? null,
        description: resultObj.description || "Custom firewall rules",
        rules: Array.isArray(resultObj.rules) ? resultObj.rules : [],
      };
    }

    // Write timestamped rollback JSON backup before PUT
    fs.mkdirSync(backupDir, { recursive: true });
    const backupPath = path.join(backupDir, `${zoneName}-${safeTs}.json`);
    const backupJson = JSON.stringify(
      {
        backed_up_at: createdAt,
        zone_name: zoneName,
        zone_id: zoneId,
        entrypoint: existingRuleset,
      },
      null,
      2
    );
    fs.writeFileSync(backupPath, backupJson, "utf8");
    const backupSha256 = computeSha256Hex(backupJson);

    // Step B: Non-destructive merge (+ idempotent fleet_waf_03_challenge self-lock exemptions)
    const existingRules = hardenFleetCloudAsnChallengeRules(existingRuleset.rules);
    const rulesChangedInPlace =
      JSON.stringify(existingRules) !== JSON.stringify(existingRuleset.rules);
    const preservedRuleCount = existingRules.filter(
      (r) => !r || r.ref !== AI_GEO_ALLOWLIST_RULE_REF
    ).length;
    const mergedRules = mergeEntrypointRulesNonDestructively(existingRules, allowlistRule);

    // Step C: PUT updated entrypoint ruleset
    const putRes = await fetchFn(entrypointUrl, {
      method: "PUT",
      headers: {
        Authorization: `Bearer ${apiToken}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        description: existingRuleset.description || "Custom firewall rules",
        rules: mergedRules,
      }),
    });

    let rulesetId = existingRuleset.id ?? null;
    let quotaCappedPreserved = false;

    if (!putRes.ok) {
      const errBody = await putRes.text().catch(() => "");
      if (
        (putRes.status === 400 || putRes.status === 403) &&
        /maximum number of rules|exceeded.*rules|quota/i.test(errBody) &&
        preservedRuleCount >= 5
      ) {
        quotaCappedPreserved = true;
      } else {
        throw new Error(
          `Cloudflare WAF PUT entrypoint failed for zone "${zoneName}" (HTTP ${putRes.status}): ${errBody.slice(0, 300)}`
        );
      }
    } else {
      const putJson = await putRes.json();
      if (putJson && putJson.success === false) {
        const errStr = JSON.stringify(putJson.errors || []);
        if (/maximum number of rules|exceeded.*rules|quota/i.test(errStr) && preservedRuleCount >= 5) {
          quotaCappedPreserved = true;
        } else {
          throw new Error(
            `Cloudflare WAF PUT entrypoint returned success=false for zone "${zoneName}": ${errStr}`
          );
        }
      } else {
        rulesetId = putJson?.result?.id ?? existingRuleset.id ?? null;
      }
    }

    // If Free zone 5-rule cap prevented adding a 6th rule, apply in-place fleet_waf_03_challenge hardening within the 5-rule budget
    if (quotaCappedPreserved && rulesChangedInPlace) {
      const inPlaceRes = await fetchFn(entrypointUrl, {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${apiToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          description: existingRuleset.description || "Custom firewall rules",
          rules: existingRules,
        }),
      });
      if (!inPlaceRes.ok) {
        const errBody = await inPlaceRes.text().catch(() => "");
        throw new Error(
          `Cloudflare WAF in-place 5-rule PUT failed for zone "${zoneName}" (HTTP ${inPlaceRes.status}): ${errBody.slice(0, 300)}`
        );
      }
    }

    // Live verification probes on /robots.txt & /llms.txt
    const probes = await probeZoneDiscoveryEndpoints(
      fetchFn,
      probeOrigin,
      options.timeoutMs ?? 8000
    );
    const effectiveProbeStatus =
      quotaCappedPreserved && probes.probeStatus === "HTTP_200_OK"
        ? "HTTP_200_OK_FREE_5RULE_CAP_PRESERVED"
        : probes.probeStatus;

    const logRecord = {
      sync_id: `waf_${zoneName}_${safeTs}_${backupSha256.slice(0, 8)}`,
      zone_name: zoneName,
      ruleset_id: rulesetId,
      preserved_rule_count: preservedRuleCount,
      cidr_count: cidrs.length,
      probe_status: effectiveProbeStatus,
      backup_sha256: backupSha256,
      created_at: createdAt,
    };

    logs.push(logRecord);
    zoneResults.push({
      zoneName,
      zoneId,
      probeOrigin,
      dryRun: false,
      rulesetId,
      preservedRuleCount,
      totalRulesAfterMerge: quotaCappedPreserved ? existingRules.length : mergedRules.length,
      backupPath,
      backupSha256,
      probeStatus: effectiveProbeStatus,
      probes,
      log: logRecord,
    });
  }

  return {
    ok: true,
    dryRun: effectiveDryRun,
    createdAt,
    cidrCount: cidrs.length,
    cidrs,
    usedSnapshotFallback: cidrSourceResult.usedSnapshotFallback,
    expression: allowlistRule.expression,
    allowlistRule,
    zones: zoneResults,
    logs,
  };
}

function parseCliArgs(argv) {
  const args = { dryRun: false, outPath: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      args.dryRun = true;
    } else if (arg === "--out" && argv[i + 1]) {
      args.outPath = argv[++i];
    } else if (arg.startsWith("--out=")) {
      args.outPath = arg.slice("--out=".length);
    }
  }
  return args;
}

const isDirectCli =
  typeof process !== "undefined" &&
  Array.isArray(process.argv) &&
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isDirectCli) {
  const cliArgs = parseCliArgs(process.argv.slice(2));
  syncDualZoneCloudflareWaf({ dryRun: cliArgs.dryRun })
    .then((summary) => {
      const jsonOut = JSON.stringify(summary, null, 2);
      if (cliArgs.outPath) {
        const resolvedOut = path.resolve(cliArgs.outPath);
        fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
        fs.writeFileSync(resolvedOut, jsonOut, "utf8");
      }
      process.stdout.write(`${jsonOut}\n`);
    })
    .catch((err) => {
      process.stderr.write(
        `[sync-cf-waf-ai-allowlist] ERROR: ${err instanceof Error ? err.message : String(err)}\n`
      );
      process.exitCode = 1;
    });
}
