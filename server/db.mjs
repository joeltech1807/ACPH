import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';
import { getAllowedAdminGoogleEmail } from './googleAuth.mjs';
import { normalizePhoneE164 } from './otpService.mjs';

const __dir = dirname(fileURLToPath(import.meta.url));
const rootDir = dirname(__dir);

/** Converts SQLite-style `?` placeholders into PostgreSQL `$1, $2, ...` placeholders. */
export function toPgSql(sql) {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

async function ensureAdminGoogleIdentity(store) {
  const adminEmail = getAllowedAdminGoogleEmail();
  const admin = await store.get("SELECT * FROM users WHERE role = 'admin' ORDER BY created_at ASC LIMIT 1");
  if (!admin) return;
  const now = new Date().toISOString();
  const currentNorm = String(admin.google_email_norm ?? '').trim().toLowerCase();
  if (!currentNorm) {
    await store.run(
      'UPDATE users SET google_email_norm = ?, email = CASE WHEN email = \'\' THEN ? ELSE email END, updated_at = ? WHERE id = ?',
      adminEmail,
      adminEmail,
      now,
      admin.id,
    );
  }
  const targetEmail = currentNorm || adminEmail;
  const existingIdentity = await store.get('SELECT * FROM google_identities WHERE user_id = ?', admin.id);
  if (!existingIdentity) {
    await store.run(
      `INSERT INTO google_identities (email_norm, google_sub, user_id, role, record_id, linked_at, updated_at)
       VALUES (?, ?, ?, 'admin', NULL, ?, ?)
       ON CONFLICT(email_norm) DO NOTHING`,
      targetEmail,
      admin.google_sub ?? null,
      admin.id,
      admin.google_linked_at ?? null,
      now,
    );
  }
  await store.run(
    `UPDATE users SET email_verified = 1, phone_verified = 1, account_status = 'ACTIVE' WHERE role = 'admin' AND (account_status != 'ACTIVE' OR email_verified = 0 OR phone_verified = 0)`,
  );
}

async function migrateExistingVerificationState(store) {
  await store.run(`UPDATE users SET account_status = 'DISABLED' WHERE active = 0 AND account_status != 'DISABLED'`);
  const unmigratedPhones = await store.all(
    `SELECT id, phone, country_code FROM users WHERE role IN ('healer', 'patient') AND (phone_e164 IS NULL OR phone_e164 = '') AND phone != ''`,
  );
  for (const row of unmigratedPhones) {
    try {
      const { e164, countryCode } = normalizePhoneE164(row.phone, row.country_code || '+91');
      const dup = await store.get('SELECT id FROM users WHERE phone_e164 = ? AND id != ?', e164, row.id);
      if (!dup) {
        await store.run('UPDATE users SET phone_e164 = ?, country_code = ? WHERE id = ?', e164, countryCode, row.id);
      }
    } catch {
      // Preserve legacy malformed phone string in `phone` without crashing startup
    }
  }
}

async function seedInitialAdmin(store) {
  await store.run('DELETE FROM sessions WHERE expires_at <= ?', new Date().toISOString());
  const row = await store.get("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'");
  const adminCount = Number(row?.cnt ?? 0);
  if (adminCount > 0) {
    await ensureAdminGoogleIdentity(store);
    return;
  }

  const isProd = process.env.NODE_ENV === 'production';
  const initUser = process.env.INITIAL_ADMIN_USERNAME?.trim() || 'PH1';
  const initPass = process.env.INITIAL_ADMIN_PASSWORD || (isProd ? '' : 'PH1');
  if (!initPass) {
    console.warn('[ACPH] No admin exists and INITIAL_ADMIN_PASSWORD is unset in production. Set INITIAL_ADMIN_PASSWORD to provision the initial Admin.');
    return;
  }
  const adminEmail = getAllowedAdminGoogleEmail();
  const now = new Date().toISOString();
  const hash = bcrypt.hashSync(initPass, 10);
  const adminId = `usr_${randomUUID()}`;
  try {
    await store.run(
      `INSERT INTO users (id, username, password_hash, role, display_name, email, phone, country_code, email_verified, phone_verified, account_status, google_email_norm, active, must_change_password, created_at, updated_at)
       VALUES (?, ?, ?, 'admin', 'ACPH Admin', ?, '', '+91', 1, 1, 'ACTIVE', ?, 1, 1, ?, ?)`,
      adminId,
      initUser,
      hash,
      adminEmail,
      adminEmail,
      now,
      now,
    );
    await ensureAdminGoogleIdentity(store);
    if (!isProd && initUser === 'PH1') {
      console.log('[ACPH] Seeded temporary initial Admin account (username: PH1, password change required on first login).');
    } else {
      console.log(`[ACPH] Provisioned initial Admin account (${initUser}); password change required on first login.`);
    }
  } catch (err) {
    // Ignore duplicate race if two serverless cold starts seed concurrently
    if (!/unique|duplicate/i.test(String(err?.message ?? ''))) throw err;
  }
}

function wrapPgRunner(runner) {
  return {
    isPostgres: true,
    async get(sql, ...params) {
      const res = await runner.query(toPgSql(sql), params);
      return res.rows[0] ?? undefined;
    },
    async all(sql, ...params) {
      const res = await runner.query(toPgSql(sql), params);
      return res.rows;
    },
    async run(sql, ...params) {
      await runner.query(toPgSql(sql), params);
    },
    async exec(sql) {
      await runner.query(sql);
    },
  };
}

/**
 * Opens the shared ACPH store:
 * - PostgreSQL (`pg`) when DATABASE_URL or POSTGRES_URL is set (persistent across Vercel serverless containers).
 * - Built-in SQLite (`node:sqlite`) otherwise (local dev & persistent Node hosts).
 */
export async function openStore(dbPath = process.env.ACPH_DB_PATH || join(rootDir, 'data', 'acph.sqlite')) {
  const pgUrl = process.env.DATABASE_URL?.trim() || process.env.POSTGRES_URL?.trim();
  if (pgUrl) {
    const { Pool } = await import('pg');
    const isLocal = /localhost|127\.0\.0\.1/i.test(pgUrl);
    const pool = new Pool({
      connectionString: pgUrl,
      max: 5,
      ...(isLocal ? {} : { ssl: { rejectUnauthorized: false } }),
    });
    const base = wrapPgRunner(pool);
    const store = {
      ...base,
      async transaction(fn) {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const result = await fn(wrapPgRunner(client));
          await client.query('COMMIT');
          return result;
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      },
      async close() {
        await pool.end();
      },
    };
    const schema = readFileSync(join(__dir, 'schema.pg.sql'), 'utf8');
    await store.exec(schema);
    await store.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS password_enc TEXT;');
    await store.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS signature_image TEXT;');
    await store.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub TEXT;');
    await store.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS google_email_norm TEXT;');
    await store.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS google_linked_at TEXT;');
    await store.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS last_login_at TEXT;');
    await store.exec('ALTER TABLE users ADD COLUMN IF NOT EXISTS session_version INTEGER NOT NULL DEFAULT 1;');
    await store.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users (google_sub) WHERE google_sub IS NOT NULL;');
    await store.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_email_norm ON users (google_email_norm) WHERE google_email_norm IS NOT NULL AND google_email_norm != '';");
    await store.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone_e164 ON users (phone_e164) WHERE phone_e164 IS NOT NULL AND phone_e164 != '';");
    await seedInitialAdmin(store);
    await migrateExistingVerificationState(store);
    console.log('[ACPH] Connected to PostgreSQL database.');
    return store;
  }

  const { DatabaseSync } = await import('node:sqlite');
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  const schema = readFileSync(join(__dir, 'schema.sql'), 'utf8');
  db.exec(schema);
  const cols = db.prepare('PRAGMA table_info(users)').all();
  if (!cols.some((c) => c.name === 'password_enc')) {
    db.exec('ALTER TABLE users ADD COLUMN password_enc TEXT;');
  }
  if (!cols.some((c) => c.name === 'signature_image')) {
    db.exec('ALTER TABLE users ADD COLUMN signature_image TEXT;');
  }
  if (!cols.some((c) => c.name === 'google_sub')) {
    db.exec('ALTER TABLE users ADD COLUMN google_sub TEXT;');
  }
  if (!cols.some((c) => c.name === 'google_email_norm')) {
    db.exec('ALTER TABLE users ADD COLUMN google_email_norm TEXT;');
  }
  if (!cols.some((c) => c.name === 'google_linked_at')) {
    db.exec('ALTER TABLE users ADD COLUMN google_linked_at TEXT;');
  }
  if (!cols.some((c) => c.name === 'last_login_at')) {
    db.exec('ALTER TABLE users ADD COLUMN last_login_at TEXT;');
  }
  if (!cols.some((c) => c.name === 'session_version')) {
    db.exec('ALTER TABLE users ADD COLUMN session_version INTEGER NOT NULL DEFAULT 1;');
  }
  if (!cols.some((c) => c.name === 'country_code')) {
    db.exec("ALTER TABLE users ADD COLUMN country_code TEXT NOT NULL DEFAULT '+91';");
  }
  if (!cols.some((c) => c.name === 'phone_e164')) {
    db.exec('ALTER TABLE users ADD COLUMN phone_e164 TEXT;');
  }
  if (!cols.some((c) => c.name === 'email_verified')) {
    db.exec('ALTER TABLE users ADD COLUMN email_verified INTEGER NOT NULL DEFAULT 0;');
  }
  if (!cols.some((c) => c.name === 'email_verified_at')) {
    db.exec('ALTER TABLE users ADD COLUMN email_verified_at TEXT;');
  }
  if (!cols.some((c) => c.name === 'phone_verified')) {
    db.exec('ALTER TABLE users ADD COLUMN phone_verified INTEGER NOT NULL DEFAULT 0;');
  }
  if (!cols.some((c) => c.name === 'phone_verified_at')) {
    db.exec('ALTER TABLE users ADD COLUMN phone_verified_at TEXT;');
  }
  if (!cols.some((c) => c.name === 'account_status')) {
    db.exec("ALTER TABLE users ADD COLUMN account_status TEXT NOT NULL DEFAULT 'PENDING_VERIFICATION';");
  }
  const otpCols = db.prepare('PRAGMA table_info(otp_challenges)').all();
  if (!otpCols.some((c) => c.name === 'manual_payload_enc')) {
    db.exec('ALTER TABLE otp_challenges ADD COLUMN manual_payload_enc TEXT;');
  }
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_sub ON users(google_sub) WHERE google_sub IS NOT NULL;');
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_google_email_norm ON users(google_email_norm) WHERE google_email_norm IS NOT NULL AND google_email_norm != '';");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_phone_e164 ON users(phone_e164) WHERE phone_e164 IS NOT NULL AND phone_e164 != '';");

  const store = {
    isPostgres: false,
    async get(sql, ...params) {
      return db.prepare(sql).get(...params);
    },
    async all(sql, ...params) {
      return db.prepare(sql).all(...params);
    },
    async run(sql, ...params) {
      db.prepare(sql).run(...params);
    },
    async exec(sql) {
      db.exec(sql);
    },
    async transaction(fn) {
      db.exec('BEGIN');
      try {
        const result = await fn(store);
        db.exec('COMMIT');
        return result;
      } catch (err) {
        db.exec('ROLLBACK');
        throw err;
      }
    },
    async close() {
      db.close();
    },
  };
  await seedInitialAdmin(store);
  await migrateExistingVerificationState(store);
  return store;
}

export function publicUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    username: row.username,
    role: row.role,
    displayName: row.display_name,
    email: row.email ?? '',
    phone: row.phone ?? '',
    countryCode: row.country_code ?? '+91',
    phoneE164: row.phone_e164 ?? '',
    emailVerified: Boolean(Number(row.email_verified)),
    emailVerifiedAt: row.email_verified_at ?? null,
    phoneVerified: Boolean(Number(row.phone_verified)),
    phoneVerifiedAt: row.phone_verified_at ?? null,
    accountStatus: row.account_status ?? (Number(row.active) ? 'PENDING_VERIFICATION' : 'DISABLED'),
    googleEmail: row.google_email_norm ?? '',
    googleLinked: Boolean(row.google_sub),
    googleLinkedAt: row.google_linked_at ?? null,
    lastLoginAt: row.last_login_at ?? null,
    signatureImage: row.role === 'patient' ? null : (row.signature_image ?? null),
    active: Boolean(Number(row.active)),
    mustChangePassword: row.role === 'patient' ? false : Boolean(Number(row.must_change_password)),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
