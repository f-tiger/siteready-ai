import type { Metadata } from "next";
import { getSiteOrigin } from "@/lib/site-config";
import "../globals.css";

const siteOrigin = getSiteOrigin();

export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin),
  applicationName: "SiteReady AI",
  title: {
    default:
      "SiteReady AI (by AGI Scorecard) — AI-Agent Readiness, llms.txt v2.1 & WCAG 2.2 AA Checker",
    template: "%s | SiteReady AI",
  },
  description:
    "SiteReady AI (official AGI Scorecard tool): check your site's AI-agent readiness, generate Nov 2026 llmstxt.org v2.1 llms.txt files, run deterministic WCAG 2.2 AA DOM checks (~35% automated coverage; not legal advice), and verify EU Battery Passport GS1 QR compliance.",
  keywords: [
    "SiteReady",
    "SiteReady AI",
    "SiteReady AGI Scorecard",
    "AI agent readiness checker",
    "check site AI readiness",
    "website AI readiness score",
    "site ready for AI agents",
    "llms.txt generator",
    "llmstxt.org v2.1",
    "llms.txt validator",
    "WCAG 2.2 AA checker",
    "automated accessibility audit",
    "GEO optimization",
    "MCP server accessibility",
    "EU Battery Passport QR generator",
    "BFSG Barrierefreiheitserklärung Generator",
  ],
  alternates: {
    canonical: siteOrigin,
    types: {
      "application/rss+xml": "/feed.xml",
    },
  },
  openGraph: {
    type: "website",
    url: siteOrigin,
    siteName: "SiteReady AI (by AGI Scorecard)",
    title:
      "SiteReady AI (by AGI Scorecard) — AI-Agent Readiness, llms.txt v2.1 & WCAG 2.2 AA Checker",
    description:
      "Check whether ChatGPT, Perplexity, Claude & coding agents can read your site. Instant stateless llms.txt v2.1 generator, WCAG 2.2 AA DOM auditor, and remote MCP server.",
    images: [
      {
        url: "/og-card.jpg",
        width: 1200,
        height: 675,
        alt: "SiteReady AI (by AGI Scorecard) — AI-Agent Readiness, llms.txt v2.1 & WCAG 2.2 AA Auditor",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title:
      "SiteReady AI (by AGI Scorecard) — Check Your Site's AI-Agent & WCAG 2.2 Readiness",
    description:
      "Free stateless AI-agent readiness scan: Nov 2026 llms.txt v2.1 preview + 6 deterministic WCAG 2.2 AA DOM checks + Cursor/Claude Code Fix-Pack.",
    images: ["/og-card.jpg"],
  },
};

import { FleetGa4Bridge } from "@/components/FleetGa4Bridge";
import { SiteReadyAnalytics } from "@/components/SiteReadyAnalytics";

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-950 text-slate-100 antialiased selection:bg-indigo-500/30">
        <FleetGa4Bridge />
        <SiteReadyAnalytics />
        {children}
      </body>
    </html>
  );
}
