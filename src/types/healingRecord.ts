export type RecordStatus = 'draft' | 'completed';

export type ScanningCode = '' | 'U' | 'O' | 'N' | 'C' | 'D';
export type EnergyCode = '' | 'C' | 'D' | 'N';
export type ActivationCode = '' | 'U' | 'O' | 'N';

export interface ScanningOption {
  code: Exclude<ScanningCode, ''>;
  label: string;
  meaning: string;
}

export const SCANNING_OPTIONS: ScanningOption[] = [
  { code: 'U', label: 'U – Underactivated', meaning: 'Underactivated' },
  { code: 'O', label: 'O – Overactivated', meaning: 'Overactivated' },
  { code: 'N', label: 'N – Normal', meaning: 'Normal' },
  { code: 'C', label: 'C – Congested', meaning: 'Congested' },
  { code: 'D', label: 'D – Depleted', meaning: 'Depleted' },
];

export const ENERGY_OPTIONS: ScanningOption[] = [
  { code: 'C', label: 'C – Congested', meaning: 'Congested' },
  { code: 'D', label: 'D – Depleted', meaning: 'Depleted' },
  { code: 'N', label: 'N – Normal', meaning: 'Normal' },
];

export const ACTIVATION_OPTIONS: ScanningOption[] = [
  { code: 'U', label: 'U – Underactivated', meaning: 'Underactivated' },
  { code: 'O', label: 'O – Overactivated', meaning: 'Overactivated' },
  { code: 'N', label: 'N – Normal', meaning: 'Normal' },
];

export const ENERGY_CODE_SET = new Set<string>(['', 'C', 'D', 'N']);
export const ACTIVATION_CODE_SET = new Set<string>(['', 'U', 'O', 'N']);

export function isValidEnergyCode(value: unknown): value is EnergyCode {
  return typeof value === 'string' && ENERGY_CODE_SET.has(value);
}

export function isValidActivationCode(value: unknown): value is ActivationCode {
  return typeof value === 'string' && ACTIVATION_CODE_SET.has(value);
}

export const MAJOR_CHAKRAS: readonly string[] = [
  'Basic',
  'Sex',
  'Navel',
  'Meng Mein',
  'Front Spleen',
  'Back Spleen',
  'Front Solar Plexus',
  'Back Solar Plexus',
  'Front Heart',
  'Back Heart',
  'Throat',
  'Ajna',
  'Forehead',
  'Crown',
];

export const MINOR_CHAKRAS: readonly string[] = [
  'Back Head',
  'Left Temple',
  'Right Temple',
  'Left Jaw',
  'Right Jaw',
  'Secondary Throat',
  'Left Hand',
  'Right Hand',
  'Left Sole',
  'Right Sole',
  'Perineum',
];

export interface AttachmentMeta {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  uploadedAt: string;
  category: 'medical_report' | 'protocol';
}

export interface PatientSectionData {
  patientName: string;
  age: string;
  gender: '' | 'M' | 'F' | 'Other';
  maritalStatus: '' | 'SINGLE' | 'MARRIED' | 'OTHERS';
  email: string;
  contactWhatsapp: string;
  occupation: string;
  addressLine1And2: string;
  city: string;
  state: string;
  zipPincode: string;
  medicalConditionDiagnosis: string;
  attachments: AttachmentMeta[];
  symptom1: string;
  symptom2: string;
  symptom3: string;
  symptom4: string;
  declarationComplementMedicine: boolean;
  declarationReleaseLiability: boolean;
  declarationTestimonialConsent: boolean;
  signatureOfPatient: string;
  signatureOfPatientImage: string;
  declarationDate: string;
  nameOfHealer: string;
  healingDetails: string;
  basicBookPgNo: string;
  advancedBookPgNo: string;
  psychotherapyPgNo: string;
}

export interface ScanningRow {
  id: string;
  category: 'major' | 'minor' | 'organ_mini';
  name: string;
  energyBefore: ScanningCode;
  energyAfter: ScanningCode;
  activationBefore: ScanningCode;
  activationAfter: ScanningCode;
}

export interface ScanningSheet {
  id: string;
  healingNumber: string;
  rows: ScanningRow[];
}

export interface FeedbackRatingEntry {
  id: string;
  healingNo: string;
  healingDate: string;
  scales: [string, string, string, string];
}

export interface QualitativeFeedbackBox {
  feedback: string;
  healingNo: string;
  date: string;
}

export interface FeedbackSheet {
  id: string;
  sheetNo: string;
  symptomNames: [string, string, string, string];
  entries: FeedbackRatingEntry[];
  qualitativeBoxes: [
    QualitativeFeedbackBox,
    QualitativeFeedbackBox,
    QualitativeFeedbackBox,
  ];
}

export interface ProtocolRow {
  id: string;
  chakrasOrgansReason: string;
  cleansingColorsProperties: string;
  energisingColorsProperties: string;
}

export interface AdditionalCommentsSectionData {
  healersAdditionalComments: string;
  totalNoOfHealings: string;
  isHealingStillContinued: '' | 'YES' | 'NO';
  lastHealingDate: string;
  lastFeedbackDate: string;
  signatureOfHealer: string;
}

export interface HealingRecord {
  id: string;
  status: RecordStatus;
  createdAt: string;
  updatedAt: string;
  patientSection: PatientSectionData;
  scanningSheets: ScanningSheet[];
  primaryFeedback: FeedbackSheet;
  continuationSheets: FeedbackSheet[];
  protocolRows: ProtocolRow[];
  additionalComments: AdditionalCommentsSectionData;
}

export type SectionId = 1 | 2 | 3 | 4 | 5 | 6;

export interface SectionDefinition {
  id: SectionId;
  shortTitle: string;
  pdfTitle: string;
  pageLabel: string;
}

export const SECTIONS: SectionDefinition[] = [
  {
    id: 1,
    shortTitle: 'Patient Details',
    pdfTitle: 'Confidential Healing Data Sheet',
    pageLabel: 'Page 1 · Guidebook 22',
  },
  {
    id: 2,
    shortTitle: 'Scanning Results',
    pdfTitle: 'Scanning Results – Before & After Healing',
    pageLabel: 'Page 2 · Guidebook 23',
  },
  {
    id: 3,
    shortTitle: 'Patient Feedback',
    pdfTitle: 'Feedback From Patients',
    pageLabel: 'Page 3 · Guidebook 24',
  },
  {
    id: 4,
    shortTitle: 'Feedback Continuation',
    pdfTitle: 'Feedback From Patients – Continuation Sheet',
    pageLabel: 'Page 4 · Guidebook 25',
  },
  {
    id: 5,
    shortTitle: "Healer's Protocol Understanding",
    pdfTitle: "Healer's Understanding of Protocol Used",
    pageLabel: 'Page 5 · Guidebook 26',
  },
  {
    id: 6,
    shortTitle: 'Additional Comments',
    pdfTitle: "Healer's Additional Comments",
    pageLabel: 'Page 6 · Guidebook 27',
  },
];

