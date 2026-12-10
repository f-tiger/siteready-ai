import type { Metadata } from "next";
import { CheckCircle2, FileCode2, ShieldAlert } from "lucide-react";
import { AuditScannerWidget } from "@/components/AuditScannerWidget";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";

export const metadata: Metadata = {
  title: "Free llms.txt Generator (Nov 2026 llmstxt.org v2.1 Spec)",
  description:
    "Generate a sanitized, Markdown-injection-safe llms.txt file strictly following the Nov 2026 llmstxt.org v2.1 specification with relative same-origin links and zero deprecated ## Optional sections.",
  alternates: {
    canonical: "/llms-txt-generator",
  },
};

export default function LlmsTxtGeneratorPage() {
  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-5xl px-6 py-12 space-y-14">
        <section className="text-center space-y-4 max-w-3xl mx-auto">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-300 text-xs font-medium">
            <FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />
            Nov 2026 llmstxt.org v2.1 Compliant
          </div>
          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white">
            Free Stateless llms.txt Generator
          </h1>
          <p className="text-slate-400 text-base sm:text-lg">
            Crawl any public page in seconds to build a clean, injection-sanitized{" "}
            <code className="text-indigo-300">llms.txt</code> index structured for AI coding agents,
            ChatGPT Search, Claude, and Perplexity.
          </p>
        </section>

        <section aria-label="llms.txt URL Generator">
          <AuditScannerWidget buttonLabel="Generate llms.txt Preview" />
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-6" aria-labelledby="spec-heading">
          <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-4">
            <h2 id="spec-heading" className="text-xl font-bold text-white flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-emerald-400" aria-hidden="true" />
              Nov 2026 v2.1 Specification Checklist
            </h2>
            <ul className="space-y-2.5 text-sm text-slate-300">
              <li>
                <strong className="text-white">1. Root Title &amp; Summary:</strong> Starts with{" "}
                <code># Title</code> followed by a concise <code>&gt; Summary</code> blockquote.
              </li>
              <li>
                <strong className="text-white">2. Explicit Origin Declaration:</strong> Includes{" "}
                <code>Base URL: https://yourdomain.com</code> so agents resolve paths unambiguously.
              </li>
              <li>
                <strong className="text-white">3. Verified Relative Links:</strong> Groups verified
                same-origin paths under descriptive <code>## Documentation</code>,{" "}
                <code>## Product</code>, and <code>## Company and Policies</code> headings.
              </li>
              <li>
                <strong className="text-white">4. No Deprecated Optional Bucket:</strong> Never
                emits legacy <code>## Optional</code> sections that cause modern agent parsers to
                skip primary routes.
              </li>
            </ul>
          </div>

          <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-4">
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-indigo-400" aria-hidden="true" />
              Built-In Markdown Injection &amp; SSRF Hardening
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Naive scrapers copy raw HTML link titles straight into Markdown, allowing untrusted
              DOM strings containing <code>[</code>, <code>]</code>, <code>(</code>, <code>)</code>,
              or <code>#</code> to spoof links or inject prompt headers.
            </p>
            <p className="text-sm text-slate-300 leading-relaxed">
              SiteReady AI strips control characters, escapes Markdown delimiters, verifies every
              href against the canonical origin, and enforces strict SSRF network blocks before
              parsing a single byte.
            </p>
          </div>
        </section>
      </main>

      <SiteFooter />
    </div>
  );
}
