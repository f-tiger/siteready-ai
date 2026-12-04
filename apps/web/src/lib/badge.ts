import { getSiteOrigin } from "./site-config";

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export interface BadgeRenderParams {
  passedChecks?: number;
  totalChecks?: number;
  errors?: number;
  statusText?: string;
}

/**
 * Renders a deterministic, GitHub-README-ready SVG shield strictly from
 * live ground-truth audit results (or an explicit unavailable state).
 */
export function renderAuditBadgeSvg(params: BadgeRenderParams): string {
  const label = "SiteReady AI";
  let value: string;
  let color: string;

  if (
    typeof params.passedChecks === "number" &&
    typeof params.totalChecks === "number" &&
    params.totalChecks > 0
  ) {
    value = `WCAG ${params.passedChecks}/${params.totalChecks} · llms.txt v2.1`;
    const errs = params.errors ?? 0;
    if (params.passedChecks === params.totalChecks && errs === 0) {
      color = "#059669"; // emerald-600
    } else if (errs <= 1) {
      color = "#d97706"; // amber-600
    } else {
      color = "#e11d48"; // rose-600
    }
  } else {
    value = params.statusText || "scan unavailable";
    color = "#475569"; // slate-600
  }

  const safeLabel = escapeXml(label);
  const safeValue = escapeXml(value);

  const labelWidth = 88;
  const valueWidth = Math.max(116, Math.round(value.length * 6.5) + 18);
  const totalWidth = labelWidth + valueWidth;

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="20" role="img" aria-label="${safeLabel}: ${safeValue}">
  <title>${safeLabel}: ${safeValue}</title>
  <linearGradient id="sr-g" x2="0" y2="100%">
    <stop offset="0" stop-color="#fff" stop-opacity=".08"/>
    <stop offset="1" stop-opacity=".12"/>
  </linearGradient>
  <clipPath id="sr-r">
    <rect width="${totalWidth}" height="20" rx="4" fill="#fff"/>
  </clipPath>
  <g clip-path="url(#sr-r)">
    <rect width="${labelWidth}" height="20" fill="#0f172a"/>
    <rect x="${labelWidth}" width="${valueWidth}" height="20" fill="${color}"/>
    <rect width="${totalWidth}" height="20" fill="url(#sr-g)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" font-size="11">
    <text x="${Math.round(labelWidth / 2)}" y="14" fill="#e2e8f0">${safeLabel}</text>
    <text x="${labelWidth + Math.round(valueWidth / 2)}" y="14" font-weight="bold">${safeValue}</text>
  </g>
</svg>`;
}

export function extractDomainFromUrl(targetUrl: string): string {
  try {
    return new URL(targetUrl).hostname.toLowerCase();
  } catch {
    return targetUrl.replace(/^https?:\/\//i, "").split("/")[0]?.toLowerCase() || "example.com";
  }
}

export function buildBadgeEmbedSnippets(targetUrl: string, siteOrigin = getSiteOrigin()) {
  const domain = extractDomainFromUrl(targetUrl);
  const canonicalTarget = `https://${domain}`;
  const badgeUrl = `${siteOrigin}/api/badge?url=${encodeURIComponent(canonicalTarget)}`;
  const scorecardUrl = `${siteOrigin}/check/${encodeURIComponent(domain)}`;

  return {
    domain,
    badgeUrl,
    scorecardUrl,
    markdown: `[![SiteReady AI Audit](${badgeUrl})](${scorecardUrl})`,
    html: `<a href="${scorecardUrl}" target="_blank" rel="noopener noreferrer"><img src="${badgeUrl}" alt="SiteReady AI WCAG 2.2 AA and llms.txt v2.1 Audit for ${domain}" /></a>`,
  };
}

export function buildViralShareLinks(params: {
  targetUrl: string;
  passedChecks: number;
  totalChecks: number;
  linkCount: number;
  siteOrigin?: string;
}) {
  const siteOrigin = params.siteOrigin ?? getSiteOrigin();
  const domain = extractDomainFromUrl(params.targetUrl);
  const scorecardUrl = `${siteOrigin}/check/${encodeURIComponent(domain)}`;
  const shareText = `Audited ${domain} with SiteReady AI: ${params.passedChecks}/${params.totalChecks} automated WCAG 2.2 AA DOM checks passed + Nov 2026 llms.txt v2.1 preview (${params.linkCount} verified links). Free stateless audit:`;

  return {
    scorecardUrl,
    xUrl: `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(scorecardUrl)}`,
    hackerNewsUrl: `https://news.ycombinator.com/submitlink?u=${encodeURIComponent(scorecardUrl)}&t=${encodeURIComponent(`SiteReady AI Audit Scorecard for ${domain} (llms.txt v2.1 + WCAG 2.2 AA DOM)`)}`,
    linkedInUrl: `https://www.linkedin.com/sharing/share-offsite/?url=${encodeURIComponent(scorecardUrl)}`,
    redditUrl: `https://www.reddit.com/submit?url=${encodeURIComponent(scorecardUrl)}&title=${encodeURIComponent(`${domain} — Stateless llms.txt v2.1 & WCAG 2.2 AA Automated DOM Audit`)}`,
  };
}
