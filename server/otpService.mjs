import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { appendFileSync } from 'node:fs';
import nodemailer from 'nodemailer';
import { sha256 } from './auth.mjs';

function recordTestOtpIfEnabled(target, channel, code) {
  if (!isOtpTestMode()) return;
  const logPath = process.env.ACPH_OTP_TEST_LOG?.trim();
  if (!logPath) return;
  try {
    appendFileSync(logPath, `${JSON.stringify({ target, channel, code })}\n`, 'utf8');
  } catch {
    // Ignore test log write errors
  }
}

export const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
export const OTP_RESEND_COOLDOWN_MS = 60 * 1000; // 60 seconds
export const OTP_MAX_ATTEMPTS = 5;
export const OTP_LOCKOUT_MS = 15 * 60 * 1000; // 15 minutes
export const VERIFICATION_TOKEN_TTL_MS = 30 * 60 * 1000; // 30 minutes

export class OtpError extends Error {
  constructor(message, status = 400, code = 'OTP_ERROR', extra = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.extra = extra;
  }
}

export function isOtpTestMode() {
  return process.env.NODE_ENV !== 'production' && process.env.ACPH_OTP_TEST_MODE === '1';
}

export function getOtpProviderStatus() {
  const brevoConfigured = Boolean(process.env.BREVO_API_KEY?.trim());
  const gmailConfigured = Boolean(process.env.GMAIL_SMTP_USER?.trim() && process.env.GMAIL_SMTP_APP_PASSWORD?.trim());
  const resendConfigured = Boolean(process.env.RESEND_API_KEY?.trim() && process.env.OTP_FROM_EMAIL?.trim());
  const emailConfigured = brevoConfigured || gmailConfigured || resendConfigured;
  const twilioSid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const twilioToken = process.env.TWILIO_AUTH_TOKEN?.trim();
  const twilioSmsFrom = process.env.TWILIO_SMS_FROM?.trim() || process.env.TWILIO_MESSAGING_SERVICE_SID?.trim();
  const twilioVerifySid = process.env.TWILIO_VERIFY_SERVICE_SID?.trim();
  const smsConfigured = Boolean(twilioSid && twilioToken && (twilioSmsFrom || twilioVerifySid));
  const whatsappConfigured = Boolean(
    twilioSid &&
      twilioToken &&
      process.env.TWILIO_WHATSAPP_ENABLED === 'true' &&
      (process.env.TWILIO_WHATSAPP_FROM?.trim() || twilioVerifySid),
  );
  return {
    emailConfigured,
    smsConfigured,
    whatsappConfigured,
    testMode: isOtpTestMode(),
  };
}

/**
 * Normalizes a phone number + country code to strict E.164 format (e.g. +919876543210).
 * Rejects invalid formats.
 */
export function normalizePhoneE164(rawPhone, rawCountryCode = '+91') {
  const ccRaw = String(rawCountryCode ?? '+91').trim().replace(/[^\d+]/g, '');
  const countryCode = ccRaw.startsWith('+') ? ccRaw : `+${ccRaw}`;
  if (!/^\+\d{1,4}$/.test(countryCode)) {
    throw new OtpError('Please enter a valid country code (e.g. +91).', 400, 'INVALID_COUNTRY_CODE');
  }

  const trimmed = String(rawPhone ?? '').trim();
  if (!trimmed) {
    throw new OtpError('Phone number is required.', 400, 'PHONE_REQUIRED');
  }

  let e164 = '';
  if (trimmed.startsWith('+')) {
    e164 = `+${trimmed.slice(1).replace(/\D/g, '')}`;
  } else {
    let digits = trimmed.replace(/\D/g, '');
    if (digits.startsWith('0') && digits.length >= 10) {
      digits = digits.replace(/^0+/, '');
    }
    const ccDigits = countryCode.slice(1);
    if (digits.startsWith(ccDigits) && digits.length > 10) {
      e164 = `+${digits}`;
    } else {
      e164 = `${countryCode}${digits}`;
    }
  }

  if (!/^\+[1-9]\d{6,14}$/.test(e164)) {
    throw new OtpError('Please enter a valid mobile phone number.', 400, 'INVALID_PHONE');
  }

  return {
    countryCode,
    e164,
    masked: maskPhone(e164),
  };
}

