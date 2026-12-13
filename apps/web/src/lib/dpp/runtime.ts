import { getCloudflareContext } from "@opennextjs/cloudflare";

/**
 * Cloudflare-Native EU Storage Bindings & Edge-Safe Runtime Resolver
 *
 * - DB_EU: Cloudflare D1 (`location = "weur"` Western Europe jurisdiction)
 * - BUCKET_EU: Cloudflare R2 (`jurisdiction = "eu"`)
 * - KV_LICENSES: Cloudflare KV (License Key & 5-SKU quota registry)
 *
 * Zero native Node/C++ modules: safe for Cloudflare Workers (`.open-next/worker.js`)
 * and deterministic in local Wrangler / Vitest environments.
 */

export interface D1RunMeta {
  changes?: number;
  last_row_id?: number;
  duration?: number;
}

export interface D1Result<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta?: D1RunMeta;
}

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement;
  first<T = Record<string, unknown>>(colName?: string): Promise<T | null>;
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>;
  run(): Promise<D1Result>;
}

export interface D1DatabaseLike {
  prepare(query: string): D1PreparedStatement;
  batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]>;
  exec?(query: string): Promise<{ count: number; duration: number }>;
}

export interface R2ObjectBodyLike {
  key: string;
  size: number;
  httpMetadata?: { contentType?: string };
  customMetadata?: Record<string, string>;
  arrayBuffer(): Promise<ArrayBuffer>;
  text(): Promise<string>;
}

export interface R2PutOptionsLike {
  httpMetadata?: { contentType?: string; contentDisposition?: string };
  customMetadata?: Record<string, string>;
}

export interface R2BucketLike {
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | ReadableStream | string,
    options?: R2PutOptionsLike
  ): Promise<{ key: string; size: number }>;
  get(key: string): Promise<R2ObjectBodyLike | null>;
  head?(key: string): Promise<{ key: string; size: number } | null>;
  delete(key: string): Promise<void>;
}

export interface KVNamespaceLike {
  get(key: string, type?: "text"): Promise<string | null>;
  put(
    key: string,
    value: string,
    options?: { expirationTtl?: number; metadata?: Record<string, unknown> }
  ): Promise<void>;
  delete(key: string): Promise<void>;
}

export interface DppCloudflareEnv {
  DB_EU: D1DatabaseLike;
  BUCKET_EU: R2BucketLike;
  KV_LICENSES: KVNamespaceLike;
  APP_URL?: string;
  CREEM_API_KEY?: string;
  CREEM_TEST_MODE?: string;
  CREEM_MOCK_MODE?: string;
  CREEM_WEBHOOK_SECRET?: string;
  CREEM_SKU_LOCK_79?: string;
  CREEM_SKU_SINGLE_499?: string;
  CREEM_SKU_SINGLE_UPGRADE_420?: string;
  CREEM_SKU_PRO_1499?: string;
  CREEM_SKU_PRO_UPGRADE_1420?: string;
  DPP_MAGIC_LINK_SECRET?: string;
  VIES_MOCK_MODE?: string;
  GEMINI_API_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
  GA4_MEASUREMENT_ID?: string;
  GA4_API_SECRET?: string;
  NEXT_PUBLIC_SITEREADY_GA_ID?: string;
  GA4_MP_API_SECRET?: string;
  PROD_BASE_URL?: string;
  GTM_ADMIN_TOKEN?: string;
  OUTREACH_SENDER_DOMAIN?: string;
  GTM_STOPLOSS_SENDS?: string;
  GTM_STOPLOSS_VIEWS?: string;
  RESEND_API_KEY?: string;
  RESEND_WEBHOOK_SECRET?: string;
  OUTREACH_FROM_EMAIL?: string;
  TELEGRAM_WEBHOOK_SECRET?: string;
  TELEGRAM_CRO_CHAT_ID?: string;
  GTM_WARMUP_START_ISO?: string;
  GTM_MAX_DAILY_CAP?: string;
  GTM_BOUNCE_BREAKER_PCT?: string;
  INDEXNOW_API_KEY?: string;
  COO_GEMINI_MODEL?: string;
  COO_MIN_SENDS_GATE?: string;
  COO_MIN_VIEWS_GATE?: string;
  COO_COOLDOWN_HOURS?: string;
  COO_REGRESSION_DROP_RATIO?: string;
  COO_WEEKLY_REV_TARGET_USD?: string;
  GTM_LIVE_DISPATCH_ENABLED?: string;
  CLOUDFLARE_API_TOKEN?: string;
  CLOUDFLARE_ZONE_ID_SITEREADY?: string;
  CLOUDFLARE_ZONE_ID_ECOBACK?: string;
  INDEXNOW_KEY?: string;
  GSC_SERVICE_ACCOUNT_JSON_BASE64?: string;
  NODE_ENV?: string;
  [key: string]: unknown;
}

