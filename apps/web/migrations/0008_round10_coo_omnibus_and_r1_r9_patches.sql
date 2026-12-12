-- Round-10 COO Omnibus Revenue Flywheel & Rounds 1-9 Adversarial Backfill Patches (DB_EU: weur)
-- Strictly idempotent (CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS); never alters or drops Round 1-9 tables.

CREATE TABLE IF NOT EXISTS dpp_shortlink_aliases (
  alias_id TEXT PRIMARY KEY,
  tenant_id TEXT NOT NULL,
  brand_slug TEXT NOT NULL,
  sku_slug TEXT NOT NULL,
  gtin14_bound TEXT,
  batch_or_serial_default TEXT,
  cname_host TEXT,
  cname_verified_at TEXT,
  hosted_fallback_active INTEGER DEFAULT 1,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE(brand_slug, sku_slug)
);

CREATE INDEX IF NOT EXISTS idx_dpp_shortlink_aliases_tenant_id
  ON dpp_shortlink_aliases (tenant_id);

CREATE INDEX IF NOT EXISTS idx_dpp_shortlink_aliases_cname_host
  ON dpp_shortlink_aliases (cname_host);

CREATE TABLE IF NOT EXISTS importer_supplier_checks (
  check_id TEXT PRIMARY KEY,
  batch_session_id TEXT NOT NULL,
  supplier_domain TEXT NOT NULL,
  queried_brand_or_sku TEXT,
  importer_country TEXT,
  is_blocked_giant INTEGER DEFAULT 0,
  dpp_status TEXT CHECK (dpp_status IN ('VERIFIED_ACTIVE','LOCKED_PRE_SHIPMENT','MISSING_HIGH_RISK','GIANT_INFO_ONLY')) NOT NULL,
  demand_pack_triggered INTEGER DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_importer_supplier_checks_domain_created
  ON importer_supplier_checks (supplier_domain, created_at);

CREATE INDEX IF NOT EXISTS idx_importer_supplier_checks_batch_session
  ON importer_supplier_checks (batch_session_id);

CREATE TABLE IF NOT EXISTS storefront_plugin_installs (
  tenant_id TEXT PRIMARY KEY,
  domain TEXT NOT NULL,
  platform TEXT CHECK (platform IN ('SHOPIFY_LIQUID','WOOCOMMERCE_ZIP')) NOT NULL,
  downloaded_at TEXT NOT NULL,
  live_verified_at TEXT,
  badge_referral_clicks INTEGER DEFAULT 0
);

CREATE INDEX IF NOT EXISTS idx_storefront_plugin_installs_domain
  ON storefront_plugin_installs (domain);

CREATE TABLE IF NOT EXISTS lead_channel_attribution (
  domain TEXT PRIMARY KEY,
  first_touch_channel TEXT CHECK (first_touch_channel IN ('PLAN_A_OUTBOUND','PLAN_B_MICROTOOL','PLAN_C_IMPORTER','PLAN_D_ECOSYSTEM')) NOT NULL,
  last_touch_channel TEXT CHECK (last_touch_channel IN ('PLAN_A_OUTBOUND','PLAN_B_MICROTOOL','PLAN_C_IMPORTER','PLAN_D_ECOSYSTEM')) NOT NULL,
  priority_score INTEGER DEFAULT 0,
  importer_check_count INTEGER DEFAULT 0,
  tool_self_check_count INTEGER DEFAULT 0,
  edge_lite_snapshot_json TEXT,
  paid_79_activated_at TEXT,
  onboarding_48h_nudged INTEGER DEFAULT 0,
  upgrade_nonce TEXT,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_lead_channel_attribution_priority_score
  ON lead_channel_attribution (priority_score DESC);
