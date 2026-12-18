import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { chromium } from '@playwright/test';

const PORT = 4188;
const BASE = `http://127.0.0.1:${PORT}`;
const DB_PATH = 'E:/WEB/PH-ACPH/test-results/test-portals.sqlite';
mkdirSync('test-results', { recursive: true });
for (const suffix of ['', '-wal', '-shm']) {
  if (existsSync(DB_PATH + suffix)) rmSync(DB_PATH + suffix, { force: true });
}

const server = spawn(process.execPath, ['server.mjs'], {
  env: { ...process.env, API_PORT: String(PORT), ACPH_DB_PATH: DB_PATH, NODE_ENV: 'development' },
  stdio: ['ignore', 'pipe', 'pipe'],
});

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Server did not start');
}

function makeClient() {
  let cookie = '';
  return async (method, path, body) => {
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookie ? { cookie } : {}),
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookie = res.headers.get('set-cookie');
    if (setCookie) cookie = setCookie.split(';')[0];
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  };
}

function blankRecord(id, name) {
  return {
    id,
    status: 'draft',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    patientSection: {
      patientName: name, age: '', gender: '', maritalStatus: '', email: '', contactWhatsapp: '',
      occupation: '', addressLine1And2: '', city: '', state: '', zipPincode: '',
      medicalConditionDiagnosis: '', attachments: [], symptom1: '', symptom2: '', symptom3: '', symptom4: '',
      declarationComplementMedicine: false, declarationReleaseLiability: false, declarationTestimonialConsent: false,
      signatureOfPatient: '', signatureOfPatientImage: '', declarationDate: '', nameOfHealer: '',
      healingDetails: '', basicBookPgNo: '', advancedBookPgNo: '', psychotherapyPgNo: '',
    },
    scanningSheets: [{ id: `sc_${id}`, healingNumber: '1', rows: [] }],
    primaryFeedback: { id: `fb1_${id}`, sheetNo: '1', symptomNames: ['', '', '', ''], entries: [], qualitativeBoxes: [{ feedback: '', healingNo: '', date: '' }, { feedback: '', healingNo: '', date: '' }, { feedback: '', healingNo: '', date: '' }] },
    continuationSheets: [{ id: `fb2_${id}`, sheetNo: '2', symptomNames: ['', '', '', ''], entries: [], qualitativeBoxes: [{ feedback: '', healingNo: '', date: '' }, { feedback: '', healingNo: '', date: '' }, { feedback: '', healingNo: '', date: '' }] }],
    protocolRows: [],
    additionalComments: { healersAdditionalComments: '', totalNoOfHealings: '', isHealingStillContinued: '', lastHealingDate: '', lastFeedbackDate: '', signatureOfHealer: '' },
  };
}

