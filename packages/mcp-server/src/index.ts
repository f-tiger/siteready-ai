#!/usr/bin/env node
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { handleAuditSiteTool, handleGenerateLlmsTxtTool } from "./tools.js";

const server = new McpServer({
  name: "siteready-ai",
  version: "0.1.0",
});

server.tool(
  "audit_site",
  "Runs a stateless SiteReady AI audit (SSRF-guarded HTML fetch, automated WCAG 2.2 AA DOM checks covering ~35% of machine-testable rules, and Nov 2026 llmstxt.org v2.1 llms.txt generation).",
  {
    url: z.string().url().describe("Public http(s) URL to audit"),
  },
  async ({ url }) => handleAuditSiteTool({ url })
);

server.tool(
  "generate_llms_txt",
  "Fetches a public http(s) URL through SSRF guard and generates a Nov 2026 llmstxt.org v2.1 compliant llms.txt document.",
  {
    url: z.string().url().describe("Public http(s) URL to generate llms.txt from"),
  },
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
