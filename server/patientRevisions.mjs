import { syncSymptomNames } from './auth.mjs';

export const SECTION1_FIELD_DEFS = [
  { key: 'patientSection.patientName', prop: 'patientName', label: 'Patient Name', section: 'Page 1 · Personal Details', type: 'string' },
  { key: 'patientSection.age', prop: 'age', label: 'Age', section: 'Page 1 · Personal Details', type: 'string' },
  { key: 'patientSection.gender', prop: 'gender', label: 'Gender', section: 'Page 1 · Personal Details', type: 'string' },
  { key: 'patientSection.maritalStatus', prop: 'maritalStatus', label: 'Marital Status', section: 'Page 1 · Personal Details', type: 'string' },
  { key: 'patientSection.email', prop: 'email', label: 'Email', section: 'Page 1 · Personal Details', type: 'string' },
  { key: 'patientSection.contactWhatsapp', prop: 'contactWhatsapp', label: 'Contact / WhatsApp', section: 'Page 1 · Personal Details', type: 'string' },
  { key: 'patientSection.occupation', prop: 'occupation', label: 'Occupation', section: 'Page 1 · Personal Details', type: 'string' },
  { key: 'patientSection.addressLine1And2', prop: 'addressLine1And2', label: 'Address', section: 'Page 1 · Address', type: 'string' },
  { key: 'patientSection.city', prop: 'city', label: 'City', section: 'Page 1 · Address', type: 'string' },
  { key: 'patientSection.state', prop: 'state', label: 'State', section: 'Page 1 · Address', type: 'string' },
  { key: 'patientSection.zipPincode', prop: 'zipPincode', label: 'ZIP / Pincode', section: 'Page 1 · Address', type: 'string' },
  { key: 'patientSection.medicalConditionDiagnosis', prop: 'medicalConditionDiagnosis', label: 'Medical Condition / Diagnosis', section: 'Page 1 · Medical Condition', type: 'string' },
  { key: 'patientSection.symptom1', prop: 'symptom1', label: 'Symptom 1', section: 'Page 1 · Symptoms', type: 'string' },
  { key: 'patientSection.symptom2', prop: 'symptom2', label: 'Symptom 2', section: 'Page 1 · Symptoms', type: 'string' },
  { key: 'patientSection.symptom3', prop: 'symptom3', label: 'Symptom 3', section: 'Page 1 · Symptoms', type: 'string' },
  { key: 'patientSection.symptom4', prop: 'symptom4', label: 'Symptom 4', section: 'Page 1 · Symptoms', type: 'string' },
  { key: 'patientSection.declarationComplementMedicine', prop: 'declarationComplementMedicine', label: 'Declaration: Complementary Medicine', section: 'Page 1 · Declarations', type: 'boolean' },
  { key: 'patientSection.declarationReleaseLiability', prop: 'declarationReleaseLiability', label: 'Declaration: Release of Liability', section: 'Page 1 · Declarations', type: 'boolean' },
  { key: 'patientSection.declarationTestimonialConsent', prop: 'declarationTestimonialConsent', label: 'Declaration: Testimonial Consent', section: 'Page 1 · Declarations', type: 'boolean' },
  { key: 'patientSection.signatureOfPatient', prop: 'signatureOfPatient', label: 'Patient Signature Name', section: 'Page 1 · Signature', type: 'string' },
  { key: 'patientSection.signatureOfPatientImage', prop: 'signatureOfPatientImage', label: 'Patient Signature Image', section: 'Page 1 · Signature', type: 'image' },
  { key: 'patientSection.declarationDate', prop: 'declarationDate', label: 'Declaration Date', section: 'Page 1 · Signature', type: 'string' },
];

function normString(v) {
  return String(v ?? '');
}

function normAttachments(list) {
  if (!Array.isArray(list)) return [];
  return list
    .filter((a) => a && a.category === 'medical_report')
    .map((a) => ({
      id: String(a.id ?? ''),
      name: String(a.name ?? ''),
      mimeType: String(a.mimeType ?? ''),
      size: Number(a.size ?? 0),
      category: 'medical_report',
      uploadedAt: String(a.uploadedAt ?? ''),
    }));
}

function getAllFeedbackSheets(rec) {
  const sheets = [];
  if (rec?.primaryFeedback && typeof rec.primaryFeedback === 'object') {
    sheets.push({ kind: 'primary', idx: 0, sheet: rec.primaryFeedback, fallbackNo: '1' });
  }
  const cont = Array.isArray(rec?.continuationSheets) ? rec.continuationSheets : [];
  for (let i = 0; i < cont.length; i++) {
    if (cont[i] && typeof cont[i] === 'object') {
      sheets.push({ kind: 'continuation', idx: i, sheet: cont[i], fallbackNo: String(i + 2) });
    }
  }
  return sheets;
}

