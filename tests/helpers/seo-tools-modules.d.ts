declare module "*/tools/seo/sync-cf-waf-ai-allowlist.mjs" {
  export const AI_GEO_ALLOWLIST_RULE_REF: string;
  export const FLEET_CLOUD_ASN_EXEMPT_WIRE_EXPR: string;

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
  export function isFleetCloudAsnExemptRequest(input?: {
    method?: string;
    path?: string;
  }): boolean;
  export function hardenFleetCloudAsnChallengeRules(
    rules: Array<Record<string, any>>
  ): Array<Record<string, any>>;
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

declare module "*/tools/gtm/auto-dispatcher.mjs" {
  export function assertSafeOutreachFromEmail(fromEmail: unknown): Record<string, any>;
  export function sanitizeHttpErrorBody(rawText: unknown, maxLen?: number): string;
  export function detectCloudflareWafChallenge(res: unknown, bodyText?: string): boolean;
  export function buildPenaltyFirstVisualEmail(input: Record<string, any>): {
    subject: string;
    html: string;
    text: string;
  };
  export function formatResendEmailPayload(input: Record<string, any>): {
    from: string;
    to: string[];
    subject: string;
    text: string;
    html?: string;
    headers?: Record<string, string>;
  };
  export function computeDailyWarmupQuota(input?: Record<string, any>): number;
  export function runAutoDispatcher(options?: Record<string, any>): Promise<Record<string, any>>;
}

declare module "*/tools/gtm/compile-outreach-pack.mjs" {
  export function validateOutreachSenderDomain(
    rawSenderDomain: unknown,
    options?: Record<string, any>
  ): Record<string, any>;
  export function verifyLiveAuditScorecard(
    domain: string,
    options?: Record<string, any>
  ): Promise<Record<string, any>>;
  export function compileOutreachPack(options?: Record<string, any>): Promise<Record<string, any>>;
}

declare module "*/tools/verify-mcp-semver.mjs" {
  export const DEFAULT_REPO_ROOT: string;
  export const DEFAULT_LOCK_PATH: string;
  export function parseSemver(rawVersion: unknown): Record<string, any> | null;
  export function compareSemver(a: string, b: string): number;
  export function collectSitereadyMcpEndpoints(repoRoot?: string): Array<{
    name: string;
    endpoint: string;
    manifestPath: string;
    version: string;
    toolsSha256: string;
    contractSources: string[];
  }>;
  export function verifyMcpSemverContracts(input: {
    currentEndpoints: Array<Record<string, any>>;
    baselineLock: Record<string, any>;
  }): {
    ok: boolean;
    endpointCount: number;
    checked: Array<Record<string, any>>;
    violations: string[];
  };
}
