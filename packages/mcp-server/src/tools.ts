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
