#!/usr/bin/env node
/**
 * SiteReady AI — Unattended Daily (22:05 UTC+8) & Sunday (21:00 UTC+8) Autonomous COO Runner
 * (`tools/gtm/run-autonomous-coo.mjs`)
 *
 * End-to-End Zero-Click Closed-Loop Pipeline (`Round-5` Governance & `GEMINI.md`):
 * 1. Pull 24h & 7d SMB funnel telemetry + `gtm_ops_config` + latest `gtm_coo_decisions`
 *    (supports remote `/api/internal/gtm-telemetry?window=7d`, direct D1/SQLite `options.db`,
 *    and deterministic offline `--dry-run` in-memory `DatabaseSync(":memory:")` with zero network calls).
 * 2. Regression Watchdog:
 *    - Auto-revert (`AUTO_REVERTED_REGRESSION` + `[劣化已自动回滚]` FYI receipt) if `>= 20` new
 *      human views accrued since last un-reverted `AUTO_COMMITTED` decision AND micro-conversion
 *      rate dropped by `>= COO_REGRESSION_DROP_RATIO` (default `0.45`) below baseline (when
 *      baseline had `>= 2` conversions).
 *    - Cooldown hold (`HOLD_SAMPLE_OR_COOLDOWN`) if `< COO_COOLDOWN_HOURS` (`48h`) and `< 20`
 *      new human views since last `AUTO_COMMITTED`.
 * 3. Founder Manual Lock Check:
 *    - If `manual_lock_until > nowIso`, return `HOLD_FOUNDER_LOCKED` (`[创始人锁定中/维持原判]`)
 *      with zero overwrites.
 * 4. 2-Pass Adversarial 40-Year B2B COO Brain (`daily` vs `sunday`):
 *    - Unconditionally excludes Tier-1/listed Negative ICP brands (`ecoflow.com`, `anker.com`,
 *      `ankersolix.com`, `sigenergy.com` / `思格`, `jackery.com`, `bluettipower.com`, `zendure.com`, etc.)
 *      and EU-Rep intermediaries (`eu-rep-denylist.json`).
 *    - Enforces `COO_MIN_SENDS_GATE` (`30`) & `COO_MIN_VIEWS_GATE` (`15`), post-`2027-01-18`
 *      `cny_print <= 15` seasonality cap, `[15..150]` vertical exploration floor, `[90..150]`
 *      warm nudge delay, `cta_79_microcopy_id` enum, and optional `< 12-line` `/plan` snippet
 *      on Sunday when 7d net revenue `< COO_WEEKLY_REV_TARGET_USD` (`$1,500`).
 * 5. Commit Bounded Decision (`gtm_ops_config` + `gtm_coo_decisions` or `POST commit_coo_decision`),
 *    plus `undoCooDecisionInDb(db, decisionId)` for 1-tap `coo_undo:<decision_id>` restoration.
 * 6. Format & Send `< 750` Char Chinese FYI Telegram Receipt (zero approval prompts; skipped in `--dry-run`).
 */

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath, pathToFileURL } from "node:url";
import { checkEnterpriseDenylistSync } from "../siteready-lead-radar/qualify-smb-target.mjs";
import { sendReliableTelegram } from "./telegram-reliable.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKSPACE_ROOT = path.resolve(__dirname, "../..");
const MIGRATIONS_DIR = path.join(WORKSPACE_ROOT, "migrations");
const EU_REP_DENYLIST_PATH = path.join(__dirname, "eu-rep-denylist.json");

export const DEFAULT_PROD_BASE_URL = "https://siteready.agiscorecard.com";
export const COO_PROBE_USER_AGENT =
  "FleetAnalyticsProbe/1.0 SiteReadyAI-AutonomousCOO/1.0";

export const COO_HOOK_KEYS = Object.freeze([
  "cny_print",
  "bfsg_risk",
  "ecoback_de",
]);

export const COO_SUB_VERTICALS = Object.freeze([
  "EBIKE",
  "BALCONY_STORAGE",
  "PORTABLE_POWER",
]);

export const CTA_79_MICROCOPY_IDS = Object.freeze([
  "V1_CNY_LOCK_NO_GTIN",
  "V2_IMPORTER_GDPR_ZERO_COOKIE",
  "V3_ECOBACK_DE_CHANNEL_PERK",
]);

export const SEASONAL_PHASE_MODES = Object.freeze([
  "AUTO_CALENDAR",
  "PRE_CNY_PRINT_URGENCY",
  "POST_JAN18_TRANSIT_AND_BFSG",
  "POST_FEB18_ENFORCEMENT_LIVE",
]);

export const COO_CADENCES = Object.freeze(["DAILY_AUTO", "SUNDAY_AUTO"]);

export const COO_ACTION_STATUSES = Object.freeze([
  "AUTO_COMMITTED",
  "HOLD_SAMPLE_OR_COOLDOWN",
  "HOLD_FOUNDER_LOCKED",
  "AUTO_REVERTED_REGRESSION",
]);

export const DEFAULT_GTM_OPS_CONFIG = Object.freeze({
  active_hook_weights: Object.freeze({
    cny_print: 60,
    bfsg_risk: 25,
    ecoback_de: 15,
  }),
  vertical_quota_weights: Object.freeze({
    EBIKE: 100,
    BALCONY_STORAGE: 100,
    PORTABLE_POWER: 100,
  }),
  cta_79_microcopy_id: "V1_CNY_LOCK_NO_GTIN",
  warm_nudge_delay_mins: 105,
  seasonal_phase_mode: "AUTO_CALENDAR",
});

export const OPS_CONFIG_KEYS = Object.freeze([
  "active_hook_weights",
  "vertical_quota_weights",
  "cta_79_microcopy_id",
  "warm_nudge_delay_mins",
  "seasonal_phase_mode",
]);

export const JAN18_PRINT_CUTOFF_ISO = "2027-01-18T23:59:59.999Z";
export const FEB6_CNY_ISO = "2027-02-06T00:00:00.000Z";
export const FEB18_ENFORCEMENT_ISO = "2027-02-18T00:00:00.000Z";

export const STATUS_BADGES = Object.freeze({
  AUTO_COMMITTED: "[自动调优已生效]",
  HOLD_SAMPLE_OR_COOLDOWN: "[样本积累中/维持原判]",
  HOLD_FOUNDER_LOCKED: "[创始人锁定中/维持原判]",
  AUTO_REVERTED_REGRESSION: "[劣化已自动回滚]",
});

const EU_REP_DENYLIST_DOMAINS = (() => {
  try {
    const raw = JSON.parse(fs.readFileSync(EU_REP_DENYLIST_PATH, "utf8"));
    const list = Array.isArray(raw?.blocked_domains)
      ? raw.blocked_domains
      : Array.isArray(raw)
        ? raw
        : [];
    return new Set(list.map((d) => String(d).trim().toLowerCase()).filter(Boolean));
  } catch {
    return new Set();
  }
})();

const IMMUTABLE_FORBIDDEN_KEY_RE =
  /(creem|price|pricing|outreach_from|sender_domain|agiscorecard|uwg|de_eu|denylist|eu_rep|html|text_body|subject|recipient)/i;

const IMMUTABLE_FORBIDDEN_VALUE_RE =
  /(<\s*script|<\s*a\s|agiscorecard\.com|ecoflow|ankersolix|anker\.com|sigenergy|思格|jackery|bluetti|zendure|catl\.com|byd\.com|huawei\.com|sungrow|growatt|goodwe|deyeinverter|tesla\.com)/i;

/**
 * Checks whether a domain or brand is excluded by Negative ICP (`GEMINI.md` §4) or EU-Rep denylist.
 */
export function isExcludedByNegativeIcp(domainOrBrand, extraText = "") {
  const clean = String(domainOrBrand || "")
    .trim()
    .toLowerCase()
    .replace(/^https?:\/\//, "")
    .replace(/\/.*$/, "")
    .replace(/:\d+$/, "");
  if (!clean) return true;
  if (EU_REP_DENYLIST_DOMAINS.has(clean)) return true;
  for (const rep of EU_REP_DENYLIST_DOMAINS) {
    if (clean.endsWith(`.${rep}`)) return true;
  }
  const ent = checkEnterpriseDenylistSync(clean);
  if (ent?.blocked) return true;
  if (extraText && IMMUTABLE_FORBIDDEN_VALUE_RE.test(String(extraText))) {
    return true;
  }
  return false;
}

/**
 * Optionally loads shared TypeScript GTM modules via `tsx/esm/api` `tsImport` when explicitly
 * requested (`options.preferTsModules === true`) and all Stage-1 files are settled on disk.
 * Falls back cleanly to the built-in pure-JS engine so plain `node` execution is fast and immune
 * to partial concurrent edits or missing TS path aliases.
 */
export async function tryLoadSharedGtmTsModules(enabled = false) {
  if (!enabled) return null;
  try {
    const gtmLibDir = path.join(WORKSPACE_ROOT, "apps/web/src/lib/gtm");
    const required = [
      "ops-mutation-bounds.ts",
      "seasonality-clock.ts",
      "coo-autonomous-brain.ts",
      "telegram-fyi-receipt.ts",
    ];
    if (!required.every((f) => fs.existsSync(path.join(gtmLibDir, f)))) {
      return null;
    }
    const { tsImport } = await import("tsx/esm/api");
    const seasonality = await tsImport(
      pathToFileURL(path.join(gtmLibDir, "seasonality-clock.ts")).href,
      import.meta.url
    );
    const receipt = await tsImport(
      pathToFileURL(path.join(gtmLibDir, "telegram-fyi-receipt.ts")).href,
      import.meta.url
    );
    return { seasonality, receipt };
  } catch {
    return null;
  }
}

/**
 * Wraps either a Cloudflare D1-like async database (`prepare().bind().first()/all()/run()`)
 * or a Node 22 `DatabaseSync` instance into a uniform async `D1DatabaseLike` interface.
 */
export function ensureD1Adapter(dbOrSqlite) {
  if (!dbOrSqlite) return null;
  if (
    typeof dbOrSqlite.prepare === "function" &&
    !(dbOrSqlite instanceof DatabaseSync)
  ) {
    return dbOrSqlite;
  }

  const sqlite = dbOrSqlite;
  const normalizeParam = (v) => {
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
          const row = sqlite.prepare(query).get(...bound.map(normalizeParam));
          if (!row) return null;
          return colName ? (row[colName] ?? null) : row;
        },
        async all() {
          const trimmed = query.trim().toUpperCase();
          const prepared = sqlite.prepare(query);
          if (trimmed.startsWith("SELECT") || trimmed.includes("RETURNING")) {
            const rows = prepared.all(...bound.map(normalizeParam));
            return { results: rows, success: true, meta: { changes: 0 } };
          }
          const res = prepared.run(...bound.map(normalizeParam));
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
          const res = sqlite.prepare(query).run(...bound.map(normalizeParam));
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
    async exec(sql) {
      sqlite.exec(sql);
      return { count: 1, duration: 0 };
    },
  };
}

/**
 * Creates an in-memory SQLite D1 database (`DatabaseSync(":memory:")`) with all
 * repository SQL migrations (`0001`..`0004`) applied verbatim.
 */
export function createInMemoryCooDb() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("PRAGMA foreign_keys = ON;");
  const files = fs
    .readdirSync(MIGRATIONS_DIR)
    .filter((f) => f.endsWith(".sql"))
    .sort();
  for (const file of files) {
    sqlite.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), "utf8"));
  }
  return ensureD1Adapter(sqlite);
}

/**
 * Seeds deterministic offline SMB funnel rows into an in-memory SQLite DB for `--dry-run`
 * so `node tools/gtm/run-autonomous-coo.mjs --mode daily|sunday --dry-run` exercises the
 * entire SQLite -> Watchdog -> 2-Pass COO Brain -> Commit -> `<750` char FYI pipeline
 * with ZERO external network calls.
 */
