import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { WCAG_AUTOMATED_DISCLAIMER, auditWcagHtml } from "@siteready/core-audit";
import {
  appendUtmParams,
  buildPreservedQueryString,
  extractUtmParams,
  normalizeClientScanUrl,
} from "@/lib/deep-link";
import { runInitialDeepLinkAutoScan } from "@/components/AuditScannerWidget";
import { BUILDER_TOOLKIT_CARDS, BuilderToolkitStrip } from "@/components/BuilderToolkitStrip";
import { ECOSYSTEM_NAV_LINKS, SiteFooter, SiteHeader } from "@/components/SiteChrome";
import { PreviewResultView } from "@/components/PreviewResultView";
import HomePage, { metadata as homeMetadata } from "@/app/(marketing)/page";
import type { TruncatedAuditPreview } from "@/lib/preview";

const SAMPLE_PREVIEW: TruncatedAuditPreview = {
  url: "https://example.com/",
  origin: "https://example.com",
  auditedAt: "2026-12-06T20:00:00.000Z",
  htmlByteLength: 512,
  llmsTxtPreview: {
    specVersion: "2.1-nov-2026",
    title: "Example Domain",
    summary: "Example documentation domain",
    baseUrl: "https://example.com",
    sections: ["Documentation"],
    linkCount: 2,
    truncatedContent:
      "# Example Domain\n\n> Example documentation domain\n\nBase URL: https://example.com\n",
    isTruncated: true,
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
        wcagCriterion: "WCAG 2.2 AA 1.1.1 Non-text Content",
        severity: "error",
        message: "Image element is missing an alt attribute.",
      },
    ],
    hiddenIssueCount: 0,
    disclaimer: WCAG_AUTOMATED_DISCLAIMER,
  },
};

describe("Cross-fleet ?url= client normalizer & SSRF pre-filter", () => {
  it("auto-prepends https:// for scheme-less public domains and preserves paths/queries", () => {
    expect(normalizeClientScanUrl("example.com")).toEqual({
      ok: true,
      normalizedUrl: "https://example.com",
    });
    expect(normalizeClientScanUrl("  baipiaoji.com  ")).toEqual({
      ok: true,
      normalizedUrl: "https://baipiaoji.com",
    });
    expect(normalizeClientScanUrl("agiscorecard.com/benchmarks?year=2027")).toEqual({
      ok: true,
      normalizedUrl: "https://agiscorecard.com/benchmarks?year=2027",
    });
    expect(normalizeClientScanUrl("http://example.com")).toEqual({
      ok: true,
      normalizedUrl: "http://example.com",
    });
    expect(normalizeClientScanUrl("example.com:8443/docs")).toEqual({
      ok: true,
      normalizedUrl: "https://example.com:8443/docs",
    });
  });

  it("cleanly rejects unsafe schemes before prefixing https://", () => {
    const unsafeInputs = [
      "javascript:alert(1)",
      "JavaScript:fetch('https://evil.example')",
      "javascript:1",
      "data:text/html,<script>alert(1)</script>",
      "vbscript:msgbox(1)",
      "file:///etc/passwd",
      "ftp://example.com/pub",
      "mailto:ops@example.com",
      "//127.0.0.1/admin",
      "/relative/path",
    ];

    for (const raw of unsafeInputs) {
      const res = normalizeClientScanUrl(raw);
      expect(res.ok, `expected "${raw}" to be rejected`).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe("BLOCKED_SCHEME");
      }
    }
  });

  it("cleanly rejects localhost, internal hosts, and private/loopback/metadata IPs", () => {
    const blockedHosts = [
      "localhost",
      "localhost:3000",
      "http://localhost:8080/api",
      "api.localhost",
      "printer.local",
      "vault.internal",
      "intranet",
      "127.0.0.1",
      "http://127.0.0.1:3123/",
      "http://2130706433/",
      "10.0.0.1",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "http://[::1]/",
      "http://[::ffff:127.0.0.1]/",
      "http://[fd00::1]/",
      "http://[fe80::1]/",
    ];

    for (const raw of blockedHosts) {
      const res = normalizeClientScanUrl(raw);
      expect(res.ok, `expected "${raw}" to be blocked`).toBe(false);
      if (!res.ok) {
        expect(res.code).toBe("BLOCKED_HOST");
      }
    }
  });
});

