import { NextResponse } from "next/server";
import {
  AuditUrlInputSchema,
  UrlGuardError,
  WCAG_AUTOMATED_DISCLAIMER,
  runSiteAudit,
} from "@siteready/core-audit";
import { createTruncatedPreview } from "@/lib/preview";
import {
  SEARCH_VERIFIED_EU_ENERGY_SKUS_TOOL,
  searchVerifiedEuEnergySkus,
} from "@/lib/dpp/search-eu-energy-skus";
import { resolveDppEnv } from "@/lib/dpp/runtime";
import { PRICING_PLANS } from "@/lib/pricing";
import { recordHumanGeoReferralHit } from "@/lib/seo/ai-referrer-tracker";
import {
  COMMERCIAL_MCP_TOOL_DEFINITIONS,
  generateGermanBfsgAccessibilityStatement,
  renderMcpHumanAndCrawlerHub,
  shouldServeMcpHtmlLanding,
  verifyEuBatteryGs1Dpp,
} from "@/lib/seo/mcp-html-landing";
import {
  QUERY_AGENTIC_HARDWARE_CATALOG_TOOL,
  executeQueryAgenticHardwareCatalogMcpTool,
} from "@/lib/seo/agentic-catalog-compiler";
import { getSiteOrigin, SUPPORT_EMAIL } from "@/lib/site-config";
import {
  DEFAULT_TELEMETRY_ENDPOINT,
  MCP_MEASUREMENT_STARTED_ON,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  buildBoundedMcpEvent,
  emitBoundedMcpTelemetry,
  type McpObservedOutcome,
  type McpObservedTool,
} from "@/lib/mcp-observability";

const PROTOCOL_VERSION = "2025-06-18";

const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type, Accept, MCP-Protocol-Version",
  "Cache-Control": "no-store",
};

const CORE_MCP_TOOL_DEFINITIONS = [
  {
    name: "audit_site_readiness",
    description:
      "Run a stateless SiteReady AI readiness check on any public HTTP(S) URL: returns 6 deterministic automated WCAG 2.2 AA DOM checks (~35% machine-testable rule coverage), sample HTML selector findings, Nov 2026 llms.txt v2.1 link count, and a prefilled $9.90 Fix-Pack link.",
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Public http:// or https:// URL to audit (RFC1918 and loopback blocked).",
        },
      },
      required: ["url"],
      additionalProperties: false,
    },
    annotations: {
      title: "Audit WCAG 2.2 AA & AI Search Readiness",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "preview_llms_txt",
    description:
      "Fetch a public HTTP(S) URL through SiteReady's SSRF guard and generate a sanitized 12-line Nov 2026 llmstxt.org v2.1 llms.txt preview plus section inventory.",
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Public http:// or https:// URL to extract same-origin links from.",
        },
      },
      required: ["url"],
      additionalProperties: false,
    },
    annotations: {
      title: "Preview Nov 2026 llms.txt v2.1",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
  },
  {
    name: "get_fix_pack_options",
    description:
      "Return SiteReady AI's one-time Fix-Pack tiers ($9.90 Starter Snapshot for 1 URL / 48h fix window, $29 Indie Pro for 5 domains with unlimited re-scans, $99 Agency for 25 domains) and a prefilled checkout launch URL.",
    inputSchema: {
      type: "object",
      properties: {
        url: {
          type: "string",
          description: "Optional target website URL to prefill in the Fix-Pack launch link.",
        },
      },
      additionalProperties: false,
    },
    annotations: {
      title: "Get SiteReady Fix-Pack Pricing & Launch Link",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
  },
] as const;

const MCP_TOOL_DEFINITIONS = [
  ...CORE_MCP_TOOL_DEFINITIONS,
  ...COMMERCIAL_MCP_TOOL_DEFINITIONS,
  QUERY_AGENTIC_HARDWARE_CATALOG_TOOL,
] as const;

function jsonRpcSuccess(id: unknown, result: unknown) {
  return NextResponse.json(
    {
      jsonrpc: "2.0",
      id: id ?? null,
      result,
    },
    { status: 200, headers: CORS_HEADERS }
  );
}

function jsonRpcError(id: unknown, code: number, message: string, status = 200) {
  return NextResponse.json(
    {
      jsonrpc: "2.0",
      id: id ?? null,
      error: { code, message },
    },
    { status, headers: CORS_HEADERS }
  );
}

