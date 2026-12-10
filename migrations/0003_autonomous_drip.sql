-- Idempotent Cloudflare D1 (SQLite) schema for Round-3 Autonomous GTM Engine
-- Extends 0002_gtm_telemetry.sql without altering existing tables or constraints.

CREATE TABLE IF NOT EXISTS gtm_send_queue (
  queue_id TEXT PRIMARY KEY NOT NULL,
  domain TEXT NOT NULL,
  recipient_email TEXT NOT NULL,
  step_type TEXT NOT NULL CHECK (
    step_type IN (
      'INITIAL_CNY_AUDIT',
      'WARM_NUDGE_DELAYED',
      'TRANSIT_UPGRADE_D3',
      'TRANSIT_UPGRADE_D14',
      'TRANSIT_UPGRADE_D25'
    )
  ),
  subject TEXT NOT NULL,
  text_body TEXT NOT NULL,
  scheduled_for TEXT NOT NULL,
  sent_at TEXT,
  provider_msg_id TEXT,
  status TEXT NOT NULL DEFAULT 'QUEUED' CHECK (
    status IN (
      'QUEUED',
      'SENT',
      'SKIPPED_ALREADY_PAID',
      'SKIPPED_UNSUB',
      'SKIPPED_PAUSED',
      'FAILED_BOUNCE'
    )
  ),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  UNIQUE (domain, step_type)
);

CREATE INDEX IF NOT EXISTS idx_gtm_send_queue_due
  ON gtm_send_queue(status, scheduled_for ASC);

CREATE INDEX IF NOT EXISTS idx_gtm_send_queue_provider_msg
  ON gtm_send_queue(provider_msg_id);

CREATE INDEX IF NOT EXISTS idx_gtm_send_queue_recipient
  ON gtm_send_queue(recipient_email, status);

CREATE TABLE IF NOT EXISTS gtm_autonomy_state (
  singleton_id INTEGER PRIMARY KEY CHECK (singleton_id = 1),
  system_paused INTEGER DEFAULT 0,
  pause_reason TEXT,
  warmup_started_at TEXT,
  sent_rolling_50 INTEGER DEFAULT 0,
  bounced_rolling_50 INTEGER DEFAULT 0,
  complaints_total INTEGER DEFAULT 0,
  weight_ebike INTEGER DEFAULT 100,
  weight_balcony_storage INTEGER DEFAULT 100,
  weight_portable_power INTEGER DEFAULT 100,
  updated_at TEXT
);

INSERT OR IGNORE INTO gtm_autonomy_state (
  singleton_id,
  system_paused,
  pause_reason,
  warmup_started_at,
  sent_rolling_50,
  bounced_rolling_50,
  complaints_total,
  weight_ebike,
  weight_balcony_storage,
  weight_portable_power,
  updated_at
) VALUES (
  1,
  0,
  NULL,
  NULL,
  0,
  0,
  0,
  100,
  100,
  100,
  strftime('%Y-%m-%dT%H:%M:%fZ', 'now')
);

CREATE TABLE IF NOT EXISTS gtm_suppressions (
  email_or_domain TEXT PRIMARY KEY NOT NULL,
  reason TEXT NOT NULL CHECK (
    reason IN ('UNSUBSCRIBE', 'HARD_BOUNCE', 'COMPLAINT', 'MANUAL')
  ),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
);