describe("Single-fire ?url= auto-scan controller & UTM preservation", () => {
  it("normalizes /?url=example.com to https://example.com, preserves UTMs, and triggers scan once", () => {
    const hasAutoScannedRef = { current: false };
    const onUtmParsed = vi.fn();
    const onPrefillUrl = vi.fn();
    const onValidationError = vi.fn();
    const onTriggerScan = vi.fn();
    const replaceUrlState = vi.fn();

    const search =
      "?url=example.com&utm_source=baipiaoji&utm_medium=inline_form&utm_campaign=cross_fleet";

    // First mount run
    runInitialDeepLinkAutoScan({
      hasAutoScannedRef,
      search,
      pathname: "/",
      replaceUrlState,
      onUtmParsed,
      onPrefillUrl,
      onValidationError,
      onTriggerScan,
    });

    // Simulate React StrictMode second effect run / popstate / re-render
    runInitialDeepLinkAutoScan({
      hasAutoScannedRef,
      search,
      pathname: "/",
      replaceUrlState,
      onUtmParsed,
      onPrefillUrl,
      onValidationError,
      onTriggerScan,
    });

    expect(onValidationError).not.toHaveBeenCalled();
    expect(onPrefillUrl).toHaveBeenCalledTimes(1);
    expect(onPrefillUrl).toHaveBeenCalledWith("https://example.com");
    expect(onTriggerScan).toHaveBeenCalledTimes(1);
    expect(onTriggerScan).toHaveBeenCalledWith("https://example.com", "query", {
      utm_source: "baipiaoji",
      utm_medium: "inline_form",
      utm_campaign: "cross_fleet",
    });
    expect(replaceUrlState).toHaveBeenCalledTimes(1);
    expect(replaceUrlState).toHaveBeenCalledWith(
      "/?url=https%3A%2F%2Fexample.com&utm_source=baipiaoji&utm_medium=inline_form&utm_campaign=cross_fleet"
    );
  });

  it("does not trigger scan or prefill when ?url= uses javascript: or a private IP", () => {
    for (const maliciousSearch of [
      "?url=javascript%3Aalert(1)&utm_source=test",
      "?url=http%3A%2F%2F127.0.0.1%3A8080",
      "?url=169.254.169.254",
    ]) {
      const hasAutoScannedRef = { current: false };
      const onPrefillUrl = vi.fn();
      const onValidationError = vi.fn();
      const onTriggerScan = vi.fn();

      runInitialDeepLinkAutoScan({
        hasAutoScannedRef,
        search: maliciousSearch,
        onUtmParsed: vi.fn(),
        onPrefillUrl,
        onValidationError,
        onTriggerScan,
      });

      expect(onPrefillUrl).not.toHaveBeenCalled();
      expect(onTriggerScan).not.toHaveBeenCalled();
      expect(onValidationError).toHaveBeenCalledTimes(1);
    }
  });

  it("sanitizes UTM params and appends them onto internal /pricing links without clobbering existing query params", () => {
    const utm = extractUtmParams(
      "?utm_source=agiscorecard&utm_medium=pre_scan&utm_campaign=2027_launch&utm_content=<script>"
    );
    expect(utm).toEqual({
      utm_source: "agiscorecard",
      utm_medium: "pre_scan",
      utm_campaign: "2027_launch",
    });

    const merged = appendUtmParams("/pricing?url=https%3A%2F%2Fbaipiaoji.com&promo=SAVE10", utm);
    expect(merged).toBe(
      "/pricing?url=https%3A%2F%2Fbaipiaoji.com&promo=SAVE10&utm_source=agiscorecard&utm_medium=pre_scan&utm_campaign=2027_launch"
    );

    expect(
      buildPreservedQueryString("?url=baipiaoji.com&utm_source=bpj", "https://baipiaoji.com")
    ).toBe("?url=https%3A%2F%2Fbaipiaoji.com&utm_source=bpj");
  });

  it("keeps HomePage canonical metadata pinned to https://siteready.agiscorecard.com", () => {
    expect(homeMetadata.alternates?.canonical).toBe("https://siteready.agiscorecard.com");
  });
});

