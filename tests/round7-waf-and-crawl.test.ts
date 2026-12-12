import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { GET as getIndexNowKeyTxt } from "@/app/[indexnow_key].txt/route";
import { GET as getLlmsFullTxt } from "@/app/llms-full.txt/route";
import { GET as getLlmsTxt } from "@/app/llms.txt/route";
import robots from "@/app/robots";
import { computeGs1Mod10CheckDigit } from "@/lib/dpp/gs1";
import {
  ALLOWED_SEARCH_AND_AI_AGENTS,
  DISALLOWED_CRAWL_PATHS,
  PUBLIC_ALLOWED_GEO_PATHS,
  resolveRobotsTagForPath,
} from "@/lib/seo/crawler-policy";
import {
  DEFAULT_FALLBACK_INDEXNOW_KEY,
  pushUrlsToIndexNow,
  resolveIndexNowKey,
} from "@/lib/seo/indexnow-pusher";
import {
  compileDynamicLlmsFullTxt,
  compileDynamicLlmsTxt,
} from "@/lib/seo/llms-compiler";
import {
  AI_GEO_ALLOWLIST_RULE_REF,
  assertNonDestructiveMergeInvariant,
  buildAiGeoAllowlistRule,
  buildAiGeoAllowlistWirefilterExpression,
  evaluateWirefilterAllowlistSim,
  fetchOfficialAiBotCidrs,
  loadSnapshotAiBotCidrs,
  mergeEntrypointRulesNonDestructively,
  syncDualZoneCloudflareWaf,
  validateAndNormalizeCidrs,
} from "../tools/seo/sync-cf-waf-ai-allowlist.mjs";
import { clearDppTestEnv, installSqlBackedDppTestEnv } from "./helpers/dpp-sql-env";

function makeValidGtin14(prefix13: string): string {
  return `${prefix13}${computeGs1Mod10CheckDigit(prefix13)}`;
}

