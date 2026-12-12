import type { D1DatabaseLike } from "@/lib/dpp/runtime";
import { checkGtmNegativeIcp } from "@/lib/gtm/human-intent-guard";
import { normalizeDomainSlug } from "@/lib/site-config";

/**
 * Round-10 Pure-JS Cloudflare Workers Edge Instant Lite Storefront Auditor
 *
 * 100% Pure TypeScript for Cloudflare Workers Edge Runtime:
 * - Zero Node built-in modules, zero native binary addons, zero headless browser packages,
 *   and zero core-audit barrel imports.
 * - Strict 2,200ms `AbortController` time budget and <= 512KB streamed HTML body cap.
 * - Enforces synchronous (<5ms) Negative ICP Enterprise Exclusion (`GEMINI.md` §4) and strict
 *   SSRF outbound IP/scheme/credential/redirect validation (`GEMINI.md` §3).
 * - Inspects live storefront HTML + `/llms.txt` for German §14 BFSG / MLBF gaps, untagged-risk `.pdf`
 *   datasheet links, VDE-AR-N 4105:2026-03 (>800W / >960Wp + Plug & Play) injunction risk claims,
 *   and AI Shopping (`/llms.txt` + UCP / Schema.org Product JSON-LD) visibility gaps.
 * - Caches snapshots into `DB_EU.lead_channel_attribution.edge_lite_snapshot_json` without
 *   overwriting `first_touch_channel` and degrades gracefully on timeout (`TIMEOUT_BASELINE_FALLBACK`).
 */

export const EDGE_INSTANT_LITE_TIMEOUT_MS = 2_200;
export const MAX_EDGE_INSTANT_LITE_HTML_BYTES = 512 * 1024; // 512 KiB strict cap
export const MAX_EDGE_INSTANT_LITE_LLMS_BYTES = 32 * 1024; // 32 KiB cap for /llms.txt
export const MAX_EDGE_LITE_REDIRECTS = 3;

export const EDGE_INSTANT_LITE_DISCLAIMER =
  "Automated DOM & HTTP header pre-check covering ~35% of machine-testable WCAG 2.2 AA / BFSG / German §3a UWG storefront signals. Not legal advice; unverified laboratory battery metrics remain null." as const;

export type LeadAttributionChannel =
  | "PLAN_A_OUTBOUND"
  | "PLAN_B_MICROTOOL"
  | "PLAN_C_IMPORTER"
  | "PLAN_D_ECOSYSTEM";

export type EdgeInstantLiteFetchStatus =
  | "LIVE_HTML"
  | "CACHED_D1"
  | "TIMEOUT_BASELINE_FALLBACK";

export interface AiShoppingVisibilityGap {
  llms_txt_present: boolean;
  product_jsonld_present: boolean;
  gtin_or_offer_present: boolean;
  summary: string;
}

export type DetectedAiChatWidgetVendor =
  | "Intercom"
  | "Tidio"
  | "Crisp"
  | "Zendesk"
  | "Shopware AI";

export interface AiChatAndTargetSizeAudit {
  detected_widgets: DetectedAiChatWidgetVendor[];
  eu_ai_act_art50_disclosure_present: boolean;
  missing_eu_ai_act_art50_disclosure: boolean;
  eu_ai_act_art50_deadline_expired: "2026-12-02";
  wcag_258_sub24px_controls_count: number;
  wcag_258_sub24px_samples: string[];
  en_301_549_version: "v4.1.1";
  pure_digital_cohort_eligible: boolean;
  cohort_allocation: {
    assigned_bucket: "BATTERY_LMT_70" | "PURE_DIGITAL_30";
    battery_lmt_pct: 70;
    pure_digital_pct: 30;
  };
  summary: string;
}

export interface EdgeInstantLiteAuditSnapshot {
  domain: string;
  target_url: string;
  final_url: string;
  fetch_status: EdgeInstantLiteFetchStatus;
  http_status: number | null;
  html_bytes_inspected: number;
  truncated_at_512kb: boolean;
  bfsg_sec14_missing_signals: string[];
  linked_pdf_urls: string[];
  vde_4105_risk_claims: string[];
  ai_shopping_visibility_gap: AiShoppingVisibilityGap;
  ai_chat_and_target_size_audit?: AiChatAndTargetSizeAudit;
  elapsed_ms: number;
  audited_at: string;
  disclaimer: string;
  fallback_reason?: string | null;
}

export interface RunEdgeInstantLiteAuditOptions {
  db?: D1DatabaseLike;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
  forceRefresh?: boolean;
  channel?: LeadAttributionChannel;
  nowIso?: string;
}

export type EdgeInstantLiteErrorCode =
  | "NEGATIVE_ICP_EXCLUDED"
  | "SSRF_BLOCKED"
  | "INVALID_TARGET_URL";

export class EdgeInstantLiteSecurityError extends Error {
  public readonly code: EdgeInstantLiteErrorCode;
  public readonly status: 400 | 403;
  public readonly matchedRule: string | null;
  public readonly elapsedMs: number;

  constructor(params: {
    code: EdgeInstantLiteErrorCode;
    status: 400 | 403;
    message: string;
    matchedRule?: string | null;
    elapsedMs?: number;
  }) {
    super(params.message);
    this.name = "EdgeInstantLiteSecurityError";
    this.code = params.code;
    this.status = params.status;
    this.matchedRule = params.matchedRule ?? null;
    this.elapsedMs = params.elapsedMs ?? 0;
  }
}

const EXTRA_NEGATIVE_ICP_ROOTS = [
  "ecoflow.com",
  "anker.com",
  "ankersolix.com",
  "sigenergy.com",
  "jackery.com",
  "bluettipower.com",
  "bluettipower.eu",
  "bluetti.com",
  "zendure.com",
  "byd.com",
  "huawei.com",
  "sungrowpower.com",
  "sungrow.com",
  "sunsharetek.com",
  "growatt.com",
  "goodwe.com",
  "deyeinverter.com",
  "deye.com",
  "catl.com",
  "sonnen.de",
  "sonnenbatterie.de",
  "senec.com",
  "tesla.com",
  "bosch-ebike.com",
  "shimano.com",
  "giant-bicycles.com",
  "specialized.com",
] as const;

const EXTRA_NEGATIVE_ICP_BRAND_LABELS = new Set([
  "ecoflow",
  "anker",
  "ankersolix",
  "sigenergy",
  "jackery",
  "bluetti",
  "bluettipower",
  "zendure",
  "byd",
  "huawei",
  "sungrow",
  "sungrowpower",
  "sunsharetek",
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
]);

