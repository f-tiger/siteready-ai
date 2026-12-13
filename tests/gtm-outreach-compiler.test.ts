import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it, vi } from "vitest";
import { POST as postDppCheckout } from "@/app/api/dpp/checkout/route";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

const WORKSPACE_ROOT = path.resolve(__dirname, "..");
const COMPILER_SCRIPT_PATH = path.join(
  WORKSPACE_ROOT,
  "tools",
  "gtm",
  "compile-outreach-pack.mjs"
);
const DIGEST_SCRIPT_PATH = path.join(
  WORKSPACE_ROOT,
  "tools",
  "gtm",
  "daily-funnel-digest.mjs"
);

interface GtmLeadInput {
  domain: string;
  brand_name?: string;
  legal_entity?: string;
  entity_region: "CN_HK" | "DE_EU" | "OTHER";
  sub_vertical: "EBIKE" | "BALCONY_STORAGE" | "PORTABLE_POWER";
  contact_email?: string | null;
  email_role?: string | null;
  linkedin_url?: string | null;
  flagship_sku?: string | null;
  wcag_critical_count?: number;
  mx_valid?: number;
  audit_live_verified?: number;
  outreach_channel: "EMAIL_AND_LINKEDIN" | "LINKEDIN_ONLY" | "BLOCKED";
  outreach_status?: string;
}

interface CompiledEmailDraft {
  domain: string;
  brand_name: string;
  entity_region: string;
  sub_vertical: string;
  channel: string;
  from: string;
  sender_domain: string;
  to: string;
  subject: string;
  body: string;
  char_count: number;
  link_count: number;
  audit_url: string;
  lock_mode: string;
}

interface CompiledLinkedinNote {
  domain: string;
  brand_name: string;
  entity_region: string;
  sub_vertical: string;
  channel: string;
  uwg_section_7_cold_email_blocked: boolean;
  linkedin_url: string | null;
  note: string;
  char_count: number;
  link_count: number;
  audit_url: string;
  lock_mode: string;
}

interface OutreachPackResult {
  ok: boolean;
  dryRun: boolean;
  mode: string;
  autoSendExecuted: boolean;
  senderDomain: string;
  senderWarning: string | null;
  prodBaseUrl: string;
  summary: {
    inputCount: number;
    compiledEmailCount: number;
    compiledLinkedinCount: number;
    rejectedEnterpriseCount: number;
    rejectedLive200Count: number;
    rejectedOtherCount: number;
    deEuColdEmailCount: number;
  };
  emailDrafts: CompiledEmailDraft[];
  linkedinNotes: CompiledLinkedinNote[];
  coldEmailsCsv: string;
  rejected: Array<{
    domain: string;
    reason: string;
    status?: number;
    matchedRule?: string;
    detail?: string;
  }>;
}

interface OutreachCompilerModule {
  extractUrlsFromText: (text: string) => string[];
  validateOutreachSenderDomain: (
    senderDomain: string | undefined,
    options?: { dryRun?: boolean }
  ) => { ok: boolean; senderDomain: string; warning: string | null };
  verifyLiveAuditScorecard: (
    domain: string,
    options?: {
      prodBaseUrl?: string;
      fetchFn?: typeof fetch;
      timeoutMs?: number;
    }
  ) => Promise<{
    ok: boolean;
    status: number;
    url: string;
    reason: string | null;
  }>;
  compileOutreachPack: (options: {
    leads?: GtmLeadInput[];
    inPath?: string;
    outPath?: string;
    csvOutPath?: string;
    senderDomain?: string;
    prodBaseUrl?: string;
    dryRun?: boolean;
    verifyRemote?: boolean;
    fetchFn?: typeof fetch;
  }) => Promise<OutreachPackResult>;
}

