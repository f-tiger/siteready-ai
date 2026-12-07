export type DeepLinkErrorCode =
  | "EMPTY_URL"
  | "INVALID_URL"
  | "BLOCKED_SCHEME"
  | "BLOCKED_HOST";

export type NormalizeClientUrlResult =
  | { ok: true; normalizedUrl: string }
  | { ok: false; code: DeepLinkErrorCode; error: string };

export const UTM_PARAM_KEYS = ["utm_source", "utm_medium", "utm_campaign"] as const;
export type UtmParamKey = (typeof UTM_PARAM_KEYS)[number];
export type UtmParams = Partial<Record<UtmParamKey, string>>;

const SAFE_UTM_VALUE_RE = /^[A-Za-z0-9_.-]{1,64}$/;
const VALID_DOMAIN_RE =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;

function isBlockedIpv4Client(ip: string): boolean {
  const parts = ip.split(".").map((segment) => Number.parseInt(segment, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 127) return true; // 127.0.0.0/8 loopback
  if (a === 10) return true; // 10.0.0.0/8 private
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12 private
  if (a === 192 && b === 168) return true; // 192.168.0.0/16 private
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 link-local / cloud metadata
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 CGNAT
  if (a >= 224) return true; // Multicast & reserved
  return false;
}

function isBlockedIpv6Client(rawIpv6: string): boolean {
  const noZone = rawIpv6.toLowerCase().split("%")[0];
  if (
    noZone === "::" ||
    noZone === "::1" ||
    noZone === "0:0:0:0:0:0:0:0" ||
    noZone === "0:0:0:0:0:0:0:1"
  ) {
    return true;
  }

  const dottedMapped = noZone.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
  if (dottedMapped) {
    return isBlockedIpv4Client(dottedMapped[1]);
  }

  const hexMapped = noZone.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
  if (hexMapped) {
    const hi = Number.parseInt(hexMapped[1], 16);
    const lo = Number.parseInt(hexMapped[2], 16);
    const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
    return isBlockedIpv4Client(ipv4);
  }

  if (noZone.startsWith("fc") || noZone.startsWith("fd")) return true; // fc00::/7 unique local
  if (/^fe[89ab]/.test(noZone)) return true; // fe80::/10 link-local

  return false;
}

function isBlockedHostnameClient(rawHostname: string): boolean {
  const normalized = rawHostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!normalized || normalized.length > 253) return true;

  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "localhost.localdomain" ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".internal")
  ) {
    return true;
  }

  const unbracketed = normalized.replace(/^\[|\]$/g, "");
  if (unbracketed.includes(":")) {
    return isBlockedIpv6Client(unbracketed);
  }

  if (/^\d+\.\d+\.\d+\.\d+$/.test(unbracketed)) {
    return isBlockedIpv4Client(unbracketed);
  }

  if (!VALID_DOMAIN_RE.test(unbracketed)) {
    return true;
  }

  // Reject all-numeric TLDs (e.g. malformed IPv4 fragments)
  const tld = unbracketed.split(".").pop() ?? "";
  if (/^\d+$/.test(tld)) {
    return true;
  }

  return false;
}

/**
 * Client-safe URL normalizer and SSRF pre-filter for `?url=` deep links and
 * manual scanner submissions. Auto-prepends `https://` when scheme is omitted,
 * while strictly rejecting `javascript:`, `data:`, non-HTTP(S) schemes, and
 * loopback/private/metadata IP or hostname targets before any fetch fires.
 * Server-side `url-guard.ts` remains the authoritative SSRF & DNS guard.
 */
