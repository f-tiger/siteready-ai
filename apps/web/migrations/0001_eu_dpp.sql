-- Idempotent Cloudflare D1 (SQLite) schema for SiteReady AI EU Battery DPP
-- Regulation (EU) 2023/1542 Annex VI & Annex XIII · Western Europe (weur) Jurisdiction

CREATE TABLE IF NOT EXISTS dpp_tenants (
  tenant_id TEXT PRIMARY KEY NOT NULL,
  license_key_hash TEXT NOT NULL UNIQUE,
  tier TEXT NOT NULL CHECK (tier IN ('LOCK_79', 'SINGLE_499', 'PRO_1499')),
  custom_hostname TEXT UNIQUE,
  eu_operator_name TEXT NOT NULL,
  eu_operator_impressum_url TEXT NOT NULL,
  upgrade_credit_used INTEGER NOT NULL DEFAULT 0 CHECK (upgrade_credit_used IN (0, 1)),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_dpp_tenants_hostname ON dpp_tenants(custom_hostname);

CREATE TABLE IF NOT EXISTS dpp_models (
  model_id TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL REFERENCES dpp_tenants(tenant_id) ON DELETE CASCADE,
  gtin14 TEXT NOT NULL UNIQUE,
  regulatory_mode TEXT NOT NULL CHECK (regulatory_mode IN ('ITEM_DPP', 'BATCH_QR')),
  public_json TEXT NOT NULL,
  restricted_json TEXT NOT NULL DEFAULT '{}',
  authority_json TEXT NOT NULL DEFAULT '{}',
  manual_wcag_html TEXT,
  operator_confirmed INTEGER NOT NULL DEFAULT 0 CHECK (operator_confirmed IN (0, 1)),
  status TEXT NOT NULL DEFAULT 'LOCKED_PRE_SHIPMENT' CHECK (status IN ('LOCKED_PRE_SHIPMENT', 'PUBLISHED')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_dpp_models_tenant ON dpp_models(tenant_id);
CREATE INDEX IF NOT EXISTS idx_dpp_models_status ON dpp_models(status);

CREATE TABLE IF NOT EXISTS dpp_units (
  unit_id TEXT PRIMARY KEY NOT NULL,
  model_id TEXT NOT NULL REFERENCES dpp_models(model_id) ON DELETE CASCADE,
  gtin14 TEXT NOT NULL,
  identifier_type TEXT NOT NULL CHECK (identifier_type IN ('SERIAL', 'BATCH')),
  identifier_value TEXT NOT NULL,
  lifecycle_status TEXT NOT NULL DEFAULT 'ORIGINAL' CHECK (
    lifecycle_status IN ('ORIGINAL', 'REPURPOSED', 'REUSED', 'REMANUFACTURED', 'WASTE')
  ),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (gtin14, identifier_type, identifier_value)
);

CREATE INDEX IF NOT EXISTS idx_dpp_units_lookup ON dpp_units(gtin14, identifier_type, identifier_value);

CREATE TABLE IF NOT EXISTS dpp_repairer_grants (
  grant_id TEXT PRIMARY KEY NOT NULL,
  model_id TEXT NOT NULL REFERENCES dpp_models(model_id) ON DELETE CASCADE,
  requester_email TEXT NOT NULL,
  vat_id TEXT,
  verification_mode TEXT NOT NULL CHECK (
    verification_mode IN ('VIES_VERIFIED', 'PROVISIONAL_24H', 'OWNER_APPROVED')
  ),
  expires_at TEXT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0 CHECK (revoked IN (0, 1))
);

CREATE INDEX IF NOT EXISTS idx_dpp_repairer_grants_model ON dpp_repairer_grants(model_id);

CREATE TABLE IF NOT EXISTS dpp_audit_logs (
  log_id TEXT PRIMARY KEY NOT NULL,
  model_id TEXT NOT NULL REFERENCES dpp_models(model_id) ON DELETE CASCADE,
  actor TEXT NOT NULL,
  action TEXT NOT NULL,
  payload_sha256 TEXT NOT NULL,
  prev_hash TEXT,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_dpp_audit_logs_model ON dpp_audit_logs(model_id, created_at);

-- EU-Central (WEUR) chunked blob storage fallback when Cloudflare R2 is not activated on the account
CREATE TABLE IF NOT EXISTS dpp_eu_blobs (
  object_key TEXT PRIMARY KEY NOT NULL,
  byte_size INTEGER NOT NULL,
  content_type TEXT,
  custom_metadata_json TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE TABLE IF NOT EXISTS dpp_eu_blob_chunks (
  object_key TEXT NOT NULL REFERENCES dpp_eu_blobs(object_key) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL,
  chunk_base64 TEXT NOT NULL,
  PRIMARY KEY (object_key, chunk_index)
);
