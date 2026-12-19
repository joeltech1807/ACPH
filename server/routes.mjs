import { randomBytes, randomUUID } from 'node:crypto';
import { publicUser } from './db.mjs';
import {
  GoogleAuthError,
  getAllowedAdminGoogleEmail,
  getGoogleClientId,
  isValidEmail,
  normalizeGoogleEmail,
  verifyGoogleIdToken,
} from './googleAuth.mjs';
import {
  OTP_LOCKOUT_MS,
  OTP_MAX_ATTEMPTS,
  OTP_RESEND_COOLDOWN_MS,
  OTP_TTL_MS,
  OtpError,
  deliverEmailOtp,
  deliverPhoneOtp,
  generateSixDigitOtp,
  getOtpProviderStatus,
  hashOtpCode,
  maskEmail,
  maskPhone,
  normalizePhoneE164,
  signVerificationToken,
  verifyOtpHash,
  verifyVerificationToken,
} from './otpService.mjs';
import {
  applyAcceptedFieldsToOfficial,
  computePatientFieldChanges,
  getApprovedLockedFieldKeys,
} from './patientRevisions.mjs';
import {
  INVITE_TTL_MS,
  MAX_INVITE_ATTEMPTS,
  SESSION_COOKIE,
  SESSION_TTL_MS,
  VALID_PORTAL_ROLES,
  checkRateLimit,
  clientIp,
  decryptCredential,
  encryptCredential,
  generateInviteCode,
  generateSessionToken,
  hashPassword,
  mergePatientEditableFields,
  normalizeInviteCode,
  normalizeName,
  parseCookies,
  portalCookieName,
  sessionCookieHeader,
  sessionCookieHeaders,
  sha256,
  syncSymptomNames,
  validateScanningCodes,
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

export function createApiHandler(db, options = {}) {
  const lookupSessionToken = async (token) => {
    if (!token) return null;
    const tokenHash = sha256(token);
    const now = new Date().toISOString();
    const row = await db.get(`
      SELECT u.* FROM sessions s
      JOIN users u ON u.id = s.user_id
      WHERE s.token_hash = ? AND s.expires_at > ? AND u.active = 1
    `, tokenHash, now);
    if (!row) return null;
    if (row.role === 'healer') {
      if (row.account_status !== 'ACTIVE' || !Number(row.email_verified) || !Number(row.phone_verified)) {
        return null;
      }
    } else if (row.role === 'patient') {
      if (row.account_status !== 'ACTIVE' || !Number(row.phone_verified)) {
        return null;
      }
    }
    return row;
  };

  const getSessionUser = async (req) => {
    const cookies = parseCookies(req);
    const portal = String(req.headers?.['x-acph-portal'] ?? '').trim().toLowerCase();
    if (VALID_PORTAL_ROLES.has(portal)) {
      const scoped = await lookupSessionToken(cookies[portalCookieName(portal)]);
      if (scoped && scoped.role === portal) return scoped;
      const legacy = await lookupSessionToken(cookies[SESSION_COOKIE]);
      if (legacy && legacy.role === portal) return legacy;
      return null;
    }
    return lookupSessionToken(cookies[SESSION_COOKIE]);
  };

  const createSession = async (userId, req, role) => {
    const token = generateSessionToken();
    const now = new Date().toISOString();
    const expires = new Date(Date.now() + SESSION_TTL_MS).toISOString();
    await db.run('INSERT INTO sessions (token_hash, user_id, expires_at, created_at) VALUES (?, ?, ?, ?)', sha256(token), userId, expires, now);
    return sessionCookieHeaders(token, req, Math.floor(SESSION_TTL_MS / 1000), role);
  };

  const logAudit = async (recordId, actor, action, details = '') => {
    await db.run(`
      INSERT INTO audit_logs (record_id, actor_id, actor_role, action, details, created_at)
      VALUES (?, ?, ?, ?, ?, ?)
    `, recordId ?? null, actor?.id ?? null, actor?.role ?? 'system', action, String(details).slice(0, 500), new Date().toISOString());
  };

  class HttpError extends Error {
    constructor(status, message, code = 'ERROR') {
      super(message);
      this.status = status;
      this.code = code;
    }
  }

  /**
   * Atomically synchronizes a user's authorized Google email in `google_identities` and `users`.
   * Enforces global uniqueness across Admin, Healers, and Patients.
   * When the authorized email changes, any previously linked `google_sub` and active sessions are invalidated.
   */
  const syncUserGoogleIdentity = async (tx, { userId, role, googleEmail, recordId = null, revokeIfChanged = true }) => {
    const emailNorm = normalizeGoogleEmail(googleEmail);
    const now = new Date().toISOString();
    const current = await tx.get('SELECT google_email_norm, google_sub, email FROM users WHERE id = ?', userId);
    if (!current) throw new HttpError(404, 'User not found.');
    const prevNorm = normalizeGoogleEmail(current.google_email_norm);

    if (!emailNorm) {
      if (role === 'admin') {
        throw new HttpError(400, 'Admin Google account email cannot be cleared.');
      }
      await tx.run('DELETE FROM google_identities WHERE user_id = ?', userId);
      await tx.run('UPDATE users SET google_email_norm = NULL, google_sub = NULL, google_linked_at = NULL, updated_at = ? WHERE id = ?', now, userId);
      if (prevNorm && revokeIfChanged) {
        await tx.run('DELETE FROM sessions WHERE user_id = ?', userId);
        await tx.run('UPDATE users SET session_version = session_version + 1 WHERE id = ?', userId);
      }
      return { changed: Boolean(prevNorm), emailNorm: '' };
    }

    if (!isValidEmail(emailNorm)) {
      throw new HttpError(400, 'Please enter a valid Google email address.');
    }

    if (role !== 'admin' && emailNorm === getAllowedAdminGoogleEmail()) {
      throw new HttpError(409, 'This Google email is reserved for Admin access and cannot be assigned to another role.', 'GOOGLE_EMAIL_RESERVED');
    }

    const existingIdentity = await tx.get('SELECT user_id, role FROM google_identities WHERE email_norm = ?', emailNorm);
    if (existingIdentity && existingIdentity.user_id !== userId) {
      throw new HttpError(409, 'This Google email is already authorised for another ACPH account.', 'GOOGLE_EMAIL_IN_USE');
    }

    const existingUser = await tx.get('SELECT id FROM users WHERE google_email_norm = ? AND id != ?', emailNorm, userId);
    if (existingUser) {
      throw new HttpError(409, 'This Google email is already authorised for another ACPH account.', 'GOOGLE_EMAIL_IN_USE');
    }

    if (prevNorm !== emailNorm) {
      await tx.run('DELETE FROM google_identities WHERE user_id = ?', userId);
      await tx.run(
        `INSERT INTO google_identities (email_norm, google_sub, user_id, role, record_id, linked_at, updated_at)
         VALUES (?, NULL, ?, ?, ?, NULL, ?)`,
        emailNorm,
        userId,
        role,
        recordId,
        now,
      );
      const nextDisplayEmail = !current.email || normalizeGoogleEmail(current.email) === prevNorm ? emailNorm : current.email;
      await tx.run(
        'UPDATE users SET google_email_norm = ?, google_sub = NULL, google_linked_at = NULL, email = ?, updated_at = ? WHERE id = ?',
        emailNorm,
        nextDisplayEmail,
        now,
        userId,
      );
      if (role === 'healer') {
        await tx.run(
          `UPDATE users SET email_verified = 0, email_verified_at = NULL, account_status = CASE WHEN active = 1 THEN 'PENDING_VERIFICATION' ELSE 'DISABLED' END WHERE id = ?`,
          userId,
        );
        await tx.run(
          `UPDATE otp_challenges SET invalidated_at = ? WHERE user_id = ? AND purpose = 'healer_email' AND consumed_at IS NULL AND invalidated_at IS NULL`,
          now,
          userId,
        );
      }
      if (revokeIfChanged) {
        await tx.run('DELETE FROM sessions WHERE user_id = ?', userId);
        await tx.run('UPDATE users SET session_version = session_version + 1 WHERE id = ?', userId);
      }
      return { changed: true, emailNorm };
    }

    // Ensure registry row exists even if user was migrated
    const ownReg = await tx.get('SELECT email_norm, record_id FROM google_identities WHERE user_id = ?', userId);
    if (!ownReg) {
      await tx.run(
        `INSERT INTO google_identities (email_norm, google_sub, user_id, role, record_id, linked_at, updated_at)
         VALUES (?, ?, ?, ?, ?, ?, ?)`,
        emailNorm,
        current.google_sub ?? null,
        userId,
        role,
        recordId,
        current.google_sub ? now : null,
        now,
      );
    } else if (recordId && ownReg.record_id !== recordId) {
      await tx.run('UPDATE google_identities SET record_id = ?, updated_at = ? WHERE user_id = ?', recordId, now, userId);
    }

    return { changed: false, emailNorm };
  };

  /**
   * Atomically normalizes and assigns a unique E.164 phone number to a user.
   * When the phone number changes, `phone_verified` is reset and active sessions are revoked.
   */
  const syncUserPhone = async (tx, { userId, role, phone, countryCode = '+91', revokeIfChanged = true }) => {
    const { e164, countryCode: cc } = normalizePhoneE164(phone, countryCode);
    const dup = await tx.get('SELECT id FROM users WHERE phone_e164 = ? AND id != ?', e164, userId);
    if (dup) {
      throw new HttpError(409, 'This phone number is already registered to another ACPH account.', 'PHONE_IN_USE');
    }
    const current = await tx.get('SELECT phone_e164, active FROM users WHERE id = ?', userId);
    if (!current) throw new HttpError(404, 'User not found.');
    const now = new Date().toISOString();
    const changed = (current.phone_e164 ?? '') !== e164;
    if (changed) {
      const nextStatus = Number(current.active) ? 'PENDING_VERIFICATION' : 'DISABLED';
      await tx.run(
        'UPDATE users SET phone = ?, country_code = ?, phone_e164 = ?, phone_verified = 0, phone_verified_at = NULL, account_status = ?, updated_at = ? WHERE id = ?',
        e164,
        cc,
        e164,
        nextStatus,
        now,
        userId,
      );
      const purpose = role === 'healer' ? 'healer_phone' : 'patient_phone';
      await tx.run(
        'UPDATE otp_challenges SET invalidated_at = ? WHERE user_id = ? AND purpose = ? AND consumed_at IS NULL AND invalidated_at IS NULL',
        now,
        userId,
        purpose,
      );
      if (revokeIfChanged) {
        await tx.run('DELETE FROM sessions WHERE user_id = ?', userId);
        await tx.run('UPDATE users SET session_version = session_version + 1 WHERE id = ?', userId);
      }
    }
    return { changed, e164, countryCode: cc };
  };

  const recomputeAccountStatus = async (tx, userId) => {
    const u = await tx.get('SELECT * FROM users WHERE id = ?', userId);
    if (!u) return 'DISABLED';
    let nextStatus = 'PENDING_VERIFICATION';
    if (!Number(u.active)) {
      nextStatus = 'DISABLED';
    } else if (u.role === 'admin') {
      nextStatus = 'ACTIVE';
    } else if (u.role === 'healer') {
      nextStatus = Number(u.email_verified) && Number(u.phone_verified) ? 'ACTIVE' : 'PENDING_VERIFICATION';
    } else if (u.role === 'patient') {
      const rec = await tx.get('SELECT id FROM patient_records WHERE patient_user_id = ? LIMIT 1', userId);
      nextStatus = Number(u.phone_verified) && Boolean(rec) ? 'ACTIVE' : 'PENDING_VERIFICATION';
    }
    if (u.account_status !== nextStatus) {
      await tx.run('UPDATE users SET account_status = ?, updated_at = ? WHERE id = ?', nextStatus, new Date().toISOString(), userId);
    }
    return nextStatus;
  };

  const buildVerificationPayload = (user) => ({
    role: user.role,
    displayName: user.display_name,
    emailMasked: user.email || user.google_email_norm ? maskEmail(user.google_email_norm || user.email) : '',
    phoneMasked: user.phone_e164 ? maskPhone(user.phone_e164) : (user.phone ? maskPhone(user.phone) : ''),
    emailVerified: Boolean(Number(user.email_verified)),
    phoneVerified: Boolean(Number(user.phone_verified)),
    accountStatus: user.account_status ?? (Number(user.active) ? 'PENDING_VERIFICATION' : 'DISABLED'),
    providers: getOtpProviderStatus(),
  });

  /**
   * Enforces role-specific activation & OTP verification gates before issuing any session cookie.
   * Returns null if allowed to log in, or `{ status, body }` if blocked.
   */
  const checkUserVerificationGate = async (user) => {
    if (user.role === 'admin') return null;

    if (user.role === 'healer') {
      if (!Number(user.active) || user.account_status === 'DISABLED') {
        return {
          status: 403,
          body: { error: 'Your account is currently inactive. Please contact your Admin.' },
        };
      }
      const ev = Boolean(Number(user.email_verified));
      const pv = Boolean(Number(user.phone_verified));
      if (!ev || !pv) {
        const message =
          !ev && !pv
            ? 'Your account is awaiting email and phone verification.'
            : !ev
              ? 'Your email address has not been verified. Please complete email verification before logging in.'
              : 'Your phone number has not been verified. Please complete phone verification before logging in.';
        return {
          status: 403,
          body: {
            error: message,
            code: 'VERIFICATION_REQUIRED',
            verificationToken: signVerificationToken(user.id, 'healer'),
            verification: buildVerificationPayload(user),
          },
        };
      }
      if (user.account_status !== 'ACTIVE') {
        await db.run("UPDATE users SET account_status = 'ACTIVE' WHERE id = ?", user.id);
      }
      return null;
    }

    if (user.role === 'patient') {
      if (!Number(user.active) || user.account_status === 'DISABLED') {
        return {
          status: 403,
          body: { error: 'Your patient account is currently inactive. Please contact your assigned healer.' },
        };
      }
      const rec = await db.get('SELECT id FROM patient_records WHERE patient_user_id = ? LIMIT 1', user.id);
      if (!rec) {
        return {
          status: 403,
          body: { error: 'Your patient account has not been activated. Please contact your assigned healer.' },
        };
      }
      if (!Number(user.phone_verified)) {
        return {
          status: 403,
          body: {
            error: 'Please verify your registered phone number before accessing your patient account.',
            code: 'VERIFICATION_REQUIRED',
            verificationToken: signVerificationToken(user.id, 'patient'),
            verification: buildVerificationPayload(user),
          },
        };
      }
      if (user.account_status !== 'ACTIVE') {
        await db.run("UPDATE users SET account_status = 'ACTIVE' WHERE id = ?", user.id);
      }
      return null;
    }

    return null;
  };

  const getLatestPatientRevision = async (txOrDb, recordId) => {
    return txOrDb.get(
      `SELECT * FROM patient_revisions
       WHERE record_id = ? AND submission_status != 'superseded'
       ORDER BY revision_number DESC LIMIT 1`,
      recordId,
    );
  };

  const serializeRecord = async (row, viewer, { includePatientPassword = false } = {}) => {
    const officialData = JSON.parse(row.data_json);
    // Keep JSON payload id strictly synced to the authoritative DB primary key
    officialData.id = row.id;
    const owner = await db.get('SELECT id, display_name, role, email, phone, signature_image FROM users WHERE id = ?', row.owner_id);
    if (owner && officialData.patientSection) {
      officialData.patientSection.nameOfHealer = owner.display_name;
    }

    const latestRev = await getLatestPatientRevision(db, row.id);
    const hasApprovedHistory = Boolean(
      await db.get(
        `SELECT 1 AS ok FROM patient_import_history WHERE record_id = ? AND decision IN ('accepted', 'partially_accepted') LIMIT 1`,
        row.id,
      ),
    );
    const parsedChanges = latestRev ? JSON.parse(latestRev.changes_json || '[]') : [];
    const pendingChanges = parsedChanges.filter((c) => c && c.status === 'pending');
    const isPendingActive = Boolean(
      latestRev &&
        (latestRev.submission_status === 'pending_review' ||
          latestRev.submission_status === 'partially_accepted' ||
          latestRev.submission_status === 'clarification_requested') &&
        pendingChanges.length > 0,
    );

    const canEditWithoutRequest = Boolean(
      latestRev &&
        (latestRev.submission_status === 'pending_review' || latestRev.submission_status === 'clarification_requested'),
    );
    const lockedFieldKeys = canEditWithoutRequest ? [] : getApprovedLockedFieldKeys(officialData, hasApprovedHistory);

    let data = officialData;
    if (viewer?.role === 'patient' && latestRev && (latestRev.submission_status === 'pending_review' || latestRev.submission_status === 'partially_accepted' || latestRev.submission_status === 'clarification_requested')) {
      try {
        const proposed = JSON.parse(latestRev.proposed_json || '{}');
        data = mergePatientEditableFields(officialData, proposed);
        data.id = row.id;
        if (owner && data.patientSection) data.patientSection.nameOfHealer = owner.display_name;
      } catch {
        data = officialData;
      }
    }

    const isOwner = Boolean(viewer && (viewer.role === 'admin' || viewer.role === 'healer') && row.owner_id === viewer.id && row.owner_type === viewer.role);
    let patientAccount = null;
    if (isOwner && row.patient_user_id) {
      const pu = await db.get('SELECT id, username, display_name, active, updated_at, password_enc, phone, country_code, phone_e164, phone_verified, phone_verified_at, account_status, google_email_norm, google_sub, google_linked_at, last_login_at FROM users WHERE id = ?', row.patient_user_id);
      if (pu) {
        patientAccount = {
          id: pu.id,
          username: pu.username,
          displayName: pu.display_name,
          active: Boolean(Number(pu.active)),
          updatedAt: pu.updated_at,
          phone: pu.phone ?? '',
          countryCode: pu.country_code ?? '+91',
          phoneE164: pu.phone_e164 ?? '',
          phoneVerified: Boolean(Number(pu.phone_verified)),
          phoneVerifiedAt: pu.phone_verified_at ?? null,
          accountStatus: pu.account_status ?? (Number(pu.active) ? 'PENDING_VERIFICATION' : 'DISABLED'),
          googleEmail: pu.google_email_norm ?? '',
          googleLinked: Boolean(pu.google_sub),
          googleLinkedAt: pu.google_linked_at ?? null,
          lastLoginAt: pu.last_login_at ?? null,
          ...(includePatientPassword ? { password: decryptCredential(pu.password_enc) } : {}),
        };
      }
    }
    return {
      record: data,
      meta: {
        id: row.id,
        ownerType: row.owner_type,
        ownerId: row.owner_id,
        ownerDisplayName: owner?.display_name ?? '',
        ...(isOwner ? { ownerSignatureImage: owner?.signature_image ?? null } : {}),
        patientUserId: row.patient_user_id ?? null,
        hasPatientAccount: Boolean(row.patient_user_id),
        status: row.status,
        version: row.version,
        updatedBy: row.updated_by ?? null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        patientAccount,
        patientRevisionSummary: {
          hasPendingUpdates: isPendingActive,
          pendingFieldCount: pendingChanges.length,
          unread: latestRev?.review_status === 'unread',
          hasApprovedHistory,
          lockedFieldKeys,
          latestRevision: latestRev
            ? {
                id: latestRev.id,
                revisionNumber: Number(latestRev.revision_number),
                submissionStatus: latestRev.submission_status,
                reviewStatus: latestRev.review_status,
                clarificationNote: latestRev.clarification_note ?? '',
                pendingFieldCount: pendingChanges.length,
                totalChangeCount: parsedChanges.length,
                createdAt: latestRev.created_at,
                updatedAt: latestRev.updated_at,
                reviewedAt: latestRev.reviewed_at ?? null,
                importedAt: latestRev.imported_at ?? null,
              }
            : null,
        },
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

  const requireAuth = async (req, res, { allowMustChangePassword = false } = {}) => {
    const user = await getSessionUser(req);
    if (!user) {
      sendJson(res, 401, { error: 'Authentication required. Please sign in again.' });
      return null;
    }
    const expectedUserId = String(req.headers?.['x-acph-user-id'] ?? '').trim();
    if (expectedUserId && user.id !== expectedUserId) {
      sendJson(res, 409, {
        code: 'SESSION_MISMATCH',
        error: 'Another account signed in on this browser tab. Please refresh or use an incognito/separate window.',
      });
      return null;
    }
    if (!allowMustChangePassword && user.role !== 'patient' && user.must_change_password) {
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
        return sendJson(res, 200, { ready: true, mode: 'local-browser-ai', externalAiDisabled: true, multiUser: true, storage: db.isPostgres ? 'postgres' : 'sqlite' });
      }

      // ── Auth ──────────────────────────────────────────────────────────────
      if (path === '/api/auth/me' && method === 'GET') {
        const user = await getSessionUser(req);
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
        const user = await db.get('SELECT * FROM users WHERE LOWER(username) = LOWER(?)', username);
        if (!user) {
          const totalUsers = Number((await db.get('SELECT COUNT(*) AS cnt FROM users'))?.cnt ?? 0);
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
        if (portalRole && ['admin', 'healer', 'patient'].includes(portalRole) && user.role !== portalRole) {
          return sendJson(res, 403, { error: `Please sign in through the ${user.role.charAt(0).toUpperCase() + user.role.slice(1)} Login portal.` });
        }
        const gate = await checkUserVerificationGate(user);
        if (gate) {
          return sendJson(res, gate.status, gate.body);
        }
        if (!user.active) {
          return sendJson(res, 403, { error: 'This account has been deactivated. Contact your administrator or assigned healer.' });
        }
        await db.run('UPDATE users SET last_login_at = ? WHERE id = ?', new Date().toISOString(), user.id);
        const freshUser = await db.get('SELECT * FROM users WHERE id = ?', user.id);
        const cookies = await createSession(user.id, req, user.role);
        await logAudit(null, user, 'auth.login', `portal=${portalRole || user.role}`);
        return sendJson(res, 200, { user: publicUser(freshUser ?? user) }, { 'set-cookie': cookies });
      }

      if (path === '/api/auth/google/config' && method === 'GET') {
        const clientId = getGoogleClientId();
        return sendJson(res, 200, {
          enabled: Boolean(clientId),
          clientId,
        });
      }

      if (path === '/api/auth/google' && method === 'POST') {
        if (!checkRateLimit(`google:${ip}`, 30, 10 * 60 * 1000)) {
          return sendJson(res, 429, { error: 'Too many Google sign-in attempts. Please wait a few minutes and try again.' });
        }
        const body = await readJson(req, 32 * 1024);
        const portalRole = String(body.portalRole ?? '').trim().toLowerCase();
        if (!VALID_PORTAL_ROLES.has(portalRole)) {
          return sendJson(res, 400, { error: 'Valid portal role (admin, healer, or patient) is required.' });
        }
        let verified;
        try {
          verified = await verifyGoogleIdToken(body.credential, { verifier: options.googleVerifier });
        } catch (err) {
          await logAudit(null, { id: null, role: portalRole }, 'auth.google_rejected', `reason=${err?.code || 'INVALID_TOKEN'}`);
          if (err instanceof GoogleAuthError) {
            return sendJson(res, err.status, { error: err.message, code: err.code });
          }
          return sendJson(res, 401, { error: 'Google verification failed.' });
        }

        const adminEmail = getAllowedAdminGoogleEmail();
        if (portalRole === 'admin' && verified.emailNorm !== adminEmail) {
          await logAudit(null, { id: null, role: 'admin' }, 'auth.google_rejected', `portal=admin,email=${verified.emailNorm}`);
          return sendJson(res, 403, { error: 'This Google account is not authorised for Admin access.' });
        }

        let identity = await db.get('SELECT * FROM google_identities WHERE google_sub = ?', verified.sub);
        if (!identity) {
          identity = await db.get('SELECT * FROM google_identities WHERE email_norm = ?', verified.emailNorm);
        }

        if (!identity) {
          await logAudit(null, { id: null, role: portalRole }, 'auth.google_rejected', `unauthorised=${verified.emailNorm}`);
          if (portalRole === 'patient') {
            return sendJson(res, 403, {
              error: 'This Google account is not authorised for this patient record. Please use your registered Google account or contact your healer.',
            });
          }
          return sendJson(res, 403, { error: 'This Google account has not been authorised by ACPH.' });
        }

        if (identity.role !== portalRole) {
          await logAudit(null, { id: identity.user_id, role: identity.role }, 'auth.google_role_mismatch', `requested=${portalRole},actual=${identity.role}`);
          if (portalRole === 'healer' && identity.role === 'patient') {
            return sendJson(res, 403, { error: 'This Google account is registered as a Patient account. Please use Patient Login.' });
          }
          if (portalRole === 'patient' && identity.role === 'healer') {
            return sendJson(res, 403, { error: 'This Google account is registered as a Healer account. Please use Healer Login.' });
          }
          if (identity.role === 'admin') {
            return sendJson(res, 403, { error: 'This Google account is registered as an Admin account. Please use Admin Login.' });
          }
          return sendJson(res, 403, { error: 'This Google account is not authorised for this portal.' });
        }

        const user = await db.get('SELECT * FROM users WHERE id = ?', identity.user_id);
        if (!user || user.role !== portalRole) {
          return sendJson(res, 403, { error: 'This Google account has not been authorised by ACPH.' });
        }

        if (portalRole === 'admin' && normalizeGoogleEmail(user.google_email_norm) !== adminEmail) {
          await logAudit(null, user, 'auth.google_rejected', `admin_mismatch=${verified.emailNorm}`);
          return sendJson(res, 403, { error: 'This Google account is not authorised for Admin access.' });
        }

        if (normalizeGoogleEmail(user.google_email_norm) !== verified.emailNorm) {
          await logAudit(null, user, 'auth.google_rejected', `email_mismatch=${verified.emailNorm}`);
          return sendJson(res, 403, { error: 'This Google account has not been authorised by ACPH.' });
        }

        if (user.google_sub && user.google_sub !== verified.sub) {
          await logAudit(null, user, 'auth.google_rejected', 'sub_mismatch');
          return sendJson(res, 403, { error: 'This Google account does not match the linked Google identity.' });
        }

        const gate = await checkUserVerificationGate(user);
        if (gate) {
          await logAudit(identity.record_id ?? null, user, 'auth.google_verification_pending', `portal=${portalRole}`);
          return sendJson(res, gate.status, gate.body);
        }

        const now = new Date().toISOString();
        await db.transaction(async (tx) => {
          if (!user.google_sub) {
            const subClash = await tx.get('SELECT id FROM users WHERE google_sub = ? AND id != ?', verified.sub, user.id);
            if (subClash) {
              throw new HttpError(409, 'This Google account is already linked to another ACPH user.', 'GOOGLE_SUB_IN_USE');
            }
            await tx.run(
              'UPDATE users SET google_sub = ?, google_linked_at = ?, last_login_at = ?, updated_at = ? WHERE id = ?',
              verified.sub,
              now,
              now,
              now,
              user.id,
            );
            await tx.run(
              'UPDATE google_identities SET google_sub = ?, linked_at = ?, updated_at = ? WHERE user_id = ?',
              verified.sub,
              now,
              now,
              user.id,
            );
          } else {
            await tx.run('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?', now, now, user.id);
          }
        });

        const freshUser = await db.get('SELECT * FROM users WHERE id = ?', user.id);
        const cookies = await createSession(user.id, req, user.role);
        await logAudit(identity.record_id ?? null, freshUser, 'auth.google_login', `portal=${portalRole}`);
        return sendJson(res, 200, { user: publicUser(freshUser) }, { 'set-cookie': cookies });
      }

      // ── Mandatory OTP Verification (Healer Email+Phone, Patient Phone) ────
      if (path === '/api/auth/otp/providers' && method === 'GET') {
        return sendJson(res, 200, { providers: getOtpProviderStatus() });
      }

      if (path === '/api/auth/otp/status' && method === 'POST') {
        const body = await readJson(req, 16 * 1024);
        const { userId, role } = verifyVerificationToken(body.verificationToken);
        const u = await db.get('SELECT * FROM users WHERE id = ? AND role = ?', userId, role);
        if (!u) return sendJson(res, 404, { error: 'Account not found.' });
        if (!Number(u.active) || u.account_status === 'DISABLED') {
          return sendJson(res, 403, { error: 'This account is currently inactive.' });
        }
        return sendJson(res, 200, { verification: buildVerificationPayload(u) });
      }

      if (path === '/api/auth/otp/send' && method === 'POST') {
        if (!checkRateLimit(`otp-send-ip:${ip}`, 30, 10 * 60 * 1000)) {
          return sendJson(res, 429, { error: 'Too many verification code requests from this network. Please wait and try again.' });
        }
        const body = await readJson(req, 16 * 1024);
        const { userId, role } = verifyVerificationToken(body.verificationToken);
        const targetType = String(body.targetType ?? '').trim().toLowerCase();
        const requestedChannel = String(body.channel ?? '').trim().toLowerCase();

        const u = await db.get('SELECT * FROM users WHERE id = ? AND role = ?', userId, role);
        if (!u) return sendJson(res, 404, { error: 'Account not found.' });
        if (!Number(u.active) || u.account_status === 'DISABLED') {
          return sendJson(res, 403, { error: 'This account is currently inactive.' });
        }
        if (role !== 'healer' && role !== 'patient') {
          return sendJson(res, 400, { error: 'OTP verification is only applicable to Healer and Patient accounts.' });
        }
        if (role === 'patient' && targetType !== 'phone') {
          return sendJson(res, 400, { error: 'Patients only require phone number verification.' });
        }
        if (targetType !== 'email' && targetType !== 'phone') {
          return sendJson(res, 400, { error: 'targetType must be "email" or "phone".' });
        }

        const purpose = targetType === 'email' ? 'healer_email' : role === 'healer' ? 'healer_phone' : 'patient_phone';
        let channel = 'email';
        let targetNorm = '';
        let targetMasked = '';

        if (targetType === 'email') {
          if (Number(u.email_verified)) {
            return sendJson(res, 400, { error: 'Email address is already verified.' });
          }
          targetNorm = normalizeGoogleEmail(u.google_email_norm || u.email);
          if (!isValidEmail(targetNorm)) {
            return sendJson(res, 400, { error: 'No valid registered email address is set on this healer account.' });
          }
          targetMasked = maskEmail(targetNorm);
        } else {
          if (Number(u.phone_verified)) {
            return sendJson(res, 400, { error: 'Phone number is already verified.' });
          }
          if (requestedChannel !== 'sms' && requestedChannel !== 'whatsapp') {
            return sendJson(res, 400, { error: 'Select a delivery channel: "sms" or "whatsapp".' });
          }
          channel = requestedChannel;
          const norm = normalizePhoneE164(u.phone_e164 || u.phone, u.country_code || '+91');
          targetNorm = norm.e164;
          targetMasked = norm.masked;
        }

        if (!checkRateLimit(`otp-send-target:${purpose}:${targetNorm}`, 8, 15 * 60 * 1000)) {
          return sendJson(res, 429, { error: 'Too many OTP requests for this destination. Please wait 15 minutes and try again.' });
        }

        const latest = await db.get(
          'SELECT id, created_at, locked_until FROM otp_challenges WHERE user_id = ? AND purpose = ? ORDER BY created_at DESC LIMIT 1',
          userId,
          purpose,
        );
        const nowMs = Date.now();
        if (latest?.locked_until && new Date(latest.locked_until).getTime() > nowMs) {
          return sendJson(res, 429, { error: 'Too many failed attempts. Verification is temporarily locked. Please try again later.' });
        }
        if (latest?.created_at && nowMs - new Date(latest.created_at).getTime() < OTP_RESEND_COOLDOWN_MS) {
          const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (nowMs - new Date(latest.created_at).getTime())) / 1000);
          return sendJson(res, 429, {
            error: `Please wait ${waitSec} seconds before requesting another verification code.`,
            retryAfterSeconds: waitSec,
          });
        }

        const challengeId = `otp_${randomUUID()}`;
        const code = generateSixDigitOtp();
        const codeHash = hashOtpCode(challengeId, code);
        const now = new Date(nowMs).toISOString();
        const expiresAt = new Date(nowMs + OTP_TTL_MS).toISOString();

        await db.transaction(async (tx) => {
          await tx.run(
            'UPDATE otp_challenges SET invalidated_at = ? WHERE user_id = ? AND purpose = ? AND consumed_at IS NULL AND invalidated_at IS NULL',
            now,
            userId,
            purpose,
          );
          await tx.run(
            `INSERT INTO otp_challenges (id, user_id, purpose, channel, target_norm, code_hash, expires_at, attempts, max_attempts, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
            challengeId,
            userId,
            purpose,
            channel,
            targetNorm,
            codeHash,
            expiresAt,
            OTP_MAX_ATTEMPTS,
            now,
          );
        });

        let deliveryMode = 'automated';
        try {
          if (targetType === 'email') {
            await deliverEmailOtp({ to: targetNorm, code, displayName: u.display_name, customSender: options.otpSender });
          } else {
            const pStatus = getOtpProviderStatus();
            const hasAutoPhone =
              typeof options.otpSender === 'function' ||
              pStatus.testMode ||
              (channel === 'sms' ? pStatus.smsConfigured : pStatus.whatsappConfigured);
            if (hasAutoPhone) {
              await deliverPhoneOtp({ toE164: targetNorm, channel, code, customSender: options.otpSender });
            } else if (role === 'patient' && channel === 'whatsapp') {
              // Zero-cost manual WhatsApp Click-to-Chat delivery: store encrypted OTP for owner to send manually
              await db.run('UPDATE otp_challenges SET manual_payload_enc = ? WHERE id = ?', encryptCredential(code), challengeId);
              deliveryMode = 'manual_whatsapp';
            } else {
              await deliverPhoneOtp({ toE164: targetNorm, channel, code, customSender: options.otpSender });
            }
          }
        } catch (err) {
          await db.run('UPDATE otp_challenges SET invalidated_at = ? WHERE id = ?', new Date().toISOString(), challengeId);
          throw err;
        }

        await logAudit(null, { id: userId, role }, 'otp.sent', `purpose=${purpose},channel=${channel},mode=${deliveryMode}`);
        return sendJson(res, 200, {
          ok: true,
          channel,
          deliveryMode,
          targetMasked,
          expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
          cooldownSeconds: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
          message:
            deliveryMode === 'manual_whatsapp'
              ? 'Pending verification code created for manual WhatsApp delivery. Ask your assigned healer or Admin to send the code via WhatsApp.'
              : targetType === 'email'
                ? 'An email verification code has been sent to your registered email address.'
                : `A verification code has been sent via ${channel === 'whatsapp' ? 'WhatsApp' : 'SMS'} to your registered phone number.`,
        });
      }

      if (path === '/api/auth/otp/verify' && method === 'POST') {
        if (!checkRateLimit(`otp-verify-ip:${ip}`, 40, 10 * 60 * 1000)) {
          return sendJson(res, 429, { error: 'Too many verification attempts. Please wait and try again.' });
        }
        const body = await readJson(req, 16 * 1024);
        const { userId, role } = verifyVerificationToken(body.verificationToken);
        const targetType = String(body.targetType ?? '').trim().toLowerCase();
        const code = String(body.code ?? '').trim();

        if (!/^\d{6}$/.test(code)) {
          return sendJson(res, 400, { error: 'Please enter the 6-digit verification code.' });
        }
        if (role === 'patient' && targetType !== 'phone') {
          return sendJson(res, 400, { error: 'Patients only require phone number verification.' });
        }
        if (targetType !== 'email' && targetType !== 'phone') {
          return sendJson(res, 400, { error: 'targetType must be "email" or "phone".' });
        }
        const purpose = targetType === 'email' ? 'healer_email' : role === 'healer' ? 'healer_phone' : 'patient_phone';

        const result = await db.transaction(async (tx) => {
          const u = await tx.get('SELECT * FROM users WHERE id = ? AND role = ?', userId, role);
          if (!u) throw new HttpError(404, 'Account not found.');
          if (!Number(u.active) || u.account_status === 'DISABLED') {
            throw new HttpError(403, 'This account is currently inactive.');
          }

          const ch = await tx.get(
            `SELECT * FROM otp_challenges
             WHERE user_id = ? AND purpose = ? AND consumed_at IS NULL AND invalidated_at IS NULL
             ORDER BY created_at DESC LIMIT 1`,
            userId,
            purpose,
          );
          if (!ch) {
            throw new HttpError(400, 'No active verification code found. Please request a new code.', 'OTP_NOT_FOUND');
          }
          const nowMs = Date.now();
          const now = new Date(nowMs).toISOString();
          if (ch.locked_until && new Date(ch.locked_until).getTime() > nowMs) {
            throw new HttpError(429, 'Too many incorrect attempts. This challenge is temporarily locked.', 'OTP_LOCKED');
          }
          if (new Date(ch.expires_at).getTime() <= nowMs) {
            throw new HttpError(400, 'This verification code has expired. Please request a new code.', 'OTP_EXPIRED');
          }
          if (Number(ch.attempts) >= Number(ch.max_attempts)) {
            throw new HttpError(429, 'Maximum verification attempts exceeded. Please request a new code.', 'OTP_MAX_ATTEMPTS');
          }

          const valid = verifyOtpHash(ch.id, code, ch.code_hash);
          if (!valid) {
            const nextAttempts = Number(ch.attempts) + 1;
            const lockedUntil = nextAttempts >= Number(ch.max_attempts) ? new Date(nowMs + OTP_LOCKOUT_MS).toISOString() : null;
            await tx.run(
              'UPDATE otp_challenges SET attempts = ?, locked_until = ? WHERE id = ?',
              nextAttempts,
              lockedUntil,
              ch.id,
            );
            return {
              ok: false,
              attemptsLeft: Math.max(0, Number(ch.max_attempts) - nextAttempts),
              locked: Boolean(lockedUntil),
            };
          }

          // Atomic consumption guard: ensures concurrent requests cannot consume the same challenge twice
          await tx.run(
            'UPDATE otp_challenges SET consumed_at = ? WHERE id = ? AND consumed_at IS NULL AND invalidated_at IS NULL',
            now,
            ch.id,
          );
          const consumedCheck = await tx.get('SELECT consumed_at FROM otp_challenges WHERE id = ?', ch.id);
          if (!consumedCheck || consumedCheck.consumed_at !== now) {
            throw new HttpError(409, 'This verification code has already been used.', 'OTP_ALREADY_USED');
          }

          if (targetType === 'email') {
            await tx.run('UPDATE users SET email_verified = 1, email_verified_at = ?, updated_at = ? WHERE id = ?', now, now, userId);
          } else {
            await tx.run('UPDATE users SET phone_verified = 1, phone_verified_at = ?, updated_at = ? WHERE id = ?', now, now, userId);
          }
          const accountStatus = await recomputeAccountStatus(tx, userId);
          const updated = await tx.get('SELECT * FROM users WHERE id = ?', userId);
          return {
            ok: true,
            accountStatus,
            user: updated,
          };
        });

        if (!result.ok) {
          await logAudit(null, { id: userId, role }, 'otp.failed', `purpose=${purpose}`);
          return sendJson(res, result.locked ? 429 : 400, {
            error: result.locked
              ? 'Too many incorrect attempts. Please wait 15 minutes before requesting a new code.'
              : `Incorrect verification code. ${result.attemptsLeft} attempt(s) remaining.`,
            attemptsLeft: result.attemptsLeft,
          });
        }

        await logAudit(null, { id: userId, role }, 'otp.verified', `purpose=${purpose},status=${result.accountStatus}`);
        const verification = buildVerificationPayload(result.user);
        const activated = result.accountStatus === 'ACTIVE';
        return sendJson(res, 200, {
          ok: true,
          activated,
          verification,
          message:
            role === 'healer' && activated
              ? 'Healer Account Activated Successfully.'
              : role === 'patient' && targetType === 'phone'
                ? 'Your phone number has been successfully verified.'
                : 'Email verified successfully. Please complete phone verification to activate your account.',
        });
      }

      // ── Patient Phone Number Login (Option B: Registered Phone + OTP) ────
      if (path === '/api/auth/patient/phone/start' && method === 'POST') {
        if (!checkRateLimit(`pt-phone-ip:${ip}`, 25, 10 * 60 * 1000)) {
          return sendJson(res, 429, { error: 'Too many login attempts. Please wait and try again.' });
        }
        const body = await readJson(req, 16 * 1024);
        const rawPhone = String(body.phone ?? '').trim();
        const rawCountryCode = String(body.countryCode ?? '+91').trim() || '+91';
        const phoneNorm = normalizePhoneE164(rawPhone, rawCountryCode);
        const requestedChannel = String(body.channel ?? 'whatsapp').trim().toLowerCase() === 'sms' ? 'sms' : 'whatsapp';

        if (!checkRateLimit(`pt-phone-num:${phoneNorm.e164}`, 8, 15 * 60 * 1000)) {
          return sendJson(res, 429, { error: 'Too many OTP requests for this number. Please wait 15 minutes and try again.' });
        }

        const user = await db.get("SELECT * FROM users WHERE phone_e164 = ? AND role = 'patient'", phoneNorm.e164);
        if (!user) {
          return sendJson(res, 404, {
            error: 'This phone number is not registered for Patient Login. Please contact your healer.',
          });
        }

        const gate = await checkUserVerificationGate(user);
        if (gate) {
          return sendJson(res, gate.status, gate.body);
        }

        const latest = await db.get(
          "SELECT id, created_at, locked_until FROM otp_challenges WHERE user_id = ? AND purpose = 'patient_login' ORDER BY created_at DESC LIMIT 1",
          user.id,
        );
        const nowMs = Date.now();
        if (latest?.locked_until && new Date(latest.locked_until).getTime() > nowMs) {
          return sendJson(res, 429, { error: 'Too many failed attempts. Please wait 15 minutes and try again.' });
        }
        if (latest?.created_at && nowMs - new Date(latest.created_at).getTime() < OTP_RESEND_COOLDOWN_MS) {
          const waitSec = Math.ceil((OTP_RESEND_COOLDOWN_MS - (nowMs - new Date(latest.created_at).getTime())) / 1000);
          return sendJson(res, 429, {
            error: `Please wait ${waitSec} seconds before requesting another login code.`,
            retryAfterSeconds: waitSec,
          });
        }

        const challengeId = `otp_${randomUUID()}`;
        const code = generateSixDigitOtp();
        const codeHash = hashOtpCode(challengeId, code);
        const now = new Date(nowMs).toISOString();
        const expiresAt = new Date(nowMs + OTP_TTL_MS).toISOString();

        const pStatus = getOtpProviderStatus();
        const hasAutoPhone =
          typeof options.otpSender === 'function' ||
          pStatus.testMode ||
          (requestedChannel === 'sms' ? pStatus.smsConfigured : pStatus.whatsappConfigured);

        const deliveryMode = hasAutoPhone ? 'automated' : 'manual_whatsapp';
        const manualEnc = deliveryMode === 'manual_whatsapp' ? encryptCredential(code) : null;

        await db.transaction(async (tx) => {
          await tx.run(
            "UPDATE otp_challenges SET invalidated_at = ?, manual_payload_enc = NULL WHERE user_id = ? AND purpose = 'patient_login' AND consumed_at IS NULL AND invalidated_at IS NULL",
            now,
            user.id,
          );
          await tx.run(
            `INSERT INTO otp_challenges (id, user_id, purpose, channel, target_norm, code_hash, manual_payload_enc, expires_at, attempts, max_attempts, created_at)
             VALUES (?, ?, 'patient_login', ?, ?, ?, ?, ?, 0, ?, ?)`,
            challengeId,
            user.id,
            deliveryMode === 'manual_whatsapp' ? 'whatsapp' : requestedChannel,
            phoneNorm.e164,
            codeHash,
            manualEnc,
            expiresAt,
            OTP_MAX_ATTEMPTS,
            now,
          );
        });

        if (hasAutoPhone) {
          try {
            await deliverPhoneOtp({ toE164: phoneNorm.e164, channel: requestedChannel, code, customSender: options.otpSender });
          } catch (err) {
            await db.run('UPDATE otp_challenges SET invalidated_at = ? WHERE id = ?', new Date().toISOString(), challengeId);
            throw err;
          }
        }

        await logAudit(null, { id: user.id, role: 'patient' }, 'otp.patient_login_sent', `mode=${deliveryMode}`);
        return sendJson(res, 200, {
          ok: true,
          challengeToken: signVerificationToken(user.id, 'patient_login'),
          phoneMasked: phoneNorm.masked,
          deliveryMode,
          expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
          cooldownSeconds: Math.floor(OTP_RESEND_COOLDOWN_MS / 1000),
          message:
            deliveryMode === 'manual_whatsapp'
              ? 'Login code generated. Your assigned healer or Admin can send it manually via WhatsApp Click-to-Chat (zero-cost manual delivery).'
              : `A login verification code has been sent via ${requestedChannel === 'sms' ? 'SMS' : 'WhatsApp'} to ${phoneNorm.masked}.`,
        });
      }

      if (path === '/api/auth/patient/phone/verify' && method === 'POST') {
        if (!checkRateLimit(`pt-phone-verify:${ip}`, 40, 10 * 60 * 1000)) {
          return sendJson(res, 429, { error: 'Too many verification attempts. Please wait and try again.' });
        }
        const body = await readJson(req, 16 * 1024);
        const { userId, role } = verifyVerificationToken(body.challengeToken);
        if (role !== 'patient_login') {
          return sendJson(res, 401, { error: 'Invalid patient login challenge token.' });
        }
        const code = String(body.code ?? '').trim();
        if (!/^\d{6}$/.test(code)) {
          return sendJson(res, 400, { error: 'Please enter the 6-digit login code.' });
        }

        const result = await db.transaction(async (tx) => {
          const u = await tx.get("SELECT * FROM users WHERE id = ? AND role = 'patient'", userId);
          if (!u) throw new HttpError(404, 'Patient account not found.');
          const ch = await tx.get(
            `SELECT * FROM otp_challenges
             WHERE user_id = ? AND purpose = 'patient_login' AND consumed_at IS NULL AND invalidated_at IS NULL
             ORDER BY created_at DESC LIMIT 1`,
            userId,
          );
          if (!ch) throw new HttpError(400, 'No active login code found. Please request a new code.', 'OTP_NOT_FOUND');
          const nowMs = Date.now();
          const now = new Date(nowMs).toISOString();
          if (ch.locked_until && new Date(ch.locked_until).getTime() > nowMs) {
            throw new HttpError(429, 'Too many incorrect attempts. Please wait 15 minutes and try again.', 'OTP_LOCKED');
          }
          if (new Date(ch.expires_at).getTime() <= nowMs) {
            throw new HttpError(400, 'This login code has expired. Please request a new code.', 'OTP_EXPIRED');
          }
          if (Number(ch.attempts) >= Number(ch.max_attempts)) {
            throw new HttpError(429, 'Maximum verification attempts exceeded. Please request a new code.', 'OTP_MAX_ATTEMPTS');
          }
          const valid = verifyOtpHash(ch.id, code, ch.code_hash);
          if (!valid) {
            const nextAttempts = Number(ch.attempts) + 1;
            const lockedUntil = nextAttempts >= Number(ch.max_attempts) ? new Date(nowMs + OTP_LOCKOUT_MS).toISOString() : null;
            await tx.run('UPDATE otp_challenges SET attempts = ?, locked_until = ? WHERE id = ?', nextAttempts, lockedUntil, ch.id);
            return { ok: false, attemptsLeft: Math.max(0, Number(ch.max_attempts) - nextAttempts), locked: Boolean(lockedUntil) };
          }
          await tx.run(
            'UPDATE otp_challenges SET consumed_at = ?, manual_payload_enc = NULL WHERE id = ? AND consumed_at IS NULL AND invalidated_at IS NULL',
            now,
            ch.id,
          );
          const check = await tx.get('SELECT consumed_at FROM otp_challenges WHERE id = ?', ch.id);
          if (!check || check.consumed_at !== now) {
            throw new HttpError(409, 'This login code has already been used.', 'OTP_ALREADY_USED');
          }
          await tx.run('UPDATE users SET last_login_at = ?, updated_at = ? WHERE id = ?', now, now, userId);
          return { ok: true, user: await tx.get('SELECT * FROM users WHERE id = ?', userId) };
        });

        if (!result.ok) {
          await logAudit(null, { id: userId, role: 'patient' }, 'otp.patient_login_failed');
          return sendJson(res, result.locked ? 429 : 400, {
            error: result.locked
              ? 'Too many incorrect attempts. Please wait 15 minutes before requesting a new code.'
              : `Incorrect login code. ${result.attemptsLeft} attempt(s) remaining.`,
          });
        }

        const gate = await checkUserVerificationGate(result.user);
        if (gate) return sendJson(res, gate.status, gate.body);

        const rec = await db.get('SELECT id FROM patient_records WHERE patient_user_id = ? LIMIT 1', userId);
        const cookies = await createSession(userId, req, 'patient');
        await logAudit(rec?.id ?? null, result.user, 'auth.patient_phone_login');
        return sendJson(res, 200, { user: publicUser(result.user) }, { 'set-cookie': cookies });
      }

      if (path === '/api/auth/logout-all' && method === 'POST') {
        const user = await requireAuth(req, res, { allowMustChangePassword: true });
        if (!user) return;
        await db.run('DELETE FROM sessions WHERE user_id = ?', user.id);
        await db.run('UPDATE users SET session_version = session_version + 1, updated_at = ? WHERE id = ?', new Date().toISOString(), user.id);
        await logAudit(null, user, 'auth.logout_all');
        const scopedName = portalCookieName(user.role);
        return sendJson(res, 200, { ok: true }, {
          'set-cookie': [
            sessionCookieHeader('', req, 0, scopedName),
            sessionCookieHeader('', req, 0, SESSION_COOKIE),
          ],
        });
      }

      if (path === '/api/auth/admin-account' && method === 'PATCH') {
        const user = await requireAuth(req, res);
        if (!user) return;
        if (user.role !== 'admin') {
          return sendJson(res, 403, { error: 'Admin access required.' });
        }
        const body = await readJson(req, 32 * 1024);
        const currentPassword = String(body.currentPassword ?? '');
        const reauthCredential = typeof body.reauthCredential === 'string' ? body.reauthCredential : '';

        let reauthenticated = false;
        if (currentPassword && verifyPassword(currentPassword, user.password_hash)) {
          reauthenticated = true;
        } else if (reauthCredential) {
          try {
            const verified = await verifyGoogleIdToken(reauthCredential, { verifier: options.googleVerifier });
            if (verified.emailNorm === getAllowedAdminGoogleEmail() && verified.emailNorm === normalizeGoogleEmail(user.google_email_norm)) {
              reauthenticated = true;
            }
          } catch {
            reauthenticated = false;
          }
        }
        if (!reauthenticated) {
          return sendJson(res, 403, { error: 'Reauthentication required. Enter your current local password or verify with your Admin Google account.' });
        }

        const displayName = body.displayName !== undefined ? String(body.displayName).trim() : user.display_name;
        const username = body.username !== undefined ? String(body.username).trim() : user.username;
        const phone = body.phone !== undefined ? String(body.phone).trim() : user.phone;

        if (!displayName || displayName.length > 120) {
          return sendJson(res, 400, { error: 'Display name is required (max 120 chars).' });
        }
        if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) {
          return sendJson(res, 400, { error: 'Username must be 3–40 characters (letters, numbers, ., _, -).' });
        }
        const dup = await db.get('SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id != ?', username, user.id);
        if (dup) {
          return sendJson(res, 409, { error: 'That username is already taken.' });
        }

        const now = new Date().toISOString();
        // NEVER alter google_email_norm or google_sub here — Google allowlist changes require separate identity transfer
        await db.run(
          'UPDATE users SET display_name = ?, username = ?, phone = ?, updated_at = ? WHERE id = ?',
          displayName,
          username,
          phone,
          now,
          user.id,
        );
        const updated = await db.get('SELECT * FROM users WHERE id = ?', user.id);
        await logAudit(null, updated, 'admin.account_updated', `username=${username}`);
        return sendJson(res, 200, { user: publicUser(updated) });
      }

      if (path === '/api/auth/logout' && method === 'POST') {
        const cookies = parseCookies(req);
        const portal = String(req.headers?.['x-acph-portal'] ?? '').trim().toLowerCase();
        const clearHeaders = [];
        if (VALID_PORTAL_ROLES.has(portal)) {
          const scopedName = portalCookieName(portal);
          const scopedToken = cookies[scopedName];
          if (scopedToken) await db.run('DELETE FROM sessions WHERE token_hash = ?', sha256(scopedToken));
          clearHeaders.push(sessionCookieHeader('', req, 0, scopedName));
          if (!cookies[SESSION_COOKIE] || cookies[SESSION_COOKIE] === scopedToken) {
            if (cookies[SESSION_COOKIE] && cookies[SESSION_COOKIE] !== scopedToken) {
              await db.run('DELETE FROM sessions WHERE token_hash = ?', sha256(cookies[SESSION_COOKIE]));
            }
            clearHeaders.push(sessionCookieHeader('', req, 0, SESSION_COOKIE));
          }
        } else {
          const token = cookies[SESSION_COOKIE];
          if (token) await db.run('DELETE FROM sessions WHERE token_hash = ?', sha256(token));
          clearHeaders.push(sessionCookieHeader('', req, 0, SESSION_COOKIE));
          for (const r of VALID_PORTAL_ROLES) {
            const name = portalCookieName(r);
            if (cookies[name] && cookies[name] === token) {
              clearHeaders.push(sessionCookieHeader('', req, 0, name));
            }
          }
        }
        return sendJson(res, 200, { ok: true }, { 'set-cookie': clearHeaders });
      }

      if (path === '/api/auth/change-password' && method === 'POST') {
        const user = await requireAuth(req, res, { allowMustChangePassword: true });
        if (!user) return;
        if (user.role === 'patient') {
          return sendJson(res, 403, { error: 'Patients cannot change their own username or password. Please contact your assigned healer.' });
        }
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
        const nextEnc = user.role === 'healer' ? encryptCredential(newPassword) : null;
        await db.run('UPDATE users SET password_hash = ?, password_enc = ?, must_change_password = 0, updated_at = ? WHERE id = ?', hashPassword(newPassword), nextEnc, now, user.id);
        const updated = await db.get('SELECT * FROM users WHERE id = ?', user.id);
        await logAudit(null, user, 'auth.change_password');
        return sendJson(res, 200, { user: publicUser(updated) });
      }

      if (path === '/api/auth/signature' && method === 'PUT') {
        const user = await requireAuth(req, res);
        if (!user) return;
        if (user.role !== 'healer' && user.role !== 'admin') {
          return sendJson(res, 403, { error: 'Only healers and administrators can upload a profile signature.' });
        }
        const body = await readJson(req, 3 * 1024 * 1024);
        const raw = body.signatureImage;
        const now = new Date().toISOString();
        if (raw === null || raw === '') {
          await db.run('UPDATE users SET signature_image = NULL, updated_at = ? WHERE id = ?', now, user.id);
          const updated = await db.get('SELECT * FROM users WHERE id = ?', user.id);
          await logAudit(null, user, 'auth.signature_removed');
          return sendJson(res, 200, { user: publicUser(updated) });
        }
        if (typeof raw !== 'string') {
          return sendJson(res, 400, { error: 'Signature must be a PNG or JPEG image.' });
        }
        const match = raw.match(/^data:(image\/(?:png|jpeg|jpg));base64,([A-Za-z0-9+/=\s]+)$/);
        if (!match) {
          return sendJson(res, 400, { error: 'Unsupported format. Please upload a PNG or JPG/JPEG image.' });
        }
        const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
        const b64 = match[2].replace(/\s+/g, '');
        const bytes = Buffer.from(b64, 'base64');
        if (bytes.length === 0 || bytes.length > 2 * 1024 * 1024) {
          return sendJson(res, 400, { error: 'Signature image must be smaller than 2 MB.' });
        }
        const isPng = bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
        const isJpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
        if ((mime === 'image/png' && !isPng) || (mime === 'image/jpeg' && !isJpeg)) {
          return sendJson(res, 400, { error: 'The uploaded file does not appear to be a valid PNG or JPEG image.' });
        }
        const normalizedDataUrl = `data:${mime};base64,${b64}`;
        await db.run('UPDATE users SET signature_image = ?, updated_at = ? WHERE id = ?', normalizedDataUrl, now, user.id);
        const updated = await db.get('SELECT * FROM users WHERE id = ?', user.id);
        await logAudit(null, user, 'auth.signature_updated', `${mime},${bytes.length}B`);
        return sendJson(res, 200, { user: publicUser(updated) });
      }

      if (path === '/api/auth/profile' && method === 'PATCH') {
        const user = await requireAuth(req, res);
        if (!user) return;
        const body = await readJson(req, 16 * 1024);
        const displayName = String(body.displayName ?? user.display_name).trim();
        const email = String(body.email ?? user.email).trim();
        const phone = String(body.phone ?? user.phone).trim();
        if (!displayName || displayName.length > 120) return sendJson(res, 400, { error: 'Display name is required (max 120 chars).' });
        const now = new Date().toISOString();
        await db.run('UPDATE users SET display_name = ?, email = ?, phone = ?, updated_at = ? WHERE id = ?', displayName, email, phone, now, user.id);
        const updated = await db.get('SELECT * FROM users WHERE id = ?', user.id);
        return sendJson(res, 200, { user: publicUser(updated) });
      }

      if (path === '/api/auth/signature' && method === 'PUT') {
        const user = await requireAuth(req, res);
        if (!user) return;
        if (user.role !== 'healer' && user.role !== 'admin') {
          return sendJson(res, 403, { error: 'Only healers and administrators can upload a profile signature.' });
        }
        const body = await readJson(req, 3 * 1024 * 1024);
        const raw = body.signatureImage;
        const now = new Date().toISOString();
        if (raw === null || raw === '') {
          await db.run('UPDATE users SET signature_image = NULL, updated_at = ? WHERE id = ?', now, user.id);
          const updated = await db.get('SELECT * FROM users WHERE id = ?', user.id);
          await logAudit(null, user, 'auth.signature_removed');
          return sendJson(res, 200, { user: publicUser(updated) });
        }
        if (typeof raw !== 'string') {
          return sendJson(res, 400, { error: 'Signature must be a PNG or JPEG image.' });
        }
        const match = raw.match(/^data:(image\/(?:png|jpeg|jpg));base64,([A-Za-z0-9+/=\s]+)$/);
        if (!match) {
          return sendJson(res, 400, { error: 'Unsupported format. Please upload a PNG or JPG/JPEG image.' });
        }
        const mime = match[1].toLowerCase() === 'image/jpg' ? 'image/jpeg' : match[1].toLowerCase();
        const b64 = match[2].replace(/\s+/g, '');
        const bytes = Buffer.from(b64, 'base64');
        if (bytes.length === 0 || bytes.length > 2 * 1024 * 1024) {
          return sendJson(res, 400, { error: 'Signature image must be smaller than 2 MB.' });
        }
        const isPng = bytes.length >= 8 && bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
        const isJpeg = bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
        if ((mime === 'image/png' && !isPng) || (mime === 'image/jpeg' && !isJpeg)) {
          return sendJson(res, 400, { error: 'The uploaded file does not appear to be a valid PNG or JPEG image.' });
        }
        const normalizedDataUrl = `data:${mime};base64,${b64}`;
        await db.run('UPDATE users SET signature_image = ?, updated_at = ? WHERE id = ?', normalizedDataUrl, now, user.id);
        const updated = await db.get('SELECT * FROM users WHERE id = ?', user.id);
        await logAudit(null, user, 'auth.signature_updated', `${mime},${bytes.length}B`);
        return sendJson(res, 200, { user: publicUser(updated) });
      }

      // ── Admin: Healer Management (NEVER exposes healer patient records) ──
      if (path === '/api/admin/healers' && method === 'GET') {
        const user = await requireAuth(req, res);
        if (!user) return;
        if (user.role !== 'admin') return sendJson(res, 403, { error: 'Admin access required.' });
        const healers = await db.all(`
          SELECT u.*,
            (SELECT COUNT(*) FROM patient_records pr WHERE pr.owner_type = 'healer' AND pr.owner_id = u.id) AS patient_count
          FROM users u
          WHERE u.role = 'healer'
          ORDER BY u.created_at DESC
        `, );
        return sendJson(res, 200, {
          healers: healers.map((h) => ({
            ...publicUser(h),
            signatureImage: null,
            patientCount: Number(h.patient_count ?? 0),
            password: h.password_enc ? decryptCredential(h.password_enc) : null,
          })),
        });
      }

      if (path === '/api/admin/healers' && method === 'POST') {
        const user = await requireAuth(req, res);
        if (!user) return;
        if (user.role !== 'admin') return sendJson(res, 403, { error: 'Admin access required.' });
        const body = await readJson(req, 16 * 1024);
        const username = String(body.username ?? '').trim();
        const password = String(body.password ?? '');
        const displayName = String(body.displayName ?? '').trim();
        const googleEmailRaw = body.googleEmail !== undefined ? body.googleEmail : body.email;
        const googleEmail = normalizeGoogleEmail(googleEmailRaw);
        const rawPhone = String(body.phone ?? '').trim();
        const rawCountryCode = String(body.countryCode ?? '+91').trim() || '+91';
        const mustChange = body.mustChangePassword !== false;
        if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) {
          return sendJson(res, 400, { error: 'Username must be 3–40 characters (letters, numbers, ., _, -).' });
        }
        if (password.length < 6) return sendJson(res, 400, { error: 'Password must be at least 6 characters.' });
        if (!displayName) return sendJson(res, 400, { error: 'Healer full name is required.' });
        if (!isValidEmail(googleEmail)) {
          return sendJson(res, 400, { error: 'A valid registered & authorised Google email address is required for Healers.' });
        }
        const phoneNorm = normalizePhoneE164(rawPhone, rawCountryCode);
        if (await db.get('SELECT id FROM users WHERE LOWER(username) = LOWER(?)', username)) {
          return sendJson(res, 409, { error: 'That username is already taken.' });
        }
        const now = new Date().toISOString();
        const id = `usr_${randomUUID()}`;
        await db.transaction(async (tx) => {
          await tx.run(`
            INSERT INTO users (id, username, password_hash, password_enc, role, display_name, email, phone, country_code, email_verified, phone_verified, account_status, active, must_change_password, created_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'healer', ?, ?, ?, ?, 0, 0, 'PENDING_VERIFICATION', 1, ?, ?, ?, ?)
          `, id, username, hashPassword(password), encryptCredential(password), displayName, googleEmail, phoneNorm.e164, phoneNorm.countryCode, mustChange ? 1 : 0, user.id, now, now);
          await syncUserGoogleIdentity(tx, { userId: id, role: 'healer', googleEmail, revokeIfChanged: false });
          await syncUserPhone(tx, { userId: id, role: 'healer', phone: phoneNorm.e164, countryCode: phoneNorm.countryCode, revokeIfChanged: false });
        });
        const created = await db.get('SELECT * FROM users WHERE id = ?', id);
        await logAudit(null, user, 'admin.create_healer', `healer=${username},googleEmail=${googleEmail},status=PENDING_VERIFICATION`);

        // Automatically attempt initial Email OTP delivery if an email provider or test mode is configured
        let emailOtpSent = false;
        let emailOtpMessage = 'Email OTP pending: verify email when provider is configured.';
        const providerStatus = getOtpProviderStatus();
        if (providerStatus.emailConfigured || providerStatus.testMode || typeof options.otpSender === 'function') {
          try {
            const chId = `otp_${randomUUID()}`;
            const code = generateSixDigitOtp();
            const expAt = new Date(Date.now() + OTP_TTL_MS).toISOString();
            await db.run(
              `INSERT INTO otp_challenges (id, user_id, purpose, channel, target_norm, code_hash, expires_at, attempts, max_attempts, created_at)
               VALUES (?, ?, 'healer_email', 'email', ?, ?, ?, 0, ?, ?)`,
              chId,
              id,
              googleEmail,
              hashOtpCode(chId, code),
              expAt,
              OTP_MAX_ATTEMPTS,
              now,
            );
            await deliverEmailOtp({ to: googleEmail, code, displayName, customSender: options.otpSender });
            emailOtpSent = true;
            emailOtpMessage = 'An email verification code has been sent to your registered email address.';
            await logAudit(null, { id, role: 'healer' }, 'otp.sent', 'purpose=healer_email,channel=email,auto=1');
          } catch (otpErr) {
            emailOtpMessage = otpErr instanceof Error ? otpErr.message : 'Email OTP could not be sent automatically.';
          }
        }

        return sendJson(res, 201, {
          healer: {
            ...publicUser(created),
            signatureImage: null,
            patientCount: 0,
            password: created.password_enc ? decryptCredential(created.password_enc) : null,
          },
          emailOtpSent,
          emailOtpMessage,
          verificationToken: signVerificationToken(id, 'healer'),
          verification: buildVerificationPayload(created),
        });
      }

      const healerVerifyTokenMatch = path.match(/^\/api\/admin\/healers\/([^/]+)\/verification-token$/);
      if (healerVerifyTokenMatch && method === 'POST') {
        const user = await requireAuth(req, res);
        if (!user) return;
        if (user.role !== 'admin') return sendJson(res, 403, { error: 'Admin access required.' });
        const healerId = decodeURIComponent(healerVerifyTokenMatch[1]);
        const target = await db.get("SELECT * FROM users WHERE id = ? AND role = 'healer'", healerId);
        if (!target) return sendJson(res, 404, { error: 'Healer not found.' });
        return sendJson(res, 200, {
          verificationToken: signVerificationToken(target.id, 'healer'),
          verification: buildVerificationPayload(target),
        });
      }

      const healerReauthMatch = path.match(/^\/api\/admin\/healers\/([^/]+)\/reauthorise-google$/);
      if (healerReauthMatch && method === 'POST') {
        const user = await requireAuth(req, res);
        if (!user) return;
        if (user.role !== 'admin') return sendJson(res, 403, { error: 'Admin access required.' });
        const healerId = decodeURIComponent(healerReauthMatch[1]);
        const target = await db.get("SELECT * FROM users WHERE id = ? AND role = 'healer'", healerId);
        if (!target) return sendJson(res, 404, { error: 'Healer not found.' });
        const now = new Date().toISOString();
        await db.transaction(async (tx) => {
          await tx.run('UPDATE users SET google_sub = NULL, google_linked_at = NULL, session_version = session_version + 1, updated_at = ? WHERE id = ?', now, healerId);
          await tx.run('UPDATE google_identities SET google_sub = NULL, linked_at = NULL, updated_at = ? WHERE user_id = ?', now, healerId);
          await tx.run('DELETE FROM sessions WHERE user_id = ?', healerId);
        });
        const updated = await db.get('SELECT * FROM users WHERE id = ?', healerId);
        const cnt = Number((await db.get("SELECT COUNT(*) AS cnt FROM patient_records WHERE owner_type = 'healer' AND owner_id = ?", healerId))?.cnt ?? 0);
        await logAudit(null, user, 'admin.reauthorise_healer_google', `healer=${updated.username}`);
        return sendJson(res, 200, {
          healer: {
            ...publicUser(updated),
            signatureImage: null,
            patientCount: cnt,
            password: updated.password_enc ? decryptCredential(updated.password_enc) : null,
          },
        });
      }

      const healerRevokeMatch = path.match(/^\/api\/admin\/healers\/([^/]+)\/revoke-google$/);
      if (healerRevokeMatch && method === 'POST') {
        const user = await requireAuth(req, res);
        if (!user) return;
        if (user.role !== 'admin') return sendJson(res, 403, { error: 'Admin access required.' });
        const healerId = decodeURIComponent(healerRevokeMatch[1]);
        const target = await db.get("SELECT * FROM users WHERE id = ? AND role = 'healer'", healerId);
        if (!target) return sendJson(res, 404, { error: 'Healer not found.' });
        const body = await readJson(req, 8 * 1024).catch(() => ({}));
        const clearEmail = Boolean(body?.clearEmail);
        const now = new Date().toISOString();
        await db.transaction(async (tx) => {
          if (clearEmail) {
            await syncUserGoogleIdentity(tx, { userId: healerId, role: 'healer', googleEmail: '', revokeIfChanged: true });
          } else {
            await tx.run('UPDATE users SET active = 0, google_sub = NULL, google_linked_at = NULL, session_version = session_version + 1, updated_at = ? WHERE id = ?', now, healerId);
            await tx.run('UPDATE google_identities SET google_sub = NULL, linked_at = NULL, updated_at = ? WHERE user_id = ?', now, healerId);
            await tx.run('DELETE FROM sessions WHERE user_id = ?', healerId);
          }
        });
        const updated = await db.get('SELECT * FROM users WHERE id = ?', healerId);
        const cnt = Number((await db.get("SELECT COUNT(*) AS cnt FROM patient_records WHERE owner_type = 'healer' AND owner_id = ?", healerId))?.cnt ?? 0);
        await logAudit(null, user, 'admin.revoke_healer_google', `healer=${updated.username},clearEmail=${clearEmail}`);
        return sendJson(res, 200, {
          healer: {
            ...publicUser(updated),
            signatureImage: null,
            patientCount: cnt,
            password: updated.password_enc ? decryptCredential(updated.password_enc) : null,
          },
        });
      }

      const healerMatch = path.match(/^\/api\/admin\/healers\/([^/]+)$/);
      if (healerMatch && method === 'PATCH') {
        const user = await requireAuth(req, res);
        if (!user) return;
        if (user.role !== 'admin') return sendJson(res, 403, { error: 'Admin access required.' });
        const healerId = decodeURIComponent(healerMatch[1]);
        const target = await db.get("SELECT * FROM users WHERE id = ? AND role = 'healer'", healerId);
        if (!target) return sendJson(res, 404, { error: 'Healer not found.' });
        const body = await readJson(req, 16 * 1024);
        const displayName = body.displayName !== undefined ? String(body.displayName).trim() : target.display_name;
        const active = body.active !== undefined ? (body.active ? 1 : 0) : target.active;
        const newPassword = body.password !== undefined ? String(body.password) : '';
        if (!displayName) return sendJson(res, 400, { error: 'Display name cannot be empty.' });
        if (newPassword && newPassword.length < 6) return sendJson(res, 400, { error: 'Password must be at least 6 characters.' });
        const now = new Date().toISOString();
        let googleChanged = false;
        let phoneChanged = false;
        await db.transaction(async (tx) => {
          if (newPassword) {
            await tx.run('UPDATE users SET display_name = ?, active = ?, password_hash = ?, password_enc = ?, must_change_password = 1, updated_at = ? WHERE id = ?', displayName, active, hashPassword(newPassword), encryptCredential(newPassword), now, healerId);
            await tx.run('DELETE FROM sessions WHERE user_id = ?', healerId);
          } else {
            await tx.run('UPDATE users SET display_name = ?, active = ?, updated_at = ? WHERE id = ?', displayName, active, now, healerId);
            if (!active) await tx.run('DELETE FROM sessions WHERE user_id = ?', healerId);
          }
          if (body.googleEmail !== undefined) {
            const resSync = await syncUserGoogleIdentity(tx, { userId: healerId, role: 'healer', googleEmail: body.googleEmail, revokeIfChanged: true });
            googleChanged = resSync.changed;
          }
          if (body.phone !== undefined) {
            const pSync = await syncUserPhone(tx, {
              userId: healerId,
              role: 'healer',
              phone: body.phone,
              countryCode: body.countryCode ?? target.country_code ?? '+91',
              revokeIfChanged: true,
            });
            phoneChanged = pSync.changed;
          }
          await recomputeAccountStatus(tx, healerId);
        });
        const updated = await db.get('SELECT * FROM users WHERE id = ?', healerId);
        const cnt = Number((await db.get("SELECT COUNT(*) AS cnt FROM patient_records WHERE owner_type = 'healer' AND owner_id = ?", healerId))?.cnt ?? 0);
        await logAudit(null, user, 'admin.update_healer', `healer=${updated.username},active=${active},pwReset=${Boolean(newPassword)},googleChanged=${googleChanged},phoneChanged=${phoneChanged}`);
        return sendJson(res, 200, {
          healer: {
            ...publicUser(updated),
            signatureImage: null,
            patientCount: cnt,
            password: updated.password_enc ? decryptCredential(updated.password_enc) : null,
          },
        });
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
        const inv = await db.get('SELECT * FROM invitations WHERE code_hash = ?', sha256(code));
        if (!inv) return sendJson(res, 404, { error: 'Invalid invitation code or patient name.' });
        if (inv.used_at) return sendJson(res, 410, { error: 'This invitation code has already been used.' });
        if (inv.expires_at <= new Date().toISOString()) return sendJson(res, 410, { error: 'This invitation code has expired. Please ask your healer for a new one.' });
        if (inv.failed_attempts >= MAX_INVITE_ATTEMPTS) return sendJson(res, 429, { error: 'This invitation has been locked after too many failed attempts. Please ask your healer for a new one.' });
        if (inv.expected_name_norm !== patientName) {
          await db.run('UPDATE invitations SET failed_attempts = failed_attempts + 1 WHERE id = ?', inv.id);
          return sendJson(res, 400, { error: 'Invalid invitation code or patient name.' });
        }
        const rec = await db.get('SELECT id, owner_id, patient_user_id FROM patient_records WHERE id = ?', inv.record_id);
        if (!rec) return sendJson(res, 404, { error: 'Associated patient record no longer exists.' });
        if (rec.patient_user_id) return sendJson(res, 409, { error: 'This patient record is already linked to a patient account.' });
        const owner = await db.get('SELECT display_name FROM users WHERE id = ?', rec.owner_id);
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
        const inv = await db.get('SELECT * FROM invitations WHERE code_hash = ?', sha256(code));
        if (!inv) return sendJson(res, 404, { error: 'Invalid invitation code or patient name.' });
        if (inv.used_at) return sendJson(res, 410, { error: 'This invitation code has already been used.' });
        if (inv.expires_at <= new Date().toISOString()) return sendJson(res, 410, { error: 'This invitation code has expired.' });
        if (inv.failed_attempts >= MAX_INVITE_ATTEMPTS) return sendJson(res, 429, { error: 'This invitation is locked after too many failed attempts.' });
        if (inv.expected_name_norm !== patientName) {
          await db.run('UPDATE invitations SET failed_attempts = failed_attempts + 1 WHERE id = ?', inv.id);
          return sendJson(res, 400, { error: 'Invalid invitation code or patient name.' });
        }
        const rec = await db.get('SELECT * FROM patient_records WHERE id = ?', inv.record_id);
        if (!rec) return sendJson(res, 404, { error: 'Associated patient record no longer exists.' });
        if (rec.patient_user_id) return sendJson(res, 409, { error: 'This patient record is already linked to a patient account.' });
        if (await db.get('SELECT id FROM users WHERE LOWER(username) = LOWER(?)', username)) {
          return sendJson(res, 409, { error: 'That username is already taken. Please choose another.' });
        }
        const recData = JSON.parse(rec.data_json || '{}');
        const rawPhone = String(body.phone ?? recData.patientSection?.contactWhatsapp ?? '').trim();
        const rawCountryCode = String(body.countryCode ?? '+91').trim() || '+91';
        const phoneNorm = normalizePhoneE164(rawPhone, rawCountryCode);
        const now = new Date().toISOString();
        const userId = `usr_${randomUUID()}`;
        await db.transaction(async (tx) => {
          await tx.run(`
            INSERT INTO users (id, username, password_hash, password_enc, role, display_name, email, phone, country_code, email_verified, phone_verified, account_status, active, must_change_password, created_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'patient', ?, '', ?, ?, 0, 0, 'PENDING_VERIFICATION', 1, 0, ?, ?, ?)
          `, userId, username, hashPassword(password), encryptCredential(password), rawName, phoneNorm.e164, phoneNorm.countryCode, inv.owner_id, now, now);
          await syncUserPhone(tx, { userId, role: 'patient', phone: phoneNorm.e164, countryCode: phoneNorm.countryCode, revokeIfChanged: false });
          await tx.run('UPDATE patient_records SET patient_user_id = ?, updated_at = ? WHERE id = ? AND patient_user_id IS NULL', userId, now, rec.id);
          await tx.run('UPDATE invitations SET used_at = ?, used_by = ? WHERE id = ?', now, userId, inv.id);
        });
        const created = await db.get('SELECT * FROM users WHERE id = ?', userId);
        await logAudit(rec.id, created, 'invitation.activated', `username=${username},status=PENDING_VERIFICATION`);
        return sendJson(res, 201, {
          verificationRequired: true,
          verificationToken: signVerificationToken(userId, 'patient'),
          verification: buildVerificationPayload(created),
          recordId: rec.id,
        });
      }

      if (path === '/api/invitations/activate-google' && method === 'POST') {
        if (!checkRateLimit(`inv:${ip}`, 20, 10 * 60 * 1000)) {
          return sendJson(res, 429, { error: 'Too many attempts. Please wait and try again.' });
        }
        const body = await readJson(req, 32 * 1024);
        const code = normalizeInviteCode(body.code);
        const rawName = String(body.patientName ?? '').trim();
        const patientName = normalizeName(rawName);
        if (!code || !patientName) return sendJson(res, 400, { error: 'Full name and invitation code are required.' });
        let verified;
        try {
          verified = await verifyGoogleIdToken(body.credential, { verifier: options.googleVerifier });
        } catch (err) {
          if (err instanceof GoogleAuthError) return sendJson(res, err.status, { error: err.message, code: err.code });
          return sendJson(res, 401, { error: 'Google verification failed.' });
        }
        const inv = await db.get('SELECT * FROM invitations WHERE code_hash = ?', sha256(code));
        if (!inv) return sendJson(res, 404, { error: 'Invalid invitation code or patient name.' });
        if (inv.used_at) return sendJson(res, 410, { error: 'This invitation code has already been used.' });
        if (inv.expires_at <= new Date().toISOString()) return sendJson(res, 410, { error: 'This invitation code has expired.' });
        if (inv.failed_attempts >= MAX_INVITE_ATTEMPTS) return sendJson(res, 429, { error: 'This invitation is locked after too many failed attempts.' });
        if (inv.expected_name_norm !== patientName) {
          await db.run('UPDATE invitations SET failed_attempts = failed_attempts + 1 WHERE id = ?', inv.id);
          return sendJson(res, 400, { error: 'Invalid invitation code or patient name.' });
        }
        const rec = await db.get('SELECT * FROM patient_records WHERE id = ?', inv.record_id);
        if (!rec) return sendJson(res, 404, { error: 'Associated patient record no longer exists.' });
        if (rec.patient_user_id) return sendJson(res, 409, { error: 'This patient record is already linked to a patient account.' });
        if (verified.emailNorm === getAllowedAdminGoogleEmail()) {
          return sendJson(res, 409, { error: 'This Google email is reserved for Admin access.' });
        }
        if (await db.get('SELECT user_id FROM google_identities WHERE email_norm = ?', verified.emailNorm)) {
          return sendJson(res, 409, { error: 'This Google account is already authorised for another ACPH account.' });
        }
        if (await db.get('SELECT user_id FROM google_identities WHERE google_sub = ?', verified.sub)) {
          return sendJson(res, 409, { error: 'This Google account is already linked to another ACPH account.' });
        }
        const recData = JSON.parse(rec.data_json || '{}');
        const rawPhone = String(body.phone ?? recData.patientSection?.contactWhatsapp ?? '').trim();
        const rawCountryCode = String(body.countryCode ?? '+91').trim() || '+91';
        const phoneNorm = normalizePhoneE164(rawPhone, rawCountryCode);
        const now = new Date().toISOString();
        const userId = `usr_${randomUUID()}`;
        const genUsername = `pt_${randomBytes(5).toString('hex')}`;
        const genPassword = randomBytes(18).toString('base64url');
        await db.transaction(async (tx) => {
          await tx.run(`
            INSERT INTO users (id, username, password_hash, password_enc, role, display_name, email, phone, country_code, email_verified, phone_verified, account_status, google_sub, google_email_norm, google_linked_at, active, must_change_password, created_by, created_at, updated_at)
            VALUES (?, ?, ?, ?, 'patient', ?, ?, ?, ?, 0, 0, 'PENDING_VERIFICATION', ?, ?, ?, 1, 0, ?, ?, ?)
          `, userId, genUsername, hashPassword(genPassword), encryptCredential(genPassword), rawName, verified.emailNorm, phoneNorm.e164, phoneNorm.countryCode, verified.sub, verified.emailNorm, now, inv.owner_id, now, now);
          await syncUserPhone(tx, { userId, role: 'patient', phone: phoneNorm.e164, countryCode: phoneNorm.countryCode, revokeIfChanged: false });
          await tx.run(`
            INSERT INTO google_identities (email_norm, google_sub, user_id, role, record_id, linked_at, updated_at)
            VALUES (?, ?, ?, 'patient', ?, ?, ?)
          `, verified.emailNorm, verified.sub, userId, rec.id, now, now);
          await tx.run('UPDATE patient_records SET patient_user_id = ?, updated_at = ? WHERE id = ? AND patient_user_id IS NULL', userId, now, rec.id);
          await tx.run('UPDATE invitations SET used_at = ?, used_by = ? WHERE id = ?', now, userId, inv.id);
        });
        const created = await db.get('SELECT * FROM users WHERE id = ?', userId);
        await logAudit(rec.id, created, 'invitation.activated_google', `email=${verified.emailNorm},status=PENDING_VERIFICATION`);
        return sendJson(res, 201, {
          verificationRequired: true,
          verificationToken: signVerificationToken(userId, 'patient'),
          verification: buildVerificationPayload(created),
          recordId: rec.id,
        });
      }

      // ── Patient Self Record (Dedicated Patient-Only Endpoint) ────────────
      if (path === '/api/patient/record' && method === 'GET') {
        const user = await requireAuth(req, res);
        if (!user) return;
        if (user.role !== 'patient') {
          return sendJson(res, 403, { error: 'Only patient accounts can access this endpoint.' });
        }
        const row = await db.get('SELECT * FROM patient_records WHERE patient_user_id = ? ORDER BY updated_at DESC LIMIT 1', user.id);
        if (!row) return sendJson(res, 404, { error: 'No patient record is linked to this account yet.' });
        return sendJson(res, 200, await serializeRecord(row, user));
      }

      if (path === '/api/patient/record/request-update' && method === 'POST') {
        const user = await requireAuth(req, res);
        if (!user) return;
        if (user.role !== 'patient') {
          return sendJson(res, 403, { error: 'Only patient accounts can request an update.' });
        }
        const row = await db.get('SELECT * FROM patient_records WHERE patient_user_id = ? ORDER BY updated_at DESC LIMIT 1', user.id);
        if (!row) return sendJson(res, 404, { error: 'No patient record is linked to this account yet.' });
        const official = JSON.parse(row.data_json);
        const now = new Date().toISOString();
        await db.transaction(async (tx) => {
          const curLatest = await getLatestPatientRevision(tx, row.id);
          if (curLatest && curLatest.submission_status === 'pending_review') return;
          const maxRow = await tx.get('SELECT COALESCE(MAX(revision_number), 0) AS max_rev FROM patient_revisions WHERE record_id = ?', row.id);
          const nextRevNum = Number(maxRow?.max_rev ?? 0) + 1;
          let seedData = official;
          let seedChanges = [];
          if (curLatest && (curLatest.submission_status === 'partially_accepted' || curLatest.submission_status === 'clarification_requested')) {
            await tx.run(
              `UPDATE patient_revisions SET submission_status = 'superseded', review_status = 'superseded', updated_at = ? WHERE id = ?`,
              now,
              curLatest.id,
            );
            try {
              seedData = mergePatientEditableFields(official, JSON.parse(curLatest.proposed_json || '{}'));
              seedChanges = computePatientFieldChanges(official, seedData, []);
            } catch {
              seedData = official;
              seedChanges = [];
            }
          }
          await tx.run(
            `INSERT INTO patient_revisions
             (id, record_id, patient_user_id, owner_id, revision_number, base_version, proposed_json, changes_json, submission_status, review_status, created_at, updated_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', 'unread', ?, ?)`,
            `rev_${randomUUID()}`,
            row.id,
            user.id,
            row.owner_id,
            nextRevNum,
            row.version,
            JSON.stringify(seedData),
            JSON.stringify(seedChanges),
            now,
            now,
          );
        });
        await logAudit(row.id, user, 'record.patient_update_requested');
        const freshRow = await db.get('SELECT * FROM patient_records WHERE id = ?', row.id);
        return sendJson(res, 200, await serializeRecord(freshRow, user));
      }

      // ── Healer / Admin Owner: Pending Patient Updates Dashboard Feed ─────
      if (path === '/api/healer/pending-updates' && method === 'GET') {
        const user = await requireAuth(req, res);
        if (!user) return;
        if (user.role !== 'healer' && user.role !== 'admin') {
          return sendJson(res, 403, { error: 'Only healers and administrators can view pending patient updates.' });
        }
        const rows = await db.all(
          `SELECT r.*, pr.data_json, pr.version AS record_version
           FROM patient_revisions r
           JOIN patient_records pr ON pr.id = r.record_id
           WHERE pr.owner_type = ? AND pr.owner_id = ?
             AND r.submission_status IN ('pending_review', 'partially_accepted', 'clarification_requested')
           ORDER BY r.updated_at DESC`,
          user.role,
          user.id,
        );
        const items = [];
        for (const r of rows) {
          const changes = JSON.parse(r.changes_json || '[]');
          const pendingCount = changes.filter((c) => c && c.status === 'pending').length;
          if (pendingCount === 0 && r.submission_status === 'pending_review') continue;
          const off = JSON.parse(r.data_json || '{}');
          items.push({
            revisionId: r.id,
            recordId: r.record_id,
            revisionNumber: Number(r.revision_number),
            patientName: off.patientSection?.patientName || 'Unnamed Patient',
            pendingFieldCount: pendingCount,
            totalChangeCount: changes.length,
            submissionStatus: r.submission_status,
            reviewStatus: r.review_status,
            unread: r.review_status === 'unread',
            updatedAt: r.updated_at,
          });
        }
        return sendJson(res, 200, { items });
      }

      // ── Patient Records (Strict Ownership & Role Isolation) ───────────────
      if (path === '/api/records' && method === 'GET') {
        const user = await requireAuth(req, res);
        if (!user) return;
        let rows;
        if (user.role === 'admin' || user.role === 'healer') {
          // CRITICAL: Admin ONLY sees Admin-owned patients; Healer ONLY sees their own patients!
          rows = await db.all(`
            SELECT * FROM patient_records
            WHERE owner_type = ? AND owner_id = ?
            ORDER BY updated_at DESC
          `, user.role, user.id);
        } else {
          rows = await db.all('SELECT * FROM patient_records WHERE patient_user_id = ? ORDER BY updated_at DESC', user.id);
        }
        return sendJson(res, 200, { items: await Promise.all(rows.map((r) => serializeRecord(r, user))) });
      }

      if (path === '/api/records' && method === 'POST') {
        const user = await requireAuth(req, res);
        if (!user) return;
        if (user.role !== 'admin' && user.role !== 'healer') {
          return sendJson(res, 403, { error: 'Only Admin or Healer accounts can create patient records.' });
        }
        const body = await readJson(req);
        const record = body.record;
        if (!record || typeof record !== 'object' || !record.id) {
          return sendJson(res, 400, { error: 'Valid record payload is required.' });
        }
        const scanErr = validateScanningCodes(record);
        if (scanErr) return sendJson(res, 400, { error: scanErr });
        const now = new Date().toISOString();
        const status = record.status === 'completed' ? 'completed' : 'draft';
        const data = structuredClone(record);
        data.status = status;
        data.createdAt = now;
        data.updatedAt = now;
        if (data.patientSection) data.patientSection.nameOfHealer = user.display_name;
        syncSymptomNames(data);
        await db.run(`
          INSERT INTO patient_records (id, owner_type, owner_id, patient_user_id, status, data_json, version, updated_by, created_at, updated_at)
          VALUES (?, ?, ?, NULL, ?, ?, 1, ?, ?, ?)
        `, data.id, user.role, user.id, status, JSON.stringify(data), user.id, now, now);
        await logAudit(data.id, user, 'record.created');
        const created = await db.get('SELECT * FROM patient_records WHERE id = ?', data.id);
        return sendJson(res, 201, await serializeRecord(created, user));
      }

      const recMatch = path.match(/^\/api\/records\/([^/]+)$/);
      if (recMatch) {
        const recordId = decodeURIComponent(recMatch[1]);
        const user = await requireAuth(req, res);
        if (!user) return;
        const row = await db.get('SELECT * FROM patient_records WHERE id = ?', recordId);
        if (!row || !canReadRecord(row, user)) {
          console.warn(
            `[ACPH authz] ${method} ${path} denied: user=${user.id} (${user.role}) rowExists=${Boolean(row)} owner=${row ? `${row.owner_type}:${row.owner_id}` : 'none'} patientUser=${row?.patient_user_id ?? 'none'}`,
          );
          return sendJson(res, 404, { error: 'Record not found or access denied.' });
        }

        if (method === 'GET') {
          const isOwner = canOwnRecord(row, user);
          const payload = await serializeRecord(row, user, { includePatientPassword: isOwner });
          if (isOwner) {
            payload.auditLogs = await db.all(`
              SELECT a.id, a.actor_role, a.action, a.details, a.created_at, u.display_name AS actor_name
              FROM audit_logs a LEFT JOIN users u ON u.id = a.actor_id
              WHERE a.record_id = ? ORDER BY a.id DESC LIMIT 20
            `, recordId);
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
            // Patient edits NEVER directly overwrite `patient_records.data_json`.
            // They are stored in `patient_revisions` as pending updates for explicit healer review & import.
            const proposedData = mergePatientEditableFields(existing, incoming);
            proposedData.id = row.id;
            proposedData.status = row.status;
            proposedData.updatedAt = now;
            const owner = await db.get('SELECT display_name FROM users WHERE id = ?', row.owner_id);
            if (owner && proposedData.patientSection) proposedData.patientSection.nameOfHealer = owner.display_name;

            const latestRev = await getLatestPatientRevision(db, row.id);
            const hasApprovedHistory = Boolean(
              await db.get(
                `SELECT 1 AS ok FROM patient_import_history WHERE record_id = ? AND decision IN ('accepted', 'partially_accepted') LIMIT 1`,
                row.id,
              ),
            );
            const canEditWithoutRequest = Boolean(
              latestRev &&
                (latestRev.submission_status === 'pending_review' || latestRev.submission_status === 'clarification_requested'),
            );
            const changes = computePatientFieldChanges(
              existing,
              proposedData,
              latestRev ? JSON.parse(latestRev.changes_json || '[]') : [],
            );

            if (!canEditWithoutRequest && hasApprovedHistory) {
              const lockedKeys = new Set(getApprovedLockedFieldKeys(existing, hasApprovedHistory));
              const touchedLocked = changes.some((c) => lockedKeys.has(c.fieldKey));
              if (touchedLocked) {
                return sendJson(res, 409, {
                  code: 'APPROVED_RECORD_LOCKED',
                  error: "Approved information is locked against direct edits. Click 'Request an Update' to propose changes for healer review.",
                });
              }
            }

            if (changes.length === 0 && !latestRev) {
              return sendJson(res, 200, await serializeRecord(row, user));
            }

            await db.transaction(async (tx) => {
              const curLatest = await getLatestPatientRevision(tx, row.id);
              if (curLatest && curLatest.submission_status === 'pending_review' && curLatest.review_status === 'unread') {
                await tx.run(
                  `UPDATE patient_revisions
                   SET proposed_json = ?, changes_json = ?, base_version = ?, updated_at = ?
                   WHERE id = ?`,
                  JSON.stringify(proposedData),
                  JSON.stringify(changes),
                  row.version,
                  now,
                  curLatest.id,
                );
              } else {
                const maxRow = await tx.get('SELECT COALESCE(MAX(revision_number), 0) AS max_rev FROM patient_revisions WHERE record_id = ?', row.id);
                const nextRevNum = Number(maxRow?.max_rev ?? 0) + 1;
                if (
                  curLatest &&
                  (curLatest.submission_status === 'pending_review' ||
                    curLatest.submission_status === 'partially_accepted' ||
                    curLatest.submission_status === 'clarification_requested')
                ) {
                  await tx.run(
                    `UPDATE patient_revisions SET submission_status = 'superseded', review_status = 'superseded', updated_at = ? WHERE id = ?`,
                    now,
                    curLatest.id,
                  );
                }
                await tx.run(
                  `INSERT INTO patient_revisions
                   (id, record_id, patient_user_id, owner_id, revision_number, base_version, proposed_json, changes_json, submission_status, review_status, created_at, updated_at)
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', 'unread', ?, ?)`,
                  `rev_${randomUUID()}`,
                  row.id,
                  user.id,
                  row.owner_id,
                  nextRevNum,
                  row.version,
                  JSON.stringify(proposedData),
                  JSON.stringify(changes),
                  now,
                  now,
                );
              }
            });

            await logAudit(row.id, user, 'record.patient_revision_submitted', `fields=${changes.length}`);
            const freshRow = await db.get('SELECT * FROM patient_records WHERE id = ?', row.id);
            return sendJson(res, 200, await serializeRecord(freshRow, user));
          }

          if (!canOwnRecord(row, user)) return sendJson(res, 403, { error: 'Access denied.' });
          const scanErr = validateScanningCodes(incoming, existing);
          if (scanErr) return sendJson(res, 400, { error: scanErr });
          if (expectedVersion !== null && expectedVersion !== row.version) {
            return sendJson(res, 409, {
              code: 'VERSION_CONFLICT',
              error: 'This record was updated by another user. Latest version has been returned.',
              latest: await serializeRecord(row, user),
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
          syncSymptomNames(nextData);

          const nextVersion = row.version + 1;
          await db.run(`
            UPDATE patient_records
            SET status = ?, data_json = ?, version = ?, updated_by = ?, updated_at = ?
            WHERE id = ? AND owner_id = ? AND owner_type = ?
          `, nextStatus, JSON.stringify(nextData), nextVersion, user.id, now, row.id, user.id, user.role);
          await logAudit(row.id, user, 'record.updated', `v${nextVersion}`);
          const updated = await db.get('SELECT * FROM patient_records WHERE id = ?', row.id);
          return sendJson(res, 200, await serializeRecord(updated, user));
        }

        if (method === 'DELETE') {
          if (!canOwnRecord(row, user)) return sendJson(res, 403, { error: 'Only the record owner can delete this record.' });
          if (row.patient_user_id) {
            await db.run('DELETE FROM sessions WHERE user_id = ?', row.patient_user_id);
            await db.run('UPDATE users SET active = 0 WHERE id = ?', row.patient_user_id);
          }
          await db.run('DELETE FROM patient_records WHERE id = ?', row.id);
          await logAudit(null, user, 'record.deleted', `recordId=${row.id}`);
          return sendJson(res, 200, { ok: true });
        }
      }

      // ── Record Owner: Patient Revisions, Review & Controlled Import ──────
      const revListMatch = path.match(/^\/api\/records\/([^/]+)\/revisions$/);
      if (revListMatch && method === 'GET') {
        const recordId = decodeURIComponent(revListMatch[1]);
        const user = await requireAuth(req, res);
        if (!user) return;
        const row = await db.get('SELECT * FROM patient_records WHERE id = ?', recordId);
        if (!row || !canOwnRecord(row, user)) {
          return sendJson(res, 404, { error: 'Record not found or access denied.' });
        }
        const markUnderReview = url.searchParams.get('markUnderReview') === '1';
        let latestRev = await getLatestPatientRevision(db, recordId);
        if (markUnderReview && latestRev && latestRev.review_status === 'unread' && latestRev.submission_status === 'pending_review') {
          await db.run(
            `UPDATE patient_revisions SET review_status = 'under_review', updated_at = ? WHERE id = ? AND review_status = 'unread'`,
            new Date().toISOString(),
            latestRev.id,
          );
          latestRev = await getLatestPatientRevision(db, recordId);
        }
        const revisions = await db.all(
          `SELECT id, revision_number, base_version, submission_status, review_status, clarification_note, changes_json, reviewed_by, reviewed_at, imported_at, created_at, updated_at
           FROM patient_revisions WHERE record_id = ? ORDER BY revision_number DESC LIMIT 25`,
          recordId,
        );
        const importHistory = await db.all(
          `SELECT * FROM patient_import_history WHERE record_id = ? ORDER BY created_at DESC LIMIT 30`,
          recordId,
        );
        const officialRecord = JSON.parse(row.data_json);
        return sendJson(res, 200, {
          recordId: row.id,
          officialVersion: row.version,
          officialRecord,
          latestRevision: latestRev
            ? {
                id: latestRev.id,
                revisionNumber: Number(latestRev.revision_number),
                baseVersion: Number(latestRev.base_version),
                submissionStatus: latestRev.submission_status,
                reviewStatus: latestRev.review_status,
                clarificationNote: latestRev.clarification_note ?? '',
                changes: JSON.parse(latestRev.changes_json || '[]'),
                createdAt: latestRev.created_at,
                updatedAt: latestRev.updated_at,
                reviewedAt: latestRev.reviewed_at ?? null,
                importedAt: latestRev.imported_at ?? null,
              }
            : null,
          revisions: revisions.map((r) => ({
            id: r.id,
            revisionNumber: Number(r.revision_number),
            baseVersion: Number(r.base_version),
            submissionStatus: r.submission_status,
            reviewStatus: r.review_status,
            clarificationNote: r.clarification_note ?? '',
            changes: JSON.parse(r.changes_json || '[]'),
            reviewedAt: r.reviewed_at ?? null,
            importedAt: r.imported_at ?? null,
            createdAt: r.created_at,
            updatedAt: r.updated_at,
          })),
          importHistory: importHistory.map((h) => ({
            id: h.id,
            revisionId: h.revision_id,
            revisionNumber: Number(h.revision_number),
            decision: h.decision,
            acceptedFields: JSON.parse(h.accepted_fields_json || '[]'),
            rejectedFields: JSON.parse(h.rejected_fields_json || '[]'),
            previousValues: JSON.parse(h.previous_values_json || '{}'),
            acceptedValues: JSON.parse(h.accepted_values_json || '{}'),
            note: h.note ?? '',
            actorName: h.actor_name ?? '',
            createdAt: h.created_at,
          })),
        });
      }

      const revReviewMatch = path.match(/^\/api\/records\/([^/]+)\/revisions\/([^/]+)\/review$/);
      if (revReviewMatch && method === 'POST') {
        const recordId = decodeURIComponent(revReviewMatch[1]);
        const revId = decodeURIComponent(revReviewMatch[2]);
        const user = await requireAuth(req, res);
        if (!user) return;
        const row = await db.get('SELECT * FROM patient_records WHERE id = ?', recordId);
        if (!row || !canOwnRecord(row, user)) {
          return sendJson(res, 403, { error: 'Only the assigned record owner can review or import patient updates.' });
        }
        const body = await readJson(req, 64 * 1024);
        const action = String(body.action ?? '').trim();
        const validActions = new Set(['accept_selected', 'accept_all', 'reject_selected', 'reject_all', 'request_clarification']);
        if (!validActions.has(action)) {
          return sendJson(res, 400, { error: 'Invalid review action.' });
        }
        const requestedKeys = Array.isArray(body.fieldKeys) ? body.fieldKeys.map((k) => String(k)) : [];
        const note = String(body.note ?? '').trim().slice(0, 500);
        const now = new Date().toISOString();

        const txResult = await db.transaction(async (tx) => {
          const freshRow = await tx.get('SELECT * FROM patient_records WHERE id = ?', recordId);
          if (!freshRow || !canOwnRecord(freshRow, user)) {
            throw new HttpError(403, 'Access denied.');
          }
          const rev = await tx.get('SELECT * FROM patient_revisions WHERE id = ? AND record_id = ?', revId, recordId);
          if (!rev) {
            throw new HttpError(404, 'Patient revision not found.');
          }
          const newer = await tx.get(
            `SELECT id, revision_number FROM patient_revisions WHERE record_id = ? AND revision_number > ? AND submission_status != 'superseded' LIMIT 1`,
            recordId,
            rev.revision_number,
          );
          if (rev.submission_status === 'superseded' || newer) {
            throw new HttpError(
              409,
              `A newer patient update (Revision ${newer?.revision_number ?? ''}) was submitted while you were reviewing. Please refresh and review the latest revision.`.trim(),
              'REVISION_SUPERSEDED',
            );
          }
          if (rev.submission_status === 'accepted' || rev.submission_status === 'rejected') {
            throw new HttpError(409, 'This revision has already been finalised.', 'REVISION_ALREADY_FINALISED');
          }

          const changes = JSON.parse(rev.changes_json || '[]');
          const pendingKeys = changes.filter((c) => c.status === 'pending').map((c) => c.fieldKey);
          const targetKeys =
            action === 'accept_all' || action === 'reject_all'
              ? pendingKeys
              : requestedKeys.filter((k) => pendingKeys.includes(k));

          if (action !== 'request_clarification' && targetKeys.length === 0) {
            throw new HttpError(400, 'Select at least one pending field to review.');
          }

          const officialData = JSON.parse(freshRow.data_json);
          const proposedData = JSON.parse(rev.proposed_json || '{}');
          const acceptedFields = [];
          const rejectedFields = [];
          const prevValues = {};
          const acceptedValues = {};

          if (action === 'accept_all' || action === 'accept_selected') {
            for (const c of changes) {
              if (targetKeys.includes(c.fieldKey)) {
                c.status = 'accepted';
                acceptedFields.push(c.fieldKey);
                prevValues[c.fieldKey] = c.previousValue;
                acceptedValues[c.fieldKey] = c.proposedValue;
              }
            }
            const nextOfficial = applyAcceptedFieldsToOfficial(officialData, proposedData, acceptedFields);
            nextOfficial.id = freshRow.id;
            nextOfficial.updatedAt = now;
            const nextVersion = Number(freshRow.version) + 1;
            await tx.run(
              `UPDATE patient_records SET data_json = ?, version = ?, updated_by = ?, updated_at = ? WHERE id = ? AND version = ?`,
              JSON.stringify(nextOfficial),
              nextVersion,
              user.id,
              now,
              freshRow.id,
              freshRow.version,
            );
          } else if (action === 'reject_all' || action === 'reject_selected') {
            for (const c of changes) {
              if (targetKeys.includes(c.fieldKey)) {
                c.status = 'rejected';
                rejectedFields.push(c.fieldKey);
                prevValues[c.fieldKey] = c.previousValue;
              }
            }
          }

          const remainingPending = changes.filter((c) => c.status === 'pending').length;
          const anyAccepted = changes.some((c) => c.status === 'accepted');
          let nextSubStatus = rev.submission_status;
          let nextRevStatus = rev.review_status;
          let decision = 'accepted';

          if (action === 'request_clarification') {
            nextSubStatus = 'clarification_requested';
            nextRevStatus = 'clarification_requested';
            decision = 'clarification_requested';
          } else if (remainingPending > 0) {
            nextSubStatus = 'partially_accepted';
            nextRevStatus = 'partially_accepted';
            decision = 'partially_accepted';
          } else if (anyAccepted) {
            nextSubStatus = 'accepted';
            nextRevStatus = 'accepted';
            decision = 'accepted';
          } else {
            nextSubStatus = 'rejected';
            nextRevStatus = 'rejected';
            decision = 'rejected';
          }

          await tx.run(
            `UPDATE patient_revisions
             SET changes_json = ?, submission_status = ?, review_status = ?, clarification_note = ?, reviewed_by = ?, reviewed_at = ?, imported_at = COALESCE(?, imported_at), updated_at = ?
             WHERE id = ?`,
            JSON.stringify(changes),
            nextSubStatus,
            nextRevStatus,
            action === 'request_clarification' ? note : rev.clarification_note,
            user.id,
            now,
            acceptedFields.length > 0 ? now : null,
            now,
            rev.id,
          );

          await tx.run(
            `INSERT INTO patient_import_history
             (id, record_id, revision_id, revision_number, decision, accepted_fields_json, rejected_fields_json, previous_values_json, accepted_values_json, note, actor_id, actor_name, created_at)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            `imp_${randomUUID()}`,
            freshRow.id,
            rev.id,
            rev.revision_number,
            decision,
            JSON.stringify(acceptedFields),
            JSON.stringify(rejectedFields),
            JSON.stringify(prevValues),
            JSON.stringify(acceptedValues),
            note,
            user.id,
            user.display_name,
            now,
          );

          return { decision, acceptedFields, rejectedFields, remainingPending };
        });

        await logAudit(
          recordId,
          user,
          `revision.${txResult.decision}`,
          `rev=${revId},accepted=${txResult.acceptedFields.length},rejected=${txResult.rejectedFields.length},pending=${txResult.remainingPending}`,
        );
        const freshRow = await db.get('SELECT * FROM patient_records WHERE id = ?', recordId);
        return sendJson(res, 200, {
          ok: true,
          ...txResult,
          envelope: await serializeRecord(freshRow, user, { includePatientPassword: true }),
        });
      }

      // ── Record Owner: Invitations ─────────────────────────────────────────
      const invRecMatch = path.match(/^\/api\/records\/([^/]+)\/invitations$/);
      if (invRecMatch) {
        const recordId = decodeURIComponent(invRecMatch[1]);
        const user = await requireAuth(req, res);
        if (!user) return;
        const row = await db.get('SELECT * FROM patient_records WHERE id = ?', recordId);
        if (!row || !canOwnRecord(row, user)) return sendJson(res, 403, { error: 'Only the record owner can manage invitations.' });

        if (method === 'GET') {
          const list = await db.all(`
            SELECT id, expires_at, used_at, failed_attempts, created_at
            FROM invitations WHERE record_id = ? ORDER BY created_at DESC LIMIT 10
          `, recordId);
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
          await db.run('UPDATE invitations SET expires_at = ? WHERE record_id = ? AND used_at IS NULL', now, recordId);
          const id = `inv_${randomUUID()}`;
          await db.run(`
            INSERT INTO invitations (id, record_id, owner_id, code_hash, expected_name_norm, expires_at, failed_attempts, created_at)
            VALUES (?, ?, ?, ?, ?, ?, 0, ?)
          `, id, recordId, user.id, sha256(normalizeInviteCode(code)), normalizeName(patientName), expires, now);
          await logAudit(recordId, user, 'invitation.created');
          return sendJson(res, 201, {
            invitation: { id, code, patientName, expiresAt: expires },
          });
        }
      }

      // ── Record Owner: Patient Account Credentials, Phone & Google Email (STRICT OWNER ONLY) ──
      const ptManualOtpMatch = path.match(/^\/api\/records\/([^/]+)\/patient-manual-otp$/);
      if (ptManualOtpMatch && method === 'GET') {
        const recordId = decodeURIComponent(ptManualOtpMatch[1]);
        const user = await requireAuth(req, res);
        if (!user) return;
        const row = await db.get('SELECT * FROM patient_records WHERE id = ?', recordId);
        if (!row || !canOwnRecord(row, user) || !row.patient_user_id) {
          return sendJson(res, 404, { error: 'Linked patient account not found.' });
        }
        const pu = await db.get('SELECT id, display_name, phone_e164 FROM users WHERE id = ?', row.patient_user_id);
        if (!pu) return sendJson(res, 404, { error: 'Linked patient account not found.' });
        const now = new Date().toISOString();
        const ch = await db.get(
          `SELECT id, purpose, expires_at, manual_payload_enc
           FROM otp_challenges
           WHERE user_id = ? AND purpose IN ('patient_phone', 'patient_login')
             AND consumed_at IS NULL AND invalidated_at IS NULL AND expires_at > ? AND manual_payload_enc IS NOT NULL
           ORDER BY created_at DESC LIMIT 1`,
          pu.id,
          now,
        );
        if (!ch) {
          return sendJson(res, 200, { pending: false });
        }
        const code = decryptCredential(ch.manual_payload_enc);
        if (!code) {
          return sendJson(res, 200, { pending: false });
        }
        const digits = String(pu.phone_e164 ?? '').replace(/\D/g, '');
        const text = `Hello ${pu.display_name || 'Patient'}, your ACPH ${ch.purpose === 'patient_login' ? 'login' : 'phone verification'} OTP is ${code}. It is valid for 5 minutes. Do not share this code.`;
        const whatsappUrl = digits ? `https://wa.me/${digits}?text=${encodeURIComponent(text)}` : `https://wa.me/?text=${encodeURIComponent(text)}`;
        return sendJson(res, 200, {
          pending: true,
          purpose: ch.purpose,
          expiresAt: ch.expires_at,
          phoneMasked: maskPhone(pu.phone_e164),
          whatsappUrl,
        });
      }

      const ptVerifyTokenMatch = path.match(/^\/api\/records\/([^/]+)\/patient-verification-token$/);
      if (ptVerifyTokenMatch && method === 'POST') {
        const recordId = decodeURIComponent(ptVerifyTokenMatch[1]);
        const user = await requireAuth(req, res);
        if (!user) return;
        const row = await db.get('SELECT * FROM patient_records WHERE id = ?', recordId);
        if (!row || !canOwnRecord(row, user) || !row.patient_user_id) {
          return sendJson(res, 404, { error: 'Linked patient account not found.' });
        }
        const pu = await db.get('SELECT * FROM users WHERE id = ?', row.patient_user_id);
        if (!pu) return sendJson(res, 404, { error: 'Linked patient account not found.' });
        return sendJson(res, 200, {
          verificationToken: signVerificationToken(pu.id, 'patient'),
          verification: buildVerificationPayload(pu),
        });
      }

      const acctMatch = path.match(/^\/api\/records\/([^/]+)\/patient-account$/);
      if (acctMatch && method === 'POST') {
        const recordId = decodeURIComponent(acctMatch[1]);
        const user = await requireAuth(req, res);
        if (!user) return;
        const row = await db.get('SELECT * FROM patient_records WHERE id = ?', recordId);
        // CRITICAL: Admin CANNOT modify a Healer's patient credentials!
        if (!row || !canOwnRecord(row, user)) {
          return sendJson(res, 403, { error: 'Only the responsible owner can manage this patient’s account settings.' });
        }
        const body = await readJson(req, 16 * 1024);
        const now = new Date().toISOString();
        const hasGoogleField = body.googleEmail !== undefined;
        const googleEmail = hasGoogleField ? normalizeGoogleEmail(body.googleEmail) : undefined;
        const hasPhoneField = body.phone !== undefined;

        if (row.patient_user_id) {
          const pu = await db.get('SELECT * FROM users WHERE id = ?', row.patient_user_id);
          if (!pu) return sendJson(res, 404, { error: 'Linked patient account not found.' });
          const newUsername = body.username !== undefined ? String(body.username).trim() : pu.username;
          const newPassword = body.password !== undefined ? String(body.password) : '';
          const active = body.active !== undefined ? (body.active ? 1 : 0) : pu.active;
          if (!/^[A-Za-z0-9._-]{3,40}$/.test(newUsername)) {
            return sendJson(res, 400, { error: 'Username must be 3–40 characters.' });
          }
          const dup = await db.get('SELECT id FROM users WHERE LOWER(username) = LOWER(?) AND id != ?', newUsername, pu.id);
          if (dup) return sendJson(res, 409, { error: 'That username is already taken.' });
          if (newPassword && newPassword.length < 6) return sendJson(res, 400, { error: 'Password must be at least 6 characters.' });
          let googleChanged = false;
          let phoneChanged = false;
          await db.transaction(async (tx) => {
            if (newPassword) {
              await tx.run('UPDATE users SET username = ?, password_hash = ?, password_enc = ?, active = ?, must_change_password = 0, updated_at = ? WHERE id = ?', newUsername, hashPassword(newPassword), encryptCredential(newPassword), active, now, pu.id);
              await tx.run('DELETE FROM sessions WHERE user_id = ?', pu.id);
            } else {
              await tx.run('UPDATE users SET username = ?, active = ?, updated_at = ? WHERE id = ?', newUsername, active, now, pu.id);
              if (!active) await tx.run('DELETE FROM sessions WHERE user_id = ?', pu.id);
            }
            if (hasGoogleField) {
              const syncRes = await syncUserGoogleIdentity(tx, { userId: pu.id, role: 'patient', googleEmail, recordId, revokeIfChanged: true });
              googleChanged = syncRes.changed;
            }
            if (hasPhoneField) {
              const pSync = await syncUserPhone(tx, {
                userId: pu.id,
                role: 'patient',
                phone: body.phone,
                countryCode: body.countryCode ?? pu.country_code ?? '+91',
                revokeIfChanged: true,
              });
              phoneChanged = pSync.changed;
            }
            await recomputeAccountStatus(tx, pu.id);
          });
          const updated = await db.get('SELECT * FROM users WHERE id = ?', pu.id);
          await logAudit(recordId, user, 'patient_account.updated', `active=${active},pwReset=${Boolean(newPassword)},googleChanged=${googleChanged},phoneChanged=${phoneChanged}`);
          return sendJson(res, 200, {
            patientAccount: { ...publicUser(updated), password: decryptCredential(updated.password_enc) },
            verificationToken: signVerificationToken(updated.id, 'patient'),
            verification: buildVerificationPayload(updated),
          });
        } else {
          let username = String(body.username ?? '').trim();
          let password = String(body.password ?? '');
          if (!username && !password && googleEmail) {
            username = `pt_${randomBytes(5).toString('hex')}`;
            password = randomBytes(18).toString('base64url');
          }
          if (!/^[A-Za-z0-9._-]{3,40}$/.test(username)) {
            return sendJson(res, 400, { error: 'Username must be 3–40 characters.' });
          }
          if (password.length < 6) return sendJson(res, 400, { error: 'Password must be at least 6 characters.' });
          const rawPhone = String(body.phone ?? '').trim();
          const rawCountryCode = String(body.countryCode ?? '+91').trim() || '+91';
          const phoneNorm = normalizePhoneE164(rawPhone, rawCountryCode);
          if (await db.get('SELECT id FROM users WHERE LOWER(username) = LOWER(?)', username)) {
            return sendJson(res, 409, { error: 'That username is already taken.' });
          }
          const data = JSON.parse(row.data_json);
          const displayName = String(data.patientSection?.patientName ?? username).trim() || username;
          const puId = `usr_${randomUUID()}`;
          await db.transaction(async (tx) => {
            await tx.run(`
              INSERT INTO users (id, username, password_hash, password_enc, role, display_name, email, phone, country_code, email_verified, phone_verified, account_status, active, must_change_password, created_by, created_at, updated_at)
              VALUES (?, ?, ?, ?, 'patient', ?, ?, ?, ?, 0, 0, 'PENDING_VERIFICATION', 1, 0, ?, ?, ?)
            `, puId, username, hashPassword(password), encryptCredential(password), displayName, googleEmail || '', phoneNorm.e164, phoneNorm.countryCode, user.id, now, now);
            await tx.run('UPDATE patient_records SET patient_user_id = ?, updated_at = ? WHERE id = ?', puId, now, recordId);
            if (googleEmail) {
              await syncUserGoogleIdentity(tx, { userId: puId, role: 'patient', googleEmail, recordId, revokeIfChanged: false });
            }
            await syncUserPhone(tx, { userId: puId, role: 'patient', phone: phoneNorm.e164, countryCode: phoneNorm.countryCode, revokeIfChanged: false });
          });
          const created = await db.get('SELECT * FROM users WHERE id = ?', puId);
          await logAudit(recordId, user, 'patient_account.created', `username=${username},googleEmail=${googleEmail || 'none'},status=PENDING_VERIFICATION`);
          return sendJson(res, 201, {
            patientAccount: { ...publicUser(created), password: decryptCredential(created.password_enc) },
            verificationToken: signVerificationToken(created.id, 'patient'),
            verification: buildVerificationPayload(created),
          });
        }
      }

      // ── Feedback Assistant Conversation History (Healer/Owner-only) ──────
      const fbHistMatch = path.match(/^\/api\/records\/([^/]+)\/feedback-assistant\/([^/]+)$/);
      if (fbHistMatch) {
        const recordId = decodeURIComponent(fbHistMatch[1]);
        const sheetId = decodeURIComponent(fbHistMatch[2]).slice(0, 120);
        const user = await requireAuth(req, res);
        if (!user) return;
        const row = await db.get('SELECT * FROM patient_records WHERE id = ?', recordId);
        // Strictly owner-only: patients, other healers, and Admin viewing healer-owned records are denied.
        if (!row || !canOwnRecord(row, user)) {
          return sendJson(res, 404, { error: 'Record not found.' });
        }
        if (method === 'GET') {
          const hist = await db.get(
            'SELECT history_json, status, updated_at FROM feedback_assistant_history WHERE record_id = ? AND sheet_id = ?',
            recordId,
            sheetId,
          );
          if (!hist) return sendJson(res, 200, { history: null });
          let parsed = null;
          try { parsed = JSON.parse(hist.history_json); } catch { parsed = null; }
          return sendJson(res, 200, { history: parsed, status: hist.status, updatedAt: hist.updated_at });
        }
        if (method === 'PUT') {
          const body = await readJson(req, 512 * 1024);
          if (!body || typeof body.history !== 'object' || body.history === null) {
            return sendJson(res, 400, { error: 'Missing history payload.' });
          }
          const status = ['active', 'paused', 'stopped', 'completed', 'idle'].includes(String(body.history.status))
            ? String(body.history.status)
            : 'idle';
          const now = new Date().toISOString();
          const historyJson = JSON.stringify({ ...body.history, sheetId, updatedAt: now });
          await db.run(`
            INSERT INTO feedback_assistant_history (record_id, sheet_id, history_json, status, updated_at)
            VALUES (?, ?, ?, ?, ?)
            ON CONFLICT (record_id, sheet_id) DO UPDATE SET
              history_json = excluded.history_json,
              status = excluded.status,
              updated_at = excluded.updated_at
          `, recordId, sheetId, historyJson, status, now);
          return sendJson(res, 200, { ok: true, status, updatedAt: now });
        }
      }

      // ── Attachments ───────────────────────────────────────────────────────
      const attListMatch = path.match(/^\/api\/records\/([^/]+)\/attachments$/);
      if (attListMatch && method === 'POST') {
        const recordId = decodeURIComponent(attListMatch[1]);
        const user = await requireAuth(req, res);
        if (!user) return;
        const row = await db.get('SELECT * FROM patient_records WHERE id = ?', recordId);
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
        await db.run(`
          INSERT INTO attachments (id, record_id, category, name, mime_type, size, data_base64, uploaded_by, uploaded_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT (id) DO UPDATE SET
            name = excluded.name,
            mime_type = excluded.mime_type,
            size = excluded.size,
            data_base64 = excluded.data_base64,
            uploaded_by = excluded.uploaded_by,
            uploaded_at = excluded.uploaded_at
        `, id, recordId, category, name, mimeType, size, dataBase64, user.id, now);
        return sendJson(res, 201, { id, recordId, category, name, mimeType, size, uploadedAt: now });
      }

      const attItemMatch = path.match(/^\/api\/records\/([^/]+)\/attachments\/([^/]+)$/);
      if (attItemMatch) {
        const recordId = decodeURIComponent(attItemMatch[1]);
        const attId = decodeURIComponent(attItemMatch[2]);
        const user = await requireAuth(req, res);
        if (!user) return;
        const row = await db.get('SELECT * FROM patient_records WHERE id = ?', recordId);
        if (!row || !canReadRecord(row, user)) return sendJson(res, 404, { error: 'Record not found.' });
        const att = await db.get('SELECT * FROM attachments WHERE id = ? AND record_id = ?', attId, recordId);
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
          await db.run('DELETE FROM attachments WHERE id = ?', attId);
          return sendJson(res, 200, { ok: true });
        }
      }

      return sendJson(res, 404, { error: 'API endpoint not found.' });
    } catch (err) {
      if (err instanceof HttpError) return sendJson(res, err.status, { error: err.message, code: err.code });
      if (err instanceof OtpError) return sendJson(res, err.status, { error: err.message, code: err.code, ...err.extra });
      if (err?.message === 'BODY_TOO_LARGE') return sendJson(res, 413, { error: 'Request payload is too large.' });
      if (err instanceof SyntaxError) return sendJson(res, 400, { error: 'Invalid JSON body.' });
      console.error('[ACPH API error]', method, path, err?.message ?? err);
      return sendJson(res, 500, { error: 'Internal server error.' });
    }
  };
}