describe("Ecosystem Return Bridge UI & WCAG 2.2 AA self-audit", () => {
  it("keeps AGI Scorecard and BPJ Quota Hub out of SiteHeader (<=4 nav items + Run Free Audit) and renders them in SiteFooter ECOSYSTEM", () => {
    const headerHtml = renderToStaticMarkup(<SiteHeader />);
    const footerHtml = renderToStaticMarkup(<SiteFooter />);

    expect(headerHtml).toContain("Run Free Audit");
    for (const link of ECOSYSTEM_NAV_LINKS) {
      const escapedHref = link.href.replace(/&/g, "&amp;");
      expect(headerHtml).not.toContain(escapedHref);
      expect(headerHtml).not.toContain(link.name);
      expect(footerHtml).toContain(escapedHref);
      expect(footerHtml).toContain(link.name);
      expect(footerHtml).toContain(link.descriptor.replace(/&/g, "&amp;"));
    }
  });

  it("renders BuilderToolkitStrip with exact EN + ZH BPJ cards below PreviewResultView Unlock CTA and 1-click findings unlock button", () => {
    const previewHtml = renderToStaticMarkup(
      <PreviewResultView
        preview={SAMPLE_PREVIEW}
        utmParams={{ utm_source: "baipiaoji", utm_medium: "pre_scan" }}
      />
    );

    const unlockCtaIdx = previewHtml.indexOf("Unlock Full Report");
    const directFindingsUnlockIdx = previewHtml.indexOf('data-testid="findings-direct-unlock"');
    const toolkitIdx = previewHtml.indexOf('data-testid="builder-toolkit-strip"');
    expect(unlockCtaIdx).toBeGreaterThan(-1);
    expect(directFindingsUnlockIdx).toBeGreaterThan(unlockCtaIdx);
    expect(previewHtml).toContain("Unlock Full Fix Pack for example.com — $9.90");
    expect(toolkitIdx).toBeGreaterThan(directFindingsUnlockIdx);

    for (const card of BUILDER_TOOLKIT_CARDS) {
      expect(previewHtml).toContain(card.href.replace(/&/g, "&amp;"));
      expect(previewHtml).toContain(card.text.replace(/&/g, "&amp;"));
    }
    expect(previewHtml).toContain("utm_source=baipiaoji&amp;utm_medium=pre_scan");
  });

  it("renders dual-audience split pills, hides BuilderToolkitStrip on initial HomePage SSR, and passes 6/6 automated WCAG 2.2 AA DOM checks", () => {
    const initialHomeMarkup = renderToStaticMarkup(
      <html lang="en">
        <body>
          <HomePage />
        </body>
      </html>
    );

    expect(initialHomeMarkup).toContain("AI &amp; WCAG Dev Pack ($9.90+)");
    expect(initialHomeMarkup).toContain("EU Battery DPP &amp; DE BFSG ($79+)");
    expect(initialHomeMarkup).toMatch(/inputmode="url"/i);
    expect(initialHomeMarkup).toContain("text-base");

    // Before a scan completes on /, BuilderToolkitStrip is hidden so Pricing is never cannibalized
    expect(initialHomeMarkup).not.toContain('data-testid="builder-toolkit-strip"');

    // Also audit full page markup WITH BuilderToolkitStrip rendered below Pricing
    const postScanFullDoc = renderToStaticMarkup(
      <html lang="en">
        <body>
          <SiteHeader />
          <main>
            <h1>SiteReady AI Post-Scan Verification</h1>
            <PreviewResultView preview={SAMPLE_PREVIEW} showBuilderToolkit={false} />
            <BuilderToolkitStrip />
          </main>
          <SiteFooter />
        </body>
      </html>
    );

    for (const doc of [initialHomeMarkup, postScanFullDoc]) {
      const wcag = auditWcagHtml(doc);
      expect(wcag.passedChecks).toBe(6);
      expect(wcag.totalChecks).toBe(6);
      expect(wcag.issueCounts).toEqual({ errors: 0, warnings: 0 });
    }
  });
});
