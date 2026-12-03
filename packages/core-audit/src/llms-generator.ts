import * as cheerio from "cheerio";
import type { LlmsLink, LlmsTxtResult } from "./types.js";

/**
 * Sanitizes untrusted text for safe inclusion in Markdown headings, blockquotes,
 * and link labels by stripping control characters, collapsing newlines/whitespace,
 * and escaping [, ], (, ), and # against Markdown injection.
 */
export function sanitizeMarkdownText(raw: string): string {
  return raw
    .replace(/[\u0000-\u001F\u007F]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/([[\]()#])/g, "\\$1");
}

function classifySection(relativePath: string): string {
  const lower = relativePath.toLowerCase();

  if (
    lower.startsWith("/docs") ||
    lower.startsWith("/documentation") ||
    lower.startsWith("/reference") ||
    lower.startsWith("/api") ||
    lower.startsWith("/sdk")
  ) {
    return "Documentation";
  }

  if (
    lower.startsWith("/guide") ||
    lower.startsWith("/guides") ||
    lower.startsWith("/tutorial") ||
    lower.startsWith("/learn") ||
    lower.startsWith("/blog") ||
    lower.startsWith("/articles")
  ) {
    return "Guides and Articles";
  }

  if (
    lower.startsWith("/pricing") ||
    lower.startsWith("/features") ||
    lower.startsWith("/product") ||
    lower.startsWith("/solutions") ||
    lower.startsWith("/changelog")
  ) {
    return "Product";
  }

  if (
    lower.startsWith("/about") ||
    lower.startsWith("/company") ||
    lower.startsWith("/contact") ||
    lower.startsWith("/careers") ||
    lower.startsWith("/security") ||
    lower.startsWith("/legal") ||
    lower.startsWith("/privacy") ||
    lower.startsWith("/terms")
  ) {
    return "Company and Policies";
  }

  return "Pages";
}

function normalizeSameOriginRelativePath(href: string, base: URL): string | null {
  const trimmed = href.trim();
  if (
    !trimmed ||
    trimmed.startsWith("#") ||
    trimmed.startsWith("mailto:") ||
    trimmed.startsWith("tel:") ||
    trimmed.startsWith("javascript:")
  ) {
    return null;
  }

  let resolved: URL;
  try {
    resolved = new URL(trimmed, base);
  } catch {
    return null;
  }

  if (resolved.protocol !== "http:" && resolved.protocol !== "https:") {
    return null;
  }

  if (resolved.origin !== base.origin) {
    return null;
  }

  // Strip fragment for canonical relative path
  const pathWithQuery = `${resolved.pathname}${resolved.search}`;
  // Skip root self-link if it is just "/"
  if (pathWithQuery === "/" || pathWithQuery === "") {
    return null;
  }

  // Ensure leading slash and escape parentheses in URL if any exist
  const normalized = pathWithQuery.startsWith("/") ? pathWithQuery : `/${pathWithQuery}`;
  return normalized.replace(/\(/g, "%28").replace(/\)/g, "%29");
}

/**
 * Generates an llms.txt document strictly following the Nov 2026 llmstxt.org v2.1
 * specification:
 * - # Title
 * - > Summary
 * - Base URL: <origin>
 * - Relative links organized under descriptive ## headings
 * - Never generates ## Optional
 * - Sanitizes [, ], (, ), and # against Markdown injection
 * - Only includes verified same-origin links present in the fetched HTML
 */
export function generateLlmsTxt(html: string, pageUrl: string): LlmsTxtResult {
  const base = new URL(pageUrl);
  const $ = cheerio.load(html);

  const rawTitle =
    $("title").first().text().trim() ||
    $("h1").first().text().trim() ||
    base.hostname;
  const title = sanitizeMarkdownText(rawTitle) || sanitizeMarkdownText(base.hostname);

  const rawSummary =
    $('meta[name="description"]').attr("content")?.trim() ||
    $('meta[property="og:description"]').attr("content")?.trim() ||
    $("main p").first().text().trim() ||
    $("p").first().text().trim() ||
    `Public web pages and resources for ${base.hostname}.`;
  const summary = sanitizeMarkdownText(rawSummary);

  const seenPaths = new Set<string>();
  const links: LlmsLink[] = [];

  $("a[href]").each((_, el) => {
    const href = $(el).attr("href");
    if (!href) return;

    const relativePath = normalizeSameOriginRelativePath(href, base);
    if (!relativePath || seenPaths.has(relativePath)) return;

    const rawLabel =
      $(el).text().trim() ||
      $(el).attr("aria-label")?.trim() ||
      $(el).attr("title")?.trim() ||
      $(el).find("img[alt]").first().attr("alt")?.trim() ||
      relativePath;

    const sanitizedLabel = sanitizeMarkdownText(rawLabel);
    if (!sanitizedLabel) return;

    const rawTitleAttr = $(el).attr("title")?.trim();
    const sanitizedContext =
      rawTitleAttr && sanitizeMarkdownText(rawTitleAttr) !== sanitizedLabel
        ? sanitizeMarkdownText(rawTitleAttr)
        : undefined;

    const section = classifySection(relativePath);
    // Hard guardrail: never allow a section named "Optional"
    const safeSection = section.toLowerCase() === "optional" ? "Pages" : section;

    seenPaths.add(relativePath);
    links.push({
      label: sanitizedLabel,
      relativePath,
      section: safeSection,
      context: sanitizedContext,
    });
  });

  const sectionOrder = [
    "Documentation",
    "Product",
    "Guides and Articles",
    "Company and Policies",
    "Pages",
  ];

  const grouped = new Map<string, LlmsLink[]>();
  for (const link of links) {
    const bucket = grouped.get(link.section) ?? [];
    bucket.push(link);
    grouped.set(link.section, bucket);
  }

  const orderedSections = sectionOrder.filter((s) => (grouped.get(s)?.length ?? 0) > 0);

  const lines: string[] = [
    `# ${title}`,
    "",
    `> ${summary}`,
    "",
    `Base URL: ${base.origin}`,
  ];

  for (const section of orderedSections) {
    const sectionLinks = grouped.get(section) ?? [];
    lines.push("", `## ${sanitizeMarkdownText(section)}`, "");
    for (const item of sectionLinks) {
      const suffix = item.context ? `: ${item.context}` : "";
      lines.push(`- [${item.label}](${item.relativePath})${suffix}`);
    }
  }

  lines.push("");

  return {
    specVersion: "2.1-nov-2026",
    title,
    summary,
    baseUrl: base.origin,
    sections: orderedSections,
    linkCount: links.length,
    content: lines.join("\n"),
  };
}
