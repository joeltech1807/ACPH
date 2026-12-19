import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync } from 'node:fs';
import { chromium } from '@playwright/test';

const PORT = 4188;
const BASE = `http://127.0.0.1:${PORT}`;
const DB_PATH = 'E:/WEB/PH-ACPH/test-results/test-portals.sqlite';
const OTP_LOG_PATH = 'E:/WEB/PH-ACPH/test-results/test-otps.jsonl';
mkdirSync('test-results', { recursive: true });
for (const suffix of ['', '-wal', '-shm']) {
  if (existsSync(DB_PATH + suffix)) rmSync(DB_PATH + suffix, { force: true });
}
if (existsSync(OTP_LOG_PATH)) rmSync(OTP_LOG_PATH, { force: true });

const server = spawn(process.execPath, ['server.mjs'], {
  env: {
    ...process.env,
    API_PORT: String(PORT),
    ACPH_DB_PATH: DB_PATH,
    NODE_ENV: 'development',
    ACPH_OTP_TEST_MODE: '1',
    ACPH_OTP_TEST_LOG: OTP_LOG_PATH,
  },
  stdio: ['ignore', 'pipe', 'pipe'],
});
server.stderr.on('data', (chunk) => process.stderr.write(`[server] ${chunk}`));

function readLastOtp(target, channel) {
  const lines = readFileSync(OTP_LOG_PATH, 'utf8').trim().split(/\r?\n/).filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    const row = JSON.parse(lines[i]);
    if (row.target === target && (!channel || row.channel === channel)) return row.code;
  }
  throw new Error(`No OTP found for ${target} (${channel})`);
}

async function verifyHealerOtp(client, vToken, email, phoneE164) {
  const emailCode = readLastOtp(email, 'email');
  assert.equal((await client('POST', '/api/auth/otp/verify', { verificationToken: vToken, targetType: 'email', code: emailCode })).status, 200);
  assert.equal((await client('POST', '/api/auth/otp/send', { verificationToken: vToken, targetType: 'phone', channel: 'sms' })).status, 200);
  const phoneCode = readLastOtp(phoneE164, 'sms');
  const vPhone = await client('POST', '/api/auth/otp/verify', { verificationToken: vToken, targetType: 'phone', code: phoneCode });
  assert.equal(vPhone.status, 200);
  assert.equal(vPhone.data.activated, true);
}

