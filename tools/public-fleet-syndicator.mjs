#!/usr/bin/env node
/**
 * Zero-Cost Public-Runner 6h Autonomous Fleet Syndicator & OAI-SearchBot Canary
 *
 * Runs on public GitHub Actions runners ($0 / 0 private Actions quota consumed):
 *  1. Verifies OAI-SearchBot/1.0 & browser HTTP 200 reachability across the 5 revenue engines + 7 DR-85 GitHub Pages hubs.
 *  2. Parses live sitemap.xml across all 6 verified IndexNow hosts, selects recently updated (<lastmod> within 14d) or priority BOFU URLs,
 *     verifies the live /<key>.txt proof, and submits clean delta batches to api.indexnow.org (Bing / ChatGPT Search / Yandex / Seznam / Naver).
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const DRY_RUN = process.argv.includes('--dry-run') || process.env.SYNDICATOR_DRY_RUN === 'true';
const CURSOR_PATH = path.resolve(process.cwd(), 'benchmarks', 'indexnow-delta-cursor.json');

const FLEET_INDEXNOW_SITES = [
  {
    id: 'siteready',
    host: 'siteready.agiscorecard.com',
    key: 'e8a4f92c1b7d4e6a9c3f0b2d5e7a8c1f',
    sitemapUrl: 'https://siteready.agiscorecard.com/sitemap.xml',
    priorityUrls: [
      'https://siteready.agiscorecard.com/',
      'https://siteready.agiscorecard.com/vs/accessibe',
      'https://siteready.agiscorecard.com/vs/profound',
      'https://siteready.agiscorecard.com/eu-battery',
      'https://siteready.agiscorecard.com/bfsg-accessibility-checker'
    ]
  },
  {
    id: 'agiscorecard',
    host: 'agiscorecard.com',
    key: '16507d8e1997c4be371f5fbaf7ac1985',
    sitemapUrl: 'https://agiscorecard.com/sitemap.xml',
    priorityUrls: [
      'https://agiscorecard.com/skillshield',
      'https://agiscorecard.com/zh/skillshield',
      'https://agiscorecard.com/create'
    ]
  },
  {
    id: 'sourceradar',
    host: 'source.agiscorecard.com',
    key: '16507d8e1997c4be371f5fbaf7ac1985',
    sitemapUrl: 'https://source.agiscorecard.com/sitemap.xml',
    priorityUrls: ['https://source.agiscorecard.com/']
  },
  {
    id: 'baipiaoji',
    host: 'baipiaoji.com',
    key: 'eff219820305c3a59bff78b81c57ffe9',
    sitemapUrl: 'https://baipiaoji.com/sitemap.xml',
    priorityUrls: [
      'https://baipiaoji.com/hot',
      'https://baipiaoji.com/en/hot',
      'https://baipiaoji.com/mor-calculator',
      'https://baipiaoji.com/en/mor-calculator',
      'https://baipiaoji.com/c/api',
      'https://baipiaoji.com/en/c/api',
      'https://baipiaoji.com/en/video-quota-planner'
    ]
  },
  {
    id: 'getecoback',
    host: 'getecoback.com',
    key: 'dc2860e32f47689a11c7bc07a21f6ffb',
    sitemapUrl: 'https://getecoback.com/sitemap.xml',
    priorityUrls: [
      'https://getecoback.com/',
      'https://getecoback.com/guide/was-bedeutet-btu.html'
    ]
  },
  {
    id: 'thedollscout',
    host: 'thedollscout.com',
    key: '0252657e77641154c50b39045dc829f8',
    sitemapUrl: 'https://thedollscout.com/sitemap.xml',
    priorityUrls: [
      'https://thedollscout.com/',
      'https://thedollscout.com/brands/smiski'
    ]
  }
];

const GITHUB_PAGES_HUBS = [
  'https://f-tiger.github.io/opc-kit/',
  'https://f-tiger.github.io/siteready-ai/',
  'https://f-tiger.github.io/agiscorecard-mcp/',
  'https://f-tiger.github.io/shopify-woocommerce-eu-battery-dpp/',
  'https://f-tiger.github.io/us-china-hts-section-301-dataset/',
  'https://f-tiger.github.io/verified-ai-free-tiers/',
  'https://f-tiger.github.io/getecoback-mcp/',
  'https://f-tiger.github.io/xrechnung-bau-875-test-suite/'
];

const OAI_UA =
  'Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot';

function loadCursor() {
  try {
    return JSON.parse(fs.readFileSync(CURSOR_PATH, 'utf8'));
  } catch {
    return { schema: 1, urlFingerprints: {} };
  }
}

function saveCursor(cursor) {
  fs.mkdirSync(path.dirname(CURSOR_PATH), { recursive: true });
  fs.writeFileSync(CURSOR_PATH, JSON.stringify(cursor, null, 2) + '\n', 'utf8');
}

function parseSitemapEntries(xml = '') {
  const out = [];
  for (const m of xml.matchAll(/<url>([\s\S]*?)<\/url>/gi)) {
    const block = m[1];
    const loc = block.match(/<loc>\s*([^<\s]+)\s*<\/loc>/i)?.[1] || '';
    const lastmod = block.match(/<lastmod>\s*([^<\s]+)\s*<\/lastmod>/i)?.[1] || '';
    if (loc.startsWith('https://')) {
      out.push({ loc, lastmod });
    }
  }
  return out;
}

async function probeOaiCanary(url) {
  try {
    const res = await fetch(url, {
      headers: { 'User-Agent': OAI_UA, Accept: 'text/html,text/plain,*/*' },
      redirect: 'follow',
      signal: AbortSignal.timeout(7000)
    });
    const text = (await res.text()).slice(0, 3000);
    const blocked = /Just a moment\.\.\.|Attention Required! \| Cloudflare/i.test(text);
    return { url, status: res.status, ok: res.status === 200 && !blocked, blocked };
  } catch (err) {
    return { url, status: 0, ok: false, error: String(err?.message || err).slice(0, 80) };
  }
}

