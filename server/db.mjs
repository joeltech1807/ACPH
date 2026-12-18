import { mkdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import bcrypt from 'bcryptjs';

const __dir = dirname(fileURLToPath(import.meta.url));
const rootDir = dirname(__dir);

/** Converts SQLite-style `?` placeholders into PostgreSQL `$1, $2, ...` placeholders. */
export function toPgSql(sql) {
  let idx = 0;
  return sql.replace(/\?/g, () => `$${++idx}`);
}

async function seedInitialAdmin(store) {
  await store.run('DELETE FROM sessions WHERE expires_at <= ?', new Date().toISOString());
  const row = await store.get("SELECT COUNT(*) AS cnt FROM users WHERE role = 'admin'");
  const adminCount = Number(row?.cnt ?? 0);
  if (adminCount > 0) return;

  const isProd = process.env.NODE_ENV === 'production';
  const initUser = process.env.INITIAL_ADMIN_USERNAME?.trim() || 'PH1';
  const initPass = process.env.INITIAL_ADMIN_PASSWORD || (isProd ? '' : 'PH1');
  if (!initPass) {
    console.warn('[ACPH] No admin exists and INITIAL_ADMIN_PASSWORD is unset in production. Set INITIAL_ADMIN_PASSWORD to provision the initial Admin.');
    return;
  }
  const now = new Date().toISOString();
  const hash = bcrypt.hashSync(initPass, 10);
  try {
    await store.run(
      `INSERT INTO users (id, username, password_hash, role, display_name, email, phone, active, must_change_password, created_at, updated_at)
       VALUES (?, ?, ?, 'admin', 'ACPH Admin', '', '', 1, 1, ?, ?)`,
      `usr_${randomUUID()}`,
      initUser,
      hash,
      now,
      now,
    );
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
    await seedInitialAdmin(store);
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
    signatureImage: row.role === 'patient' ? null : (row.signature_image ?? null),
    active: Boolean(Number(row.active)),
    mustChangePassword: row.role === 'patient' ? false : Boolean(Number(row.must_change_password)),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
