import type { SiteAuditReport, WcagRuleId } from "@siteready/core-audit";

const RULE_FIX_GUIDANCE: Record<WcagRuleId, string> = {
  "html-lang":
    'Add a valid BCP 47 `lang` attribute to the root `<html>` element (e.g., `<html lang="en">`).',
  "img-alt":
    'Provide concise, descriptive `alt` text on informative `<img>` elements, or explicit `alt=""` / `aria-hidden="true"` on purely decorative images.',
  "heading-hierarchy":
    "Ensure exactly one primary `<h1>` per page and maintain sequential heading levels (`<h1>` -> `<h2>` -> `<h3>`) without skipping levels.",
  "form-labels":
    "Associate every `<input>`, `<select>`, and `<textarea>` with a visible `<label htmlFor=\"...\">`, `aria-label`, or `aria-labelledby`.",
  "landmark-roles":
    "Wrap primary page content in semantic `<main>`, top navigation in `<header>` / `<nav>`, and footer links in `<footer>`.",
  "link-text":
    'Replace generic link labels ("click here", "read more", "learn more", "here") with descriptive text that explains the destination in context.',
};

/**
 * Generates an actionable remediation prompt for AI coding assistants
 * (Cursor, Claude Code, Windsurf, GitHub Copilot) using strictly verified
 * ground-truth audit output from @siteready/core-audit.
 */
export function buildAiFixPrompt(report: SiteAuditReport): string {
  const lines: string[] = [
    `You are fixing AI-readiness (\`llms.txt\` Nov 2026 v2.1) and automated WCAG 2.2 AA DOM accessibility issues for: ${report.url}`,
    "",
    "## Objective 1 — Publish Nov 2026 v2.1 `llms.txt`",
    "Create or update the public `/llms.txt` route or static file (`public/llms.txt`) so `GET /llms.txt` returns `Content-Type: text/plain; charset=utf-8` with the exact verified content below (never add `## Optional`):",
    "",
    "```markdown",
    report.llmsTxt.content.trimEnd(),
    "```",
    "",
    `## Objective 2 — Remediate Automated WCAG 2.2 AA DOM Findings (${report.wcag.passedChecks}/${report.wcag.totalChecks} checks currently passing)`,
  ];

  if (report.wcag.issues.length === 0) {
    lines.push(
      "",
      "All 6 deterministic DOM checks (`html-lang`, `img-alt`, `heading-hierarchy`, `form-labels`, `landmark-roles`, `link-text`) passed with 0 errors and 0 warnings. Preserve existing semantic HTML landmarks and heading structure."
    );
  } else {
    lines.push(
      "",
      "Fix each of the following machine-detected DOM issues in the source templates/components without breaking visual layout:"
    );

    report.wcag.issues.forEach((issue, index) => {
      lines.push(
        "",
        `### Issue ${index + 1}: [${issue.severity.toUpperCase()}] ${issue.wcagCriterion} (\`${issue.ruleId}\`)`,
        `- **Problem**: ${issue.message}`,
        issue.selectorHint ? `- **Selector Hint**: \`${issue.selectorHint}\`` : "",
        issue.snippet ? `- **Observed DOM Snippet**: \`${issue.snippet}\`` : "",
        `- **Recommended Code Fix**: ${RULE_FIX_GUIDANCE[issue.ruleId]}`
      );
    });
  }

  lines.push(
    "",
    "## Objective 3 — Post-Fix Verification & Coverage Guardrail",
    "1. Run typecheck, unit tests, and build to ensure zero regressions.",
    "2. Verify keyboard tab order, visible `:focus-visible` outlines, and color contrast manually.",
    `3. Keep in mind: ${report.wcag.disclaimer}`,
    ""
  );

  return lines.filter((line, idx, arr) => !(line === "" && arr[idx - 1] === "")).join("\n");
}
