import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "SiteReady AI — Stateless llms.txt v2.1 & WCAG 2.2 AA Auditor",
  description:
    "Instant, 100% stateless llms.txt (Nov 2026 v2.1) generation and automated WCAG 2.2 AA DOM checks with zero database persistence.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-slate-950 text-slate-100 antialiased selection:bg-indigo-500/30">
        {children}
      </body>
    </html>
  );
}
