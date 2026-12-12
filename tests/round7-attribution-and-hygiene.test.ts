import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  attributeGeoReferralConversion,
  classifyGeoReferralSource,
  isKnownBotOrCrawlerUserAgent,
  recordHumanGeoReferralHit,
  shouldBlockGa4AndHumanDwellForRequest,
  summarize7dSeoGeoAttribution,
} from "@/lib/seo/ai-referrer-tracker";
import {
  EU_BATTERIEPASS_HUB_HEADING,
  EuBatteriepassGeprueftHub,
  type EuBatteriepassBrandInput,
  sortBrandsByObjectiveEurPerKwh,
  verifyObjectiveEurPerKwhNeutrality,
} from "../bridges/agi-site-seo/eu-batteriepass-geprueft";
import { runRound7SeoWafCron } from "../tools/seo/run-round7-seo-waf-cron.mjs";
import { SqliteD1Adapter } from "./helpers/dpp-sql-env";

const SITEREADY_ROOT = path.resolve(__dirname, "..");
const BRIDGE_SEO_ROOT = path.join(SITEREADY_ROOT, "bridges/agi-site-seo");
const SIBLING_AGI_SITE_ROOT = path.resolve(SITEREADY_ROOT, "../agi-site");
const HAS_MOUNTED_AGI_SITE = fs.existsSync(
  path.join(SIBLING_AGI_SITE_ROOT, "ecoback_shorts/geo_citation_footer.py")
);
const AGI_SITE_ROOT = HAS_MOUNTED_AGI_SITE ? SIBLING_AGI_SITE_ROOT : BRIDGE_SEO_ROOT;

const HUB_PRIMARY_PATH = HAS_MOUNTED_AGI_SITE
  ? path.join(SIBLING_AGI_SITE_ROOT, "sites/getecoback/components/eu-batteriepass-geprueft.tsx")
  : path.join(BRIDGE_SEO_ROOT, "eu-batteriepass-geprueft.tsx");
const HUB_MIRROR_PATH = HAS_MOUNTED_AGI_SITE
  ? path.join(SIBLING_AGI_SITE_ROOT, "getecoback/eu-batteriepass-geprueft.tsx")
  : path.join(BRIDGE_SEO_ROOT, "eu-batteriepass-geprueft.tsx");
const GEO_FOOTER_PY_PATH = path.join(
  AGI_SITE_ROOT,
  "ecoback_shorts/geo_citation_footer.py"
);
const CRON_SCRIPT_PATH = path.join(
  SITEREADY_ROOT,
  "tools/seo/run-round7-seo-waf-cron.mjs"
);
const CRON_WORKFLOW_PATH = path.join(
  SITEREADY_ROOT,
  ".github/workflows/round7-seo-geo-waf-cron.yml"
);

function computeGs1Mod10(prefix13: string): string {
  let sum = 0;
  for (let i = 0; i < 13; i += 1) {
    sum += (prefix13.charCodeAt(i) - 48) * (i % 2 === 0 ? 3 : 1);
  }
  const check = (10 - (sum % 10)) % 10;
  return `${prefix13}${check}`;
}

