import type { SiteAuditReport, WcagIssue, WcagRuleSummary } from "@siteready/core-audit";

export interface TruncatedAuditPreview {
  url: string;
  origin: string;
  auditedAt: string;
  htmlByteLength: number;
  llmsTxtPreview: {
    specVersion: string;
    title: string;
    summary: string;
    baseUrl: string;
    sections: string[];
    linkCount: number;
    truncatedContent: string;
    isTruncated: boolean;
  };
  wcagPreview: {
    standard: string;
    passedChecks: number;
    totalChecks: number;
    ruleSummaries: WcagRuleSummary[];
    issueCounts: {
      errors: number;
      warnings: number;
    };
    sampleIssues: WcagIssue[];
    hiddenIssueCount: number;
    disclaimer: string;
  };
}

const PREVIEW_MAX_LLMS_LINES = 12;
const PREVIEW_MAX_ISSUES = 3;

export function createTruncatedPreview(report: SiteAuditReport): TruncatedAuditPreview {
  const llmsLines = report.llmsTxt.content.split("\n");
  const isTruncated = llmsLines.length > PREVIEW_MAX_LLMS_LINES;
  const truncatedContent = isTruncated
    ? `${llmsLines.slice(0, PREVIEW_MAX_LLMS_LINES).join("\n")}\n\n... (${llmsLines.length - PREVIEW_MAX_LLMS_LINES} more lines unlocked in full report)`
    : report.llmsTxt.content;

  const sampleIssues = report.wcag.issues.slice(0, PREVIEW_MAX_ISSUES);
  const hiddenIssueCount = Math.max(0, report.wcag.issues.length - sampleIssues.length);

  return {
    url: report.url,
    origin: report.origin,
    auditedAt: report.auditedAt,
    htmlByteLength: report.htmlByteLength,
    llmsTxtPreview: {
      specVersion: report.llmsTxt.specVersion,
      title: report.llmsTxt.title,
      summary: report.llmsTxt.summary,
      baseUrl: report.llmsTxt.baseUrl,
      sections: report.llmsTxt.sections,
      linkCount: report.llmsTxt.linkCount,
      truncatedContent,
      isTruncated,
    },
    wcagPreview: {
      standard: report.wcag.standard,
      passedChecks: report.wcag.passedChecks,
      totalChecks: report.wcag.totalChecks,
      ruleSummaries: report.wcag.ruleSummaries,
      issueCounts: report.wcag.issueCounts,
      sampleIssues,
      hiddenIssueCount,
      disclaimer: report.wcag.disclaimer,
    },
  };
}