describe("Round 7 Track 1 — Non-Destructive Dual-Zone Cloudflare WAF Sync, Anti-Spoofing CIDRs & Crawl Hygiene", () => {
  afterEach(() => {
    clearDppTestEnv();
    vi.restoreAllMocks();
  });

  it("enforces pure-JS Cloudflare Workers Edge runtime safety (zero node:*, playwright, sharp, or canvas imports in apps/web/src)", () => {
    const edgeFiles = [
      "apps/web/src/lib/seo/crawler-policy.ts",
      "apps/web/src/lib/seo/llms-compiler.ts",
      "apps/web/src/lib/seo/indexnow-pusher.ts",
      "apps/web/src/app/robots.ts",
      "apps/web/src/app/llms.txt/route.ts",
      "apps/web/src/app/llms-full.txt/route.ts",
      "apps/web/src/app/[indexnow_key].txt/route.ts",
    ];

    for (const rel of edgeFiles) {
      const abs = path.resolve(__dirname, "..", rel);
      const src = fs.readFileSync(abs, "utf8");
      expect(src).not.toMatch(/from\s+["']node:/);
      expect(src).not.toMatch(/require\(\s*["']node:/);
      expect(src).not.toMatch(/\b(?:playwright|puppeteer|sharp|canvas)\b/);
    }
  });

  it("rejects overly broad (< /12 IPv4, < /24 IPv6) and malformed CIDRs while deterministically normalizing & sorting valid prefixes", () => {
    const rejectedInputs = [
      "0.0.0.0/0",
      "10.0.0.0/8",
      "20.0.0.0/11",
      "128.0.0.0/1",
      "::/0",
      "2000::/3",
      "2603::/16",
      "999.10.10.1/24",
      "20.171.206.0",
      "20.171.206.0/33",
      "2603:1030:208::/129",
      "not-a-cidr",
      "20.171.206.0/24} or true",
      "",
    ];

    for (const bad of rejectedInputs) {
      expect(
        () => validateAndNormalizeCidrs([bad]),
        `Expected CIDR "${bad}" to be strictly rejected`
      ).toThrow(/INVALID_OR_OVERBROAD_CIDR/);
    }

    const normalized = validateAndNormalizeCidrs([
      "2603:1030:0208:0000::/48",
      "52.230.152.99/24",
      "20.171.206.0/24",
      "20.171.206.0/24",
      "3.224.62.48/28",
    ]);

    expect(normalized).toEqual([
      "3.224.62.48/28",
      "20.171.206.0/24",
      "52.230.152.0/24",
      "2603:1030:208::/48",
    ]);

    // Verify seeded snapshot validates cleanly
    const snapshot = loadSnapshotAiBotCidrs();
    expect(snapshot.cidrs.length).toBeGreaterThanOrEqual(12);
    expect(snapshot.cidrs.some((c: string) => c.includes(":"))).toBe(true);
  });

  it("fetches official AI bot CIDR feeds, filters poisoned broad entries, and falls back gracefully to ai-bot-cidr-snapshot.json when offline", async () => {
    const liveFeedRes = await fetchOfficialAiBotCidrs({
      fetchFn: (async (input: RequestInfo | URL) => {
        const url = String(input);
        if (url.includes("openai.com/searchbot.json")) {
          return new Response(
            JSON.stringify({
              prefixes: [
                { ipv4Prefix: "20.171.206.0/24" },
                { ipv6Prefix: "2603:1030:208::/48" },
                { ipv4Prefix: "0.0.0.0/0" }, // poisoned broad prefix must be dropped
              ],
            }),
            { status: 200 }
          );
        }
        if (url.includes("perplexity.ai")) {
          return new Response(
            JSON.stringify({
              prefixes: [{ ipv4Prefix: "44.208.221.192/28" }],
            }),
            { status: 200 }
          );
        }
        return new Response("Service Unavailable", { status: 503 });
      }) as typeof fetch,
    });

    expect(liveFeedRes.usedSnapshotFallback).toBe(false);
    expect(liveFeedRes.cidrs).toEqual([
      "20.171.206.0/24",
      "44.208.221.192/28",
      "2603:1030:208::/48",
    ]);
    expect(liveFeedRes.rejectedEntries.some((r: { cidr: string }) => r.cidr === "0.0.0.0/0")).toBe(
      true
    );

    // Offline / timeout fallback to ai-bot-cidr-snapshot.json
    const offlineFallback = await fetchOfficialAiBotCidrs({
      fetchFn: (async () => {
        throw new Error("ENOTFOUND offline");
      }) as typeof fetch,
    });

    expect(offlineFallback.usedSnapshotFallback).toBe(true);
    expect(offlineFallback.cidrs.length).toBeGreaterThanOrEqual(12);
  });

  it("blocks spoofed OAI-SearchBot UAs from non-official IPs and NEVER skips WAF on /api/*, /workspace*, or /scorecard/eu-audit/*", () => {
    const officialCidrs = [
      "20.171.206.0/24",
      "44.208.221.192/28",
      "160.79.104.0/23",
      "2603:1030:208::/48",
    ];

    const expr = buildAiGeoAllowlistWirefilterExpression(officialCidrs);
    expect(expr).toContain('http.request.method in {"GET" "HEAD"}');
    expect(expr).toContain('"/robots.txt" "/llms.txt" "/llms-full.txt"');
    expect(expr).toContain('starts_with(http.request.uri.path, "/eu-battery")');
    expect(expr).toContain('starts_with(http.request.uri.path, "/eu-batteriepass")');
    expect(expr).not.toContain("/api");
    expect(expr).not.toContain("/workspace");
    expect(expr).not.toContain("/scorecard");

    // 1. Spoofed OAI-SearchBot UA from a random datacenter/residential IP -> REJECTED
    expect(
      evaluateWirefilterAllowlistSim({
        method: "GET",
        path: "/llms.txt",
        ip: "198.51.100.42",
        userAgent: "Mozilla/5.0 (compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)",
        cfClientBot: false,
        officialCidrs,
      })
    ).toBe(false);

    // 2. Official CIDR IPv4 & IPv6 + verified AI Bot UA on public discovery & guide routes -> ALLOWED
    expect(
      evaluateWirefilterAllowlistSim({
        method: "GET",
        path: "/llms.txt",
        ip: "20.171.206.45",
        userAgent: "Mozilla/5.0 (compatible; OAI-SearchBot/1.0; +https://openai.com/searchbot)",
        cfClientBot: false,
        officialCidrs,
      })
    ).toBe(true);

    expect(
      evaluateWirefilterAllowlistSim({
        method: "GET",
        path: "/eu-battery/guides/de/lmt-ebike-battery-passport-2027",
        ip: "2603:1030:208:1::abcd",
        userAgent: "Mozilla/5.0 AppleWebKit/537.36 (compatible; ChatGPT-User/1.0)",
        cfClientBot: false,
        officialCidrs,
      })
    ).toBe(true);

    expect(
      evaluateWirefilterAllowlistSim({
        method: "HEAD",
        path: "/eu-batteriepass-geprueft",
        ip: "44.208.221.199",
        userAgent: "Mozilla/5.0 (compatible; PerplexityBot/1.0)",
        cfClientBot: false,
        officialCidrs,
      })
    ).toBe(true);

    // 3. Official CIDR IP + OAI-SearchBot UA on sensitive /api/*, /workspace*, /scorecard/eu-audit/* -> REJECTED!
    const protectedPaths = [
      "/api/dpp/checkout",
      "/api/internal/gtm-telemetry",
      "/workspace",
      "/workspace/models",
      "/scorecard/eu-audit/test.de",
      "/01/04260000000017/21/SN-001",
    ];

    for (const protectedPath of protectedPaths) {
      expect(
        evaluateWirefilterAllowlistSim({
          method: "GET",
          path: protectedPath,
          ip: "20.171.206.45",
          userAgent: "Mozilla/5.0 (compatible; OAI-SearchBot/1.0)",
          cfClientBot: true,
          officialCidrs,
        }),
        `Path "${protectedPath}" must NEVER match WAF skip allowlist`
      ).toBe(false);
    }

    // 4. POST method on /llms.txt -> REJECTED
    expect(
      evaluateWirefilterAllowlistSim({
        method: "POST",
        path: "/llms.txt",
        ip: "20.171.206.45",
        userAgent: "OAI-SearchBot/1.0",
        cfClientBot: true,
        officialCidrs,
      })
    ).toBe(false);
  });

  it("merges Cloudflare custom WAF entrypoint rules non-destructively (preserving SG, CN, and Boardman rules at 1..N) and syncs dual zones cleanly", async () => {
    const existingCustomRules = [
      {
        id: "cf_rule_sg_datacenter_01",
        ref: "block_sg_scraper_asn",
        description: "Block aggressive Singapore SG datacenter scrapers",
        expression: '(ip.geoip.country eq "SG" and ip.src.asnum in {136907 45102})',
        action: "managed_challenge",
        enabled: true,
      },
      {
        id: "cf_rule_cn_flood_02",
        ref: "challenge_cn_high_rate",
        description: "Challenge China CN automated botnet probes",
        expression: '(ip.geoip.country eq "CN" and not cf.client.bot)',
        action: "js_challenge",
        enabled: true,
      },
      {
        id: "cf_rule_boardman_oregon_03",
        ref: "block_boardman_us_or_scrapers",
        description: "Block Boardman Oregon AWS us-west-2 headless scraper cluster",
        expression: '(ip.geoip.city eq "Boardman" and ip.src.asnum eq 16509)',
        action: "block",
        enabled: true,
      },
    ];

    const allowlistV1 = buildAiGeoAllowlistRule(["20.171.206.0/24", "44.208.221.192/28"]);
    const mergedFirst = mergeEntrypointRulesNonDestructively(existingCustomRules, allowlistV1);

    expect(mergedFirst).toHaveLength(4);
    expect(mergedFirst[0].ref).toBe(AI_GEO_ALLOWLIST_RULE_REF);
    expect(mergedFirst[0].action).toBe("skip");
    expect(mergedFirst[0].action_parameters).toEqual({ ruleset: "current" });

    // Indices 1..3 must preserve SG, CN, Boardman with 100% original IDs, expressions, actions, and order
    expect(mergedFirst.slice(1)).toEqual(existingCustomRules);

    // Idempotent second update with expanded CIDRs must replace index 0 without duplicating or shifting 1..3
    const withAssignedCloudflareId = [
      { ...mergedFirst[0], id: "cf_rule_opc_ai_allowlist_00" },
      ...mergedFirst.slice(1),
    ];
    const allowlistV2 = buildAiGeoAllowlistRule([
      "20.171.206.0/24",
      "44.208.221.192/28",
      "160.79.104.0/23",
    ]);
    const mergedSecond = mergeEntrypointRulesNonDestructively(
      withAssignedCloudflareId,
      allowlistV2
    );

    expect(mergedSecond).toHaveLength(4);
    expect(mergedSecond[0].id).toBe("cf_rule_opc_ai_allowlist_00");
    expect(mergedSecond[0].expression).toContain("160.79.104.0/23");
    expect(mergedSecond.slice(1)).toEqual(existingCustomRules);

    // Invariant violation: shrinking rule count (e.g. duplicate managed refs collapsing 5 -> 4, or dropped user rule) must throw!
    expect(() =>
      mergeEntrypointRulesNonDestructively(
        [withAssignedCloudflareId[0], withAssignedCloudflareId[0], ...existingCustomRules],
        allowlistV2
      )
    ).toThrow(/WAF_MERGE_INVARIANT_VIOLATION/);

    expect(() =>
      assertNonDestructiveMergeInvariant(existingCustomRules, [allowlistV2, existingCustomRules[0]])
    ).toThrow(/WAF_MERGE_INVARIANT_VIOLATION/);

    // Live mocked dual-zone sync (`siteready` with 3 existing rules + `ecoback` returning 404 empty entrypoint)
    const tmpBackupDir = fs.mkdtempSync(path.join(os.tmpdir(), "waf-backups-"));
    const putPayloadsByZone = new Map<string, { rules: Array<Record<string, unknown>> }>();

    const env = installSqlBackedDppTestEnv();
    const syncRes = await syncDualZoneCloudflareWaf({
      dryRun: false,
      apiToken: "cf_test_token_non_destructive",
      backupDir: tmpBackupDir,
      nowIso: "2026-12-11T23:55:00.000Z",
      cidrs: ["20.171.206.0/24", "44.208.221.192/28", "2603:1030:208::/48"],
      zones: [
        {
          zoneName: "siteready",
          zoneId: "zone_siteready_123",
          probeOrigin: "https://siteready.agiscorecard.com",
        },
        {
          zoneName: "ecoback",
          zoneId: "zone_ecoback_456",
          probeOrigin: "https://getecoback.com",
        },
      ],
      fetchFn: (async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const method = (init?.method || "GET").toUpperCase();

        if (url.includes("/zones/zone_siteready_123/rulesets/phases/http_request_firewall_custom/entrypoint")) {
          if (method === "GET") {
            return new Response(
              JSON.stringify({
                success: true,
                result: {
                  id: "ruleset_sr_custom_1",
                  description: "SiteReady custom WAF",
                  rules: existingCustomRules,
                },
              }),
              { status: 200 }
            );
          }
          if (method === "PUT") {
            const parsed = JSON.parse(String(init?.body));
            putPayloadsByZone.set("siteready", parsed);
            return new Response(
              JSON.stringify({
                success: true,
                result: { id: "ruleset_sr_custom_1", rules: parsed.rules },
              }),
              { status: 200 }
            );
          }
        }

        if (url.includes("/zones/zone_ecoback_456/rulesets/phases/http_request_firewall_custom/entrypoint")) {
          if (method === "GET") {
            return new Response(JSON.stringify({ success: false, errors: [{ code: 10003 }] }), {
              status: 404,
            });
          }
          if (method === "PUT") {
            const parsed = JSON.parse(String(init?.body));
            putPayloadsByZone.set("ecoback", parsed);
            return new Response(
              JSON.stringify({
                success: true,
                result: { id: "ruleset_eb_custom_2", rules: parsed.rules },
              }),
              { status: 200 }
            );
          }
        }

        if (url.endsWith("/robots.txt")) {
          return new Response("User-agent: OAI-SearchBot\nAllow: /\n", { status: 200 });
        }
        if (url.endsWith("/llms.txt")) {
          return new Response("# SiteReady AI\n\n> Summary\n", { status: 200 });
        }

        return new Response("Not Found", { status: 404 });
      }) as typeof fetch,
    });

    expect(syncRes.ok).toBe(true);
    expect(syncRes.dryRun).toBe(false);
    expect(syncRes.logs).toHaveLength(2);

    const srPut = putPayloadsByZone.get("siteready");
    expect(srPut?.rules).toHaveLength(4);
    expect(srPut?.rules.slice(1)).toEqual(existingCustomRules);

    const ebPut = putPayloadsByZone.get("ecoback");
    expect(ebPut?.rules).toHaveLength(1);
    expect(ebPut?.rules[0]?.ref).toBe(AI_GEO_ALLOWLIST_RULE_REF);

    // Verify timestamped backup files & edge_waf_sync_logs D1 schema compatibility
    for (const log of syncRes.logs) {
      expect(log.backup_sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(log.probe_status).toBe("HTTP_200_OK");
      await env.DB_EU.prepare(
        `INSERT INTO edge_waf_sync_logs
         (sync_id, zone_name, ruleset_id, preserved_rule_count, cidr_count, probe_status, backup_sha256, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
        .bind(
          log.sync_id,
          log.zone_name,
          log.ruleset_id,
          log.preserved_rule_count,
          log.cidr_count,
          log.probe_status,
          log.backup_sha256,
          log.created_at
        )
        .run();
    }

    const storedLogs = await env.DB_EU.prepare(
      "SELECT zone_name, preserved_rule_count, probe_status FROM edge_waf_sync_logs ORDER BY zone_name ASC"
    ).all<{ zone_name: string; preserved_rule_count: number; probe_status: string }>();
    expect(storedLogs.results).toEqual([
      { zone_name: "ecoback", preserved_rule_count: 0, probe_status: "HTTP_200_OK" },
      { zone_name: "siteready", preserved_rule_count: 3, probe_status: "HTTP_200_OK" },
    ]);

    fs.rmSync(tmpBackupDir, { recursive: true, force: true });
  });

  it("enforces crawler-policy.ts & robots.ts allowlists, /01/*/21/* serial spider-trap blocks, and cold-outreach scorecard noindex", () => {
    const robotsSpec = robots();
    const rules = Array.isArray(robotsSpec.rules) ? robotsSpec.rules : [robotsSpec.rules];
    const aiRule = rules[0]!;
    const configuredAgents = Array.isArray(aiRule.userAgent)
      ? aiRule.userAgent
      : [aiRule.userAgent];

    for (const agent of ALLOWED_SEARCH_AND_AI_AGENTS) {
      expect(configuredAgents).toContain(agent);
    }
    for (const pubPath of PUBLIC_ALLOWED_GEO_PATHS) {
      expect(aiRule.allow).toContain(pubPath);
    }
    for (const disPath of DISALLOWED_CRAWL_PATHS) {
      expect(aiRule.disallow).toContain(disPath);
    }
    expect(aiRule.disallow).toContain("/api/");
    expect(aiRule.disallow).toContain("/workspace/");
    expect(aiRule.disallow).toContain("/01/*/21/*");
    expect(String(robotsSpec.sitemap)).toMatch(/\/sitemap\.xml$/);

    // Item-level serial spider traps (/01/<gtin>/21/<serial>) -> noindex, nofollow
    expect(resolveRobotsTagForPath("/01/04260000000017/21/SN-2027-0001")).toBe("noindex, nofollow");
    // Batch-level QR (/01/<gtin>/10/<batch>) -> indexable (null) unless opted out
    expect(resolveRobotsTagForPath("/01/04260000000017/10/BATCH-2027Q1")).toBeNull();
    expect(
      resolveRobotsTagForPath("/01/04260000000017/10/BATCH-2027Q1", { isOptedOut: true })
    ).toBe("noindex, nofollow");

    // Cold-outreach /scorecard/eu-audit/<domain> -> noindex, nofollow unless explicitly showcased & not opted out
    expect(resolveRobotsTagForPath("/scorecard/eu-audit/alpenvolt-speicher.de")).toBe(
      "noindex, nofollow"
    );
    expect(
      resolveRobotsTagForPath("/scorecard/eu-audit/alpenvolt-speicher.de", {
        isShowcaseScorecard: false,
      })
    ).toBe("noindex, nofollow");
    expect(
      resolveRobotsTagForPath("/scorecard/eu-audit/alpenvolt-speicher.de", {
        isShowcaseScorecard: true,
      })
    ).toBeNull();
    expect(
      resolveRobotsTagForPath("/scorecard/eu-audit/alpenvolt-speicher.de", {
        isShowcaseScorecard: true,
        isOptedOut: true,
      })
    ).toBe("noindex, nofollow");

    // Private / API routes -> noindex, nofollow; public guides -> null
    expect(resolveRobotsTagForPath("/api/dpp/checkout")).toBe("noindex, nofollow");
    expect(resolveRobotsTagForPath("/workspace")).toBe("noindex, nofollow");
    expect(
      resolveRobotsTagForPath("/eu-battery/guides/de/lmt-ebike-battery-passport-2027")
    ).toBeNull();
  });

  it("serves zero-cookie Nov 2026 llmstxt.org v2.1 /llms.txt and /llms-full.txt manifests merging DB_EU rows while stripping Negative ICP giants", async () => {
    const env = installSqlBackedDppTestEnv({
      APP_URL: "https://siteready.agiscorecard.com",
    });

    // Seed 1 valid SMB programmatic guide (with Markdown-injection characters to prove sanitization)
    // and 1 Negative ICP enterprise row that MUST be filtered out
    await env.DB_EU.prepare(
      `INSERT INTO seo_programmatic_pages
       (slug, cluster, locale, title, citation_capsule_80w, structured_table_json, faq_json, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
    )
      .bind(
        "de/lmt-ebike-battery-passport-2027",
        "BATTERY_CATEGORY_PLAYBOOK",
        "de",
        "DE LMT 36V/48V E-Bike Batteriepass [VO (EU) #2023/1542]",
        "Ab 2027-02-18 verlangt Art. 77 VO (EU) 2023/1542 fuer alle LMT-Batterien einen seriellen GS1-Pass (/01/gtin14/21/serial).",
        "{}",
        "[]"
      )
      .run();

    await env.DB_EU.prepare(
      `INSERT INTO seo_programmatic_pages
       (slug, cluster, locale, title, citation_capsule_80w, structured_table_json, faq_json, active)
       VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
    )
      .bind(
        "de/ecoflow-anker-comparison",
        "VENDOR_COMPARISON_MATRIX",
        "de",
        "EcoFlow & Anker SOLIX vs Sigenergy 思格 Battery Comparison",
        "Negative ICP test row that must never appear in llms.txt or llms-full.txt.",
        "{}",
        "[]"
      )
      .run();

    // Seed 1 PUBLISHED + operator_confirmed=1 SMB battery passport, 1 LOCKED_PRE_SHIPMENT draft, and 1 Negative ICP giant
    const smbGtin = makeValidGtin14("0426099911100");
    const draftGtin = makeValidGtin14("0426099911101");
    const giantGtin = makeValidGtin14("0426099911102");

    await env.DB_EU.prepare(
      `INSERT INTO dpp_tenants (tenant_id, license_key_hash, tier, eu_operator_name, eu_operator_impressum_url)
       VALUES ('t_smb', 'hash_smb_r7', 'PRO_1499', 'AlpenVolt Speicher GmbH', 'https://alpenvolt-speicher.de/impressum'),
              ('t_giant', 'hash_giant_r7', 'PRO_1499', 'EcoFlow Europe GmbH', 'https://ecoflow.com/de/impressum')`
    ).run();

    await env.DB_EU.prepare(
      `INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, operator_confirmed, status)
       VALUES (?, 't_smb', ?, 'BATCH_QR', ?, 1, 'PUBLISHED'),
              ('m_draft', 't_smb', ?, 'ITEM_DPP', ?, 0, 'LOCKED_PRE_SHIPMENT'),
              ('m_giant', 't_giant', ?, 'ITEM_DPP', ?, 1, 'PUBLISHED')`
    )
      .bind(
        "m_smb_portable",
        smbGtin,
        JSON.stringify({
          brand_name: "AlpenVolt",
          model_name: "Nomad 1500 LiFePO4",
          battery_category: "PORTABLE_UNDER_2KWH",
          status: "PUBLISHED",
          operator_confirmed: true,
          public_fields: {
            energy_capacity_kwh: { value: 1.53, missing_reason: null, operator_confirmed: true },
            battery_chemistry: { value: "LiFePO4", missing_reason: null, operator_confirmed: true },
          },
        }),
        draftGtin,
        JSON.stringify({
          brand_name: "AlpenVolt",
          model_name: "Unpublished Draft 5000",
          status: "LOCKED_PRE_SHIPMENT",
          operator_confirmed: false,
        }),
        giantGtin,
        JSON.stringify({
          brand_name: "EcoFlow",
          model_name: "Delta Pro Ultra",
          status: "PUBLISHED",
          operator_confirmed: true,
        })
      )
      .run();

    const llmsRes = await getLlmsTxt();
    expect(llmsRes.status).toBe(200);
    expect(llmsRes.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(llmsRes.headers.get("set-cookie")).toBeNull();

    const llmsBody = await llmsRes.text();
    expect(llmsBody.startsWith("# ")).toBe(true);
    expect(llmsBody).toContain("\n> ");
    expect(llmsBody).toContain("\nBase URL: https://siteready.agiscorecard.com\n");
    expect(llmsBody).not.toContain("## Optional");
    expect(llmsBody).toContain("](/eu-battery/tools/gs1-battery-qr-checker):");
    expect(llmsBody).toContain("](/eu-battery/tools/bfsg-statement-generator):");
    expect(llmsBody).toContain("](/eu-battery/guides/de/lmt-ebike-battery-passport-2027):");
    expect(llmsBody).toContain("](/llms-full.txt):");
    // Markdown injection chars [, ], (, ), # in DB title must be escaped
    expect(llmsBody).toContain("\\[VO \\(EU\\) \\#2023/1542\\]");
    // Verified SMB SKU included; draft and Negative ICP giants excluded
    expect(llmsBody).toContain("AlpenVolt");
    expect(llmsBody).toContain(smbGtin);
    expect(llmsBody).not.toContain("Unpublished Draft 5000");
    expect(llmsBody.toLowerCase()).not.toContain("ecoflow");
    expect(llmsBody.toLowerCase()).not.toContain("anker");
    expect(llmsBody).not.toContain("思格");

    const fullRes = await getLlmsFullTxt();
    expect(fullRes.status).toBe(200);
    expect(fullRes.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(fullRes.headers.get("set-cookie")).toBeNull();

    const fullBody = await fullRes.text();
    expect(fullBody.startsWith("# ")).toBe(true);
    expect(fullBody).toContain("\nBase URL: https://siteready.agiscorecard.com\n");
    expect(fullBody).not.toContain("## Optional");
    expect(fullBody).toContain("2027-02-18");
    expect(fullBody).toContain("BATCH_QR");
    expect(fullBody).toContain("ITEM_DPP");
    expect(fullBody).toContain("LEGITIMATE_INTEREST");
    expect(fullBody).toContain("PROVISIONAL_24H");
    expect(fullBody).toContain("0 0 0 1 setcmykcolor");
    expect(fullBody).toContain("12mm x 12mm");
    expect(fullBody).toContain("~35%");
    expect(fullBody).toContain("LOCK_79");
    expect(fullBody).toContain("420");
    expect(fullBody).toContain("1,420");
    expect(fullBody).toContain("getecoback.com");
    expect(fullBody).toContain("AlpenVolt — Nomad 1500 LiFePO4");
    expect(fullBody).not.toContain("Unpublished Draft 5000");
    expect(fullBody.toLowerCase()).not.toContain("ecoflow");
    expect(fullBody).not.toContain("思格");

    // Also verify graceful empty/null DB compilation
    const statelessBody = await compileDynamicLlmsTxt({
      origin: "https://siteready.agiscorecard.com",
      db: null,
    });
    const statelessFull = await compileDynamicLlmsFullTxt({
      origin: "https://siteready.agiscorecard.com",
      db: null,
    });
    expect(statelessBody).toContain("](/eu-battery):");
    expect(statelessFull).toContain("2027-02-18");
  });

  it("verifies /[indexnow_key].txt in constant time with zero cookies and pushes filtered SMB URLs to IndexNow", async () => {
    expect(resolveIndexNowKey({})).toBe(DEFAULT_FALLBACK_INDEXNOW_KEY);
    expect(resolveIndexNowKey({ INDEXNOW_KEY: "a1b2c3d4e5f60718293a4b5c6d7e8f90" })).toBe(
      "a1b2c3d4e5f60718293a4b5c6d7e8f90"
    );

    const activeKey = "a1b2c3d4e5f60718293a4b5c6d7e8f90";
    const env = installSqlBackedDppTestEnv({
      APP_URL: "https://siteready.agiscorecard.com",
      INDEXNOW_KEY: activeKey,
    });

    // 1. Direct path match `/<32-hex>.txt` -> 200 zero-cookie body
    const okPathRes = await getIndexNowKeyTxt(
      new Request(`https://siteready.agiscorecard.com/${activeKey}.txt`)
    );
    expect(okPathRes.status).toBe(200);
    expect(okPathRes.headers.get("content-type")).toBe("text/plain; charset=utf-8");
    expect(okPathRes.headers.get("set-cookie")).toBeNull();
    expect(await okPathRes.text()).toBe(activeKey);

    // 2. Middleware rewrite query match `/[indexnow_key].txt?key=<32-hex>` -> 200
    const okRewriteRes = await getIndexNowKeyTxt(
      new Request(`https://siteready.agiscorecard.com/[indexnow_key].txt?key=${activeKey}`)
    );
    expect(okRewriteRes.status).toBe(200);
    expect(okRewriteRes.headers.get("set-cookie")).toBeNull();
    expect(await okRewriteRes.text()).toBe(activeKey);

    // 3. Mismatched key -> 404 zero-cookie
    const badRes = await getIndexNowKeyTxt(
      new Request("https://siteready.agiscorecard.com/deadbeefdeadbeefdeadbeefdeadbeef.txt")
    );
    expect(badRes.status).toBe(404);
    expect(badRes.headers.get("set-cookie")).toBeNull();

    // 4. pushUrlsToIndexNow dry-run makes zero network calls and strips Negative ICP URLs
    const forbiddenFetch = vi.fn();
    const drySummary = await pushUrlsToIndexNow({
      origin: "https://siteready.agiscorecard.com",
      key: activeKey,
      urls: [
        "/eu-battery/guides/de/lmt-ebike-battery-passport-2027",
        "https://siteready.agiscorecard.com/eu-battery/guides/de/lmt-ebike-battery-passport-2027",
        "https://siteready.agiscorecard.com/eu-battery/tools/gs1-battery-qr-checker",
        "https://siteready.agiscorecard.com/scorecard/eu-audit/ecoflow.com",
        "https://siteready.agiscorecard.com/scorecard/eu-audit/ankersolix.com",
      ],
      fetchFn: forbiddenFetch as unknown as typeof fetch,
      dryRun: true,
      nowIso: "2026-12-11T23:58:00.000Z",
    });

    expect(forbiddenFetch).not.toHaveBeenCalled();
    expect(drySummary.ok).toBe(true);
    expect(drySummary.dryRun).toBe(true);
    expect(drySummary.pushedCount).toBe(2);
    expect(drySummary.skippedNegativeIcpUrls).toHaveLength(2);

    // 5. Live push POSTs exact IndexNow payload and stamps seo_programmatic_pages.indexnow_pushed_at
    await env.DB_EU.prepare(
      `INSERT INTO seo_programmatic_pages
       (slug, cluster, locale, title, citation_capsule_80w, structured_table_json, faq_json, active)
       VALUES ('de/lmt-ebike-battery-passport-2027', 'BATTERY_CATEGORY_PLAYBOOK', 'de', 'DE Guide', 'Capsule', '{}', '[]', 1)`
    ).run();

    let capturedBody: Record<string, unknown> | null = null;
    const liveSummary = await pushUrlsToIndexNow({
      origin: "https://siteready.agiscorecard.com",
      key: activeKey,
      urls: ["/eu-battery/guides/de/lmt-ebike-battery-passport-2027"],
      db: env.DB_EU,
      slugs: ["de/lmt-ebike-battery-passport-2027"],
      nowIso: "2026-12-11T23:59:00.000Z",
      fetchFn: (async (_input: RequestInfo | URL, init?: RequestInit) => {
        capturedBody = JSON.parse(String(init?.body));
        return new Response("", { status: 202 });
      }) as typeof fetch,
    });

    expect(liveSummary.ok).toBe(true);
    expect(liveSummary.status).toBe(202);
    expect(liveSummary.updatedSlugsCount).toBe(1);
    expect(capturedBody).toEqual({
      host: "siteready.agiscorecard.com",
      key: activeKey,
      keyLocation: `https://siteready.agiscorecard.com/${activeKey}.txt`,
      urlList: [
        "https://siteready.agiscorecard.com/eu-battery/guides/de/lmt-ebike-battery-passport-2027",
      ],
    });

    const row = await env.DB_EU.prepare(
      "SELECT indexnow_pushed_at FROM seo_programmatic_pages WHERE slug = ?"
    )
      .bind("de/lmt-ebike-battery-passport-2027")
      .first<{ indexnow_pushed_at: string }>();
    expect(row?.indexnow_pushed_at).toBe("2026-12-11T23:59:00.000Z");
  });
});