declare global {
  // Optional test harness hook populated in Vitest without polluting Worker runtime bundle
  // eslint-disable-next-line no-var
  var __DPP_TEST_ENV__: DppCloudflareEnv | undefined;
}

class MemoryKvNamespace implements KVNamespaceLike {
  private readonly store = new Map<string, { value: string; expiresAt: number | null }>();

  async get(key: string): Promise<string | null> {
    const entry = this.store.get(key);
    if (!entry) return null;
    if (entry.expiresAt !== null && Date.now() > entry.expiresAt) {
      this.store.delete(key);
      return null;
    }
    return entry.value;
  }

  async put(
    key: string,
    value: string,
    options?: { expirationTtl?: number }
  ): Promise<void> {
    const expiresAt =
      options?.expirationTtl && options.expirationTtl > 0
        ? Date.now() + options.expirationTtl * 1000
        : null;
    this.store.set(key, { value, expiresAt });
  }

  async delete(key: string): Promise<void> {
    this.store.delete(key);
  }
}

class MemoryR2Bucket implements R2BucketLike {
  private readonly objects = new Map<
    string,
    {
      bytes: Uint8Array;
      httpMetadata?: { contentType?: string };
      customMetadata?: Record<string, string>;
    }
  >();

  async put(
    key: string,
    value: ArrayBuffer | Uint8Array | ReadableStream | string,
    options?: R2PutOptionsLike
  ): Promise<{ key: string; size: number }> {
    let bytes: Uint8Array;
    if (typeof value === "string") {
      bytes = new TextEncoder().encode(value);
    } else if (value instanceof Uint8Array) {
      bytes = new Uint8Array(value);
    } else if (value instanceof ArrayBuffer) {
      bytes = new Uint8Array(value);
    } else {
      const reader = value.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        const arr = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
        chunks.push(arr);
        total += arr.byteLength;
      }
      bytes = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        bytes.set(c, offset);
        offset += c.byteLength;
      }
    }

    this.objects.set(key, {
      bytes,
      httpMetadata: options?.httpMetadata,
      customMetadata: options?.customMetadata,
    });
    return { key, size: bytes.byteLength };
  }

  async get(key: string): Promise<R2ObjectBodyLike | null> {
    const found = this.objects.get(key);
    if (!found) return null;
    const copy = found.bytes;
    return {
      key,
      size: copy.byteLength,
      httpMetadata: found.httpMetadata,
      customMetadata: found.customMetadata,
      async arrayBuffer() {
        return copy.buffer.slice(copy.byteOffset, copy.byteOffset + copy.byteLength) as ArrayBuffer;
      },
      async text() {
        return new TextDecoder().decode(copy);
      },
    };
  }

  async head(key: string): Promise<{ key: string; size: number } | null> {
    const found = this.objects.get(key);
    if (!found) return null;
    return { key, size: found.bytes.byteLength };
  }

  async delete(key: string): Promise<void> {
    this.objects.delete(key);
  }
}

export interface DppTenantRow {
  tenant_id: string;
  license_key_hash: string;
  tier: "LOCK_79" | "SINGLE_499" | "PRO_1499";
  custom_hostname: string | null;
  eu_operator_name: string;
  eu_operator_impressum_url: string;
  upgrade_credit_used: number;
  created_at: string;
}

export interface DppModelRow {
  model_id: string;
  tenant_id: string;
  gtin14: string;
  regulatory_mode: "ITEM_DPP" | "BATCH_QR";
  public_json: string;
  restricted_json: string;
  authority_json: string;
  manual_wcag_html: string | null;
  operator_confirmed: number;
  status: "LOCKED_PRE_SHIPMENT" | "PUBLISHED";
  updated_at: string;
}