export function normalizeClientScanUrl(rawInput: string): NormalizeClientUrlResult {
  const trimmed = rawInput.trim();
  if (!trimmed) {
    return {
      ok: false,
      code: "EMPTY_URL",
      error: "Please enter a public website URL to audit.",
    };
  }

  if (trimmed.length > 2048 || /[\u0000-\u001F\u007F\s]/.test(trimmed)) {
    return {
      ok: false,
      code: "INVALID_URL",
      error: "Invalid URL format.",
    };
  }

  if (trimmed.startsWith("//") || trimmed.startsWith("/")) {
    return {
      ok: false,
      code: "BLOCKED_SCHEME",
      error: "Only full public http:// or https:// URLs (or domain names) are allowed.",
    };
  }

  let candidate = trimmed;

  if (/^https?:\/\//i.test(trimmed)) {
    candidate = trimmed;
  } else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(trimmed)) {
    const scheme = trimmed.split(":")[0].toLowerCase();
    return {
      ok: false,
      code: "BLOCKED_SCHEME",
      error: `Blocked URL scheme "${scheme}:". Only http: and https: are allowed.`,
    };
  } else if (/^https?:/i.test(trimmed)) {
    return {
      ok: false,
      code: "INVALID_URL",
      error: "Invalid HTTP(S) URL format. Include // after the scheme (e.g. https://example.com).",
    };
  } else if (/^[a-zA-Z][a-zA-Z0-9+.-]*:(?!\d+(?:[/?#]|$))/.test(trimmed)) {
    // Catches scheme:payload without // (javascript:, data:, vbscript:, file:, mailto:, etc.)
    // while still permitting domain.com:8443/path host:port inputs.
    const scheme = trimmed.split(":")[0].toLowerCase();
    return {
      ok: false,
      code: "BLOCKED_SCHEME",
      error: `Blocked URL scheme "${scheme}:". Only http: and https: are allowed.`,
    };
  } else if (/^[a-zA-Z][a-zA-Z0-9+-]*:\d+/.test(trimmed) && !trimmed.split(":")[0].includes(".")) {
    // Catches single-label scheme:digits (e.g. javascript:1) or localhost:3000
    const prefix = trimmed.split(":")[0].toLowerCase();
    if (prefix === "localhost") {
      return {
        ok: false,
        code: "BLOCKED_HOST",
        error: 'Access to host "localhost" is blocked by SSRF policy.',
      };
    }
    return {
      ok: false,
      code: "BLOCKED_SCHEME",
      error: `Blocked URL scheme "${prefix}:". Only http: and https: are allowed.`,
    };
  } else {
    candidate = `https://${trimmed}`;
  }

  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    return {
      ok: false,
      code: "INVALID_URL",
      error: "Invalid URL format.",
    };
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    return {
      ok: false,
      code: "BLOCKED_SCHEME",
      error: `Blocked URL scheme "${parsed.protocol}". Only http: and https: are allowed.`,
    };
  }

  if (parsed.username || parsed.password) {
    return {
      ok: false,
      code: "INVALID_URL",
      error: "URLs with embedded credentials are not allowed.",
    };
  }

  if (isBlockedHostnameClient(parsed.hostname)) {
    return {
      ok: false,
      code: "BLOCKED_HOST",
      error: `Access to host "${parsed.hostname}" is blocked by SSRF policy.`,
    };
  }

  const afterScheme = candidate.replace(/^https?:\/\//i, "");
  const isBareOrigin =
    parsed.pathname === "/" && !parsed.search && !parsed.hash && !afterScheme.includes("/");

  return {
    ok: true,
    normalizedUrl: isBareOrigin ? parsed.origin : parsed.toString(),
  };
}

/**
 * Extracts and sanitizes incoming `utm_source`, `utm_medium`, and `utm_campaign`
 * parameters so campaign attribution stays intact in memory and URL state.
 */
export function extractUtmParams(search: string | URLSearchParams): UtmParams {
  const params = typeof search === "string" ? new URLSearchParams(search) : search;
  const utm: UtmParams = {};

  for (const key of UTM_PARAM_KEYS) {
    const raw = params.get(key)?.trim();
    if (raw && SAFE_UTM_VALUE_RE.test(raw)) {
      utm[key] = raw;
    }
  }

  return utm;
}

/**
 * Builds an updated query string preserving incoming `utm_*` (and any other
 * query parameters such as `promo`/`coupon`) while normalizing `url`.
 */
export function buildPreservedQueryString(currentSearch: string, normalizedUrl?: string): string {
  const params = new URLSearchParams(currentSearch);
  if (normalizedUrl) {
    params.set("url", normalizedUrl);
  }
  const serialized = params.toString();
  return serialized ? `?${serialized}` : "";
}

/**
 * Appends preserved `utm_source`, `utm_medium`, and `utm_campaign` parameters
 * onto an internal path (such as `/pricing?url=...`) without overwriting
 * existing query keys.
 */
export function appendUtmParams(href: string, utm: UtmParams): string {
  const entries = UTM_PARAM_KEYS.filter((k) => Boolean(utm[k]));
  if (entries.length === 0) return href;

  const [pathAndQuery, hash = ""] = href.split("#");
  const qIndex = pathAndQuery.indexOf("?");
  const basePath = qIndex === -1 ? pathAndQuery : pathAndQuery.slice(0, qIndex);
  const params = new URLSearchParams(qIndex === -1 ? "" : pathAndQuery.slice(qIndex + 1));

  for (const key of entries) {
    const val = utm[key];
    if (val && !params.has(key)) {
      params.set(key, val);
    }
  }

  const query = params.toString();
  return `${basePath}${query ? `?${query}` : ""}${hash ? `#${hash}` : ""}`;
}
