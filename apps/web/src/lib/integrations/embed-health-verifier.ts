import type { D1DatabaseLike, DppCloudflareEnv } from "@/lib/dpp/runtime";
import { checkMcpNegativeIcpInput } from "@/lib/seo/mcp-html-landing";
import { normalizeDomainSlug } from "@/lib/site-config";

/**
 * Plan D — Pure-JS Cloudflare Edge Live Storefront Embed Health Verifier
 *
 * Performs a bounded 3,500ms HTTP fetch against a paid SMB merchant's live page
 * with strict SSRF protection and Negative ICP enterprise exclusion:
 * 1. Blocks localhost, 127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16,
 *    169.254.0.0/16, CGNAT, multicast, IPv6 loopback/ULA/link-local/v4-mapped,
 *    and non-HTTP(S) schemes across initial target and every redirect hop.
 * 2. Verifies actual rendered HTML DOM markers:
 *    - `dpp_link_found`: `/01/<gtin14>` or `/p/<brand_slug>/<sku_slug>` anchor link
 *    - `agent_catalog_link_found`: `<link rel="alternate" type="application/json" href=".../api/public/agent-catalog/<domain>">`
 *    - `bfsg_link_found`: `§14 BFSG` / `Barrierefreiheitserklärung` anchor link
 * 3. When verified, stamps `storefront_plugin_installs.live_verified_at` and
 *    `lead_channel_attribution.paid_79_activated_at = COALESCE(paid_79_activated_at, nowIso)`.
 */

export const EMBED_HEALTH_TIMEOUT_MS = 3500;
export const MAX_EMBED_HEALTH_HTML_BYTES = 524_288; // 512 KiB (< 1.5 MiB hard ceiling)
export const MAX_EMBED_HEALTH_REDIRECTS = 3;

export type EmbedVerifierErrorCode =
  | "NEGATIVE_ICP_EXCLUDED"
  | "SSRF_BLOCKED_SCHEME"
  | "SSRF_BLOCKED_HOST"
  | "SSRF_BLOCKED_IP"
  | "INVALID_URL"
  | "TOO_MANY_REDIRECTS"
  | "TIMEOUT"
  | "BODY_TOO_LARGE"
  | "HTTP_STATUS_ERROR"
  | "FETCH_FAILED";

export interface EmbedUrlValidationResult {
  ok: boolean;
  url: URL | null;
  code?: EmbedVerifierErrorCode;
  reason?: string;
}

export interface VerifyMerchantStorefrontEmbedParams {
  tenantId: string;
  domain: string;
  targetPath?: string | null;
  platformFallback?: "SHOPIFY_LIQUID" | "WOOCOMMERCE_ZIP";
  fetchFn?: typeof globalThis.fetch;
  nowIso?: string;
  timeoutMs?: number;
}

export interface VerifyMerchantStorefrontEmbedResult {
  ok: boolean;
  verified: boolean;
  code: "VERIFIED" | "MARKERS_INCOMPLETE" | EmbedVerifierErrorCode;
  tenant_id: string;
  domain: string;
  checked_url: string | null;
  http_status: number | null;
  dpp_link_found: boolean;
  agent_catalog_link_found: boolean;
  bfsg_link_found: boolean;
  peer_badge_link_found: boolean;
  matched_dpp_href: string | null;
  matched_agent_catalog_href: string | null;
  matched_bfsg_href: string | null;
  live_verified_at: string | null;
  paid_79_activated_at: string | null;
  error?: string;
}

function isBlockedIpv4Address(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return false;
    const n = Number.parseInt(part, 10);
    if (!Number.isFinite(n) || n < 0 || n > 255) return true;
    octets.push(n);
  }
  const [a, b, c] = octets;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
  if (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) return true;
  if (a === 203 && b === 0 && c === 113) return true;
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isIpv4Literal(host: string): boolean {
  const parts = host.split(".");
  return parts.length === 4 && parts.every((p) => /^\d{1,3}$/.test(p));
}

