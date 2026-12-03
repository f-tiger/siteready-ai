import { describe, expect, it } from "vitest";
import { generateLlmsTxt, sanitizeMarkdownText } from "../src/llms-generator.js";

describe("llms-generator (Nov 2026 llmstxt.org v2.1)", () => {
  it("generates v2.1 compliant llms.txt with Base URL, relative links, descriptive ## headings, and never ## Optional", () => {
    const html = `
      <!doctype html>
      <html lang="en">
        <head>
          <title>Acme Cloud Platform</title>
          <meta name="description" content="Stateless developer tools for modern web teams." />
        </head>
        <body>
          <nav>
            <a href="/docs/quickstart">Quickstart Guide</a>
            <a href="https://acme.example/pricing">Pricing Plans</a>
            <a href="/blog/launch">Launch Announcement</a>
            <a href="/about">About Acme</a>
            <a href="/custom-page">Custom Page</a>
            <a href="https://external-site.com/ads">External Ad</a>
            <a href="#top">Jump to top</a>
            <a href="mailto:hi@acme.example">Email Us</a>
          </nav>
        </body>
      </html>
    `;

    const result = generateLlmsTxt(html, "https://acme.example/");

    expect(result.specVersion).toBe("2.1-nov-2026");
    expect(result.content).toContain("# Acme Cloud Platform");
    expect(result.content).toContain("> Stateless developer tools for modern web teams.");
    expect(result.content).toContain("Base URL: https://acme.example");
    expect(result.content).toContain("## Documentation");
    expect(result.content).toContain("- [Quickstart Guide](/docs/quickstart)");
    expect(result.content).toContain("## Product");
    expect(result.content).toContain("- [Pricing Plans](/pricing)");
    expect(result.content).toContain("## Guides and Articles");
    expect(result.content).toContain("- [Launch Announcement](/blog/launch)");
    expect(result.content).toContain("## Company and Policies");
    expect(result.content).toContain("- [About Acme](/about)");
    expect(result.content).toContain("## Pages");
    expect(result.content).toContain("- [Custom Page](/custom-page)");

    // Never emit ## Optional
    expect(result.content).not.toMatch(/^##\s+Optional/im);

    // Never include external, mailto, or fragment-only links
    expect(result.content).not.toContain("external-site.com");
    expect(result.content).not.toContain("mailto:");
    expect(result.linkCount).toBe(5);
  });

  it("sanitizes [, ], (, ), # and newlines against Markdown injection", () => {
    const malicious = "Evil [Link](https://phish.test)\n## Injected #Heading";
    const sanitized = sanitizeMarkdownText(malicious);

    expect(sanitized).toBe("Evil \\[Link\\]\\(https://phish.test\\) \\#\\# Injected \\#Heading");
    expect(sanitized).not.toContain("\n");
  });

  it("sanitizes untrusted HTML titles, summaries, and link labels in generated output", () => {
    const html = `
      <!doctype html>
      <html lang="en">
        <head>
          <title>Site [Pro] (2026) #1</title>
          <meta name="description" content="Summary with [brackets](parens) and #hash" />
        </head>
        <body>
          <a href="/docs/api(v2)">API [v2] (#beta)</a>
        </body>
      </html>
    `;

    const result = generateLlmsTxt(html, "https://example.org");

    expect(result.content).toContain("# Site \\[Pro\\] \\(2026\\) \\#1");
    expect(result.content).toContain("> Summary with \\[brackets\\]\\(parens\\) and \\#hash");
    expect(result.content).toContain("- [API \\[v2\\] \\(\\#beta\\)](/docs/api%28v2%29)");
    expect(result.content).not.toMatch(/^##\s+Optional/im);
  });
});
