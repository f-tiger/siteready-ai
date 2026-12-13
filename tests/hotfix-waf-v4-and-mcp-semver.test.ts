import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildDripEmailTemplate } from "@/lib/gtm/drip-templates";
import {
  EdgeInstantLiteSecurityError,
  assignCohortBucket7030,
  detectAiChatWidgetAndTargetSizeGap,
  runEdgeInstantLiteAudit,
} from "@/lib/seo/edge-instant-lite-auditor";
import {
  formatResendEmailPayload,
  runAutoDispatcher,
  sanitizeHttpErrorBody,
} from "../tools/gtm/auto-dispatcher.mjs";
import { verifyLiveAuditScorecard } from "../tools/gtm/compile-outreach-pack.mjs";
import {
  FLEET_CLOUD_ASN_EXEMPT_WIRE_EXPR,
  hardenFleetCloudAsnChallengeRules,
  isFleetCloudAsnExemptRequest,
  syncDualZoneCloudflareWaf,
} from "../tools/seo/sync-cf-waf-ai-allowlist.mjs";
import {
  DEFAULT_LOCK_PATH,
  collectSitereadyMcpEndpoints,
  compareSemver,
  verifyMcpSemverContracts,
} from "../tools/verify-mcp-semver.mjs";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

const REPO_ROOT = path.resolve(__dirname, "..");

afterEach(() => {
  clearDppTestEnv();
  vi.restoreAllMocks();
});

