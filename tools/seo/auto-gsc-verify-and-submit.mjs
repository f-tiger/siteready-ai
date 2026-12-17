#!/usr/bin/env node
/**
 * Round-8 Zero-UI Google Search Console Self-Verification, Sitemap Purity Gate,
 * Sitemap + IndexNow Submitter & Quota-Safe URL Inspection Runner
 * (`tools/seo/auto-gsc-verify-and-submit.mjs`)
 *
 * Hard Safety & Architecture Invariants:
 * 1. Pure Node 20/22 `node:crypto` RS256 JWT OAuth2 — zero external npm OAuth SDK dependencies.
 * 2. IPv4-first DNS resolution (`dns.setDefaultResultOrder("ipv4first")`) for container resilience.
 * 3. Additive-Only Cloudflare DNS TXT onboarding (`upsertAdditiveCloudflareDnsTxt`):
 *    NEVER executes `DELETE`, `PUT`, or `PATCH` against Cloudflare DNS records — preserving
 *    existing SPF, DMARC, and founder `google-site-verification=...` TXT records 100% untouched.
 * 4. Sitemap Purity Gate (`validateSitemapXmlPurity`):
 *    Blocks GSC sitemap submission whenever any cold-outreach `noindex` URL (`/scorecard/eu-audit/*`),
 *    item-level GS1 serial trap (`/01/*/21/*`), or Negative ICP Tier-1 enterprise URL leaks into XML.
 * 5. Secret Hygiene: NEVER logs, returns, or persists `private_key`, `CLOUDFLARE_API_TOKEN`,
 *    or OAuth bearer tokens in stdout, Telegram notifications, or D1 `gsc_automation_logs`.
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

if (typeof dns.setDefaultResultOrder === "function") {
  dns.setDefaultResultOrder("ipv4first");
}

export const DEFAULT_PROD_BASE_URL = "https://siteready.agiscorecard.com";
export const GOOGLE_OAUTH_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const INDEXNOW_API_URL = "https://api.indexnow.org/indexnow";
export const DEFAULT_FALLBACK_INDEXNOW_KEY = "c7e31542a9f04d82b6e1902345ab7718";
export const PROBE_USER_AGENT = "FleetAnalyticsProbe/1.0 SiteReadyAI-Round8GscAutomation/1.0";

export const GSC_SCOPES = Object.freeze([
  "https://www.googleapis.com/auth/siteverification",
  "https://www.googleapis.com/auth/webmasters",
]);

export const PRIORITY_INSPECTION_PATHS = Object.freeze([
  "/eu-battery",
  "/eu-battery-passport-qr-generator",
  "/bfsg-accessibility-checker",
  "/ai-agent-readiness-checker",
  "/de/lieferanten-batteriepass-check",
  "/eu-battery/tools/gs1-battery-qr-checker",
  "/eu-battery/tools/bfsg-statement-generator",
  "/eu-battery/guides/de/lmt-ebike-battery-passport-2027",
  "/eu-battery/guides/de/balcony-storage-over-2kwh-dpp-checklist",
  "/eu-battery/guides/de/shopify-woocommerce-bfsg-warning-letter-defense",
]);

export const GETECOBACK_PRIORITY_INSPECTION_PATHS = Object.freeze([
  "/",
  "/waeschetrockner-oder-luftentfeuchter.html",
  "/stromtarif-werkstatt.html",
  "/guide/smarte-heizkoerperthermostate-lohnen-sich.html",
  "/guide/schmidbauer-infrarotheizung-test.html",
  "/guide/koenighaus-p600-eco-infrarotheizung-test.html",
  "/guide/meaco-dd8l-junior-test.html",
  "/guide/meacodry-arete-one-test.html",
  "/guide/luftbefeuchter-ratgeber.html",
  "/guide/heizung-20-qm.html",
]);

const NEGATIVE_ICP_DOMAINS = Object.freeze([
  "ecoflow.com",
  "anker.com",
  "ankersolix.com",
  "sigenergy.com",
  "jackery.com",
  "bluettipower.com",
  "bluettipower.eu",
  "zendure.com",
  "byd.com",
  "huawei.com",
  "sungrowpower.com",
  "sunsharetek.com",
  "growatt.com",
  "goodwe.com",
  "deyeinverter.com",
  "catl.com",
  "sonnen.de",
  "senec.com",
  "tesla.com",
  "bosch-ebike.com",
  "shimano.com",
  "giant-bicycles.com",
  "specialized.com",
]);

const NEGATIVE_ICP_TOKEN_RE =
  /(?:^|[^a-z0-9])(?:ecoflow|anker|ankersolix|sigenergy|jackery|bluetti|bluettipower|zendure|byd|huawei|sungrow|sungrowpower|sunsharetek|growatt|goodwe|deye|deyeinverter|catl|sonnen|sonnenbatterie|senec|tesla|bosch-ebike|shimano|giant-bicycles|specialized)(?:$|[^a-z0-9])/i;

const NOINDEX_EU_AUDIT_LEAK_RE = /\/scorecard\/eu-audit(?:\/|$|[?#])/i;
const NOINDEX_GS1_ITEM_SERIAL_TRAP_RE = /\/01\/[^/?#<]+\/21(?:\/|$|[?#])/i;

function base64UrlEncode(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(String(input), "utf8");
  return buf
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function stripSurroundingTxtQuotes(raw) {
  const trimmed = String(raw ?? "").trim();
  if (trimmed.length >= 2 && trimmed.startsWith('"') && trimmed.endsWith('"')) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function sanitizeLogText(rawText) {
  if (!rawText) return "";
  return String(rawText)
    .replace(/-----BEGIN [A-Z ]+-----[\s\S]*?-----END [A-Z ]+-----/g, "[REDACTED_PEM]")
    .replace(/ya29\.[A-Za-z0-9\-_]+/g, "[REDACTED_TOKEN]")
    .slice(0, 320);
}

function parseServiceAccountJsonCandidate(rawInput) {
  if (typeof rawInput !== "string") return null;
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  let jsonText = trimmed;
  if (!trimmed.startsWith("{")) {
    try {
      const decoded = Buffer.from(trimmed, "base64").toString("utf8").trim();
      if (decoded.startsWith("{")) {
        jsonText = decoded;
      } else {
        return null;
      }
    } catch {
      return null;
    }
  }

  try {
    const parsed = JSON.parse(jsonText);
    if (!parsed || typeof parsed !== "object") return null;

    const clientEmail = typeof parsed.client_email === "string" ? parsed.client_email.trim() : "";
    const rawPrivateKey = typeof parsed.private_key === "string" ? parsed.private_key : "";
    if (!clientEmail || !rawPrivateKey) return null;

    const normalizedPrivateKey = rawPrivateKey.replace(/\\n/g, "\n").trim();
    if (!normalizedPrivateKey.includes("PRIVATE KEY")) return null;

    const tokenUri =
      typeof parsed.token_uri === "string" && parsed.token_uri.trim()
        ? parsed.token_uri.trim()
        : GOOGLE_OAUTH_TOKEN_URL;

    return {
      clientEmail,
      privateKey: normalizedPrivateKey,
      tokenUri,
      projectId: typeof parsed.project_id === "string" ? parsed.project_id.trim() : null,
    };
  } catch {
    return null;
  }
}

function defaultReadGcloudAdcToken() {
  try {
    const stdout = execFileSync(
      "gcloud",
      ["auth", "application-default", "print-access-token"],
      {
        encoding: "utf8",
        stdio: ["ignore", "pipe", "ignore"],
        timeout: 3000,
      }
    );
    const token = String(stdout || "").trim();
    return token && !token.includes(" ") ? token : null;
  } catch {
    return null;
  }
}

const CREDENTIAL_SECRET_VAULT = new Map();

function registerVaultSecret(secretPayload) {
  const credentialRef = `gsc_cred_${crypto.randomUUID()}`;
  CREDENTIAL_SECRET_VAULT.set(credentialRef, secretPayload);
  return credentialRef;
}

/**
 * Resolves Google Search Console credentials across priority sources without leaking private keys
 * into enumerable JSON fields:
 *   1. `GSC_SERVICE_ACCOUNT_JSON_BASE64` (base64 or raw JSON)
 *   2. `GSC_SERVICE_ACCOUNT_JSON` (raw or base64 JSON)
 *   3. `GOOGLE_APPLICATION_CREDENTIALS` (JSON file path)
 *   4. `GA4_SERVICE_ACCOUNT_JSON` (fallback service account JSON)
 *   5. `gcloud auth application-default print-access-token`
 */
