import { getSiteOrigin } from "@/lib/site-config";

/**
 * Zero-Cookie Well-Known MCP Discovery Endpoint (`GET /.well-known/mcp.json`)
 *
 * Automatically crawled by MCP & AI agent registries (Glama, Smithery, PrimetraBot,
 * BrickBlueBot, PulseMCP, ClaudeMCP) to discover `io.github.f-tiger/siteready-ai`
 * and index canonical landing pages without modifying any `/api/mcp` tool schemas.
 */
export async function GET(): Promise<Response> {
  const origin = getSiteOrigin();
  const payload = {
    mcpVersion: "2025-06-18",
    name: "io.github.f-tiger/siteready-ai",
    title:
      "SiteReady AI (by AGI Scorecard) — AI-Agent Readiness, llms.txt v2.1, WCAG 2.2 AA & EU Battery DPP",
    description:
      "Keyless Streamable-HTTP MCP server and stateless Cloudflare Edge compliance engine for Nov 2026 llmstxt.org v2.1 manifests, deterministic WCAG 2.2 AA / German BFSG DOM checks (~35% automated rule coverage; not legal advice), and EU Battery Passport GS1 Digital Link verification.",
    version: "1.1.2",
    publisher: {
      name: "AGI Scorecard",
      url: "https://agiscorecard.com",
    },
    homepage: origin,
    documentationUrl: `${origin}/mcp`,
    llmsTxtUrl: `${origin}/llms.txt`,
    llmsFullTxtUrl: `${origin}/llms-full.txt`,
    repository: "https://github.com/f-tiger/siteready-ai",
    remotes: [
      {
        type: "streamable-http",
        url: `${origin}/api/mcp`,
      },
    ],
    webTools: [
      {
        name: "AI-Agent Readiness Checker",
        url: `${origin}/ai-agent-readiness-checker`,
      },
      {
        name: "Nov 2026 llms.txt v2.1 Generator",
        url: `${origin}/llms-txt-generator`,
      },
      {
        name: "Automated WCAG 2.2 AA DOM Checker",
        url: `${origin}/wcag-checker`,
      },
      {
        name: "German BFSG & EAA Accessibility Checker",
        url: `${origin}/bfsg-accessibility-checker`,
      },
      {
        name: "EU Battery Passport GS1 Digital Link QR Generator",
        url: `${origin}/eu-battery-passport-qr-generator`,
      },
    ],
  };

  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "public, max-age=3600, s-maxage=86400",
    "Access-Control-Allow-Origin": "*",
    "X-Content-Type-Options": "nosniff",
  });
  headers.delete("set-cookie");

  return new Response(JSON.stringify(payload, null, 2), {
    status: 200,
    headers,
  });
}
