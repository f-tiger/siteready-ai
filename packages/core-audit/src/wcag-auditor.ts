import * as cheerio from "cheerio";
import type { WcagAuditResult, WcagIssue, WcagRuleId, WcagRuleSummary } from "./types.js";

export const WCAG_AUTOMATED_DISCLAIMER =
  "Disclaimer: Automated DOM checks cover approximately 35% of machine-testable WCAG 2.2 AA rules and do not constitute legal advice or a complete accessibility conformance audit. Manual testing with assistive technologies is required for full compliance.";

const CHECKS_RUN: WcagRuleId[] = [
  "html-lang",
  "img-alt",
  "heading-hierarchy",
  "form-labels",
  "landmark-roles",
  "link-text",
];

const RULE_CRITERIA: Record<WcagRuleId, string> = {
  "html-lang": "WCAG 2.2 AA 3.1.1 Language of Page",
  "img-alt": "WCAG 2.2 AA 1.1.1 Non-text Content",
  "heading-hierarchy": "WCAG 2.2 AA 1.3.1 / 2.4.6 Headings and Labels",
  "form-labels": "WCAG 2.2 AA 1.3.1 / 3.3.2 Labels or Instructions",
  "landmark-roles": "WCAG 2.2 AA 1.3.1 / 2.4.1 Bypass Blocks & Landmarks",
  "link-text": "WCAG 2.2 AA 2.4.4 Link Purpose (In Context)",
};

const GENERIC_LINK_TEXTS = new Set([
  "click here",
  "here",
  "read more",
  "more",
  "learn more",
  "link",
  "this link",
  "details",
]);

function compactSnippet(html: string | null | undefined): string | undefined {
  if (!html) return undefined;
  const cleaned = html.replace(/\s+/g, " ").trim();
  return cleaned.length > 140 ? `${cleaned.slice(0, 137)}...` : cleaned;
}

/**
 * Runs deterministic, machine-testable automated DOM checks for a subset of
 * WCAG 2.2 AA rules. Never fabricates compliance scores and always includes
 * the mandatory ~35% automated coverage & non-legal-advice disclaimer.
 */
