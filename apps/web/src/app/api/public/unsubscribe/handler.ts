import { type DppCloudflareEnv, resolveDppEnv } from "@/lib/dpp/runtime";
import {
  addSuppressionAndCancelQueued,
  normalizeEmailAddress,
  verifyUnsubscribeToken,
} from "@/lib/gtm/autonomy-controller";
import { normalizeDomainSlug } from "@/lib/site-config";

function buildCookieFreeHeaders(contentType: string): Headers {
  const headers = new Headers({
    "Content-Type": contentType,
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    "Referrer-Policy": "no-referrer",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; form-action 'none'",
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

function prefersJsonResponse(req: Request, method: "GET" | "POST"): boolean {
  if (method === "POST") return true;
  const accept = (req.headers.get("accept") ?? "").toLowerCase();
  if (
    accept.includes("application/json") &&
    !accept.includes("text/html")
  ) {
    return true;
  }
  return false;
}

function renderUnsubscribeHtmlPage(params: {
  title: string;
  heading: string;
  message: string;
  detail?: string;
}): string {
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${escapeHtml(params.title)}</title>
  <style>
    :root { color-scheme: light; }
    body {
      margin: 0;
      padding: 2rem 1rem;
      font-family: system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
      background: #f8fafc;
      color: #0f172a;
      line-height: 1.5;
    }
    main {
      max-width: 34rem;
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
    .detail {
      font-size: 0.875rem;
      color: #334155;
      margin-top: 1rem;
      padding-top: 0.75rem;
      border-top: 1px solid #e2e8f0;
    }
  </style>
</head>
<body>
  <main role="main">
    <h1>${escapeHtml(params.heading)}</h1>
    <p>${escapeHtml(params.message)}</p>
    ${params.detail ? `<p class="detail">${escapeHtml(params.detail)}</p>` : ""}
  </main>
</body>
</html>`;
}

function respondError(
  req: Request,
  method: "GET" | "POST",
  status: number,
  error: string
): Response {
  if (prefersJsonResponse(req, method)) {
    return new Response(JSON.stringify({ ok: false, error }), {
      status,
      headers: buildCookieFreeHeaders("application/json; charset=utf-8"),
    });
  }

  return new Response(
    renderUnsubscribeHtmlPage({
      title: "Unsubscribe Verification Error — SiteReady AI",
      heading: "Unable to Verify Unsubscribe Link",
      message: error,
      detail:
        "No cookies or tracking identifiers were set on your browser.",
    }),
    {
      status,
      headers: buildCookieFreeHeaders("text/html; charset=utf-8"),
    }
  );
}

interface ExtractedUnsubscribeParams {
  domain: string;
  email: string;
  sig: string;
  oneClick: boolean;
}

async function extractUnsubscribeParams(
  req: Request,
  method: "GET" | "POST"
): Promise<ExtractedUnsubscribeParams> {
  const url = new URL(req.url);
  let domain = (url.searchParams.get("domain") ?? "").trim();
  let email = (url.searchParams.get("email") ?? "").trim();
  let sig = (url.searchParams.get("sig") ?? "").trim();
  let oneClick =
    (req.headers.get("list-unsubscribe-post") ?? "")
      .toLowerCase()
      .includes("list-unsubscribe=one-click");

  if (method === "POST") {
    const contentType = (req.headers.get("content-type") ?? "").toLowerCase();
    try {
      const rawText = await req.text();
      if (rawText.trim().length > 0) {
        if (contentType.includes("application/json")) {
          const parsed = JSON.parse(rawText) as Record<string, unknown>;
          if (!domain && typeof parsed.domain === "string") {
            domain = parsed.domain.trim();
          }
          if (!email && typeof parsed.email === "string") {
            email = parsed.email.trim();
          }
          if (!sig && typeof parsed.sig === "string") {
            sig = parsed.sig.trim();
          }
          if (
            typeof parsed["List-Unsubscribe"] === "string" &&
            parsed["List-Unsubscribe"].toLowerCase() === "one-click"
          ) {
            oneClick = true;
          }
        } else {
          const formParams = new URLSearchParams(rawText);
          if (!domain) {
            domain = (formParams.get("domain") ?? "").trim();
          }
          if (!email) {
            email = (formParams.get("email") ?? "").trim();
          }
          if (!sig) {
            sig = (formParams.get("sig") ?? "").trim();
          }
          if (
            (formParams.get("List-Unsubscribe") ?? "").toLowerCase() ===
            "one-click"
          ) {
            oneClick = true;
          }
        }
      }
    } catch {
      // Ignore malformed optional POST body if signed query parameters are present
    }
  }

  return { domain, email, sig, oneClick };
}

async function processUnsubscribeRequest(
  req: Request,
  method: "GET" | "POST",
  overrideEnv?: Partial<DppCloudflareEnv>
): Promise<Response> {
  const env = await resolveDppEnv(overrideEnv);
  const { domain, email, sig, oneClick } = await extractUnsubscribeParams(
    req,
    method
  );

  if (!domain || !sig) {
    return respondError(
      req,
      method,
      400,
      "Missing required unsubscribe parameters (domain and sig)."
    );
  }

  const normalizedDomain = normalizeDomainSlug(domain);
  if (!normalizedDomain) {
    return respondError(req, method, 400, "Malformed domain parameter.");
  }

  const normalizedEmail = email
    ? normalizeEmailAddress(email) ?? email.toLowerCase()
    : "";

  const signatureValid = await verifyUnsubscribeToken({
    domain: normalizedDomain,
    email: normalizedEmail,
    sig,
    env,
  });

  if (!signatureValid) {
    return respondError(
      req,
      method,
      403,
      "Invalid or tampered unsubscribe signature."
    );
  }

  const suppressionResult = await addSuppressionAndCancelQueued(env.DB_EU, {
    domain: normalizedDomain,
    email: normalizedEmail || null,
    reason: "UNSUBSCRIBE",
  });

  if (prefersJsonResponse(req, method)) {
    return new Response(
      JSON.stringify({
        ok: true,
        unsubscribed: true,
        rfc8058OneClick: oneClick,
        domain: normalizedDomain,
        email: normalizedEmail || null,
        suppressedKeys: suppressionResult.suppressedKeys,
        cancelledQueuedCount: suppressionResult.cancelledCount,
      }),
      {
        status: 200,
        headers: buildCookieFreeHeaders("application/json; charset=utf-8"),
      }
    );
  }

  const targetLabel = normalizedEmail
    ? `${normalizedEmail} (${normalizedDomain})`
    : normalizedDomain;

  return new Response(
    renderUnsubscribeHtmlPage({
      title: "Unsubscribed — SiteReady AI",
      heading: "You Have Been Unsubscribed",
      message: `${targetLabel} has been permanently added to our suppression list. All pending scheduled outreach messages have been cancelled immediately.`,
      detail:
        "RFC 8058 compliant confirmation. Zero cookies or analytics scripts are loaded on this page.",
    }),
    {
      status: 200,
      headers: buildCookieFreeHeaders("text/html; charset=utf-8"),
    }
  );
}

export async function handleUnsubscribeGet(
  req: Request,
  overrideEnv?: Partial<DppCloudflareEnv>
): Promise<Response> {
  return processUnsubscribeRequest(req, "GET", overrideEnv);
}

export async function handleUnsubscribePost(
  req: Request,
  overrideEnv?: Partial<DppCloudflareEnv>
): Promise<Response> {
  return processUnsubscribeRequest(req, "POST", overrideEnv);
}