export interface DppUnitRow {
  unit_id: string;
  model_id: string;
  gtin14: string;
  identifier_type: "SERIAL" | "BATCH";
  identifier_value: string;
  lifecycle_status: string;
  updated_at: string;
}

export interface DppRepairerGrantRow {
  grant_id: string;
  model_id: string;
  requester_email: string;
  vat_id: string | null;
  verification_mode: "VIES_VERIFIED" | "PROVISIONAL_24H" | "OWNER_APPROVED";
  expires_at: string;
  revoked: number;
}

export interface DppAuditLogRow {
  log_id: string;
  model_id: string;
  actor: string;
  action: string;
  payload_sha256: string;
  prev_hash: string | null;
  created_at: string;
}

/**
 * Pure-JS fallback D1 store used only when Next.js runs outside Wrangler/Cloudflare context
 * (e.g., `next build` static SSR checks) and no `__DPP_TEST_ENV__` SQLite harness is injected.
 */
class FallbackMemoryD1 implements D1DatabaseLike {
  readonly tenants = new Map<string, DppTenantRow>();
  readonly models = new Map<string, DppModelRow>();
  readonly units = new Map<string, DppUnitRow>();
  readonly grants = new Map<string, DppRepairerGrantRow>();
  readonly logs: DppAuditLogRow[] = [];

