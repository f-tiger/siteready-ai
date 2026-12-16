-- Cloudflare D1 (SQLite) migration: idempotent Telegram delivery ledger
-- Guarantees exactly-once delivery per (bjt_date, slot) across Cloudflare Edge watchdog
-- and GitHub Actions primary/backup schedules while tracking errors for automatic catch-up.

CREATE TABLE IF NOT EXISTS gtm_telegram_deliveries (
  delivery_key TEXT PRIMARY KEY NOT NULL,
  bjt_date TEXT NOT NULL,
  slot TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'CLAIMING' CHECK (status IN ('CLAIMING', 'SENT', 'FAILED')),
  source TEXT NOT NULL,
  message_id TEXT,
  http_status INTEGER,
  error_detail TEXT,
  attempts INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
  sent_at TEXT
);

CREATE INDEX IF NOT EXISTS idx_gtm_tg_deliveries_date_slot
  ON gtm_telegram_deliveries(bjt_date, slot, status);
