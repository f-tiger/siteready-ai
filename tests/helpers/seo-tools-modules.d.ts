declare module "*/tools/seo/sync-cf-waf-ai-allowlist.mjs" {
  export const AI_GEO_ALLOWLIST_RULE_REF: string;

  export function validateAndNormalizeCidrs(rawList: unknown[]): Record<string, any>;
  export function loadSnapshotAiBotCidrs(snapshotPath?: string): Record<string, any>;
  export function fetchOfficialAiBotCidrs(
    options?: Record<string, any>
  ): Promise<Record<string, any>>;
  export function buildAiGeoAllowlistWirefilterExpression(cidrs: string[]): string;
  export function buildAiGeoAllowlistRule(cidrs: string[]): Record<string, any>;
  export function evaluateWirefilterAllowlistSim(
    input: Record<string, any>
  ): Record<string, any>;
  export function assertNonDestructiveMergeInvariant(
    existingRules: Array<Record<string, any>>,
    nextRules: Array<Record<string, any>>
  ): void;
  export function mergeEntrypointRulesNonDestructively(
    existingRules: Array<Record<string, any>> | null | undefined,
    allowlistRule: Record<string, any>
  ): Array<Record<string, any>>;
  export function syncDualZoneCloudflareWaf(
    options?: Record<string, any>
  ): Promise<Record<string, any>>;
}

declare module "*/tools/seo/run-round7-seo-waf-cron.mjs" {
  export const DEFAULT_PROD_BASE_URL: string;
  export const PROBE_USER_AGENT: string;
  export const DEFAULT_PROGRAMMATIC_PATHS: readonly string[];

  export function buildDeterministicDryRunLlmsTxt(origin?: string): string;
  export function validateLlmsTxtV21Document(content: string): {
    valid: boolean;
    reason: string | null;
  };
  export function runRound7SeoWafCron(
    options?: Record<string, any>
  ): Promise<Record<string, any>>;
}