interface CohortEvaluation {
  sub_vertical: string;
  entity_region: string;
  flag: string;
  status: string;
  pauseAutoQueue: boolean;
  reason: string;
  metrics: {
    total_leads: number;
    sent_leads: number;
    human_dwell_20s: number;
    views: number;
    sample_cmyk_download: number;
    checkout_79_click: number;
    paid_79: number;
    paid_annual: number;
  };
  rates: {
    dwellRatePct: number;
    proofOrCheckoutRatePct: number;
    paidRatePct: number;
  };
}

interface DailyDigestResult {
  ok: boolean;
  slot: "morning-cro" | "evening-ic";
  dryRun: boolean;
  autoColdEmailSent: boolean;
  redLightCount: number;
  hasRedLight: boolean;
  cohortEvaluations: CohortEvaluation[];
  unpaidWarmLeads: Array<{
    domain: string;
    outreach_status: string;
    sub_vertical: string;
    entity_region: string;
  }>;
  top20OutreachQueue: Array<{
    domain: string;
    entity_region: string;
    channel: string;
    char_count: number;
  }>;
  digestText: string;
  telegram: { sent: boolean; status?: number; reason?: string };
}

interface DailyFunnelDigestModule {
  FLAG_HOOK_DELIVERABILITY_FAIL: string;
  FLAG_OFFER_TRUST_FRICTION: string;
  FLAG_GREEN_LEARNING: string;
  evaluateCohortStopLoss: (
    cohort: Record<string, unknown>,
    thresholds?: { stopLossSends?: number; stopLossViews?: number }
  ) => CohortEvaluation;
  runDailyFunnelDigest: (options: {
    slot: "morning-cro" | "evening-ic";
    dryRun?: boolean;
    prodBaseUrl?: string;
    gtmAdminToken?: string;
    senderDomain?: string;
    telemetryData?: Record<string, unknown>;
    candidateLeads?: GtmLeadInput[];
    scorecardFetchFn?: typeof fetch;
    telegramBotToken?: string;
    telegramChatId?: string;
    telegramFetchFn?: typeof fetch;
    sendTelegram?: boolean;
  }) => Promise<DailyDigestResult>;
}

async function loadCompilerModule(): Promise<OutreachCompilerModule> {
  return (await import(
    pathToFileURL(COMPILER_SCRIPT_PATH).href
  )) as unknown as OutreachCompilerModule;
}

async function loadDigestModule(): Promise<DailyFunnelDigestModule> {
  return (await import(
    pathToFileURL(DIGEST_SCRIPT_PATH).href
  )) as unknown as DailyFunnelDigestModule;
}

function makeValidScorecardHtml(domain: string, errors = 4): string {
  return [
    '<!DOCTYPE html><html lang="de"><body>',
    `<h1>${domain} — EU-Batteriepass (VO 2023/1542), BFSG & KI-Beschaffungs-Audit</h1>`,
    "<section><span>Cut 1 · Barrierefreiheitsstärkungsgesetz (BFSG) & EU EAA</span>",
    "<h2>WCAG 2.2 AA Storefront Check</h2>",
    `<p>${errors} Fehler · VO 2023/1542 Lückenanalyse</p></section>`,
    "</body></html>",
  ].join("");
}

