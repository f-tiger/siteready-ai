import { afterEach, describe, expect, it, vi } from "vitest";
import {
  handleGtmTelemetryGet,
  handleGtmTelemetryPost,
} from "@/app/api/internal/gtm-telemetry/handler";
import sitemap from "@/app/sitemap";
import { cancelPendingStepsForPaidTier } from "@/lib/gtm/autonomy-controller";
import {
  GTM_DRIP_STEP_TYPES,
  GTM_PRESALE_DRIP_STEP_TYPES,
  buildDripEmailTemplate,
  stripStandardOutreachUtmFromText,
} from "@/lib/gtm/drip-templates";
import {
  buildPenaltyFirstVisualEmail,
  probeDomainLlmsTxtStatus,
  runAutoDispatcher,
} from "../tools/gtm/auto-dispatcher.mjs";
import {
  AGISCORECARD_INDEXNOW_KEY,
  FLEET_INDEXNOW_KEY,
  FLEET_SEO_TARGETS,
  GETECOBACK_INDEXNOW_KEY,
  INDEXNOW_ENDPOINT,
  resolveTargetIndexNowKey,
  runFleetPostDeployIndexSync,
} from "../tools/seo/post-deploy-fleet-index-sync.mjs";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

afterEach(() => {
  clearDppTestEnv();
  vi.restoreAllMocks();
});