function isBlockedIpv6Literal(rawHost: string): boolean {
  const stripped = rawHost.replace(/^\[|\]$/g, "").toLowerCase();
  if (!stripped.includes(":")) return false;

  const noZone = stripped.split("%")[0] ?? stripped;
  if (noZone === "::" || noZone === "::1" || noZone === "0:0:0:0:0:0:0:1" || noZone === "0:0:0:0:0:0:0:0") {
    return true;
  }

  // Unique local fc00::/7 (fc.. / fd..) and link-local fe80::/10 (fe8.. - feb..)
  if (/^f[cd][0-9a-f]{0,2}:/.test(noZone) || /^fe[89ab][0-9a-f]?:/.test(noZone)) {
    return true;
  }
  // Multicast ff00::/8
  if (noZone.startsWith("ff")) {
    return true;
  }

  // Dotted IPv4-mapped or translated tail (e.g. ::ffff:127.0.0.1)
  const dottedTail = /(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/.exec(noZone);
  if (dottedTail?.[1]) {
    return isBlockedIpv4Address(dottedTail[1]);
  }

  // Hex IPv4-mapped ::ffff:7f00:0001 or 0:0:0:0:0:ffff:xxxx:yyyy
  const hexMapped = /(?:::ffff:|0:0:0:0:0:ffff:)([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(
    noZone
  );
  if (hexMapped?.[1] && hexMapped?.[2]) {
    const hi = Number.parseInt(hexMapped[1], 16);
    const lo = Number.parseInt(hexMapped[2], 16);
    const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isBlockedIpv4Address(ipv4);
  }

  return false;
}

/**
 * Pure-JS Edge SSRF & Negative ICP URL validator.
 */
export function validateStorefrontOutboundUrl(
  rawUrl: string
): EmbedUrlValidationResult {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return {
      ok: false,
      url: null,
      code: "INVALID_URL",
      reason: "Target storefront URL must not be empty.",
    };
  }

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(trimmed);
  if (schemeMatch?.[1]) {
    const scheme = schemeMatch[1].toLowerCase();
    if (scheme !== "https" && scheme !== "http") {
      return {
        ok: false,
        url: null,
        code: "SSRF_BLOCKED_SCHEME",
        reason: `Scheme "${scheme}:" is blocked by SSRF policy; only HTTP(S) is allowed.`,
      };
    }
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      ok: false,
      url: null,
      code: "INVALID_URL",
      reason: "Malformed storefront URL.",
    };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return {
      ok: false,
      url: null,
      code: "SSRF_BLOCKED_SCHEME",
      reason: `Protocol "${parsed.protocol}" is blocked by SSRF policy.`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      url: null,
      code: "SSRF_BLOCKED_HOST",
      reason: "Embedded URL credentials are prohibited by SSRF policy.",
    };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/\.+$/, "");
  if (
    !hostname ||
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal") ||
    hostname === "metadata.google.internal"
  ) {
    return {
      ok: false,
      url: null,
      code: "SSRF_BLOCKED_HOST",
      reason: `Hostname "${hostname || "(empty)"}" is blocked by SSRF policy.`,
    };
  }

  // Block raw single-integer / hex / octal IPv4 hostnames
  if (/^(?:0x[0-9a-f]+|\d+)$/i.test(hostname)) {
    return {
      ok: false,
      url: null,
      code: "SSRF_BLOCKED_IP",
      reason: `Numeric IP literal "${hostname}" is blocked by SSRF policy.`,
    };
  }

  if (hostname.startsWith("[") || hostname.includes(":")) {
    if (isBlockedIpv6Literal(hostname)) {
      return {
        ok: false,
        url: null,
        code: "SSRF_BLOCKED_IP",
        reason: `IPv6 address "${hostname}" is blocked by SSRF policy.`,
      };
    }
    return {
      ok: false,
      url: null,
      code: "SSRF_BLOCKED_IP",
      reason: "Direct IP literals are prohibited for merchant storefront verification.",
    };
  }

  if (isIpv4Literal(hostname)) {
    if (isBlockedIpv4Address(hostname)) {
      return {
        ok: false,
        url: null,
        code: "SSRF_BLOCKED_IP",
        reason: `Private or loopback IPv4 "${hostname}" is blocked by SSRF policy.`,
      };
    }
    return {
      ok: false,
      url: null,
      code: "SSRF_BLOCKED_IP",
      reason: "Direct IP literals are prohibited; provide a public SMB domain name.",
    };
  }

  const icpCheck = checkMcpNegativeIcpInput(hostname, parsed.toString());
  if (icpCheck.excluded) {
    return {
      ok: false,
      url: null,
      code: "NEGATIVE_ICP_EXCLUDED",
      reason:
        icpCheck.reason ??
        "Enterprise domain excluded under SiteReady AI Negative ICP Mandate.",
    };
  }

  return { ok: true, url: parsed };
}

function buildInitialVerifyTargetUrl(
  rawDomain: string,
  targetPath?: string | null
): EmbedUrlValidationResult {
  const trimmedDomain = rawDomain.trim();
  const icpPrecheck = checkMcpNegativeIcpInput(trimmedDomain, targetPath ?? "");
  if (icpPrecheck.excluded) {
    return {
      ok: false,
      url: null,
      code: "NEGATIVE_ICP_EXCLUDED",
      reason:
        icpPrecheck.reason ??
        "Enterprise domain excluded under SiteReady AI Negative ICP Mandate.",
    };
  }

  // If caller passed a full URL or scheme-prefixed string in domain or targetPath, run SSRF check directly
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmedDomain)) {
    const directCheck = validateStorefrontOutboundUrl(trimmedDomain);
    if (!directCheck.ok || !directCheck.url) {
      return directCheck;
    }
    if (targetPath && targetPath.trim().length > 0) {
      const pathStr = targetPath.trim();
      if (pathStr.startsWith("//") || /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(pathStr)) {
        return validateStorefrontOutboundUrl(pathStr.startsWith("//") ? `https:${pathStr}` : pathStr);
      }
      const joined = new URL(pathStr.startsWith("/") ? pathStr : `/${pathStr}`, directCheck.url.origin);
      return validateStorefrontOutboundUrl(joined.toString());
    }
    return directCheck;
  }

  // Check if rawDomain itself looks like localhost or an IP literal before domain-slug normalization
  const bareHost = trimmedDomain
    .toLowerCase()
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "");
  if (
    bareHost === "localhost" ||
    bareHost.endsWith(".localhost") ||
    bareHost.endsWith(".local") ||
    bareHost.endsWith(".internal") ||
    bareHost.startsWith("[") ||
    isIpv4Literal(bareHost) ||
    /^(?:0x[0-9a-f]+|\d+)$/i.test(bareHost)
  ) {
    return validateStorefrontOutboundUrl(`https://${trimmedDomain}`);
  }

  const normalizedDomain = normalizeDomainSlug(trimmedDomain);
  if (!normalizedDomain) {
    return {
      ok: false,
      url: null,
      code: "INVALID_URL",
      reason: "Invalid merchant storefront domain.",
    };
  }

  let safePath = "/";
  if (typeof targetPath === "string" && targetPath.trim().length > 0) {
    const candidatePath = targetPath.trim();
    if (
      candidatePath.startsWith("//") ||
      /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidatePath)
    ) {
      const probed = validateStorefrontOutboundUrl(
        candidatePath.startsWith("//") ? `https:${candidatePath}` : candidatePath
      );
      if (!probed.ok) return probed;
      if (probed.url && probed.url.hostname.toLowerCase() !== normalizedDomain) {
        return {
          ok: false,
          url: null,
          code: "SSRF_BLOCKED_HOST",
          reason: "targetPath cannot redirect verification to a different origin.",
        };
      }
      safePath = probed.url ? `${probed.url.pathname}${probed.url.search}` : "/";
    } else {
      safePath = candidatePath.startsWith("/") ? candidatePath : `/${candidatePath}`;
    }
  }

  return validateStorefrontOutboundUrl(`https://${normalizedDomain}${safePath}`);
}