async function fetchDynamicActiveVentures() {
  const endpoint =
    process.env.OPC_VENTURE_SYNDICATION_URL ||
    'https://opc-growth-cro.cloud.run/api/v1/syndication/active-ventures';
  try {
    const res = await fetch(endpoint, {
      headers: { Accept: 'application/json', 'User-Agent': OAI_UA },
      signal: AbortSignal.timeout(8000)
    });
    if (!res.ok) return [];
    const data = await res.json().catch(() => ({}));
    return Array.isArray(data?.activeVentures) ? data.activeVentures : [];
  } catch {
    return [];
  }
}

async function main() {
  const cursor = loadCursor();
  const cutoffMs = Date.now() - 14 * 86400 * 1000;

  // 0. Auto-discover newly launched Autonomous Venture Factory sites from Growth CRO OS
  const dynamicVentures = await fetchDynamicActiveVentures();
  const seenHosts = new Set(FLEET_INDEXNOW_SITES.map((s) => s.host));
  const allSyndicationSites = [...FLEET_INDEXNOW_SITES];
  const dynamicGhPages = [];

  for (const v of dynamicVentures) {
    const host = String(v?.host || '').trim().toLowerCase();
    const key = String(v?.indexNowKey || '').trim();
    if (!host || !key || seenHosts.has(host)) continue;
    seenHosts.add(host);
    allSyndicationSites.push({
      id: v.ventureId || host.split('.')[0],
      host,
      key,
      sitemapUrl: v.sitemapUrl || `https://${host}/sitemap.xml`,
      priorityUrls: Array.isArray(v.priorityUrls) && v.priorityUrls.length > 0 ? v.priorityUrls : [`https://${host}/`]
    });
    if (v.ghPagesUrl && String(v.ghPagesUrl).startsWith('https://')) {
      dynamicGhPages.push(v.ghPagesUrl);
    }
  }

  // 1. Canary sweep across DR-85 GitHub Pages hubs + active fleet & autonomous venture llms.txt/homepages
  const canaryTargets = [
    ...new Set([
      ...GITHUB_PAGES_HUBS,
      ...dynamicGhPages,
      'https://siteready.agiscorecard.com/llms.txt',
      'https://agiscorecard.com/llms.txt',
      'https://source.agiscorecard.com/llms.txt',
      'https://baipiaoji.com/llms.txt',
      'https://getecoback.com/llms.txt',
      'https://thedollscout.com/',
      ...dynamicVentures.map((v) => `https://${v.host}/llms.txt`)
    ])
  ];
  const canaryResults = await Promise.all(canaryTargets.map(probeOaiCanary));

  // 2. Delta IndexNow submission across all active fleet & autonomous venture domains
  const indexNowReceipts = [];
  for (const site of allSyndicationSites) {
    const keyLocation = `https://${site.host}/${site.key}.txt`;
    try {
      const [keyRes, smRes] = await Promise.all([
        fetch(keyLocation, { headers: { 'User-Agent': OAI_UA }, signal: AbortSignal.timeout(6000) }),
        fetch(site.sitemapUrl, { headers: { 'User-Agent': OAI_UA }, signal: AbortSignal.timeout(8000) })
      ]);
      const keyBody = keyRes.ok ? (await keyRes.text()).trim() : '';
      if (!keyRes.ok || !keyBody.includes(site.key)) {
        indexNowReceipts.push({ site: site.id, host: site.host, skipped: 'KEY_PROOF_MISMATCH', keyStatus: keyRes.status });
        continue;
      }

      const entries = smRes.ok ? parseSitemapEntries(await smRes.text()) : [];
      const candidateMap = new Map();
      for (const u of site.priorityUrls) {
        candidateMap.set(u, TODAY_STAMP());
      }
      for (const e of entries) {
        if (!e.loc.startsWith(`https://${site.host}/`)) continue;
        const ts = e.lastmod ? Date.parse(e.lastmod) : NaN;
        if (!Number.isNaN(ts) && ts >= cutoffMs) {
          candidateMap.set(e.loc, e.lastmod);
        }
      }

      const deltaUrls = [];
      for (const [url, stamp] of candidateMap.entries()) {
        const fp = crypto.createHash('sha256').update(`${url}::${stamp}`).digest('hex').slice(0, 16);
        if (cursor.urlFingerprints[url] !== fp) {
          deltaUrls.push({ url, fp });
        }
        if (deltaUrls.length >= 40) break;
      }

      if (deltaUrls.length === 0) {
        indexNowReceipts.push({ site: site.id, host: site.host, submitted: 0, note: 'NO_DELTA' });
        continue;
      }

      if (DRY_RUN) {
        indexNowReceipts.push({ site: site.id, host: site.host, dryRunWouldSubmit: deltaUrls.length });
        continue;
      }

      const pushRes = await fetch('https://api.indexnow.org/indexnow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({
          host: site.host,
          key: site.key,
          keyLocation,
          urlList: deltaUrls.map((d) => d.url)
        }),
        signal: AbortSignal.timeout(8000)
      });

      if (pushRes.status === 200 || pushRes.status === 202) {
        for (const d of deltaUrls) {
          cursor.urlFingerprints[d.url] = d.fp;
        }
      }
      indexNowReceipts.push({
        site: site.id,
        host: site.host,
        httpStatus: pushRes.status,
        accepted: pushRes.status === 200 || pushRes.status === 202,
        submitted: deltaUrls.length
      });
    } catch (err) {
      indexNowReceipts.push({ site: site.id, host: site.host, error: String(err?.message || err).slice(0, 100) });
    }
  }

  cursor.updatedAtIso = new Date().toISOString();
  if (!DRY_RUN) {
    saveCursor(cursor);
  }

  const canaryOk = canaryResults.filter((c) => c.ok).length;
  console.log(
    JSON.stringify(
      {
        ok: true,
        executedAtIso: cursor.updatedAtIso,
        dryRun: DRY_RUN,
        canarySummary: `${canaryOk}/${canaryResults.length} OAI-SearchBot endpoints healthy`,
        failedCanaries: canaryResults.filter((c) => !c.ok),
        indexNowReceipts
      },
      null,
      2
    )
  );
}

function TODAY_STAMP() {
  return new Date().toISOString().slice(0, 10);
}

main().catch((err) => {
  console.error('PUBLIC_SYNDICATOR_FATAL:', err);
  process.exit(1);
});
