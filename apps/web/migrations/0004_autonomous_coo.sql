-- Idempotent Cloudflare D1 (SQLite) schema for Round-5 Zero-Click Autonomous Adversarial COO
-- Extends 0003_autonomous_drip.sql without altering existing tables or constraints.

CREATE TABLE IF NOT EXISTS gtm_ops_config (
  config_key TEXT PRIMARY KEY NOT NULL,
  config_value_json TEXT NOT NULL,
  previous_value_json TEXT,
  baseline_metrics_json TEXT,
  manual_lock_until TEXT,
  updated_by TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

INSERT OR IGNORE INTO gtm_ops_config (
  config_key,
  config_value_json,
  previous_value_json,
  baseline_metrics_json,
  manual_lock_until,
  updated_by,
  updated_at
) VALUES
  (
    'active_hook_weights',
    '{"cny_print":60,"bfsg_risk":25,"ecoback_de":15}',
    NULL,
    NULL,
    NULL,
    'migration_0004',
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  ),
  (
    'vertical_quota_weights',
    '{"EBIKE":100,"BALCONY_STORAGE":100,"PORTABLE_POWER":100}',
    NULL,
    NULL,
    NULL,
    'migration_0004',
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  ),
  (
    'cta_79_microcopy_id',
    '"V1_CNY_LOCK_NO_GTIN"',
    NULL,
    NULL,
    NULL,
    'migration_0004',
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  ),
  (
    'warm_nudge_delay_mins',
    '105',
    NULL,
    NULL,
    NULL,
    'migration_0004',
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  ),
  (
    'seasonal_phase_mode',
    '"AUTO_CALENDAR"',
    NULL,
    NULL,
    NULL,
    'migration_0004',
    strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
  );

CREATE TABLE IF NOT EXISTS gtm_coo_decisions (
  decision_id TEXT PRIMARY KEY NOT NULL,
  cadence TEXT NOT NULL CHECK (cadence IN ('DAILY_AUTO', 'SUNDAY_AUTO')),
  action_status TEXT NOT NULL CHECK (
    action_status IN (
      'AUTO_COMMITTED',
      'HOLD_SAMPLE_OR_COOLDOWN',
      'HOLD_FOUNDER_LOCKED',
      'AUTO_REVERTED_REGRESSION'
    )
  ),
  bottleneck_stage TEXT NOT NULL,
  red_team_finding TEXT NOT NULL,
  coo_rationale TEXT NOT NULL,
  applied_diff_json TEXT NOT NULL,
  next_optional_plan_cmd TEXT,
  views_at_commit INTEGER DEFAULT 0,
  micro_conv_rate_at_commit REAL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);

CREATE INDEX IF NOT EXISTS idx_gtm_coo_decisions_status_time
  ON gtm_coo_decisions(action_status, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_gtm_coo_decisions_created
  ON gtm_coo_decisions(created_at DESC);
