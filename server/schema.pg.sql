-- ACPH Multi-User Platform Schema (PostgreSQL / Neon / Supabase)

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  password_enc TEXT,
  role TEXT NOT NULL CHECK (role IN ('admin', 'healer', 'patient')),
  display_name TEXT NOT NULL,
  email TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  country_code TEXT NOT NULL DEFAULT '+91',
  phone_e164 TEXT,
  email_verified INTEGER NOT NULL DEFAULT 0,
  email_verified_at TEXT,
  phone_verified INTEGER NOT NULL DEFAULT 0,
  phone_verified_at TEXT,
  account_status TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION' CHECK (account_status IN ('PENDING_VERIFICATION', 'ACTIVE', 'DISABLED')),
  google_sub TEXT,
  google_email_norm TEXT,
  google_linked_at TEXT,
  last_login_at TEXT,
  session_version INTEGER NOT NULL DEFAULT 1,
  signature_image TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  must_change_password INTEGER NOT NULL DEFAULT 0,
  created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

ALTER TABLE users ADD COLUMN IF NOT EXISTS country_code TEXT NOT NULL DEFAULT '+91';
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_e164 TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS email_verified_at TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_verified INTEGER NOT NULL DEFAULT 0;
ALTER TABLE users ADD COLUMN IF NOT EXISTS phone_verified_at TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS account_status TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION';
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_email_norm TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS google_linked_at TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TEXT;
ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 1;

CREATE UNIQUE INDEX IF NOT EXISTS idx_users_username_lower ON users (LOWER(username));
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users (google_sub) WHERE google_sub IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_email_norm ON users (google_email_norm) WHERE google_email_norm IS NOT NULL AND google_email_norm != '';
CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone_e164 ON users (phone_e164) WHERE phone_e164 IS NOT NULL AND phone_e164 != '';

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
  id BIGSERIAL PRIMARY KEY,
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

CREATE TABLE IF NOT EXISTS google_identities (
  email_norm TEXT PRIMARY KEY,
  google_sub TEXT UNIQUE,
  user_id TEXT NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('admin', 'healer', 'patient')),
  record_id TEXT REFERENCES patient_records(id) ON DELETE CASCADE,
  linked_at TEXT,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS otp_challenges (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('healer_email', 'healer_phone', 'patient_phone', 'patient_login')),
  channel TEXT NOT NULL CHECK (channel IN ('email', 'sms', 'whatsapp')),
  target_norm TEXT NOT NULL,
  code_hash TEXT NOT NULL,
  manual_payload_enc TEXT,
  expires_at TEXT NOT NULL,
  attempts INTEGER NOT NULL DEFAULT 0,
  max_attempts INTEGER NOT NULL DEFAULT 5,
  consumed_at TEXT,
  invalidated_at TEXT,
  locked_until TEXT,
  created_at TEXT NOT NULL
);

ALTER TABLE otp_challenges ADD COLUMN IF NOT EXISTS manual_payload_enc TEXT;
ALTER TABLE otp_challenges DROP CONSTRAINT IF EXISTS otp_challenges_purpose_check;
ALTER TABLE otp_challenges ADD CONSTRAINT otp_challenges_purpose_check CHECK (purpose IN ('healer_email', 'healer_phone', 'patient_phone', 'patient_login'));

CREATE INDEX IF NOT EXISTS idx_otp_challenges_user_purpose ON otp_challenges(user_id, purpose, created_at);

CREATE TABLE IF NOT EXISTS patient_revisions (
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES patient_records(id) ON DELETE CASCADE,
  patient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  owner_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL,
  base_version INTEGER NOT NULL,
  proposed_json TEXT NOT NULL,
  changes_json TEXT NOT NULL,
  submission_status TEXT NOT NULL DEFAULT 'pending_review'
    CHECK (submission_status IN ('pending_review', 'partially_accepted', 'accepted', 'rejected', 'clarification_requested', 'superseded')),
  review_status TEXT NOT NULL DEFAULT 'unread'
    CHECK (review_status IN ('unread', 'under_review', 'partially_accepted', 'accepted', 'rejected', 'clarification_requested', 'superseded')),
  clarification_note TEXT NOT NULL DEFAULT '',
  reviewed_by TEXT REFERENCES users(id) ON DELETE SET NULL,
  reviewed_at TEXT,
  imported_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_patient_revisions_record ON patient_revisions(record_id, revision_number);

CREATE TABLE IF NOT EXISTS patient_import_history (
  id TEXT PRIMARY KEY,
  record_id TEXT NOT NULL REFERENCES patient_records(id) ON DELETE CASCADE,
  revision_id TEXT NOT NULL REFERENCES patient_revisions(id) ON DELETE CASCADE,
  revision_number INTEGER NOT NULL,
  decision TEXT NOT NULL CHECK (decision IN ('accepted', 'partially_accepted', 'rejected', 'clarification_requested')),
  accepted_fields_json TEXT NOT NULL,
  rejected_fields_json TEXT NOT NULL,
  previous_values_json TEXT NOT NULL,
  accepted_values_json TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  actor_id TEXT REFERENCES users(id) ON DELETE SET NULL,
  actor_name TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_patient_import_history_record ON patient_import_history(record_id, created_at);

CREATE TABLE IF NOT EXISTS scanning_assistant_history (
  record_id TEXT NOT NULL REFERENCES patient_records(id) ON DELETE CASCADE,
  sheet_id TEXT NOT NULL,
  history_json TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'idle',
  updated_at TEXT NOT NULL,
  PRIMARY KEY (record_id, sheet_id)
);
