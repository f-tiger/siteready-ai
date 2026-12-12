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

declare module "*/tools/seo/publish-mcp-registry.mjs" {
  export const OFFICIAL_MCP_SERVER_NAME: string;
  export const OFFICIAL_MCP_REGISTRY_V01_URL: string;
  export const OFFICIAL_MCP_REGISTRY_V0_URL: string;

  export function validateOfficialServerJsonManifest(manifest: Record<string, any>): Record<string, any>;
  export function computeMcpToolsSchemaHash(tools: ReadonlyArray<Record<string, any>>): string;
  export function bumpPatchSemver(version: string): string;
  export function resolveImmutableRegistryVersionDecision(input: Record<string, any>): Record<string, any>;
  export function checkLiveProductionMcpEndpoint(options?: Record<string, any>): Promise<Record<string, any>>;
  export function publishMcpRegistryRelease(options?: Record<string, any>): Promise<Record<string, any>>;
}

declare module "*/tools/seo/auto-gsc-verify-and-submit.mjs" {
  export const GSC_SCOPES: readonly string[];
  export const PRIORITY_INSPECTION_PATHS: readonly string[];

  export function resolveGscCredentials(options?: Record<string, any>): Promise<Record<string, any>>;
  export function mintServiceAccountJwtAccessToken(options: Record<string, any>): Promise<Record<string, any>>;
  export function upsertAdditiveCloudflareDnsTxt(options: Record<string, any>): Promise<Record<string, any>>;
  export function validateSitemapXmlPurity(xmlText: string, sitemapUrl?: string): Record<string, any>;
  export function runAutoGscVerifyAndSubmit(options?: Record<string, any>): Promise<Record<string, any>>;
}

declare module "*/tools/seo/live-seo-geo-forensics.mjs" {
  export function detectCloudflareManagedRobotsHijack(robotsBody: string): Record<string, any>;
  export function runLiveSeoGeoForensics(options?: Record<string, any>): Promise<Record<string, any>>;
}

declare module "*/tools/siteready-lead-radar/german-litigation-checks.mjs" {
  export const BFSG_SEC14_ANNEX3_MANDATORY_CLAUSES: readonly string[];

  export function checkBfsgSec14Annex3Statement(input: Record<string, any> | string): Record<string, any>;
  export function inspectPdfBufferForPdfUaMarkers(
    pdfBytes: Uint8Array | Buffer | string,
    pdfUrl?: string
  ): Record<string, any>;
  export function checkUntaggedProductPdfs(input: Record<string, any>): Promise<Record<string, any>>;
  export function check320pxReflowAndCookieModal(input: Record<string, any>): Promise<Record<string, any>>;
  export function checkVde4105BalconyStorageAdClaims(input: Record<string, any>): Record<string, any>;
  export function runGermanLitigationAudit(input: Record<string, any>): Promise<Record<string, any>>;
}
