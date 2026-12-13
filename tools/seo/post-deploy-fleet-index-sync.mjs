#!/usr/bin/env node
/**
 * Continuous Zero-Touch Post-Deploy Fleet SEO & GEO Auto-Indexing Runner
 * (`tools/seo/post-deploy-fleet-index-sync.mjs`)
 *
 * Automatically executes after every `main` page/sitemap deployment and daily cron:
 * 1. Audits live Google SEO (`Googlebot`, `Google-Safety`) & AI GEO (`GoogleAgent-URLContext`,
 *    `OAI-SearchBot`) HTTP 200 reachability across `siteready.agiscorecard.com`,
 *    `agiscorecard.com`, and `getecoback.com` (never touching frozen fleet properties).
 * 2. Extracts all live URLs from each domain's XML sitemaps and batch-submits every
 *    verified host to IndexNow (`https://api.indexnow.org/indexnow` -> Bing, Yandex, Naver,
 *    Seznam, ChatGPT Search, Perplexity, Microsoft Copilot).
 * 3. Triggers `runAutoGscVerifyAndSubmit` (`tools/seo/auto-gsc-verify-and-submit.mjs`) to
 *    submit sitemaps and inspect new/priority URLs in Google Search Console whenever GSC API
 *    is enabled on the service account project (degrading gracefully without failing CI).
 */

import dns from "node:dns";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import {
  PRIORITY_INSPECTION_PATHS,
  runAutoGscVerifyAndSubmit,
  validateSitemapXmlPurity,
} from "./auto-gsc-verify-and-submit.mjs";

if (typeof dns.setDefaultResultOrder === "function") {
  dns.setDefaultResultOrder("ipv4first");
}

export const FLEET_INDEXNOW_KEY = "e8a4f92c1b7d4e6a9c3f0b2d5e7a8c1f";
export const AGISCORECARD_INDEXNOW_KEY = "16507d8e1997c4be371f5fbaf7ac1985";
export const GETECOBACK_INDEXNOW_KEY = "dc2860e32f47689a11c7bc07a21f6ffb";
export const INDEXNOW_ENDPOINT = "https://api.indexnow.org/indexnow";

export const FLEET_SEO_TARGETS = Object.freeze([
  {
    host: "siteready.agiscorecard.com",
    origin: "https://siteready.agiscorecard.com",
    indexNowKey: FLEET_INDEXNOW_KEY,
    sitemaps: [
      "https://siteready.agiscorecard.com/sitemap.xml",
      "https://siteready.agiscorecard.com/sitemap-eu-scorecards.xml",
    ],
    enforceCorePurityOnFirstSitemap: true,
  },
  {
    host: "agiscorecard.com",
    origin: "https://agiscorecard.com",
    indexNowKey: AGISCORECARD_INDEXNOW_KEY,
    sitemaps: ["https://agiscorecard.com/sitemap.xml"],
    enforceCorePurityOnFirstSitemap: false,
  },
  {
    host: "getecoback.com",
    origin: "https://getecoback.com",
    indexNowKey: GETECOBACK_INDEXNOW_KEY,
    sitemaps: ["https://getecoback.com/sitemap.xml"],
    enforceCorePurityOnFirstSitemap: false,
  },
]);

/**
 * Resolves the hosted IndexNow verification key for a given fleet target:
 * - Honors `options.indexNowKey` ONLY when explicitly passed in `options` (e.g. single-key tests).
 * - Falls back to `target.indexNowKey` whenever `process.env.INDEXNOW_KEY` is unset or matches
 *   `siteready.agiscorecard.com`'s key (`FLEET_INDEXNOW_KEY`), preventing `KEY_NOT_HOSTED` 404s
 *   on `agiscorecard.com` and `getecoback.com`.
 */
export function resolveTargetIndexNowKey(target, options = {}, env = process.env) {
  if (typeof options?.indexNowKey === "string" && options.indexNowKey.trim()) {
    return options.indexNowKey.trim();
  }
  const targetKey = String(target?.indexNowKey || "").trim();
  const effectiveEnv = options?.env ?? env;
  const envKey = String(effectiveEnv?.INDEXNOW_KEY || "").trim();
  if (targetKey && (!envKey || envKey === FLEET_INDEXNOW_KEY)) {
    return targetKey;
  }
  return envKey || targetKey || FLEET_INDEXNOW_KEY;
}

