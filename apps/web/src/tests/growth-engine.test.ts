import { describe, expect, it } from "vitest";
import type { SiteAuditReport } from "@siteready/core-audit";
import { WCAG_AUTOMATED_DISCLAIMER } from "@siteready/core-audit";
import { buildSiteReadyLlmsTxt } from "@/lib/site-llms-txt";
import { buildAiFixPrompt } from "@/lib/fix-prompt";
import { buildBadgeEmbedSnippets, renderAuditBadgeSvg } from "@/lib/badge";
import { normalizeDomainSlug } from "@/lib/site-config";
import { GET as getBadgeRoute } from "@/app/api/badge/route";

describe("growth & marketing engine utilities", () => {
  it("buildSiteReadyLlmsTxt strictly complies with Nov 2026 llmstxt.org v2.1", () => {
    const content = buildSiteReadyLlmsTxt("https://siteready.agiscorecard.com");
    expect(content.startsWith("# ")).toBe(true);
    expect(content).toContain("\n> ");
    expect(content).toContain("\nBase URL: https://siteready.agiscorecard.com\n");
    expect(content).toContain("## Product");
    expect(content).toContain("(/llms-txt-generator)");
    expect(content).toContain("(/wcag-checker)");
    expect(content).not.toMatch(/^##\s+Optional/im);
  });

  it("buildAiFixPrompt includes ground-truth WCAG issues, llms.txt, and 35% disclaimer", () => {
    const sampleReport: SiteAuditReport = {
      url: "https://example.com/",
      origin: "https://example.com",
      auditedAt: "2026-12-03T16:00:00.000Z",
      htmlByteLength: 512,
      llmsTxt: {
        specVersion: "2.1-nov-2026",
        title: "Example Domain",
        summary: "Example summary",
        baseUrl: "https://example.com",
        sections: [],
        linkCount: 0,
        content: "# Example Domain\n\n> Example summary\n\nBase URL: https://example.com\n",
      },
      wcag: {
        standard: "WCAG 2.2 AA (Automated DOM Subset)",
        checksRun: [
          "html-lang",
          "img-alt",
          "heading-hierarchy",
          "form-labels",
          "landmark-roles",
          "link-text",
        ],
        passedChecks: 5,
        totalChecks: 6,
        ruleSummaries: [],
        issueCounts: { errors: 1, warnings: 0 },
        issues: [
          {
            ruleId: "html-lang",
            wcagCriterion: "WCAG 2.2 AA 3.1.1 Language of Page",
            severity: "error",
            message: "The <html> element is missing a non-empty lang attribute.",
            selectorHint: "html",
          },
        ],
        disclaimer: WCAG_AUTOMATED_DISCLAIMER,
      },
    };

    const prompt = buildAiFixPrompt(sampleReport);
    expect(prompt).toContain("https://example.com/");
    expect(prompt).toContain("Base URL: https://example.com");
    expect(prompt).toContain("WCAG 2.2 AA 3.1.1 Language of Page");
    expect(prompt).toContain("35%");
  });

  it("renderAuditBadgeSvg escapes XML and never fabricates scores on unavailable state", () => {
    const okSvg = renderAuditBadgeSvg({ passedChecks: 6, totalChecks: 6, errors: 0 });
    expect(okSvg).toContain("WCAG 6/6 · llms.txt v2.1");
    expect(okSvg).toContain("#059669");

    const fallbackSvg = renderAuditBadgeSvg({ statusText: "scan <blocked>" });
    expect(fallbackSvg).toContain("scan &lt;blocked&gt;");
    expect(fallbackSvg).not.toContain("6/6");

    const snippets = buildBadgeEmbedSnippets(
      "https://example.com/docs",
      "https://siteready.agiscorecard.com"
    );
    expect(snippets.scorecardUrl).toBe("https://siteready.agiscorecard.com/check/example.com");
    expect(snippets.markdown).toContain("/api/badge?url=https%3A%2F%2Fexample.com");
  });

  it("GET /api/badge enforces url-guard SSRF blocks against loopback IPs", async () => {
    const req = new Request(
      "https://siteready.agiscorecard.com/api/badge?url=http://127.0.0.1:8080"
    );
    const res = await getBadgeRoute(req);
    expect(res.status).toBe(400);
    expect(res.headers.get("content-type")).toContain("image/svg+xml");
    const svg = await res.text();
    expect(svg).toContain("invalid url");
  });

  it("normalizeDomainSlug cleans valid domains and rejects malformed inputs", () => {
    expect(normalizeDomainSlug("https://Example.com/docs?q=1")).toBe("example.com");
    expect(normalizeDomainSlug("siteready.agiscorecard.com")).toBe("siteready.agiscorecard.com");
    expect(normalizeDomainSlug("localhost")).toBeNull();
    expect(normalizeDomainSlug("bad..domain")).toBeNull();
  });
});
