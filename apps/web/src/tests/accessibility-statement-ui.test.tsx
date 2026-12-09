import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WCAG_AUTOMATED_DISCLAIMER, auditWcagHtml, generateLlmsTxt } from "@siteready/core-audit";
import type { SiteAuditReport } from "@siteready/core-audit";
import { PreviewResultView } from "@/components/PreviewResultView";
import { FullReportView } from "@/components/FullReportView";
import type { TruncatedAuditPreview } from "@/lib/preview";

const SAMPLE_PREVIEW: TruncatedAuditPreview = {
  url: "https://shop-muster.de/",
  origin: "https://shop-muster.de",
  auditedAt: "2026-12-09T02:00:00.000Z",
  htmlByteLength: 640,
  llmsTxtPreview: {
    specVersion: "2.1-nov-2026",
    title: "Shop Muster",
    summary: "German e-commerce shop",
    baseUrl: "https://shop-muster.de",
    sections: ["Products"],
    linkCount: 3,
    truncatedContent: "# Shop Muster\n\n> German e-commerce shop\n\nBase URL: https://shop-muster.de\n",
    isTruncated: false,
  },
  wcagPreview: {
    standard: "WCAG 2.2 AA (Automated DOM Subset)",
    passedChecks: 5,
    totalChecks: 6,
    ruleSummaries: [],
    issueCounts: { errors: 1, warnings: 0 },
    sampleIssues: [
      {
        ruleId: "img-alt",
        wcagCriterion: "1.1.1 Non-text Content",
        severity: "error",
        message: "Image missing alt text.",
      },
    ],
    hiddenIssueCount: 0,
    disclaimer: WCAG_AUTOMATED_DISCLAIMER,
  },
};

describe("BFSG § 14 / EN 301 549 v4.1.1 UI integration", () => {
  it("renders the locked DE/EN BFSG § 14 preview card in PreviewResultView", () => {
    const html = renderToStaticMarkup(<PreviewResultView preview={SAMPLE_PREVIEW} />);
    expect(html).toContain("BFSG § 14");
    expect(html).toContain("EN 301 549 v4.1.1");
    expect(html).toContain("barrierefreiheitserklaerung.html");
    expect(html).toContain("accessibility-statement.html");
    expect(html).toContain("shop-muster.de");
  });

  it("renders bilingual copy and .html / .md download actions in FullReportView", () => {
    const rawHtml = `<html lang="de"><head><title>Shop Muster</title></head><body><main><h1>Shop Muster</h1><img src="/a.png" /></main></body></html>`;
    const report: SiteAuditReport = {
      url: "https://shop-muster.de/",
      origin: "https://shop-muster.de",
      auditedAt: "2026-12-09T02:00:00.000Z",
      htmlByteLength: rawHtml.length,
      llmsTxt: generateLlmsTxt(rawHtml, "https://shop-muster.de"),
      wcag: auditWcagHtml(rawHtml),
    };

    const html = renderToStaticMarkup(<FullReportView report={report} />);
    expect(html).toContain("Deutsch · BFSG § 14");
    expect(html).toContain("English · EU EAA");
    expect(html).toContain("Copy HTML");
    expect(html).toContain("Copy Markdown");
    expect(html).toContain("Download barrierefreiheitserklaerung.html");
    expect(html).toContain("Download barrierefreiheitserklaerung.md");
  });
});
