import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildPricingMarkdown } from "@/lib/pricing-md";
import { buildSiteReadyLlmsTxt } from "@/lib/site-llms-txt";
import { GET as getPricingMd } from "@/app/pricing.md/route";
import {
  MCP_MEASUREMENT_STARTED_ON,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  buildBoundedMcpEvent,
  classifyMcpClientSignal,
  classifyMcpTrafficClass,
} from "@/lib/mcp-observability";
import { DELETE as deleteMcp, GET as getMcp, POST as postMcp } from "@/app/api/mcp/route";

describe("SiteReady AI /pricing.md & remote /api/mcp with bounded observability", () => {
  beforeEach(() => {
    process.env.SITEReady_MCP_TELEMETRY_URL = "disabled";
  });

  it("serves structured /pricing.md and links /pricing + /pricing.md in /llms.txt", async () => {
    const md = buildPricingMarkdown("https://siteready.agiscorecard.com");
    expect(md).toContain("$9.90");
    expect(md).toContain("48-hour fix & verify window");
    expect(md).toContain("$29");
    expect(md).toContain("$99");
    expect(md).toContain("support@agiscorecard.com");
    expect(md).toContain("io.github.f-tiger/siteready-ai");

    const res = await getPricingMd();
    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/markdown");
    expect(await res.text()).toContain("Starter Snapshot");

    const llms = buildSiteReadyLlmsTxt("https://siteready.agiscorecard.com");
    expect(llms).toContain("(/pricing)");
    expect(llms).toContain("(/pricing.md)");
  });

  it("enforces DNT, GPC, QA exclusions, CI separation, and bounded client signals", () => {
    const dntReq = new Request("https://siteready.agiscorecard.com/api/mcp", {
      method: "POST",
      headers: { DNT: "1", "User-Agent": "Cursor/1.2.0" },
    });
    expect(
      buildBoundedMcpEvent({ req: dntReq, tool: "initialize", outcome: "ok" })
    ).toBeNull();

    const gpcReq = new Request("https://siteready.agiscorecard.com/api/mcp", {
      method: "POST",
      headers: { "Sec-GPC": "1", "User-Agent": "Cursor/1.2.0" },
    });
    expect(
      buildBoundedMcpEvent({ req: gpcReq, tool: "tools/list", outcome: "ok" })
    ).toBeNull();

    const qaReq = new Request("https://siteready.agiscorecard.com/api/mcp?__qa=1", {
      method: "POST",
      headers: { "User-Agent": "Cursor/1.2.0" },
    });
    expect(
      buildBoundedMcpEvent({ req: qaReq, tool: "tools/list", outcome: "ok" })
    ).toBeNull();

    const ciReq = new Request("https://siteready.agiscorecard.com/api/mcp", {
      method: "POST",
      headers: { "User-Agent": "siteready-deploy-selfcheck-bot (+ci)" },
    });
    expect(classifyMcpTrafficClass(ciReq)).toBe("ci_probe");

    const cursorReq = new Request("https://siteready.agiscorecard.com/api/mcp", {
      method: "POST",
      headers: { "User-Agent": "node-fetch/3.0" },
    });
    const cursorEvent = buildBoundedMcpEvent({
      req: cursorReq,
      tool: "initialize",
      outcome: "ok",
      clientInfo: { name: "Cursor", version: "0.49.2" },
    });
    expect(cursorEvent).toEqual({
      tool: "initialize",
      outcome: "ok",
      trafficClass: "external_unverified",
      clientSignal: "client_info:cursor",
      authPrincipal: "none",
    });

    expect(classifyMcpClientSignal(undefined, "Claude/1.4.0")).toBe("user_agent:claude");
    expect(
      classifyMcpClientSignal({ name: "@anthropic-ai/claude-code", version: "1.0.24" }, "node")
    ).toBe("client_info:claude");
    expect(classifyMcpClientSignal({ name: "openai-codex", version: "0.9.0" }, "node")).toBe(
      "client_info:codex"
    );
    expect(classifyMcpClientSignal({ name: "CustomUnknownAgent", version: "1.0" }, "Cursor/1.0")).toBe(
      "unknown"
    );

    const glamaProbeReq = new Request("https://siteready.agiscorecard.com/api/mcp", {
      method: "POST",
      headers: { "User-Agent": "Glama-MCP-Scanner/1.0" },
    });
    expect(classifyMcpTrafficClass(glamaProbeReq)).toBe("ci_probe");
  });

  it("handles MCP JSON-RPC initialize, notifications, resources/prompts discovery, tools/list, get_fix_pack_options, and SSRF guard", async () => {
    const initRes = await postMcp(
      new Request("https://siteready.agiscorecard.com/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": "Cursor/0.50.0" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: "2025-06-18",
            clientInfo: { name: "Cursor", version: "0.50.0" },
          },
        }),
      })
    );
    expect(initRes.status).toBe(200);
    const initJson = await initRes.json();
    expect(initJson.result.serverInfo).toEqual({
      name: MCP_SERVER_NAME,
      version: MCP_SERVER_VERSION,
    });

    const notifRes = await postMcp(
      new Request("https://siteready.agiscorecard.com/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          method: "notifications/initialized",
        }),
      })
    );
    expect(notifRes.status).toBe(202);

    const notifWithIdRes = await postMcp(
      new Request("https://siteready.agiscorecard.com/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 99,
          method: "notifications/initialized",
        }),
      })
    );
    expect(notifWithIdRes.status).toBe(200);

    const resList = await (
      await postMcp(
        new Request("https://siteready.agiscorecard.com/api/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 20, method: "resources/list", params: {} }),
        })
      )
    ).json();
    expect(resList.result).toEqual({ resources: [] });

    const promptsList = await (
      await postMcp(
        new Request("https://siteready.agiscorecard.com/api/mcp", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ jsonrpc: "2.0", id: 21, method: "prompts/list", params: {} }),
        })
      )
    ).json();
    expect(promptsList.result).toEqual({ prompts: [] });

    const listRes = await postMcp(
      new Request("https://siteready.agiscorecard.com/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 2,
          method: "tools/list",
          params: {},
        }),
      })
    );
    const listJson = await listRes.json();
    expect(listJson.result.tools.map((t: { name: string }) => t.name)).toEqual([
      "audit_site_readiness",
      "preview_llms_txt",
      "get_fix_pack_options",
    ]);

    const optRes = await postMcp(
      new Request("https://siteready.agiscorecard.com/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 3,
          method: "tools/call",
          params: {
            name: "get_fix_pack_options",
            arguments: { url: "https://video2text.co/app?ref=secret" },
          },
        }),
      })
    );
    const optJson = await optRes.json();
    expect(optJson.result.isError).toBe(false);
    const parsedOpt = JSON.parse(optJson.result.content[0].text);
    expect(parsedOpt.launchUrl).toContain("url=https%3A%2F%2Fvideo2text.co");
    expect(parsedOpt.launchUrl).not.toContain("secret");
    expect(parsedOpt.plans.map((p: { priceUsd: number }) => p.priceUsd)).toEqual([9.9, 29, 99]);

    const ssrfRes = await postMcp(
      new Request("https://siteready.agiscorecard.com/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 4,
          method: "tools/call",
          params: {
            name: "audit_site_readiness",
            arguments: { url: "http://127.0.0.1:8080/admin" },
          },
        }),
      })
    );
    const ssrfJson = await ssrfRes.json();
    expect(ssrfJson.result.isError).toBe(true);
    expect(ssrfJson.result.content[0].text).toMatch(/BLOCKED_/);
  });

  it("discloses reporting window, privacy exclusions, unsupported routes, and historical start date on GET/DELETE /api/mcp", async () => {
    const delRes = await deleteMcp();
    expect(delRes.status).toBe(405);

    const sseRes = await getMcp(
      new Request("https://siteready.agiscorecard.com/api/mcp", {
        headers: { Accept: "text/event-stream" },
      })
    );
    expect(sseRes.status).toBe(405);

    const getRes = await getMcp(
      new Request("https://siteready.agiscorecard.com/api/mcp?days=14", {
        headers: { Accept: "application/json" },
      })
    );
    expect(getRes.status).toBe(200);
    const info = await getRes.json();
    expect(info.ok).toBe(true);
    expect(info.observability.measurementStartedOn).toBe(MCP_MEASUREMENT_STARTED_ON);
    expect(info.observability.reportingWindowDays).toBe(14);
    expect(info.observability.unsupportedRoutes.length).toBeGreaterThanOrEqual(2);
    expect(info.observability.historicalGapDisclosure).toContain("2026-12-08");
    vi.restoreAllMocks();
  });
});
