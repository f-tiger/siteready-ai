import type { Metadata } from "next";
import "../globals.css";

/**
 * Isolated Cookie-Free & Analytics-Free Root Layout for Statutory EU Battery Passports
 * Regulation (EU) 2023/1542 & GDPR Art. 5(1)(c) Data Minimisation
 *
 * Documented AGENTS.md customer-document privacy exception:
 * - Zero tracking scripts (no GA4 / gtag.js / FleetGa4Bridge)
 * - Zero Set-Cookie / localStorage beacons
 * - Zero external Google Fonts (system sans-serif stack only)
 */
export const metadata: Metadata = {
  title: {
    default: "EU Digital Battery Passport — Regulation (EU) 2023/1542",
    template: "%s | EU Digital Battery Passport",
  },
  description:
    "Statutory EU Battery Regulation (EU) 2023/1542 Annex VI & Annex XIII Digital Product Passport served from EU-Central edge storage with zero tracking cookies.",
  robots: {
    index: true,
    follow: true,
  },
};

export default function DppCookieFreeRootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-white text-slate-900 font-sans antialiased">
        {children}
      </body>
    </html>
  );
}
