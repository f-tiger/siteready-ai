-- Round-8 Unified Zero-Click SEO/GEO Forensics, Automated MCP Registry Publisher & Google Search Console Engine (DB_EU: weur)
-- Strictly idempotent (CREATE TABLE IF NOT EXISTS / CREATE INDEX IF NOT EXISTS); never alters Round 1-7 tables.

CREATE TABLE IF NOT EXISTS seo_forensic_runs (
  run_id TEXT PRIMARY KEY,
  robots_edge_clean INTEGER NOT NULL,
  mcp_html_bridge_ok INTEGER NOT NULL,
  sitemap_urls_count INTEGER NOT NULL,
  cf_managed_robots_hijack INTEGER NOT NULL,
  findings_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_seo_forensic_runs_created_at
  ON seo_forensic_runs (created_at);

CREATE TABLE IF NOT EXISTS gsc_automation_logs (
  log_id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL,
  sitemap_url TEXT NOT NULL,
  ownership_verified INTEGER NOT NULL,
  submit_status TEXT NOT NULL,
  indexed_urls_pass_count INTEGER DEFAULT 0,
  inspection_summary_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_gsc_automation_logs_property_created
  ON gsc_automation_logs (property_id, created_at);

CREATE TABLE IF NOT EXISTS mcp_registry_releases (
  version TEXT PRIMARY KEY,
  server_name TEXT NOT NULL,
  tools_hash TEXT NOT NULL,
  registry_status TEXT NOT NULL,
  published_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_mcp_registry_releases_published_at
  ON mcp_registry_releases (published_at);