async function readBoundedHtmlText(
  res: Response,
  maxBytes: number
): Promise<{ ok: true; html: string } | { ok: false; code: "BODY_TOO_LARGE" }> {
  const contentLength = res.headers.get("content-length");
  if (contentLength) {
    const parsedLen = Number.parseInt(contentLength, 10);
    if (Number.isFinite(parsedLen) && parsedLen > maxBytes) {
      return { ok: false, code: "BODY_TOO_LARGE" };
    }
  }

  if (!res.body) {
    const fallbackText = await res.text();
    if (new TextEncoder().encode(fallbackText).byteLength > maxBytes) {
      return { ok: false, code: "BODY_TOO_LARGE" };
    }
    return { ok: true, html: fallbackText };
  }

  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
      total += bytes.byteLength;
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined);
        return { ok: false, code: "BODY_TOO_LARGE" };
      }
      chunks.push(bytes);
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
  return { ok: true, html: new TextDecoder("utf-8", { fatal: false }).decode(merged) };
}

export interface ParsedEmbedMarkers {
  dpp_link_found: boolean;
  agent_catalog_link_found: boolean;
  bfsg_link_found: boolean;
  peer_badge_link_found: boolean;
  matched_dpp_href: string | null;
  matched_agent_catalog_href: string | null;
  matched_bfsg_href: string | null;
}