export async function seedDryRunSmbFixtureInDb(db, nowIso) {
  const nowMs = Date.parse(nowIso);
  const tsRecent = new Date(nowMs - 18 * 3_600_000).toISOString();

  const cohorts = [
    {
      prefix: "rheinvolt-ebike",
      brandPrefix: "RheinVolt Mobility",
      subVertical: "EBIKE",
      hook: "cny_print",
      total: 14,
      views: 5,
      micro: 2,
      paid79: 1,
      paidAnnual: 0,
    },
    {
      prefix: "solarbalkon-speicher",
      brandPrefix: "SolarBalkon Direkt",
      subVertical: "BALCONY_STORAGE",
      hook: "ecoback_de",
      total: 14,
      views: 8,
      micro: 5,
      paid79: 2,
      paidAnnual: 1,
    },
    {
      prefix: "alpenkraft-power",
      brandPrefix: "AlpenKraft Portable",
      subVertical: "PORTABLE_POWER",
      hook: "bfsg_risk",
      total: 10,
      views: 5,
      micro: 3,
      paid79: 1,
      paidAnnual: 0,
    },
  ];

  let seq = 1;
  for (const c of cohorts) {
    for (let i = 1; i <= c.total; i += 1) {
      const domain = `${c.prefix}-${i}.de`;
      let status = "SENT";
      if (i <= c.paidAnnual) {
        status = "PAID_ANNUAL";
      } else if (i <= c.paidAnnual + c.paid79) {
        status = "PAID_79";
      } else if (i <= c.micro) {
        status = "SAMPLE_DOWNLOADED";
      } else if (i <= c.views) {
        status = "WARM_VISITED";
      }

      const snapshotJson = JSON.stringify({
        hook_key: c.hook,
        wcag_critical: 4,
        dpp_ready: false,
        ...(status === "PAID_ANNUAL" ? { revenue_usd: 420 } : {}),
      });

      await db
        .prepare(
          `INSERT OR IGNORE INTO gtm_leads (
            domain, brand_name, legal_entity, entity_region, sub_vertical,
            contact_email, email_role, flagship_sku, wcag_critical_count,
            mx_valid, audit_snapshot_json, audit_live_verified,
            outreach_channel, outreach_status, created_at, updated_at
          ) VALUES (?, ?, ?, 'CN_HK', ?, ?, 'compliance', 'EU-BATT-2027', 4, 1, ?, 1, 'EMAIL_AND_LINKEDIN', ?, ?, ?)`
        )
        .bind(
          domain,
          `${c.brandPrefix} ${i}`,
          `Shenzhen ${c.brandPrefix} Co., Ltd.`,
          c.subVertical,
          `compliance@${domain}`,
          snapshotJson,
          status,
          tsRecent,
          tsRecent
        )
        .run();

      await db
        .prepare(
          `INSERT OR IGNORE INTO gtm_send_queue (
            queue_id, domain, recipient_email, step_type, subject, text_body,
            scheduled_for, sent_at, provider_msg_id, status, created_at
          ) VALUES (?, ?, ?, 'INITIAL_CNY_AUDIT', ?, ?, ?, ?, ?, 'SENT', ?)`
        )
        .bind(
          `q_dry_${seq}`,
          domain,
          `compliance@${domain}`,
          `[${c.hook}] EU Battery DPP Readiness ${domain}`,
          `https://siteready.agiscorecard.com/scorecard/eu-audit/${domain}?hook=${c.hook}`,
          tsRecent,
          tsRecent,
          `dry_msg_${seq}`,
          tsRecent
        )
        .run();

      if (i <= c.views) {
        await db
          .prepare(
            `INSERT OR IGNORE INTO gtm_intent_events (
              event_id, domain, event_type, country_code, session_hash, created_at
            ) VALUES (?, ?, 'HUMAN_DWELL_20S', 'DE', ?, ?)`
          )
          .bind(`ev_dwell_${seq}`, domain, `sess_${seq}`, tsRecent)
          .run();
      }
      if (i <= c.micro) {
        await db
          .prepare(
            `INSERT OR IGNORE INTO gtm_intent_events (
              event_id, domain, event_type, country_code, session_hash, created_at
            ) VALUES (?, ?, 'SAMPLE_CMYK_DOWNLOAD', 'DE', ?, ?)`
          )
          .bind(`ev_sample_${seq}`, domain, `sess_${seq}`, tsRecent)
          .run();
        await db
          .prepare(
            `INSERT OR IGNORE INTO gtm_intent_events (
              event_id, domain, event_type, country_code, session_hash, created_at
            ) VALUES (?, ?, 'CHECKOUT_79_CLICK', 'DE', ?, ?)`
          )
          .bind(`ev_chk_${seq}`, domain, `sess_${seq}`, tsRecent)
          .run();
      }
      seq += 1;
    }
  }
}

/**
 * Resolves calendar seasonality relative to:
 * - `2027-01-18T23:59:59.999Z` (pre-CNY print-house cutoff)
 * - `2027-02-06T00:00:00.000Z` (CNY)
 * - `2027-02-18T00:00:00.000Z` (EU Battery QR/DPP enforcement live)
 */
export function resolveExportSeasonality(nowIso = new Date().toISOString()) {
  const nowMs = Date.parse(nowIso);
  const jan18Ms = Date.parse(JAN18_PRINT_CUTOFF_ISO);
  const feb6Ms = Date.parse(FEB6_CNY_ISO);
  const feb18Ms = Date.parse(FEB18_ENFORCEMENT_ISO);

  const isAfterJan18PrintCutoff = nowMs > jan18Ms;
  const isAfterFeb6Cny = nowMs >= feb6Ms;
  const isAfterFeb18Enforcement = nowMs >= feb18Ms;

  let phase = "PRE_CNY_PRINT_URGENCY";
  if (isAfterFeb18Enforcement) {
    phase = "POST_FEB18_ENFORCEMENT_LIVE";
  } else if (isAfterJan18PrintCutoff) {
    phase = "POST_JAN18_TRANSIT_AND_BFSG";
  }

  return {
    phase,
    nowIso,
    isAfterJan18PrintCutoff,
    isAfterFeb6Cny,
    isAfterFeb18Enforcement,
    maxCnyPrintHookWeight: isAfterJan18PrintCutoff ? 15 : 80,
    emphasizeTransitDppBackfill: isAfterJan18PrintCutoff,
    emphasizeBfsgStorefrontRisk: isAfterJan18PrintCutoff,
  };
}

/**
 * Enforces integer hook weights (`>= 10` each, exact sum `100`) and post-`2027-01-18`
 * `cny_print <= 15` seasonality cap, redistributing excess deterministically to
 * `bfsg_risk` and `ecoback_de`.
 */
export function enforceSeasonalHookWeightCaps(rawWeights, nowIso) {
  const season = resolveExportSeasonality(nowIso);
  let cny = Math.max(10, Math.round(Number(rawWeights?.cny_print ?? 60)));
  let bfsg = Math.max(10, Math.round(Number(rawWeights?.bfsg_risk ?? 25)));
  let eco = Math.max(10, Math.round(Number(rawWeights?.ecoback_de ?? 15)));

  // Normalize sum to 100 first while respecting >= 10 floor
  const total = cny + bfsg + eco;
  if (total !== 100) {
    const scale = 70 / Math.max(1, cny - 10 + (bfsg - 10) + (eco - 10));
    cny = 10 + Math.max(0, Math.round((cny - 10) * scale));
    bfsg = 10 + Math.max(0, Math.round((bfsg - 10) * scale));
    eco = 100 - cny - bfsg;
    if (eco < 10) {
      const deficit = 10 - eco;
      eco = 10;
      if (cny - deficit >= 10) {
        cny -= deficit;
      } else {
        const takeCny = Math.max(0, cny - 10);
        cny -= takeCny;
        bfsg = Math.max(10, bfsg - (deficit - takeCny));
      }
    }
  }

  let wasCapped = false;
  if (cny > season.maxCnyPrintHookWeight) {
    const excess = cny - season.maxCnyPrintHookWeight;
    cny = season.maxCnyPrintHookWeight;
    // Shift ~65% of excess to bfsg_risk and ~35% to ecoback_de (favoring the stronger of the two)
    const bfsgShare = bfsg >= eco ? Math.ceil(excess * 0.65) : Math.floor(excess * 0.45);
    const ecoShare = excess - bfsgShare;
    bfsg += bfsgShare;
    eco += ecoShare;
    wasCapped = true;
  }

  // Final exact sum == 100 & >= 10 guard
  const drift = 100 - (cny + bfsg + eco);
  if (drift !== 0) {
    if (bfsg + drift >= 10) {
      bfsg += drift;
    } else {
      eco += drift;
    }
  }

  return {
    weights: {
      cny_print: cny,
      bfsg_risk: bfsg,
      ecoback_de: eco,
    },
    wasCapped,
    phase: season.phase,
  };
}

/**
 * Validates an autonomous mutation proposal against bounded numeric/enum constraints
 * and immutable governance exclusions (`GEMINI.md`).
 */
export function validateBoundedCooMutation(rawProposal, options = {}) {
  if (!rawProposal || typeof rawProposal !== "object" || Array.isArray(rawProposal)) {
    return {
      ok: false,
      status: "REJECTED_INVALID_SCHEMA",
      reason: "Mutation proposal must be a plain JSON object.",
    };
  }

  const serialized = JSON.stringify(rawProposal);
  if (IMMUTABLE_FORBIDDEN_VALUE_RE.test(serialized)) {
    return {
      ok: false,
      status: "REJECTED_IMMUTABLE_BOUNDARY",
      reason: "Mutation contains forbidden enterprise denylist, HTML, or agiscorecard.com token.",
    };
  }

  for (const key of Object.keys(rawProposal)) {
    if (!OPS_CONFIG_KEYS.includes(key)) {
      const isImmutable = IMMUTABLE_FORBIDDEN_KEY_RE.test(key);
      return {
        ok: false,
        status: isImmutable ? "REJECTED_IMMUTABLE_BOUNDARY" : "REJECTED_INVALID_SCHEMA",
        reason: `Unpermitted config key "${key}".`,
      };
    }
  }

  const nowIso = options.nowIso || new Date().toISOString();
  const lockUntil =
    options.manualLockUntil ?? options.currentConfig?.manual_lock_until ?? null;
  if (lockUntil && Date.parse(lockUntil) > Date.parse(nowIso)) {
    return {
      ok: false,
      status: "HOLD_FOUNDER_LOCKED",
      manualLockUntil: lockUntil,
      reason: `Founder manual lock active until ${lockUntil}.`,
    };
  }

  const validated = {};

  if (rawProposal.active_hook_weights !== undefined) {
    const hw = rawProposal.active_hook_weights;
    if (!hw || typeof hw !== "object" || Array.isArray(hw)) {
      return { ok: false, status: "REJECTED_INVALID_SCHEMA", reason: "Invalid active_hook_weights." };
    }
    for (const k of Object.keys(hw)) {
      if (!COO_HOOK_KEYS.includes(k)) {
        return { ok: false, status: "REJECTED_INVALID_SCHEMA", reason: `Unknown hook key "${k}".` };
      }
    }
    const cny = Number(hw.cny_print);
    const bfsg = Number(hw.bfsg_risk);
    const eco = Number(hw.ecoback_de);
    if (
      !Number.isInteger(cny) ||
      !Number.isInteger(bfsg) ||
      !Number.isInteger(eco) ||
      cny < 10 ||
      bfsg < 10 ||
      eco < 10 ||
      cny + bfsg + eco !== 100
    ) {
      return {
        ok: false,
        status: "REJECTED_INVALID_SCHEMA",
        reason: "active_hook_weights must be integers >= 10 summing strictly to 100.",
      };
    }
    const season = resolveExportSeasonality(nowIso);
    if (cny > season.maxCnyPrintHookWeight) {
      return {
        ok: false,
        status: "REJECTED_SEASONAL_CAP",
        reason: `cny_print (${cny}) exceeds seasonal cap (${season.maxCnyPrintHookWeight}) for ${season.phase}.`,
      };
    }
    validated.active_hook_weights = {
      cny_print: cny,
      bfsg_risk: bfsg,
      ecoback_de: eco,
    };
  }

  if (rawProposal.vertical_quota_weights !== undefined) {
    const vw = rawProposal.vertical_quota_weights;
    if (!vw || typeof vw !== "object" || Array.isArray(vw)) {
      return {
        ok: false,
        status: "REJECTED_INVALID_SCHEMA",
        reason: "Invalid vertical_quota_weights.",
      };
    }
    for (const k of Object.keys(vw)) {
      if (!COO_SUB_VERTICALS.includes(k)) {
        return { ok: false, status: "REJECTED_INVALID_SCHEMA", reason: `Unknown vertical "${k}".` };
      }
    }
    const eb = Number(vw.EBIKE);
    const bs = Number(vw.BALCONY_STORAGE);
    const pp = Number(vw.PORTABLE_POWER);
    if (
      !Number.isInteger(eb) ||
      !Number.isInteger(bs) ||
      !Number.isInteger(pp) ||
      eb < 15 ||
      eb > 150 ||
      bs < 15 ||
      bs > 150 ||
      pp < 15 ||
      pp > 150
    ) {
      return {
        ok: false,
        status: "REJECTED_INVALID_SCHEMA",
        reason: "vertical_quota_weights must be integers in [15..150].",
      };
    }
    validated.vertical_quota_weights = {
      EBIKE: eb,
      BALCONY_STORAGE: bs,
      PORTABLE_POWER: pp,
    };
  }

  if (rawProposal.cta_79_microcopy_id !== undefined) {
    const cta = String(rawProposal.cta_79_microcopy_id);
    if (!CTA_79_MICROCOPY_IDS.includes(cta)) {
      return {
        ok: false,
        status: "REJECTED_INVALID_SCHEMA",
        reason: `Invalid cta_79_microcopy_id "${cta}".`,
      };
    }
    validated.cta_79_microcopy_id = cta;
  }

  if (rawProposal.warm_nudge_delay_mins !== undefined) {
    const delay = Number(rawProposal.warm_nudge_delay_mins);
    if (!Number.isInteger(delay) || delay < 90 || delay > 150) {
      return {
        ok: false,
        status: "REJECTED_INVALID_SCHEMA",
        reason: "warm_nudge_delay_mins must be an integer in [90..150].",
      };
    }
    validated.warm_nudge_delay_mins = delay;
  }

  if (rawProposal.seasonal_phase_mode !== undefined) {
    const mode = String(rawProposal.seasonal_phase_mode);
    if (!SEASONAL_PHASE_MODES.includes(mode)) {
      return {
        ok: false,
        status: "REJECTED_INVALID_SCHEMA",
        reason: `Invalid seasonal_phase_mode "${mode}".`,
      };
    }
    validated.seasonal_phase_mode = mode;
  }

  const current = options.currentConfig || DEFAULT_GTM_OPS_CONFIG;
  const appliedDiff = computeConfigDiff(current, validated);

  return {
    ok: true,
    status: "VALIDATED",
    mutation: validated,
    appliedDiff,
  };
}

export function computeConfigDiff(currentConfig, mutation) {
  const diff = {};
  for (const key of OPS_CONFIG_KEYS) {
    if (mutation[key] === undefined) continue;
    const prevVal = currentConfig?.[key];
    const nextVal = mutation[key];
    if (JSON.stringify(prevVal) !== JSON.stringify(nextVal)) {
      diff[key] = { from: prevVal, to: nextVal };
    }
  }
  return diff;
}

/**
 * Reads and normalizes `gtm_ops_config` from SQLite/D1, seeding defaults if missing.
 */