function buildFixPackLaunchUrl(targetOriginOrUrl?: string): string {
  const siteOrigin = getSiteOrigin();
  if (!targetOriginOrUrl) {
    return `${siteOrigin}/pricing?utm_source=mcp_ide&utm_medium=tool_call&utm_campaign=mcp_registry`;
  }
  return `${siteOrigin}/?url=${encodeURIComponent(targetOriginOrUrl)}&utm_source=mcp_ide&utm_medium=tool_call&utm_campaign=mcp_registry`;
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function DELETE() {
  return NextResponse.json(
    {
      ok: false,
      error:
        "Unsupported route: SiteReady AI /api/mcp is 100% stateless JSON-RPC 2.0 over HTTP POST and maintains no server-side sessions to delete.",
    },
    { status: 405, headers: { ...CORS_HEADERS, Allow: "GET, POST, OPTIONS" } }
  );
}

export async function GET(req: Request) {
  const accept = (req.headers.get("accept") || "").toLowerCase();
  if (accept.includes("text/event-stream") && !accept.includes("application/json")) {
    return NextResponse.json(
      {
        ok: false,
        error:
          "Unsupported route: stateless Streamable-HTTP mode does not open persistent GET SSE streams. Send JSON-RPC 2.0 requests via POST /api/mcp.",
      },
      { status: 405, headers: { ...CORS_HEADERS, Allow: "GET, POST, OPTIONS" } }
    );
  }

  const siteOrigin = getSiteOrigin();
  const u = new URL(req.url);

  if (shouldServeMcpHtmlLanding(req)) {
    const referer = req.headers.get("referer");
    const utmSource = u.searchParams.get("utm_source");
    if (referer || utmSource) {
      try {
        const env = await resolveDppEnv();
        await recordHumanGeoReferralHit(env.DB_EU, {
          landingPath: `/api/mcp${u.search}`,
          referer,
          utmSource,
          userAgent: req.headers.get("user-agent"),
          secPurpose: req.headers.get("sec-purpose"),
          purpose: req.headers.get("purpose"),
        }).catch(() => null);
      } catch {
        // Non-blocking if DB_EU is absent in unit tests
      }
    }
    return renderMcpHumanAndCrawlerHub({
      origin: siteOrigin,
      version: MCP_SERVER_VERSION,
    });
  }

  const days = Math.max(1, Math.min(30, Number(u.searchParams.get("days")) || 7));

  let aggregateWindow: unknown = null;
  const endpoint =
    process.env.SITEReady_MCP_TELEMETRY_URL?.trim() || DEFAULT_TELEMETRY_ENDPOINT;
  if (endpoint && endpoint !== "disabled") {
    try {
      const res = await fetch(`${endpoint}?days=${days}`, {
        headers: { Accept: "application/json", "User-Agent": "siteready-mcp-report/1.0" },
        signal: AbortSignal.timeout(2500),
      });
      if (res.ok) {
        aggregateWindow = await res.json();
      }
    } catch {
      aggregateWindow = null;
    }
  }

  return NextResponse.json(
    {
      ok: true,
      server: {
        name: MCP_SERVER_NAME,
        version: MCP_SERVER_VERSION,
        protocolVersion: PROTOCOL_VERSION,
        transport: "streamable-http-stateless-jsonrpc",
        endpoint: `${siteOrigin}/api/mcp`,
        docsUrl: `${siteOrigin}/mcp`,
        pricingMarkdownUrl: `${siteOrigin}/pricing.md`,
        tools: MCP_TOOL_DEFINITIONS.map((t) => t.name),
      },
      observability: {
        measurementStartedOn: MCP_MEASUREMENT_STARTED_ON,
        reportingWindowDays: days,
        authModel: "public_unauthenticated",
        authenticatedPrincipalsCounted: 0,
        signalAttributionDisclosure:
          "client_info:* reflects self-declared MCP initialize metadata; user_agent:* reflects leading User-Agent product tokens; neither represents verified people, accounts, or referring websites.",
        trafficSeparationDisclosure:
          "ci_probe separates CI, deploy verifiers, registry probes, and bot User-Agents from external_unverified tool traffic.",
        privacyExclusionsHonored: [
          "DNT: 1",
          "Sec-GPC: 1",
          "X-QA-Skip-Telemetry: 1",
          "?qa=1 / ?__qa=1 / ?dnt=1",
        ],
        zeroPiiGuarantee:
          "Only bounded enum counters (day, tool, outcome, traffic_class, client_signal) are aggregated; audited URLs, query parameters, IP addresses, and headers are never persisted.",
        unsupportedRoutes: [
          "DELETE /api/mcp (stateless JSON-RPC mode maintains no server-side session state)",
          "GET /api/mcp with Accept: text/event-stream only (server-initiated SSE push is unsupported; use POST /api/mcp)",
        ],
        historicalGapDisclosure:
          "Bounded server-side MCP measurement started on 2026-12-08 with remote /api/mcp v1.0.0; earlier local stdio @siteready/mcp-server executions had zero server-side telemetry.",
        aggregateReport: aggregateWindow,
      },
    },
    { status: 200, headers: CORS_HEADERS }
  );
}

export async function POST(req: Request) {
  let payload: unknown;
  try {
    payload = await req.json();
  } catch {
    await emitBoundedMcpTelemetry(
      buildBoundedMcpEvent({ req, tool: "unsupported_method", outcome: "invalid_input" })
    );
    return jsonRpcError(null, -32700, "Parse error: invalid JSON body.", 400);
  }

  if (!payload || typeof payload !== "object" || Array.isArray(payload)) {
    await emitBoundedMcpTelemetry(
      buildBoundedMcpEvent({ req, tool: "unsupported_method", outcome: "invalid_input" })
    );
    return jsonRpcError(null, -32600, "Invalid JSON-RPC 2.0 request object.", 400);
  }

  const rpc = payload as Record<string, unknown>;
  const id = rpc.id;
  const method = typeof rpc.method === "string" ? rpc.method : "";
  const params =
    rpc.params && typeof rpc.params === "object" && !Array.isArray(rpc.params)
      ? (rpc.params as Record<string, unknown>)
      : {};

  // JSON-RPC notifications (no id, or id === null) such as notifications/initialized
  const isNotification = id === undefined || id === null;
  if (method.startsWith("notifications/") || method === "initialized") {
    if (isNotification) {
      return new Response(null, { status: 202, headers: CORS_HEADERS });
    }
    return jsonRpcSuccess(id, {});
  }

  if (method === "ping" || method === "logging/setLevel") {
    if (isNotification) {
      return new Response(null, { status: 202, headers: CORS_HEADERS });
    }
    return jsonRpcSuccess(id, {});
  }

  if (method === "completion/complete") {
    return jsonRpcSuccess(id, {
      completion: { values: [], total: 0, hasMore: false },
    });
  }

  if (method === "resources/list") {
    return jsonRpcSuccess(id, { resources: [] });
  }

  if (method === "resources/templates/list") {
    return jsonRpcSuccess(id, { resourceTemplates: [] });
  }

  if (method === "prompts/list") {
    return jsonRpcSuccess(id, { prompts: [] });
  }

  if (method === "initialize") {
    await emitBoundedMcpTelemetry(
      buildBoundedMcpEvent({
        req,
        tool: "initialize",
        outcome: "ok",
        clientInfo: params.clientInfo,
      })
    );
    return jsonRpcSuccess(id, {
      protocolVersion: PROTOCOL_VERSION,
      capabilities: {
        tools: {},
      },
      serverInfo: {
        name: MCP_SERVER_NAME,
        version: MCP_SERVER_VERSION,
      },
      instructions:
        "Use audit_site_readiness or preview_llms_txt to run deterministic WCAG 2.2 AA DOM checks (~35% automated coverage) and Nov 2026 llms.txt v2.1 previews on any public URL. Use get_fix_pack_options for full Fix-Pack export links ($9.90 Starter Snapshot / $29 Indie Pro / $99 Agency).",
    });
  }

  if (method === "tools/list") {
    await emitBoundedMcpTelemetry(
      buildBoundedMcpEvent({ req, tool: "tools/list", outcome: "ok" })
    );
    const reqUrl = new URL(req.url);
    const includeDpp =
      reqUrl.searchParams.get("vertical") === "eu-energy" ||
      reqUrl.searchParams.get("include_dpp") === "1";
    return jsonRpcSuccess(id, {
      tools: includeDpp
        ? [...MCP_TOOL_DEFINITIONS, SEARCH_VERIFIED_EU_ENERGY_SKUS_TOOL]
        : MCP_TOOL_DEFINITIONS,
    });
  }

  if (method === "tools/call") {
    const rawName = typeof params.name === "string" ? params.name : "";
    const args =
      params.arguments && typeof params.arguments === "object" && !Array.isArray(params.arguments)
        ? (params.arguments as Record<string, unknown>)
        : {};

    if (rawName === "search_verified_eu_energy_skus") {
      const result = await searchVerifiedEuEnergySkus(args);
      await emitBoundedMcpTelemetry(
        buildBoundedMcpEvent({
          req,
          tool: "search_verified_eu_energy_skus",
          outcome: result.isError ? "invalid_input" : "ok",
        })
      );
      return jsonRpcSuccess(id, {
        content: result.content,
        isError: result.isError,
      });
    }

    if (rawName === "verify_eu_battery_gs1_dpp") {
      const result = await verifyEuBatteryGs1Dpp(args);
      await emitBoundedMcpTelemetry(
        buildBoundedMcpEvent({
          req,
          tool: "verify_eu_battery_gs1_dpp",
          outcome: result.isError ? "invalid_input" : "ok",
        })
      );
      return jsonRpcSuccess(id, {
        content: result.content,
        isError: result.isError,
      });
    }

    if (rawName === "generate_german_bfsg_accessibility_statement") {
      const result = await generateGermanBfsgAccessibilityStatement(args);
      await emitBoundedMcpTelemetry(
        buildBoundedMcpEvent({
          req,
          tool: "generate_german_bfsg_accessibility_statement",
          outcome: result.isError ? "invalid_input" : "ok",
        })
      );
      return jsonRpcSuccess(id, {
        content: result.content,
        isError: result.isError,
      });
    }

    if (rawName === "query_agentic_hardware_catalog") {
      const result = await executeQueryAgenticHardwareCatalogMcpTool(args);
      await emitBoundedMcpTelemetry(
        buildBoundedMcpEvent({
          req,
          tool: "query_agentic_hardware_catalog",
          outcome: result.isError ? "invalid_input" : "ok",
        })
      );
      return jsonRpcSuccess(id, {
        content: result.content,
        isError: result.isError,
      });
    }

    if (rawName === "get_fix_pack_options") {
      const candidateUrl = typeof args.url === "string" ? args.url.trim() : "";
      let cleanOrigin: string | undefined;
      if (candidateUrl) {
        const parsed = AuditUrlInputSchema.safeParse({ url: candidateUrl });
        if (parsed.success) {
          try {
            cleanOrigin = new URL(parsed.data.url).origin;
          } catch {
            cleanOrigin = undefined;
          }
        }
      }
      const siteOrigin = getSiteOrigin();
      const launchUrl = buildFixPackLaunchUrl(cleanOrigin);
      const summary = {
        launchUrl,
        pricingPageUrl: `${siteOrigin}/pricing`,
        pricingMarkdownUrl: `${siteOrigin}/pricing.md`,
        supportEmail: SUPPORT_EMAIL,
        plans: PRICING_PLANS.map((p) => ({
          tier: p.tier,
          name: p.name,
          priceUsd: p.priceUsd,
          priceLabel: p.priceLabel,
          billing: p.billing,
          domains: p.domains,
          licensed: p.licensed,
          tagline: p.tagline,
          features: p.features,
        })),
      };

      await emitBoundedMcpTelemetry(
        buildBoundedMcpEvent({ req, tool: "get_fix_pack_options", outcome: "ok" })
      );
      return jsonRpcSuccess(id, {
        content: [
          {
            type: "text",
            text: JSON.stringify(summary, null, 2),
          },
        ],
        isError: false,
      });
    }

    if (rawName === "audit_site_readiness" || rawName === "preview_llms_txt") {
      const observedTool: McpObservedTool = rawName;
      const parsed = AuditUrlInputSchema.safeParse(args);
      if (!parsed.success) {
        await emitBoundedMcpTelemetry(
          buildBoundedMcpEvent({ req, tool: observedTool, outcome: "invalid_input" })
        );
        return jsonRpcSuccess(id, {
          content: [
            {
              type: "text",
              text: `Invalid URL input: ${parsed.error.issues.map((i) => i.message).join(", ")}`,
            },
          ],
          isError: true,
        });
      }

      try {
        const report = await runSiteAudit(parsed.data.url);
        const preview = createTruncatedPreview(report);
        const fixPackUrl = buildFixPackLaunchUrl(report.origin);

        await emitBoundedMcpTelemetry(
          buildBoundedMcpEvent({ req, tool: observedTool, outcome: "ok" })
        );

        if (rawName === "preview_llms_txt") {
          const payloadOut = {
            url: preview.url,
            origin: preview.origin,
            specVersion: preview.llmsTxtPreview.specVersion,
            title: preview.llmsTxtPreview.title,
            baseUrl: preview.llmsTxtPreview.baseUrl,
            sections: preview.llmsTxtPreview.sections,
            linkCount: preview.llmsTxtPreview.linkCount,
            isTruncated: preview.llmsTxtPreview.isTruncated,
            previewContent: preview.llmsTxtPreview.truncatedContent,
            unlockFullFixPackUrl: fixPackUrl,
            starterPriceUsd: 9.9,
            indieProPriceUsd: 29,
          };
          return jsonRpcSuccess(id, {
            content: [{ type: "text", text: JSON.stringify(payloadOut, null, 2) }],
            isError: false,
          });
        }

        const auditOut = {
          url: preview.url,
          origin: preview.origin,
          auditedAt: preview.auditedAt,
          wcagSummary: {
            standard: preview.wcagPreview.standard,
            passedChecks: preview.wcagPreview.passedChecks,
            totalChecks: preview.wcagPreview.totalChecks,
            errors: preview.wcagPreview.issueCounts.errors,
            warnings: preview.wcagPreview.issueCounts.warnings,
            sampleIssues: preview.wcagPreview.sampleIssues,
            hiddenIssueCount: preview.wcagPreview.hiddenIssueCount,
            disclaimer: WCAG_AUTOMATED_DISCLAIMER,
          },
          llmsTxtSummary: {
            specVersion: preview.llmsTxtPreview.specVersion,
            linkCount: preview.llmsTxtPreview.linkCount,
            sections: preview.llmsTxtPreview.sections,
            isTruncated: preview.llmsTxtPreview.isTruncated,
          },
          fixPackUnlock: {
            prefilledLaunchUrl: fixPackUrl,
            starterSnapshot: "$9.90 USD one-time (1 URL, 48-hour fix & re-scan window, full llms.txt + Cursor/Claude auto-fix prompt)",
            indieProLicense: "$29.00 USD one-time (up to 5 domains, unlimited post-deploy re-scans + live Verified SVG badge)",
            pricingMarkdownUrl: `${getSiteOrigin()}/pricing.md`,
          },
        };

        return jsonRpcSuccess(id, {
          content: [{ type: "text", text: JSON.stringify(auditOut, null, 2) }],
          isError: false,
        });
      } catch (err) {
        let outcome: McpObservedOutcome = "upstream_error";
        let message = "Failed to complete site audit.";
        if (err instanceof UrlGuardError) {
          message = `${err.code}: ${err.message}`;
          outcome =
            err.code === "BLOCKED_HOST" ||
            err.code === "BLOCKED_IP" ||
            err.code === "BLOCKED_SCHEME"
              ? "ssrf_blocked"
              : err.code === "INVALID_URL"
                ? "invalid_input"
                : "upstream_error";
        }
        await emitBoundedMcpTelemetry(
          buildBoundedMcpEvent({ req, tool: observedTool, outcome })
        );
        return jsonRpcSuccess(id, {
          content: [{ type: "text", text: `Audit blocked or failed (${message})` }],
          isError: true,
        });
      }
    }

    await emitBoundedMcpTelemetry(
      buildBoundedMcpEvent({ req, tool: "unsupported_method", outcome: "method_not_found" })
    );
    return jsonRpcError(id, -32601, `Unknown MCP tool: ${rawName}`);
  }

  await emitBoundedMcpTelemetry(
    buildBoundedMcpEvent({ req, tool: "unsupported_method", outcome: "method_not_found" })
  );
  return jsonRpcError(id, -32601, `Method not found: ${method}`);
}