describe("Stage 2 Track A — Truth-Driven /llms.txt Probing, EN 301 549 V3.2.1/V4.1.1 Precision, FOLLOWUP_GEO_AND_DPP_UPGRADE & Multi-Domain IndexNow", () => {
  it("1. probeDomainLlmsTxtStatus & buildPenaltyFirstVisualEmail: mentions /llms.txt 404 ONLY when verified 404, blocks SSRF/enterprise hosts, and pivots 200 Markdown / HTML soft-200 / unknown status to § 14 BFSG EN 301 549 V3.2.1 + V4.1.1 & Art. 77", async () => {
    // (a) Pre-resolved job / audit_snapshot_json shortcuts without firing network fetch
    const uncalledFetch = vi.fn();
    expect(
      await probeDomainLlmsTxtStatus("rheinvolt-ebike.de", {
        fetchFn: uncalledFetch,
        job: { llms_status: 404 },
      })
    ).toEqual({ llms_status: 404, verified_404: true });
    expect(
      await probeDomainLlmsTxtStatus("rheinvolt-ebike.de", {
        fetchFn: uncalledFetch,
        job: { llms_status: 200 },
      })
    ).toEqual({ llms_status: 200, verified_404: false });
    expect(
      await probeDomainLlmsTxtStatus("rheinvolt-ebike.de", {
        fetchFn: uncalledFetch,
        job: {
          audit_snapshot_json: JSON.stringify({
            cut3_geo_llms: { llmsTxtStatus: 404 },
          }),
        },
      })
    ).toEqual({ llms_status: 404, verified_404: true });
    expect(
      await probeDomainLlmsTxtStatus("rheinvolt-ebike.de", {
        fetchFn: uncalledFetch,
        job: {
          audit_snapshot_json: JSON.stringify({
            cut3_ai_procurement_ecoback: { llmsTxtStatus: 200 },
          }),
        },
      })
    ).toEqual({ llms_status: 200, verified_404: false });
    expect(uncalledFetch).not.toHaveBeenCalled();

    // (b) SSRF & Negative ICP guard on live probe
    for (const unsafeHost of [
      "localhost",
      "127.0.0.1",
      "10.0.0.8",
      "172.16.0.1",
      "192.168.1.1",
      "169.254.169.254",
      "internal.local",
      "ecoflow.com",
      "anker.com",
      "ankersolix.com",
      "sigenergy.com",
    ]) {
      const res = await probeDomainLlmsTxtStatus(unsafeHost, {
        fetchFn: uncalledFetch,
      });
      expect(res).toEqual({ llms_status: 0, verified_404: false });
    }
    expect(uncalledFetch).not.toHaveBeenCalled();

    // (c) Live HTTP 404 -> verified_404: true
    const probe404 = await probeDomainLlmsTxtStatus("rheinvolt-ebike.de", {
      fetchFn: (async () => new Response("Not Found", { status: 404 })) as typeof fetch,
    });
    expect(probe404).toEqual({ llms_status: 404, verified_404: true });

    // (d) Live HTTP 200 valid Markdown -> llms_status: 200, verified_404: false
    const probe200Md = await probeDomainLlmsTxtStatus("rheinvolt-ebike.de", {
      fetchFn: (async () =>
        new Response("# RheinVolt\n> EU E-Bike Store\nBase URL: https://rheinvolt-ebike.de\n", {
          status: 200,
          headers: { "content-type": "text/markdown; charset=utf-8" },
        })) as typeof fetch,
    });
    expect(probe200Md).toEqual({ llms_status: 200, verified_404: false });

    // (e) Live HTTP 200 HTML SPA shell & network error -> verified_404: false (never fabricates 404)
    const probe200Html = await probeDomainLlmsTxtStatus("rheinvolt-ebike.de", {
      fetchFn: (async () =>
        new Response("<!DOCTYPE html><html><body>SPA Fallback</body></html>", {
          status: 200,
          headers: { "content-type": "text/html" },
        })) as typeof fetch,
    });
    expect(probe200Html).toEqual({ llms_status: 0, verified_404: false });

    const probeTimeout = await probeDomainLlmsTxtStatus("rheinvolt-ebike.de", {
      fetchFn: (async () => {
        throw new Error("AbortError");
      }) as typeof fetch,
    });
    expect(probeTimeout).toEqual({ llms_status: 0, verified_404: false });

    // (f) buildPenaltyFirstVisualEmail: verified 404 vs 200 Markdown vs unknown status
    const emailVerified404 = buildPenaltyFirstVisualEmail({
      job: {
        domain: "rheinvolt-ebike.de",
        flagship_sku: "RV-540WH",
        wcag_critical_count: 4,
        step_type: "INITIAL_CNY_AUDIT",
      },
      llmsProbe: probe404,
    });
    expect(emailVerified404.html).toContain("另实测 /llms&#8203;.txt 返回 404，AI 采购索引缺失");
    expect(emailVerified404.text).toContain("另实测 /llms.txt 返回 404，AI 采购索引缺失");
    expect(emailVerified404.html).toContain("EN 301 549 V3.2.1");
    expect(emailVerified404.html).toContain("V4.1.1");

    for (const non404Probe of [probe200Md, probe200Html, probeTimeout, undefined]) {
      const emailPivoted = buildPenaltyFirstVisualEmail({
        job: {
          domain: "rheinvolt-ebike.de",
          flagship_sku: "RV-540WH",
          wcag_critical_count: 4,
          step_type: "INITIAL_CNY_AUDIT",
        },
        ...(non404Probe ? { llmsProbe: non404Probe } : {}),
      });
      expect(emailPivoted.html).not.toContain("404");
      expect(emailPivoted.text).not.toContain("404");
      expect(emailPivoted.html).toContain(
        "叠加 § 14 BFSG 现行 EN 301 549 V3.2.1 / V4.1.1 前瞻基准与 EU 2023/1542 Art. 77 扫码履约缺口"
      );
      expect(emailPivoted.text).toContain(
        "叠加 § 14 BFSG 现行 EN 301 549 V3.2.1 / V4.1.1 前瞻基准与 EU 2023/1542 Art. 77 扫码履约缺口"
      );
    }

    // PURE_DIGITAL_30 subjectTemplate in drip-templates.ts cites active BFSG / EN 301 549 V3.2.1 + V4.1.1 forward-readiness
    const pureDigital = await buildDripEmailTemplate({
      stepType: "INITIAL_CNY_AUDIT",
      domain: "nordmode-shop.de",
      recipientEmail: "ops@nordmode-shop.de",
      entityRegion: "CN_HK",
      cohortTrack: "PURE_DIGITAL_30",
      wcagCriticalCount: 3,
    });
    expect(pureDigital.subject).toContain("EN 301 549 V3.2.1 (含 V4.1.1 前瞻");
  });

  it("2. FOLLOWUP_GEO_AND_DPP_UPGRADE: enforces idempotency (UNIQUE(domain, step_type)), Negative ICP giant exclusion, DE_EU UWG block, PAID_79 skip/cancel, SENT history preservation, and daily warmup cap compliance", async () => {
    expect(GTM_DRIP_STEP_TYPES).toContain("FOLLOWUP_GEO_AND_DPP_UPGRADE");
    expect(GTM_PRESALE_DRIP_STEP_TYPES).toContain("FOLLOWUP_GEO_AND_DPP_UPGRADE");

    // Template guardrails: < 220 net chars, single link with utm_content=followup_geo_dpp, DE_EU & Negative ICP blocks
    const followupTpl = await buildDripEmailTemplate({
      stepType: "FOLLOWUP_GEO_AND_DPP_UPGRADE",
      domain: "solarbalkon-direkt.de",
      recipientEmail: "ops@solarbalkon-direkt.de",
      entityRegion: "CN_HK",
      flagshipSku: "SB-2560LFP",
      wcagCriticalCount: 3,
    });
    expect(stripStandardOutreachUtmFromText(followupTpl.textBody).length).toBeLessThan(220);
    expect(followupTpl.textBody).toContain("/eu-battery-passport-qr-generator");
    expect(followupTpl.textBody).toContain("/bfsg-accessibility-checker");
    expect(followupTpl.textBody).toContain("$79");
    expect(followupTpl.singleLinkUrl).toContain(
      "/scorecard/eu-audit/solarbalkon-direkt.de?domain=solarbalkon-direkt.de&sku=SB-2560LFP&lock_mode=pre_cny"
    );
    expect(followupTpl.singleLinkUrl).toContain("utm_content=followup_geo_dpp");

    await expect(
      buildDripEmailTemplate({
        stepType: "FOLLOWUP_GEO_AND_DPP_UPGRADE",
        domain: "bavaria-pedelec.de",
        recipientEmail: "info@bavaria-pedelec.de",
        entityRegion: "DE_EU",
      })
    ).rejects.toThrow(/UWG_DE_EU_COLD_EMAIL_BLOCKED/);

    for (const giant of ["ecoflow.com", "anker.com", "ankersolix.com", "sigenergy.com"]) {
      await expect(
        buildDripEmailTemplate({
          stepType: "FOLLOWUP_GEO_AND_DPP_UPGRADE",
          domain: giant,
          recipientEmail: "ops@smb-partner.de",
          entityRegion: "CN_HK",
        })
      ).rejects.toThrow(/NEGATIVE_ICP_BLOCKED/);
    }

    // Real SQLite D1 migration 0010 + gtm-telemetry enrollment + warmup quota cap test
    const adminToken = "gtm_stage2_track_a_admin_token";
    const nowIso = "2026-12-13T10:00:00.000Z";
    const env = installSqlBackedDppTestEnv({
      APP_URL: "https://siteready.agiscorecard.com",
      PROD_BASE_URL: "https://siteready.agiscorecard.com",
      GTM_ADMIN_TOKEN: adminToken,
      OUTREACH_FROM_EMAIL: "audit@mail.siteready-eu.com",
      GTM_WARMUP_START_ISO: "2026-12-13T00:00:00.000Z", // Day 1 -> dailyQuota = 10
      GTM_MAX_DAILY_CAP: "40",
    });

    // Seed 12 valid CN_HK SMB leads with already-SENT INITIAL_CNY_AUDIT rows
    for (let i = 1; i <= 12; i += 1) {
      const dom = `smb-battery-${i}.de`;
      const email = `ops@smb-battery-${i}.de`;
      const snapJson = JSON.stringify({
        cut3_geo_llms: { llmsTxtStatus: i % 2 === 0 ? 200 : 404 },
      });
      await env.DB_EU.prepare(
        `INSERT INTO gtm_leads (
           domain, brand_name, entity_region, sub_vertical, contact_email,
           flagship_sku, wcag_critical_count, mx_valid, audit_snapshot_json,
           audit_live_verified, outreach_channel, outreach_status
         ) VALUES (?, ?, 'CN_HK', 'BALCONY_STORAGE', ?, 'SKU-2560', 3, 1, ?, 1, 'EMAIL_AND_LINKEDIN', 'SENT')`
      )
        .bind(dom, `SMB Battery ${i}`, email, snapJson)
        .run();

      await env.DB_EU.prepare(
        `INSERT INTO gtm_send_queue (
           queue_id, domain, recipient_email, step_type, subject, text_body,
           scheduled_for, sent_at, provider_msg_id, status, created_at
         ) VALUES (?, ?, ?, 'INITIAL_CNY_AUDIT', 'Initial Subj', ?, '2026-12-10T09:00:00.000Z', '2026-12-10T09:05:00.000Z', ?, 'SENT', '2026-12-10T08:55:00.000Z')`
      )
        .bind(
          `q_init_${i}`,
          dom,
          email,
          `3处BFSG缺陷 https://siteready.agiscorecard.com/scorecard/eu-audit/${dom}?sku=SKU-2560`,
          `re_orig_msg_${i}`
        )
        .run();
    }

    // Seed protected / blocked SENT rows that MUST NEVER be enrolled:
    // - 4 Negative ICP giants (ecoflow.com, anker.com, ankersolix.com, sigenergy.com)
    // - 1 DE_EU lead
    // - 1 PAID_79 lead
    // - 1 suppressed lead
    for (const giant of ["ecoflow.com", "anker.com", "ankersolix.com", "sigenergy.com"]) {
      await env.DB_EU.prepare(
        `INSERT INTO gtm_send_queue (
           queue_id, domain, recipient_email, step_type, subject, text_body,
           scheduled_for, sent_at, provider_msg_id, status
         ) VALUES (?, ?, ?, 'INITIAL_CNY_AUDIT', 'Trap', 'https://siteready.agiscorecard.com', '2026-12-10T09:00:00.000Z', '2026-12-10T09:05:00.000Z', 're_trap', 'SENT')`
      )
        .bind(`q_giant_${giant}`, giant, `info@${giant}`)
        .run();
    }

    await env.DB_EU.prepare(
      `INSERT INTO gtm_leads (domain, brand_name, entity_region, sub_vertical, contact_email, outreach_channel, outreach_status)
       VALUES ('de-pedelec-gmbh.de', 'DE Pedelec GmbH', 'DE_EU', 'EBIKE', 'info@de-pedelec-gmbh.de', 'LINKEDIN_ONLY', 'SENT')`
    ).run();
    await env.DB_EU.prepare(
      `INSERT INTO gtm_send_queue (queue_id, domain, recipient_email, step_type, subject, text_body, scheduled_for, sent_at, provider_msg_id, status)
       VALUES ('q_de_sent', 'de-pedelec-gmbh.de', 'info@de-pedelec-gmbh.de', 'INITIAL_CNY_AUDIT', 'S', 'https://siteready.agiscorecard.com', '2026-12-10T09:00:00.000Z', '2026-12-10T09:05:00.000Z', 're_de', 'SENT')`
    ).run();

    await env.DB_EU.prepare(
      `INSERT INTO gtm_leads (domain, brand_name, entity_region, sub_vertical, contact_email, outreach_channel, outreach_status)
       VALUES ('paid79-storage.de', 'Paid79 Storage', 'CN_HK', 'BALCONY_STORAGE', 'ops@paid79-storage.de', 'EMAIL_AND_LINKEDIN', 'PAID_79')`
    ).run();
    await env.DB_EU.prepare(
      `INSERT INTO gtm_send_queue (queue_id, domain, recipient_email, step_type, subject, text_body, scheduled_for, sent_at, provider_msg_id, status)
       VALUES ('q_paid79_sent', 'paid79-storage.de', 'ops@paid79-storage.de', 'INITIAL_CNY_AUDIT', 'S', 'https://siteready.agiscorecard.com', '2026-12-10T09:00:00.000Z', '2026-12-10T09:05:00.000Z', 're_p79', 'SENT')`
    ).run();

    await env.DB_EU.prepare(
      `INSERT INTO gtm_leads (domain, brand_name, entity_region, sub_vertical, contact_email, outreach_channel, outreach_status)
       VALUES ('unsub-ebike.de', 'Unsub Ebike', 'CN_HK', 'EBIKE', 'ops@unsub-ebike.de', 'EMAIL_AND_LINKEDIN', 'SENT')`
    ).run();
    await env.DB_EU.prepare(
      `INSERT INTO gtm_suppressions (email_or_domain, reason) VALUES ('unsub-ebike.de', 'UNSUBSCRIBE')`
    ).run();
    await env.DB_EU.prepare(
      `INSERT INTO gtm_send_queue (queue_id, domain, recipient_email, step_type, subject, text_body, scheduled_for, sent_at, provider_msg_id, status)
       VALUES ('q_unsub_sent', 'unsub-ebike.de', 'ops@unsub-ebike.de', 'INITIAL_CNY_AUDIT', 'S', 'https://siteready.agiscorecard.com', '2026-12-10T09:00:00.000Z', '2026-12-10T09:05:00.000Z', 're_unsub', 'SENT')`
    ).run();

    // Enroll follow-ups via POST action: "enqueue_followup_geo_dpp"
    const enrollRes = await handleGtmTelemetryPost(
      new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          action: "enqueue_followup_geo_dpp",
          now_iso: nowIso,
          stagger_ms: 60_000,
        }),
      }),
      env
    );
    expect(enrollRes.status).toBe(200);
    const enrollJson = (await enrollRes.json()) as {
      enqueuedFollowupCount: number;
      requeuedHistoricalCount: number;
      alreadyEnqueuedCount: number;
      skippedProtectedCount: number;
      dailyWarmupQuota: number;
    };
    expect(enrollJson.enqueuedFollowupCount).toBe(12);
    expect(enrollJson.requeuedHistoricalCount).toBe(12);
    expect(enrollJson.alreadyEnqueuedCount).toBe(0);
    expect(enrollJson.skippedProtectedCount).toBe(7); // 4 giants + 1 DE_EU + 1 PAID_79 + 1 suppressed
    expect(enrollJson.dailyWarmupQuota).toBe(10);

    // Original INITIAL_CNY_AUDIT SENT rows & provider_msg_ids are 100% preserved (never reset to QUEUED!)
    const preservedInitRow = await env.DB_EU.prepare(
      "SELECT status, sent_at, provider_msg_id FROM gtm_send_queue WHERE queue_id = 'q_init_1'"
    ).first<{ status: string; sent_at: string | null; provider_msg_id: string | null }>();
    expect(preservedInitRow).toEqual({
      status: "SENT",
      sent_at: "2026-12-10T09:05:00.000Z",
      provider_msg_id: "re_orig_msg_1",
    });

    // Repeat call via legacy action: "requeue_sent_initial" is 100% idempotent via UNIQUE(domain, step_type)
    const repeatRes = await handleGtmTelemetryPost(
      new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${adminToken}`,
        },
        body: JSON.stringify({
          action: "requeue_sent_initial",
          now_iso: nowIso,
        }),
      }),
      env
    );
    const repeatJson = (await repeatRes.json()) as {
      enqueuedFollowupCount: number;
      alreadyEnqueuedCount: number;
    };
    expect(repeatJson.enqueuedFollowupCount).toBe(0);
    expect(repeatJson.alreadyEnqueuedCount).toBe(12);

    // Verify GET include_queue=1 exposes audit_snapshot_json and has zero +1000 priority stampede
    const dueLaterIso = "2026-12-13T11:00:00.000Z";
    const queueGetRes = await handleGtmTelemetryGet(
      new Request(
        `https://siteready.agiscorecard.com/api/internal/gtm-telemetry?include_queue=1&now=${encodeURIComponent(
          dueLaterIso
        )}`,
        {
          headers: { Authorization: `Bearer ${adminToken}` },
        }
      ),
      env
    );
    const queueGetJson = (await queueGetRes.json()) as {
      daily_quota: number;
      due_queue: Array<Record<string, unknown>>;
    };
    expect(queueGetJson.daily_quota).toBe(10);
    // Only Day-0's 10 slots are due on 2026-12-13; slots 11 & 12 overflow to 2026-12-14!
    expect(queueGetJson.due_queue).toHaveLength(10);
    expect(queueGetJson.due_queue[0]?.audit_snapshot_json).toBeTruthy();

    // Buyer on smb-battery-1.de pays $79 before dispatcher runs -> cancelPendingStepsForPaidTier skips FOLLOWUP_GEO_AND_DPP_UPGRADE!
    const cancelRes = await cancelPendingStepsForPaidTier(env.DB_EU, {
      domain: "smb-battery-1.de",
      paidTier: "PAID_79",
    });
    expect(cancelRes.cancelledCount).toBe(1);

    // Dispatch due follow-ups: respects Day-1 warmup cap (<=10) and renders truth-driven visual email from audit_snapshot_json
    const resendPayloads: Array<{ to: string[]; subject: string; html: string }> = [];
    const dispatchRes = await runAutoDispatcher({
      db: env.DB_EU,
      env,
      dryRun: false,
      resendApiKey: "re_mock_stage2_key",
      fetchFn: (async (_url: string, init?: RequestInit) => {
        resendPayloads.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response(JSON.stringify({ id: "re_followup_ok" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }) as typeof fetch,
      jitterMs: 0,
      nowIso: dueLaterIso,
    });

    expect(dispatchRes.dailyQuota).toBe(10);
    expect(dispatchRes.sentCount).toBe(9); // 9 remaining due on Day 0 (since smb-battery-1.de was cancelled for PAID_79)
    const sent404 = resendPayloads.find((p) => p.to[0] === "ops@smb-battery-3.de"); // odd -> snapshot llmsTxtStatus: 404
    const sent200 = resendPayloads.find((p) => p.to[0] === "ops@smb-battery-2.de"); // even -> snapshot llmsTxtStatus: 200
    expect(sent404?.subject).toContain("[实测工具更新]");
    expect(sent404?.html).toContain("另实测 /llms&#8203;.txt 返回 404");
    expect(sent200?.html).not.toContain("404");
    expect(sent200?.html).toContain("EN 301 549 V3.2.1 / V4.1.1");
  });

  it("3. sitemap.ts includes all 3 GEO tool URLs and post-deploy-fleet-index-sync.mjs resolves per-domain IndexNow keys across all 3 fleet hosts", async () => {
    const entries = sitemap();
    const urls = entries.map((e) => e.url);
    expect(urls).toContain("https://siteready.agiscorecard.com/ai-agent-readiness-checker");
    expect(urls).toContain("https://siteready.agiscorecard.com/bfsg-accessibility-checker");
    expect(urls).toContain("https://siteready.agiscorecard.com/eu-battery-passport-qr-generator");

    // Per-domain hosted keys even when process.env.INDEXNOW_KEY is set to siteready's key
    const simulatedCiEnv = { INDEXNOW_KEY: FLEET_INDEXNOW_KEY };
    const resolvedByHost = Object.fromEntries(
      FLEET_SEO_TARGETS.map((t) => [
        t.host,
        resolveTargetIndexNowKey(t, { env: simulatedCiEnv }, simulatedCiEnv),
      ])
    );
    expect(resolvedByHost).toEqual({
      "siteready.agiscorecard.com": FLEET_INDEXNOW_KEY,
      "agiscorecard.com": AGISCORECARD_INDEXNOW_KEY,
      "getecoback.com": GETECOBACK_INDEXNOW_KEY,
    });

    // Explicit options.indexNowKey override still works for single-key test harnesses
    expect(
      resolveTargetIndexNowKey(FLEET_SEO_TARGETS[1]!, {
        indexNowKey: "explicit_single_test_key",
        env: simulatedCiEnv,
      })
    ).toBe("explicit_single_test_key");

    // End-to-end mocked IndexNow submission across all 3 fleet hosts
    const submittedBatches: Array<{ host: string; key: string; keyLocation: string; urlList: string[] }> = [];
    const mockFleetFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url === INDEXNOW_ENDPOINT) {
        submittedBatches.push(JSON.parse(String(init?.body ?? "{}")));
        return new Response("", { status: 200 });
      }
      if (url === `https://siteready.agiscorecard.com/${FLEET_INDEXNOW_KEY}.txt`) {
        return new Response(FLEET_INDEXNOW_KEY, { status: 200 });
      }
      if (url === `https://agiscorecard.com/${AGISCORECARD_INDEXNOW_KEY}.txt`) {
        return new Response(AGISCORECARD_INDEXNOW_KEY, { status: 200 });
      }
      if (url === `https://getecoback.com/${GETECOBACK_INDEXNOW_KEY}.txt`) {
        return new Response(GETECOBACK_INDEXNOW_KEY, { status: 200 });
      }
      if (url.endsWith(".txt")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.endsWith(".xml")) {
        const origin = new URL(url).origin;
        return new Response(
          `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"><url><loc>${origin}/</loc></url><url><loc>${origin}/ai-agent-readiness-checker</loc></url></urlset>`,
          { status: 200, headers: { "content-type": "application/xml" } }
        );
      }
      return new Response("<!DOCTYPE html><html><body>OK</body></html>", { status: 200 });
    };

    const syncReport = await runFleetPostDeployIndexSync({
      dryRun: false,
      env: simulatedCiEnv,
      fetchFn: mockFleetFetch,
    });
    expect(syncReport.ok).toBe(true);
    expect(submittedBatches).toHaveLength(3);
    expect(submittedBatches.map((b) => ({ host: b.host, key: b.key }))).toEqual([
      { host: "siteready.agiscorecard.com", key: FLEET_INDEXNOW_KEY },
      { host: "agiscorecard.com", key: AGISCORECARD_INDEXNOW_KEY },
      { host: "getecoback.com", key: GETECOBACK_INDEXNOW_KEY },
    ]);
    expect(syncReport.domains.every((d) => d.keyHosted && d.indexNowResult === "SUBMITTED_OK (200)")).toBe(
      true
    );
  });
});
