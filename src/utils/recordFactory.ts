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

export interface SectionProgress {
  sectionId: SectionId;
  hasAnyData: boolean;
  isSubstantiallyComplete: boolean;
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

export function getRecordProgress(record: HealingRecord): {
  sections: Record<SectionId, SectionProgress>;
  startedCount: number;
  completedCount: number;
  percent: number;
} {
  const p = record.patientSection;
  const s1Any =
    Boolean(p.patientName.trim()) ||
    Boolean(p.age.trim()) ||
    Boolean(p.gender) ||
    Boolean(p.maritalStatus) ||
    Boolean(p.email.trim()) ||
    Boolean(p.contactWhatsapp.trim()) ||
    Boolean(p.occupation.trim()) ||
    Boolean(p.addressLine1And2.trim()) ||
    Boolean(p.medicalConditionDiagnosis.trim()) ||
    Boolean(p.symptom1.trim()) ||
    Boolean(p.healingDetails.trim()) ||
    p.attachments.length > 0 ||
    p.declarationComplementMedicine ||
    p.declarationReleaseLiability ||
    p.declarationTestimonialConsent;
  const s1Complete =
    Boolean(p.patientName.trim()) &&
    Boolean(p.medicalConditionDiagnosis.trim()) &&
    Boolean(p.healingDetails.trim());

  const s2Any = record.scanningSheets.some(
    (sheet) =>
      Boolean(sheet.healingNumber.trim()) ||
      sheet.rows.some(
        (r) =>
          Boolean(r.energyBefore) ||
          Boolean(r.energyAfter) ||
          Boolean(r.activationBefore) ||
          Boolean(r.activationAfter) ||
          (r.category === 'organ_mini' && Boolean(r.name.trim()))
      )
  );
  const s2Complete = record.scanningSheets.some((sheet) =>
    sheet.rows.some(
      (r) =>
        Boolean(r.energyBefore) ||
        Boolean(r.energyAfter) ||
        Boolean(r.activationBefore) ||
        Boolean(r.activationAfter)
    )
  );

  const s3Status = isFeedbackSheetPopulated(record.primaryFeedback);
  const s4Any = record.continuationSheets.some((s) => isFeedbackSheetPopulated(s).any);
  const s4Complete = record.continuationSheets.some((s) => isFeedbackSheetPopulated(s).substantial);

  const s5Any = record.protocolRows.some(
    (r) =>
      Boolean(r.chakrasOrgansReason.trim()) ||
      Boolean(r.cleansingColorsProperties.trim()) ||
      Boolean(r.energisingColorsProperties.trim())
  );
  const s5Complete = record.protocolRows.some(
    (r) =>
      Boolean(r.chakrasOrgansReason.trim()) &&
      (Boolean(r.cleansingColorsProperties.trim()) ||
        Boolean(r.energisingColorsProperties.trim()))
  );

  const ac = record.additionalComments;
  const s6Any =
    Boolean(ac.healersAdditionalComments.trim()) ||
    Boolean(ac.totalNoOfHealings.trim()) ||
    Boolean(ac.isHealingStillContinued) ||
    Boolean(ac.lastHealingDate.trim()) ||
    Boolean(ac.lastFeedbackDate.trim()) ||
    Boolean(ac.signatureOfHealer.trim());
  const s6Complete =
    Boolean(ac.totalNoOfHealings.trim()) ||
    Boolean(ac.healersAdditionalComments.trim()) ||
    Boolean(ac.signatureOfHealer.trim());

  const sections: Record<SectionId, SectionProgress> = {
    1: { sectionId: 1, hasAnyData: s1Any, isSubstantiallyComplete: s1Complete },
    2: { sectionId: 2, hasAnyData: s2Any, isSubstantiallyComplete: s2Complete },
    3: { sectionId: 3, hasAnyData: s3Status.any, isSubstantiallyComplete: s3Status.substantial },
    4: { sectionId: 4, hasAnyData: s4Any, isSubstantiallyComplete: s4Complete },
    5: { sectionId: 5, hasAnyData: s5Any, isSubstantiallyComplete: s5Complete },
    6: { sectionId: 6, hasAnyData: s6Any, isSubstantiallyComplete: s6Complete },
  };

  const list = Object.values(sections);
  const startedCount = list.filter((s) => s.hasAnyData).length;
  const completedCount = list.filter((s) => s.isSubstantiallyComplete).length;
  const percent = Math.round((completedCount / 6) * 100);

  return { sections, startedCount, completedCount, percent };
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