export async function readOpsConfigFromDb(rawDb, nowIso = new Date().toISOString()) {
  const db = ensureD1Adapter(rawDb);
  for (const key of OPS_CONFIG_KEYS) {
    await db
      .prepare(
        `INSERT OR IGNORE INTO gtm_ops_config (
          config_key, config_value_json, previous_value_json,
          baseline_metrics_json, manual_lock_until, updated_by, updated_at
        ) VALUES (?, ?, NULL, NULL, NULL, 'coo_seed', ?)`
      )
      .bind(key, JSON.stringify(DEFAULT_GTM_OPS_CONFIG[key]), nowIso)
      .run();
  }

  const res = await db
    .prepare(
      `SELECT config_key, config_value_json, previous_value_json,
              baseline_metrics_json, manual_lock_until, updated_by, updated_at
       FROM gtm_ops_config`
    )
    .all();

  const snapshot = {
    active_hook_weights: { ...DEFAULT_GTM_OPS_CONFIG.active_hook_weights },
    vertical_quota_weights: { ...DEFAULT_GTM_OPS_CONFIG.vertical_quota_weights },
    cta_79_microcopy_id: DEFAULT_GTM_OPS_CONFIG.cta_79_microcopy_id,
    warm_nudge_delay_mins: DEFAULT_GTM_OPS_CONFIG.warm_nudge_delay_mins,
    seasonal_phase_mode: DEFAULT_GTM_OPS_CONFIG.seasonal_phase_mode,
    manual_lock_until: null,
    updated_by: "migration_0004",
    updated_at: nowIso,
    rows: {},
  };

  for (const row of res.results || []) {
    const key = String(row.config_key);
    snapshot.rows[key] = row;
    let parsed;
    try {
      parsed = JSON.parse(String(row.config_value_json));
    } catch {
      parsed = DEFAULT_GTM_OPS_CONFIG[key];
    }
    if (OPS_CONFIG_KEYS.includes(key) && parsed !== undefined) {
      snapshot[key] = parsed;
    }
    if (row.manual_lock_until) {
      if (
        !snapshot.manual_lock_until ||
        Date.parse(String(row.manual_lock_until)) > Date.parse(snapshot.manual_lock_until)
      ) {
        snapshot.manual_lock_until = String(row.manual_lock_until);
      }
    }
    if (row.updated_at && String(row.updated_at) >= String(snapshot.updated_at || "")) {
      snapshot.updated_at = String(row.updated_at);
      snapshot.updated_by = String(row.updated_by || snapshot.updated_by);
    }
  }

  return snapshot;
}

/**
 * Generates a compact unique `decision_id` (`<= 28` bytes so `coo_undo:<id>` is always `<= 64` bytes).
 */
export function generateCooDecisionId(nowIso = new Date().toISOString()) {
  const ymd = nowIso.slice(0, 10).replace(/-/g, "");
  const rand = crypto.randomBytes(4).toString("hex");
  return `coo_${ymd}_${rand}`;
}

/**
 * Restores `previous_value_json` across all `gtm_ops_config` rows mutated by `decisionId`
 * (supports raw `<decision_id>` or Telegram callback payload `"coo_undo:<decision_id>"`).
 */
export async function undoCooDecisionInDb(rawDb, decisionId, options = {}) {
  const db = ensureD1Adapter(rawDb);
  const nowIso = options.nowIso || new Date().toISOString();
  const actor = options.actor || "founder_undo";
  const cleanId =
    typeof decisionId === "string"
      ? decisionId.trim().replace(/^coo_undo:/i, "")
      : "";

  let keysToRestore = [];
  let diffMap = {};

  if (cleanId) {
    const decisionRow = await db
      .prepare(
        "SELECT decision_id, applied_diff_json FROM gtm_coo_decisions WHERE decision_id = ?"
      )
      .bind(cleanId)
      .first();

    if (!decisionRow) {
      return {
        ok: false,
        decisionId: cleanId,
        restoredKeys: [],
        reason: `Decision "${cleanId}" not found.`,
      };
    }

    try {
      diffMap = JSON.parse(String(decisionRow.applied_diff_json || "{}")) || {};
      keysToRestore = Object.keys(diffMap).filter((k) => OPS_CONFIG_KEYS.includes(k));
    } catch {
      keysToRestore = [];
    }
  }

  if (keysToRestore.length === 0) {
    const prevRows = await db
      .prepare(
        "SELECT config_key FROM gtm_ops_config WHERE previous_value_json IS NOT NULL"
      )
      .all();
    keysToRestore = (prevRows.results || [])
      .map((r) => String(r.config_key))
      .filter((k) => OPS_CONFIG_KEYS.includes(k));
  }

  const restoredKeys = [];
  const restoredDiff = {};

  for (const key of keysToRestore) {
    const row = await db
      .prepare(
        "SELECT config_key, config_value_json, previous_value_json FROM gtm_ops_config WHERE config_key = ?"
      )
      .bind(key)
      .first();
    if (!row) continue;

    let targetJson = row.previous_value_json ? String(row.previous_value_json) : null;
    if (!targetJson && diffMap[key] && diffMap[key].from !== undefined) {
      targetJson = JSON.stringify(diffMap[key].from);
    }
    if (!targetJson) continue;

    let currentParsed = null;
    let restoredParsed = null;
    try {
      currentParsed = JSON.parse(String(row.config_value_json));
      restoredParsed = JSON.parse(targetJson);
    } catch {
      // keep raw strings if non-standard
    }

    await db
      .prepare(
        `UPDATE gtm_ops_config
         SET config_value_json = ?,
             updated_by = ?,
             updated_at = ?
         WHERE config_key = ?`
      )
      .bind(targetJson, actor, nowIso, key)
      .run();

    restoredKeys.push(key);
    restoredDiff[key] = {
      from: currentParsed,
      to: restoredParsed,
    };

    if (
      key === "vertical_quota_weights" &&
      restoredParsed &&
      typeof restoredParsed === "object"
    ) {
      try {
        await db
          .prepare(
            `UPDATE gtm_autonomy_state
             SET weight_ebike = ?,
                 weight_balcony_storage = ?,
                 weight_portable_power = ?,
                 updated_at = ?
             WHERE singleton_id = 1`
          )
          .bind(
            Number(restoredParsed.EBIKE ?? 100),
            Number(restoredParsed.BALCONY_STORAGE ?? 100),
            Number(restoredParsed.PORTABLE_POWER ?? 100),
            nowIso
          )
          .run();
      } catch {
        // optional sync when gtm_autonomy_state exists
      }
    }
  }

  const config = await readOpsConfigFromDb(db, nowIso);
  return {
    ok: true,
    decisionId: cleanId || null,
    restoredKeys,
    restoredDiff,
    config,
  };
}

/**
 * Atomically snapshots `previous_value_json` + `baseline_metrics_json` in `gtm_ops_config`,
 * applies bounded mutations, and records the `gtm_coo_decisions` audit row.
 */