describe("Track G3 — Plaintext Live-200 Outreach Compiler & Stop-Loss Governance", () => {
  it("hard-aborts when OUTREACH_SENDER_DOMAIN is agiscorecard.com or *.agiscorecard.com (even in --dry-run) while allowing mail.siteready-eu.com", async () => {
    const compiler = await loadCompilerModule();

    expect(() =>
      compiler.validateOutreachSenderDomain("agiscorecard.com", { dryRun: false })
    ).toThrow(/FORBIDDEN_SENDER_DOMAIN/i);

    expect(() =>
      compiler.validateOutreachSenderDomain("agiscorecard.com", { dryRun: true })
    ).toThrow(/FORBIDDEN_SENDER_DOMAIN/i);

    expect(() =>
      compiler.validateOutreachSenderDomain("mail.agiscorecard.com", { dryRun: true })
    ).toThrow(/FORBIDDEN_SENDER_DOMAIN/i);

    expect(() =>
      compiler.validateOutreachSenderDomain("peer@outreach.agiscorecard.com", {
        dryRun: true,
      })
    ).toThrow(/FORBIDDEN_SENDER_DOMAIN/i);

    // Unset sender domain outside --dry-run must reject
    expect(() =>
      compiler.validateOutreachSenderDomain("", { dryRun: false })
    ).toThrow(/OUTREACH_SENDER_DOMAIN is required/i);

    // Unset sender domain inside --dry-run falls back safely with warning
    const unsetDry = compiler.validateOutreachSenderDomain("", { dryRun: true });
    expect(unsetDry.ok).toBe(true);
    expect(unsetDry.senderDomain).toBe("dryrun-unset.invalid");
    expect(unsetDry.warning).toMatch(/dryrun-unset\.invalid/);

    // Isolated sender domain passes
    const valid = compiler.validateOutreachSenderDomain("mail.siteready-eu.com", {
      dryRun: false,
    });
    expect(valid.ok).toBe(true);
    expect(valid.senderDomain).toBe("mail.siteready-eu.com");

    // Verify CLI non-zero exit code when OUTREACH_SENDER_DOMAIN=agiscorecard.com
    const blockedCli = spawnSync(
      process.execPath,
      [COMPILER_SCRIPT_PATH, "--dry-run"],
      {
        cwd: WORKSPACE_ROOT,
        env: { ...process.env, OUTREACH_SENDER_DOMAIN: "agiscorecard.com" },
        encoding: "utf8",
      }
    );
    expect(blockedCli.status).not.toBe(0);
    expect(blockedCli.stderr).toMatch(/FORBIDDEN_SENDER_DOMAIN/);

    // Verify CLI zero exit code when OUTREACH_SENDER_DOMAIN=mail.siteready-eu.com
    const tmpOut = path.join(os.tmpdir(), `siteready-g3-test-${Date.now()}.json`);
    try {
      const allowedCli = spawnSync(
        process.execPath,
        [COMPILER_SCRIPT_PATH, "--dry-run", "--out", tmpOut],
        {
          cwd: WORKSPACE_ROOT,
          env: { ...process.env, OUTREACH_SENDER_DOMAIN: "mail.siteready-eu.com" },
          encoding: "utf8",
        }
      );
      expect(allowedCli.status).toBe(0);
    } finally {
      if (fs.existsSync(tmpOut)) fs.unlinkSync(tmpOut);
    }
  });

  it("enforces Negative ICP hard block so ecoflow.com, ankersolix.com, and sigenergy.com are never probed or compiled", async () => {
    const compiler = await loadCompilerModule();
    const fetchSpy = vi.fn<typeof fetch>(async (input) => {
      const url = String(input);
      return new Response(makeValidScorecardHtml(url, 3), { status: 200 });
    });

    const pack = await compiler.compileOutreachPack({
      senderDomain: "mail.siteready-eu.com",
      prodBaseUrl: "https://siteready.agiscorecard.com",
      fetchFn: fetchSpy,
      leads: [
        {
          domain: "ecoflow.com",
          brand_name: "EcoFlow",
          entity_region: "CN_HK",
          sub_vertical: "PORTABLE_POWER",
          contact_email: "b2b@ecoflow.com",
          outreach_channel: "EMAIL_AND_LINKEDIN",
        },
        {
          domain: "de.ecoflow.com",
          brand_name: "EcoFlow DE",
          entity_region: "DE_EU",
          sub_vertical: "PORTABLE_POWER",
          outreach_channel: "LINKEDIN_ONLY",
        },
        {
          domain: "ankersolix.com",
          brand_name: "Anker SOLIX",
          entity_region: "CN_HK",
          sub_vertical: "BALCONY_STORAGE",
          contact_email: "partner@ankersolix.com",
          outreach_channel: "EMAIL_AND_LINKEDIN",
        },
        {
          domain: "sigenergy.com",
          brand_name: "思格新能源",
          entity_region: "CN_HK",
          sub_vertical: "BALCONY_STORAGE",
          contact_email: "sales@sigenergy.com",
          outreach_channel: "EMAIL_AND_LINKEDIN",
        },
        {
          domain: "rheinvolt-ebike.de",
          brand_name: "RheinVolt",
          entity_region: "CN_HK",
          sub_vertical: "EBIKE",
          contact_email: "b2b@rheinvolt-ebike.de",
          flagship_sku: "RV-540",
          outreach_channel: "EMAIL_AND_LINKEDIN",
        },
      ],
    });

    // Only the qualified SMB lead should have triggered a live-200 fetch!
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(String(fetchSpy.mock.calls[0]?.[0])).toContain("rheinvolt-ebike.de");

    expect(pack.summary.rejectedEnterpriseCount).toBe(4);
    expect(pack.emailDrafts.map((d) => d.domain)).toEqual(["rheinvolt-ebike.de"]);
    expect(pack.coldEmailsCsv).not.toMatch(/ecoflow|anker|sigenergy/i);
    expect(
      pack.linkedinNotes.some((n) =>
        /ecoflow|anker|sigenergy/i.test(`${n.domain} ${n.note}`)
      )
    ).toBe(false);
  });

  it("enforces the Live-200 Gate: rejects HTTP 404, empty shells, and Enterprise Out-of-Scope pages while emitting verified 200 leads", async () => {
    const compiler = await loadCompilerModule();

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("missing-404-ebike.de")) {
        return new Response("Not Found", { status: 404 });
      }
      if (url.includes("empty-shell-solar.de")) {
        return new Response("<html><body><h1>Welcome</h1><p>Loading...</p></body></html>", {
          status: 200,
        });
      }
      if (url.includes("outofscope-brand.de")) {
        return new Response(
          "<html><body><h1>Enterprise Out-of-Scope — Negative ICP</h1></body></html>",
          { status: 200 }
        );
      }
      return new Response(makeValidScorecardHtml("verified-smb-ebike.de", 4), {
        status: 200,
      });
    };

    const pack = await compiler.compileOutreachPack({
      senderDomain: "mail.siteready-eu.com",
      prodBaseUrl: "https://siteready.agiscorecard.com",
      fetchFn: mockFetch,
      leads: [
        {
          domain: "missing-404-ebike.de",
          entity_region: "CN_HK",
          sub_vertical: "EBIKE",
          contact_email: "b2b@missing-404-ebike.de",
          outreach_channel: "EMAIL_AND_LINKEDIN",
        },
        {
          domain: "empty-shell-solar.de",
          entity_region: "CN_HK",
          sub_vertical: "BALCONY_STORAGE",
          contact_email: "b2b@empty-shell-solar.de",
          outreach_channel: "EMAIL_AND_LINKEDIN",
        },
        {
          domain: "outofscope-brand.de",
          entity_region: "DE_EU",
          sub_vertical: "PORTABLE_POWER",
          outreach_channel: "LINKEDIN_ONLY",
        },
        {
          domain: "verified-smb-ebike.de",
          entity_region: "CN_HK",
          sub_vertical: "EBIKE",
          contact_email: "b2b@verified-smb-ebike.de",
          flagship_sku: "VS-720",
          outreach_channel: "EMAIL_AND_LINKEDIN",
        },
      ],
    });

    expect(pack.summary.rejectedLive200Count).toBe(3);
    expect(pack.emailDrafts).toHaveLength(1);
    expect(pack.emailDrafts[0]?.domain).toBe("verified-smb-ebike.de");

    const reasonsByDomain = Object.fromEntries(
      pack.rejected.map((r) => [r.domain, r.reason])
    );
    expect(reasonsByDomain["missing-404-ebike.de"]).toBe("live_audit_not_200");
    expect(reasonsByDomain["empty-shell-solar.de"]).toBe(
      "live_audit_missing_violation_markers"
    );
    expect(reasonsByDomain["outofscope-brand.de"]).toBe(
      "live_audit_enterprise_out_of_scope"
    );
  });

  it("enforces CN_HK plaintext invariants: zero HTML, single HTTPS link with domain/sku/lock_mode=pre_cny, and strict body.length < 180", async () => {
    const compiler = await loadCompilerModule();

    const pack = await compiler.compileOutreachPack({
      senderDomain: "mail.siteready-eu.com",
      prodBaseUrl: "https://siteready.agiscorecard.com",
      fetchFn: async (input) =>
        new Response(makeValidScorecardHtml(String(input), 5), { status: 200 }),
      leads: [
        {
          domain: "rheinvolt-ebike.de",
          brand_name: "RheinVolt",
          entity_region: "CN_HK",
          sub_vertical: "EBIKE",
          contact_email: "b2b@rheinvolt-ebike.de",
          flagship_sku: "RV-540WH",
          outreach_channel: "EMAIL_AND_LINKEDIN",
        },
        {
          domain: "rhein-pedelec-manufaktur.de",
          brand_name: "Rhein Pedelec Manufaktur",
          entity_region: "CN_HK",
          sub_vertical: "EBIKE",
          contact_email: "product@rhein-pedelec-manufaktur.de",
          flagship_sku: "RheinVolt Cargo Pro 720Wh Battery Pack 2026",
          outreach_channel: "EMAIL_AND_LINKEDIN",
        },
      ],
    });

    expect(pack.autoSendExecuted).toBe(false);
    expect(pack.emailDrafts).toHaveLength(2);

    for (const draft of pack.emailDrafts) {
      // 1. Strict plain text (no HTML tags, no tracking pixels, no Markdown links)
      expect(draft.body).not.toMatch(/<html|<body|<a\s|<img|<div|<\/[a-z]+>/i);
      expect(draft.body).not.toMatch(/\[[^\]]+\]\(https?:\/\//i);

      // 2. Strict < 180 net characters excluding UTM query (both UTF-16 code units and Unicode code points)
      const netBody = draft.body.replace(/&utm_(?:source|medium|campaign|content)=[^&\s]+/g, "");
      expect(netBody.length).toBeLessThan(180);
      expect(Array.from(netBody).length).toBeLessThan(180);
      expect(draft.char_count).toBe(draft.body.length);

      // 3. Exactly 1 HTTPS URL containing domain=, sku=, lock_mode=pre_cny, and standardized GA4 UTMs
      const urls = compiler.extractUrlsFromText(draft.body);
      expect(urls).toHaveLength(1);
      const parsedUrl = new URL(urls[0]!);
      expect(parsedUrl.pathname).toBe(`/scorecard/eu-audit/${draft.domain}`);
      expect(parsedUrl.searchParams.get("domain")).toBe(draft.domain);
      expect(parsedUrl.searchParams.get("sku")).toBeTruthy();
      expect(parsedUrl.searchParams.get("lock_mode")).toBe("pre_cny");
      expect(parsedUrl.searchParams.get("utm_source")).toBe("siteready_outreach");
      expect(parsedUrl.searchParams.get("utm_medium")).toBe("email");
      expect(parsedUrl.searchParams.get("utm_campaign")).toBe("eu_v4_battery_70");
      expect(parsedUrl.searchParams.get("utm_content")).toBe("cny_print");

      // 4. Core pre-CNY & $79 CMYK / .zip anchors present
      expect(draft.body).toMatch(/2\/6|Feb6/);
      expect(draft.body).toMatch(/2\/18|Feb18/);
      expect(draft.body).toContain("$79");
      expect(draft.body).toContain("CMYK");
      expect(draft.body).toContain(".zip");
    }
  });

  it("enforces DE_EU statutory UWG § 7 routing: emits < 300-char LinkedIn note ONLY and 0 cold email rows even if contact_email is present", async () => {
    const compiler = await loadCompilerModule();

    const pack = await compiler.compileOutreachPack({
      senderDomain: "mail.siteready-eu.com",
      prodBaseUrl: "https://siteready.agiscorecard.com",
      fetchFn: async (input) =>
        new Response(makeValidScorecardHtml(String(input), 4), { status: 200 }),
      leads: [
        {
          domain: "bavaria-pedelec.de",
          brand_name: "Bavaria Pedelec GmbH",
          legal_entity: "Bavaria Pedelec Manufaktur GmbH",
          entity_region: "DE_EU",
          sub_vertical: "EBIKE",
          contact_email: "geschaeftsfuehrung@bavaria-pedelec.de",
          linkedin_url: "https://www.linkedin.com/company/bavaria-pedelec",
          flagship_sku: "BP-630",
          wcag_critical_count: 4,
          outreach_channel: "LINKEDIN_ONLY",
        },
        {
          domain: "alpen-balkonsolar.de",
          brand_name: "Alpen Balkonsolar UG",
          entity_region: "DE_EU",
          sub_vertical: "BALCONY_STORAGE",
          contact_email: "info@alpen-balkonsolar.de",
          flagship_sku: "ABS-2048",
          wcag_critical_count: 3,
          outreach_channel: "EMAIL_AND_LINKEDIN", // Even if mislabeled upstream, DE_EU MUST force LINKEDIN_ONLY!
        },
      ],
    });

    expect(pack.emailDrafts).toHaveLength(0);
    expect(pack.summary.compiledEmailCount).toBe(0);
    expect(pack.summary.deEuColdEmailCount).toBe(0);

    // Cold email CSV must contain header line ONLY (zero data rows!)
    const csvLines = pack.coldEmailsCsv.trim().split("\n");
    expect(csvLines).toHaveLength(1);
    expect(pack.coldEmailsCsv).not.toContain("bavaria-pedelec.de");
    expect(pack.coldEmailsCsv).not.toContain("alpen-balkonsolar.de");

    // LinkedIn notes emitted and < 300 characters
    expect(pack.linkedinNotes).toHaveLength(2);
    for (const note of pack.linkedinNotes) {
      expect(note.uwg_section_7_cold_email_blocked).toBe(true);
      expect(note.note.length).toBeLessThan(300);
      expect(Array.from(note.note).length).toBeLessThan(300);
      expect(compiler.extractUrlsFromText(note.note)).toHaveLength(1);
      expect(note.note).toContain("lock_mode=pre_cny");
    }
  });

  it("evaluates 07:00 morning-cro and 22:00 evening-ic stop-loss governance flags accurately", async () => {
    const digest = await loadDigestModule();

    // Direct unit checks on evaluateCohortStopLoss
    const hookFail = digest.evaluateCohortStopLoss({
      sub_vertical: "EBIKE",
      sent_leads: 40,
      human_dwell_20s: 0,
      sample_cmyk_download: 0,
      checkout_79_click: 0,
    });
    expect(hookFail.flag).toBe("[RED-LIGHT: HOOK/DELIVERABILITY FAIL]");
    expect(hookFail.pauseAutoQueue).toBe(true);

    const offerFriction = digest.evaluateCohortStopLoss({
      sub_vertical: "BALCONY_STORAGE",
      sent_leads: 55,
      human_dwell_20s: 25,
      sample_cmyk_download: 0,
      checkout_79_click: 0,
    });
    expect(offerFriction.flag).toBe("[RED-LIGHT: OFFER/TRUST FRICTION]");
    expect(offerFriction.pauseAutoQueue).toBe(true);

    const healthyCohort = digest.evaluateCohortStopLoss({
      sub_vertical: "PORTABLE_POWER",
      sent_leads: 30,
      human_dwell_20s: 10,
      sample_cmyk_download: 3,
      checkout_79_click: 1,
      paid_79: 1,
    });
    expect(healthyCohort.flag).toBe("[GREEN/LEARNING]");
    expect(healthyCohort.pauseAutoQueue).toBe(false);

    // Full 22:00 evening-ic digest run across all 3 sub-verticals
    const eveningReport = await digest.runDailyFunnelDigest({
      slot: "evening-ic",
      dryRun: true,
      telemetryData: {
        cumulative: [
          {
            sub_vertical: "EBIKE",
            entity_region: "CN_HK",
            sent_leads: 40,
            human_dwell_20s: 0,
            sample_cmyk_download: 0,
            checkout_79_click: 0,
          },
          {
            sub_vertical: "BALCONY_STORAGE",
            entity_region: "CN_HK",
            sent_leads: 48,
            human_dwell_20s: 25,
            sample_cmyk_download: 0,
            checkout_79_click: 0,
          },
          {
            sub_vertical: "PORTABLE_POWER",
            entity_region: "DE_EU",
            sent_leads: 15,
            human_dwell_20s: 6,
            sample_cmyk_download: 2,
            checkout_79_click: 1,
            paid_79: 1,
          },
        ],
        top_unpaid_warm_domains: [
          {
            domain: "rheinvolt-ebike.de",
            entity_region: "CN_HK",
            sub_vertical: "EBIKE",
            outreach_status: "SAMPLE_DOWNLOADED",
            intent_event_count: 3,
          },
          {
            domain: "paid-already.de",
            entity_region: "CN_HK",
            sub_vertical: "EBIKE",
            outreach_status: "PAID_79",
            intent_event_count: 5,
          },
          {
            domain: "ecoflow.com",
            entity_region: "CN_HK",
            sub_vertical: "PORTABLE_POWER",
            outreach_status: "WARM_VISITED",
            intent_event_count: 9,
          },
        ],
      },
    });

    expect(eveningReport.autoColdEmailSent).toBe(false);
    expect(eveningReport.redLightCount).toBe(2);
    expect(eveningReport.cohortEvaluations).toHaveLength(3);

    const byVertical = Object.fromEntries(
      eveningReport.cohortEvaluations.map((c) => [c.sub_vertical, c.flag])
    );
    expect(byVertical.EBIKE).toBe("[RED-LIGHT: HOOK/DELIVERABILITY FAIL]");
    expect(byVertical.BALCONY_STORAGE).toBe("[RED-LIGHT: OFFER/TRUST FRICTION]");
    expect(byVertical.PORTABLE_POWER).toBe("[GREEN/LEARNING]");

    // Paid and enterprise-denylisted domains excluded from unpaid warm list
    expect(eveningReport.unpaidWarmLeads.map((l) => l.domain)).toEqual([
      "rheinvolt-ebike.de",
    ]);

    // Full 07:00 morning-cro digest run with top-20 cap and mock founder Telegram dispatch
    const twentyFiveLeads: GtmLeadInput[] = Array.from({ length: 25 }, (_, idx) => ({
      domain: `smb-solar-${idx + 1}.de`,
      brand_name: `SMB Solar ${idx + 1}`,
      entity_region: idx % 2 === 0 ? "CN_HK" : "DE_EU",
      sub_vertical: "BALCONY_STORAGE",
      contact_email: `b2b@smb-solar-${idx + 1}.de`,
      flagship_sku: `SS-${idx + 1}`,
      outreach_channel: idx % 2 === 0 ? "EMAIL_AND_LINKEDIN" : "LINKEDIN_ONLY",
    }));

    const telegramSpy = vi.fn<typeof fetch>(async () =>
      new Response(JSON.stringify({ ok: true }), { status: 200 })
    );

    const morningReport = await digest.runDailyFunnelDigest({
      slot: "morning-cro",
      dryRun: true,
      senderDomain: "mail.siteready-eu.com",
      candidateLeads: twentyFiveLeads,
      scorecardFetchFn: async (input) =>
        new Response(makeValidScorecardHtml(String(input), 3), { status: 200 }),
      sendTelegram: true,
      telegramBotToken: "123456:TEST_BOT_TOKEN",
      telegramChatId: "-100987654",
      telegramFetchFn: telegramSpy,
    });

    expect(morningReport.autoColdEmailSent).toBe(false);
    expect(morningReport.top20OutreachQueue).toHaveLength(20);
    expect(morningReport.telegram.sent).toBe(true);
    expect(telegramSpy).toHaveBeenCalledTimes(1);
    expect(String(telegramSpy.mock.calls[0]?.[0])).toContain(
      "https://api.telegram.org/bot123456%3ATEST_BOT_TOKEN/sendMessage"
    );
  });

  it("permits GTIN-optional $79 checkout when lock_mode='pre_cny' with domain+sku, reserves LOCKED_PRE_SHIPMENT slot, and blocks enterprise domains", async () => {
    const env = installSqlBackedDppTestEnv({
      APP_URL: "https://siteready.agiscorecard.com",
      CREEM_TEST_MODE: "true",
      CREEM_MOCK_MODE: "true",
      NODE_ENV: "test",
    });

    try {
      const checkoutRes = await postDppCheckout(
        new Request("https://siteready.agiscorecard.com/api/dpp/checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            domain: "rheinvolt-ebike.de",
            sku: "RV-540WH",
            lock_mode: "pre_cny",
          }),
        })
      );
      expect(checkoutRes.status).toBe(200);

      const body = (await checkoutRes.json()) as {
        checkoutId: string;
        checkoutUrl: string;
        sku: string;
        priceUsd: number;
        metadata: Record<string, string>;
        reservedSlot: {
          slotKey: string;
          domain: string;
          modelSku: string;
          status: string;
          lockMode: string;
        };
      };

      expect(body.sku).toBe("LOCK_79");
      expect(body.priceUsd).toBe(79);
      expect(body.metadata.lead_domain).toBe("rheinvolt-ebike.de");
      expect(body.metadata.lock_mode).toBe("pre_cny");
      expect(body.metadata.model_sku).toBe("RV-540WH");
      expect(body.metadata.reserved_slot_status).toBe("LOCKED_PRE_SHIPMENT");
      expect(body.metadata.gtin14).toBeUndefined();
      expect(body.reservedSlot).toMatchObject({
        slotKey: "pre_cny_slot:rheinvolt-ebike.de:RV-540WH",
        domain: "rheinvolt-ebike.de",
        modelSku: "RV-540WH",
        status: "LOCKED_PRE_SHIPMENT",
        lockMode: "pre_cny",
      });

      const storedSlot = await env.KV_LICENSES.get(
        "pre_cny_slot:rheinvolt-ebike.de:RV-540WH"
      );
      expect(storedSlot).not.toBeNull();
      expect(JSON.parse(storedSlot!)).toMatchObject({
        domain: "rheinvolt-ebike.de",
        modelSku: "RV-540WH",
        status: "LOCKED_PRE_SHIPMENT",
        custom_hostname: "id.rheinvolt-ebike.de",
      });

      // Negative ICP enterprise domain must be rejected with HTTP 403
      const blockedRes = await postDppCheckout(
        new Request("https://siteready.agiscorecard.com/api/dpp/checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            domain: "de.ecoflow.com",
            sku: "DELTA-2",
            lock_mode: "pre_cny",
          }),
        })
      );
      expect(blockedRes.status).toBe(403);
      const blockedJson = (await blockedRes.json()) as { code?: string };
      expect(blockedJson.code).toBe("ENTERPRISE_OUT_OF_SCOPE");
    } finally {
      clearDppTestEnv();
    }
  });
});
