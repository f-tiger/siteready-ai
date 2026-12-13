import { execFileSync, spawnSync } from "node:child_process";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  escapeXml,
  handleEuScorecardsSitemapGet,
  pingIndexNowForScorecards,
} from "@/app/(marketing)/sitemap-eu-scorecards.xml/handler";
import { GET as getEuScorecardsSitemap } from "@/app/(marketing)/sitemap-eu-scorecards.xml/route";
import type { D1DatabaseLike, DppCloudflareEnv } from "@/lib/dpp/runtime";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

const WORKSPACE_ROOT = path.resolve(__dirname, "..");

interface DiscoverDeSeedsModule {
  discoverDeSmbSeeds: (options?: {
    limit?: number;
    dryRun?: boolean;
    csvPath?: string;
    candidates?: string[];
    fetchFn?: typeof fetch;
    skippedLogPath?: string | false | null;
  }) => Promise<{
    ok: boolean;
    dryRun: boolean;
    limit: number;
    domains: string[];
    rejected: Array<{ domain: string; reason: string; matchedRule?: string | null }>;
    summary: {
      totalEvaluated: number;
      qualifiedCount: number;
      rejectedCount: number;
      enterpriseBlockedCount: number;
    };
  }>;
}

interface AutonomousCycleModule {
  RED_LIGHT_DOWNWEIGHT_VALUE: number;
  validateOutreachFromEmailOrThrow: (
    rawFromEmail: string | undefined,
    options?: { dryRun?: boolean; outreachSenderDomain?: string }
  ) => { fromHeader: string; email: string; senderDomain: string };
  runAutonomousCycle: (options?: {
    slot?: string;
    dryRun?: boolean;
    limit?: number;
    nowIso?: string;
    outreachFromEmail?: string;
    outreachSenderDomain?: string;
    prodBaseUrl?: string;
    db?: D1DatabaseLike;
    domains?: string[];
    candidates?: string[];
    harvestedLeads?: Array<Record<string, unknown>>;
    telemetryData?: Record<string, unknown>;
    thresholds?: Record<string, unknown>;
    fetchFn?: typeof fetch;
    indexNowKey?: string;
    indexNowFetchFn?: typeof fetch;
    skippedLogPath?: string | false | null;
  }) => Promise<{
    ok: boolean;
    slot: string;
    dryRun: boolean;
    senderEmail: string;
    discovery: {
      discoveredCount: number;
      harvestedCount: number;
      cnHkLeadCount: number;
      deEuLeadCount: number;
      enqueuedCnHkCount: number;
      enqueuedDeEuCount: number;
      queuedJobs: Array<{
        queue_id: string;
        domain: string;
        recipient_email: string;
        step_type: string;
        subject: string;
        text_body: string;
        scheduled_for: string;
      }>;
      blockedEnterpriseDomains: Array<{ domain: string; reason: string }>;
      organicScorecardDomains: string[];
      indexNow: { sent: boolean; reason?: string; urlCount: number; urlList: string[] };
    } | null;
    dispatch: Record<string, unknown> | null;
    governance: {
      redLightCount: number;
      hasRedLight: boolean;
      weights: {
        weight_ebike: number;
        weight_balcony_storage: number;
        weight_portable_power: number;
      };
      downWeightedVerticals: Array<{ sub_vertical: string; flag: string; newWeight: number }>;
      telegram: { sent: boolean; reason?: string };
    } | null;
  }>;
}

async function loadDiscoverSeedsModule(): Promise<DiscoverDeSeedsModule> {
  const modUrl = pathToFileURL(
    path.join(WORKSPACE_ROOT, "tools/gtm/discover-de-seeds.mjs")
  ).href;
  return (await import(modUrl)) as DiscoverDeSeedsModule;
}

async function loadAutonomousCycleModule(): Promise<AutonomousCycleModule> {
  const modUrl = pathToFileURL(
    path.join(WORKSPACE_ROOT, "tools/gtm/run-autonomous-cycle.mjs")
  ).href;
  return (await import(modUrl)) as AutonomousCycleModule;
}