export async function commitCooDecisionInDb(rawDb, params) {
  const db = ensureD1Adapter(rawDb);
  const nowIso = params.nowIso || new Date().toISOString();
  const decisionId = params.decisionId || generateCooDecisionId(nowIso);
  const cadence = params.cadence === "SUNDAY_AUTO" ? "SUNDAY_AUTO" : "DAILY_AUTO";
  const actionStatus = params.actionStatus;
  const mutation = params.mutation || {};
  const baselineJson = params.baselineMetrics
    ? JSON.stringify(params.baselineMetrics)
    : null;
  const updatedBy = params.updatedBy || `coo_${cadence.toLowerCase()}:${decisionId}`;

  const currentConfig = await readOpsConfigFromDb(db, nowIso);
  const appliedDiff =
    params.appliedDiff && Object.keys(params.appliedDiff).length > 0
      ? params.appliedDiff
      : computeConfigDiff(currentConfig, mutation);

  if (actionStatus === "AUTO_COMMITTED") {
    for (const [key, nextVal] of Object.entries(mutation)) {
      if (!OPS_CONFIG_KEYS.includes(key) || nextVal === undefined) continue;
      const nextJson = JSON.stringify(nextVal);
      const existing = await db
        .prepare("SELECT config_value_json FROM gtm_ops_config WHERE config_key = ?")
        .bind(key)
        .first();
      const prevJson = existing ? String(existing.config_value_json) : null;
      if (prevJson === nextJson) continue;

      await db
        .prepare(
          `UPDATE gtm_ops_config
           SET previous_value_json = config_value_json,
               config_value_json = ?,
               baseline_metrics_json = ?,
               updated_by = ?,
               updated_at = ?
           WHERE config_key = ?`
        )
        .bind(nextJson, baselineJson, updatedBy, nowIso, key)
        .run();

      if (
        key === "vertical_quota_weights" &&
        nextVal &&
        typeof nextVal === "object"
      ) {
        try {
          await db
            .prepare(
              `UPDATE gtm_autonomy_state
               SET weight_ebike = ?,
                   weight_balcony_storage = ?,
                   weight_portable_power = ?,
                   updated_at = ?
               WHERE singleton_id = 1`
            )
            .bind(
              Number(nextVal.EBIKE ?? 100),
              Number(nextVal.BALCONY_STORAGE ?? 100),
              Number(nextVal.PORTABLE_POWER ?? 100),
              nowIso
            )
            .run();
        } catch {
          // optional sync when gtm_autonomy_state exists
        }
      }
    }
  }

  await db
    .prepare(
      `INSERT INTO gtm_coo_decisions (
        decision_id,
        cadence,
        action_status,
        bottleneck_stage,
        red_team_finding,
        coo_rationale,
        applied_diff_json,
        next_optional_plan_cmd,
        views_at_commit,
        micro_conv_rate_at_commit,
        created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    )
    .bind(
      decisionId,
      cadence,
      actionStatus,
      String(params.bottleneckStage || "NONE"),
      String(params.redTeamFinding || "No anomaly."),
      String(params.cooRationale || "Holding current configuration."),
      JSON.stringify(appliedDiff || {}),
      params.nextOptionalPlanCmd ?? null,
      Math.max(0, Math.round(Number(params.viewsAtCommit ?? 0))),
      Number(params.microConvRateAtCommit ?? 0),
      nowIso
    )
    .run();

  const updatedConfig = await readOpsConfigFromDb(db, nowIso);
  return {
    decisionId,
    cadence,
    actionStatus,
    appliedDiff,
    config: updatedConfig,
  };
}

function inferHookKeyFromRecord(lead, queueRowsForDomain) {
  if (lead?.audit_snapshot_json) {
    try {
      const snap =
        typeof lead.audit_snapshot_json === "string"
          ? JSON.parse(lead.audit_snapshot_json)
          : lead.audit_snapshot_json;
      const candidate = snap?.hook_key || snap?.hook || snap?.angle;
      if (COO_HOOK_KEYS.includes(candidate)) return candidate;
    } catch {
      // fall through
    }
  }
  for (const q of queueRowsForDomain || []) {
    const combined = `${q.subject || ""} ${q.text_body || ""}`.toLowerCase();
    if (combined.includes("hook=ecoback_de") || combined.includes("[ecoback_de]") || combined.includes("ecoback") || combined.includes("getecoback")) {
      return "ecoback_de";
    }
    if (combined.includes("hook=bfsg_risk") || combined.includes("[bfsg_risk]") || combined.includes("bfsg") || combined.includes("barrierefrei") || combined.includes("wcag")) {
      return "bfsg_risk";
    }
    if (combined.includes("hook=cny_print") || combined.includes("[cny_print]") || combined.includes("cny") || combined.includes("print") || combined.includes("lock_mode=pre_cny")) {
      return "cny_print";
    }
  }
  if (lead?.sub_vertical === "BALCONY_STORAGE") return "ecoback_de";
  if (lead?.sub_vertical === "PORTABLE_POWER") return "bfsg_risk";
  return "cny_print";
}

function estimateLeadRevenueUsd(lead) {
  if (lead?.audit_snapshot_json) {
    try {
      const snap =
        typeof lead.audit_snapshot_json === "string"
          ? JSON.parse(lead.audit_snapshot_json)
          : lead.audit_snapshot_json;
      if (typeof snap?.revenue_usd === "number" && snap.revenue_usd >= 0) {
        return snap.revenue_usd;
      }
    } catch {
      // fall through
    }
  }
  if (lead?.outreach_status === "PAID_ANNUAL") {
    return lead?.sub_vertical === "BALCONY_STORAGE" ? 1499 : 499;
  }
  if (lead?.outreach_status === "PAID_79") {
    return 79;
  }
  return 0;
}

/**
 * Queries 24h & 7d SMB telemetry, `gtm_ops_config`, and recent `gtm_coo_decisions` directly from SQLite/D1,
 * unconditionally stripping any Negative ICP / EU-Rep domains.
 */
export async function pullTelemetryFromDb(rawDb, nowIso = new Date().toISOString()) {
  const db = ensureD1Adapter(rawDb);
  const nowMs = Date.parse(nowIso);
  const cutoff7dIso = new Date(nowMs - 7 * 86_400_000).toISOString();
  const cutoff24hIso = new Date(nowMs - 86_400_000).toISOString();

  const opsConfig = await readOpsConfigFromDb(db, nowIso);

  const leadsRes = await db.prepare("SELECT * FROM gtm_leads").all();
  const eventsRes = await db.prepare("SELECT * FROM gtm_intent_events").all();
  const queueRes = await db.prepare("SELECT * FROM gtm_send_queue").all();
  const decisionsRes = await db
    .prepare(
      "SELECT * FROM gtm_coo_decisions ORDER BY created_at DESC, rowid DESC LIMIT 25"
    )
    .all();

  let autonomyState = null;
  try {
    autonomyState = await db
      .prepare("SELECT * FROM gtm_autonomy_state WHERE singleton_id = 1")
      .first();
  } catch {
    autonomyState = null;
  }

  const allLeads = (leadsRes.results || []).filter(
    (l) => !isExcludedByNegativeIcp(l.domain, `${l.brand_name || ""} ${l.legal_entity || ""}`)
  );
  const allowedDomains = new Set(
    allLeads.map((l) => String(l.domain).trim().toLowerCase())
  );

  const allEvents = (eventsRes.results || []).filter((e) => {
    const dom = String(e.domain || "").trim().toLowerCase();
    if (isExcludedByNegativeIcp(dom)) return false;
    return allowedDomains.size === 0 || allowedDomains.has(dom) || !isExcludedByNegativeIcp(dom);
  });

  const allQueue = (queueRes.results || []).filter(
    (q) => !isExcludedByNegativeIcp(q.domain)
  );

  const queueByDomain = new Map();
  for (const q of allQueue) {
    const dom = String(q.domain || "").trim().toLowerCase();
    if (!queueByDomain.has(dom)) queueByDomain.set(dom, []);
    queueByDomain.get(dom).push(q);
  }

  const eventsByDomain = new Map();
  for (const ev of allEvents) {
    const dom = String(ev.domain || "").trim().toLowerCase();
    if (!eventsByDomain.has(dom)) eventsByDomain.set(dom, []);
    eventsByDomain.get(dom).push(ev);
  }

  const hookStats = {
    cny_print: { sends: 0, views: 0, microConversions: 0, paidCount: 0, revenueUsd: 0 },
    bfsg_risk: { sends: 0, views: 0, microConversions: 0, paidCount: 0, revenueUsd: 0 },
    ecoback_de: { sends: 0, views: 0, microConversions: 0, paidCount: 0, revenueUsd: 0 },
  };

  const verticalStats = {
    EBIKE: {
      leads: 0,
      sends: 0,
      views: 0,
      sampleDownloads: 0,
      checkoutClicks: 0,
      microConversions: 0,
      paid79: 0,
      paidAnnual: 0,
      revenueUsd: 0,
    },
    BALCONY_STORAGE: {
      leads: 0,
      sends: 0,
      views: 0,
      sampleDownloads: 0,
      checkoutClicks: 0,
      microConversions: 0,
      paid79: 0,
      paidAnnual: 0,
      revenueUsd: 0,
    },
    PORTABLE_POWER: {
      leads: 0,
      sends: 0,
      views: 0,
      sampleDownloads: 0,
      checkoutClicks: 0,
      microConversions: 0,
      paid79: 0,
      paidAnnual: 0,
      revenueUsd: 0,
    },
  };

  const SENT_STATUSES = new Set([
    "SENT",
    "WARM_VISITED",
    "SAMPLE_DOWNLOADED",
    "PAID_79",
    "PAID_ANNUAL",
  ]);
  const MICRO_EVENT_TYPES = new Set([
    "SAMPLE_CMYK_DOWNLOAD",
    "CHECKOUT_79_CLICK",
    "PREVIEW_DPP_CLICK",
  ]);

  let sent7d = 0;
  let sentTotal = 0;
  let humanViews7d = 0;
  let humanViewsTotal = 0;
  let microConversions7d = 0;
  let microConversionsTotal = 0;
  let checkoutClicks7d = 0;
  let sampleDownloads7d = 0;
  let escapeHatchExpands7d = 0;
  let paid79Count7d = 0;
  let paidAnnualCount7d = 0;
  let netRevenue24hUsd = 0;
  let netRevenue7dUsd = 0;
  let unpaidWarmLeadsCount = 0;

  for (const lead of allLeads) {
    const dom = String(lead.domain).trim().toLowerCase();
    const sv = COO_SUB_VERTICALS.includes(lead.sub_vertical)
      ? lead.sub_vertical
      : "EBIKE";
    const domQueue = queueByDomain.get(dom) || [];
    const domEvents = eventsByDomain.get(dom) || [];
    const hookKey = inferHookKeyFromRecord(lead, domQueue);

    const updatedIso = String(lead.updated_at || lead.created_at || nowIso);
    const in7d = updatedIso >= cutoff7dIso;
    const in24h = updatedIso >= cutoff24hIso;

    verticalStats[sv].leads += 1;

    const wasSent =
      SENT_STATUSES.has(lead.outreach_status) ||
      domQueue.some((q) => q.status === "SENT");

    const hasDwellTotal =
      ["WARM_VISITED", "SAMPLE_DOWNLOADED", "PAID_79", "PAID_ANNUAL"].includes(
        lead.outreach_status
      ) || domEvents.some((e) => e.event_type === "HUMAN_DWELL_20S");

    const hasDwell7d =
      (in7d &&
        ["WARM_VISITED", "SAMPLE_DOWNLOADED", "PAID_79", "PAID_ANNUAL"].includes(
          lead.outreach_status
        )) ||
      domEvents.some(
        (e) => e.event_type === "HUMAN_DWELL_20S" && String(e.created_at || nowIso) >= cutoff7dIso
      );

    const hasMicroTotal =
      ["SAMPLE_DOWNLOADED", "PAID_79", "PAID_ANNUAL"].includes(lead.outreach_status) ||
      domEvents.some((e) => MICRO_EVENT_TYPES.has(e.event_type));

    const hasMicro7d =
      (in7d &&
        ["SAMPLE_DOWNLOADED", "PAID_79", "PAID_ANNUAL"].includes(lead.outreach_status)) ||
      domEvents.some(
        (e) =>
          MICRO_EVENT_TYPES.has(e.event_type) && String(e.created_at || nowIso) >= cutoff7dIso
      );

    if (wasSent) {
      sentTotal += 1;
      if (in7d || domQueue.some((q) => q.status === "SENT" && String(q.sent_at || q.created_at || nowIso) >= cutoff7dIso)) {
        sent7d += 1;
        hookStats[hookKey].sends += 1;
        verticalStats[sv].sends += 1;
      }
    }

    if (hasDwellTotal) humanViewsTotal += 1;
    if (hasDwell7d) {
      humanViews7d += 1;
      hookStats[hookKey].views += 1;
      verticalStats[sv].views += 1;
    }

    if (hasMicroTotal) microConversionsTotal += 1;
    if (hasMicro7d) {
      microConversions7d += 1;
      hookStats[hookKey].microConversions += 1;
      verticalStats[sv].microConversions += 1;
    }

    if (
      lead.outreach_status === "WARM_VISITED" ||
      lead.outreach_status === "SAMPLE_DOWNLOADED"
    ) {
      unpaidWarmLeadsCount += 1;
    }

    const rev = estimateLeadRevenueUsd(lead);
    if (rev > 0 && in7d) {
      netRevenue7dUsd += rev;
      hookStats[hookKey].paidCount += 1;
      hookStats[hookKey].revenueUsd += rev;
      verticalStats[sv].revenueUsd += rev;
      if (lead.outreach_status === "PAID_79") {
        paid79Count7d += 1;
        verticalStats[sv].paid79 += 1;
      } else if (lead.outreach_status === "PAID_ANNUAL") {
        paidAnnualCount7d += 1;
        verticalStats[sv].paidAnnual += 1;
      }
    }
    if (rev > 0 && in24h) {
      netRevenue24hUsd += rev;
    }
  }

  // Also count standalone intent events for domains not yet in gtm_leads
  const standaloneDwellDomains = new Set();
  const standaloneMicroDomains = new Set();
  for (const ev of allEvents) {
    const dom = String(ev.domain || "").trim().toLowerCase();
    const in7d = String(ev.created_at || nowIso) >= cutoff7dIso;
    if (in7d) {
      if (ev.event_type === "SAMPLE_CMYK_DOWNLOAD") sampleDownloads7d += 1;
      if (ev.event_type === "CHECKOUT_79_CLICK") checkoutClicks7d += 1;
      if (ev.event_type === "ESCAPE_HATCH_EXPAND") escapeHatchExpands7d += 1;
    }
    if (!allowedDomains.has(dom)) {
      if (ev.event_type === "HUMAN_DWELL_20S") standaloneDwellDomains.add(dom);
      if (MICRO_EVENT_TYPES.has(ev.event_type)) standaloneMicroDomains.add(dom);
    }
  }

  humanViewsTotal += standaloneDwellDomains.size;
  humanViews7d += standaloneDwellDomains.size;
  microConversionsTotal += standaloneMicroDomains.size;
  microConversions7d += standaloneMicroDomains.size;

  for (const lead of allLeads) {
    const sv = COO_SUB_VERTICALS.includes(lead.sub_vertical)
      ? lead.sub_vertical
      : "EBIKE";
    const dom = String(lead.domain).trim().toLowerCase();
    const domEvents = eventsByDomain.get(dom) || [];
    if (
      lead.outreach_status === "SAMPLE_DOWNLOADED" ||
      domEvents.some((e) => e.event_type === "SAMPLE_CMYK_DOWNLOAD")
    ) {
      verticalStats[sv].sampleDownloads += 1;
    }
    if (domEvents.some((e) => e.event_type === "CHECKOUT_79_CLICK")) {
      verticalStats[sv].checkoutClicks += 1;
    }
  }

  const bouncedCount = allQueue.filter((q) => q.status === "FAILED_BOUNCE").length;
  const sentQueueCount = allQueue.filter((q) => q.status === "SENT").length;
  const effectiveSent7d = Math.max(sent7d, sentQueueCount);
  const bounceRatePct =
    autonomyState && Number(autonomyState.sent_rolling_50) > 0
      ? (Number(autonomyState.bounced_rolling_50 || 0) /
          Number(autonomyState.sent_rolling_50)) *
        100
      : effectiveSent7d > 0
        ? (bouncedCount / Math.max(1, effectiveSent7d + bouncedCount)) * 100
        : 0;

  return {
    opsConfig,
    decisions: decisionsRes.results || [],
    metrics: {
      sent7d: effectiveSent7d,
      sentTotal: Math.max(sentTotal, sentQueueCount),
      deliveredEmails7d: Math.max(0, effectiveSent7d - bouncedCount),
      bounceRatePct,
      humanViews7d,
      humanViewsTotal,
      microConversions7d,
      microConversionsTotal,
      microConvRateTotal:
        humanViewsTotal > 0 ? microConversionsTotal / humanViewsTotal : 0,
      microConvRate7d: humanViews7d > 0 ? microConversions7d / humanViews7d : 0,
      sampleDownloads7d,
      checkoutClicks7d,
      escapeHatchExpands7d,
      paid79Count7d,
      paidAnnualCount7d,
      netRevenue24hUsd,
      netRevenue7dUsd,
      unpaidWarmLeadsCount,
      hookStats,
      verticalStats,
    },
  };
}

/**
 * Normalizes remote `/api/internal/gtm-telemetry?window=7d` JSON payload into the same
 * canonical structure produced by `pullTelemetryFromDb`, filtering out Negative ICP domains.
 */
export function normalizeRemoteTelemetryPayload(payload, nowIso = new Date().toISOString()) {
  const raw = payload && typeof payload === "object" ? payload : {};

  const rawConfig = raw.ops_config || raw.gtm_ops_config || {};
  const opsConfig = {
    active_hook_weights:
      rawConfig.active_hook_weights || { ...DEFAULT_GTM_OPS_CONFIG.active_hook_weights },
    vertical_quota_weights:
      rawConfig.vertical_quota_weights || { ...DEFAULT_GTM_OPS_CONFIG.vertical_quota_weights },
    cta_79_microcopy_id:
      rawConfig.cta_79_microcopy_id || DEFAULT_GTM_OPS_CONFIG.cta_79_microcopy_id,
    warm_nudge_delay_mins: Number(
      rawConfig.warm_nudge_delay_mins ?? DEFAULT_GTM_OPS_CONFIG.warm_nudge_delay_mins
    ),
    seasonal_phase_mode:
      rawConfig.seasonal_phase_mode || DEFAULT_GTM_OPS_CONFIG.seasonal_phase_mode,
    manual_lock_until: rawConfig.manual_lock_until ?? null,
    updated_by: rawConfig.updated_by || "remote_telemetry",
    updated_at: rawConfig.updated_at || nowIso,
    rows: rawConfig.rows || {},
  };

  const decisions = Array.isArray(raw.coo_decisions)
    ? raw.coo_decisions
    : Array.isArray(raw.decisions)
      ? raw.decisions
      : raw.last_coo_decision
        ? [raw.last_coo_decision]
        : [];

  const cohortRows = Array.isArray(raw.window_7d)
    ? raw.window_7d
    : Array.isArray(raw.cumulative)
      ? raw.cumulative
      : Array.isArray(raw.cohorts)
        ? raw.cohorts
        : [];

  const verticalStats = {
    EBIKE: {
      leads: 0,
      sends: 0,
      views: 0,
      sampleDownloads: 0,
      checkoutClicks: 0,
      microConversions: 0,
      paid79: 0,
      paidAnnual: 0,
      revenueUsd: 0,
    },
    BALCONY_STORAGE: {
      leads: 0,
      sends: 0,
      views: 0,
      sampleDownloads: 0,
      checkoutClicks: 0,
      microConversions: 0,
      paid79: 0,
      paidAnnual: 0,
      revenueUsd: 0,
    },
    PORTABLE_POWER: {
      leads: 0,
      sends: 0,
      views: 0,
      sampleDownloads: 0,
      checkoutClicks: 0,
      microConversions: 0,
      paid79: 0,
      paidAnnual: 0,
      revenueUsd: 0,
    },
  };

  let sent7d = 0;
  let humanViews7d = 0;
  let microConversions7d = 0;
  let sampleDownloads7d = 0;
  let checkoutClicks7d = 0;
  let escapeHatchExpands7d = 0;
  let paid79Count7d = 0;
  let paidAnnualCount7d = 0;
  let netRevenue7dUsd = 0;

  for (const row of cohortRows) {
    if (row.domain && isExcludedByNegativeIcp(row.domain)) continue;
    const sv = COO_SUB_VERTICALS.includes(row.sub_vertical)
      ? row.sub_vertical
      : "EBIKE";
    const sends = Number(row.sent_leads ?? 0);
    const views = Number(row.human_dwell_20s ?? 0);
    const samples = Number(row.sample_cmyk_download ?? 0);
    const checkouts = Number(row.checkout_79_click ?? 0);
    const previews = Number(row.preview_dpp_click ?? 0);
    const escapes = Number(row.escape_hatch_expand ?? 0);
    const p79 = Number(row.paid_79 ?? 0);
    const pAnn = Number(row.paid_annual ?? 0);
    const micro = Math.max(samples, checkouts, p79 + pAnn, Math.min(views, previews));
    const rev =
      typeof row.net_revenue_usd === "number"
        ? row.net_revenue_usd
        : p79 * 79 + pAnn * (sv === "BALCONY_STORAGE" ? 1499 : 499);

    verticalStats[sv].leads += Number(row.total_leads ?? sends);
    verticalStats[sv].sends += sends;
    verticalStats[sv].views += views;
    verticalStats[sv].sampleDownloads += samples;
    verticalStats[sv].checkoutClicks += checkouts;
    verticalStats[sv].microConversions += micro;
    verticalStats[sv].paid79 += p79;
    verticalStats[sv].paidAnnual += pAnn;
    verticalStats[sv].revenueUsd += rev;

    sent7d += sends;
    humanViews7d += views;
    microConversions7d += micro;
    sampleDownloads7d += samples;
    checkoutClicks7d += checkouts;
    escapeHatchExpands7d += escapes;
    paid79Count7d += p79;
    paidAnnualCount7d += pAnn;
    netRevenue7dUsd += rev;
  }

  if (typeof raw.sent_7d === "number") sent7d = raw.sent_7d;
  if (typeof raw.human_views_7d === "number") humanViews7d = raw.human_views_7d;
  if (typeof raw.micro_conversions_7d === "number") microConversions7d = raw.micro_conversions_7d;
  if (typeof raw.net_revenue_7d_usd === "number") netRevenue7dUsd = raw.net_revenue_7d_usd;

  const rawHookStats = raw.hook_stats || raw.hookStats || {};
  const hookStats = {
    cny_print: {
      sends: Number(rawHookStats.cny_print?.sends ?? verticalStats.EBIKE.sends),
      views: Number(rawHookStats.cny_print?.views ?? verticalStats.EBIKE.views),
      microConversions: Number(
        rawHookStats.cny_print?.microConversions ?? verticalStats.EBIKE.microConversions
      ),
      paidCount: Number(
        rawHookStats.cny_print?.paidCount ??
          verticalStats.EBIKE.paid79 + verticalStats.EBIKE.paidAnnual
      ),
      revenueUsd: Number(
        rawHookStats.cny_print?.revenueUsd ?? verticalStats.EBIKE.revenueUsd
      ),
    },
    bfsg_risk: {
      sends: Number(rawHookStats.bfsg_risk?.sends ?? verticalStats.PORTABLE_POWER.sends),
      views: Number(rawHookStats.bfsg_risk?.views ?? verticalStats.PORTABLE_POWER.views),
      microConversions: Number(
        rawHookStats.bfsg_risk?.microConversions ??
          verticalStats.PORTABLE_POWER.microConversions
      ),
      paidCount: Number(
        rawHookStats.bfsg_risk?.paidCount ??
          verticalStats.PORTABLE_POWER.paid79 + verticalStats.PORTABLE_POWER.paidAnnual
      ),
      revenueUsd: Number(
        rawHookStats.bfsg_risk?.revenueUsd ?? verticalStats.PORTABLE_POWER.revenueUsd
      ),
    },
    ecoback_de: {
      sends: Number(rawHookStats.ecoback_de?.sends ?? verticalStats.BALCONY_STORAGE.sends),
      views: Number(rawHookStats.ecoback_de?.views ?? verticalStats.BALCONY_STORAGE.views),
      microConversions: Number(
        rawHookStats.ecoback_de?.microConversions ??
          verticalStats.BALCONY_STORAGE.microConversions
      ),
      paidCount: Number(
        rawHookStats.ecoback_de?.paidCount ??
          verticalStats.BALCONY_STORAGE.paid79 + verticalStats.BALCONY_STORAGE.paidAnnual
      ),
      revenueUsd: Number(
        rawHookStats.ecoback_de?.revenueUsd ?? verticalStats.BALCONY_STORAGE.revenueUsd
      ),
    },
  };

  const warmDomains = Array.isArray(raw.top_unpaid_warm_domains)
    ? raw.top_unpaid_warm_domains.filter((w) => !isExcludedByNegativeIcp(w?.domain))
    : [];

  const humanViewsTotal = Number(raw.human_views_total ?? humanViews7d);
  const microConversionsTotal = Number(
    raw.micro_conversions_total ?? microConversions7d
  );

  return {
    opsConfig,
    decisions,
    metrics: {
      sent7d,
      sentTotal: Number(raw.sent_total ?? sent7d),
      deliveredEmails7d: Number(raw.delivered_7d ?? sent7d),
      bounceRatePct: Number(raw.bounce_rate_pct ?? 0),
      humanViews7d,
      humanViewsTotal,
      microConversions7d,
      microConversionsTotal,
      microConvRateTotal:
        humanViewsTotal > 0 ? microConversionsTotal / humanViewsTotal : 0,
      microConvRate7d: humanViews7d > 0 ? microConversions7d / humanViews7d : 0,
      postCommitMicroConvRate:
        typeof raw.post_commit_micro_conv_rate === "number"
          ? raw.post_commit_micro_conv_rate
          : undefined,
      sampleDownloads7d,
      checkoutClicks7d,
      escapeHatchExpands7d,
      paid79Count7d,
      paidAnnualCount7d,
      netRevenue24hUsd: Number(raw.net_revenue_24h_usd ?? 0),
      netRevenue7dUsd,
      unpaidWarmLeadsCount:
        typeof raw.unpaid_warm_leads_count === "number"
          ? raw.unpaid_warm_leads_count
          : warmDomains.length,
      hookStats,
      verticalStats,
    },
  };
}

/**
 * Evaluates Regression Watchdog & Cooldown Gate against the most recent un-reverted `AUTO_COMMITTED` decision.
 */
export function evaluateRegressionWatchdogState({
  decisions,
  opsConfig,
  metrics,
  nowIso,
  cooldownHours = 48,
  minEvalViews = 20,
  regressionDropRatio = 0.45,
}) {
  const sorted = Array.isArray(decisions) ? decisions : [];
  let latestActiveCommit = null;

  for (const row of sorted) {
    if (row.action_status === "AUTO_REVERTED_REGRESSION") {
      // A newer auto-revert already rolled back the prior commit.
      break;
    }
    if (row.action_status === "AUTO_COMMITTED") {
      latestActiveCommit = row;
      break;
    }
  }

  if (!latestActiveCommit) {
    return {
      gateStatus: "READY_FOR_MUTATION",
      canMutate: true,
      hoursElapsed: null,
      newViewsSinceCommit: 0,
    };
  }

  const nowMs = Date.parse(nowIso);
  const commitMs = Date.parse(String(latestActiveCommit.created_at || nowIso));
  const hoursElapsed = Math.max(0, (nowMs - commitMs) / 3_600_000);
  const viewsAtCommit = Math.max(0, Number(latestActiveCommit.views_at_commit ?? 0));
  const currentViews = Math.max(
    Number(metrics.humanViewsTotal ?? 0),
    Number(metrics.humanViews7d ?? 0)
  );
  const newViewsSinceCommit = Math.max(0, currentViews - viewsAtCommit);
  const baselineRate = Math.max(
    0,
    Number(latestActiveCommit.micro_conv_rate_at_commit ?? 0)
  );

  // Extract baseline conversions count from baseline_metrics_json if recorded
  let baselineConversions = Math.round(viewsAtCommit * baselineRate);
  for (const row of Object.values(opsConfig?.rows || {})) {
    if (row?.baseline_metrics_json) {
      try {
        const bm = JSON.parse(String(row.baseline_metrics_json));
        const recorded =
          bm?.baselineMicroConversions ??
          bm?.microConversionsTotal ??
          bm?.baseline_conversions;
        if (typeof recorded === "number") {
          baselineConversions = recorded;
          break;
        }
      } catch {
        // ignore malformed baseline json
      }
    }
  }

  if (newViewsSinceCommit >= minEvalViews) {
    let observedRate;
    if (typeof metrics.postCommitMicroConvRate === "number") {
      observedRate = metrics.postCommitMicroConvRate;
    } else if (metrics.microConversionsTotal >= baselineConversions) {
      observedRate =
        Math.max(0, metrics.microConversionsTotal - baselineConversions) /
        newViewsSinceCommit;
    } else {
      observedRate = metrics.microConvRate7d;
    }

    if (baselineConversions >= 2 && baselineRate > 0) {
      const dropRatio = (baselineRate - observedRate) / baselineRate;
      if (dropRatio >= regressionDropRatio) {
        return {
          gateStatus: "AUTO_REVERTED_REGRESSION",
          canMutate: false,
          revertedDecisionId: String(latestActiveCommit.decision_id),
          hoursElapsed,
          newViewsSinceCommit,
          baselineRate,
          observedRate,
          dropRatio,
          reason: `Post-commit micro-conversion dropped ${(dropRatio * 100).toFixed(1)}% (${(
            baselineRate * 100
          ).toFixed(1)}% -> ${(observedRate * 100).toFixed(1)}%) over ${newViewsSinceCommit} new human views.`,
        };
      }
    }

    return {
      gateStatus: "READY_FOR_MUTATION",
      canMutate: true,
      hoursElapsed,
      newViewsSinceCommit,
    };
  }

  if (hoursElapsed < cooldownHours) {
    return {
      gateStatus: "HOLD_SAMPLE_OR_COOLDOWN",
      canMutate: false,
      hoursElapsed,
      newViewsSinceCommit,
      reason: `Cooldown active (${hoursElapsed.toFixed(1)}h < ${cooldownHours}h, ${newViewsSinceCommit}/${minEvalViews} new human views).`,
    };
  }

  return {
    gateStatus: "READY_FOR_MUTATION",
    canMutate: true,
    hoursElapsed,
    newViewsSinceCommit,
  };
}

/**
 * Deterministic 2-Pass Adversarial 40-Year Cross-Border Manufacturing & B2B COO Optimizer
 * (also serves as strict fallback when Gemini API is unset, `--dry-run`, or LLM JSON is out of bounds).
 */
export function runDeterministic2PassCooBrain({
  mode,
  cadence,
  nowIso,
  opsConfig,
  metrics,
  minSendsGate = 30,
  minViewsGate = 15,
  weeklyRevTargetUsd = 1500,
}) {
  const season = resolveExportSeasonality(nowIso);

  // Pass 1: Red-Team Prosecutor — sample gate & bottleneck diagnosis
  if (metrics.sent7d < minSendsGate || metrics.humanViews7d < minViewsGate) {
    return {
      actionStatus: "HOLD_SAMPLE_OR_COOLDOWN",
      engineUsed: "deterministic_2pass",
      bottleneckStage: "SAMPLE_ACCUMULATION",
      redTeamFinding: `7d sends (${metrics.sent7d}/${minSendsGate}) or human views (${metrics.humanViews7d}/${minViewsGate}) below statistical gate.`,
      cooRationale: `样本尚未越过统计门槛(${metrics.sent7d}/${minSendsGate}封, ${metrics.humanViews7d}/${minViewsGate}深读)，保持现行权重继续积累真实买家信号。`,
      mutation: {},
      appliedDiff: {},
      nextOptionalPlanCmd: null,
    };
  }

  const sendToViewRate = metrics.humanViews7d / Math.max(1, metrics.sent7d);
  const viewToMicroRate =
    metrics.microConversions7d / Math.max(1, metrics.humanViews7d);
  const paidTotal = metrics.paid79Count7d + metrics.paidAnnualCount7d;
  const microToPaidRate = paidTotal / Math.max(1, metrics.microConversions7d);

  let bottleneckStage = "DWELL_TO_CHECKOUT_79";
  if (sendToViewRate < 0.18) {
    bottleneckStage = "SEND_TO_DWELL";
  } else if (viewToMicroRate < 0.25) {
    bottleneckStage = "DWELL_TO_SAMPLE_OR_CHECKOUT";
  } else if (microToPaidRate < 0.25) {
    bottleneckStage = "CHECKOUT_TO_PAID_79";
  } else if (metrics.paid79Count7d > 0 && metrics.paidAnnualCount7d === 0) {
    bottleneckStage = "LOCK79_TO_ANNUAL_UPGRADE";
  }

  // Score hook angles by revenue-per-send + micro-conversion yield
  const hs = metrics.hookStats;
  const scoreHook = (key) => {
    const s = hs[key] || { sends: 0, views: 0, microConversions: 0, revenueUsd: 0 };
    const denom = Math.max(3, s.sends);
    return (
      (s.revenueUsd * 2.2 + s.microConversions * 38 + s.views * 6) / denom + 10
    );
  };

  const rawScores = {
    cny_print: scoreHook("cny_print"),
    bfsg_risk: scoreHook("bfsg_risk"),
    ecoback_de: scoreHook("ecoback_de"),
  };

  if (season.isAfterJan18PrintCutoff) {
    // Post-Jan-18 print cutoff: pre-CNY packaging angle loses physical print window urgency
    rawScores.cny_print = Math.min(rawScores.cny_print, 12);
    rawScores.bfsg_risk *= 1.35;
    rawScores.ecoback_de *= 1.25;
  }

  const scoreSum =
    rawScores.cny_print + rawScores.bfsg_risk + rawScores.ecoback_de;
  const proposedHooksRaw = {
    cny_print: Math.max(10, Math.round((rawScores.cny_print / scoreSum) * 100)),
    bfsg_risk: Math.max(10, Math.round((rawScores.bfsg_risk / scoreSum) * 100)),
    ecoback_de: Math.max(10, Math.round((rawScores.ecoback_de / scoreSum) * 100)),
  };

  const { weights: seasonalHookWeights } = enforceSeasonalHookWeightCaps(
    proposedHooksRaw,
    nowIso
  );

  // Determine winning hook & vertical
  const sortedHooks = [...COO_HOOK_KEYS].sort(
    (a, b) => seasonalHookWeights[b] - seasonalHookWeights[a]
  );
  const topHook = sortedHooks[0];

  // Choose bounded CTA $79 microcopy enum
  let nextCtaMicrocopy = "V1_CNY_LOCK_NO_GTIN";
  if (
    topHook === "ecoback_de" ||
    metrics.verticalStats.BALCONY_STORAGE.revenueUsd >
      metrics.verticalStats.EBIKE.revenueUsd
  ) {
    nextCtaMicrocopy = "V3_ECOBACK_DE_CHANNEL_PERK";
  } else if (
    season.isAfterJan18PrintCutoff ||
    topHook === "bfsg_risk" ||
    bottleneckStage === "CHECKOUT_TO_PAID_79" ||
    bottleneckStage === "DWELL_TO_SAMPLE_OR_CHECKOUT"
  ) {
    nextCtaMicrocopy = "V2_IMPORTER_GDPR_ZERO_COOKIE";
  }

  // Choose bounded warm nudge delay [90..150] mins
  let nextWarmNudgeMins = 105;
  if (metrics.unpaidWarmLeadsCount >= 2 && paidTotal <= 2) {
    nextWarmNudgeMins = 95;
  } else if (
    metrics.verticalStats.BALCONY_STORAGE.views >
    metrics.verticalStats.EBIKE.views
  ) {
    nextWarmNudgeMins = 115;
  } else {
    nextWarmNudgeMins = 95;
  }

  const proposal = {
    active_hook_weights: seasonalHookWeights,
    cta_79_microcopy_id: nextCtaMicrocopy,
    warm_nudge_delay_mins: nextWarmNudgeMins,
  };

  let nextOptionalPlanCmd = null;

  if (mode === "sunday" || cadence === "SUNDAY_AUTO") {
    // Rebalance vertical_quota_weights in [15..150] preserving >= 15 exploration floor
    const vs = metrics.verticalStats;
    const scoreVertical = (sv) => {
      const v = vs[sv] || {
        sends: 0,
        views: 0,
        microConversions: 0,
        paid79: 0,
        paidAnnual: 0,
        revenueUsd: 0,
      };
      const denom = Math.max(2, v.sends);
      return (
        (v.revenueUsd * 1.8 +
          v.paidAnnual * 400 +
          v.paid79 * 85 +
          v.microConversions * 28 +
          v.views * 5) /
        denom
      );
    };

    const vScores = {
      EBIKE: scoreVertical("EBIKE"),
      BALCONY_STORAGE: scoreVertical("BALCONY_STORAGE"),
      PORTABLE_POWER: scoreVertical("PORTABLE_POWER"),
    };
    const maxVScore = Math.max(
      1,
      vScores.EBIKE,
      vScores.BALCONY_STORAGE,
      vScores.PORTABLE_POWER
    );

    const scaleVertical = (score) => {
      if (score <= 0) return 20;
      const scaled = Math.round(20 + (score / maxVScore) * 120);
      return Math.max(15, Math.min(150, scaled));
    };

    proposal.vertical_quota_weights = {
      EBIKE: scaleVertical(vScores.EBIKE),
      BALCONY_STORAGE: scaleVertical(vScores.BALCONY_STORAGE),
      PORTABLE_POWER: scaleVertical(vScores.PORTABLE_POWER),
    };
    proposal.seasonal_phase_mode = season.phase;

    if (metrics.netRevenue7dUsd < weeklyRevTargetUsd) {
      nextOptionalPlanCmd = [
        `/plan Add 1-click DE/EN Importer Procurement Proof strip above the $79 Pre-Shipment Lock CTA for ${bottleneckStage}:`,
        `- Surface live GS1 Mod-10 check, zero-cookie GDPR badge & $79->$420/$1,420 credit math inline`,
        `- Target SMB D2C battery/e-bike exporters only (keep Negative ICP enterprise block intact)`,
        `- Verify via Vitest checkout intent regression suite without altering Creem SKU prices`,
      ].join("\n");
    }
  }

  const check = validateBoundedCooMutation(proposal, {
    currentConfig: opsConfig,
    nowIso,
  });

  if (!check.ok) {
    return {
      actionStatus:
        check.status === "HOLD_FOUNDER_LOCKED"
          ? "HOLD_FOUNDER_LOCKED"
          : "HOLD_SAMPLE_OR_COOLDOWN",
      engineUsed: "deterministic_2pass",
      bottleneckStage,
      redTeamFinding: check.reason,
      cooRationale: check.reason,
      mutation: {},
      appliedDiff: {},
      nextOptionalPlanCmd: null,
    };
  }

  const redTeamFinding = `7d Rev $${metrics.netRevenue7dUsd} (${metrics.sent7d} sends -> ${metrics.humanViews7d} views -> ${metrics.microConversions7d} micro-conv); primary friction: ${bottleneckStage} (${season.phase}).`;
  const cooRationale = season.isAfterJan18PrintCutoff
    ? `已过1月18日印刷截单，cny_print封顶${seasonalHookWeights.cny_print}%并向${topHook}倾斜，同步切换${nextCtaMicrocopy}以提升在途补救与转化净收。`
    : `基于7日净收($${metrics.netRevenue7dUsd})与微转化率向高产钩子(${topHook}=${seasonalHookWeights[topHook]}%)集中，微调CTA=${nextCtaMicrocopy}及跟进延迟${nextWarmNudgeMins}m。`;

  return {
    actionStatus: "AUTO_COMMITTED",
    engineUsed: "deterministic_2pass",
    bottleneckStage,
    redTeamFinding,
    cooRationale,
    mutation: check.mutation,
    appliedDiff: check.appliedDiff,
    nextOptionalPlanCmd,
  };
}

/**
 * Optional Gemini 2-Pass Adversarial JSON synthesis with 6,500ms timeout and strict
 * bounded fallback to `runDeterministic2PassCooBrain`.
 */
export async function runAdversarialCooBrain(params) {
  const deterministic = runDeterministic2PassCooBrain(params);
  if (
    deterministic.actionStatus !== "AUTO_COMMITTED" ||
    params.dryRun ||
    !params.geminiApiKey
  ) {
    return deterministic;
  }

  const fetchImpl = params.fetchFn || globalThis.fetch;
  if (typeof fetchImpl !== "function") {
    return deterministic;
  }

  const model = params.geminiModel || "gemini-2.5-pro";
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    model
  )}:generateContent`;

  const prompt = JSON.stringify({
    role: "2-Pass Adversarial 40-Year B2B Manufacturing COO",
    mode: params.mode,
    nowIso: params.nowIso,
    seasonality: resolveExportSeasonality(params.nowIso),
    currentConfig: {
      active_hook_weights: params.opsConfig.active_hook_weights,
      vertical_quota_weights: params.opsConfig.vertical_quota_weights,
      cta_79_microcopy_id: params.opsConfig.cta_79_microcopy_id,
      warm_nudge_delay_mins: params.opsConfig.warm_nudge_delay_mins,
      seasonal_phase_mode: params.opsConfig.seasonal_phase_mode,
    },
    metrics: params.metrics,
    constraints: {
      active_hook_weights: "integers >=10, sum===100, post-2027-01-18 cny_print<=15",
      vertical_quota_weights:
        params.mode === "sunday"
          ? "integers in [15..150]"
          : "OMIT in daily mode",
      cta_79_microcopy_id: CTA_79_MICROCOPY_IDS,
      warm_nudge_delay_mins: "integer in [90..150]",
      forbidden:
        "Never include enterprise Negative ICP brands (EcoFlow, Anker, Sigenergy, etc.), Creem prices, sender emails, or HTML.",
    },
  });

  try {
    const res = await fetchImpl(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "x-goog-api-key": params.geminiApiKey,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: {
          temperature: 0.1,
          responseMimeType: "application/json",
        },
      }),
      signal: AbortSignal.timeout(6500),
    });

    if (!res.ok) return deterministic;
    const body = await res.json();
    const rawText = body?.candidates?.[0]?.content?.parts?.[0]?.text;
    if (typeof rawText !== "string" || !rawText.trim()) return deterministic;

    const parsed = JSON.parse(rawText);
    const candidateMutation = parsed?.mutation || {};
    if (params.mode !== "sunday") {
      delete candidateMutation.vertical_quota_weights;
    }
    if (candidateMutation.active_hook_weights) {
      candidateMutation.active_hook_weights = enforceSeasonalHookWeightCaps(
        candidateMutation.active_hook_weights,
        params.nowIso
      ).weights;
    }

    const validated = validateBoundedCooMutation(candidateMutation, {
      currentConfig: params.opsConfig,
      nowIso: params.nowIso,
    });
    if (!validated.ok || Object.keys(validated.mutation).length === 0) {
      return deterministic;
    }

    const rawRationale = String(parsed.coo_rationale || deterministic.cooRationale)
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 160);
    if (IMMUTABLE_FORBIDDEN_VALUE_RE.test(rawRationale)) {
      return deterministic;
    }

    return {
      actionStatus: "AUTO_COMMITTED",
      engineUsed: "gemini_2pass",
      bottleneckStage: String(
        parsed.bottleneck_stage || deterministic.bottleneckStage
      ).slice(0, 60),
      redTeamFinding: String(
        parsed.red_team_finding || deterministic.redTeamFinding
      ).slice(0, 220),
      cooRationale: rawRationale,
      mutation: validated.mutation,
      appliedDiff: validated.appliedDiff,
      nextOptionalPlanCmd:
        params.mode === "sunday" ? deterministic.nextOptionalPlanCmd : null,
    };
  } catch {
    return deterministic;
  }
}

