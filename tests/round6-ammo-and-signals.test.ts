import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { SqliteD1Adapter } from "./helpers/dpp-sql-env";

const WORKSPACE_ROOT = path.resolve(__dirname, "..");

interface OverlayBloatSignal {
  detected: boolean;
  vendors: string[];
  estimated_annual_waste_usd: string | null;
  script_matches: string[];
}

interface AiShoppingBotSignal {
  robots_txt_checked: boolean;
  blocked_bots: string[];
  allows_all_ai_shopping_bots: boolean;
  has_product_jsonld: boolean;
  has_offers_jsonld: boolean;
  has_gtin_jsonld: boolean;
  status: "READY" | "PARTIAL_GAP" | "BOT_BLOCKED";
}

interface HarvesterRound6Module {
  detectOverlayBloat: (html: string | string[]) => OverlayBloatSignal;
  evaluateAiShoppingBotStatus: (input: {
    robotsTxt?: string | null;
    html?: string | string[] | null;
    robotsTxtChecked?: boolean;
  }) => AiShoppingBotSignal;
  harvestSingleSmbDomain: (
    candidateDomain: string,
    options?: Record<string, unknown>
  ) => Promise<{
    skipped: boolean;
    reason?: string;
    lead?: {
      domain: string;
      brand_name: string;
      legal_entity: string | null;
      entity_region: "CN_HK" | "DE_EU" | "OTHER";
      sub_vertical: "EBIKE" | "BALCONY_STORAGE" | "PORTABLE_POWER";
      contact_email: string | null;
      email_role: string | null;
      linkedin_url: string | null;
      flagship_sku: string | null;
      wcag_critical_count: number;
      mx_valid: 0 | 1;
      audit_snapshot_json: string | null;
      audit_live_verified: 0 | 1;
      outreach_channel: "EMAIL_AND_LINKEDIN" | "LINKEDIN_ONLY" | "BLOCKED";
      outreach_status: string;
    };
    auditSnapshot?: {
      overlay_bloat_detected: OverlayBloatSignal;
      ai_shopping_bot_status: AiShoppingBotSignal;
      [key: string]: unknown;
    };
    diagnostics?: {
      inspectedPaths: string[];
      cnHkSignals: string[];
      deEuSignals: string[];
      euRepDetected: boolean;
      discardedEuRepEmails: string[];
      discardedRoleEmails: string[];
      overlay_bloat_detected: OverlayBloatSignal;
      ai_shopping_bot_status: AiShoppingBotSignal;
    };
  }>;
}

interface DiscoverDeSeedsRound6Module {
  DEFAULT_LIVE_SEEDS_CSV_PATH: string;
  DEFAULT_DISCOVERY_LIMIT: number;
  MAX_DISCOVERY_LIMIT: number;
  discoverDeSmbSeeds: (options?: Record<string, unknown>) => Promise<{
    ok: boolean;
    limit: number;
    domains: string[];
    seeds: Array<{ domain: string; score: number; platform: string | null }>;
    rejected: Array<{ domain: string; reason: string; matchedRule?: string | null }>;
    summary: {
      totalEvaluated: number;
      qualifiedCount: number;
      rejectedCount: number;
      enterpriseBlockedCount: number;
    };
  }>;
}

interface QualifySmbModule {
  ENTERPRISE_DENYLIST: {
    blocked_domains: string[];
    blocked_brand_tokens: string[];
  };
  checkEnterpriseDenylistSync: (rawTarget: string) => {
    blocked: boolean;
    hostname: string;
    matchedRule: string | null;
    reason: string | null;
  };
  qualifySmbTarget: (
    rawTarget: string,
    options?: Record<string, unknown>
  ) => Promise<{
    qualified: boolean;
    skipped: boolean;
    domain: string;
    reason: string;
  }>;
}

interface EuEnergyRunnerModule {
  parseTargetsCsv: (csvContent: string) => Array<{
    domain: string;
    segment: string | null;
    country: string | null;
  }>;
}

interface CommunityIntentThread {
  thread_id: string;
  source: "REDDIT_RSS" | "SERP_FORUM";
  subreddit_or_site: string;
  title: string;
  url: string;
  intent_category: "EU_BATTERY_DPP" | "BFSG_OVERLAY" | "AI_SHOPPING_GEO";
  intent_score: number;
  draft_reply_hint: string;
  surfaced_in_digest: number;
  discovered_at: string;
}

