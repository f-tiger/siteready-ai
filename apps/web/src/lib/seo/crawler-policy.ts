/**
 * Edge-Safe Search & AI Crawler Governance Policy
 *
 * Pure TypeScript (zero `node:*` imports) governing:
 * 1. Explicit search & GEO AI crawler user-agent allowlists for public guides, tools, and `/llms*.txt` manifests.
 * 2. Disallowed private/transactional/item-serial crawl paths (`/api/`, `/workspace/`, `/01/*/21/*`, `/unlock`, `/report`).
 * 3. `X-Robots-Tag` / meta robots resolution preventing:
 *    - Item-level GS1 serial spider traps (`/01/<gtin>/21/<serial>` -> `noindex, nofollow`)
 *    - Scaled-content / doorway penalties on cold-outreach `/scorecard/eu-audit/<domain>` diagnostics
 *      (always `noindex, nofollow` unless `isShowcaseScorecard === true` and not opted out).
 */

export const ALLOWED_SEARCH_AND_AI_AGENTS = [
  "Googlebot",
  "Bingbot",
  "OAI-SearchBot",
  "ChatGPT-User",
  "PerplexityBot",
  "Perplexity-User",
  "Claude-SearchBot",
  "Claude-User",
  "ClaudeBot",
  "Google-Extended",
  "Applebot",
  "Applebot-Extended",
] as const;

export type AllowedSearchAndAiAgent = (typeof ALLOWED_SEARCH_AND_AI_AGENTS)[number];

export const DISALLOWED_CRAWL_PATHS = [
  "/api/",
  "/workspace",
  "/workspace/",
  "/01/*/21/*",
  "/p/",
  "/unlock",
  "/report",
] as const;

export const PUBLIC_ALLOWED_GEO_PATHS = [
  "/api/mcp$",
  "/.well-known/mcp.json",
  "/",
  "/ai-agent-readiness-checker",
  "/eu-battery-passport-qr-generator",
  "/bfsg-accessibility-checker",
  "/llms.txt",
  "/llms-full.txt",
  "/eu-battery",
  "/eu-battery/guides/",
  "/eu-battery/tools/",
  "/de/lieferanten-batteriepass-check",
  "/pricing",
  "/pricing.md",
  "/benchmarks",
  "/mcp",
] as const;

export interface ResolveRobotsTagOptions {
  isShowcaseScorecard?: boolean;
  isOptedOut?: boolean;
}

const ITEM_SERIAL_GS1_TRAP_RE = /^\/01\/[^/]+\/21(?:\/|$)/;

function normalizePathname(rawInput: string): string {
  const trimmed = (rawInput || "").trim();
  if (!trimmed) return "/";

  if (trimmed.startsWith("http://") || trimmed.startsWith("https://")) {
    try {
      return new URL(trimmed).pathname || "/";
    } catch {
      // fall through to path stripping
    }
  }

  const stripped = trimmed.split(/[?#]/)[0] || "/";
  return stripped.startsWith("/") ? stripped : `/${stripped}`;
}

/**
 * Resolves the statutory / SEO `X-Robots-Tag` directive for a given pathname, or `null` when indexable.
 *
 * - `/api/mcp` returns `null` so external MCP directory backlinks pass equity through the SSR HTML hub.
 * - `/01/<gtin>/21/<serial>` item-level serial URLs and `/p/<brand>/<sku>` pre-GTIN carton shortlinks
 *   return `"noindex, nofollow"`.
 * - `/scorecard/eu-audit/<domain>` returns `"noindex, nofollow"` whenever `isOptedOut === true` OR
 *   `isShowcaseScorecard !== true` (protecting site-wide domain authority from cold-outreach doorway indexing).
 * - Other `/api/*`, `/workspace*`, `/unlock*`, and `/report*` return `"noindex, nofollow"`.
 */
export function resolveRobotsTagForPath(
  pathname: string,
  options?: ResolveRobotsTagOptions
): string | null {
  if (options?.isOptedOut === true) {
    return "noindex, nofollow";
  }

  const cleanPath = normalizePathname(pathname);

  if (cleanPath === "/api/mcp") {
    return null;
  }

  if (ITEM_SERIAL_GS1_TRAP_RE.test(cleanPath)) {
    return "noindex, nofollow";
  }

  if (
    cleanPath === "/p" ||
    cleanPath.startsWith("/p/") ||
    cleanPath === "/api" ||
    cleanPath.startsWith("/api/") ||
    cleanPath === "/workspace" ||
    cleanPath.startsWith("/workspace/") ||
    cleanPath === "/unlock" ||
    cleanPath.startsWith("/unlock/") ||
    cleanPath === "/report" ||
    cleanPath.startsWith("/report/")
  ) {
    return "noindex, nofollow";
  }

  if (
    cleanPath === "/scorecard/eu-audit" ||
    cleanPath.startsWith("/scorecard/eu-audit/")
  ) {
    if (options?.isShowcaseScorecard === true) {
      return null;
    }
    return "noindex, nofollow";
  }

  return null;
}
