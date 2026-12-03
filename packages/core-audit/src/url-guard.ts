import dns from "node:dns/promises";
import net from "node:net";
import type { GuardedFetchOptions, GuardedFetchResult } from "./types.js";

export const DEFAULT_TIMEOUT_MS = 6_000;
export const MAX_HTML_BYTES = 1_572_864; // 1.5 MiB
export const MAX_REDIRECTS = 5;

export type UrlGuardErrorCode =
  | "INVALID_URL"
  | "BLOCKED_SCHEME"
  | "BLOCKED_HOST"
  | "BLOCKED_IP"
  | "DNS_FAILURE"
  | "TOO_MANY_REDIRECTS"
  | "TIMEOUT"
  | "BODY_TOO_LARGE"
  | "UNSUPPORTED_CONTENT_TYPE"
  | "FETCH_ERROR";

export class UrlGuardError extends Error {
  public readonly code: UrlGuardErrorCode;

  constructor(code: UrlGuardErrorCode, message: string) {
    super(message);
    this.name = "UrlGuardError";
    this.code = code;
  }
}

export type DnsLookupFn = (
  hostname: string
) => Promise<Array<{ address: string; family: number }>>;

interface DohAnswer {
  type: number;
  data: string;
}

interface DohResponse {
  Answer?: DohAnswer[];
}

async function dohLookup(
  hostname: string
): Promise<Array<{ address: string; family: number }>> {
  const results: Array<{ address: string; family: number }> = [];
  for (const [qtype, family] of [
    ["A", 4],
    ["AAAA", 6],
  ] as const) {
    const res = await globalThis.fetch(
      `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(hostname)}&type=${qtype}`,
      {
        headers: { Accept: "application/dns-json" },
        signal: AbortSignal.timeout(3_000),
      }
    );
    if (!res.ok) continue;
    const data = (await res.json()) as DohResponse;
    for (const answer of data.Answer ?? []) {
      if (net.isIP(answer.data) === family) {
        results.push({ address: answer.data, family });
      }
    }
  }
  return results;
}

const defaultLookup: DnsLookupFn = async (hostname: string) => {
  try {
    return await dns.lookup(hostname, { all: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message.toLowerCase() : "";
    const code = (err as NodeJS.ErrnoException | undefined)?.code;
    if (
      code === "ERR_NOT_IMPLEMENTED" ||
      msg.includes("not implemented") ||
      msg.includes("unsupported")
    ) {
      return dohLookup(hostname);
    }
    throw err;
  }
};

/**
 * Checks whether an IPv4 address belongs to a blocked private, loopback,
 * link-local, or unspecified range.
 */
function isBlockedIpv4(ip: string): boolean {
  const parts = ip.split(".").map((segment) => Number.parseInt(segment, 10));
  if (parts.length !== 4 || parts.some((n) => Number.isNaN(n) || n < 0 || n > 255)) {
    return true;
  }

  const [a, b] = parts;

  // 0.0.0.0/8 (unspecified / "this" network)
  if (a === 0) return true;
  // 127.0.0.0/8 (loopback)
  if (a === 127) return true;
  // 10.0.0.0/8 (RFC 1918 private)
  if (a === 10) return true;
  // 172.16.0.0/12 (RFC 1918 private)
  if (a === 172 && b >= 16 && b <= 31) return true;
  // 192.168.0.0/16 (RFC 1918 private)
  if (a === 192 && b === 168) return true;
  // 169.254.0.0/16 (link-local / cloud metadata)
  if (a === 169 && b === 254) return true;
  // 100.64.0.0/10 (Carrier-grade NAT)
  if (a === 100 && b >= 64 && b <= 127) return true;

  return false;
}

/**
 * Checks whether an IPv4 or IPv6 literal is in a blocked range.
 */
export function isBlockedIp(rawIp: string): boolean {
  const ip = rawIp.trim().toLowerCase().replace(/^\[|\]$/g, "");
  const ipVersion = net.isIP(ip);

  if (ipVersion === 4) {
    return isBlockedIpv4(ip);
  }

  if (ipVersion === 6) {
    // Strip zone index if present (e.g., fe80::1%eth0)
    const noZone = ip.split("%")[0];

    // Unspecified (::) and loopback (::1)
    if (noZone === "::" || noZone === "::1" || noZone === "0:0:0:0:0:0:0:1" || noZone === "0:0:0:0:0:0:0:0") {
      return true;
    }

    // IPv4-mapped IPv6 dotted form: ::ffff:127.0.0.1
    const dottedMapped = noZone.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (dottedMapped) {
      return isBlockedIpv4(dottedMapped[1]);
    }

    // IPv4-mapped IPv6 hex form: ::ffff:7f00:1 or ::ffff:7f00:0001
    const hexMapped = noZone.match(/^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/);
    if (hexMapped) {
      const hi = Number.parseInt(hexMapped[1], 16);
      const lo = Number.parseInt(hexMapped[2], 16);
      const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
      return isBlockedIpv4(ipv4);
    }

    // Unique local IPv6 (fc00::/7 -> fc.. or fd..)
    if (noZone.startsWith("fc") || noZone.startsWith("fd")) {
      return true;
    }

    // Link-local IPv6 (fe80::/10 -> fe8., fe9., fea., feb.)
    if (/^fe[89ab]/.test(noZone)) {
      return true;
    }

    return false;
  }

  return true;
}

function isBlockedHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.+$/, "");
  if (!normalized) return true;

  if (
    normalized === "localhost" ||
    normalized.endsWith(".localhost") ||
    normalized === "localhost.localdomain" ||
    normalized.endsWith(".local") ||
    normalized.endsWith(".internal")
  ) {
    return true;
  }

  // Direct IP literal (including bracketed IPv6 from URL.hostname)
  const unbracketed = normalized.replace(/^\[|\]$/g, "");
  if (net.isIP(unbracketed) !== 0) {
    return isBlockedIp(unbracketed);
  }

  return false;
}

