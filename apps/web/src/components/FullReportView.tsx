"use client";

import { useState } from "react";
import {
  AlertTriangle,
  Award,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileCode2,
  Sparkles,
} from "lucide-react";
import type { SiteAuditReport } from "@siteready/core-audit";
import { buildAiFixPrompt } from "@/lib/fix-prompt";
import { buildBadgeEmbedSnippets } from "@/lib/badge";
import { BuilderToolkitStrip } from "./BuilderToolkitStrip";

function triggerDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

function buildMarkdownReport(report: SiteAuditReport): string {
  const lines = [
    `# SiteReady AI Full Audit Report`,
    "",
    `- **Audited URL**: ${report.url}`,
    `- **Audited At**: ${report.auditedAt}`,
    `- **Automated WCAG 2.2 AA Checks Passed**: ${report.wcag.passedChecks} / ${report.wcag.totalChecks}`,
    `- **Errors**: ${report.wcag.issueCounts.errors} | **Warnings**: ${report.wcag.issueCounts.warnings}`,
    "",
    `> ${report.wcag.disclaimer}`,
    "",
    "## WCAG 2.2 AA Automated Findings",
    "",
  ];

  if (report.wcag.issues.length === 0) {
    lines.push("No errors or warnings detected across the automated DOM checks.");
  } else {
    for (const issue of report.wcag.issues) {
      lines.push(
        `- **[${issue.severity.toUpperCase()}] ${issue.wcagCriterion}** (\`${issue.ruleId}\`): ${issue.message}`
      );
    }
  }

  lines.push(
    "",
    "## Generated llms.txt (Nov 2026 v2.1)",
    "",
    "```markdown",
    report.llmsTxt.content,
    "```",
    "",
    "## AI Coding Assistant Fix Prompt",
    "",
    "```markdown",
    buildAiFixPrompt(report),
    "```",
    ""
  );
  return lines.join("\n");
}

