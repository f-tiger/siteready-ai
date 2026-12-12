#!/usr/bin/env node
/**
 * Round-8 Live Edge SEO & GEO Forensics Runner
 * (`tools/seo/live-seo-geo-forensics.mjs`)
 *
 * Verifies real Cloudflare Edge responses and persists audit telemetry into `seo_forensic_runs`:
 * 1. Edge `/robots.txt` cleanliness & Cloudflare Managed `robots.txt` hijack detection
 *    (`# BEGIN Cloudflare Managed content` or root `Disallow: /` injected under `OAI-SearchBot`,
 *    `ChatGPT-User`, `PerplexityBot`, `ClaudeBot`, `Claude-SearchBot`, `Googlebot`, or `Bingbot`).
 * 2. Dual-Mode `/api/mcp` Equity Hub & Protocol Bridge:
 *    - Browser/Crawler `GET /api/mcp` (`Accept: text/html`) -> HTTP 200 SSR HTML with crawlable
 *      `<a href="...">` internal links and zero `Set-Cookie`.
 *    - Agent `POST /api/mcp` (`method: "tools/list"`) -> HTTP 200 JSON-RPC `result.tools` list.
 * 3. `/llms.txt` & `/llms-full.txt` Nov 2026 `llmstxt.org` v2.1 compliance & Negative ICP purity.
 * 4. `/sitemap.xml` URL count & Negative ICP / `noindex` spider-trap purity.
 * 5. Internal & cross-domain fleet `<a href>` link discovery (`siteready.agiscorecard.com`,
 *    `agiscorecard.com`, `getecoback.com`).
 */

import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";

if (typeof dns.setDefaultResultOrder === "function") {
  dns.setDefaultResultOrder("ipv4first");
}

export const DEFAULT_PROD_BASE_URL = "https://siteready.agiscorecard.com";
export const PROBE_USER_AGENT = "FleetAnalyticsProbe/1.0 SiteReadyAI-Round8SeoForensics/1.0";

export const MONITORED_GEO_AND_SEARCH_BOTS = Object.freeze([
  "OAI-SearchBot",
  "ChatGPT-User",
  "PerplexityBot",
  "Perplexity-User",
  "ClaudeBot",
  "Claude-SearchBot",
  "Claude-User",
  "Googlebot",
  "Bingbot",
]);

const CF_MANAGED_ROBOTS_MARKER_RE =
  /#\s*(?:BEGIN|END)\s+Cloudflare\s+Managed\s+content\b|Cloudflare\s+Managed\s+robots\.txt/i;

const CF_CONTENT_SIGNAL_SEARCH_BLOCK_RE =
  /^\s*Content-Signal\s*:[^\r\n]*\b(?:search\s*=\s*no|ai-input\s*=\s*no)\b/im;

const NEGATIVE_ICP_TOKEN_RE =
  /(?:^|[^a-z0-9])(?:ecoflow|anker|ankersolix|sigenergy|jackery|bluetti|bluettipower|zendure|byd|huawei|sungrow|sungrowpower|sunsharetek|growatt|goodwe|deye|deyeinverter|catl|sonnen|sonnenbatterie|senec|tesla|bosch-ebike|shimano|giant-bicycles|specialized)(?:$|[^a-z0-9])/i;

function hasNegativeIcpToken(rawText) {
  const text = String(rawText || "");
  if (!text) return false;
  if (text.includes("思格")) return true;
  return NEGATIVE_ICP_TOKEN_RE.test(text.toLowerCase());
}