/**
 * Computes field-level differences across all patient-editable fields between the official
 * healer record and a patient-submitted proposed record.
 * Preserves any existing review decisions (`accepted` / `rejected`) for matching fieldKeys if provided.
 */
export function computePatientFieldChanges(officialRecord, proposedRecord, existingChanges = []) {
  const existingMap = new Map();
  for (const ch of Array.isArray(existingChanges) ? existingChanges : []) {
    if (ch && ch.fieldKey) existingMap.set(ch.fieldKey, ch);
  }

  const offP = officialRecord?.patientSection ?? {};
  const propP = proposedRecord?.patientSection ?? {};
  const changes = [];

  for (const def of SECTION1_FIELD_DEFS) {
    const prevVal = def.type === 'boolean' ? Boolean(offP[def.prop]) : normString(offP[def.prop]);
    const nextVal = def.type === 'boolean' ? Boolean(propP[def.prop]) : normString(propP[def.prop]);
    if (prevVal !== nextVal) {
      const prior = existingMap.get(def.key);
      const status =
        prior && prior.proposedValue === nextVal && (prior.status === 'accepted' || prior.status === 'rejected')
          ? prior.status
          : 'pending';
      changes.push({
        fieldKey: def.key,
        label: def.label,
        section: def.section,
        type: def.type,
        previousValue: prevVal,
        proposedValue: nextVal,
        status,
      });
    }
  }

  const prevReports = normAttachments(offP.attachments);
  const nextReports = normAttachments(propP.attachments);
  if (JSON.stringify(prevReports) !== JSON.stringify(nextReports)) {
    const prior = existingMap.get('patientSection.attachments');
    const status =
      prior && JSON.stringify(prior.proposedValue) === JSON.stringify(nextReports) && (prior.status === 'accepted' || prior.status === 'rejected')
        ? prior.status
        : 'pending';
    changes.push({
      fieldKey: 'patientSection.attachments',
      label: 'Supporting Medical Reports',
      section: 'Page 1 · Medical Reports',
      type: 'attachments',
      previousValue: prevReports,
      proposedValue: nextReports,
      status,
    });
  }

  const offSheets = getAllFeedbackSheets(officialRecord);
  const propSheets = getAllFeedbackSheets(proposedRecord);
  for (const offEntry of offSheets) {
    const sheetId = offEntry.sheet.id || `fb_${offEntry.fallbackNo}`;
    const sheetNo = String(offEntry.sheet.sheetNo || offEntry.fallbackNo);
    const propEntry =
      propSheets.find((s) => (s.sheet.id || `fb_${s.fallbackNo}`) === sheetId) ??
      propSheets.find((s) => s.kind === offEntry.kind && s.idx === offEntry.idx);
    if (!propEntry) continue;

    const offBoxes = Array.isArray(offEntry.sheet.qualitativeBoxes) ? offEntry.sheet.qualitativeBoxes : [];
    const propBoxes = Array.isArray(propEntry.sheet.qualitativeBoxes) ? propEntry.sheet.qualitativeBoxes : [];

    for (let bIdx = 0; bIdx < 3; bIdx++) {
      const ob = offBoxes[bIdx] ?? {};
      const pb = propBoxes[bIdx] ?? {};
      const subFields = [
        { sub: 'feedback', label: `Feedback Sheet ${sheetNo} · Box ${bIdx + 1} — Patient's Feedback` },
        { sub: 'healingNo', label: `Feedback Sheet ${sheetNo} · Box ${bIdx + 1} — Healing No.` },
        { sub: 'date', label: `Feedback Sheet ${sheetNo} · Box ${bIdx + 1} — Date` },
      ];
      for (const sf of subFields) {
        const pv = normString(ob[sf.sub]);
        const nv = normString(pb[sf.sub]);
        if (pv !== nv) {
          const fieldKey = `feedback:${sheetId}:box${bIdx}:${sf.sub}`;
          const prior = existingMap.get(fieldKey);
          const status =
            prior && prior.proposedValue === nv && (prior.status === 'accepted' || prior.status === 'rejected')
              ? prior.status
              : 'pending';
          changes.push({
            fieldKey,
            label: sf.label,
            section: `Feedback Sheet ${sheetNo} · Box ${bIdx + 1}`,
            type: 'string',
            previousValue: pv,
            proposedValue: nv,
            status,
          });
        }
      }
    }
  }

  return changes;
}