function formatCompactDiffLines(appliedDiff) {
  const entries = Object.entries(appliedDiff || {});
  if (entries.length === 0) return "无参数变更";
  const parts = [];
  for (const [key, change] of entries) {
    if (key === "active_hook_weights" && change?.to) {
      const t = change.to;
      parts.push(`hooks=CNY:${t.cny_print}/BFSG:${t.bfsg_risk}/ECO:${t.ecoback_de}`);
    } else if (key === "vertical_quota_weights" && change?.to) {
      const t = change.to;
      parts.push(`quota=EB:${t.EBIKE}/BS:${t.BALCONY_STORAGE}/PP:${t.PORTABLE_POWER}`);
    } else if (key === "cta_79_microcopy_id") {
      parts.push(`cta=${change?.to}`);
    } else if (key === "warm_nudge_delay_mins") {
      parts.push(`nudge=${change?.to}m`);
    } else if (key === "seasonal_phase_mode") {
      parts.push(`phase=${change?.to}`);
    }
  }
  return parts.join(" | ") || "无参数变更";
}

/**
 * Formats the zero-approval `< 750` char Chinese FYI Telegram receipt with optional
 * 1-tap `coo_undo:<decision_id>` inline keyboard button when `AUTO_COMMITTED`.
 */
export function formatCooTelegramFyiReceipt({
  decisionId,
  cadence,
  actionStatus,
  netRevenue7dUsd = 0,
  unpaidWarmLeadsCount = 0,
  sent7d = 0,
  humanViews7d = 0,
  appliedDiff = {},
  cooRationale = "",
  nextOptionalPlanCmd = null,
}) {
  const badge =
    STATUS_BADGES[actionStatus] || STATUS_BADGES.HOLD_SAMPLE_OR_COOLDOWN;
  const cadenceLabel =
    cadence === "SUNDAY_AUTO" ? "Sunday 21:00 战略复盘" : "Daily 22:05 自主巡检";
  const diffSummary = formatCompactDiffLines(appliedDiff);
  const cleanRationale = String(cooRationale || "")
    .replace(/请审批|请确认|waiting for approval|please approve/gi, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 170);

  const lines = [
    `${badge} SiteReady AI COO (${cadenceLabel})`,
    `7日净收: $${Math.round(Number(netRevenue7dUsd || 0))} | 高意向未付: ${Number(
      unpaidWarmLeadsCount || 0
    )}家 (发信${sent7d}/深读${humanViews7d})`,
    `变更: ${diffSummary}`,
    `依据: ${cleanRationale}`,
  ];

  if (nextOptionalPlanCmd && cadence === "SUNDAY_AUTO") {
    const planLines = String(nextOptionalPlanCmd)
      .trim()
      .split("\n")
      .slice(0, 11);
    const planBlock = `可选结构升级:\n${planLines.join("\n")}`;
    const candidate = [...lines, planBlock].join("\n");
    if (candidate.length < 730 && Array.from(candidate).length < 730) {
      lines.push(planBlock);
    } else {
      const compactPlan = `可选升级: ${planLines[0].slice(0, 160)}`;
      if ([...lines, compactPlan].join("\n").length < 730) {
        lines.push(compactPlan);
      }
    }
  }

  let text = lines.join("\n");
  if (text.length >= 745) {
    text = `${text.slice(0, 740)}…`;
  }

  let replyMarkup;
  if (actionStatus === "AUTO_COMMITTED" && decisionId) {
    const callbackData = `coo_undo:${decisionId}`.slice(0, 64);
    replyMarkup = {
      inline_keyboard: [
        [
          {
            text: "↩️ 撤销本次变更",
            callback_data: callbackData,
          },
        ],
      ],
    };
  }

  return {
    text,
    charCount: Array.from(text).length,
    replyMarkup,
  };
}