  prepare(query: string): D1PreparedStatement {
    const db = this;
    let bound: unknown[] = [];
    const normalized = query.replace(/\s+/g, " ").trim();

    const execute = (): { rows: Record<string, unknown>[]; changes: number } => {
      const upper = normalized.toUpperCase();

      if (upper.startsWith("INSERT INTO DPP_TENANTS") || upper.startsWith("INSERT OR REPLACE INTO DPP_TENANTS")) {
        const [
          tenant_id,
          license_key_hash,
          tier,
          custom_hostname,
          eu_operator_name,
          eu_operator_impressum_url,
          upgrade_credit_used,
          created_at,
        ] = bound;
        const row: DppTenantRow = {
          tenant_id: String(tenant_id),
          license_key_hash: String(license_key_hash),
          tier: String(tier) as DppTenantRow["tier"],
          custom_hostname: custom_hostname ? String(custom_hostname) : null,
          eu_operator_name: String(eu_operator_name ?? "EU Operator"),
          eu_operator_impressum_url: String(eu_operator_impressum_url ?? "https://example.de/impressum"),
          upgrade_credit_used: Number(upgrade_credit_used ?? 0),
          created_at: String(created_at ?? new Date().toISOString()),
        };
        db.tenants.set(row.tenant_id, row);
        return { rows: [], changes: 1 };
      }

      if (upper.startsWith("UPDATE DPP_TENANTS SET")) {
        let changes = 0;
        if (upper.includes("UPGRADE_CREDIT_USED = 1") && upper.includes("UPGRADE_CREDIT_USED = 0")) {
          const targetKeyOrId = String(bound[bound.length - 1]);
          for (const t of db.tenants.values()) {
            if (
              (t.license_key_hash === targetKeyOrId || t.tenant_id === targetKeyOrId) &&
              t.upgrade_credit_used === 0
            ) {
              t.upgrade_credit_used = 1;
              if (upper.includes("TIER = ?")) {
                t.tier = String(bound[0]) as DppTenantRow["tier"];
              }
              changes++;
            }
          }
        } else if (upper.includes("TIER = ?")) {
          const newTier = String(bound[0]) as DppTenantRow["tier"];
          const key = String(bound[bound.length - 1]);
          for (const t of db.tenants.values()) {
            if (t.license_key_hash === key || t.tenant_id === key) {
              t.tier = newTier;
              changes++;
            }
          }
        }
        return { rows: [], changes };
      }

      if (upper.includes("FROM DPP_MODELS") && upper.includes("JOIN DPP_TENANTS")) {
        const results: Record<string, unknown>[] = [];
        for (const m of db.models.values()) {
          const t = db.tenants.get(m.tenant_id);
          if (!t) continue;
          const combined: Record<string, unknown> = { ...t, ...m };
          if (upper.includes("WHERE M.GTIN14 = ?") || upper.includes("WHERE DPP_MODELS.GTIN14 = ?") || upper.includes("GTIN14 = ?")) {
            if (m.gtin14 !== String(bound[0])) continue;
          }
          if (upper.includes("M.STATUS = 'PUBLISHED'") && m.status !== "PUBLISHED") continue;
          if (upper.includes("M.OPERATOR_CONFIRMED = 1") && m.operator_confirmed !== 1) continue;
          if (upper.includes("T.TIER = 'PRO_1499'") && t.tier !== "PRO_1499") continue;
          results.push(combined);
        }
        return { rows: results, changes: 0 };
      }

      if (upper.includes("FROM DPP_TENANTS")) {
        const results: Record<string, unknown>[] = [];
        for (const t of db.tenants.values()) {
          if (upper.includes("LICENSE_KEY_HASH = ?") && t.license_key_hash !== String(bound[0])) continue;
          if (upper.includes("TENANT_ID = ?") && t.tenant_id !== String(bound[0])) continue;
          if (upper.includes("CUSTOM_HOSTNAME = ?") && t.custom_hostname !== String(bound[0])) continue;
          results.push({ ...t });
        }
        return { rows: results, changes: 0 };
      }

      if (upper.startsWith("INSERT INTO DPP_MODELS") || upper.startsWith("INSERT OR REPLACE INTO DPP_MODELS")) {
        const [
          model_id,
          tenant_id,
          gtin14,
          regulatory_mode,
          public_json,
          restricted_json,
          authority_json,
          manual_wcag_html,
          operator_confirmed,
          status,
          updated_at,
        ] = bound;
        const row: DppModelRow = {
          model_id: String(model_id),
          tenant_id: String(tenant_id),
          gtin14: String(gtin14),
          regulatory_mode: String(regulatory_mode) as DppModelRow["regulatory_mode"],
          public_json: String(public_json),
          restricted_json: String(restricted_json ?? "{}"),
          authority_json: String(authority_json ?? "{}"),
          manual_wcag_html: manual_wcag_html ? String(manual_wcag_html) : null,
          operator_confirmed: Number(operator_confirmed ?? 0),
          status: String(status ?? "LOCKED_PRE_SHIPMENT") as DppModelRow["status"],
          updated_at: String(updated_at ?? new Date().toISOString()),
        };
        db.models.set(row.model_id, row);
        return { rows: [], changes: 1 };
      }

      if (upper.includes("FROM DPP_MODELS")) {
        const results: Record<string, unknown>[] = [];
        for (const m of db.models.values()) {
          if (upper.includes("GTIN14 = ?") && m.gtin14 !== String(bound[0])) continue;
          if (upper.includes("MODEL_ID = ?") && m.model_id !== String(bound[0])) continue;
          if (upper.includes("STATUS = 'PUBLISHED'") && m.status !== "PUBLISHED") continue;
          results.push({ ...m });
        }
        return { rows: results, changes: 0 };
      }

      if (upper.startsWith("INSERT INTO DPP_UNITS") || upper.startsWith("INSERT OR REPLACE INTO DPP_UNITS")) {
        const [unit_id, model_id, gtin14, identifier_type, identifier_value, lifecycle_status, updated_at] = bound;
        const compositeKey = `${gtin14}:${identifier_type}:${identifier_value}`;
        if (upper.startsWith("INSERT INTO") && db.units.has(compositeKey)) {
          throw new Error("UNIQUE constraint failed: dpp_units.gtin14, dpp_units.identifier_type, dpp_units.identifier_value");
        }
        db.units.set(compositeKey, {
          unit_id: String(unit_id),
          model_id: String(model_id),
          gtin14: String(gtin14),
          identifier_type: String(identifier_type) as DppUnitRow["identifier_type"],
          identifier_value: String(identifier_value),
          lifecycle_status: String(lifecycle_status ?? "ORIGINAL"),
          updated_at: String(updated_at ?? new Date().toISOString()),
        });
        return { rows: [], changes: 1 };
      }

      if (upper.includes("FROM DPP_UNITS")) {
        const results: Record<string, unknown>[] = [];
        for (const u of db.units.values()) {
          if (
            upper.includes("GTIN14 = ?") &&
            upper.includes("IDENTIFIER_TYPE = ?") &&
            upper.includes("IDENTIFIER_VALUE = ?")
          ) {
            if (
              u.gtin14 !== String(bound[0]) ||
              u.identifier_type !== String(bound[1]) ||
              u.identifier_value !== String(bound[2])
            ) {
              continue;
            }
          }
          results.push({ ...u });
        }
        return { rows: results, changes: 0 };
      }

      if (upper.startsWith("INSERT INTO DPP_REPAIRER_GRANTS")) {
        const [grant_id, model_id, requester_email, vat_id, verification_mode, expires_at, revoked] = bound;
        db.grants.set(String(grant_id), {
          grant_id: String(grant_id),
          model_id: String(model_id),
          requester_email: String(requester_email),
          vat_id: vat_id ? String(vat_id) : null,
          verification_mode: String(verification_mode) as DppRepairerGrantRow["verification_mode"],
          expires_at: String(expires_at),
          revoked: Number(revoked ?? 0),
        });
        return { rows: [], changes: 1 };
      }

      if (upper.startsWith("UPDATE DPP_REPAIRER_GRANTS SET REVOKED = 1")) {
        const id = String(bound[0]);
        const g = db.grants.get(id);
        if (g) {
          g.revoked = 1;
          return { rows: [], changes: 1 };
        }
        return { rows: [], changes: 0 };
      }

      if (upper.includes("FROM DPP_REPAIRER_GRANTS")) {
        const id = String(bound[0]);
        const g = db.grants.get(id);
        return { rows: g ? [{ ...g }] : [], changes: 0 };
      }

      if (upper.startsWith("INSERT INTO DPP_AUDIT_LOGS")) {
        const [log_id, model_id, actor, action, payload_sha256, prev_hash, created_at] = bound;
        db.logs.push({
          log_id: String(log_id),
          model_id: String(model_id),
          actor: String(actor),
          action: String(action),
          payload_sha256: String(payload_sha256),
          prev_hash: prev_hash ? String(prev_hash) : null,
          created_at: String(created_at ?? new Date().toISOString()),
        });
        return { rows: [], changes: 1 };
      }

      return { rows: [], changes: 0 };
    };

    const stmt: D1PreparedStatement = {
      bind(...values: unknown[]) {
        bound = values;
        return stmt;
      },
      async first<T = Record<string, unknown>>(colName?: string): Promise<T | null> {
        const { rows } = execute();
        const firstRow = rows[0];
        if (!firstRow) return null;
        if (colName) return (firstRow[colName] as T) ?? null;
        return firstRow as unknown as T;
      },
      async all<T = Record<string, unknown>>(): Promise<D1Result<T>> {
        const { rows, changes } = execute();
        return { results: rows as unknown as T[], success: true, meta: { changes } };
      },
      async run(): Promise<D1Result> {
        const { changes } = execute();
        return { results: [], success: true, meta: { changes } };
      },
    };
    return stmt;
  }