export async function resolveGscCredentials(options = {}) {
  const env = options.env ?? process.env;

  if (typeof options.accessToken === "string" && options.accessToken.trim()) {
    const cleanToken = options.accessToken.trim();
    const credentialRef = registerVaultSecret({ accessToken: cleanToken });
    const result = {
      ok: true,
      status: "READY_BEARER_TOKEN",
      authType: "bearer_token",
      source: "EXPLICIT_ACCESS_TOKEN",
      clientEmail: null,
      tokenUri: GOOGLE_OAUTH_TOKEN_URL,
      credentialRef,
    };
    Object.defineProperty(result, "_secretAccessToken", {
      value: cleanToken,
      enumerable: false,
    });
    return result;
  }

  const inlineEnvCandidates = [
    ["GSC_SERVICE_ACCOUNT_JSON_BASE64", env.GSC_SERVICE_ACCOUNT_JSON_BASE64],
    ["GSC_SERVICE_ACCOUNT_JSON", env.GSC_SERVICE_ACCOUNT_JSON],
  ];

  for (const [sourceName, rawVal] of inlineEnvCandidates) {
    const parsed = parseServiceAccountJsonCandidate(rawVal);
    if (parsed) {
      const credentialRef = registerVaultSecret({ privateKey: parsed.privateKey });
      const result = {
        ok: true,
        status: "READY_SERVICE_ACCOUNT",
        authType: "service_account",
        source: sourceName,
        clientEmail: parsed.clientEmail,
        projectId: parsed.projectId,
        tokenUri: parsed.tokenUri,
        credentialRef,
      };
      Object.defineProperty(result, "_secretPrivateKey", {
        value: parsed.privateKey,
        enumerable: false,
      });
      return result;
    }
  }

  const credFilePath =
    typeof env.GOOGLE_APPLICATION_CREDENTIALS === "string"
      ? env.GOOGLE_APPLICATION_CREDENTIALS.trim()
      : "";
  if (credFilePath && fs.existsSync(credFilePath)) {
    try {
      const fileRaw = fs.readFileSync(credFilePath, "utf8");
      const parsed = parseServiceAccountJsonCandidate(fileRaw);
      if (parsed) {
        const credentialRef = registerVaultSecret({ privateKey: parsed.privateKey });
        const result = {
          ok: true,
          status: "READY_SERVICE_ACCOUNT",
          authType: "service_account",
          source: "GOOGLE_APPLICATION_CREDENTIALS",
          clientEmail: parsed.clientEmail,
          projectId: parsed.projectId,
          tokenUri: parsed.tokenUri,
          credentialRef,
        };
        Object.defineProperty(result, "_secretPrivateKey", {
          value: parsed.privateKey,
          enumerable: false,
        });
        return result;
      }
    } catch {
      // Fall through to next candidate
    }
  }

  const ga4Fallback = parseServiceAccountJsonCandidate(env.GA4_SERVICE_ACCOUNT_JSON);
  if (ga4Fallback) {
    const credentialRef = registerVaultSecret({ privateKey: ga4Fallback.privateKey });
    const result = {
      ok: true,
      status: "READY_SERVICE_ACCOUNT",
      authType: "service_account",
      source: "GA4_SERVICE_ACCOUNT_JSON",
      clientEmail: ga4Fallback.clientEmail,
      projectId: ga4Fallback.projectId,
      tokenUri: ga4Fallback.tokenUri,
      credentialRef,
    };
    Object.defineProperty(result, "_secretPrivateKey", {
      value: ga4Fallback.privateKey,
      enumerable: false,
    });
    return result;
  }

  const allowGcloud =
    options.allowGcloudFallback !== false && !Boolean(options.dryRun);
  if (allowGcloud) {
    const readAdcFn =
      typeof options.execGcloudTokenFn === "function"
        ? options.execGcloudTokenFn
        : defaultReadGcloudAdcToken;
    const adcToken = await Promise.resolve(readAdcFn());
    if (typeof adcToken === "string" && adcToken.trim()) {
      const cleanAdc = adcToken.trim();
      const credentialRef = registerVaultSecret({ accessToken: cleanAdc });
      const result = {
        ok: true,
        status: "READY_BEARER_TOKEN",
        authType: "bearer_token",
        source: "GCLOUD_ADC",
        clientEmail: null,
        tokenUri: GOOGLE_OAUTH_TOKEN_URL,
        credentialRef,
      };
      Object.defineProperty(result, "_secretAccessToken", {
        value: cleanAdc,
        enumerable: false,
      });
      return result;
    }
  }

  return {
    ok: false,
    status: "SKIPPED_MISSING_GSC_CREDENTIALS",
    authType: "none",
    source: "none",
    clientEmail: null,
    reason:
      "No usable GSC service account credentials (GSC_SERVICE_ACCOUNT_JSON_BASE64 / GSC_SERVICE_ACCOUNT_JSON / GOOGLE_APPLICATION_CREDENTIALS / GA4_SERVICE_ACCOUNT_JSON) or gcloud ADC token found.",
  };
}