export async function buildCooSixLineNetFunnel({ activeDb, remoteFunnel, metrics, nowIso }) {
  if (
    remoteFunnel &&
    remoteFunnel.six_line_report &&
    Array.isArray(remoteFunnel.six_line_report.lines) &&
    remoteFunnel.six_line_report.lines.length === 6
  ) {
    return remoteFunnel.six_line_report;
  }

  let prescan = 0;
  let giantBlocked = 0;
  let probeIgnored = 0;
  let viewed = Number(metrics?.humanViews7d ?? 0);
  let engaged = Number(metrics?.microConversions7d ?? 0);
  let cta79 = 0;
  let cta499 = 0;
  let cta1499 = 0;
  let checkoutStarted = 0;
  let paidOrders = 0;
  let paidUsd = Number(metrics?.netRevenue7dUsd ?? 0);
  const slices = {
    battery_70: { v: 0, usd: 0 },
    digital_30: { v: 0, usd: 0 },
    plan_c_importer: { v: 0, usd: 0 },
    geo_ai: { v: 0, usd: 0 },
  };

  if (activeDb) {
    try {
      const safeNowMs = Number.isFinite(Date.parse(nowIso)) ? Date.parse(nowIso) : Date.now();
      const startDay = new Date(safeNowMs - 6 * 86_400_000).toISOString().slice(0, 10);
      const noiseRes = await activeDb
        .prepare(
          `SELECT traffic_class, COUNT(*) AS cnt
           FROM sr_edge_funnel_events
           WHERE event_day >= ? AND traffic_class != 'human_icp_buyer'
           GROUP BY traffic_class`
        )
        .bind(startDay)
        .all();
      for (const r of noiseRes?.results ?? []) {
        const c = Number(r?.cnt ?? 0);
        if (r.traffic_class === "email_scanner_prefetch") prescan += c;
        else if (r.traffic_class === "giant_negative_icp") giantBlocked += c;
        else if (r.traffic_class === "ci_or_internal_probe") probeIgnored += c;
      }

      const humanRes = await activeDb
        .prepare(
          `SELECT cohort_bucket, channel_origin, event_name, tier_usd, COUNT(*) AS cnt,
                  COALESCE(SUM(CASE WHEN event_name = 'sr_purchase_paid' THEN COALESCE(tier_usd, 0) ELSE 0 END), 0) AS paid_usd
           FROM sr_edge_funnel_events
           WHERE event_day >= ? AND traffic_class = 'human_icp_buyer' AND icp_gate = 'QUALIFIED'
           GROUP BY cohort_bucket, channel_origin, event_name, tier_usd`
        )
        .bind(startDay)
        .all();

      if ((humanRes?.results ?? []).length > 0) {
        viewed = 0;
        engaged = 0;
        paidUsd = 0;
        for (const r of humanRes.results) {
          const c = Number(r?.cnt ?? 0);
          const u = Math.round(Number(r?.paid_usd ?? 0) * 100) / 100;
          const sk =
            r.channel_origin === "GEO_AI"
              ? "geo_ai"
              : r.cohort_bucket === "plan_c_importer" || r.channel_origin === "PLAN_C_IMPORTER"
                ? "plan_c_importer"
                : r.cohort_bucket === "digital_30"
                  ? "digital_30"
                  : "battery_70";
          if (r.event_name === "sr_audit_viewed") {
            viewed += c;
            slices[sk].v += c;
          } else if (r.event_name === "sr_audit_engaged") {
            engaged += c;
          } else if (r.event_name === "sr_pricing_cta_clicked") {
            const t = Math.round(Number(r.tier_usd ?? 0));
            if (t === 79) cta79 += c;
            else if (t === 499 || t === 420) cta499 += c;
            else if (t === 1499 || t === 1420) cta1499 += c;
          } else if (r.event_name === "sr_checkout_started") {
            checkoutStarted += c;
          } else if (r.event_name === "sr_purchase_paid") {
            paidOrders += c;
            paidUsd = Math.round((paidUsd + u) * 100) / 100;
            slices[sk].usd = Math.round((slices[sk].usd + u) * 100) / 100;
          }
        }
      } else {
        slices.battery_70.v = viewed;
        slices.battery_70.usd = paidUsd;
      }
    } catch {
      slices.battery_70.v = viewed;
      slices.battery_70.usd = paidUsd;
    }
  } else {
    slices.battery_70.v = viewed;
    slices.battery_70.usd = paidUsd;
  }

  const ctaTotal = cta79 + cta499 + cta1499;
  const sent7d = Number(metrics?.sent7d ?? 0);
  const fmt = (n) => {
    const x = Math.round(Number(n ?? 0) * 100) / 100;
    return Number.isInteger(x) ? String(x) : x.toFixed(2);
  };
  const lines = [
    "【SiteReady 7日净漏斗（已剔除沙箱/机房/巨头）】",
    `1) 外发触达 -> 网关预扫(到信信号): ${sent7d} -> ${prescan} (已拦巨头:${giantBlocked} / 探针:${probeIgnored})`,
    `2) 真人审阅 -> 深度互动: ${viewed} -> ${engaged}`,
    `3) 定价点击($79/$499/$1499): 共 ${ctaTotal} ($79:${cta79} / $499:${cta499} / $1499:${cta1499}) -> 结账拉起 ${checkoutStarted}`,
    `4) Creem 实收 USD: $${fmt(paidUsd)} (${paidOrders} 单)`,
    `5) 四维拆分: 70%电池v4(阅${slices.battery_70.v}/$${fmt(slices.battery_70.usd)}) | 30%纯数字店(阅${slices.digital_30.v}/$${fmt(slices.digital_30.usd)}) | PlanC经销商(阅${slices.plan_c_importer.v}/$${fmt(slices.plan_c_importer.usd)}) | GEO-AI(阅${slices.geo_ai.v}/$${fmt(slices.geo_ai.usd)})`,
  ];
  return {
    lines,
    text: lines.join("\n"),
    markdown: [`### ${lines[0]}`, ...lines.slice(1).map((l) => `- ${l}`)].join("\n"),
  };
}