export function auditWcagHtml(html: string): WcagAuditResult {
  const $ = cheerio.load(html);
  const issues: WcagIssue[] = [];

  // 1. html-lang (WCAG 3.1.1)
  const htmlEl = $("html").first();
  const langAttr = htmlEl.attr("lang")?.trim() ?? "";
  if (!langAttr) {
    issues.push({
      ruleId: "html-lang",
      wcagCriterion: RULE_CRITERIA["html-lang"],
      severity: "error",
      message: "The <html> element is missing a non-empty lang attribute.",
      selectorHint: "html",
    });
  } else if (!/^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8})*$/.test(langAttr)) {
    issues.push({
      ruleId: "html-lang",
      wcagCriterion: RULE_CRITERIA["html-lang"],
      severity: "error",
      message: `The <html> lang attribute "${langAttr}" does not appear to be a valid BCP 47 language tag.`,
      selectorHint: "html",
    });
  }

  // 2. img-alt (WCAG 1.1.1)
  $("img").each((idx, el) => {
    const alt = $(el).attr("alt");
    const role = $(el).attr("role")?.toLowerCase();
    const ariaHidden = $(el).attr("aria-hidden")?.toLowerCase();

    if (ariaHidden === "true" || role === "presentation" || role === "none") {
      return;
    }

    if (alt === undefined) {
      issues.push({
        ruleId: "img-alt",
        wcagCriterion: RULE_CRITERIA["img-alt"],
        severity: "error",
        message: "Image element is missing an alt attribute.",
        selectorHint: `img:nth-of-type(${idx + 1})`,
        snippet: compactSnippet($.html(el)),
      });
    } else if (alt.length > 0 && alt.trim().length === 0) {
      issues.push({
        ruleId: "img-alt",
        wcagCriterion: RULE_CRITERIA["img-alt"],
        severity: "warning",
        message: 'Image alt attribute contains only whitespace; use alt="" for decorative images or descriptive text.',
        selectorHint: `img:nth-of-type(${idx + 1})`,
        snippet: compactSnippet($.html(el)),
      });
    }
  });

  // 3. heading-hierarchy (WCAG 1.3.1 / 2.4.6)
  const headings = $("h1, h2, h3, h4, h5, h6").toArray();
  const h1Count = headings.filter((el) => el.tagName.toLowerCase() === "h1").length;

  if (h1Count === 0) {
    issues.push({
      ruleId: "heading-hierarchy",
      wcagCriterion: RULE_CRITERIA["heading-hierarchy"],
      severity: "error",
      message: "Page is missing a primary <h1> heading.",
      selectorHint: "body",
    });
  } else if (h1Count > 1) {
    issues.push({
      ruleId: "heading-hierarchy",
      wcagCriterion: RULE_CRITERIA["heading-hierarchy"],
      severity: "warning",
      message: `Page contains ${h1Count} <h1> elements; prefer a single primary <h1> per document.`,
      selectorHint: "h1",
    });
  }

  let prevLevel = 0;
  for (const el of headings) {
    const level = Number.parseInt(el.tagName.slice(1), 10);
    if (prevLevel > 0 && level > prevLevel + 1) {
      issues.push({
        ruleId: "heading-hierarchy",
        wcagCriterion: RULE_CRITERIA["heading-hierarchy"],
        severity: "error",
        message: `Heading level skipped from <h${prevLevel}> to <h${level}>.`,
        selectorHint: `h${level}`,
        snippet: compactSnippet($.html(el)),
      });
    }
    prevLevel = level;
  }

  // 4. form-labels (WCAG 1.3.1 / 3.3.2)
  const labelForIds = new Set<string>();
  $("label[for]").each((_, el) => {
    const target = $(el).attr("for")?.trim();
    if (target) labelForIds.add(target);
  });

  $("input, select, textarea").each((idx, el) => {
    const tag = el.tagName.toLowerCase();
    const type = ($(el).attr("type") ?? "text").toLowerCase();
    if (
      tag === "input" &&
      ["hidden", "submit", "button", "reset", "image"].includes(type)
    ) {
      return;
    }

    const id = $(el).attr("id")?.trim();
    const hasForLabel = Boolean(id && labelForIds.has(id));
    const hasWrappingLabel = $(el).closest("label").length > 0;
    const hasAriaLabel = Boolean($(el).attr("aria-label")?.trim());
    const hasAriaLabelledBy = Boolean($(el).attr("aria-labelledby")?.trim());

    if (!hasForLabel && !hasWrappingLabel && !hasAriaLabel && !hasAriaLabelledBy) {
      issues.push({
        ruleId: "form-labels",
        wcagCriterion: RULE_CRITERIA["form-labels"],
        severity: "error",
        message: `Form control <${tag}${tag === "input" ? ` type="${type}"` : ""}> is missing an accessible label.`,
        selectorHint: id ? `#${id}` : `${tag}:nth-of-type(${idx + 1})`,
        snippet: compactSnippet($.html(el)),
      });
    }
  });

  // 5. landmark-roles (WCAG 1.3.1 / 2.4.1)
  const hasMain = $("main, [role='main']").length > 0;
  if (!hasMain) {
    issues.push({
      ruleId: "landmark-roles",
      wcagCriterion: RULE_CRITERIA["landmark-roles"],
      severity: "error",
      message: 'Document is missing a <main> landmark (or role="main").',
      selectorHint: "body",
    });
  }

  const hasSecondaryLandmark =
    $("nav, [role='navigation'], header, [role='banner'], footer, [role='contentinfo']").length > 0;
  if (!hasSecondaryLandmark) {
    issues.push({
      ruleId: "landmark-roles",
      wcagCriterion: RULE_CRITERIA["landmark-roles"],
      severity: "warning",
      message: "Document has no <header>, <nav>, or <footer> landmark regions.",
      selectorHint: "body",
    });
  }

  // 6. link-text (WCAG 2.4.4)
  $("a[href]").each((idx, el) => {
    const visibleText = $(el).text().replace(/\s+/g, " ").trim();
    const ariaLabel = $(el).attr("aria-label")?.trim() ?? "";
    const imgAlt = $(el).find("img[alt]").first().attr("alt")?.trim() ?? "";
    const accessibleName = visibleText || ariaLabel || imgAlt;

    if (!accessibleName) {
      issues.push({
        ruleId: "link-text",
        wcagCriterion: RULE_CRITERIA["link-text"],
        severity: "error",
        message: "Link has no discernible accessible text.",
        selectorHint: `a:nth-of-type(${idx + 1})`,
        snippet: compactSnippet($.html(el)),
      });
    } else if (GENERIC_LINK_TEXTS.has(accessibleName.toLowerCase())) {
      issues.push({
        ruleId: "link-text",
        wcagCriterion: RULE_CRITERIA["link-text"],
        severity: "warning",
        message: `Link text "${accessibleName}" is generic and may lack context out of surrounding prose.`,
        selectorHint: `a:nth-of-type(${idx + 1})`,
        snippet: compactSnippet($.html(el)),
      });
    }
  });

  const ruleSummaries: WcagRuleSummary[] = CHECKS_RUN.map((ruleId) => {
    const ruleIssues = issues.filter((i) => i.ruleId === ruleId);
    const errorCount = ruleIssues.filter((i) => i.severity === "error").length;
    const warningCount = ruleIssues.filter((i) => i.severity === "warning").length;
    return {
      ruleId,
      wcagCriterion: RULE_CRITERIA[ruleId],
      passed: errorCount === 0,
      errorCount,
      warningCount,
    };
  });

  const passedChecks = ruleSummaries.filter((r) => r.passed).length;
  const errors = issues.filter((i) => i.severity === "error").length;
  const warnings = issues.filter((i) => i.severity === "warning").length;

  return {
    standard: "WCAG 2.2 AA (Automated DOM Subset)",
    checksRun: [...CHECKS_RUN],
    passedChecks,
    totalChecks: CHECKS_RUN.length,
    ruleSummaries,
    issueCounts: { errors, warnings },
    issues,
    disclaimer: WCAG_AUTOMATED_DISCLAIMER,
  };
}
