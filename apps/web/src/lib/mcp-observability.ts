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
export const MCP_SERVER_VERSION = "1.0.0";
export const MCP_MEASUREMENT_STARTED_ON = "2026-12-08";
export const DEFAULT_TELEMETRY_ENDPOINT = "https://baipiaoji.com/api/sr-mcp-telemetry";

export const MCP_TOOLS_ENUM = [
  "initialize",
  "tools/list",
  "audit_site_readiness",
  "preview_llms_txt",
  "get_fix_pack_options",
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
};

const CLIENT_NAME_MAP = new Map<string, string>(
  Object.entries(CLIENT_FAMILIES).flatMap(([family, aliases]) =>
    aliases.map((alias) => [alias, family] as const)
  )
);

const UA_PRODUCT_RE = /^([\w-]+)(?:\/\d[\w.+-]*)?(?:\s|$)/i;
const CI_OR_PROBE_RE =
  /\b(bot|spider|crawler|probe|ci|selfcheck|github-actions|fleetanalyticsprobe|curl|wget|python-urllib|python-requests|go-http-client|headlesschrome|playwright|mcp-publisher|inspector|uptimerobot|glama|smithery|mcpbeat|pulsemcp)\b/i;

const QA_QUERY_KEYS = ["qa", "__qa", "dnt"] as const;
const CI_QUERY_KEYS = ["ci", "__ci", "__probe"] as const;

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
    const family = CLIENT_NAME_MAP.get(name.trim().toLowerCase());
    return family ? `client_info:${family}` : "unknown";
  }

  const ua = String(userAgent || "").slice(0, 120);
  const product = UA_PRODUCT_RE.exec(ua)?.[1];
  if (!product) return "unknown";
  const family = CLIENT_NAME_MAP.get(product.toLowerCase());
  return family ? `user_agent:${family}` : "unknown";
}

export function classifyMcpTrafficClass(
  req: Request,
  clientInfo?: unknown
): McpTrafficClass {
  if (req.headers.get("x-probe") || req.headers.get("x-ci-check")) {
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

export async function emitBoundedMcpTelemetry(
  event: BoundedMcpEvent | null,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  if (!event) return;
  const endpoint =
    process.env.SITEReady_MCP_TELEMETRY_URL?.trim() || DEFAULT_TELEMETRY_ENDPOINT;
  if (!endpoint || endpoint === "disabled") return;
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
