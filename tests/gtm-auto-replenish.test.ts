import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  handleGtmTelemetryGet,
  handleGtmTelemetryPost,
} from "@/app/api/internal/gtm-telemetry/handler";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(__dirname, "..");

interface DiscoverAutoReplenishModule {
  DEFAULT_LIVE_SEEDS_CSV_PATH: string;
  extractLiveWebCandidateDomains: (rawMarkup: string) => string[];
  discoverLiveWebSmbCandidates: (options?: Record<string, unknown>) => Promise<{
    candidates: Array<{ domain: string; subVertical: string; source: string }>;
    queriesRun: number;
  }>;
  discoverDeSmbSeeds: (options?: Record<string, unknown>) => Promise<{
    ok: boolean;
    limit: number;
    domains: string[];
    rejected: Array<{ domain: string; reason: string }>;
    summary: {
      totalEvaluated: number;
      qualifiedCount: number;
      rejectedCount: number;
      skippedKnownCount: number;
      liveWebQueriesRun: number;
      liveWebCandidateCount: number;
      liveWebQualifiedCount: number;
      enterpriseBlockedCount: number;
    };
  }>;
}

interface QualifySmbModule {
  checkEnterpriseDenylistSync: (rawTarget: string) => {
    blocked: boolean;
    hostname: string;
    matchedRule: string | null;
    reason: string | null;
  };
}

interface EuEnergyRunnerModule {
  parseTargetsCsv: (csvText: string) => Array<{ domain: string; segment: string }>;
}

async function loadDiscoverSeeds(): Promise<DiscoverAutoReplenishModule> {
  return (await import(
    pathToFileURL(path.join(WORKSPACE_ROOT, "tools/gtm/discover-de-seeds.mjs")).href
  )) as DiscoverAutoReplenishModule;
}

async function loadQualifySmb(): Promise<QualifySmbModule> {
  return (await import(
    pathToFileURL(
      path.join(WORKSPACE_ROOT, "tools/siteready-lead-radar/qualify-smb-target.mjs")
    ).href
  )) as QualifySmbModule;
}

async function loadEuEnergyRunner(): Promise<EuEnergyRunnerModule> {
  return (await import(
    pathToFileURL(
      path.join(WORKSPACE_ROOT, "tools/siteready-lead-radar/eu-energy-runner.mjs")
    ).href
  )) as EuEnergyRunnerModule;
}

afterEach(() => {
  clearDppTestEnv();
  vi.restoreAllMocks();
});

