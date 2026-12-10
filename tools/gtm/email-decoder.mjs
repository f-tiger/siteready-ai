/**
 * Cloudflare `data-cfemail` XOR Decoder, HTML/Obfuscation Email Extractor & 4s Cached MX Validator
 *
 * Strictly confined to CLI `tools/gtm/` (uses `node:dns/promises` — NEVER imported inside `apps/web/**`
 * so the Cloudflare Worker runtime bundle remains 100% pure-JS per `GEMINI.md` §3).
 */

import dnsPromises from "node:dns/promises";

export const DEFAULT_MX_TIMEOUT_MS = 4_000;

/** @type {Map<string, { valid: boolean; mxValid: 0 | 1; domain: string; records: Array<{ exchange: string; priority: number }>; timedOut: boolean; error: string | null }>} */
const DEFAULT_MX_CACHE = new Map();

const ASSET_EXTENSION_DENYLIST = new Set([
  "png",
  "jpg",
  "jpeg",
  "gif",
  "svg",
  "webp",
  "avif",
  "ico",
  "bmp",
  "tif",
  "tiff",
  "css",
  "js",
  "mjs",
  "cjs",
  "map",
  "woff",
  "woff2",
  "ttf",
  "eot",
  "otf",
  "mp4",
  "webm",
  "pdf",
  "eps",
  "zip",
]);

const EMAIL_SYNTAX_RE =
  /^[a-z0-9](?:[a-z0-9._%+-]{0,62}[a-z0-9])?@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/i;

const PLAIN_EMAIL_SCAN_RE =
  /([a-zA-Z0-9][a-zA-Z0-9._%+-]{0,63}@[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+)/g;

/**
 * Clears the default in-memory MX validation cache (useful between unit test runs).
 */
export function clearMxValidationCache() {
  DEFAULT_MX_CACHE.clear();
}

/**
 *Deterministic Cloudflare Email Protection XOR encoder (helper for tests & fixtures).
 *
 * @param {string} email
 * @param {number} [keyByte=0x5a]
 * @returns {string}
 */
export function encodeCfEmailHex(email, keyByte = 0x5a) {
  const key = Number(keyByte) & 0xff;
  const bytes = new TextEncoder().encode(String(email || ""));
  let hex = key.toString(16).padStart(2, "0");
  for (const b of bytes) {
    hex += (b ^ key).toString(16).padStart(2, "0");
  }
  return hex.toLowerCase();
}

/**
 * Deterministic Cloudflare Email Protection XOR decoder.
 * `key = parseInt(hex.slice(0, 2), 16)`, XOR every subsequent byte pair to recover UTF-8 email string.
 *
 * @param {string} hexString
 * @returns {string}
 */
export function decodeCfEmailHex(hexString) {
  if (typeof hexString !== "string") return "";
  let clean = hexString.trim();
  const hashIdx = clean.indexOf("#");
  if (hashIdx !== -1) {
    clean = clean.slice(hashIdx + 1).trim();
  }
  // Strip any query string if extracted from `/cdn-cgi/l/email-protection#hex?...`
  const qIdx = clean.indexOf("?");
  if (qIdx !== -1) {
    clean = clean.slice(0, qIdx).trim();
  }
  if (clean.length < 4 || clean.length % 2 !== 0 || !/^[0-9a-fA-F]+$/.test(clean)) {
    return "";
  }

  const key = Number.parseInt(clean.slice(0, 2), 16);
  const byteCount = (clean.length - 2) / 2;
  const decodedBytes = new Uint8Array(byteCount);

  for (let i = 0; i < byteCount; i++) {
    const offset = 2 + i * 2;
    const encByte = Number.parseInt(clean.slice(offset, offset + 2), 16);
    decodedBytes[i] = encByte ^ key;
  }

  return new TextDecoder("utf-8", { fatal: false }).decode(decodedBytes).trim();
}

/**
 * Decodes HTML named and numeric character entities commonly used to obfuscate email addresses
 * (`&#64;`, `&#x40;`, `&commat;`, `&#46;`, `&#x2e;`, `&period;`, etc.).
 *
 * @param {string} input
 * @returns {string}
 */
export function decodeHtmlEmailEntities(input) {
  return String(input || "")
    .replace(/&commat;/gi, "@")
    .replace(/&period;/gi, ".")
    .replace(/&hyphen;/gi, "-")
    .replace(/&lowbar;/gi, "_")
    .replace(/&plus;/gi, "+")
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&#(\d{1,6});?/g, (full, dec) => {
      const code = Number.parseInt(dec, 10);
      if (code >= 32 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return full;
        }
      }
      return full;
    })
    .replace(/&#x([0-9a-fA-F]{1,6});?/g, (full, hex) => {
      const code = Number.parseInt(hex, 16);
      if (code >= 32 && code <= 0x10ffff) {
        try {
          return String.fromCodePoint(code);
        } catch {
          return full;
        }
      }
      return full;
    });
}

