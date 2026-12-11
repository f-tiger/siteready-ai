-- Migration 0005: Round-6 Compounding Flywheel, Safe-Harbor Opt-Outs, Community Radar & EU DPP Operator Attestations
-- Target Binding: DB_EU (Cloudflare D1, locationHint = "weur")
-- Strict Idempotency: Safe for repeated `wrangler d1 migrations apply DB_EU --local` and `--remote` runs.

-- 1. Self-Serve Public Scorecard Opt-Outs (Excluded from sitemap-eu-scorecards.xml & served with X-Robots-Tag: noindex)
CREATE TABLE IF NOT EXISTS gtm_public_optouts (
  domain TEXT PRIMARY KEY NOT NULL,
  verification_method TEXT NOT NULL CHECK (verification_method IN ('ROBOTS_TXT', 'HMAC_LINK', 'ADMIN')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_gtm_public_optouts_created_at
  ON gtm_public_optouts(created_at DESC);

-- 2. Zero-API Public Community Intent Radar (Reddit RSS / SERP Forum threads — zero automated posting)
CREATE TABLE IF NOT EXISTS gtm_community_radar (
  thread_id TEXT PRIMARY KEY NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('REDDIT_RSS', 'SERP_FORUM')),
  subreddit_or_site TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL,
  intent_category TEXT NOT NULL CHECK (intent_category IN ('EU_BATTERY_DPP', 'BFSG_OVERLAY', 'AI_SHOPPING_GEO')),
  intent_score INTEGER NOT NULL,
  draft_reply_hint TEXT NOT NULL,
  surfaced_in_digest INTEGER NOT NULL DEFAULT 0,
  discovered_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_gtm_community_radar_digest_score
  ON gtm_community_radar(surfaced_in_digest, intent_score DESC, discovered_at DESC);

-- 3. Economic Operator CE/DoC Parameter Accuracy Attestations & Frozen Grace Mode Registry
CREATE TABLE IF NOT EXISTS dpp_operator_attestations (
  attestation_id TEXT PRIMARY KEY NOT NULL,
  tenant_id TEXT NOT NULL,
  gtin TEXT NOT NULL,
  attested_email_hash TEXT NOT NULL,
  confirmed_ce_doc_match INTEGER NOT NULL CHECK (confirmed_ce_doc_match = 1),
  frozen_grace_enabled INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE(tenant_id, gtin)
);

CREATE INDEX IF NOT EXISTS idx_dpp_operator_attestations_gtin
  ON dpp_operator_attestations(gtin);
