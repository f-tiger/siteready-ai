/**
 * Bounded, privacy-preserving MCP observability helpers for SiteReady AI
 * (AGENTS.md 2026-11-27 fleet MCP observability release requirement).
 *
 * Rules enforced:
 * 1. Honor DNT: 1, Sec-GPC: 1, and QA query/header exclusions (record nothing when excluded).
 * 2. Distinguish unauthenticated principal ("none"), self-declared clientInfo metadata,
 *    User-Agent heuristics, and "unknown" — never present signals as verified users.
 * 3. Separate CI / operator / indexer / probe traffic ("ci_probe") from external
 *    unverified tool traffic ("external_unverified").
 * 4. Record ONLY bounded enum counters (day, tool, outcome, trafficClass, clientSignal).
 *    NEVER send or store target URLs, IP addresses, headers, or customer inputs.
 */

export const MCP_SERVER_NAME = "io.github.f-tiger/siteready-ai";
export const MCP_SERVER_VERSION = "1.1.0";
export const MCP_MEASUREMENT_STARTED_ON = "2026-12-08";
export const DEFAULT_TELEMETRY_ENDPOINT = "https://baipiaoji.com/api/sr-mcp-telemetry";

export const MCP_TOOLS_ENUM = [
  "initialize",
  "tools/list",
  "audit_site_readiness",
  "preview_llms_txt",
  "get_fix_pack_options",
  "search_verified_eu_energy_skus",
  "verify_eu_battery_gs1_dpp",
  "generate_german_bfsg_accessibility_statement",
  "query_agentic_hardware_catalog",
  "unsupported_method",
] as const;

export type McpObservedTool = (typeof MCP_TOOLS_ENUM)[number];

export const MCP_OUTCOMES_ENUM = [
  "ok",
  "invalid_input",
  "ssrf_blocked",
  "upstream_error",
  "method_not_found",
] as const;

export type McpObservedOutcome = (typeof MCP_OUTCOMES_ENUM)[number];

export type McpTrafficClass = "ci_probe" | "external_unverified";

const CLIENT_FAMILIES: Readonly<Record<string, readonly string[]>> = {
  chatgpt: ["chatgpt", "openai-mcp"],
  claude: [
    "claude",
    "claude desktop",
    "claude-desktop",
    "claude code",
    "claude-code",
    "@anthropic-ai/claude-code",
    "claude-ai",
  ],
  cursor: ["cursor", "cursor-vscode", "anysphere-cursor"],
  vscode: ["vscode", "visual studio code", "vscode-insiders", "visual-studio-code"],
  copilot: ["github copilot", "github-copilot", "copilot"],
  gemini: ["gemini", "gemini cli", "gemini-cli", "antigravity", "google-antigravity"],
  windsurf: ["windsurf", "codeium-windsurf"],
  codex: ["codex", "openai-codex", "codex-cli"],
  cline: ["cline", "roo-code", "roo code"],
  zed: ["zed", "zed-industries"],
  mcp_sdk: ["mcp-inspector", "fastmcp", "modelcontextprotocol", "mcp-client", "mcp-remote", "langchain-mcp"],
};

const CLIENT_NAME_MAP = new Map<string, string>(
  Object.entries(CLIENT_FAMILIES).flatMap(([family, aliases]) =>
    aliases.map((alias) => [alias, family] as const)
  )
);

const CLIENT_SUBSTRING_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/\bclaude\b|anthropic/i, "claude"],
  [/\bcursor\b|anysphere/i, "cursor"],
  [/\bcodex\b/i, "codex"],
  [/chatgpt|openai[-_\s]?mcp/i, "chatgpt"],
  [/\bcopilot\b/i, "copilot"],
  [/vscode|visual[\s_-]*studio[\s_-]*code/i, "vscode"],
  [/\bgemini\b|antigravity/i, "gemini"],
  [/\bwindsurf\b|codeium/i, "windsurf"],
  [/\bcline\b|\broo[-\s_]?code\b/i, "cline"],
  [/\bzed\b/i, "zed"],
  [/fastmcp|modelcontextprotocol|mcp[-_\s]?(?:client|sdk|remote|typescript|python)|langchain/i, "mcp_sdk"],
];

const UA_RUNTIME_RULES: ReadonlyArray<readonly [RegExp, string]> = [
  [/^(?:node|node-fetch|undici)\b/i, "node_runtime"],
  [/^(?:python|python-httpx|httpx|aiohttp)\b/i, "python_runtime"],
  [/^mozilla\/5\.0\b/i, "browser_runtime"],
];

const UA_PRODUCT_RE = /^([\w-]+)(?:\/\d[\w.+-]*)?(?:\s|$)/i;
const CI_OR_PROBE_RE =
  /\b(bot|spider|crawler|probe|ci|selfcheck|github-actions|fleetanalyticsprobe|curl|wget|python-urllib|python-requests|go-http-client|headlesschrome|playwright|mcp-publisher|inspector|uptimerobot|glama|smithery|mcpbeat|pulsemcp)\b/i;