/**
 * Dispatches the `< 750` char FYI receipt (+ 6-line denoised 7d net funnel block) to Telegram
 * (`TELEGRAM_CRO_CHAT_ID || TELEGRAM_CHAT_ID`), skipping external HTTP in `--dry-run` or when credentials are unset.
 */
export async function sendCooTelegramFyi({
  receipt,
  netFunnelText,
  botToken,
  chatId,
  dryRun = false,
  fetchFn,
  ledgerFetchFn,
  prodBaseUrl = "",
  gtmAdminToken = "",
  slot = "coo-daily",
  force = false,
  enableLedger = false,
}) {
  if (dryRun) {
    return { sent: false, reason: "dry_run_mode" };
  }
  const combinedText = netFunnelText
    ? `${receipt.text}\n\n${netFunnelText}`
    : receipt.text;

  return sendReliableTelegram({
    text: combinedText,
    botToken,
    chatId,
    replyMarkup: receipt.replyMarkup || null,
    fetchFn,
    ledgerFetchFn,
    prodBaseUrl,
    gtmAdminToken,
    slot,
    source: `gh_coo_${slot}`,
    force,
    enableLedger,
  });
}

/**
 * End-to-end Unattended Autonomous COO execution (`--mode daily | sunday`).
 */
export async function runAutonomousCoo(options = {}) {
  const mode = String(options.mode || "daily").trim().toLowerCase();
  if (mode !== "daily" && mode !== "sunday") {
    const err = new Error(`Invalid --mode "${mode}". Expected "daily" or "sunday".`);
    err.code = "INVALID_COO_MODE";
    throw err;
  }

  const cadence = mode === "sunday" ? "SUNDAY_AUTO" : "DAILY_AUTO";
  const dryRun = Boolean(options.dryRun);
  const nowIso = options.nowIso || new Date().toISOString();
  if (Number.isNaN(Date.parse(nowIso))) {
    throw new Error(`Invalid --now ISO timestamp "${nowIso}".`);
  }

  const prodBaseUrl = String(
    options.prodBaseUrl ||
      process.env.PROD_BASE_URL ||
      process.env.APP_URL ||
      DEFAULT_PROD_BASE_URL
  ).replace(/\/+$/, "");

  const gtmAdminToken = String(
    options.gtmAdminToken ?? process.env.GTM_ADMIN_TOKEN ?? ""
  ).trim();
  const geminiApiKey = String(
    options.geminiApiKey ?? process.env.GEMINI_API_KEY ?? ""
  ).trim();
  const geminiModel = String(
    options.geminiModel ?? process.env.COO_GEMINI_MODEL ?? "gemini-2.5-pro"
  ).trim();
  const telegramBotToken = String(
    options.telegramBotToken ?? process.env.TELEGRAM_BOT_TOKEN ?? ""
  ).trim();
  const telegramChatId = String(
    options.telegramChatId ||
      process.env.TELEGRAM_CRO_CHAT_ID ||
      process.env.TELEGRAM_CHAT_ID ||
      ""
  ).trim();

  const minSendsGate = Number(
    options.minSendsGate ?? process.env.COO_MIN_SENDS_GATE ?? 30
  );
  const minViewsGate = Number(
    options.minViewsGate ?? process.env.COO_MIN_VIEWS_GATE ?? 15
  );
  const cooldownHours = Number(
    options.cooldownHours ?? process.env.COO_COOLDOWN_HOURS ?? 48
  );
  const minEvalViews = Number(
    options.minEvalViews ?? process.env.COO_MIN_EVAL_VIEWS ?? 20
  );
  const regressionDropRatio = Number(
    options.regressionDropRatio ?? process.env.COO_REGRESSION_DROP_RATIO ?? 0.45
  );
  const weeklyRevTargetUsd = Number(
    options.weeklyRevTargetUsd ?? process.env.COO_WEEKLY_REV_TARGET_USD ?? 1500
  );

  const fetchImpl = options.fetchFn || globalThis.fetch;

  // Optional TS module probe when requested (never blocks plain node execution)
  await tryLoadSharedGtmTsModules(Boolean(options.preferTsModules));

  // Step 1: Pull 24h & 7d Telemetry + gtm_ops_config + recent decisions
  let activeDb = options.db ? ensureD1Adapter(options.db) : null;
  let telemetrySource = "db";
  let pulled;
  let remoteEdgeFunnel7d = null;

  if (activeDb) {
    pulled = await pullTelemetryFromDb(activeDb, nowIso);
  } else if (options.telemetryData) {
    telemetrySource = "injected_telemetry";
    remoteEdgeFunnel7d = options.telemetryData.edge_net_funnel_7d ?? null;
    pulled = normalizeRemoteTelemetryPayload(options.telemetryData, nowIso);
  } else if (!dryRun && gtmAdminToken) {
    telemetrySource = "remote_http";
    const getUrl = `${prodBaseUrl}/api/internal/gtm-telemetry?window=7d`;
    const getRes = await fetchImpl(getUrl, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${gtmAdminToken}`,
        Accept: "application/json",
        "User-Agent": COO_PROBE_USER_AGENT,
      },
      signal: AbortSignal.timeout(8000),
    });
    if (!getRes.ok) {
      throw new Error(
        `Remote GTM telemetry GET failed with HTTP ${getRes.status}.`
      );
    }
    const remoteJson = await getRes.json();
    remoteEdgeFunnel7d = remoteJson?.edge_net_funnel_7d ?? null;
    pulled = normalizeRemoteTelemetryPayload(remoteJson, nowIso);
  } else {
    telemetrySource = "dry_run_in_memory_sqlite";
    activeDb = createInMemoryCooDb();
    await seedDryRunSmbFixtureInDb(activeDb, nowIso);
    pulled = await pullTelemetryFromDb(activeDb, nowIso);
  }

  const { opsConfig, decisions, metrics } = pulled;
  const decisionId = options.decisionId || generateCooDecisionId(nowIso);

  let actionStatus;
  let bottleneckStage = "NONE";
  let redTeamFinding = "";
  let cooRationale = "";
  let mutation = {};
  let appliedDiff = {};
  let nextOptionalPlanCmd = null;
  let engineUsed = "deterministic_2pass";
  let revertedDecisionId = null;
  let finalConfig = opsConfig;
  let remoteCommitResponse = null;

  const currentViewsSnapshot = Math.max(
    metrics.humanViewsTotal,
    metrics.humanViews7d
  );
  const currentRateSnapshot =
    metrics.humanViews7d > 0
      ? metrics.microConversions7d / metrics.humanViews7d
      : metrics.microConvRateTotal;

  // Step 2: Run Regression Watchdog
  const watchdog = evaluateRegressionWatchdogState({
    decisions,
    opsConfig,
    metrics,
    nowIso,
    cooldownHours,
    minEvalViews,
    regressionDropRatio,
  });

  if (watchdog.gateStatus === "AUTO_REVERTED_REGRESSION") {
    actionStatus = "AUTO_REVERTED_REGRESSION";
    revertedDecisionId = watchdog.revertedDecisionId;
    bottleneckStage = "REGRESSION_WATCHDOG";
    redTeamFinding = watchdog.reason;
    cooRationale = `监测到上次变更后${watchdog.newViewsSinceCommit}次真实深读的微转化率下滑${(
      watchdog.dropRatio * 100
    ).toFixed(0)}%，已自动回滚至上一版稳态参数。`;
    engineUsed = "regression_watchdog";

    if (activeDb) {
      const undoRes = await undoCooDecisionInDb(
        activeDb,
        watchdog.revertedDecisionId,
        { nowIso, actor: `coo_watchdog:${decisionId}` }
      );
      appliedDiff = undoRes.restoredDiff || {};
      const committed = await commitCooDecisionInDb(activeDb, {
        decisionId,
        cadence,
        actionStatus,
        bottleneckStage,
        redTeamFinding,
        cooRationale,
        mutation: {},
        appliedDiff,
        nextOptionalPlanCmd: null,
        viewsAtCommit: currentViewsSnapshot,
        microConvRateAtCommit: watchdog.observedRate,
        nowIso,
      });
      finalConfig = committed.config;
    } else if (telemetrySource === "remote_http" && !dryRun) {
      remoteCommitResponse = await postRemoteCooDecision({
        fetchImpl,
        prodBaseUrl,
        gtmAdminToken,
        payload: {
          action: "commit_coo_decision",
          decision_id: decisionId,
          reverted_decision_id: watchdog.revertedDecisionId,
          revert: true,
          cadence,
          action_status: actionStatus,
          bottleneck_stage: bottleneckStage,
          red_team_finding: redTeamFinding,
          coo_rationale: cooRationale,
          mutation: {},
          applied_diff: appliedDiff,
          next_optional_plan_cmd: null,
          views_at_commit: currentViewsSnapshot,
          micro_conv_rate_at_commit: watchdog.observedRate,
        },
      });
    }
  } else if (
    // Step 3: Check Founder Manual Lock
    opsConfig.manual_lock_until &&
    Date.parse(opsConfig.manual_lock_until) > Date.parse(nowIso)
  ) {
    actionStatus = "HOLD_FOUNDER_LOCKED";
    bottleneckStage = "FOUNDER_MANUAL_LOCK";
    redTeamFinding = `Founder manual lock active until ${opsConfig.manual_lock_until}.`;
    cooRationale = `创始人手动锁定生效中(至${opsConfig.manual_lock_until.slice(
      0,
      10
    )})，跳过AI自动覆盖。`;
    engineUsed = "founder_lock_guard";

    if (activeDb) {
      const committed = await commitCooDecisionInDb(activeDb, {
        decisionId,
        cadence,
        actionStatus,
        bottleneckStage,
        redTeamFinding,
        cooRationale,
        mutation: {},
        appliedDiff: {},
        nextOptionalPlanCmd: null,
        viewsAtCommit: currentViewsSnapshot,
        microConvRateAtCommit: currentRateSnapshot,
        nowIso,
      });
      finalConfig = committed.config;
    } else if (telemetrySource === "remote_http" && !dryRun) {
      remoteCommitResponse = await postRemoteCooDecision({
        fetchImpl,
        prodBaseUrl,
        gtmAdminToken,
        payload: {
          action: "commit_coo_decision",
          decision_id: decisionId,
          cadence,
          action_status: actionStatus,
          bottleneck_stage: bottleneckStage,
          red_team_finding: redTeamFinding,
          coo_rationale: cooRationale,
          mutation: {},
          applied_diff: {},
          next_optional_plan_cmd: null,
          views_at_commit: currentViewsSnapshot,
          micro_conv_rate_at_commit: currentRateSnapshot,
        },
      });
    }
  } else if (watchdog.gateStatus === "HOLD_SAMPLE_OR_COOLDOWN") {
    actionStatus = "HOLD_SAMPLE_OR_COOLDOWN";
    bottleneckStage = "COOLDOWN_WINDOW";
    redTeamFinding = watchdog.reason;
    cooRationale = `距上次自动调优${watchdog.hoursElapsed.toFixed(
      1
    )}h(新增${watchdog.newViewsSinceCommit}/${minEvalViews}深读)，处于48h防抖观察期，维持原判。`;
    engineUsed = "cooldown_guard";

    if (activeDb) {
      const committed = await commitCooDecisionInDb(activeDb, {
        decisionId,
        cadence,
        actionStatus,
        bottleneckStage,
        redTeamFinding,
        cooRationale,
        mutation: {},
        appliedDiff: {},
        nextOptionalPlanCmd: null,
        viewsAtCommit: currentViewsSnapshot,
        microConvRateAtCommit: currentRateSnapshot,
        nowIso,
      });
      finalConfig = committed.config;
    } else if (telemetrySource === "remote_http" && !dryRun) {
      remoteCommitResponse = await postRemoteCooDecision({
        fetchImpl,
        prodBaseUrl,
        gtmAdminToken,
        payload: {
          action: "commit_coo_decision",
          decision_id: decisionId,
          cadence,
          action_status: actionStatus,
          bottleneck_stage: bottleneckStage,
          red_team_finding: redTeamFinding,
          coo_rationale: cooRationale,
          mutation: {},
          applied_diff: {},
          next_optional_plan_cmd: null,
          views_at_commit: currentViewsSnapshot,
          micro_conv_rate_at_commit: currentRateSnapshot,
        },
      });
    }
  } else {
    // Step 4: Run 2-Pass Adversarial COO Brain
    const brainOut = await runAdversarialCooBrain({
      mode,
      cadence,
      nowIso,
      opsConfig,
      metrics,
      minSendsGate,
      minViewsGate,
      weeklyRevTargetUsd,
      geminiApiKey,
      geminiModel,
      dryRun,
      fetchFn: options.geminiFetchFn || fetchImpl,
    });

    actionStatus = brainOut.actionStatus;
    bottleneckStage = brainOut.bottleneckStage;
    redTeamFinding = brainOut.redTeamFinding;
    cooRationale = brainOut.cooRationale;
    mutation = brainOut.mutation;
    appliedDiff = brainOut.appliedDiff;
    nextOptionalPlanCmd = brainOut.nextOptionalPlanCmd;
    engineUsed = brainOut.engineUsed;

    const baselineMetrics = {
      viewsAtCommit: currentViewsSnapshot,
      microConvRateAtCommit: currentRateSnapshot,
      baselineMicroConversions: metrics.microConversionsTotal,
      netRevenue7dUsd: metrics.netRevenue7dUsd,
      sent7d: metrics.sent7d,
      committedAt: nowIso,
    };

    // Step 5: Commit Bounded Decision
    if (activeDb) {
      const committed = await commitCooDecisionInDb(activeDb, {
        decisionId,
        cadence,
        actionStatus,
        bottleneckStage,
        redTeamFinding,
        cooRationale,
        mutation,
        appliedDiff,
        nextOptionalPlanCmd,
        viewsAtCommit: currentViewsSnapshot,
        microConvRateAtCommit: currentRateSnapshot,
        baselineMetrics,
        nowIso,
      });
      appliedDiff = committed.appliedDiff;
      finalConfig = committed.config;
    } else if (telemetrySource === "remote_http" && !dryRun) {
      remoteCommitResponse = await postRemoteCooDecision({
        fetchImpl,
        prodBaseUrl,
        gtmAdminToken,
        payload: {
          action: "commit_coo_decision",
          decision_id: decisionId,
          cadence,
          action_status: actionStatus,
          bottleneck_stage: bottleneckStage,
          red_team_finding: redTeamFinding,
          coo_rationale: cooRationale,
          mutation,
          applied_diff: appliedDiff,
          next_optional_plan_cmd: nextOptionalPlanCmd,
          views_at_commit: currentViewsSnapshot,
          micro_conv_rate_at_commit: currentRateSnapshot,
          baseline_metrics: baselineMetrics,
        },
      });
    }
  }

  // Step 6: Format & Send < 750 Char FYI Telegram Receipt + 6-Line Denoised Net Funnel
  const receipt = formatCooTelegramFyiReceipt({
    decisionId,
    cadence,
    actionStatus,
    netRevenue7dUsd: metrics.netRevenue7dUsd,
    unpaidWarmLeadsCount: metrics.unpaidWarmLeadsCount,
    sent7d: metrics.sent7d,
    humanViews7d: metrics.humanViews7d,
    appliedDiff,
    cooRationale,
    nextOptionalPlanCmd,
  });

  const netFunnelSixLines = await buildCooSixLineNetFunnel({
    activeDb,
    remoteFunnel: remoteEdgeFunnel7d,
    metrics,
    nowIso,
  });

  const stepSummaryPath = String(process.env.GITHUB_STEP_SUMMARY ?? "").trim();
  if (stepSummaryPath && netFunnelSixLines?.markdown) {
    try {
      fs.appendFileSync(stepSummaryPath, `\n${netFunnelSixLines.markdown}\n`, "utf8");
    } catch {
      // Non-fatal if GITHUB_STEP_SUMMARY is unwritable
    }
  }

  const telegram = await sendCooTelegramFyi({
    receipt,
    netFunnelText: netFunnelSixLines.text,
    botToken: telegramBotToken,
    chatId: telegramChatId,
    dryRun,
    fetchFn: options.telegramFetchFn || fetchImpl,
    ledgerFetchFn: fetchImpl,
    prodBaseUrl,
    gtmAdminToken,
    slot: mode === "sunday" ? "coo-sunday" : "coo-daily",
    force: Boolean(options.forceTelegram),
    enableLedger: Boolean(
      options.enableLedger ??
        (!dryRun && gtmAdminToken && !options.telegramFetchFn && !options.fetchFn && !options.db)
    ),
  });

  const report = {
    ok: true,
    mode,
    cadence,
    dryRun,
    nowIso,
    decisionId,
    revertedDecisionId,
    actionStatus,
    engineUsed,
    telemetrySource,
    prodBaseUrl,
    seasonality: resolveExportSeasonality(nowIso),
    bottleneckStage,
    redTeamFinding,
    cooRationale,
    mutation,
    appliedDiff,
    nextOptionalPlanCmd,
    metrics: {
      sent7d: metrics.sent7d,
      humanViews7d: metrics.humanViews7d,
      microConversions7d: metrics.microConversions7d,
      netRevenue24hUsd: metrics.netRevenue24hUsd,
      netRevenue7dUsd: metrics.netRevenue7dUsd,
      unpaidWarmLeadsCount: metrics.unpaidWarmLeadsCount,
    },
    netFunnel7d: netFunnelSixLines,
    config: {
      active_hook_weights: finalConfig.active_hook_weights,
      vertical_quota_weights: finalConfig.vertical_quota_weights,
      cta_79_microcopy_id: finalConfig.cta_79_microcopy_id,
      warm_nudge_delay_mins: finalConfig.warm_nudge_delay_mins,
      seasonal_phase_mode: finalConfig.seasonal_phase_mode,
      manual_lock_until: finalConfig.manual_lock_until,
    },
    remoteCommit: remoteCommitResponse,
    receipt,
    telegram,
  };

  if (options.outPath) {
    const outTarget = path.resolve(options.outPath);
    fs.mkdirSync(path.dirname(outTarget), { recursive: true });
    fs.writeFileSync(outTarget, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  return report;
}

async function postRemoteCooDecision({
  fetchImpl,
  prodBaseUrl,
  gtmAdminToken,
  payload,
}) {
  const postUrl = `${prodBaseUrl}/api/internal/gtm-telemetry`;
  const res = await fetchImpl(postUrl, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${gtmAdminToken}`,
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": COO_PROBE_USER_AGENT,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(8000),
  });
  if (!res.ok) {
    throw new Error(
      `Remote commit_coo_decision POST failed with HTTP ${res.status}.`
    );
  }
  return res.json().catch(() => ({ ok: true }));
}