export function maskEmail(email) {
  const norm = String(email ?? '').trim().toLowerCase();
  const at = norm.indexOf('@');
  if (at <= 0) return '***';
  const local = norm.slice(0, at);
  const domain = norm.slice(at + 1);
  const visible = local.length <= 2 ? local[0] : local.slice(0, 2);
  return `${visible}***@${domain}`;
}

export function maskPhone(e164) {
  const s = String(e164 ?? '').trim();
  if (!s) return '***';
  if (s.length <= 4) return '••••';
  const ccMatch = s.match(/^(\+\d{1,3})/);
  const prefix = ccMatch ? `${ccMatch[1]} ` : '';
  const tail = s.slice(-4);
  return `${prefix}••••••${tail}`;
}

function getOtpSecret() {
  return (
    process.env.OTP_HMAC_SECRET?.trim() ||
    process.env.CREDENTIAL_ENCRYPTION_KEY?.trim() ||
    process.env.DATABASE_URL?.trim() ||
    'acph-local-dev-otp-secret'
  );
}

/** Generates a cryptographically random 6-digit OTP string. */
export function generateSixDigitOtp() {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

export function hashOtpCode(challengeId, code) {
  return createHmac('sha256', getOtpSecret()).update(`${challengeId}:${String(code).trim()}`).digest('hex');
}

export function verifyOtpHash(challengeId, code, expectedHash) {
  const actual = hashOtpCode(challengeId, code);
  const aBuf = Buffer.from(actual, 'hex');
  const bBuf = Buffer.from(String(expectedHash ?? ''), 'hex');
  if (aBuf.length !== bBuf.length) return false;
  return timingSafeEqual(aBuf, bBuf);
}

/** Signs a short-lived scoped verification token so unauthenticated users can verify only their own pending challenge. */
export function signVerificationToken(userId, role) {
  const payload = {
    uid: userId,
    role,
    exp: Date.now() + VERIFICATION_TOKEN_TTL_MS,
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = createHmac('sha256', getOtpSecret()).update(`vt:${encoded}`).digest('base64url');
  return `${encoded}.${sig}`;
}

export function verifyVerificationToken(token) {
  if (!token || typeof token !== 'string' || !token.includes('.')) {
    throw new OtpError('Invalid or missing verification session. Please sign in again to resume verification.', 401, 'INVALID_VERIFICATION_TOKEN');
  }
  const [encoded, sig] = token.split('.');
  const expectedSig = createHmac('sha256', getOtpSecret()).update(`vt:${encoded}`).digest('base64url');
  const aBuf = Buffer.from(sig || '');
  const bBuf = Buffer.from(expectedSig);
  if (aBuf.length !== bBuf.length || !timingSafeEqual(aBuf, bBuf)) {
    throw new OtpError('Verification session signature is invalid.', 401, 'INVALID_VERIFICATION_TOKEN');
  }
  let payload;
  try {
    payload = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    throw new OtpError('Malformed verification session.', 401, 'INVALID_VERIFICATION_TOKEN');
  }
  if (!payload?.uid || !payload?.role || Number(payload.exp) <= Date.now()) {
    throw new OtpError('Verification session expired. Please sign in again to resume verification.', 401, 'VERIFICATION_TOKEN_EXPIRED');
  }
  return { userId: String(payload.uid), role: String(payload.role) };
}

/**
 * Delivers an Email OTP via configured Resend HTTP API (or test adapter in test mode).
 * Never logs or returns the OTP code.
 */
export async function deliverEmailOtp({ to, code, displayName, customSender }) {
  if (typeof customSender === 'function') {
    await customSender({ channel: 'email', to, code, displayName });
    return { provider: 'custom' };
  }

  if (isOtpTestMode()) {
    recordTestOtpIfEnabled(to, 'email', code);
    return { provider: 'test-mode' };
  }

  const brevoKey = process.env.BREVO_API_KEY?.trim();
  if (brevoKey) {
    const senderEmail = process.env.BREVO_SENDER_EMAIL?.trim()
      || process.env.GMAIL_SMTP_USER?.trim()
      || 'joelofficial18@gmail.com';
    const senderName = process.env.BREVO_SENDER_NAME?.trim() || 'ACPH';
    const res = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST',
      headers: {
        'api-key': brevoKey,
        'content-type': 'application/json',
        accept: 'application/json',
      },
      body: JSON.stringify({
        sender: { name: senderName, email: senderEmail },
        to: [{ email: to, name: displayName || 'Practitioner' }],
        subject: 'ACPH Verification Code',
        textContent: `Hello ${displayName || 'Practitioner'},\n\nYour ACPH email verification code is: ${code}\n\nThis code expires in 5 minutes. Do not share it with anyone.`,
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      let detail = '';
      try {
        const parsed = JSON.parse(errBody);
        if (typeof parsed?.message === 'string' && parsed.message.trim()) detail = parsed.message.trim();
      } catch { /* ignore */ }
      throw new OtpError(
        `Email OTP delivery failed via Brevo (HTTP ${res.status}). ${detail || 'Check Brevo configuration.'}`.trim(),
        502,
        'EMAIL_DELIVERY_FAILED',
      );
    }
    return { provider: 'brevo' };
  }

  const gmailUser = process.env.GMAIL_SMTP_USER?.trim();
  const gmailPass = process.env.GMAIL_SMTP_APP_PASSWORD?.trim();
  if (gmailUser && gmailPass) {
    try {
      const transporter = nodemailer.createTransport({
        service: 'gmail',
        auth: {
          user: gmailUser,
          pass: gmailPass.replace(/\s+/g, ''),
        },
      });
      const configuredFrom = process.env.OTP_FROM_EMAIL?.trim();
      const fromHeader = configuredFrom && !configuredFrom.includes('onboarding@resend.dev')
        ? configuredFrom
        : `ACPH <${gmailUser}>`;
      await transporter.sendMail({
        from: fromHeader,
        to,
        subject: 'ACPH Verification Code',
        text: `Hello ${displayName || 'Practitioner'},\n\nYour ACPH email verification code is: ${code}\n\nThis code expires in 5 minutes. Do not share it with anyone.`,
      });
      return { provider: 'gmail-smtp' };
    } catch (err) {
      const detail = err instanceof Error ? err.message : 'SMTP send failed.';
      throw new OtpError(`Email OTP delivery failed via Gmail SMTP. ${detail}`, 502, 'EMAIL_DELIVERY_FAILED');
    }
  }

  const apiKey = process.env.RESEND_API_KEY?.trim();
  const from = process.env.OTP_FROM_EMAIL?.trim();
  if (apiKey && from) {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        authorization: `Bearer ${apiKey}`,
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        from,
        to: [to],
        subject: 'ACPH Verification Code',
        text: `Hello ${displayName || 'Practitioner'},\n\nYour ACPH email verification code is: ${code}\n\nThis code expires in 5 minutes. Do not share it with anyone.`,
      }),
    });
    if (!res.ok) {
      const errBody = await res.text().catch(() => '');
      let detail = '';
      try {
        const parsed = JSON.parse(errBody);
        if (typeof parsed?.message === 'string' && parsed.message.trim()) {
          detail = parsed.message.trim();
        }
      } catch {
        // Ignore non-JSON error body
      }
      throw new OtpError(
        `Email OTP delivery failed (HTTP ${res.status}). ${detail || 'Check provider configuration.'}`.trim(),
        502,
        'EMAIL_DELIVERY_FAILED',
      );
    }
    return { provider: 'resend' };
  }

  throw new OtpError(
    'Email OTP provider is not configured. Set RESEND_API_KEY and OTP_FROM_EMAIL in server environment variables.',
    503,
    'OTP_PROVIDER_NOT_CONFIGURED',
  );
}

