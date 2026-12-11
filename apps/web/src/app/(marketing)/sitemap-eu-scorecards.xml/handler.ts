import { type DppCloudflareEnv, resolveDppEnv } from "@/lib/dpp/runtime";
import { checkGtmNegativeIcp } from "@/lib/gtm/human-intent-guard";
import { DEFAULT_SITE_ORIGIN, normalizeDomainSlug } from "@/lib/site-config";

export interface VerifiedScorecardLeadRow {
  domain: string;
  updated_at: string | null;
}

export interface EuScorecardSitemapEntry {
  domain: string;
  loc: string;
  lastmod: string;
}

export interface IndexNowPingOptions {
  domains: readonly string[];
  baseOrigin?: string;
  indexNowKey?: string | null;
  fetchFn?: typeof fetch;
  dryRun?: boolean;
}

export interface IndexNowPingResult {
  sent: boolean;
  reason?: "dry_run" | "missing_indexnow_key" | "empty_url_list" | string;
  status?: number;
  urlCount: number;
  urlList: string[];
}

const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";
const SITEMAP_LIMIT = 5000;

/**
 * Escapes all 5 XML predefined entities (`&`, `<`, `>`, `"`, `'`) to prevent XML injection.
 */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function resolveCanonicalOrigin(env?: Partial<DppCloudflareEnv>): string {
  const candidate =
    (typeof env?.PROD_BASE_URL === "string" && env.PROD_BASE_URL.trim()) ||
    (typeof env?.APP_URL === "string" && env.APP_URL.trim()) ||
    DEFAULT_SITE_ORIGIN;
  return candidate.replace(/\/+$/, "");
}

function normalizeIsoLastmod(rawTimestamp: string | null | undefined, fallbackIso: string): string {
  if (typeof rawTimestamp === "string" && rawTimestamp.trim().length > 0) {
    const parsed = new Date(rawTimestamp.trim());
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  return fallbackIso;
}

/**
 * Filters and normalizes raw `gtm_leads` rows for XML sitemap inclusion:
 * - Drops Negative ICP enterprise domains (`ecoflow.com`, `ankersolix.com`, `sigenergy.com`, etc.)
 * - Normalizes domain slugs and drops malformed hostnames
 * - Deduplicates normalized domains while preserving `updated_at DESC` ordering
 */
export function filterVerifiedScorecardSitemapEntries(
  rows: readonly VerifiedScorecardLeadRow[],
  baseOrigin: string = DEFAULT_SITE_ORIGIN,
  fallbackNowIso: string = new Date().toISOString()
): EuScorecardSitemapEntry[] {
  const cleanOrigin = baseOrigin.replace(/\/+$/, "") || DEFAULT_SITE_ORIGIN;
  const seen = new Set<string>();
  const entries: EuScorecardSitemapEntry[] = [];

  for (const row of rows) {
    const rawDomain = typeof row?.domain === "string" ? row.domain.trim() : "";
    if (!rawDomain) continue;

    if (checkGtmNegativeIcp(rawDomain).outOfScope) {
      continue;
    }

    const normalizedDomain = normalizeDomainSlug(rawDomain);
    if (!normalizedDomain) {
      continue;
    }

    if (checkGtmNegativeIcp(normalizedDomain).outOfScope) {
      continue;
    }

    if (seen.has(normalizedDomain)) {
      continue;
    }
    seen.add(normalizedDomain);

    entries.push({
      domain: normalizedDomain,
      loc: `${cleanOrigin}/scorecard/eu-audit/${encodeURIComponent(normalizedDomain)}`,
      lastmod: normalizeIsoLastmod(row.updated_at, fallbackNowIso),
    });
  }

  return entries;
}

/**
 * Renders a standards-compliant Sitemaps.org 0.9 XML document from verified SMB scorecard entries.
 */
export function buildEuScorecardsSitemapXml(entries: readonly EuScorecardSitemapEntry[]): string {
  const lines: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
  ];

  for (const entry of entries) {
    lines.push(
      "  <url>",
      `    <loc>${escapeXml(entry.loc)}</loc>`,
      `    <lastmod>${escapeXml(entry.lastmod)}</lastmod>`,
      "    <changefreq>weekly</changefreq>",
      "    <priority>0.8</priority>",
      "  </url>"
    );
  }

  lines.push("</urlset>", "");
  return lines.join("\n");
}

/**
 * GET handler for `/sitemap-eu-scorecards.xml`.
 *
 * Includes both `DE_EU` (German UWG § 7 zero-cold-email organic discovery track) and `CN_HK`
 * SMB storefronts with `audit_live_verified = 1`, strictly excluding enterprise denylisted brands
 * and emitting zero `Set-Cookie` headers.
 */
