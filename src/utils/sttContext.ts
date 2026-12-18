import {
  dedupeConsecutiveWords,
  parseScanningResponse,
} from './scanningAssistantEngine';
import {
  parseHealingNumber,
  parseRatingResponse,
  parseSpokenOrTypedDate,
} from './feedbackAssistantEngine';

export type SttFieldContextKind =
  | 'energy'
  | 'activation'
  | 'healing_number'
  | 'healing_date'
  | 'symptom_rating'
  | 'organ_name'
  | 'gender'
  | 'free_text';

export type SttValidationResult =
  | { ok: true; value: string; display: string }
  | { ok: false; message: string };

const NUMBER_KEYTERMS = [
  'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen', 'seventeen',
  'eighteen', 'nineteen', 'twenty', 'twenty-five', 'thirty', 'forty', 'fifty',
  'hundred', 'healing number', 'number',
];

const DATE_KEYTERMS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
  '1st', '2nd', '3rd', '4th', '5th', '10th', '12th', '15th', '20th', '25th', '30th',
  'twelfth', 'twentieth', 'twenty-twenty-six', '2026', '2025', '2027',
];

const ORGAN_KEYTERMS = [
  'Basic Chakra', 'Sex Chakra', 'Navel Chakra', 'Meng Mein',
  'Front Spleen', 'Back Spleen', 'Front Solar Plexus', 'Back Solar Plexus',
  'Front Heart', 'Back Heart', 'Throat Chakra', 'Ajna', 'Forehead Chakra',
  'Crown Chakra', 'Back Head', 'Perineum', 'Secondary Throat',
  'Liver', 'Kidney', 'Pancreas', 'Thyroid', 'Adrenal', 'Lungs', 'Stomach',
  'Spleen', 'Gallbladder', 'Prostate', 'Uterus', 'Ovary', 'Spine', 'Knee',
];

const FREE_TEXT_KEYTERMS = [
  'ACPH', 'Pranic', 'chakra', 'chakras', 'Ajna', 'Meng Mein', 'Solar Plexus',
  'Back Spleen', 'Basic Chakra', 'Perineum', 'LWG', 'LWB', 'LWO', 'LWV', 'LWR',
  'congested', 'depleted', 'underactivated', 'overactivated', 'energising',
  'cleansing', 'diarrhea', 'migraine', 'spondylosis', 'sciatica', 'vertigo',
];

/** Returns context-specific keyterms for Moonshine streaming decoder biasing. */
export function getKeytermsForContext(kind: SttFieldContextKind): string[] {
  switch (kind) {
    case 'energy':
      return ['Normal', 'Congested', 'Depleted'];
    case 'activation':
      return ['Underactivated', 'Overactivated', 'Normal'];
    case 'healing_number':
      return NUMBER_KEYTERMS;
    case 'healing_date':
      return DATE_KEYTERMS;
    case 'symptom_rating':
      return ['zero', 'one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten'];
    case 'organ_name':
      return ORGAN_KEYTERMS;
    case 'gender':
      return ['Male', 'Female'];
    case 'free_text':
      return FREE_TEXT_KEYTERMS;
  }
}

/** Infers the structured STT validation context from the active input/textarea element. */
export function inferFieldContextKind(el: HTMLInputElement | HTMLTextAreaElement | null): SttFieldContextKind {
  if (!el) return 'free_text';
  if (el instanceof HTMLTextAreaElement) return 'free_text';

  const id = (el.id || '').toLowerCase();
  const label = (
    el.getAttribute('aria-label')
    || el.labels?.[0]?.textContent
    || el.placeholder
    || ''
  ).toLowerCase();
  const combined = `${id} ${label}`;

  if (/\benergy\b/.test(combined)) return 'energy';
  if (/\bactivation\b/.test(combined)) return 'activation';
  if (/\bhealing\s*(no|number|#)\b|healing-number|healing-no/.test(combined)) return 'healing_number';
  if (el.type === 'date' || /\bhealing\s*date\b|\bdate\b/.test(combined)) return 'healing_date';
  if (/\bscale\b|\brating\b|0\s*[-–to]+\s*10/.test(combined)) return 'symptom_rating';
  if (/\borgan\b|\bmini\s*chakra\b/.test(combined)) return 'organ_name';
  if (/\bgender\b|\bsex\b/.test(combined)) return 'gender';
  return 'free_text';
}

/**
 * Validates and normalises a recognised transcript strictly according to the
 * active ACPH form field context. Returns `{ ok: false, message }` when unclear
 * so the healer is asked to repeat rather than guessing.
 */
export function validateTranscriptForContext(
  rawTranscript: string,
  kind: SttFieldContextKind,
): SttValidationResult {
  const cleaned = dedupeConsecutiveWords(rawTranscript.trim().replace(/\s+/g, ' '));
  if (!cleaned) {
    return { ok: false, message: 'No speech detected. Please repeat your answer.' };
  }

  switch (kind) {
    case 'energy': {
      const parsed = parseScanningResponse(cleaned, { kind: 'field', rowIdx: 0, fieldIdx: 0 });
      if (parsed.type === 'value') return { ok: true, value: parsed.code, display: parsed.label };
      if (parsed.type === 'wrong_category') return { ok: false, message: parsed.message };
      return { ok: false, message: `Unclear energy level ("${cleaned}"). Please say Congested, Depleted, or Normal.` };
    }
    case 'activation': {
      const parsed = parseScanningResponse(cleaned, { kind: 'field', rowIdx: 0, fieldIdx: 2 });
      if (parsed.type === 'value') return { ok: true, value: parsed.code, display: parsed.label };
      if (parsed.type === 'wrong_category') return { ok: false, message: parsed.message };
      return { ok: false, message: `Unclear activation level ("${cleaned}"). Please say Underactivated, Overactivated, or Normal.` };
    }
    case 'healing_number': {
      const parsed = parseHealingNumber(cleaned);
      if (parsed.ok) return { ok: true, value: parsed.value, display: parsed.value };
      return { ok: false, message: `Unclear healing number ("${cleaned}"). Please say a positive whole number.` };
    }
    case 'healing_date': {
      const parsed = parseSpokenOrTypedDate(cleaned);
      if (parsed.ok) return { ok: true, value: parsed.dmy, display: parsed.dmy };
      return { ok: false, message: `Unclear date ("${cleaned}"). Please repeat the day, month, and year.` };
    }
    case 'symptom_rating': {
      const parsed = parseRatingResponse(cleaned);
      if (parsed.ok) return { ok: true, value: parsed.value, display: parsed.value };
      return { ok: false, message: `Unclear rating ("${cleaned}"). Please say a whole number from 0 to 10.` };
    }
    case 'organ_name': {
      const name = cleaned.replace(/^[,.\-!?;:\s]+|[,.\-!?;:\s]+$/g, '').trim();
      if (!name) return { ok: false, message: 'Could not hear the organ or mini chakra name. Please repeat.' };
      return { ok: true, value: name, display: name };
    }
    case 'gender': {
      const lower = cleaned.toLowerCase().replace(/[^a-z]/g, '');
      if (lower === 'male' || lower === 'm') return { ok: true, value: 'Male', display: 'Male' };
      if (lower === 'female' || lower === 'f') return { ok: true, value: 'Female', display: 'Female' };
      return { ok: false, message: `Unclear gender ("${cleaned}"). Please say Male or Female.` };
    }
    case 'free_text':
      return { ok: true, value: cleaned, display: cleaned };
  }
}