const PUBLIC_TICKER_RE = /\b(?:NYSE|NASDAQ|HKEX|SSE|SZSE)\s*:/i;
const EXPLICIT_SCHEME_RE = /^[a-zA-Z][a-zA-Z0-9+.-]*:/;
const IPV4_DOTTED_RE = /^\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3}$/;

function isIpv4Literal(host: string): boolean {
  if (!IPV4_DOTTED_RE.test(host)) return false;
  const parts = host.split(".").map((s) => Number.parseInt(s, 10));
  return parts.length === 4 && parts.every((n) => !Number.isNaN(n) && n >= 0 && n <= 255);
}

function isBlockedIpv4Address(ip: string): boolean {
  const parts = ip.split(".").map((s) => Number.parseInt(s, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b, c] = parts as [number, number, number, number];

  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8
  if (a === 169 && b === 254) return true; // 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24 & 192.0.2.0/24
  if (a === 198 && (b === 18 || b === 19)) return true; // 198.18.0.0/15
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24
  if (a >= 224) return true; // Multicast & Reserved
  return false;
}

function expandIpv6WordsPure(rawNoBrackets: string): number[] | null {
  const noZone = rawNoBrackets.split("%")[0]?.toLowerCase() ?? "";
  if (!noZone || !noZone.includes(":")) return null;

  let normalized = noZone;
  const v4Tail = /^(.*:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(normalized);
  if (v4Tail?.[1] && v4Tail[2]) {
    if (!isIpv4Literal(v4Tail[2])) return null;
    const oct = v4Tail[2].split(".").map((s) => Number.parseInt(s, 10)) as [
      number,
      number,
      number,
      number,
    ];
    const hi = ((oct[0] << 8) | oct[1]).toString(16);
    const lo = ((oct[2] << 8) | oct[3]).toString(16);
    normalized = `${v4Tail[1]}${hi}:${lo}`;
  }

  const halves = normalized.split("::");
  if (halves.length > 2) return null;
  const left = halves[0] ? halves[0].split(":") : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(":") : [];
  const missing = halves.length === 2 ? 8 - (left.length + right.length) : 0;
  if ((halves.length === 1 && left.length !== 8) || missing < 0) return null;

  const full = [...left, ...Array<string>(missing).fill("0"), ...right];
  if (full.length !== 8) return null;

  const words = full.map((w) =>
    /^[0-9a-f]{1,4}$/i.test(w) ? Number.parseInt(w, 16) : Number.NaN
  );
  return words.some((n) => Number.isNaN(n)) ? null : words;
}

function wordsToDottedIpv4(hi: number, lo: number): string {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

function isBlockedIpv6Words(words: number[]): boolean {
  const [w0, w1, w2, w3, w4, w5, w6, w7] = words as [
    number,
    number,
    number,
    number,
    number,
    number,
    number,
    number,
  ];

  // ::/96 (includes :: unspecified, ::1 loopback, and IPv4-compatible)
  if (w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0) {
    if (w6 === 0 && (w7 === 0 || w7 === 1)) return true;
    return isBlockedIpv4Address(wordsToDottedIpv4(w6, w7));
  }
  // ::ffff:0:0/96 IPv4-mapped IPv6
  if (w0 === 0 && w1 === 0 && w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0xffff) {
    return isBlockedIpv4Address(wordsToDottedIpv4(w6, w7));
  }
  // NAT64 64:ff9b::/96 & 64:ff9b:1::/48
  if (w0 === 0x0064 && w1 === 0xff9b) {
    if (w2 === 1) return true;
    if (w2 === 0 && w3 === 0 && w4 === 0 && w5 === 0) {
      return isBlockedIpv4Address(wordsToDottedIpv4(w6, w7));
    }
  }
  // 6to4 2002::/16
  if (w0 === 0x2002) {
    return isBlockedIpv4Address(wordsToDottedIpv4(w1, w2));
  }
  // 2001:db8::/32 documentation & 2001:0000::/32 Teredo
  if (w0 === 0x2001 && (w1 === 0x0db8 || w1 === 0x0000)) {
    return true;
  }
  // Unique Local IPv6 (ULA) fc00::/7
  if ((w0 & 0xfe00) === 0xfc00) return true;
  // Link-local IPv6 fe80::/10
  if ((w0 & 0xffc0) === 0xfe80) return true;
  // Multicast ff00::/8
  if ((w0 & 0xff00) === 0xff00) return true;

  return false;
}

export function isSsrfBlockedHostOrIp(rawHost: string): {
  blocked: boolean;
  matchedRule: string | null;
} {
  const host = rawHost.trim().toLowerCase().replace(/\.+$/, "");
  if (!host) {
    return { blocked: true, matchedRule: "ssrf:empty_host" };
  }

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host === "localhost.localdomain" ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) {
    return { blocked: true, matchedRule: `ssrf:hostname:${host}` };
  }

  const unbracketed = host.replace(/^\[|\]$/g, "");
  if (isIpv4Literal(unbracketed)) {
    if (isBlockedIpv4Address(unbracketed)) {
      return { blocked: true, matchedRule: `ssrf:ipv4:${unbracketed}` };
    }
    return { blocked: false, matchedRule: null };
  }

  if (host.startsWith("[") || unbracketed.includes(":")) {
    const words = expandIpv6WordsPure(unbracketed);
    if (!words || isBlockedIpv6Words(words)) {
      return { blocked: true, matchedRule: `ssrf:ipv6:${unbracketed}` };
    }
    return { blocked: false, matchedRule: null };
  }

  // Reject single-label hostnames (intranet aliases like `http://metadata/` or `http://redis/`)
  if (!host.includes(".")) {
    return { blocked: true, matchedRule: `ssrf:single_label_host:${host}` };
  }

  return { blocked: false, matchedRule: null };
}

function checkEdgeNegativeIcpFast(
  rawInput: string,
  startedAt: number
): void {
  if (rawInput.includes("思格")) {
    throw new EdgeInstantLiteSecurityError({
      code: "NEGATIVE_ICP_EXCLUDED",
      status: 403,
      message: "Tier-1 enterprise token (Sigenergy / 思格) is excluded under Negative ICP Mandate.",
      matchedRule: "brand_token:思格",
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    });
  }

  const tickerMatch = rawInput.match(PUBLIC_TICKER_RE);
  if (tickerMatch) {
    throw new EdgeInstantLiteSecurityError({
      code: "NEGATIVE_ICP_EXCLUDED",
      status: 403,
      message: `Publicly listed enterprise ticker (${tickerMatch[0].trim()}) is excluded under Negative ICP Mandate.`,
      matchedRule: `ticker:${tickerMatch[0].trim()}`,
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    });
  }

  const gtmCheck = checkGtmNegativeIcp(rawInput);
  if (gtmCheck.outOfScope) {
    throw new EdgeInstantLiteSecurityError({
      code: "NEGATIVE_ICP_EXCLUDED",
      status: 403,
      message:
        gtmCheck.reason ??
        "Enterprise target is excluded under SiteReady AI's Negative ICP Mandate.",
      matchedRule: gtmCheck.matchedRule ?? "negative_icp",
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    });
  }

  const cleanedHost = rawInput
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "")
    .replace(/\.+$/, "");

  for (const root of EXTRA_NEGATIVE_ICP_ROOTS) {
    if (cleanedHost === root || cleanedHost.endsWith(`.${root}`)) {
      throw new EdgeInstantLiteSecurityError({
        code: "NEGATIVE_ICP_EXCLUDED",
        status: 403,
        message: `Enterprise domain "${cleanedHost}" is excluded under SiteReady AI's Negative ICP Mandate.`,
        matchedRule: `denylist:${root}`,
        elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
      });
    }
  }

  const labels = cleanedHost.split(".").filter(Boolean);
  const bodyLabels = labels.length > 1 ? labels.slice(0, -1) : labels;
  for (const label of bodyLabels) {
    if (EXTRA_NEGATIVE_ICP_BRAND_LABELS.has(label)) {
      throw new EdgeInstantLiteSecurityError({
        code: "NEGATIVE_ICP_EXCLUDED",
        status: 403,
        message: `Enterprise brand "${label}" is excluded under SiteReady AI's Negative ICP Mandate.`,
        matchedRule: `brand_label:${label}`,
        elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
      });
    }
  }
}

/**
 * Validates and normalizes `domainOrUrl` synchronously (<1ms), enforcing Negative ICP exclusion
 * and SSRF protections (scheme, credentials, private IPv4/IPv6 CIDRs, `.local`/`.internal`/`localhost`).
 */
export function validateEdgeLiteTargetUrl(
  domainOrUrl: string,
  startedAt = performance.now()
): { url: URL; domain: string } {
  if (typeof domainOrUrl !== "string" || domainOrUrl.trim().length === 0) {
    throw new EdgeInstantLiteSecurityError({
      code: "INVALID_TARGET_URL",
      status: 400,
      message: "domainOrUrl must be a non-empty domain or HTTP(S) URL.",
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    });
  }

  const trimmed = domainOrUrl.trim();

  // Check Negative ICP BEFORE URL normalization or network access (<5ms invariant)
  checkEdgeNegativeIcpFast(trimmed, startedAt);

  // Reject non-http/https schemes before prepending default https://
  let candidateUrlStr = trimmed;
  if (EXPLICIT_SCHEME_RE.test(trimmed)) {
    if (!/^https?:\/\//i.test(trimmed)) {
      const scheme = trimmed.split(":")[0]?.toLowerCase() ?? "unknown";
      throw new EdgeInstantLiteSecurityError({
        code: "SSRF_BLOCKED",
        status: 400,
        message: `Blocked non-HTTP(S) URL scheme "${scheme}:".`,
        matchedRule: `ssrf:scheme:${scheme}`,
        elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
      });
    }
  } else {
    // Reject bare `user:pass@host` credentials passed without scheme
    const authorityPart = trimmed.split("/")[0] ?? "";
    if (authorityPart.includes("@")) {
      throw new EdgeInstantLiteSecurityError({
        code: "SSRF_BLOCKED",
        status: 400,
        message: "Embedded URL credentials are prohibited by SSRF guard.",
        matchedRule: "ssrf:credentials",
        elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
      });
    }
    candidateUrlStr = `https://${trimmed}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidateUrlStr);
  } catch {
    throw new EdgeInstantLiteSecurityError({
      code: "INVALID_TARGET_URL",
      status: 400,
      message: `Malformed target URL "${trimmed}".`,
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    });
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new EdgeInstantLiteSecurityError({
      code: "SSRF_BLOCKED",
      status: 400,
      message: `Blocked URL protocol "${parsed.protocol}".`,
      matchedRule: `ssrf:protocol:${parsed.protocol}`,
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    });
  }

  if (parsed.username || parsed.password) {
    throw new EdgeInstantLiteSecurityError({
      code: "SSRF_BLOCKED",
      status: 400,
      message: "URLs containing embedded username/password credentials are blocked by SSRF guard.",
      matchedRule: "ssrf:credentials",
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    });
  }

  const ssrf = isSsrfBlockedHostOrIp(parsed.hostname);
  if (ssrf.blocked) {
    throw new EdgeInstantLiteSecurityError({
      code: "SSRF_BLOCKED",
      status: 400,
      message: `Outbound request to restricted host/IP "${parsed.hostname}" is blocked by SSRF guard.`,
      matchedRule: ssrf.matchedRule,
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    });
  }

  // Re-check Negative ICP on normalized hostname
  checkEdgeNegativeIcpFast(parsed.hostname, startedAt);

  const normalizedDomain =
    normalizeDomainSlug(parsed.hostname) ??
    parsed.hostname.toLowerCase().replace(/\.+$/, "");

  return {
    url: parsed,
    domain: normalizedDomain,
  };
}

function checkFetchedHtmlForEnterpriseDisqualifier(
  html: string,
  startedAt: number
): void {
  if (html.includes("思格")) {
    throw new EdgeInstantLiteSecurityError({
      code: "NEGATIVE_ICP_EXCLUDED",
      status: 403,
      message: "Fetched HTML identifies excluded Tier-1 enterprise (Sigenergy / 思格).",
      matchedRule: "html_content:思格",
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    });
  }
  const ticker = html.match(PUBLIC_TICKER_RE);
  if (ticker) {
    throw new EdgeInstantLiteSecurityError({
      code: "NEGATIVE_ICP_EXCLUDED",
      status: 403,
      message: `Fetched HTML contains public stock exchange ticker (${ticker[0].trim()}).`,
      matchedRule: `html_ticker:${ticker[0].trim()}`,
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    });
  }
}

async function readStreamCappedUtf8(
  response: Response,
  maxBytes: number
): Promise<{ text: string; byteLength: number; truncated: boolean }> {
  if (!response.body) {
    const raw = await response.text();
    const encoded = new TextEncoder().encode(raw);
    if (encoded.byteLength <= maxBytes) {
      return { text: raw, byteLength: encoded.byteLength, truncated: false };
    }
    const sliced = encoded.subarray(0, maxBytes);
    return {
      text: new TextDecoder("utf-8", { fatal: false }).decode(sliced),
      byteLength: maxBytes,
      truncated: true,
    };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  let truncated = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!value || value.byteLength === 0) continue;

      const remaining = maxBytes - totalBytes;
      if (value.byteLength > remaining) {
        if (remaining > 0) {
          chunks.push(value.subarray(0, remaining));
          totalBytes += remaining;
        }
        truncated = true;
        await reader.cancel().catch(() => undefined);
        break;
      }

      chunks.push(value);
      totalBytes += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return {
    text: new TextDecoder("utf-8", { fatal: false }).decode(merged),
    byteLength: totalBytes,
    truncated,
  };
}

async function guardedFetchWithRedirects(params: {
  initialUrl: URL;
  fetchFn: typeof fetch;
  signal: AbortSignal;
  maxBytes: number;
  acceptHeader: string;
  startedAt: number;
}): Promise<{
  finalUrl: URL;
  status: number;
  contentType: string;
  text: string;
  byteLength: number;
  truncated: boolean;
}> {
  let currentUrl = params.initialUrl;

  for (let hop = 0; hop <= MAX_EDGE_LITE_REDIRECTS; hop++) {
    const res = await params.fetchFn(currentUrl.toString(), {
      method: "GET",
      redirect: "manual",
      signal: params.signal,
      headers: {
        Accept: params.acceptHeader,
        "User-Agent":
          "SiteReadyAI-EdgeInstantLite/1.0 (+https://siteready.agiscorecard.com)",
      },
    });

    if (res.status >= 300 && res.status < 400) {
      await res.body?.cancel().catch(() => undefined);
      const location = res.headers.get("location");
      if (!location || hop === MAX_EDGE_LITE_REDIRECTS) {
        throw new Error(`Redirect aborted at status ${res.status}.`);
      }
      const resolvedNext = new URL(location, currentUrl).toString();
      // Re-validate redirect hop strictly through SSRF + Negative ICP guard!
      const validatedNext = validateEdgeLiteTargetUrl(resolvedNext, params.startedAt);
      currentUrl = validatedNext.url;
      continue;
    }

    const contentType = (res.headers.get("content-type") ?? "").toLowerCase();
    const { text, byteLength, truncated } = await readStreamCappedUtf8(
      res,
      params.maxBytes
    );
    return {
      finalUrl: currentUrl,
      status: res.status,
      contentType,
      text,
      byteLength,
      truncated,
    };
  }

  throw new Error("Exceeded redirect limit.");
}

function decodeHtmlEntitiesAndStripTags(html: string): string {
  return html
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

export function detectBfsgSec14MissingSignals(html: string): string[] {
  const plain = decodeHtmlEntitiesAndStripTags(html);
  const missing: string[] = [];

  const hasStatementLinkOrHeading =
    /barrierefreiheitserkl[aä]rung|erkl[aä]rung\s+zur\s+barrierefreiheit|accessibility[-\s]+statement|\/barrierefreiheit\b/i.test(
      html
    ) ||
    /barrierefreiheitserklärung|erklärung\s+zur\s+barrierefreiheit|accessibility\s+statement/i.test(
      plain
    );
  if (!hasStatementLinkOrHeading) {
    missing.push("MISSING_BARRIEREFREIHEITSERKLAERUNG_LINK");
  }

  const hasBfsgStatutoryRef =
    /(?:§\s*14\s*bfsg|\bbfsg\b|\bbfsgv\b|\ben\s*301\s*549\b|\bart\.?\s*246\s*egbgb\b)/i.test(
      plain
    );
  if (!hasBfsgStatutoryRef) {
    missing.push("MISSING_BFSG_SEC14_STATUTORY_REFERENCE");
  }

  const hasMlbfAuthority =
    /\bmlbf\b|marktüberwachungs(?:behörde|stelle)/i.test(plain);
  if (!hasMlbfAuthority) {
    missing.push("MISSING_MLBF_MARKTUEBERWACHUNGSBEHOERDE");
  }

  const hasFeedbackChannel =
    /barriere\s+melden|barrierefreiheit@|accessibility@/i.test(plain) ||
    /mailto:barrierefreiheit@/i.test(html);
  if (!hasFeedbackChannel) {
    missing.push("MISSING_BARRIERE_MELDEN_FEEDBACK_CHANNEL");
  }

  return missing;
}

export function extractLinkedPdfUrls(html: string, baseUrl: string): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  const hrefRe = /<(?:a|link)\b[^>]*\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi;

  for (const match of html.matchAll(hrefRe)) {
    const rawHref = match[1]?.trim() ?? "";
    if (!rawHref) continue;
    if (!/\.pdf(?:$|[?#])/i.test(rawHref)) continue;

    try {
      const resolved = new URL(rawHref, baseUrl);
      if (resolved.protocol !== "https:" && resolved.protocol !== "http:") {
        continue;
      }
      const normalized = resolved.toString();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        out.push(normalized);
        if (out.length >= 20) break;
      }
    } catch {
      // ignore malformed href
    }
  }

  return out;
}

function parseWattageValue(rawNum: string, rawUnit: string): {
  watts: number;
  isPeakWp: boolean;
} | null {
  const unit = rawUnit.toLowerCase();
  const isPeakWp = unit === "wp" || unit === "kwp";
  const isKilo = unit === "kw" || unit === "kwp";

  let cleaned = rawNum.trim();
  if (!isKilo && /^\d{1,2}\.\d{3}$/.test(cleaned)) {
    // German thousands separator e.g. "1.600 W" -> 1600
    cleaned = cleaned.replace(".", "");
  } else {
    cleaned = cleaned.replace(",", ".");
  }

  const num = Number.parseFloat(cleaned);
  if (!Number.isFinite(num) || num <= 0) return null;
  const watts = isKilo ? num * 1000 : num;
  return { watts, isPeakWp };
}

export function detectVde4105RiskClaims(html: string): string[] {
  const plain = decodeHtmlEntitiesAndStripTags(html);
  if (!plain) return [];

  const plugPlayMatches: string[] = [];
  const plugPatterns: ReadonlyArray<{ label: string; re: RegExp }> = [
    { label: "Plug & Play", re: /plug\s*(?:&|and|\+)\s*play/i },
    { label: "ohne Elektriker", re: /\b(?:ohne|kein(?:en)?)\s+elektriker\b/i },
    { label: "steckerfertig", re: /\bsteckerfertig(?:e|er|es|en)?\b/i },
    {
      label: "einfach in die Steckdose",
      re: /\beinfach\s+in\s+die\s+(?:schuko[-\s]*)?steckdose\b/i,
    },
  ];

  for (const p of plugPatterns) {
    if (p.re.test(plain)) {
      plugPlayMatches.push(p.label);
    }
  }
  if (plugPlayMatches.length === 0) return [];

  const highPowerTokens: string[] = [];
  const powerRe = /(?:>\s*)?(\d{1,5}(?:[.,]\d{1,3})?)\s*(kWp|kW|Wp|Watt|W)\b/gi;
  for (const m of plain.matchAll(powerRe)) {
    const rawNum = m[1];
    const rawUnit = m[2];
    if (!rawNum || !rawUnit) continue;
    const parsed = parseWattageValue(rawNum, rawUnit);
    if (!parsed) continue;

    if (parsed.isPeakWp && parsed.watts > 960 && parsed.watts <= 50_000) {
      highPowerTokens.push(`${Math.round(parsed.watts)}Wp (>960Wp PV ceiling)`);
    } else if (!parsed.isPeakWp && parsed.watts > 800 && parsed.watts <= 50_000) {
      highPowerTokens.push(`${Math.round(parsed.watts)}W (>800W AC ceiling)`);
    }
  }

  if (highPowerTokens.length === 0) return [];

  const hasExplicitVdeComplianceQualification =
    /vde[-\s]*ar[-\s]*n\s*4105/i.test(plain) &&
    /(?:gedrosselt\s+auf\s+800\s*w|800\s*w[-\s]*drosselung|elektrofachkraft\s+erforderlich)/i.test(
      plain
    );

  if (hasExplicitVdeComplianceQualification) {
    return [];
  }

  const uniquePower = Array.from(new Set(highPowerTokens)).slice(0, 4);
  const uniquePhrases = Array.from(new Set(plugPlayMatches));

  return [
    `VDE-AR-N 4105:2026-03 Injunction Risk: ${uniquePower.join(", ")} advertised alongside DIY claims (${uniquePhrases.map((p) => `"${p}"`).join(", ")}) without mandatory 800W inverter limit / registered electrician disclosure.`,
  ];
}

function collectJsonLdNodes(node: unknown, acc: Record<string, unknown>[]): void {
  if (!node) return;
  if (Array.isArray(node)) {
    for (const item of node) {
      collectJsonLdNodes(item, acc);
    }
    return;
  }
  if (typeof node === "object") {
    const rec = node as Record<string, unknown>;
    acc.push(rec);
    if (Array.isArray(rec["@graph"])) {
      collectJsonLdNodes(rec["@graph"], acc);
    }
  }
}

function inspectJsonLdProductSignals(html: string): {
  productJsonLdPresent: boolean;
  gtinOrOfferPresent: boolean;
} {
  const scriptRe =
    /<script\b[^>]*\btype\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  const nodes: Record<string, unknown>[] = [];

  for (const m of html.matchAll(scriptRe)) {
    const rawJson = m[1]?.trim();
    if (!rawJson) continue;
    try {
      const parsed = JSON.parse(rawJson) as unknown;
      collectJsonLdNodes(parsed, nodes);
    } catch {
      // ignore invalid JSON-LD snippet
    }
  }

  let productJsonLdPresent = false;
  let gtinOrOfferPresent = false;

  for (const n of nodes) {
    const rawType = n["@type"];
    const types = Array.isArray(rawType)
      ? rawType.map((t) => String(t).toLowerCase())
      : typeof rawType === "string"
        ? [rawType.toLowerCase()]
        : [];

    const isProduct = types.some(
      (t) =>
        t === "product" ||
        t === "productgroup" ||
        t === "individualproduct" ||
        t.endsWith("/product")
    );
    if (!isProduct) continue;

    productJsonLdPresent = true;

    const hasGtin = ["gtin", "gtin14", "gtin13", "gtin12", "gtin8"].some(
      (k) => typeof n[k] === "string" && String(n[k]).trim().length >= 8
    );

    const offers = n.offers;
    const hasOffers =
      (Array.isArray(offers) && offers.length > 0) ||
      (typeof offers === "object" &&
        offers !== null &&
        Object.keys(offers as Record<string, unknown>).length > 0);

    if (hasGtin || hasOffers) {
      gtinOrOfferPresent = true;
    }
  }

  return { productJsonLdPresent, gtinOrOfferPresent };
}

const AI_CHAT_WIDGET_SIGNATURES: ReadonlyArray<{
  vendor: DetectedAiChatWidgetVendor;
  re: RegExp;
}> = [
  {
    vendor: "Intercom",
    re: /widget\.intercom\.io|intercomSettings|\bIntercom\s*\(\s*["']boot["']/i,
  },
  {
    vendor: "Tidio",
    re: /code\.tidio\.co|\btidioChatApi\b|tidio-chat/i,
  },
  {
    vendor: "Crisp",
    re: /client\.crisp\.chat|\$crisp\b|CRISP_WEBSITE_ID/i,
  },
  {
    vendor: "Zendesk",
    re: /static\.zdassets\.com|\bzE\s*\(\s*["']webWidget|zendesk-messenger/i,
  },
  {
    vendor: "Shopware AI",
    re: /shopware[-_\s]*ai|\bsw-ai-copilot\b|data-shopware-ai|ai-copilot-widget/i,
  },
];

const EU_AI_ACT_ART50_DISCLOSURE_RE =
  /(?:ki[-\s]*(?:assistent|chatbot|chat|beratung|hinweis)|k[üu]nstliche[nr]?\s+intelligenz|ai[-\s]*(?:assistant|chatbot|agent|powered|generated)|art\.?\s*50\b[^<]{0,60}(?:ki|ai\s+act)|automatisierte[nr]?\s+ki[-\s]*antwort)/i;

/**
 * Deterministic 70% Battery/LMT vs 30% Pure-Digital storefront A/B capacity bucket
 * (FNV-1a 32-bit hash mod 100: `0..29` => `PURE_DIGITAL_30` when eligible or pure-digital).
 */
export function assignCohortBucket7030(
  domain: string,
  options: { hasBatterySignals?: boolean; pureDigitalEligible?: boolean } = {}
): "BATTERY_LMT_70" | "PURE_DIGITAL_30" {
  const clean = (normalizeDomainSlug(domain) ?? domain).trim().toLowerCase();
  let hash = 0x811c9dc5;
  for (let i = 0; i < clean.length; i += 1) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  const bucket = (hash >>> 0) % 100;
  if (options.hasBatterySignals === true && options.pureDigitalEligible !== true) {
    return "BATTERY_LMT_70";
  }
  if (options.hasBatterySignals === false && options.pureDigitalEligible === true) {
    return "PURE_DIGITAL_30";
  }
  return bucket < 30 ? "PURE_DIGITAL_30" : "BATTERY_LMT_70";
}

/**
 * Pure-JS DOM check detecting third-party AI/chat widgets (Intercom, Tidio, Crisp, Zendesk,
 * Shopware AI) lacking visible EU AI Act Art. 50 disclosure (expired 2026-12-02) plus
 * WCAG 2.5.8 (<24x24px target size, EN 301 549 v4.1.1) interactive controls.
 */
export function detectAiChatWidgetAndTargetSizeGap(
  html: string,
  domain = ""
): AiChatAndTargetSizeAudit {
  const detectedWidgets: DetectedAiChatWidgetVendor[] = [];
  for (const sig of AI_CHAT_WIDGET_SIGNATURES) {
    if (sig.re.test(html)) {
      detectedWidgets.push(sig.vendor);
    }
  }

  // Strip <script> and <style> blocks so only visible DOM + aria-label text counts as Art. 50 disclosure
  const visibleMarkupAndAria = html
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<style[\s\S]*?<\/style>/gi, " ");
  const visiblePlain = decodeHtmlEntitiesAndStripTags(visibleMarkupAndAria);
  const ariaAttrMatches = Array.from(
    visibleMarkupAndAria.matchAll(/\b(?:aria-label|title|alt)\s*=\s*["']([^"']+)["']/gi),
    (m) => m[1] ?? ""
  ).join(" ");

  const disclosurePresent = EU_AI_ACT_ART50_DISCLOSURE_RE.test(
    `${visiblePlain} ${ariaAttrMatches}`
  );
  const missingArt50Disclosure = detectedWidgets.length > 0 && !disclosurePresent;

  // Inspect interactive controls (<button>, <a ...>, role="button", <input type="button|submit|checkbox|radio">)
  // for explicit <24x24 CSS px target sizes (WCAG 2.5.8 / EN 301 549 v4.1.1)
  const sub24Samples: string[] = [];
  const controlTagRe =
    /<(button|a|input|div|span)\b([^>]{0,420})>/gi;
  for (const m of visibleMarkupAndAria.matchAll(controlTagRe)) {
    const tag = (m[1] ?? "").toLowerCase();
    const attrs = m[2] ?? "";
    const isInteractive =
      tag === "button" ||
      (tag === "a" && /\bhref\s*=/i.test(attrs)) ||
      (tag === "input" && /\btype\s*=\s*["'](?:button|submit|reset|checkbox|radio)["']/i.test(attrs)) ||
      /\brole\s*=\s*["']button["']/i.test(attrs);
    if (!isInteractive) continue;

    let sub24Reason: string | null = null;
    const styleMatch = /\bstyle\s*=\s*["']([^"']+)["']/i.exec(attrs);
    if (styleMatch?.[1]) {
      const styleText = styleMatch[1];
      const wMatch = /(?:^|;|\s)width\s*:\s*(\d+(?:\.\d+)?)\s*px\b/i.exec(styleText);
      const hMatch = /(?:^|;|\s)height\s*:\s*(\d+(?:\.\d+)?)\s*px\b/i.exec(styleText);
      const wPx = wMatch?.[1] ? Number.parseFloat(wMatch[1]) : null;
      const hPx = hMatch?.[1] ? Number.parseFloat(hMatch[1]) : null;
      if ((wPx !== null && wPx > 0 && wPx < 24) || (hPx !== null && hPx > 0 && hPx < 24)) {
        sub24Reason = `${wPx ?? "?"}x${hPx ?? "?"}px inline style`;
      }
    }

    if (!sub24Reason) {
      const attrW = /\bwidth\s*=\s*["']?(\d{1,2})(?:px)?["']?(?:\s|$)/i.exec(attrs);
      const attrH = /\bheight\s*=\s*["']?(\d{1,2})(?:px)?["']?(?:\s|$)/i.exec(attrs);
      const wNum = attrW?.[1] ? Number.parseInt(attrW[1], 10) : null;
      const hNum = attrH?.[1] ? Number.parseInt(attrH[1], 10) : null;
      if ((wNum !== null && wNum > 0 && wNum < 24) || (hNum !== null && hNum > 0 && hNum < 24)) {
        sub24Reason = `${wNum ?? "?"}x${hNum ?? "?"}px HTML attr`;
      }
    }

    if (!sub24Reason) {
      const clsMatch = /\bclass\s*=\s*["']([^"']+)["']/i.exec(attrs);
      const cls = clsMatch?.[1] ?? "";
      // Tailwind w-3/w-4/w-5 or h-3/h-4/h-5 (12px/16px/20px < 24px) without min-w-6 / min-h-6 / p-2+
      if (
        /\b(?:w-[345]|h-[345]|size-[345])\b/.test(cls) &&
        !/\b(?:min-w-(?:6|7|8|9|10|11|12|\[24px\])|min-h-(?:6|7|8|9|10|11|12|\[24px\])|p-[2345])\b/.test(
          cls
        )
      ) {
        sub24Reason = `Tailwind sub-24px class (${cls.trim().slice(0, 48)})`;
      }
    }

    if (sub24Reason) {
      const idOrClass =
        /\b(?:id|aria-label|class)\s*=\s*["']([^"']{1,40})["']/i.exec(attrs)?.[1] ?? tag;
      sub24Samples.push(`<${tag} "${idOrClass}"> (${sub24Reason})`);
      if (sub24Samples.length >= 12) break;
    }
  }

  const hasBatteryHardwareKeywords =
    /\b(?:kwh|wh|lifepo4|batteriepass|balkonkraftwerk|heimspeicher|e-bike|ebike|pedelec|akku)\b/i.test(
      visiblePlain
    );
  const pureDigitalEligible = missingArt50Disclosure || sub24Samples.length > 0;
  const assignedBucket = assignCohortBucket7030(domain, {
    hasBatterySignals: hasBatteryHardwareKeywords,
    pureDigitalEligible,
  });

  const parts: string[] = [];
  if (missingArt50Disclosure) {
    parts.push(
      `AI/Chat widget (${detectedWidgets.join(", ")}) lacks visible EU AI Act Art. 50 AI transparency disclosure (grace expired 2026-12-02)`
    );
  } else if (detectedWidgets.length > 0) {
    parts.push(
      `AI/Chat widget (${detectedWidgets.join(", ")}) detected with visible AI disclosure text`
    );
  }
  if (sub24Samples.length > 0) {
    parts.push(
      `${sub24Samples.length} interactive control(s) < 24x24 CSS px (WCAG 2.5.8 / EN 301 549 v4.1.1 violation risk)`
    );
  }

  const summary =
    parts.length > 0
      ? `Pure-Digital Storefront Audit: ${parts.join("; ")}.`
      : "No unlabelled third-party AI chat widgets or explicit <24x24px inline controls detected in initial HTML snapshot.";

  return {
    detected_widgets: detectedWidgets,
    eu_ai_act_art50_disclosure_present: disclosurePresent,
    missing_eu_ai_act_art50_disclosure: missingArt50Disclosure,
    eu_ai_act_art50_deadline_expired: "2026-12-02",
    wcag_258_sub24px_controls_count: sub24Samples.length,
    wcag_258_sub24px_samples: sub24Samples,
    en_301_549_version: "v4.1.1",
    pure_digital_cohort_eligible: pureDigitalEligible,
    cohort_allocation: {
      assigned_bucket: assignedBucket,
      battery_lmt_pct: 70,
      pure_digital_pct: 30,
    },
    summary,
  };
}

function buildAiShoppingVisibilityGap(params: {
  llmsTxtPresent: boolean;
  productJsonLdPresent: boolean;
  gtinOrOfferPresent: boolean;
}): AiShoppingVisibilityGap {
  const missingParts: string[] = [];
  if (!params.llmsTxtPresent) {
    missingParts.push("missing /llms.txt (llmstxt.org v2.1)");
  }
  if (!params.productJsonLdPresent) {
    missingParts.push("missing Schema.org/Product JSON-LD");
  } else if (!params.gtinOrOfferPresent) {
    missingParts.push("Product JSON-LD lacks offers/gtin14");
  }

  const summary =
    missingParts.length === 0
      ? "Storefront exposes /llms.txt and structured Schema.org/Product JSON-LD with GTIN/Offer metadata for AI shopping agents."
      : `AI Shopping & UCP Visibility Gap: ${missingParts.join("; ")}.`;

  return {
    llms_txt_present: params.llmsTxtPresent,
    product_jsonld_present: params.productJsonLdPresent,
    gtin_or_offer_present: params.gtinOrOfferPresent,
    summary,
  };
}

async function readCachedEdgeLiteSnapshot(
  db: D1DatabaseLike,
  domain: string
): Promise<EdgeInstantLiteAuditSnapshot | null> {
  try {
    const row = await db
      .prepare(
        "SELECT edge_lite_snapshot_json FROM lead_channel_attribution WHERE domain = ?"
      )
      .bind(domain)
      .first<{ edge_lite_snapshot_json: string | null }>();

    if (!row?.edge_lite_snapshot_json) return null;
    const parsed = JSON.parse(row.edge_lite_snapshot_json) as Partial<EdgeInstantLiteAuditSnapshot>;
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.domain === "string" &&
      Array.isArray(parsed.bfsg_sec14_missing_signals) &&
      Array.isArray(parsed.linked_pdf_urls) &&
      Array.isArray(parsed.vde_4105_risk_claims) &&
      parsed.ai_shopping_visibility_gap &&
      typeof parsed.ai_shopping_visibility_gap === "object"
    ) {
      return parsed as EdgeInstantLiteAuditSnapshot;
    }
    return null;
  } catch {
    return null;
  }
}

async function upsertEdgeLiteSnapshotInD1(params: {
  db: D1DatabaseLike;
  domain: string;
  channel: LeadAttributionChannel;
  snapshot: EdgeInstantLiteAuditSnapshot;
  nowIso: string;
}): Promise<void> {
  const { db, domain, channel, snapshot, nowIso } = params;
  const isImporter = channel === "PLAN_C_IMPORTER" ? 1 : 0;
  const isMicrotool = channel === "PLAN_B_MICROTOOL" ? 1 : 0;
  const aiWidgetBonus =
    (snapshot.ai_chat_and_target_size_audit?.missing_eu_ai_act_art50_disclosure ? 20 : 0) +
    ((snapshot.ai_chat_and_target_size_audit?.wcag_258_sub24px_controls_count ?? 0) > 0 ? 10 : 0);
  const computedPriority = Math.min(
    100,
    snapshot.bfsg_sec14_missing_signals.length * 10 +
      (snapshot.linked_pdf_urls.length > 0 ? 15 : 0) +
      snapshot.vde_4105_risk_claims.length * 25 +
      (!snapshot.ai_shopping_visibility_gap.llms_txt_present ? 10 : 0) +
      aiWidgetBonus
  );

  await db
    .prepare(
      `INSERT INTO lead_channel_attribution (
         domain,
         first_touch_channel,
         last_touch_channel,
         priority_score,
         importer_check_count,
         tool_self_check_count,
         edge_lite_snapshot_json,
         updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(domain) DO UPDATE SET
         last_touch_channel = excluded.last_touch_channel,
         priority_score = MAX(lead_channel_attribution.priority_score, excluded.priority_score),
         importer_check_count = lead_channel_attribution.importer_check_count + excluded.importer_check_count,
         tool_self_check_count = lead_channel_attribution.tool_self_check_count + excluded.tool_self_check_count,
         edge_lite_snapshot_json = excluded.edge_lite_snapshot_json,
         updated_at = excluded.updated_at`
    )
    .bind(
      domain,
      channel,
      channel,
      computedPriority,
      isImporter,
      isMicrotool,
      JSON.stringify(snapshot),
      nowIso
    )
    .run();
}

/**
 * Runs the Pure-JS Cloudflare Edge real-time HTML + `/llms.txt` instant lite audit
 * within a strict 2,200ms `AbortController` timeout and <= 512KB streamed body cap.
 */
export async function runEdgeInstantLiteAudit(
  domainOrUrl: string,
  options: RunEdgeInstantLiteAuditOptions = {}
): Promise<EdgeInstantLiteAuditSnapshot> {
  const startedAt = performance.now();
  const { url: targetUrl, domain } = validateEdgeLiteTargetUrl(
    domainOrUrl,
    startedAt
  );

  const db = options.db;
  const channel: LeadAttributionChannel = options.channel ?? "PLAN_B_MICROTOOL";
  const nowIso = options.nowIso ?? new Date().toISOString();

  // Check D1 cache when not forcing refresh
  const existingCached = db ? await readCachedEdgeLiteSnapshot(db, domain) : null;
  if (
    existingCached &&
    !options.forceRefresh &&
    existingCached.fetch_status === "LIVE_HTML"
  ) {
    return {
      ...existingCached,
      ai_chat_and_target_size_audit:
        existingCached.ai_chat_and_target_size_audit ??
        detectAiChatWidgetAndTargetSizeGap("", domain),
      fetch_status: "CACHED_D1",
      elapsed_ms: Number((performance.now() - startedAt).toFixed(2)),
    };
  }

  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const timeoutMs = Math.max(
    50,
    Math.min(
      options.timeoutMs ?? EDGE_INSTANT_LITE_TIMEOUT_MS,
      EDGE_INSTANT_LITE_TIMEOUT_MS
    )
  );

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const htmlFetchPromise = guardedFetchWithRedirects({
      initialUrl: targetUrl,
      fetchFn,
      signal: controller.signal,
      maxBytes: MAX_EDGE_INSTANT_LITE_HTML_BYTES,
      acceptHeader: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
      startedAt,
    });

    const llmsUrl = new URL("/llms.txt", targetUrl.origin);
    const llmsFetchPromise = guardedFetchWithRedirects({
      initialUrl: llmsUrl,
      fetchFn,
      signal: controller.signal,
      maxBytes: MAX_EDGE_INSTANT_LITE_LLMS_BYTES,
      acceptHeader: "text/plain,text/markdown;q=0.9,*/*;q=0.1",
      startedAt,
    }).catch((err) => {
      if (err instanceof EdgeInstantLiteSecurityError) {
        throw err;
      }
      return null;
    });

    const [htmlRes, llmsRes] = await Promise.all([
      htmlFetchPromise,
      llmsFetchPromise,
    ]);

    if (htmlRes.status < 200 || htmlRes.status >= 400 || !htmlRes.text.trim()) {
      throw new Error(`Origin HTTP status ${htmlRes.status}`);
    }

    // Enforce Negative ICP HTML content check (stock tickers / 思格)
    checkFetchedHtmlForEnterpriseDisqualifier(htmlRes.text, startedAt);

    const bfsgMissing = detectBfsgSec14MissingSignals(htmlRes.text);
    const linkedPdfs = extractLinkedPdfUrls(
      htmlRes.text,
      htmlRes.finalUrl.toString()
    );
    const vdeClaims = detectVde4105RiskClaims(htmlRes.text);
    const jsonLdSignals = inspectJsonLdProductSignals(htmlRes.text);
    const aiChatAndTargetAudit = detectAiChatWidgetAndTargetSizeGap(
      htmlRes.text,
      domain
    );

    const llmsTxtPresent = Boolean(
      llmsRes &&
        llmsRes.status >= 200 &&
        llmsRes.status < 300 &&
        !llmsRes.contentType.includes("text/html") &&
        !/^\s*<!doctype\s+html/i.test(llmsRes.text) &&
        !/^\s*<html\b/i.test(llmsRes.text) &&
        /^#\s+\S+/m.test(llmsRes.text)
    );

    const aiGap = buildAiShoppingVisibilityGap({
      llmsTxtPresent,
      productJsonLdPresent: jsonLdSignals.productJsonLdPresent,
      gtinOrOfferPresent: jsonLdSignals.gtinOrOfferPresent,
    });

    const snapshot: EdgeInstantLiteAuditSnapshot = {
      domain,
      target_url: targetUrl.toString(),
      final_url: htmlRes.finalUrl.toString(),
      fetch_status: "LIVE_HTML",
      http_status: htmlRes.status,
      html_bytes_inspected: htmlRes.byteLength,
      truncated_at_512kb: htmlRes.truncated,
      bfsg_sec14_missing_signals: bfsgMissing,
      linked_pdf_urls: linkedPdfs,
      vde_4105_risk_claims: vdeClaims,
      ai_shopping_visibility_gap: aiGap,
      ai_chat_and_target_size_audit: aiChatAndTargetAudit,
      elapsed_ms: Number((performance.now() - startedAt).toFixed(2)),
      audited_at: nowIso,
      disclaimer: EDGE_INSTANT_LITE_DISCLAIMER,
      fallback_reason: null,
    };

    if (db) {
      await upsertEdgeLiteSnapshotInD1({
        db,
        domain,
        channel,
        snapshot,
        nowIso,
      });
    }

    return snapshot;
  } catch (err) {
    // Re-throw security / Negative ICP / SSRF rejections without fallback caching!
    if (err instanceof EdgeInstantLiteSecurityError) {
      throw err;
    }

    // If a verified LIVE_HTML snapshot was already cached in D1, serve CACHED_D1 cleanly
    if (existingCached && existingCached.fetch_status === "LIVE_HTML") {
      return {
        ...existingCached,
        ai_chat_and_target_size_audit:
          existingCached.ai_chat_and_target_size_audit ??
          detectAiChatWidgetAndTargetSizeGap("", domain),
        fetch_status: "CACHED_D1",
        elapsed_ms: Number((performance.now() - startedAt).toFixed(2)),
        fallback_reason:
          err instanceof Error ? err.message : "origin_fetch_unavailable",
      };
    }

    // Graceful offline / timeout baseline fallback so `/scorecard/eu-audit/[domain]` never blanks or 404s
    const fallbackReason =
      controller.signal.aborted ||
      (err instanceof Error &&
        (err.name === "AbortError" || err.name === "TimeoutError"))
        ? `origin_timeout_${timeoutMs}ms`
        : err instanceof Error
          ? err.message
          : "origin_unreachable";

    const fallbackSnapshot: EdgeInstantLiteAuditSnapshot = {
      domain,
      target_url: targetUrl.toString(),
      final_url: targetUrl.toString(),
      fetch_status: "TIMEOUT_BASELINE_FALLBACK",
      http_status: null,
      html_bytes_inspected: 0,
      truncated_at_512kb: false,
      bfsg_sec14_missing_signals: [
        "UNVERIFIED_LIVE_TIMEOUT_CHECK_BFSG_SEC14_FOOTER",
      ],
      linked_pdf_urls: [],
      vde_4105_risk_claims: [],
      ai_shopping_visibility_gap: {
        llms_txt_present: false,
        product_jsonld_present: false,
        gtin_or_offer_present: false,
        summary:
          "Live storefront HTML timed out within the 2,200ms Edge budget; baseline EU Battery DPP & BFSG checklist displayed without fabricated DOM scores.",
      },
      ai_chat_and_target_size_audit: detectAiChatWidgetAndTargetSizeGap("", domain),
      elapsed_ms: Number((performance.now() - startedAt).toFixed(2)),
      audited_at: nowIso,
      disclaimer: EDGE_INSTANT_LITE_DISCLAIMER,
      fallback_reason: fallbackReason,
    };

    if (db) {
      await upsertEdgeLiteSnapshotInD1({
        db,
        domain,
        channel,
        snapshot: fallbackSnapshot,
        nowIso,
      });
    }

    return fallbackSnapshot;
  } finally {
    clearTimeout(timer);
  }
}
