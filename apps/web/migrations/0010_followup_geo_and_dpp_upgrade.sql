-- Cloudflare D1 (SQLite) migration: add FOLLOWUP_GEO_AND_DPP_UPGRADE to gtm_send_queue.step_type CHECK constraint
-- Safely rebuilds gtm_send_queue preserving 100% of historical rows, UNIQUE(domain, step_type), and indexes.

DROP TABLE IF EXISTS gtm_send_queue_v2;

CREATE TABLE gtm_send_queue_v2 (
  queue_id TEXT PRIMARY KEY NOT NULL,
  domain TEXT NOT NULL,
  recipient_email TEXT NOT NULL,
  step_type TEXT NOT NULL CHECK (
    step_type IN (
      'INITIAL_CNY_AUDIT',
      'WARM_NUDGE_DELAYED',
      'FOLLOWUP_GEO_AND_DPP_UPGRADE',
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

INSERT INTO gtm_send_queue_v2 (
  queue_id,
  domain,
  recipient_email,
  step_type,
  subject,
  text_body,
  scheduled_for,
  sent_at,
  provider_msg_id,
  status,
  created_at
)
SELECT
  queue_id,
  domain,
  recipient_email,
  step_type,
  subject,
  text_body,
  scheduled_for,
  sent_at,
  provider_msg_id,
  status,
  created_at
FROM gtm_send_queue;

DROP TABLE gtm_send_queue;

ALTER TABLE gtm_send_queue_v2 RENAME TO gtm_send_queue;

CREATE INDEX IF NOT EXISTS idx_gtm_send_queue_due
  ON gtm_send_queue(status, scheduled_for ASC);

CREATE INDEX IF NOT EXISTS idx_gtm_send_queue_provider_msg
  ON gtm_send_queue(provider_msg_id);

CREATE INDEX IF NOT EXISTS idx_gtm_send_queue_recipient
  ON gtm_send_queue(recipient_email, status);
