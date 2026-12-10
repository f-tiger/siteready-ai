-- Idempotent Cloudflare D1 (SQLite) schema for Round-2 GTM & First-Revenue Telemetry
-- Strict Negative ICP enforced upstream; tracks SMB lead cohorts and anti-bot human intent signals

CREATE TABLE IF NOT EXISTS gtm_leads (
  domain TEXT PRIMARY KEY NOT NULL,
  brand_name TEXT NOT NULL,
  legal_entity TEXT,
  entity_region TEXT NOT NULL CHECK (entity_region IN ('CN_HK', 'DE_EU', 'OTHER')),
  sub_vertical TEXT NOT NULL CHECK (sub_vertical IN ('EBIKE', 'BALCONY_STORAGE', 'PORTABLE_POWER')),
  contact_email TEXT,
  email_role TEXT,
  linkedin_url TEXT,
  flagship_sku TEXT,
  wcag_critical_count INTEGER NOT NULL DEFAULT 0,
  mx_valid INTEGER NOT NULL DEFAULT 0 CHECK (mx_valid IN (0, 1)),
  audit_snapshot_json TEXT,
  audit_live_verified INTEGER NOT NULL DEFAULT 0 CHECK (audit_live_verified IN (0, 1)),
  outreach_channel TEXT NOT NULL CHECK (
    outreach_channel IN ('EMAIL_AND_LINKEDIN', 'LINKEDIN_ONLY', 'BLOCKED')
  ),
  outreach_status TEXT NOT NULL DEFAULT 'NEW' CHECK (
    outreach_status IN (
      'NEW',
      'READY',
      'SENT',
      'WARM_VISITED',
      'SAMPLE_DOWNLOADED',
      'PAID_79',
      'PAID_ANNUAL'
    )
  ),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_gtm_leads_cohort
  ON gtm_leads(sub_vertical, entity_region, outreach_status);

CREATE INDEX IF NOT EXISTS idx_gtm_leads_status_updated
  ON gtm_leads(outreach_status, updated_at DESC);

CREATE TABLE IF NOT EXISTS gtm_intent_events (
  event_id TEXT PRIMARY KEY NOT NULL,
  domain TEXT NOT NULL,
  event_type TEXT NOT NULL CHECK (
    event_type IN (
      'HUMAN_DWELL_20S',
      'PREVIEW_DPP_CLICK',
      'SAMPLE_CMYK_DOWNLOAD',
      'ESCAPE_HATCH_EXPAND',
      'CHECKOUT_79_CLICK'
    )
  ),
  country_code TEXT,
  city TEXT,
  session_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_gtm_intent_domain_time
  ON gtm_intent_events(domain, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_gtm_intent_type_time
  ON gtm_intent_events(event_type, created_at DESC);
