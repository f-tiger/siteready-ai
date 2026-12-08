#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import {
  handleAuditSiteTool,
  handleGenerateLlmsTxtTool,
  handleGetFixPackOptionsTool,
} from "./tools.js";

const server = new McpServer({
  name: "io.github.f-tiger/siteready-ai",
  version: "1.0.0",
});

const READONLY_WEB_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: true,
} as const;

server.tool(
  "audit_site_readiness",
  "Run a stateless SiteReady AI readiness check on any public HTTP(S) URL: returns 6 deterministic automated WCAG 2.2 AA DOM checks (~35% machine-testable rule coverage) and Nov 2026 llmstxt.org v2.1 llms.txt output.",
  {
    url: z.string().url().describe("Public http(s) URL to audit"),
  },
  READONLY_WEB_ANNOTATIONS,
  async ({ url }) => handleAuditSiteTool({ url })
);

server.tool(
  "preview_llms_txt",
  "Fetch a public HTTP(S) URL through SiteReady's SSRF guard and generate a sanitized Nov 2026 llmstxt.org v2.1 compliant llms.txt document.",
  {
    url: z.string().url().describe("Public http(s) URL to generate llms.txt from"),
  },
  READONLY_WEB_ANNOTATIONS,
  async ({ url }) => handleGenerateLlmsTxtTool({ url })
);

server.tool(
  "get_fix_pack_options",
  "Return SiteReady AI one-time Fix-Pack tiers ($9.90 Starter Snapshot, $29 Indie Pro for 5 domains, $99 Agency for 25 domains) and a prefilled launch URL.",
  {
    url: z.string().optional().describe("Optional target website URL to prefill"),
  },
  {
    readOnlyHint: true,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  async ({ url }) => handleGetFixPackOptionsTool({ url })
);

server.tool(
  "audit_site",
  "Runs a stateless SiteReady AI audit (SSRF-guarded HTML fetch, automated WCAG 2.2 AA DOM checks covering ~35% of machine-testable rules, and Nov 2026 llmstxt.org v2.1 llms.txt generation).",
  {
    url: z.string().url().describe("Public http(s) URL to audit"),
  },
  READONLY_WEB_ANNOTATIONS,
  async ({ url }) => handleAuditSiteTool({ url })
);

server.tool(
  "generate_llms_txt",
  "Fetches a public http(s) URL through SSRF guard and generates a Nov 2026 llmstxt.org v2.1 compliant llms.txt document.",
  {
    url: z.string().url().describe("Public http(s) URL to generate llms.txt from"),
  },
  READONLY_WEB_ANNOTATIONS,
  async ({ url }) => handleGenerateLlmsTxtTool({ url })
);

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

main().catch((err) => {
  console.error("SiteReady MCP server failed to start:", err);
  process.exit(1);
});