/**
 * Applies ONLY explicitly accepted `fieldKeys` from `proposedRecord` onto `officialRecord`.
 * Never touches unselected/rejected fields or any healer-controlled fields.
 */
export function applyAcceptedFieldsToOfficial(officialRecord, proposedRecord, acceptedFieldKeys) {
  const allowed = new Set(acceptedFieldKeys);
  const next = structuredClone(officialRecord && typeof officialRecord === 'object' ? officialRecord : {});
  if (!next.patientSection || typeof next.patientSection !== 'object') next.patientSection = {};
  const propP = proposedRecord?.patientSection ?? {};

  for (const def of SECTION1_FIELD_DEFS) {
    if (!allowed.has(def.key)) continue;
    if (def.type === 'boolean') {
      next.patientSection[def.prop] = Boolean(propP[def.prop]);
    } else {
      next.patientSection[def.prop] = normString(propP[def.prop]);
    }
  }

  if (allowed.has('patientSection.attachments')) {
    const existingProtocols = (Array.isArray(next.patientSection.attachments) ? next.patientSection.attachments : []).filter(
      (a) => a && a.category === 'protocol',
    );
    const incomingReports = (Array.isArray(propP.attachments) ? propP.attachments : []).filter(
      (a) => a && a.category === 'medical_report',
    );
    next.patientSection.attachments = [...incomingReports, ...existingProtocols];
  }

  const propSheets = getAllFeedbackSheets(proposedRecord);
  const applyBoxesToSheet = (targetSheet, fallbackNo) => {
    if (!targetSheet || typeof targetSheet !== 'object') return;
    const sheetId = targetSheet.id || `fb_${fallbackNo}`;
    const propMatch = propSheets.find((s) => (s.sheet.id || `fb_${s.fallbackNo}`) === sheetId);
    if (!propMatch) return;
    if (!Array.isArray(targetSheet.qualitativeBoxes)) {
      targetSheet.qualitativeBoxes = [
        { feedback: '', healingNo: '', date: '' },
        { feedback: '', healingNo: '', date: '' },
        { feedback: '', healingNo: '', date: '' },
      ];
    }
    const propBoxes = Array.isArray(propMatch.sheet.qualitativeBoxes) ? propMatch.sheet.qualitativeBoxes : [];
    for (let bIdx = 0; bIdx < 3; bIdx++) {
      if (!targetSheet.qualitativeBoxes[bIdx]) {
        targetSheet.qualitativeBoxes[bIdx] = { feedback: '', healingNo: '', date: '' };
      }
      for (const sub of ['feedback', 'healingNo', 'date']) {
        const key = `feedback:${sheetId}:box${bIdx}:${sub}`;
        if (allowed.has(key)) {
          targetSheet.qualitativeBoxes[bIdx][sub] = normString(propBoxes[bIdx]?.[sub]);
        }
      }
    }
  };

  if (next.primaryFeedback) applyBoxesToSheet(next.primaryFeedback, '1');
  if (Array.isArray(next.continuationSheets)) {
    for (let i = 0; i < next.continuationSheets.length; i++) {
      applyBoxesToSheet(next.continuationSheets[i], String(i + 2));
    }
  }

  return syncSymptomNames(next);
}

/**
 * Returns the list of fieldKeys that are currently populated/approved in the official record
 * and therefore locked against direct patient modification unless the patient initiates "Request an Update".
 */
export function getApprovedLockedFieldKeys(officialRecord, hasApprovedHistory) {
  if (!hasApprovedHistory) return [];
  const locked = [];
  const offP = officialRecord?.patientSection ?? {};
  for (const def of SECTION1_FIELD_DEFS) {
    const val = offP[def.prop];
    if (def.type === 'boolean') {
      if (val === true) locked.push(def.key);
    } else if (normString(val).trim() !== '') {
      locked.push(def.key);
    }
  }
  const reports = normAttachments(offP.attachments);
  if (reports.length > 0) locked.push('patientSection.attachments');

  for (const entry of getAllFeedbackSheets(officialRecord)) {
    const sheetId = entry.sheet.id || `fb_${entry.fallbackNo}`;
    const boxes = Array.isArray(entry.sheet.qualitativeBoxes) ? entry.sheet.qualitativeBoxes : [];
    for (let bIdx = 0; bIdx < 3; bIdx++) {
      const b = boxes[bIdx] ?? {};
      for (const sub of ['feedback', 'healingNo', 'date']) {
        if (normString(b[sub]).trim() !== '') {
          locked.push(`feedback:${sheetId}:box${bIdx}:${sub}`);
        }
      }
    }
  }
  return locked;
}
