import { randomUUID } from 'node:crypto';
import { publicUser } from './db.mjs';
import {
  INVITE_TTL_MS,
  MAX_INVITE_ATTEMPTS,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  checkRateLimit,
  clientIp,
  generateInviteCode,
  generateSessionToken,
  hashPassword,
  mergePatientEditableFields,
  normalizeInviteCode,
  normalizeName,
  parseCookies,
  sessionCookieHeader,
  sha256,
  verifyPassword,
} from './auth.mjs';

const MAX_JSON_BYTES = 16 * 1024 * 1024; // 16 MB (allows base64 signatures / PDF attachments)
const ALLOWED_MIME = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/webp',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
]);

export function sendJson(res, status, body, extraHeaders = {}) {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    ...extraHeaders,
  });
  res.end(JSON.stringify(body));
}

async function readJson(req, limit = MAX_JSON_BYTES) {
  if (req.body !== undefined) {
    if (typeof req.body === 'string') return req.body ? JSON.parse(req.body) : {};
    if (Buffer.isBuffer(req.body)) return req.body.length ? JSON.parse(req.body.toString('utf8')) : {};
    if (req.body && typeof req.body === 'object') return req.body;
  }
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > limit) throw new Error('BODY_TOO_LARGE');
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8');
  return raw ? JSON.parse(raw) : {};
}

