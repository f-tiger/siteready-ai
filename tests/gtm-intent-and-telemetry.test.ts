import zlib from "node:zlib";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applySyncedGtmAuditSnapshot,
  buildThreeCutSmbDiagnostic,
} from "@/app/(marketing)/scorecard/eu-audit/[domain]/eu-audit-model";
import { decodePdfEmbeddedText } from "@/app/(marketing)/workspace/pdf-compiler";
import {
  handleGtmTelemetryGet,
  handleGtmTelemetryPost,
} from "@/app/api/internal/gtm-telemetry/handler";
import {
  SNIPER_DEDUP_TTL_SECONDS,
  handleIntentPingPost,
} from "@/app/api/scorecard/intent-ping/handler";
import {
  SAMPLE_SPECIMEN_WATERMARK,
  SAMPLE_SPECIMEN_WATERMARK_ASCII,
  GET as getSampleCmyk,
} from "@/app/api/scorecard/sample-cmyk/handler";
import { handleDppCreemWebhook } from "@/lib/billing/dpp-creem-handler";
import { PDFDocument, strFromU8, unzipSync } from "@/lib/dpp/cmyk-vector";
import type { DppCloudflareEnv } from "@/lib/dpp/runtime";
import {
  GTM_INTENT_EVENT_TYPES,
  attributeGtmLeadPayment,
  checkGtmNegativeIcp,
  evaluateHumanIntentGuard,
} from "@/lib/gtm/human-intent-guard";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

const TEST_ADMIN_TOKEN = "gtm_admin_secret_round2_token_99887766";

