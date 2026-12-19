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

describe('Mandatory Email & Phone OTP Verification', () => {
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

  it('enforces Admin-only exemption and mandatory Email + Phone OTP for Healers', async () => {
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

    // Clear initial temporary PH1 password requirement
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
        phone: '9876500001',
        countryCode: '+91',
        mustChangePassword: false,
      }),
    });
    expect(createH1.status).toBe(201);
    expect(createH1.data.emailOtpSent).toBe(true);
    expect(createH1.data.healer.accountStatus).toBe('PENDING_VERIFICATION');
    expect(createH1.data.healer.emailVerified).toBe(false);
    expect(createH1.data.healer.phoneVerified).toBe(false);
    const vToken1 = createH1.data.verificationToken as string;
    const healerId1 = createH1.data.healer.id as string;

    // Attempt login before verification -> must fail
    const prePw = await new CookieClient(baseUrl, 'healer').request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'otp_healer_1', password: 'HealerPass#1', portalRole: 'healer' }),
    });
    expect(prePw.status).toBe(403);
    expect(prePw.data.error).toBe('Your account is awaiting email and phone verification.');
    expect(prePw.data.code).toBe('VERIFICATION_REQUIRED');

    const preGoogle = await new CookieClient(baseUrl, 'healer').request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ portalRole: 'healer', credential: makeToken({ sub: 'sub-h-otp-1', email: 'otphealer1@gmail.com' }) }),
    });
    expect(preGoogle.status).toBe(403);
    expect(preGoogle.data.error).toBe('Your account is awaiting email and phone verification.');

    // Verify email ONLY -> login still fails with phone verification message
    const emailOtp = lastCodeFor('otphealer1@gmail.com', 'email');
    expect(emailOtp).toMatch(/^\d{6}$/);
    const vEmail = await new CookieClient(baseUrl).request('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: vToken1, targetType: 'email', code: emailOtp }),
    });
    expect(vEmail.status).toBe(200);
    expect(vEmail.data.activated).toBe(false);
    expect(vEmail.data.verification.emailVerified).toBe(true);
    expect(vEmail.data.verification.phoneVerified).toBe(false);

    const emailOnlyLogin = await new CookieClient(baseUrl, 'healer').request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'otp_healer_1', password: 'HealerPass#1', portalRole: 'healer' }),
    });
    expect(emailOnlyLogin.status).toBe(403);
    expect(emailOnlyLogin.data.error).toBe('Your phone number has not been verified. Please complete phone verification before logging in.');

    // Send & verify Phone OTP via SMS -> account becomes ACTIVE
    const sendSms = await new CookieClient(baseUrl).request('/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: vToken1, targetType: 'phone', channel: 'sms' }),
    });
    expect(sendSms.status).toBe(200);
    const phoneOtp = lastCodeFor('+919876500001', 'sms');
    const vPhone = await new CookieClient(baseUrl).request('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: vToken1, targetType: 'phone', code: phoneOtp }),
    });
    expect(vPhone.status).toBe(200);
    expect(vPhone.data.activated).toBe(true);
    expect(vPhone.data.verification.accountStatus).toBe('ACTIVE');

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

    // Wrong Google account rejected
    const wrongGoogle = await new CookieClient(baseUrl, 'healer').request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ portalRole: 'healer', credential: makeToken({ sub: 'sub-other', email: 'other@gmail.com' }) }),
    });
    expect(wrongGoogle.status).toBe(403);

    // Changing healer phone resets phone verification & blocks login
    const chPhone = await admin.request(`/api/admin/healers/${healerId1}`, {
      method: 'PATCH',
      body: JSON.stringify({ phone: '9876500002', countryCode: '+91' }),
    });
    expect(chPhone.status).toBe(200);
    expect(chPhone.data.healer.phoneVerified).toBe(false);
    expect(chPhone.data.healer.accountStatus).toBe('PENDING_VERIFICATION');

    const blockedAfterPhoneChange = await new CookieClient(baseUrl, 'healer').request('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username: 'otp_healer_1', password: 'HealerPass#1', portalRole: 'healer' }),
    });
    expect(blockedAfterPhoneChange.status).toBe(403);
    expect(blockedAfterPhoneChange.data.error).toBe('Your phone number has not been verified. Please complete phone verification before logging in.');

    // Changing healer email resets email verification & Google sub
    const chEmail = await admin.request(`/api/admin/healers/${healerId1}`, {
      method: 'PATCH',
      body: JSON.stringify({ googleEmail: 'otphealer1.new@gmail.com' }),
    });
    expect(chEmail.status).toBe(200);
    expect(chEmail.data.healer.emailVerified).toBe(false);
    expect(chEmail.data.healer.googleLinked).toBe(false);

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

  it('enforces phone-only OTP (SMS and WhatsApp) for Patients, global phone uniqueness, and record isolation', async () => {
    const admin = new CookieClient(baseUrl, 'admin');
    await admin.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'admin',
        credential: makeToken({ sub: 'sub-admin-otp', email: '24l142@psgitech.ac.in' }),
      }),
    });

    // Global phone uniqueness: cannot reuse healer phone +919876500002
    const recRes = await admin.request('/api/records', {
      method: 'POST',
      body: JSON.stringify({ record: { id: 'rec_otp_pt_1', patientSection: { patientName: 'OTP Patient 1' } } }),
    });
    expect(recRes.status).toBe(201);

    const dupPhoneRes = await admin.request('/api/records/rec_otp_pt_1/patient-account', {
      method: 'POST',
      body: JSON.stringify({ googleEmail: 'otppt1@gmail.com', phone: '9876500002', countryCode: '+91' }),
    });
    expect(dupPhoneRes.status).toBe(409);

    const ptCreate = await admin.request('/api/records/rec_otp_pt_1/patient-account', {
      method: 'POST',
      body: JSON.stringify({ googleEmail: 'otppt1@gmail.com', phone: '9876500010', countryCode: '+91' }),
    });
    expect(ptCreate.status).toBe(201);
    const ptToken = ptCreate.data.verificationToken as string;

    // Patients cannot request Email OTP
    const ptEmailOtp = await new CookieClient(baseUrl).request('/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: ptToken, targetType: 'email' }),
    });
    expect(ptEmailOtp.status).toBe(400);

    // Patient login before phone verification fails
    const prePtLogin = await new CookieClient(baseUrl, 'patient').request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ portalRole: 'patient', credential: makeToken({ sub: 'sub-pt-otp-1', email: 'otppt1@gmail.com' }) }),
    });
    expect(prePtLogin.status).toBe(403);
    expect(prePtLogin.data.error).toBe('Please verify your registered phone number before accessing your patient account.');

    // Verify Patient 1 via WhatsApp OTP
    const sendWa = await new CookieClient(baseUrl).request('/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: ptToken, targetType: 'phone', channel: 'whatsapp' }),
    });
    expect(sendWa.status).toBe(200);
    const waCode = lastCodeFor('+919876500010', 'whatsapp');
    const vWa = await new CookieClient(baseUrl).request('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: ptToken, targetType: 'phone', code: waCode }),
    });
    expect(vWa.status).toBe(200);
    expect(vWa.data.activated).toBe(true);
    expect(vWa.data.message).toBe('Your phone number has been successfully verified.');

    // Patient 1 can now sign in with Google & access own record
    const ptClient = new CookieClient(baseUrl, 'patient');
    const okPtLogin = await ptClient.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ portalRole: 'patient', credential: makeToken({ sub: 'sub-pt-otp-1', email: 'otppt1@gmail.com' }) }),
    });
    expect(okPtLogin.status).toBe(200);

    // Create a second record; Patient 1 cannot read it
    await admin.request('/api/records', {
      method: 'POST',
      body: JSON.stringify({ record: { id: 'rec_otp_pt_2', patientSection: { patientName: 'OTP Patient 2' } } }),
    });
    const crossRead = await ptClient.request('/api/records/rec_otp_pt_2');
    expect(crossRead.status).toBe(404);

    // Changing patient phone resets phoneVerified while preserving record
    const chPtPhone = await admin.request('/api/records/rec_otp_pt_1/patient-account', {
      method: 'POST',
      body: JSON.stringify({ phone: '9876500011', countryCode: '+91' }),
    });
    expect(chPtPhone.status).toBe(200);
    expect(chPtPhone.data.patientAccount.phoneVerified).toBe(false);
    expect((await ptClient.request('/api/patient/record')).status).toBe(401);
  });

  it('enforces OTP security: cooldown, max 5 attempts lockout, single-use, concurrency, and tampered tokens', async () => {
    const admin = new CookieClient(baseUrl, 'admin');
    await admin.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'admin',
        credential: makeToken({ sub: 'sub-admin-otp', email: '24l142@psgitech.ac.in' }),
      }),
    });

    const hSec = await admin.request('/api/admin/healers', {
      method: 'POST',
      body: JSON.stringify({
        username: 'otp_sec_healer',
        password: 'HealerPass#1',
        displayName: 'OTP Sec Healer',
        googleEmail: 'otpsec@gmail.com',
        phone: '9876500099',
        countryCode: '+91',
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

    // Concurrent verification with the same valid SMS OTP -> only 1 succeeds!
    await new CookieClient(baseUrl).request('/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: vToken, targetType: 'phone', channel: 'sms' }),
    });
    const validSmsCode = lastCodeFor('+919876500099', 'sms');
    const [r1, r2] = await Promise.all([
      new CookieClient(baseUrl).request('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ verificationToken: vToken, targetType: 'phone', code: validSmsCode }),
      }),
      new CookieClient(baseUrl).request('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ verificationToken: vToken, targetType: 'phone', code: validSmsCode }),
      }),
    ]);
    const statuses = [r1.status, r2.status].sort();
    expect(statuses).toEqual([200, 400]);

    // Reused OTP fails
    const reuse = await new CookieClient(baseUrl).request('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: vToken, targetType: 'phone', code: validSmsCode }),
    });
    expect(reuse.status).toBe(400);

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
  });

  it('supports both Google Sign-In and Phone Number OTP for the same Patient account, plus manual WhatsApp Click-to-Chat', async () => {
    const admin = new CookieClient(baseUrl, 'admin');
    await admin.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({
        portalRole: 'admin',
        credential: makeToken({ sub: 'sub-admin-otp', email: '24l142@psgitech.ac.in' }),
      }),
    });

    const rec = await admin.request('/api/records', {
      method: 'POST',
      body: JSON.stringify({
        record: { id: 'ACPH-001', patientSection: { patientName: 'John' } },
      }),
    });
    expect(rec.status).toBe(201);

    const ptCreate = await admin.request('/api/records/ACPH-001/patient-account', {
      method: 'POST',
      body: JSON.stringify({ googleEmail: 'john.dual@gmail.com', phone: '9876543210', countryCode: '+91' }),
    });
    expect(ptCreate.status).toBe(201);
    const ptUserId = ptCreate.data.patientAccount.id as string;
    const vToken = ptCreate.data.verificationToken as string;

    // Unverified phone blocks BOTH Google Sign-In and Phone Login
    const blockedGoogle = await new CookieClient(baseUrl, 'patient').request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ portalRole: 'patient', credential: makeToken({ sub: 'sub-john', email: 'john.dual@gmail.com' }) }),
    });
    expect(blockedGoogle.status).toBe(403);
    expect(blockedGoogle.data.error).toBe('Please verify your registered phone number before accessing your patient account.');

    const blockedPhone = await new CookieClient(baseUrl, 'patient').request('/api/auth/patient/phone/start', {
      method: 'POST',
      body: JSON.stringify({ phone: '9876543210', countryCode: '+91' }),
    });
    expect(blockedPhone.status).toBe(403);
    expect(blockedPhone.data.error).toBe('Please verify your registered phone number before accessing your patient account.');

    // Verify phone once
    await new CookieClient(baseUrl).request('/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: vToken, targetType: 'phone', channel: 'sms' }),
    });
    const verRes = await new CookieClient(baseUrl).request('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: vToken, targetType: 'phone', code: lastCodeFor('+919876543210', 'sms') }),
    });
    expect(verRes.status).toBe(200);

    // Wrong Google email rejected with exact message
    const wrongGoogle = await new CookieClient(baseUrl, 'patient').request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ portalRole: 'patient', credential: makeToken({ sub: 'sub-wrong', email: 'notjohn@gmail.com' }) }),
    });
    expect(wrongGoogle.status).toBe(403);
    expect(wrongGoogle.data.error).toBe(
      'This Google account is not authorised for this patient record. Please use your registered Google account or contact your healer.',
    );

    // Wrong phone rejected without leaking patient data
    const wrongPhone = await new CookieClient(baseUrl, 'patient').request('/api/auth/patient/phone/start', {
      method: 'POST',
      body: JSON.stringify({ phone: '9999900000', countryCode: '+91' }),
    });
    expect(wrongPhone.status).toBe(404);
    expect(JSON.stringify(wrongPhone.data)).not.toContain('John');

    // Method 1: Google Sign-In
    const ptGoogleClient = new CookieClient(baseUrl, 'patient');
    const okGoogle = await ptGoogleClient.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ portalRole: 'patient', credential: makeToken({ sub: 'sub-john', email: 'john.dual@gmail.com' }) }),
    });
    expect(okGoogle.status).toBe(200);
    expect(okGoogle.data.user.id).toBe(ptUserId);
    expect((await ptGoogleClient.request('/api/patient/record')).data.meta.id).toBe('ACPH-001');

    // Method 2: Phone Number + OTP Login (resolves to SAME user.id and SAME ACPH-001 record)
    const ptPhoneClient = new CookieClient(baseUrl, 'patient');
    const startPhone = await ptPhoneClient.request('/api/auth/patient/phone/start', {
      method: 'POST',
      body: JSON.stringify({ phone: '9876543210', countryCode: '+91', channel: 'whatsapp' }),
    });
    expect(startPhone.status).toBe(200);
    const chToken = startPhone.data.challengeToken as string;
    const loginOtp = lastCodeFor('+919876543210', 'whatsapp');

    // Incorrect OTP fails
    const badOtp = await ptPhoneClient.request('/api/auth/patient/phone/verify', {
      method: 'POST',
      body: JSON.stringify({ challengeToken: chToken, code: '000000' }),
    });
    expect(badOtp.status).toBe(400);

    // Valid OTP succeeds and opens ACPH-001
    const okPhone = await ptPhoneClient.request('/api/auth/patient/phone/verify', {
      method: 'POST',
      body: JSON.stringify({ challengeToken: chToken, code: loginOtp }),
    });
    expect(okPhone.status).toBe(200);
    expect(okPhone.data.user.id).toBe(ptUserId);
    expect((await ptPhoneClient.request('/api/patient/record')).data.meta.id).toBe('ACPH-001');

    // Reused OTP fails
    const reuseOtp = await new CookieClient(baseUrl, 'patient').request('/api/auth/patient/phone/verify', {
      method: 'POST',
      body: JSON.stringify({ challengeToken: chToken, code: loginOtp }),
    });
    expect(reuseOtp.status).toBe(400);

    // Zero-cost manual WhatsApp mode on an isolated server without otpSender
    const manualHandler = createApiHandler(db, { googleVerifier: mockGoogleVerifier });
    const manualServer = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1');
      await manualHandler(req, res, url);
    });
    await new Promise<void>((resolve) => manualServer.listen(0, '127.0.0.1', resolve));
    const manualUrl = `http://127.0.0.1:${(manualServer.address() as AddressInfo).port}`;
    try {
      const mAdmin = new CookieClient(manualUrl, 'admin');
      await mAdmin.request('/api/auth/google', {
        method: 'POST',
        body: JSON.stringify({ portalRole: 'admin', credential: makeToken({ sub: 'sub-admin-otp', email: '24l142@psgitech.ac.in' }) }),
      });
      await new Promise((r) => setTimeout(r, 10));
      // Use a fresh phone number for manual WhatsApp test so cooldown doesn't collide
      const recM = await mAdmin.request('/api/records', {
        method: 'POST',
        body: JSON.stringify({ record: { id: 'ACPH-MANUAL', patientSection: { patientName: 'Manual WA Patient' } } }),
      });
      expect(recM.status).toBe(201);
      const ptM = await mAdmin.request('/api/records/ACPH-MANUAL/patient-account', {
        method: 'POST',
        body: JSON.stringify({ googleEmail: 'manual.wa@gmail.com', phone: '9876543299', countryCode: '+91' }),
      });
      expect(ptM.status).toBe(201);
      const vTokM = ptM.data.verificationToken as string;

      // Patient requests WhatsApp OTP -> zero-cost manual_whatsapp mode, NO code in response!
      const mSend = await new CookieClient(manualUrl).request('/api/auth/otp/send', {
        method: 'POST',
        body: JSON.stringify({ verificationToken: vTokM, targetType: 'phone', channel: 'whatsapp' }),
      });
      expect(mSend.status).toBe(200);
      expect(mSend.data.deliveryMode).toBe('manual_whatsapp');
      expect(JSON.stringify(mSend.data)).not.toMatch(/\b\d{6}\b/);

      // Owner fetches Click-to-Chat WhatsApp URL
      const ownerWa = await mAdmin.request('/api/records/ACPH-MANUAL/patient-manual-otp');
      expect(ownerWa.status).toBe(200);
      expect(ownerWa.data.pending).toBe(true);
      expect(ownerWa.data.whatsappUrl).toContain('https://wa.me/919876543299');
      const decodedText = decodeURIComponent(String(ownerWa.data.whatsappUrl));
      const otpMatch = decodedText.match(/\b(\d{6})\b/);
      expect(otpMatch).not.toBeNull();

      // Patient verifies with that code
      const mVerify = await new CookieClient(manualUrl).request('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ verificationToken: vTokM, targetType: 'phone', code: otpMatch![1] }),
      });
      expect(mVerify.status).toBe(200);
      expect(mVerify.data.activated).toBe(true);
    } finally {
      await new Promise<void>((resolve, reject) => manualServer.close((err) => (err ? reject(err) : resolve())));
    }
  });
});
