#!/usr/bin/env node
/**
 * SiteReady AI — Master Unattended Autonomous GTM Cycle (`tools/gtm/run-autonomous-cycle.mjs`)
 *
 * Unifies the 3 unattended daily operational slots (`UTC+8`):
 * - Slot 1 (`06:30 UTC+8` — `--slot discovery`):
 *   1. Discovers German/EU SMB battery storefronts (`discoverDeSmbSeeds`) enforcing `<1ms`
 *      Negative ICP exclusion (`ecoflow.com`, `ankersolix.com`, `sigenergy.com` / `思格`, etc.).
 *   2. Harvests statutory jurisdiction & commercial buyer contacts (`harvestSmbContacts`).
 *   3. Statutory UWG § 7 Partition:
 *      - `CN_HK` exporters with valid buyer emails -> staggered `INITIAL_CNY_AUDIT` (`< 180` chars,
 *        single link `?domain=&sku=&lock_mode=pre_cny`) across `09:00–18:00 UTC+8` working hours
 *        with `5–22` min random jitter into `gtm_send_queue`.
 *      - `DE_EU` domestic European entities (`GmbH`, `UG`, `B.V.`) -> NEVER enter `gtm_send_queue`
 *        (`enqueuedDeEuCount === 0` invariant!); routed strictly to `/sitemap-eu-scorecards.xml`
 *        and IndexNow batch organic discovery.
 * - Slot 2 (`09:00–18:00 UTC+8` hourly — `--slot dispatch`):
 *   Invokes `auto-dispatcher.mjs` (or built-in compatible fallback) honoring `system_paused === 0`,
 *   daily warm-up ramp (`10 -> 16 -> 24 -> 32 -> 40`), sub-vertical weights, live-200 verification,
 *   `PAID_*` auto-skip, and zero external calls in `--dry-run`.
 * - Slot 3 (`22:00 UTC+8` — `--slot governance`):
 *   Evaluates IC cohort stop-loss (`evaluateAllCohortsStopLoss` / `runDailyFunnelDigest`) and
 *   automatically down-weights any red-light `sub_vertical` (`EBIKE`, `BALCONY_STORAGE`,
 *   `PORTABLE_POWER`) to `20` in `gtm_autonomy_state`.
 */

import crypto from "node:crypto";
import dns from "node:dns";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { parseArgs } from "node:util";
import { fileURLToPath } from "node:url";

try {
  dns.setDefaultResultOrder("ipv4first");
  if (typeof net.setDefaultAutoSelectFamily === "function") {
    net.setDefaultAutoSelectFamily(false);
  }
} catch {
  // Ignore if unsupported in custom runtime
}
import { checkEnterpriseDenylistSync } from "../siteready-lead-radar/qualify-smb-target.mjs";
import {
  DEFAULT_PROD_BASE_URL,
  buildPreCnyAuditUrl,
  compactSkuSlug,
  extractUrlsFromText,
  verifyLiveAuditScorecard,
} from "./compile-outreach-pack.mjs";
import {
  FLAG_HOOK_DELIVERABILITY_FAIL,
  FLAG_OFFER_TRUST_FRICTION,
  evaluateAllCohortsStopLoss,
  runDailyFunnelDigest,
} from "./daily-funnel-digest.mjs";
import {
  createDryRunSeedStorefrontFetchFn,
  discoverDeSmbSeeds,
  fetchKnownDomainsFromTelemetry,
} from "./discover-de-seeds.mjs";
import { extractDomainFromEmailOrHost } from "./email-decoder.mjs";
import {
  harvestSmbContacts,
  isBlockedEuRepDomain,
  isBlockedNonBuyerEmail,
} from "./harvest-smb-contacts.mjs";
import {
  COO_HOOK_KEYS,
  DEFAULT_GTM_OPS_CONFIG,
  enforceSeasonalHookWeightCaps,
  readOpsConfigFromDb,
} from "./run-autonomous-coo.mjs";
import { sendReliableTelegram } from "./telegram-reliable.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MIGRATIONS_DIR = path.resolve(__dirname, "../../migrations");

export const VALID_CYCLE_SLOTS = Object.freeze([
  "discovery",
  "dispatch",
  "governance",
  "all",
]);

export const FORBIDDEN_OUTREACH_DOMAINS = Object.freeze(["agiscorecard.com"]);
export const DEFAULT_DRY_RUN_FROM_EMAIL = "audit@mail.siteready-eu.com";
export const RED_LIGHT_DOWNWEIGHT_VALUE = 20;
export const DEFAULT_VERTICAL_WEIGHT = 100;

const STATUS_RANK = Object.freeze({
  NEW: 0,
  READY: 1,
  SENT: 2,
  WARM_VISITED: 3,
  SAMPLE_DOWNLOADED: 4,
  PAID_79: 5,
  PAID_ANNUAL: 6,
});

/**
 * Validates `OUTREACH_FROM_EMAIL` (and optional `OUTREACH_SENDER_DOMAIN`) before ANY slot executes.
 * Unconditionally aborts non-zero if `agiscorecard.com` or `*.agiscorecard.com` is used (even in `--dry-run`).
 */
export function validateOutreachFromEmailOrThrow(rawFromEmail, options = {}) {
  const dryRun = Boolean(options.dryRun);
  const rawInput = String(rawFromEmail ?? "").trim();
  const fallbackSenderDomain = String(
    options.outreachSenderDomain ?? process.env.OUTREACH_SENDER_DOMAIN ?? ""
  )
    .trim()
    .toLowerCase();

  // Check OUTREACH_SENDER_DOMAIN even if OUTREACH_FROM_EMAIL is empty
  if (fallbackSenderDomain) {
    const cleanFallback = extractDomainFromEmailOrHost(fallbackSenderDomain) || fallbackSenderDomain;
    for (const forbidden of FORBIDDEN_OUTREACH_DOMAINS) {
      if (cleanFallback === forbidden || cleanFallback.endsWith(`.${forbidden}`)) {
        const err = new Error(
          `FORBIDDEN_SENDER_DOMAIN: OUTREACH_SENDER_DOMAIN="${fallbackSenderDomain}" is blocked. Primary domain "${forbidden}" must NEVER be used for outreach.`
        );
        err.code = "FORBIDDEN_SENDER_DOMAIN";
        throw err;
      }
    }
  }

  if (!rawInput) {
    if (dryRun) {
      return {
        fromHeader: DEFAULT_DRY_RUN_FROM_EMAIL,
        email: DEFAULT_DRY_RUN_FROM_EMAIL,
        senderDomain: "mail.siteready-eu.com",
      };
    }
    const err = new Error(
      "OUTREACH_FROM_EMAIL is required outside --dry-run (e.g. audit@mail.siteready-eu.com, never agiscorecard.com)."
    );
    err.code = "MISSING_OUTREACH_FROM_EMAIL";
    throw err;
  }

  const angleMatch = rawInput.match(/<([^<>]+)>/);
  const candidateAddr = (angleMatch ? angleMatch[1] : rawInput).trim().toLowerCase();

  // Catch bare `agiscorecard.com` or `*.agiscorecard.com` even if malformed without `@`
  const bareDomainCheck = candidateAddr.includes("@")
    ? candidateAddr.split("@").pop().trim()
    : candidateAddr;

  for (const forbidden of FORBIDDEN_OUTREACH_DOMAINS) {
    if (
      bareDomainCheck === forbidden ||
      bareDomainCheck.endsWith(`.${forbidden}`) ||
      rawInput.toLowerCase().includes(`@${forbidden}`) ||
      rawInput.toLowerCase().includes(`.${forbidden}`)
    ) {
      const err = new Error(
        `FORBIDDEN_SENDER_DOMAIN: OUTREACH_FROM_EMAIL="${rawInput}" uses "${forbidden}". Primary fleet domain (and subdomains) must NEVER be used for cold outreach.`
      );
      err.code = "FORBIDDEN_SENDER_DOMAIN";
      throw err;
    }
  }

  const atIndex = candidateAddr.indexOf("@");
  const localPart = atIndex > 0 ? candidateAddr.slice(0, atIndex).trim() : "";
  const domainPart =
    atIndex > 0 ? candidateAddr.slice(atIndex + 1).replace(/\.+$/, "").trim() : "";

  if (
    !localPart ||
    !domainPart ||
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/.test(
      domainPart
    )
  ) {
    const err = new Error(
      `INVALID_OUTREACH_FROM_EMAIL: "${rawInput}" is not a valid sender email address.`
    );
    err.code = "INVALID_OUTREACH_FROM_EMAIL";
    throw err;
  }

  return {
    fromHeader: rawInput,
    email: `${localPart}@${domainPart}`,
    senderDomain: domainPart,
  };
}

/**
 * Creates a D1-compatible SQLite wrapper around Node 22 `DatabaseSync` so CLI dry-runs and
 * tests execute against identical `0001` + `0002` + `0003` SQL schemas.
 */
export function createEphemeralSqliteD1Adapter() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    sqlite.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"));
  }
  return wrapDatabaseAsD1(sqlite);
}

