import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import bcrypt from 'bcryptjs';

export const SESSION_COOKIE = 'acph_session';
export const VALID_PORTAL_ROLES = new Set(['admin', 'healer', 'patient']);

export function portalCookieName(role) {
  const r = String(role ?? '').trim().toLowerCase();
  return VALID_PORTAL_ROLES.has(r) ? `${SESSION_COOKIE}_${r}` : SESSION_COOKIE;
}
export const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 days
export const MAX_INVITE_ATTEMPTS = 5;

const INVITE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // unambiguous (no 0/O, 1/I/L)

export function hashPassword(plain) {
  return bcrypt.hashSync(String(plain), 10);
}

export function verifyPassword(plain, hash) {
  if (!plain || !hash) return false;
  return bcrypt.compareSync(String(plain), String(hash));
}

const ENERGY_ALLOWED = new Set(['', 'C', 'D', 'N']);
const ACTIVATION_ALLOWED = new Set(['', 'U', 'O', 'N']);

/**
 * Validates Page 2 scanning codes strictly:
 * - Energy Level (Before/After): '', 'C', 'D', 'N'
 * - Activation Level (Before/After): '', 'U', 'O', 'N'
 * Any legacy invalid value already present unchanged in `existingRecord` is preserved so existing
 * data is never silently deleted or converted; all newly submitted invalid values are rejected.
 * Returns an error message string if invalid, or null if valid.
 */
export function validateScanningCodes(incomingRecord, existingRecord = null) {
  const sheets = Array.isArray(incomingRecord?.scanningSheets) ? incomingRecord.scanningSheets : [];
  const exSheets = Array.isArray(existingRecord?.scanningSheets) ? existingRecord.scanningSheets : [];
  const fields = [
    { key: 'energyBefore', label: 'Energy Level – Before Healing', allowed: ENERGY_ALLOWED, list: 'C, D, N' },
    { key: 'energyAfter', label: 'Energy Level – After Healing', allowed: ENERGY_ALLOWED, list: 'C, D, N' },
    { key: 'activationBefore', label: 'Activation Level – Before Healing', allowed: ACTIVATION_ALLOWED, list: 'U, O, N' },
    { key: 'activationAfter', label: 'Activation Level – After Healing', allowed: ACTIVATION_ALLOWED, list: 'U, O, N' },
  ];
  for (let sIdx = 0; sIdx < sheets.length; sIdx++) {
    const sh = sheets[sIdx];
    if (!sh || !Array.isArray(sh.rows)) continue;
    const exSh = (sh.id && exSheets.find((e) => e && e.id === sh.id)) || exSheets[sIdx] || null;
    const exRows = Array.isArray(exSh?.rows) ? exSh.rows : [];
    for (let rIdx = 0; rIdx < sh.rows.length; rIdx++) {
      const r = sh.rows[rIdx];
      if (!r || typeof r !== 'object') continue;
      const exRow =
        (r.id && exRows.find((e) => e && e.id === r.id)) ||
        (r.name && exRows.find((e) => e && e.name === r.name && e.category === r.category)) ||
        exRows[rIdx] ||
        null;
      for (const f of fields) {
        const val = r[f.key] ?? '';
        if (typeof val !== 'string' || !f.allowed.has(val)) {
          if (exRow && exRow[f.key] === val) continue;
          const rowName = r.name || `Row ${rIdx + 1}`;
          return `Invalid scanning value "${String(val)}" for Sheet ${sIdx + 1} · ${rowName} (${f.label}). Permitted values: ${f.list}.`;
        }
      }
    }
  }
  return null;
}

/** Mirrors Page 1 symptom1..4 onto every feedback sheet's symptomNames without touching ratings, dates, or qualitative boxes. */
export function syncSymptomNames(record) {
  if (!record || typeof record !== 'object') return record;
  const p = record.patientSection && typeof record.patientSection === 'object' ? record.patientSection : {};
  const names = [
    String(p.symptom1 ?? ''),
    String(p.symptom2 ?? ''),
    String(p.symptom3 ?? ''),
    String(p.symptom4 ?? ''),
  ];
  if (record.primaryFeedback && typeof record.primaryFeedback === 'object') {
    record.primaryFeedback.symptomNames = [...names];
  }
  if (Array.isArray(record.continuationSheets)) {
    for (const sh of record.continuationSheets) {
      if (sh && typeof sh === 'object') sh.symptomNames = [...names];
    }
  }
  return record;
}

export function sha256(value) {
  return createHash('sha256').update(String(value)).digest('hex');
}

