import { describe, expect, it } from "vitest";
import { generateAccessibilityStatements } from "../src/accessibility-statement.js";
import { auditWcagHtml } from "../src/wcag-auditor.js";
import { generateLlmsTxt } from "../src/llms-generator.js";
import type { SiteAuditReport } from "../src/types.js";

function makeReport(url: string, html: string, auditedAt = "2026-12-08T18:00:00.000Z"): SiteAuditReport {
  const parsed = new URL(url);
  return {
    url: parsed.toString(),
    origin: parsed.origin,
    auditedAt,
    htmlByteLength: Buffer.byteLength(html, "utf8"),
    llmsTxt: generateLlmsTxt(html, parsed.origin),
    wcag: auditWcagHtml(html),
  };
}

describe("accessibility-statement (BFSG § 14 & EU EAA EN 301 549 v4.1.1 bilingual generator)", () => {
  it("generates DE Barrierefreiheitserklärung and EN EAA statements for a clean 6/6 report with mandatory ~35% scope disclaimer", () => {
    const cleanHtml = `
      <!doctype html>
      <html lang="de">
        <head><title>SaaS Beispiel GmbH</title></head>
        <body>
          <header><nav><a href="/preise">Preise und Tarife ansehen</a></nav></header>
          <main>
            <h1>SaaS Beispiel</h1>
            <h2>Funktionen</h2>
            <img src="/chart.png" alt="Umsatzdiagramm" />
            <form>
              <label for="mail">Geschäftliche E-Mail</label>
              <input id="mail" type="email" />
            </form>
          </main>
        </body>
      </html>
    `;

    const report = makeReport("https://saas-beispiel.de/", cleanHtml, "2026-12-09T01:23:45.000Z");
    const statements = generateAccessibilityStatements(report);

    expect(statements.domain).toBe("saas-beispiel.de");
    expect(statements.auditedDateUtc).toBe("2026-12-09");
    expect(statements.passedChecks).toBe(6);
    expect(statements.totalChecks).toBe(6);
    expect(statements.errorCount).toBe(0);
    expect(statements.warningCount).toBe(0);
    expect(statements.conformanceKey).toBe("partially_conformant_automated_passed");

    // German statutory checks (BFSG § 14 + EN 301 549 v4.1.1 + MLBF Magdeburg + ~35%)
    expect(statements.de.filenameHtml).toBe("barrierefreiheitserklaerung.html");
    expect(statements.de.filenameMarkdown).toBe("barrierefreiheitserklaerung.md");
    expect(statements.de.html).toContain('<html lang="de">');
    expect(statements.de.html).toContain("§ 14 Barrierefreiheitsstärkungsgesetz (BFSG)");
    expect(statements.de.html).toContain("EN 301 549 v4.1.1");
    expect(statements.de.html).toContain("35 %");
    expect(statements.de.html).toContain("MLBF");
    expect(statements.de.html).toContain("Magdeburg");
    expect(statements.de.html).toContain("barrierefreiheit@saas-beispiel.de");
    expect(statements.de.markdown).toContain("§ 16 BGG");

    // English EAA checks
    expect(statements.en.filenameHtml).toBe("accessibility-statement.html");
    expect(statements.en.filenameMarkdown).toBe("accessibility-statement.md");
    expect(statements.en.html).toContain('<html lang="en">');
    expect(statements.en.html).toContain("Directive (EU) 2019/882");
    expect(statements.en.html).toContain("EN 301 549 v4.1.1");
    expect(statements.en.html).toContain("~35%");
    expect(statements.en.html).toContain("accessibility@saas-beispiel.de");
    expect(statements.en.markdown).toContain("not legal advice");
  });

  it("documents detected WCAG 2.2 AA barriers and escapes hostile DOM strings against HTML/Markdown injection", () => {
    const brokenHtml = `
      <!doctype html>
      <html>
        <head><title>Broken Tool</title></head>
        <body>
          <h3>Skipped heading</h3>
          <img src="/logo.png" />
          <a href="/go">Click here</a>
        </body>
      </html>
    `;

    const report = makeReport("https://indie-app.io", brokenHtml);
    // Inject a hostile message & selectorHint to verify XSS / Markdown escaping
    report.wcag.issues.push({
      ruleId: "img-alt",
      wcagCriterion: "1.1.1 Non-text Content",
      severity: "error",
      message: 'Missing alt on <script>alert("xss")</script> [evil](https://evil.example)',
      selectorHint: 'img[data-x="<img onerror=alert(1)>"]',
    });

    const statements = generateAccessibilityStatements(report);

    expect(statements.conformanceKey).toBe("partially_conformant_remediation_pending");
    expect(statements.errorCount).toBeGreaterThan(0);

    // HTML must never contain raw <script> or unescaped <img onerror=...>
    expect(statements.de.html).not.toContain("<script>");
    expect(statements.en.html).not.toContain("<script>");
    expect(statements.de.html).not.toContain("<img onerror=");
    expect(statements.en.html).toContain("&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;");

    // Markdown must escape brackets/parentheses/angle brackets
    expect(statements.en.markdown).not.toContain("[evil](https://evil.example)");
    expect(statements.en.markdown).toContain("\\[evil\\]\\(https://evil.example\\)");
    expect(statements.de.markdown).toContain("1.1.1 Non-text Content");
  });
});