/**
 * Normalizes and validates a candidate email string, rejecting image/asset retina filenames (`icon@2x.png`).
 *
 * @param {string} rawEmail
 * @returns {string | null}
 */
export function normalizeCandidateEmail(rawEmail) {
  if (typeof rawEmail !== "string") return null;
  let candidate = decodeHtmlEmailEntities(rawEmail).trim();
  if (candidate.toLowerCase().startsWith("mailto:")) {
    candidate = candidate.slice(7);
  }
  const qIdx = candidate.indexOf("?");
  if (qIdx !== -1) {
    candidate = candidate.slice(0, qIdx);
  }
  try {
    if (candidate.includes("%")) {
      candidate = decodeURIComponent(candidate);
    }
  } catch {
    // Keep raw string if malformed percent sequence
  }

  // Strip surrounding angle brackets, quotes, or trailing punctuation
  candidate = candidate
    .replace(/^[<"'(\[\s]+/, "")
    .replace(/[>"')\].,;:!?/\s]+$/, "")
    .trim()
    .toLowerCase();

  if (!candidate || candidate.length > 254 || !EMAIL_SYNTAX_RE.test(candidate)) {
    return null;
  }

  const atIdx = candidate.lastIndexOf("@");
  const domain = candidate.slice(atIdx + 1);
  const labels = domain.split(".");
  const tld = labels[labels.length - 1] || "";

  // Reject numeric/invalid TLDs or static asset file extensions (`hero@2x.png`, `font@1.woff2`)
  if (tld.length < 2 || /^\d+$/.test(tld) || ASSET_EXTENSION_DENYLIST.has(tld)) {
    return null;
  }

  // Reject retina media markers like `logo@2x.something` where domain starts with `2x.` / `3x.`
  if (/^\d+x\./.test(domain)) {
    return null;
  }

  return candidate;
}

/**
 * Expands common human-readable anti-scraper email obfuscations in visible HTML text:
 * `[at]`, `(at)`, `{at}`, ` at ` combined with `.` or `[dot]`, `(dot)`, `{dot}`, ` dot `, `[punkt]`, `(punkt)`.
 *
 * @param {string} plainText
 * @returns {string[]}
 */
function extractObfuscatedTextEmails(plainText) {
  const found = [];
  const normalizedText = String(plainText || "").replace(/\s+/g, " ");

  // 1. Explicit bracketed/parenthesized `[at]` / `(at)` / `{at}` (with `.` or `[dot]` / `(dot)` / `dot`)
  const bracketedAtRe =
    /\b([a-zA-Z0-9][a-zA-Z0-9._%+-]{0,62})\s*(?:\[\s*at\s*\]|\(\s*at\s*\)|\{\s*at\s*\}|<\s*at\s*>)\s*([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\s*(?:\.|\[\s*(?:dot|punkt)\s*\]|\(\s*(?:dot|punkt)\s*\)|\{\s*(?:dot|punkt)\s*\}|\s+(?:dot|punkt)\s+)\s*[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?)+)\b/gi;

  for (const match of normalizedText.matchAll(bracketedAtRe)) {
    const local = match[1];
    const domain = match[2]
      .replace(
        /\s*(?:\[\s*(?:dot|punkt)\s*\]|\(\s*(?:dot|punkt)\s*\)|\{\s*(?:dot|punkt)\s*\}|\s+(?:dot|punkt)\s+|\.)\s*/gi,
        "."
      )
      .replace(/\s+/g, "");
    found.push(`${local}@${domain}`);
  }

  // 2. Whitespace ` at ` paired with `[dot]` / `(dot)` / ` dot ` / ` punkt ` (e.g. `b2b at brand [dot] de` or `b2b at brand dot de`)
  const wordAtWithDotTokenRe =
    /\b([a-zA-Z0-9][a-zA-Z0-9._%+-]{0,62})\s+at\s+([a-zA-Z0-9][a-zA-Z0-9-]{0,61}(?:\s*(?:\[\s*(?:dot|punkt)\s*\]|\(\s*(?:dot|punkt)\s*\)|\{\s*(?:dot|punkt)\s*\}|\s+(?:dot|punkt)\s+)\s*[a-zA-Z0-9][a-zA-Z0-9-]{0,61})+)\b/gi;

  for (const match of normalizedText.matchAll(wordAtWithDotTokenRe)) {
    const local = match[1];
    const domain = match[2]
      .replace(
        /\s*(?:\[\s*(?:dot|punkt)\s*\]|\(\s*(?:dot|punkt)\s*\)|\{\s*(?:dot|punkt)\s*\}|\s+(?:dot|punkt)\s+)\s*/gi,
        "."
      )
      .replace(/\s+/g, "");
    found.push(`${local}@${domain}`);
  }

  // 3. Known mailbox role + ` at ` + literal `domain.tld` (e.g. `b2b at rheinvolt-ebike.de`, `info at brand.de`)
  const roleWordAtLiteralDomainRe =
    /\b((?:b2b|dealer|partner|wholesale|product|compliance|ce|founder|ceo|info|kontakt|contact|sales|vertrieb|office|hello|mail|service|support)[a-zA-Z0-9._%+-]{0,32})\s+at\s+([a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?(?:\.[a-zA-Z]{2,24})+)\b/gi;

  for (const match of normalizedText.matchAll(roleWordAtLiteralDomainRe)) {
    found.push(`${match[1]}@${match[2]}`);
  }

  return found;
}

/**
 * Extracts and decodes emails from HTML:
 * - `data-cfemail="..."` attributes
 * - `/cdn-cgi/l/email-protection#...` hrefs
 * - `mailto:` links
 * - HTML numeric/named entities (`&#64;`, `&#x40;`, `&commat;`, `&#46;`, etc.)
 * - Common text obfuscations (`[at]`, `(at)`, ` at ` with `[dot]` / `(dot)`)
 * Normalizes to lowercase and deduplicates cleanly in discovery order.
 *
 * @param {string} html
 * @returns {string[]}
 */
export function extractAndDecodeEmailsFromHtml(html) {
  const rawHtml = String(html || "");
  if (!rawHtml) return [];

  const orderedSet = new Set();
  const addCandidate = (raw) => {
    const normalized = normalizeCandidateEmail(raw);
    if (normalized) {
      orderedSet.add(normalized);
    }
  };

  // 1. Cloudflare `data-cfemail="..."` attributes
  for (const match of rawHtml.matchAll(/\bdata-cfemail\s*=\s*(?:"([0-9a-fA-F]+)"|'([0-9a-fA-F]+)'|([0-9a-fA-F]+))/gi)) {
    const hex = match[1] || match[2] || match[3] || "";
    const decoded = decodeCfEmailHex(hex);
    if (decoded) addCandidate(decoded);
  }

  // 2. Cloudflare `/cdn-cgi/l/email-protection#...` links
  for (const match of rawHtml.matchAll(/\/cdn-cgi\/l\/email-protection#([0-9a-fA-F]{4,})/gi)) {
    const decoded = decodeCfEmailHex(match[1]);
    if (decoded) addCandidate(decoded);
  }

  // Decode HTML entities once before scanning `mailto:`, attributes, and visible text
  // (First decode double-encoded `&amp;#64;` if present, then single entities)
  const entityDecodedHtml = decodeHtmlEmailEntities(decodeHtmlEmailEntities(rawHtml));

  // 3. `mailto:` links
  for (const match of entityDecodedHtml.matchAll(/\bmailto:([^"'\s<>?#]+)/gi)) {
    // Support comma/semicolon-separated mailto targets
    for (const part of match[1].split(/[;,]/)) {
      addCandidate(part);
    }
  }

  // Strip `<script>` and `<style>` blocks and convert tags/inline comments (`foo<!--x-->@bar.de`) before text scan
  const visibleText = entityDecodedHtml
    .replace(/<!--[\s\S]*?-->/g, "")
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<[^>]+>/g, " ");

  // 4. Plain & entity-decoded standard email addresses
  for (const match of visibleText.matchAll(PLAIN_EMAIL_SCAN_RE)) {
    addCandidate(match[1]);
  }

  // 5. `[at]` / `(at)` / ` at ` + `[dot]` / `(dot)` obfuscated addresses
  for (const candidate of extractObfuscatedTextEmails(visibleText)) {
    addCandidate(candidate);
  }

  return Array.from(orderedSet);
}

/**
 * Extracts normalized hostname/domain from either an email address (`b2b@brand.de`) or domain (`brand.de`).
 *
 * @param {string} domainOrEmail
 * @returns {string}
 */
export function extractDomainFromEmailOrHost(domainOrEmail) {
  const raw = String(domainOrEmail || "").trim().toLowerCase();
  if (!raw) return "";
  const atIdx = raw.lastIndexOf("@");
  const domainPart = (atIdx !== -1 ? raw.slice(atIdx + 1) : raw).replace(/\.+$/, "").trim();
  if (!domainPart || !/^[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,24}$/i.test(domainPart)) {
    return "";
  }
  return domainPart;
}

/**
 * Validates MX records for a domain or email via `node:dns/promises` `resolveMx`
 * with a hard 4,000ms timeout and in-memory `Map` cache.
 *
 * Supports deterministic offline modes for `--dry-run` and Vitest:
 * - `options.resolveMxFn(domain)` custom async resolver (still subject to timeout + cache)
 * - `options.offlineMockMx`: boolean, Record/Map lookup, or `(domain) => boolean | MxRecord[]`
 *
 * @param {string} domainOrEmail
 * @param {{
 *   timeoutMs?: number;
 *   cache?: Map<string, any>;
 *   bypassCache?: boolean;
 *   resolveMxFn?: (domain: string) => Promise<Array<{ exchange: string; priority?: number }>>;
 *   offlineMockMx?: boolean | Record<string, boolean | Array<{ exchange: string; priority?: number }>> | Map<string, any> | ((domain: string) => boolean | Array<{ exchange: string; priority?: number }>);
 * }} [options]
 */
export async function validateEmailDomainMx(domainOrEmail, options = {}) {
  const startedAt = performance.now();
  const domain = extractDomainFromEmailOrHost(domainOrEmail);
  if (!domain || domain.endsWith(".invalid")) {
    return {
      valid: false,
      mxValid: 0,
      domain: domain || String(domainOrEmail || "").trim().toLowerCase(),
      records: [],
      cached: false,
      timedOut: false,
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
      error: "invalid_domain",
    };
  }

  const cache = options.cache instanceof Map ? options.cache : DEFAULT_MX_CACHE;
  const bypassCache = Boolean(options.bypassCache);

  if (!bypassCache && cache.has(domain)) {
    const hit = cache.get(domain);
    return {
      ...hit,
      cached: true,
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    };
  }

  // Deterministic offline mock path (`--dry-run` / Vitest) when `offlineMockMx` is provided and no `resolveMxFn` override
  if (options.offlineMockMx !== undefined && options.offlineMockMx !== null && !options.resolveMxFn) {
    let mockOutcome = options.offlineMockMx;
    if (typeof mockOutcome === "function") {
      mockOutcome = mockOutcome(domain);
    } else if (mockOutcome instanceof Map) {
      mockOutcome = mockOutcome.has(domain) ? mockOutcome.get(domain) : true;
    } else if (typeof mockOutcome === "object" && !Array.isArray(mockOutcome)) {
      mockOutcome = Object.prototype.hasOwnProperty.call(mockOutcome, domain)
        ? mockOutcome[domain]
        : true;
    }

    const records = Array.isArray(mockOutcome)
      ? mockOutcome
          .filter((r) => r && typeof r.exchange === "string" && r.exchange.trim().length > 0)
          .map((r) => ({ exchange: r.exchange.trim().toLowerCase(), priority: Number(r.priority ?? 10) }))
      : mockOutcome
        ? [{ exchange: `mx1.${domain}`, priority: 10 }]
        : [];

    const valid = records.length > 0;
    const entry = {
      valid,
      mxValid: valid ? 1 : 0,
      domain,
      records,
      timedOut: false,
      error: valid ? null : "offline_mock_no_mx",
    };
    if (!bypassCache) {
      cache.set(domain, entry);
    }
    return {
      ...entry,
      cached: false,
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    };
  }

  const timeoutMs = Math.min(
    Math.max(50, Number(options.timeoutMs) || DEFAULT_MX_TIMEOUT_MS),
    DEFAULT_MX_TIMEOUT_MS
  );
  const resolveMxFn = options.resolveMxFn ?? ((d) => dnsPromises.resolveMx(d));

  let timerId = null;
  let timedOut = false;

  try {
    const rawRecords = await Promise.race([
      Promise.resolve().then(() => resolveMxFn(domain)),
      new Promise((_, reject) => {
        timerId = setTimeout(() => {
          timedOut = true;
          const timeoutErr = new Error(`MX lookup for "${domain}" timed out after ${timeoutMs}ms`);
          timeoutErr.code = "ETIMEOUT";
          reject(timeoutErr);
        }, timeoutMs);
      }),
    ]);

    const records = Array.isArray(rawRecords)
      ? rawRecords
          .filter((r) => r && typeof r.exchange === "string" && r.exchange.trim().length > 0 && r.exchange.trim() !== ".")
          .map((r) => ({
            exchange: r.exchange.trim().toLowerCase(),
            priority: Number.isFinite(Number(r.priority)) ? Number(r.priority) : 10,
          }))
          .sort((a, b) => a.priority - b.priority)
      : [];

    const valid = records.length > 0;
    const entry = {
      valid,
      mxValid: valid ? 1 : 0,
      domain,
      records,
      timedOut: false,
      error: valid ? null : "empty_mx_records",
    };
    if (!bypassCache) {
      cache.set(domain, entry);
    }
    return {
      ...entry,
      cached: false,
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    };
  } catch (err) {
    const entry = {
      valid: false,
      mxValid: 0,
      domain,
      records: [],
      timedOut,
      error: timedOut
        ? `mx_timeout_${timeoutMs}ms`
        : String(err?.code || err?.message || "mx_lookup_failed"),
    };
    if (!bypassCache) {
      cache.set(domain, entry);
    }
    return {
      ...entry,
      cached: false,
      elapsedMs: Number((performance.now() - startedAt).toFixed(3)),
    };
  } finally {
    if (timerId !== null) {
      clearTimeout(timerId);
    }
  }
}
