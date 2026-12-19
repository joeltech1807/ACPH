import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
// @ts-ignore JS server module without declaration file
import { openStore } from '../../server/db.mjs';
// @ts-ignore JS server module without declaration file
import { createApiHandler } from '../../server/routes.mjs';
// @ts-ignore JS server module without declaration file
import { verifyGoogleIdToken } from '../../server/googleAuth.mjs';

function makeToken(claims: Record<string, unknown>): string {
  return `mock-google-id-token.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
}

async function mockGoogleVerifier(idToken: string, clientId: string) {
  const parts = idToken.split('.');
  if (parts.length !== 3 || parts[0] !== 'mock-google-id-token') {
    throw new Error('Bad mock token');
  }
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  return {
    aud: clientId,
    iss: 'https://accounts.google.com',
    exp: Math.floor(Date.now() / 1000) + 3600,
    email_verified: true,
    ...payload,
  };
}

class CookieClient {
  private baseUrl: string;
  private cookies = new Map<string, string>();
  private portalRole?: string;

  constructor(baseUrl: string, portalRole?: string) {
    this.baseUrl = baseUrl;
    this.portalRole = portalRole;
  }

  async request(path: string, init: RequestInit = {}) {
    const headers: Record<string, string> = {
      ...(init.body ? { 'content-type': 'application/json' } : {}),
      ...(this.portalRole ? { 'x-acph-portal': this.portalRole } : {}),
      ...(init.headers as Record<string, string> | undefined),
    };
    if (this.cookies.size > 0) {
      headers.cookie = Array.from(this.cookies.entries())
        .map(([k, v]) => `${k}=${encodeURIComponent(v)}`)
        .join('; ');
    }
    const res = await fetch(`${this.baseUrl}${path}`, { ...init, headers });
    const setCookies = typeof res.headers.getSetCookie === 'function' ? res.headers.getSetCookie() : [];
    for (const sc of setCookies) {
      const [pair] = sc.split(';');
      const eq = pair.indexOf('=');
      if (eq === -1) continue;
      const name = pair.slice(0, eq).trim();
      const val = decodeURIComponent(pair.slice(eq + 1).trim());
      if (!val || /Max-Age=0/i.test(sc)) {
        this.cookies.delete(name);
      } else {
        this.cookies.set(name, val);
      }
    }
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }
}

describe('Google Sign-In & Strict Role Authorization', () => {
  let db: Awaited<ReturnType<typeof openStore>>;
  let server: Server;
  let baseUrl = '';
  const sentCodes: Array<{ channel: string; target: string; code: string }> = [];
  const prevClientId = process.env.GOOGLE_CLIENT_ID;
  const prevAdminEmail = process.env.ADMIN_GOOGLE_EMAIL;

  function lastCodeFor(target: string, channel?: string) {
    for (let i = sentCodes.length - 1; i >= 0; i--) {
      const s = sentCodes[i];
      if (s.target === target && (!channel || s.channel === channel)) return s.code;
    }
    return '';
  }

  beforeAll(async () => {
    process.env.GOOGLE_CLIENT_ID = 'test-acph-client-id.apps.googleusercontent.com';
    process.env.ADMIN_GOOGLE_EMAIL = '24l142@psgitech.ac.in';
    db = await openStore(':memory:');
    const handler = createApiHandler(db, {
      googleVerifier: mockGoogleVerifier,
      otpSender: async (evt: { channel: string; to?: string; toE164?: string; code: string }) => {
        sentCodes.push({ channel: evt.channel, target: evt.to || evt.toE164 || '', code: evt.code });
      },
    });
    server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      await handler(req, res, url);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const addr = server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${addr.port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    await db.close();
    if (prevClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = prevClientId;
    if (prevAdminEmail === undefined) delete process.env.ADMIN_GOOGLE_EMAIL;
    else process.env.ADMIN_GOOGLE_EMAIL = prevAdminEmail;
  });

  it('rejects untrusted issuer, wrong audience, expired token, and unverified email in verifyGoogleIdToken', async () => {
    const clientId = 'test-acph-client-id.apps.googleusercontent.com';
    await expect(
      verifyGoogleIdToken(makeToken({ sub: 's1', email: 'a@b.com', email_verified: false }), { clientId, verifier: mockGoogleVerifier }),
    ).rejects.toMatchObject({ status: 403, code: 'GOOGLE_EMAIL_UNVERIFIED' });

    await expect(
      verifyGoogleIdToken(makeToken({ sub: 's1', email: 'a@b.com', iss: 'https://evil.example.com' }), { clientId, verifier: mockGoogleVerifier }),
    ).rejects.toMatchObject({ status: 401, code: 'GOOGLE_ISSUER_INVALID' });

    await expect(
      verifyGoogleIdToken(makeToken({ sub: 's1', email: 'a@b.com', aud: 'other-app.apps.googleusercontent.com' }), { clientId, verifier: mockGoogleVerifier }),
    ).rejects.toMatchObject({ status: 401, code: 'GOOGLE_AUDIENCE_MISMATCH' });

    await expect(
      verifyGoogleIdToken(makeToken({ sub: 's1', email: 'a@b.com', exp: Math.floor(Date.now() / 1000) - 60 }), { clientId, verifier: mockGoogleVerifier }),
    ).rejects.toMatchObject({ status: 401, code: 'GOOGLE_TOKEN_EXPIRED' });
  });

  it('restricts Admin Google Login strictly to 24l142@psgitech.ac.in (rejects even same college domain)', async () => {
    const stranger = new CookieClient(baseUrl, 'admin');
    const sameDomain = await stranger.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'admin',
        credential: makeToken({ sub: 'sub-colleague', email: '24l999@psgitech.ac.in' }),
      }),
    });
    expect(sameDomain.status).toBe(403);
    expect(sameDomain.data.error).toBe('This Google account is not authorised for Admin access.');

    const adminClient = new CookieClient(baseUrl, 'admin');
    const ok = await adminClient.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'admin',
        credential: makeToken({ sub: 'sub-admin-1', email: '24L142@psgitech.ac.in' }),
      }),
    });
    expect(ok.status).toBe(200);
    expect(ok.data.user.role).toBe('admin');
    expect(ok.data.user.googleEmail).toBe('24l142@psgitech.ac.in');
    expect(ok.data.user.googleLinked).toBe(true);

    // Admin cannot use Healer or Patient portal with Admin Google account
    const wrongPortal = await new CookieClient(baseUrl, 'healer').request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'healer',
        credential: makeToken({ sub: 'sub-admin-1', email: '24l142@psgitech.ac.in' }),
      }),
    });
    expect(wrongPortal.status).toBe(403);
    expect(wrongPortal.data.error).toBe('This Google account is registered as an Admin account. Please use Admin Login.');
  });

  it('requires Admin reauthentication for account changes and preserves Google allowlist', async () => {
    const adminClient = new CookieClient(baseUrl, 'admin');
    await adminClient.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'admin',
        credential: makeToken({ sub: 'sub-admin-1', email: '24l142@psgitech.ac.in' }),
      }),
    });

    // Change temporary PH1 password first
    const chPw = await adminClient.request('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword: 'PH1', newPassword: 'AdminStrong#2026' }),
    });
    expect(chPw.status).toBe(200);

    // Without valid password, admin-account update is rejected
    const noReauth = await adminClient.request('/api/auth/admin-account', {
      method: 'PATCH',
      body: JSON.stringify({ displayName: 'Master Admin', username: 'acph_admin', currentPassword: 'wrong' }),
    });
    expect(noReauth.status).toBe(403);

    // With valid password, displayName & local username update while googleEmail stays 24l142@psgitech.ac.in
    const ok = await adminClient.request('/api/auth/admin-account', {
      method: 'PATCH',
      body: JSON.stringify({ displayName: 'Master Admin', username: 'acph_admin', currentPassword: 'AdminStrong#2026' }),
    });
    expect(ok.status).toBe(200);
    expect(ok.data.user.displayName).toBe('Master Admin');
    expect(ok.data.user.username).toBe('acph_admin');
    expect(ok.data.user.googleEmail).toBe('24l142@psgitech.ac.in');
  });

  it('enforces global uniqueness, healer authorization, reauthorisation, revocation, and patient cross-role isolation', async () => {
    const admin = new CookieClient(baseUrl, 'admin');
    await admin.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'admin',
        credential: makeToken({ sub: 'sub-admin-1', email: '24l142@psgitech.ac.in' }),
      }),
    });

    // Cannot assign Admin Google email to a healer
    const reservedRes = await admin.request('/api/admin/healers', {
      method: 'POST',
      body: JSON.stringify({
        username: 'healer_reserved',
        password: 'HealerPass#1',
        displayName: 'Reserved Test',
        googleEmail: '24l142@psgitech.ac.in',
        phone: '9876511110',
        countryCode: '+91',
      }),
    });
    expect(reservedRes.status).toBe(409);

    // Create Healer 1 with authorised Google email & phone
    const h1Res = await admin.request('/api/admin/healers', {
      method: 'POST',
      body: JSON.stringify({
        username: 'healer_one',
        password: 'HealerPass#1',
        displayName: 'Healer One',
        googleEmail: 'HealerOne@gmail.com',
        phone: '9876511111',
        countryCode: '+91',
        mustChangePassword: false,
      }),
    });
    expect(h1Res.status).toBe(201);
    expect(h1Res.data.healer.googleEmail).toBe('healerone@gmail.com');
    expect(h1Res.data.healer.googleLinked).toBe(false);
    const healerId = h1Res.data.healer.id as string;
    const h1Token = h1Res.data.verificationToken as string;

    // Complete Healer 1 Email + Phone OTP verification
    await new CookieClient(baseUrl).request('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: h1Token, targetType: 'email', code: lastCodeFor('healerone@gmail.com', 'email') }),
    });
    await new CookieClient(baseUrl).request('/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: h1Token, targetType: 'phone', channel: 'sms' }),
    });
    const h1Verified = await new CookieClient(baseUrl).request('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: h1Token, targetType: 'phone', code: lastCodeFor('+919876511111', 'sms') }),
    });
    expect(h1Verified.data.activated).toBe(true);

    // Duplicate Google email across another healer must fail
    const hDupRes = await admin.request('/api/admin/healers', {
      method: 'POST',
      body: JSON.stringify({
        username: 'healer_dup',
        password: 'HealerPass#1',
        displayName: 'Healer Dup',
        googleEmail: 'healerone@gmail.com',
        phone: '9876511112',
        countryCode: '+91',
      }),
    });
    expect(hDupRes.status).toBe(409);

    // Unauthorised Google account rejected
    const unauth = await new CookieClient(baseUrl, 'healer').request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'healer',
        credential: makeToken({ sub: 'sub-stranger', email: 'stranger@gmail.com' }),
      }),
    });
    expect(unauth.status).toBe(403);
    expect(unauth.data.error).toBe('This Google account has not been authorised by ACPH.');

    // Healer 1 signs in with Google -> links sub-healer-1
    const healerClient = new CookieClient(baseUrl, 'healer');
    const hLogin = await healerClient.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'healer',
        credential: makeToken({ sub: 'sub-healer-1', email: 'healerone@gmail.com' }),
      }),
    });
    expect(hLogin.status).toBe(200);
    expect(hLogin.data.user.googleLinked).toBe(true);

    // Healer 1 cannot access Admin portal
    const hToAdmin = await new CookieClient(baseUrl, 'admin').request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'admin',
        credential: makeToken({ sub: 'sub-healer-1', email: 'healerone@gmail.com' }),
      }),
    });
    expect(hToAdmin.status).toBe(403);
    expect(hToAdmin.data.error).toBe('This Google account is not authorised for Admin access.');

    // Healer 1 creates a patient record and authorises patient1@gmail.com
    const recRes = await healerClient.request('/api/records', {
      method: 'POST',
      body: JSON.stringify({
        record: {
          id: 'rec_test_1',
          patientSection: { patientName: 'Alice Patient', symptom1: 'Migraine' },
          healingDetails: 'Pranic Psychotherapy',
        },
      }),
    });
    expect(recRes.status).toBe(201);
    const recordId = recRes.data.meta.id as string;

    // Cannot assign healerone@gmail.com to a patient (global uniqueness!)
    const clashPatient = await healerClient.request(`/api/records/${recordId}/patient-account`, {
      method: 'POST',
      body: JSON.stringify({ googleEmail: 'healerone@gmail.com', phone: '9876511120', countryCode: '+91' }),
    });
    expect(clashPatient.status).toBe(409);

    // Assign patient1@gmail.com (Google-only, no manual username/password needed)
    const ptAuth = await healerClient.request(`/api/records/${recordId}/patient-account`, {
      method: 'POST',
      body: JSON.stringify({ googleEmail: 'patient1@gmail.com', phone: '9876511121', countryCode: '+91' }),
    });
    expect(ptAuth.status).toBe(201);
    expect(ptAuth.data.patientAccount.googleEmail).toBe('patient1@gmail.com');

    // Complete Patient 1 Phone OTP verification
    const ptToken = ptAuth.data.verificationToken as string;
    await new CookieClient(baseUrl).request('/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: ptToken, targetType: 'phone', channel: 'sms' }),
    });
    const ptVer = await new CookieClient(baseUrl).request('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: ptToken, targetType: 'phone', code: lastCodeFor('+919876511121', 'sms') }),
    });
    expect(ptVer.data.activated).toBe(true);

    // Patient trying Healer Login gets exact role-mismatch message
    const ptWrongPortal = await new CookieClient(baseUrl, 'healer').request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'healer',
        credential: makeToken({ sub: 'sub-pt-1', email: 'patient1@gmail.com' }),
      }),
    });
    expect(ptWrongPortal.status).toBe(403);
    expect(ptWrongPortal.data.error).toBe('This Google account is registered as a Patient account. Please use Patient Login.');

    // Patient signs in via Patient Login with Google
    const ptClient = new CookieClient(baseUrl, 'patient');
    const ptLogin = await ptClient.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'patient',
        credential: makeToken({ sub: 'sub-pt-1', email: 'patient1@gmail.com' }),
      }),
    });
    expect(ptLogin.status).toBe(200);
    expect(ptLogin.data.user.role).toBe('patient');

    // Patient can read & update own details, while healer-controlled fields stay intact
    const ptRec = await ptClient.request('/api/patient/record');
    expect(ptRec.status).toBe(200);
    expect(ptRec.data.meta.id).toBe(recordId);

    const ptSave = await ptClient.request(`/api/records/${recordId}`, {
      method: 'PUT',
      body: JSON.stringify({
        record: {
          ...ptRec.data.record,
          patientSection: { ...ptRec.data.record.patientSection, age: '34' },
          healingDetails: 'TAMPERED_BY_PATIENT',
        },
        expectedVersion: ptRec.data.meta.version,
      }),
    });
    expect(ptSave.status).toBe(200);
    expect(ptSave.data.record.patientSection.age).toBe('34');
    expect(ptSave.data.record.healingDetails).toBe('Pranic Psychotherapy');

    // Changing patient Google email preserves record & data, revokes old sub
    const ptEmailChange = await healerClient.request(`/api/records/${recordId}/patient-account`, {
      method: 'POST',
      body: JSON.stringify({ googleEmail: 'patient1.new@gmail.com' }),
    });
    expect(ptEmailChange.status).toBe(200);
    expect(ptEmailChange.data.patientAccount.googleLinked).toBe(false);

    // Old patient Google account is rejected
    const oldPtLogin = await new CookieClient(baseUrl, 'patient').request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'patient',
        credential: makeToken({ sub: 'sub-pt-1', email: 'patient1@gmail.com' }),
      }),
    });
    expect(oldPtLogin.status).toBe(403);

    // Old patient session is invalidated
    const oldSessionCheck = await ptClient.request('/api/patient/record');
    expect(oldSessionCheck.status).toBe(401);

    // Revoking healer access blocks healer Google login
    const revokeRes = await admin.request(`/api/admin/healers/${healerId}/revoke-google`, { method: 'POST', body: JSON.stringify({}) });
    expect(revokeRes.status).toBe(200);
    const revokedLogin = await new CookieClient(baseUrl, 'healer').request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'healer',
        credential: makeToken({ sub: 'sub-healer-1', email: 'healerone@gmail.com' }),
      }),
    });
    expect(revokedLogin.status).toBe(403);
    expect(revokedLogin.data.error).toBe('Your account is currently inactive. Please contact your Admin.');
  });

  it('supports single-use invitation activation with Google Sign-In', async () => {
    const admin = new CookieClient(baseUrl, 'admin');
    await admin.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'admin',
        credential: makeToken({ sub: 'sub-admin-1', email: '24l142@psgitech.ac.in' }),
      }),
    });
    const recRes = await admin.request('/api/records', {
      method: 'POST',
      body: JSON.stringify({
        record: { id: 'rec_test_invite_1', patientSection: { patientName: 'Invite Patient' } },
      }),
    });
    expect(recRes.status).toBe(201);
    const recordId = recRes.data.meta.id as string;
    const invRes = await admin.request(`/api/records/${recordId}/invitations`, { method: 'POST' });
    expect(invRes.status).toBe(201);
    const code = invRes.data.invitation.code as string;

    const ptClient = new CookieClient(baseUrl, 'patient');
    const actRes = await ptClient.request('/api/invitations/activate-google', {
      method: 'POST',
      body: JSON.stringify({
        patientName: 'Invite Patient',
        code,
        phone: '9876511130',
        countryCode: '+91',
        credential: makeToken({ sub: 'sub-invite-pt', email: 'invited.pt@gmail.com' }),
      }),
    });
    expect(actRes.status).toBe(201);
    expect(actRes.data.recordId).toBe(recordId);
    expect(actRes.data.verificationRequired).toBe(true);
    expect(actRes.data.verification.phoneMasked).toContain('1130');

    // Reusing the same invitation fails
    const reuseRes = await new CookieClient(baseUrl, 'patient').request('/api/invitations/activate-google', {
      method: 'POST',
      body: JSON.stringify({
        patientName: 'Invite Patient',
        code,
        credential: makeToken({ sub: 'sub-invite-pt-2', email: 'invited.pt2@gmail.com' }),
      }),
    });
    expect(reuseRes.status).toBe(410);
  });
});