/**
 * Mints an OAuth2 access token using pure Node `node:crypto` RS256 JWT assertion
 * (`createSign("RSA-SHA256")`) against `https://oauth2.googleapis.com/token`.
 */
export async function mintServiceAccountJwtAccessToken(options = {}) {
  const vaultEntry =
    (options.credentialRef && CREDENTIAL_SECRET_VAULT.get(options.credentialRef)) ||
    (options.credentials?.credentialRef &&
      CREDENTIAL_SECRET_VAULT.get(options.credentials.credentialRef)) ||
    null;

  const clientEmail = String(
    options.clientEmail ||
      options.client_email ||
      options.serviceAccount?.client_email ||
      options.credentials?.clientEmail ||
      ""
  ).trim();

  const rawPrivateKey = String(
    options.privateKey ||
      options.private_key ||
      options._secretPrivateKey ||
      vaultEntry?.privateKey ||
      options.serviceAccount?.private_key ||
      options.credentials?._secretPrivateKey ||
      ""
  )
    .replace(/\\n/g, "\n")
    .trim();

  if (!clientEmail || !rawPrivateKey) {
    return {
      ok: false,
      status: 0,
      code: "MISSING_SERVICE_ACCOUNT_KEY",
      error: "Missing clientEmail or RSA privateKey for JWT assertion.",
    };
  }

  const scopesList = Array.isArray(options.scopes) && options.scopes.length > 0
    ? options.scopes
    : GSC_SCOPES;
  const tokenUri = String(options.tokenUri || GOOGLE_OAUTH_TOKEN_URL).trim();
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const iat =
    typeof options.nowEpochSec === "number"
      ? Math.floor(options.nowEpochSec)
      : Math.floor(Date.now() / 1000);
  const exp = iat + 3600;

  const headerSegment = base64UrlEncode(
    JSON.stringify({ alg: "RS256", typ: "JWT" })
  );
  const payloadSegment = base64UrlEncode(
    JSON.stringify({
      iss: clientEmail,
      scope: scopesList.join(" "),
      aud: tokenUri,
      iat,
      exp,
    })
  );
  const signingInput = `${headerSegment}.${payloadSegment}`;

  let signatureSegment;
  try {
    const signer = crypto.createSign("RSA-SHA256");
    signer.update(signingInput);
    signer.end();
    const signatureBuf = signer.sign(rawPrivateKey);
    signatureSegment = base64UrlEncode(signatureBuf);
  } catch (err) {
    return {
      ok: false,
      status: 0,
      code: "JWT_RSA_SIGN_FAILED",
      error: sanitizeLogText(err instanceof Error ? err.message : String(err)),
    };
  }

  const assertionJwt = `${signingInput}.${signatureSegment}`;
  const body = new URLSearchParams({
    grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
    assertion: assertionJwt,
  }).toString();

  try {
    const res = await fetchFn(tokenUri, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "user-agent": PROBE_USER_AGENT,
      },
      body,
    });
    const status = Number(res.status ?? 0);
    const json = typeof res.json === "function" ? await res.json().catch(() => ({})) : {};

    if (!res.ok || typeof json?.access_token !== "string" || !json.access_token.trim()) {
      return {
        ok: false,
        status,
        code:
          status === 400 || status === 401 || status === 403
            ? "INSUFFICIENT_GSC_PERMISSIONS"
            : "OAUTH_TOKEN_EXCHANGE_FAILED",
        error: sanitizeLogText(
          json?.error_description || json?.error || `OAuth token endpoint HTTP ${status}`
        ),
      };
    }

    return {
      ok: true,
      status,
      tokenType: String(json.token_type || "Bearer"),
      expiresIn: Number(json.expires_in ?? 3600),
      accessToken: json.access_token.trim(),
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      code: "OAUTH_NETWORK_ERROR",
      error: sanitizeLogText(err instanceof Error ? err.message : String(err)),
    };
  }
}

/**
 * Additively inserts a `google-site-verification=...` TXT record in Cloudflare DNS.
 *
 * HARD SAFETY INVARIANT:
 * - Queries `GET /zones/:zoneId/dns_records?type=TXT&name=:domain` first.
 * - NEVER sends `DELETE`, `PUT`, or `PATCH` to any existing DNS record (preserving SPF,
 *   DMARC, and founder `google-site-verification` TXT records 100% untouched).
 * - Skips `POST` (`action: "ALREADY_PRESENT"`) if an existing TXT record matches `txtValue`.
 */
export async function upsertAdditiveCloudflareDnsTxt(options = {}) {
  const zoneId = String(options.zoneId || "").trim();
  const domain = String(options.domain || "").trim().toLowerCase();
  const txtValue = stripSurroundingTxtQuotes(options.txtValue);
  const apiToken = String(options.apiToken || "").trim();
  const fetchFn = options.fetchFn ?? globalThis.fetch;

  if (!zoneId || !domain || !txtValue || !apiToken) {
    return {
      ok: false,
      action: "SKIPPED_MISSING_CF_PARAMS",
      created: false,
      preservedTxtCount: 0,
      error: "zoneId, domain, txtValue, and apiToken are required for Cloudflare DNS TXT upsert.",
    };
  }

  const listUrl = `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/dns_records?type=TXT&name=${encodeURIComponent(domain)}`;
  const listRes = await fetchFn(listUrl, {
    method: "GET",
    headers: {
      authorization: `Bearer ${apiToken}`,
      "content-type": "application/json",
      "user-agent": PROBE_USER_AGENT,
    },
  });

  const listStatus = Number(listRes.status ?? 0);
  const listJson = typeof listRes.json === "function" ? await listRes.json().catch(() => ({})) : {};
  if (!listRes.ok || listJson?.success === false) {
    return {
      ok: false,
      action: "CF_DNS_LIST_FAILED",
      created: false,
      status: listStatus,
      preservedTxtCount: 0,
      error: sanitizeLogText(
        listJson?.errors?.[0]?.message || `Cloudflare DNS GET HTTP ${listStatus}`
      ),
    };
  }

  const existingRecords = Array.isArray(listJson?.result) ? listJson.result : [];
  const preservedTxtCount = existingRecords.length;

  const duplicate = existingRecords.find(
    (rec) => stripSurroundingTxtQuotes(rec?.content) === txtValue
  );
  if (duplicate) {
    return {
      ok: true,
      action: "ALREADY_PRESENT",
      created: false,
      recordId: duplicate.id ?? null,
      preservedTxtCount,
      domain,
    };
  }

  const createUrl = `https://api.cloudflare.com/client/v4/zones/${encodeURIComponent(zoneId)}/dns_records`;
  const createRes = await fetchFn(createUrl, {
    method: "POST",
    headers: {
      authorization: `Bearer ${apiToken}`,
      "content-type": "application/json",
      "user-agent": PROBE_USER_AGENT,
    },
    body: JSON.stringify({
      type: "TXT",
      name: domain,
      content: txtValue,
      ttl: 120,
    }),
  });

  const createStatus = Number(createRes.status ?? 0);
  const createJson =
    typeof createRes.json === "function" ? await createRes.json().catch(() => ({})) : {};

  if (!createRes.ok || createJson?.success === false) {
    return {
      ok: false,
      action: "CF_DNS_CREATE_FAILED",
      created: false,
      status: createStatus,
      preservedTxtCount,
      domain,
      error: sanitizeLogText(
        createJson?.errors?.[0]?.message || `Cloudflare DNS POST HTTP ${createStatus}`
      ),
    };
  }

  return {
    ok: true,
    action: "CREATED_ADDITIVE_TXT",
    created: true,
    recordId: createJson?.result?.id ?? null,
    preservedTxtCount,
    domain,
  };
}

