import type { D1DatabaseLike, DppCloudflareEnv } from "@/lib/dpp/runtime";
import { containsNegativeIcpEnterprise } from "@/lib/seo/llms-compiler";
import { getSiteOrigin } from "@/lib/site-config";

/**
 * Pure-JS Cloudflare Edge IndexNow Key Verification & Batch URL Pusher
 *
 * - Zero `node:*` imports (100% safe for `.open-next/worker.js`)
 * - Enforces Negative ICP Enterprise Exclusion before pushing URLs to Bing / Yandex / Seznam / Naver IndexNow
 * - Constant-time ASCII key comparison for `/[indexnow_key].txt` verification
 */

export const DEFAULT_FALLBACK_INDEXNOW_KEY = "c7e31542a9f04d82b6e1902345ab7718";
export const INDEXNOW_ENDPOINT_URL = "https://api.indexnow.org/indexnow";

const VALID_INDEXNOW_KEY_RE = /^[a-zA-Z0-9-]{8,128}$/;

export function isValidIndexNowKey(raw: unknown): raw is string {
  if (typeof raw !== "string") return false;
  return VALID_INDEXNOW_KEY_RE.test(raw.trim());
}

/**
 * Resolves the active IndexNow key from `env?.INDEXNOW_KEY` or `env?.INDEXNOW_API_KEY`
 * if valid (8..128 alphanumeric/hex/hyphen chars), falling back deterministically to
 * `c7e31542a9f04d82b6e1902345ab7718`.
 */
export function resolveIndexNowKey(
  env?: Partial<DppCloudflareEnv> | Record<string, unknown> | null
): string {
  if (env !== undefined) {
    const primary = env?.INDEXNOW_KEY;
    if (isValidIndexNowKey(primary)) {
      return primary.trim();
    }
    const secondary = env?.INDEXNOW_API_KEY;
    if (isValidIndexNowKey(secondary)) {
      return secondary.trim();
    }
    return DEFAULT_FALLBACK_INDEXNOW_KEY;
  }

  const procEnv =
    typeof process !== "undefined" && process.env ? process.env : undefined;
  if (procEnv) {
    if (isValidIndexNowKey(procEnv.INDEXNOW_KEY)) {
      return procEnv.INDEXNOW_KEY.trim();
    }
    if (isValidIndexNowKey(procEnv.INDEXNOW_API_KEY)) {
      return procEnv.INDEXNOW_API_KEY.trim();
    }
  }

  return DEFAULT_FALLBACK_INDEXNOW_KEY;
}

/**
 * Constant-time UTF-8 string comparison without `node:crypto`.
 */
export function constantTimeEqualKey(candidate: string, expected: string): boolean {
  const encoder = new TextEncoder();
  const a = encoder.encode(candidate);
  const b = encoder.encode(expected);
  const maxLen = Math.max(a.length, b.length);

  let diff = a.length ^ b.length;
  for (let i = 0; i < maxLen; i++) {
    const byteA = i < a.length ? a[i]! : 0;
    const byteB = i < b.length ? b[i]! : 0;
    diff |= byteA ^ byteB;
  }
  return diff === 0;
}

export interface PushUrlsToIndexNowOptions {
  urls: string[];
  origin?: string;
  key?: string;
  db?: D1DatabaseLike | null;
  slugs?: string[];
  fetchFn?: typeof fetch;
  dryRun?: boolean;
  timeoutMs?: number;
  nowIso?: string;
}

export interface PushUrlsToIndexNowResult {
  ok: boolean;
  dryRun: boolean;
  status: number;
  host: string;
  key: string;
  keyLocation: string;
  urlList: string[];
  pushedCount: number;
  skippedNegativeIcpUrls: string[];
  updatedSlugsCount: number;
  pushedAt: string;
  error?: string;
}

/**
 * Filters out Negative ICP URLs, deduplicates same-host URLs, and pushes to `api.indexnow.org/indexnow`
 * (or returns a deterministic zero-network summary when `dryRun === true`).
 * Updates `seo_programmatic_pages.indexnow_pushed_at` in `db` when `db` and `slugs` are supplied.
 */