/**
 * Inspects rendered HTML (ignoring comments) for the 3 required Plan D compliance markers.
 */
export function inspectStorefrontHtmlMarkers(
  rawHtml: string,
  expectedDomain: string
): ParsedEmbedMarkers {
  const cleanHtml = rawHtml.replace(/<!--[\s\S]*?-->/g, " ");
  const encodedDomain = encodeURIComponent(expectedDomain.toLowerCase());
  const lowerDomain = expectedDomain.toLowerCase();

  let matchedDppHref: string | null = null;
  let matchedCatalogHref: string | null = null;
  let matchedBfsgHref: string | null = null;
  let peerBadgeFound = false;

  const dppPathRe =
    /(?:^|https?:\/\/[^/"'\s]+)(?:\/01\/\d{14}(?:\/(?:10|21)\/[^"'\s?#]+)?|\/p\/[a-z0-9][a-z0-9-]{0,47}\/[a-z0-9][a-z0-9-]{0,47})(?:$|[/?#])/i;

  const anchorRe = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;
  let anchorMatch: RegExpExecArray | null;
  while ((anchorMatch = anchorRe.exec(cleanHtml)) !== null) {
    const attrs = anchorMatch[1] ?? "";
    const innerText = (anchorMatch[2] ?? "").replace(/<[^>]+>/g, " ").trim();
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(attrs);
    const rawHref = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? "")
      .replace(/&amp;/g, "&")
      .trim();
    if (!rawHref) continue;

    if (!matchedDppHref && dppPathRe.test(rawHref)) {
      matchedDppHref = rawHref;
    }

    const lowerHref = rawHref.toLowerCase();
    const lowerText = innerText.toLowerCase();
    if (
      !matchedBfsgHref &&
      (lowerHref.includes("barrierefreiheit") ||
        lowerHref.includes("accessibility-statement") ||
        lowerHref.includes("bfsg") ||
        lowerText.includes("barrierefreiheit") ||
        lowerText.includes("§14 bfsg") ||
        lowerText.includes("§ 14 bfsg"))
    ) {
      matchedBfsgHref = rawHref;
    }

    if (lowerHref.includes("ref=storefront_badge")) {
      peerBadgeFound = true;
    }
  }

  const linkTagRe = /<link\b([^>]*)\/?>/gi;
  let linkMatch: RegExpExecArray | null;
  while ((linkMatch = linkTagRe.exec(cleanHtml)) !== null) {
    const attrs = linkMatch[1] ?? "";
    const relMatch = /\brel\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(attrs);
    const hrefMatch = /\bhref\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i.exec(attrs);
    const relVal = (relMatch?.[1] ?? relMatch?.[2] ?? relMatch?.[3] ?? "").toLowerCase();
    const rawHref = (hrefMatch?.[1] ?? hrefMatch?.[2] ?? hrefMatch?.[3] ?? "")
      .replace(/&amp;/g, "&")
      .trim();
    if (!rawHref) continue;
    const lowerHref = rawHref.toLowerCase();

    if (
      relVal.includes("alternate") &&
      lowerHref.includes("/api/public/agent-catalog/") &&
      (lowerHref.includes(lowerDomain) || lowerHref.includes(encodedDomain))
    ) {
      matchedCatalogHref = rawHref;
      break;
    }
  }

  return {
    dpp_link_found: Boolean(matchedDppHref),
    agent_catalog_link_found: Boolean(matchedCatalogHref),
    bfsg_link_found: Boolean(matchedBfsgHref),
    peer_badge_link_found: peerBadgeFound,
    matched_dpp_href: matchedDppHref,
    matched_agent_catalog_href: matchedCatalogHref,
    matched_bfsg_href: matchedBfsgHref,
  };
}

export async function stampStorefrontActivationInD1(
  db: D1DatabaseLike,
  params: {
    tenantId: string;
    domain: string;
    platform?: "SHOPIFY_LIQUID" | "WOOCOMMERCE_ZIP";
    markDownloaded?: boolean;
    markLiveVerified?: boolean;
    nowIso: string;
  }
): Promise<{
  live_verified_at: string | null;
  paid_79_activated_at: string;
}> {
  const platform = params.platform ?? "SHOPIFY_LIQUID";
  const nowIso = params.nowIso;

  if (params.markDownloaded && params.markLiveVerified) {
    await db
      .prepare(
        `INSERT INTO storefront_plugin_installs (
          tenant_id, domain, platform, downloaded_at, live_verified_at, badge_referral_clicks
        ) VALUES (?, ?, ?, ?, ?, 0)
        ON CONFLICT(tenant_id) DO UPDATE SET
          domain = excluded.domain,
          platform = excluded.platform,
          downloaded_at = excluded.downloaded_at,
          live_verified_at = excluded.live_verified_at`
      )
      .bind(params.tenantId, params.domain, platform, nowIso, nowIso)
      .run();
  } else if (params.markDownloaded) {
    await db
      .prepare(
        `INSERT INTO storefront_plugin_installs (
          tenant_id, domain, platform, downloaded_at, live_verified_at, badge_referral_clicks
        ) VALUES (?, ?, ?, ?, NULL, 0)
        ON CONFLICT(tenant_id) DO UPDATE SET
          domain = excluded.domain,
          platform = excluded.platform,
          downloaded_at = excluded.downloaded_at`
      )
      .bind(params.tenantId, params.domain, platform, nowIso)
      .run();
  } else if (params.markLiveVerified) {
    await db
      .prepare(
        `INSERT INTO storefront_plugin_installs (
          tenant_id, domain, platform, downloaded_at, live_verified_at, badge_referral_clicks
        ) VALUES (?, ?, ?, ?, ?, 0)
        ON CONFLICT(tenant_id) DO UPDATE SET
          domain = excluded.domain,
          live_verified_at = excluded.live_verified_at`
      )
      .bind(params.tenantId, params.domain, platform, nowIso, nowIso)
      .run();
  }

  await db
    .prepare(
      `INSERT INTO lead_channel_attribution (
        domain,
        first_touch_channel,
        last_touch_channel,
        priority_score,
        importer_check_count,
        tool_self_check_count,
        paid_79_activated_at,
        onboarding_48h_nudged,
        updated_at
      ) VALUES (?, 'PLAN_D_ECOSYSTEM', 'PLAN_D_ECOSYSTEM', 0, 0, 0, ?, 0, ?)
      ON CONFLICT(domain) DO UPDATE SET
        paid_79_activated_at = COALESCE(lead_channel_attribution.paid_79_activated_at, excluded.paid_79_activated_at),
        updated_at = excluded.updated_at`
    )
    .bind(params.domain, nowIso, nowIso)
    .run();

  const installRow = await db
    .prepare(
      "SELECT live_verified_at FROM storefront_plugin_installs WHERE tenant_id = ?"
    )
    .bind(params.tenantId)
    .first<{ live_verified_at: string | null }>();

  const attrRow = await db
    .prepare(
      "SELECT paid_79_activated_at FROM lead_channel_attribution WHERE domain = ?"
    )
    .bind(params.domain)
    .first<{ paid_79_activated_at: string | null }>();

  return {
    live_verified_at: installRow?.live_verified_at ?? (params.markLiveVerified ? nowIso : null),
    paid_79_activated_at: attrRow?.paid_79_activated_at ?? nowIso,
  };
}

/**
 * Fetches the merchant's live storefront page (bounded 3,500ms, SSRF & Negative ICP guarded),
 * verifies all 3 required Plan D compliance DOM markers, and stamps D1 activation timestamps.
 */
export async function verifyMerchantStorefrontEmbedHealth(
  env: Pick<DppCloudflareEnv, "DB_EU">,
  params: VerifyMerchantStorefrontEmbedParams
): Promise<VerifyMerchantStorefrontEmbedResult> {
  const nowIso = params.nowIso ?? new Date().toISOString();
  const effectiveTimeoutMs = Math.min(
    EMBED_HEALTH_TIMEOUT_MS,
    Math.max(250, params.timeoutMs ?? EMBED_HEALTH_TIMEOUT_MS)
  );
  const fetchImpl = params.fetchFn ?? globalThis.fetch;

  const initialTarget = buildInitialVerifyTargetUrl(
    params.domain,
    params.targetPath
  );
  if (!initialTarget.ok || !initialTarget.url) {
    return {
      ok: false,
      verified: false,
      code: initialTarget.code ?? "INVALID_URL",
      tenant_id: params.tenantId,
      domain: params.domain.trim().toLowerCase(),
      checked_url: null,
      http_status: null,
      dpp_link_found: false,
      agent_catalog_link_found: false,
      bfsg_link_found: false,
      peer_badge_link_found: false,
      matched_dpp_href: null,
      matched_agent_catalog_href: null,
      matched_bfsg_href: null,
      live_verified_at: null,
      paid_79_activated_at: null,
      error: initialTarget.reason ?? "Invalid or blocked storefront URL.",
    };
  }

  const normalizedDomain =
    normalizeDomainSlug(initialTarget.url.hostname) ??
    initialTarget.url.hostname.toLowerCase();

  const controller = new AbortController();
  const timeoutHandle = setTimeout(() => controller.abort(), effectiveTimeoutMs);

  let currentUrl = initialTarget.url;
  let finalResponse: Response | null = null;

  try {
    for (let hop = 0; hop <= MAX_EMBED_HEALTH_REDIRECTS; hop++) {
      const res = await fetchImpl(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5",
          "User-Agent":
            "SiteReadyEmbedHealthVerifier/1.0 (+https://siteready.agiscorecard.com/eu-battery)",
        },
      });

      if (res.status >= 300 && res.status < 400) {
        const locationHeader = res.headers.get("location");
        if (!locationHeader) {
          finalResponse = res;
          break;
        }
        if (hop === MAX_EMBED_HEALTH_REDIRECTS) {
          return {
            ok: false,
            verified: false,
            code: "TOO_MANY_REDIRECTS",
            tenant_id: params.tenantId,
            domain: normalizedDomain,
            checked_url: currentUrl.toString(),
            http_status: res.status,
            dpp_link_found: false,
            agent_catalog_link_found: false,
            bfsg_link_found: false,
            peer_badge_link_found: false,
            matched_dpp_href: null,
            matched_agent_catalog_href: null,
            matched_bfsg_href: null,
            live_verified_at: null,
            paid_79_activated_at: null,
            error: "Storefront URL exceeded maximum redirect hops (3).",
          };
        }

        let resolvedRedirect: string;
        try {
          resolvedRedirect = new URL(locationHeader, currentUrl.toString()).toString();
        } catch {
          return {
            ok: false,
            verified: false,
            code: "INVALID_URL",
            tenant_id: params.tenantId,
            domain: normalizedDomain,
            checked_url: currentUrl.toString(),
            http_status: res.status,
            dpp_link_found: false,
            agent_catalog_link_found: false,
            bfsg_link_found: false,
            peer_badge_link_found: false,
            matched_dpp_href: null,
            matched_agent_catalog_href: null,
            matched_bfsg_href: null,
            live_verified_at: null,
            paid_79_activated_at: null,
            error: "Malformed redirect Location header.",
          };
        }

        const hopValidation = validateStorefrontOutboundUrl(resolvedRedirect);
        if (!hopValidation.ok || !hopValidation.url) {
          return {
            ok: false,
            verified: false,
            code: hopValidation.code ?? "SSRF_BLOCKED_HOST",
            tenant_id: params.tenantId,
            domain: normalizedDomain,
            checked_url: currentUrl.toString(),
            http_status: res.status,
            dpp_link_found: false,
            agent_catalog_link_found: false,
            bfsg_link_found: false,
            peer_badge_link_found: false,
            matched_dpp_href: null,
            matched_agent_catalog_href: null,
            matched_bfsg_href: null,
            live_verified_at: null,
            paid_79_activated_at: null,
            error: hopValidation.reason ?? "Redirect target blocked by SSRF policy.",
          };
        }

        currentUrl = hopValidation.url;
        continue;
      }

      finalResponse = res;
      break;
    }

    if (!finalResponse) {
      return {
        ok: false,
        verified: false,
        code: "FETCH_FAILED",
        tenant_id: params.tenantId,
        domain: normalizedDomain,
        checked_url: currentUrl.toString(),
        http_status: null,
        dpp_link_found: false,
        agent_catalog_link_found: false,
        bfsg_link_found: false,
        peer_badge_link_found: false,
        matched_dpp_href: null,
        matched_agent_catalog_href: null,
        matched_bfsg_href: null,
        live_verified_at: null,
        paid_79_activated_at: null,
        error: "No HTTP response received from storefront.",
      };
    }

    if (finalResponse.status < 200 || finalResponse.status >= 300) {
      return {
        ok: false,
        verified: false,
        code: "HTTP_STATUS_ERROR",
        tenant_id: params.tenantId,
        domain: normalizedDomain,
        checked_url: currentUrl.toString(),
        http_status: finalResponse.status,
        dpp_link_found: false,
        agent_catalog_link_found: false,
        bfsg_link_found: false,
        peer_badge_link_found: false,
        matched_dpp_href: null,
        matched_agent_catalog_href: null,
        matched_bfsg_href: null,
        live_verified_at: null,
        paid_79_activated_at: null,
        error: `Storefront responded with HTTP ${finalResponse.status}.`,
      };
    }

    const bodyRead = await readBoundedHtmlText(
      finalResponse,
      MAX_EMBED_HEALTH_HTML_BYTES
    );
    if (!bodyRead.ok) {
      return {
        ok: false,
        verified: false,
        code: "BODY_TOO_LARGE",
        tenant_id: params.tenantId,
        domain: normalizedDomain,
        checked_url: currentUrl.toString(),
        http_status: finalResponse.status,
        dpp_link_found: false,
        agent_catalog_link_found: false,
        bfsg_link_found: false,
        peer_badge_link_found: false,
        matched_dpp_href: null,
        matched_agent_catalog_href: null,
        matched_bfsg_href: null,
        live_verified_at: null,
        paid_79_activated_at: null,
        error: "Storefront HTML response exceeded 512 KiB verification limit.",
      };
    }

    const markers = inspectStorefrontHtmlMarkers(bodyRead.html, normalizedDomain);
    const verified =
      markers.dpp_link_found &&
      markers.agent_catalog_link_found &&
      markers.bfsg_link_found;

    let liveVerifiedAt: string | null = null;
    let paid79ActivatedAt: string | null = null;

    if (verified) {
      const stamped = await stampStorefrontActivationInD1(env.DB_EU, {
        tenantId: params.tenantId,
        domain: normalizedDomain,
        platform: params.platformFallback ?? "SHOPIFY_LIQUID",
        markLiveVerified: true,
        nowIso,
      });
      liveVerifiedAt = stamped.live_verified_at;
      paid79ActivatedAt = stamped.paid_79_activated_at;
    }

    return {
      ok: true,
      verified,
      code: verified ? "VERIFIED" : "MARKERS_INCOMPLETE",
      tenant_id: params.tenantId,
      domain: normalizedDomain,
      checked_url: currentUrl.toString(),
      http_status: finalResponse.status,
      dpp_link_found: markers.dpp_link_found,
      agent_catalog_link_found: markers.agent_catalog_link_found,
      bfsg_link_found: markers.bfsg_link_found,
      peer_badge_link_found: markers.peer_badge_link_found,
      matched_dpp_href: markers.matched_dpp_href,
      matched_agent_catalog_href: markers.matched_agent_catalog_href,
      matched_bfsg_href: markers.matched_bfsg_href,
      live_verified_at: liveVerifiedAt,
      paid_79_activated_at: paid79ActivatedAt,
    };
  } catch (err) {
    const isAbort =
      (err instanceof Error && err.name === "AbortError") ||
      controller.signal.aborted;
    return {
      ok: false,
      verified: false,
      code: isAbort ? "TIMEOUT" : "FETCH_FAILED",
      tenant_id: params.tenantId,
      domain: normalizedDomain,
      checked_url: currentUrl.toString(),
      http_status: null,
      dpp_link_found: false,
      agent_catalog_link_found: false,
      bfsg_link_found: false,
      peer_badge_link_found: false,
      matched_dpp_href: null,
      matched_agent_catalog_href: null,
      matched_bfsg_href: null,
      live_verified_at: null,
      paid_79_activated_at: null,
      error: isAbort
        ? `Storefront verification timed out after ${effectiveTimeoutMs}ms.`
        : err instanceof Error
          ? err.message
          : "Storefront fetch failed.",
    };
  } finally {
    clearTimeout(timeoutHandle);
  }
}
