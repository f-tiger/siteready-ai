import Link from "next/link";
import { ShieldCheck } from "lucide-react";

export function SiteHeader() {
  return (
    <header className="border-b border-slate-800/80 bg-slate-950/85 backdrop-blur sticky top-0 z-30">
      <div className="mx-auto max-w-6xl px-6 py-4 flex flex-wrap items-center justify-between gap-4">
        <Link href="/" className="flex items-center gap-2.5 group">
          <ShieldCheck
            className="h-6 w-6 text-indigo-400 group-hover:text-indigo-300 transition"
            aria-hidden="true"
          />
          <span className="font-semibold tracking-tight text-lg text-white">SiteReady AI</span>
          <span className="hidden sm:inline-block text-[11px] font-medium px-2 py-0.5 rounded-full bg-slate-900 border border-slate-800 text-slate-300">
            Zero-DB Edge
          </span>
        </Link>

        <nav aria-label="Primary Navigation" className="flex flex-wrap items-center gap-4 sm:gap-6 text-sm">
          <Link href="/llms-txt-generator" className="text-slate-300 hover:text-white transition">
            llms.txt Generator
          </Link>
          <Link href="/wcag-checker" className="text-slate-300 hover:text-white transition">
            WCAG 2.2 Checker
          </Link>
          <Link href="/benchmarks" className="text-slate-300 hover:text-white transition">
            Live Benchmarks
          </Link>
          <Link href="/pricing" className="text-slate-300 hover:text-white transition">
            Pricing
          </Link>
          <Link
            href="/mcp"
            className="px-3 py-1.5 rounded-lg bg-indigo-500/15 border border-indigo-500/30 text-indigo-200 hover:bg-indigo-500/25 transition font-medium"
          >
            MCP Server
          </Link>
        </nav>
      </div>
    </header>
  );
}

export function SiteFooter() {
  return (
    <footer className="border-t border-slate-800/80 py-8 text-xs text-slate-400 bg-slate-950">
      <div className="mx-auto max-w-6xl px-6 flex flex-col md:flex-row items-center justify-between gap-4">
        <div className="text-center md:text-left space-y-1">
          <p className="text-slate-300 font-medium">
            SiteReady AI · 100% Stateless TypeScript Monorepo · Zero Databases
          </p>
          <p className="text-slate-500">
            Deployed on Cloudflare Workers · Merchant-of-Record Checkout via Creem (7-day refund guarantee)
          </p>
        </div>

        <nav aria-label="Footer Resources and Legal" className="flex flex-wrap items-center justify-center gap-4">
          <Link href="/llms-txt-generator" className="hover:text-slate-200 transition">
            llms.txt v2.1 Spec Tool
          </Link>
          <Link href="/wcag-checker" className="hover:text-slate-200 transition">
            WCAG 2.2 DOM Audit
          </Link>
          <Link href="/benchmarks" className="hover:text-slate-200 transition">
            Web Benchmarks
          </Link>
          <Link href="/mcp" className="hover:text-slate-200 transition">
            Cursor &amp; Claude MCP
          </Link>
          <a href="/llms.txt" className="hover:text-slate-200 transition">
            Official llms.txt
          </a>
          <a href="/feed.xml" className="hover:text-slate-200 transition">
            RSS Feed
          </a>
          <Link href="/pricing" className="hover:text-slate-200 transition">
            Pricing
          </Link>
          <Link href="/unlock" className="hover:text-slate-200 transition">
            License Unlock
          </Link>
          <Link href="/terms" className="hover:text-slate-200 transition">
            Terms &amp; Refund Policy
          </Link>
          <Link href="/privacy" className="hover:text-slate-200 transition">
            Privacy Policy
          </Link>
        </nav>
      </div>
    </footer>
  );
}
