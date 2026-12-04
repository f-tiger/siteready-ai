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

const MCP_CONFIG_SNIPPET = `{
  "mcpServers": {
    "siteready-ai": {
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
            Model Context Protocol · Open-Source TypeScript Server
          </div>
          <h1 className="text-3xl sm:text-5xl font-bold tracking-tight text-white">
            SiteReady AI MCP Server
          </h1>
          <p className="text-slate-400 text-base sm:text-lg">
            Equip Cursor, Claude Desktop, Claude Code, and Windsurf with deterministic{" "}
            <code className="text-indigo-300">audit_site</code> and{" "}
            <code className="text-indigo-300">generate_llms_txt</code> tools powered by our
            stateless SSRF-guarded engine.
          </p>
        </section>

        <section className="grid grid-cols-1 md:grid-cols-2 gap-6" aria-labelledby="tools-heading">
          <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-3">
            <h2 id="tools-heading" className="text-lg font-semibold text-white flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-indigo-400" aria-hidden="true" />
              Tool 1: <code>audit_site</code>
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Fetches any public HTTP(S) URL through <code>url-guard.ts</code> (6s timeout, 1.5MB
              cap, RFC1918/loopback blocked) and returns a structured JSON report with all 6
              automated WCAG 2.2 AA DOM checks plus a complete Nov 2026 v2.1{" "}
              <code>llms.txt</code>.
            </p>
          </div>

          <div className="p-6 rounded-2xl bg-slate-900/60 border border-slate-800 space-y-3">
            <h2 className="text-lg font-semibold text-white flex items-center gap-2">
              <CheckCircle2 className="h-5 w-5 text-emerald-400" aria-hidden="true" />
              Tool 2: <code>generate_llms_txt</code>
            </h2>
            <p className="text-sm text-slate-300 leading-relaxed">
              Extracts verified same-origin links, strips control characters, escapes{" "}
              <code>[ ] ( ) #</code> against Markdown injection, and outputs a clean Nov 2026{" "}
              <code>llmstxt.org</code> v2.1 document without deprecated{" "}
              <code>## Optional</code> sections.
            </p>
          </div>
        </section>

        <section className="p-6 rounded-2xl bg-slate-900/70 border border-slate-800 space-y-4">
          <h2 className="text-xl font-bold text-white">Quickstart Configuration</h2>
          <p className="text-sm text-slate-300">
            1. Clone and build{" "}
            <a
              href="https://github.com/f-tiger/siteready-ai"
              target="_blank"
              rel="noopener noreferrer"
              className="text-indigo-300 underline"
            >
              github.com/f-tiger/siteready-ai
            </a>{" "}
            with <code>pnpm install &amp;&amp; pnpm build</code>.
          </p>
          <p className="text-sm text-slate-300">
            2. Add the stdio server to your Cursor (<code>.cursor/mcp.json</code>) or Claude Desktop
            configuration:
          </p>
          <pre className="p-4 rounded-xl bg-slate-950 border border-slate-800 text-xs text-slate-200 overflow-x-auto font-mono">
            {MCP_CONFIG_SNIPPET}
          </pre>
          <p className="text-xs text-slate-400">
            Prefer zero local setup? Use our{" "}
            <Link href="/" className="text-indigo-300 underline">
              hosted stateless web scanner and Fix-Pack exporter
            </Link>{" "}
            in your browser.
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
