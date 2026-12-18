-- ACPH Multi-User Platform Schema (SQLite default; portable to PostgreSQL/Supabase)
-- For PostgreSQL migration: replace INTEGER PRIMARY KEY AUTOINCREMENT with BIGSERIAL PRIMARY KEY,
-- and add RLS policies mirroring owner_id / patient_user_id checks in server/routes.mjs.

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  password_enc TEXT,
  role TEXT NOT NULL CHECK (role IN ('admin', 'healer', 'patient')),
  display_name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  signature_image TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  expires_at TEXT NOT NULL,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS patient_records (
  id TEXT PRIMARY KEY,
  owner_type TEXT NOT NULL CHECK (owner_type IN ('admin', 'healer')),
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  patient_user_id TEXT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'completed')),
  data_json TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  updated_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_patient_records_owner ON patient_records(owner_type, owner_id);
CREATE INDEX IF NOT EXISTS idx_patient_records_patient ON patient_records(patient_user_id);

CREATE TABLE IF NOT EXISTS attachments (
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES patient_records(id) ON DELETE CASCADE,
  category TEXT NOT NULL CHECK (category IN ('medical_report', 'protocol')),
  name TEXT NOT NULL,
  mime_type TEXT NOT NULL,
  size INTEGER NOT NULL,
  data_base64 TEXT NOT NULL,
  uploaded_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  uploaded_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_attachments_record ON attachments(record_id);

CREATE TABLE IF NOT EXISTS invitations (
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES patient_records(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hash TEXT NOT NULL UNIQUE,
  expected_name_norm TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  used_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  failed_attempts INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_invitations_record ON invitations(record_id);

CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  record_id TEXT REFERENCES patient_records(id) ON DELETE CASCADE,
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_role TEXT NOT NULL,
  action TEXT NOT NULL,
  details TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_record ON audit_logs(record_id);

CREATE TABLE IF NOT EXISTS feedback_assistant_history (
  record_id TEXT NOT NULL REFERENCES patient_records(id) ON DELETE CASCADE,
  sheet_id TEXT NOT NULL,
  history_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'idle',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (record_id, sheet_id)
);

CREATE INDEX IF NOT EXISTS idx_feedback_assistant_history_record ON feedback_assistant_history(record_id);
