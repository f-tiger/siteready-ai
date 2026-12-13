-- SiteReady AI — First-Party Cookieless Edge Denoised Funnel Truth Store (DB_EU: weur)
-- Zero raw IP addresses, zero email PII, zero cookies (EU TDDDG § 25 & GDPR Art. 5(1)(c)).
-- Date-prefixed composite indexes guarantee zero full-table scans on `?days=N` queries.

CREATE TABLE IF NOT EXISTS sr_edge_funnel_events (
  event_id TEXT PRIMARY KEY,
  event_day TEXT NOT NULL,
  created_at TEXT NOT NULL,
  event_name TEXT NOT NULL CHECK (
    event_name IN (
      'sr_audit_viewed',
      'sr_audit_engaged',
      'sr_pricing_cta_clicked',
      'sr_checkout_started',
      'sr_purchase_paid'
    )
  ),
  traffic_class TEXT NOT NULL CHECK (
    traffic_class IN (
      'email_scanner_prefetch',
      'ci_or_internal_probe',
      'giant_negative_icp',
      'human_icp_buyer'
    )
  ),
  scanner_reason TEXT,
  cohort_bucket TEXT NOT NULL CHECK (
    cohort_bucket IN (
      'battery_70',
      'digital_30',
      'plan_c_importer',
      'general'
    )
  ),
  channel_origin TEXT NOT NULL CHECK (
    channel_origin IN (
      'OUTREACH_EMAIL',
      'PLAN_C_IMPORTER',
      'GEO_AI',
      'ORGANIC_SEARCH',
      'DIRECT'
    )
  ),
  icp_gate TEXT NOT NULL CHECK (
    icp_gate IN (
      'QUALIFIED',
      'GIANT_INFO_ONLY',
      'TEST_DOMAIN'
    )
  ),
  audited_domain TEXT,
  tier_usd REAL,
  sku_code TEXT,
  utm_source TEXT,
  utm_medium TEXT,
  utm_campaign TEXT,
  utm_content TEXT,
  country_code TEXT,
  asn INTEGER,
  dedupe_key TEXT
);

CREATE INDEX IF NOT EXISTS idx_sr_edge_funnel_day_class_event
  ON sr_edge_funnel_events (event_day, traffic_class, event_name);

CREATE INDEX IF NOT EXISTS idx_sr_edge_funnel_day_cohort_channel
  ON sr_edge_funnel_events (event_day, cohort_bucket, channel_origin);

CREATE UNIQUE INDEX IF NOT EXISTS idx_sr_edge_funnel_dedupe_key
  ON sr_edge_funnel_events (dedupe_key)
  WHERE dedupe_key IS NOT NULL;
