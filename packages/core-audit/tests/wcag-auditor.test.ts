import { describe, expect, it } from "vitest";
import { WCAG_AUTOMATED_DISCLAIMER, auditWcagHtml } from "../src/wcag-auditor.js";

describe("wcag-auditor (Automated WCAG 2.2 AA DOM checks)", () => {
  it("passes all 6 automated checks on a clean semantic HTML document and includes mandatory disclaimer", () => {
    const cleanHtml = `
      <!doctype html>
      <html lang="en-US">
        <head><title>Accessible Site</title></head>
        <body>
          <header>
            <nav><a href="/docs">Read the API documentation</a></nav>
          </header>
          <main>
            <h1>Welcome to Accessible Site</h1>
            <h2>Features</h2>
            <img src="/hero.png" alt="Dashboard overview screenshot" />
            <img src="/divider.svg" alt="" />
            <form>
              <label for="email">Work Email</label>
              <input id="email" type="email" />
              <input type="submit" value="Subscribe" />
            </form>
          </main>
          <footer><a href="/privacy">Privacy Policy</a></footer>
        </body>
      </html>
    `;

    const result = auditWcagHtml(cleanHtml);

    expect(result.passedChecks).toBe(6);
    expect(result.totalChecks).toBe(6);
    expect(result.issueCounts.errors).toBe(0);
    expect(result.issueCounts.warnings).toBe(0);
    expect(result.disclaimer).toBe(WCAG_AUTOMATED_DISCLAIMER);
    expect(result.disclaimer).toContain("35%");
    expect(result.disclaimer.toLowerCase()).toContain("not constitute legal advice");
  });

  it("detects violations across all 6 WCAG 2.2 AA automated rules", () => {
    const brokenHtml = `
      <!doctype html>
      <html>
        <head><title>Broken Page</title></head>
        <body>
          <h3>Skipped straight to h3 without h1</h3>
          <img src="/missing-alt.jpg" />
          <form>
            <input type="text" name="unlabeled" />
          </form>
          <a href="/empty"></a>
          <a href="/more">Click here</a>
        </body>
      </html>
    `;

    const result = auditWcagHtml(brokenHtml);

    expect(result.passedChecks).toBe(0);
    expect(result.totalChecks).toBe(6);
    expect(result.issueCounts.errors).toBeGreaterThanOrEqual(6);

    const ruleIds = new Set(result.issues.map((i) => i.ruleId));
    expect(ruleIds.has("html-lang")).toBe(true);
    expect(ruleIds.has("img-alt")).toBe(true);
    expect(ruleIds.has("heading-hierarchy")).toBe(true);
    expect(ruleIds.has("form-labels")).toBe(true);
    expect(ruleIds.has("landmark-roles")).toBe(true);
    expect(ruleIds.has("link-text")).toBe(true);
    expect(result.disclaimer).toContain("35%");
  });

  it("flags skipped heading levels (h1 -> h3) and multiple h1s", () => {
    const html = `
      <html lang="en">
        <body>
          <main>
            <h1>First Title</h1>
            <h1>Second Title</h1>
            <h3>Skipped H2</h3>
          </main>
          <header></header>
        </body>
      </html>
    `;

    const result = auditWcagHtml(html);
    const headingIssues = result.issues.filter((i) => i.ruleId === "heading-hierarchy");

    expect(headingIssues.some((i) => i.severity === "warning" && i.message.includes("2 <h1>"))).toBe(
      true
    );
    expect(
      headingIssues.some((i) => i.severity === "error" && i.message.includes("<h1") && i.message.includes("<h3"))
    ).toBe(true);
  });
});