/**
 * Validates a URL for safe outbound HTTP(S) fetching, enforcing scheme,
 * hostname, IP CIDR, and DNS resolution SSRF protections.
 */
export async function validateOutboundUrl(
  rawUrl: string,
  deps?: { lookupFn?: DnsLookupFn }
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new UrlGuardError("INVALID_URL", "Invalid URL format.");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new UrlGuardError(
      "BLOCKED_SCHEME",
      `Blocked URL scheme "${parsed.protocol}". Only http: and https: are allowed.`
    );
  }

  if (parsed.username || parsed.password) {
    throw new UrlGuardError("INVALID_URL", "URLs with embedded credentials are not allowed.");
  }

  const hostname = parsed.hostname;
  if (isBlockedHostname(hostname)) {
    throw new UrlGuardError(
      "BLOCKED_HOST",
      `Access to host "${hostname}" is blocked by SSRF policy.`
    );
  }

  const unbracketed = hostname.replace(/^\[|\]$/g, "");
  if (net.isIP(unbracketed) === 0) {
    const lookupFn = deps?.lookupFn ?? defaultLookup;
    let records: Array<{ address: string; family: number }>;
    try {
      records = await lookupFn(hostname);
    } catch {
      throw new UrlGuardError("DNS_FAILURE", `Unable to resolve hostname "${hostname}".`);
    }

    if (!records || records.length === 0) {
      throw new UrlGuardError("DNS_FAILURE", `No DNS records found for "${hostname}".`);
    }

    for (const record of records) {
      if (isBlockedIp(record.address)) {
        throw new UrlGuardError(
          "BLOCKED_IP",
          `Hostname "${hostname}" resolved to blocked IP address "${record.address}".`
        );
      }
    }
  }

  return parsed;
}

async function readBodyWithByteLimit(
  response: Response,
  maxBytes: number
): Promise<{ html: string; byteLength: number }> {
  const contentLengthHeader = response.headers.get("content-length");
  if (contentLengthHeader) {
    const declaredLength = Number.parseInt(contentLengthHeader, 10);
    if (!Number.isNaN(declaredLength) && declaredLength > maxBytes) {
      await response.body?.cancel().catch(() => undefined);
      throw new UrlGuardError(
        "BODY_TOO_LARGE",
        `HTML response exceeds maximum allowed size of ${maxBytes} bytes.`
      );
    }
  }

  if (!response.body) {
    const text = await response.text();
    const byteLength = Buffer.byteLength(text, "utf8");
    if (byteLength > maxBytes) {
      throw new UrlGuardError(
        "BODY_TOO_LARGE",
        `HTML response exceeds maximum allowed size of ${maxBytes} bytes.`
      );
    }
    return { html: text, byteLength };
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        totalBytes += value.byteLength;
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => undefined);
          throw new UrlGuardError(
            "BODY_TOO_LARGE",
            `HTML response exceeded maximum allowed size of ${maxBytes} bytes.`
          );
        }
        chunks.push(value);
      }
    }
  } finally {
    reader.releaseLock();
  }

  const merged = Buffer.concat(chunks, totalBytes);
  return { html: merged.toString("utf8"), byteLength: totalBytes };
}