function decodeXmlEntities(raw) {
  return String(raw || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .trim();
}

function isNegativeIcpLeak(rawUrl) {
  let decoded = String(rawUrl || "");
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // keep raw string
  }
  if (decoded.includes("思格")) return true;
  const lower = decoded.toLowerCase();
  if (NEGATIVE_ICP_TOKEN_RE.test(lower)) return true;
  for (const domain of NEGATIVE_ICP_DOMAINS) {
    if (lower.includes(domain)) return true;
  }
  return false;
}

/**
 * Validates that a sitemap XML document is structurally valid (`<urlset>` or `<sitemapindex>`
 * with `> 0` `<loc>` entries) and contains ZERO leaked cold-outreach `noindex` routes
 * (`/scorecard/eu-audit/*`), ZERO item-level GS1 serial traps (`/01/{gtin}/21/{serial}`),
 * and ZERO Negative ICP Tier-1 enterprise URLs.
 */
export function validateSitemapXmlPurity(xmlText, sitemapUrl = "") {
  const violations = [];
  if (typeof xmlText !== "string" || !xmlText.trim()) {
    return {
      pure: false,
      sitemapUrl,
      locCount: 0,
      urls: [],
      violations: [
        {
          type: "EMPTY_SITEMAP_XML",
          url: sitemapUrl || null,
          detail: "Sitemap XML body is empty.",
        },
      ],
    };
  }

  const hasRootTag = /<(?:urlset|sitemapindex)\b/i.test(xmlText);
  if (!hasRootTag) {
    return {
      pure: false,
      sitemapUrl,
      locCount: 0,
      urls: [],
      violations: [
        {
          type: "INVALID_SITEMAP_ROOT",
          url: sitemapUrl || null,
          detail: "Missing <urlset> or <sitemapindex> root element.",
        },
      ],
    };
  }

  const urls = [];
  const locRegex = /<loc>\s*([\s\S]*?)\s*<\/loc>/gi;
  let match = locRegex.exec(xmlText);
  while (match !== null) {
    const locValue = decodeXmlEntities(match[1]);
    if (locValue) {
      urls.push(locValue);
    }
    match = locRegex.exec(xmlText);
  }

  if (urls.length === 0) {
    return {
      pure: false,
      sitemapUrl,
      locCount: 0,
      urls: [],
      violations: [
        {
          type: "ZERO_LOC_ENTRIES",
          url: sitemapUrl || null,
          detail: "Sitemap XML contains zero <loc> entries.",
        },
      ],
    };
  }

  for (const locUrl of urls) {
    if (NOINDEX_EU_AUDIT_LEAK_RE.test(locUrl)) {
      violations.push({
        type: "NOINDEX_COLD_OUTREACH_SCORECARD_LEAK",
        url: locUrl,
        detail: "Cold-outreach /scorecard/eu-audit/* diagnostic URL must never appear in public sitemap.",
      });
    }
    if (NOINDEX_GS1_ITEM_SERIAL_TRAP_RE.test(locUrl)) {
      violations.push({
        type: "NOINDEX_GS1_ITEM_SERIAL_SPIDER_TRAP",
        url: locUrl,
        detail: "Item-level GS1 serial URL (/01/*/21/*) must remain noindex and excluded from public sitemap.",
      });
    }
    if (isNegativeIcpLeak(locUrl)) {
      violations.push({
        type: "NEGATIVE_ICP_ENTERPRISE_LEAK",
        url: locUrl,
        detail: "Excluded Tier-1 / listed enterprise brand or domain detected in sitemap <loc>.",
      });
    }
  }

  return {
    pure: violations.length === 0,
    sitemapUrl,
    locCount: urls.length,
    urls,
    violations,
  };
}

async function pollDohForDnsTxt({
  domain,
  txtValue,
  fetchFn,
  timeoutMs = 30000,
  intervalMs = 2000,
}) {
  const expectedClean = stripSurroundingTxtQuotes(txtValue);
  const deadline = Date.now() + Math.max(0, Number(timeoutMs));
  const dohUrl = `https://cloudflare-dns.com/dns-query?name=${encodeURIComponent(domain)}&type=TXT`;
  let attempts = 0;

  while (true) {
    attempts += 1;
    try {
      const res = await fetchFn(dohUrl, {
        method: "GET",
        headers: {
          accept: "application/dns-json",
          "user-agent": PROBE_USER_AGENT,
        },
      });
      if (res.ok) {
        const json = await res.json().catch(() => ({}));
        const answers = Array.isArray(json?.Answer) ? json.Answer : [];
        const matched = answers.some((ans) => {
          const cleanAns = stripSurroundingTxtQuotes(ans?.data);
          return cleanAns === expectedClean || cleanAns.includes(expectedClean);
        });
        if (matched) {
          return { propagated: true, attempts };
        }
      }
    } catch {
      // keep polling until deadline
    }

    if (Date.now() >= deadline) {
      return { propagated: false, attempts };
    }
    if (intervalMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, intervalMs));
    }
  }
}

