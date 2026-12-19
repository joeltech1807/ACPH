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

describe('Patient Update Approval, Review & Controlled Import System', () => {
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

  let healer1: CookieClient;
  let healer2: CookieClient;
  let admin: CookieClient;
  let patient1: CookieClient;
  let patient2: CookieClient;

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

    admin = new CookieClient(baseUrl, 'admin');
    await admin.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ portalRole: 'admin', credential: makeToken({ sub: 'sub-adm', email: '24l142@psgitech.ac.in' }) }),
    });
    await admin.request('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword: 'PH1', newPassword: 'AdminStrong#2026' }),
    });

    const createHealer = async (u: string, email: string, phone: string) => {
      const hRes = await admin.request('/api/admin/healers', {
        method: 'POST',
        body: JSON.stringify({
          username: u,
          password: 'HealerPass#1',
          displayName: u,
          googleEmail: email,
          phone,
          countryCode: '+91',
          mustChangePassword: false,
        }),
      });
      const tok = hRes.data.verificationToken as string;
      await new CookieClient(baseUrl).request('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ verificationToken: tok, targetType: 'email', code: lastCodeFor(email, 'email') }),
      });
      await new CookieClient(baseUrl).request('/api/auth/otp/send', {
        method: 'POST',
        body: JSON.stringify({ verificationToken: tok, targetType: 'phone', channel: 'sms' }),
      });
      await new CookieClient(baseUrl).request('/api/auth/otp/verify', {
        method: 'POST',
        body: JSON.stringify({ verificationToken: tok, targetType: 'phone', code: lastCodeFor(`+91${phone}`, 'sms') }),
      });
      const client = new CookieClient(baseUrl, 'healer');
      await client.request('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: u, password: 'HealerPass#1', portalRole: 'healer' }),
      });
      return client;
    };

    healer1 = await createHealer('rev_healer_1', 'rev.h1@gmail.com', '9876560001');
    healer2 = await createHealer('rev_healer_2', 'rev.h2@gmail.com', '9876560002');

    await healer1.request('/api/records', {
      method: 'POST',
      body: JSON.stringify({
        record: {
          id: 'rec_rev_1',
          patientSection: { patientName: 'John Review', addressLine1And2: 'Old Street 1', symptom1: 'Fever' },
          healingDetails: 'Official Healer Protocol',
          primaryFeedback: { id: 'fb_1', sheetNo: '1', symptomNames: ['Fever', '', '', ''], entries: [{ id: 'r1', healingNo: '1', healingDate: '', scales: ['8', '', '', ''] }], qualitativeBoxes: [{ feedback: '', healingNo: '', date: '' }, { feedback: '', healingNo: '', date: '' }, { feedback: '', healingNo: '', date: '' }] },
        },
      }),
    });
    const pt1Acc = await healer1.request('/api/records/rec_rev_1/patient-account', {
      method: 'POST',
      body: JSON.stringify({ googleEmail: 'rev.pt1@gmail.com', phone: '9876560011', countryCode: '+91' }),
    });
    const pt1Tok = pt1Acc.data.verificationToken as string;
    await new CookieClient(baseUrl).request('/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: pt1Tok, targetType: 'phone', channel: 'sms' }),
    });
    await new CookieClient(baseUrl).request('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: pt1Tok, targetType: 'phone', code: lastCodeFor('+919876560011', 'sms') }),
    });
    patient1 = new CookieClient(baseUrl, 'patient');
    await patient1.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ portalRole: 'patient', credential: makeToken({ sub: 'sub-pt-rev1', email: 'rev.pt1@gmail.com' }) }),
    });

    await healer2.request('/api/records', {
      method: 'POST',
      body: JSON.stringify({ record: { id: 'rec_rev_2', patientSection: { patientName: 'Jane Other' } } }),
    });
    const pt2Acc = await healer2.request('/api/records/rec_rev_2/patient-account', {
      method: 'POST',
      body: JSON.stringify({ googleEmail: 'rev.pt2@gmail.com', phone: '9876560012', countryCode: '+91' }),
    });
    const pt2Tok = pt2Acc.data.verificationToken as string;
    await new CookieClient(baseUrl).request('/api/auth/otp/send', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: pt2Tok, targetType: 'phone', channel: 'sms' }),
    });
    await new CookieClient(baseUrl).request('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ verificationToken: pt2Tok, targetType: 'phone', code: lastCodeFor('+919876560012', 'sms') }),
    });
    patient2 = new CookieClient(baseUrl, 'patient');
    await patient2.request('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ portalRole: 'patient', credential: makeToken({ sub: 'sub-pt-rev2', email: 'rev.pt2@gmail.com' }) }),
    });
  });

  afterAll(async () => {
    await new Promise<void>((resolve, reject) => server.close((err) => (err ? reject(err) : resolve())));
    await db.close();
    if (prevClientId === undefined) delete process.env.GOOGLE_CLIENT_ID;
    else process.env.GOOGLE_CLIENT_ID = prevClientId;
    if (prevAdminEmail === undefined) delete process.env.ADMIN_GOOGLE_EMAIL;
    else process.env.ADMIN_GOOGLE_EMAIL = prevAdminEmail;
  });

  it('Test 1 & Test 3: Patient update goes to pending revision, official record stays unchanged until healer imports, and dashboard shows pending count', async () => {
    const ptRec = await patient1.request('/api/patient/record');
    const draft = structuredClone(ptRec.data.record);
    draft.patientSection.addressLine1And2 = 'New Avenue 42';
    draft.healingDetails = 'TAMPERED_PROTOCOL';

    const saveRes = await patient1.request('/api/records/rec_rev_1', {
      method: 'PUT',
      body: JSON.stringify({ record: draft, expectedVersion: ptRec.data.meta.version }),
    });
    expect(saveRes.status).toBe(200);
    expect(saveRes.data.meta.patientRevisionSummary.hasPendingUpdates).toBe(true);

    // Official healer record MUST remain unchanged while pending
    const healerOfficial = await healer1.request('/api/records/rec_rev_1');
    expect(healerOfficial.data.record.patientSection.addressLine1And2).toBe('Old Street 1');
    expect(healerOfficial.data.record.healingDetails).toBe('Official Healer Protocol');
    expect(healerOfficial.data.meta.patientRevisionSummary.hasPendingUpdates).toBe(true);

    // Dashboard feed shows pending update
    const dashFeed = await healer1.request('/api/healer/pending-updates');
    expect(dashFeed.status).toBe(200);
    expect(dashFeed.data.items.some((i: { recordId: string; pendingFieldCount: number }) => i.recordId === 'rec_rev_1' && i.pendingFieldCount === 1)).toBe(true);

    // Healer opens review modal (marks under_review) and accepts
    const revList = await healer1.request('/api/records/rec_rev_1/revisions?markUnderReview=1');
    expect(revList.status).toBe(200);
    expect(revList.data.latestRevision.changes[0].previousValue).toBe('Old Street 1');
    expect(revList.data.latestRevision.changes[0].proposedValue).toBe('New Avenue 42');

    const acceptRes = await healer1.request(`/api/records/rec_rev_1/revisions/${revList.data.latestRevision.id}/review`, {
      method: 'POST',
      body: JSON.stringify({ action: 'accept_all' }),
    });
    expect(acceptRes.status).toBe(200);
    expect(acceptRes.data.envelope.record.patientSection.addressLine1And2).toBe('New Avenue 42');
    expect(acceptRes.data.envelope.record.healingDetails).toBe('Official Healer Protocol');
  });

  it('Test 2: Approved fields are locked against direct patient edits until Request an Update creates a new revision', async () => {
    const ptRec = await patient1.request('/api/patient/record');
    expect(ptRec.data.meta.patientRevisionSummary.lockedFieldKeys).toContain('patientSection.addressLine1And2');

    // Direct PUT modifying approved address must be rejected with 409 APPROVED_RECORD_LOCKED
    const directAttempt = structuredClone(ptRec.data.record);
    directAttempt.patientSection.addressLine1And2 = 'Bypassed Street 99';
    const blocked = await patient1.request('/api/records/rec_rev_1', {
      method: 'PUT',
      body: JSON.stringify({ record: directAttempt, expectedVersion: ptRec.data.meta.version }),
    });
    expect(blocked.status).toBe(409);
    expect(blocked.data.code).toBe('APPROVED_RECORD_LOCKED');

    // Patient clicks Request an Update -> creates new pending revision
    const reqUpd = await patient1.request('/api/patient/record/request-update', { method: 'POST' });
    expect(reqUpd.status).toBe(200);
    expect(reqUpd.data.meta.patientRevisionSummary.latestRevision.submissionStatus).toBe('pending_review');

    // Now patient can submit proposed revision
    const proposed = structuredClone(reqUpd.data.record);
    proposed.patientSection.symptom1 = 'Severe Migraine';
    const subRes = await patient1.request('/api/records/rec_rev_1', {
      method: 'PUT',
      body: JSON.stringify({ record: proposed, expectedVersion: reqUpd.data.meta.version }),
    });
    expect(subRes.status).toBe(200);

    // Official record still shows 'Fever' until healer accepts
    const offBefore = await healer1.request('/api/records/rec_rev_1');
    expect(offBefore.data.record.patientSection.symptom1).toBe('Fever');

    // Healer accepts -> official record updates and symptom1 syncs to feedback headers
    const revId = offBefore.data.meta.patientRevisionSummary.latestRevision.id;
    const acc = await healer1.request(`/api/records/rec_rev_1/revisions/${revId}/review`, {
      method: 'POST',
      body: JSON.stringify({ action: 'accept_all' }),
    });
    expect(acc.status).toBe(200);
    expect(acc.data.envelope.record.patientSection.symptom1).toBe('Severe Migraine');
    expect(acc.data.envelope.record.primaryFeedback.symptomNames[0]).toBe('Severe Migraine');
  });

  it('Test 4 & Test 5: Partial acceptance leaves unselected fields pending, and newer revision supersedes stale revision under review', async () => {
    const reqUpd = await patient1.request('/api/patient/record/request-update', { method: 'POST' });
    const draft = structuredClone(reqUpd.data.record);
    draft.patientSection.city = 'Coimbatore';
    draft.patientSection.occupation = 'Engineer';
    await patient1.request('/api/records/rec_rev_1', {
      method: 'PUT',
      body: JSON.stringify({ record: draft }),
    });

    // Healer starts reviewing Revision N
    const revList1 = await healer1.request('/api/records/rec_rev_1/revisions?markUnderReview=1');
    const rev1Id = revList1.data.latestRevision.id as string;

    // Patient submits a newer update while Healer is reviewing -> supersedes rev1Id
    const draft2 = structuredClone(draft);
    draft2.patientSection.state = 'Tamil Nadu';
    await patient1.request('/api/records/rec_rev_1', {
      method: 'PUT',
      body: JSON.stringify({ record: draft2 }),
    });

    // Attempting to accept stale rev1Id must fail with 409 REVISION_SUPERSEDED
    const staleAccept = await healer1.request(`/api/records/rec_rev_1/revisions/${rev1Id}/review`, {
      method: 'POST',
      body: JSON.stringify({ action: 'accept_all' }),
    });
    expect(staleAccept.status).toBe(409);
    expect(staleAccept.data.code).toBe('REVISION_SUPERSEDED');

    // Healer fetches latest revision and partially accepts ONLY city
    const revList2 = await healer1.request('/api/records/rec_rev_1/revisions?markUnderReview=1');
    const rev2Id = revList2.data.latestRevision.id as string;
    const partial = await healer1.request(`/api/records/rec_rev_1/revisions/${rev2Id}/review`, {
      method: 'POST',
      body: JSON.stringify({ action: 'accept_selected', fieldKeys: ['patientSection.city'] }),
    });
    expect(partial.status).toBe(200);
    expect(partial.data.decision).toBe('partially_accepted');
    expect(partial.data.remainingPending).toBe(2);
    expect(partial.data.envelope.record.patientSection.city).toBe('Coimbatore');
    expect(partial.data.envelope.record.patientSection.occupation ?? '').toBe('');
  });

  it('Test 6: Enforces strict RBAC and concurrency on revision review and import endpoints', async () => {
    const revList = await healer1.request('/api/records/rec_rev_1/revisions');
    const revId = revList.data.latestRevision.id as string;

    // Patient cannot approve own changes
    const ptSelfApprove = await patient1.request(`/api/records/rec_rev_1/revisions/${revId}/review`, {
      method: 'POST',
      body: JSON.stringify({ action: 'accept_all' }),
    });
    expect(ptSelfApprove.status).toBe(403);

    // Other healer (healer2) cannot view or approve healer1's patient updates
    expect((await healer2.request('/api/records/rec_rev_1/revisions')).status).toBe(404);
    expect(
      (
        await healer2.request(`/api/records/rec_rev_1/revisions/${revId}/review`, {
          method: 'POST',
          body: JSON.stringify({ action: 'accept_all' }),
        })
      ).status,
    ).toBe(403);

    // Admin cannot view or approve healer1's patient updates
    expect((await admin.request('/api/records/rec_rev_1/revisions')).status).toBe(404);
    expect(
      (
        await admin.request(`/api/records/rec_rev_1/revisions/${revId}/review`, {
          method: 'POST',
          body: JSON.stringify({ action: 'accept_all' }),
        })
      ).status,
    ).toBe(403);

    // Patient 2 cannot access Patient 1's record
    expect((await patient2.request('/api/records/rec_rev_1')).status).toBe(404);

    // Concurrent approval of the same revision -> only one succeeds
    const [a1, a2] = await Promise.all([
      healer1.request(`/api/records/rec_rev_1/revisions/${revId}/review`, {
        method: 'POST',
        body: JSON.stringify({ action: 'accept_all' }),
      }),
      healer1.request(`/api/records/rec_rev_1/revisions/${revId}/review`, {
        method: 'POST',
        body: JSON.stringify({ action: 'accept_all' }),
      }),
    ]);
    const codes = [a1.status, a2.status].sort();
    expect(codes).toEqual([200, 409]);
  });
});
