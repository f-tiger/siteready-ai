import { generateLlmsTxt } from "./llms-generator.js";
import { guardedFetchHtml } from "./url-guard.js";
import type { DnsLookupFn } from "./url-guard.js";
import { auditWcagHtml } from "./wcag-auditor.js";
import type { GuardedFetchOptions, SiteAuditReport } from "./types.js";

export * from "./types.js";
export * from "./url-guard.js";
export * from "./llms-generator.js";
export * from "./wcag-auditor.js";
export * from "./accessibility-statement.js";

/**
 * Runs a complete stateless site audit:
 * 1. Validates and fetches HTML via url-guard.ts (SSRF protection, 6s timeout, 1.5MB cap)
 * 2. Generates Nov 2026 llmstxt.org v2.1 compliant llms.txt
 * 3. Runs automated WCAG 2.2 AA DOM checks with mandatory legal/coverage disclaimer
 */
export async function runSiteAudit(
  url: string,
  options?: Partial<GuardedFetchOptions>,
  deps?: { fetchFn?: typeof fetch; lookupFn?: DnsLookupFn }
): Promise<SiteAuditReport> {
  const fetched = await guardedFetchHtml(url, options, deps);
  const llmsTxt = generateLlmsTxt(fetched.html, fetched.finalUrl);
  const wcag = auditWcagHtml(fetched.html);

  return {
    url: fetched.finalUrl,
    origin: fetched.origin,
    auditedAt: new Date().toISOString(),
    htmlByteLength: fetched.byteLength,
    llmsTxt,
    wcag,
  };
}
