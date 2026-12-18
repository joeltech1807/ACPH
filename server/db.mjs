import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';

const __dir = dirname(fileURLToPath(import.meta.url));
const rootDir = dirname(__dir);

/**
 * Creates a SQLite-backed store (Postgres-ready adapter interface).
 * To migrate to PostgreSQL/Supabase, implement the same exported functions against `pg`.
 */
export function openStore(dbPath = process.env.ACPH_DB_PATH || join(rootDir, 'data', 'acph.sqlite')) {
  if (dbPath !== ':memory:') {
    mkdirSync(dirname(dbPath), { recursive: true });
  }
  const db = new DatabaseSync(dbPath);
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec('PRAGMA foreign_keys = ON;');
  const schema = readFileSync(join(__dir, 'schema.sql'), 'utf8');
  db.exec(schema);

  // Clean up expired sessions on startup
  db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(new Date().toISOString());

  // Seed initial temporary Admin account only when no Admin exists yet
  const adminCount = db.prepare("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'").get().cnt;
  if (adminCount === 0) {
    const isProd = process.env.NODE_ENV === 'production';
    const initUser = process.env.INITIAL_ADMIN_USERNAME?.trim() || 'PH1';
    const initPass = process.env.INITIAL_ADMIN_PASSWORD || (isProd ? '' : 'PH1');
    if (!initPass) {
      console.warn('[ACPH] No admin exists and INITIAL_ADMIN_PASSWORD is unset in production. Set INITIAL_ADMIN_PASSWORD to provision the initial Admin.');
    } else {
      const now = new Date().toISOString();
      const hash = bcrypt.hashSync(initPass, 10);
      db.prepare(`
        INSERT INTO users (id, username, password_hash, role, display_name, email, phone, active, must_change_password, created_at, updated_at)
        VALUES (?, ?, ?, 'admin', 'ACPH Admin', '', '', 1, 1, ?, ?)
      `).run(`usr_${randomUUID()}`, initUser, hash, now, now);
      if (!isProd && initUser === 'PH1') {
        console.log('[ACPH] Seeded temporary initial Admin account (username: PH1, password change required on first login).');
      } else {
        console.log(`[ACPH] Provisioned initial Admin account (${initUser}); password change required on first login.`);
      }
    }
  }

  return db;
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
    active: Boolean(row.active),
    mustChangePassword: Boolean(row.must_change_password),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
