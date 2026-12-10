import {
  AuditUrlInputSchema,
  type DnsLookupFn,
  UrlGuardError,
  generateLlmsTxt,
  guardedFetchHtml,
  runSiteAudit,
} from "@siteready/core-audit";

export interface McpToolDeps {
  fetchFn?: typeof fetch;
  lookupFn?: DnsLookupFn;
}

export async function handleAuditSiteTool(args: { url: string }, deps?: McpToolDeps) {
  const parsed = AuditUrlInputSchema.safeParse(args);
  if (!parsed.success) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: `Invalid input: ${parsed.error.issues.map((i) => i.message).join(", ")}`,
        },
      ],
    };
  }

  try {
    const report = await runSiteAudit(parsed.data.url, undefined, deps);
    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(report, null, 2),
        },
      ],
    };
  } catch (err) {
    const message =
      err instanceof UrlGuardError
        ? `Blocked or failed outbound scan (${err.code}): ${err.message}`
        : `Audit failed: ${err instanceof Error ? err.message : "Unknown error"}`;
    return {
      isError: true,
      content: [{ type: "text" as const, text: message }],
    };
  }
}

export async function handleGenerateLlmsTxtTool(args: { url: string }, deps?: McpToolDeps) {
  const parsed = AuditUrlInputSchema.safeParse(args);
  if (!parsed.success) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: `Invalid input: ${parsed.error.issues.map((i) => i.message).join(", ")}`,
        },
      ],
    };
  }

  try {
    const fetched = await guardedFetchHtml(parsed.data.url, undefined, deps);
    const result = generateLlmsTxt(fetched.html, fetched.finalUrl);
    return {
      content: [
        {
          type: "text" as const,
          text: result.content,
        },
      ],
    };
  } catch (err) {
    const message =
      err instanceof UrlGuardError
        ? `Blocked or failed outbound scan (${err.code}): ${err.message}`
        : `llms.txt generation failed: ${err instanceof Error ? err.message : "Unknown error"}`;
    return {
      isError: true,
      content: [{ type: "text" as const, text: message }],
    };
  }
}

export async function handleGetFixPackOptionsTool(args: { url?: string }) {
  const siteOrigin = "https://siteready.agiscorecard.com";
  let cleanOrigin: string | undefined;
  if (typeof args.url === "string" && args.url.trim()) {
    const parsed = AuditUrlInputSchema.safeParse({ url: args.url.trim() });
    if (parsed.success) {
      try {
        cleanOrigin = new URL(parsed.data.url).origin;
      } catch {
        cleanOrigin = undefined;
      }
    }
  }
  const launchUrl = cleanOrigin
    ? `${siteOrigin}/?url=${encodeURIComponent(cleanOrigin)}&utm_source=mcp_ide&utm_medium=tool_call&utm_campaign=mcp_registry`
    : `${siteOrigin}/pricing?utm_source=mcp_ide&utm_medium=tool_call&utm_campaign=mcp_registry`;

  return {
    content: [
      {
        type: "text" as const,
        text: JSON.stringify(
          {
            launchUrl,
            pricingPageUrl: `${siteOrigin}/pricing`,
            pricingMarkdownUrl: `${siteOrigin}/pricing.md`,
            plans: [
              { tier: "starter", name: "Starter Snapshot", priceUsd: 9.9, domains: 1, billing: "one-time" },
              { tier: "pro", name: "Indie Pro License", priceUsd: 29, domains: 5, billing: "one-time" },
              { tier: "agency", name: "Agency License", priceUsd: 99, domains: 25, billing: "one-time" },
            ],
          },
          null,
          2
        ),
      },
    ],
  };
}

export async function handleSearchVerifiedEuEnergySkusTool(
  args: {
    category?: "LMT_EBIKE" | "INDUSTRIAL_OVER_2KWH" | "PORTABLE_UNDER_2KWH" | "SLI";
    min_capacity_kwh?: number;
    chemistry?: string;
  } = {},
  deps?: McpToolDeps & { feedUrl?: string }
) {
  const feedUrl =
    deps?.feedUrl ?? "https://siteready.agiscorecard.com/api/public/verified-dpp-feed";
  const fetchImpl = deps?.fetchFn ?? globalThis.fetch;

  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 6000);
    const res = await fetchImpl(feedUrl, {
      headers: {
        Accept: "application/json",
        "User-Agent": "FleetAnalyticsProbe/1.0 (SiteReady-MCP-Stdio/1.0)",
      },
      signal: controller.signal,
    }).finally(() => clearTimeout(timer));

    if (!res.ok) {
      return {
        isError: true,
        content: [
          {
            type: "text" as const,
            text: `Verified EU DPP feed returned HTTP ${res.status}`,
          },
        ],
      };
    }

    const data = (await res.json()) as {
      items?: Array<{
        brand: string;
        model: string;
        gtin14: string;
        category?: string;
        capacity_kwh: number;
        cycle_life: number;
        chemistry: string;
        dpp_public_url: string;
        de_store_utm_url?: string | null;
      }>;
    };

    const chemNeedle = args.chemistry?.trim().toLowerCase() ?? null;
    const filtered = (data.items ?? []).filter((item) => {
      if (args.category && item.category && item.category !== args.category) return false;
      if (
        typeof args.min_capacity_kwh === "number" &&
        Number.isFinite(args.min_capacity_kwh) &&
        item.capacity_kwh < args.min_capacity_kwh
      ) {
        return false;
      }
      if (chemNeedle && !String(item.chemistry ?? "").toLowerCase().includes(chemNeedle)) {
        return false;
      }
      return true;
    });

    return {
      content: [
        {
          type: "text" as const,
          text: JSON.stringify(
            {
              ok: true,
              regulation: "Regulation (EU) 2023/1542",
              total: filtered.length,
              items: filtered,
            },
            null,
            2
          ),
        },
      ],
    };
  } catch (err) {
    return {
      isError: true,
      content: [
        {
          type: "text" as const,
          text: `Failed to search verified EU energy SKUs: ${err instanceof Error ? err.message : "Unknown error"}`,
        },
      ],
    };
  }
}
