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

export function createBlankFeedbackSheet(initialEntryCount = 5): FeedbackSheet {
  return {
    id: createId('fb_sheet'),
    sheetNo: '',
    symptomNames: ['', '', '', ''],
    entries: Array.from({ length: initialEntryCount }, () => createBlankFeedbackEntry()),
    qualitativeBoxes: [
      { feedback: '', healingNo: '', date: '' },
      { feedback: '', healingNo: '', date: '' },
      { feedback: '', healingNo: '', date: '' },
    ],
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
    primaryFeedback: createBlankFeedbackSheet(5),
    continuationSheets: [createBlankFeedbackSheet(5)],
    protocolRows: Array.from({ length: 5 }, () => createBlankProtocolRow()),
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

