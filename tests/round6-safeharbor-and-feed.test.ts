import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  applySyncedGtmAuditSnapshot,
  buildThreeCutSmbDiagnostic,
  maskSafeHarborFindingDetail,
} from "@/app/(marketing)/scorecard/eu-audit/[domain]/eu-audit-model";
import { handleEuScorecardsSitemapGet } from "@/app/(marketing)/sitemap-eu-scorecards.xml/handler";
import * as scorecardOptOutModule from "@/app/api/public/scorecard-optout/route";
import {
  GET as getScorecardOptOut,
  POST as postScorecardOptOut,
} from "@/app/api/public/scorecard-optout/route";
import * as verifiedEcobackBrandsModule from "@/app/api/public/verified-ecoback-brands/route";
import {
  GET as getVerifiedEcobackBrands,
  OPTIONS as optionsVerifiedEcobackBrands,
} from "@/app/api/public/verified-ecoback-brands/route";
import {
  type DppCloudflareEnv,
  hmacSha256Hex,
  sha256Hex,
} from "@/lib/dpp/runtime";
import { middleware } from "@/middleware";
import {
  clearDppTestEnv,
  installSqlBackedDppTestEnv,
} from "./helpers/dpp-sql-env";

type GlobalWithOptOutFetch = typeof globalThis & {
  __SCORECARD_OPTOUT_FETCH__?: typeof fetch;
};

