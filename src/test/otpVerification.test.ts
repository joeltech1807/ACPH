import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
// @ts-ignore JS server module without declaration file
import { openStore } from '../../server/db.mjs';
// @ts-ignore JS server module without declaration file
import { createApiHandler } from '../../server/routes.mjs';

function makeToken(claims: Record<string, unknown>): string {
  return `mock-google-id-token.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.sig`;
}

async function mockGoogleVerifier(idToken: string, clientId: string) {
  const parts = idToken.split('.');
  if (parts.length !== 3 || parts[0] !== 'mock-google-id-token') throw new Error('Bad mock token');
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
      if (!val || /Max-Age=0/i.test(sc)) this.cookies.delete(name);
      else this.cookies.set(name, val);
    }
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  }
}

describe('Mandatory Google Email OTP Verification (Resend)', () => {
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
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    await db.close();
    if (prevClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = prevClientId;
    if (prevAdminEmail === undefined) delete process.env.ADMIN_GOOGLE_EMAIL;
    else process.env.ADMIN_GOOGLE_EMAIL = prevAdminEmail;
  });

  it('enforces Admin-only exemption and mandatory Email OTP for Healers before login', async () => {
    const admin = new CookieClient(baseUrl, 'admin');
    const adminLogin = await admin.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'admin',
        credential: makeToken({ sub: 'sub-admin-otp', email: '24l142@psgitech.ac.in' }),
      }),
    });
    expect(adminLogin.status).toBe(200);
    expect(adminLogin.data.user.accountStatus).toBe('ACTIVE');

    const chAdminPw = await admin.request('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword: 'PH1', newPassword: 'AdminStrong#2026' }),
    });
    expect(chAdminPw.status).toBe(200);

    // Admin creates Healer 1 -> auto-sends Email OTP, status = PENDING_VERIFICATION
    const createH1 = await admin.request('/api/admin/healers', {
      method: 'POST',
      body: JSON.stringify({
        username: 'otp_healer_1',
        password: 'HealerPass#1',
        displayName: 'OTP Healer One',
        googleEmail: 'otphealer1@gmail.com',
        mustChangePassword: false,
      }),
    });
    expect(createH1.status).toBe(201);
    expect(createH1.data.emailOtpSent).toBe(true);
    expect(createH1.data.healer.accountStatus).toBe('PENDING_VERIFICATION');
    expect(createH1.data.healer.emailVerified).toBe(false);
    const vToken1 = createH1.data.verificationToken as string;
    const healerId1 = createH1.data.healer.id as string;

    // Attempt login before email verification -> must fail
    const prePw = await new CookieClient(baseUrl, 'healer').request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'otp_healer_1', password: 'HealerPass#1', portalRole: 'healer' }),
    });
    expect(prePw.status).toBe(403);
    expect(prePw.data.error).toBe('Your email address has not been verified. Please complete email verification before logging in.');
    expect(prePw.data.code).toBe('VERIFICATION_REQUIRED');

    const preGoogle = await new CookieClient(baseUrl, 'healer').request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ portalRole: 'healer', credential: makeToken({ sub: 'sub-h-otp-1', email: 'otphealer1@gmail.com' }) }),
    });
    expect(preGoogle.status).toBe(403);
    expect(preGoogle.data.code).toBe('VERIFICATION_REQUIRED');

    // Verify email OTP -> account immediately becomes ACTIVE (no phone verification required)
    const emailOtp = lastCodeFor('otphealer1@gmail.com', 'email');
    expect(emailOtp).toMatch(/^\d{6}$/);
    const vEmail = await new CookieClient(baseUrl).request('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: vToken1, targetType: 'email', code: emailOtp }),
    });
    expect(vEmail.status).toBe(200);
    expect(vEmail.data.activated).toBe(true);
    expect(vEmail.data.verification.emailVerified).toBe(true);
    expect(vEmail.data.verification.accountStatus).toBe('ACTIVE');

    // Now username/password AND authorised Google login both succeed
    const okPw = await new CookieClient(baseUrl, 'healer').request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'otp_healer_1', password: 'HealerPass#1', portalRole: 'healer' }),
    });
    expect(okPw.status).toBe(200);
    expect(okPw.data.user.accountStatus).toBe('ACTIVE');

    const okGoogle = await new CookieClient(baseUrl, 'healer').request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ portalRole: 'healer', credential: makeToken({ sub: 'sub-h-otp-1', email: 'otphealer1@gmail.com' }) }),
    });
    expect(okGoogle.status).toBe(200);

    // Changing healer Google email resets email verification & Google sub
    const chEmail = await admin.request(`/api/admin/healers/${healerId1}`, {
      method: 'PATCH',
      body: JSON.stringify({ googleEmail: 'otphealer1.new@gmail.com' }),
    });
    expect(chEmail.status).toBe(200);
    expect(chEmail.data.healer.emailVerified).toBe(false);
    expect(chEmail.data.healer.googleLinked).toBe(false);

    const blockedAfterEmailChange = await new CookieClient(baseUrl, 'healer').request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'otp_healer_1', password: 'HealerPass#1', portalRole: 'healer' }),
    });
    expect(blockedAfterEmailChange.status).toBe(403);
    expect(blockedAfterEmailChange.data.code).toBe('VERIFICATION_REQUIRED');

    // Disabling healer blocks login with inactive message
    await admin.request(`/api/admin/healers/${healerId1}`, {
      method: 'PATCH',
      body: JSON.stringify({ active: false }),
    });
    const disabledLogin = await new CookieClient(baseUrl, 'healer').request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'otp_healer_1', password: 'HealerPass#1', portalRole: 'healer' }),
    });
    expect(disabledLogin.status).toBe(403);
    expect(disabledLogin.data.error).toBe('Your account is currently inactive. Please contact your Admin.');
  });

  it('activates Patients without phone verification and enforces Email OTP security (cooldown, lockout, concurrency, tampered tokens)', async () => {
    const admin = new CookieClient(baseUrl, 'admin');
    await admin.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'admin',
        credential: makeToken({ sub: 'sub-admin-otp', email: '24l142@psgitech.ac.in' }),
      }),
    });

    // Patient created with Google email activates immediately (no phone OTP required)
    const recRes = await admin.request('/api/records', {
      method: 'POST',
      body: JSON.stringify({ record: { id: 'rec_no_phone_otp', patientSection: { patientName: 'No Phone OTP Patient' } } }),
    });
    expect(recRes.status).toBe(201);
    const ptCreate = await admin.request('/api/records/rec_no_phone_otp/patient-account', {
      method: 'POST',
      body: JSON.stringify({ googleEmail: 'nophonept@gmail.com' }),
    });
    expect(ptCreate.status).toBe(201);
    expect(ptCreate.data.patientAccount.accountStatus).toBe('ACTIVE');

    const ptClient = new CookieClient(baseUrl, 'patient');
    const ptLogin = await ptClient.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ portalRole: 'patient', credential: makeToken({ sub: 'sub-np-pt', email: 'nophonept@gmail.com' }) }),
    });
    expect(ptLogin.status).toBe(200);

    // Healer Email OTP security tests: cooldown, tampered token, concurrency, reuse, and 5-attempt lockout
    const hSec = await admin.request('/api/admin/healers', {
      method: 'POST',
      body: JSON.stringify({
        username: 'otp_sec_healer',
        password: 'HealerPass#1',
        displayName: 'OTP Sec Healer',
        googleEmail: 'otpsec@gmail.com',
      }),
    });
    const vToken = hSec.data.verificationToken as string;

    // Resend cooldown enforced on immediate resend
    const resendSoon = await new CookieClient(baseUrl).request('/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: vToken, targetType: 'email' }),
    });
    expect(resendSoon.status).toBe(429);

    // Tampered verification token rejected
    const tampered = await new CookieClient(baseUrl).request('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: `${vToken}tampered`, targetType: 'email', code: '123456' }),
    });
    expect(tampered.status).toBe(401);

    // 5 wrong attempts on email OTP -> lockout
    for (let i = 0; i < 4; i++) {
      const bad = await new CookieClient(baseUrl).request('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ verificationToken: vToken, targetType: 'email', code: '000000' }),
      });
      expect(bad.status).toBe(400);
    }
    const fifth = await new CookieClient(baseUrl).request('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: vToken, targetType: 'email', code: '000000' }),
    });
    expect(fifth.status).toBe(429);

    // Concurrent verification on a fresh healer email OTP -> only 1 succeeds!
    const hConc = await admin.request('/api/admin/healers', {
      method: 'POST',
      body: JSON.stringify({
        username: 'otp_conc_healer',
        password: 'HealerPass#1',
        displayName: 'OTP Conc Healer',
        googleEmail: 'otpconc@gmail.com',
      }),
    });
    const concTok = hConc.data.verificationToken as string;
    const validEmailCode = lastCodeFor('otpconc@gmail.com', 'email');
    const [r1, r2] = await Promise.all([
      new CookieClient(baseUrl).request('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ verificationToken: concTok, targetType: 'email', code: validEmailCode }),
      }),
      new CookieClient(baseUrl).request('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ verificationToken: concTok, targetType: 'email', code: validEmailCode }),
      }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([200, 400]);

    // Reused OTP fails
    const reuse = await new CookieClient(baseUrl).request('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: concTok, targetType: 'email', code: validEmailCode }),
    });
    expect(reuse.status).toBe(400);
  });
});
