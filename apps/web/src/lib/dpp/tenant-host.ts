import { validateAndNormalizeGtin } from "@/lib/dpp/gs1";
import type { D1DatabaseLike } from "@/lib/dpp/runtime";

/**
 * BYOC Custom Hostname Tenant Isolation & Cookie-Free GDPR Response Headers
 * Regulation (EU) 2023/1542 & GDPR Art. 5(1)(c) Data Minimisation
 */

export const DPP_COOKIE_FREE_CSP =
  "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; connect-src 'self'; frame-ancestors 'none'";

const CANONICAL_PLATFORM_EXACT_HOSTS = new Set([
  "siteready.agiscorecard.com",
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
]);

const CANONICAL_PLATFORM_HOST_SUFFIXES = [".workers.dev", ".pages.dev"] as const;

export type TenantHostDenialReason = "CROSS_TENANT_HOST_MISMATCH" | "GTIN_NOT_FOUND";

export type TenantHostVerificationResult =
  | {
      allowed: true;
      status: 200;
      gtin14: string;
      modelId: string;
      tenantId: string;
      normalizedHost: string;
      customHostname: string | null;
      isPlatformHost: boolean;
    }
  | {
      allowed: false;
      status: 404;
      reason: TenantHostDenialReason;
      normalizedHost: string;
    };

interface JoinedTenantModelHostRow {
  model_id: string;
  tenant_id: string;
  gtin14: string;
  custom_hostname: string | null;
}

/**
 * Normalizes an incoming HTTP `Host` header (case-insensitive, strips `:port` and trailing `.`).
 * Handles standard IPv4/DNS hosts (`id.Customer.DE:8443` -> `id.customer.de`) and bracketed IPv6 (`[::1]:3000` -> `[::1]`).
 */
export function normalizeRequestHost(hostHeader: string | null | undefined): string {
  if (typeof hostHeader !== "string") return "";
  const first = hostHeader.split(",")[0]?.trim().toLowerCase() ?? "";
  if (!first) return "";

  if (first.startsWith("[")) {
    const closeIdx = first.indexOf("]");
    if (closeIdx !== -1) {
      return first.slice(0, closeIdx + 1);
    }
    return first;
  }

  // Unbracketed IPv6 literal (multiple colons) vs host:port (single colon)
  const firstColon = first.indexOf(":");
  const lastColon = first.lastIndexOf(":");
  let hostOnly = first;
  if (firstColon !== -1 && firstColon === lastColon) {
    hostOnly = first.slice(0, firstColon);
  }

  return hostOnly.replace(/\.+$/, "").trim();
}

/**
 * Returns `true` when the normalized host is a canonical SiteReady platform host
 * (`siteready.agiscorecard.com`, `localhost`, `127.0.0.1`, `*.workers.dev`, `*.pages.dev`)
 * or empty (internal SSR invocation without an explicit custom host).
 */
export function isPlatformDefaultHost(hostHeaderOrNormalized: string | null | undefined): boolean {
  const host = normalizeRequestHost(hostHeaderOrNormalized);
  if (!host) return true;
  if (CANONICAL_PLATFORM_EXACT_HOSTS.has(host)) return true;
  return CANONICAL_PLATFORM_HOST_SUFFIXES.some(
    (suffix) => host.length > suffix.length && host.endsWith(suffix)
  );
}

/**
 * Verifies that `gtinInput` exists in `DB_EU` AND, when accessed via a BYOC custom CNAME
 * (`Host: id.customer.de`), strictly matches the `custom_hostname` registered on `dpp_tenants`
 * for that GTIN's `tenant_id`.
 *
 * Returns `{ allowed: false, status: 404, reason: "CROSS_TENANT_HOST_MISMATCH" | "GTIN_NOT_FOUND" }`
 * on unknown GTINs or cross-tenant probing so callers respond with HTTP 404 without leaking tenant existence.
 */
export async function verifyTenantHostForGtin(
  db: D1DatabaseLike,
  gtinInput: string,
  hostHeader: string | null | undefined
): Promise<TenantHostVerificationResult> {
  const normalizedHost = normalizeRequestHost(hostHeader);
  const gtinCheck = validateAndNormalizeGtin(gtinInput);
  if (!gtinCheck.valid || !gtinCheck.gtin14) {
    return {
      allowed: false,
      status: 404,
      reason: "GTIN_NOT_FOUND",
      normalizedHost,
    };
  }

  const row = await db
    .prepare(
      `SELECT m.model_id, m.tenant_id, m.gtin14, t.custom_hostname
       FROM dpp_models m
       JOIN dpp_tenants t ON t.tenant_id = m.tenant_id
       WHERE m.gtin14 = ?`
    )
    .bind(gtinCheck.gtin14)
    .first<JoinedTenantModelHostRow>();

  if (!row) {
    return {
      allowed: false,
      status: 404,
      reason: "GTIN_NOT_FOUND",
      normalizedHost,
    };
  }

  const registeredCustomHost = row.custom_hostname
    ? normalizeRequestHost(row.custom_hostname)
    : null;

  if (isPlatformDefaultHost(normalizedHost)) {
    return {
      allowed: true,
      status: 200,
      gtin14: row.gtin14,
      modelId: row.model_id,
      tenantId: row.tenant_id,
      normalizedHost,
      customHostname: registeredCustomHost,
      isPlatformHost: true,
    };
  }

  if (!registeredCustomHost || registeredCustomHost !== normalizedHost) {
    return {
      allowed: false,
      status: 404,
      reason: "CROSS_TENANT_HOST_MISMATCH",
      normalizedHost,
    };
  }

  return {
    allowed: true,
    status: 200,
    gtin14: row.gtin14,
    modelId: row.model_id,
    tenantId: row.tenant_id,
    normalizedHost,
    customHostname: registeredCustomHost,
    isPlatformHost: false,
  };
}

/**
 * Extracts the effective `Host` header from a Fetch `Request`, falling back to `new URL(req.url).host`
 * when no explicit `Host` header was supplied (e.g. synthetic `new Request("https://id.brand-a.de/...")` in tests/Workers).
 */
export function extractEffectiveRequestHost(req: Request): string {
  const explicitHost = req.headers.get("host");
  if (explicitHost && explicitHost.trim().length > 0) {
    return explicitHost;
  }
  try {
    return new URL(req.url).host;
  } catch {
    return "";
  }
}

/**
 * Builds strict GDPR & security headers for EU Battery Digital Product Passport responses:
 * - Strict Content-Security-Policy blocking external tracking, fonts, and framing
 * - X-Content-Type-Options: nosniff
 * - Guaranteed zero `Set-Cookie` headers
 */
export function buildCookieFreeDppHeaders(extra?: HeadersInit): Headers {
  const headers = new Headers();
  headers.set("Content-Security-Policy", DPP_COOKIE_FREE_CSP);
  headers.set("X-Content-Type-Options", "nosniff");
  headers.set("Referrer-Policy", "no-referrer");
  headers.set("X-Frame-Options", "DENY");
  headers.set(
    "Permissions-Policy",
    "interest-cohort=(), browsing-topics=(), geolocation=(), camera=(), microphone=()"
  );

  if (extra) {
    const merged = new Headers(extra);
    merged.forEach((value, key) => {
      if (key.toLowerCase() !== "set-cookie") {
        headers.set(key, value);
      }
    });
  }

  headers.delete("set-cookie");
  return headers;
}
