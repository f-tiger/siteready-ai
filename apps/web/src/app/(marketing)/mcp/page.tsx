import type { Metadata } from "next";
import Link from "next/link";
import { AlertTriangle, CheckCircle2, Terminal } from "lucide-react";
import { WCAG_AUTOMATED_DISCLAIMER } from "@siteready/core-audit";
import { SiteFooter, SiteHeader } from "@/components/SiteChrome";

export const metadata: Metadata = {
  title: "MCP Server for Cursor, Claude Desktop & Windsurf",
  description:
    "Install @siteready/mcp-server to run SSRF-guarded Nov 2026 llms.txt v2.1 generation and WCAG 2.2 AA automated DOM audits directly inside Cursor, Claude Desktop, or Windsurf.",
  alternates: {
    canonical: "/mcp",
  },
};

const REMOTE_MCP_SNIPPET = `{
  "mcpServers": {
    "siteready-ai": {
      "url": "https://siteready.agiscorecard.com/api/mcp"
    }
  }
}`;

const MCP_CONFIG_SNIPPET = `{
  "mcpServers": {
    "siteready-ai-local": {
      "command": "node",
      "args": ["/absolute/path/to/siteready-ai/packages/mcp-server/dist/index.js"]
    }
  }
}`;

export default function McpPage() {
  return (
    <div className="min-h-screen flex flex-col">
      <SiteHeader />

      <main className="flex-1 mx-auto w-full max-w-5xl px-6 py-12 space-y-12">
        <section className="space-y-4 max-w-3xl">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-amber-500/10 border border-amber-500/25 text-amber-300 text-xs font-medium">
            <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
            Model Context Protocol · Zero-Install Remote HTTP &amp; Open-Source Stdio
          </div>
          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white">
            SiteReady AI MCP Server
          </h1>
          <p className="text-slate-400 text-base sm:text-lg">
            Equip Cursor, Claude Desktop, Claude Code, and Windsurf with deterministic{" "}
            <code className="text-indigo-300">audit_site_readiness</code>,{" "}
            <code className="text-indigo-300">preview_llms_txt</code>, and{" "}
            <code className="text-indigo-300">get_fix_pack_options</code> tools powered by our
            stateless SSRF-guarded engine (<code className="text-emerald-300">io.github.f-tiger/siteready-ai</code>).
          </p>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-6" aria-labelledby="tools-heading">
          <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-3">
            <h2 id="tools-heading" className="text-lg font-semibold text-white flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-indigo-400" aria-hidden="true" />
              Tool 1: <code>audit_site_readiness</code>
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Fetches any public HTTP(S) URL through <code>url-guard.ts</code> (6s timeout, 1.5MB
              cap, RFC1918/loopback blocked) and returns all 6 automated WCAG 2.2 AA DOM checks,
              exact selector findings, <code>llms.txt</code> link count, and a prefilled{" "}
              <strong>$9.90</strong> Fix-Pack link.
            </p>
          </div>

          <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-3">
            <h2 className="text-lg font-semibold text-white flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-emerald-400" aria-hidden="true" />
              Tool 2: <code>preview_llms_txt</code>
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Extracts verified same-origin links, strips control characters, escapes{" "}
              <code>[ ] ( ) #</code> against Markdown injection, and outputs a clean Nov 2026{" "}
              <code>llmstxt.org</code> v2.1 preview without deprecated{" "}
              <code>## Optional</code> sections.
            </p>
          </div>
        </section>

        <section className="p-6 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-4">
          <h2 className="text-xl font-bold text-white">Option 1 (Recommended): Zero-Install Remote HTTP MCP</h2>
          <p className="text-sm text-slate-300">
            No clone or API key required. Paste our hosted Streamable-HTTP endpoint directly into{" "}
            <code>.cursor/mcp.json</code>, Claude Code, or Windsurf:
          </p>
          <pre className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 overflow-x-auto font-mono">
            {REMOTE_MCP_SNIPPET}
          </pre>

          <h3 className="text-base font-semibold text-white pt-2">Option 2: Self-Hosted Local Stdio Server</h3>
          <p className="text-sm text-slate-300">
            Clone and build{" "}
            <a
              href="https://github.com/f-tiger/siteready-ai"
              target="_blank"
              rel="noopener noreferrer"
              className="text-indigo-300 underline"
            >
              github.com/f-tiger/siteready-ai
            </a>{" "}
            with <code>pnpm install &amp;&amp; pnpm build</code>, then configure stdio:
          </p>
          <pre className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 overflow-x-auto font-mono">
            {MCP_CONFIG_SNIPPET}
          </pre>
          <p className="text-xs text-slate-400">
            Need full exports or multi-domain license keys? Visit{" "}
            <Link href="/pricing" className="text-indigo-300 underline">
              Pricing ($9.90 / $29 / $99)
            </Link>{" "}
            or read the machine-readable{" "}
            <a href="/pricing.md" className="text-indigo-300 underline">
              /pricing.md
            </a>{" "}
            spec.
          </p>
        </section>

        <div className="p-4 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-200 text-xs flex items-start gap-2.5">
          <AlertTriangle className="h-4 w-4 text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
          <p>{WCAG_AUTOMATED_DISCLAIMER}</p>
        </div>
      </main>

      <SiteFooter />
    </div>
  );
}
