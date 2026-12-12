-- Round-7 Programmatic SEO, GEO & Dual-Zone Cloudflare WAF Anti-Spoofing Schema (DB_EU: weur)
-- Strictly idempotent (CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS); never alters Round 1-6 tables.

CREATE TABLE IF NOT EXISTS seo_programmatic_pages (
  slug TEXT PRIMARY KEY,
  cluster TEXT NOT NULL CHECK (cluster IN (
    'BATTERY_CATEGORY_PLAYBOOK',
    'FREE_COMPLIANCE_MICROTOOL',
    'VENDOR_COMPARISON_MATRIX',
    'BFSG_STOREFRONT_GUIDE'
  )),
  locale TEXT NOT NULL CHECK (locale IN ('zh', 'en', 'de')),
  title TEXT NOT NULL,
  citation_capsule_80w TEXT NOT NULL,
  structured_table_json TEXT NOT NULL,
  faq_json TEXT NOT NULL,
  indexnow_pushed_at TEXT,
  organic_views_7d INTEGER DEFAULT 0,
  ai_referred_views_7d INTEGER DEFAULT 0,
  conversions_7d INTEGER DEFAULT 0,
  active INTEGER DEFAULT 1,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_seo_programmatic_pages_cluster_locale
  ON seo_programmatic_pages (cluster, locale, active);

CREATE TABLE IF NOT EXISTS seo_geo_referrals (
  ref_id TEXT PRIMARY KEY,
  landing_path TEXT NOT NULL,
  source_class TEXT NOT NULL CHECK (source_class IN (
    'AI_CHATGPT',
    'AI_PERPLEXITY',
    'AI_CLAUDE',
    'AI_GEMINI',
    'AI_COPILOT',
    'SEARCH_GOOGLE',
    'SEARCH_BING',
    'DIRECT_OTHER'
  )),
  referrer_host TEXT,
  converted_to_intent INTEGER DEFAULT 0,
  converted_to_paid INTEGER DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_seo_geo_referrals_source_created
  ON seo_geo_referrals (source_class, created_at);

CREATE INDEX IF NOT EXISTS idx_seo_geo_referrals_landing_created
  ON seo_geo_referrals (landing_path, created_at);

CREATE TABLE IF NOT EXISTS edge_waf_sync_logs (
  sync_id TEXT PRIMARY KEY,
  zone_name TEXT NOT NULL,
  ruleset_id TEXT,
  preserved_rule_count INTEGER NOT NULL,
  cidr_count INTEGER NOT NULL,
  probe_status TEXT NOT NULL,
  backup_sha256 TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_edge_waf_sync_logs_zone_created
  ON edge_waf_sync_logs (zone_name, created_at);
