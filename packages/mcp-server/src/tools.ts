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