async function verifyPatientOtpAndLogin(client, vToken, phoneE164, username, password) {
  assert.equal((await client('POST', '/api/auth/otp/send', { verificationToken: vToken, targetType: 'phone', channel: 'sms' })).status, 200);
  const phoneCode = readLastOtp(phoneE164, 'sms');
  const vPhone = await client('POST', '/api/auth/otp/verify', { verificationToken: vToken, targetType: 'phone', code: phoneCode });
  assert.equal(vPhone.status, 200);
  assert.equal(vPhone.data.activated, true);
  const loginRes = await client('POST', '/api/auth/login', { username, password, portalRole: 'patient' });
  assert.equal(loginRes.status, 200);
  return loginRes;
}

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { if ((await fetch(`${BASE}/api/health`)).ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Server did not start');
}

function makeClient(sharedJar = new Map()) {
  const fn = async (method, path, body, extraHeaders = {}) => {
    const cookieHeader = Array.from(sharedJar.entries()).map(([k, v]) => `${k}=${v}`).join('; ');
    const res = await fetch(`${BASE}${path}`, {
      method,
      headers: {
        ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(cookieHeader ? { cookie: cookieHeader } : {}),
        ...extraHeaders,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    const setCookies = typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : (res.headers.get('set-cookie') ? [res.headers.get('set-cookie')] : []);
    for (const sc of setCookies) {
      const pair = sc.split(';')[0];
      const eq = pair.indexOf('=');
      if (eq === -1) continue;
      const k = pair.slice(0, eq).trim();
      const v = pair.slice(eq + 1).trim();
      if (!v || /Max-Age=0/i.test(sc)) sharedJar.delete(k);
      else sharedJar.set(k, v);
    }
    const data = await res.json().catch(() => ({}));
    return { status: res.status, data };
  };
  fn.jar = sharedJar;
  return fn;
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

  // Admin creates Healer A & Healer B (mandatory Email + Phone OTP verification)
  r = await admin('POST', '/api/admin/healers', {
    username: 'healerA',
    password: 'TempA#1',
    displayName: 'Dr. Healer Alpha',
    googleEmail: 'healera.e2e@gmail.com',
    phone: '9876540001',
    countryCode: '+91',
  });
  assert.equal(r.status, 201);
  const healerAToken = r.data.verificationToken;
  r = await admin('POST', '/api/admin/healers', {
    username: 'healerB',
    password: 'TempB#1',
    displayName: 'Dr. Healer Beta',
    googleEmail: 'healerb.e2e@gmail.com',
    phone: '9876540002',
    countryCode: '+91',
  });
  assert.equal(r.status, 201);
  const healerBId = r.data.healer.id;
  const healerBToken = r.data.verificationToken;

  // Unverified healer login must be rejected before OTP verification
  const unverifiedHealer = makeClient();
  assert.equal((await unverifiedHealer('POST', '/api/auth/login', { username: 'healerA', password: 'TempA#1', portalRole: 'healer' })).status, 403);
  await verifyHealerOtp(unverifiedHealer, healerAToken, 'healera.e2e@gmail.com', '+919876540001');
  await verifyHealerOtp(unverifiedHealer, healerBToken, 'healerb.e2e@gmail.com', '+919876540002');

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
  recA.patientSection.symptom1 = 'Back pain';
  recA.patientSection.symptom2 = 'Fatigue';
  recA.primaryFeedback.symptomNames = ['Stale 1', 'Stale 2', '', ''];
  recA.primaryFeedback.entries = [{ id: 'r1', healingNo: 'H1', healingDate: '2026-12-18', scales: ['7', '5', '', ''] }];
  recA.continuationSheets[0].entries = Array.from({ length: 12 }, (_, i) => ({
    id: `c_${i}`, healingNo: i === 11 ? 'H24' : '', healingDate: '', scales: [i === 11 ? '2' : '', '', '', ''],
  }));
  assert.equal((await healerA('POST', '/api/records', { record: recA })).status, 201);
  // Strict scanning code validation on API: Energy = C/D/N, Activation = U/O/N
  const badEnergyRec = blankRecord('rec_bad_e', 'Bad Energy');
  badEnergyRec.scanningSheets[0].rows = [{ id: 'r1', category: 'major', name: 'Basic', energyBefore: 'U', energyAfter: '', activationBefore: '', activationAfter: '' }];
  assert.equal((await healerA('POST', '/api/records', { record: badEnergyRec })).status, 400);
  const badActRec = blankRecord('rec_bad_a', 'Bad Activation');
  badActRec.scanningSheets[0].rows = [{ id: 'r1', category: 'major', name: 'Basic', energyBefore: '', energyAfter: '', activationBefore: 'C', activationAfter: '' }];
  assert.equal((await healerA('POST', '/api/records', { record: badActRec })).status, 400);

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
  const actRes = await anon('POST', '/api/invitations/activate', {
    patientName: 'Patient Alpha',
    code,
    username: 'patient_alpha',
    password: 'PatientPass#1',
    phone: '9876540011',
    countryCode: '+91',
  });
  assert.equal(actRes.status, 201);
  assert.equal(actRes.data.verificationRequired, true);
  // Pre-OTP login must fail
  assert.equal((await anon('POST', '/api/auth/login', { username: 'patient_alpha', password: 'PatientPass#1', portalRole: 'patient' })).status, 403);
  await verifyPatientOtpAndLogin(anon, actRes.data.verificationToken, '+919876540011', 'patient_alpha', 'PatientPass#1');
  // Reuse rejected
  assert.equal((await makeClient()('POST', '/api/invitations/verify', { patientName: 'Patient Alpha', code })).status, 410);
  console.log('4. Invitation code verification, activation, and single-use rejection: PASS');

  // 5. Patient isolation & field-level security + sync back to Healer A
  const ptSelf = await anon('GET', '/api/patient/record');
  assert.equal(ptSelf.status, 200);
  assert.equal(ptSelf.data.meta.id, 'rec_a_1');
  assert.equal(ptSelf.data.record.id, 'rec_a_1');
  assert.equal((await admin('GET', '/api/patient/record')).status, 403);
  assert.equal((await healerA('GET', '/api/patient/record')).status, 403);
  const ptList = await anon('GET', '/api/records');
  assert.deepEqual(ptList.data.items.map((i) => i.meta.id), ['rec_a_1']);
  assert.equal((await anon('GET', '/api/records/rec_b_1')).status, 404);

  const tampered = structuredClone(ptList.data.items[0].record);
  tampered.patientSection.age = '34';
  tampered.patientSection.healingDetails = 'HACKED BY PATIENT';
  tampered.patientSection.nameOfHealer = 'Fake Healer';
  tampered.status = 'completed';
  // Attempt to tamper with healer's 0-10 measurement table, sheetNo, and add an extra continuation sheet
  tampered.primaryFeedback.sheetNo = '99';
  tampered.primaryFeedback.symptomNames = ['HACKED', '', '', ''];
  tampered.primaryFeedback.entries = [{ id: 'r1', healingNo: 'H99', healingDate: '2026-12-19', scales: ['10', '', '', ''] }];
  tampered.primaryFeedback.qualitativeBoxes[0] = { feedback: 'Feeling much calmer after session 1.', healingNo: '1', date: '2026-12-18' };
  tampered.continuationSheets[0].entries = Array.from({ length: 12 }, (_, i) => ({
    id: `c_${i}`, healingNo: 'BAD', healingDate: '', scales: ['9', '', '', ''],
  }));
  tampered.continuationSheets[0].qualitativeBoxes[2] = { feedback: 'Walked outside peacefully today.', healingNo: '4', date: '2026-12-19' };
  tampered.continuationSheets.push({ id: 'fb_extra_hack', sheetNo: '3', symptomNames: ['', '', '', ''], entries: [], qualitativeBoxes: [] });
  const ptPut = await anon('PUT', '/api/records/rec_a_1', { record: tampered, expectedVersion: 1 });
  assert.equal(ptPut.status, 200);
  assert.equal(ptPut.data.meta.patientRevisionSummary.hasPendingUpdates, true);

  // Official healer record stays unchanged until Healer A explicitly accepts & imports
  const healerBeforeImport = await healerA('GET', '/api/records/rec_a_1');
  assert.equal(healerBeforeImport.data.record.patientSection.age, '');
  assert.equal(healerBeforeImport.data.meta.patientRevisionSummary.hasPendingUpdates, true);

  const revListA = await healerA('GET', '/api/records/rec_a_1/revisions');
  assert.equal(revListA.status, 200);
  const revAId = revListA.data.latestRevision.id;
  const importResA = await healerA('POST', `/api/records/rec_a_1/revisions/${revAId}/review`, { action: 'accept_all' });
  assert.equal(importResA.status, 200);

  const healerView = await healerA('GET', '/api/records/rec_a_1');
  assert.equal(healerView.data.record.patientSection.age, '34');
  assert.equal(healerView.data.record.patientSection.healingDetails, 'Secret healer protocol');
  assert.equal(healerView.data.record.patientSection.nameOfHealer, 'Dr. Healer Alpha');
  assert.equal(healerView.data.record.status, 'draft');
  // Healer's 0-10 measurement table & sheet count must remain completely intact, and symptomNames stay synced to Page 1
  assert.equal(healerView.data.record.primaryFeedback.sheetNo, '1');
  assert.equal(healerView.data.record.primaryFeedback.symptomNames[0], 'Back pain');
  assert.equal(healerView.data.record.primaryFeedback.symptomNames[1], 'Fatigue');
  assert.equal(healerView.data.record.continuationSheets[0].symptomNames[0], 'Back pain');
  assert.equal(healerView.data.record.continuationSheets[0].symptomNames[1], 'Fatigue');
  assert.equal(healerView.data.record.primaryFeedback.entries[0].healingNo, 'H1');
  assert.equal(healerView.data.record.primaryFeedback.entries[0].scales[0], '7');
  assert.equal(healerView.data.record.continuationSheets.length, 1);
  assert.equal(healerView.data.record.continuationSheets[0].entries[11].healingNo, 'H24');
  assert.equal(healerView.data.record.continuationSheets[0].entries[11].scales[0], '2');
  // Patient's qualitative feedback boxes must sync
  assert.equal(healerView.data.record.primaryFeedback.qualitativeBoxes[0].feedback, 'Feeling much calmer after session 1.');
  assert.equal(healerView.data.record.continuationSheets[0].qualitativeBoxes[2].feedback, 'Walked outside peacefully today.');
  console.log('5. Patient field-level whitelist (incl. 0-10 table protection & qualitative box sync) to Healer A: PASS');

  // 5b. Attachment sync & RBAC: patient uploads medical_report, blocked from protocol; Healer A downloads; Admin/Healer B blocked
  const sampleB64 = Buffer.from('%PDF-1.4 sample report').toString('base64');
  assert.equal((await anon('POST', '/api/records/rec_a_1/attachments', { id: 'att_proto', name: 'p.pdf', mimeType: 'application/pdf', size: 10, category: 'protocol', dataBase64: sampleB64 })).status, 403);
  assert.equal((await anon('POST', '/api/records/rec_a_1/attachments', { id: 'att_med_1', name: 'lab.pdf', mimeType: 'application/pdf', size: 22, category: 'medical_report', dataBase64: sampleB64 })).status, 201);
  const attHealer = await healerA('GET', '/api/records/rec_a_1/attachments/att_med_1');
  assert.equal(attHealer.status, 200);
  assert.equal(attHealer.data.dataBase64, sampleB64);
  assert.equal((await admin('GET', '/api/records/rec_a_1/attachments/att_med_1')).status, 404);
  assert.equal((await healerB('GET', '/api/records/rec_a_1/attachments/att_med_1')).status, 404);
  // Healer A resets own patient's password -> patient logs in directly (NO forced password change, and patient cannot change own password)
  assert.equal((await healerA('POST', '/api/records/rec_a_1/patient-account', { username: 'patient_alpha', password: 'ResetPass#2', active: true })).status, 200);
  const ptRelogin = makeClient();
  const relog = await ptRelogin('POST', '/api/auth/login', { username: 'patient_alpha', password: 'ResetPass#2', portalRole: 'patient' });
  assert.equal(relog.status, 200);
  assert.equal(relog.data.user.mustChangePassword, false);
  // Patient cannot change their own password (403)
  assert.equal((await ptRelogin('POST', '/api/auth/change-password', { currentPassword: 'ResetPass#2', newPassword: 'SelfChanged#9' })).status, 403);
  // Patient still logs straight into their record with the healer-set password
  assert.equal((await ptRelogin('GET', '/api/patient/record')).status, 200);
  // Healer A can view own patient's decrypted password on GET /api/records/:id, NOT on list, and patient cannot see patientAccount
  const withAudit = await healerA('GET', '/api/records/rec_a_1');
  assert.ok(Array.isArray(withAudit.data.auditLogs) && withAudit.data.auditLogs.length >= 4);
  assert.equal(withAudit.data.meta.patientAccount?.password, 'ResetPass#2');
  const hlrList = await healerA('GET', '/api/records');
  assert.equal(hlrList.data.items.find((i) => i.meta.id === 'rec_a_1')?.meta.patientAccount?.password, undefined);
  const ptSelfAfter = await ptRelogin('GET', '/api/patient/record');
  assert.equal(ptSelfAfter.data.meta.patientAccount, null);
  // Expired invitation rejected (generate a new invite for rec_b_1, replace it with a second invite so the first expires)
  const invB1 = await healerB('POST', '/api/records/rec_b_1/invitations');
  const invB2 = await healerB('POST', '/api/records/rec_b_1/invitations');
  assert.equal((await makeClient()('POST', '/api/invitations/verify', { patientName: 'Patient Beta', code: invB1.data.invitation.code })).status, 410);
  assert.equal((await makeClient()('POST', '/api/invitations/verify', { patientName: 'Patient Beta', code: invB2.data.invitation.code })).status, 200);
  console.log('5b. Attachments sync + RBAC, healer patient-password reset, audit logs, expired invite rejection: PASS');

  // 5c. Scenario A: Admin-owned patient invite -> activate -> save -> isolation (Healers blocked)
  const adminInv = await admin('POST', '/api/records/rec_admin_1/invitations');
  assert.equal(adminInv.status, 201);
  const adminPt = makeClient();
  const adminPtAct = await adminPt('POST', '/api/invitations/activate', {
    patientName: 'Admin Patient 1',
    code: adminInv.data.invitation.code,
    username: 'patient_admin1',
    password: 'AdminPtPass#1',
    phone: '9876540012',
    countryCode: '+91',
  });
  assert.equal(adminPtAct.status, 201);
  assert.equal(adminPtAct.data.verificationRequired, true);
  await verifyPatientOtpAndLogin(adminPt, adminPtAct.data.verificationToken, '+919876540012', 'patient_admin1', 'AdminPtPass#1');
  const adminPtSelf = await adminPt('GET', '/api/patient/record');
  assert.equal(adminPtSelf.status, 200);
  assert.equal(adminPtSelf.data.meta.id, 'rec_admin_1');
  const adminPtUpdated = structuredClone(adminPtSelf.data.record);
  adminPtUpdated.patientSection.city = 'Bengaluru';
  adminPtUpdated.patientSection.healingDetails = 'TAMPER_ATTEMPT';
  assert.equal((await adminPt('PUT', '/api/records/rec_admin_1', { record: adminPtUpdated, expectedVersion: 1 })).status, 200);
  const adminRevList = await admin('GET', '/api/records/rec_admin_1/revisions');
  assert.equal(adminRevList.status, 200);
  assert.equal((await admin('POST', `/api/records/rec_admin_1/revisions/${adminRevList.data.latestRevision.id}/review`, { action: 'accept_all' })).status, 200);
  const adminCheck = await admin('GET', '/api/records/rec_admin_1');
  assert.equal(adminCheck.data.record.patientSection.city, 'Bengaluru');
  assert.equal(adminCheck.data.record.patientSection.healingDetails, '');
  assert.equal((await healerA('GET', '/api/records/rec_admin_1')).status, 404);
  assert.equal((await adminPt('GET', '/api/records/rec_a_1')).status, 404);
  console.log('5c. Scenario A (Admin-owned patient invite, save, field guard, healer isolation): PASS');

  // 5d. Same-browser multi-tab portal isolation (shared cookie jar for Admin + Healer A + Patient of Healer A)
  const sharedJar = new Map();
  const tabAdmin = makeClient(sharedJar);
  const tabHealer = makeClient(sharedJar);
  const tabPatient = makeClient(sharedJar);
  const rAdm = await tabAdmin('POST', '/api/auth/login', { username: 'PH1', password: 'AdminStrong#1', portalRole: 'admin' });
  assert.equal(rAdm.status, 200);
  const rHlr = await tabHealer('POST', '/api/auth/login', { username: 'healerA', password: 'HealerPassA#1', portalRole: 'healer' });
  assert.equal(rHlr.status, 200);
  const rPt = await tabPatient('POST', '/api/auth/login', { username: 'patient_alpha', password: 'ResetPass#2', portalRole: 'patient' });
  assert.equal(rPt.status, 200);
  // Admin logs in AGAIN on the same cookie jar (previously overwrote acph_session and broke Patient tab save with 404!)
  assert.equal((await tabAdmin('POST', '/api/auth/login', { username: 'PH1', password: 'AdminStrong#1', portalRole: 'admin' })).status, 200);
  // Patient tab MUST still load and save its Healer-owned record!
  const ptTabRec = await tabPatient('GET', '/api/patient/record', undefined, { 'x-acph-portal': 'patient', 'x-acph-user-id': rPt.data.user.id });
  assert.equal(ptTabRec.status, 200);
  ptTabRec.data.record.patientSection.city = 'Chennai';
  const ptTabSave = await tabPatient('PUT', `/api/records/${ptTabRec.data.meta.id}`, { record: ptTabRec.data.record }, { 'x-acph-portal': 'patient', 'x-acph-user-id': rPt.data.user.id });
  assert.equal(ptTabSave.status, 200);
  assert.equal(ptTabSave.data.record.patientSection.city, 'Chennai');
  // Portal-scoped logout: Admin logs out -> Patient tab stays logged in and can still save!
  assert.equal((await tabAdmin('POST', '/api/auth/logout', undefined, { 'x-acph-portal': 'admin' })).status, 200);
  assert.equal((await tabAdmin('GET', '/api/records', undefined, { 'x-acph-portal': 'admin' })).status, 401);
  ptTabRec.data.record.patientSection.state = 'Tamil Nadu';
  assert.equal((await tabPatient('PUT', `/api/records/${ptTabRec.data.meta.id}`, { record: ptTabRec.data.record }, { 'x-acph-portal': 'patient', 'x-acph-user-id': rPt.data.user.id })).status, 200);
  // Same-portal cross-tab mismatch: another patient logs into the same cookie jar -> old Patient tab gets 409 SESSION_MISMATCH
  const tabPatient2 = makeClient(sharedJar);
  assert.equal((await tabPatient2('POST', '/api/auth/login', { username: 'patient_admin1', password: 'AdminPtPass#1', portalRole: 'patient' })).status, 200);
  const mismatch = await tabPatient('PUT', `/api/records/${ptTabRec.data.meta.id}`, { record: ptTabRec.data.record }, { 'x-acph-portal': 'patient', 'x-acph-user-id': rPt.data.user.id });
  assert.equal(mismatch.status, 409);
  assert.equal(mismatch.data.code, 'SESSION_MISMATCH');
  console.log('5d. Same-browser multi-tab portal cookies, scoped logout, and 409 SESSION_MISMATCH guard: PASS');

  // 5e. Global Healer Signature: upload, validation, persistence across logout/login, global record resolution, Admin & Healer B isolation, replace & remove
  const tinyPngA = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=';
  const tinyPngB = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  // Patient forbidden (403)
  assert.equal((await adminPt('PUT', '/api/auth/signature', { signatureImage: tinyPngA })).status, 403);
  // Invalid file format & fake magic bytes rejected (400)
  assert.equal((await healerA('PUT', '/api/auth/signature', { signatureImage: 'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7' })).status, 400);
  assert.equal((await healerA('PUT', '/api/auth/signature', { signatureImage: 'data:image/png;base64,bm90LWEtcG5n' })).status, 400);
  // Healer A uploads valid PNG signature
  const sigUp = await healerA('PUT', '/api/auth/signature', { signatureImage: tinyPngA });
  assert.equal(sigUp.status, 200);
  assert.equal(sigUp.data.user.signatureImage, tinyPngA);
  // Persists on fresh login & applies automatically to existing + second record
  const hlrARe = makeClient();
  const hlrAReLogin = await hlrARe('POST', '/api/auth/login', { username: 'healerA', password: 'HealerPassA#1', portalRole: 'healer' });
  assert.equal(hlrAReLogin.data.user.signatureImage, tinyPngA);
  assert.equal((await hlrARe('GET', '/api/records/rec_a_1')).data.meta.ownerSignatureImage, tinyPngA);
  assert.equal((await hlrARe('POST', '/api/records', { record: blankRecord('rec_a_2', 'Patient Alpha 2') })).status, 201);
  assert.equal((await hlrARe('GET', '/api/records/rec_a_2')).data.meta.ownerSignatureImage, tinyPngA);
  // Admin cannot see Healer A's signature in /api/admin/healers, CAN see decrypted healer password (updated after change-password)
  const admHealers = await admin('GET', '/api/admin/healers');
  assert.ok(admHealers.data.healers.every((h) => h.signatureImage === null));
  const healerAEntry = admHealers.data.healers.find((h) => h.username === 'healerA');
  assert.equal(healerAEntry?.password, 'HealerPassA#1');
  assert.equal((await healerA('GET', '/api/admin/healers')).status, 403);
  // Healer B has no signature & uploads a separate one without affecting Healer A
  assert.equal((await healerB('GET', '/api/records/rec_b_1')).data.meta.ownerSignatureImage, null);
  assert.equal((await healerB('PUT', '/api/auth/signature', { signatureImage: tinyPngB })).status, 200);
  assert.equal((await hlrARe('GET', '/api/records/rec_a_1')).data.meta.ownerSignatureImage, tinyPngA);
  // Replace Healer A signature -> immediately reflects on BOTH rec_a_1 and rec_a_2
  assert.equal((await hlrARe('PUT', '/api/auth/signature', { signatureImage: tinyPngB })).status, 200);
  assert.equal((await hlrARe('GET', '/api/records/rec_a_1')).data.meta.ownerSignatureImage, tinyPngB);
  assert.equal((await hlrARe('GET', '/api/records/rec_a_2')).data.meta.ownerSignatureImage, tinyPngB);
  // Clean up rec_a_2 so browser test still clicks Patient Alpha first
  assert.equal((await hlrARe('DELETE', '/api/records/rec_a_2')).status, 200);
  console.log('5e. Global healer signature (upload, validation, persistence, multi-record sync, isolation, replace): PASS');

  // 5f. Feedback Assistant History RBAC (Healer A owns rec_a_1; Patient, Healer B, and Admin are denied)
  const sampleHist = {
    sheetId: 'primary',
    currentSessionId: 's1',
    step: { kind: 'field', rowIdx: 0, fieldIdx: 0 },
    status: 'active',
    lastEnteredStep: null,
    updatedAt: new Date().toISOString(),
    sessions: [{ sessionId: 's1', startedAt: new Date().toISOString(), updatedAt: new Date().toISOString(), status: 'active', messages: [], events: [] }],
  };
  assert.equal((await adminPt('GET', `/api/records/rec_a_1/feedback-assistant/rbac_test_sheet`)).status, 404);
  assert.equal((await adminPt('PUT', `/api/records/rec_a_1/feedback-assistant/rbac_test_sheet`, { history: sampleHist })).status, 404);
  assert.equal((await healerB('GET', `/api/records/rec_a_1/feedback-assistant/rbac_test_sheet`)).status, 404);
  assert.equal((await admin('GET', `/api/records/rec_a_1/feedback-assistant/rbac_test_sheet`)).status, 404);
  assert.equal((await healerA('PUT', `/api/records/rec_a_1/feedback-assistant/rbac_test_sheet`, { history: sampleHist })).status, 200);
  const gotHist = await healerA('GET', `/api/records/rec_a_1/feedback-assistant/rbac_test_sheet`);
  assert.equal(gotHist.status, 200);
  assert.equal(gotHist.data.history.currentSessionId, 's1');
  console.log('5f. Feedback Assistant conversation history owner-only RBAC & persistence: PASS');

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
  await page.getByRole('row', { name: /Open healing record for Patient Alpha/i }).waitFor({ timeout: 10000 });
  assert.equal(await page.getByRole('button', { name: /Upload Signature/i }).count(), 1);
  await page.getByRole('button', { name: /Edit/i }).first().click();
  await page.locator('#patient-age').waitFor();
  assert.equal(await page.locator('#patient-age').inputValue(), '34');
  // General AI Assistant must be completely absent from Section 1
  assert.equal(await page.getByRole('button', { name: /Open AI Assistant|AI Assistant – Fill My Form/i }).count(), 0);

  // Install deterministic SpeechRecognition, getUserMedia (persistent stream tracking), and speechSynthesis mocks
  await page.evaluate(() => {
    window.__mockRecs = [];
    window.__gumCalls = 0;
    window.__trackStops = 0;
    window.__ttsSpeaking = false;
    window.__ttsCount = 0;
    let ttsTimer = null;

    const MockRec = class {
      constructor() {
        this.active = false;
        window.__mockRecs.push(this);
      }
      start() { this.active = true; }
      stop() { this.active = false; this.onend?.(); }
      abort() { this.active = false; this.onend?.(); }
    };
    Object.defineProperty(window, 'SpeechRecognition', { value: MockRec, configurable: true, writable: true });
    Object.defineProperty(window, 'webkitSpeechRecognition', { value: MockRec, configurable: true, writable: true });

    const mockMediaDevices = {
      getUserMedia: async () => {
        window.__gumCalls += 1;
        const track = {
          kind: 'audio',
          readyState: 'live',
          onended: null,
          stop() {
            if (this.readyState !== 'ended') {
              this.readyState = 'ended';
              window.__trackStops += 1;
            }
          },
        };
        return { getTracks: () => [track] };
      },
    };
    Object.defineProperty(navigator, 'mediaDevices', { value: mockMediaDevices, configurable: true, writable: true });

    const mockSynth = {
      cancel() {
        if (ttsTimer) { clearTimeout(ttsTimer); ttsTimer = null; }
        window.__ttsSpeaking = false;
      },
      speak(utter) {
        this.cancel();
        window.__ttsCount += 1;
        window.__ttsSpeaking = true;
        ttsTimer = setTimeout(() => {
          ttsTimer = null;
          window.__ttsSpeaking = false;
          utter.onend?.();
        }, 30);
      },
    };
    Object.defineProperty(window, 'speechSynthesis', { value: mockSynth, configurable: true, writable: true });
    if (typeof window.SpeechSynthesisUtterance === 'undefined') {
      window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
    }
  });

  const waitForNextRec = async (prevCount) => {
    await page.waitForFunction(
      (n) => window.__mockRecs.length > n && window.__mockRecs.at(-1)?.active === true,
      prevCount,
      { timeout: 6000 },
    );
  };

  // Go to Section 2 (Scanning), verify strict C/D/N and U/O/N dropdowns, test Guided Scanning Assistant, and add 2 extra sheets -> 3 total
  await page.getByRole('navigation', { name: 'ACPH Form Sections' }).getByRole('button').nth(1).click();
  await page.getByRole('button', { name: /Start Scanning Assistant/i }).click();
  const scanPanel = page.getByRole('region', { name: 'Guided Scanning Assistant' });
  const scanInput = scanPanel.getByLabel('Scanning Assistant response');
  await scanInput.waitFor();
  // Mic must NEVER auto-activate when opening assistant
  await scanPanel.getByText('Microphone Off').waitFor();
  assert.equal(await page.evaluate(() => window.__gumCalls), 0);
  // Answer Basic Chakra's 4 questions
  for (const ans of ['Congested', 'Depleted', 'Underactivated', 'Normal']) {
    await scanInput.fill(ans);
    await scanInput.press('Enter');
  }
  assert.equal(await page.getByLabel('Basic Energy Level Before Healing', { exact: true }).inputValue(), 'C');
  assert.equal(await page.getByLabel('Basic Energy Level After Healing', { exact: true }).inputValue(), 'D');
  assert.equal(await page.getByLabel('Basic Activation Level Before Healing', { exact: true }).inputValue(), 'U');
  assert.equal(await page.getByLabel('Basic Activation Level After Healing', { exact: true }).inputValue(), 'N');
  // Ask about options without treating it as an answer
  await scanInput.fill('What are the energy level options?');
  await scanInput.press('Enter');
  await page.getByText(/The available options are Congested, Depleted and Normal/i).waitFor();
  // Reject invalid Activation word on Energy field
  await scanInput.fill('Underactivated');
  await scanInput.press('Enter');
  await page.getByText(/Underactivated is an Activation Level option/i).waitFor();
  assert.equal(await page.getByLabel('Sex Energy Level Before Healing', { exact: true }).inputValue(), '');
  // Test Continuous Microphone Mode on Page 2: ONE click to Start -> 5 consecutive answers -> auto-recovery -> Stop releases stream -> manual -> resume
  await page.waitForFunction(() => !window.__ttsSpeaking, { timeout: 5000 });
  const recsBeforeScanStart = await page.evaluate(() => window.__mockRecs.length);
  await scanPanel.getByRole('button', { name: /^Start Microphone$/i }).click();
  await scanPanel.getByText('Microphone Active').waitFor();
  await waitForNextRec(recsBeforeScanStart);
  assert.equal(await page.evaluate(() => window.__gumCalls), 1, 'getUserMedia must be called only once');
  assert.equal(await page.evaluate(() => window.__trackStops), 0);

  // Answer 1 (Sex Energy Before): interim ignored + 3x duplicate final -> commits ONCE
  let recCount = await page.evaluate(() => window.__mockRecs.length);
  await page.evaluate(() => {
    const rec = window.__mockRecs.at(-1);
    rec.onresult?.({ resultIndex: 0, results: [{ isFinal: false, length: 1, 0: { transcript: 'Norm' } }] });
    const finalEv = { resultIndex: 0, results: [{ isFinal: true, length: 1, 0: { transcript: 'Normal, Normal, Normal' } }] };
    rec.onresult?.(finalEv);
    rec.onresult?.(finalEv);
    rec.onresult?.(finalEv);
  });
  assert.equal(await page.getByLabel('Sex Energy Level Before Healing', { exact: true }).inputValue(), 'N');
  assert.equal(await page.getByLabel('Sex Energy Level After Healing', { exact: true }).inputValue(), '');

  // Verify TTS self-hearing suppression: recognition instance is aborted (not active) while AI is speaking
  const activeWhileSpeaking = await page.evaluate(() => window.__ttsSpeaking && window.__mockRecs.at(-1)?.active);
  assert.equal(Boolean(activeWhileSpeaking), false, 'Recognition must be paused while AI speaks');

  // Answers 2–5 WITHOUT clicking Start Microphone again!
  const consecutiveScanAnswers = ['Normal', 'Normal', 'Overactivated', 'Congested'];
  for (const word of consecutiveScanAnswers) {
    await waitForNextRec(recCount);
    recCount = await page.evaluate(() => window.__mockRecs.length);
    await page.evaluate((w) => {
      window.__mockRecs.at(-1).onresult?.({ resultIndex: 0, results: [{ isFinal: true, length: 1, 0: { transcript: w } }] });
    }, word);
  }
  assert.equal(await page.getByLabel('Sex Energy Level After Healing', { exact: true }).inputValue(), 'N');
  assert.equal(await page.getByLabel('Sex Activation Level Before Healing', { exact: true }).inputValue(), 'N');
  assert.equal(await page.getByLabel('Sex Activation Level After Healing', { exact: true }).inputValue(), 'O');
  assert.equal(await page.getByLabel('Navel Energy Level Before Healing', { exact: true }).inputValue(), 'C');
  // Still the EXACT same single persistent MediaStream!
  assert.equal(await page.evaluate(() => window.__gumCalls), 1);

  // Verify automatic recovery when SpeechRecognition unexpectedly terminates (onend)
  await waitForNextRec(recCount);
  recCount = await page.evaluate(() => window.__mockRecs.length);
  await page.evaluate(() => window.__mockRecs.at(-1).onend?.());
  await waitForNextRec(recCount);
  assert.equal(await page.evaluate(() => window.__gumCalls), 1);

  // Click Stop Microphone -> stops capture & releases tracks immediately, shows Microphone Stopped
  await scanPanel.getByRole('button', { name: /^Stop Microphone$/i }).click();
  await scanPanel.getByText('Microphone Stopped').waitFor();
  assert.equal(await page.evaluate(() => window.__trackStops), 1);
  // Completed answers preserved; manual input still works while stopped
  await scanInput.fill('Depleted');
  await scanInput.press('Enter');
  assert.equal(await page.getByLabel('Navel Energy Level After Healing', { exact: true }).inputValue(), 'D');
  // Click Start Microphone again -> resumes from current unanswered question (Navel Activation Before)
  await page.waitForFunction(() => !window.__ttsSpeaking, { timeout: 5000 });
  recCount = await page.evaluate(() => window.__mockRecs.length);
  await scanPanel.getByRole('button', { name: /^Start Microphone$/i }).click();
  await scanPanel.getByText('Microphone Active').waitFor();
  await waitForNextRec(recCount);
  await page.evaluate(() => {
    window.__mockRecs.at(-1).onresult?.({ resultIndex: 0, results: [{ isFinal: true, length: 1, 0: { transcript: 'Underactivated' } }] });
  });
  assert.equal(await page.getByLabel('Navel Activation Level Before Healing', { exact: true }).inputValue(), 'U');

  // Test Voice-Controlled Organ / Mini Chakra entry (1st row = Liver, 2nd row = Spleen Mini Chakra, 3rd refused)
  const speakScan = async (word) => {
    const prev = await page.evaluate(() => window.__mockRecs.length);
    await waitForNextRec(prev - 1);
    const cur = await page.evaluate(() => window.__mockRecs.length);
    await page.evaluate((w) => {
      window.__mockRecs.at(-1).onresult?.({ resultIndex: 0, results: [{ isFinal: true, length: 1, 0: { transcript: w } }] });
    }, word);
    return cur;
  };
  await waitForNextRec(recCount + 1);
  recCount = await speakScan('Add Organ');
  await scanPanel.getByText(/What is the name of the Organ or Mini Chakra/i).waitFor();
  await waitForNextRec(recCount);
  recCount = await speakScan('Liver');
  await scanPanel.getByText(/Liver added\. Let's record its scanning results/i).waitFor();
  assert.equal(await page.getByLabel('Organ or Mini Chakra 1 Name').inputValue(), 'Liver');
  for (const ans of ['Congested', 'Normal', 'Overactivated', 'Normal']) {
    await waitForNextRec(recCount);
    recCount = await speakScan(ans);
  }
  assert.equal(await page.getByLabel('Liver Energy Level Before Healing', { exact: true }).inputValue(), 'C');
  assert.equal(await page.getByLabel('Liver Energy Level After Healing', { exact: true }).inputValue(), 'N');
  assert.equal(await page.getByLabel('Liver Activation Level Before Healing', { exact: true }).inputValue(), 'O');
  assert.equal(await page.getByLabel('Liver Activation Level After Healing', { exact: true }).inputValue(), 'N');
  await scanPanel.getByText(/Liver scanning completed successfully/i).waitFor();
  // Add 2nd organ via "Add Mini Chakra"
  await waitForNextRec(recCount);
  recCount = await speakScan('Add Mini Chakra');
  await waitForNextRec(recCount);
  recCount = await speakScan('Spleen Mini Chakra');
  assert.equal(await page.getByLabel('Organ or Mini Chakra 2 Name').inputValue(), 'Spleen Mini Chakra');
  for (const ans of ['Depleted', 'Normal', 'Underactivated', 'Normal']) {
    await waitForNextRec(recCount);
    recCount = await speakScan(ans);
  }
  assert.equal(await page.getByLabel('Spleen Mini Chakra Energy Level Before Healing', { exact: true }).inputValue(), 'D');
  assert.equal(await page.getByLabel('Spleen Mini Chakra Activation Level Before Healing', { exact: true }).inputValue(), 'U');
  // Attempting a 3rd organ (after stepping back so input is visible) must be refused without overwriting either row
  await scanPanel.getByRole('button', { name: /Previous Question/i }).click();
  await scanInput.fill('Add Organ');
  await scanInput.press('Enter');
  await scanPanel.getByText(/Both available Organ \/ Mini Chakra rows have already been used/i).waitFor();
  assert.equal(await page.getByLabel('Organ or Mini Chakra 1 Name').inputValue(), 'Liver');
  assert.equal(await page.getByLabel('Organ or Mini Chakra 2 Name').inputValue(), 'Spleen Mini Chakra');
  assert.equal(await page.locator('input[aria-label^="Organ or Mini Chakra "]').count(), 2);

  await scanPanel.getByRole('button', { name: /Stop Scanning/i }).click();
  assert.equal(await page.evaluate(() => window.__trackStops), 2);
  console.log('7a-scan-mic. Page 2 Continuous Mic + Voice Organ/Mini Chakra Entry (1st, 2nd, 3rd refused): PASS');
  const checkScanOptions = async () => {
    const energyVals = await page.getByLabel('Basic Energy Level Before Healing', { exact: true }).locator('option').evaluateAll((els) => els.map((e) => e.value));
    const actVals = await page.getByLabel('Basic Activation Level Before Healing', { exact: true }).locator('option').evaluateAll((els) => els.map((e) => e.value));
    assert.deepEqual(energyVals, ['', 'C', 'D', 'N']);
    assert.deepEqual(actVals, ['', 'U', 'O', 'N']);
  };
  await checkScanOptions();
  await page.getByRole('button', { name: /Add Another Scanning Sheet/i }).click();
  await checkScanOptions();
  await page.getByRole('button', { name: /Add Another Scanning Sheet/i }).click();
  assert.equal(await page.getByRole('button', { name: /Scanning Sheet \d/i }).count(), 3);

  // Go to Section 3 (Feedback 1) & test Guided Feedback Assistant end-to-end
  await page.getByRole('navigation', { name: 'ACPH Form Sections' }).getByRole('button').nth(2).click();
  await page.locator('[id^="symptom-col-"]').first().waitFor();
  assert.equal((await page.locator('[id^="symptom-col-"]').nth(0).textContent()).trim(), 'Back pain');
  assert.equal((await page.locator('[id^="symptom-col-"]').nth(1).textContent()).trim(), 'Fatigue');
  assert.equal(await page.locator('thead input').count(), 0);

  // Start Feedback Assistant on Sheet 1 (Row 1 is already complete from step 2, so assistant lands directly on Row 2 Healing No)
  await page.getByRole('button', { name: /Start Feedback Assistant/i }).click();
  const fbPanel = page.getByRole('region', { name: 'Guided Feedback Assistant' });
  const fbInput = fbPanel.getByLabel('Feedback Assistant response');
  await fbInput.waitFor();
  await fbPanel.getByText(/Row 2 of 12 · Healing Number/i).waitFor();
  await fbPanel.getByText('Microphone Off').waitFor();

  // Click Start Microphone ONCE and complete Healing No -> Date -> Confirm -> Ratings without clicking again
  const gumBeforeFb = await page.evaluate(() => window.__gumCalls);
  let fbRecCount = await page.evaluate(() => window.__mockRecs.length);
  await fbPanel.getByRole('button', { name: /^Start Microphone$/i }).click();
  await fbPanel.getByText('Microphone Active').waitFor();
  await waitForNextRec(fbRecCount);
  assert.equal(await page.evaluate(() => window.__gumCalls), gumBeforeFb + 1);

  const speakFb = async (text, { interim, duplicate } = {}) => {
    fbRecCount = await page.evaluate(() => window.__mockRecs.length);
    await page.evaluate(({ t, iText, dup }) => {
      const rec = window.__mockRecs.at(-1);
      if (iText) rec.onresult?.({ resultIndex: 0, results: [{ isFinal: false, length: 1, 0: { transcript: iText } }] });
      const ev = { resultIndex: 0, results: [{ isFinal: true, length: 1, 0: { transcript: t } }] };
      rec.onresult?.(ev);
      if (dup) rec.onresult?.(ev);
    }, { t: text, iText: interim, dup: duplicate });
    await waitForNextRec(fbRecCount);
  };

  // Healing No 3 via interim-only + onend (simulates Chrome ending a short word without firing isFinal=true!)
  fbRecCount = await page.evaluate(() => window.__mockRecs.length);
  await page.evaluate(() => {
    const rec = window.__mockRecs.at(-1);
    rec.onresult?.({ resultIndex: 0, results: [{ isFinal: false, length: 2, 0: { transcript: 'unrecognized' }, 1: { transcript: '3' } }] });
    rec.onend?.();
  });
  await waitForNextRec(fbRecCount);
  assert.equal(await page.getByLabel('Row 1 Healing No').inputValue(), 'H1');
  assert.equal(await page.getByLabel('Row 2 Healing No').inputValue(), '3');
  // Invalid date rejected
  await speakFb('32-13-2026');
  await fbPanel.getByText(/not a valid calendar date/i).waitFor();
  // Speak "12 12 2026" -> must NOT collapse "12 12" -> interpreted as 12-12-2026 -> confirm Yes
  await speakFb('12 12 2026');
  await fbPanel.getByText(/12 December 2026 \(12-12-2026\)/i).first().waitFor();
  await speakFb('Yes');
  assert.equal(await page.getByLabel('Row 2 Healing Date').inputValue(), '2026-12-12');
  // Invalid rating 11 rejected
  await speakFb('11');
  await fbPanel.getByText(/The rating must be between 0 and 10/i).first().waitFor();
  // Symptom 1 rating 10 via duplicate final voice events -> commits ONLY ONCE
  await speakFb('10, 10, 10', { duplicate: true });
  assert.equal(await page.getByLabel('Row 2 Symptom 1 Scale 0 to 10').inputValue(), '10');
  assert.equal(await page.getByLabel('Row 2 Symptom 2 Scale 0 to 10').inputValue(), '');
  // Still only ONE getUserMedia call for the entire Feedback Sheet 1 flow!
  assert.equal(await page.evaluate(() => window.__gumCalls), gumBeforeFb + 1);
  // Stop Microphone midway and continue manually
  const stopsBeforeFbStop = await page.evaluate(() => window.__trackStops);
  await fbPanel.getByRole('button', { name: /^Stop Microphone$/i }).click();
  await fbPanel.getByText('Microphone Stopped').waitFor();
  assert.equal(await page.evaluate(() => window.__trackStops), stopsBeforeFbStop + 1);
  // Enter Symptom 2 rating 6, then Symptoms 3 & 4 are empty on Page 1 -> Skip both
  await fbInput.fill('6');
  await fbInput.press('Enter');
  assert.equal(await page.getByLabel('Row 2 Symptom 2 Scale 0 to 10').inputValue(), '6');
  await fbInput.fill('Skip');
  await fbInput.press('Enter');
  await fbInput.fill('Skip');
  await fbInput.press('Enter');
  assert.equal(await page.getByLabel('Row 2 Symptom 3 Scale 0 to 10').inputValue(), '');
  assert.equal(await page.getByLabel('Row 2 Symptom 4 Scale 0 to 10').inputValue(), '');
  // Continue to Row 3
  await fbInput.fill('Yes');
  await fbInput.press('Enter');
  // Enter Healing No 3 and stop midway
  await fbInput.fill('3');
  await fbInput.press('Enter');
  assert.equal(await page.getByLabel('Row 3 Healing No').inputValue(), '3');
  await fbPanel.getByRole('button', { name: /^Stop$/i }).click();
  await fbPanel.getByText(/Assistant stopped/i).waitFor();
  assert.equal(await page.getByLabel('Row 3 Healing Date').inputValue(), '');
  // Close assistant, save draft, reopen, and verify conversation history & Resume
  await fbPanel.getByRole('button', { name: /Close Feedback Assistant/i }).click();
  await page.getByRole('button', { name: /Save Draft/i }).first().click();
  await page.getByText('Saved successfully.').waitFor({ timeout: 10000 });
  await page.getByRole('button', { name: /Start Feedback Assistant/i }).click();
  await fbPanel.getByText(/Assistant stopped/i).waitFor();
  await fbPanel.getByRole('button', { name: /View Previous History/i }).click();
  await fbPanel.getByText(/Conversation History \(Feedback Sheet 1\)/i).waitFor();
  await fbPanel.getByRole('button', { name: /Resume Previous Session/i }).click();
  // Enter spoken date "12th December two thousand and twenty-six" on Row 3
  await fbInput.fill('12th December two thousand and twenty-six');
  await fbInput.press('Enter');
  await fbPanel.getByRole('button', { name: /Yes, Correct \(12-12-2026\)/i }).click();
  assert.equal(await page.getByLabel('Row 3 Healing Date').inputValue(), '2026-12-12');
  // Test legitimate repeated identical rating (10) on Row 3 Symptom 1 & 2
  await fbInput.fill('10');
  await fbInput.press('Enter');
  await fbInput.fill('10');
  await fbInput.press('Enter');
  assert.equal(await page.getByLabel('Row 3 Symptom 1 Scale 0 to 10').inputValue(), '10');
  assert.equal(await page.getByLabel('Row 3 Symptom 2 Scale 0 to 10').inputValue(), '10');
  // Start New Session preserves table data & adds session 2
  await fbPanel.getByRole('button', { name: /Start New Session/i }).click();
  assert.equal(await page.getByLabel('Row 2 Healing No').inputValue(), '3');
  assert.equal(await page.getByLabel('Row 3 Healing No').inputValue(), '3');
  // Verify DD-MM-YYYY caption is displayed in the table
  await page.getByText('12-12-2026').first().waitFor();
  // Verify patient's qualitative feedback Box 1 was NOT overwritten
  assert.equal(await page.locator('textarea').first().inputValue(), 'Feeling much calmer after session 1.');
  await fbPanel.getByRole('button', { name: /Close Feedback Assistant/i }).click();
  console.log('7a-fb. Feedback Assistant (voice, dates, dedupe, validation, stop/resume, history): PASS');

  // Go to Section 4 (Feedback Continuation), verify synced symptoms & independent continuous mic assistant, and add 2 extra sheets -> 3 continuation (4 total feedback)
  await page.getByRole('navigation', { name: 'ACPH Form Sections' }).getByRole('button').nth(3).click();
  assert.equal((await page.locator('[id^="symptom-col-"]').nth(0).textContent()).trim(), 'Back pain');
  await page.getByRole('button', { name: /Start Feedback Assistant/i }).click();
  await page.getByRole('region', { name: 'Guided Feedback Assistant' }).getByRole('button', { name: /^Start Microphone$/i }).waitFor();
  await page.getByRole('region', { name: 'Guided Feedback Assistant' }).getByRole('button', { name: /^Stop Microphone$/i }).waitFor();
  await page.getByRole('button', { name: /Add Another Feedback Sheet/i }).click();
  assert.equal((await page.locator('[id^="symptom-col-"]').nth(0).textContent()).trim(), 'Back pain');
  await page.getByRole('region', { name: 'Guided Feedback Assistant' }).getByRole('button', { name: /^Start Microphone$/i }).waitFor();
  await page.getByRole('region', { name: 'Guided Feedback Assistant' }).getByRole('button', { name: /Close Feedback Assistant/i }).click();
  await page.getByRole('button', { name: /Add Another Feedback Sheet/i }).click();

  // Verify Section 6 displays Healer A's uploaded profile signature automatically
  await page.getByRole('navigation', { name: 'ACPH Form Sections' }).getByRole('button').nth(5).click();
  await page.locator('img[alt="Healer profile signature"]').waitFor();
  assert.equal(await page.locator('img[alt="Healer profile signature"]').getAttribute('src'), tinyPngB);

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

  // 7c. Real 2-tab test in the SAME browser context: Patient tab edits & saves while Admin logs in on a 3rd tab!
  const ptPage = await ctx.newPage();
  await ptPage.goto(BASE, { waitUntil: 'networkidle' });
  // Note: because Healer is logged in on ctx, sign in as Patient via a fresh invite or logout? Use ?invite= on a fresh tab!
  await ptPage.evaluate(() => sessionStorage.setItem('acph_tab_portal', 'patient'));
  await ptPage.reload({ waitUntil: 'networkidle' });
  await ptPage.getByRole('tab', { name: /Patient/i }).click();
  await ptPage.locator('#login-username').fill('patient_alpha');
  await ptPage.locator('#login-password').fill('ResetPass#2');
  await ptPage.getByRole('button', { name: /Sign in as Patient/i }).click();
  await ptPage.getByText('Welcome, Patient Alpha').waitFor({ timeout: 10000 });

  // Open 3rd tab as Admin (different role) in the SAME browser context
  const adminPage = await ctx.newPage();
  await adminPage.goto(BASE, { waitUntil: 'networkidle' });
  await adminPage.evaluate(() => sessionStorage.setItem('acph_tab_portal', 'admin'));
  await adminPage.reload({ waitUntil: 'networkidle' });
  await adminPage.getByRole('tab', { name: /Admin/i }).click();
  await adminPage.locator('#login-username').fill('PH1');
  await adminPage.locator('#login-password').fill('AdminStrong#1');
  await adminPage.getByRole('button', { name: /Sign in as Admin/i }).click();
  await adminPage.getByText('Healer Accounts', { exact: true }).waitFor({ timeout: 10000 });
  // Admin can reveal registered healer username & password
  await adminPage.getByRole('button', { name: /Show password for Dr\. Healer Alpha/i }).click();
  await adminPage.getByText('HealerPassA#1').waitFor();

  // Back to Patient tab: unlock if approved, edit My Details -> click Save -> expect "Saved – Awaiting Healer Review"
  await ptPage.getByRole('button', { name: /My Details/i }).click();
  if ((await ptPage.getByRole('button', { name: /Request an Update/i }).count()) > 0) {
    await ptPage.getByRole('button', { name: /Request an Update/i }).click();
  }
  await ptPage.locator('#patient-age').waitFor();
  await ptPage.locator('#patient-age').fill('35');
  await ptPage.getByRole('button', { name: /^Save$/i }).click();
  await ptPage.getByText('Saved – Awaiting Healer Review').first().waitFor({ timeout: 10000 });
  // Verify Patient Feedback 1 & 2 show ONLY the 3 qualitative feedback boxes (no 0-10 table, no Add Sheet button)
  await ptPage.getByRole('button', { name: /^Feedback 1$/i }).click();
  await ptPage.getByText("Patient's Feedback – Box 1").waitFor();
  assert.equal(await ptPage.getByText("Patient's Feedback – Box 2").count(), 1);
  assert.equal(await ptPage.getByText("Patient's Feedback – Box 3").count(), 1);
  assert.equal(await ptPage.locator('textarea').count(), 3);
  assert.equal(await ptPage.getByText(/Improvement measurement from the start/i).count(), 0);
  assert.equal(await ptPage.locator('table').count(), 0);
  assert.equal(await ptPage.getByRole('button', { name: /Start Feedback Assistant/i }).count(), 0);
  await ptPage.getByRole('button', { name: /^Feedback 2$/i }).click();
  await ptPage.getByText("Patient's Feedback – Box 1").waitFor();
  assert.equal(await ptPage.locator('textarea').count(), 3);
  assert.equal(await ptPage.getByText(/Improvement measurement from the start/i).count(), 0);
  assert.equal(await ptPage.locator('table').count(), 0);
  assert.equal(await ptPage.getByRole('button', { name: /Start Feedback Assistant/i }).count(), 0);
  assert.equal(await ptPage.getByRole('button', { name: /Add Another Feedback Sheet/i }).count(), 0);
  console.log('7c. Real 3-tab browser test (Healer + Patient + Admin in same context) & feedback-only patient UI: PASS');

  await browser.close();
  console.log('\nALL PORTAL SECURITY, SYNC, AND DYNAMIC MULTI-SHEET PDF TESTS PASSED!');
} finally {
  server.kill();
}