  async batch<T = Record<string, unknown>>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    const out: D1Result<T>[] = [];
    for (const s of statements) {
      out.push(await s.all<T>());
    }
    return out;
  }
}

let singletonFallbackEnv: DppCloudflareEnv | null = null;

export function createInMemoryDppEnv(overrides: Partial<DppCloudflareEnv> = {}): DppCloudflareEnv {
  return {
    DB_EU: new FallbackMemoryD1(),
    BUCKET_EU: new MemoryR2Bucket(),
    KV_LICENSES: new MemoryKvNamespace(),
    APP_URL: process.env.APP_URL ?? "https://siteready.agiscorecard.com",
    CREEM_API_KEY: process.env.CREEM_API_KEY,
    CREEM_TEST_MODE: process.env.CREEM_TEST_MODE,
    CREEM_MOCK_MODE: process.env.CREEM_MOCK_MODE,
    CREEM_WEBHOOK_SECRET: process.env.CREEM_WEBHOOK_SECRET,
    CREEM_SKU_LOCK_79: process.env.CREEM_SKU_LOCK_79 ?? "prod_dpp_lock_79",
    CREEM_SKU_SINGLE_499: process.env.CREEM_SKU_SINGLE_499 ?? "prod_dpp_single_499",
    CREEM_SKU_SINGLE_UPGRADE_420:
      process.env.CREEM_SKU_SINGLE_UPGRADE_420 ?? "prod_dpp_single_upgrade_420",
    CREEM_SKU_PRO_1499: process.env.CREEM_SKU_PRO_1499 ?? "prod_dpp_pro_1499",
    CREEM_SKU_PRO_UPGRADE_1420:
      process.env.CREEM_SKU_PRO_UPGRADE_1420 ?? "prod_dpp_pro_upgrade_1420",
    DPP_MAGIC_LINK_SECRET:
      process.env.DPP_MAGIC_LINK_SECRET ??
      process.env.CREEM_WEBHOOK_SECRET ??
      "siteready-dpp-local-hmac-secret",
    VIES_MOCK_MODE: process.env.VIES_MOCK_MODE,
    GEMINI_API_KEY: process.env.GEMINI_API_KEY,
    TELEGRAM_BOT_TOKEN: process.env.TELEGRAM_BOT_TOKEN,
    TELEGRAM_CHAT_ID: process.env.TELEGRAM_CHAT_ID,
    TELEGRAM_CRO_CHAT_ID: process.env.TELEGRAM_CRO_CHAT_ID,
    TELEGRAM_WEBHOOK_SECRET: process.env.TELEGRAM_WEBHOOK_SECRET,
    PROD_BASE_URL: process.env.PROD_BASE_URL,
    GTM_ADMIN_TOKEN: process.env.GTM_ADMIN_TOKEN,
    OUTREACH_SENDER_DOMAIN: process.env.OUTREACH_SENDER_DOMAIN,
    OUTREACH_FROM_EMAIL: process.env.OUTREACH_FROM_EMAIL,
    GTM_STOPLOSS_SENDS: process.env.GTM_STOPLOSS_SENDS,
    GTM_STOPLOSS_VIEWS: process.env.GTM_STOPLOSS_VIEWS,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    RESEND_WEBHOOK_SECRET: process.env.RESEND_WEBHOOK_SECRET,
    GTM_WARMUP_START_ISO: process.env.GTM_WARMUP_START_ISO,
    GTM_MAX_DAILY_CAP: process.env.GTM_MAX_DAILY_CAP,
    GTM_BOUNCE_BREAKER_PCT: process.env.GTM_BOUNCE_BREAKER_PCT,
    INDEXNOW_API_KEY: process.env.INDEXNOW_API_KEY,
    COO_GEMINI_MODEL: process.env.COO_GEMINI_MODEL,
    COO_MIN_SENDS_GATE: process.env.COO_MIN_SENDS_GATE,
    COO_MIN_VIEWS_GATE: process.env.COO_MIN_VIEWS_GATE,
    COO_COOLDOWN_HOURS: process.env.COO_COOLDOWN_HOURS,
    COO_REGRESSION_DROP_RATIO: process.env.COO_REGRESSION_DROP_RATIO,
    COO_WEEKLY_REV_TARGET_USD: process.env.COO_WEEKLY_REV_TARGET_USD,
    GA4_MEASUREMENT_ID: process.env.GA4_MEASUREMENT_ID ?? "G-FZXLMBB5QB",
    GA4_API_SECRET: process.env.GA4_API_SECRET,
    NEXT_PUBLIC_SITEREADY_GA_ID: process.env.NEXT_PUBLIC_SITEREADY_GA_ID,
    GA4_MP_API_SECRET: process.env.GA4_MP_API_SECRET,
    NODE_ENV: process.env.NODE_ENV,
    ...overrides,
  };
}

