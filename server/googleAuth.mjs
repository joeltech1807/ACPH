import { OAuth2Client } from 'google-auth-library';

export const INITIAL_ADMIN_GOOGLE_EMAIL = '24l142@psgitech.ac.in';

const VALID_ISSUERS = new Set(['https://accounts.google.com', 'accounts.google.com']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const clientCache = new Map();

function getOAuthClient(clientId) {
  let client = clientCache.get(clientId);
  if (!client) {
    client = new OAuth2Client(clientId);
    clientCache.set(clientId, client);
  }
  return client;
}

/** Normalizes a Google email by trimming and lowercasing without mutating dots or plus-tags. */
export function normalizeGoogleEmail(raw) {
  return String(raw ?? '').trim().toLowerCase();
}

export function isValidEmail(raw) {
  const norm = normalizeGoogleEmail(raw);
  return norm.length > 0 && norm.length <= 254 && EMAIL_RE.test(norm);
}

export function getGoogleClientId() {
  return (
    process.env.GOOGLE_CLIENT_ID?.trim() ||
    process.env.VITE_GOOGLE_CLIENT_ID?.trim() ||
    ''
  );
}

export function getAllowedAdminGoogleEmail() {
  const envEmail = normalizeGoogleEmail(process.env.ADMIN_GOOGLE_EMAIL);
  return envEmail && isValidEmail(envEmail) ? envEmail : INITIAL_ADMIN_GOOGLE_EMAIL;
}

export class GoogleAuthError extends Error {
  constructor(message, status = 401, code = 'GOOGLE_AUTH_ERROR') {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/**
 * Verifies a Google Identity Services ID token (JWT) using Google's official OAuth2Client
 * and enforces strict claims: signature, audience, issuer, expiration, non-empty sub,
 * valid email, and email_verified === true.
 */
export async function verifyGoogleIdToken(idToken, { clientId = getGoogleClientId(), verifier } = {}) {
  if (!idToken || typeof idToken !== 'string' || idToken.trim().length < 20) {
    throw new GoogleAuthError('Missing or malformed Google credential.', 400, 'INVALID_GOOGLE_CREDENTIAL');
  }
  if (!clientId) {
    throw new GoogleAuthError(
      'Google Sign-In is not configured on this server yet. Set GOOGLE_CLIENT_ID in environment variables.',
      503,
      'GOOGLE_NOT_CONFIGURED',
    );
  }

  let payload;
  try {
    if (typeof verifier === 'function') {
      payload = await verifier(idToken.trim(), clientId);
    } else {
      const client = getOAuthClient(clientId);
      const ticket = await client.verifyIdToken({
        idToken: idToken.trim(),
        audience: clientId,
      });
      payload = ticket.getPayload();
    }
  } catch (err) {
    if (err instanceof GoogleAuthError) throw err;
    throw new GoogleAuthError('Google token verification failed. Please sign in with Google again.', 401, 'GOOGLE_TOKEN_INVALID');
  }

  if (!payload || typeof payload !== 'object') {
    throw new GoogleAuthError('Google token payload is missing.', 401, 'GOOGLE_TOKEN_INVALID');
  }

  const audMatches = Array.isArray(payload.aud)
    ? payload.aud.includes(clientId)
    : payload.aud === clientId;
  if (!audMatches) {
    throw new GoogleAuthError('Google token audience mismatch.', 401, 'GOOGLE_AUDIENCE_MISMATCH');
  }

  if (!VALID_ISSUERS.has(String(payload.iss ?? ''))) {
    throw new GoogleAuthError('Google token issuer is not trusted.', 401, 'GOOGLE_ISSUER_INVALID');
  }

  const expMs = Number(payload.exp ?? 0) * 1000;
  if (!Number.isFinite(expMs) || expMs <= Date.now()) {
    throw new GoogleAuthError('Google sign-in session expired. Please try again.', 401, 'GOOGLE_TOKEN_EXPIRED');
  }

  if (payload.email_verified !== true) {
    throw new GoogleAuthError('Your Google account email is not verified.', 403, 'GOOGLE_EMAIL_UNVERIFIED');
  }

  const sub = String(payload.sub ?? '').trim();
  const email = String(payload.email ?? '').trim();
  const emailNorm = normalizeGoogleEmail(email);
  if (!sub || !isValidEmail(emailNorm)) {
    throw new GoogleAuthError('Google account did not provide a valid subject or email.', 401, 'GOOGLE_CLAIMS_MISSING');
  }

  return {
    sub,
    email,
    emailNorm,
    name: String(payload.name ?? '').trim(),
    picture: typeof payload.picture === 'string' ? payload.picture : '',
  };
}