export function createApiHandler(db) {
  const getSessionUser = (req) => {
    const cookies = parseCookies(req);
    const token = cookies[SESSION_COOKIE];
    if (!token) return null;
    const tokenHash = sha256(token);
    const now = new Date().toISOString();
    const row = db.prepare(`
      SELECT u.* FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1
    `).get(tokenHash, now);
    return row ?? null;
  };

  const createSession = (userId, req) => {
    const token = generateSessionToken();
    const now = new Date().toISOString();
    const expires = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)')
      .run(sha256(token), userId, expires, now);
    return sessionCookieHeader(token, req, Math.floor(SESSION_TTL_MS / 1000));
  };

  const logAudit = (recordId, actor, action, details = '') => {
    db.prepare(`
      INSERT INTO audit_logs (record_id, actor_id, actor_role, action, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `).run(recordId ?? null, actor?.id ?? null, actor?.role ?? 'system', action, String(details).slice(0, 500), new Date().toISOString());
  };

  const serializeRecord = (row, viewer) => {
    const data = JSON.parse(row.data_json);
    const owner = db.prepare('SELECT id, display_name, role, email, phone FROM users WHERE id = ?').get(row.owner_id);
    if (owner && data.patientSection) {
      data.patientSection.nameOfHealer = owner.display_name;
    }
    const isOwner = viewer && row.owner_id === viewer.id;
    let patientAccount = null;
    if (isOwner && row.patient_user_id) {
      const pu = db.prepare('SELECT id, username, display_name, active, updated_at FROM users WHERE id = ?').get(row.patient_user_id);
      if (pu) patientAccount = { id: pu.id, username: pu.username, displayName: pu.display_name, active: Boolean(pu.active), updatedAt: pu.updated_at };
    }
    return {
      record: data,
      meta: {
        id: row.id,
        ownerType: row.owner_type,
        ownerId: row.owner_id,
        ownerDisplayName: owner?.display_name ?? '',
        patientUserId: row.patient_user_id ?? null,
        hasPatientAccount: Boolean(row.patient_user_id),
        status: row.status,
        version: row.version,
        updatedBy: row.updated_by ?? null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        patientAccount,
      },
    };
  };

  const canReadRecord = (row, user) => {
    if (!row || !user) return false;
    if (user.role === 'admin' || user.role === 'healer') {
      return row.owner_id === user.id && row.owner_type === user.role;
    }
    if (user.role === 'patient') {
      return row.patient_user_id === user.id;
    }
    return false;
  };

  const canOwnRecord = (row, user) => {
    if (!row || !user) return false;
    return (user.role === 'admin' || user.role === 'healer') && row.owner_id === user.id && row.owner_type === user.role;
  };

  const requireAuth = (req, res, { allowMustChangePassword = false } = {}) => {
    const user = getSessionUser(req);
    if (!user) {
      sendJson(res, 401, { error: 'Authentication required.' });
      return null;
    }
    if (!allowMustChangePassword && user.must_change_password) {
      sendJson(res, 403, { code: 'PASSWORD_CHANGE_REQUIRED', error: 'You must change your temporary password before continuing.' });
      return null;
    }
    return user;
  };

  return async function handleApi(req, res, url) {
    const method = req.method ?? 'GET';
    const path = url.pathname;
    const ip = clientIp(req);

    try {
      // ── Health ────────────────────────────────────────────────────────────
      if (path === '/api/health' && method === 'GET') {
        return sendJson(res, 200, { ready: true, mode: 'local-browser-ai', externalAiDisabled: true, multiUser: true });
      }

      // ── Auth ──────────────────────────────────────────────────────────────
      if (path === '/api/auth/me' && method === 'GET') {
        const user = getSessionUser(req);
        return sendJson(res, 200, { user: publicUser(user) });
      }

      if (path === '/api/auth/login' && method === 'POST') {
        if (!checkRateLimit(`login:${ip}`, 25, 10 * 60 * 1000)) {
          return sendJson(res, 429, { error: 'Too many login attempts. Please wait a few minutes and try again.' });
        }
        const body = await readJson(req, 16 * 1024);
        const username = String(body.username ?? '').trim();
        const password = String(body.password ?? '');
        const portalRole = String(body.portalRole ?? '').trim().toLowerCase();
        if (!username || !password) return sendJson(res, 400, { error: 'Username and password are required.' });
        const user = db.prepare('SELECT * FROM users WHERE username = ?').get(username);
        if (!user) {
          const totalUsers = db.prepare('SELECT COUNT(*) AS cnt FROM users').get().cnt;
          if (totalUsers === 0) {
            return sendJson(res, 503, {
              error: 'No Admin account is provisioned yet. Set INITIAL_ADMIN_USERNAME and INITIAL_ADMIN_PASSWORD in your Vercel/server environment variables and redeploy.',
            });
          }
          return sendJson(res, 401, { error: 'Invalid username or password.' });
        }
        if (!verifyPassword(password, user.password_hash)) {
          return sendJson(res, 401, { error: 'Invalid username or password.' });
        }
        if (!user.active) {
          return sendJson(res, 403, { error: 'This account has been deactivated. Contact your administrator or assigned healer.' });
        }
        if (portalRole && ['admin', 'healer', 'patient'].includes(portalRole) && user.role !== portalRole) {
          return sendJson(res, 403, { error: `Please sign in through the ${user.role.charAt(0).toUpperCase() + user.role.slice(1)} Login portal.` });
        }
        const cookie = createSession(user.id, req);
        logAudit(null, user, 'auth.login', `portal=${portalRole || user.role}`);
        return sendJson(res, 200, { user: publicUser(user) }, { 'set-cookie': cookie });
      }

      if (path === '/api/auth/logout' && method === 'POST') {
        const cookies = parseCookies(req);
        const token = cookies[SESSION_COOKIE];
        if (token) db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(sha256(token));
        return sendJson(res, 200, { ok: true }, { 'set-cookie': sessionCookieHeader('', req, 0) });
      }

      if (path === '/api/auth/change-password' && method === 'POST') {
        const user = requireAuth(req, res, { allowMustChangePassword: true });
        if (!user) return;
        const body = await readJson(req, 16 * 1024);
        const currentPassword = String(body.currentPassword ?? '');
        const newPassword = String(body.newPassword ?? '');
        if (!verifyPassword(currentPassword, user.password_hash)) {
          return sendJson(res, 400, { error: 'Current password is incorrect.' });
        }
        if (newPassword.length < 6) {
          return sendJson(res, 400, { error: 'New password must be at least 6 characters long.' });
        }
        if (newPassword === 'PH1' || newPassword === currentPassword) {
          return sendJson(res, 400, { error: 'Please choose a new password different from the temporary/current password.' });
        }
        const now = new Date().toISOString();
        db.prepare('UPDATE users SET password_hash = ?, must_change_password = 0, updated_at = ? WHERE id = ?')
          .run(hashPassword(newPassword), now, user.id);
        const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
        logAudit(null, user, 'auth.change_password');
        return sendJson(res, 200, { user: publicUser(updated) });
      }

      if (path === '/api/auth/profile' && method === 'PATCH') {
        const user = requireAuth(req, res);
        if (!user) return;
        const body = await readJson(req, 16 * 1024);
        const displayName = String(body.displayName ?? user.display_name).trim();
        const email = String(body.email ?? user.email).trim();
        const phone = String(body.phone ?? user.phone).trim();
        if (!displayName || displayName.length > 120) return sendJson(res, 400, { error: 'Display name is required (max 120 chars).' });
        const now = new Date().toISOString();
        db.prepare('UPDATE users SET display_name = ?, email = ?, phone = ?, updated_at = ? WHERE id = ?')
          .run(displayName, email, phone, now, user.id);
        const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(user.id);
        return sendJson(res, 200, { user: publicUser(updated) });
      }

      // ── Admin: Healer Management (NEVER exposes healer patient records) ──
      if (path === '/api/admin/healers' && method === 'GET') {
        const user = requireAuth(req, res);
        if (!user) return;
        if (user.role !== 'admin') return sendJson(res, 403, { error: 'Admin access required.' });
        const healers = db.prepare(`
          SELECT u.*,
            (SELECT COUNT(*) FROM patient_records pr WHERE pr.owner_type = 'healer' AND pr.owner_id = u.id) AS patient_count
          FROM users u
          WHERE u.role = 'healer'
          ORDER BY u.created_at DESC
        `).all();
        return sendJson(res, 200, {
          healers: healers.map((h) => ({ ...publicUser(h), patientCount: h.patient_count })),
        });
      }

      if (path === '/api/admin/healers' && method === 'POST') {
        const user = requireAuth(req, res);
        if (!user) return;
        if (user.role !== 'admin') return sendJson(res, 403, { error: 'Admin access required.' });
        const body = await readJson(req, 16 * 1024);
        const username = String(body.username ?? '').trim();
        const password = String(body.password ?? '');
        const displayName = String(body.displayName ?? '').trim();
        const email = String(body.email ?? '').trim();
        const phone = String(body.phone ?? '').trim();
        const mustChange = body.mustChangePassword !== false;
        if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) {
          return sendJson(res, 400, { error: 'Username must be 3–40 characters (letters, numbers, ., _, -).' });
        }
        if (password.length < 6) return sendJson(res, 400, { error: 'Password must be at least 6 characters.' });
        if (!displayName) return sendJson(res, 400, { error: 'Healer full name is required.' });
        if (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) {
          return sendJson(res, 409, { error: 'That username is already taken.' });
        }
        const now = new Date().toISOString();
        const id = `usr_${randomUUID()}`;
        db.prepare(`
          INSERT INTO users (id, username, password_hash, role, display_name, email, phone, active, must_change_password, created_by, created_at, updated_at)
          VALUES (?, ?, ?, 'healer', ?, ?, ?, 1, ?, ?, ?, ?)
        `).run(id, username, hashPassword(password), displayName, email, phone, mustChange ? 1 : 0, user.id, now, now);
        const created = db.prepare('SELECT * FROM users WHERE id = ?').get(id);
        logAudit(null, user, 'admin.create_healer', `healer=${username}`);
        return sendJson(res, 201, { healer: { ...publicUser(created), patientCount: 0 } });
      }

      const healerMatch = path.match(/^\/api\/admin\/healers\/([^/]+)$/);
      if (healerMatch && method === 'PATCH') {
        const user = requireAuth(req, res);
        if (!user) return;
        if (user.role !== 'admin') return sendJson(res, 403, { error: 'Admin access required.' });
        const healerId = decodeURIComponent(healerMatch[1]);
        const target = db.prepare("SELECT * FROM users WHERE id = ? AND role = 'healer'").get(healerId);
        if (!target) return sendJson(res, 404, { error: 'Healer not found.' });
        const body = await readJson(req, 16 * 1024);
        const displayName = body.displayName !== undefined ? String(body.displayName).trim() : target.display_name;
        const email = body.email !== undefined ? String(body.email).trim() : target.email;
        const phone = body.phone !== undefined ? String(body.phone).trim() : target.phone;
        const active = body.active !== undefined ? (body.active ? 1 : 0) : target.active;
        const newPassword = body.password !== undefined ? String(body.password) : '';
        if (!displayName) return sendJson(res, 400, { error: 'Display name cannot be empty.' });
        if (newPassword && newPassword.length < 6) return sendJson(res, 400, { error: 'Password must be at least 6 characters.' });
        const now = new Date().toISOString();
        if (newPassword) {
          db.prepare('UPDATE users SET display_name = ?, email = ?, phone = ?, active = ?, password_hash = ?, must_change_password = 1, updated_at = ? WHERE id = ?')
            .run(displayName, email, phone, active, hashPassword(newPassword), now, healerId);
          db.prepare('DELETE FROM sessions WHERE user_id = ?').run(healerId);
        } else {
          db.prepare('UPDATE users SET display_name = ?, email = ?, phone = ?, active = ?, updated_at = ? WHERE id = ?')
            .run(displayName, email, phone, active, now, healerId);
          if (!active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(healerId);
        }
        const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(healerId);
        const cnt = db.prepare("SELECT COUNT(*) AS cnt FROM patient_records WHERE owner_type = 'healer' AND owner_id = ?").get(healerId).cnt;
        logAudit(null, user, 'admin.update_healer', `healer=${updated.username},active=${active},pwReset=${Boolean(newPassword)}`);
        return sendJson(res, 200, { healer: { ...publicUser(updated), patientCount: cnt } });
      }

      // ── Invitations: Public Verify & Activate ─────────────────────────────
      if (path === '/api/invitations/verify' && method === 'POST') {
        if (!checkRateLimit(`inv:${ip}`, 20, 10 * 60 * 1000)) {
          return sendJson(res, 429, { error: 'Too many attempts. Please wait and try again.' });
        }
        const body = await readJson(req, 16 * 1024);
        const code = normalizeInviteCode(body.code);
        const patientName = normalizeName(body.patientName);
        if (!code || !patientName) return sendJson(res, 400, { error: 'Please enter both your full name and invitation code.' });
        const inv = db.prepare('SELECT * FROM invitations WHERE code_hash = ?').get(sha256(code));
        if (!inv) return sendJson(res, 404, { error: 'Invalid invitation code or patient name.' });
        if (inv.used_at) return sendJson(res, 410, { error: 'This invitation code has already been used.' });
        if (inv.expires_at <= new Date().toISOString()) return sendJson(res, 410, { error: 'This invitation code has expired. Please ask your healer for a new one.' });
        if (inv.failed_attempts >= MAX_INVITE_ATTEMPTS) return sendJson(res, 429, { error: 'This invitation has been locked after too many failed attempts. Please ask your healer for a new one.' });
        if (inv.expected_name_norm !== patientName) {
          db.prepare('UPDATE invitations SET failed_attempts = failed_attempts + 1 WHERE id = ?').run(inv.id);
          return sendJson(res, 400, { error: 'Invalid invitation code or patient name.' });
        }
        const rec = db.prepare('SELECT id, owner_id, patient_user_id FROM patient_records WHERE id = ?').get(inv.record_id);
        if (!rec) return sendJson(res, 404, { error: 'Associated patient record no longer exists.' });
        if (rec.patient_user_id) return sendJson(res, 409, { error: 'This patient record is already linked to a patient account.' });
        const owner = db.prepare('SELECT display_name FROM users WHERE id = ?').get(rec.owner_id);
        return sendJson(res, 200, { valid: true, healerName: owner?.display_name ?? 'Your Healer' });
      }

      if (path === '/api/invitations/activate' && method === 'POST') {
        if (!checkRateLimit(`inv:${ip}`, 20, 10 * 60 * 1000)) {
          return sendJson(res, 429, { error: 'Too many attempts. Please wait and try again.' });
        }
        const body = await readJson(req, 16 * 1024);
        const code = normalizeInviteCode(body.code);
        const rawName = String(body.patientName ?? '').trim();
        const patientName = normalizeName(rawName);
        const username = String(body.username ?? '').trim();
        const password = String(body.password ?? '');
        if (!code || !patientName) return sendJson(res, 400, { error: 'Full name and invitation code are required.' });
        if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) {
          return sendJson(res, 400, { error: 'Username must be 3–40 characters (letters, numbers, ., _, -).' });
        }
        if (password.length < 6) return sendJson(res, 400, { error: 'Password must be at least 6 characters.' });
        if (normalizeName(password) === patientName) {
          return sendJson(res, 400, { error: 'Please do not use your name as your password.' });
        }
        const inv = db.prepare('SELECT * FROM invitations WHERE code_hash = ?').get(sha256(code));
        if (!inv) return sendJson(res, 404, { error: 'Invalid invitation code or patient name.' });
        if (inv.used_at) return sendJson(res, 410, { error: 'This invitation code has already been used.' });
        if (inv.expires_at <= new Date().toISOString()) return sendJson(res, 410, { error: 'This invitation code has expired.' });
        if (inv.failed_attempts >= MAX_INVITE_ATTEMPTS) return sendJson(res, 429, { error: 'This invitation is locked after too many failed attempts.' });
        if (inv.expected_name_norm !== patientName) {
          db.prepare('UPDATE invitations SET failed_attempts = failed_attempts + 1 WHERE id = ?').run(inv.id);
          return sendJson(res, 400, { error: 'Invalid invitation code or patient name.' });
        }
        const rec = db.prepare('SELECT * FROM patient_records WHERE id = ?').get(inv.record_id);
        if (!rec) return sendJson(res, 404, { error: 'Associated patient record no longer exists.' });
        if (rec.patient_user_id) return sendJson(res, 409, { error: 'This patient record is already linked to a patient account.' });
        if (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) {
          return sendJson(res, 409, { error: 'That username is already taken. Please choose another.' });
        }
        const now = new Date().toISOString();
        const userId = `usr_${randomUUID()}`;
        db.exec('BEGIN');
        try {
          db.prepare(`
            INSERT INTO users (id, username, password_hash, role, display_name, email, phone, active, must_change_password, created_by, created_at, updated_at)
            VALUES (?, ?, ?, 'patient', ?, '', '', 1, 0, ?, ?, ?)
          `).run(userId, username, hashPassword(password), rawName, inv.owner_id, now, now);
          db.prepare('UPDATE patient_records SET patient_user_id = ?, updated_at = ? WHERE id = ? AND patient_user_id IS NULL')
            .run(userId, now, rec.id);
          db.prepare('UPDATE invitations SET used_at = ?, used_by = ? WHERE id = ?').run(now, userId, inv.id);
          db.exec('COMMIT');
        } catch (err) {
          db.exec('ROLLBACK');
          throw err;
        }
        const created = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
        logAudit(rec.id, created, 'invitation.activated', `username=${username}`);
        const cookie = createSession(userId, req);
        return sendJson(res, 201, { user: publicUser(created), recordId: rec.id }, { 'set-cookie': cookie });
      }

      // ── Patient Records (Strict Ownership & Role Isolation) ───────────────
      if (path === '/api/records' && method === 'GET') {
        const user = requireAuth(req, res);
        if (!user) return;
        let rows;
        if (user.role === 'admin' || user.role === 'healer') {
          // CRITICAL: Admin ONLY sees Admin-owned patients; Healer ONLY sees their own patients!
          rows = db.prepare(`
            SELECT * FROM patient_records
            WHERE owner_type = ? AND owner_id = ?
            ORDER BY updated_at DESC
          `).all(user.role, user.id);
        } else {
          rows = db.prepare('SELECT * FROM patient_records WHERE patient_user_id = ? ORDER BY updated_at DESC').all(user.id);
        }
        return sendJson(res, 200, { items: rows.map((r) => serializeRecord(r, user)) });
      }

      if (path === '/api/records' && method === 'POST') {
        const user = requireAuth(req, res);
        if (!user) return;
        if (user.role !== 'admin' && user.role !== 'healer') {
          return sendJson(res, 403, { error: 'Only Admin or Healer accounts can create patient records.' });
        }
        const body = await readJson(req);
        const record = body.record;
        if (!record || typeof record !== 'object' || !record.id) {
          return sendJson(res, 400, { error: 'Valid record payload is required.' });
        }
        const now = new Date().toISOString();
        const status = record.status === 'completed' ? 'completed' : 'draft';
        const data = structuredClone(record);
        data.status = status;
        data.createdAt = now;
        data.updatedAt = now;
        if (data.patientSection) data.patientSection.nameOfHealer = user.display_name;
        db.prepare(`
          INSERT INTO patient_records (id, owner_type, owner_id, patient_user_id, status, data_json, version, updated_by, created_at, updated_at)
          VALUES (?, ?, ?, NULL, ?, ?, 1, ?, ?, ?)
        `).run(data.id, user.role, user.id, status, JSON.stringify(data), user.id, now, now);
        logAudit(data.id, user, 'record.created');
        const created = db.prepare('SELECT * FROM patient_records WHERE id = ?').get(data.id);
        return sendJson(res, 201, serializeRecord(created, user));
      }

      const recMatch = path.match(/^\/api\/records\/([^/]+)$/);
      if (recMatch) {
        const recordId = decodeURIComponent(recMatch[1]);
        const user = requireAuth(req, res);
        if (!user) return;
        const row = db.prepare('SELECT * FROM patient_records WHERE id = ?').get(recordId);
        if (!row || !canReadRecord(row, user)) {
          return sendJson(res, 404, { error: 'Record not found or access denied.' });
        }

        if (method === 'GET') {
          const payload = serializeRecord(row, user);
          if (canOwnRecord(row, user)) {
            payload.auditLogs = db.prepare(`
              SELECT a.id, a.actor_role, a.action, a.details, a.created_at, u.display_name AS actor_name
              FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
              WHERE a.record_id = ? ORDER BY a.id DESC LIMIT 20
            `).all(recordId);
          }
          return sendJson(res, 200, payload);
        }

        if (method === 'PUT') {
          const body = await readJson(req);
          const incoming = body.record;
          const expectedVersion = typeof body.expectedVersion === 'number' ? body.expectedVersion : null;
          if (!incoming || typeof incoming !== 'object') {
            return sendJson(res, 400, { error: 'Valid record payload is required.' });
          }
          const existing = JSON.parse(row.data_json);
          const now = new Date().toISOString();
          let nextData;
          let nextStatus = row.status;

          if (user.role === 'patient') {
            // Even if expectedVersion is slightly behind due to a concurrent healer edit,
            // merge ONLY patient-editable fields so healer clinical notes are never overwritten!
            nextData = mergePatientEditableFields(existing, incoming);
            nextData.id = row.id;
            nextData.status = row.status;
            nextData.updatedAt = now;
            // Keep assigned healer's display name authoritative
            const owner = db.prepare('SELECT display_name FROM users WHERE id = ?').get(row.owner_id);
            if (owner && nextData.patientSection) nextData.patientSection.nameOfHealer = owner.display_name;
          } else {
            if (!canOwnRecord(row, user)) return sendJson(res, 403, { error: 'Access denied.' });
            if (expectedVersion !== null && expectedVersion !== row.version) {
              // If the last edit was by the patient, merge non-conflicting healer changes? Return 409 with latest so UI can safely notify/reload.
              return sendJson(res, 409, {
                code: 'VERSION_CONFLICT',
                error: 'This record was updated by another user. Latest version has been returned.',
                latest: serializeRecord(row, user),
              });
            }
            nextData = structuredClone(incoming);
            nextData.id = row.id;
            nextStatus = incoming.status === 'completed' ? 'completed' : 'draft';
            nextData.status = nextStatus;
            nextData.createdAt = row.created_at;
            nextData.updatedAt = now;
            if (nextData.patientSection && !nextData.patientSection.nameOfHealer) {
              nextData.patientSection.nameOfHealer = user.display_name;
            }
          }

          const nextVersion = row.version + 1;
          db.prepare(`
            UPDATE patient_records
            SET status = ?, data_json = ?, version = ?, updated_by = ?, updated_at = ?
            WHERE id = ?
          `).run(nextStatus, JSON.stringify(nextData), nextVersion, user.id, now, row.id);
          logAudit(row.id, user, user.role === 'patient' ? 'record.patient_updated' : 'record.updated', `v${nextVersion}`);
          const updated = db.prepare('SELECT * FROM patient_records WHERE id = ?').get(row.id);
          return sendJson(res, 200, serializeRecord(updated, user));
        }

        if (method === 'DELETE') {
          if (!canOwnRecord(row, user)) return sendJson(res, 403, { error: 'Only the record owner can delete this record.' });
          if (row.patient_user_id) {
            db.prepare('DELETE FROM sessions WHERE user_id = ?').run(row.patient_user_id);
            db.prepare('UPDATE users SET active = 0 WHERE id = ?').run(row.patient_user_id);
          }
          db.prepare('DELETE FROM patient_records WHERE id = ?').run(row.id);
          logAudit(null, user, 'record.deleted', `recordId=${row.id}`);
          return sendJson(res, 200, { ok: true });
        }
      }

      // ── Record Owner: Invitations ─────────────────────────────────────────
      const invRecMatch = path.match(/^\/api\/records\/([^/]+)\/invitations$/);
      if (invRecMatch) {
        const recordId = decodeURIComponent(invRecMatch[1]);
        const user = requireAuth(req, res);
        if (!user) return;
        const row = db.prepare('SELECT * FROM patient_records WHERE id = ?').get(recordId);
        if (!row || !canOwnRecord(row, user)) return sendJson(res, 403, { error: 'Only the record owner can manage invitations.' });

        if (method === 'GET') {
          const list = db.prepare(`
            SELECT id, expires_at, used_at, failed_attempts, created_at
            FROM invitations WHERE record_id = ? ORDER BY created_at DESC LIMIT 10
          `).all(recordId);
          return sendJson(res, 200, { invitations: list });
        }

        if (method === 'POST') {
          if (row.patient_user_id) {
            return sendJson(res, 409, { error: 'This patient already has an active portal account. Use Patient Credentials below to manage or reset it.' });
          }
          const data = JSON.parse(row.data_json);
          const patientName = String(data.patientSection?.patientName ?? '').trim();
          if (!patientName) {
            return sendJson(res, 400, { error: 'Enter and save the patient’s full name before generating an invitation.' });
          }
          const code = generateInviteCode();
          const now = new Date().toISOString();
          const expires = new Date(Date.now() + INVITE_TTL_MS).toISOString();
          // Expire any previous unused invitations for this record
          db.prepare('UPDATE invitations SET expires_at = ? WHERE record_id = ? AND used_at IS NULL').run(now, recordId);
          const id = `inv_${randomUUID()}`;
          db.prepare(`
            INSERT INTO invitations (id, record_id, owner_id, code_hash, expected_name_norm, expires_at, failed_attempts, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 0, ?)
          `).run(id, recordId, user.id, sha256(normalizeInviteCode(code)), normalizeName(patientName), expires, now);
          logAudit(recordId, user, 'invitation.created');
          return sendJson(res, 201, {
            invitation: { id, code, patientName, expiresAt: expires },
          });
        }
      }

      // ── Record Owner: Patient Account Credentials (STRICT OWNER ONLY) ─────
      const acctMatch = path.match(/^\/api\/records\/([^/]+)\/patient-account$/);
      if (acctMatch && method === 'POST') {
        const recordId = decodeURIComponent(acctMatch[1]);
        const user = requireAuth(req, res);
        if (!user) return;
        const row = db.prepare('SELECT * FROM patient_records WHERE id = ?').get(recordId);
        // CRITICAL: Admin CANNOT modify a Healer's patient credentials!
        if (!row || !canOwnRecord(row, user)) {
          return sendJson(res, 403, { error: 'Only the responsible owner can manage this patient’s login credentials.' });
        }
        const body = await readJson(req, 16 * 1024);
        const now = new Date().toISOString();
        if (row.patient_user_id) {
          const pu = db.prepare('SELECT * FROM users WHERE id = ?').get(row.patient_user_id);
          if (!pu) return sendJson(res, 404, { error: 'Linked patient account not found.' });
          const newUsername = body.username !== undefined ? String(body.username).trim() : pu.username;
          const newPassword = body.password !== undefined ? String(body.password) : '';
          const active = body.active !== undefined ? (body.active ? 1 : 0) : pu.active;
          if (!/^[A-Za-z0-9._-]{3,40}$/.test(newUsername)) {
            return sendJson(res, 400, { error: 'Username must be 3–40 characters.' });
          }
          const dup = db.prepare('SELECT id FROM users WHERE username = ? AND id != ?').get(newUsername, pu.id);
          if (dup) return sendJson(res, 409, { error: 'That username is already taken.' });
          if (newPassword && newPassword.length < 6) return sendJson(res, 400, { error: 'Password must be at least 6 characters.' });
          if (newPassword) {
            db.prepare('UPDATE users SET username = ?, password_hash = ?, active = ?, must_change_password = 1, updated_at = ? WHERE id = ?')
              .run(newUsername, hashPassword(newPassword), active, now, pu.id);
            db.prepare('DELETE FROM sessions WHERE user_id = ?').run(pu.id);
          } else {
            db.prepare('UPDATE users SET username = ?, active = ?, updated_at = ? WHERE id = ?')
              .run(newUsername, active, now, pu.id);
            if (!active) db.prepare('DELETE FROM sessions WHERE user_id = ?').run(pu.id);
          }
          const updated = db.prepare('SELECT * FROM users WHERE id = ?').get(pu.id);
          logAudit(recordId, user, 'patient_account.updated', `active=${active},pwReset=${Boolean(newPassword)}`);
          return sendJson(res, 200, { patientAccount: publicUser(updated) });
        } else {
          // Only healers create direct patient accounts; Admin-owned patients use invitation flow (or owner-managed activation)
          const username = String(body.username ?? '').trim();
          const password = String(body.password ?? '');
          if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) {
            return sendJson(res, 400, { error: 'Username must be 3–40 characters.' });
          }
          if (password.length < 6) return sendJson(res, 400, { error: 'Password must be at least 6 characters.' });
          if (db.prepare('SELECT id FROM users WHERE username = ?').get(username)) {
            return sendJson(res, 409, { error: 'That username is already taken.' });
          }
          const data = JSON.parse(row.data_json);
          const displayName = String(data.patientSection?.patientName ?? username).trim() || username;
          const puId = `usr_${randomUUID()}`;
          db.prepare(`
            INSERT INTO users (id, username, password_hash, role, display_name, email, phone, active, must_change_password, created_by, created_at, updated_at)
            VALUES (?, ?, ?, 'patient', ?, '', '', 1, 1, ?, ?, ?)
          `).run(puId, username, hashPassword(password), displayName, user.id, now, now);
          db.prepare('UPDATE patient_records SET patient_user_id = ?, updated_at = ? WHERE id = ?').run(puId, now, recordId);
          const created = db.prepare('SELECT * FROM users WHERE id = ?').get(puId);
          logAudit(recordId, user, 'patient_account.created', `username=${username}`);
          return sendJson(res, 201, { patientAccount: publicUser(created) });
        }
      }

      // ── Attachments ───────────────────────────────────────────────────────
      const attListMatch = path.match(/^\/api\/records\/([^/]+)\/attachments$/);
      if (attListMatch && method === 'POST') {
        const recordId = decodeURIComponent(attListMatch[1]);
        const user = requireAuth(req, res);
        if (!user) return;
        const row = db.prepare('SELECT * FROM patient_records WHERE id = ?').get(recordId);
        if (!row || !canReadRecord(row, user)) return sendJson(res, 404, { error: 'Record not found.' });
        const body = await readJson(req, MAX_JSON_BYTES);
        const category = body.category === 'protocol' ? 'protocol' : 'medical_report';
        if (user.role === 'patient' && category !== 'medical_report') {
          return sendJson(res, 403, { error: 'Patients can only upload medical report attachments.' });
        }
        const mimeType = String(body.mimeType ?? 'application/octet-stream');
        if (!ALLOWED_MIME.has(mimeType)) return sendJson(res, 400, { error: 'Unsupported file type.' });
        const dataBase64 = String(body.dataBase64 ?? '');
        const size = Number(body.size ?? 0);
        if (!dataBase64 || size > 10 * 1024 * 1024) return sendJson(res, 400, { error: 'File must be under 10 MB.' });
        const id = String(body.id || `att_${randomUUID()}`);
        const name = String(body.name || 'attachment').slice(0, 200);
        const now = new Date().toISOString();
        db.prepare(`
          INSERT OR REPLACE INTO attachments (id, record_id, category, name, mime_type, size, data_base64, uploaded_by, uploaded_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(id, recordId, category, name, mimeType, size, dataBase64, user.id, now);
        return sendJson(res, 201, { id, recordId, category, name, mimeType, size, uploadedAt: now });
      }

      const attItemMatch = path.match(/^\/api\/records\/([^/]+)\/attachments\/([^/]+)$/);
      if (attItemMatch) {
        const recordId = decodeURIComponent(attItemMatch[1]);
        const attId = decodeURIComponent(attItemMatch[2]);
        const user = requireAuth(req, res);
        if (!user) return;
        const row = db.prepare('SELECT * FROM patient_records WHERE id = ?').get(recordId);
        if (!row || !canReadRecord(row, user)) return sendJson(res, 404, { error: 'Record not found.' });
        const att = db.prepare('SELECT * FROM attachments WHERE id = ? AND record_id = ?').get(attId, recordId);
        if (!att) return sendJson(res, 404, { error: 'Attachment not found.' });
        if (method === 'GET') {
          return sendJson(res, 200, {
            id: att.id, recordId: att.record_id, category: att.category,
            name: att.name, mimeType: att.mime_type, size: att.size,
            dataBase64: att.data_base64, uploadedAt: att.uploaded_at,
          });
        }
        if (method === 'DELETE') {
          if (user.role === 'patient' && att.category !== 'medical_report') {
            return sendJson(res, 403, { error: 'Patients cannot delete protocol attachments.' });
          }
          db.prepare('DELETE FROM attachments WHERE id = ?').run(attId);
          return sendJson(res, 200, { ok: true });
        }
      }

      return sendJson(res, 404, { error: 'API endpoint not found.' });
    } catch (err) {
      if (err?.message === 'BODY_TOO_LARGE') return sendJson(res, 413, { error: 'Request payload is too large.' });
      if (err instanceof SyntaxError) return sendJson(res, 400, { error: 'Invalid JSON body.' });
      console.error('[ACPH API error]', method, path, err?.message ?? err);
      return sendJson(res, 500, { error: 'Internal server error.' });
    }
  };
}
