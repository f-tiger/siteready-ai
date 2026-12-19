import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { auditWcagHtml } from "@siteready/core-audit";
import DppCookieFreeRootLayout from "@/app/(dpp)/layout";
import {
  EuBatteryCheckoutForm,
  executeStarterTripwireCheckout,
} from "@/app/(marketing)/eu-battery/EuBatteryCheckoutForm";
import { POST as checkoutRoutePost } from "@/app/api/checkout/route";
import {
  handleGtmTelemetryGet,
  handleGtmTelemetryPost,
} from "@/app/api/internal/gtm-telemetry/handler";
import sitemap, { STATIC_ROUTE_LASTMOD } from "@/app/sitemap";
import {
  type D1DatabaseLike,
  type D1PreparedStatement,
  type D1Result,
  type DppCloudflareEnv,
  createInMemoryDppEnv,
} from "@/lib/dpp/runtime";
import {
  COMPLAINT_BREAKER_RATE_14D,
  COMPLAINT_COOLDOWN_HOURS,
  COMPLAINT_WINDOW_DAYS,
  MIN_FOLLOWUP_AGE_HOURS,
  addSuppressionAndCancelQueued,
  enqueueStepIfEligible,
  evaluateAndTripCircuitBreaker,
  getAutonomyStatusSummary,
  getOrInitAutonomyState,
  recordBounceOrComplaintInAutonomyState,
  setAutonomyPauseState,
} from "@/lib/gtm/autonomy-controller";
import { buildDripEmailTemplate } from "@/lib/gtm/drip-templates";
import { checkGtmNegativeIcp } from "@/lib/gtm/human-intent-guard";
import { applyRouteEnv } from "./helpers/route-harness";

vi.mock("@siteready/core-audit", async () =>
  (await import("./helpers/route-harness")).coreAuditMockFactory()
);

const REPO_ROOT = path.resolve(__dirname, "../../../..");
const MIGRATIONS_DIR = path.resolve(__dirname, "../../migrations");

class TestSqliteD1 implements D1DatabaseLike {
  readonly sqlite: DatabaseSync;

  constructor() {
    this.sqlite = new DatabaseSync(":memory:");
    this.sqlite.exec("PRAGMA foreign_keys = ON;");
    const files = fs
      .readdirSync(MIGRATIONS_DIR)
      .filter((f) => f.endsWith(".sql"))
      .sort();
    for (const file of files) {
      this.sqlite.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"));
    }
  }

  prepare(query: string): D1PreparedStatement {
    const db = this.sqlite;
    let bound: unknown[] = [];
    const normalize = (v: unknown): string | number | bigint | Uint8Array | null => {
      if (v === undefined || v === null) return null;
      if (typeof v === "boolean") return v ? 1 : 0;
      if (
        typeof v === "string" ||
        typeof v === "number" ||
        typeof v === "bigint" ||
        v instanceof Uint8Array
      ) {
        return v;
      }
      return JSON.stringify(v);
    };

    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        bound = values;
        return stmt;
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const row = db.prepare(query).get(...bound.map(normalize)) as
          | Record<string, unknown>
          | undefined;
        if (!row) return null;
        if (colName) return (row[colName] as T) ?? null;
        return row as unknown as T;
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        const trimmed = query.trim().toUpperCase();
        const prepared = db.prepare(query);
        if (trimmed.startsWith("SELECT") || trimmed.includes("RETURNING")) {
          const rows = prepared.all(...bound.map(normalize)) as unknown as T[];
          return { results: rows, success: true, meta: { changes: 0 } };
        }
        const res = prepared.run(...bound.map(normalize));
        return {
          results: [],
          success: true,
          meta: {
            changes: Number(res.changes),
            last_row_id: Number(res.lastInsertRowid),
          },
        };
      },
      async run(): Promise<D1Result> {
        const res = db.prepare(query).run(...bound.map(normalize));
        return {
          results: [],
          success: true,
          meta: {
            changes: Number(res.changes),
            last_row_id: Number(res.lastInsertRowid),
          },
        };
      },
    };
    return stmt;
  }

  async batch<T = Record<string, unknown>>(
    statements: D1PreparedStatement[]
  ): Promise<D1Result<T>[]> {
    this.sqlite.exec("BEGIN;");
    try {
      const out: D1Result<T>[] = [];
      for (const s of statements) {
        out.push(await s.all<T>());
      }
      this.sqlite.exec("COMMIT;");
      return out;
    } catch (err) {
      this.sqlite.exec("ROLLBACK;");
      throw err;
    }
  }
}