const WEB_FUNNEL_NON_HUMAN_UA_RE =
  /^(?:node|node-fetch|undici|python|python-httpx|httpx|aiohttp|vitest|jest|supertest)\b/i;

const QA_QUERY_KEYS = ["qa", "__qa", "dnt"] as const;
const CI_QUERY_KEYS = ["ci", "__ci", "__probe"] as const;

export function isLoopbackOrLocalUrl(rawUrl: string | null | undefined): boolean {
  if (!rawUrl) return false;
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    return (
      host === "localhost" ||
      host === "127.0.0.1" ||
      host === "::1" ||
      host === "[::1]" ||
      host === "0.0.0.0" ||
      host.endsWith(".localhost") ||
      host.endsWith(".local")
    );
  } catch {
    return false;
  }
}

export function isNonProductionTelemetryEnv(
  env: Partial<Record<string, string | undefined>> = process.env
): boolean {
  if (env.NODE_ENV !== "production") return true;
  if (env.CREEM_MOCK_MODE?.trim() === "true") return true;
  if (env.CREEM_TEST_MODE?.trim() === "true") return true;
  return false;
}

export function isPrivacyOrQaExcluded(req: Request): boolean {
  const dnt = req.headers.get("dnt")?.trim();
  const gpc = req.headers.get("sec-gpc")?.trim();
  const qaHeader = req.headers.get("x-qa-skip-telemetry")?.trim();
  if (dnt === "1" || gpc === "1" || qaHeader === "1") {
    return true;
  }
  try {
    const u = new URL(req.url);
    return QA_QUERY_KEYS.some((k) => u.searchParams.has(k));
  } catch {
    return false;
  }
}

function matchBoundedClientFamily(rawName: string): string | null {
  const lower = rawName.trim().toLowerCase();
  const exact = CLIENT_NAME_MAP.get(lower);
  if (exact) return exact;
  for (const [re, family] of CLIENT_SUBSTRING_RULES) {
    if (re.test(lower)) return family;
  }
  return null;
}

export function classifyMcpClientSignal(
  clientInfo: unknown,
  userAgent: string | null | undefined
): string {
  if (clientInfo !== undefined && clientInfo !== null) {
    if (typeof clientInfo !== "object") return "unknown";
    const rec = clientInfo as Record<string, unknown>;
    const name = rec.name;
    const version = rec.version;
    if (
      typeof name !== "string" ||
      !name.trim() ||
      name.length > 64 ||
      typeof version !== "string" ||
      !version.trim() ||
      version.length > 64
    ) {
      return "unknown";
    }
    const family = matchBoundedClientFamily(name);
    return family ? `client_info:${family}` : "unknown";
  }

  const ua = String(userAgent || "").trim().slice(0, 120);
  if (!ua) return "unknown";
  const product = UA_PRODUCT_RE.exec(ua)?.[1];
  if (product) {
    const family = matchBoundedClientFamily(product);
    if (family) return `user_agent:${family}`;
  }
  for (const [re, runtime] of UA_RUNTIME_RULES) {
    if (re.test(ua)) return `user_agent:${runtime}`;
  }
  return "unknown";
}

export function classifyMcpTrafficClass(
  req: Request,
  clientInfo?: unknown
): McpTrafficClass {
  if (req.headers.get("x-probe") || req.headers.get("x-ci-check")) {
    return "ci_probe";
  }
  if (isLoopbackOrLocalUrl(req.url)) {
    return "ci_probe";
  }
  try {
    const u = new URL(req.url);
    if (CI_QUERY_KEYS.some((k) => u.searchParams.has(k))) {
      return "ci_probe";
    }
  } catch {
    // ignore malformed URL
  }
  const ua = String(req.headers.get("user-agent") || "").slice(0, 200);
  if (!ua || CI_OR_PROBE_RE.test(ua)) {
    return "ci_probe";
  }
  if (clientInfo && typeof clientInfo === "object") {
    const rawName = String((clientInfo as Record<string, unknown>).name || "").slice(0, 80);
    if (CI_OR_PROBE_RE.test(rawName)) {
      return "ci_probe";
    }
  }
  return "external_unverified";
}

export interface BoundedMcpEvent {
  tool: McpObservedTool;
  outcome: McpObservedOutcome;
  trafficClass: McpTrafficClass;
  clientSignal: string;
  authPrincipal: "none";
}