describe("Track A3 — UWG-Safe German Organic Sitemap/IndexNow & Master Autonomous Cron", () => {
  let env: DppCloudflareEnv;

  beforeEach(() => {
    env = installSqlBackedDppTestEnv({
      APP_URL: "https://siteready.agiscorecard.com",
      PROD_BASE_URL: "https://siteready.agiscorecard.com",
    });
  });

  afterEach(() => {
    clearDppTestEnv();
    vi.restoreAllMocks();
  });

  it("renders valid /sitemap-eu-scorecards.xml with audit_live_verified=1 SMBs (including DE_EU GmbH), excludes unverified & enterprise domains, and sets zero Set-Cookie headers", async () => {
    // 1. Empty table -> graceful HTTP 200 empty <urlset>
    const emptyRes = await getEuScorecardsSitemap(
      new Request("https://siteready.agiscorecard.com/sitemap-eu-scorecards.xml")
    );
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.headers.get("content-type")).toBe("application/xml; charset=utf-8");
    expect(emptyRes.headers.get("cache-control")).toBe("public, max-age=900, s-maxage=3600");
    expect(emptyRes.headers.get("set-cookie")).toBeNull();
    const emptyXml = await emptyRes.text();
    expect(emptyXml).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(emptyXml).toContain('<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">');
    expect(emptyXml).not.toContain("<url>");

    // 2. Seed DE_EU GmbH verified, CN_HK verified, unverified (0), and enterprise poison rows
    const insertSql = `INSERT INTO gtm_leads (
      domain, brand_name, legal_entity, entity_region, sub_vertical,
      contact_email, audit_live_verified, outreach_channel, outreach_status, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`;

    await env.DB_EU.prepare(insertSql)
      .bind(
        "isar-solarspeicher.de",
        "Isar SolarSpeicher",
        "Isar SolarSpeicher Manufaktur GmbH",
        "DE_EU",
        "BALCONY_STORAGE",
        null,
        1,
        "LINKEDIN_ONLY",
        "READY",
        "2026-12-10T06:30:00.000Z"
      )
      .run();

    await env.DB_EU.prepare(insertSql)
      .bind(
        "rheinvolt-ebike.de",
        "RheinVolt Mobility",
        "Shenzhen RheinVolt New Energy Technology Co., Ltd.",
        "CN_HK",
        "EBIKE",
        "b2b@rheinvolt-ebike.de",
        1,
        "EMAIL_AND_LINKEDIN",
        "SENT",
        "2026-12-10T07:15:00.000Z"
      )
      .run();

    // Unverified lead (audit_live_verified = 0) -> MUST NOT appear in sitemap
    await env.DB_EU.prepare(insertSql)
      .bind(
        "unverified-draft-bike.de",
        "Unverified Draft Bike",
        "Draft Bike GmbH",
        "DE_EU",
        "EBIKE",
        null,
        0,
        "LINKEDIN_ONLY",
        "NEW",
        "2026-12-10T07:20:00.000Z"
      )
      .run();

    // Enterprise denylisted rows -> MUST be stripped by double-filter even if audit_live_verified=1
    for (const blockedEnterprise of ["ecoflow.com", "ankersolix.com", "sigenergy.com"]) {
      await env.DB_EU.prepare(insertSql)
        .bind(
          blockedEnterprise,
          "Blocked Enterprise",
          "Enterprise Corp",
          "CN_HK",
          "PORTABLE_POWER",
          null,
          1,
          "BLOCKED",
          "NEW",
          "2026-12-10T07:25:00.000Z"
        )
        .run();
    }

    const res = await handleEuScorecardsSitemapGet(
      new Request("https://siteready.agiscorecard.com/sitemap-eu-scorecards.xml"),
      env
    );
    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
    const xml = await res.text();

    expect(xml).toContain(
      "<loc>https://siteready.agiscorecard.com/scorecard/eu-audit/isar-solarspeicher.de</loc>"
    );
    expect(xml).toContain(
      "<loc>https://siteready.agiscorecard.com/scorecard/eu-audit/rheinvolt-ebike.de</loc>"
    );
    expect(xml).toContain("<lastmod>2026-12-10T06:30:00.000Z</lastmod>");
    expect(xml).toContain("<lastmod>2026-12-10T07:15:00.000Z</lastmod>");

    expect(xml).not.toContain("unverified-draft-bike.de");
    expect(xml).not.toContain("ecoflow.com");
    expect(xml).not.toContain("ankersolix.com");
    expect(xml).not.toContain("sigenergy.com");

    // XML special character escaping check
    expect(escapeXml(`a&b<c>d"e'f`)).toBe("a&amp;b&lt;c&gt;d&quot;e&apos;f");

    // IndexNow helper checks (dryRun, missing key, and live mocked POST)
    const fetchSpy = vi.fn(async () => new Response("", { status: 202 }));

    const dryPing = await pingIndexNowForScorecards({
      domains: ["isar-solarspeicher.de", "ecoflow.com", "sigenergy.com"],
      indexNowKey: "test_indexnow_key_123",
      fetchFn: fetchSpy,
      dryRun: true,
    });
    expect(dryPing.sent).toBe(false);
    expect(dryPing.reason).toBe("dry_run");
    expect(dryPing.urlCount).toBe(1);
    expect(fetchSpy).not.toHaveBeenCalled();

    const missingKeyPing = await pingIndexNowForScorecards({
      domains: ["isar-solarspeicher.de"],
      indexNowKey: "",
      fetchFn: fetchSpy,
      dryRun: false,
    });
    expect(missingKeyPing.sent).toBe(false);
    expect(missingKeyPing.reason).toBe("missing_indexnow_key");
    expect(fetchSpy).not.toHaveBeenCalled();

    const livePing = await pingIndexNowForScorecards({
      domains: ["isar-solarspeicher.de", "rheinvolt-ebike.de", "ankersolix.com"],
      baseOrigin: "https://siteready.agiscorecard.com",
      indexNowKey: "test_indexnow_key_123",
      fetchFn: fetchSpy,
      dryRun: false,
    });
    expect(livePing.sent).toBe(true);
    expect(livePing.urlCount).toBe(2);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = fetchSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe("https://api.indexnow.org/indexnow");
    const parsedPayload = JSON.parse(String(calledInit.body));
    expect(parsedPayload.urlList).toEqual([
      "https://siteready.agiscorecard.com/scorecard/eu-audit/isar-solarspeicher.de",
      "https://siteready.agiscorecard.com/scorecard/eu-audit/rheinvolt-ebike.de",
    ]);
  });

  it("discovers SMB seeds while rejecting enterprise traps (de.ecoflow.com, ankersolix.com, sigenergy.com) with zero external network calls in --dry-run", async () => {
    const { discoverDeSmbSeeds } = await loadDiscoverSeedsModule();
    const res = await discoverDeSmbSeeds({
      limit: 8,
      dryRun: true,
    });

    expect(res.ok).toBe(true);
    expect(res.domains.length).toBeLessThanOrEqual(8);
    expect(res.domains.length).toBeGreaterThan(0);
    expect(res.summary.enterpriseBlockedCount).toBeGreaterThanOrEqual(3);

    for (const forbidden of [
      "ecoflow.com",
      "de.ecoflow.com",
      "anker.com",
      "ankersolix.com",
      "sigenergy.com",
    ]) {
      expect(res.domains).not.toContain(forbidden);
    }

    const rejectedDomains = res.rejected.map((r) => r.domain);
    expect(rejectedDomains).toContain("de.ecoflow.com");
    expect(rejectedDomains).toContain("ankersolix.com");
    expect(rejectedDomains).toContain("sigenergy.com");
  });

  it("enqueues CN_HK leads with staggered 09:00-18:00 UTC+8 jitter while DE_EU leads NEVER enter gtm_send_queue (0 rows), and blocks enterprise domains", async () => {
    const { runAutonomousCycle } = await loadAutonomousCycleModule();

    let rngStep = 0;
    const deterministicRandomValues = [0.2, 0.5, 0.8, 0.35, 0.65];

    const report = await runAutonomousCycle({
      slot: "discovery",
      dryRun: true,
      nowIso: "2026-12-10T22:30:00.000Z", // 06:30 UTC+8 next morning
      outreachFromEmail: "audit@mail.siteready-eu.com",
      db: env.DB_EU,
      candidates: [
        "rheinvolt-ebike.de", // CN_HK Shenzhen E-bike
        "solarbalkon-direkt.de", // CN_HK Dongguan >2kWh balcony storage
        "hanse-powerstation.de", // CN_HK Suzhou portable power
        "isar-solarspeicher.de", // DE_EU München GmbH
        "bavaria-pedelec.de", // DE_EU Augsburg GmbH
        "ecoflow.com", // Enterprise trap
        "anker.com", // Enterprise trap
        "sigenergy.com", // Enterprise trap
      ],
      // @ts-expect-error deterministic RNG injection supported by runAutonomousCycle
      randomFn: () => {
        const val = deterministicRandomValues[rngStep % deterministicRandomValues.length];
        rngStep += 1;
        return val;
      },
    });

    expect(report.ok).toBe(true);
    expect(report.discovery).not.toBeNull();
    expect(report.discovery?.enqueuedDeEuCount).toBe(0);
    expect(report.discovery?.enqueuedCnHkCount).toBe(3);

    // Verify database state in `gtm_send_queue` joined with `gtm_leads`
    const deEuQueueCount = await env.DB_EU.prepare(
      `SELECT COUNT(*) AS cnt
       FROM gtm_send_queue q
       JOIN gtm_leads l ON l.domain = q.domain
       WHERE l.entity_region = 'DE_EU'`
    ).first<{ cnt: number }>();
    expect(Number(deEuQueueCount?.cnt ?? 0)).toBe(0);

    const allQueuedRes = await env.DB_EU.prepare(
      "SELECT domain, recipient_email, step_type, text_body, scheduled_for, status FROM gtm_send_queue ORDER BY scheduled_for ASC"
    ).all<{
      domain: string;
      recipient_email: string;
      step_type: string;
      text_body: string;
      scheduled_for: string;
      status: string;
    }>();

    expect(allQueuedRes.results.length).toBe(3);
    const queuedDomains = allQueuedRes.results.map((r) => r.domain);
    expect(queuedDomains).toEqual(
      expect.arrayContaining([
        "rheinvolt-ebike.de",
        "solarbalkon-direkt.de",
        "hanse-powerstation.de",
      ])
    );
    expect(queuedDomains).not.toContain("isar-solarspeicher.de");
    expect(queuedDomains).not.toContain("bavaria-pedelec.de");
    expect(queuedDomains).not.toContain("ecoflow.com");
    expect(queuedDomains).not.toContain("anker.com");
    expect(queuedDomains).not.toContain("sigenergy.com");

    // Verify < 180 chars, single link with ?domain=&sku=&lock_mode=pre_cny, and 09:00-18:00 UTC+8 (01:00-10:00 UTC) 5-22 min spacing
    const scheduledTimestampsMs: number[] = [];
    for (const row of allQueuedRes.results) {
      expect(row.step_type).toBe("INITIAL_CNY_AUDIT");
      expect(row.status).toBe("QUEUED");
      const netBody = row.text_body.replace(/&utm_(?:source|medium|campaign|content)=[^&\s]+/g, "");
      expect(netBody.length).toBeLessThan(180);
      expect(Array.from(netBody).length).toBeLessThan(180);
      const urls = row.text_body.match(/https?:\/\/[^\s]+/g) ?? [];
      expect(urls.length).toBe(1);
      expect(urls[0]).toContain(`domain=${row.domain}`);
      expect(urls[0]).toContain("sku=");
      expect(urls[0]).toContain("lock_mode=pre_cny");
      expect(urls[0]).toContain("utm_source=siteready_outreach&utm_medium=email&utm_campaign=eu_v4_battery_70");

      const ms = Date.parse(row.scheduled_for);
      scheduledTimestampsMs.push(ms);
      const utc8Date = new Date(ms + 8 * 3600_000);
      const utc8HourFloat = utc8Date.getUTCHours() + utc8Date.getUTCMinutes() / 60;
      expect(utc8HourFloat).toBeGreaterThanOrEqual(9);
      expect(utc8HourFloat).toBeLessThanOrEqual(18);
    }

    for (let i = 1; i < scheduledTimestampsMs.length; i += 1) {
      const diffMinutes = (scheduledTimestampsMs[i] - scheduledTimestampsMs[i - 1]) / 60_000;
      expect(diffMinutes).toBeGreaterThanOrEqual(5);
      expect(diffMinutes).toBeLessThanOrEqual(22);
    }

    // Also verify that DE_EU GmbH scorecards ARE discoverable in `/sitemap-eu-scorecards.xml`
    const sitemapRes = await handleEuScorecardsSitemapGet(
      new Request("https://siteready.agiscorecard.com/sitemap-eu-scorecards.xml"),
      env
    );
    const sitemapXml = await sitemapRes.text();
    expect(sitemapXml).toContain("/scorecard/eu-audit/isar-solarspeicher.de");
    expect(sitemapXml).toContain("/scorecard/eu-audit/bavaria-pedelec.de");
    expect(sitemapXml).not.toContain("ecoflow.com");
    expect(sitemapXml).not.toContain("anker.com");
    expect(sitemapXml).not.toContain("sigenergy.com");
  }, 15_000);

  it("aborts non-zero whenever OUTREACH_FROM_EMAIL uses agiscorecard.com or *.agiscorecard.com (even in --dry-run)", async () => {
    const { runAutonomousCycle, validateOutreachFromEmailOrThrow } =
      await loadAutonomousCycleModule();

    expect(() =>
      validateOutreachFromEmailOrThrow("audit@agiscorecard.com", { dryRun: true })
    ).toThrow(/FORBIDDEN_SENDER_DOMAIN/);

    expect(() =>
      validateOutreachFromEmailOrThrow("SiteReady Audit <hello@mail.agiscorecard.com>", {
        dryRun: true,
      })
    ).toThrow(/FORBIDDEN_SENDER_DOMAIN/);

    await expect(
      runAutonomousCycle({
        slot: "discovery",
        dryRun: true,
        outreachFromEmail: "audit@agiscorecard.com",
        db: env.DB_EU,
      })
    ).rejects.toThrow(/FORBIDDEN_SENDER_DOMAIN/);

    // Verify CLI child process exits non-zero when OUTREACH_FROM_EMAIL uses agiscorecard.com
    const cliAbort = spawnSync(
      process.execPath,
      [path.join(WORKSPACE_ROOT, "tools/gtm/run-autonomous-cycle.mjs"), "--dry-run"],
      {
        cwd: WORKSPACE_ROOT,
        env: {
          ...process.env,
          OUTREACH_FROM_EMAIL: "audit@agiscorecard.com",
        },
        encoding: "utf8",
      }
    );
    expect(cliAbort.status).not.toBe(0);
    expect(cliAbort.stderr).toContain("FORBIDDEN_SENDER_DOMAIN");
  });

  it("automatically down-weights a red-light sub_vertical to 20 during 22:00 stop-loss governance while keeping healthy verticals at 100", async () => {
    const { runAutonomousCycle } = await loadAutonomousCycleModule();

    // Seed 42 SENT EBIKE leads with 0 HUMAN_DWELL_20S -> triggers [RED-LIGHT: HOOK/DELIVERABILITY FAIL]
    for (let i = 1; i <= 42; i += 1) {
      const domain = `ebike-cohort-${i}.de`;
      await env.DB_EU.prepare(
        `INSERT INTO gtm_leads (
          domain, brand_name, entity_region, sub_vertical,
          contact_email, audit_live_verified, outreach_channel, outreach_status
        ) VALUES (?, ?, 'CN_HK', 'EBIKE', ?, 1, 'EMAIL_AND_LINKEDIN', 'SENT')`
      )
        .bind(domain, `Ebike Brand ${i}`, `b2b@${domain}`)
        .run();
    }

    // Seed 14 SENT BALCONY_STORAGE leads with positive human dwell & sample download -> stays [GREEN/LEARNING] (weight 100)
    for (let i = 1; i <= 14; i += 1) {
      const domain = `balkon-cohort-${i}.de`;
      await env.DB_EU.prepare(
        `INSERT INTO gtm_leads (
          domain, brand_name, entity_region, sub_vertical,
          contact_email, audit_live_verified, outreach_channel, outreach_status
        ) VALUES (?, ?, 'CN_HK', 'BALCONY_STORAGE', ?, 1, 'EMAIL_AND_LINKEDIN', 'SENT')`
      )
        .bind(domain, `Balkon Brand ${i}`, `sales@${domain}`)
        .run();
    }

    await env.DB_EU.prepare(
      `INSERT INTO gtm_intent_events (event_id, domain, event_type, country_code)
       VALUES ('evt_dwell_1', 'balkon-cohort-1.de', 'HUMAN_DWELL_20S', 'DE'),
              ('evt_sample_1', 'balkon-cohort-1.de', 'SAMPLE_CMYK_DOWNLOAD', 'DE')`
    ).run();

    const govReport = await runAutonomousCycle({
      slot: "governance",
      dryRun: true,
      outreachFromEmail: "audit@mail.siteready-eu.com",
      db: env.DB_EU,
    });

    expect(govReport.ok).toBe(true);
    expect(govReport.governance?.hasRedLight).toBe(true);
    expect(govReport.governance?.weights.weight_ebike).toBe(20);
    expect(govReport.governance?.weights.weight_balcony_storage).toBe(100);
    expect(govReport.governance?.weights.weight_portable_power).toBe(100);

    const stateRow = await env.DB_EU.prepare(
      "SELECT weight_ebike, weight_balcony_storage, weight_portable_power FROM gtm_autonomy_state WHERE singleton_id = 1"
    ).first<{
      weight_ebike: number;
      weight_balcony_storage: number;
      weight_portable_power: number;
    }>();

    expect(Number(stateRow?.weight_ebike)).toBe(20);
    expect(Number(stateRow?.weight_balcony_storage)).toBe(100);
    expect(Number(stateRow?.weight_portable_power)).toBe(100);
  });

  it(
    "executes CLI `OUTREACH_FROM_EMAIL=audit@mail.siteready-eu.com node tools/gtm/run-autonomous-cycle.mjs --dry-run` with exit code 0 and zero live external calls",
    () => {
      const stdout = execFileSync(
        process.execPath,
        [path.join(WORKSPACE_ROOT, "tools/gtm/run-autonomous-cycle.mjs"), "--dry-run"],
        {
          cwd: WORKSPACE_ROOT,
          env: {
            ...process.env,
            OUTREACH_FROM_EMAIL: "audit@mail.siteready-eu.com",
          },
          encoding: "utf8",
        }
      );

      const parsed = JSON.parse(stdout);
      expect(parsed.ok).toBe(true);
      expect(parsed.slot).toBe("all");
      expect(parsed.dryRun).toBe(true);
      expect(parsed.senderEmail).toBe("audit@mail.siteready-eu.com");
      expect(parsed.discovery.enqueuedDeEuCount).toBe(0);
      expect(parsed.discovery.enqueuedCnHkCount).toBeGreaterThan(0);
      expect(parsed.discovery.indexNow.sent).toBe(false);
      expect(parsed.discovery.indexNow.reason).toBe("dry_run");
      expect(parsed.governance.telegram.sent).toBe(false);
    },
    25_000
  );
});