interface ScanCommunityIntentModule {
  DEFAULT_REDDIT_RSS_FEEDS: ReadonlyArray<{
    source: string;
    subreddit_or_site: string;
    url: string;
  }>;
  MIN_PERSIST_INTENT_SCORE: number;
  isNegativeIcpCommunityThread: (thread: Record<string, unknown>) => {
    blocked: boolean;
    matchedRule: string | null;
  };
  scoreCommunityThreadIntent: (thread: Record<string, unknown>) => {
    intent_category: "EU_BATTERY_DPP" | "BFSG_OVERLAY" | "AI_SHOPPING_GEO";
    intent_score: number;
    draft_reply_hint: string;
  };
  scanCommunityIntent: (options?: Record<string, unknown>) => Promise<{
    ok: boolean;
    dryRun: boolean;
    minScore: number;
    summary: {
      totalEvaluated: number;
      qualifiedCount: number;
      belowThresholdCount: number;
      blockedNegativeIcpCount: number;
      persistedDbCount: number;
      byCategory: {
        EU_BATTERY_DPP: number;
        BFSG_OVERLAY: number;
        AI_SHOPPING_GEO: number;
      };
    };
    threads: CommunityIntentThread[];
    blockedNegativeIcp: Array<{
      thread_id: string;
      title: string;
      url: string;
      matchedRule: string | null;
    }>;
    sync: {
      attempted: boolean;
      synced: boolean;
      status: number | null;
      skippedReason: string | null;
    };
  }>;
}

async function loadHarvester(): Promise<HarvesterRound6Module> {
  return (await import(
    pathToFileURL(path.join(WORKSPACE_ROOT, "tools/gtm/harvest-smb-contacts.mjs")).href
  )) as HarvesterRound6Module;
}