export function buildBoundedMcpEvent(params: {
  req: Request;
  tool: McpObservedTool;
  outcome: McpObservedOutcome;
  clientInfo?: unknown;
}): BoundedMcpEvent | null {
  if (isPrivacyOrQaExcluded(params.req)) {
    return null;
  }
  return {
    tool: params.tool,
    outcome: params.outcome,
    trafficClass: classifyMcpTrafficClass(params.req, params.clientInfo),
    clientSignal: classifyMcpClientSignal(
      params.clientInfo,
      params.req.headers.get("user-agent")
    ),
    authPrincipal: "none",
  };
}

export function resolveTelemetryEndpoint(
  env: Partial<Record<string, string | undefined>> = process.env
): string | null {
  const configured = env.SITEReady_MCP_TELEMETRY_URL?.trim();
  if (configured === "disabled") return null;
  if (configured) return configured;
  if (isNonProductionTelemetryEnv(env)) return null;
  return DEFAULT_TELEMETRY_ENDPOINT;
}

export async function emitBoundedMcpTelemetry(
  event: BoundedMcpEvent | null,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  if (!event) return;
  const endpoint = resolveTelemetryEndpoint();
  if (!endpoint) return;
  try {
    await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "siteready-mcp-beacon/1.0",
      },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(1500),
    });
  } catch {
    // Telemetry is strictly best-effort and never blocks or fails MCP callers.
  }
}

export type WebFunnelStage = "audit_preview" | "checkout_start" | "unlock_verify";
export type WebFunnelTier = "none" | "starter" | "pro" | "agency";
export type WebFunnelUtmBucket =
  | "email_s30"
  | "bpj_submit"
  | "bpj_status"
  | "mcp_ide"
  | "organic_other";
export type WebFunnelOutcome = "ok" | "client_error" | "upstream_error";

export interface BoundedWebFunnelEvent {
  surface: "web_funnel";
  stage: WebFunnelStage;
  tier: WebFunnelTier;
  utmBucket: WebFunnelUtmBucket;
  outcome: WebFunnelOutcome;
  trafficClass: McpTrafficClass;
}

export function classifyUtmBucketFromRequest(req: Request): WebFunnelUtmBucket {
  const referer = req.headers.get("referer");
  if (!referer) return "organic_other";
  try {
    const u = new URL(referer);
    const medium = (u.searchParams.get("utm_medium") || "").trim().toLowerCase();
    const source = (u.searchParams.get("utm_source") || "").trim().toLowerCase();
    if (medium === "email_s30") return "email_s30";
    if (medium === "tool_submit_post" || medium === "tool_submit") return "bpj_submit";
    if (medium === "status_lookup") return "bpj_status";
    if (source === "mcp_ide" || medium === "tool_call") return "mcp_ide";
  } catch {
    // Ignore malformed Referer header; never persist raw header
  }
  return "organic_other";
}

export function buildBoundedWebFunnelEvent(params: {
  req: Request;
  stage: WebFunnelStage;
  tier?: WebFunnelTier;
  outcome: WebFunnelOutcome;
}): BoundedWebFunnelEvent | null {
  if (isPrivacyOrQaExcluded(params.req)) {
    return null;
  }
  // Never emit web funnel business events while Creem mock/test mode is enabled.
  if (
    process.env.CREEM_MOCK_MODE?.trim() === "true" ||
    process.env.CREEM_TEST_MODE?.trim() === "true"
  ) {
    return null;
  }
  // Also exclude referers carrying QA flags or pointing to loopback dev servers
  const referer = params.req.headers.get("referer");
  let refererIsCiOrLocal = false;
  if (referer) {
    if (isLoopbackOrLocalUrl(referer)) {
      refererIsCiOrLocal = true;
    }
    try {
      const refUrl = new URL(referer);
      if (QA_QUERY_KEYS.some((k) => refUrl.searchParams.has(k))) return null;
      if (CI_QUERY_KEYS.some((k) => refUrl.searchParams.has(k))) {
        refererIsCiOrLocal = true;
      }
    } catch {
      // ignore
    }
  }
  const ua = String(params.req.headers.get("user-agent") || "").trim().slice(0, 200);
  const trafficClass: McpTrafficClass =
    refererIsCiOrLocal || WEB_FUNNEL_NON_HUMAN_UA_RE.test(ua)
      ? "ci_probe"
      : classifyMcpTrafficClass(params.req);
  return {
    surface: "web_funnel",
    stage: params.stage,
    tier: params.tier ?? "none",
    utmBucket: classifyUtmBucketFromRequest(params.req),
    outcome: params.outcome,
    trafficClass,
  };
}

export async function emitBoundedWebFunnelTelemetry(
  event: BoundedWebFunnelEvent | null,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  if (!event) return;
  const endpoint = resolveTelemetryEndpoint();
  if (!endpoint) return;
  try {
    await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "User-Agent": "siteready-web-beacon/1.0",
      },
      body: JSON.stringify(event),
      signal: AbortSignal.timeout(1200),
    });
  } catch {
    // Best-effort zero-PII counter; never delays or fails user audits or checkouts.
  }
}