export function parseCliArgs(argv) {
  const opts = {
    mode: "daily",
    dryRun: false,
    forceTelegram: false,
    nowIso: undefined,
    outPath: undefined,
    prodBaseUrl: undefined,
  };

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--mode" && argv[i + 1]) {
      opts.mode = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--mode=")) {
      opts.mode = arg.slice("--mode=".length);
    } else if (arg === "--dry-run") {
      opts.dryRun = true;
    } else if (arg === "--force-telegram") {
      opts.forceTelegram = true;
    } else if (arg === "--now" && argv[i + 1]) {
      opts.nowIso = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--now=")) {
      opts.nowIso = arg.slice("--now=".length);
    } else if (arg === "--out" && argv[i + 1]) {
      opts.outPath = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--out=")) {
      opts.outPath = arg.slice("--out=".length);
    } else if (arg === "--prod-base-url" && argv[i + 1]) {
      opts.prodBaseUrl = argv[i + 1];
      i += 1;
    } else if (arg.startsWith("--prod-base-url=")) {
      opts.prodBaseUrl = arg.slice("--prod-base-url=".length);
    }
  }

  return opts;
}

async function runCli() {
  try {
    const cliOpts = parseCliArgs(process.argv.slice(2));
    const report = await runAutonomousCoo(cliOpts);
    process.stdout.write(`${report.receipt.text}\n\n`);
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: report.ok,
          mode: report.mode,
          cadence: report.cadence,
          dryRun: report.dryRun,
          decisionId: report.decisionId,
          actionStatus: report.actionStatus,
          engineUsed: report.engineUsed,
          telemetrySource: report.telemetrySource,
          appliedDiff: report.appliedDiff,
          nextOptionalPlanCmd: report.nextOptionalPlanCmd,
          receiptChars: report.receipt.charCount,
          hasUndoButton: Boolean(report.receipt.replyMarkup),
          telegram: report.telegram,
        },
        null,
        2
      )}\n`
    );
    const hasTgEnv = Boolean(
      String(process.env.TELEGRAM_BOT_TOKEN || "").trim() &&
        String(process.env.TELEGRAM_CRO_CHAT_ID || process.env.TELEGRAM_CHAT_ID || "").trim()
    );
    if (
      !report.dryRun &&
      hasTgEnv &&
      !report.telegram?.sent &&
      !report.telegram?.skipped
    ) {
      process.stderr.write(
        `::error::[run-autonomous-coo] Telegram delivery failed for mode=${report.mode}: ${JSON.stringify(report.telegram)}\n`
      );
      process.exitCode = 1;
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    process.stderr.write(`[run-autonomous-coo] ABORT: ${msg}\n`);
    process.exitCode = 1;
  }
}

const isDirectExecution =
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isDirectExecution) {
  runCli();
}
