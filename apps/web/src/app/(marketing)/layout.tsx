import type { Metadata } from "next";
import { getSiteOrigin } from "@/lib/site-config";
import "../globals.css";

const siteOrigin = getSiteOrigin();

export const metadata: Metadata = {
  metadataBase: new URL(siteOrigin),
  title: {
    default: "SiteReady AI — Stateless llms.txt v2.1 Generator & WCAG 2.2 AA Auditor",
    template: "%s | SiteReady AI",
  },
  description:
    "Instant, 100% stateless llms.txt (Nov 2026 llmstxt.org v2.1) generator and automated WCAG 2.2 AA DOM accessibility checker on Cloudflare Workers with zero database persistence.",
  keywords: [
    "llms.txt generator",
    "llmstxt.org v2.1",
    "llms.txt validator",
    "WCAG 2.2 AA checker",
    "automated accessibility audit",
    "AI readiness audit",
    "GEO optimization",
    "MCP server accessibility",
    "SiteReady AI",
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
    siteName: "SiteReady AI",
    title: "SiteReady AI — Stateless llms.txt v2.1 & WCAG 2.2 AA DOM Auditor",
    description:
      "Generate sanitized Nov 2026 v2.1 llms.txt files and run deterministic WCAG 2.2 AA DOM checks in seconds. Zero databases, SSRF-guarded, MCP-ready.",
    images: [
      {
        url: "/og-card.jpg",
        width: 1200,
        height: 675,
        alt: "SiteReady AI — Stateless llms.txt v2.1 & WCAG 2.2 AA DOM Auditor",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: "SiteReady AI — Stateless llms.txt v2.1 & WCAG 2.2 AA DOM Auditor",
    description:
      "Free stateless llms.txt v2.1 preview + 6 deterministic WCAG 2.2 AA DOM checks. Unlock full Fix-Pack + Cursor/Claude Code auto-fix prompt.",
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