export function wrapDatabaseAsD1(rawDb) {
  if (!rawDb) return null;
  // Already a D1DatabaseLike (`SqliteD1Adapter` or Cloudflare D1 binding)
  if (typeof rawDb.prepare === "function" && !(rawDb instanceof DatabaseSync)) {
    return rawDb;
  }

  const sqlite = rawDb;
  const normalizeValue = (v) => {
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

  return {
    sqlite,
    prepare(query) {
      let bound = [];
      const stmt = {
        bind(...values) {
          bound = values;
          return stmt;
        },
        async first(colName) {
          const row = sqlite.prepare(query).get(...bound.map(normalizeValue));
          if (!row) return null;
          if (colName) return row[colName] ?? null;
          return row;
        },
        async all() {
          const trimmed = query.trim().toUpperCase();
          const prepared = sqlite.prepare(query);
          if (trimmed.startsWith("SELECT") || trimmed.includes("RETURNING")) {
            const rows = prepared.all(...bound.map(normalizeValue));
            return { results: rows, success: true, meta: { changes: 0 } };
          }
          const res = prepared.run(...bound.map(normalizeValue));
          return {
            results: [],
            success: true,
            meta: {
              changes: Number(res.changes),
              last_row_id: Number(res.lastInsertRowid),
            },
          };
        },
        async run() {
          const res = sqlite.prepare(query).run(...bound.map(normalizeValue));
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
    },
    async batch(statements) {
      sqlite.exec("BEGIN;");
      try {
        const out = [];
        for (const s of statements) {
          out.push(await s.all());
        }
        sqlite.exec("COMMIT;");
        return out;
      } catch (err) {
        sqlite.exec("ROLLBACK;");
        throw err;
      }
    },
    async exec(query) {
      const start = Date.now();
      sqlite.exec(query);
      return { count: 1, duration: Date.now() - start };
    },
  };
}

/**
 * Generates staggered `scheduled_for` ISO timestamps strictly inside `09:00–18:00 UTC+8`
 * (`01:00–10:00 UTC`) working hours with randomized `5–22` minute jitter spacing.
 */
export function buildStaggeredWorkingHoursSchedule({
  count,
  nowIso = new Date().toISOString(),
  randomFn = Math.random,
}) {
  if (!count || count <= 0) return [];

  const UTC8_OFFSET_MS = 8 * 60 * 60 * 1000;
  const parsedNowMs = Date.parse(nowIso);
  const baseNowMs = Number.isFinite(parsedNowMs) ? parsedNowMs : Date.now();

  const utc8Now = new Date(baseNowMs + UTC8_OFFSET_MS);
  let year = utc8Now.getUTCFullYear();
  let month = utc8Now.getUTCMonth();
  let day = utc8Now.getUTCDate();
  const hourUtc8 = utc8Now.getUTCHours();

  if (hourUtc8 >= 18) {
    day += 1;
  }

  const getWindowBoundsUtcMs = (y, m, d) => {
    // 08:00 UTC+8 === 00:00 UTC; 18:00 UTC+8 === 10:00 UTC
    const startUtcMs = Date.UTC(y, m, d, 0, 0, 0, 0);
    const endUtcMs = Date.UTC(y, m, d, 10, 0, 0, 0);
    return { startUtcMs, endUtcMs };
  };

  let { startUtcMs, endUtcMs } = getWindowBoundsUtcMs(year, month, day);
  let cursorMs = Math.max(startUtcMs, baseNowMs);

  // Initial offset 1..6 min at window boundary so the 08:07 UTC+8 dispatch picks up immediately; clamp if rolling past 18:00 UTC+8
  const firstJitterMs = Math.round((1 + randomFn() * 5) * 60_000);
  if (cursorMs + firstJitterMs > endUtcMs) {
    day += 1;
    ({ startUtcMs, endUtcMs } = getWindowBoundsUtcMs(year, month, day));
    cursorMs = startUtcMs + firstJitterMs;
  } else {
    cursorMs += firstJitterMs;
  }

  const scheduleIsos = [];
  for (let i = 0; i < count; i += 1) {
    if (i > 0) {
      // Strict 5..22 minute spacing between consecutive items
      const spacingMinutes = 5 + randomFn() * 17;
      const spacingMs = Math.max(5 * 60_000, Math.min(22 * 60_000, Math.round(spacingMinutes * 60_000)));
      if (cursorMs + spacingMs > endUtcMs) {
        day += 1;
        ({ startUtcMs, endUtcMs } = getWindowBoundsUtcMs(year, month, day));
        cursorMs = startUtcMs + Math.round((1 + randomFn() * 5) * 60_000);
      } else {
        cursorMs += spacingMs;
      }
    }
    scheduleIsos.push(new Date(cursorMs).toISOString());
  }

  return scheduleIsos;
}

function selectWeightedHookDeterministicForCycle(weights, seedDomain) {
  const wCny = Math.max(0, Number(weights?.cny_print) || 0);
  const wBfsg = Math.max(0, Number(weights?.bfsg_risk) || 0);
  const wEco = Math.max(0, Number(weights?.ecoback_de) || 0);
  const total = wCny + wBfsg + wEco;
  if (total <= 0) return "cny_print";

  let hash = 2166136261;
  const s = String(seedDomain || "");
  for (let i = 0; i < s.length; i += 1) {
    hash ^= s.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const bucket = (hash >>> 0) % total;
  if (bucket < wCny) return "cny_print";
  if (bucket < wCny + wBfsg) return "bfsg_risk";
  return "ecoback_de";
}

/**
 * Builds a `< 180` character plain-text, single-link `INITIAL_CNY_AUDIT` payload for a `CN_HK` lead,
 * reading live `active_hook_weights` from `gtm_ops_config` and stamping `&h=<hook>` on the audit link.
 */
export function buildInitialCnyAuditQueueItem(
  lead,
  {
    prodBaseUrl = DEFAULT_PROD_BASE_URL,
    scheduledFor,
    activeHookWeights = null,
    hookAngle = null,
    nowIso = undefined,
  } = {}
) {
  const domain = String(lead.domain || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//i, "")
    .split("/")[0]
    .split(":")[0]
    .replace(/\.+$/, "");

  if (!domain || checkEnterpriseDenylistSync(domain).blocked) {
    return null;
  }

  // Statutory UWG § 7 hard invariant: NEVER build a cold email queue item for `DE_EU`
  if (String(lead.entity_region || "").toUpperCase() === "DE_EU") {
    return null;
  }

  if (String(lead.entity_region || "").toUpperCase() !== "CN_HK") {
    return null;
  }

  const email = String(lead.contact_email || "").trim().toLowerCase();
  if (!email || !email.includes("@")) return null;
  if (isBlockedEuRepDomain(email) || isBlockedNonBuyerEmail(email)) return null;
  const emailDomain = extractDomainFromEmailOrHost(email);
  if (!emailDomain || checkEnterpriseDenylistSync(emailDomain).blocked) return null;

  let resolvedHook = null;
  if (hookAngle && COO_HOOK_KEYS.includes(hookAngle)) {
    resolvedHook = hookAngle;
  } else if (activeHookWeights && typeof activeHookWeights === "object") {
    const isPinnedLock =
      Number(activeHookWeights.cny_print) === 100 ||
      Number(activeHookWeights.bfsg_risk) === 100 ||
      Number(activeHookWeights.ecoback_de) === 100;
    const effectiveWeights = isPinnedLock
      ? activeHookWeights
      : enforceSeasonalHookWeightCaps(activeHookWeights, nowIso).weights;
    resolvedHook = selectWeightedHookDeterministicForCycle(effectiveWeights, domain);
  }

  const cohortBucket =
    lead.cohort_track === "PURE_DIGITAL_30" || lead.cohort_bucket === "digital_30"
      ? "digital_30"
      : "battery_70";
  const wcagCount = Math.max(1, Number(lead.wcag_critical_count ?? 3));
  let skuSlug = compactSkuSlug(lead.flagship_sku || "DPP-SKU1", 10);
  let singleUrl = buildPreCnyAuditUrl(prodBaseUrl, domain, skuSlug, 10, {
    hookAngle: resolvedHook,
    cohortBucket,
    hookId: resolvedHook || "cny_print",
    medium: "email",
  });
  const stripUtm = (s) =>
    String(s).replace(/https?:\/\/[^\s<>"')]+/gi, (u) => {
      try {
        const p = new URL(u);
        for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"]) {
          p.searchParams.delete(k);
        }
        return p.toString();
      } catch {
        return u;
      }
    });
  if (stripUtm(singleUrl).length > 136) {
    skuSlug = compactSkuSlug(lead.flagship_sku || "SKU1", 4);
    singleUrl = buildPreCnyAuditUrl(prodBaseUrl, domain, skuSlug, 4, {
      hookAngle: resolvedHook,
      cohortBucket,
      hookId: resolvedHook || "cny_print",
      medium: "email",
    });
  }

  let candidatePrefixes;
  let subject;
  if (resolvedHook === "bfsg_risk") {
    candidatePrefixes = [
      `[${skuSlug}]检出${wcagCount}处德国BFSG与2/18欧盟电池QR缺陷；$79锁自有域CMYK K100: `,
      `[${skuSlug}]${wcagCount}处德国BFSG与2/18电池QR缺陷；$79锁自有域CMYK: `,
      `${wcagCount}处德国BFSG与2/18电池QR缺陷；$79锁CMYK K100: `,
      `德国BFSG(${wcagCount}处缺陷)&2/18欧标QR($79锁版): `,
    ];
    subject = `[GS1 / EU 2023/1542] Technical Pre-Check & QR Readiness Report for ${domain} (${skuSlug} · ${wcagCount} BFSG findings)`;
  } else if (resolvedHook === "ecoback_de") {
    candidatePrefixes = [
      `[${skuSlug}]测出${wcagCount}处BFSG缺陷；$79锁2/18欧标CMYK QR并预备EcoBack德国计算器导流: `,
      `[${skuSlug}]${wcagCount}处BFSG缺陷；$79锁2/18欧标QR+EcoBack德国导流: `,
      `${wcagCount}处BFSG缺陷；$79锁2/18欧标QR+EcoBack德国导流: `,
      `2/18欧标QR($79锁版)+EcoBack德国导流: `,
    ];
    subject = `[GS1 / EU 2023/1542] Technical Pre-Check & QR Readiness Report for ${domain} (${skuSlug} · EcoBack DE)`;
  } else {
    candidatePrefixes = [
      `[${skuSlug}]测出${wcagCount}处BFSG缺陷；2/6春节印厂前$79锁2/18欧盟电池QR自有域CMYK K100: `,
      `[${skuSlug}]${wcagCount}处BFSG缺陷；2/6春节印厂前$79锁2/18欧标QR(CMYK): `,
      `${wcagCount}处BFSG缺陷；2/6春节印厂前$79锁2/18欧标QR(CMYK): `,
      `2/6春节印厂前$79锁2/18欧标QR(${wcagCount}处缺陷): `,
      `2/6锁2/18欧标QR($79CMYK): `,
    ];
    subject = `[GS1 / EU 2023/1542] Technical Pre-Check & QR Readiness Report for ${domain} (${skuSlug} · ${wcagCount} BFSG findings)`;
  }

  let textBody = "";
  for (const prefix of candidatePrefixes) {
    const candidate = `${prefix}${singleUrl}`;
    const netCandidate = stripUtm(candidate);
    if (netCandidate.length < 180 && Array.from(netCandidate).length < 180) {
      textBody = candidate;
      break;
    }
  }

  if (!textBody) {
    throw new Error(`INITIAL_CNY_AUDIT body exceeded 180 net chars for domain "${domain}".`);
  }

  const urls = extractUrlsFromText(textBody);
  if (urls.length !== 1) {
    throw new Error(`INITIAL_CNY_AUDIT single-link invariant failed for "${domain}".`);
  }

  return {
    queue_id: `q_init_${crypto.randomUUID()}`,
    domain,
    recipient_email: email,
    step_type: "INITIAL_CNY_AUDIT",
    subject,
    text_body: textBody,
    scheduled_for: scheduledFor,
    ...(resolvedHook ? { hook_angle: resolvedHook } : {}),
  };
}

function normalizeCleanDomain(rawDomain) {
  return String(rawDomain || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//i, "")
    .split("/")[0]
    .split(":")[0]
    .replace(/\.+$/, "");
}

async function upsertHarvestedLeadsInDb(db, leads, nowIso) {
  let upserted = 0;
  for (const lead of leads) {
    const domain = normalizeCleanDomain(lead.domain);
    if (!domain || checkEnterpriseDenylistSync(domain).blocked) continue;

    const existing = await db
      .prepare("SELECT outreach_status, audit_live_verified, created_at FROM gtm_leads WHERE domain = ?")
      .bind(domain)
      .first();

    const incomingStatus = String(lead.outreach_status || "READY").toUpperCase();
    const existingStatus = existing?.outreach_status
      ? String(existing.outreach_status).toUpperCase()
      : null;

    const resolvedStatus =
      existingStatus && (STATUS_RANK[existingStatus] ?? 0) > (STATUS_RANK[incomingStatus] ?? 0)
        ? existingStatus
        : incomingStatus;

    const entityRegion =
      lead.entity_region === "CN_HK" || lead.entity_region === "DE_EU"
        ? lead.entity_region
        : "OTHER";
    const subVertical =
      lead.sub_vertical === "EBIKE" ||
      lead.sub_vertical === "BALCONY_STORAGE" ||
      lead.sub_vertical === "PORTABLE_POWER"
        ? lead.sub_vertical
        : "EBIKE";

    // Enforce statutory UWG § 7 on persisted `DE_EU` leads
    const contactEmail = entityRegion === "DE_EU" ? null : lead.contact_email ?? null;
    const emailRole = entityRegion === "DE_EU" ? null : lead.email_role ?? null;
    const outreachChannel =
      entityRegion === "DE_EU"
        ? "LINKEDIN_ONLY"
        : lead.outreach_channel === "EMAIL_AND_LINKEDIN" ||
            lead.outreach_channel === "LINKEDIN_ONLY" ||
            lead.outreach_channel === "BLOCKED"
          ? lead.outreach_channel
          : contactEmail
            ? "EMAIL_AND_LINKEDIN"
            : "LINKEDIN_ONLY";

    const auditVerified = Math.max(
      Number(existing?.audit_live_verified ?? 0),
      lead.audit_live_verified ? 1 : 0
    );

    await db
      .prepare(
        `INSERT INTO gtm_leads (
          domain, brand_name, legal_entity, entity_region, sub_vertical,
          contact_email, email_role, linkedin_url, flagship_sku,
          wcag_critical_count, mx_valid, audit_snapshot_json, audit_live_verified,
          outreach_channel, outreach_status, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(domain) DO UPDATE SET
          brand_name = excluded.brand_name,
          legal_entity = COALESCE(excluded.legal_entity, gtm_leads.legal_entity),
          entity_region = excluded.entity_region,
          sub_vertical = excluded.sub_vertical,
          contact_email = excluded.contact_email,
          email_role = excluded.email_role,
          linkedin_url = COALESCE(excluded.linkedin_url, gtm_leads.linkedin_url),
          flagship_sku = COALESCE(excluded.flagship_sku, gtm_leads.flagship_sku),
          wcag_critical_count = excluded.wcag_critical_count,
          mx_valid = excluded.mx_valid,
          audit_snapshot_json = COALESCE(excluded.audit_snapshot_json, gtm_leads.audit_snapshot_json),
          audit_live_verified = excluded.audit_live_verified,
          outreach_channel = excluded.outreach_channel,
          outreach_status = excluded.outreach_status,
          updated_at = excluded.updated_at`
      )
      .bind(
        domain,
        String(lead.brand_name || domain),
        lead.legal_entity ?? null,
        entityRegion,
        subVertical,
        contactEmail,
        emailRole,
        lead.linkedin_url ?? null,
        lead.flagship_sku ?? null,
        Math.max(0, Number(lead.wcag_critical_count ?? 0)),
        lead.mx_valid ? 1 : 0,
        lead.audit_snapshot_json ?? null,
        auditVerified,
        outreachChannel,
        resolvedStatus,
        existing?.created_at ?? nowIso,
        nowIso
      )
      .run();

    upserted += 1;
  }
  return upserted;
}

async function enqueueJobsInDb(db, jobs, nowIso) {
  let enqueuedCount = 0;
  const skipped = [];

  for (const job of jobs) {
    const domain = normalizeCleanDomain(job.domain);
    if (!domain || checkEnterpriseDenylistSync(domain).blocked) {
      skipped.push({ domain, reason: "enterprise_out_of_scope" });
      continue;
    }

    const leadRow = await db
      .prepare("SELECT entity_region, outreach_status FROM gtm_leads WHERE domain = ?")
      .bind(domain)
      .first();

    if (leadRow?.entity_region === "DE_EU") {
      skipped.push({ domain, reason: "uwg_de_eu_blocked" });
      continue;
    }

    if (leadRow?.outreach_status === "PAID_79" || leadRow?.outreach_status === "PAID_ANNUAL") {
      skipped.push({ domain, reason: `already_${String(leadRow.outreach_status).toLowerCase()}` });
      continue;
    }

    const suppressed = await db
      .prepare(
        "SELECT email_or_domain FROM gtm_suppressions WHERE email_or_domain IN (?, ?) LIMIT 1"
      )
      .bind(domain, String(job.recipient_email || "").toLowerCase())
      .first();

    if (suppressed) {
      skipped.push({ domain, reason: "suppressed" });
      continue;
    }

    const res = await db
      .prepare(
        `INSERT OR IGNORE INTO gtm_send_queue (
          queue_id, domain, recipient_email, step_type,
          subject, text_body, scheduled_for, status, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, 'QUEUED', ?)`
      )
      .bind(
        job.queue_id,
        domain,
        job.recipient_email,
        job.step_type,
        job.subject,
        job.text_body,
        job.scheduled_for,
        nowIso
      )
      .run();

    if (Number(res.meta?.changes ?? 0) > 0) {
      enqueuedCount += 1;
    } else {
      skipped.push({ domain, reason: "duplicate_step" });
    }
  }

  return { enqueuedCount, skipped };
}

/**
 * Batch IndexNow submission helper for verified `/scorecard/eu-audit/[domain]` URLs.
 * Never makes external HTTP calls when `dryRun === true`.
 */
export async function pingIndexNowBatch({
  domains = [],
  prodBaseUrl = DEFAULT_PROD_BASE_URL,
  indexNowKey = "",
  fetchFn = globalThis.fetch,
  dryRun = false,
}) {
  const cleanOrigin = String(prodBaseUrl || DEFAULT_PROD_BASE_URL).replace(/\/+$/, "");
  const seen = new Set();
  const urlList = [];

  for (const raw of domains) {
    const clean = normalizeCleanDomain(raw);
    if (!clean || checkEnterpriseDenylistSync(clean).blocked) continue;
    if (seen.has(clean)) continue;
    seen.add(clean);
    urlList.push(`${cleanOrigin}/scorecard/eu-audit/${encodeURIComponent(clean)}`);
  }

  if (dryRun) {
    return {
      sent: false,
      reason: "dry_run",
      urlCount: urlList.length,
      urlList,
    };
  }

  const key = String(indexNowKey || "").trim();
  if (!key) {
    return {
      sent: false,
      reason: "missing_indexnow_key",
      urlCount: urlList.length,
      urlList,
    };
  }

  if (urlList.length === 0) {
    return {
      sent: false,
      reason: "empty_url_list",
      urlCount: 0,
      urlList,
    };
  }

  let host = "siteready.agiscorecard.com";
  try {
    host = new URL(cleanOrigin).hostname;
  } catch {
    // keep default host
  }

  const res = await fetchFn("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-AutonomousCycle/1.0",
    },
    body: JSON.stringify({
      host,
      key,
      keyLocation: `${cleanOrigin}/${encodeURIComponent(key)}.txt`,
      urlList,
    }),
    signal: AbortSignal.timeout(8_000),
  });

  return {
    sent: res.ok,
    status: res.status,
    urlCount: urlList.length,
    urlList,
  };
}

function computeWarmupQuotaForDay(warmupStartedAt, nowIso, maxDailyCap = 40) {
  const cap = Math.max(1, Number(maxDailyCap) || 40);
  const startMs = warmupStartedAt ? Date.parse(warmupStartedAt) : Number.NaN;
  const nowMs = Date.parse(nowIso);
  const dayNumber =
    Number.isFinite(startMs) && Number.isFinite(nowMs) && nowMs >= startMs
      ? Math.max(1, Math.floor((nowMs - startMs) / 86_400_000) + 1)
      : 1;

  if (dayNumber <= 4) return Math.min(10, cap);
  if (dayNumber <= 8) return Math.min(16, cap);
  if (dayNumber <= 12) return Math.min(24, cap);
  if (dayNumber <= 16) return Math.min(32, cap);
  return cap;
}

/**
 * Built-in compatible fallback dispatcher used only if `./auto-dispatcher.mjs` is not yet present.
 */
async function runBuiltinFallbackDispatcher({
  db,
  dryRun,
  nowIso,
  outreachFromEmail,
  prodBaseUrl,
  resendApiKey,
  fetchFn,
  scorecardFetchFn,
  maxDailyCap = 40,
}) {
  if (!db) {
    return {
      ok: true,
      fallback: true,
      dryRun,
      paused: false,
      sentCount: 0,
      skippedCount: 0,
      reason: "no_local_db_in_fallback",
    };
  }

  await db
    .prepare(
      `INSERT OR IGNORE INTO gtm_autonomy_state (
        singleton_id, system_paused, weight_ebike, weight_balcony_storage, weight_portable_power, updated_at
      ) VALUES (1, 0, 100, 100, 100, ?)`
    )
    .bind(nowIso)
    .run();

  const state = await db
    .prepare("SELECT * FROM gtm_autonomy_state WHERE singleton_id = 1")
    .first();

  if (Number(state?.system_paused ?? 0) === 1) {
    return {
      ok: true,
      fallback: true,
      dryRun,
      paused: true,
      pauseReason: state?.pause_reason ?? "system_paused",
      sentCount: 0,
      skippedCount: 0,
    };
  }

  const dailyQuota = computeWarmupQuotaForDay(state?.warmup_started_at, nowIso, maxDailyCap);
  const utcDayPrefix = nowIso.slice(0, 10);
  const sentTodayRow = await db
    .prepare(
      "SELECT COUNT(*) AS cnt FROM gtm_send_queue WHERE status = 'SENT' AND sent_at LIKE ?"
    )
    .bind(`${utcDayPrefix}%`)
    .first();

  let remainingQuota = Math.max(0, dailyQuota - Number(sentTodayRow?.cnt ?? 0));
  if (remainingQuota === 0) {
    return {
      ok: true,
      fallback: true,
      dryRun,
      paused: false,
      dailyQuota,
      remainingQuota: 0,
      sentCount: 0,
      skippedCount: 0,
    };
  }

  const dueRes = await db
    .prepare(
      `SELECT
        q.queue_id, q.domain, q.recipient_email, q.step_type, q.subject, q.text_body, q.scheduled_for,
        l.entity_region, l.sub_vertical, l.outreach_status
       FROM gtm_send_queue q
       LEFT JOIN gtm_leads l ON l.domain = q.domain
       WHERE q.status = 'QUEUED' AND q.scheduled_for <= ?
       ORDER BY q.scheduled_for ASC`
    )
    .bind(nowIso)
    .all();

  const weightForVertical = (vertical) => {
    if (vertical === "EBIKE") return Number(state?.weight_ebike ?? 100);
    if (vertical === "BALCONY_STORAGE") return Number(state?.weight_balcony_storage ?? 100);
    if (vertical === "PORTABLE_POWER") return Number(state?.weight_portable_power ?? 100);
    return 100;
  };

  const dueJobs = [...(dueRes.results || [])].sort((a, b) => {
    const wDiff = weightForVertical(b.sub_vertical) - weightForVertical(a.sub_vertical);
    if (wDiff !== 0) return wDiff;
    return String(a.scheduled_for).localeCompare(String(b.scheduled_for));
  });

  let sentCount = 0;
  let skippedCount = 0;

  for (const job of dueJobs) {
    if (remainingQuota <= 0) break;

    if (checkEnterpriseDenylistSync(job.domain).blocked || job.entity_region === "DE_EU") {
      await db
        .prepare("UPDATE gtm_send_queue SET status = 'SKIPPED_UNSUB' WHERE queue_id = ?")
        .bind(job.queue_id)
        .run();
      skippedCount += 1;
      continue;
    }

    const sup = await db
      .prepare(
        "SELECT 1 AS hit FROM gtm_suppressions WHERE email_or_domain IN (?, ?) LIMIT 1"
      )
      .bind(job.domain, String(job.recipient_email || "").toLowerCase())
      .first();

    if (sup) {
      await db
        .prepare("UPDATE gtm_send_queue SET status = 'SKIPPED_UNSUB' WHERE queue_id = ?")
        .bind(job.queue_id)
        .run();
      skippedCount += 1;
      continue;
    }

    if (
      job.outreach_status === "PAID_ANNUAL" ||
      (job.outreach_status === "PAID_79" &&
        (job.step_type === "INITIAL_CNY_AUDIT" || job.step_type === "WARM_NUDGE_DELAYED"))
    ) {
      await db
        .prepare("UPDATE gtm_send_queue SET status = 'SKIPPED_ALREADY_PAID' WHERE queue_id = ?")
        .bind(job.queue_id)
        .run();
      skippedCount += 1;
      continue;
    }

    if (!dryRun && job.step_type === "INITIAL_CNY_AUDIT") {
      const liveOk = await verifyLiveAuditScorecard(job.domain, {
        prodBaseUrl,
        fetchFn: scorecardFetchFn ?? fetchFn,
      });
      if (!liveOk.ok) {
        skippedCount += 1;
        continue;
      }
    }

    let providerMsgId = `dryrun_${job.queue_id}`;
    if (!dryRun && resendApiKey) {
      const effectiveFetch = fetchFn ?? globalThis.fetch;
      const unsubSecret =
        String(process.env.RESEND_WEBHOOK_SECRET ?? "").trim() ||
        String(process.env.GTM_ADMIN_TOKEN ?? "").trim() ||
        String(process.env.DPP_MAGIC_LINK_SECRET ?? "").trim() ||
        "siteready-gtm-unsub-local-hmac-secret";
      const normDom = normalizeCleanDomain(job.domain);
      const normRecip = String(job.recipient_email ?? "").trim().toLowerCase();
      const unsubKey = await globalThis.crypto.subtle.importKey(
        "raw",
        new TextEncoder().encode(unsubSecret),
        { name: "HMAC", hash: "SHA-256" },
        false,
        ["sign"]
      );
      const unsubSigBuf = await globalThis.crypto.subtle.sign(
        "HMAC",
        unsubKey,
        new TextEncoder().encode(`gtm-unsub:v1:${normDom}:${normRecip}`)
      );
      const unsubSigHex = Array.from(new Uint8Array(unsubSigBuf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");
      const unsubUrl = `${String(prodBaseUrl || DEFAULT_PROD_BASE_URL).replace(/\/+$/, "")}/api/public/unsubscribe?domain=${encodeURIComponent(normDom)}&email=${encodeURIComponent(normRecip)}&sig=${unsubSigHex}`;

      const res = await effectiveFetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${resendApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: outreachFromEmail,
          to: [job.recipient_email],
          subject: job.subject,
          text: job.text_body,
          headers: {
            "List-Unsubscribe": `<${unsubUrl}>`,
            "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
          },
        }),
      });
      if (!res.ok) {
        skippedCount += 1;
        continue;
      }
      const payload = await res.json().catch(() => ({}));
      providerMsgId = String(payload?.id || `resend_${job.queue_id}`);
    }

    await db
      .prepare(
        "UPDATE gtm_send_queue SET status = 'SENT', sent_at = ?, provider_msg_id = ? WHERE queue_id = ?"
      )
      .bind(nowIso, providerMsgId, job.queue_id)
      .run();

    await db
      .prepare(
        `UPDATE gtm_leads
         SET outreach_status = CASE
           WHEN outreach_status IN ('NEW', 'READY') THEN 'SENT'
           ELSE outreach_status
         END,
         updated_at = ?
         WHERE domain = ?`
      )
      .bind(nowIso, job.domain)
      .run();

    remainingQuota -= 1;
    sentCount += 1;
  }

  return {
    ok: true,
    fallback: true,
    dryRun,
    paused: false,
    dailyQuota,
    remainingQuota,
    sentCount,
    skippedCount,
  };
}

async function buildTelemetryFromLocalDb(db) {
  const leadCountRow = await db
    .prepare("SELECT COUNT(*) AS cnt FROM gtm_leads")
    .first();
  if (!leadCountRow || Number(leadCountRow.cnt ?? 0) === 0) {
    return null;
  }

  const leadsAgg = await db
    .prepare(
      `SELECT
        l.sub_vertical AS sub_vertical,
        l.entity_region AS entity_region,
        COUNT(*) AS total_leads,
        SUM(
          CASE
            WHEN l.outreach_status IN ('SENT', 'WARM_VISITED', 'SAMPLE_DOWNLOADED', 'PAID_79', 'PAID_ANNUAL')
              OR EXISTS (
                SELECT 1 FROM gtm_send_queue q
                WHERE q.domain = l.domain AND q.status = 'SENT'
              )
            THEN 1 ELSE 0
          END
        ) AS sent_leads,
        SUM(CASE WHEN l.outreach_status = 'PAID_79' THEN 1 ELSE 0 END) AS paid_79,
        SUM(CASE WHEN l.outreach_status = 'PAID_ANNUAL' THEN 1 ELSE 0 END) AS paid_annual
       FROM gtm_leads l
       GROUP BY l.sub_vertical, l.entity_region`
    )
    .all();

  const intentsAgg = await db
    .prepare(
      `SELECT
        l.sub_vertical AS sub_vertical,
        l.entity_region AS entity_region,
        SUM(CASE WHEN e.event_type = 'HUMAN_DWELL_20S' THEN 1 ELSE 0 END) AS human_dwell_20s,
        SUM(CASE WHEN e.event_type = 'PREVIEW_DPP_CLICK' THEN 1 ELSE 0 END) AS preview_dpp_click,
        SUM(CASE WHEN e.event_type = 'SAMPLE_CMYK_DOWNLOAD' THEN 1 ELSE 0 END) AS sample_cmyk_download,
        SUM(CASE WHEN e.event_type = 'ESCAPE_HATCH_EXPAND' THEN 1 ELSE 0 END) AS escape_hatch_expand,
        SUM(CASE WHEN e.event_type = 'CHECKOUT_79_CLICK' THEN 1 ELSE 0 END) AS checkout_79_click
       FROM gtm_intent_events e
       JOIN gtm_leads l ON l.domain = e.domain
       GROUP BY l.sub_vertical, l.entity_region`
    )
    .all();

  const intentByKey = new Map();
  for (const row of intentsAgg.results || []) {
    intentByKey.set(`${row.sub_vertical}::${row.entity_region}`, row);
  }

  const cumulative = (leadsAgg.results || []).map((row) => {
    const intent = intentByKey.get(`${row.sub_vertical}::${row.entity_region}`) || {};
    return {
      sub_vertical: row.sub_vertical,
      entity_region: row.entity_region,
      total_leads: Number(row.total_leads ?? 0),
      sent_leads: Number(row.sent_leads ?? 0),
      human_dwell_20s: Number(intent.human_dwell_20s ?? 0),
      preview_dpp_click: Number(intent.preview_dpp_click ?? 0),
      sample_cmyk_download: Number(intent.sample_cmyk_download ?? 0),
      escape_hatch_expand: Number(intent.escape_hatch_expand ?? 0),
      checkout_79_click: Number(intent.checkout_79_click ?? 0),
      paid_79: Number(row.paid_79 ?? 0),
      paid_annual: Number(row.paid_annual ?? 0),
    };
  });

  const warmRes = await db
    .prepare(
      `SELECT
        l.domain, l.brand_name, l.entity_region, l.sub_vertical, l.outreach_status,
        l.contact_email, l.linkedin_url, COUNT(e.event_id) AS intent_event_count
       FROM gtm_leads l
       LEFT JOIN gtm_intent_events e ON e.domain = l.domain
       WHERE l.outreach_status NOT IN ('PAID_79', 'PAID_ANNUAL')
       GROUP BY l.domain
       HAVING l.outreach_status IN ('WARM_VISITED', 'SAMPLE_DOWNLOADED') OR COUNT(e.event_id) > 0
       LIMIT 10`
    )
    .all();

  return {
    generated_at: new Date().toISOString(),
    window_24h: cumulative,
    cumulative,
    top_unpaid_warm_domains: warmRes.results || [],
  };
}

/**
 * Computes and persists self-pruning vertical weights (`20` on red-light cohorts, preserving
 * current weights on healthy cohorts) in `gtm_autonomy_state`.
 */
export async function applyStopLossCohortDownWeighting({
  cohortEvaluations = [],
  db = null,
  dryRun = false,
  nowIso = new Date().toISOString(),
  prodBaseUrl = DEFAULT_PROD_BASE_URL,
  gtmAdminToken = "",
  fetchFn = globalThis.fetch,
}) {
  let currentWeights = {
    weight_ebike: DEFAULT_VERTICAL_WEIGHT,
    weight_balcony_storage: DEFAULT_VERTICAL_WEIGHT,
    weight_portable_power: DEFAULT_VERTICAL_WEIGHT,
  };

  if (db) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO gtm_autonomy_state (
          singleton_id, system_paused, weight_ebike, weight_balcony_storage, weight_portable_power, updated_at
        ) VALUES (1, 0, 100, 100, 100, ?)`
      )
      .bind(nowIso)
      .run();

    const existing = await db
      .prepare(
        "SELECT weight_ebike, weight_balcony_storage, weight_portable_power FROM gtm_autonomy_state WHERE singleton_id = 1"
      )
      .first();

    if (existing) {
      currentWeights = {
        weight_ebike: Number(existing.weight_ebike ?? DEFAULT_VERTICAL_WEIGHT),
        weight_balcony_storage: Number(existing.weight_balcony_storage ?? DEFAULT_VERTICAL_WEIGHT),
        weight_portable_power: Number(existing.weight_portable_power ?? DEFAULT_VERTICAL_WEIGHT),
      };
    }
  }

  const nextWeights = { ...currentWeights };
  const downWeightedVerticals = [];

  for (const cohort of cohortEvaluations) {
    const isRedLight =
      cohort.flag === FLAG_HOOK_DELIVERABILITY_FAIL ||
      cohort.flag === FLAG_OFFER_TRUST_FRICTION ||
      cohort.pauseAutoQueue === true;

    if (!isRedLight) continue;

    if (cohort.sub_vertical === "EBIKE") {
      nextWeights.weight_ebike = RED_LIGHT_DOWNWEIGHT_VALUE;
      downWeightedVerticals.push({ sub_vertical: "EBIKE", flag: cohort.flag, newWeight: 20 });
    } else if (cohort.sub_vertical === "BALCONY_STORAGE") {
      nextWeights.weight_balcony_storage = RED_LIGHT_DOWNWEIGHT_VALUE;
      downWeightedVerticals.push({
        sub_vertical: "BALCONY_STORAGE",
        flag: cohort.flag,
        newWeight: 20,
      });
    } else if (cohort.sub_vertical === "PORTABLE_POWER") {
      nextWeights.weight_portable_power = RED_LIGHT_DOWNWEIGHT_VALUE;
      downWeightedVerticals.push({
        sub_vertical: "PORTABLE_POWER",
        flag: cohort.flag,
        newWeight: 20,
      });
    }
  }

  let persistedVia = "none";
  if (db) {
    await db
      .prepare(
        `UPDATE gtm_autonomy_state
         SET weight_ebike = ?, weight_balcony_storage = ?, weight_portable_power = ?, updated_at = ?
         WHERE singleton_id = 1`
      )
      .bind(
        nextWeights.weight_ebike,
        nextWeights.weight_balcony_storage,
        nextWeights.weight_portable_power,
        nowIso
      )
      .run();
    persistedVia = "local_db";
  } else if (!dryRun && gtmAdminToken && downWeightedVerticals.length > 0) {
    const endpoint = `${String(prodBaseUrl || DEFAULT_PROD_BASE_URL).replace(/\/+$/, "")}/api/internal/gtm-telemetry`;
    const res = await fetchFn(endpoint, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${gtmAdminToken}`,
        "Content-Type": "application/json",
        "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-AutonomousCycle/1.0",
      },
      body: JSON.stringify({
        action: "update_weights",
        ...nextWeights,
        weights: nextWeights,
      }),
      signal: AbortSignal.timeout(8_000),
    });
    persistedVia = res.ok ? "remote_telemetry_api" : `remote_telemetry_http_${res.status}`;
  }

  return {
    previousWeights: currentWeights,
    weights: nextWeights,
    downWeightedVerticals,
    persistedVia,
  };
}

