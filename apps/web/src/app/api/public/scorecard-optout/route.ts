import {
  type DppCloudflareEnv,
  hmacSha256Hex,
  resolveDppEnv,
  timingSafeHexEqual,
} from "@/lib/dpp/runtime";
import { resolveUnsubscribeSecret } from "@/lib/gtm/autonomy-controller";
import { normalizeDomainSlug } from "@/lib/site-config";

export const dynamic = "force-dynamic";

type OptOutVerificationMethod = "HMAC_LINK" | "ROBOTS_TXT" | "ADMIN";

const ROBOTS_FETCH_TIMEOUT_MS = 4_000;
const ROBOTS_MAX_BYTES = 64 * 1024;

const BLOCKED_INTERNAL_SUFFIXES = [
  ".localhost",
  ".local",
  ".internal",
  ".home.arpa",
  ".intranet",
  ".corp",
  ".lan",
  ".invalid",
  ".test",
  ".onion",
] as const;

function buildSafeHarborHeaders(contentType: string): Headers {
  const headers = new Headers({
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "X-Robots-Tag": "noindex, nofollow",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'self'; base-uri 'none'",
  });
  headers.delete("set-cookie");
  return headers;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

/**
 * Normalizes a lead/storefront domain and strictly rejects IP literals, localhost,
 * single-label hosts, private/internal suffixes, and non-DNS characters (SSRF defense).
 */
function normalizeLeadDomain(rawInput: unknown): string | null {
  if (typeof rawInput !== "string") return null;
  const trimmed = rawInput.trim();
  if (!trimmed || trimmed.includes("[") || trimmed.includes("]")) {
    return null;
  }

  // Reject raw IPv6 literals or userinfo URLs before stripping ports
  if (/^https?:\/\/[^/]*@/i.test(trimmed)) {
    return null;
  }
  const withoutScheme = trimmed.replace(/^https?:\/\//i, "").replace(/\/.*$/, "");
  if ((withoutScheme.match(/:/g)?.length ?? 0) > 1) {
    return null;
  }

  const withoutTrailingDot = trimmed.replace(/\.+$/, "");
  const normalized = normalizeDomainSlug(withoutTrailingDot);
  if (!normalized) return null;

  if (normalized === "localhost") return null;
  for (const suffix of BLOCKED_INTERNAL_SUFFIXES) {
    if (normalized.endsWith(suffix)) return null;
  }

  // Reject IPv4 literals or all-numeric dot sequences
  if (/^\d+(?:\.\d+)+$/.test(normalized)) {
    return null;
  }

  const labels = normalized.split(".");
  if (labels.length < 2) return null;
  const tld = labels[labels.length - 1] ?? "";
  if (!/^(?:[a-z]{2,63}|xn--[a-z0-9-]{2,59})$/.test(tld)) {
    return null;
  }

  return normalized;
}

function extractBearerToken(req: Request): {
  hasAuthHeader: boolean;
  bearerToken: string | null;
} {
  const rawAuth = req.headers.get("authorization");
  if (!rawAuth || rawAuth.trim().length === 0) {
    return { hasAuthHeader: false, bearerToken: null };
  }
  const trimmed = rawAuth.trim();
  if (!/^bearer\s+/i.test(trimmed)) {
    return { hasAuthHeader: true, bearerToken: null };
  }
  const token = trimmed.replace(/^bearer\s+/i, "").trim();
  return { hasAuthHeader: true, bearerToken: token.length > 0 ? token : null };
}

async function verifyAdminBearerToken(
  candidateToken: string,
  env: DppCloudflareEnv
): Promise<boolean> {
  const configuredAdminToken = env.GTM_ADMIN_TOKEN?.trim() ?? "";
  if (!configuredAdminToken || !candidateToken) {
    return false;
  }
  const compareKey = "siteready-scorecard-optout-admin-compare:v1";
  const [candidateHmac, expectedHmac] = await Promise.all([
    hmacSha256Hex(compareKey, candidateToken),
    hmacSha256Hex(compareKey, configuredAdminToken),
  ]);
  return timingSafeHexEqual(candidateHmac, expectedHmac);
}

async function verifyOptOutHmacToken(params: {
  domain: string;
  email?: string;
  providedToken: string;
  env: DppCloudflareEnv;
}): Promise<boolean> {
  const cleaned = params.providedToken.trim().toLowerCase();
  if (!/^[0-9a-f]{64}$/.test(cleaned)) {
    return false;
  }

  const secret = resolveUnsubscribeSecret(params.env);
  const messages = [
    `gtm-scorecard-optout:v1:${params.domain}`,
    `gtm-unsub:v1:${params.domain}`,
    `gtm-unsub:v1:${params.domain}:`,
  ];
  const normalizedEmail = (params.email ?? "").trim().toLowerCase();
  if (normalizedEmail.length > 0) {
    messages.push(`gtm-unsub:v1:${params.domain}:${normalizedEmail}`);
  }

  const expectedDigests = await Promise.all(
    messages.map((msg) => hmacSha256Hex(secret, msg))
  );

  let matched = false;
  for (const digest of expectedDigests) {
    if (timingSafeHexEqual(cleaned, digest)) {
      matched = true;
    }
  }
  return matched;
}

/**
 * Checks `/robots.txt` body text for an explicit SiteReady opt-out directive:
 * 1. Case-insensitive `SiteReady-OptOut` (e.g. `SiteReady-OptOut: true` or `SiteReady-OptOut: <domain>`),
 *    ignoring explicit negative values (`false`, `0`, `no`, `off`).
 * 2. `User-agent: SiteReady` (or `SiteReadyAI` / `SiteReadyBot`) group containing `Disallow: /`.
 */
function hasRobotsTxtSiteReadyOptOut(robotsText: string): boolean {
  const lines = robotsText.split(/\r?\n/);

  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;
    const directiveMatch = /^(?:#\s*)?siteready-optout(?:\s*:\s*(.*?))?\s*$/i.exec(
      trimmed
    );
    if (directiveMatch) {
      const rawVal = (directiveMatch[1] ?? "")
        .replace(/#.*$/, "")
        .trim()
        .toLowerCase();
      if (
        rawVal !== "false" &&
        rawVal !== "0" &&
        rawVal !== "no" &&
        rawVal !== "off"
      ) {
        return true;
      }
    }
  }

  let inSiteReadyAgentGroup = false;
  let sawRuleInCurrentGroup = false;

  for (const rawLine of lines) {
    const stripped = rawLine.replace(/#.*$/, "").trim();
    if (!stripped) {
      continue;
    }

    const colonIdx = stripped.indexOf(":");
    if (colonIdx === -1) continue;

    const field = stripped.slice(0, colonIdx).trim().toLowerCase();
    const value = stripped.slice(colonIdx + 1).trim();

    if (field === "user-agent") {
      if (sawRuleInCurrentGroup) {
        inSiteReadyAgentGroup = false;
        sawRuleInCurrentGroup = false;
      }
      if (/^siteready(?:ai|bot|-audit)?$/i.test(value)) {
        inSiteReadyAgentGroup = true;
      }
      continue;
    }

    sawRuleInCurrentGroup = true;
    if (inSiteReadyAgentGroup && field === "disallow" && value === "/") {
      return true;
    }
  }

  return false;
}

async function readBoundedText(
  response: Response,
  maxBytes: number
): Promise<string> {
  if (!response.body) {
    const full = await response.text();
    return full.slice(0, maxBytes);
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (totalBytes < maxBytes) {
      const { done, value } = await reader.read();
      if (done || !value) break;
      const chunk =
        value instanceof Uint8Array ? value : new Uint8Array(value);
      const remaining = maxBytes - totalBytes;
      if (chunk.byteLength > remaining) {
        chunks.push(chunk.subarray(0, remaining));
        totalBytes += remaining;
        await reader.cancel().catch(() => undefined);
        break;
      }
      chunks.push(chunk);
      totalBytes += chunk.byteLength;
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
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

async function verifyRobotsTxtOptOut(domain: string): Promise<{
  verified: boolean;
  reason?: string;
}> {
  const robotsUrl = `https://${domain}/robots.txt`;
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(robotsUrl);
  } catch {
    return { verified: false, reason: "Invalid domain URL for /robots.txt verification." };
  }

  if (
    parsedUrl.protocol !== "https:" ||
    parsedUrl.hostname !== domain ||
    parsedUrl.port !== "" ||
    parsedUrl.pathname !== "/robots.txt"
  ) {
    return { verified: false, reason: "Blocked non-standard /robots.txt target URL." };
  }

  const fetchFn =
    (globalThis as { __SCORECARD_OPTOUT_FETCH__?: typeof fetch })
      .__SCORECARD_OPTOUT_FETCH__ ?? globalThis.fetch;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), ROBOTS_FETCH_TIMEOUT_MS);

  try {
    const response = await fetchFn(parsedUrl.toString(), {
      method: "GET",
      redirect: "manual",
      signal: controller.signal,
      headers: {
        Accept: "text/plain, */*;q=0.1",
        "User-Agent":
          "SiteReadyOptOutVerifier/1.0 (+https://siteready.agiscorecard.com)",
      },
    });

    if (response.status >= 300 && response.status < 400) {
      return {
        verified: false,
        reason: `Redirects are not followed during /robots.txt verification (HTTP ${response.status}). Serve /robots.txt directly on https://${domain}/robots.txt.`,
      };
    }

    if (!response.ok) {
      return {
        verified: false,
        reason: `Unable to read https://${domain}/robots.txt (HTTP ${response.status}). Add "SiteReady-OptOut: true" to /robots.txt and retry.`,
      };
    }

    const bodyText = await readBoundedText(response, ROBOTS_MAX_BYTES);
    if (!hasRobotsTxtSiteReadyOptOut(bodyText)) {
      return {
        verified: false,
        reason: `No "SiteReady-OptOut: true" directive (or "User-agent: SiteReady" with "Disallow: /") found in https://${domain}/robots.txt.`,
      };
    }

    return { verified: true };
  } catch (err) {
    const message =
      err instanceof Error && err.name === "AbortError"
        ? `Timed out fetching https://${domain}/robots.txt (${ROBOTS_FETCH_TIMEOUT_MS}ms limit).`
        : `Network error fetching https://${domain}/robots.txt.`;
    return { verified: false, reason: message };
  } finally {
    clearTimeout(timer);
  }
}

function renderSelfServeInstructionsHtml(domain: string): string {
  const safeDomain = escapeHtml(domain);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Self-Serve Scorecard Opt-Out — ${safeDomain}</title>
  <style>
    :root { color-scheme: light; }
    body {
      margin: 0;
      padding: 2rem 1rem;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #f8fafc;
      color: #0f172a;
      line-height: 1.55;
    }
    main {
      max-width: 40rem;
      margin: 1.5rem auto;
      padding: 2rem;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 0.75rem;
    }
    h1 {
      margin: 0 0 0.75rem;
      font-size: 1.5rem;
      color: #0f172a;
    }
    p {
      margin: 0 0 0.85rem;
      color: #1e293b;
    }
    pre {
      margin: 0.75rem 0 1.25rem;
      padding: 0.875rem 1rem;
      background: #0f172a;
      color: #f8fafc;
      border-radius: 0.5rem;
      overflow-x: auto;
      font-size: 0.9rem;
    }
    button {
      display: inline-block;
      padding: 0.75rem 1.25rem;
      font-size: 0.95rem;
      font-weight: 600;
      color: #ffffff;
      background: #0f172a;
      border: 2px solid #0f172a;
      border-radius: 0.5rem;
      cursor: pointer;
    }
    button:focus-visible {
      outline: 3px solid #2563eb;
      outline-offset: 2px;
    }
    .note {
      margin-top: 1.25rem;
      padding-top: 0.85rem;
      border-top: 1px solid #e2e8f0;
      font-size: 0.85rem;
      color: #475569;
    }
  </style>
</head>
<body>
  <main role="main">
    <h1>Self-Serve Scorecard Unlist for ${safeDomain}</h1>
    <p>Store owners can permanently unlist <strong>${safeDomain}</strong> from SiteReady AI public EU compliance scorecards, sitemaps, and outreach queues with zero support ticket required.</p>
    <p><strong>Step 1:</strong> Add either of the following directives to <code>https://${safeDomain}/robots.txt</code>:</p>
    <pre>SiteReady-OptOut: true</pre>
    <p>or standard robots exclusion syntax:</p>
    <pre>User-agent: SiteReady
Disallow: /</pre>
    <p><strong>Step 2:</strong> Click below to verify <code>https://${safeDomain}/robots.txt</code> and unlist immediately:</p>
    <form method="POST" action="/api/public/scorecard-optout">
      <input type="hidden" name="domain" value="${safeDomain}" />
      <input type="hidden" name="method" value="robots_txt" />
      <button type="submit">Verify /robots.txt &amp; Unlist ${safeDomain} Now</button>
    </form>
    <p class="note">Zero cookies, zero analytics scripts, and zero background requests are executed when viewing this page.</p>
  </main>
</body>
</html>`;
}

function renderConfirmationHtml(
  domain: string,
  verificationMethod: OptOutVerificationMethod
): string {
  const safeDomain = escapeHtml(domain);
  const safeMethod = escapeHtml(verificationMethod);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>Domain Unlisted — ${safeDomain}</title>
  <style>
    :root { color-scheme: light; }
    body {
      margin: 0;
      padding: 2rem 1rem;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #f8fafc;
      color: #0f172a;
      line-height: 1.55;
    }
    main {
      max-width: 36rem;
      margin: 2rem auto;
      padding: 2rem;
      background: #ffffff;
      border: 1px solid #cbd5e1;
      border-radius: 0.75rem;
    }
    h1 {
      margin: 0 0 0.75rem;
      font-size: 1.5rem;
      color: #0f172a;
    }
    p {
      margin: 0 0 0.75rem;
      color: #1e293b;
    }
    .meta {
      margin-top: 1rem;
      padding-top: 0.75rem;
      border-top: 1px solid #e2e8f0;
      font-size: 0.85rem;
      color: #475569;
    }
  </style>
</head>
<body>
  <main role="main">
    <h1>${safeDomain} Has Been Permanently Unlisted</h1>
    <p><strong>${safeDomain}</strong> is now recorded in our public opt-out and outreach suppression registries. Any queued messages have been cancelled and the public scorecard is marked <code>noindex</code>.</p>
    <p class="meta">Verification method: <code>${safeMethod}</code> · Zero cookies or tracking scripts set.</p>
  </main>
</body>
</html>`;
}

interface ExtractedOptOutParams {
  domain: string;
  token: string;
  hasExplicitTokenParam: boolean;
  email: string;
  methodParam: string;
  verifyRobots: boolean;
  isJsonBody: boolean;
  isFormBody: boolean;
}

async function extractOptOutParams(
  req: Request,
  httpMethod: "GET" | "POST"
): Promise<ExtractedOptOutParams> {
  const url = new URL(req.url);
  let domain = (url.searchParams.get("domain") ?? "").trim();
  const queryHasToken =
    url.searchParams.has("token") || url.searchParams.has("sig");
  let token = (
    url.searchParams.get("token") ??
    url.searchParams.get("sig") ??
    ""
  ).trim();
  let hasExplicitTokenParam = queryHasToken;
  let email = (url.searchParams.get("email") ?? "").trim();
  let methodParam = (url.searchParams.get("method") ?? "").trim().toLowerCase();
  const verifyRobotsRaw = (url.searchParams.get("verify_robots") ?? "")
    .trim()
    .toLowerCase();
  let verifyRobots = verifyRobotsRaw === "1" || verifyRobotsRaw === "true";

  const contentType = (req.headers.get("content-type") ?? "").toLowerCase();
  let isJsonBody = contentType.includes("application/json");
  const isFormBody = contentType.includes("application/x-www-form-urlencoded");

  if (httpMethod === "POST") {
    try {
      const rawBody = await req.text();
      if (rawBody.trim().length > 0) {
        if (isJsonBody || rawBody.trim().startsWith("{")) {
          isJsonBody = true;
          const parsed = JSON.parse(rawBody) as Record<string, unknown>;
          if (!domain && typeof parsed.domain === "string") {
            domain = parsed.domain.trim();
          }
          if ("token" in parsed || "sig" in parsed) {
            hasExplicitTokenParam = true;
          }
          if (!token && typeof parsed.token === "string") {
            token = parsed.token.trim();
          }
          if (!token && typeof parsed.sig === "string") {
            token = parsed.sig.trim();
          }
          if (!email && typeof parsed.email === "string") {
            email = parsed.email.trim();
          }
          if (!methodParam && typeof parsed.method === "string") {
            methodParam = parsed.method.trim().toLowerCase();
          }
          if (
            parsed.verify_robots === 1 ||
            parsed.verify_robots === "1" ||
            parsed.verify_robots === true
          ) {
            verifyRobots = true;
          }
        } else {
          const form = new URLSearchParams(rawBody);
          if (!domain) domain = (form.get("domain") ?? "").trim();
          if (form.has("token") || form.has("sig")) {
            hasExplicitTokenParam = true;
          }
          if (!token) {
            token = (form.get("token") ?? form.get("sig") ?? "").trim();
          }
          if (!email) email = (form.get("email") ?? "").trim();
          if (!methodParam) {
            methodParam = (form.get("method") ?? "").trim().toLowerCase();
          }
          const formVerify = (form.get("verify_robots") ?? "")
            .trim()
            .toLowerCase();
          if (formVerify === "1" || formVerify === "true") {
            verifyRobots = true;
          }
        }
      }
    } catch {
      // Malformed body falls through to parameter validation below
    }
  }

  return {
    domain,
    token,
    hasExplicitTokenParam,
    email,
    methodParam,
    verifyRobots,
    isJsonBody,
    isFormBody,
  };
}

function shouldReturnJsonSuccess(params: {
  req: Request;
  httpMethod: "GET" | "POST";
  isJsonBody: boolean;
  isFormBody: boolean;
  verificationMethod: OptOutVerificationMethod;
}): boolean {
  const accept = (params.req.headers.get("accept") ?? "").toLowerCase();
  if (accept.includes("application/json") && !accept.includes("text/html")) {
    return true;
  }
  if (params.verificationMethod === "ADMIN") {
    return true;
  }
  if (params.httpMethod === "POST") {
    if (params.isFormBody && !accept.includes("application/json")) {
      return false;
    }
    if (params.isJsonBody || !params.isFormBody) {
      return true;
    }
  }
  return false;
}

function jsonErrorResponse(status: number, error: string): Response {
  return new Response(JSON.stringify({ ok: false, error }), {
    status,
    headers: buildSafeHarborHeaders("application/json; charset=utf-8"),
  });
}

async function persistVerifiedOptOut(
  env: DppCloudflareEnv,
  domain: string,
  verificationMethod: OptOutVerificationMethod,
  nowIso: string
): Promise<{ cancelledQueuedCount: number }> {
  await env.DB_EU.prepare(
    "INSERT OR REPLACE INTO gtm_public_optouts (domain, verification_method, created_at) VALUES (?, ?, ?)"
  )
    .bind(domain, verificationMethod, nowIso)
    .run();

  await env.DB_EU.prepare(
    "INSERT OR REPLACE INTO gtm_suppressions (email_or_domain, reason, created_at) VALUES (?, 'UNSUBSCRIBE', ?)"
  )
    .bind(domain, nowIso)
    .run();

  const queueRes = await env.DB_EU.prepare(
    "UPDATE gtm_send_queue SET status = 'SKIPPED_UNSUB' WHERE domain = ? AND status = 'QUEUED'"
  )
    .bind(domain)
    .run();

  await env.DB_EU.prepare(
    "UPDATE gtm_leads SET outreach_channel = 'BLOCKED', updated_at = ? WHERE domain = ?"
  )
    .bind(nowIso, domain)
    .run();

  return {
    cancelledQueuedCount: Number(queueRes.meta?.changes ?? 0),
  };
}

async function handleScorecardOptOut(
  req: Request,
  httpMethod: "GET" | "POST"
): Promise<Response> {
  const env = await resolveDppEnv();
  const extracted = await extractOptOutParams(req, httpMethod);

  if (!extracted.domain) {
    return jsonErrorResponse(400, "Missing required domain parameter.");
  }

  const normalizedDomain = normalizeLeadDomain(extracted.domain);
  if (!normalizedDomain) {
    return jsonErrorResponse(
      400,
      "Invalid or non-public domain parameter. IP literals, localhost, and private hosts are rejected."
    );
  }

  let verificationMethod: OptOutVerificationMethod | null = null;

  // 1. ADMIN Bearer token check
  const { hasAuthHeader, bearerToken } = extractBearerToken(req);
  if (hasAuthHeader) {
    if (!bearerToken || !(await verifyAdminBearerToken(bearerToken, env))) {
      return jsonErrorResponse(403, "Invalid or unauthorized admin bearer token.");
    }
    verificationMethod = "ADMIN";
  }

  // 2. HMAC_LINK check when token/sig is provided (and not explicitly requesting robots_txt)
  if (
    !verificationMethod &&
    extracted.methodParam !== "robots_txt" &&
    (extracted.token.length > 0 || extracted.hasExplicitTokenParam)
  ) {
    if (!extracted.token) {
      return jsonErrorResponse(403, "Missing opt-out verification token.");
    }
    const validHmac = await verifyOptOutHmacToken({
      domain: normalizedDomain,
      email: extracted.email,
      providedToken: extracted.token,
      env,
    });
    if (!validHmac) {
      return jsonErrorResponse(
        403,
        "Invalid or expired scorecard opt-out verification token."
      );
    }
    verificationMethod = "HMAC_LINK";
  }

  // 3. Browser GET without token/sig and without verify_robots=1 -> zero-network self-serve HTML page
  if (!verificationMethod && httpMethod === "GET" && !extracted.verifyRobots) {
    const accept = (req.headers.get("accept") ?? "").toLowerCase();
    if (accept.includes("application/json") && !accept.includes("text/html")) {
      return jsonErrorResponse(
        403,
        "Missing opt-out verification token or verify_robots=1 parameter."
      );
    }
    return new Response(renderSelfServeInstructionsHtml(normalizedDomain), {
      status: 200,
      headers: buildSafeHarborHeaders("text/html; charset=utf-8"),
    });
  }

  // 4. ROBOTS_TXT verification (POST with method="robots_txt" or omitted token, OR GET with ?verify_robots=1)
  if (!verificationMethod) {
    if (
      extracted.methodParam &&
      extracted.methodParam !== "robots_txt" &&
      extracted.methodParam !== "robots"
    ) {
      return jsonErrorResponse(
        403,
        `Missing valid token for verification method "${extracted.methodParam}".`
      );
    }

    const robotsCheck = await verifyRobotsTxtOptOut(normalizedDomain);
    if (!robotsCheck.verified) {
      return jsonErrorResponse(
        403,
        robotsCheck.reason ??
          `SiteReady-OptOut directive not found in https://${normalizedDomain}/robots.txt.`
      );
    }
    verificationMethod = "ROBOTS_TXT";
  }

  const nowIso = new Date().toISOString();
  const persisted = await persistVerifiedOptOut(
    env,
    normalizedDomain,
    verificationMethod,
    nowIso
  );

  if (
    shouldReturnJsonSuccess({
      req,
      httpMethod,
      isJsonBody: extracted.isJsonBody,
      isFormBody: extracted.isFormBody,
      verificationMethod,
    })
  ) {
    return new Response(
      JSON.stringify({
        ok: true,
        opted_out: true,
        domain: normalizedDomain,
        verification_method: verificationMethod,
        suppressed: true,
        cancelled_queued_count: persisted.cancelledQueuedCount,
        recorded_at: nowIso,
      }),
      {
        status: 200,
        headers: buildSafeHarborHeaders("application/json; charset=utf-8"),
      }
    );
  }

  return new Response(
    renderConfirmationHtml(normalizedDomain, verificationMethod),
    {
      status: 200,
      headers: buildSafeHarborHeaders("text/html; charset=utf-8"),
    }
  );
}

export async function GET(req: Request): Promise<Response> {
  return handleScorecardOptOut(req, "GET");
}

export async function POST(req: Request): Promise<Response> {
  return handleScorecardOptOut(req, "POST");
}