async function insertGscLogsIntoDb(db, rows) {
  let count = 0;
  for (const row of rows) {
    await db
      .prepare(
        `INSERT OR REPLACE INTO gsc_automation_logs (
           log_id,
           property_id,
           sitemap_url,
           ownership_verified,
           submit_status,
           indexed_urls_pass_count,
           inspection_summary_json,
           created_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        row.log_id,
        row.property_id,
        row.sitemap_url,
        row.ownership_verified,
        row.submit_status,
        row.indexed_urls_pass_count,
        row.inspection_summary_json,
        row.created_at
      )
      .run();
    count += 1;
  }
  return count;
}

function buildDryRunSitemapXml(origin) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">',
    `  <url><loc>${origin}/eu-battery</loc></url>`,
    `  <url><loc>${origin}/api/mcp</loc></url>`,
    `  <url><loc>${origin}/eu-battery/tools/gs1-battery-qr-checker</loc></url>`,
    `  <url><loc>${origin}/eu-battery/tools/bfsg-statement-generator</loc></url>`,
    "</urlset>",
  ].join("\n");
}

function buildDefaultDomainTargets(env, prodBaseUrl) {
  return [
    {
      domain: "agiscorecard.com",
      zoneId: String(env.CLOUDFLARE_ZONE_ID_SITEREADY || "").trim(),
      domainPropertyId: "sc-domain:agiscorecard.com",
      additionalProperties: [`${prodBaseUrl}/`],
      sitemaps: [
        {
          propertyId: `${prodBaseUrl}/`,
          fallbackPropertyId: "sc-domain:agiscorecard.com",
          sitemapUrl: `${prodBaseUrl}/sitemap.xml`,
          enableIndexNow: true,
          runUrlInspection: true,
        },
        {
          propertyId: "sc-domain:agiscorecard.com",
          sitemapUrl: "https://agiscorecard.com/sitemap.xml",
          enableIndexNow: false,
          runUrlInspection: false,
        },
      ],
    },
    {
      domain: "getecoback.com",
      zoneId: String(env.CLOUDFLARE_ZONE_ID_ECOBACK || "").trim(),
      domainPropertyId: "sc-domain:getecoback.com",
      additionalProperties: [],
      sitemaps: [
        {
          propertyId: "sc-domain:getecoback.com",
          sitemapUrl: "https://getecoback.com/sitemap.xml",
          enableIndexNow: false,
          runUrlInspection: true,
          inspectionBaseUrl: "https://getecoback.com",
          inspectionPaths: GETECOBACK_PRIORITY_INSPECTION_PATHS,
        },
      ],
    },
  ];
}

async function maybeSendConciseTelegramReminder({ env, fetchFn, dryRun, message }) {
  if (dryRun || !message) return { sent: false };
  const botToken = String(env.TELEGRAM_BOT_TOKEN || "").trim();
  const chatId = String(env.TELEGRAM_CRO_CHAT_ID || env.TELEGRAM_CHAT_ID || "").trim();
  if (!botToken || !chatId) return { sent: false };

  try {
    const res = await fetchFn(`https://api.telegram.org/bot${botToken}/sendMessage`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        chat_id: chatId,
        text: String(message).slice(0, 700),
        disable_web_page_preview: true,
      }),
    });
    return { sent: Boolean(res.ok), status: Number(res.status ?? 0) };
  } catch {
    return { sent: false };
  }
}

/**
 * Orchestrates Step A (Zero-UI Domain Verification), Step B (Sitemap Purity Gate + GSC/IndexNow Submit),
 * and Step C (Quota-Safe Top-10 URL Inspection + D1 `gsc_automation_logs` Persistence).
 */