async function loadDiscoverSeeds(): Promise<DiscoverDeSeedsRound6Module> {
  return (await import(
    pathToFileURL(path.join(WORKSPACE_ROOT, "tools/gtm/discover-de-seeds.mjs")).href
  )) as DiscoverDeSeedsRound6Module;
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

async function loadCommunityScanner(): Promise<ScanCommunityIntentModule> {
  return (await import(
    pathToFileURL(path.join(WORKSPACE_ROOT, "tools/gtm/scan-community-intent.mjs")).href
  )) as ScanCommunityIntentModule;
}

describe("Round-6 Track R1 — CN_HK Policy Ammo Harvester, Overlay/GEO Pre-Computed Signals, >=135 Live Seeds & Community Intent Radar", () => {
  let tmpDir: string;

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "siteready-round6-r1-"));
  });

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("extracts CN_HK legal entity & genuine brand B2B/support email from /policies/terms-of-service & /policies/privacy-policy when /impressum only lists EU-Reps (Prolinx / Apex CE / AVASK)", async () => {
    const { harvestSingleSmbDomain } = await loadHarvester();

    // Case 1: /impressum ONLY lists Prolinx EU-Rep + datenschutz@; genuine Shenzhen Co., Ltd. & b2b@ live in /policies/terms-of-service & /policies/privacy-policy
    const prolinxPages: Record<string, string> = {
      "/": `<!doctype html>
        <html lang="de">
          <head>
            <title>VoltRide DE — 48V 750Wh Fat-Tire Trekking E-Bike</title>
            <link rel="stylesheet" href="https://cdn.shopify.com/s/files/1/0555/1212/t/1/assets/base.css" />
          </head>
          <body><h1>VoltRide 48V 750Wh E-Bike Pedelec</h1></body>
        </html>`,
      "/impressum": `<!doctype html>
        <html lang="de">
          <body>
            <h1>Impressum</h1>
            <p>EU-Bevollmächtigter (EC REP): Prolinx GmbH, Brehmstr. 56, 40239 Düsseldorf, Deutschland</p>
            <p>E-Mail: <a href="mailto:info@prolinx.eu">info@prolinx.eu</a></p>
            <p>Datenschutz: <a href="mailto:datenschutz@voltride-ebike.de">datenschutz@voltride-ebike.de</a></p>
          </body>
        </html>`,
      "/policies/terms-of-service": `<!doctype html>
        <html lang="en">
          <body>
            <h1>Terms of Service</h1>
            <p>This website is operated by Shenzhen VoltRide Intelligent Mobility Co., Ltd., Longhua District, Shenzhen, Guangdong, P.R. China.</p>
            <p>Dealer &amp; B2B inquiries: <a href="mailto:b2b@voltride-ebike.de">b2b@voltride-ebike.de</a></p>
          </body>
        </html>`,
      "/policies/privacy-policy": `<!doctype html>
        <html lang="de">
          <body>
            <h1>Datenschutzerklärung</h1>
            <p>Privacy Officer: privacy@voltride-ebike.de | Zahlungsdienstleister PayPal (crc@paypal.com), Käuferschutz service@trustedshops.de, Aufsichtsbehörde poststelle@bfdi.bund.de</p>
            <p>Kundenservice: support@voltride-ebike.de</p>
          </body>
        </html>`,
    };

    const resProlinx = await harvestSingleSmbDomain("voltride-ebike.de", {
      dryRun: true,
      skippedLogPath: false,
      offlineMockMx: { "voltride-ebike.de": true },
      fetchFn: (async (input: RequestInfo | URL) => {
        const url = new URL(typeof input === "string" ? input : input.toString());
        const html = prolinxPages[url.pathname];
        if (!html) return new Response("Not Found", { status: 404 });
        return new Response(html, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }) as typeof fetch,
    });

    expect(resProlinx.skipped).toBe(false);
    expect(resProlinx.lead?.entity_region).toBe("CN_HK");
    expect(resProlinx.lead?.outreach_channel).toBe("EMAIL_AND_LINKEDIN");
    expect(resProlinx.lead?.contact_email).toBe("b2b@voltride-ebike.de");
    expect(resProlinx.lead?.email_role).toBe("b2b");
    expect(resProlinx.lead?.legal_entity).toContain(
      "Shenzhen VoltRide Intelligent Mobility Co., Ltd."
    );
    expect(resProlinx.diagnostics?.euRepDetected).toBe(true);
    expect(resProlinx.diagnostics?.discardedEuRepEmails).toContain("info@prolinx.eu");
    expect(resProlinx.diagnostics?.discardedRoleEmails).toEqual(
      expect.arrayContaining(["datenschutz@voltride-ebike.de", "privacy@voltride-ebike.de"])
    );

    // Case 2: /impressum ONLY lists Apex CE & AVASK; genuine Hong Kong Limited & support@ live on /policies/privacy-policy & /pages/about-us
    const apexAvaskPages: Record<string, string> = {
      "/": `<!doctype html>
        <html lang="de">
          <head>
            <title>KowloonSolar DE — 5.12 kWh LiFePO4 Balkonkraftwerk Speicher</title>
            <link rel="stylesheet" href="https://cdn.shopify.com/s/files/1/0777/3333/t/1/assets/base.css" />
          </head>
          <body><h1>5.12 kWh LiFePO4 Balkonkraftwerk Speicher</h1></body>
        </html>`,
      "/impressum": `<!doctype html>
        <html lang="de">
          <body>
            <h1>Legal Notice</h1>
            <p>EU Authorized Representative: Apex CE Specialists GmbH (info@apex-ce.com) &amp; AVASK Compliance (eu@avaskgroup.com)</p>
            <p>Returns: returns@kowloonsolar.de | Legal: legal@kowloonsolar.de</p>
          </body>
        </html>`,
      "/policies/privacy-policy": `<!doctype html>
        <html lang="en">
          <body>
            <h1>Privacy Policy</h1>
            <p>Controller: Hong Kong KowloonSolar Energy Technology Limited, Kowloon, Hong Kong (+852 3910 2288).</p>
            <p>GDPR requests: gdpr@kowloonsolar.de | Product &amp; partner support: partner@kowloonsolar.de</p>
          </body>
        </html>`,
      "/pages/about-us": `<!doctype html>
        <html lang="en">
          <body>
            <h1>About Us</h1>
            <p>Factory R&amp;D in Dongguan &amp; Huizhou, Guangdong. Follow us on <a href="https://www.linkedin.com/company/kowloonsolar">LinkedIn</a>.</p>
          </body>
        </html>`,
    };

    const resApexAvask = await harvestSingleSmbDomain("kowloonsolar.de", {
      dryRun: true,
      skippedLogPath: false,
      offlineMockMx: { "kowloonsolar.de": true },
      fetchFn: (async (input: RequestInfo | URL) => {
        const url = new URL(typeof input === "string" ? input : input.toString());
        const html = apexAvaskPages[url.pathname];
        if (!html) return new Response("Not Found", { status: 404 });
        return new Response(html, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }) as typeof fetch,
    });

    expect(resApexAvask.skipped).toBe(false);
    expect(resApexAvask.lead?.entity_region).toBe("CN_HK");
    expect(resApexAvask.lead?.outreach_channel).toBe("EMAIL_AND_LINKEDIN");
    expect(resApexAvask.lead?.contact_email).toBe("partner@kowloonsolar.de");
    expect(resApexAvask.lead?.email_role).toBe("partner");
    expect(resApexAvask.lead?.legal_entity).toContain(
      "Hong Kong KowloonSolar Energy Technology Limited"
    );
    expect(resApexAvask.lead?.linkedin_url).toBe(
      "https://www.linkedin.com/company/kowloonsolar"
    );
    expect(resApexAvask.diagnostics?.discardedEuRepEmails).toEqual(
      expect.arrayContaining(["info@apex-ce.com", "eu@avaskgroup.com"])
    );
  });

  it("keeps domestic German GmbH strictly classified as DE_EU (LINKEDIN_ONLY, contact_email = null) across all probed /policies/* & /pages/about-us routes", async () => {
    const { harvestSingleSmbDomain } = await loadHarvester();

    const deGmbhPages: Record<string, string> = {
      "/": `<!doctype html>
        <html lang="de">
          <head>
            <title>Schwarzwald Speichertechnik — 2.56 kWh LiFePO4 Balkonspeicher</title>
            <link rel="stylesheet" href="https://cdn.shopify.com/s/files/1/0321/9999/t/1/assets/base.css" />
          </head>
          <body><h1>2.56 kWh LiFePO4 Balkonkraftwerk Speicher aus Freiburg</h1></body>
        </html>`,
      "/policies/legal-notice": `<!doctype html>
        <html lang="de">
          <body>
            <h1>Impressum</h1>
            <p>Angaben gemäß § 5 DDG: Schwarzwald Speichertechnik GmbH</p>
            <p>Bertoldstraße 42, 79098 Freiburg im Breisgau, Deutschland</p>
            <p>Amtsgericht Freiburg HRB 729104 | USt-IdNr.: DE329817410</p>
            <p>Vertrieb: b2b@schwarzwald-speicher.de</p>
          </body>
        </html>`,
      "/policies/terms-of-service": `<!doctype html>
        <html lang="de">
          <body>
            <h1>Allgemeine Geschäftsbedingungen (AGB)</h1>
            <p>Vertragspartner ist die Schwarzwald Speichertechnik GmbH, Freiburg.</p>
          </body>
        </html>`,
      "/policies/privacy-policy": `<!doctype html>
        <html lang="de">
          <body>
            <h1>Datenschutzerklärung</h1>
            <p>Datenschutz: datenschutz@schwarzwald-speicher.de. Zahlungsabwicklung über PayPal (Europe) S.à r.l. et Cie, S.C.A.</p>
          </body>
        </html>`,
      "/pages/about-us": `<!doctype html>
        <html lang="de">
          <body>
            <h1>Über uns</h1>
            <p>Entwicklung &amp; Endmontage im Breisgau. <a href="https://www.linkedin.com/company/schwarzwald-speichertechnik">LinkedIn</a></p>
          </body>
        </html>`,
    };

    const outcome = await harvestSingleSmbDomain("schwarzwald-speicher.de", {
      dryRun: true,
      skippedLogPath: false,
      fetchFn: (async (input: RequestInfo | URL) => {
        const url = new URL(typeof input === "string" ? input : input.toString());
        const html = deGmbhPages[url.pathname];
        if (!html) return new Response("Not Found", { status: 404 });
        return new Response(html, {
          status: 200,
          headers: { "content-type": "text/html; charset=utf-8" },
        });
      }) as typeof fetch,
    });

    expect(outcome.skipped).toBe(false);
    expect(outcome.lead?.entity_region).toBe("DE_EU");
    expect(outcome.lead?.outreach_channel).toBe("LINKEDIN_ONLY");
    expect(outcome.lead?.contact_email).toBeNull();
    expect(outcome.lead?.email_role).toBeNull();
    expect(outcome.lead?.mx_valid).toBe(0);
    expect(outcome.lead?.legal_entity).toBe("Schwarzwald Speichertechnik GmbH");
    expect(outcome.lead?.linkedin_url).toBe(
      "https://www.linkedin.com/company/schwarzwald-speichertechnik"
    );
  });

  it("pre-computes overlay_bloat_detected (accessiBe, UserWay, EqualWeb, Nagish) and ai_shopping_bot_status (/robots.txt + Product/offers/gtin JSON-LD) into audit_snapshot_json", async () => {
    const {
      detectOverlayBloat,
      evaluateAiShoppingBotStatus,
      harvestSingleSmbDomain,
    } = await loadHarvester();

    // 1. Unit test `detectOverlayBloat` across all 4 vendors & clean HTML
    const cleanOverlay = detectOverlayBloat(
      `<!doctype html><html><body><p>Native WCAG 2.2 AA accessible storefront without third-party widgets.</p></body></html>`
    );
    expect(cleanOverlay).toEqual({
      detected: false,
      vendors: [],
      estimated_annual_waste_usd: null,
      script_matches: [],
    });

    const multiOverlay = detectOverlayBloat(`
      <!doctype html>
      <html>
        <head>
          <script src="https://acsbapp.com/apps/app/dist/js/app.js" async></script>
          <script src="https://cdn.userway.org/widget.js" data-account="xyz"></script>
          <script src="https://cdn.equalweb.com/core/4.4.0/accessibility.js"></script>
          <script src="https://widget.nagish.com/loader.js"></script>
        </head>
        <body></body>
      </html>
    `);
    expect(multiOverlay.detected).toBe(true);
    expect(multiOverlay.vendors).toEqual(["accessiBe", "UserWay", "EqualWeb", "Nagish"]);
    expect(multiOverlay.estimated_annual_waste_usd).toBe("~$490-$1,490/yr");
    expect(multiOverlay.script_matches.length).toBeGreaterThanOrEqual(4);

    // 2. Unit test `evaluateAiShoppingBotStatus` across BOT_BLOCKED, specific Allow override, READY, and PARTIAL_GAP
    const fullProductJsonLdHtml = `
      <!doctype html>
      <html>
        <head>
          <script type="application/ld+json">
            {
              "@context": "https://schema.org",
              "@type": "Product",
              "name": "VoltPack 2560 LiFePO4",
              "gtin13": "4260987654321",
              "offers": {
                "@type": "Offer",
                "price": "799.00",
                "priceCurrency": "EUR",
                "availability": "https://schema.org/InStock"
              }
            }
          </script>
        </head>
        <body></body>
      </html>
    `;

    const blockedAll = evaluateAiShoppingBotStatus({
      robotsTxt: "User-agent: *\nDisallow: /\n",
      html: fullProductJsonLdHtml,
    });
    expect(blockedAll.status).toBe("BOT_BLOCKED");
    expect(blockedAll.allows_all_ai_shopping_bots).toBe(false);
    expect(blockedAll.blocked_bots).toEqual([
      "OAI-SearchBot",
      "PerplexityBot",
      "ClaudeBot",
      "GPTBot",
    ]);

    const selectiveOverride = evaluateAiShoppingBotStatus({
      robotsTxt: [
        "User-agent: *",
        "Disallow: /admin",
        "Disallow: /cart",
        "",
        "User-agent: OAI-SearchBot",
        "Allow: /",
        "",
        "User-agent: PerplexityBot",
        "User-agent: ClaudeBot",
        "Disallow: /",
        "",
        "User-agent: GPTBot",
        "Disallow: /",
      ].join("\n"),
      html: fullProductJsonLdHtml,
    });
    expect(selectiveOverride.status).toBe("BOT_BLOCKED");
    expect(selectiveOverride.blocked_bots).toEqual(["PerplexityBot", "ClaudeBot", "GPTBot"]);
    expect(selectiveOverride.has_product_jsonld).toBe(true);
    expect(selectiveOverride.has_offers_jsonld).toBe(true);
    expect(selectiveOverride.has_gtin_jsonld).toBe(true);

    const readyStatus = evaluateAiShoppingBotStatus({
      robotsTxt: "User-agent: *\nDisallow: /admin\nAllow: /\n",
      html: fullProductJsonLdHtml,
    });
    expect(readyStatus).toEqual({
      robots_txt_checked: true,
      blocked_bots: [],
      allows_all_ai_shopping_bots: true,
      has_product_jsonld: true,
      has_offers_jsonld: true,
      has_gtin_jsonld: true,
      status: "READY",
    });

    const partialGapStatus = evaluateAiShoppingBotStatus({
      robotsTxt: "",
      robotsTxtChecked: true,
      html: `<script type="application/ld+json">{"@type":"Product","name":"No GTIN Battery"}</script>`,
    });
    expect(partialGapStatus.status).toBe("PARTIAL_GAP");
    expect(partialGapStatus.allows_all_ai_shopping_bots).toBe(true);
    expect(partialGapStatus.has_product_jsonld).toBe(true);
    expect(partialGapStatus.has_offers_jsonld).toBe(false);
    expect(partialGapStatus.has_gtin_jsonld).toBe(false);

    // 3. Integration test in `harvestSingleSmbDomain`: verifies both `auditSnapshot` object & serialized `lead.audit_snapshot_json`
    const outcome = await harvestSingleSmbDomain("ningbo-ebike.de", {
      dryRun: true,
      runAudit: true,
      skippedLogPath: false,
      offlineMockMx: { "ningbo-ebike.de": true },
      fetchFn: (async (input: RequestInfo | URL) => {
        const url = new URL(typeof input === "string" ? input : input.toString());
        if (url.pathname === "/robots.txt") {
          return new Response(
            "User-agent: *\nDisallow: /checkout\n\nUser-agent: OAI-SearchBot\nDisallow: /\n",
            { status: 200, headers: { "content-type": "text/plain; charset=utf-8" } }
          );
        }
        if (url.pathname === "/") {
          return new Response(
            `<!doctype html>
            <html lang="de">
              <head>
                <title>Ningbo E-Bike DE — 48V 680Wh Commuter Pedelec</title>
                <link rel="stylesheet" href="https://cdn.shopify.com/s/files/1/0222/4444/t/1/assets/base.css" />
                <script src="https://cdn.userway.org/widget.js"></script>
                <script src="https://acsbapp.com/apps/app/dist/js/app.js"></script>
                <script type="application/ld+json">
                  {
                    "@context": "https://schema.org",
                    "@type": "Product",
                    "name": "Ningbo CityPro 680Wh",
                    "sku": "NB-680",
                    "gtin14": "04260123456789",
                    "offers": { "@type": "Offer", "price": "1299.00", "priceCurrency": "EUR" }
                  }
                </script>
              </head>
              <body><h1>Ningbo CityPro 48V 680Wh E-Bike</h1><img src="/bike.jpg" /></body>
            </html>`,
            { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
          );
        }
        if (url.pathname === "/policies/terms-of-service") {
          return new Response(
            `<html><body><p>Operated by Ningbo GreenWheel E-Bike Co., Ltd., Zhejiang, P.R. China. B2B: b2b@ningbo-ebike.de</p></body></html>`,
            { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
          );
        }
        return new Response("Not Found", { status: 404 });
      }) as typeof fetch,
    });

    expect(outcome.skipped).toBe(false);
    expect(outcome.lead?.entity_region).toBe("CN_HK");
    expect(outcome.lead?.contact_email).toBe("b2b@ningbo-ebike.de");
    expect(outcome.auditSnapshot?.overlay_bloat_detected.detected).toBe(true);
    expect(outcome.auditSnapshot?.overlay_bloat_detected.vendors).toEqual(
      expect.arrayContaining(["accessiBe", "UserWay"])
    );
    expect(outcome.auditSnapshot?.ai_shopping_bot_status.status).toBe("BOT_BLOCKED");
    expect(outcome.auditSnapshot?.ai_shopping_bot_status.blocked_bots).toEqual(["OAI-SearchBot"]);

    const parsedJson = JSON.parse(outcome.lead?.audit_snapshot_json ?? "{}");
    expect(parsedJson.overlay_bloat_detected).toEqual(
      outcome.auditSnapshot?.overlay_bloat_detected
    );
    expect(parsedJson.ai_shopping_bot_status).toEqual(
      outcome.auditSnapshot?.ai_shopping_bot_status
    );
    expect(parsedJson.cut1_bfsg_eaa).toBeDefined();
  });

  it("validates de-smb-live-seeds.csv has >= 120 unique qualified SMB seeds, 0 Negative ICP giants, and discover-de-seeds.mjs supports --limit up to 250", async () => {
    const {
      DEFAULT_LIVE_SEEDS_CSV_PATH,
      MAX_DISCOVERY_LIMIT,
      discoverDeSmbSeeds,
    } = await loadDiscoverSeeds();
    const { ENTERPRISE_DENYLIST, checkEnterpriseDenylistSync } = await loadQualifySmb();
    const { parseTargetsCsv } = await loadEuEnergyRunner();

    expect(MAX_DISCOVERY_LIMIT).toBe(250);
    expect(fs.existsSync(DEFAULT_LIVE_SEEDS_CSV_PATH)).toBe(true);

    const rawCsv = fs.readFileSync(DEFAULT_LIVE_SEEDS_CSV_PATH, "utf8");
    const rows = parseTargetsCsv(rawCsv);
    const uniqueDomains = new Set<string>();

    const forbiddenGiants = [
      ...ENTERPRISE_DENYLIST.blocked_domains,
      "ecoflow.com",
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
    ];
    const forbiddenSet = new Set(forbiddenGiants.map((d) => d.toLowerCase()));

    for (const row of rows) {
      const domain = row.domain.trim().toLowerCase();
      expect(forbiddenSet.has(domain)).toBe(false);
      const denyCheck = checkEnterpriseDenylistSync(domain);
      expect(
        denyCheck.blocked,
        `Seed domain "${domain}" matched Negative ICP rule: ${denyCheck.matchedRule}`
      ).toBe(false);
      uniqueDomains.add(denyCheck.hostname);
    }

    expect(rows.length).toBeGreaterThanOrEqual(135);
    expect(uniqueDomains.size).toBeGreaterThanOrEqual(135);

    // Verify all 3 battery verticals + >= 50 cross-border CN_HK storefronts are curated in CSV
    const cnHkAnnotatedCount = rawCsv
      .split(/\r?\n/)
      .slice(1)
      .filter((line) => /\bCN_HK\b/i.test(line)).length;
    expect(cnHkAnnotatedCount).toBeGreaterThanOrEqual(50);

    // Run `discoverDeSmbSeeds` over `de-smb-live-seeds.csv` with `--limit 150` and deterministic SMB storefront HTML preflight
    const discoveryRes = await discoverDeSmbSeeds({
      csvPath: DEFAULT_LIVE_SEEDS_CSV_PATH,
      limit: 150,
      dryRun: false,
      skippedLogPath: false,
      fetchFn: (async (input: RequestInfo | URL) => {
        const url = new URL(typeof input === "string" ? input : input.toString());
        return new Response(
          `<!doctype html><html lang="de"><head><title>${url.hostname} — 48V LiFePO4 Speicher &amp; E-Bike Akku</title><link rel="stylesheet" href="https://cdn.shopify.com/s/files/1/0101/0202/t/1/assets/base.css" /></head><body><h1>2.56 kWh LiFePO4 Balkonkraftwerk Speicher</h1></body></html>`,
          { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
        );
      }) as typeof fetch,
    });

    expect(discoveryRes.ok).toBe(true);
    expect(discoveryRes.limit).toBe(150);
    expect(discoveryRes.summary.qualifiedCount).toBeGreaterThanOrEqual(120);
    expect(discoveryRes.summary.enterpriseBlockedCount).toBe(0);

    // Verify `--limit` clamps cleanly at 250
    const clampedRes = await discoverDeSmbSeeds({
      limit: 999,
      dryRun: true,
    });
    expect(clampedRes.limit).toBe(250);
  });

  it("scores public Reddit RSS & SERP forum intent threads, unconditionally filters Negative ICP giants, persists to gtm_community_radar SQLite, and supports remote telemetry sync", async () => {
    const {
      DEFAULT_REDDIT_RSS_FEEDS,
      isNegativeIcpCommunityThread,
      scanCommunityIntent,
    } = await loadCommunityScanner();

    expect(DEFAULT_REDDIT_RSS_FEEDS.map((f) => f.url)).toEqual([
      "https://www.reddit.com/r/Balkonkraftwerk/new.rss",
      "https://www.reddit.com/r/ebikes/new.rss",
      "https://www.reddit.com/r/shopify/new.rss",
      "https://www.reddit.com/r/ecommerce/new.rss",
    ]);

    for (const giantMention of [
      "EcoFlow Stream Ultra 2kWh review",
      "Anker Solix Solarbank 2 Pro Balkonkraftwerk",
      "Sigenergy SigenStor vs 思格 home battery",
      "Jackery Explorer 2000 Plus vs Bluetti AC200L",
      "Zendure SolarFlow Hyper 2000",
      "Tesla Powerwall 3 vs BYD Battery-Box & Huawei LUNA2000",
    ]) {
      expect(isNegativeIcpCommunityThread({ title: giantMention }).blocked).toBe(true);
    }

    const db = new SqliteD1Adapter();
    const syncSpy = vi.fn(
      async () =>
        new Response(JSON.stringify({ ok: true, upserted: 3 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        })
    );

    const customFeeds = [
      {
        source: "REDDIT_RSS",
        subreddit_or_site: "r/Balkonkraftwerk",
        xml: `<?xml version="1.0" encoding="UTF-8"?>
          <feed xmlns="http://www.w3.org/2005/Atom">
            <entry>
              <id>t3_dpp_gs1_99</id>
              <title>EU Battery Regulation 2023/1542 Batteriepass QR-Code &amp; GS1 Digital Link für eigene 5kWh Speicher?</title>
              <link href="https://www.reddit.com/r/Balkonkraftwerk/comments/dpp_gs1_99/batteriepass_qr/" />
              <content type="html">Wie druckt ihr den VO (EU) 2023/1542 Batteriepass QR-Code auf Kartons?</content>
            </entry>
            <entry>
              <id>t3_giant_ecoflow_1</id>
              <title>Hat EcoFlow oder Anker Solix schon den EU-Batteriepass 2023/1542 QR-Code?</title>
              <link href="https://www.reddit.com/r/Balkonkraftwerk/comments/giant_ecoflow_1/ecoflow_anker/" />
              <content type="html">Frage zu EcoFlow, Bluetti, Zendure und Sigenergy 思格.</content>
            </entry>
          </feed>`,
      },
      {
        source: "REDDIT_RSS",
        subreddit_or_site: "r/shopify",
        xml: `<?xml version="1.0" encoding="UTF-8"?>
          <rss version="2.0">
            <channel>
              <item>
                <guid>bfsg_overlay_77</guid>
                <title>BFSG 2026 Barrierefreiheit: Replace UserWay / accessiBe / EqualWeb overlay on German Shopify theme?</title>
                <link>https://www.reddit.com/r/shopify/comments/bfsg_overlay_77/replace_userway_accessibe/</link>
                <description>Need native WCAG 2.2 AA alternative without 300KB overlay widget bloat.</description>
              </item>
              <item>
                <guid>low_score_unrelated</guid>
                <title>Best cardboard box tape dispenser for warehouse?</title>
                <link>https://www.reddit.com/r/shopify/comments/low_score_unrelated/tape_dispenser/</link>
                <description>Looking for packing tape tips.</description>
              </item>
            </channel>
          </rss>`,
      },
      {
        source: "SERP_FORUM",
        subreddit_or_site: "community.shopify.com",
        items: [
          {
            thread_id: "serp_geo_llms_88",
            title: "ChatGPT Shopping & PerplexityBot: OAI-SearchBot robots.txt + GTIN JSON-LD + llms.txt setup?",
            url: "https://community.shopify.com/c/technical-q-a/chatgpt-shopping-oai-searchbot-llms-txt/td-p/888111",
            body: "How do we expose Schema.org Product offers and gtin13 for AI shopping crawlers?",
          },
          {
            thread_id: "serp_giant_jackery_2",
            title: "Jackery & Huawei LUNA2000 dealer program",
            url: "https://community.shopify.com/c/general/jackery-huawei/td-p/888222",
            body: "Promoting Jackery and BYD batteries.",
          },
        ],
      },
    ];

    const report = await scanCommunityIntent({
      dryRun: false,
      sync: true,
      baseUrl: "https://siteready.agiscorecard.com",
      gtmAdminToken: "test_round6_admin_token",
      syncFetchFn: syncSpy as unknown as typeof fetch,
      db,
      rawFeeds: customFeeds,
      nowIso: "2026-12-11T12:00:00.000Z",
    });

    expect(report.ok).toBe(true);
    expect(report.summary.blockedNegativeIcpCount).toBe(2);
    expect(report.summary.qualifiedCount).toBe(3);
    expect(report.summary.belowThresholdCount).toBe(1);
    expect(report.summary.persistedDbCount).toBe(3);
    expect(report.summary.byCategory).toEqual({
      EU_BATTERY_DPP: 1,
      BFSG_OVERLAY: 1,
      AI_SHOPPING_GEO: 1,
    });

    for (const t of report.threads) {
      expect(t.intent_score).toBeGreaterThanOrEqual(40);
      expect(t.intent_score).toBeLessThanOrEqual(100);
      expect(Number.isInteger(t.intent_score)).toBe(true);
      expect(t.draft_reply_hint.length).toBeGreaterThan(40);
      expect(t.draft_reply_hint.toLowerCase()).not.toContain("ecoflow");
      expect(t.draft_reply_hint.toLowerCase()).not.toContain("anker");
    }

    // Verify SQLite `gtm_community_radar` rows & CHECK constraints
    const storedRows = db.sqlite
      .prepare(
        "SELECT thread_id, source, subreddit_or_site, intent_category, intent_score, surfaced_in_digest FROM gtm_community_radar ORDER BY thread_id ASC"
      )
      .all() as Array<{
      thread_id: string;
      source: string;
      subreddit_or_site: string;
      intent_category: string;
      intent_score: number;
      surfaced_in_digest: number;
    }>;

    expect(storedRows.length).toBe(3);
    expect(storedRows.map((r) => r.intent_category).sort()).toEqual([
      "AI_SHOPPING_GEO",
      "BFSG_OVERLAY",
      "EU_BATTERY_DPP",
    ]);

    // Mark one row as `surfaced_in_digest = 1` and re-run to ensure idempotent upsert preserves `surfaced_in_digest = 1`
    db.sqlite
      .prepare("UPDATE gtm_community_radar SET surfaced_in_digest = 1 WHERE thread_id = ?")
      .run(storedRows[0].thread_id);

    await scanCommunityIntent({
      dryRun: true,
      db,
      rawFeeds: customFeeds,
    });

    const preservedRow = db.sqlite
      .prepare("SELECT surfaced_in_digest FROM gtm_community_radar WHERE thread_id = ?")
      .get(storedRows[0].thread_id) as { surfaced_in_digest: number };
    expect(preservedRow.surfaced_in_digest).toBe(1);

    // Verify remote `POST /api/internal/gtm-telemetry` sync payload
    expect(report.sync.synced).toBe(true);
    expect(syncSpy).toHaveBeenCalledTimes(1);
    const [calledUrl, calledInit] = syncSpy.mock.calls[0] as unknown as [string, RequestInit];
    expect(calledUrl).toBe("https://siteready.agiscorecard.com/api/internal/gtm-telemetry");
    expect((calledInit.headers as Record<string, string>).Authorization).toBe(
      "Bearer test_round6_admin_token"
    );
    const syncPayload = JSON.parse(String(calledInit.body));
    expect(syncPayload.action).toBe("upsert_community_radar");
    expect(syncPayload.threads.length).toBe(3);
  });
});