/**
 * Executes the unified autonomous GTM cycle (`discovery`, `dispatch`, `governance`, or `all`).
 */
export async function runAutonomousCycle(options = {}) {
  const dryRun = Boolean(options.dryRun);
  const requestedSlot = String(options.slot || "all")
    .trim()
    .toLowerCase();

  if (!VALID_CYCLE_SLOTS.includes(requestedSlot)) {
    const err = new Error(
      `Invalid --slot "${requestedSlot}". Expected discovery | dispatch | governance | all.`
    );
    err.code = "INVALID_SLOT";
    throw err;
  }

  // Gate 0: Validate `OUTREACH_FROM_EMAIL` first (aborts non-zero on `agiscorecard.com` even in `--dry-run`)
  const rawFromEmail =
    options.outreachFromEmail !== undefined
      ? options.outreachFromEmail
      : process.env.OUTREACH_FROM_EMAIL;
  const validatedSender = validateOutreachFromEmailOrThrow(rawFromEmail, {
    dryRun,
    outreachSenderDomain: options.outreachSenderDomain,
  });

  const nowIso = options.nowIso ?? new Date().toISOString();
  const prodBaseUrl = String(
    options.prodBaseUrl ?? process.env.PROD_BASE_URL ?? process.env.APP_URL ?? DEFAULT_PROD_BASE_URL
  ).replace(/\/+$/, "");
  const gtmAdminToken = String(options.gtmAdminToken ?? process.env.GTM_ADMIN_TOKEN ?? "").trim();
  const indexNowKey = String(options.indexNowKey ?? process.env.INDEXNOW_API_KEY ?? "").trim();
  const resendApiKey = dryRun
    ? ""
    : String(options.resendApiKey ?? process.env.RESEND_API_KEY ?? "").trim();

  // Initialize DB adapter: use caller-provided `options.db`, or create ephemeral SQLite DB in `--dry-run`
  const db = options.db
    ? wrapDatabaseAsD1(options.db)
    : dryRun
      ? createEphemeralSqliteD1Adapter()
      : null;

  const skippedLogPath =
    options.skippedLogPath !== undefined
      ? options.skippedLogPath
      : dryRun
        ? false
        : "/tmp/siteready-skipped-enterprise.log";

  const storefrontFetchFn =
    options.storefrontFetchFn ??
    options.fetchFn ??
    (dryRun ? createDryRunSeedStorefrontFetchFn() : globalThis.fetch);

  const randomFn = typeof options.randomFn === "function" ? options.randomFn : Math.random;

  let liveOpsConfig = {
    active_hook_weights: { ...DEFAULT_GTM_OPS_CONFIG.active_hook_weights },
    vertical_quota_weights: { ...DEFAULT_GTM_OPS_CONFIG.vertical_quota_weights },
    cta_79_microcopy_id: DEFAULT_GTM_OPS_CONFIG.cta_79_microcopy_id,
    warm_nudge_delay_mins: DEFAULT_GTM_OPS_CONFIG.warm_nudge_delay_mins,
    seasonal_phase_mode: DEFAULT_GTM_OPS_CONFIG.seasonal_phase_mode,
    manual_lock_until: null,
  };

  if (options.opsConfig && typeof options.opsConfig === "object") {
    liveOpsConfig = {
      ...liveOpsConfig,
      ...options.opsConfig,
    };
  } else if (db) {
    try {
      liveOpsConfig = await readOpsConfigFromDb(db, nowIso);
    } catch {
      // Fallback to default config if gtm_ops_config table is absent in isolated test DB
    }
  } else if (!dryRun && gtmAdminToken) {
    try {
      const telemetryFetch = options.telemetryFetchFn ?? options.fetchFn ?? globalThis.fetch;
      const cfgRes = await telemetryFetch(
        `${prodBaseUrl}/api/internal/gtm-telemetry?window=7d`,
        {
          method: "GET",
          headers: {
            Authorization: `Bearer ${gtmAdminToken}`,
            Accept: "application/json",
            "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-AutonomousCycle/1.0",
          },
          signal: AbortSignal.timeout(8_000),
        }
      );
      if (cfgRes.ok) {
        const cfgJson = await cfgRes.json();
        const remoteCfg = cfgJson?.gtm_ops_config || cfgJson?.ops_config;
        if (remoteCfg && typeof remoteCfg === "object") {
          liveOpsConfig = {
            ...liveOpsConfig,
            ...remoteCfg,
          };
        }
      }
    } catch {
      // Non-fatal: continue with safe defaults
    }
  }

  const cycleReport = {
    ok: true,
    slot: requestedSlot,
    dryRun,
    nowIso,
    senderEmail: validatedSender.email,
    senderDomain: validatedSender.senderDomain,
    prodBaseUrl,
    opsConfig: {
      active_hook_weights: liveOpsConfig.active_hook_weights,
      vertical_quota_weights: liveOpsConfig.vertical_quota_weights,
      cta_79_microcopy_id: liveOpsConfig.cta_79_microcopy_id,
      warm_nudge_delay_mins: liveOpsConfig.warm_nudge_delay_mins,
      seasonal_phase_mode: liveOpsConfig.seasonal_phase_mode,
    },
    discovery: null,
    dispatch: null,
    governance: null,
  };

  // ============================================================================
  // SLOT 1: 06:30 UTC+8 — DISCOVERY, HARVEST, UWG § 7 PARTITION & INDEXNOW
  // ============================================================================
  if (requestedSlot === "discovery" || requestedSlot === "all") {
    let discoveredDomains = [];
    let blockedEnterpriseDomains = [];
    let discoveryReplenishStats = {
      skippedKnownCount: 0,
      liveWebQueriesRun: 0,
      liveWebCandidateCount: 0,
      liveWebQualifiedCount: 0,
      preDiscoveryQueuedCount: null,
      autoReplenishBoosted: false,
      autoFollowupReplenishedCount: 0,
      autoReadyCnHkEnqueuedCount: 0,
    };

    const dailyQuotaTarget = Math.max(
      10,
      Math.min(
        50,
        Number.parseInt(
          String(process.env.GTM_OVERRIDE_DAILY_QUOTA || process.env.GTM_DAILY_QUOTA || "20"),
          10
        ) || 20
      )
    );

    if (Array.isArray(options.domains) && options.domains.length > 0) {
      for (const candidate of options.domains) {
        const deny = checkEnterpriseDenylistSync(candidate);
        if (deny.blocked) {
          blockedEnterpriseDomains.push({
            domain: deny.hostname || String(candidate),
            reason: deny.reason,
            matchedRule: deny.matchedRule,
          });
        } else {
          discoveredDomains.push(deny.hostname);
        }
      }
    } else if (!Array.isArray(options.harvestedLeads)) {
      let excludeDomains = options.excludeDomains;
      let preDiscoveryQueuedCount = null;
      if (!excludeDomains && !dryRun) {
        if (db) {
          try {
            const knownRows = await db
              .prepare("SELECT domain FROM gtm_leads LIMIT 5000")
              .all();
            excludeDomains = (knownRows.results ?? [])
              .map((r) => String(r.domain || "").trim().toLowerCase())
              .filter(Boolean);
            const qRow = await db
              .prepare("SELECT COUNT(*) AS cnt FROM gtm_send_queue WHERE status = 'QUEUED'")
              .first();
            preDiscoveryQueuedCount = Number(qRow?.cnt ?? 0);
          } catch {
            // Non-fatal on empty/partial local DB
          }
        } else if (gtmAdminToken) {
          const remoteKnown = await fetchKnownDomainsFromTelemetry({
            prodBaseUrl,
            gtmAdminToken,
            fetchFn: options.telemetryFetchFn ?? options.fetchFn ?? globalThis.fetch,
          });
          if (remoteKnown.fetched) {
            excludeDomains = remoteKnown.knownDomains;
            preDiscoveryQueuedCount = remoteKnown.queuedCount;
          }
        }
      }

      const queueFloor = dailyQuotaTarget * 2;
      const requestedLimit = options.limit ?? 35;
      const autoReplenishBoosted =
        !dryRun &&
        preDiscoveryQueuedCount !== null &&
        preDiscoveryQueuedCount < queueFloor;
      const effectiveDiscoveryLimit = autoReplenishBoosted
        ? Math.max(requestedLimit, 65)
        : requestedLimit;

      const seedRes = await discoverDeSmbSeeds({
        limit: effectiveDiscoveryLimit,
        dryRun,
        csvPath: options.csvPath,
        candidates: options.candidates,
        excludeDomains,
        enableLiveWebDiscovery: options.enableLiveWebDiscovery,
        webDiscoveryFetchFn: options.webDiscoveryFetchFn,
        verticalQuotaWeights: liveOpsConfig.vertical_quota_weights,
        fetchFn: storefrontFetchFn,
        skippedLogPath,
      });
      discoveredDomains = seedRes.domains;
      blockedEnterpriseDomains = seedRes.rejected;
      discoveryReplenishStats = {
        ...discoveryReplenishStats,
        skippedKnownCount: Number(seedRes.summary?.skippedKnownCount ?? 0),
        liveWebQueriesRun: Number(seedRes.summary?.liveWebQueriesRun ?? 0),
        liveWebCandidateCount: Number(seedRes.summary?.liveWebCandidateCount ?? 0),
        liveWebQualifiedCount: Number(seedRes.summary?.liveWebQualifiedCount ?? 0),
        preDiscoveryQueuedCount,
        autoReplenishBoosted,
      };
    }

    let rawLeads = [];
    let harvestSkipped = [];

    if (Array.isArray(options.preRejected)) {
      blockedEnterpriseDomains.push(...options.preRejected);
    }

    if (Array.isArray(options.harvestedLeads)) {
      for (const item of options.harvestedLeads) {
        const deny = checkEnterpriseDenylistSync(item?.domain);
        if (deny.blocked) {
          blockedEnterpriseDomains.push({
            domain: deny.hostname || String(item?.domain || ""),
            reason: deny.reason,
            matchedRule: deny.matchedRule,
          });
        } else {
          rawLeads.push({ ...item, domain: deny.hostname });
          if (!discoveredDomains.includes(deny.hostname)) {
            discoveredDomains.push(deny.hostname);
          }
        }
      }
    } else if (discoveredDomains.length > 0) {
      const harvestRes = await harvestSmbContacts({
        domains: discoveredDomains,
        dryRun,
        runAudit: true,
        fetchFn: storefrontFetchFn,
        resolveMxFn: options.resolveMxFn,
        offlineMockMx: dryRun && !options.resolveMxFn ? true : options.offlineMockMx,
        skippedLogPath,
        sampleCachePath: false,
      });
      rawLeads = harvestRes.leads;
      harvestSkipped = harvestRes.skipped;
    }

    // Prepare UWG-compliant lead records first
    const preparedLeads = [];
    for (const lead of rawLeads) {
      if (checkEnterpriseDenylistSync(lead.domain).blocked) {
        blockedEnterpriseDomains.push({
          domain: lead.domain,
          reason: "enterprise_denylist",
          matchedRule: "post_harvest_guard",
        });
        continue;
      }

      preparedLeads.push({
        ...lead,
        // Statutory UWG § 7 enforcement: wipe any contact_email on DE_EU leads
        contact_email: lead.entity_region === "DE_EU" ? null : lead.contact_email ?? null,
        outreach_channel:
          lead.entity_region === "DE_EU" ? "LINKEDIN_ONLY" : lead.outreach_channel,
        audit_live_verified: lead.audit_live_verified ? 1 : 0,
      });
    }

    const postTelemetryChunkWithRetry = async (telemetryFetch, payload) => {
      let lastErr = null;
      for (let attempt = 1; attempt <= 5; attempt += 1) {
        try {
          const res = await telemetryFetch(`${prodBaseUrl}/api/internal/gtm-telemetry`, {
            method: "POST",
            headers: {
              Authorization: `Bearer ${gtmAdminToken}`,
              "Content-Type": "application/json",
              "User-Agent": "FleetAnalyticsProbe/1.0 SiteReadyAI-AutonomousCycle/1.0",
            },
            body: JSON.stringify(payload),
            signal: AbortSignal.timeout(30_000),
          });
          if (res.ok || (res.status < 500 && res.status !== 429) || attempt === 5) {
            return res;
          }
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error(String(err));
          if (attempt === 5) {
            throw lastErr;
          }
        }
        await new Promise((r) => setTimeout(r, 2500 * attempt));
      }
      throw lastErr || new Error("Unreachable telemetry retry exhaustion");
    };

    // Step A: Sync initial harvested leads + 3-Cut audit_snapshot_json to DB_EU FIRST (in 15-lead chunks)
    // so production `/scorecard/eu-audit/<domain>` renders immediately without HTTP 404.
    const TELEMETRY_CHUNK_SIZE = 15;
    if (db) {
      await upsertHarvestedLeadsInDb(db, preparedLeads, nowIso);
    } else if (!dryRun && gtmAdminToken && preparedLeads.length > 0) {
      const telemetryFetch = options.telemetryFetchFn ?? options.fetchFn ?? globalThis.fetch;
      for (let offset = 0; offset < preparedLeads.length; offset += TELEMETRY_CHUNK_SIZE) {
        const chunk = preparedLeads.slice(offset, offset + TELEMETRY_CHUNK_SIZE);
        const res = await postTelemetryChunkWithRetry(telemetryFetch, { leads: chunk });
        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          throw new Error(`Step A telemetry sync failed (${res.status}): ${errText.slice(0, 200)}`);
        }
      }
    }

    // Step B: Verify live scorecard HTTP 200 on production before marking audit_live_verified=1
    const verifiedLeads = [];
    let newlyLiveVerifiedCount = 0;
    const isRealProdVerify = !dryRun && !options.scorecardFetchFn && !options.fetchFn;
    const verifyConcurrency = isRealProdVerify ? 3 : 1;
    for (let i = 0; i < preparedLeads.length; i += verifyConcurrency) {
      const batch = preparedLeads.slice(i, i + verifyConcurrency);
      const batchVerified = await Promise.all(
        batch.map(async (lead) => {
          let liveVerified = lead.audit_live_verified ? 1 : 0;
          if (!dryRun && !liveVerified && options.verifyLiveScorecards !== false) {
            const check = await verifyLiveAuditScorecard(lead.domain, {
              prodBaseUrl,
              fetchFn: options.scorecardFetchFn ?? options.fetchFn ?? globalThis.fetch,
            });
            if (check.ok) {
              liveVerified = 1;
              newlyLiveVerifiedCount += 1;
            }
          }
          return {
            ...lead,
            audit_live_verified: liveVerified,
          };
        })
      );
      verifiedLeads.push(...batchVerified);
      if (isRealProdVerify && i + verifyConcurrency < preparedLeads.length) {
        await new Promise((r) => setTimeout(r, 220));
      }
    }

    // Step C: Persist audit_live_verified=1 back to DB_EU for live-verified scorecards (omitting 30KB snapshot already stored in Step A)
    if (newlyLiveVerifiedCount > 0) {
      if (db) {
        await upsertHarvestedLeadsInDb(db, verifiedLeads, nowIso);
      } else if (!dryRun && gtmAdminToken) {
        const telemetryFetch = options.telemetryFetchFn ?? options.fetchFn ?? globalThis.fetch;
        const lightVerifiedLeads = verifiedLeads.map(
          ({ audit_snapshot_json: _alreadySynced, ...rest }) => rest
        );
        for (let offset = 0; offset < lightVerifiedLeads.length; offset += TELEMETRY_CHUNK_SIZE) {
          const chunk = lightVerifiedLeads.slice(offset, offset + TELEMETRY_CHUNK_SIZE);
          const res = await postTelemetryChunkWithRetry(telemetryFetch, { leads: chunk });
          if (!res.ok) {
            const errText = await res.text().catch(() => "");
            throw new Error(`Step C live_verified sync failed (${res.status}): ${errText.slice(0, 200)}`);
          }
        }
      }
    }

    // Partition CN_HK vs DE_EU leads
    const cnHkCandidates = verifiedLeads.filter((l) => l.entity_region === "CN_HK");
    const deEuLeads = verifiedLeads.filter((l) => l.entity_region === "DE_EU");

    const preliminaryJobs = [];
    for (const lead of cnHkCandidates) {
      const draftItem = buildInitialCnyAuditQueueItem(lead, {
        prodBaseUrl,
        scheduledFor: nowIso,
        activeHookWeights: liveOpsConfig.active_hook_weights,
        nowIso,
      });
      if (draftItem) {
        preliminaryJobs.push(draftItem);
      }
    }

    const staggeredIsos = buildStaggeredWorkingHoursSchedule({
      count: preliminaryJobs.length,
      nowIso,
      randomFn,
    });

    const jobsToEnqueue = preliminaryJobs.map((job, idx) => ({
      ...job,
      scheduled_for: staggeredIsos[idx],
      from_email: validatedSender.fromHeader,
    }));

    let enqueuedCnHkCount = 0;
    let enqueueSkipped = [];

    if (db) {
      const dbEnqueue = await enqueueJobsInDb(db, jobsToEnqueue, nowIso);
      enqueuedCnHkCount = dbEnqueue.enqueuedCount;
      enqueueSkipped = dbEnqueue.skipped;
    } else if (!dryRun && gtmAdminToken && jobsToEnqueue.length > 0) {
      const telemetryFetch = options.telemetryFetchFn ?? options.fetchFn ?? globalThis.fetch;
      for (let offset = 0; offset < jobsToEnqueue.length; offset += TELEMETRY_CHUNK_SIZE) {
        const chunk = jobsToEnqueue.slice(offset, offset + TELEMETRY_CHUNK_SIZE);
        const res = await postTelemetryChunkWithRetry(telemetryFetch, {
          action: "enqueue_steps",
          jobs: chunk,
        });
        if (!res.ok) {
          const errText = await res.text().catch(() => "");
          throw new Error(`Step D enqueue_steps failed (${res.status}): ${errText.slice(0, 200)}`);
        }
        const body = await res.json().catch(() => ({}));
        enqueuedCnHkCount += Number(body?.enqueuedCount ?? 0);
      }
    }

    // Step E: Automatic idempotent follow-up replenishment for 48h+ matured SENT initial CN_HK leads
    if (!dryRun && !db && gtmAdminToken && options.autoEnrollMaturedFollowups !== false) {
      try {
        const telemetryFetch = options.telemetryFetchFn ?? options.fetchFn ?? globalThis.fetch;
        const fRes = await postTelemetryChunkWithRetry(telemetryFetch, {
          action: "enqueue_followup_geo_dpp",
          daily_quota: dailyQuotaTarget,
          min_age_hours: 168,
          stagger_ms: 5 * 60_000,
        });
        if (fRes.ok) {
          const fBody = await fRes.json().catch(() => ({}));
          discoveryReplenishStats.autoFollowupReplenishedCount = Number(
            fBody?.enqueuedFollowupCount ?? 0
          );
        }
      } catch {
        // Non-fatal: follow-up replenishment retries cleanly on the next morning cycle
      }
    }

    if (!dryRun && !db && gtmAdminToken && options.autoEnqueueReadyCnHk !== false) {
      try {
        const telemetryFetch = options.telemetryFetchFn ?? options.fetchFn ?? globalThis.fetch;
        const rRes = await postTelemetryChunkWithRetry(telemetryFetch, {
          action: "enqueue_ready_cn_hk",
          daily_quota: dailyQuotaTarget,
          stagger_ms: 5 * 60_000,
        });
        if (rRes.ok) {
          const rBody = await rRes.json().catch(() => ({}));
          discoveryReplenishStats.autoReadyCnHkEnqueuedCount = Number(
            rBody?.enqueuedCount ?? 0
          );
        }
      } catch {
        // Non-fatal: ready CN_HK enrollment retries cleanly on the next morning cycle
      }
    }

    // Organic Sitemap & IndexNow batch ping for verified SMB scorecards (including DE_EU GmbH/UG/B.V.!)
    const verifiedOrganicDomains = verifiedLeads
      .filter((l) => l.audit_live_verified === 1)
      .map((l) => l.domain);

    const indexNowResult = await pingIndexNowBatch({
      domains: verifiedOrganicDomains,
      prodBaseUrl,
      indexNowKey,
      fetchFn: options.indexNowFetchFn ?? options.fetchFn ?? globalThis.fetch,
      dryRun,
    });

    cycleReport.discovery = {
      discoveredCount: discoveredDomains.length,
      harvestedCount: verifiedLeads.length,
      cnHkLeadCount: cnHkCandidates.length,
      deEuLeadCount: deEuLeads.length,
      enqueuedCnHkCount,
      enqueuedDeEuCount: 0, // Statutory German UWG § 7 invariant: always 0!
      replenishment: discoveryReplenishStats,
      queuedJobs: jobsToEnqueue,
      enqueueSkipped,
      blockedEnterpriseDomains,
      harvestSkipped,
      organicScorecardDomains: verifiedOrganicDomains,
      indexNow: indexNowResult,
    };
  }

  // ============================================================================
  // SLOT 2: 09:00–18:00 UTC+8 HOURLY — SELF-THROTTLING JITTER DISPATCH
  // ============================================================================
  if (requestedSlot === "dispatch" || requestedSlot === "all") {
    const latestScheduledIso =
      cycleReport.discovery?.queuedJobs?.length > 0
        ? cycleReport.discovery.queuedJobs[cycleReport.discovery.queuedJobs.length - 1]
            .scheduled_for
        : null;

    const dispatchNowIso =
      options.dispatchNowIso ??
      (options.nowIso
        ? options.nowIso
        : requestedSlot === "all" && dryRun && latestScheduledIso
          ? latestScheduledIso
          : nowIso);

    let autoDispatcherFn = null;
    try {
      const dispatcherMod = await import("./auto-dispatcher.mjs");
      if (typeof dispatcherMod.runAutoDispatcher === "function") {
        autoDispatcherFn = dispatcherMod.runAutoDispatcher;
      }
    } catch (err) {
      if (err?.code !== "ERR_MODULE_NOT_FOUND") {
        throw err;
      }
    }

    if (autoDispatcherFn) {
      cycleReport.dispatch = await autoDispatcherFn({
        db,
        dryRun,
        now: dispatchNowIso,
        nowIso: dispatchNowIso,
        fromEmail: validatedSender.fromHeader,
        outreachFromEmail: validatedSender.fromHeader,
        prodBaseUrl,
        gtmAdminToken,
        resendApiKey,
        fetchFn: options.dispatchFetchFn ?? options.fetchFn,
        scorecardFetchFn: options.scorecardFetchFn ?? options.fetchFn,
        jitterMs: dryRun ? 0 : options.jitterMs,
        limit: options.dispatchLimit,
      });
    } else {
      cycleReport.dispatch = await runBuiltinFallbackDispatcher({
        db,
        dryRun,
        nowIso: dispatchNowIso,
        outreachFromEmail: validatedSender.fromHeader,
        prodBaseUrl,
        resendApiKey,
        fetchFn: options.dispatchFetchFn ?? options.fetchFn,
        scorecardFetchFn: options.scorecardFetchFn ?? options.fetchFn,
        maxDailyCap: options.maxDailyCap ?? Number(process.env.GTM_MAX_DAILY_CAP || 40),
      });
    }

    // Send a concise Telegram completion receipt whenever real outreach emails are dispatched
    // (deduped by Beijing day + sentTodayCount so empty catch-up runs never spam).
    const sentNow = Number(cycleReport.dispatch?.sentCount ?? 0);
    if (!dryRun && sentNow > 0 && !options.disableDispatchTelegram) {
      const botToken = String(options.telegramBotToken ?? process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
      const chatId = String(
        options.telegramChatId ??
          process.env.TELEGRAM_CRO_CHAT_ID ??
          process.env.TELEGRAM_CHAT_ID ??
          ""
      ).trim();
      const sentToday = Number(cycleReport.dispatch?.sentTodayCount ?? sentNow);
      const dailyQuota = Number(cycleReport.dispatch?.dailyQuota ?? sentToday);
      const failedNow = Number(cycleReport.dispatch?.failedCount ?? 0);
      const sampleDomains = Array.isArray(cycleReport.dispatch?.dispatched)
        ? cycleReport.dispatch.dispatched
            .slice(0, 6)
            .map((d) => String(d?.domain || "").trim())
            .filter(Boolean)
        : [];
      const dispatchLines = [
        `[SiteReady GTM · 外发完成回执]`,
        `本轮成功发出: ${sentNow} 封 | 今日累计: ${sentToday}/${dailyQuota} | 失败: ${failedNow}`,
        `发件域: ${validatedSender.senderDomain}`,
      ];
      if (sampleDomains.length > 0) {
        dispatchLines.push(`首批送达样本: ${sampleDomains.join(", ")}${sentNow > sampleDomains.length ? ` (+${sentNow - sampleDomains.length} 家)` : ""}`);
      }
      dispatchLines.push(`回复 /status 或 /digest 可随时拉取最新 7 日净漏斗`);
      cycleReport.dispatch.telegram = await sendReliableTelegram({
        text: dispatchLines.join("\n"),
        botToken,
        chatId,
        fetchFn: options.telegramFetchFn ?? options.fetchFn,
        ledgerFetchFn: options.telemetryFetchFn ?? options.fetchFn,
        prodBaseUrl,
        gtmAdminToken,
        slot: `dispatch-${sentToday}`,
        source: "gh_gtm_loop_dispatch",
        force: false,
        enableLedger: Boolean(
          options.enableLedger ?? (!dryRun && gtmAdminToken && !options.telegramFetchFn && !options.fetchFn)
        ),
      });
    }
  }

  // ============================================================================
  // SLOT 3: 22:00 UTC+8 — IC STOP-LOSS GOVERNANCE & SELF-PRUNING WEIGHTS
  // ============================================================================
  if (requestedSlot === "governance" || requestedSlot === "all") {
    let effectiveTelemetryData = options.telemetryData;
    if (!effectiveTelemetryData && db) {
      effectiveTelemetryData = await buildTelemetryFromLocalDb(db);
    }

    const digestReport = await runDailyFunnelDigest({
      slot: "evening-ic",
      dryRun,
      prodBaseUrl,
      gtmAdminToken,
      telemetryData: effectiveTelemetryData ?? undefined,
      thresholds: options.thresholds,
      fetchFn: options.telemetryFetchFn ?? options.fetchFn,
      sendTelegram: false,
    });

    const cohortEvaluations =
      Array.isArray(digestReport.cohortEvaluations) && digestReport.cohortEvaluations.length > 0
        ? digestReport.cohortEvaluations
        : evaluateAllCohortsStopLoss(effectiveTelemetryData?.cumulative ?? [], options.thresholds);

    const pruningResult = await applyStopLossCohortDownWeighting({
      cohortEvaluations,
      db,
      dryRun,
      nowIso,
      prodBaseUrl,
      gtmAdminToken,
      fetchFn: options.telemetryFetchFn ?? options.fetchFn ?? globalThis.fetch,
    });

    const statusLines = [
      digestReport.digestText,
      "",
      `Autonomy Weights: EBIKE=${pruningResult.weights.weight_ebike} | BALCONY_STORAGE=${pruningResult.weights.weight_balcony_storage} | PORTABLE_POWER=${pruningResult.weights.weight_portable_power}`,
    ];
    if (pruningResult.downWeightedVerticals.length > 0) {
      statusLines.push(
        `Self-Pruned to 20: ${pruningResult.downWeightedVerticals.map((v) => `${v.sub_vertical} (${v.flag})`).join(", ")}`
      );
    }
    const statusCardText = statusLines.join("\n");

    let telegramStatus = { sent: false, reason: dryRun ? "dry_run" : "missing_telegram_credentials" };
    const botToken = String(options.telegramBotToken ?? process.env.TELEGRAM_BOT_TOKEN ?? "").trim();
    const chatId = String(
      options.telegramChatId ??
        process.env.TELEGRAM_CRO_CHAT_ID ??
        process.env.TELEGRAM_CHAT_ID ??
        ""
    ).trim();

    if (!dryRun && (botToken && chatId || gtmAdminToken)) {
      telegramStatus = await sendReliableTelegram({
        text: statusCardText,
        botToken,
        chatId,
        fetchFn: options.telegramFetchFn ?? options.fetchFn,
        ledgerFetchFn: options.telemetryFetchFn ?? options.fetchFn,
        prodBaseUrl,
        gtmAdminToken,
        slot: "evening-ic",
        source: "gh_gtm_loop_governance",
        force: Boolean(options.forceTelegram),
        enableLedger: Boolean(
          options.enableLedger ?? (!dryRun && gtmAdminToken && !options.telegramFetchFn && !options.fetchFn)
        ),
      });
    }

    cycleReport.governance = {
      redLightCount: digestReport.redLightCount,
      hasRedLight: digestReport.hasRedLight,
      thresholds: digestReport.thresholds,
      cohortEvaluations,
      weights: pruningResult.weights,
      previousWeights: pruningResult.previousWeights,
      downWeightedVerticals: pruningResult.downWeightedVerticals,
      persistedVia: pruningResult.persistedVia,
      statusCardText,
      telegram: telegramStatus,
    };
  }

  if (options.outPath) {
    const resolvedOut = path.resolve(options.outPath);
    fs.mkdirSync(path.dirname(resolvedOut), { recursive: true });
    fs.writeFileSync(resolvedOut, `${JSON.stringify(cycleReport, null, 2)}\n`, "utf8");
  }

  return cycleReport;
}