export async function runAutoGscVerifyAndSubmit(options = {}) {
  const dryRun = Boolean(options.dryRun);
  const env = options.env ?? process.env;
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const db = options.db ?? null;
  const nowIso = options.nowIso || new Date().toISOString();
  const prodBaseUrl = String(
    options.prodBaseUrl || env.PROD_BASE_URL || DEFAULT_PROD_BASE_URL
  )
    .trim()
    .replace(/\/+$/, "");

  const dnsPollTimeoutMs = Number(options.dnsPollTimeoutMs ?? 30000);
  const dnsPollIntervalMs = Number(options.dnsPollIntervalMs ?? 2000);
  const inspectionPaths = Array.isArray(options.inspectionPaths)
    ? options.inspectionPaths
    : PRIORITY_INSPECTION_PATHS;

  const targets = Array.isArray(options.targets)
    ? options.targets
    : buildDefaultDomainTargets(env, prodBaseUrl);

  // ---------------------------------------------------------------------------
  // Dry-Run Fast Path (Zero Network Calls)
  // ---------------------------------------------------------------------------
  if (dryRun) {
    const dryPurity = validateSitemapXmlPurity(
      buildDryRunSitemapXml(prodBaseUrl),
      `${prodBaseUrl}/sitemap.xml`
    );
    const logs = [];
    for (const target of targets) {
      for (const sm of target.sitemaps) {
        logs.push({
          log_id: `gsc_dryrun_${target.domain.replace(/[^a-z0-9]+/gi, "_")}_${crypto.randomUUID().slice(0, 8)}`,
          property_id: sm.propertyId,
          sitemap_url: sm.sitemapUrl,
          ownership_verified: 0,
          submit_status: "DRY_RUN_VALIDATED",
          indexed_urls_pass_count: 0,
          inspection_summary_json: JSON.stringify({
            mode: "dry_run",
            purityChecked: dryPurity.pure,
            plannedInspectionCount: sm.runUrlInspection
              ? (Array.isArray(options.inspectionPaths)
                  ? options.inspectionPaths.length
                  : Array.isArray(sm.inspectionPaths)
                    ? sm.inspectionPaths.length
                    : inspectionPaths.length)
              : 0,
          }),
          created_at: nowIso,
        });
      }
    }

    let persistedCount = 0;
    if (db && logs.length > 0) {
      persistedCount = await insertGscLogsIntoDb(db, logs);
    }

    return {
      ok: true,
      dryRun: true,
      status: "DRY_RUN_OK",
      nowIso,
      prodBaseUrl,
      credentialSource: "dry_run",
      logs,
      telemetryPersistence: {
        persisted: persistedCount > 0,
        target: db ? "local_db" : "none",
        count: persistedCount,
      },
    };
  }

  // ---------------------------------------------------------------------------
  // Resolve GCP Credentials & Mint OAuth2 Bearer Token
  // ---------------------------------------------------------------------------
  const resolvedCreds = await resolveGscCredentials({
    env,
    dryRun,
    accessToken: options.accessToken,
    allowGcloudFallback: options.allowGcloudFallback,
    execGcloudTokenFn: options.execGcloudTokenFn,
  });

  if (!resolvedCreds.ok) {
    const degradedLogs = targets.flatMap((t) =>
      t.sitemaps.map((sm) => ({
        log_id: `gsc_skip_${t.domain.replace(/[^a-z0-9]+/gi, "_")}_${crypto.randomUUID().slice(0, 8)}`,
        property_id: sm.propertyId,
        sitemap_url: sm.sitemapUrl,
        ownership_verified: 0,
        submit_status: "SKIPPED_MISSING_GSC_CREDENTIALS",
        indexed_urls_pass_count: 0,
        inspection_summary_json: JSON.stringify({
          status: "SKIPPED_MISSING_GSC_CREDENTIALS",
          reason: resolvedCreds.reason,
        }),
        created_at: nowIso,
      }))
    );

    let persistedCount = 0;
    if (db && degradedLogs.length > 0) {
      persistedCount = await insertGscLogsIntoDb(db, degradedLogs);
    }

    if (options.sendTelegramReminder !== false) {
      await maybeSendConciseTelegramReminder({
        env,
        fetchFn,
        dryRun,
        message: `[SiteReady GSC] Skipped GSC sync (${nowIso}): set GSC_SERVICE_ACCOUNT_JSON_BASE64 with siteverification + webmasters scopes.`,
      });
    }

    return {
      ok: true,
      dryRun: false,
      degraded: true,
      status: "SKIPPED_MISSING_GSC_CREDENTIALS",
      nowIso,
      prodBaseUrl,
      credentialSource: resolvedCreds.source,
      logs: degradedLogs,
      telemetryPersistence: {
        persisted: persistedCount > 0,
        target: db ? "local_db" : "none",
        count: persistedCount,
      },
    };
  }

  let accessToken = resolvedCreds._secretAccessToken || null;
  if (!accessToken && resolvedCreds.authType === "service_account") {
    const tokenRes = await mintServiceAccountJwtAccessToken({
      clientEmail: resolvedCreds.clientEmail,
      _secretPrivateKey: resolvedCreds._secretPrivateKey,
      tokenUri: resolvedCreds.tokenUri,
      scopes: GSC_SCOPES,
      fetchFn,
    });

    if (!tokenRes.ok || !tokenRes.accessToken) {
      const degradedStatus = tokenRes.code || "INSUFFICIENT_GSC_PERMISSIONS";
      const degradedLogs = targets.flatMap((t) =>
        t.sitemaps.map((sm) => ({
          log_id: `gsc_perm_${t.domain.replace(/[^a-z0-9]+/gi, "_")}_${crypto.randomUUID().slice(0, 8)}`,
          property_id: sm.propertyId,
          sitemap_url: sm.sitemapUrl,
          ownership_verified: 0,
          submit_status: degradedStatus,
          indexed_urls_pass_count: 0,
          inspection_summary_json: JSON.stringify({
            status: degradedStatus,
            credentialSource: resolvedCreds.source,
            error: tokenRes.error,
          }),
          created_at: nowIso,
        }))
      );

      let persistedCount = 0;
      if (db && degradedLogs.length > 0) {
        persistedCount = await insertGscLogsIntoDb(db, degradedLogs);
      }

      if (options.sendTelegramReminder !== false) {
        await maybeSendConciseTelegramReminder({
          env,
          fetchFn,
          dryRun,
          message: `[SiteReady GSC] OAuth scope reminder (${resolvedCreds.source}): ${tokenRes.error || degradedStatus}`,
        });
      }

      return {
        ok: true,
        dryRun: false,
        degraded: true,
        status: degradedStatus,
        nowIso,
        prodBaseUrl,
        credentialSource: resolvedCreds.source,
        logs: degradedLogs,
        telemetryPersistence: {
          persisted: persistedCount > 0,
          target: db ? "local_db" : "none",
          count: persistedCount,
        },
      };
    }

    accessToken = tokenRes.accessToken;
  }

  const cfApiToken = String(env.CLOUDFLARE_API_TOKEN || "").trim();
  const indexNowKey = String(
    env.INDEXNOW_KEY || env.INDEXNOW_API_KEY || DEFAULT_FALLBACK_INDEXNOW_KEY
  ).trim();

  const authHeaders = {
    authorization: `Bearer ${accessToken}`,
    "content-type": "application/json",
    "user-agent": PROBE_USER_AGENT,
  };

  const logs = [];
  const domainResults = [];
  const indexNowSubmissions = [];

  // ---------------------------------------------------------------------------
  // Step A, B, C Per Target Domain
  // ---------------------------------------------------------------------------
  for (const target of targets) {
    const domain = target.domain;
    const domainProp = target.domainPropertyId || `sc-domain:${domain}`;
    const zoneId = String(target.zoneId || "").trim();

    let ownershipVerified = false;
    let dnsAction = "NONE";
    let onboardingError = null;

    // Step A.1: Check existing GSC property ownership
    const siteCheckUrl = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(domainProp)}`;
    try {
      const checkRes = await fetchFn(siteCheckUrl, {
        method: "GET",
        headers: authHeaders,
      });
      const checkStatus = Number(checkRes.status ?? 0);

      if (checkRes.ok) {
        ownershipVerified = true;
      } else if ((checkStatus === 403 || checkStatus === 404) && cfApiToken && zoneId) {
        // Step A.2: Request Google Site Verification DNS_TXT token
        const tokenReqRes = await fetchFn(
          "https://www.googleapis.com/siteVerification/v1/token",
          {
            method: "POST",
            headers: authHeaders,
            body: JSON.stringify({
              site: { type: "INET_DOMAIN", identifier: domain },
              verificationMethod: "DNS_TXT",
            }),
          }
        );
        const tokenReqJson =
          typeof tokenReqRes.json === "function"
            ? await tokenReqRes.json().catch(() => ({}))
            : {};

        if (tokenReqRes.ok && typeof tokenReqJson?.token === "string" && tokenReqJson.token.trim()) {
          const txtToken = tokenReqJson.token.trim();

          // Step A.3: Additive Cloudflare DNS TXT insertion (zero DELETE/PUT/PATCH!)
          const dnsUpsert = await upsertAdditiveCloudflareDnsTxt({
            zoneId,
            domain,
            txtValue: txtToken,
            apiToken: cfApiToken,
            fetchFn,
          });
          dnsAction = dnsUpsert.action;

          if (dnsUpsert.ok) {
            // Step A.4: Poll Cloudflare DoH until TXT record propagates
            const dohPoll = await pollDohForDnsTxt({
              domain,
              txtValue: txtToken,
              fetchFn,
              timeoutMs: dnsPollTimeoutMs,
              intervalMs: dnsPollIntervalMs,
            });

            if (dohPoll.propagated) {
              // Step A.5: Complete Google Site Verification
              const verifyRes = await fetchFn(
                "https://www.googleapis.com/siteVerification/v1/webResource?verificationMethod=DNS_TXT",
                {
                  method: "POST",
                  headers: authHeaders,
                  body: JSON.stringify({
                    site: { type: "INET_DOMAIN", identifier: domain },
                  }),
                }
              );

              if (verifyRes.ok) {
                // Step A.6: Register sc-domain:<domain> and additional URL-prefix properties in GSC
                const putDomainRes = await fetchFn(siteCheckUrl, {
                  method: "PUT",
                  headers: authHeaders,
                });
                ownershipVerified = Boolean(putDomainRes.ok || putDomainRes.status === 204);
              } else {
                onboardingError = `siteVerification.webResource HTTP ${verifyRes.status}`;
              }
            } else {
              onboardingError = `DNS TXT propagation timeout after ${dohPoll.attempts} DoH polls`;
            }
          } else {
            onboardingError = dnsUpsert.error || dnsUpsert.action;
          }
        } else {
          onboardingError = `siteVerification.token HTTP ${tokenReqRes.status}`;
        }
      } else {
        onboardingError =
          checkStatus === 401 || checkStatus === 403
            ? "INSUFFICIENT_GSC_PERMISSIONS"
            : `webmasters.sites.get HTTP ${checkStatus}`;
      }
    } catch (err) {
      onboardingError = sanitizeLogText(err instanceof Error ? err.message : String(err));
    }

    // Ensure additional URL-prefix properties (e.g. https://siteready.agiscorecard.com/) are registered when domain verified
    if (ownershipVerified && Array.isArray(target.additionalProperties)) {
      for (const extraProp of target.additionalProperties) {
        try {
          await fetchFn(
            `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(extraProp)}`,
            {
              method: "PUT",
              headers: authHeaders,
            }
          );
        } catch {
          // non-fatal
        }
      }
    }

    // Step B & C: Sitemap Purity Gate, GSC Sitemap Submit, IndexNow Push & Top-10 URL Inspection
    for (const sm of target.sitemaps) {
      const sitemapUrl = sm.sitemapUrl;
      const propertyId = sm.propertyId || domainProp;
      let submitStatus = ownershipVerified ? "PENDING" : "INSUFFICIENT_GSC_PERMISSIONS";
      let purityReport = null;
      let inspectionResults = [];
      let indexedUrlsPassCount = 0;

      // Step B.1: Fetch & validate sitemap XML purity BEFORE touching GSC sitemaps PUT
      try {
        const smRes = await fetchFn(sitemapUrl, {
          method: "GET",
          headers: { "user-agent": PROBE_USER_AGENT },
        });
        const smStatus = Number(smRes.status ?? 0);
        const xmlBody = typeof smRes.text === "function" ? await smRes.text() : "";

        if (!smRes.ok) {
          submitStatus = `SITEMAP_FETCH_HTTP_${smStatus}`;
          purityReport = {
            pure: false,
            locCount: 0,
            violations: [{ type: "SITEMAP_HTTP_ERROR", status: smStatus, url: sitemapUrl }],
          };
        } else {
          const purity = validateSitemapXmlPurity(xmlBody, sitemapUrl);
          purityReport = {
            pure: purity.pure,
            locCount: purity.locCount,
            violations: purity.violations,
          };

          if (!purity.pure) {
            // HARD GATE: Block GSC PUT when sitemap is tainted!
            submitStatus = "BLOCKED_IMPURE_SITEMAP";
          } else {
            // Step B.2: Submit pure sitemap to GSC if ownership is verified
            if (ownershipVerified) {
              const gscSitemapPutUrl = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(propertyId)}/sitemaps/${encodeURIComponent(sitemapUrl)}`;
              const putSmRes = await fetchFn(gscSitemapPutUrl, {
                method: "PUT",
                headers: authHeaders,
              });
              if (putSmRes.ok || putSmRes.status === 204) {
                submitStatus = "SUBMITTED_OK";
              } else if (
                sm.fallbackPropertyId &&
                sm.fallbackPropertyId !== propertyId
              ) {
                const fallbackPutUrl = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(sm.fallbackPropertyId)}/sitemaps/${encodeURIComponent(sitemapUrl)}`;
                const fbRes = await fetchFn(fallbackPutUrl, {
                  method: "PUT",
                  headers: authHeaders,
                });
                submitStatus =
                  fbRes.ok || fbRes.status === 204
                    ? "SUBMITTED_OK"
                    : `GSC_SITEMAP_PUT_HTTP_${putSmRes.status}`;
              } else {
                submitStatus = `GSC_SITEMAP_PUT_HTTP_${putSmRes.status}`;
              }
            }

            // Step B.3: Push pure URLs to IndexNow in the same run when enabled
            if (sm.enableIndexNow && indexNowKey && purity.urls.length > 0) {
              try {
                const smHostUrl = new URL(sitemapUrl);
                const sameHostUrls = purity.urls.filter((u) => {
                  try {
                    return new URL(u).host === smHostUrl.host && !isNegativeIcpLeak(u);
                  } catch {
                    return false;
                  }
                });

                if (sameHostUrls.length > 0) {
                  const inRes = await fetchFn(INDEXNOW_API_URL, {
                    method: "POST",
                    headers: {
                      "content-type": "application/json; charset=utf-8",
                      "user-agent": PROBE_USER_AGENT,
                    },
                    body: JSON.stringify({
                      host: smHostUrl.host,
                      key: indexNowKey,
                      keyLocation: `${smHostUrl.origin}/${indexNowKey}.txt`,
                      urlList: sameHostUrls,
                    }),
                  });
                  indexNowSubmissions.push({
                    host: smHostUrl.host,
                    status: Number(inRes.status ?? 0),
                    accepted: inRes.status === 200 || inRes.status === 202 || Boolean(inRes.ok),
                    urlCount: sameHostUrls.length,
                  });
                }
              } catch {
                // Non-fatal IndexNow push failure
              }
            }
          }
        }
      } catch (err) {
        submitStatus = "SITEMAP_FETCH_ERROR";
        purityReport = {
          pure: false,
          locCount: 0,
          violations: [
            {
              type: "SITEMAP_NETWORK_ERROR",
              detail: sanitizeLogText(err instanceof Error ? err.message : String(err)),
            },
          ],
        };
      }

      // Step C: Quota-Safe Top-10 Priority Commercial URL Inspection
      if (ownershipVerified && sm.runUrlInspection) {
        const smInspectionPaths = Array.isArray(options.inspectionPaths)
          ? options.inspectionPaths
          : Array.isArray(sm.inspectionPaths)
            ? sm.inspectionPaths
            : inspectionPaths;
        const smInspectionBaseUrl = String(sm.inspectionBaseUrl || prodBaseUrl)
          .trim()
          .replace(/\/+$/, "");

        for (const relOrAbsPath of smInspectionPaths.slice(0, 10)) {
          const inspectionUrl = /^https?:\/\//i.test(relOrAbsPath)
            ? relOrAbsPath
            : `${smInspectionBaseUrl}${relOrAbsPath.startsWith("/") ? relOrAbsPath : `/${relOrAbsPath}`}`;

          if (isNegativeIcpLeak(inspectionUrl)) {
            continue;
          }

          try {
            const inspectRes = await fetchFn(
              "https://searchconsole.googleapis.com/v1/urlInspection/index:inspect",
              {
                method: "POST",
                headers: authHeaders,
                body: JSON.stringify({
                  inspectionUrl,
                  siteUrl: propertyId,
                  languageCode: "en-US",
                }),
              }
            );
            const inspectJson =
              typeof inspectRes.json === "function"
                ? await inspectRes.json().catch(() => ({}))
                : {};
            const idxStatus = inspectJson?.inspectionResult?.indexStatusResult ?? {};
            const verdict = String(idxStatus.verdict || "VERDICT_UNSPECIFIED");
            const coverageState = String(
              idxStatus.coverageState || (inspectRes.ok ? "UNKNOWN" : `HTTP_${inspectRes.status}`)
            );

            if (verdict === "PASS" || /submitted and indexed/i.test(coverageState)) {
              indexedUrlsPassCount += 1;
            }

            inspectionResults.push({
              url: inspectionUrl,
              status: Number(inspectRes.status ?? 0),
              verdict,
              coverageState,
              indexingState: idxStatus.indexingState || null,
              lastCrawlTime: idxStatus.lastCrawlTime || null,
            });
          } catch (err) {
            inspectionResults.push({
              url: inspectionUrl,
              status: 0,
              verdict: "ERROR",
              coverageState: sanitizeLogText(err instanceof Error ? err.message : String(err)),
            });
          }
        }
      }

      const logRow = {
        log_id: `gsc_${domain.replace(/[^a-z0-9]+/gi, "_")}_${crypto.randomUUID()}`,
        property_id: propertyId,
        sitemap_url: sitemapUrl,
        ownership_verified: ownershipVerified ? 1 : 0,
        submit_status: submitStatus,
        indexed_urls_pass_count: indexedUrlsPassCount,
        inspection_summary_json: JSON.stringify({
          domain,
          dnsAction,
          onboardingError,
          credentialSource: resolvedCreds.source,
          purity: purityReport,
          inspectedCount: inspectionResults.length,
          indexedUrlsPassCount,
          inspections: inspectionResults,
        }),
        created_at: nowIso,
      };
      logs.push(logRow);
    }

    domainResults.push({
      domain,
      propertyId: domainProp,
      ownershipVerified,
      dnsAction,
      onboardingError,
    });
  }

  // ---------------------------------------------------------------------------
  // Step C.2: Persist `gsc_automation_logs` to D1 (local `db` or remote telemetry)
  // ---------------------------------------------------------------------------
  let telemetryPersistence = {
    persisted: false,
    target: "none",
    count: 0,
  };

  if (db && logs.length > 0) {
    const inserted = await insertGscLogsIntoDb(db, logs);
    telemetryPersistence = {
      persisted: true,
      target: "local_db",
      count: inserted,
    };
  } else if (logs.length > 0) {
    const gtmAdminToken = String(env.GTM_ADMIN_TOKEN || "").trim();
    if (gtmAdminToken) {
      try {
        const telRes = await fetchFn(`${prodBaseUrl}/api/internal/gtm-telemetry`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${gtmAdminToken}`,
            "content-type": "application/json",
            "user-agent": PROBE_USER_AGENT,
          },
          body: JSON.stringify({
            action: "log_gsc_automation",
            logs,
          }),
        });
        telemetryPersistence = {
          persisted: Boolean(telRes.ok),
          target: "remote_gtm_telemetry",
          status: Number(telRes.status ?? 0),
          count: telRes.ok ? logs.length : 0,
        };
      } catch (err) {
        telemetryPersistence = {
          persisted: false,
          target: "remote_gtm_telemetry",
          count: 0,
          error: sanitizeLogText(err instanceof Error ? err.message : String(err)),
        };
      }
    }
  }

  const anyBlockedImpure = logs.some((l) => l.submit_status === "BLOCKED_IMPURE_SITEMAP");
  const allInsufficientPerms =
    logs.length > 0 && logs.every((l) => l.ownership_verified === 0);

  if (allInsufficientPerms && options.sendTelegramReminder !== false) {
    await maybeSendConciseTelegramReminder({
      env,
      fetchFn,
      dryRun,
      message: `[SiteReady GSC] Ownership pending across ${domainResults.map((d) => d.domain).join(", ")} (cred=${resolvedCreds.source}). Provide CLOUDFLARE_API_TOKEN + zone IDs or grant GSC site owner.`,
    });
  }

  const overallStatus = anyBlockedImpure
    ? "BLOCKED_IMPURE_SITEMAP"
    : allInsufficientPerms
      ? "INSUFFICIENT_GSC_PERMISSIONS"
      : "COMPLETED_OK";

  const report = {
    ok: !anyBlockedImpure,
    dryRun: false,
    degraded: allInsufficientPerms,
    status: overallStatus,
    nowIso,
    prodBaseUrl,
    credentialSource: resolvedCreds.source,
    domains: domainResults,
    indexNowSubmissions,
    logs,
    telemetryPersistence,
  };

  if (options.outPath) {
    const resolvedOut = path.resolve(String(options.outPath));
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.writeFileSync(resolvedOut, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  return report;
}

function parseCliArgs(argv) {
  let dryRun = false;
  let outPath = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--out" && argv[i + 1]) {
      outPath = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--out=")) {
      outPath = arg.slice("--out=".length);
    }
  }
  return { dryRun, outPath };
}

async function main() {
  const { dryRun, outPath } = parseCliArgs(process.argv.slice(2));
  const report = await runAutoGscVerifyAndSubmit({ dryRun, outPath });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.ok && !dryRun) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error("[auto-gsc-verify-and-submit] fatal:", sanitizeLogText(err?.message || err));
    process.exit(1);
  });
}