/**
 * Delivers a Phone OTP (SMS or WhatsApp) via Twilio Programmable Messaging / Verify (or test adapter in test mode).
 * WhatsApp requires an approved WhatsApp Business sender (TWILIO_WHATSAPP_FROM + TWILIO_WHATSAPP_ENABLED=true).
 */
export async function deliverPhoneOtp({ toE164, channel, code, customSender }) {
  if (typeof customSender === 'function') {
    await customSender({ channel, toE164, code });
    return { provider: 'custom' };
  }

  const sid = process.env.TWILIO_ACCOUNT_SID?.trim();
  const token = process.env.TWILIO_AUTH_TOKEN?.trim();

  if (channel === 'whatsapp') {
    const waFrom = process.env.TWILIO_WHATSAPP_FROM?.trim();
    const waEnabled = process.env.TWILIO_WHATSAPP_ENABLED === 'true';
    if (sid && token && waEnabled && waFrom) {
      const auth = Buffer.from(`${sid}:${token}`).toString('base64');
      const form = new URLSearchParams({
        To: `whatsapp:${toE164}`,
        From: waFrom.startsWith('whatsapp:') ? waFrom : `whatsapp:${waFrom}`,
        Body: `Your ACPH verification code is ${code}. It expires in 5 minutes.`,
      });
      const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
        method: 'POST',
        headers: {
          authorization: `Basic ${auth}`,
          'content-type': 'application/x-www-form-urlencoded',
        },
        body: form.toString(),
      });
      if (!res.ok) {
        throw new OtpError(`WhatsApp OTP delivery failed (HTTP ${res.status}).`, 502, 'WHATSAPP_DELIVERY_FAILED');
      }
      return { provider: 'twilio-whatsapp' };
    }
    if (isOtpTestMode()) {
      recordTestOtpIfEnabled(toE164, 'whatsapp', code);
      return { provider: 'test-mode' };
    }
    throw new OtpError(
      'WhatsApp OTP delivery is not configured. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, TWILIO_WHATSAPP_FROM, and TWILIO_WHATSAPP_ENABLED=true.',
      503,
      'OTP_PROVIDER_NOT_CONFIGURED',
    );
  }

  const smsFrom = process.env.TWILIO_SMS_FROM?.trim();
  const msgServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID?.trim();
  if (sid && token && (smsFrom || msgServiceSid)) {
    const auth = Buffer.from(`${sid}:${token}`).toString('base64');
    const form = new URLSearchParams({
      To: toE164,
      ...(msgServiceSid ? { MessagingServiceSid: msgServiceSid } : { From: smsFrom }),
      Body: `Your ACPH verification code is ${code}. Valid for 5 minutes.`,
    });
    const res = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(sid)}/Messages.json`, {
      method: 'POST',
      headers: {
        authorization: `Basic ${auth}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: form.toString(),
    });
    if (!res.ok) {
      throw new OtpError(`SMS OTP delivery failed (HTTP ${res.status}).`, 502, 'SMS_DELIVERY_FAILED');
    }
    return { provider: 'twilio-sms' };
  }

  if (isOtpTestMode()) {
    recordTestOtpIfEnabled(toE164, 'sms', code);
    return { provider: 'test-mode' };
  }

  throw new OtpError(
    'SMS OTP provider is not configured. Set TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN, and TWILIO_SMS_FROM in server environment variables.',
    503,
    'OTP_PROVIDER_NOT_CONFIGURED',
  );
}

export function hashIpOrKey(raw) {
  return sha256(String(raw ?? ''));
}