export async function pushUrlsToIndexNow(
  options: PushUrlsToIndexNowOptions
): Promise<PushUrlsToIndexNowResult> {
  const normalizedOrigin = (options.origin?.trim() || getSiteOrigin()).replace(/\/+$/, "");
  const originUrl = new URL(normalizedOrigin);
  const host = originUrl.host;

  const activeKey = isValidIndexNowKey(options.key)
    ? options.key.trim()
    : resolveIndexNowKey();
  const keyLocation = `${normalizedOrigin}/${activeKey}.txt`;
  const pushedAt = options.nowIso || new Date().toISOString();
  const dryRun = Boolean(options.dryRun);

  const seen = new Set<string>();
  const urlList: string[] = [];
  const skippedNegativeIcpUrls: string[] = [];

  for (const rawUrl of options.urls ?? []) {
    if (typeof rawUrl !== "string") continue;
    const trimmed = rawUrl.trim();
    if (!trimmed) continue;

    if (containsNegativeIcpEnterprise(trimmed)) {
      skippedNegativeIcpUrls.push(trimmed);
      continue;
    }

    let resolved: URL;
    try {
      resolved = trimmed.startsWith("/")
        ? new URL(trimmed, normalizedOrigin)
        : new URL(trimmed);
    } catch {
      continue;
    }

    if (resolved.protocol !== "https:" && resolved.protocol !== "http:") {
      continue;
    }
    if (resolved.host !== host) {
      continue;
    }

    const canonical = resolved.toString();
    if (containsNegativeIcpEnterprise(canonical)) {
      skippedNegativeIcpUrls.push(canonical);
      continue;
    }

    if (!seen.has(canonical)) {
      seen.add(canonical);
      urlList.push(canonical);
    }
  }

  if (dryRun || urlList.length === 0) {
    return {
      ok: true,
      dryRun,
      status: dryRun ? 200 : 204,
      host,
      key: activeKey,
      keyLocation,
      urlList,
      pushedCount: urlList.length,
      skippedNegativeIcpUrls,
      updatedSlugsCount: 0,
      pushedAt,
    };
  }

  const effectiveFetch = options.fetchFn ?? globalThis.fetch;
  const timeoutMs = options.timeoutMs ?? 8000;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  let status = 0;
  try {
    const res = await effectiveFetch(INDEXNOW_ENDPOINT_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-IndexNowPusher/1.0",
      },
      body: JSON.stringify({
        host,
        key: activeKey,
        keyLocation,
        urlList,
      }),
      signal: controller.signal,
    });
    status = res.status;

    const ok = res.status === 200 || res.status === 202 || res.ok;
    if (!ok) {
      const errBody = await res.text().catch(() => "");
      return {
        ok: false,
        dryRun: false,
        status,
        host,
        key: activeKey,
        keyLocation,
        urlList,
        pushedCount: 0,
        skippedNegativeIcpUrls,
        updatedSlugsCount: 0,
        pushedAt,
        error: `IndexNow HTTP ${status}${errBody ? `: ${errBody.slice(0, 200)}` : ""}`,
      };
    }
  } catch (err) {
    return {
      ok: false,
      dryRun: false,
      status,
      host,
      key: activeKey,
      keyLocation,
      urlList,
      pushedCount: 0,
      skippedNegativeIcpUrls,
      updatedSlugsCount: 0,
      pushedAt,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }

  let updatedSlugsCount = 0;
  if (options.db && Array.isArray(options.slugs) && options.slugs.length > 0) {
    const uniqueSlugs = [
      ...new Set(
        options.slugs
          .map((s) => (typeof s === "string" ? s.trim() : ""))
          .filter((s) => Boolean(s) && !containsNegativeIcpEnterprise(s))
      ),
    ];

    for (const slug of uniqueSlugs) {
      try {
        const res = await options.db
          .prepare(
            `UPDATE seo_programmatic_pages
             SET indexnow_pushed_at = ?, updated_at = ?
             WHERE slug = ?`
          )
          .bind(pushedAt, pushedAt, slug)
          .run();
        updatedSlugsCount += Number(res.meta?.changes ?? 0);
      } catch {
        // Non-fatal if seo_programmatic_pages table has no matching row yet
      }
    }
  }

  return {
    ok: true,
    dryRun: false,
    status,
    host,
    key: activeKey,
    keyLocation,
    urlList,
    pushedCount: urlList.length,
    skippedNegativeIcpUrls,
    updatedSlugsCount,
    pushedAt,
  };
}