describe("Track G1 — Anti-Sandbox Human Intent Guard, Sample CMYK Proof & GTM Telemetry", () => {
  let env: DppCloudflareEnv;

  beforeEach(() => {
    env = installSqlBackedDppTestEnv({
      APP_URL: "https://siteready.agiscorecard.com",
      PROD_BASE_URL: "https://siteready.agiscorecard.com",
      GTM_ADMIN_TOKEN: TEST_ADMIN_TOKEN,
      TELEGRAM_BOT_TOKEN: "123456:TEST_TELEGRAM_BOT_TOKEN",
      TELEGRAM_CHAT_ID: "-100987654321",
    });
  });

  afterEach(() => {
    clearDppTestEnv();
    vi.restoreAllMocks();
  });

  it("exports exact 5 GTM_INTENT_EVENT_TYPES and blocks Negative ICP enterprise domains synchronously", () => {
    expect(GTM_INTENT_EVENT_TYPES).toEqual([
      "HUMAN_DWELL_20S",
      "PREVIEW_DPP_CLICK",
      "SAMPLE_CMYK_DOWNLOAD",
      "ESCAPE_HATCH_EXPAND",
      "CHECKOUT_79_CLICK",
    ]);

    for (const enterpriseDomain of [
      "ecoflow.com",
      "de.ecoflow.com",
      "anker.com",
      "ankersolix.com",
      "sigenergy.com",
      "jackery.com",
      "bluettipower.com",
      "bluettipower.eu",
      "zendure.com",
      "byd.com",
      "huawei.com",
      "sungrowpower.com",
      "growatt.com",
      "goodwe.com",
      "deyeinverter.com",
      "catl.com",
      "sonnen.de",
      "senec.com",
      "tesla.com",
      "bosch-ebike.com",
      "shimano.com",
      "giant-bicycles.com",
      "specialized.com",
    ]) {
      const check = checkGtmNegativeIcp(enterpriseDomain);
      expect(check.outOfScope, `expected ${enterpriseDomain} to be blocked`).toBe(true);
    }

    expect(checkGtmNegativeIcp("rhein-pedelec-manufaktur.de").outOfScope).toBe(false);
  });

  it("drops email security pre-scanners, IM link unfurlers, bots, webdriver=true, and narrow viewports with HTTP 202", async () => {
    const botUserAgents = [
      "Mozilla/5.0 Microsoft Office/16.0 SafeLinks-UrlScanner/2.0",
      "Microsoft Defender ATP Link Inspection 1.4",
      "Mozilla/5.0 Mimecast-URL-Protect/3.1",
      "Proofpoint URL Defense / TAP Scanner",
      "Barracuda-ESS-LinkScanner/4.0",
      "Mozilla/5.0 (X11; Linux x86_64) HeadlessChrome/131.0.0.0 Safari/537.36",
      "Mozilla/5.0 Playwright/1.65",
      "Mozilla/5.0 Puppeteer/23.0",
      "Mozilla/5.0 PhantomJS/2.1.1",
      "LarkUrlPreview/1.0 (+https://www.larksuite.com)",
      "Mozilla/5.0 Feishu/7.22",
      "Mozilla/5.0 MicroMessenger/8.0.50 WeChat/64",
      "TelegramBot (like TwitterBot)",
      "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
      "Mozilla/5.0 (compatible; Discordbot/2.0; +https://discordapp.com)",
      "WhatsApp/2.24.18.80 A",
      "LinkedInBot/1.0 (compatible; Mozilla/5.0)",
      "Twitterbot/1.0",
      "facebookexternalhit/1.1",
      "curl/8.7.1",
      "Wget/1.21.4",
      "python-requests/2.32.3",
      "Go-http-client/2.0",
      "FleetAnalyticsProbe/1.0",
    ];

    const telegramFetch = vi.fn(async () => new Response('{"ok":true}', { status: 200 }));

    for (const ua of botUserAgents) {
      const req = new Request(
        "https://siteready.agiscorecard.com/api/scorecard/intent-ping",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "User-Agent": ua,
          },
          body: JSON.stringify({
            domain: "rhein-pedelec-manufaktur.de",
            event_type: "HUMAN_DWELL_20S",
            webdriver: false,
            viewport_width: 1440,
            pointer_moves: 9,
            scroll_pct: 35,
          }),
        }
      );

      const res = await handleIntentPingPost(req, { env, fetchFn: telegramFetch });
      expect(res.status, `UA "${ua}" should drop with 202`).toBe(202);
      expect(res.headers.get("set-cookie")).toBeNull();
      const body = (await res.json()) as { accepted: boolean; droppedReason: string };
      expect(body.accepted).toBe(false);
      expect(body.droppedReason).toMatch(/^bot_scanner_blocked:/);
    }

    // webdriver === true must be dropped
    const webdriverRes = await handleIntentPingPost(
      new Request("https://siteready.agiscorecard.com/api/scorecard/intent-ping", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
        },
        body: JSON.stringify({
          domain: "rhein-pedelec-manufaktur.de",
          event_type: "PREVIEW_DPP_CLICK",
          webdriver: true,
          viewport_width: 1280,
          pointer_moves: 12,
          scroll_pct: 40,
          explicit_click: true,
        }),
      }),
      { env, fetchFn: telegramFetch }
    );
    expect(webdriverRes.status).toBe(202);
    expect(await webdriverRes.json()).toEqual({
      accepted: false,
      droppedReason: "webdriver_detected",
    });

    // viewport_width <= 300 must be dropped
    const narrowViewportRes = await handleIntentPingPost(
      new Request("https://siteready.agiscorecard.com/api/scorecard/intent-ping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: "rhein-pedelec-manufaktur.de",
          event_type: "HUMAN_DWELL_20S",
          webdriver: false,
          viewport_width: 300,
          pointer_moves: 10,
          scroll_pct: 50,
        }),
      }),
      { env, fetchFn: telegramFetch }
    );
    expect(narrowViewportRes.status).toBe(202);
    expect(await narrowViewportRes.json()).toEqual({
      accepted: false,
      droppedReason: "viewport_width_below_minimum",
    });

    // Zero interaction (pointer_moves < 3, scroll_pct < 15) on HUMAN_DWELL_20S must be dropped even if explicit_click=true
    const passiveGuard = evaluateHumanIntentGuard({
      event_type: "HUMAN_DWELL_20S",
      webdriver: false,
      viewport_width: 1280,
      pointer_moves: 2,
      scroll_pct: 10,
      explicit_click: true,
    });
    expect(passiveGuard).toEqual({
      accepted: false,
      droppedReason: "insufficient_human_interaction",
    });

    // Verify zero events persisted and zero sniper alerts sent
    const eventCount = await env.DB_EU.prepare(
      "SELECT COUNT(*) AS cnt FROM gtm_intent_events"
    ).first<{ cnt: number }>();
    expect(Number(eventCount?.cnt ?? 0)).toBe(0);
    expect(telegramFetch).not.toHaveBeenCalled();

    // Enterprise domain on intent-ping returns HTTP 403
    const enterprisePingRes = await handleIntentPingPost(
      new Request("https://siteready.agiscorecard.com/api/scorecard/intent-ping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: "de.ecoflow.com",
          event_type: "HUMAN_DWELL_20S",
          webdriver: false,
          viewport_width: 1280,
          pointer_moves: 10,
          scroll_pct: 40,
        }),
      }),
      { env, fetchFn: telegramFetch }
    );
    expect(enterprisePingRes.status).toBe(403);
  });

  it("records verified human intent, enforces monotonic lead transitions, deduplicates KV sniper alerts for 6h (21600s), and attributes payments", async () => {
    // Seed SMB lead in SENT state
    await env.DB_EU.prepare(
      `INSERT INTO gtm_leads (
        domain, brand_name, legal_entity, entity_region, sub_vertical,
        contact_email, outreach_channel, outreach_status
      ) VALUES (?, ?, ?, 'DE_EU', 'BALCONY_STORAGE', ?, 'EMAIL_AND_LINKEDIN', 'SENT')`
    )
      .bind(
        "rheinvolt-speicher.de",
        "RheinVolt Speicher",
        "RheinVolt Speicher GmbH",
        "compliance@rheinvolt-speicher.de"
      )
      .run();

    const kvPutSpy = vi.spyOn(env.KV_LICENSES, "put");
    const telegramCalls: Array<{ url: string; body: Record<string, unknown> }> = [];
    const mockTelegramFetch: typeof fetch = async (input, init) => {
      telegramCalls.push({
        url: String(input),
        body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
      });
      return new Response('{"ok":true}', { status: 200 });
    };

    // 1. Valid HUMAN_DWELL_20S advances SENT -> WARM_VISITED and sends Telegram sniper alert
    const dwellRes = await handleIntentPingPost(
      new Request("https://siteready.agiscorecard.com/api/scorecard/intent-ping", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "User-Agent":
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
          "cf-ipcountry": "de",
          "cf-ipcity": "Munich",
        },
        body: JSON.stringify({
          domain: "rheinvolt-speicher.de",
          event_type: "HUMAN_DWELL_20S",
          webdriver: false,
          viewport_width: 1440,
          pointer_moves: 6,
          scroll_pct: 22,
          session_id: "ephemeral_client_tab_01",
        }),
      }),
      { env, fetchFn: mockTelegramFetch }
    );

    expect(dwellRes.status).toBe(200);
    expect(dwellRes.headers.get("set-cookie")).toBeNull();
    const dwellJson = (await dwellRes.json()) as Record<string, unknown>;
    expect(dwellJson.accepted).toBe(true);
    expect(dwellJson.leadStatus).toBe("WARM_VISITED");
    expect(dwellJson.sniperDeduplicated).toBe(false);
    expect(dwellJson.sniperAlertSent).toBe(true);

    // Verify 6h (21600s) KV deduplication TTL
    expect(kvPutSpy).toHaveBeenCalledWith(
      "gtm_sniper:rheinvolt-speicher.de:HUMAN_DWELL_20S",
      expect.any(String),
      { expirationTtl: SNIPER_DEDUP_TTL_SECONDS }
    );
    expect(SNIPER_DEDUP_TTL_SECONDS).toBe(21600);

    // Verify Telegram payload includes domain, sub_vertical, entity_region, geo, event_type, and audit link
    expect(telegramCalls).toHaveLength(1);
    const firstMsg = String(telegramCalls[0]!.body.text);
    expect(firstMsg).toContain("rheinvolt-speicher.de");
    expect(firstMsg).toContain("BALCONY_STORAGE");
    expect(firstMsg).toContain("DE_EU");
    expect(firstMsg).toContain("DE/Munich");
    expect(firstMsg).toContain("HUMAN_DWELL_20S");
    expect(firstMsg).toContain(
      "https://siteready.agiscorecard.com/scorecard/eu-audit/rheinvolt-speicher.de"
    );

    // Verify hashed session_hash in DB_EU (not raw token)
    const savedEvent = await env.DB_EU.prepare(
      "SELECT country_code, city, session_hash FROM gtm_intent_events WHERE domain = ?"
    )
      .bind("rheinvolt-speicher.de")
      .first<{ country_code: string; city: string; session_hash: string }>();
    expect(savedEvent?.country_code).toBe("DE");
    expect(savedEvent?.city).toBe("Munich");
    expect(savedEvent?.session_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(savedEvent?.session_hash).not.toContain("ephemeral_client_tab_01");

    // 2. Duplicate HUMAN_DWELL_20S within 6h is recorded in DB but deduplicated for Telegram
    const dupDwellRes = await handleIntentPingPost(
      new Request("https://siteready.agiscorecard.com/api/scorecard/intent-ping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: "rheinvolt-speicher.de",
          event_type: "HUMAN_DWELL_20S",
          webdriver: false,
          viewport_width: 1440,
          pointer_moves: 10,
          scroll_pct: 45,
        }),
      }),
      { env, fetchFn: mockTelegramFetch }
    );
    const dupJson = (await dupDwellRes.json()) as Record<string, unknown>;
    expect(dupJson.accepted).toBe(true);
    expect(dupJson.sniperDeduplicated).toBe(true);
    expect(dupJson.sniperAlertSent).toBe(false);
    expect(telegramCalls).toHaveLength(1);

    // 3. SAMPLE_CMYK_DOWNLOAD (with explicit_click=true on mobile) advances WARM_VISITED -> SAMPLE_DOWNLOADED and fires new sniper alert
    const downloadRes = await handleIntentPingPost(
      new Request("https://siteready.agiscorecard.com/api/scorecard/intent-ping", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "cf-ipcountry": "DE",
          "cf-ipcity": "Hamburg",
        },
        body: JSON.stringify({
          domain: "rheinvolt-speicher.de",
          event_type: "SAMPLE_CMYK_DOWNLOAD",
          webdriver: false,
          viewport_width: 390,
          pointer_moves: 0,
          scroll_pct: 5,
          explicit_click: true,
        }),
      }),
      { env, fetchFn: mockTelegramFetch }
    );
    const downloadJson = (await downloadRes.json()) as Record<string, unknown>;
    expect(downloadJson.accepted).toBe(true);
    expect(downloadJson.leadStatus).toBe("SAMPLE_DOWNLOADED");
    expect(telegramCalls).toHaveLength(2);
    expect(String(telegramCalls[1]!.body.text)).toContain("SAMPLE_CMYK_DOWNLOAD");

    // 4. Subsequent ESCAPE_HATCH_EXPAND must NEVER downgrade SAMPLE_DOWNLOADED back to WARM_VISITED
    const expandRes = await handleIntentPingPost(
      new Request("https://siteready.agiscorecard.com/api/scorecard/intent-ping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: "rheinvolt-speicher.de",
          event_type: "ESCAPE_HATCH_EXPAND",
          webdriver: false,
          viewport_width: 1280,
          pointer_moves: 4,
          scroll_pct: 20,
          explicit_click: true,
        }),
      }),
      { env, fetchFn: mockTelegramFetch }
    );
    const expandJson = (await expandRes.json()) as Record<string, unknown>;
    expect(expandJson.leadStatus).toBe("SAMPLE_DOWNLOADED");

    // 5. Payment attribution: SAMPLE_DOWNLOADED -> PAID_79 -> PAID_ANNUAL (never downgraded back to PAID_79 or SAMPLE_DOWNLOADED)
    const paid79 = await attributeGtmLeadPayment(env.DB_EU, {
      leadDomain: "https://rheinvolt-speicher.de/impressum",
      paidTier: "PAID_79",
    });
    expect(paid79.updated).toBe(true);
    expect(paid79.previousStatus).toBe("SAMPLE_DOWNLOADED");
    expect(paid79.currentStatus).toBe("PAID_79");

    // Subsequent SAMPLE_CMYK_DOWNLOAD ping must NEVER downgrade PAID_79
    await handleIntentPingPost(
      new Request("https://siteready.agiscorecard.com/api/scorecard/intent-ping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          domain: "rheinvolt-speicher.de",
          event_type: "SAMPLE_CMYK_DOWNLOAD",
          webdriver: false,
          viewport_width: 1280,
          pointer_moves: 6,
          scroll_pct: 25,
          explicit_click: true,
        }),
      }),
      { env, fetchFn: mockTelegramFetch }
    );
    const afterPaid79Row = await env.DB_EU.prepare(
      "SELECT outreach_status FROM gtm_leads WHERE domain = ?"
    )
      .bind("rheinvolt-speicher.de")
      .first<{ outreach_status: string }>();
    expect(afterPaid79Row?.outreach_status).toBe("PAID_79");

    // Upgrade to PAID_ANNUAL
    const paidAnnual = await attributeGtmLeadPayment(env.DB_EU, {
      leadDomain: "rheinvolt-speicher.de",
      paidTier: "PAID_ANNUAL",
    });
    expect(paidAnnual.updated).toBe(true);
    expect(paidAnnual.previousStatus).toBe("PAID_79");
    expect(paidAnnual.currentStatus).toBe("PAID_ANNUAL");

    // Attempted PAID_79 attribution on PAID_ANNUAL lead must NEVER downgrade
    const downgradeAttempt = await attributeGtmLeadPayment(env.DB_EU, {
      leadDomain: "rheinvolt-speicher.de",
      paidTier: "PAID_79",
    });
    expect(downgradeAttempt.updated).toBe(false);
    expect(downgradeAttempt.currentStatus).toBe("PAID_ANNUAL");
  });

  it("serves zero-gate watermarked CMYK K100 EPS, PDF, and ZIP specimens while rejecting enterprise domains with 403", async () => {
    // 1. Negative ICP enterprise domain rejected with HTTP 403
    const blockedRes = await getSampleCmyk(
      new Request(
        "https://siteready.agiscorecard.com/api/scorecard/sample-cmyk?domain=ecoflow.com&format=eps"
      )
    );
    expect(blockedRes.status).toBe(403);
    expect(blockedRes.headers.get("set-cookie")).toBeNull();

    // 2. EPS format contains pure CMYK K100 (0 0 0 1 setcmykcolor), zero RGB, and specimen watermark
    const epsRes = await getSampleCmyk(
      new Request(
        "https://siteready.agiscorecard.com/api/scorecard/sample-cmyk?domain=alpen-ebike-manufaktur.de&format=eps"
      )
    );
    expect(epsRes.status).toBe(200);
    expect(epsRes.headers.get("set-cookie")).toBeNull();
    expect(epsRes.headers.get("content-type")).toContain("application/postscript");
    const epsText = await epsRes.text();
    expect(epsText).toContain("%!PS-Adobe-3.0 EPSF-3.0");
    expect(epsText).toContain("0 0 0 1 setcmykcolor");
    expect(epsText).not.toContain("setrgbcolor");
    expect(epsText).toContain(SAMPLE_SPECIMEN_WATERMARK);
    expect(epsText).toContain(SAMPLE_SPECIMEN_WATERMARK_ASCII);
    expect(epsText).toContain("alpen-ebike-manufaktur.de");
    expect(epsText).toContain("DEMO01");

    // 3. PDF format loads via PDFDocument and embeds specimen watermark + DeviceCMYK K100 operators
    const pdfRes = await getSampleCmyk(
      new Request(
        "https://siteready.agiscorecard.com/api/scorecard/sample-cmyk?domain=alpen-ebike-manufaktur.de&format=pdf"
      )
    );
    expect(pdfRes.status).toBe(200);
    expect(pdfRes.headers.get("set-cookie")).toBeNull();
    expect(pdfRes.headers.get("content-type")).toBe("application/pdf");
    const pdfBytes = new Uint8Array(await pdfRes.arrayBuffer());
    const parsedPdf = await PDFDocument.load(pdfBytes);
    expect(parsedPdf.getPageCount()).toBe(1);
    expect(parsedPdf.getTitle()).toContain(SAMPLE_SPECIMEN_WATERMARK);

    const rawPdfLatin1 = new TextDecoder("latin1").decode(pdfBytes);
    const inflatedStreams: string[] = [];
    const streamRe = /stream\r?\n/g;
    let match: RegExpExecArray | null;
    while ((match = streamRe.exec(rawPdfLatin1)) !== null) {
      const start = match.index + match[0].length;
      const end = rawPdfLatin1.indexOf("endstream", start);
      let sliceEnd = end;
      if (rawPdfLatin1[sliceEnd - 1] === "\n") sliceEnd--;
      if (rawPdfLatin1[sliceEnd - 1] === "\r") sliceEnd--;
      try {
        inflatedStreams.push(
          zlib.inflateSync(pdfBytes.subarray(start, sliceEnd)).toString("latin1")
        );
      } catch {
        // Non-Flate stream
      }
    }
    const pdfContentStream = inflatedStreams.join("\n");
    expect(pdfContentStream).toContain("0 0 0 1 k");
    expect(pdfContentStream).not.toMatch(
      /\b\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+\d+(?:\.\d+)?\s+rg\b/i
    );

    const decodedPdfText = decodePdfEmbeddedText(pdfBytes);
    expect(decodedPdfText).toContain("SAMPLE PREFLIGHT SPECIMEN");
    expect(decodedPdfText).toContain("NOT FOR COMMERCIAL PACKAGING");
    expect(decodedPdfText).toContain("alpen-ebike-manufaktur.de");

    // 4. ZIP format bundles EPS, PDF, SVG, and HTML preflight specimen sheets
    const zipRes = await getSampleCmyk(
      new Request(
        "https://siteready.agiscorecard.com/api/scorecard/sample-cmyk?domain=alpen-ebike-manufaktur.de&format=zip"
      )
    );
    expect(zipRes.status).toBe(200);
    expect(zipRes.headers.get("content-type")).toBe("application/zip");
    const unzipped = unzipSync(new Uint8Array(await zipRes.arrayBuffer()));
    expect(Object.keys(unzipped).sort()).toEqual([
      "specimen-print-preflight-sheet.html",
      "specimen-print-preflight-sheet.pdf",
      "specimen-qr-cmyk-k100.eps",
      "specimen-qr-high-contrast.svg",
    ]);
    expect(strFromU8(unzipped["specimen-qr-cmyk-k100.eps"]!)).toContain(
      "0 0 0 1 setcmykcolor"
    );
  });

  it("enforces constant-time Bearer GTM_ADMIN_TOKEN auth, upserts lead snapshots, and computes 24h & cumulative cohort funnels + top 10 unpaid warm domains", async () => {
    // 1. 503 if GTM_ADMIN_TOKEN is missing on server
    const unconfiguredRes = await handleGtmTelemetryGet(
      new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
        headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}` },
      }),
      { ...env, GTM_ADMIN_TOKEN: "" }
    );
    expect(unconfiguredRes.status).toBe(503);

    // 2. 401 on missing or wrong Bearer token
    const missingAuthRes = await handleGtmTelemetryGet(
      new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry"),
      env
    );
    expect(missingAuthRes.status).toBe(401);

    const wrongTokenRes = await handleGtmTelemetryPost(
      new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
        method: "POST",
        headers: {
          Authorization: "Bearer wrong_token_value",
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ domain: "nord-balkonstrom.de" }),
      }),
      env
    );
    expect(wrongTokenRes.status).toBe(401);

    // 3. Rejects Negative ICP domain inside batch POST with HTTP 403
    const enterpriseBatchRes = await handleGtmTelemetryPost(
      new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${TEST_ADMIN_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          leads: [
            {
              domain: "nord-balkonstrom.de",
              brand_name: "Nord Balkonstrom",
              entity_region: "DE_EU",
              sub_vertical: "BALCONY_STORAGE",
              outreach_channel: "EMAIL_AND_LINKEDIN",
            },
            {
              domain: "sigenergy.com",
              brand_name: "Sigenergy",
              entity_region: "CN_HK",
              sub_vertical: "BALCONY_STORAGE",
              outreach_channel: "BLOCKED",
            },
          ],
        }),
      }),
      env
    );
    expect(enterpriseBatchRes.status).toBe(403);

    // 4. Upserts valid SMB leads + audit_snapshot_json & audit_live_verified
    const upsertRes = await handleGtmTelemetryPost(
      new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${TEST_ADMIN_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          leads: [
            {
              domain: "nord-balkonstrom.de",
              brand_name: "Nord Balkonstrom",
              legal_entity: "Nord Balkonstrom GmbH",
              entity_region: "DE_EU",
              sub_vertical: "BALCONY_STORAGE",
              contact_email: "gf@nord-balkonstrom.de",
              wcag_critical_count: 3,
              mx_valid: true,
              audit_live_verified: true,
              audit_snapshot_json: {
                domain: "nord-balkonstrom.de",
                cut1: { passedChecks: 3, totalChecks: 6 },
              },
              outreach_channel: "EMAIL_AND_LINKEDIN",
              outreach_status: "SENT",
            },
            {
              domain: "elbe-pedelec.de",
              brand_name: "Elbe Pedelec",
              entity_region: "DE_EU",
              sub_vertical: "EBIKE",
              audit_live_verified: true,
              audit_snapshot_json: JSON.stringify({ domain: "elbe-pedelec.de" }),
              outreach_channel: "LINKEDIN_ONLY",
              outreach_status: "PAID_79",
            },
            {
              domain: "shenzhen-microstorage-eu.com",
              brand_name: "SZ MicroStorage EU",
              entity_region: "CN_HK",
              sub_vertical: "BALCONY_STORAGE",
              outreach_channel: "EMAIL_AND_LINKEDIN",
              outreach_status: "SENT",
            },
          ],
        }),
      }),
      env
    );
    expect(upsertRes.status).toBe(200);
    const upsertJson = (await upsertRes.json()) as {
      ok: boolean;
      upsertedCount: number;
    };
    expect(upsertJson.ok).toBe(true);
    expect(upsertJson.upsertedCount).toBe(3);

    // Attempting to re-sync elbe-pedelec.de with outreach_status="SENT" must NOT downgrade PAID_79
    await handleGtmTelemetryPost(
      new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${TEST_ADMIN_TOKEN}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          domain: "elbe-pedelec.de",
          outreach_status: "SENT",
        }),
      }),
      env
    );
    const elbeRow = await env.DB_EU.prepare(
      "SELECT outreach_status, audit_snapshot_json, audit_live_verified FROM gtm_leads WHERE domain = ?"
    )
      .bind("elbe-pedelec.de")
      .first<{
        outreach_status: string;
        audit_snapshot_json: string;
        audit_live_verified: number;
      }>();
    expect(elbeRow?.outreach_status).toBe("PAID_79");
    expect(elbeRow?.audit_live_verified).toBe(1);
    expect(JSON.parse(elbeRow?.audit_snapshot_json ?? "{}")).toEqual({
      domain: "elbe-pedelec.de",
    });

    // Insert a historical (>48h old) lead & historical intent event to verify 24h vs cumulative separation
    const oldIso = new Date(Date.now() - 72 * 60 * 60 * 1000).toISOString();
    await env.DB_EU.prepare(
      `INSERT INTO gtm_leads (
        domain, brand_name, entity_region, sub_vertical, outreach_channel, outreach_status, created_at, updated_at
      ) VALUES ('legacy-powerpack.de', 'Legacy Powerpack', 'DE_EU', 'PORTABLE_POWER', 'LINKEDIN_ONLY', 'WARM_VISITED', ?, ?)`
    )
      .bind(oldIso, oldIso)
      .run();
    await env.DB_EU.prepare(
      `INSERT INTO gtm_intent_events (
        event_id, domain, event_type, country_code, city, created_at
      ) VALUES ('evt_old_72h', 'legacy-powerpack.de', 'HUMAN_DWELL_20S', 'DE', 'Berlin', ?)`
    )
      .bind(oldIso)
      .run();

    // Fire fresh (<24h) verified human intents on nord-balkonstrom.de & shenzhen-microstorage-eu.com
    const noopTelegram: typeof fetch = async () =>
      new Response('{"ok":true}', { status: 200 });

    for (const [domain, eventType] of [
      ["nord-balkonstrom.de", "HUMAN_DWELL_20S"],
      ["nord-balkonstrom.de", "SAMPLE_CMYK_DOWNLOAD"],
      ["nord-balkonstrom.de", "CHECKOUT_79_CLICK"],
      ["shenzhen-microstorage-eu.com", "PREVIEW_DPP_CLICK"],
    ] as const) {
      const r = await handleIntentPingPost(
        new Request("https://siteready.agiscorecard.com/api/scorecard/intent-ping", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            domain,
            event_type: eventType,
            webdriver: false,
            viewport_width: 1440,
            pointer_moves: 6,
            scroll_pct: 25,
            explicit_click: true,
          }),
        }),
        { env, fetchFn: noopTelegram }
      );
      expect(r.status).toBe(200);
    }

    // 5. Query GET /api/internal/gtm-telemetry and inspect 24h & cumulative cohorts + top unpaid warm domains
    const reportRes = await handleGtmTelemetryGet(
      new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
        headers: { Authorization: `Bearer ${TEST_ADMIN_TOKEN}` },
      }),
      env
    );
    expect(reportRes.status).toBe(200);
    expect(reportRes.headers.get("set-cookie")).toBeNull();

    const report = (await reportRes.json()) as {
      window_24h: Array<Record<string, unknown>>;
      cumulative: Array<Record<string, unknown>>;
      top_unpaid_warm_domains: Array<Record<string, unknown>>;
    };

    // Cumulative has PORTABLE_POWER/DE_EU (72h old), whereas window_24h excludes it
    const cumPortable = report.cumulative.find(
      (c) => c.sub_vertical === "PORTABLE_POWER" && c.entity_region === "DE_EU"
    );
    expect(cumPortable).toMatchObject({
      total_leads: 1,
      sent_leads: 1,
      human_dwell_20s: 1,
    });
    const win24Portable = report.window_24h.find(
      (c) => c.sub_vertical === "PORTABLE_POWER" && c.entity_region === "DE_EU"
    );
    expect(win24Portable).toBeUndefined();

    // BALCONY_STORAGE / DE_EU has 1 sent lead with dwell + sample download + checkout_79_click in both 24h and cumulative
    const win24BalconyDe = report.window_24h.find(
      (c) => c.sub_vertical === "BALCONY_STORAGE" && c.entity_region === "DE_EU"
    );
    expect(win24BalconyDe).toMatchObject({
      total_leads: 1,
      sent_leads: 1,
      human_dwell_20s: 1,
      sample_cmyk_download: 1,
      checkout_79_click: 1,
      paid_79: 0,
      paid_annual: 0,
    });

    // EBIKE / DE_EU shows paid_79: 1
    const cumEbikeDe = report.cumulative.find(
      (c) => c.sub_vertical === "EBIKE" && c.entity_region === "DE_EU"
    );
    expect(cumEbikeDe).toMatchObject({
      total_leads: 1,
      sent_leads: 1,
      paid_79: 1,
      paid_annual: 0,
    });

    // top_unpaid_warm_domains ranks nord-balkonstrom.de #1 (SAMPLE_DOWNLOADED + CHECKOUT_79_CLICK) and excludes PAID_79 elbe-pedelec.de
    expect(report.top_unpaid_warm_domains.length).toBe(3);
    expect(report.top_unpaid_warm_domains[0]?.domain).toBe("nord-balkonstrom.de");
    expect(report.top_unpaid_warm_domains[0]?.outreach_status).toBe(
      "SAMPLE_DOWNLOADED"
    );
    expect(
      report.top_unpaid_warm_domains.some((d) => d.domain === "elbe-pedelec.de")
    ).toBe(false);
  });

  it("attributes handleDppCreemWebhook checkout.completed via metadata.lead_domain and BYOC custom_hostname and falls back to DB_EU.gtm_leads.audit_snapshot_json", async () => {
    const noopFetch: typeof fetch = async () => new Response('{"ok":true}', { status: 200 });

    // 1. Upsert a warm SMB lead with synced CLI `audit_snapshot_json`
    const syncRes = await handleGtmTelemetryPost(
      new Request("https://siteready.agiscorecard.com/api/internal/gtm-telemetry", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${TEST_ADMIN_TOKEN}`,
        },
        body: JSON.stringify({
          domain: "rheinvolt-ebike.de",
          brand_name: "RheinVolt Mobility",
          entity_region: "CN_HK",
          sub_vertical: "EBIKE",
          flagship_sku: "RV-540WH",
          wcag_critical_count: 3,
          outreach_channel: "EMAIL_AND_LINKEDIN",
          outreach_status: "WARM_VISITED",
          audit_snapshot_json: {
            cut1_bfsg_eaa: {
              totalViolations: 3,
              views: {
                homepage: {
                  violations: [
                    {
                      id: "image-alt",
                      impact: "critical",
                      help: "Produktbilder benötigen Alternativtexte (BFSG § 3).",
                    },
                  ],
                },
                cookieModal: {
                  violations: [
                    {
                      id: "aria-dialog-name",
                      impact: "serious",
                      help: "Cookie-Dialog benötigt zugänglichen Namen.",
                    },
                  ],
                },
              },
            },
          },
        }),
      }),
      env
    );
    expect(syncRes.status).toBe(200);

    // 2. Verify `/scorecard/eu-audit/[domain]` fallback hydrates findings from DB_EU when live fetch fails
    const { diagnostic: offlineBase } = await buildThreeCutSmbDiagnostic("rheinvolt-ebike.de", {
      fetchFn: async () => {
        throw new Error("simulated_offline_origin");
      },
      lookupFn: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    expect(offlineBase).not.toBeNull();
    expect(offlineBase!.liveFetchSucceeded).toBe(false);

    const syncedRow = await env.DB_EU.prepare(
      "SELECT domain, brand_name, flagship_sku, sub_vertical, wcag_critical_count, audit_snapshot_json FROM gtm_leads WHERE domain = ?"
    )
      .bind("rheinvolt-ebike.de")
      .first<{
        domain: string;
        brand_name: string;
        flagship_sku: string;
        sub_vertical: string;
        wcag_critical_count: number;
        audit_snapshot_json: string;
      }>();

    const hydrated = applySyncedGtmAuditSnapshot(offlineBase!, syncedRow);
    expect(hydrated.syncedSnapshotApplied).toBe(true);
    expect(hydrated.modelSku).toBe("RV-540WH");
    expect(hydrated.lock79Href).toBe(
      "/eu-battery?domain=rheinvolt-ebike.de&sku=RV-540WH&lock_mode=pre_cny"
    );
    expect(hydrated.cut1.errorCount).toBe(3);
    expect(hydrated.cut1.storefrontFindings.length).toBe(2);

    // 3. Fire handleDppCreemWebhook for CREEM_SKU_LOCK_79 ($79) with `metadata.lead_domain`
    const lockKey = "SR_DPP_LOCK79_RHEINVOLT_TEST_KEY";
    const lockWebhook = await handleDppCreemWebhook(
      {
        id: "evt_gtm_lock79_001",
        eventType: "checkout.completed",
        object: {
          id: "ch_gtm_lock79_001",
          product: "prod_dpp_lock_79",
          license_keys: [{ key: lockKey }],
          metadata: {
            dpp_sku: "LOCK_79",
            lead_domain: "rheinvolt-ebike.de",
            lock_mode: "pre_cny",
            custom_hostname: "id.rheinvolt-ebike.de",
          },
        },
      },
      env,
      { fetchFn: noopFetch }
    );
    expect(lockWebhook.ok).toBe(true);

    const afterLock79 = await env.DB_EU.prepare(
      "SELECT outreach_status FROM gtm_leads WHERE domain = ?"
    )
      .bind("rheinvolt-ebike.de")
      .first<{ outreach_status: string }>();
    expect(afterLock79?.outreach_status).toBe("PAID_79");

    // 4. Fire handleDppCreemWebhook for CREEM_SKU_PRO_1499 ($1,499/yr) matched via BYOC `id.rheinvolt-ebike.de`
    const annualWebhook = await handleDppCreemWebhook(
      {
        id: "evt_gtm_pro1499_002",
        eventType: "checkout.completed",
        object: {
          id: "ch_gtm_pro1499_002",
          product: "prod_dpp_pro_1499",
          license_keys: [{ key: "SR_DPP_PRO1499_RHEINVOLT_KEY" }],
          metadata: {
            dpp_sku: "PRO_1499",
            custom_hostname: "id.rheinvolt-ebike.de",
          },
        },
      },
      env,
      { fetchFn: noopFetch }
    );
    expect(annualWebhook.ok).toBe(true);

    const afterAnnual = await env.DB_EU.prepare(
      "SELECT outreach_status FROM gtm_leads WHERE domain = ?"
    )
      .bind("rheinvolt-ebike.de")
      .first<{ outreach_status: string }>();
    expect(afterAnnual?.outreach_status).toBe("PAID_ANNUAL");

    // 5. Out-of-order LOCK_79 webhook must never downgrade PAID_ANNUAL
    await handleDppCreemWebhook(
      {
        id: "evt_gtm_lock79_late_003",
        eventType: "checkout.completed",
        object: {
          id: "ch_gtm_lock79_late_003",
          product: "prod_dpp_lock_79",
          metadata: {
            dpp_sku: "LOCK_79",
            lead_domain: "rheinvolt-ebike.de",
          },
        },
      },
      env,
      { fetchFn: noopFetch }
    );
    const stillAnnual = await env.DB_EU.prepare(
      "SELECT outreach_status FROM gtm_leads WHERE domain = ?"
    )
      .bind("rheinvolt-ebike.de")
      .first<{ outreach_status: string }>();
    expect(stillAnnual?.outreach_status).toBe("PAID_ANNUAL");
  });
});
