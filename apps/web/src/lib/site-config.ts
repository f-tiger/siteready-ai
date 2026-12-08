export const DEFAULT_SITE_ORIGIN = "https://siteready.agiscorecard.com";
export const SUPPORT_EMAIL = "support@agiscorecard.com";

export function getSiteOrigin(): string {
  const raw = process.env.APP_URL?.trim() || DEFAULT_SITE_ORIGIN;
  return raw.replace(/\/+$/, "");
}

export const INDEXNOW_KEY = "e8a4f92c1b7d4e6a9c3f0b2d5e7a8c1f";

export const SAMPLE_SCAN_DOMAINS = [
  "siteready.agiscorecard.com",
  "example.com",
  "iana.org",
  "w3.org",
] as const;

export const CURATED_BENCHMARK_TARGETS = [
  "https://siteready.agiscorecard.com",
  "https://example.com",
  "https://www.iana.org",
  "https://www.w3.org",
  "https://developer.mozilla.org",
  "https://nodejs.org",
  "https://www.python.org",
  "https://astro.build",
  "https://vite.dev",
  "https://react.dev",
  "https://svelte.dev",
  "https://hono.dev",
] as const;

/**
 * Normalizes a domain slug from /check/[domain] into a safe public hostname,
 * returning null if malformed. Actual SSRF and DNS checks still pass strictly
 * through url-guard.ts inside runSiteAudit().
 */
export function normalizeDomainSlug(raw: string): string | null {
  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }

  const cleaned = decoded
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "");

  if (!cleaned || cleaned.length > 253) return null;
  if (!/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(cleaned)) {
    return null;
  }

  return cleaned;
}