export async function handleEuScorecardsSitemapGet(
  _req: Request,
  overrideEnv?: Partial<DppCloudflareEnv>
): Promise<Response> {
  const env = await resolveDppEnv(overrideEnv);
  const baseOrigin = resolveCanonicalOrigin(env);
  const nowIso = new Date().toISOString();

  let rows: VerifiedScorecardLeadRow[] = [];
  let optedOutSet = new Set<string>();
  try {
    const optoutRes = await env.DB_EU.prepare(
      "SELECT domain FROM gtm_public_optouts LIMIT 10000"
    )
      .all<{ domain: string }>()
      .catch(() => ({ results: [] }));
    for (const r of optoutRes?.results ?? []) {
      const norm = normalizeDomainSlug(typeof r?.domain === "string" ? r.domain : "");
      if (norm) optedOutSet.add(norm);
    }
  } catch {
    optedOutSet = new Set<string>();
  }

  try {
    const queryResult = await env.DB_EU.prepare(
      `SELECT domain, updated_at
       FROM gtm_leads
       WHERE audit_live_verified = 1
       ORDER BY updated_at DESC
       LIMIT ${SITEMAP_LIMIT}`
    ).all<VerifiedScorecardLeadRow>();

    if (Array.isArray(queryResult?.results)) {
      rows = queryResult.results.filter((row) => {
        const norm = normalizeDomainSlug(typeof row?.domain === "string" ? row.domain : "");
        return Boolean(norm && !optedOutSet.has(norm));
      });
    }
  } catch {
    // Gracefully return an empty `<urlset>` with HTTP 200 if `gtm_leads` is empty or uninitialized
    rows = [];
  }

  const entries = filterVerifiedScorecardSitemapEntries(rows, baseOrigin, nowIso);
  const xmlBody = buildEuScorecardsSitemapXml(entries);

  const headers = new Headers({
    "Content-Type": "application/xml; charset=utf-8",
    "Cache-Control": "public, max-age=900, s-maxage=3600",
    "X-Content-Type-Options": "nosniff",
  });
  headers.delete("set-cookie");

  return new Response(xmlBody, {
    status: 200,
    headers,
  });
}

/**
 * Submits verified SMB `/scorecard/eu-audit/[domain]` URLs to IndexNow (`https://api.indexnow.org/indexnow`)
 * when `dryRun === false` and `indexNowKey` is configured.
 *
 * Enforces Negative ICP filtering and domain normalization on every candidate domain before building `urlList`.
 */
export async function pingIndexNowForScorecards(
  options: IndexNowPingOptions
): Promise<IndexNowPingResult> {
  const cleanOrigin = (options.baseOrigin?.trim() || DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");
  const seen = new Set<string>();
  const urlList: string[] = [];

  for (const raw of options.domains ?? []) {
    const candidate = typeof raw === "string" ? raw.trim() : "";
    if (!candidate) continue;
    if (checkGtmNegativeIcp(candidate).outOfScope) continue;
    const normalized = normalizeDomainSlug(candidate);
    if (!normalized) continue;
    if (checkGtmNegativeIcp(normalized).outOfScope) continue;
    if (seen.has(normalized)) continue;
    seen.add(normalized);
    urlList.push(`${cleanOrigin}/scorecard/eu-audit/${encodeURIComponent(normalized)}`);
  }

  const urlCount = urlList.length;

  if (options.dryRun !== false && Boolean(options.dryRun)) {
    return {
      sent: false,
      reason: "dry_run",
      urlCount,
      urlList,
    };
  }

  const trimmedKey = typeof options.indexNowKey === "string" ? options.indexNowKey.trim() : "";
  if (!trimmedKey) {
    return {
      sent: false,
      reason: "missing_indexnow_key",
      urlCount,
      urlList,
    };
  }

  if (urlCount === 0) {
    return {
      sent: false,
      reason: "empty_url_list",
      urlCount: 0,
      urlList,
    };
  }

  let host = "siteready.agiscorecard.com";
  try {
    host = new URL(cleanOrigin).hostname;
  } catch {
    // keep default canonical host
  }

  const effectiveFetch = options.fetchFn ?? globalThis.fetch;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8_000);

  try {
    const response = await effectiveFetch(INDEXNOW_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-IndexNow/1.0",
      },
      body: JSON.stringify({
        host,
        key: trimmedKey,
        keyLocation: `${cleanOrigin}/${encodeURIComponent(trimmedKey)}.txt`,
        urlList,
      }),
      signal: controller.signal,
    });

    return {
      sent: response.ok,
      status: response.status,
      reason: response.ok ? undefined : `indexnow_http_${response.status}`,
      urlCount,
      urlList,
    };
  } catch (err) {
    return {
      sent: false,
      reason: err instanceof Error ? err.message : "indexnow_network_error",
      urlCount,
      urlList,
    };
  } finally {
    clearTimeout(timer);
  }
}
