export const SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS offers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  target_niche TEXT NOT NULL DEFAULT '',
  default_schedule_profile TEXT NOT NULL DEFAULT 'artisan_terrain',
  subject_template TEXT NOT NULL,
  body_template TEXT NOT NULL,
  followup_1_template TEXT NOT NULL,
  followup_2_template TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS prospects (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  company_name TEXT NOT NULL,
  contact_name TEXT,
  contact_role TEXT,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  email_mx_valid INTEGER NOT NULL DEFAULT 0,
  phone TEXT,
  website TEXT,
  niche TEXT,
  schedule_profile TEXT NOT NULL DEFAULT 'artisan_terrain',
  address_full TEXT,
  city TEXT,
  postal_code TEXT,
  latitude REAL,
  longitude REAL,
  geocode_precision TEXT NOT NULL DEFAULT 'unknown',
  siret TEXT,
  status TEXT NOT NULL DEFAULT 'draft',
  offer_id INTEGER REFERENCES offers(id) ON DELETE SET NULL,
  gmail_thread_id TEXT,
  last_contacted_at TEXT,
  next_followup_due_at TEXT,
  replied_at TEXT,
  notes TEXT,
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prospect_id INTEGER NOT NULL REFERENCES prospects(id) ON DELETE CASCADE,
  direction TEXT NOT NULL CHECK(direction IN ('outbound', 'inbound')),
  sequence_step TEXT NOT NULL CHECK(sequence_step IN ('initial', 'followup_1', 'followup_2', 'manual_reply')),
  state TEXT NOT NULL CHECK(state IN ('draft', 'queued', 'sending', 'sent', 'received', 'cancelled_due_to_reply', 'cancelled_manual', 'failed')),
  subject TEXT NOT NULL,
  body_text TEXT NOT NULL,
  custom_hook_used TEXT,
  scheduled_for TEXT,
  sent_or_received_at TEXT,
  gmail_message_id TEXT UNIQUE,
  gmail_thread_id TEXT,
  rfc_message_id_header TEXT,
  error_log TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS geocoding_cache (
  query_hash TEXT PRIMARY KEY,
  raw_query TEXT NOT NULL,
  latitude REAL,
  longitude REAL,
  normalized_address TEXT,
  city TEXT,
  postal_code TEXT,
  precision TEXT NOT NULL DEFAULT 'unknown',
  cached_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS daily_quotas_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  prospect_id INTEGER REFERENCES prospects(id) ON DELETE SET NULL,
  message_id INTEGER REFERENCES messages(id) ON DELETE SET NULL,
  kind TEXT NOT NULL CHECK(kind IN ('new', 'followup')),
  is_dry_run INTEGER NOT NULL DEFAULT 0,
  sent_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_prospects_status ON prospects(status);
CREATE INDEX IF NOT EXISTS idx_prospects_thread ON prospects(gmail_thread_id);
CREATE INDEX IF NOT EXISTS idx_messages_prospect ON messages(prospect_id);
CREATE INDEX IF NOT EXISTS idx_messages_state_sched ON messages(state, scheduled_for);
CREATE INDEX IF NOT EXISTS idx_messages_thread ON messages(gmail_thread_id);
CREATE INDEX IF NOT EXISTS idx_quotas_sent_at ON daily_quotas_log(sent_at, kind);
`;