function getCredentialKey() {
  const secret =
    process.env.CREDENTIAL_ENCRYPTION_KEY?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    process.env.POSTGRES_URL?.trim() ||
    process.env.INITIAL_ADMIN_PASSWORD?.trim() ||
    'acph-local-dev-credential-key';
  return createHash('sha256').update(`acph-cred-v1:${secret}`).digest();
}

/** Encrypts a patient login password at rest with AES-256-GCM so only the responsible healer/owner can view it. */
export function encryptCredential(plain) {
  if (!plain) return null;
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', getCredentialKey(), iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `v1:${iv.toString('base64url')}:${tag.toString('base64url')}:${enc.toString('base64url')}`;
}

/** Decrypts a patient login password previously encrypted with encryptCredential; returns null if missing or unreadable. */
export function decryptCredential(payload) {
  if (!payload || typeof payload !== 'string') return null;
  try {
    const parts = payload.split(':');
    if (parts.length !== 4 || parts[0] !== 'v1') return null;
    const iv = Buffer.from(parts[1], 'base64url');
    const tag = Buffer.from(parts[2], 'base64url');
    const enc = Buffer.from(parts[3], 'base64url');
    const decipher = createDecipheriv('aes-256-gcm', getCredentialKey(), iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export function generateSessionToken() {
  return randomBytes(32).toString('base64url');
}

export function generateInviteCode() {
  const bytes = randomBytes(8);
  let out = '';
  for (let i = 0; i < 8; i++) {
    out += INVITE_ALPHABET[bytes[i] % INVITE_ALPHABET.length];
    if (i === 3) out += '-';
  }
  return out;
}

export function normalizeInviteCode(raw) {
  return String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

export function normalizeName(raw) {
  return String(raw ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function parseCookies(req) {
  const header = req.headers?.cookie ?? '';
  const map = {};
  for (const part of header.split(';')) {
    const eq = part.indexOf('=');
    if (eq === -1) continue;
    const k = part.slice(0, eq).trim();
    const v = part.slice(eq + 1).trim();
    if (k) map[k] = decodeURIComponent(v);
  }
  return map;
}

export function sessionCookieHeader(token, req, maxAgeSec, cookieName = SESSION_COOKIE) {
  const isHttps = req.headers?.['x-forwarded-proto'] === 'https' || req.socket?.encrypted === true;
  const parts = [
    `${cookieName}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Lax',
    `Max-Age=${maxAgeSec}`,
  ];
  if (isHttps) parts.push('Secure');
  return parts.join('; ');
}

/** Sets both the portal-scoped HttpOnly cookie (so Admin/Healer/Patient tabs coexist safely) and the legacy fallback cookie. */
export function sessionCookieHeaders(token, req, maxAgeSec, role) {
  const scoped = portalCookieName(role);
  if (scoped === SESSION_COOKIE) return [sessionCookieHeader(token, req, maxAgeSec, SESSION_COOKIE)];
  return [
    sessionCookieHeader(token, req, maxAgeSec, scoped),
    sessionCookieHeader(token, req, maxAgeSec, SESSION_COOKIE),
  ];
}

// Simple in-memory sliding-window rate limiter (per key)
const buckets = new Map();
export function checkRateLimit(key, maxRequests = 15, windowMs = 10 * 60 * 1000) {
  const now = Date.now();
  const list = (buckets.get(key) ?? []).filter((t) => now - t < windowMs);
  if (list.length >= maxRequests) {
    buckets.set(key, list);
    return false;
  }
  list.push(now);
  buckets.set(key, list);
  return true;
}

export function clientIp(req) {
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) return fwd.split(',')[0].trim();
  return req.socket?.remoteAddress || 'unknown';
}

const PATIENT_EDITABLE_SECTION1_KEYS = [
  'patientName',
  'age',
  'gender',
  'maritalStatus',
  'email',
  'contactWhatsapp',
  'occupation',
  'addressLine1And2',
  'city',
  'state',
  'zipPincode',
  'medicalConditionDiagnosis',
  'symptom1',
  'symptom2',
  'symptom3',
  'symptom4',
  'declarationComplementMedicine',
  'declarationReleaseLiability',
  'declarationTestimonialConsent',
  'signatureOfPatient',
  'signatureOfPatientImage',
  'declarationDate',
];

function normalizeFeedbackSheet(sheet, fallbackSheetNo) {
  const src = sheet && typeof sheet === 'object' ? sheet : {};
  const id = typeof src.id === 'string' && src.id ? src.id : `fb_${fallbackSheetNo}`;
  const rawEntries = Array.isArray(src.entries) ? src.entries.slice(0, 12) : [];
  const entries = Array.from({ length: 12 }, (_, i) => {
    const e = rawEntries[i] && typeof rawEntries[i] === 'object' ? rawEntries[i] : {};
    const scales = Array.isArray(e.scales) ? e.scales : [];
    return {
      id: typeof e.id === 'string' && e.id ? e.id : `${id}_row_${i + 1}`,
      healingNo: String(e.healingNo ?? ''),
      healingDate: String(e.healingDate ?? ''),
      scales: [0, 1, 2, 3].map((k) => {
        const v = String(scales[k] ?? '').trim();
        return v === '' || (/^(?:[0-9]|10)$/.test(v)) ? v : '';
      }),
    };
  });
  const rawBoxes = Array.isArray(src.qualitativeBoxes) ? src.qualitativeBoxes : [];
  const qualitativeBoxes = [0, 1, 2].map((i) => {
    const b = rawBoxes[i] && typeof rawBoxes[i] === 'object' ? rawBoxes[i] : {};
    return {
      feedback: String(b.feedback ?? ''),
      healingNo: String(b.healingNo ?? ''),
      date: String(b.date ?? ''),
    };
  });
  const rawNames = Array.isArray(src.symptomNames) ? src.symptomNames : [];
  const symptomNames = [0, 1, 2, 3].map((i) => String(rawNames[i] ?? ''));
  return {
    id,
    sheetNo: String(src.sheetNo ?? fallbackSheetNo) || fallbackSheetNo,
    symptomNames,
    entries,
    qualitativeBoxes,
  };
}

function mergePatientQualitativeBoxes(existingSheet, incomingSheet, fallbackSheetNo) {
  const base = normalizeFeedbackSheet(existingSheet, fallbackSheetNo);
  const inc = incomingSheet && typeof incomingSheet === 'object' ? incomingSheet : null;
  if (!inc || !Array.isArray(inc.qualitativeBoxes)) return base;
  const qualitativeBoxes = [0, 1, 2].map((i) => {
    const b = inc.qualitativeBoxes[i] && typeof inc.qualitativeBoxes[i] === 'object' ? inc.qualitativeBoxes[i] : base.qualitativeBoxes[i];
    return {
      feedback: String(b?.feedback ?? ''),
      healingNo: String(b?.healingNo ?? ''),
      date: String(b?.date ?? ''),
    };
  });
  return {
    ...base,
    qualitativeBoxes,
  };
}

/**
 * Strictly merges ONLY patient-editable fields onto the authoritative DB record.
 * All healer-only fields (healingDetails, book page numbers, nameOfHealer, protocol attachments,
 * scanningSheets, feedback 0-10 measurement table / symptomNames / sheetNo, protocolRows,
 * additionalComments, status) are preserved untouched from `existing`.
 */
export function mergePatientEditableFields(existing, incoming) {
  const next = structuredClone(existing && typeof existing === 'object' ? existing : {});
  if (!next.patientSection || typeof next.patientSection !== 'object') {
    next.patientSection = {};
  }
  const inc = incoming && typeof incoming === 'object' ? incoming : {};
  const incP = inc.patientSection && typeof inc.patientSection === 'object' ? inc.patientSection : {};

  for (const key of PATIENT_EDITABLE_SECTION1_KEYS) {
    if (key in incP) {
      if (key.startsWith('declaration') && key !== 'declarationDate') {
        next.patientSection[key] = Boolean(incP[key]);
      } else {
        next.patientSection[key] = String(incP[key] ?? '');
      }
    }
  }

  // Patients can only update medical_report attachments; healer protocol attachments are always preserved
  if (Array.isArray(incP.attachments)) {
    const existingProtocols = (existing.patientSection?.attachments ?? []).filter((a) => a.category === 'protocol');
    const incomingReports = incP.attachments.filter((a) => a && a.category === 'medical_report');
    next.patientSection.attachments = [...incomingReports, ...existingProtocols];
  }

  // Patients may ONLY update the 3 qualitative feedback boxes on existing sheets;
  // healer's 0-10 improvement measurement table (symptomNames + 12 entries), sheetNo, id, and sheet count are strictly preserved.
  if (inc.primaryFeedback) {
    next.primaryFeedback = mergePatientQualitativeBoxes(existing.primaryFeedback, inc.primaryFeedback, '1');
  }
  if (Array.isArray(inc.continuationSheets)) {
    const existingCont = Array.isArray(existing.continuationSheets) && existing.continuationSheets.length > 0
      ? existing.continuationSheets
      : [normalizeFeedbackSheet(null, '2')];
    next.continuationSheets = existingCont.map((exSheet, idx) => {
      const matched = inc.continuationSheets.find((s) => s && typeof s === 'object' && s.id && s.id === exSheet.id)
        ?? inc.continuationSheets[idx];
      return mergePatientQualitativeBoxes(exSheet, matched, String(idx + 2));
    });
  }

  return syncSymptomNames(next);
}