/**
 * Fetches an HTML document through strict SSRF validation, manual redirect
 * re-validation, a 6s timeout, and a 1.5MB maximum HTML body cap.
 */
export async function guardedFetchHtml(
  rawUrl: string,
  options?: Partial<GuardedFetchOptions>,
  deps?: { fetchFn?: typeof fetch; lookupFn?: DnsLookupFn }
): Promise<GuardedFetchResult> {
  const timeoutMs = Math.min(options?.timeoutMs ?? DEFAULT_TIMEOUT_MS, DEFAULT_TIMEOUT_MS);
  const maxBytes = Math.min(options?.maxBytes ?? MAX_HTML_BYTES, MAX_HTML_BYTES);
  const maxRedirects = options?.maxRedirects ?? MAX_REDIRECTS;
  const userAgent =
    options?.userAgent ?? "SiteReadyAI-Auditor/1.0 (+https://siteready.ai)";
  const fetchFn = deps?.fetchFn ?? globalThis.fetch;

  let currentUrl = await validateOutboundUrl(rawUrl, deps);

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    let response: Response;
    try {
      response = await fetchFn(currentUrl.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
          "User-Agent": userAgent,
        },
      });
    } catch (err) {
      clearTimeout(timer);
      if (err instanceof UrlGuardError) throw err;
      const isAbort =
        err instanceof Error &&
        (err.name === "AbortError" || err.name === "TimeoutError");
      if (isAbort) {
        throw new UrlGuardError(
          "TIMEOUT",
          `Outbound fetch timed out after ${timeoutMs}ms.`
        );
      }
      throw new UrlGuardError(
        "FETCH_ERROR",
        `Failed to fetch URL: ${err instanceof Error ? err.message : "Unknown error"}`
      );
    }

    // Handle 3xx redirects by re-validating the target URL through url-guard
    if (response.status >= 300 && response.status < 400) {
      clearTimeout(timer);
      await response.body?.cancel().catch(() => undefined);
      const location = response.headers.get("location");
      if (!location) {
        throw new UrlGuardError(
          "FETCH_ERROR",
          `Redirect response (${response.status}) missing Location header.`
        );
      }
      if (hop === maxRedirects) {
        throw new UrlGuardError(
          "TOO_MANY_REDIRECTS",
          `Exceeded maximum redirect limit of ${maxRedirects}.`
        );
      }
      const nextUrl = new URL(location, currentUrl).toString();
      currentUrl = await validateOutboundUrl(nextUrl, deps);
      continue;
    }

    if (response.status < 200 || response.status >= 300) {
      clearTimeout(timer);
      await response.body?.cancel().catch(() => undefined);
      throw new UrlGuardError(
        "FETCH_ERROR",
        `Target site responded with HTTP ${response.status}.`
      );
    }

    const contentType = (response.headers.get("content-type") ?? "").toLowerCase();
    if (
      contentType &&
      !contentType.includes("text/html") &&
      !contentType.includes("application/xhtml+xml")
    ) {
      clearTimeout(timer);
      await response.body?.cancel().catch(() => undefined);
      throw new UrlGuardError(
        "UNSUPPORTED_CONTENT_TYPE",
        `Unsupported Content-Type "${contentType}". Expected HTML.`
      );
    }

    try {
      const { html, byteLength } = await readBodyWithByteLimit(response, maxBytes);
      return {
        finalUrl: currentUrl.toString(),
        origin: currentUrl.origin,
        html,
        byteLength,
        status: response.status,
        contentType: contentType || "text/html",
      };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new UrlGuardError(
    "TOO_MANY_REDIRECTS",
    `Exceeded maximum redirect limit of ${maxRedirects}.`
  );
}