try {
  await waitForServer();

  // 1. Admin login + forced password change
  const admin = makeClient();
  let r = await admin('POST', '/api/auth/login', { username: 'PH1', password: 'PH1', portalRole: 'admin' });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.mustChangePassword, true);

  // Blocked before password change
  r = await admin('GET', '/api/records');
  assert.equal(r.status, 403);
  assert.equal(r.data.code, 'PASSWORD_CHANGE_REQUIRED');

  // Cannot keep PH1
  r = await admin('POST', '/api/auth/change-password', { currentPassword: 'PH1', newPassword: 'PH1' });
  assert.equal(r.status, 400);

  // Change to strong password
  r = await admin('POST', '/api/auth/change-password', { currentPassword: 'PH1', newPassword: 'AdminStrong#1' });
  assert.equal(r.status, 200);
  assert.equal(r.data.user.mustChangePassword, false);

  // Admin creates Healer A & Healer B
  r = await admin('POST', '/api/admin/healers', { username: 'healerA', password: 'TempA#1', displayName: 'Dr. Healer Alpha' });
  assert.equal(r.status, 201);
  r = await admin('POST', '/api/admin/healers', { username: 'healerB', password: 'TempB#1', displayName: 'Dr. Healer Beta' });
  assert.equal(r.status, 201);
  const healerBId = r.data.healer.id;

  // Admin creates own patient
  r = await admin('POST', '/api/records', { record: blankRecord('rec_admin_1', 'Admin Patient 1') });
  assert.equal(r.status, 201);
  console.log('1. Admin forced password change, healer creation, and Admin-owned patient: PASS');

  // 2. Healer A & Healer B login + wrong portal rejection + create patients
  const healerA = makeClient();
  assert.equal((await healerA('POST', '/api/auth/login', { username: 'healerA', password: 'TempA#1', portalRole: 'admin' })).status, 403);
  assert.equal((await healerA('POST', '/api/auth/login', { username: 'healerA', password: 'TempA#1', portalRole: 'healer' })).status, 200);
  assert.equal((await healerA('POST', '/api/auth/change-password', { currentPassword: 'TempA#1', newPassword: 'HealerPassA#1' })).status, 200);

  const recA = blankRecord('rec_a_1', 'Patient Alpha');
  recA.patientSection.healingDetails = 'Secret healer protocol';
  assert.equal((await healerA('POST', '/api/records', { record: recA })).status, 201);

  const healerB = makeClient();
  assert.equal((await healerB('POST', '/api/auth/login', { username: 'healerB', password: 'TempB#1', portalRole: 'healer' })).status, 200);
  assert.equal((await healerB('POST', '/api/auth/change-password', { currentPassword: 'TempB#1', newPassword: 'HealerPassB#1' })).status, 200);
  assert.equal((await healerB('POST', '/api/records', { record: blankRecord('rec_b_1', 'Patient Beta') })).status, 201);
  console.log('2. Healer logins, portal role guard, and patient creation: PASS');

  // 3. CRITICAL RBAC & Isolation (Direct API)
  const adminList = await admin('GET', '/api/records');
  assert.deepEqual(adminList.data.items.map((i) => i.meta.id), ['rec_admin_1']);
  assert.equal((await admin('GET', '/api/records/rec_a_1')).status, 404);
  assert.equal((await admin('PUT', '/api/records/rec_a_1', { record: recA })).status, 404);
  assert.equal((await admin('DELETE', '/api/records/rec_a_1')).status, 404);
  assert.equal((await admin('POST', '/api/records/rec_a_1/patient-account', { username: 'hack', password: 'HackPassword1' })).status, 403);
  assert.equal((await healerB('GET', '/api/records/rec_a_1')).status, 404);
  assert.equal((await healerB('POST', '/api/records/rec_a_1/patient-account', { username: 'hack2', password: 'HackPassword2' })).status, 403);
  assert.equal((await healerA('GET', '/api/admin/healers')).status, 403);
  const healersList = await admin('GET', '/api/admin/healers');
  assert.equal(healersList.data.healers.length, 2);
  console.log('3. Strict RBAC & isolation (Admin blocked from healer patients & credentials, cross-healer blocked): PASS');

  // 4. Invitation workflow
  const invRes = await healerA('POST', '/api/records/rec_a_1/invitations');
  assert.equal(invRes.status, 201);
  const code = invRes.data.invitation.code;
  const anon = makeClient();
  assert.equal((await anon('POST', '/api/invitations/verify', { patientName: 'Wrong Name', code })).status, 400);
  assert.equal((await anon('POST', '/api/invitations/verify', { patientName: 'Patient Alpha', code: 'ZZZZ-ZZZZ' })).status, 404);
  assert.equal((await anon('POST', '/api/invitations/verify', { patientName: 'Patient Alpha', code })).status, 200);
  // Password = name rejected
  assert.equal((await anon('POST', '/api/invitations/activate', { patientName: 'Patient Alpha', code, username: 'patient_alpha', password: 'Patient Alpha' })).status, 400);
  // Activate properly
  const actRes = await anon('POST', '/api/invitations/activate', { patientName: 'Patient Alpha', code, username: 'patient_alpha', password: 'PatientPass#1' });
  assert.equal(actRes.status, 201);
  // Reuse rejected
  assert.equal((await makeClient()('POST', '/api/invitations/verify', { patientName: 'Patient Alpha', code })).status, 410);
  console.log('4. Invitation code verification, activation, and single-use rejection: PASS');

  // 5. Patient isolation & field-level security + sync back to Healer A
  const ptList = await anon('GET', '/api/records');
  assert.deepEqual(ptList.data.items.map((i) => i.meta.id), ['rec_a_1']);
  assert.equal((await anon('GET', '/api/records/rec_b_1')).status, 404);

  const tampered = structuredClone(ptList.data.items[0].record);
  tampered.patientSection.age = '34';
  tampered.patientSection.healingDetails = 'HACKED BY PATIENT';
  tampered.patientSection.nameOfHealer = 'Fake Healer';
  tampered.status = 'completed';
  tampered.primaryFeedback.entries = [{ id: 'r1', healingNo: 'H1', healingDate: '2026-12-18', scales: ['7', '', '', ''] }];
  tampered.continuationSheets[0].entries = Array.from({ length: 12 }, (_, i) => ({
    id: `c_${i}`, healingNo: i === 11 ? 'H24' : '', healingDate: '', scales: ['', '', '', ''],
  }));
  const ptPut = await anon('PUT', '/api/records/rec_a_1', { record: tampered, expectedVersion: 1 });
  assert.equal(ptPut.status, 200);

  const healerView = await healerA('GET', '/api/records/rec_a_1');
  assert.equal(healerView.data.record.patientSection.age, '34');
  assert.equal(healerView.data.record.patientSection.healingDetails, 'Secret healer protocol');
  assert.equal(healerView.data.record.patientSection.nameOfHealer, 'Dr. Healer Alpha');
  assert.equal(healerView.data.record.status, 'draft');
  assert.equal(healerView.data.record.primaryFeedback.entries[0].healingNo, 'H1');
  assert.equal(healerView.data.record.continuationSheets[0].entries[11].healingNo, 'H24');
  console.log('5. Patient field-level whitelist & automatic sync to Healer A: PASS');

  // 5b. Attachment sync & RBAC: patient uploads medical_report, blocked from protocol; Healer A downloads; Admin/Healer B blocked
  const sampleB64 = Buffer.from('%PDF-1.4 sample report').toString('base64');
  assert.equal((await anon('POST', '/api/records/rec_a_1/attachments', { id: 'att_proto', name: 'p.pdf', mimeType: 'application/pdf', size: 10, category: 'protocol', dataBase64: sampleB64 })).status, 403);
  assert.equal((await anon('POST', '/api/records/rec_a_1/attachments', { id: 'att_med_1', name: 'lab.pdf', mimeType: 'application/pdf', size: 22, category: 'medical_report', dataBase64: sampleB64 })).status, 201);
  const attHealer = await healerA('GET', '/api/records/rec_a_1/attachments/att_med_1');
  assert.equal(attHealer.status, 200);
  assert.equal(attHealer.data.dataBase64, sampleB64);
  assert.equal((await admin('GET', '/api/records/rec_a_1/attachments/att_med_1')).status, 404);
  assert.equal((await healerB('GET', '/api/records/rec_a_1/attachments/att_med_1')).status, 404);
  // Healer A resets own patient's password -> patient logs in with new password
  assert.equal((await healerA('POST', '/api/records/rec_a_1/patient-account', { username: 'patient_alpha', password: 'ResetPass#2', active: true })).status, 200);
  const ptRelogin = makeClient();
  const relog = await ptRelogin('POST', '/api/auth/login', { username: 'patient_alpha', password: 'ResetPass#2', portalRole: 'patient' });
  assert.equal(relog.status, 200);
  assert.equal(relog.data.user.mustChangePassword, true);
  // Audit log visible to owner
  const withAudit = await healerA('GET', '/api/records/rec_a_1');
  assert.ok(Array.isArray(withAudit.data.auditLogs) && withAudit.data.auditLogs.length >= 4);
  // Expired invitation rejected (generate a new invite for rec_b_1, replace it with a second invite so the first expires)
  const invB1 = await healerB('POST', '/api/records/rec_b_1/invitations');
  const invB2 = await healerB('POST', '/api/records/rec_b_1/invitations');
  assert.equal((await makeClient()('POST', '/api/invitations/verify', { patientName: 'Patient Beta', code: invB1.data.invitation.code })).status, 410);
  assert.equal((await makeClient()('POST', '/api/invitations/verify', { patientName: 'Patient Beta', code: invB2.data.invitation.code })).status, 200);
  console.log('5b. Attachments sync + RBAC, healer patient-password reset, audit logs, expired invite rejection: PASS');

  // 6. Admin disables Healer B -> login rejected
  assert.equal((await admin('PATCH', `/api/admin/healers/${healerBId}`, { active: false })).status, 200);
  assert.equal((await makeClient()('POST', '/api/auth/login', { username: 'healerB', password: 'HealerPassB#1', portalRole: 'healer' })).status, 403);
  console.log('6. Admin deactivate healer blocks login: PASS');

  // 7. Browser E2E: Healer A UI login, dynamic sheets (3 scan + 4 feedback = 10 pages), delete 1 -> 9 pages
  const browser = await chromium.launch({ headless: true });
  const ctx = await browser.newContext({ viewport: { width: 1366, height: 900 }, serviceWorkers: 'block' });
  const page = await ctx.newPage();
  page.on('dialog', (d) => d.accept());
  await page.goto(BASE, { waitUntil: 'networkidle' });
  await page.locator('#login-username').fill('healerA');
  await page.locator('#login-password').fill('HealerPassA#1');
  await page.getByRole('button', { name: /Sign in as Healer/i }).click();
  await page.getByText('Patient Alpha').waitFor({ timeout: 10000 });
  await page.getByRole('button', { name: /Edit/i }).first().click();
  await page.locator('#patient-age').waitFor();
  assert.equal(await page.locator('#patient-age').inputValue(), '34');

  // Go to Section 2 (Scanning) and add 2 extra sheets -> 3 total
  await page.getByRole('navigation', { name: 'ACPH Form Sections' }).getByRole('button').nth(1).click();
  await page.getByRole('button', { name: /Add Another Scanning Sheet/i }).click();
  await page.getByRole('button', { name: /Add Another Scanning Sheet/i }).click();
  assert.equal(await page.getByRole('button', { name: /Scanning Sheet \d/i }).count(), 3);

  // Go to Section 4 (Feedback Continuation) and add 2 extra sheets -> 3 continuation (4 total feedback)
  await page.getByRole('navigation', { name: 'ACPH Form Sections' }).getByRole('button').nth(3).click();
  await page.getByRole('button', { name: /Add Another Feedback Sheet/i }).click();
  await page.getByRole('button', { name: /Add Another Feedback Sheet/i }).click();

  // Preview PDF -> expect Page 1 of 10
  await page.getByRole('button', { name: /Preview Before Export/i }).first().click();
  await page.getByText('Page 1 of 10').waitFor({ timeout: 15000 });
  console.log('7a. Live PDF Preview dynamically rendered 10 pages (P1 + 3 Scan + 4 FB + P5 + P6): PASS');

  // Delete Scanning Sheet 3 -> expect Page 1 of 9
  await page.getByRole('button', { name: /Back to Editor/i }).click();
  await page.getByRole('navigation', { name: 'ACPH Form Sections' }).getByRole('button').nth(1).click();
  await page.getByRole('button', { name: /Scanning Sheet 3/i }).click();
  await page.locator('button[title="Remove this scanning sheet"]').click();
  assert.equal(await page.getByRole('button', { name: /Scanning Sheet \d/i }).count(), 2);
  // Base sheet 1 cannot be deleted
  await page.getByRole('button', { name: /Scanning Sheet 1/i }).click();
  assert.equal(await page.locator('button[title="Remove this scanning sheet"]').count(), 0);

  await page.getByRole('button', { name: /Preview Before Export/i }).first().click();
  await page.getByText('Page 1 of 9').waitFor({ timeout: 15000 });
  console.log('7b. Deleting extra sheet updated PDF Preview to 9 pages & base sheet protected: PASS');

  await browser.close();
  console.log('\nALL PORTAL SECURITY, SYNC, AND DYNAMIC MULTI-SHEET PDF TESTS PASSED!');
} finally {
  server.kill();
}