function createSqlEnv(overrides: Partial<DppCloudflareEnv> = {}): DppCloudflareEnv {
  const env = createInMemoryDppEnv({
    DB_EU: new TestSqliteD1(),
    APP_URL: "https://siteready.agiscorecard.com",
    PROD_BASE_URL: "https://siteready.agiscorecard.com",
    OUTREACH_FROM_EMAIL: "audit@mail.siteready-eu.com",
    GTM_ADMIN_TOKEN: "v34_test_gtm_admin_token",
    RESEND_WEBHOOK_SECRET: "whsec_v34_test_secret",
    ...overrides,
  });
  globalThis.__DPP_TEST_ENV__ = env;
  return env;
}

afterEach(() => {
  globalThis.__DPP_TEST_ENV__ = undefined;
  vi.restoreAllMocks();
});

describe("V34 Growth-CRO Surgery — E2 SiteReady Full-Funnel Verification", () => {
  describe("1. 14-Day Rolling Complaint Window + 72h Cooldown Self-Healing (autonomy-controller.ts)", () => {
    it("pauses during 72h cooldown, self-heals after >72h when 14d rate < 0.3% despite complaints_total === 1, and preserves manual /pause", async () => {
      expect(COMPLAINT_WINDOW_DAYS).toBe(14);
      expect(COMPLAINT_COOLDOWN_HOURS).toBe(72);
      expect(COMPLAINT_BREAKER_RATE_14D).toBe(0.003);

      const env = createSqlEnv();
      const complaintAt = "2026-12-10T10:00:00.000Z";

      // Seed 400 sent emails in the 14d window so 1 complaint = 1/400 = 0.25% (< 0.3%)
      for (let i = 1; i <= 400; i += 1) {
        await env.DB_EU.prepare(
          `INSERT INTO gtm_send_queue (
             queue_id, domain, recipient_email, step_type, subject, text_body,
             scheduled_for, sent_at, status, created_at
           ) VALUES (?, ?, ?, 'INITIAL_CNY_AUDIT', 'Subj', 'Body', ?, ?, 'SENT', ?)`
        )
          .bind(
            `q_hist_${i}`,
            `smb-hist-${i}.de`,
            `ops@smb-hist-${i}.de`,
            "2026-12-08T08:00:00.000Z",
            "2026-12-08T09:00:00.000Z",
            "2026-12-08T08:00:00.000Z"
          )
          .run();
      }

      // Single spam complaint arrives -> records domain + email in gtm_suppressions and pauses
      await addSuppressionAndCancelQueued(env.DB_EU, {
        domain: "single-complainer.de",
        email: "owner@single-complainer.de",
        reason: "COMPLAINT",
        nowIso: complaintAt,
      });
      const initialTrip = await recordBounceOrComplaintInAutonomyState(env.DB_EU, {
        kind: "COMPLAINT",
        alreadyCountedAsSent: true,
        env,
        nowIso: complaintAt,
      });
      expect(initialTrip.tripped).toBe(true);
      expect(initialTrip.trigger).toBe("COMPLAINT");
      expect(initialTrip.complaints14d).toBe(1);
      expect(initialTrip.complaints72h).toBe(1);
      expect(initialTrip.state.system_paused).toBe(1);
      expect(initialTrip.state.complaints_total).toBe(1);

      // At +48h (still inside 72h cooldown): remains paused
      const at48h = await evaluateAndTripCircuitBreaker(env.DB_EU, {
        env,
        nowIso: "2026-12-12T10:00:00.000Z",
      });
      expect(at48h.tripped).toBe(true);
      expect(at48h.complaints72h).toBe(1);
      expect(at48h.state.system_paused).toBe(1);

      // At +80h (>72h elapsed, 0 new complaints, 14d rate 1/400 = 0.25% < 0.3%): autonomously self-heals!
      const at80h = await evaluateAndTripCircuitBreaker(env.DB_EU, {
        env,
        nowIso: "2026-12-13T18:00:00.000Z",
      });
      expect(at80h.tripped).toBe(false);
      expect(at80h.selfHealed).toBe(true);
      expect(at80h.complaints72h).toBe(0);
      expect(at80h.complaints14d).toBe(1);
      expect(at80h.complaintRate14d).toBeCloseTo(1 / 400, 5);
      expect(at80h.state.system_paused).toBe(0);
      expect(at80h.state.pause_reason).toBeNull();
      // Historical counter stays intact without bricking outbound recovery
      expect(at80h.state.complaints_total).toBe(1);

      // Also verify gtm-telemetry GET ?include_queue=1 auto-heals a paused circuit breaker after >72h
      await env.DB_EU.prepare(
        "UPDATE gtm_autonomy_state SET system_paused = 1, pause_reason = 'Circuit breaker auto-paused: legacy complaint' WHERE singleton_id = 1"
      ).run();
      const queueGetRes = await handleGtmTelemetryGet(
        new Request(
          "https://siteready.agiscorecard.com/api/internal/gtm-telemetry?include_queue=1&now=2026-12-14T12:00:00.000Z",
          { headers: { Authorization: `Bearer ${env.GTM_ADMIN_TOKEN}` } }
        ),
        env
      );
      const queueGetBody = (await queueGetRes.json()) as {
        autonomy_state: { system_paused: number; pause_reason: string | null };
      };
      expect(queueGetBody.autonomy_state.system_paused).toBe(0);
      expect(queueGetBody.autonomy_state.pause_reason).toBeNull();

      // Manual founder /pause MUST NEVER be auto-unpaused by self-healing
      await setAutonomyPauseState(env.DB_EU, {
        paused: true,
        reason: "Telegram /pause by founder for DNS check",
        env,
        nowIso: "2026-12-14T13:00:00.000Z",
      });
      const summaryAfterManualPause = await getAutonomyStatusSummary(
        env.DB_EU,
        env,
        "2026-12-14T14:00:00.000Z"
      );
      expect(summaryAfterManualPause.state.system_paused).toBe(1);
      expect(summaryAfterManualPause.state.pause_reason).toBe(
        "Telegram /pause by founder for DNS check"
      );
    });

    it("keeps system paused after 72h if 14d complaint rate >= 0.3% (or >=2 complaints in 14d), and falls back safely on partial D1 mocks", async () => {
      const env = createSqlEnv();

      // 100 sends + 1 complaint 96h ago => 1/100 = 1.0% >= 0.3% => MUST stay paused until rate < 0.3% or >14d
      for (let i = 1; i <= 100; i += 1) {
        await env.DB_EU.prepare(
          `INSERT INTO gtm_send_queue (
             queue_id, domain, recipient_email, step_type, subject, text_body,
             scheduled_for, sent_at, status, created_at
           ) VALUES (?, ?, ?, 'INITIAL_CNY_AUDIT', 'S', 'B', '2026-12-09T00:00:00.000Z', '2026-12-09T01:00:00.000Z', 'SENT', '2026-12-09T00:00:00.000Z')`
        )
          .bind(`q_100_${i}`, `rate-lead-${i}.de`, `ops@rate-lead-${i}.de`)
          .run();
      }
      await addSuppressionAndCancelQueued(env.DB_EU, {
        domain: "high-rate-complaint.de",
        reason: "COMPLAINT",
        nowIso: "2026-12-10T00:00:00.000Z",
      });

      const at96hHighRate = await evaluateAndTripCircuitBreaker(env.DB_EU, {
        env,
        nowIso: "2026-12-14T00:00:00.000Z",
      });
      expect(at96hHighRate.tripped).toBe(true);
      expect(at96hHighRate.trigger).toBe("COMPLAINT");
      expect(at96hHighRate.complaintRate14d).toBeCloseTo(0.01, 4);

      // Once 15 days pass (>14d rolling window), complaints_14d drops to 0 and system self-heals!
      const at15d = await evaluateAndTripCircuitBreaker(env.DB_EU, {
        env,
        nowIso: "2026-12-25T06:00:00.000Z",
      });
      expect(at15d.tripped).toBe(false);
      expect(at15d.selfHealed).toBe(true);
      expect(at15d.complaints14d).toBe(0);
      expect(at15d.state.system_paused).toBe(0);

      // Partial D1 mock that throws on gtm_suppressions safely falls back to state fields without throwing
      let mockPaused = 1;
      let mockPauseReason: string | null = "Circuit breaker auto-paused: mock";
      const partialMockDb: D1DatabaseLike = {
        prepare(query: string): D1PreparedStatement {
          if (query.includes("gtm_suppressions")) {
            throw new Error("no such table: gtm_suppressions");
          }
          let bound: unknown[] = [];
          const stmt: D1PreparedStatement = {
            bind(...vals: unknown[]) {
              bound = vals;
              return stmt;
            },
            async first<T>() {
              if (query.includes("SELECT * FROM gtm_autonomy_state")) {
                return {
                  singleton_id: 1,
                  system_paused: mockPaused,
                  pause_reason: mockPauseReason,
                  warmup_started_at: "2026-12-01T00:00:00.000Z",
                  sent_rolling_50: 40,
                  bounced_rolling_50: 0,
                  complaints_total: 1,
                  updated_at: "2026-12-01T00:00:00.000Z",
                } as unknown as T;
              }
              return null;
            },
            async all<T>() {
              return { results: [] as T[], success: true, meta: { changes: 0 } };
            },
            async run() {
              if (query.includes("SET system_paused = 0")) {
                mockPaused = 0;
                mockPauseReason = null;
              } else if (query.includes("SET system_paused = 1")) {
                mockPaused = 1;
                mockPauseReason = String(bound[0] ?? "");
              }
              return { results: [], success: true, meta: { changes: 1 } };
            },
          };
          return stmt;
        },
        async batch() {
          return [];
        },
      };

      const fallbackHealed = await evaluateAndTripCircuitBreaker(partialMockDb, {
        nowIso: "2026-12-19T00:00:00.000Z",
      });
      expect(fallbackHealed.tripped).toBe(false);
      expect(fallbackHealed.selfHealed).toBe(true);
      expect(fallbackHealed.state.system_paused).toBe(0);
    });
  });

  describe("2. 1-Touch Cold Outbound Law, Neutral Engineering Subjects & RFC 8058 Headers", () => {
    it("never re-queues 0-visit or bot-prefetched cold leads, requires >=1 human_icp_buyer visit + >=168h without purchase, and strips requeue_sent_initial from workflow", async () => {
      expect(MIN_FOLLOWUP_AGE_HOURS).toBe(168);

      const workflowYaml = fs.readFileSync(
        path.join(REPO_ROOT, ".github/workflows/autonomous-gtm-loop.yml"),
        "utf8"
      );
      expect(workflowYaml).not.toContain("requeue_sent_initial");
      expect(workflowYaml).not.toContain("requeue_historical_initial");

      const env = createSqlEnv();
      const nowIso = "2026-12-19T12:00:00.000Z";

      const leads = [
        // 0 visits in sr_edge_funnel_events, 10 days old -> MUST BE BLOCKED (0-visit cold lead)
        { domain: "cold-zero-visit.com", sentAt: "2026-12-09T09:00:00.000Z" },
        // Only email_scanner_prefetch in sr_edge_funnel_events, 10 days old -> MUST BE BLOCKED
        { domain: "scanner-only-lead.com", sentAt: "2026-12-09T09:00:00.000Z" },
        // Verified human_icp_buyer visit, but only 72h (< 168h) elapsed -> MUST BE BLOCKED (too recent)
        { domain: "human-too-recent.com", sentAt: "2026-12-16T12:00:00.000Z" },
        // Verified human_icp_buyer visit + 200h elapsed, but sr_purchase_paid recorded -> MUST BE BLOCKED
        { domain: "human-already-bought.com", sentAt: "2026-12-10T09:00:00.000Z" },
        // Verified human_icp_buyer visit + 200h (>=168h) elapsed + 0 purchase -> ONLY ELIGIBLE FOLLOW-UP!
        { domain: "engaged-unpaid-oem.com", sentAt: "2026-12-10T09:00:00.000Z" },
      ];

      for (const [idx, item] of leads.entries()) {
        await env.DB_EU.prepare(
          `INSERT INTO gtm_leads (
             domain, brand_name, entity_region, sub_vertical, contact_email,
             flagship_sku, wcag_critical_count, mx_valid, audit_live_verified,
             outreach_channel, outreach_status
           ) VALUES (?, ?, 'CN_HK', 'EBIKE', ?, 'EB-500', 3, 1, 1, 'EMAIL_AND_LINKEDIN', 'SENT')`
        )
          .bind(item.domain, `OEM ${idx}`, `export@${item.domain}`)
          .run();

        await env.DB_EU.prepare(
          `INSERT INTO gtm_send_queue (
             queue_id, domain, recipient_email, step_type, subject, text_body,
             scheduled_for, sent_at, provider_msg_id, status, created_at
           ) VALUES (?, ?, ?, 'INITIAL_CNY_AUDIT', 'Init', ?, ?, ?, ?, 'SENT', ?)`
        )
          .bind(
            `q_v34_init_${idx}`,
            item.domain,
            `export@${item.domain}`,
            `3处BFSG缺陷 https://siteready.agiscorecard.com/scorecard/eu-audit/${item.domain}`,
            item.sentAt,
            item.sentAt,
            `re_v34_${idx}`,
            item.sentAt
          )
          .run();
      }

      // Seed sr_edge_funnel_events
      const insertEdgeSql = `INSERT INTO sr_edge_funnel_events (
        event_id, event_day, created_at, event_name, traffic_class,
        cohort_bucket, channel_origin, icp_gate, audited_domain
      ) VALUES (?, '2026-12-11', '2026-12-11T10:00:00.000Z', ?, ?, 'battery_70', 'OUTREACH_EMAIL', 'QUALIFIED', ?)`;

      await env.DB_EU.prepare(insertEdgeSql)
        .bind("ev_scan_1", "sr_audit_viewed", "email_scanner_prefetch", "scanner-only-lead.com")
        .run();
      await env.DB_EU.prepare(insertEdgeSql)
        .bind("ev_hum_recent", "sr_audit_engaged", "human_icp_buyer", "human-too-recent.com")
        .run();
      await env.DB_EU.prepare(insertEdgeSql)
        .bind("ev_hum_paid_1", "sr_audit_viewed", "human_icp_buyer", "human-already-bought.com")
        .run();
      await env.DB_EU.prepare(insertEdgeSql)
        .bind("ev_hum_paid_2", "sr_purchase_paid", "human_icp_buyer", "human-already-bought.com")
        .run();
      await env.DB_EU.prepare(insertEdgeSql)
        .bind("ev_hum_eligible", "sr_audit_engaged", "human_icp_buyer", "engaged-unpaid-oem.com")
        .run();

      // Legacy requeue_sent_initial is disabled and enqueues 0
      const requeueRes = await handleGtmTelemetryPost(
        new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${env.GTM_ADMIN_TOKEN}`,
          },
          body: JSON.stringify({
            action: "requeue_sent_initial",
            min_age_hours: 0,
            now_iso: nowIso,
          }),
        }),
        env
      );
      const requeueJson = (await requeueRes.json()) as {
        disabledByOneTouchColdLaw?: boolean;
        enqueuedFollowupCount: number;
      };
      expect(requeueJson.disabledByOneTouchColdLaw).toBe(true);
      expect(requeueJson.enqueuedFollowupCount).toBe(0);

      // Even if caller passes min_age_hours: 0 to enqueue_followup_geo_dpp, 168h + human_icp_buyer is enforced!
      const followupRes = await handleGtmTelemetryPost(
        new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${env.GTM_ADMIN_TOKEN}`,
          },
          body: JSON.stringify({
            action: "enqueue_followup_geo_dpp",
            min_age_hours: 0,
            now_iso: nowIso,
          }),
        }),
        env
      );
      expect(followupRes.status).toBe(200);
      const followupJson = (await followupRes.json()) as {
        minAgeHoursEnforced: number;
        enqueuedFollowupCount: number;
        skippedColdZeroVisitCount: number;
        skippedTooRecentCount: number;
        skippedProtectedCount: number;
      };
      expect(followupJson.minAgeHoursEnforced).toBe(168);
      expect(followupJson.enqueuedFollowupCount).toBe(1);
      expect(followupJson.skippedColdZeroVisitCount).toBe(2); // cold-zero-visit + scanner-only-lead
      expect(followupJson.skippedTooRecentCount).toBe(1); // human-too-recent
      expect(followupJson.skippedProtectedCount).toBe(1); // human-already-bought

      const queuedFollowups = await env.DB_EU.prepare(
        "SELECT domain, subject FROM gtm_send_queue WHERE step_type = 'FOLLOWUP_GEO_AND_DPP_UPGRADE'"
      ).all<{ domain: string; subject: string }>();
      expect(queuedFollowups.results).toHaveLength(1);
      expect(queuedFollowups.results[0]?.domain).toBe("engaged-unpaid-oem.com");
      expect(queuedFollowups.results[0]?.subject).toContain(
        "[GS1 / EU 2023/1542] Technical Pre-Check & QR Readiness Report for engaged-unpaid-oem.com"
      );

      // Direct enqueueStepIfEligible also blocks FOLLOWUP_* on 0-visit cold leads
      const directColdAttempt = await enqueueStepIfEligible(
        env.DB_EU,
        {
          domain: "cold-zero-visit.com",
          recipientEmail: "export@cold-zero-visit.com",
          stepType: "FOLLOWUP_GEO_AND_DPP_UPGRADE",
          subject: "Subj",
          textBody: "Body",
          scheduledFor: nowIso,
          nowIso,
        },
        env
      );
      expect(directColdAttempt).toEqual({
        enqueued: false,
        domain: "cold-zero-visit.com",
        stepType: "FOLLOWUP_GEO_AND_DPP_UPGRADE",
        reason: "cold_1touch_law_blocked",
      });
    });

    it("uses neutral engineering diagnostic subjects (zero €100,000 / 罚单 threats), includes RFC 8058 One-Click Unsubscribe headers, and blocks DE_EU & 22 giants", async () => {
      const dispatcherMod = (await import(
        pathToFileURL(path.join(REPO_ROOT, "tools/gtm/auto-dispatcher.mjs")).href
      )) as {
        buildPenaltyFirstVisualEmail: (input: Record<string, unknown>) => {
          subject: string;
          html: string;
          text: string;
        };
        runAutoDispatcher: (options?: Record<string, unknown>) => Promise<{
          sentCount: number;
        }>;
      };

      for (const stepType of [
        "INITIAL_CNY_AUDIT",
        "WARM_NUDGE_DELAYED",
        "FOLLOWUP_GEO_AND_DPP_UPGRADE",
      ] as const) {
        const tpl = await buildDripEmailTemplate({
          stepType,
          domain: "sz-ebike-export.com",
          recipientEmail: "engineering@sz-ebike-export.com",
          entityRegion: "CN_HK",
          flagshipSku: "EB-48V",
          wcagCriticalCount: 3,
        });
        expect(tpl.subject).toContain("[GS1 / EU 2023/1542]");
        expect(tpl.subject).not.toMatch(/100,000|罚单|罚款|重罚/);
        expect(tpl.headers["List-Unsubscribe"]).toMatch(
          /^<https:\/\/siteready\.agiscorecard\.com\/api\/public\/unsubscribe\?.*>$/
        );
        expect(tpl.headers["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");

        const visual = dispatcherMod.buildPenaltyFirstVisualEmail({
          job: {
            domain: "sz-ebike-export.com",
            flagship_sku: "EB-48V",
            wcag_critical_count: 3,
            step_type: stepType,
          },
          llmsProbe: { llms_status: 404, verified_404: true },
        });
        expect(visual.subject).toContain("[GS1 / EU 2023/1542]");
        expect(visual.subject).not.toMatch(/100,000|罚单|罚款|重罚/);
        expect(visual.html).not.toMatch(/100,000|罚单|罚款|重罚/);
        expect(visual.text).not.toMatch(/100,000|罚单|罚款|重罚/);
      }

      // Verify live Resend request payload carries RFC 8058 headers & neutral subject
      const env = createSqlEnv();
      await env.DB_EU.prepare(
        `INSERT INTO gtm_leads (
           domain, brand_name, entity_region, sub_vertical, contact_email,
           flagship_sku, wcag_critical_count, mx_valid, audit_live_verified,
           outreach_channel, outreach_status
         ) VALUES ('agile-pack-sz.com', 'Agile Pack', 'CN_HK', 'PORTABLE_POWER', 'ops@agile-pack-sz.com', 'AP-1000', 2, 1, 1, 'EMAIL_AND_LINKEDIN', 'READY')`
      ).run();
      await env.DB_EU.prepare(
        `INSERT INTO gtm_send_queue (
           queue_id, domain, recipient_email, step_type, subject, text_body, scheduled_for, status
         ) VALUES ('q_v34_live', 'agile-pack-sz.com', 'ops@agile-pack-sz.com', 'INITIAL_CNY_AUDIT', 'S', '2处BFSG缺陷 https://siteready.agiscorecard.com/scorecard/eu-audit/agile-pack-sz.com', '2026-12-19T08:00:00.000Z', 'QUEUED')`
      ).run();

      const resendBodies: Array<{
        subject: string;
        headers: Record<string, string>;
      }> = [];
      const dispatchRes = await dispatcherMod.runAutoDispatcher({
        db: env.DB_EU,
        env,
        dryRun: false,
        resendApiKey: "re_mock_v34_key",
        scorecardFetchFn: async () =>
          new Response("<html><body>2023/1542 Audit</body></html>", { status: 200 }),
        llmsProbeFetchFn: async () => new Response("Not Found", { status: 404 }),
        fetchFn: async (_url: string, init?: RequestInit) => {
          resendBodies.push(JSON.parse(String(init?.body ?? "{}")));
          return new Response(JSON.stringify({ id: "re_v34_sent_1" }), { status: 200 });
        },
        jitterMs: 0,
        nowIso: "2026-12-19T09:00:00.000Z",
      });
      expect(dispatchRes.sentCount).toBe(1);
      expect(resendBodies).toHaveLength(1);
      expect(resendBodies[0]?.subject).toBe(
        "[GS1 / EU 2023/1542] Technical Pre-Check & QR Readiness Report for agile-pack-sz.com (2 DOM findings)"
      );
      expect(resendBodies[0]?.headers["List-Unsubscribe"]).toContain(
        "/api/public/unsubscribe?domain=agile-pack-sz.com"
      );
      expect(resendBodies[0]?.headers["List-Unsubscribe-Post"]).toBe(
        "List-Unsubscribe=One-Click"
      );

      // Keep DE_EU (UWG § 7) and 22-giant Negative ICP hard-blocked
      await expect(
        buildDripEmailTemplate({
          stepType: "INITIAL_CNY_AUDIT",
          domain: "munich-rad.de",
          recipientEmail: "info@munich-rad.de",
          entityRegion: "DE_EU",
        })
      ).rejects.toThrow(/UWG_DE_EU_COLD_EMAIL_BLOCKED/);

      for (const giant of [
        "ecoflow.com",
        "anker.com",
        "ankersolix.com",
        "sigenergy.com",
        "jackery.com",
        "tesla.com",
      ]) {
        expect(checkGtmNegativeIcp(giant).outOfScope).toBe(true);
      }
    });
  });

  describe("3. Truthful Static <lastmod> in apps/web/src/app/sitemap.ts", () => {
    it("exports deterministic STATIC_ROUTE_LASTMOD, contains zero new Date() calls, and returns identical timestamps across repeated invocations", () => {
      const sitemapSource = fs.readFileSync(
        path.resolve(__dirname, "../app/sitemap.ts"),
        "utf8"
      );
      expect(sitemapSource).not.toContain("new Date(");

      expect(STATIC_ROUTE_LASTMOD["/"]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(STATIC_ROUTE_LASTMOD["/eu-battery"]).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(STATIC_ROUTE_LASTMOD["/pricing"]).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      const firstPass = sitemap();
      const secondPass = sitemap();
      expect(firstPass).toEqual(secondPass);

      const euBatteryEntry = firstPass.find((e) => e.url.endsWith("/eu-battery"));
      expect(euBatteryEntry?.lastModified).toBe(STATIC_ROUTE_LASTMOD["/eu-battery"]);

      const termsEntry = firstPass.find((e) => e.url.endsWith("/terms"));
      expect(termsEntry?.lastModified).toBe(STATIC_ROUTE_LASTMOD["/terms"]);
    });
  });

  describe("4. $9.90 Single-SKU Impulse Tripwire (starter) Beside Free Sample on EuBatteryCheckoutForm", () => {
    it("renders Free Sample CMYK download beside $9.90 starter Tripwire CTA (100% credited toward $79/$499, >=44px tap targets, >=16px inputs, all 5 DPP SKUs intact, WCAG 2.2 AA clean)", () => {
      const html = renderToStaticMarkup(
        React.createElement(
          "html",
          { lang: "en" },
          React.createElement(
            "head",
            null,
            React.createElement("title", null, "EU Battery Checkout Form Test")
          ),
          React.createElement(
            "body",
            null,
            React.createElement(
              "main",
              null,
              React.createElement("h1", null, "EU Battery DPP Checkout"),
              React.createElement(
                "section",
                null,
                React.createElement(
                  "h2",
                  null,
                  "Start Pre-Shipment Lock or Redeem Your $79 Upgrade Credit"
                ),
                React.createElement(EuBatteryCheckoutForm, {
                  defaultDomain: "rheinvolt-ebike.de",
                })
              )
            )
          )
        )
      );

      // Free sample bundle strip + $9.90 starter Tripwire side-by-side before 5-SKU form
      const freeSampleIdx = html.indexOf('data-testid="eu-battery-free-sample-strip"');
      const tripwireCardIdx = html.indexOf('data-testid="starter-tripwire-card"');
      const tripwireBtnIdx = html.indexOf('data-testid="starter-tripwire-cta"');
      const fiveSkuIdx = html.indexOf("1. Choose Your 5-SKU Upgrade Ladder Tier");

      expect(freeSampleIdx).toBeGreaterThan(-1);
      expect(tripwireCardIdx).toBeGreaterThan(freeSampleIdx);
      expect(tripwireBtnIdx).toBeGreaterThan(tripwireCardIdx);
      expect(fiveSkuIdx).toBeGreaterThan(tripwireBtnIdx);

      expect(html).toContain(
        "/api/scorecard/sample-cmyk?domain=rheinvolt-ebike.de&amp;format=pdf"
      );
      expect(html).toContain(
        "$9.90 Single-SKU Print-Ready CMYK K100 QR + BFSG Quick-Fix Pack"
      );
      expect(html).toContain(
        "100% of $9.90 is credited toward your $79 Early-Bird Lock or $499 Single-Line Passport."
      );
      expect(html).toContain('data-checkout-tier="starter"');

      // Mobile & 360px WebView guardrails: min-h-11 (>=44px tap targets) & text-base (>=16px inputs)
      expect(html).toContain("min-h-11");
      expect(html).not.toMatch(/<input[^>]*\btext-sm\b/);

      // All 5 existing EU Battery DPP SKUs remain intact
      for (const sku of [
        "LOCK_79",
        "SINGLE_UPGRADE_420",
        "SINGLE_499",
        "PRO_UPGRADE_1420",
        "PRO_1499",
      ]) {
        expect(html).toContain(`value="${sku}"`);
      }

      // Automated WCAG 2.2 AA DOM check passes with 0 errors
      const wcag = auditWcagHtml(html);
      expect(wcag.issueCounts.errors).toBe(0);

      // Statutory /(dpp)/* layout stays 100% cookie-free, GA4-free, and Google-Fonts-free
      const dppHtml = renderToStaticMarkup(
        React.createElement(
          DppCookieFreeRootLayout,
          null,
          React.createElement("main", null, "Statutory GS1 Passport")
        )
      );
      expect(dppHtml).not.toContain("googletagmanager");
      expect(dppHtml).not.toContain("G-PJXS6PG6EG");
      expect(dppHtml).not.toContain("G-FZXLMBB5QB");
      expect(dppHtml).not.toContain("fonts.googleapis.com");
    });

    it("posts { tier: 'starter', url } to /api/checkout, blocks SSRF targets, and returns Creem checkoutUrl", async () => {
      const restoreEnv = applyRouteEnv();
      try {
        // Blank URL -> user-friendly prompt
        const missing = await executeStarterTripwireCheckout({
          rawTargetUrl: "   ",
        });
        expect(missing.ok).toBe(false);
        if (!missing.ok) {
          expect(missing.code).toBe("MISSING_URL");
        }

        // SSRF / unsafe scheme blocked before network fetch
        const uncalledFetch = vi.fn();
        for (const badTarget of [
          "localhost:3000",
          "http://127.0.0.1/admin",
          "http://169.254.169.254/latest",
          "javascript:alert(1)",
        ]) {
          const blocked = await executeStarterTripwireCheckout({
            rawTargetUrl: badTarget,
            fetchFn: uncalledFetch as unknown as typeof fetch,
          });
          expect(blocked.ok).toBe(false);
        }
        expect(uncalledFetch).not.toHaveBeenCalled();

        // Valid SMB domain wires directly through real POST /api/checkout route handler
        let capturedBody: Record<string, unknown> | null = null;
        let navigatedUrl: string | null = null;
        const routeBackedFetch: typeof fetch = async (input, init) => {
          expect(String(input)).toBe("/api/checkout");
          capturedBody = JSON.parse(String(init?.body ?? "{}"));
          return checkoutRoutePost(
            new Request("http://localhost:3000/api/checkout", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: String(init?.body ?? "{}"),
            })
          );
        };

        const okRes = await executeStarterTripwireCheckout({
          rawTargetUrl: "rheinvolt-ebike.de",
          email: "compliance@rheinvolt-ebike.de",
          fetchFn: routeBackedFetch,
          onNavigate: (url) => {
            navigatedUrl = url;
          },
        });

        expect(okRes.ok).toBe(true);
        expect(capturedBody).toEqual({
          tier: "starter",
          url: "https://rheinvolt-ebike.de",
          email: "compliance@rheinvolt-ebike.de",
        });
        if (okRes.ok) {
          expect(okRes.normalizedUrl).toBe("https://rheinvolt-ebike.de");
          expect(okRes.auditedDomain).toBe("rheinvolt-ebike.de");
          expect(okRes.checkoutUrl).toMatch(/\/report\?checkout_id=mock_ch_/);
          expect(navigatedUrl).toBe(okRes.checkoutUrl);
        }
      } finally {
        restoreEnv();
      }
    });
  });
});