/**
 * EU-Central (WEUR) D1-backed chunked object bucket (`dpp_eu_blobs` + `dpp_eu_blob_chunks`).
 * Automatically activates when Cloudflare R2 is not enabled on the Cloudflare account,
 * keeping 25MB PDF uploads inside Western Europe (WEUR) D1 jurisdiction at $0 recurring cost.
 */
export class D1BackedEuBucket implements R2BucketLike {
  private static readonly CHUNK_BYTES = 256 * 1024; // 256 KB raw (~341 KB base64 per D1 statement)

  constructor(private readonly db: D1DatabaseLike) {}

  private static encodeBase64(bytes: Uint8Array): string {
    const step = 0x4000;
    const parts: string[] = [];
    for (let i = 0; i < bytes.byteLength; i += step) {
      parts.push(String.fromCharCode(...bytes.subarray(i, Math.min(i + step, bytes.byteLength))));
    }
    return btoa(parts.join(""));
  }

  private static decodeBase64(b64: string): Uint8Array {
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      out[i] = bin.charCodeAt(i);
    }
    return out;
  }

  async put(
    key: string,
    value: ArrayBuffer | Uint8Array | ReadableStream | string,
    options?: R2PutOptionsLike
  ): Promise<{ key: string; size: number }> {
    let bytes: Uint8Array;
    if (typeof value === "string") {
      bytes = new TextEncoder().encode(value);
    } else if (value instanceof Uint8Array) {
      bytes = value;
    } else if (value instanceof ArrayBuffer) {
      bytes = new Uint8Array(value);
    } else {
      const reader = value.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value: chunk } = await reader.read();
        if (done) break;
        const arr = chunk instanceof Uint8Array ? chunk : new Uint8Array(chunk);
        chunks.push(arr);
        total += arr.byteLength;
      }
      bytes = new Uint8Array(total);
      let offset = 0;
      for (const c of chunks) {
        bytes.set(c, offset);
        offset += c.byteLength;
      }
    }

    await this.db
      .prepare("DELETE FROM dpp_eu_blob_chunks WHERE object_key = ?")
      .bind(key)
      .run();
    await this.db
      .prepare(
        "INSERT OR REPLACE INTO dpp_eu_blobs (object_key, byte_size, content_type, custom_metadata_json, created_at) VALUES (?, ?, ?, ?, ?)"
      )
      .bind(
        key,
        bytes.byteLength,
        options?.httpMetadata?.contentType ?? "application/octet-stream",
        JSON.stringify(options?.customMetadata ?? {}),
        new Date().toISOString()
      )
      .run();

    const stmts: D1PreparedStatement[] = [];
    let chunkIndex = 0;
    for (let offset = 0; offset < bytes.byteLength; offset += D1BackedEuBucket.CHUNK_BYTES) {
      const slice = bytes.subarray(
        offset,
        Math.min(offset + D1BackedEuBucket.CHUNK_BYTES, bytes.byteLength)
      );
      stmts.push(
        this.db
          .prepare(
            "INSERT INTO dpp_eu_blob_chunks (object_key, chunk_index, chunk_base64) VALUES (?, ?, ?)"
          )
          .bind(key, chunkIndex++, D1BackedEuBucket.encodeBase64(slice))
      );
    }
    if (stmts.length > 0) {
      await this.db.batch(stmts);
    }
    return { key, size: bytes.byteLength };
  }

  async get(key: string): Promise<R2ObjectBodyLike | null> {
    const meta = await this.db
      .prepare(
        "SELECT object_key, byte_size, content_type, custom_metadata_json FROM dpp_eu_blobs WHERE object_key = ?"
      )
      .bind(key)
      .first<{
        object_key: string;
        byte_size: number;
        content_type: string | null;
        custom_metadata_json: string;
      }>();
    if (!meta) return null;

    const chunksRes = await this.db
      .prepare(
        "SELECT chunk_base64 FROM dpp_eu_blob_chunks WHERE object_key = ? ORDER BY chunk_index ASC"
      )
      .bind(key)
      .all<{ chunk_base64: string }>();

    const decodedChunks = (chunksRes.results ?? []).map((r) =>
      D1BackedEuBucket.decodeBase64(r.chunk_base64)
    );
    const full = new Uint8Array(
      decodedChunks.reduce((acc, c) => acc + c.byteLength, 0)
    );
    let offset = 0;
    for (const c of decodedChunks) {
      full.set(c, offset);
      offset += c.byteLength;
    }

    let customMetadata: Record<string, string> = {};
    try {
      customMetadata = JSON.parse(meta.custom_metadata_json) as Record<string, string>;
    } catch {
      customMetadata = {};
    }

    return {
      key,
      size: full.byteLength,
      httpMetadata: meta.content_type ? { contentType: meta.content_type } : undefined,
      customMetadata,
      async arrayBuffer() {
        return full.buffer.slice(full.byteOffset, full.byteOffset + full.byteLength) as ArrayBuffer;
      },
      async text() {
        return new TextDecoder().decode(full);
      },
    };
  }

  async head(key: string): Promise<{ key: string; size: number } | null> {
    const meta = await this.db
      .prepare("SELECT byte_size FROM dpp_eu_blobs WHERE object_key = ?")
      .bind(key)
      .first<{ byte_size: number }>();
    if (!meta) return null;
    return { key, size: Number(meta.byte_size) };
  }

  async delete(key: string): Promise<void> {
    await this.db.prepare("DELETE FROM dpp_eu_blob_chunks WHERE object_key = ?").bind(key).run();
    await this.db.prepare("DELETE FROM dpp_eu_blobs WHERE object_key = ?").bind(key).run();
  }
}