describe("Round-6 Track R2: Self-Serve Scorecard Safe-Harbor Opt-Out & Verified EcoBack German Directory Feed", () => {
  let env: DppCloudflareEnv;
  const ADMIN_SECRET = "gtm_admin_round6_secret_token_9912";
  const WEBHOOK_HMAC_SECRET = "resend_whsec_round6_hmac_secret_4481";

  beforeEach(() => {
    env = installSqlBackedDppTestEnv({
      APP_URL: "https://siteready.agiscorecard.com",
      PROD_BASE_URL: "https://siteready.agiscorecard.com",
      GTM_ADMIN_TOKEN: ADMIN_SECRET,
      RESEND_WEBHOOK_SECRET: WEBHOOK_HMAC_SECRET,
      NODE_ENV: "test",
    });
    delete (globalThis as GlobalWithOptOutFetch).__SCORECARD_OPTOUT_FETCH__;
  });

  afterEach(() => {
    delete (globalThis as GlobalWithOptOutFetch).__SCORECARD_OPTOUT_FETCH__;
    clearDppTestEnv();
    vi.restoreAllMocks();
  });

  async function seedLeadAndQueuedStep(params: {
    domain: string;
    brandName: string;
    subVertical?: "EBIKE" | "BALCONY_STORAGE" | "PORTABLE_POWER";
    entityRegion?: "CN_HK" | "DE_EU" | "OTHER";
    outreachChannel?: "EMAIL_AND_LINKEDIN" | "LINKEDIN_ONLY" | "BLOCKED";
    outreachStatus?:
      | "NEW"
      | "READY"
      | "SENT"
      | "WARM_VISITED"
      | "SAMPLE_DOWNLOADED"
      | "PAID_79"
      | "PAID_ANNUAL";
    flagshipSku?: string;
    enqueueJob?: boolean;
  }): Promise<void> {
    const now = "2026-12-11T10:00:00.000Z";
    await env.DB_EU.prepare(
      `INSERT INTO gtm_leads (
        domain,
        brand_name,
        legal_entity,
        entity_region,
        sub_vertical,
        contact_email,
        flagship_sku,
        audit_live_verified,
        outreach_channel,
        outreach_status,
        created_at,
        updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?)`
    )
      .bind(
        params.domain,
        params.brandName,
        `${params.brandName} GmbH`,
        params.entityRegion ?? "CN_HK",
        params.subVertical ?? "BALCONY_STORAGE",
        `founder@${params.domain}`,
        params.flagshipSku ?? `${params.brandName} 5120Wh`,
        params.outreachChannel ?? "EMAIL_AND_LINKEDIN",
        params.outreachStatus ?? "SENT",
        now,
        now
      )
      .run();

    if (params.enqueueJob) {
      await env.DB_EU.prepare(
        `INSERT INTO gtm_send_queue (
          queue_id,
          domain,
          recipient_email,
          step_type,
          subject,
          text_body,
          scheduled_for,
          status,
          created_at
        ) VALUES (?, ?, ?, 'WARM_NUDGE_DELAYED', 'Audit check', 'Plain text body', ?, 'QUEUED', ?)`
      )
        .bind(
          `q_${params.domain}_nudge`,
          params.domain,
          `founder@${params.domain}`,
          "2026-12-11T16:00:00.000Z",
          now
        )
        .run();
    }
  }

  it("enforces strict Next.js 15 App Router route.ts export purity on both new endpoints", () => {
    expect(Object.keys(scorecardOptOutModule).sort()).toEqual([
      "GET",
      "POST",
      "dynamic",
    ]);
    expect(Object.keys(verifiedEcobackBrandsModule).sort()).toEqual([
      "GET",
      "OPTIONS",
      "dynamic",
    ]);
  });

  it("serves zero-cookie, noindex self-serve GET instructions with ZERO outbound network calls", async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockRejectedValue(
      new Error("Outbound fetch must NEVER fire on passive GET instructions")
    );
    (globalThis as GlobalWithOptOutFetch).__SCORECARD_OPTOUT_FETCH__ = fetchSpy;

    const res = await getScorecardOptOut(
      new Request(
        "https://siteready.agiscorecard.com/api/public/scorecard-optout?domain=alpenspeicher-energy.de",
        {
          headers: {
            Accept: "text/html,application/xhtml+xml",
          },
        }
      )
    );

    expect(res.status).toBe(200);
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("cache-control")).toBe("no-store");

    const html = await res.text();
    expect(html).toContain("alpenspeicher-energy.de");
    expect(html).toContain("SiteReady-OptOut: true");
    expect(html).toContain('<form method="POST"');

    const existingOptOut = await env.DB_EU.prepare(
      "SELECT domain FROM gtm_public_optouts WHERE domain = ?"
    )
      .bind("alpenspeicher-energy.de")
      .first();
    expect(existingOptOut).toBeNull();
  });

  it("verifies HMAC_LINK opt-out tokens (both scorecard-optout and gtm-unsub prefixes) and updates all 4 D1 tables", async () => {
    await seedLeadAndQueuedStep({
      domain: "voltwerk-mobility.de",
      brandName: "VoltWerk Mobility",
      subVertical: "EBIKE",
      enqueueJob: true,
    });

    const optoutToken = await hmacSha256Hex(
      WEBHOOK_HMAC_SECRET,
      "gtm-scorecard-optout:v1:voltwerk-mobility.de"
    );

    const res = await getScorecardOptOut(
      new Request(
        `https://siteready.agiscorecard.com/api/public/scorecard-optout?domain=https://VoltWerk-Mobility.de/shop&token=${optoutToken}`,
        {
          headers: { Accept: "application/json" },
        }
      )
    );

    expect(res.status).toBe(200);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(res.headers.get("cache-control")).toBe("no-store");

    const body = (await res.json()) as {
      ok: boolean;
      domain: string;
      verification_method: string;
      cancelled_queued_count: number;
    };
    expect(body.ok).toBe(true);
    expect(body.domain).toBe("voltwerk-mobility.de");
    expect(body.verification_method).toBe("HMAC_LINK");
    expect(body.cancelled_queued_count).toBe(1);

    const optOutRow = await env.DB_EU.prepare(
      "SELECT domain, verification_method FROM gtm_public_optouts WHERE domain = ?"
    )
      .bind("voltwerk-mobility.de")
      .first<{ domain: string; verification_method: string }>();
    expect(optOutRow).toEqual({
      domain: "voltwerk-mobility.de",
      verification_method: "HMAC_LINK",
    });

    const supRow = await env.DB_EU.prepare(
      "SELECT email_or_domain, reason FROM gtm_suppressions WHERE email_or_domain = ?"
    )
      .bind("voltwerk-mobility.de")
      .first<{ email_or_domain: string; reason: string }>();
    expect(supRow).toEqual({
      email_or_domain: "voltwerk-mobility.de",
      reason: "UNSUBSCRIBE",
    });

    const queueRow = await env.DB_EU.prepare(
      "SELECT status FROM gtm_send_queue WHERE queue_id = ?"
    )
      .bind("q_voltwerk-mobility.de_nudge")
      .first<{ status: string }>();
    expect(queueRow?.status).toBe("SKIPPED_UNSUB");

    const leadRow = await env.DB_EU.prepare(
      "SELECT outreach_channel FROM gtm_leads WHERE domain = ?"
    )
      .bind("voltwerk-mobility.de")
      .first<{ outreach_channel: string }>();
    expect(leadRow?.outreach_channel).toBe("BLOCKED");

    // Also verify compatibility with `gtm-unsub:v1:<domain>` HMAC tokens via POST
    await seedLeadAndQueuedStep({
      domain: "nordvelo-bikes.de",
      brandName: "NordVelo Bikes",
      subVertical: "EBIKE",
      enqueueJob: true,
    });
    const unsubDomainSig = await hmacSha256Hex(
      WEBHOOK_HMAC_SECRET,
      "gtm-unsub:v1:nordvelo-bikes.de"
    );
    const postRes = await postScorecardOptOut(
      new Request(
        "https://siteready.agiscorecard.com/api/public/scorecard-optout",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            domain: "nordvelo-bikes.de",
            sig: unsubDomainSig,
          }),
        }
      )
    );
    expect(postRes.status).toBe(200);
    const postJson = (await postRes.json()) as {
      ok: boolean;
      verification_method: string;
    };
    expect(postJson.ok).toBe(true);
    expect(postJson.verification_method).toBe("HMAC_LINK");
  });

  it("verifies self-serve ROBOTS_TXT opt-out (SiteReady-OptOut: true & User-agent: SiteReady) via single bounded fetch", async () => {
    await seedLeadAndQueuedStep({
      domain: "rheinkraft-balkon.de",
      brandName: "RheinKraft Balkon",
      subVertical: "BALCONY_STORAGE",
      enqueueJob: true,
    });

    const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (input, init) => {
      expect(String(input)).toBe("https://rheinkraft-balkon.de/robots.txt");
      expect(init?.redirect).toBe("manual");
      return new Response(
        "User-agent: *\nAllow: /\n\n# Owner unlist directive\nSiteReady-OptOut: true\n",
        { status: 200, headers: { "Content-Type": "text/plain" } }
      );
    });
    (globalThis as GlobalWithOptOutFetch).__SCORECARD_OPTOUT_FETCH__ = fetchMock;

    const formBody = new URLSearchParams({
      domain: "rheinkraft-balkon.de",
      method: "robots_txt",
    }).toString();

    const res = await postScorecardOptOut(
      new Request(
        "https://siteready.agiscorecard.com/api/public/scorecard-optout",
        {
          method: "POST",
          headers: {
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "text/html",
          },
          body: formBody,
        }
      )
    );

    expect(res.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(res.headers.get("set-cookie")).toBeNull();
    expect(res.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    const html = await res.text();
    expect(html).toContain("rheinkraft-balkon.de Has Been Permanently Unlisted");
    expect(html).toContain("ROBOTS_TXT");

    const optOutRow = await env.DB_EU.prepare(
      "SELECT verification_method FROM gtm_public_optouts WHERE domain = ?"
    )
      .bind("rheinkraft-balkon.de")
      .first<{ verification_method: string }>();
    expect(optOutRow?.verification_method).toBe("ROBOTS_TXT");

    const queueRow = await env.DB_EU.prepare(
      "SELECT status FROM gtm_send_queue WHERE queue_id = ?"
    )
      .bind("q_rheinkraft-balkon.de_nudge")
      .first<{ status: string }>();
    expect(queueRow?.status).toBe("SKIPPED_UNSUB");

    // Also support GET ?verify_robots=1 with standard `User-agent: SiteReady` + `Disallow: /`
    (globalThis as GlobalWithOptOutFetch).__SCORECARD_OPTOUT_FETCH__ = vi
      .fn<typeof fetch>()
      .mockResolvedValue(
        new Response("User-agent: SiteReady\nDisallow: /\n", { status: 200 })
      );

    const getRobotsRes = await getScorecardOptOut(
      new Request(
        "https://siteready.agiscorecard.com/api/public/scorecard-optout?domain=elbe-cargo-velo.de&verify_robots=1",
        { headers: { Accept: "application/json" } }
      )
    );
    expect(getRobotsRes.status).toBe(200);
    const getRobotsJson = (await getRobotsRes.json()) as {
      ok: boolean;
      verification_method: string;
    };
    expect(getRobotsJson.ok).toBe(true);
    expect(getRobotsJson.verification_method).toBe("ROBOTS_TXT");
  });

  it("rejects missing/invalid tokens and unverified /robots.txt with HTTP 403 JSON and blocks SSRF hosts with HTTP 400", async () => {
    const fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
      new Response("User-agent: *\nDisallow: /admin\n", { status: 200 })
    );
    (globalThis as GlobalWithOptOutFetch).__SCORECARD_OPTOUT_FETCH__ = fetchSpy;

    // 1. API GET (Accept: application/json) missing token & missing verify_robots=1 -> 403 without outbound fetch
    const missingTokenApiRes = await getScorecardOptOut(
      new Request(
        "https://siteready.agiscorecard.com/api/public/scorecard-optout?domain=alpenspeicher-energy.de",
        { headers: { Accept: "application/json" } }
      )
    );
    expect(missingTokenApiRes.status).toBe(403);
    expect(missingTokenApiRes.headers.get("set-cookie")).toBeNull();
    expect(missingTokenApiRes.headers.get("x-robots-tag")).toBe("noindex, nofollow");
    expect(fetchSpy).not.toHaveBeenCalled();
    expect((await missingTokenApiRes.json()) as { ok: boolean }).toMatchObject({
      ok: false,
    });

    // 2. Invalid HMAC token -> 403
    const badHmacRes = await postScorecardOptOut(
      new Request(
        "https://siteready.agiscorecard.com/api/public/scorecard-optout",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            domain: "alpenspeicher-energy.de",
            token: "0".repeat(64),
          }),
        }
      )
    );
    expect(badHmacRes.status).toBe(403);
    expect(fetchSpy).not.toHaveBeenCalled();

    // 3. POST omitting token falls back to /robots.txt check and returns 403 when SiteReady-OptOut is absent
    const missingRobotsDirectiveRes = await postScorecardOptOut(
      new Request(
        "https://siteready.agiscorecard.com/api/public/scorecard-optout",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ domain: "alpenspeicher-energy.de" }),
        }
      )
    );
    expect(missingRobotsDirectiveRes.status).toBe(403);
    expect(fetchSpy).toHaveBeenCalledTimes(1);

    // 4. SSRF private IP / localhost targets rejected with 400 and zero extra network calls
    for (const badHost of [
      "localhost",
      "127.0.0.1",
      "169.254.169.254",
      "metadata.internal",
      "router.local",
    ]) {
      const ssrfRes = await postScorecardOptOut(
        new Request(
          "https://siteready.agiscorecard.com/api/public/scorecard-optout",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ domain: badHost, method: "robots_txt" }),
          }
        )
      );
      expect(ssrfRes.status).toBe(400);
    }
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it("supports constant-time ADMIN Bearer opt-out and rejects wrong Bearer credentials", async () => {
    await seedLeadAndQueuedStep({
      domain: "bavaria-powerpack.de",
      brandName: "Bavaria PowerPack",
      subVertical: "PORTABLE_POWER",
      enqueueJob: true,
    });

    const deniedRes = await postScorecardOptOut(
      new Request(
        "https://siteready.agiscorecard.com/api/public/scorecard-optout",
        {
          method: "POST",
          headers: {
            Authorization: "Bearer wrong_token_value",
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ domain: "bavaria-powerpack.de" }),
        }
      )
    );
    expect(deniedRes.status).toBe(403);

    const okRes = await postScorecardOptOut(
      new Request(
        "https://siteready.agiscorecard.com/api/public/scorecard-optout",
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${ADMIN_SECRET}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify({ domain: "bavaria-powerpack.de" }),
        }
      )
    );
    expect(okRes.status).toBe(200);
    expect(okRes.headers.get("set-cookie")).toBeNull();
    const payload = (await okRes.json()) as {
      ok: boolean;
      verification_method: string;
      cancelled_queued_count: number;
    };
    expect(payload).toMatchObject({
      ok: true,
      verification_method: "ADMIN",
      cancelled_queued_count: 1,
    });

    const row = await env.DB_EU.prepare(
      "SELECT verification_method FROM gtm_public_optouts WHERE domain = ?"
    )
      .bind("bavaria-powerpack.de")
      .first<{ verification_method: string }>();
    expect(row?.verification_method).toBe("ADMIN");
  });

  it("serves verified-ecoback-brands with active PRO_1499 & PAID_ANNUAL SMBs, zero-cookie German SVG badges, s-maxage=3600, and 0 leakage of giants, PAID_79, opted-out, or revoked/expired KV tenants", async () => {
    const now = "2026-12-11T12:00:00.000Z";

    // --- Seed Source 1 (dpp_tenants + dpp_models) ---
    // 1A. Valid active PRO_1499 Balcony Storage SMB (MUST BE INCLUDED)
    const activeProHash = await sha256Hex("lic_active_pro_alpen");
    await env.KV_LICENSES.put(
      `license:${activeProHash}`,
      JSON.stringify({
        tenant_id: "tnt_alpen_pro",
        license_key_hash: activeProHash,
        tier: "PRO_1499",
        status: "active",
        expires_at: "2027-12-31T23:59:59.000Z",
      })
    );
    await env.DB_EU.prepare(
      "INSERT INTO dpp_tenants (tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at) VALUES (?, ?, 'PRO_1499', ?, ?, ?, 1, ?)"
    )
      .bind(
        "tnt_alpen_pro",
        activeProHash,
        "id.alpenspeicher-energy.de",
        "AlpenSpeicher Energy GmbH",
        "https://alpenspeicher-energy.de/impressum",
        now
      )
      .run();
    await env.DB_EU.prepare(
      "INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, operator_confirmed, status, updated_at) VALUES (?, ?, ?, 'ITEM_DPP', ?, 1, 'PUBLISHED', ?)"
    )
      .bind(
        "mdl_alpen_5120",
        "tnt_alpen_pro",
        "04260000000011",
        JSON.stringify({
          brand_name: "AlpenSpeicher",
          model_name: "AlpenBlock 5120 LiFePO4",
          battery_category: "INDUSTRIAL_OVER_2KWH",
          de_store_utm_url:
            "https://alpenspeicher-energy.de/products/alpenblock-5120?utm_source=getecoback",
          public_fields: {
            energy_capacity_kwh: { value: 5.12, operator_confirmed: true },
            expected_cycle_life: {
              value: {
                cycles: 6500,
                reference_test: "IEC 62619",
                capacity_retention_pct: 80,
              },
              operator_confirmed: true,
            },
            chemistry: { value: "LiFePO4", operator_confirmed: true },
          },
        }),
        now
      )
      .run();
    await env.DB_EU.prepare(
      "INSERT INTO dpp_units (unit_id, model_id, gtin14, identifier_type, identifier_value, lifecycle_status, updated_at) VALUES (?, ?, ?, 'SERIAL', 'ALP-2027-001', 'ORIGINAL', ?)"
    )
      .bind("unt_alpen_1", "mdl_alpen_5120", "04260000000011", now)
      .run();

    // Also seed a matching PAID_ANNUAL row in gtm_leads for alpenspeicher-energy.de to verify deduplication!
    await seedLeadAndQueuedStep({
      domain: "alpenspeicher-energy.de",
      brandName: "AlpenSpeicher",
      subVertical: "BALCONY_STORAGE",
      entityRegion: "DE_EU",
      outreachChannel: "LINKEDIN_ONLY",
      outreachStatus: "PAID_ANNUAL",
      flagshipSku: "AlpenBlock 5120 LiFePO4",
    });

    // 1B. Revoked KV_LICENSES PRO_1499 tenant (MUST BE EXCLUDED even if gtm_leads has PAID_ANNUAL)
    const revokedProHash = await sha256Hex("lic_revoked_pro");
    await env.KV_LICENSES.put(
      `license:${revokedProHash}`,
      JSON.stringify({
        tenant_id: "tnt_revoked_pro",
        license_key_hash: revokedProHash,
        tier: "PRO_1499",
        status: "revoked",
      })
    );
    await env.DB_EU.prepare(
      "INSERT INTO dpp_tenants (tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at) VALUES (?, ?, 'PRO_1499', NULL, ?, ?, 0, ?)"
    )
      .bind(
        "tnt_revoked_pro",
        revokedProHash,
        "RevokedSolar GmbH",
        "https://revoked-solar-smb.de/impressum",
        now
      )
      .run();
    await env.DB_EU.prepare(
      "INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, operator_confirmed, status, updated_at) VALUES (?, ?, ?, 'ITEM_DPP', ?, 1, 'PUBLISHED', ?)"
    )
      .bind(
        "mdl_revoked_1",
        "tnt_revoked_pro",
        "04260000000028",
        JSON.stringify({
          brand_name: "RevokedSolar",
          model_name: "RevokedPack 3000",
          battery_category: "INDUSTRIAL_OVER_2KWH",
          public_fields: {
            energy_capacity_kwh: { value: 3.0, operator_confirmed: true },
          },
        }),
        now
      )
      .run();
    await seedLeadAndQueuedStep({
      domain: "revoked-solar-smb.de",
      brandName: "RevokedSolar",
      subVertical: "BALCONY_STORAGE",
      outreachStatus: "PAID_ANNUAL",
    });

    // 1C. Expired KV_LICENSES PRO_1499 tenant (expires_at <= now -> MUST BE EXCLUDED)
    const expiredProHash = await sha256Hex("lic_expired_pro");
    await env.KV_LICENSES.put(
      `license:${expiredProHash}`,
      JSON.stringify({
        tenant_id: "tnt_expired_pro",
        license_key_hash: expiredProHash,
        tier: "PRO_1499",
        status: "active",
        expires_at: "2025-01-01T00:00:00.000Z",
      })
    );
    await env.DB_EU.prepare(
      "INSERT INTO dpp_tenants (tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at) VALUES (?, ?, 'PRO_1499', NULL, ?, ?, 0, ?)"
    )
      .bind(
        "tnt_expired_pro",
        expiredProHash,
        "ExpiredVelo GmbH",
        "https://expired-velo-smb.de/impressum",
        now
      )
      .run();
    await env.DB_EU.prepare(
      "INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, operator_confirmed, status, updated_at) VALUES (?, ?, ?, 'ITEM_DPP', ?, 1, 'PUBLISHED', ?)"
    )
      .bind(
        "mdl_expired_1",
        "tnt_expired_pro",
        "04260000000035",
        JSON.stringify({
          brand_name: "ExpiredVelo",
          model_name: "ExpiredBike 720",
          battery_category: "LMT_EBIKE",
          public_fields: {
            energy_capacity_kwh: { value: 0.72, operator_confirmed: true },
          },
        }),
        now
      )
      .run();

    // 1D. LOCK_79 tenant (MUST BE EXCLUDED)
    const lock79Hash = await sha256Hex("lic_lock_79");
    await env.DB_EU.prepare(
      "INSERT INTO dpp_tenants (tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at) VALUES (?, ?, 'LOCK_79', NULL, ?, ?, 0, ?)"
    )
      .bind(
        "tnt_lock79",
        lock79Hash,
        "PreShip Cargo UG",
        "https://preship-cargo.de/impressum",
        now
      )
      .run();
    await env.DB_EU.prepare(
      "INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, operator_confirmed, status, updated_at) VALUES (?, ?, ?, 'ITEM_DPP', ?, 1, 'LOCKED_PRE_SHIPMENT', ?)"
    )
      .bind(
        "mdl_lock79_1",
        "tnt_lock79",
        "04260000000042",
        JSON.stringify({
          brand_name: "PreShip Cargo",
          model_name: "CargoPack 600",
          battery_category: "LMT_EBIKE",
        }),
        now
      )
      .run();

    // 1E. Negative ICP Giant in dpp_models (EcoFlow -> MUST BE EXCLUDED)
    const giantHash = await sha256Hex("lic_giant_trap");
    await env.DB_EU.prepare(
      "INSERT INTO dpp_tenants (tenant_id, license_key_hash, tier, custom_hostname, eu_operator_name, eu_operator_impressum_url, upgrade_credit_used, created_at) VALUES (?, ?, 'PRO_1499', NULL, ?, ?, 0, ?)"
    )
      .bind(
        "tnt_giant_trap",
        giantHash,
        "EcoFlow Europe",
        "https://de.ecoflow.com/impressum",
        now
      )
      .run();
    await env.DB_EU.prepare(
      "INSERT INTO dpp_models (model_id, tenant_id, gtin14, regulatory_mode, public_json, operator_confirmed, status, updated_at) VALUES (?, ?, ?, 'ITEM_DPP', ?, 1, 'PUBLISHED', ?)"
    )
      .bind(
        "mdl_giant_trap",
        "tnt_giant_trap",
        "04260000000059",
        JSON.stringify({
          brand_name: "EcoFlow",
          model_name: "Delta Pro",
          battery_category: "INDUSTRIAL_OVER_2KWH",
        }),
        now
      )
      .run();

    // --- Seed Source 2 (gtm_leads) ---
    // 2A. Active PAID_ANNUAL EBIKE SMB (MUST BE INCLUDED)
    await seedLeadAndQueuedStep({
      domain: "nordvelo-bikes.de",
      brandName: "NordVelo",
      subVertical: "EBIKE",
      entityRegion: "DE_EU",
      outreachChannel: "LINKEDIN_ONLY",
      outreachStatus: "PAID_ANNUAL",
      flagshipSku: "NordVelo Commuter 750Wh",
    });

    // 2B. Active PAID_ANNUAL PORTABLE_POWER SMB that will subsequently opt out (MUST BE INCLUDED before opt-out, EXCLUDED after)
    await seedLeadAndQueuedStep({
      domain: "hanse-powerstation.de",
      brandName: "HansePower",
      subVertical: "PORTABLE_POWER",
      outreachStatus: "PAID_ANNUAL",
      flagshipSku: "HanseGo 1500 LiFePO4",
    });

    // 2C. PAID_79 & Unpaid leads (MUST BE EXCLUDED)
    await seedLeadAndQueuedStep({
      domain: "transit-only-79.de",
      brandName: "TransitOnly79",
      subVertical: "EBIKE",
      outreachStatus: "PAID_79",
    });
    await seedLeadAndQueuedStep({
      domain: "warm-unpaid-ebike.de",
      brandName: "WarmUnpaidBike",
      subVertical: "EBIKE",
      outreachStatus: "SAMPLE_DOWNLOADED",
    });

    // 2D. Negative ICP Enterprise Giants in gtm_leads (ankersolix.com, sigenergy.com, disguised brand "Anker SOLIX") -> MUST BE EXCLUDED
    await seedLeadAndQueuedStep({
      domain: "ankersolix.com",
      brandName: "Anker SOLIX",
      subVertical: "BALCONY_STORAGE",
      outreachStatus: "PAID_ANNUAL",
    });
    await seedLeadAndQueuedStep({
      domain: "sigenergy.com",
      brandName: "Sigenergy 思格",
      subVertical: "BALCONY_STORAGE",
      outreachStatus: "PAID_ANNUAL",
    });
    await seedLeadAndQueuedStep({
      domain: "partner-shop-example.de",
      brandName: "Anker SOLIX Partner",
      subVertical: "BALCONY_STORAGE",
      outreachStatus: "PAID_ANNUAL",
    });

    // Check CORS OPTIONS preflight
    const optRes = await optionsVerifiedEcobackBrands();
    expect(optRes.status).toBe(204);
    expect(optRes.headers.get("access-control-allow-origin")).toBe("*");
    expect(optRes.headers.get("access-control-allow-methods")).toBe(
      "GET, OPTIONS"
    );
    expect(optRes.headers.get("cache-control")).toBe(
      "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400"
    );
    expect(optRes.headers.get("set-cookie")).toBeNull();

    // Check GET feed before opt-out
    const feedRes1 = await getVerifiedEcobackBrands();
    expect(feedRes1.status).toBe(200);
    expect(feedRes1.headers.get("set-cookie")).toBeNull();
    expect(feedRes1.headers.get("access-control-allow-origin")).toBe("*");
    expect(feedRes1.headers.get("cache-control")).toBe(
      "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400"
    );

    const json1 = (await feedRes1.json()) as {
      version: string;
      directory_title_de: string;
      count: number;
      brands: Array<{
        domain: string;
        brand: string;
        sub_vertical: string;
        flagship_sku: string;
        gtin14: string | null;
        capacity_kwh: number | null;
        cycle_life: number | null;
        chemistry: string | null;
        dpp_public_url: string | null;
        scorecard_url: string;
        de_store_utm_url: string;
        verified_at: string;
        badge: {
          label_de: string;
          label_en: string;
          zero_cookie: boolean;
          svg: string;
        };
      }>;
    };

    expect(json1.version).toBe("1.0");
    expect(json1.directory_title_de).toBe(
      "EU-Batterieverordnung 2027 & BFSG Geprüfte Marken"
    );

    const returnedDomains1 = json1.brands.map((b) => b.domain);
    expect(returnedDomains1).toEqual([
      "alpenspeicher-energy.de",
      "nordvelo-bikes.de",
      "hanse-powerstation.de",
    ]);
    expect(json1.count).toBe(3);

    // Verify rich DPP fields & German zero-cookie SVG badge on AlpenSpeicher
    const alpen = json1.brands.find(
      (b) => b.domain === "alpenspeicher-energy.de"
    )!;
    expect(alpen.brand).toBe("AlpenSpeicher");
    expect(alpen.sub_vertical).toBe("BALCONY_STORAGE");
    expect(alpen.flagship_sku).toBe("AlpenBlock 5120 LiFePO4");
    expect(alpen.gtin14).toBe("04260000000011");
    expect(alpen.capacity_kwh).toBe(5.12);
    expect(alpen.cycle_life).toBe(6500);
    expect(alpen.chemistry).toBe("LiFePO4");
    expect(alpen.dpp_public_url).toBe(
      "https://id.alpenspeicher-energy.de/01/04260000000011/21/ALP-2027-001"
    );
    expect(alpen.scorecard_url).toBe(
      "https://siteready.agiscorecard.com/scorecard/eu-audit/alpenspeicher-energy.de"
    );
    expect(alpen.badge.label_de).toBe(
      "EU-Batterieverordnung 2027 & BFSG Geprüft"
    );
    expect(alpen.badge.label_en).toBe(
      "EU Battery Reg 2027 & BFSG Verified"
    );
    expect(alpen.badge.zero_cookie).toBe(true);
    expect(alpen.badge.svg).toContain('<svg xmlns="http://www.w3.org/2000/svg"');
    expect(alpen.badge.svg).not.toContain("<script");

    // Verify zero Negative ICP / unpaid / LOCK_79 / revoked / expired leakage
    for (const forbidden of [
      "de.ecoflow.com",
      "ecoflow.com",
      "ankersolix.com",
      "sigenergy.com",
      "partner-shop-example.de",
      "revoked-solar-smb.de",
      "expired-velo-smb.de",
      "preship-cargo.de",
      "transit-only-79.de",
      "warm-unpaid-ebike.de",
    ]) {
      expect(returnedDomains1).not.toContain(forbidden);
    }

    // Now opt out `hanse-powerstation.de` via scorecard-optout and verify immediate exclusion from feed!
    const hanseToken = await hmacSha256Hex(
      WEBHOOK_HMAC_SECRET,
      "gtm-scorecard-optout:v1:hanse-powerstation.de"
    );
    const optOutRes = await postScorecardOptOut(
      new Request(
        "https://siteready.agiscorecard.com/api/public/scorecard-optout",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            domain: "hanse-powerstation.de",
            token: hanseToken,
          }),
        }
      )
    );
    expect(optOutRes.status).toBe(200);

    const feedRes2 = await getVerifiedEcobackBrands();
    const json2 = (await feedRes2.json()) as {
      count: number;
      brands: Array<{ domain: string }>;
    };
    expect(json2.brands.map((b) => b.domain)).toEqual([
      "alpenspeicher-energy.de",
      "nordvelo-bikes.de",
    ]);
    expect(json2.count).toBe(2);
  });

  it("masks raw vulnerable CSS selectors on unclaimed public views, hydrates Overlay/GEO snapshot signals, and removes opted-out domains from /sitemap-eu-scorecards.xml with X-Robots-Tag: noindex", async () => {
    // 1. Safe-Harbor masking strips raw CSS selector paths & raw HTML attribute payloads
    const masked = maskSafeHarborFindingDetail(
      'Unlabeled checkout input at #checkout-form > div.payment-row > input.card-email and <input id="billing_email" class="field__input" type="email"> violates WCAG 4.1.2'
    );
    expect(masked.masked).toBe(true);
    expect(masked.text).not.toContain("#checkout-form");
    expect(masked.text).not.toContain("billing_email");
    expect(masked.text).toContain("Safe-Harbor Masked");

    // 2. Snapshot fast-path (<2ms, skipLiveFetch: true) hydrates overlayBloat + aiShoppingBotStatus + masks findings
    const base = await buildThreeCutSmbDiagnostic("rhein-solar-shop.de", {
      skipLiveFetch: true,
    });
    expect(base.diagnostic).not.toBeNull();
    const enriched = applySyncedGtmAuditSnapshot(base.diagnostic!, {
      domain: "rhein-solar-shop.de",
      brand_name: "Rhein Solar",
      flagship_sku: "RS-5120",
      wcag_critical_count: 3,
      audit_snapshot_json: JSON.stringify({
        overlay_bloat_detected: {
          detected: true,
          vendors: ["UserWay"],
          estimated_annual_waste_usd: "~$490-$1,490/yr",
          script_matches: ["userway.org"],
        },
        ai_shopping_bot_status: {
          robots_txt_checked: true,
          blocked_bots: ["OAI-SearchBot", "PerplexityBot"],
          allows_all_ai_shopping_bots: false,
          has_product_jsonld: true,
          has_offers_jsonld: false,
          has_gtin_jsonld: false,
          status: "BOT_BLOCKED",
        },
        storefrontFindings: [
          {
            area: "Checkout",
            criterion: "WCAG 4.1.2",
            severity: "error",
            detail:
              "Missing label on form#cart-checkout > input.customer-phone in cart drawer",
          },
        ],
      }),
    });

    expect(enriched.cut1.safeHarborMasked).toBe(true);
    expect(enriched.cut1.storefrontFindings[0]?.detail).not.toContain(
      "form#cart-checkout"
    );
    expect(enriched.overlayBloat?.detected).toBe(true);
    expect(enriched.overlayBloat?.vendors).toEqual(["UserWay"]);
    expect(enriched.aiShoppingBotStatus?.status).toBe("BOT_BLOCKED");
    expect(enriched.aiShoppingBotStatus?.blockedBots).toContain("OAI-SearchBot");

    // 3. Seed two verified leads into gtm_leads, verify both appear in /sitemap-eu-scorecards.xml, then opt out one
    await seedLeadAndQueuedStep({
      domain: "listed-ebike-smb.de",
      brandName: "Listed Ebike",
      subVertical: "EBIKE",
      enqueueJob: false,
    });
    await seedLeadAndQueuedStep({
      domain: "unlist-me-ebike.de",
      brandName: "Unlist Me Ebike",
      subVertical: "EBIKE",
      enqueueJob: true,
    });

    const sitemapBefore = await (
      await handleEuScorecardsSitemapGet(
        new Request("https://siteready.agiscorecard.com/sitemap-eu-scorecards.xml")
      )
    ).text();
    expect(sitemapBefore).toContain("listed-ebike-smb.de");
    expect(sitemapBefore).toContain("unlist-me-ebike.de");

    // Middleware before opt-out does NOT attach X-Robots-Tag: noindex
    const mwBefore = await middleware(
      new NextRequest(
        "https://siteready.agiscorecard.com/scorecard/eu-audit/unlist-me-ebike.de"
      )
    );
    expect(mwBefore.headers.get("x-robots-tag")).toBeNull();

    // Execute self-serve HMAC opt-out
    const token = await hmacSha256Hex(
      WEBHOOK_HMAC_SECRET,
      "gtm-scorecard-optout:v1:unlist-me-ebike.de"
    );
    const optRes = await postScorecardOptOut(
      new Request("https://siteready.agiscorecard.com/api/public/scorecard-optout", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ domain: "unlist-me-ebike.de", token }),
      })
    );
    expect(optRes.status).toBe(200);

    // Sitemap immediately excludes unlist-me-ebike.de while retaining listed-ebike-smb.de
    const sitemapAfter = await (
      await handleEuScorecardsSitemapGet(
        new Request("https://siteready.agiscorecard.com/sitemap-eu-scorecards.xml")
      )
    ).text();
    expect(sitemapAfter).toContain("listed-ebike-smb.de");
    expect(sitemapAfter).not.toContain("unlist-me-ebike.de");

    // Middleware now serves HTTP header `X-Robots-Tag: noindex` on `/scorecard/eu-audit/unlist-me-ebike.de`
    const mwAfter = await middleware(
      new NextRequest(
        "https://siteready.agiscorecard.com/scorecard/eu-audit/unlist-me-ebike.de"
      )
    );
    expect(mwAfter.headers.get("x-robots-tag")).toBe("noindex");
  });
});