const CRAWLER_PROBES = Object.freeze([
  {
    id: "google_inspection_seo",
    ua: "Mozilla/5.0 (compatible; Google-InspectionTool/1.0)",
  },
  {
    id: "google_safety",
    ua: "Google-Safety",
  },
  {
    id: "gemini_url_context_geo",
    ua: "GoogleAgent-URLContext",
  },
  {
    id: "openai_searchbot_geo",
    ua: "OAI-SearchBot/1.0",
  },
]);

function extractLocUrlsFromXml(xmlText) {
  const urls = [];
  const seen = new Set();
  for (const match of String(xmlText || "").matchAll(/<loc>([^<]+)<\/loc>/gi)) {
    const u = String(match[1] || "").trim();
    if (u && !seen.has(u)) {
      seen.add(u);
      urls.push(u);
    }
  }
  return urls;
}

async function fetchWithTimeout(fetchFn, url, init = {}, timeoutMs = 10_000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    return await fetchFn(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function runFleetPostDeployIndexSync(options = {}) {
  const dryRun = Boolean(options.dryRun);
  const fetchFn = options.fetchFn ?? globalThis.fetch;

  if (dryRun) {
    return {
      ok: true,
      dryRun: true,
      domains: FLEET_SEO_TARGETS.map((t) => ({
        host: t.host,
        indexNowKey: resolveTargetIndexNowKey(t, options),
        sitemapUrls: 0,
        crawlerHealthOk: true,
        indexNowStatus: "DRY_RUN_SKIPPED",
      })),
      gscStatus: "DRY_RUN_SKIPPED",
    };
  }

  const domainReports = [];

  for (const target of FLEET_SEO_TARGETS) {
    const targetIndexNowKey = resolveTargetIndexNowKey(target, options);

    // 1. Probe SEO & GEO crawlers on root + /llms.txt
    const crawlerStatuses = {};
    let crawlerHealthOk = true;
    for (const probe of CRAWLER_PROBES) {
      try {
        const res = await fetchWithTimeout(fetchFn, `${target.origin}/`, {
          headers: { "User-Agent": probe.ua },
        });
        crawlerStatuses[probe.id] = res.status;
        if (res.status < 200 || res.status >= 400) {
          crawlerHealthOk = false;
        }
      } catch {
        crawlerStatuses[probe.id] = 0;
        crawlerHealthOk = false;
      }
    }

    // 2. Collect all live sitemap URLs
    const allUrls = [];
    const seenUrls = new Set();
    let purityValid = true;

    for (let i = 0; i < target.sitemaps.length; i++) {
      const smUrl = target.sitemaps[i];
      try {
        const smRes = await fetchWithTimeout(fetchFn, smUrl, {
          headers: { "User-Agent": "FleetAnalyticsProbe/1.0" },
        });
        if (!smRes.ok) continue;
        const xml = await smRes.text();
        if (i === 0 && target.enforceCorePurityOnFirstSitemap) {
          const purity = validateSitemapXmlPurity(xml, smUrl);
          purityValid = Boolean(purity.pure ?? purity.valid);
        }
        for (const loc of extractLocUrlsFromXml(xml)) {
          if (!seenUrls.has(loc)) {
            seenUrls.add(loc);
            allUrls.push(loc);
          }
        }
      } catch {
        // Non-fatal per-sitemap fetch guard
      }
    }

    // 3. Check if host serves `/<targetIndexNowKey>.txt` == 200, then submit full URL list to IndexNow
    const keyLocation = `${target.origin}/${targetIndexNowKey}.txt`;
    let keyHosted = false;
    try {
      const keyRes = await fetchWithTimeout(fetchFn, keyLocation, {
        headers: { "User-Agent": "IndexNow/1.0" },
      });
      if (keyRes.ok) {
        const keyBody = (await keyRes.text()).trim();
        keyHosted = keyBody === targetIndexNowKey;
      }
    } catch {
      keyHosted = false;
    }

    let indexNowHttpStatus = 0;
    let indexNowResult = "KEY_NOT_HOSTED";
    if (keyHosted && allUrls.length > 0 && purityValid) {
      try {
        const idxRes = await fetchWithTimeout(
          fetchFn,
          INDEXNOW_ENDPOINT,
          {
            method: "POST",
            headers: { "Content-Type": "application/json; charset=utf-8" },
            body: JSON.stringify({
              host: target.host,
              key: targetIndexNowKey,
              keyLocation,
              urlList: allUrls.slice(0, 10_000),
            }),
          },
          15_000
        );
        indexNowHttpStatus = idxRes.status;
        indexNowResult =
          idxRes.status === 200 || idxRes.status === 202
            ? `SUBMITTED_OK (${idxRes.status})`
            : `HTTP_${idxRes.status}`;
      } catch {
        indexNowResult = "NETWORK_ERROR";
      }
    }

    domainReports.push({
      host: target.host,
      indexNowKey: targetIndexNowKey,
      sitemapUrlCount: allUrls.length,
      purityValid,
      crawlerHealthOk,
      crawlerStatuses,
      keyHosted,
      indexNowHttpStatus,
      indexNowResult,
    });
  }

  // 4. Attempt automated Google Search Console sitemap submission & priority URL inspection
  let gscSummary = { status: "SKIPPED", detail: "uninitialized" };
  if (options.skipGsc || (options.fetchFn && !options.runGsc)) {
    gscSummary = { status: "SKIPPED_CUSTOM_FETCH", detail: "skipped_under_mock_fetch" };
  } else {
    try {
      const expandedPriorityPaths = [
        "/",
        "/ai-agent-readiness-checker",
        "/eu-battery-passport-qr-generator",
        "/bfsg-accessibility-checker",
        ...PRIORITY_INSPECTION_PATHS,
      ].slice(0, 12);

      const gscOut = await runAutoGscVerifyAndSubmit({
        dryRun: false,
        inspectionPaths: expandedPriorityPaths,
      });
      gscSummary = {
        status: String(gscOut?.status || (gscOut?.ok ? "OK" : "DEGRADED")),
        detail: String(gscOut?.reason || gscOut?.code || "completed").slice(0, 180),
      };
    } catch (err) {
      gscSummary = {
        status: "DEGRADED_NON_BLOCKING",
        detail: String(err instanceof Error ? err.message : err).slice(0, 180),
      };
    }
  }

  // 5. Write Markdown table to $GITHUB_STEP_SUMMARY if running inside GitHub Actions
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (summaryPath) {
    const mdLines = [
      "## Fleet Post-Deploy SEO & GEO Auto-Indexing Summary",
      "",
      "| Domain | Sitemap URLs | Googlebot / Safety / Gemini / OAI | IndexNow Key | IndexNow Push |",
      "| --- | ---: | --- | --- | --- |",
      ...domainReports.map((d) => {
        const cs = d.crawlerStatuses;
        const botSummary = `GSC:${cs.google_inspection_seo} / Safe:${cs.google_safety} / Gemini:${cs.gemini_url_context_geo} / OAI:${cs.openai_searchbot_geo}`;
        return `| \`${d.host}\` | ${d.sitemapUrlCount} | ${botSummary} | ${d.keyHosted ? "200 OK" : "404"} | **${d.indexNowResult}** |`;
      }),
      "",
      `- **Google Search Console Automation**: \`${gscSummary.status}\` (${gscSummary.detail})`,
      "",
    ];
    fs.appendFileSync(summaryPath, `${mdLines.join("\n")}\n`, "utf8");
  }

  return {
    ok: true,
    dryRun: false,
    domains: domainReports,
    gsc: gscSummary,
  };
}

const isDirectCli =
  process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1];

if (isDirectCli) {
  const dryRun = process.argv.includes("--dry-run");
  runFleetPostDeployIndexSync({ dryRun })
    .then((report) => {
      console.log(JSON.stringify(report, null, 2));
    })
    .catch((err) => {
      console.error("[post-deploy-fleet-index-sync] fatal:", err);
      process.exitCode = 1;
    });
}