describe("Autonomous GTM Seed Replenishment (Batch Expansion + Skip Known + Live Web Auto-Discovery)", () => {
  it("verifies de-smb-live-seeds.csv holds >= 245 unique SMB domains, >= 165 CN_HK rows, and 0 Negative ICP giants", async () => {
    const { DEFAULT_LIVE_SEEDS_CSV_PATH } = await loadDiscoverSeeds();
    const { checkEnterpriseDenylistSync } = await loadQualifySmb();
    const { parseTargetsCsv } = await loadEuEnergyRunner();

    const rawCsv = fs.readFileSync(DEFAULT_LIVE_SEEDS_CSV_PATH, "utf8");
    const rows = parseTargetsCsv(rawCsv);
    const unique = new Set<string>();

    for (const row of rows) {
      const deny = checkEnterpriseDenylistSync(row.domain);
      expect(deny.blocked, `Unexpected enterprise domain: ${row.domain}`).toBe(false);
      unique.add(deny.hostname);
    }

    expect(rows.length).toBeGreaterThanOrEqual(245);
    expect(unique.size).toBe(rows.length);

    const cnHkRows = rawCsv
      .split(/\r?\n/)
      .slice(1)
      .filter((line) => /\bCN_HK\b/i.test(line));
    expect(cnHkRows.length).toBeGreaterThanOrEqual(165);
  });

  it("extracts real storefront domains from Bing RSS (including ck/a base64 redirects), DuckDuckGo HTML, and Reddit RSS while filtering marketplaces & enterprise giants", async () => {
    const { extractLiveWebCandidateDomains } = await loadDiscoverSeeds();

    const bingEncodedTarget = `a1${Buffer.from("https://eu.fresh-ebike-brand.de/collections/48v").toString("base64url")}`;
    const mockMarkup = `
      <rss><channel>
        <item><link>https://www.bing.com/ck/a?u=${bingEncodedTarget}</link></item>
        <item><link>https://www.amazon.de/dp/B0TEST1234</link></item>
        <item><link>https://de.ecoflow.com/products/delta-3</link></item>
        <item><link>https://ankersolix.com/products/solarbank</link></item>
        <item><link>https://sigenergy.com/products/sigenstor</link></item>
        <item><link>https://www.heise.de/news/balkonkraftwerk-test</link></item>
        <item><link>https://solar-lifepo4-smb.eu/products/51v-100ah</link></item>
      </channel></rss>
      <a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent("https://www.nordic-powerstation.de/pages/eu-warehouse")}">Nordic</a>
      <a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent("https://www.youtube.com/watch?v=abc")}">YT</a>
      <a class="result__a" href="//duckduckgo.com/l/?uddg=${encodeURIComponent("https://www.bosch-ebike.com/de/")}">Bosch</a>
    `;

    const domains = extractLiveWebCandidateDomains(mockMarkup);
    expect(domains).toEqual(
      expect.arrayContaining([
        "eu.fresh-ebike-brand.de",
        "solar-lifepo4-smb.eu",
        "nordic-powerstation.de",
      ])
    );
    expect(domains).toHaveLength(3);
  });

  it("skips already-known DB_EU domains via excludeDomains and automatically supplements exhausted CSV pools via zero-API live web discovery", async () => {
    const { DEFAULT_LIVE_SEEDS_CSV_PATH, discoverDeSmbSeeds } = await loadDiscoverSeeds();
    const { parseTargetsCsv } = await loadEuEnergyRunner();

    const allCsvDomains = parseTargetsCsv(
      fs.readFileSync(DEFAULT_LIVE_SEEDS_CSV_PATH, "utf8")
    ).map((r) => r.domain);

    const mockWebFetch = (async (input: RequestInfo | URL) => {
      const urlStr = typeof input === "string" ? input : input.toString();
      if (urlStr.includes("bing.com/search")) {
        return new Response(
          `<?xml version="1.0"?><rss><channel>
            <item><link>https://auto-fresh-lifepo4.de/collections/solar</link></item>
            <item><link>https://auto-fresh-ebike.eu/collections/eu-warehouse</link></item>
            <item><link>https://offtopic-tech-blog.com/articles/shenzhen-guide</link></item>
            <item><link>https://ecoflow.com/de</link></item>
            <item><link>https://amazon.de/dp/B0123</link></item>
          </channel></rss>`,
          { status: 200, headers: { "content-type": "application/xml" } }
        );
      }
      return new Response("<html></html>", {
        status: 200,
        headers: { "content-type": "text/html" },
      });
    }) as typeof fetch;

    const mockStorefrontFetch = (async (input: RequestInfo | URL) => {
      const host = new URL(typeof input === "string" ? input : input.toString()).hostname;
      if (host.includes("offtopic-tech-blog.com")) {
        return new Response(
          "<!doctype html><html lang='en'><head><title>Shenzhen Travel Blog</title></head><body><h1>Best noodles in Shenzhen</h1></body></html>",
          { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }
      return new Response(
        `<!doctype html><html lang="de"><head><title>${host} — 48V LiFePO4 Speicher &amp; E-Bike Akku</title><link rel="stylesheet" href="https://cdn.shopify.com/s/files/1/01/base.css" /></head><body><h1>2.56 kWh LiFePO4 Balkonkraftwerk Speicher</h1></body></html>`,
        { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
      );
    }) as typeof fetch;

    const res = await discoverDeSmbSeeds({
      limit: 5,
      dryRun: false,
      excludeDomains: allCsvDomains,
      enableLiveWebDiscovery: true,
      webDiscoveryFetchFn: mockWebFetch,
      fetchFn: mockStorefrontFetch,
      skippedLogPath: false,
      daySeed: 12,
    });

    expect(res.ok).toBe(true);
    expect(res.summary.skippedKnownCount).toBe(allCsvDomains.length);
    expect(res.summary.liveWebQueriesRun).toBeGreaterThan(0);
    expect(res.summary.liveWebCandidateCount).toBe(3);
    expect(res.summary.liveWebQualifiedCount).toBe(2);
    expect(res.domains).toEqual(
      expect.arrayContaining(["auto-fresh-lifepo4.de", "auto-fresh-ebike.eu"])
    );
    expect(res.domains).not.toContain("offtopic-tech-blog.com");
    expect(res.domains).not.toContain("ecoflow.com");
    expect(res.rejected).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          domain: "offtopic-tech-blog.com",
          reason: "live_web_no_battery_vertical",
        }),
      ])
    );
  });

  it("exposes known_domains via GET ?include_known_domains=1, enforces min_age_hours + 08:00 UTC+8 Day 1+ anchoring, and supports suppress_domains cleanup", async () => {
    const adminToken = "gtm_auto_replenish_test_token";
    const nowIso = "2026-12-15T10:30:00.000Z"; // 18:30 UTC+8
    const env = installSqlBackedDppTestEnv({
      APP_URL: "https://siteready.agiscorecard.com",
      PROD_BASE_URL: "https://siteready.agiscorecard.com",
      GTM_ADMIN_TOKEN: adminToken,
      OUTREACH_FROM_EMAIL: "audit@mail.siteready-eu.com",
      GTM_WARMUP_START_ISO: "2026-12-01T00:00:00.000Z",
      GTM_MAX_DAILY_CAP: "40",
    });

    // 1) Seed 3 matured (>48h old) SENT leads and 1 recent (<48h old) SENT lead
    const seedLeads = [
      { domain: "matured-a.de", sentAt: "2026-12-12T01:00:00.000Z" },
      { domain: "matured-b.de", sentAt: "2026-12-12T02:00:00.000Z" },
      { domain: "matured-c.de", sentAt: "2026-12-12T03:00:00.000Z" },
      { domain: "too-recent.de", sentAt: "2026-12-15T01:00:00.000Z" },
    ];

    for (const [idx, item] of seedLeads.entries()) {
      await env.DB_EU.prepare(
        `INSERT INTO gtm_leads (
           domain, brand_name, entity_region, sub_vertical, contact_email,
           flagship_sku, wcag_critical_count, mx_valid, audit_live_verified,
           outreach_channel, outreach_status
         ) VALUES (?, ?, 'CN_HK', 'EBIKE', ?, 'EB-48V', 3, 1, 1, 'EMAIL_AND_LINKEDIN', 'SENT')`
      )
        .bind(item.domain, `Brand ${idx}`, `b2b@${item.domain}`)
        .run();

      await env.DB_EU.prepare(
        `INSERT INTO gtm_send_queue (
           queue_id, domain, recipient_email, step_type, subject, text_body,
           scheduled_for, sent_at, provider_msg_id, status, created_at
         ) VALUES (?, ?, ?, 'INITIAL_CNY_AUDIT', 'Init', ?, ?, ?, ?, 'SENT', ?)`
      )
        .bind(
          `q_init_${idx}`,
          item.domain,
          `b2b@${item.domain}`,
          `3处BFSG缺陷 https://siteready.agiscorecard.com/scorecard/eu-audit/${item.domain}`,
          item.sentAt,
          item.sentAt,
          `re_msg_${idx}`,
          item.sentAt
        )
        .run();
    }

    // Verify GET ?include_known_domains=1 returns all 4 known domains
    const getRes = await handleGtmTelemetryGet(
      new Request(
        "https://siteready.agiscorecard.com/api/internal/gtm-telemetry?include_known_domains=1",
        {
          headers: { Authorization: `Bearer ${adminToken}` },
        }
      ),
      env
    );
    expect(getRes.status).toBe(200);
    const getJson = (await getRes.json()) as { known_domains?: string[] };
    expect(getJson.known_domains).toEqual(
      expect.arrayContaining([
        "matured-a.de",
        "matured-b.de",
        "matured-c.de",
        "too-recent.de",
      ])
    );

    // Daily quota = 2, and 1 already sent today (too-recent.de at 2026-12-15T01:00Z) -> day0Capacity = 1
    // So matured-a.de schedules on Day 0, while matured-b.de & matured-c.de overflow to Day 1 anchored at 00:00 UTC (08:00 UTC+8)!
    const postRes = await handleGtmTelemetryPost(
      new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          action: "enqueue_followup_geo_dpp",
          now_iso: nowIso,
          daily_quota: 2,
          min_age_hours: 48,
          stagger_ms: 5 * 60_000,
        }),
      }),
      env
    );
    expect(postRes.status).toBe(200);
    const postJson = (await postRes.json()) as {
      enqueuedFollowupCount: number;
      skippedTooRecentCount: number;
    };
    expect(postJson.enqueuedFollowupCount).toBe(3);
    expect(postJson.skippedTooRecentCount).toBe(1);

    const followups = await env.DB_EU.prepare(
      "SELECT domain, scheduled_for FROM gtm_send_queue WHERE step_type = 'FOLLOWUP_GEO_AND_DPP_UPGRADE' ORDER BY scheduled_for ASC"
    ).all<{ domain: string; scheduled_for: string }>();

    expect(followups.results).toHaveLength(3);
    expect(followups.results[0]).toEqual({
      domain: "matured-a.de",
      scheduled_for: "2026-12-15T10:30:00.000Z",
    });
    expect(followups.results[1]).toEqual({
      domain: "matured-b.de",
      scheduled_for: "2026-12-16T00:00:00.000Z", // 08:00 UTC+8!
    });
    expect(followups.results[2]).toEqual({
      domain: "matured-c.de",
      scheduled_for: "2026-12-16T00:05:00.000Z", // 08:05 UTC+8!
    });

    // Verify suppress_domains blocks domain & cancels any QUEUED rows cleanly
    const supRes = await handleGtmTelemetryPost(
      new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          action: "suppress_domains",
          domains: ["matured-c.de"],
          reason: "MANUAL",
        }),
      }),
      env
    );
    expect(supRes.status).toBe(200);
    const supJson = (await supRes.json()) as {
      suppressedCount: number;
      cancelledQueueCount: number;
    };
    expect(supJson.suppressedCount).toBe(1);
    expect(supJson.cancelledQueueCount).toBe(1);
  });

  it("idempotently enqueues READY mx_valid CN_HK leads missing from gtm_send_queue while strictly blocking DE_EU, mx_valid=0, LINKEDIN_ONLY, and Negative ICP", async () => {
    const env = installSqlBackedDppTestEnv();
    const adminToken = "test_gtm_admin_token_ready_cnhk";
    env.GTM_ADMIN_TOKEN = adminToken;
    const nowIso = "2026-12-17T23:30:00.000Z";

    const seedLeads = [
      {
        domain: "agile-ebike-sz.com",
        brand: "Agile E-Bike Shenzhen",
        region: "CN_HK",
        email: "export@agile-ebike-sz.com",
        mx: 1,
        channel: "EMAIL_AND_LINKEDIN",
        status: "READY",
      },
      {
        domain: "de-bike-importer.de",
        brand: "DE Bike GmbH",
        region: "DE_EU",
        email: "info@de-bike-importer.de",
        mx: 1,
        channel: "EMAIL_AND_LINKEDIN",
        status: "READY",
      },
      {
        domain: "no-mx-storage.com",
        brand: "NoMX Storage",
        region: "CN_HK",
        email: "sales@no-mx-storage.com",
        mx: 0,
        channel: "EMAIL_AND_LINKEDIN",
        status: "READY",
      },
      {
        domain: "linkedin-only-pack.com",
        brand: "LinkedIn Only Pack",
        region: "CN_HK",
        email: "sales@linkedin-only-pack.com",
        mx: 1,
        channel: "LINKEDIN_ONLY",
        status: "READY",
      },
      {
        domain: "sigenergy.com",
        brand: "Sigenergy",
        region: "CN_HK",
        email: "hello@sigenergy.com",
        mx: 1,
        channel: "EMAIL_AND_LINKEDIN",
        status: "READY",
      },
    ];

    for (const lead of seedLeads) {
      await env.DB_EU.prepare(
        `INSERT INTO gtm_leads (
          domain, brand_name, entity_region, sub_vertical, contact_email, flagship_sku,
          wcag_critical_count, mx_valid, outreach_channel, outreach_status, created_at, updated_at
        ) VALUES (?, ?, ?, 'EBIKE', ?, 'LMT-500Wh', 3, ?, ?, ?, ?, ?)`
      )
        .bind(
          lead.domain,
          lead.brand,
          lead.region,
          lead.email,
          lead.mx,
          lead.channel,
          lead.status,
          nowIso,
          nowIso
        )
        .run();
    }

    const res = await handleGtmTelemetryPost(
      new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          action: "enqueue_ready_cn_hk",
          now_iso: nowIso,
          daily_quota: 5,
        }),
      }),
      env
    );
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      ok: boolean;
      enqueuedCount: number;
      skippedCount: number;
    };
    expect(json.ok).toBe(true);
    expect(json.enqueuedCount).toBe(1);
    expect(json.skippedCount).toBe(1);

    const queued = await env.DB_EU.prepare(
      "SELECT domain, step_type, status FROM gtm_send_queue"
    ).all<{ domain: string; step_type: string; status: string }>();
    expect(queued.results).toEqual([
      {
        domain: "agile-ebike-sz.com",
        step_type: "INITIAL_CNY_AUDIT",
        status: "QUEUED",
      },
    ]);

    // Idempotent second call must enqueue 0 duplicates
    const res2 = await handleGtmTelemetryPost(
      new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          action: "enqueue_ready_cn_hk",
          now_iso: nowIso,
          daily_quota: 5,
        }),
      }),
      env
    );
    const json2 = (await res2.json()) as { enqueuedCount: number };
    expect(json2.enqueuedCount).toBe(0);
  });
});