describe("Surgical Hotfix — WAF Self-Lock Unblock, Nov-2026 EU v4 + Pure-Digital Cohort, Shorts Topic Gate & MCP SemVer Guard", () => {
  it("1. exempts /api/webhooks/*, /api/internal/*, /api/mcp, /01/*, /p/*, /llms*, and GET /scorecard/eu-audit/* from fleet_waf_03_challenge (including 5-rule Free-zone in-place PUT) and surfaces Resend HTTP error bodies", async () => {
    expect(isFleetCloudAsnExemptRequest({ method: "POST", path: "/api/webhooks/creem" })).toBe(true);
    expect(isFleetCloudAsnExemptRequest({ method: "POST", path: "/api/webhooks/resend" })).toBe(true);
    expect(isFleetCloudAsnExemptRequest({ method: "GET", path: "/api/internal/gtm-telemetry" })).toBe(true);
    expect(isFleetCloudAsnExemptRequest({ method: "POST", path: "/api/internal/gtm-telemetry" })).toBe(true);
    expect(isFleetCloudAsnExemptRequest({ method: "GET", path: "/api/mcp" })).toBe(true);
    expect(isFleetCloudAsnExemptRequest({ method: "POST", path: "/api/mcp" })).toBe(true);
    expect(isFleetCloudAsnExemptRequest({ method: "GET", path: "/01/04012345678903/21/SN01" })).toBe(true);
    expect(isFleetCloudAsnExemptRequest({ method: "GET", path: "/p/rheinvolt/rv-540" })).toBe(true);
    expect(isFleetCloudAsnExemptRequest({ method: "GET", path: "/llms.txt" })).toBe(true);
    expect(isFleetCloudAsnExemptRequest({ method: "GET", path: "/llms-full.txt" })).toBe(true);
    expect(
      isFleetCloudAsnExemptRequest({ method: "GET", path: "/scorecard/eu-audit/rheinvolt.de" })
    ).toBe(true);
    // POST on /scorecard/eu-audit/* or /api/dpp/checkout must NOT be exempted from cloud-ASN challenge
    expect(
      isFleetCloudAsnExemptRequest({ method: "POST", path: "/scorecard/eu-audit/rheinvolt.de" })
    ).toBe(false);
    expect(isFleetCloudAsnExemptRequest({ method: "POST", path: "/api/dpp/checkout" })).toBe(false);

    const fiveFreeZoneRules = [
      { id: "r1", ref: "fleet_waf_01_allow", action: "skip", expression: "(cf.client.bot)", enabled: true },
      { id: "r2", ref: "fleet_waf_02_block", action: "block", expression: '(http.user_agent eq "")', enabled: true },
      {
        id: "r3",
        ref: "fleet_waf_03_challenge",
        description: "03-Challenge-Chrome116-And-CloudASN",
        action: "managed_challenge",
        expression: "(ip.src.asnum in {15169 8075})",
        enabled: true,
      },
      { id: "r4", ref: "[CF AI Audit]", action: "block", expression: '(http.user_agent contains "CCBot")', enabled: true },
      {
        id: "r5",
        ref: "r5",
        description: "04-Challenge-SG-Direct-Bots",
        action: "managed_challenge",
        expression: '(ip.src.country in {"SG"})',
        enabled: true,
      },
    ];

    const hardenedOnce = hardenFleetCloudAsnChallengeRules(fiveFreeZoneRules);
    const hardenedTwice = hardenFleetCloudAsnChallengeRules(hardenedOnce);
    expect(hardenedOnce).toEqual(hardenedTwice);
    expect(hardenedOnce[2]?.expression).toContain(FLEET_CLOUD_ASN_EXEMPT_WIRE_EXPR);
    expect(hardenedOnce[4]?.expression).toContain(FLEET_CLOUD_ASN_EXEMPT_WIRE_EXPR);
    expect(hardenedOnce[1]?.expression).toBe('(http.user_agent eq "")');

    // Verify 5-rule Free-zone quota cap automatically falls back to in-place 5-rule PUT
    const putRuleCounts: number[] = [];
    const tmpBackup = fs.mkdtempSync(path.join(os.tmpdir(), "waf-hotfix-"));
    const syncOut = await syncDualZoneCloudflareWaf({
      dryRun: false,
      apiToken: "cf_token_test",
      backupDir: tmpBackup,
      cidrs: ["20.171.206.0/24"],
      zones: [
        {
          zoneName: "siteready",
          zoneId: "zone_5rule_free",
          probeOrigin: "https://siteready.agiscorecard.com",
        },
      ],
      fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method || "GET").toUpperCase();
        if (url.includes("/rulesets/phases/http_request_firewall_custom/entrypoint")) {
          if (method === "GET") {
            return new Response(
              JSON.stringify({ success: true, result: { id: "rs_free_5", rules: fiveFreeZoneRules } }),
              { status: 200 }
            );
          }
          if (method === "PUT") {
            const parsed = JSON.parse(String(init?.body));
            putRuleCounts.push(parsed.rules.length);
            if (parsed.rules.length > 5) {
              return new Response(
                JSON.stringify({
                  success: false,
                  errors: [{ message: "exceeded maximum number of rules in phase" }],
                }),
                { status: 400 }
              );
            }
            return new Response(
              JSON.stringify({ success: true, result: { id: "rs_free_5", rules: parsed.rules } }),
              { status: 200 }
            );
          }
        }
        return new Response("User-agent: *\nAllow: /\n# Title\n", { status: 200 });
      }) as typeof fetch,
    });
    expect(syncOut.ok).toBe(true);
    expect(putRuleCounts).toEqual([6, 5]);

    // Verify Resend payload formatting & explicit HTTP error body surfacing to Telegram + CI Summary
    const formatted = formatResendEmailPayload({
      from: "SiteReady: EU Audit <audit@mail.siteready-eu.com>",
      to: "B2B@rheinvolt-ebike.de",
      subject: "Test Subject\r\nInjected",
      text: "Plain body https://siteready.agiscorecard.com/eu-battery",
      headers: { "List-Unsubscribe": "<https://siteready.agiscorecard.com/api/public/unsubscribe>" },
    });
    expect(formatted.from).toBe('"SiteReady: EU Audit" <audit@mail.siteready-eu.com>');
    expect(formatted.to).toEqual(["b2b@rheinvolt-ebike.de"]);
    expect(formatted.subject).toBe("Test Subject Injected");
    expect(sanitizeHttpErrorBody("Invalid key re_1234567890abcdef and Bearer secret_tok")).toBe(
      "Invalid key re_[REDACTED] and Bearer [REDACTED]"
    );

    // WAF challenge detection in compile-outreach-pack verifyLiveAuditScorecard
    const wafProbe = await verifyLiveAuditScorecard("rheinvolt-ebike.de", {
      fetchFn: (async () =>
        new Response("<!DOCTYPE html><html><head><title>Just a moment...</title></head></html>", {
          status: 403,
          headers: { "cf-mitigated": "challenge" },
        })) as typeof fetch,
    });
    expect(wafProbe.ok).toBe(false);
    expect(wafProbe.reason).toBe("live_audit_waf_challenged");

    // Explicit Resend HTTP 422 error body surfaced to Telegram + GITHUB_STEP_SUMMARY
    const env = installSqlBackedDppTestEnv();
    const nowIso = "2026-12-12T04:00:00.000Z";
    await env.DB_EU.prepare(
      `INSERT INTO gtm_leads (
        domain, brand_name, entity_region, sub_vertical, contact_email,
        flagship_sku, wcag_critical_count, mx_valid, audit_live_verified,
        outreach_channel, outreach_status
      ) VALUES ('rheinvolt-ebike.de', 'RheinVolt', 'CN_HK', 'EBIKE', 'b2b@rheinvolt-ebike.de', 'RV-540', 3, 1, 1, 'EMAIL_AND_LINKEDIN', 'READY')`
    ).run();
    await env.DB_EU.prepare(
      `INSERT INTO gtm_send_queue (
        queue_id, domain, recipient_email, step_type, subject, text_body, scheduled_for, status, created_at
      ) VALUES (
        'q_err_1', 'rheinvolt-ebike.de', 'b2b@rheinvolt-ebike.de', 'INITIAL_CNY_AUDIT',
        'Subj', '3处BFSG缺陷 https://siteready.agiscorecard.com/scorecard/eu-audit/rheinvolt-ebike.de',
        ?, 'QUEUED', ?
      )`
    )
      .bind(nowIso, nowIso)
      .run();

    const summaryFile = path.join(os.tmpdir(), `gh-summary-${Date.now()}.md`);
    const prevSummary = process.env.GITHUB_STEP_SUMMARY;
    process.env.GITHUB_STEP_SUMMARY = summaryFile;
    const telegramMessages: string[] = [];
    try {
      const dispatchRes = await runAutoDispatcher({
        db: env.DB_EU,
        dryRun: false,
        nowIso,
        fromEmail: "SiteReady EU Compliance <audit@mail.siteready-eu.com>",
        resendApiKey: "re_test_mock_key_12345678",
        env: {
          TELEGRAM_BOT_TOKEN: "tg_bot_tok",
          TELEGRAM_CRO_CHAT_ID: "-100123",
        },
        scorecardFetchFn: (async () =>
          new Response("<html><body>BFSG 3 Fehler Cut 1</body></html>", { status: 200 })) as typeof fetch,
        fetchFn: (async () =>
          new Response(
            JSON.stringify({ statusCode: 422, message: "Domain siteready-eu.com DNS record pending" }),
            { status: 422 }
          )) as typeof fetch,
        telegramFetchFn: (async (_url: string, init?: RequestInit) => {
          const parsed = JSON.parse(String(init?.body));
          telegramMessages.push(parsed.text);
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }) as typeof fetch,
      });

      expect(dispatchRes.failedCount).toBe(1);
      expect(dispatchRes.httpErrors[0]?.error_body).toContain("DNS record pending");
      expect(telegramMessages[0]).toContain("DNS record pending");
      expect(fs.readFileSync(summaryFile, "utf8")).toContain("DNS record pending");
    } finally {
      if (prevSummary === undefined) delete process.env.GITHUB_STEP_SUMMARY;
      else process.env.GITHUB_STEP_SUMMARY = prevSummary;
      fs.rmSync(summaryFile, { force: true });
    }
  });

  it("2. enforces Nov-2026 EU v4 Tier-1 copy + LMT zero 2kWh exemption and detects EU AI Act Art. 50 (expired 2026-12-02) + WCAG 2.5.8 (<24x24px) widgets while blocking EcoFlow/Anker/Sigenergy", async () => {
    const transitD3 = await buildDripEmailTemplate({
      stepType: "TRANSIT_UPGRADE_D3",
      domain: "rheinvolt-ebike.de",
      recipientEmail: "b2b@rheinvolt-ebike.de",
      entityRegion: "CN_HK",
    });
    expect(transitD3.textBody).toContain("零2kWh豁免");
    expect(transitD3.textBody).toContain("v4指南");
    expect(transitD3.textBody).toContain("Tier-1");

    const pureDigitalInitial = await buildDripEmailTemplate({
      stepType: "INITIAL_CNY_AUDIT",
      domain: "nordmode-shop.de",
      recipientEmail: "ops@nordmode-shop.de",
      entityRegion: "CN_HK",
      cohortTrack: "PURE_DIGITAL_30",
      aiWidgetVendor: "Tidio",
      wcagCriticalCount: 4,
    });
    const pureDigitalNetBody = pureDigitalInitial.textBody.replace(
      /&utm_(?:source|medium|campaign|content)=[^&\s]+/g,
      ""
    );
    expect(Array.from(pureDigitalNetBody).length).toBeLessThan(180);
    expect(pureDigitalInitial.textBody).toContain("Art.50");
    expect(pureDigitalInitial.textBody).toContain("WCAG2.5.8");
    expect(pureDigitalInitial.singleLinkUrl).toContain("cohort=pure_digital");
    expect(pureDigitalInitial.singleLinkUrl).toContain(
      "utm_source=siteready_outreach&utm_medium=email&utm_campaign=eu_v4_digital_30&utm_content=ai_act_art50"
    );

    const sampleStoreHtml = `
      <!DOCTYPE html><html lang="de"><head>
        <script src="https://code.tidio.co/abcdef123456.js" async></script>
        <script src="https://client.crisp.chat/l.js" async></script>
      </head><body>
        <h1>Willkommen im Online-Shop</h1>
        <button id="chat-close" style="width: 18px; height: 18px;">×</button>
        <a href="/cart" class="icon-btn w-4 h-4">Warenkorb</a>
      </body></html>
    `;
    const widgetAudit = detectAiChatWidgetAndTargetSizeGap(sampleStoreHtml, "nordmode-shop.de");
    expect(widgetAudit.detected_widgets).toEqual(["Tidio", "Crisp"]);
    expect(widgetAudit.missing_eu_ai_act_art50_disclosure).toBe(true);
    expect(widgetAudit.eu_ai_act_art50_deadline_expired).toBe("2026-12-02");
    expect(widgetAudit.wcag_258_sub24px_controls_count).toBe(2);
    expect(widgetAudit.en_301_549_version).toBe("v4.1.1");
    expect(widgetAudit.pure_digital_cohort_eligible).toBe(true);
    expect(widgetAudit.cohort_allocation.assigned_bucket).toBe("PURE_DIGITAL_30");

    // Disclosed Intercom widget with >=24x24px button clears Art. 50 and WCAG 2.5.8 flags
    const compliantHtml = `
      <!DOCTYPE html><html lang="de"><head>
        <script src="https://widget.intercom.io/widget/xyz"></script>
      </head><body>
        <p>Unser automatisierter KI-Assistent beantwortet Ihre Fragen (Hinweis gem. Art. 50 KI-VO).</p>
        <button style="width: 44px; height: 44px;">Chat öffnen</button>
      </body></html>
    `;
    const cleanWidgetAudit = detectAiChatWidgetAndTargetSizeGap(compliantHtml, "clean-shop.de");
    expect(cleanWidgetAudit.detected_widgets).toEqual(["Intercom"]);
    expect(cleanWidgetAudit.missing_eu_ai_act_art50_disclosure).toBe(false);
    expect(cleanWidgetAudit.wcag_258_sub24px_controls_count).toBe(0);

    // Verify deterministic ~70/30 distribution across mixed sample domains
    let pureCount = 0;
    for (let i = 0; i < 200; i++) {
      if (assignCohortBucket7030(`eu-store-${i}.de`) === "PURE_DIGITAL_30") pureCount += 1;
    }
    expect(pureCount).toBeGreaterThanOrEqual(40);
    expect(pureCount).toBeLessThanOrEqual(80);

    // Negative ICP giants remain unconditionally blocked
    for (const giant of ["ecoflow.com", "anker.com", "ankersolix.com", "sigenergy.com"]) {
      await expect(runEdgeInstantLiteAudit(giant)).rejects.toBeInstanceOf(
        EdgeInstantLiteSecurityError
      );
    }
  });

  it("3. blocks @ecobackde cross-topic Art. 41 battery footer pollution on Heizung für 30 m², dehumidifier, and thermostat videos", () => {
    const pyCheck = spawnSync(
      "python3",
      [
        "-c",
        `
import sys
sys.path.insert(0, ${JSON.stringify(path.join(REPO_ROOT, "bridges/agi-site-seo"))})
sys.path.insert(0, ${JSON.stringify(path.join(REPO_ROOT, "bridges/round10-ecoback-b2b"))})
from ecoback_shorts.geo_citation_footer import append_geo_citation_to_description
from b2b_dealer_hook_rotator import should_run_b2b_dealer_short

assert should_run_b2b_dealer_short(3, 3, category="radiator_thermostat", slug_or_url="https://getecoback.com/guide/heizung-30-qm.html") is False
assert should_run_b2b_dealer_short(3, 3, category="solar", slug_or_url="https://getecoback.com/guide/balkonkraftwerk-speicher.html") is True

desc = append_geo_citation_to_description(
    "Heizung für 30 m² Ratgeber https://getecoback.com/guide/heizung-30-qm.html\\n\\n--- Art. 41 EU-Batterieverordnung (EU) 2023/1542 ---",
    {"topic_domain": "radiator_thermostat", "calculator_url": "https://getecoback.com/guide/heizung-30-qm.html"},
    fallback_on_negative_icp=True,
)
assert "Art. 41" not in desc
assert "lieferanten-batteriepass-check" not in desc
assert "EU-Batteriepass" not in desc
assert "https://getecoback.com/guide/heizung-30-qm.html" in desc
print("TOPIC_GATE_OK")
`,
      ],
      { encoding: "utf8", timeout: 8000 }
    );
    expect(pyCheck.status).toBe(0);
    expect(pyCheck.stdout).toContain("TOPIC_GATE_OK");
  });

  it("4. enforces deterministic MCP SemVer lock (failing CI on unversioned tools/list schema or description drift)", () => {
    expect(compareSemver("1.1.1", "1.1.0")).toBeGreaterThan(0);
    expect(compareSemver("1.1.0", "1.1.0")).toBe(0);
    expect(compareSemver("1.0.9", "1.1.0")).toBeLessThan(0);

    const baselineLock = JSON.parse(fs.readFileSync(DEFAULT_LOCK_PATH, "utf8"));
    const currentEndpoints = collectSitereadyMcpEndpoints(REPO_ROOT);

    const cleanReport = verifyMcpSemverContracts({ currentEndpoints, baselineLock });
    expect(cleanReport.ok).toBe(true);
    expect(cleanReport.violations).toEqual([]);

    // Mutate toolsSha256 WITHOUT incrementing version -> MUST fail with MCP_UNVERSIONED_TOOL_DRIFT
    const driftedReport = verifyMcpSemverContracts({
      currentEndpoints: [
        {
          ...currentEndpoints[0]!,
          toolsSha256: "f".repeat(64),
        },
      ],
      baselineLock,
    });
    expect(driftedReport.ok).toBe(false);
    expect(driftedReport.violations[0]).toContain("MCP_UNVERSIONED_TOOL_DRIFT");

    // Mutate toolsSha256 WITH SemVer bump (1.1.0 -> 1.1.1) -> MUST pass
    const bumpedReport = verifyMcpSemverContracts({
      currentEndpoints: [
        {
          ...currentEndpoints[0]!,
          version: "1.1.1",
          toolsSha256: "f".repeat(64),
        },
      ],
      baselineLock,
    });
    expect(bumpedReport.ok).toBe(true);
  });
});