/**
 * Resolves Cloudflare EU bindings (`DB_EU`, `BUCKET_EU`, `KV_LICENSES`) from:
 * 1. Explicit `overrideEnv` parameter
 * 2. Injected `globalThis.__DPP_TEST_ENV__` (Vitest real SQLite / D1 harness)
 * 3. Active Cloudflare Worker context (`getCloudflareContext({ async: true })`)
 * 4. Process-local pure-JS fallback (for `next build` static generation)
 */
export async function resolveDppEnv(
  overrideEnv?: Partial<DppCloudflareEnv>
): Promise<DppCloudflareEnv> {
  if (overrideEnv?.DB_EU && overrideEnv?.KV_LICENSES) {
    return createInMemoryDppEnv({
      ...overrideEnv,
      BUCKET_EU: overrideEnv.BUCKET_EU ?? new D1BackedEuBucket(overrideEnv.DB_EU),
    });
  }
  if (globalThis.__DPP_TEST_ENV__) {
    return {
      ...globalThis.__DPP_TEST_ENV__,
      ...overrideEnv,
      VIES_MOCK_MODE:
        overrideEnv?.VIES_MOCK_MODE ??
        process.env.VIES_MOCK_MODE ??
        globalThis.__DPP_TEST_ENV__.VIES_MOCK_MODE,
    };
  }
  try {
    const ctx = await getCloudflareContext({ async: true });
    const cfEnv = ctx.env as unknown as Partial<DppCloudflareEnv>;
    if (cfEnv?.DB_EU && cfEnv?.KV_LICENSES) {
      return {
        ...createInMemoryDppEnv(),
        ...cfEnv,
        BUCKET_EU: cfEnv.BUCKET_EU ?? new D1BackedEuBucket(cfEnv.DB_EU),
        ...overrideEnv,
      };
    }
  } catch {
    // Outside OpenNext / Cloudflare request context
  }
  if (!singletonFallbackEnv) {
    singletonFallbackEnv = createInMemoryDppEnv();
  }
  return {
    ...singletonFallbackEnv,
    ...overrideEnv,
  };
}

/**
 * Computes SHA-256 hex digest using standard Web Crypto (`crypto.subtle`) so it runs
 * identically in Cloudflare Workers Edge Runtime and Node 22.
 */
export async function sha256Hex(input: string): Promise<string> {
  const bytes = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Computes HMAC-SHA256 hex signature using standard Web Crypto (`crypto.subtle`).
 */
export async function hmacSha256Hex(secret: string, message: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(message));
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

/**
 * Constant-time hex signature comparison safe for Cloudflare Workers without Buffer.
 */
export function timingSafeHexEqual(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

/**
 * Constant-time arbitrary UTF-8 token comparison safe for Cloudflare Workers without Buffer.
 * Avoids early-exit timing side channels even on length mismatch by padding against a dummy buffer.
 */
export function timingSafeStringEqual(a: string, b: string): boolean {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const enc = new TextEncoder();
  const aBytes = enc.encode(a);
  const bBytes = enc.encode(b);
  const maxLen = Math.max(aBytes.length, bBytes.length);
  let diff = aBytes.length ^ bBytes.length;
  for (let i = 0; i < maxLen; i++) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}