describe("Round-7 Track 3: Cookie-Free AI/Search Attribution, Crawler Shield, EcoBack DE Hub, Shorts GEO Citations & Weekly Drift Cron", () => {
  it("keeps ai-referrer-tracker.ts 100% pure-JS Cloudflare Worker safe with zero node:*, playwright, sharp, or Set-Cookie", () => {
    const trackerSource = fs.readFileSync(
      path.join(SITEREADY_ROOT, "apps/web/src/lib/seo/ai-referrer-tracker.ts"),
      "utf8"
    );
    expect(trackerSource).not.toMatch(/from\s+["']node:/);
    expect(trackerSource).not.toMatch(/require\(\s*["']node:/);
    expect(trackerSource).not.toMatch(
      /(?:from|require\()\s*["'](?:@axe-core\/)?(?:playwright|puppeteer|sharp|canvas|node-canvas|pdfkit|archiver)["']/
    );
    // Verify Playwright/Puppeteer crawler UAs ARE still detected by regex while never imported
    expect(isKnownBotOrCrawlerUserAgent("Mozilla/5.0 Playwright/1.49")).toBe(true);
    expect(isKnownBotOrCrawlerUserAgent("Mozilla/5.0 Puppeteer/23.0")).toBe(true);
    // Ensure Set-Cookie is never emitted (only mentioned in comments)
    const nonCommentLines = trackerSource
      .split(/\r?\n/)
      .filter((line) => !line.trim().startsWith("*") && !line.trim().startsWith("//"))
      .join("\n");
    expect(nonCommentLines).not.toMatch(/set-cookie/i);
    expect(nonCommentLines).not.toMatch(/document\.cookie/i);
  });

  it("classifies ChatGPT, Perplexity, Claude, Gemini, Copilot, Google DE, and Bing accurately and persists cookie-free D1 referrals + conversion rollups", async () => {
    const db = new SqliteD1Adapter();
    const nowIso = "2026-12-11T18:00:00.000Z";

    // Seed two programmatic pages (1 playbook guide + 1 free compliance microtool)
    await db
      .prepare(
        `INSERT INTO seo_programmatic_pages (
           slug, cluster, locale, title, citation_capsule_80w, structured_table_json, faq_json, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        "eu-batterieverordnung-2027-dpp",
        "BATTERY_CATEGORY_PLAYBOOK",
        "de",
        "EU-Batterieverordnung 2027 Leitfaden",
        "80-word deterministic citation capsule.",
        "[]",
        "[]",
        nowIso
      )
      .run();

    await db
      .prepare(
        `INSERT INTO seo_programmatic_pages (
           slug, cluster, locale, title, citation_capsule_80w, structured_table_json, faq_json, updated_at
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .bind(
        "gs1-gtin14-validator",
        "FREE_COMPLIANCE_MICROTOOL",
        "en",
        "GS1 GTIN-14 Check Digit Validator",
        "80-word deterministic microtool capsule.",
        "[]",
        "[]",
        nowIso
      )
      .run();

    const humanBrowserUa =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

    const testCases = [
      {
        referer: "https://chatgpt.com/c/abc-123",
        landingPath: "/eu-battery/guides/de/eu-batterieverordnung-2027-dpp?utm_source=chatgpt.com",
        expectedClass: "AI_CHATGPT",
        expectedHost: "chatgpt.com",
      },
      {
        referer: "https://www.perplexity.ai/search/eu-battery-passport",
        landingPath: "/eu-battery/guides/de/eu-batterieverordnung-2027-dpp",
        expectedClass: "AI_PERPLEXITY",
        expectedHost: "www.perplexity.ai",
      },
      {
        referer: "https://claude.ai/chat/999",
        landingPath: "/eu-battery/tools/gs1-gtin14-validator",
        expectedClass: "AI_CLAUDE",
        expectedHost: "claude.ai",
      },
      {
        referer: "https://gemini.google.com/app/456",
        landingPath: "/eu-battery/guides/de/eu-batterieverordnung-2027-dpp",
        expectedClass: "AI_GEMINI",
        expectedHost: "gemini.google.com",
      },
      {
        referer: "https://copilot.microsoft.com/",
        landingPath: "/eu-battery/tools/gs1-gtin14-validator",
        expectedClass: "AI_COPILOT",
        expectedHost: "copilot.microsoft.com",
      },
      {
        referer: "https://www.google.de/search?q=eu+batteriepass+2027",
        landingPath: "/eu-battery/guides/de/eu-batterieverordnung-2027-dpp",
        expectedClass: "SEARCH_GOOGLE",
        expectedHost: "www.google.de",
      },
      {
        referer: "https://www.bing.com/search?q=gtin14+check+digit",
        landingPath: "/eu-battery/tools/gs1-gtin14-validator",
        expectedClass: "SEARCH_BING",
        expectedHost: "www.bing.com",
      },
    ] as const;

    const recordedIds: string[] = [];

    for (const tc of testCases) {
      const classified = classifyGeoReferralSource({ referer: tc.referer });
      expect(classified.sourceClass).toBe(tc.expectedClass);
      expect(classified.referrerHost).toBe(tc.expectedHost);

      const hit = await recordHumanGeoReferralHit(db, {
        landingPath: tc.landingPath,
        referer: tc.referer,
        userAgent: humanBrowserUa,
        nowIso,
      });
      expect(hit.recorded).toBe(true);
      expect(hit.sourceClass).toBe(tc.expectedClass);
      expect(hit.programmaticPageUpdated).toBe(true);
      expect(hit.refId).toBeTruthy();
      recordedIds.push(hit.refId!);
    }

    // Verify edgeservices.bing.com classifies as AI_COPILOT (never SEARCH_BING)
    expect(
      classifyGeoReferralSource({ referer: "https://edgeservices.bing.com/edgesvc/chat" })
        .sourceClass
    ).toBe("AI_COPILOT");

    // Attribute 1 INTENT by explicit refId (ChatGPT) and 1 PAID by cookie-free landingPath rollup (Gemini/Google guide)
    const intentRes = await attributeGeoReferralConversion(db, {
      refId: recordedIds[0],
      stage: "INTENT",
      nowIso: "2026-12-11T18:10:00.000Z",
    });
    expect(intentRes.attributed).toBe(true);
    expect(intentRes.sourceClass).toBe("AI_CHATGPT");

    const paidRes = await attributeGeoReferralConversion(db, {
      refId: recordedIds[1],
      stage: "PAID",
      nowIso: "2026-12-11T18:20:00.000Z",
    });
    expect(paidRes.attributed).toBe(true);
    expect(paidRes.sourceClass).toBe("AI_PERPLEXITY");
    expect(paidRes.programmaticConversionIncremented).toBe(true);

    // Cookie-free fallback without refId attributes latest unattributed non-direct tool visit
    const fallbackPaidTool = await attributeGeoReferralConversion(db, {
      landingPath: "/eu-battery/tools/gs1-gtin14-validator",
      stage: "PAID",
      nowIso: "2026-12-11T18:25:00.000Z",
    });
    expect(fallbackPaidTool.attributed).toBe(true);
    expect(fallbackPaidTool.programmaticConversionIncremented).toBe(true);

    const summary = await summarize7dSeoGeoAttribution(db, {
      nowIso: "2026-12-11T19:00:00.000Z",
    });

    expect(summary.total_referrals).toBe(7);
    expect(summary.ai_total_referrals).toBe(5);
    expect(summary.search_total_referrals).toBe(2);
    expect(summary.intent_conversions).toBe(1);
    expect(summary.paid_conversions).toBe(2);
    expect(summary.by_source_class.AI_CHATGPT.total_referrals).toBe(1);
    expect(summary.by_source_class.AI_CHATGPT.intent_conversions).toBe(1);
    expect(summary.by_source_class.AI_PERPLEXITY.paid_conversions).toBe(1);
    expect(summary.by_source_class.AI_CLAUDE.total_referrals).toBe(1);
    expect(summary.by_source_class.AI_GEMINI.total_referrals).toBe(1);
    expect(summary.by_source_class.AI_COPILOT.total_referrals).toBe(1);
    expect(summary.by_source_class.SEARCH_GOOGLE.total_referrals).toBe(1);
    expect(summary.by_source_class.SEARCH_BING.total_referrals).toBe(1);

    const playbookCluster = summary.top_clusters.find(
      (c) => c.cluster === "BATTERY_CATEGORY_PLAYBOOK"
    );
    expect(playbookCluster).toBeDefined();
    expect(playbookCluster?.ai_referred_views_7d).toBe(3);
    expect(playbookCluster?.organic_views_7d).toBe(1);
    expect(playbookCluster?.conversions_7d).toBe(1);
  });

  it("HARD-BLOCKS all AI/search/headless/sandbox crawlers, prefetch headers, and Negative ICP giants from GA4, dwell, and D1 referrals", async () => {
    const db = new SqliteD1Adapter();

    const blockedCrawlerUas = [
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; ChatGPT-User/1.0; +https://openai.com/bot",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; GPTBot/1.2; +https://openai.com/gptbot",
      "Mozilla/5.0 AppleWebKit/537.36 (KHTML, like Gecko); compatible; PerplexityBot/1.0; +https://perplexity.ai/perplexitybot",
      "Mozilla/5.0 (compatible; ClaudeBot/1.0; +claudebot@anthropic.com)",
      "Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)",
      "Mozilla/5.0 (compatible; bingbot/2.0; +http://www.bing.com/bingbot.htm)",
      "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/131.0.0.0 Safari/537.36",
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) SafeLinks/1.0",
      "Mimecast-Url-Inspection/2.0",
      "Proofpoint-URL-Defense/1.4",
      "TelegramBot (like TwitterBot)",
      "Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)",
      "FleetAnalyticsProbe/1.0",
      "curl/8.7.1",
      "python-requests/2.32.3",
    ];

    for (const botUa of blockedCrawlerUas) {
      expect(isKnownBotOrCrawlerUserAgent(botUa)).toBe(true);
      expect(shouldBlockGa4AndHumanDwellForRequest({ userAgent: botUa })).toBe(true);

      const res = await recordHumanGeoReferralHit(db, {
        landingPath: "/eu-battery/guides/de/eu-batterieverordnung-2027-dpp",
        referer: "https://chatgpt.com/",
        userAgent: botUa,
      });
      expect(res.recorded).toBe(false);
      expect(res.reason).toBe("bot_or_crawler_blocked");
    }

    // Prefetch & privacy opt-outs also block GA4 & dwell even with a regular browser UA
    const normalUa =
      "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
    expect(isKnownBotOrCrawlerUserAgent(normalUa)).toBe(false);
    expect(shouldBlockGa4AndHumanDwellForRequest({ userAgent: normalUa })).toBe(false);
    expect(
      shouldBlockGa4AndHumanDwellForRequest({
        userAgent: normalUa,
        secPurpose: "prefetch",
      })
    ).toBe(true);
    expect(
      shouldBlockGa4AndHumanDwellForRequest({
        userAgent: normalUa,
        purpose: "prefetch",
      })
    ).toBe(true);
    expect(
      shouldBlockGa4AndHumanDwellForRequest({
        userAgent: normalUa,
        dnt: "1",
      })
    ).toBe(true);
    expect(
      shouldBlockGa4AndHumanDwellForRequest({
        userAgent: normalUa,
        secGpc: "1",
      })
    ).toBe(true);

    // Negative ICP giant audit paths must never record
    for (const badPath of [
      "/scorecard/eu-audit/ecoflow.com",
      "/scorecard/eu-audit/anker.com",
      "/scorecard/eu-audit/ankersolix.com",
      "/scorecard/eu-audit/sigenergy.com",
      "/scorecard/eu-audit/思格",
    ]) {
      const negRes = await recordHumanGeoReferralHit(db, {
        landingPath: badPath,
        referer: "https://www.google.de/",
        userAgent: normalUa,
      });
      expect(negRes.recorded).toBe(false);
      expect(negRes.reason).toBe("negative_icp_blocked");
    }

    const rowCount = await db
      .prepare("SELECT COUNT(*) AS cnt FROM seo_geo_referrals")
      .first<{ cnt: number }>("cnt");
    expect(Number(rowCount ?? 0)).toBe(0);
  });

  it("renders German eu-batteriepass-geprueft.tsx with identical mirror parity, Negative ICP exclusion, objective EUR/kWh sorting, and Schema.org Dataset+ItemList JSON-LD", () => {
    expect(fs.existsSync(HUB_PRIMARY_PATH)).toBe(true);
    expect(fs.existsSync(HUB_MIRROR_PATH)).toBe(true);
    expect(fs.readFileSync(HUB_PRIMARY_PATH, "utf8")).toBe(
      fs.readFileSync(HUB_MIRROR_PATH, "utf8")
    );

    const gtinVerifiedExpensive = computeGs1Mod10("0426012345001");
    const gtinGiant = computeGs1Mod10("0426012345099");

    const sampleCandidates: EuBatteriepassBrandInput[] = [
      // Paid/verified DPP SMB brand with higher EUR/kWh (2400 / 5.0 = 480 EUR/kWh)
      {
        id: "rheinspeicher-5000",
        brand: "RheinSpeicher GmbH",
        model: "HeimBlock LFP-5000",
        chemistry: "LiFePO4",
        capacity_kwh: 5.0,
        cycle_life: 6000,
        price_eur: 2400,
        gtin14: gtinVerifiedExpensive,
        dpp_public_url: `https://id.rheinspeicher.de/01/${gtinVerifiedExpensive}/21/RS-001`,
      },
      // Unverified SMB brand with LOWER objective EUR/kWh (1600 / 5.0 = 320 EUR/kWh) -> MUST rank #1!
      {
        id: "alpenvolt-5000",
        brand: "AlpenVolt Technik",
        model: "BasisSpeicher 5000",
        chemistry: "LiFePO4",
        capacity_kwh: 5.0,
        cycle_life: 6000,
        price_eur: 1600,
        gtin14: null,
        dpp_public_url: null,
      },
      // Negative ICP giants that MUST be completely stripped
      {
        id: "ecoflow-delta-pro",
        brand: "EcoFlow",
        model: "DELTA Pro 3",
        chemistry: "LiFePO4",
        capacity_kwh: 4.0,
        cycle_life: 4000,
        price_eur: 999,
        gtin14: gtinGiant,
        dpp_public_url: `https://ecoflow.com/01/${gtinGiant}`,
      },
      {
        id: "anker-solix-x1",
        brand: "Anker SOLIX",
        model: "Solarbank 2 Pro",
        chemistry: "LiFePO4",
        capacity_kwh: 3.2,
        cycle_life: 6000,
        price_eur: 800,
      },
      {
        id: "sigenergy-sigenstor",
        brand: "Sigenergy (思格)",
        model: "SigenStor 8kWh",
        chemistry: "LiFePO4",
        capacity_kwh: 8.0,
        cycle_life: 6000,
        price_eur: 1500,
      },
    ];

    const sorted = sortBrandsByObjectiveEurPerKwh(sampleCandidates);
    expect(sorted).toHaveLength(2);
    // Unverified cheaper 320 EUR/kWh ranks #1 ahead of verified 480 EUR/kWh!
    expect(sorted[0].id).toBe("alpenvolt-5000");
    expect(sorted[0].is_dpp_verified).toBe(false);
    expect(sorted[0].eur_per_kwh).toBe(320);
    expect(sorted[1].id).toBe("rheinspeicher-5000");
    expect(sorted[1].is_dpp_verified).toBe(true);
    expect(sorted[1].eur_per_kwh).toBe(480);

    const neutrality = verifyObjectiveEurPerKwhNeutrality(sampleCandidates);
    expect(neutrality.orderPreserved).toBe(true);
    expect(neutrality.withBadgesIds).toEqual(["alpenvolt-5000", "rheinspeicher-5000"]);

    const html = renderToStaticMarkup(
      React.createElement(EuBatteriepassGeprueftHub, { brands: sampleCandidates })
    );

    expect(html).toContain(EU_BATTERIEPASS_HUB_HEADING);
    expect(html).toContain("<table");
    expect(html).toContain('aria-label="');
    expect(html).toContain('scope="col"');
    expect(html).not.toMatch(/ecoflow/i);
    expect(html).not.toMatch(/anker/i);
    expect(html).not.toMatch(/sigenergy/i);
    expect(html).not.toContain("思格");

    const scriptMatch = /<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(html);
    expect(scriptMatch).not.toBeNull();
    const parsedJsonLd = JSON.parse(scriptMatch![1]) as {
      "@context": string;
      "@graph": Array<Record<string, unknown>>;
    };
    expect(parsedJsonLd["@context"]).toBe("https://schema.org");
    const datasetNode = parsedJsonLd["@graph"].find((n) => n["@type"] === "Dataset");
    const itemListNode = parsedJsonLd["@graph"].find((n) => n["@type"] === "ItemList") as
      | { numberOfItems: number; itemListElement: Array<Record<string, unknown>> }
      | undefined;

    expect(datasetNode).toBeDefined();
    expect(String(datasetNode?.isBasedOn)).toContain("https://siteready.agiscorecard.com");
    expect(itemListNode).toBeDefined();
    expect(itemListNode?.numberOfItems).toBe(2);
    const jsonString = JSON.stringify(parsedJsonLd);
    expect(jsonString).toContain(
      `https://siteready.agiscorecard.com/01/${gtinVerifiedExpensive}/21/RS-001`
    );
    expect(jsonString).toContain("capacity_kwh");
    expect(jsonString).toContain("cycle_life");
    expect(jsonString).toContain("chemistry");
    expect(jsonString).toContain("gtin14");
  });

  it("executes Python 3.12 geo_citation_footer.py verifying German spec bullets, UWG Anzeige disclosure, dual-domain links, idempotency, and Negative ICP rejection", () => {
    const validGtin = computeGs1Mod10("0426012345001");
    const pyScript = `
import json, sys
sys.path.insert(0, ${JSON.stringify(AGI_SITE_ROOT)})
from ecoback_shorts.geo_citation_footer import (
    append_geo_citation_to_description,
    build_geo_citation_footer,
)

smb_partner = {
    "is_partner_spotlight": True,
    "brand": "RheinSpeicher GmbH",
    "model": "BalkonSpeicher LFP-5120",
    "gtin14": ${JSON.stringify(validGtin)},
    "capacity_kwh": 5.12,
    "cycle_life": 6000,
    "chemistry": "LiFePO4",
    "price_eur": 1890,
    "dpp_public_url": f"https://id.rheinspeicher.de/01/{${JSON.stringify(validGtin)}}/21/RS-2027-01",
    "de_store_utm_url": "https://shop.rheinspeicher.de/lfp-5120?utm_source=getecoback&utm_medium=shorts",
}

footer = build_geo_citation_footer(smb_partner)
desc_once = append_geo_citation_to_description("Balkonkraftwerk Speicher Test 2027", smb_partner)
desc_twice = append_geo_citation_to_description(desc_once, smb_partner)

rejected = []
for giant in [
    {"brand": "EcoFlow", "model": "Stream Ultra"},
    {"brand": "Anker SOLIX", "model": "Solarbank"},
    {"brand": "Sigenergy", "model": "SigenStor"},
    {"brand": "思格新能源", "model": "HomeESS"},
]:
    try:
        build_geo_citation_footer(giant)
    except ValueError:
        rejected.append(giant["brand"])

print(json.dumps({
    "footer": footer,
    "desc_once": desc_once,
    "idempotent": desc_once == desc_twice,
    "rejected": rejected,
}))
`;

    const proc = spawnSync("python3", ["-c", pyScript], {
      encoding: "utf8",
      timeout: 10_000,
    });
    expect(proc.status).toBe(0);
    expect(proc.stderr).toBe("");

    const result = JSON.parse(proc.stdout) as {
      footer: string;
      desc_once: string;
      idempotent: boolean;
      rejected: string[];
    };

    expect(result.idempotent).toBe(true);
    expect(result.footer).toContain("Anzeige / Partner-Hinweis:");
    expect(result.footer).toContain("Kapazität (kWh):");
    expect(result.footer).toContain("Zellchemie: LiFePO4");
    expect(result.footer).toContain("Zyklenlebensdauer:");
    expect(result.footer).toContain("EUR/kWh Richtwert:");
    expect(result.footer).toContain("EU-Batteriepass Status (VO 2023/1542):");
    expect(result.footer).toContain("https://getecoback.com");
    expect(result.footer).toContain("https://siteready.agiscorecard.com");
    expect(result.rejected).toEqual([
      "EcoFlow",
      "Anker SOLIX",
      "Sigenergy",
      "思格新能源",
    ]);
    expect(fs.existsSync(GEO_FOOTER_PY_PATH)).toBe(true);
  });

  it("keeps run-round7-seo-waf-cron.mjs silent on Telegram when healthy, fires anomaly alert ONLY on HTTP 403 / WAF drift, and exits 0 in CLI --dry-run", async () => {
    // 1. Workflow schedule & secret wiring assertions
    const workflowYaml = fs.readFileSync(CRON_WORKFLOW_PATH, "utf8");
    expect(workflowYaml).toContain('"0 20 * * 2"'); // Wed 04:00 UTC+8
    expect(workflowYaml).toContain('"30 12 * * 0"'); // Sun 20:30 UTC+8 (30m before Sun 21:00 COO)
    expect(workflowYaml).toContain("CLOUDFLARE_API_TOKEN");
    expect(workflowYaml).toContain("CLOUDFLARE_ZONE_ID_SITEREADY");
    expect(workflowYaml).toContain("CLOUDFLARE_ZONE_ID_ECOBACK");
    expect(workflowYaml).toContain("INDEXNOW_KEY");
    expect(workflowYaml).toContain("GTM_ADMIN_TOKEN");
    expect(workflowYaml).toContain("TELEGRAM_BOT_TOKEN");

    // 2. CLI `--dry-run` exits 0 with zero external network calls
    const tmpOut = path.join(os.tmpdir(), `round7-cron-dryrun-${Date.now()}.json`);
    const cliRun = spawnSync("node", [CRON_SCRIPT_PATH, "--dry-run", "--out", tmpOut], {
      cwd: SITEREADY_ROOT,
      encoding: "utf8",
      timeout: 10_000,
    });
    expect(cliRun.status).toBe(0);
    const cliReport = JSON.parse(fs.readFileSync(tmpOut, "utf8"));
    fs.rmSync(tmpOut, { force: true });
    expect(cliReport.dryRun).toBe(true);
    expect(cliReport.healthy).toBe(true);
    expect(cliReport.alertSent).toBe(false);
    expect(cliReport.wafZones).toHaveLength(2);

    // 3. Healthy live run: persists to D1 edge_waf_sync_logs, pushes IndexNow, and NEVER calls Telegram
    const db = new SqliteD1Adapter();
    const healthyFetchCalls: string[] = [];
    const healthyReport = await runRound7SeoWafCron({
      dryRun: false,
      db,
      nowIso: "2026-12-13T12:30:00.000Z",
      env: {
        PROD_BASE_URL: "https://siteready.agiscorecard.com",
        INDEXNOW_KEY: "sitereadyindexnow2026",
        TELEGRAM_BOT_TOKEN: "test-bot-token",
        TELEGRAM_CRO_CHAT_ID: "-100999888",
      },
      wafRunnerFn: async () => ({
        ok: true,
        zones: [
          {
            zone_name: "siteready.agiscorecard.com",
            ruleset_id: "rs_siteready_1",
            preserved_rule_count: 5,
            expected_preserved_rule_count: 5,
            cidr_count: 52,
            probe_status: "LIVE_200_OK",
            backup_sha256: "sha256_sr_ok",
          },
          {
            zone_name: "getecoback.com",
            ruleset_id: "rs_ecoback_1",
            preserved_rule_count: 4,
            expected_preserved_rule_count: 4,
            cidr_count: 52,
            probe_status: "LIVE_200_OK",
            backup_sha256: "sha256_eco_ok",
          },
        ],
      }),
      fetchFn: async (url: string | URL) => {
        const u = String(url);
        healthyFetchCalls.push(u);
        if (u.endsWith("/llms.txt") || u.endsWith("/llms-full.txt")) {
          return new Response(
            "# SiteReady AI\n\n> Summary\n\nBase URL: https://siteready.agiscorecard.com\n\n## Guides\n\n- [Guide](/eu-battery): Note\n",
            { status: 200 }
          );
        }
        if (u.endsWith("/robots.txt")) {
          return new Response("User-agent: *\nAllow: /\n", { status: 200 });
        }
        if (u.includes("api.indexnow.org/indexnow")) {
          return new Response("", { status: 202 });
        }
        throw new Error(`Unexpected fetch URL in healthy run: ${u}`);
      },
    });

    expect(healthyReport.healthy).toBe(true);
    expect(healthyReport.alertSent).toBe(false);
    expect(healthyReport.indexNow.pushed).toBe(true);
    expect(
      healthyFetchCalls.some((u) => u.includes("api.telegram.org"))
    ).toBe(false);

    const savedLogs = await db
      .prepare("SELECT zone_name, preserved_rule_count, cidr_count FROM edge_waf_sync_logs ORDER BY zone_name ASC")
      .all<{ zone_name: string; preserved_rule_count: number; cidr_count: number }>();
    expect(savedLogs.results).toHaveLength(2);
    expect(savedLogs.results[0].zone_name).toBe("getecoback.com");
    expect(savedLogs.results[1].zone_name).toBe("siteready.agiscorecard.com");

    // 4. Anomaly run (HTTP 403 on /llms.txt + WAF rule-count drift) -> fires Telegram alert
    const telegramPayloads: Array<Record<string, unknown>> = [];
    const driftReport = await runRound7SeoWafCron({
      dryRun: false,
      db,
      nowIso: "2026-12-13T12:30:00.000Z",
      env: {
        PROD_BASE_URL: "https://siteready.agiscorecard.com",
        TELEGRAM_BOT_TOKEN: "test-bot-token",
        TELEGRAM_CRO_CHAT_ID: "-100999888",
      },
      wafRunnerFn: async () => ({
        ok: true,
        zones: [
          {
            zone_name: "siteready.agiscorecard.com",
            ruleset_id: "rs_siteready_1",
            preserved_rule_count: 3,
            expected_preserved_rule_count: 5, // Drift!
            cidr_count: 52,
            probe_status: "LIVE_200_OK",
            backup_sha256: "sha256_sr_drift",
          },
        ],
      }),
      fetchFn: async (url: string | URL, init?: RequestInit) => {
        const u = String(url);
        if (u.endsWith("/robots.txt") || u.endsWith("/llms-full.txt")) {
          return new Response("OK", { status: 200 });
        }
        if (u.endsWith("/llms.txt")) {
          return new Response("Forbidden by WAF", { status: 403 });
        }
        if (u.includes("api.telegram.org")) {
          telegramPayloads.push(JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>);
          return new Response(JSON.stringify({ ok: true }), { status: 200 });
        }
        return new Response("", { status: 200 });
      },
    });

    expect(driftReport.healthy).toBe(false);
    expect(driftReport.alertSent).toBe(true);
    expect(telegramPayloads).toHaveLength(1);
    expect(String(telegramPayloads[0].text)).toContain("WAF rule-count drift");
    expect(String(telegramPayloads[0].text)).toContain("HTTP 403");
    expect(String(telegramPayloads[0].text).length).toBeLessThan(750);
  });
});
