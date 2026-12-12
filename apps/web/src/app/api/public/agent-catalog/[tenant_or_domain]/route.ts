import { resolveDppEnv } from "@/lib/dpp/runtime";
import {
  BYOC_LIABILITY_BOUNDARY_DISCLOSURE,
  WCAG_COVERAGE_AND_LEGAL_DISCLAIMER,
  checkMcpNegativeIcpInput,
} from "@/lib/seo/mcp-html-landing";
import {
  buildAgenticCatalogJsonLdGraph,
  compileTenantOrDomainAgentCatalog,
} from "@/lib/seo/agentic-catalog-compiler";
import { DEFAULT_SITE_ORIGIN } from "@/lib/site-config";

const FEED_CACHE_CONTROL = "public, s-maxage=900, stale-while-revalidate=3600";

const BASE_CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept",
};

function wantsJsonLdResponse(req: Request): boolean {
  const url = new URL(req.url);
  const formatParam = (url.searchParams.get("format") ?? "").trim().toLowerCase();
  if (formatParam === "jsonld" || formatParam === "ld+json" || formatParam === "json-ld") {
    return true;
  }
  if (formatParam === "json") {
    return false;
  }
  const accept = (req.headers.get("accept") ?? "").toLowerCase();
  return accept.includes("application/ld+json");
}

function jsonResponse(
  payload: unknown,
  status: number,
  extraHeaders: Record<string, string> = {}
): Response {
  return new Response(JSON.stringify(payload, null, 2), {
    status,
    headers: {
      ...BASE_CORS_HEADERS,
      "Content-Type": "application/json; charset=utf-8",
      ...extraHeaders,
    },
  });
}

export async function OPTIONS(): Promise<Response> {
  return new Response(null, {
    status: 204,
    headers: {
      ...BASE_CORS_HEADERS,
      "Cache-Control": FEED_CACHE_CONTROL,
    },
  });
}

/**
 * GET /api/public/agent-catalog/[tenant_or_domain]
 *
 * Read-only Agentic Product Discovery Feed (UCP / MCP & Schema.org JSON-LD `@graph`).
 * - HTTP 403 (`code: "NEGATIVE_ICP_EXCLUDED"`) for Tier-1/listed enterprise giants
 * - HTTP 404 for domains in `gtm_public_optouts` or unknown tenants/domains
 * - HTTP 200 (`application/json; charset=utf-8` or `application/ld+json; charset=utf-8`)
 *   with zero `Set-Cookie` headers, `Access-Control-Allow-Origin: *`, and edge SWR caching.
 */
export async function GET(
  req: Request,
  context: { params: Promise<{ tenant_or_domain: string }> }
): Promise<Response> {
  const { tenant_or_domain: rawParam } = await context.params;

  // Immediate synchronous Negative ICP check before resolving D1 bindings
  const preIcp = checkMcpNegativeIcpInput(rawParam);
  if (preIcp.excluded) {
    return jsonResponse(
      {
        ok: false,
        code: "NEGATIVE_ICP_EXCLUDED",
        error: preIcp.reason,
        metadata: {
          wcag_automated_coverage_disclaimer: WCAG_COVERAGE_AND_LEGAL_DISCLAIMER,
          byoc_liability_boundary: BYOC_LIABILITY_BOUNDARY_DISCLOSURE,
        },
      },
      403,
      { "Cache-Control": "no-store" }
    );
  }

  const env = await resolveDppEnv();
  const appOrigin = (env.APP_URL?.trim() || DEFAULT_SITE_ORIGIN).replace(/\/+$/, "");

  const outcome = await compileTenantOrDomainAgentCatalog(env.DB_EU, rawParam ?? "", {
    origin: appOrigin,
  });

  if (outcome.status === "NEGATIVE_ICP_EXCLUDED") {
    return jsonResponse(
      {
        ok: false,
        code: "NEGATIVE_ICP_EXCLUDED",
        error: outcome.reason,
        metadata: {
          wcag_automated_coverage_disclaimer: WCAG_COVERAGE_AND_LEGAL_DISCLAIMER,
          byoc_liability_boundary: BYOC_LIABILITY_BOUNDARY_DISCLOSURE,
        },
      },
      403,
      { "Cache-Control": "no-store" }
    );
  }

  if (
    outcome.status === "OPTED_OUT" ||
    outcome.status === "NOT_FOUND" ||
    outcome.status === "INVALID_TARGET"
  ) {
    const code =
      outcome.status === "OPTED_OUT"
        ? "DOMAIN_OPTED_OUT"
        : "TENANT_OR_DOMAIN_NOT_FOUND";
    return jsonResponse(
      {
        ok: false,
        code,
        error: outcome.reason,
        metadata: {
          wcag_automated_coverage_disclaimer: WCAG_COVERAGE_AND_LEGAL_DISCLAIMER,
          byoc_liability_boundary: BYOC_LIABILITY_BOUNDARY_DISCLOSURE,
        },
      },
      404,
      {
        "Cache-Control": "no-store",
        "X-Robots-Tag": "noindex",
      }
    );
  }

  if (wantsJsonLdResponse(req)) {
    const graph = buildAgenticCatalogJsonLdGraph(outcome.feed);
    return new Response(JSON.stringify(graph, null, 2), {
      status: 200,
      headers: {
        ...BASE_CORS_HEADERS,
        "Content-Type": "application/ld+json; charset=utf-8",
        "Cache-Control": FEED_CACHE_CONTROL,
      },
    });
  }

  return jsonResponse(outcome.feed, 200, {
    "Cache-Control": FEED_CACHE_CONTROL,
  });
}