async function main() {
  const { values } = parseArgs({
    options: {
      slot: { type: "string", default: "" },
      "dry-run": { type: "boolean", default: false },
      limit: { type: "string", default: "35" },
      now: { type: "string", default: "" },
      csv: { type: "string", default: "" },
      "harvest-in": { type: "string", default: "" },
      out: { type: "string", default: "" },
      help: { type: "boolean", short: "h", default: false },
    },
  });

  if (values.help) {
    process.stdout.write(
      [
        "Usage: node tools/gtm/run-autonomous-cycle.mjs [--slot discovery|dispatch|governance|all] [--dry-run] [--limit 35] [--harvest-in <path>] [--now <ISO>] [--out <path>]",
        "",
      ].join("\n")
    );
    return;
  }

  const dryRun = Boolean(values["dry-run"]);
  const slot = values.slot ? values.slot.trim().toLowerCase() : "all";

  let harvestedLeads;
  let preRejected;
  if (values["harvest-in"]) {
    const parsedIn = JSON.parse(fs.readFileSync(path.resolve(values["harvest-in"]), "utf8"));
    if (Array.isArray(parsedIn?.harvest?.leads)) {
      harvestedLeads = parsedIn.harvest.leads;
    } else if (Array.isArray(parsedIn?.leads)) {
      harvestedLeads = parsedIn.leads;
    }
    if (Array.isArray(parsedIn?.rejected)) {
      preRejected = parsedIn.rejected;
    }
  }

  const report = await runAutonomousCycle({
    slot,
    dryRun,
    limit: Number.parseInt(values.limit, 10) || 35,
    nowIso: values.now || undefined,
    csvPath: values.csv || undefined,
    harvestedLeads,
    preRejected,
    outPath: values.out || undefined,
  });

  process.stdout.write(
    `${JSON.stringify(
      {
        ok: report.ok,
        slot: report.slot,
        dryRun: report.dryRun,
        senderEmail: report.senderEmail,
        discovery: report.discovery
          ? {
              discoveredCount: report.discovery.discoveredCount,
              harvestedCount: report.discovery.harvestedCount,
              cnHkLeadCount: report.discovery.cnHkLeadCount,
              deEuLeadCount: report.discovery.deEuLeadCount,
              enqueuedCnHkCount: report.discovery.enqueuedCnHkCount,
              enqueuedDeEuCount: report.discovery.enqueuedDeEuCount,
              replenishment: report.discovery.replenishment ?? null,
              organicScorecardsCount: report.discovery.organicScorecardDomains.length,
              indexNow: {
                sent: report.discovery.indexNow.sent,
                reason: report.discovery.indexNow.reason ?? null,
                urlCount: report.discovery.indexNow.urlCount,
              },
            }
          : null,
        dispatch: report.dispatch,
        governance: report.governance
          ? {
              redLightCount: report.governance.redLightCount,
              weights: report.governance.weights,
              downWeightedVerticals: report.governance.downWeightedVerticals,
              telegram: report.governance.telegram,
            }
          : null,
      },
      null,
      2
    )}\n`
  );
}

if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url))) {
  main().catch((err) => {
    process.stderr.write(`[run-autonomous-cycle] ABORT: ${err?.message || err}\n`);
    process.exit(1);
  });
}
