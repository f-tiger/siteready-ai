import {
  generateAccessibilityStatements,
  type AccessibilityStatementDoc,
  type BilingualAccessibilityStatements,
} from "@siteready/core-audit/accessibility-statement";
import type { TruncatedAuditPreview } from "./preview";

export {
  generateAccessibilityStatements,
  type AccessibilityStatementDoc,
  type BilingualAccessibilityStatements,
};

export interface LockedStatementSummary {
  domain: string;
  auditedDateUtc: string;
  passedChecks: number;
  totalChecks: number;
  totalFindings: number;
  deSnippet: string;
  enSnippet: string;
}

export function buildLockedStatementSummary(
  preview: TruncatedAuditPreview
): LockedStatementSummary {
  let domain = "example.com";
  try {
    domain = new URL(preview.origin || preview.url).hostname.toLowerCase();
  } catch {
    domain = "example.com";
  }
  const auditedDateUtc = /^(\d{4}-\d{2}-\d{2})/.exec(preview.auditedAt)?.[1] || "2026-12-08";
  const passedChecks = preview.wcagPreview.passedChecks;
  const totalChecks = preview.wcagPreview.totalChecks;
  const errs = preview.wcagPreview.issueCounts.errors;
  const warns = preview.wcagPreview.issueCounts.warnings;
  const totalFindings = errs + warns;

  const deSnippet = [
    `# Erklärung zur Barrierefreiheit gemäß § 14 BFSG — ${domain}`,
    `Stand der Vereinbarkeit (EN 301 549 v4.1.1 / WCAG 2.2 AA, ${auditedDateUtc}): Teilweise vereinbar`,
    `• Automatisierte DOM-Prüfungen bestanden: ${passedChecks}/${totalChecks}`,
    `• Zu dokumentierende Barrieren & Abhilfemaßnahmen: ${totalFindings} Befund(e) ... [Im Fix-Pack freischalten]`,
  ].join("\n");

  const enSnippet = [
    `# EAA & BFSG § 14 Accessibility Statement — ${domain}`,
    `Conformance Status (Directive (EU) 2019/882 / EN 301 549 v4.1.1, ${auditedDateUtc}): Partially conformant`,
    `• Automated WCAG 2.2 AA DOM checks passed: ${passedChecks}/${totalChecks}`,
    `• Disclosed barriers & MLBF market-surveillance section: ${totalFindings} finding(s) ... [Unlock in Fix-Pack]`,
  ].join("\n");

  return {
    domain,
    auditedDateUtc,
    passedChecks,
    totalChecks,
    totalFindings,
    deSnippet,
    enSnippet,
  };
}