function parseRobotsStanzas(robotsBody) {
  const lines = String(robotsBody || "").split(/\r?\n/);
  const groups = [];
  let currentGroup = null;
  let seenDirectiveInCurrentGroup = false;

  for (const rawLine of lines) {
    const cleanLine = rawLine.replace(/#.*$/, "").trim();
    if (!cleanLine) {
      if (currentGroup && seenDirectiveInCurrentGroup) {
        currentGroup = null;
        seenDirectiveInCurrentGroup = false;
      }
      continue;
    }

    const colonIdx = cleanLine.indexOf(":");
    if (colonIdx === -1) continue;

    const field = cleanLine.slice(0, colonIdx).trim().toLowerCase();
    const value = cleanLine.slice(colonIdx + 1).trim();

    if (field === "user-agent") {
      if (!currentGroup || seenDirectiveInCurrentGroup) {
        currentGroup = {
          agents: [],
          allows: [],
          disallows: [],
        };
        groups.push(currentGroup);
        seenDirectiveInCurrentGroup = false;
      }
      if (value) {
        currentGroup.agents.push(value.toLowerCase());
      }
    } else if (field === "disallow" || field === "allow") {
      if (!currentGroup) {
        currentGroup = {
          agents: ["*"],
          allows: [],
          disallows: [],
        };
        groups.push(currentGroup);
      }
      seenDirectiveInCurrentGroup = true;
      if (field === "disallow" && value) {
        currentGroup.disallows.push(value);
      } else if (field === "allow" && value) {
        currentGroup.allows.push(value);
      }
    }
  }

  return groups;
}

/**
 * Inspects a `robots.txt` response body for Cloudflare Managed `robots.txt` injection
 * (`# BEGIN Cloudflare Managed content`, `Content-Signal: search=no / ai-input=no`) or
 * root `Disallow: /` directives blocking GEO AI / search crawlers (`OAI-SearchBot`,
 * `ChatGPT-User`, `PerplexityBot`, `ClaudeBot`, `Claude-SearchBot`, `Googlebot`, `Bingbot`).
 */
export function detectCloudflareManagedRobotsHijack(robotsBody) {
  const text = typeof robotsBody === "string" ? robotsBody : "";
  const reasons = [];

  if (!text.trim()) {
    return {
      hijacked: false,
      cfManagedMarkerDetected: false,
      contentSignalSearchBlocked: false,
      hijackedAgents: [],
      reasons: ["empty_robots_txt"],
    };
  }

  const cfManagedMarkerDetected = CF_MANAGED_ROBOTS_MARKER_RE.test(text);
  if (cfManagedMarkerDetected) {
    reasons.push("cloudflare_managed_robots_marker_detected");
  }

  const contentSignalSearchBlocked = CF_CONTENT_SIGNAL_SEARCH_BLOCK_RE.test(text);
  if (contentSignalSearchBlocked) {
    reasons.push("content_signal_blocks_search_or_ai_input");
  }

  const groups = parseRobotsStanzas(text);
  const wildcardGroups = groups.filter((g) => g.agents.includes("*"));
  const wildcardBlocksRoot =
    wildcardGroups.some((g) => g.disallows.includes("/")) &&
    !wildcardGroups.some((g) => g.allows.includes("/"));

  const hijackedAgents = [];

  for (const canonicalBot of MONITORED_GEO_AND_SEARCH_BOTS) {
    const lowerBot = canonicalBot.toLowerCase();
    const specificGroups = groups.filter((g) => g.agents.includes(lowerBot));

    if (specificGroups.length > 0) {
      const blocksRoot = specificGroups.some((g) => g.disallows.includes("/"));
      const explicitlyAllowsRoot = specificGroups.some((g) => g.allows.includes("/"));
      if (blocksRoot && !explicitlyAllowsRoot) {
        hijackedAgents.push(canonicalBot);
      }
    } else if (wildcardBlocksRoot) {
      hijackedAgents.push(canonicalBot);
    }
  }

  if (hijackedAgents.length > 0) {
    reasons.push(`root_disallow_active_for:${hijackedAgents.join(",")}`);
  }

  return {
    hijacked:
      cfManagedMarkerDetected || contentSignalSearchBlocked || hijackedAgents.length > 0,
    cfManagedMarkerDetected,
    contentSignalSearchBlocked,
    hijackedAgents,
    reasons,
  };
}

function validateLlmsV21Text(content) {
  if (typeof content !== "string" || !content.trim()) {
    return { valid: false, reason: "empty_llms_body" };
  }
  const lines = content.split(/\r?\n/);
  const hasH1 = lines.some((l) => /^#\s+\S+/.test(l));
  const hasSummary = lines.some((l) => /^>\s+\S+/.test(l));
  const hasBaseUrl = lines.some((l) => /^Base URL:\s*https?:\/\/\S+/i.test(l));
  const hasSection = lines.some((l) => /^##\s+\S+/.test(l));
  const hasForbiddenOptional = lines.some((l) => /^##\s+Optional\b/i.test(l));

  if (!hasH1) return { valid: false, reason: "missing_h1_title" };
  if (!hasSummary) return { valid: false, reason: "missing_blockquote_summary" };
  if (!hasBaseUrl) return { valid: false, reason: "missing_base_url" };
  if (!hasSection) return { valid: false, reason: "missing_h2_sections" };
  if (hasForbiddenOptional) return { valid: false, reason: "forbidden_optional_heading" };
  if (hasNegativeIcpToken(content)) return { valid: false, reason: "negative_icp_enterprise_leak" };

  return { valid: true, reason: null };
}

function extractAnchorHrefs(htmlText) {
  const hrefs = [];
  if (typeof htmlText !== "string" || !htmlText) return hrefs;
  const anchorRe = /<a\b[^>]*?\bhref\s*=\s*["']([^"']+)["'][^>]*>/gi;
  let match = anchorRe.exec(htmlText);
  while (match !== null) {
    const href = String(match[1] || "").trim();
    if (href) hrefs.push(href);
    match = anchorRe.exec(htmlText);
  }
  return hrefs;
}

function extractSitemapLocs(xmlText) {
  const urls = [];
  if (typeof xmlText !== "string" || !xmlText) return urls;
  const locRe = /<loc>\s*([\s\S]*?)\s*<\/loc>/gi;
  let match = locRe.exec(xmlText);
  while (match !== null) {
    const u = String(match[1] || "").replace(/&amp;/g, "&").trim();
    if (u) urls.push(u);
    match = locRe.exec(xmlText);
  }
  return urls;
}

async function insertForensicRunIntoDb(db, row) {
  await db
    .prepare(
      `INSERT OR REPLACE INTO seo_forensic_runs (
         run_id,
         robots_edge_clean,
         mcp_html_bridge_ok,
         sitemap_urls_count,
         cf_managed_robots_hijack,
         findings_json,
         created_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      row.run_id,
      row.robots_edge_clean,
      row.mcp_html_bridge_ok,
      row.sitemap_urls_count,
      row.cf_managed_robots_hijack,
      row.findings_json,
      row.created_at
    )
    .run();
}

/**
 * Executes live (or `--dry-run` zero-network) Edge SEO/GEO forensics and persists a row
 * into `seo_forensic_runs` via `options.db` or `POST /api/internal/gtm-telemetry`.
 */
export async function runLiveSeoGeoForensics(options = {}) {
  const dryRun = Boolean(options.dryRun);
  const env = options.env ?? process.env;
  const fetchFn = options.fetchFn ?? globalThis.fetch;
  const db = options.db ?? null;
  const nowIso = options.nowIso || new Date().toISOString();
  const prodBaseUrl = String(
    options.prodBaseUrl || env.PROD_BASE_URL || DEFAULT_PROD_BASE_URL
  )
    .trim()
    .replace(/\/+$/, "");

  const runId =
    typeof options.runId === "string" && options.runId.trim()
      ? options.runId.trim()
      : `forensic_${crypto.randomUUID()}`;

  // ---------------------------------------------------------------------------
  // Zero-Network `--dry-run` Fast Path
  // ---------------------------------------------------------------------------
  if (dryRun) {
    const syntheticRobots = [
      "User-agent: OAI-SearchBot",
      "Allow: /",
      "Disallow: /api/",
      "Disallow: /01/*/21/*",
      "",
      "User-agent: Googlebot",
      "Allow: /",
      "Disallow: /api/",
      "",
      `Sitemap: ${prodBaseUrl}/sitemap.xml`,
    ].join("\n");
    const dryHijack = detectCloudflareManagedRobotsHijack(syntheticRobots);

    const findings = {
      mode: "dry_run",
      prodBaseUrl,
      robots: {
        status: 200,
        clean: !dryHijack.hijacked,
        hijack: dryHijack,
      },
      mcpBridge: {
        htmlGetOk: true,
        jsonRpcToolsOk: true,
        crawlableLinksCount: 8,
        toolsCount: 6,
      },
      llms: {
        llmsTxtOk: true,
        llmsFullTxtOk: true,
      },
      sitemap: {
        status: 200,
        urlsCount: 19,
        pure: true,
      },
      crossDomainLinks: {
        internalLinksCount: 12,
        fleetCrossDomainLinks: ["https://agiscorecard.com", "https://getecoback.com"],
      },
      anomalies: [],
    };

    const row = {
      run_id: runId,
      robots_edge_clean: dryHijack.hijacked ? 0 : 1,
      mcp_html_bridge_ok: 1,
      sitemap_urls_count: 19,
      cf_managed_robots_hijack: dryHijack.hijacked ? 1 : 0,
      findings_json: JSON.stringify(findings),
      created_at: nowIso,
    };

    let telemetryPersistence = {
      persisted: false,
      target: "none",
      count: 0,
    };
    if (db) {
      await insertForensicRunIntoDb(db, row);
      telemetryPersistence = {
        persisted: true,
        target: "local_db",
        count: 1,
      };
    }

    return {
      ok: true,
      healthy: true,
      dryRun: true,
      nowIso,
      prodBaseUrl,
      row,
      findings,
      telemetryPersistence,
    };
  }

  const anomalies = [];

  // ---------------------------------------------------------------------------
  // 1. Edge `/robots.txt` Integrity & Cloudflare Managed Robots Hijack Check
  // ---------------------------------------------------------------------------
  let robotsStatus = 0;
  let robotsHijack = {
    hijacked: false,
    cfManagedMarkerDetected: false,
    contentSignalSearchBlocked: false,
    hijackedAgents: [],
    reasons: [],
  };
  let robotsHasSitemap = false;
  let robotsEdgeClean = 0;

  try {
    const robotsRes = await fetchFn(`${prodBaseUrl}/robots.txt`, {
      method: "GET",
      headers: { "user-agent": PROBE_USER_AGENT },
    });
    robotsStatus = Number(robotsRes.status ?? 0);
    const robotsText = typeof robotsRes.text === "function" ? await robotsRes.text() : "";
    robotsHijack = detectCloudflareManagedRobotsHijack(robotsText);
    robotsHasSitemap = /^\s*Sitemap:\s*https?:\/\/\S+/im.test(robotsText);

    if (robotsStatus !== 200) {
      anomalies.push(`/robots.txt returned HTTP ${robotsStatus}`);
    }
    if (robotsHijack.hijacked) {
      anomalies.push(
        `Cloudflare Managed robots.txt hijack detected (${robotsHijack.reasons.join("; ")})`
      );
    }
    if (!robotsText.trim()) {
      anomalies.push("/robots.txt body is empty");
    }

    if (robotsStatus === 200 && Boolean(robotsText.trim()) && !robotsHijack.hijacked) {
      robotsEdgeClean = 1;
    }
  } catch (err) {
    anomalies.push(
      `Network error probing /robots.txt: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const cfManagedRobotsHijack = robotsHijack.hijacked ? 1 : 0;

  // ---------------------------------------------------------------------------
  // 2. `/api/mcp` Browser HTML Bridge + JSON-RPC `tools/list` Protocol Check
  // ---------------------------------------------------------------------------
  let mcpHtmlStatus = 0;
  let mcpHtmlGetOk = false;
  let mcpHtmlLinks = [];
  let mcpHtmlZeroCookies = true;
  let mcpRpcStatus = 0;
  let mcpJsonRpcToolsOk = false;
  let mcpToolsNames = [];

  try {
    const htmlRes = await fetchFn(`${prodBaseUrl}/api/mcp`, {
      method: "GET",
      headers: {
        accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "user-agent": PROBE_USER_AGENT,
      },
    });
    mcpHtmlStatus = Number(htmlRes.status ?? 0);
    const htmlBody = typeof htmlRes.text === "function" ? await htmlRes.text() : "";
    const setCookieHeader =
      typeof htmlRes.headers?.get === "function" ? htmlRes.headers.get("set-cookie") : null;
    mcpHtmlZeroCookies = !setCookieHeader;
    mcpHtmlLinks = extractAnchorHrefs(htmlBody);
    const looksLikeHtml = /<(?:!doctype\s+html|html|main)\b/i.test(htmlBody);

    mcpHtmlGetOk =
      mcpHtmlStatus === 200 &&
      looksLikeHtml &&
      mcpHtmlLinks.length > 0 &&
      mcpHtmlZeroCookies &&
      !hasNegativeIcpToken(htmlBody);

    if (!mcpHtmlGetOk) {
      anomalies.push(
        `GET /api/mcp (Accept: text/html) failed HTML bridge check (status=${mcpHtmlStatus}, html=${looksLikeHtml}, links=${mcpHtmlLinks.length}, zeroCookies=${mcpHtmlZeroCookies})`
      );
    }
  } catch (err) {
    anomalies.push(
      `Network error probing GET /api/mcp HTML bridge: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  try {
    const rpcRes = await fetchFn(`${prodBaseUrl}/api/mcp`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        accept: "application/json",
        "user-agent": PROBE_USER_AGENT,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/list",
        params: {},
      }),
    });
    mcpRpcStatus = Number(rpcRes.status ?? 0);
    const rpcJson =
      typeof rpcRes.json === "function"
        ? await rpcRes.json().catch(async () => {
            const txt = typeof rpcRes.text === "function" ? await rpcRes.text() : "{}";
            return JSON.parse(txt);
          })
        : {};
    const toolsList = Array.isArray(rpcJson?.result?.tools) ? rpcJson.result.tools : [];
    mcpToolsNames = toolsList
      .map((t) => (typeof t?.name === "string" ? t.name : ""))
      .filter(Boolean);
    mcpJsonRpcToolsOk = mcpRpcStatus === 200 && mcpToolsNames.length > 0;

    if (!mcpJsonRpcToolsOk) {
      anomalies.push(
        `POST /api/mcp tools/list failed JSON-RPC check (status=${mcpRpcStatus}, tools=${mcpToolsNames.length})`
      );
    }
  } catch (err) {
    anomalies.push(
      `Network error probing POST /api/mcp JSON-RPC: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const mcpHtmlBridgeOk = mcpHtmlGetOk && mcpJsonRpcToolsOk ? 1 : 0;

  // ---------------------------------------------------------------------------
  // 3. `/llms.txt` & `/llms-full.txt` Nov 2026 v2.1 Verification
  // ---------------------------------------------------------------------------
  const llmsChecks = {};
  for (const llmsPath of ["/llms.txt", "/llms-full.txt"]) {
    try {
      const res = await fetchFn(`${prodBaseUrl}${llmsPath}`, {
        method: "GET",
        headers: { "user-agent": PROBE_USER_AGENT },
      });
      const status = Number(res.status ?? 0);
      const body = typeof res.text === "function" ? await res.text() : "";
      const v21 = validateLlmsV21Text(body);
      const ok = status === 200 && v21.valid;
      llmsChecks[llmsPath] = { status, ok, reason: v21.reason };
      if (!ok) {
        anomalies.push(`${llmsPath} failed v2.1 check (status=${status}, reason=${v21.reason})`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      llmsChecks[llmsPath] = { status: 0, ok: false, reason: msg };
      anomalies.push(`Network error probing ${llmsPath}: ${msg}`);
    }
  }

  // ---------------------------------------------------------------------------
  // 4. `/sitemap.xml` URL Count & Purity Verification
  // ---------------------------------------------------------------------------
  let sitemapStatus = 0;
  let sitemapUrlsCount = 0;
  let sitemapPure = false;
  const sitemapViolations = [];

  try {
    const smRes = await fetchFn(`${prodBaseUrl}/sitemap.xml`, {
      method: "GET",
      headers: { "user-agent": PROBE_USER_AGENT },
    });
    sitemapStatus = Number(smRes.status ?? 0);
    const smXml = typeof smRes.text === "function" ? await smRes.text() : "";
    const locs = extractSitemapLocs(smXml);
    sitemapUrlsCount = locs.length;

    for (const loc of locs) {
      if (/\/scorecard\/eu-audit(?:\/|$)/i.test(loc)) {
        sitemapViolations.push(`noindex_eu_audit_leak:${loc}`);
      }
      if (/\/01\/[^/?#<]+\/21(?:\/|$)/i.test(loc)) {
        sitemapViolations.push(`noindex_gs1_serial_leak:${loc}`);
      }
      if (hasNegativeIcpToken(loc)) {
        sitemapViolations.push(`negative_icp_leak:${loc}`);
      }
    }

    sitemapPure =
      sitemapStatus === 200 &&
      /<(?:urlset|sitemapindex)\b/i.test(smXml) &&
      sitemapUrlsCount > 0 &&
      sitemapViolations.length === 0;

    if (!sitemapPure) {
      anomalies.push(
        `/sitemap.xml failed purity/count check (status=${sitemapStatus}, count=${sitemapUrlsCount}, violations=${sitemapViolations.length})`
      );
    }
  } catch (err) {
    anomalies.push(
      `Network error probing /sitemap.xml: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  // ---------------------------------------------------------------------------
  // 5. Internal & Cross-Domain Fleet Link Discovery (`/eu-battery` + `/api/mcp`)
  // ---------------------------------------------------------------------------
  let hubAnchors = [...mcpHtmlLinks];
  let euBatteryStatus = 0;
  try {
    const hubRes = await fetchFn(`${prodBaseUrl}/eu-battery`, {
      method: "GET",
      headers: {
        accept: "text/html",
        "user-agent": PROBE_USER_AGENT,
      },
    });
    euBatteryStatus = Number(hubRes.status ?? 0);
    if (hubRes.ok) {
      const hubHtml = typeof hubRes.text === "function" ? await hubRes.text() : "";
      hubAnchors = [...new Set([...hubAnchors, ...extractAnchorHrefs(hubHtml)])];
    }
  } catch {
    // Non-fatal in minimal test mocks when /api/mcp HTML links are already present
  }

  const parsedOrigin = new URL(prodBaseUrl);
  const internalLinks = [];
  const fleetCrossDomainLinks = [];
  const negativeIcpAnchors = [];

  for (const href of hubAnchors) {
    if (hasNegativeIcpToken(href)) {
      negativeIcpAnchors.push(href);
      continue;
    }
    if (href.startsWith("/")) {
      internalLinks.push(`${prodBaseUrl}${href}`);
      continue;
    }
    try {
      const u = new URL(href);
      if (u.host === parsedOrigin.host) {
        internalLinks.push(href);
      } else if (
        u.host === "agiscorecard.com" ||
        u.host.endsWith(".agiscorecard.com") ||
        u.host === "getecoback.com" ||
        u.host.endsWith(".getecoback.com")
      ) {
        fleetCrossDomainLinks.push(href);
      }
    } catch {
      // ignore mailto: / fragment links
    }
  }

  if (negativeIcpAnchors.length > 0) {
    anomalies.push(`Negative ICP links leaked into HTML anchors: ${negativeIcpAnchors.length}`);
  }

  const findings = {
    mode: "live",
    prodBaseUrl,
    robots: {
      status: robotsStatus,
      clean: robotsEdgeClean === 1,
      hasSitemapDirective: robotsHasSitemap,
      hijack: robotsHijack,
    },
    mcpBridge: {
      htmlStatus: mcpHtmlStatus,
      htmlGetOk: mcpHtmlGetOk,
      zeroSetCookie: mcpHtmlZeroCookies,
      crawlableLinksCount: mcpHtmlLinks.length,
      rpcStatus: mcpRpcStatus,
      jsonRpcToolsOk: mcpJsonRpcToolsOk,
      toolsCount: mcpToolsNames.length,
      toolNames: mcpToolsNames,
    },
    llms: llmsChecks,
    sitemap: {
      status: sitemapStatus,
      urlsCount: sitemapUrlsCount,
      pure: sitemapPure,
      violations: sitemapViolations,
    },
    crossDomainLinks: {
      euBatteryStatus,
      internalLinksCount: [...new Set(internalLinks)].length,
      fleetCrossDomainLinks: [...new Set(fleetCrossDomainLinks)],
    },
    anomalies,
  };

  const row = {
    run_id: runId,
    robots_edge_clean: robotsEdgeClean,
    mcp_html_bridge_ok: mcpHtmlBridgeOk,
    sitemap_urls_count: sitemapUrlsCount,
    cf_managed_robots_hijack: cfManagedRobotsHijack,
    findings_json: JSON.stringify(findings),
    created_at: nowIso,
  };

  // ---------------------------------------------------------------------------
  // 6. Persist Row into `seo_forensic_runs` (`options.db` or `gtm-telemetry`)
  // ---------------------------------------------------------------------------
  let telemetryPersistence = {
    persisted: false,
    target: "none",
    count: 0,
  };

  if (db) {
    await insertForensicRunIntoDb(db, row);
    telemetryPersistence = {
      persisted: true,
      target: "local_db",
      count: 1,
    };
  } else {
    const gtmAdminToken = String(env.GTM_ADMIN_TOKEN || "").trim();
    if (gtmAdminToken) {
      try {
        const telRes = await fetchFn(`${prodBaseUrl}/api/internal/gtm-telemetry`, {
          method: "POST",
          headers: {
            authorization: `Bearer ${gtmAdminToken}`,
            "content-type": "application/json",
            "user-agent": PROBE_USER_AGENT,
          },
          body: JSON.stringify({
            action: "log_seo_forensics",
            run: row,
          }),
        });
        telemetryPersistence = {
          persisted: Boolean(telRes.ok),
          target: "remote_gtm_telemetry",
          status: Number(telRes.status ?? 0),
          count: telRes.ok ? 1 : 0,
        };
      } catch (err) {
        telemetryPersistence = {
          persisted: false,
          target: "remote_gtm_telemetry",
          count: 0,
          error: err instanceof Error ? err.message : String(err),
        };
      }
    }
  }

  const healthy =
    robotsEdgeClean === 1 &&
    mcpHtmlBridgeOk === 1 &&
    cfManagedRobotsHijack === 0 &&
    sitemapPure &&
    anomalies.length === 0;

  const report = {
    ok: healthy,
    healthy,
    dryRun: false,
    nowIso,
    prodBaseUrl,
    row,
    findings,
    telemetryPersistence,
  };

  if (options.outPath) {
    const resolvedOut = path.resolve(String(options.outPath));
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.writeFileSync(resolvedOut, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  return report;
}

function parseCliArgs(argv) {
  let dryRun = false;
  let outPath = null;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--dry-run") {
      dryRun = true;
    } else if (arg === "--out" && argv[i + 1]) {
      outPath = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--out=")) {
      outPath = arg.slice("--out=".length);
    }
  }
  return { dryRun, outPath };
}

async function main() {
  const { dryRun, outPath } = parseCliArgs(process.argv.slice(2));
  const report = await runLiveSeoGeoForensics({ dryRun, outPath });
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  if (!report.healthy && !dryRun) {
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((err) => {
    console.error("[live-seo-geo-forensics] fatal:", err?.message || err);
    process.exit(1);
  });
}
