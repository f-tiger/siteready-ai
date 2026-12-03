import { z } from "zod";

export const AuditUrlInputSchema = z.object({
  url: z
    .string()
    .trim()
    .min(1, "URL is required")
    .max(2048, "URL exceeds maximum length of 2048 characters"),
});

export type AuditUrlInput = z.infer<typeof AuditUrlInputSchema>;

export interface GuardedFetchOptions {
  timeoutMs: number;
  maxBytes: number;
  maxRedirects: number;
  userAgent?: string;
}

export interface GuardedFetchResult {
  finalUrl: string;
  origin: string;
  html: string;
  byteLength: number;
  status: number;
  contentType: string;
}

export interface LlmsLink {
  label: string;
  relativePath: string;
  section: string;
  context?: string;
}

export interface LlmsTxtResult {
  specVersion: "2.1-nov-2026";
  title: string;
  summary: string;
  baseUrl: string;
  sections: string[];
  linkCount: number;
  content: string;
}

export type WcagRuleId =
  | "img-alt"
  | "heading-hierarchy"
  | "form-labels"
  | "landmark-roles"
  | "html-lang"
  | "link-text";

export interface WcagIssue {
  ruleId: WcagRuleId;
  wcagCriterion: string;
  severity: "error" | "warning";
  message: string;
  selectorHint?: string;
  snippet?: string;
}

export interface WcagRuleSummary {
  ruleId: WcagRuleId;
  wcagCriterion: string;
  passed: boolean;
  errorCount: number;
  warningCount: number;
}

export interface WcagAuditResult {
  standard: "WCAG 2.2 AA (Automated DOM Subset)";
  checksRun: WcagRuleId[];
  passedChecks: number;
  totalChecks: number;
  ruleSummaries: WcagRuleSummary[];
  issueCounts: {
    errors: number;
    warnings: number;
  };
  issues: WcagIssue[];
  disclaimer: string;
}

export interface SiteAuditReport {
  url: string;
  origin: string;
  auditedAt: string;
  htmlByteLength: number;
  llmsTxt: LlmsTxtResult;
  wcag: WcagAuditResult;
}
