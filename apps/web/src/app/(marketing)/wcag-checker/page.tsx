import type { Metadata } from "next";
import { AlertTriangle, CheckCircle2 } from "lucide-react";
import { WCAG_AUTOMATED_DISCLAIMER } from "@siteready/core-audit";
import { AuditScannerWidget } from "@/components/AuditScannerWidget";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";

export const metadata: Metadata = {
  title: "Free Automated WCAG 2.2 AA DOM Checker",
  description:
    "Run 6 deterministic WCAG 2.2 AA HTML DOM checks (html-lang, img-alt, heading-hierarchy, form-labels, landmark-roles, link-text) in seconds with transparent ~35% automated coverage boundaries.",
  alternates: {
    canonical: "/wcag-checker",
  },
};

const RULES_OVERVIEW = [
  {
    id: "html-lang",
    criterion: "WCAG 2.2 AA 3.1.1 Language of Page",
    detail: "Verifies that the root <html> element declares a valid non-empty BCP 47 lang tag.",
  },
  {
    id: "img-alt",
    criterion: "WCAG 2.2 AA 1.1.1 Non-text Content",
    detail:
      "Flags informative <img> elements missing alt attributes or containing whitespace-only alt strings.",
  },
  {
    id: "heading-hierarchy",
    criterion: "WCAG 2.2 AA 1.3.1 / 2.4.6 Headings and Labels",
    detail:
      "Checks for a primary <h1> heading and flags skipped heading levels (such as jumping from <h1> to <h3>).",
  },
  {
    id: "form-labels",
    criterion: "WCAG 2.2 AA 1.3.1 / 3.3.2 Labels or Instructions",
    detail:
      "Ensures interactive <input>, <select>, and <textarea> controls have programmatic labels.",
  },
  {
    id: "landmark-roles",
    criterion: "WCAG 2.2 AA 1.3.1 / 2.4.1 Bypass Blocks & Landmarks",
    detail:
      "Verifies semantic <main> and navigation/banner landmarks for assistive technology navigation.",
  },
  {
    id: "link-text",
    criterion: "WCAG 2.2 AA 2.4.4 Link Purpose (In Context)",
    detail:
      "Detects empty anchors and ambiguous link labels like 'click here' or 'read more' without accessible names.",
  },
];

export default function WcagCheckerPage() {
  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-5xl px-6 py-12 space-y-14">
        <section className="text-center space-y-4 max-w-3xl mx-auto">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs font-medium">
            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
            Deterministic HTML DOM Inspection · Zero False Compliance Claims
          </div>
          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white">
            Automated WCAG 2.2 AA DOM Checker
          </h1>
          <p className="text-slate-400 text-base sm:text-lg">
            Catch high-impact HTML accessibility regressions before shipping — and export a
            ready-to-paste Cursor / Claude Code remediation prompt when issues appear.
          </p>
        </section>

        <section aria-label="WCAG 2.2 AA URL Scanner">
          <AuditScannerWidget buttonLabel="Run WCAG 2.2 DOM Audit" />
        </section>

        <section className="space-y-6" aria-labelledby="rules-heading">
          <h2 id="rules-heading" className="text-2xl font-bold text-white">
            6 Deterministic WCAG 2.2 AA DOM Rules Checked
          </h2>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {RULES_OVERVIEW.map((rule) => (
              <div
                key={rule.id}
                className="p-5 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-2"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-white">{rule.criterion}</span>
                  <code className="text-xs px-2 py-0.5 rounded bg-slate-950 border border-slate-800 text-indigo-300">
                    {rule.id}
                  </code>
                </div>
                <p className="text-xs text-slate-300 leading-relaxed">{rule.detail}</p>
              </div>
            ))}
          </div>
        </section>

        <div className="p-5 rounded-2xl bg-amber-500/10 border border-amber-500/25 text-amber-200 text-xs flex items-start gap-3">
          <AlertTriangle className="h-5 w-5 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
          <p>{WCAG_AUTOMATED_DISCLAIMER}</p>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
