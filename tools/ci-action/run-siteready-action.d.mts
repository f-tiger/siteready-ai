export interface CliAuditOptions {
  url: string;
  htmlFile?: string;
  dppGtin?: string;
  dppSerial?: string;
  dppBatch?: string;
  requireLlmsTxt?: boolean;
  failOnWcagErrors?: boolean;
  maxWcagErrors?: number | null;
  json?: boolean;
}

export interface DppGs1Result {
  valid: boolean;
  gtin14: string;
  digitalLinkPath: string;
  digitalLinkUrl: string;
  issues: string[];
}

export interface LlmsLiveCheckResult {
  valid: boolean;
  status: string;
  httpStatus?: number;
  issues: string[];
  linkCount: number;
}

export interface CliAuditResult {
  passed: boolean;
  failureReasons: string[];
  report: import("@siteready/core-audit").SiteAuditReport;
  llmsLive: LlmsLiveCheckResult;
  dpp: DppGs1Result | null;
  links: {
    readinessUrl: string;
    bfsgUrl: string;
    gs1Url: string;
    pricingUrl: string;
    mcpUrl: string;
  };
  outputs: Record<string, string>;
  summaryMarkdown: string;
}

export function parseCliArgs(
  argv?: string[],
  env?: Record<string, string | undefined>
): CliAuditOptions;

export function validateGtin14Mod10(rawInput: string): {
  valid: boolean;
  gtin14: string;
  error?: string;
};

export function verifyDppGs1(params: {
  dppGtin?: string;
  dppSerial?: string;
  dppBatch?: string;
}): DppGs1Result | null;

export function verifyLlmsTxtV21(
  content: string,
  expectedOrigin?: string
): LlmsLiveCheckResult;

export function buildDeepLinks(
  auditedUrl: string,
  dppResult: DppGs1Result | null
): CliAuditResult["links"];

export function buildStepSummary(result: CliAuditResult): string;

export function runSiteReadyCliAudit(
  rawOpts: CliAuditOptions,
  deps?: {
    coreAudit?: unknown;
    fetchFn?: typeof fetch;
    lookupFn?: import("@siteready/core-audit").DnsLookupFn;
  }
): Promise<CliAuditResult>;