/** Full unlocked Fix-Pack view shared by /report (checkout) and /unlock (license). */
export function FullReportView({ report }: { report: SiteAuditReport }) {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  async function copyToClipboard(key: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey(null), 2200);
    } catch {
      // Ignore clipboard failures
    }
  }

  const aiFixPrompt = buildAiFixPrompt(report);
  const badge = buildBadgeEmbedSnippets(report.url);

  return (
    <>
    <section className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 p-6 rounded-2xl bg-slate-900/70 border border-slate-800">
      <div>
        <h1 className="text-2xl font-bold text-white">{report.llmsTxt.title}</h1>
        <p className="text-sm text-slate-400 mt-1">{report.url}</p>
      </div>
      <div className="flex flex-wrap gap-2.5">
        <button
          type="button"
          onClick={() =>
            triggerDownload("llms.txt", report.llmsTxt.content, "text/plain;charset=utf-8")
          }
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-sm font-semibold cursor-pointer"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          Download llms.txt
        </button>
        <button
          type="button"
          onClick={() =>
            triggerDownload("ai-fix-prompt.md", aiFixPrompt, "text/markdown;charset=utf-8")
          }
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-semibold cursor-pointer"
        >
          <Sparkles className="h-4 w-4" aria-hidden="true" />
          AI Fix Prompt
        </button>
        <button
          type="button"
          onClick={() =>
            triggerDownload(
              "wcag-report.json",
              JSON.stringify(report.wcag, null, 2),
              "application/json;charset=utf-8"
            )
          }
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-medium cursor-pointer"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          WCAG JSON
        </button>
        <button
          type="button"
          onClick={() =>
            triggerDownload(
              "siteready-report.md",
              buildMarkdownReport(report),
              "text/markdown;charset=utf-8"
            )
          }
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-sm font-medium cursor-pointer"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          Full Markdown
        </button>
      </div>
    </section>

    {/* AI Coding Assistant Auto-Remediation Prompt */}
    <section className="p-6 rounded-2xl bg-indigo-950/35 border border-indigo-500/35 space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold text-white flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-indigo-400" aria-hidden="true" />
            Cursor / Claude Code / Windsurf Auto-Fix Prompt
          </h2>
          <p className="text-xs text-slate-300 mt-1">
            Paste this prompt directly into your AI coding assistant to deploy{" "}
            <code>/llms.txt</code> and fix all detected DOM issues automatically.
          </p>
        </div>
        <button
          type="button"
          onClick={() => copyToClipboard("prompt", aiFixPrompt)}
          className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-indigo-500 hover:bg-indigo-400 text-white text-xs font-semibold cursor-pointer shrink-0"
        >
          {copiedKey === "prompt" ? (
            <Check className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Copy className="h-4 w-4" aria-hidden="true" />
          )}
          {copiedKey === "prompt" ? "Copied Prompt!" : "Copy AI Fix Prompt"}
        </button>
      </div>
      <pre className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 overflow-x-auto whitespace-pre-wrap font-mono max-h-80 overflow-y-auto">
        {aiFixPrompt}
      </pre>
    </section>

    <section className="p-6 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-lg font-semibold text-white flex items-center gap-2">
          <FileCode2 className="h-5 w-5 text-indigo-400" aria-hidden="true" />
          Complete llms.txt (Nov 2026 v2.1)
        </h2>
        <button
          type="button"
          onClick={() => copyToClipboard("llms", report.llmsTxt.content)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-medium cursor-pointer"
        >
          {copiedKey === "llms" ? (
            <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
          ) : (
            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
          )}
          {copiedKey === "llms" ? "Copied" : "Copy llms.txt"}
        </button>
      </div>
      <pre className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 overflow-x-auto whitespace-pre-wrap font-mono">
        {report.llmsTxt.content}
      </pre>
    </section>

    <section className="p-6 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-4">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold text-white flex items-center gap-2">
          <CheckCircle2 className="h-5 w-5 text-emerald-400" aria-hidden="true" />
          Complete WCAG 2.2 AA Automated DOM Report ({report.wcag.passedChecks}/
          {report.wcag.totalChecks} checks passed)
        </h2>
      </div>

      {report.wcag.issues.length === 0 ? (
        <p className="text-sm text-emerald-300">
          All 6 automated DOM checks passed with zero errors or warnings.
        </p>
      ) : (
        <ul className="space-y-3">
          {report.wcag.issues.map((issue, idx) => (
            <li
              key={`${issue.ruleId}-${idx}`}
              className="p-4 rounded-xl bg-slate-950 border border-slate-800 space-y-1.5"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-sm font-semibold text-white">
                  {issue.wcagCriterion}
                </span>
                <span
                  className={`text-xs px-2 py-0.5 rounded-full font-medium ${
                    issue.severity === "error"
                      ? "bg-rose-500/15 text-rose-300"
                      : "bg-amber-500/15 text-amber-300"
                  }`}
                >
                  {issue.severity}
                </span>
              </div>
              <p className="text-xs text-slate-300">{issue.message}</p>
              {issue.snippet && (
                <code className="block text-xs text-slate-400 bg-slate-900 px-2.5 py-1.5 rounded-lg overflow-x-auto">
                  {issue.snippet}
                </code>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>

    {badge && (
      <section className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-white flex items-center gap-2">
            <Award className="h-5 w-5 text-emerald-400" aria-hidden="true" />
            Show Off Your AI-Readiness &amp; Accessibility Badge
          </h2>
          <img
            src={`/api/badge?url=${encodeURIComponent(`https://${badge.domain}`)}`}
            alt={`SiteReady AI live badge for ${badge.domain}`}
            className="h-5"
          />
        </div>
        <p className="text-xs text-slate-400">
          After applying fixes, embed this live badge in your GitHub README or site footer:
        </p>
        <div className="flex items-center gap-2">
          <code className="flex-1 p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-300 overflow-x-auto whitespace-nowrap">
            {badge.markdown}
          </code>
          <button
            type="button"
            onClick={() => copyToClipboard("badge", badge.markdown)}
            className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-100 text-xs font-medium cursor-pointer shrink-0"
          >
            {copiedKey === "badge" ? (
              <Check className="h-3.5 w-3.5 text-emerald-400" aria-hidden="true" />
            ) : (
              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {copiedKey === "badge" ? "Copied!" : "Copy Markdown"}
          </button>
        </div>
      </section>
    )}

    <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-200 text-xs flex items-start gap-2.5">
      <AlertTriangle
        className="h-4 w-4 text-amber-400 shrink-0 mt-0.5"
        aria-hidden="true"
      />
      <p>{report.wcag.disclaimer}</p>
    </div>

    <BuilderToolkitStrip />
    </>
  );
}
