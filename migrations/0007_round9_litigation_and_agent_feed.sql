-- Round-9 German §3a UWG Litigation-Grade Compliance State Machine & Nov-2026 EU DPP Registry Readiness (DB_EU: weur)
-- Strictly idempotent (CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS); never alters or drops Round 1-8 tables.

CREATE TABLE IF NOT EXISTS dpp_registry_readiness (
  model_id TEXT PRIMARY KEY,
  gtin14 TEXT NOT NULL,
  economic_operator_eori_present INTEGER DEFAULT 0,
  unique_product_id_uri TEXT NOT NULL,
  backup_arrangement_declared INTEGER DEFAULT 0,
  tamper_hash_root TEXT NOT NULL,
  nov2026_ec_guideline_pass INTEGER DEFAULT 0,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_dpp_registry_readiness_gtin14
  ON dpp_registry_readiness (gtin14);

CREATE INDEX IF NOT EXISTS idx_dpp_registry_readiness_updated_at
  ON dpp_registry_readiness (updated_at);

CREATE TABLE IF NOT EXISTS storefront_litigation_audits (
  domain TEXT PRIMARY KEY,
  bfsg_sec14_annex3_missing_fields_json TEXT NOT NULL,
  untagged_pdf_urls_json TEXT NOT NULL,
  reflow_320px_overflow INTEGER DEFAULT 0,
  cookie_modal_focus_trap INTEGER DEFAULT 0,
  vde_4105_plug_play_risk_claims_json TEXT NOT NULL,
  evidence_sha256 TEXT NOT NULL,
  audited_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_storefront_litigation_audits_audited_at
  ON storefront_litigation_audits (audited_at);
