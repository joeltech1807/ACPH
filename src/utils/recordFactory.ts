import {
  FeedbackRatingEntry,
  FeedbackSheet,
  HealingRecord,
  MAJOR_CHAKRAS,
  MINOR_CHAKRAS,
  ProtocolRow,
  ScanningRow,
  ScanningSheet,
  SectionId,
} from '../types/healingRecord';

export function createId(prefix = 'id'): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return `${prefix}_${crypto.randomUUID()}`;
  }
  return `${prefix}_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function createBlankScanningRow(
  category: 'major' | 'minor' | 'organ_mini',
  name = ''
): ScanningRow {
  return {
    id: createId('scan_row'),
    category,
    name,
    energyBefore: '',
    energyAfter: '',
    activationBefore: '',
    activationAfter: '',
  };
}

export function createBlankScanningSheet(): ScanningSheet {
  const majorRows = MAJOR_CHAKRAS.map((name) => createBlankScanningRow('major', name));
  const minorRows = MINOR_CHAKRAS.map((name) => createBlankScanningRow('minor', name));
  const organMiniRows = [
    createBlankScanningRow('organ_mini', ''),
    createBlankScanningRow('organ_mini', ''),
  ];

  return {
    id: createId('scan_sheet'),
    healingNumber: '',
    rows: [...majorRows, ...minorRows, ...organMiniRows],
  };
}

export function createBlankFeedbackEntry(): FeedbackRatingEntry {
  return {
    id: createId('fb_entry'),
    healingNo: '',
    healingDate: '',
    scales: ['', '', '', ''],
  };
}

/** Exact fixed count of manual Organ & Mini Chakra rows on original ACPH PDF page 2 (14 major + 11 minor + 2 organ/mini = 27). */
export const FIXED_ORGAN_MINI_ROWS = 2;
/** Exact fixed row count of the Improvement Measurement Table on original ACPH PDF pages 3 & 4. */
export const FIXED_FEEDBACK_ROWS = 12;
/** Exact fixed row count of the Protocol Understanding table on original ACPH PDF page 5. */
export const FIXED_PROTOCOL_ROWS = 13;

export function createBlankFeedbackSheet(initialEntryCount = FIXED_FEEDBACK_ROWS, sheetNo = ''): FeedbackSheet {
  return {
    id: createId('fb_sheet'),
    sheetNo,
    symptomNames: ['', '', '', ''],
    entries: Array.from({ length: initialEntryCount }, () => createBlankFeedbackEntry()),
    qualitativeBoxes: [
      { feedback: '', healingNo: '', date: '' },
      { feedback: '', healingNo: '', date: '' },
      { feedback: '', healingNo: '', date: '' },
    ],
  };
}

function isFeedbackEntryNonEmpty(entry: FeedbackRatingEntry): boolean {
  return Boolean(
    entry.healingNo.trim() ||
    entry.healingDate.trim() ||
    entry.scales.some((s) => s.trim()),
  );
}

/** Ensures a feedback sheet always has exactly 12 fixed rows and 3 qualitative boxes without losing existing data. */
export function normalizeFeedbackSheet(sheet: FeedbackSheet, defaultSheetNo = ''): FeedbackSheet {
  const existing = Array.isArray(sheet.entries) ? sheet.entries.slice(0, FIXED_FEEDBACK_ROWS) : [];
  const entries = existing.length === FIXED_FEEDBACK_ROWS
    ? existing
    : [
        ...existing,
        ...Array.from({ length: FIXED_FEEDBACK_ROWS - existing.length }, (_, idx) => ({
          ...createBlankFeedbackEntry(),
          id: `${sheet.id}_row_${existing.length + idx + 1}`,
        })),
      ];
  const rawBoxes = Array.isArray(sheet.qualitativeBoxes) ? sheet.qualitativeBoxes : [];
  const qualitativeBoxes: FeedbackSheet['qualitativeBoxes'] = [
    rawBoxes[0] ?? { feedback: '', healingNo: '', date: '' },
    rawBoxes[1] ?? { feedback: '', healingNo: '', date: '' },
    rawBoxes[2] ?? { feedback: '', healingNo: '', date: '' },
  ];
  const rawNames = Array.isArray(sheet.symptomNames) ? sheet.symptomNames : [];
  const symptomNames: [string, string, string, string] = [
    rawNames[0] ?? '',
    rawNames[1] ?? '',
    rawNames[2] ?? '',
    rawNames[3] ?? '',
  ];
  return {
    ...sheet,
    sheetNo: sheet.sheetNo || defaultSheetNo,
    symptomNames,
    entries,
    qualitativeBoxes,
  };
}

/** Ensures a scanning sheet always has exactly 14 Major, 11 Minor, and 2 Organ/Mini rows without losing existing values. */
export function normalizeScanningSheet(sheet: ScanningSheet): ScanningSheet {
  const existing = Array.isArray(sheet.rows) ? sheet.rows : [];
  const majorRows = MAJOR_CHAKRAS.map((name, idx) => {
    const found = existing.find((r) => r.category === 'major' && r.name === name);
    return found ?? { ...createBlankScanningRow('major', name), id: `${sheet.id}_major_${idx + 1}` };
  });
  const minorRows = MINOR_CHAKRAS.map((name, idx) => {
    const found = existing.find((r) => r.category === 'minor' && r.name === name);
    return found ?? { ...createBlankScanningRow('minor', name), id: `${sheet.id}_minor_${idx + 1}` };
  });
  const existingOrgan = existing.filter((r) => r.category === 'organ_mini').slice(0, FIXED_ORGAN_MINI_ROWS);
  const organRows = existingOrgan.length === FIXED_ORGAN_MINI_ROWS
    ? existingOrgan
    : [
        ...existingOrgan,
        ...Array.from({ length: FIXED_ORGAN_MINI_ROWS - existingOrgan.length }, (_, idx) => ({
          ...createBlankScanningRow('organ_mini', ''),
          id: `${sheet.id}_organ_${existingOrgan.length + idx + 1}`,
        })),
      ];
  return { ...sheet, rows: [...majorRows, ...minorRows, ...organRows] };
}

/** Ensures a protocol rows array always has exactly 13 fixed rows without losing existing entries. */
export function normalizeProtocolRows(rows: ProtocolRow[]): ProtocolRow[] {
  const existing = Array.isArray(rows) ? rows.slice(0, FIXED_PROTOCOL_ROWS) : [];
  if (existing.length === FIXED_PROTOCOL_ROWS) return existing;
  return [
    ...existing,
    ...Array.from({ length: FIXED_PROTOCOL_ROWS - existing.length }, (_, idx) => ({
      ...createBlankProtocolRow(),
      id: `proto_fixed_row_${existing.length + idx + 1}`,
    })),
  ];
}

/** Single source of truth for the four feedback-table symptom headers, derived from Page 1 Patient Details. */
export function getPrimarySymptomNames(
  record: Pick<HealingRecord, 'patientSection'>
): [string, string, string, string] {
  return [
    record.patientSection?.symptom1 ?? '',
    record.patientSection?.symptom2 ?? '',
    record.patientSection?.symptom3 ?? '',
    record.patientSection?.symptom4 ?? '',
  ];
}

/** Normalizes a loaded HealingRecord so every feedback sheet has exactly 12 rows & 3 boxes; any legacy overflow rows (>12) are preserved in continuation sheets. */
export function normalizeHealingRecord(record: HealingRecord): HealingRecord {
  const syncedSymptoms = getPrimarySymptomNames(record);
  const overflowSheets: FeedbackSheet[] = [];
  const collectWithOverflow = (sheet: FeedbackSheet, defaultNo: string): FeedbackSheet => {
    const rawEntries = Array.isArray(sheet.entries) ? sheet.entries : [];
    if (rawEntries.length > FIXED_FEEDBACK_ROWS) {
      const extra = rawEntries.slice(FIXED_FEEDBACK_ROWS);
      for (let i = 0; i < extra.length; i += FIXED_FEEDBACK_ROWS) {
        const chunk = extra.slice(i, i + FIXED_FEEDBACK_ROWS);
        if (chunk.some(isFeedbackEntryNonEmpty)) {
          overflowSheets.push(normalizeFeedbackSheet({
            ...createBlankFeedbackSheet(FIXED_FEEDBACK_ROWS),
            symptomNames: [...sheet.symptomNames] as [string, string, string, string],
            entries: chunk,
          }));
        }
      }
    }
    return normalizeFeedbackSheet(sheet, defaultNo);
  };

  const primaryFeedback = { ...collectWithOverflow(record.primaryFeedback, '1'), symptomNames: [...syncedSymptoms] as [string, string, string, string] };
  const rawCont = Array.isArray(record.continuationSheets) && record.continuationSheets.length > 0
    ? record.continuationSheets
    : [createBlankFeedbackSheet(FIXED_FEEDBACK_ROWS, '2')];
  const continuationSheets = [
    ...rawCont.map((sh, idx) => collectWithOverflow(sh, String(idx + 2))),
    ...overflowSheets,
  ].map((sh) => ({ ...sh, symptomNames: [...syncedSymptoms] as [string, string, string, string] }));
  const scanningSheets = Array.isArray(record.scanningSheets) && record.scanningSheets.length > 0
    ? record.scanningSheets.map(normalizeScanningSheet)
    : [createBlankScanningSheet()];
  return {
    ...record,
    scanningSheets,
    primaryFeedback,
    continuationSheets,
    protocolRows: normalizeProtocolRows(record.protocolRows),
  };
}

export function createBlankProtocolRow(): ProtocolRow {
  return {
    id: createId('proto_row'),
    chakrasOrgansReason: '',
    cleansingColorsProperties: '',
    energisingColorsProperties: '',
  };
}

export function createBlankHealingRecord(): HealingRecord {
  const now = new Date().toISOString();
  return {
    id: createId('record'),
    status: 'draft',
    createdAt: now,
    updatedAt: now,
    patientSection: {
      patientName: '',
      age: '',
      gender: '',
      maritalStatus: '',
      email: '',
      contactWhatsapp: '',
      occupation: '',
      addressLine1And2: '',
      city: '',
      state: '',
      zipPincode: '',
      medicalConditionDiagnosis: '',
      attachments: [],
      symptom1: '',
      symptom2: '',
      symptom3: '',
      symptom4: '',
      declarationComplementMedicine: false,
      declarationReleaseLiability: false,
      declarationTestimonialConsent: false,
      signatureOfPatient: '',
      signatureOfPatientImage: '',
      declarationDate: '',
      nameOfHealer: '',
      healingDetails: '',
      basicBookPgNo: '',
      advancedBookPgNo: '',
      psychotherapyPgNo: '',
    },
    scanningSheets: [createBlankScanningSheet()],
    primaryFeedback: createBlankFeedbackSheet(FIXED_FEEDBACK_ROWS, '1'),
    continuationSheets: [createBlankFeedbackSheet(FIXED_FEEDBACK_ROWS, '2')],
    protocolRows: Array.from({ length: FIXED_PROTOCOL_ROWS }, () => createBlankProtocolRow()),
    additionalComments: {
      healersAdditionalComments: '',
      totalNoOfHealings: '',
      isHealingStillContinued: '',
      lastHealingDate: '',
      lastFeedbackDate: '',
      signatureOfHealer: '',
    },
  };
}

export function extractAllHealingNumbers(record: HealingRecord): string[] {
  const numbers = new Set<string>();
  for (const sheet of record.scanningSheets) {
    if (sheet.healingNumber.trim()) numbers.add(sheet.healingNumber.trim());
  }
  const collectFeedbackSheet = (sheet: FeedbackSheet) => {
    for (const entry of sheet.entries) {
      if (entry.healingNo.trim()) numbers.add(entry.healingNo.trim());
    }
    for (const box of sheet.qualitativeBoxes) {
      if (box.healingNo.trim()) numbers.add(box.healingNo.trim());
    }
  };
  collectFeedbackSheet(record.primaryFeedback);
  for (const cont of record.continuationSheets) {
    collectFeedbackSheet(cont);
  }
  return Array.from(numbers);
}

export function matchesSearchQuery(record: HealingRecord, rawQuery: string): boolean {
  const query = rawQuery.trim().toLowerCase();
  if (!query) return true;

  if (record.patientSection.patientName.toLowerCase().includes(query)) {
    return true;
  }
  if (record.patientSection.medicalConditionDiagnosis.toLowerCase().includes(query)) {
    return true;
  }
  const healingNumbers = extractAllHealingNumbers(record);
  return healingNumbers.some((n) => n.toLowerCase().includes(query));
}

export interface SheetProgress {
  id: string;
  label: string;
  completedFields: number;
  totalFields: number;
  percent: number;
  startedRows?: number;
  totalRows?: number;
}

export interface SectionProgress {
  sectionId: SectionId;
  hasAnyData: boolean;
  isSubstantiallyComplete: boolean;
  completedFields: number;
  totalFields: number;
  percent: number;
  sheets?: SheetProgress[];
}

export interface ProgressOptions {
  /** 'healer' (default, also used for Admin's own patients) or 'patient'. */
  role?: 'healer' | 'patient';
  /** Global uploaded profile signature of the record owner (counts toward Page 6 signature). */
  healerSignatureImage?: string | null;
}

export function toCompletionPercent(completed: number, total: number): number {
  if (total <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((completed / total) * 100)));
}

export type ProgressTone = 'low' | 'in_progress' | 'nearly' | 'complete';

export function getProgressTone(percent: number): ProgressTone {
  if (percent >= 100) return 'complete';
  if (percent >= 70) return 'nearly';
  if (percent >= 30) return 'in_progress';
  return 'low';
}

const VALID_ENERGY_NON_EMPTY = new Set(['C', 'D', 'N']);
const VALID_ACTIVATION_NON_EMPTY = new Set(['U', 'O', 'N']);
const VALID_RATING_RE = /^([0-9]|10)$/;

export function getScanningSheetProgress(sheet: ScanningSheet, index: number): SheetProgress {
  let completed = 0;
  let total = 1; // healingNumber
  if (sheet.healingNumber.trim().length > 0) completed += 1;

  for (const row of sheet.rows) {
    if (row.category === 'organ_mini') {
      const isUsed = Boolean(
        row.name.trim() ||
        row.energyBefore ||
        row.energyAfter ||
        row.activationBefore ||
        row.activationAfter,
      );
      if (!isUsed) continue; // Optional row skipped -> do not penalise
      total += 5; // name + 4 scanning codes
      if (row.name.trim().length > 0) completed += 1;
      if (VALID_ENERGY_NON_EMPTY.has(row.energyBefore)) completed += 1;
      if (VALID_ENERGY_NON_EMPTY.has(row.energyAfter)) completed += 1;
      if (VALID_ACTIVATION_NON_EMPTY.has(row.activationBefore)) completed += 1;
      if (VALID_ACTIVATION_NON_EMPTY.has(row.activationAfter)) completed += 1;
    } else {
      total += 4;
      if (VALID_ENERGY_NON_EMPTY.has(row.energyBefore)) completed += 1;
      if (VALID_ENERGY_NON_EMPTY.has(row.energyAfter)) completed += 1;
      if (VALID_ACTIVATION_NON_EMPTY.has(row.activationBefore)) completed += 1;
      if (VALID_ACTIVATION_NON_EMPTY.has(row.activationAfter)) completed += 1;
    }
  }

  return {
    id: sheet.id,
    label: `Sheet ${index + 1}`,
    completedFields: completed,
    totalFields: total,
    percent: toCompletionPercent(completed, total),
  };
}

export function getFeedbackSheetProgress(
  sheet: FeedbackSheet,
  symptoms: readonly [string, string, string, string],
  label: string,
  role: 'healer' | 'patient' = 'healer',
): SheetProgress {
  if (role === 'patient') {
    let completed = 0;
    const total = 9; // 3 qualitative boxes x (feedback + healingNo + date)
    for (const box of sheet.qualitativeBoxes) {
      if (box.feedback.trim().length > 0) completed += 1;
      if (box.healingNo.trim().length > 0) completed += 1;
      if (box.date.trim().length > 0) completed += 1;
    }
    return {
      id: sheet.id,
      label,
      completedFields: completed,
      totalFields: total,
      percent: toCompletionPercent(completed, total),
    };
  }

  // Healer: only measurement table rows; empty unused rows do not penalise completion
  const activeSymptomIndices = [0, 1, 2, 3].filter((i) => symptoms[i]?.trim().length > 0);
  const symptomCols = activeSymptomIndices.length > 0 ? activeSymptomIndices : [0, 1, 2, 3];
  let completed = 0;
  let total = 0;
  let startedRows = 0;
  const rows = sheet.entries.slice(0, FIXED_FEEDBACK_ROWS);

  for (const entry of rows) {
    const isUsed = Boolean(
      entry.healingNo.trim() ||
      entry.healingDate.trim() ||
      entry.scales.some((s) => s.trim().length > 0),
    );
    if (!isUsed) continue;
    startedRows += 1;
    total += 2 + symptomCols.length;
    if (entry.healingNo.trim().length > 0) completed += 1;
    if (entry.healingDate.trim().length > 0) completed += 1;
    for (const colIdx of symptomCols) {
      if (VALID_RATING_RE.test((entry.scales[colIdx] ?? '').trim())) completed += 1;
    }
  }

  return {
    id: sheet.id,
    label,
    completedFields: completed,
    totalFields: total,
    percent: toCompletionPercent(completed, total),
    startedRows,
    totalRows: FIXED_FEEDBACK_ROWS,
  };
}

function isFeedbackSheetPopulated(sheet: FeedbackSheet): { any: boolean; substantial: boolean } {
  const hasSheetMeta =
    sheet.sheetNo.trim().length > 0 || sheet.symptomNames.some((s) => s.trim().length > 0);
  const hasEntries = sheet.entries.some(
    (e) =>
      e.healingNo.trim().length > 0 ||
      e.healingDate.trim().length > 0 ||
      e.scales.some((s) => s.trim().length > 0)
  );
  const hasQual = sheet.qualitativeBoxes.some(
    (b) => b.feedback.trim().length > 0 || b.healingNo.trim().length > 0 || b.date.trim().length > 0
  );
  return {
    any: hasSheetMeta || hasEntries || hasQual,
    substantial: hasEntries || hasQual,
  };
}

export function getRecordProgress(record: HealingRecord, options: ProgressOptions = {}): {
  sections: Record<SectionId, SectionProgress>;
  startedCount: number;
  completedCount: number;
  completedFields: number;
  totalFields: number;
  percent: number;
} {
  const role = options.role ?? 'healer';
  const healerSigUploaded = Boolean(options.healerSignatureImage?.trim());
  const p = record.patientSection;
  const symptoms = getPrimarySymptomNames(record);

  // Page 1 – Patient Details
  const patientFields: boolean[] = [
    Boolean(p.patientName.trim()),
    Boolean(p.age.trim()),
    Boolean(p.gender),
    Boolean(p.maritalStatus),
    Boolean(p.email.trim()),
    Boolean(p.contactWhatsapp.trim()),
    Boolean(p.occupation.trim()),
    Boolean(p.addressLine1And2.trim()),
    Boolean(p.city.trim()),
    Boolean(p.state.trim()),
    Boolean(p.zipPincode.trim()),
    Boolean(p.medicalConditionDiagnosis.trim()),
    Boolean(p.symptom1.trim()),
    Boolean(p.declarationComplementMedicine),
    Boolean(p.declarationReleaseLiability),
    Boolean(p.declarationTestimonialConsent),
    Boolean(p.signatureOfPatient.trim() || p.signatureOfPatientImage.trim()),
    Boolean(p.declarationDate.trim()),
  ];
  const healerP1Fields: boolean[] = [
    Boolean(p.nameOfHealer.trim()),
    Boolean(p.healingDetails.trim()),
    Boolean(p.basicBookPgNo.trim()),
    Boolean(p.advancedBookPgNo.trim()),
    Boolean(p.psychotherapyPgNo.trim()),
  ];
  const s1List = role === 'patient' ? patientFields : [...patientFields, ...healerP1Fields];
  const s1Completed = s1List.filter(Boolean).length;
  const s1Total = s1List.length;
  const s1Any = s1Completed > 0 || p.attachments.length > 0 || Boolean(p.symptom2.trim() || p.symptom3.trim() || p.symptom4.trim());
  const s1Complete = role === 'patient'
    ? s1Completed === s1Total
    : Boolean(p.patientName.trim()) && Boolean(p.medicalConditionDiagnosis.trim()) && Boolean(p.healingDetails.trim());

  // Page 2 – Scanning Results (healer-only)
  const scanSheetProgs = role === 'patient'
    ? []
    : record.scanningSheets.map((sh, idx) => getScanningSheetProgress(sh, idx));
  const s2Completed = scanSheetProgs.reduce((acc, s) => acc + s.completedFields, 0);
  const s2Total = scanSheetProgs.reduce((acc, s) => acc + s.totalFields, 0);
  const s2Any = s2Completed > 0 || record.scanningSheets.some((sh) => sh.rows.some((r) => r.category === 'organ_mini' && Boolean(r.name.trim())));
  const s2Complete = s2Total > 0 && s2Completed === s2Total;

  // Page 3 – Feedback Sheet 1
  const s3SheetProg = getFeedbackSheetProgress(record.primaryFeedback, symptoms, 'Sheet 1', role);
  const s3Status = isFeedbackSheetPopulated(record.primaryFeedback);
  const s3Any = role === 'patient' ? s3SheetProg.completedFields > 0 : (s3SheetProg.completedFields > 0 || s3Status.any);
  const s3Complete = s3SheetProg.totalFields > 0 && s3SheetProg.completedFields === s3SheetProg.totalFields;

  // Page 4 – Feedback Continuation Sheets (independent per sheet)
  const contSheetProgs = record.continuationSheets.map((sh, idx) =>
    getFeedbackSheetProgress(sh, symptoms, `Sheet ${idx + 2}`, role),
  );
  const s4Completed = contSheetProgs.reduce((acc, s) => acc + s.completedFields, 0);
  const s4Total = contSheetProgs.reduce((acc, s) => acc + s.totalFields, 0);
  const s4Any = role === 'patient'
    ? s4Completed > 0
    : (s4Completed > 0 || record.continuationSheets.some((s) => isFeedbackSheetPopulated(s).any));
  const s4Complete = s4Total > 0 && s4Completed === s4Total;

  // Page 5 – Healer's Understanding (13 fixed rows x 3 columns = 39, healer-only)
  let s5Completed = 0;
  const s5Total = role === 'patient' ? 0 : FIXED_PROTOCOL_ROWS * 3;
  if (role === 'healer') {
    for (const r of record.protocolRows.slice(0, FIXED_PROTOCOL_ROWS)) {
      if (r.chakrasOrgansReason.trim().length > 0) s5Completed += 1;
      if (r.cleansingColorsProperties.trim().length > 0) s5Completed += 1;
      if (r.energisingColorsProperties.trim().length > 0) s5Completed += 1;
    }
  }
  const s5Any = s5Completed > 0;
  const s5Complete = s5Total > 0 && s5Completed === s5Total;

  // Page 6 – Healer's Additional Comments (6 fields, includes uploaded healer signature, healer-only)
  const ac = record.additionalComments;
  const s6List: boolean[] = role === 'patient' ? [] : [
    Boolean(ac.healersAdditionalComments.trim()),
    Boolean(ac.totalNoOfHealings.trim()),
    ac.isHealingStillContinued === 'YES' || ac.isHealingStillContinued === 'NO',
    Boolean(ac.lastHealingDate.trim()),
    Boolean(ac.lastFeedbackDate.trim()),
    Boolean(ac.signatureOfHealer.trim() || healerSigUploaded),
  ];
  const s6Completed = s6List.filter(Boolean).length;
  const s6Total = s6List.length;
  const s6Any = s6Completed > 0;
  const s6Complete = s6Total > 0 && s6Completed === s6Total;

  const sections: Record<SectionId, SectionProgress> = {
    1: {
      sectionId: 1,
      hasAnyData: s1Any,
      isSubstantiallyComplete: s1Complete,
      completedFields: s1Completed,
      totalFields: s1Total,
      percent: toCompletionPercent(s1Completed, s1Total),
    },
    2: {
      sectionId: 2,
      hasAnyData: s2Any,
      isSubstantiallyComplete: s2Complete,
      completedFields: s2Completed,
      totalFields: s2Total,
      percent: toCompletionPercent(s2Completed, s2Total),
      sheets: scanSheetProgs,
    },
    3: {
      sectionId: 3,
      hasAnyData: s3Any,
      isSubstantiallyComplete: s3Complete,
      completedFields: s3SheetProg.completedFields,
      totalFields: s3SheetProg.totalFields,
      percent: s3SheetProg.percent,
      sheets: [s3SheetProg],
    },
    4: {
      sectionId: 4,
      hasAnyData: s4Any,
      isSubstantiallyComplete: s4Complete,
      completedFields: s4Completed,
      totalFields: s4Total,
      percent: toCompletionPercent(s4Completed, s4Total),
      sheets: contSheetProgs,
    },
    5: {
      sectionId: 5,
      hasAnyData: s5Any,
      isSubstantiallyComplete: s5Complete,
      completedFields: s5Completed,
      totalFields: s5Total,
      percent: toCompletionPercent(s5Completed, s5Total),
    },
    6: {
      sectionId: 6,
      hasAnyData: s6Any,
      isSubstantiallyComplete: s6Complete,
      completedFields: s6Completed,
      totalFields: s6Total,
      percent: toCompletionPercent(s6Completed, s6Total),
    },
  };

  const list = Object.values(sections);
  const startedCount = list.filter((s) => s.hasAnyData).length;
  const completedCount = list.filter((s) => s.percent === 100).length;
  const completedFields = list.reduce((acc, s) => acc + s.completedFields, 0);
  const totalFields = list.reduce((acc, s) => acc + s.totalFields, 0);
  const percent = toCompletionPercent(completedFields, totalFields);

  return { sections, startedCount, completedCount, completedFields, totalFields, percent };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

