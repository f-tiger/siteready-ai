import { beforeEach, describe, expect, it, vi } from "vitest";
import { buildPricingMarkdown } from "@/lib/pricing-md";
import { buildSiteReadyLlmsTxt } from "@/lib/site-llms-txt";
import { GET as getPricingMd } from "@/app/pricing.md/route";
import {
  DEFAULT_TELEMETRY_ENDPOINT,
  MCP_MEASUREMENT_STARTED_ON,
  MCP_SERVER_NAME,
  MCP_SERVER_VERSION,
  buildBoundedMcpEvent,
  buildBoundedWebFunnelEvent,
  classifyMcpClientSignal,
  classifyMcpTrafficClass,
  resolveTelemetryEndpoint,
} from "@/lib/mcp-observability";
import { shouldEnableFleetGa4 } from "@/components/FleetGa4Bridge";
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
    expect(classifyMcpClientSignal({ name: "cursor-mcp-client", version: "1.2.0" }, "node")).toBe(
      "client_info:cursor"
    );
    expect(classifyMcpClientSignal({ name: "Claude Desktop App", version: "2.1" }, "node")).toBe(
      "client_info:claude"
    );
    expect(classifyMcpClientSignal({ name: "openai-mcp-client", version: "1.0" }, "node")).toBe(
      "client_info:chatgpt"
    );
    expect(classifyMcpClientSignal({ name: "fastmcp-python", version: "2.0" }, "python")).toBe(
      "client_info:mcp_sdk"
    );
    expect(classifyMcpClientSignal({ name: "openai-codex", version: "0.9.0" }, "node")).toBe(
      "client_info:codex"
    );
    expect(classifyMcpClientSignal(undefined, "undici")).toBe("user_agent:node_runtime");
    expect(classifyMcpClientSignal(undefined, "python-httpx/0.28.1")).toBe(
      "user_agent:python_runtime"
    );
    expect(
      classifyMcpClientSignal(undefined, "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0)")
    ).toBe("user_agent:browser_runtime");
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
      "verify_eu_battery_gs1_dpp",
      "generate_german_bfsg_accessibility_statement",
      "query_agentic_hardware_catalog",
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

  it("handles logging/setLevel, completion/complete, zero-PII web_funnel UTM buckets, and GA4 privacy gates", async () => {
    const logRes = await postMcp(
      new Request("https://siteready.agiscorecard.com/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 30,
          method: "logging/setLevel",
          params: { level: "info" },
        }),
      })
    );
    expect(logRes.status).toBe(200);
    expect((await logRes.json()).result).toEqual({});

    const compRes = await postMcp(
      new Request("https://siteready.agiscorecard.com/api/mcp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 31,
          method: "completion/complete",
          params: {},
        }),
      })
    );
    expect(compRes.status).toBe(200);
    expect((await compRes.json()).result.completion).toEqual({
      values: [],
      total: 0,
      hasMore: false,
    });

    const emailWebReq = new Request("https://siteready.agiscorecard.com/api/checkout", {
      method: "POST",
      headers: {
        "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)",
        Referer:
          "https://siteready.agiscorecard.com/?url=https%3A%2F%2Fprivate-founder.example&utm_source=baipiaoji&utm_medium=email_s30&utm_campaign=pilot_990",
      },
    });
    const wf = buildBoundedWebFunnelEvent({
      req: emailWebReq,
      stage: "checkout_start",
      tier: "starter",
      outcome: "ok",
    });
    expect(wf).toEqual({
      surface: "web_funnel",
      stage: "checkout_start",
      tier: "starter",
      utmBucket: "email_s30",
      outcome: "ok",
      trafficClass: "external_unverified",
    });
    expect(JSON.stringify(wf)).not.toContain("private-founder");

    expect(
      shouldEnableFleetGa4({
        pathname: "/pricing",
        search: "",
        storedChoice: null,
        webdriver: false,
      })
    ).toBe(true);
    expect(
      shouldEnableFleetGa4({
        pathname: "/report",
        search: "?checkout_id=ch_secret",
        storedChoice: null,
      })
    ).toBe(false);
    expect(
      shouldEnableFleetGa4({
        pathname: "/unlock",
        search: "",
        storedChoice: null,
      })
    ).toBe(false);
    expect(
      shouldEnableFleetGa4({
        pathname: "/auth/account",
        search: "",
        storedChoice: null,
      })
    ).toBe(false);
    expect(
      shouldEnableFleetGa4({
        pathname: "/",
        search: "?__qa=1",
        storedChoice: "granted",
      })
    ).toBe(false);
    expect(
      shouldEnableFleetGa4({
        pathname: "/",
        search: "",
        storedChoice: "denied",
      })
    ).toBe(false);
    expect(
      shouldEnableFleetGa4({
        pathname: "/",
        search: "",
        storedChoice: null,
        doNotTrack: "1",
      })
    ).toBe(false);
  });

  it("blocks dev/test/mock-Creem environments, loopback URLs, and script UAs from polluting web funnel telemetry", () => {
    expect(resolveTelemetryEndpoint({ NODE_ENV: "development" })).toBeNull();
    expect(resolveTelemetryEndpoint({ NODE_ENV: "test" })).toBeNull();
    expect(
      resolveTelemetryEndpoint({ NODE_ENV: "production", CREEM_MOCK_MODE: "true" })
    ).toBeNull();
    expect(
      resolveTelemetryEndpoint({ NODE_ENV: "production", CREEM_TEST_MODE: "true" })
    ).toBeNull();
    expect(
      resolveTelemetryEndpoint({
        NODE_ENV: "production",
        SITEReady_MCP_TELEMETRY_URL: "disabled",
      })
    ).toBeNull();
    expect(resolveTelemetryEndpoint({ NODE_ENV: "production" })).toBe(
      DEFAULT_TELEMETRY_ENDPOINT
    );

    const localMcpReq = new Request("http://localhost:3123/api/mcp", {
      method: "POST",
      headers: { "User-Agent": "Cursor/1.0.0" },
    });
    expect(classifyMcpTrafficClass(localMcpReq)).toBe("ci_probe");

    const localCheckoutReq = new Request("http://127.0.0.1:3123/api/checkout", {
      method: "POST",
      headers: { "User-Agent": "Mozilla/5.0 (X11; Linux x86_64)" },
    });
    expect(
      buildBoundedWebFunnelEvent({
        req: localCheckoutReq,
        stage: "checkout_start",
        tier: "starter",
        outcome: "ok",
      })?.trafficClass
    ).toBe("ci_probe");

    const nodeFetchCheckoutReq = new Request("https://siteready.agiscorecard.com/api/checkout", {
      method: "POST",
      headers: { "User-Agent": "node" },
    });
    expect(
      buildBoundedWebFunnelEvent({
        req: nodeFetchCheckoutReq,
        stage: "checkout_start",
        tier: "starter",
        outcome: "ok",
      })?.trafficClass
    ).toBe("ci_probe");

    const prevMock = process.env.CREEM_MOCK_MODE;
    try {
      process.env.CREEM_MOCK_MODE = "true";
      const prodLikeReq = new Request("https://siteready.agiscorecard.com/api/checkout", {
        method: "POST",
        headers: { "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5)" },
      });
      expect(
        buildBoundedWebFunnelEvent({
          req: prodLikeReq,
          stage: "checkout_start",
          tier: "starter",
          outcome: "ok",
        })
      ).toBeNull();
    } finally {
      if (prevMock === undefined) delete process.env.CREEM_MOCK_MODE;
      else process.env.CREEM_MOCK_MODE = prevMock;
    }
  });
});
