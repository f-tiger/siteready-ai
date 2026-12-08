import { describe, expect, it } from "vitest";
import {
  handleAuditSiteTool,
  handleGenerateLlmsTxtTool,
  handleGetFixPackOptionsTool,
} from "../src/tools.js";

const publicLookup = async () => [{ address: "93.184.216.34", family: 4 }];
const sampleHtml = `
  <!doctype html>
  <html lang="en">
    <head>
      <title>Demo Site</title>
      <meta name="description" content="Demo site description." />
    </head>
    <body>
      <header><nav><a href="/docs/intro">Introduction</a></nav></header>
      <main><h1>Demo Site</h1></main>
    </body>
  </html>
`;

const mockFetch: typeof fetch = async () =>
  new Response(sampleHtml, {
    status: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
  });

describe("mcp-server tool handlers", () => {
  it("audit_site returns full structured JSON report including WCAG disclaimer and llms.txt", async () => {
    const res = await handleAuditSiteTool(
      { url: "https://demo.example" },
      { fetchFn: mockFetch, lookupFn: publicLookup }
    );

    expect(res.isError).toBeUndefined();
    const report = JSON.parse(res.content[0].text);
    expect(report.wcag.passedChecks).toBe(6);
    expect(report.wcag.disclaimer).toContain("35%");
    expect(report.llmsTxt.content).toContain("Base URL: https://demo.example");
    expect(report.llmsTxt.content).not.toMatch(/^##\s+Optional/im);
  });

  it("generate_llms_txt returns Nov 2026 v2.1 llms.txt output", async () => {
    const res = await handleGenerateLlmsTxtTool(
      { url: "https://demo.example" },
      { fetchFn: mockFetch, lookupFn: publicLookup }
    );

    expect(res.isError).toBeUndefined();
    expect(res.content[0].text).toContain("# Demo Site");
    expect(res.content[0].text).toContain("Base URL: https://demo.example");
    expect(res.content[0].text).toContain("- [Introduction](/docs/intro)");
  });

  it("get_fix_pack_options sanitizes URL origin and returns $9.90 / $29 / $99 tiers", async () => {
    const res = await handleGetFixPackOptionsTool({ url: "https://demo.example/app?secret=123" });
    const parsed = JSON.parse(res.content[0].text);
    expect(parsed.launchUrl).toContain("url=https%3A%2F%2Fdemo.example");
    expect(parsed.launchUrl).not.toContain("secret");
    expect(parsed.plans.map((p: { priceUsd: number }) => p.priceUsd)).toEqual([9.9, 29, 99]);
  });

  it("blocks private SSRF targets in both MCP tools", async () => {
    const auditRes = await handleAuditSiteTool({ url: "http://127.0.0.1:8080/secret" });
    expect(auditRes.isError).toBe(true);
    expect(auditRes.content[0].text).toContain("BLOCKED_HOST");

    const llmsRes = await handleGenerateLlmsTxtTool({ url: "http://169.254.169.254/latest/meta-data/" });
    expect(llmsRes.isError).toBe(true);
    expect(llmsRes.content[0].text).toContain("BLOCKED_HOST");
  });
});
