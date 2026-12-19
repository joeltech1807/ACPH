import type { FeedbackRatingEntry, FeedbackSheet } from '../types/healingRecord';
import { FIXED_FEEDBACK_ROWS } from './recordFactory';
import { dedupeConsecutiveWords } from './scanningAssistantEngine';

export type FeedbackFieldKey = 'healingNo' | 'healingDate' | 'scale0' | 'scale1' | 'scale2' | 'scale3';

export const FEEDBACK_FIELDS: readonly FeedbackFieldKey[] = [
  'healingNo',
  'healingDate',
  'scale0',
  'scale1',
  'scale2',
  'scale3',
];

export type FeedbackStep =
  | { kind: 'field'; rowIdx: number; fieldIdx: number }
  | {
      kind: 'confirm_date';
      rowIdx: number;
      iso: string;
      dmy: string;
      spoken: string;
      ambiguous: boolean;
      altIso?: string;
      altDmy?: string;
      altSpoken?: string;
    }
  | { kind: 'continue_row'; completedRowIdx: number; healingNo: string }
  | { kind: 'done' };

export type FeedbackSessionStatus = 'active' | 'paused' | 'stopped' | 'completed';

export interface FeedbackChatMessage {
  id: number;
  role: 'assistant' | 'user' | 'warning';
  text: string;
  timestamp: string;
}

export interface FeedbackRecordedEvent {
  timestamp: string;
  rowIdx: number;
  healingNo?: string;
  field: FeedbackFieldKey;
  label: string;
  value: string;
  display?: string;
  skipped?: boolean;
}

export interface FeedbackHistorySession {
  sessionId: string;
  startedAt: string;
  updatedAt: string;
  status: FeedbackSessionStatus;
  step?: FeedbackStep;
  lastEnteredStep?: { rowIdx: number; fieldIdx: number } | null;
  messages: FeedbackChatMessage[];
  events: FeedbackRecordedEvent[];
}

export interface FeedbackAssistantPersistedHistory {
  sheetId: string;
  currentSessionId: string | null;
  step: FeedbackStep;
  status: FeedbackSessionStatus;
  lastEnteredStep: { rowIdx: number; fieldIdx: number } | null;
  updatedAt: string;
  sessions: FeedbackHistorySession[];
}

export interface ParsedDateResult {
  ok: true;
  iso: string;
  dmy: string;
  spoken: string;
  ambiguous: boolean;
  altIso?: string;
  altDmy?: string;
  altSpoken?: string;
}

export type ParsedFeedbackResponse =
  | { type: 'healing_no'; value: string }
  | { type: 'date'; date: ParsedDateResult }
  | { type: 'rating'; value: string; numeric: number }
  | { type: 'confirm_yes' }
  | { type: 'confirm_alt' }
  | { type: 'confirm_no' }
  | { type: 'skip' }
  | { type: 'repeat' }
  | { type: 'previous' }
  | { type: 'correct' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'stop' }
  | { type: 'finish' }
  | { type: 'invalid'; message: string };

const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

const MONTH_MAP: Record<string, number> = {
  jan: 1, january: 1,
  feb: 2, february: 2,
  mar: 3, march: 3,
  apr: 4, april: 4,
  may: 5,
  jun: 6, june: 6,
  jul: 7, july: 7,
  aug: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, december: 12,
};

const ONES: Record<string, number> = {
  zero: 0, oh: 0, o: 0,
  one: 1, first: 1,
  two: 2, second: 2,
  three: 3, third: 3,
  four: 4, fourth: 4,
  five: 5, fifth: 5,
  six: 6, sixth: 6,
  seven: 7, seventh: 7,
  eight: 8, eighth: 8,
  nine: 9, ninth: 9,
  ten: 10, tenth: 10,
  eleven: 11, eleventh: 11,
  twelve: 12, twelfth: 12,
  thirteen: 13, thirteenth: 13,
  fourteen: 14, fourteenth: 14,
  fifteen: 15, fifteenth: 15,
  sixteen: 16, sixteenth: 16,
  seventeen: 17, seventeenth: 17,
  eighteen: 18, eighteenth: 18,
  nineteen: 19, nineteenth: 19,
};

const TENS: Record<string, number> = {
  twenty: 20, twentieth: 20,
  thirty: 30, thirtieth: 30,
  forty: 40, fourty: 40, fortieth: 40,
  fifty: 50, fiftieth: 50,
  sixty: 60, sixtieth: 60,
  seventy: 70, seventieth: 70,
  eighty: 80, eightieth: 80,
  ninety: 90, ninetieth: 90,
};

export function isValidCalendarDate(year: number, month: number, day: number): boolean {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) return false;
  if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
}

export function formatIsoToDmy(iso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!m) return iso.trim();
  return `${m[3]}-${m[2]}-${m[1]}`;
}

export function formatDateParts(year: number, month: number, day: number): { iso: string; dmy: string; spoken: string } {
  const yyyy = String(year).padStart(4, '0');
  const mm = String(month).padStart(2, '0');
  const dd = String(day).padStart(2, '0');
  return {
    iso: `${yyyy}-${mm}-${dd}`,
    dmy: `${dd}-${mm}-${yyyy}`,
    spoken: `${day} ${MONTH_NAMES[month - 1]} ${year}`,
  };
}

/**
 * Deduplicates buggy repeated transcripts from speech recognition WITHOUT collapsing
 * legitimate repeated numbers inside a date such as "12 12 2026".
 */
export function sanitizeFeedbackTranscript(raw: string, step: FeedbackStep): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';

  // Collapse identical comma-separated full-utterance repeats (e.g. "12 12 2026, 12 12 2026")
  const commaParts = cleaned.split(/\s*,\s*/).map((p) => p.trim()).filter(Boolean);
  if (commaParts.length >= 2) {
    const firstNorm = commaParts[0].toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (firstNorm && commaParts.every((p) => p.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim() === firstNorm)) {
      return commaParts[0];
    }
  }

  const isDateContext =
    (step.kind === 'field' && FEEDBACK_FIELDS[step.fieldIdx] === 'healingDate') ||
    step.kind === 'confirm_date';

  if (isDateContext) {
    // Only collapse consecutive identical non-numeric alphabetic words (e.g. "december december"),
    // never numeric tokens or number words like "12 12" or "twelve twelve".
    const tokens = cleaned.split(' ');
    const out: string[] = [];
    const norm = (t: string) => t.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');
    const isNumLike = (nt: string) => /^\d+(?:st|nd|rd|th)?$/.test(nt) || nt in ONES || nt in TENS;
    for (const tok of tokens) {
      const nt = norm(tok);
      if (out.length > 0 && nt && !isNumLike(nt) && norm(out[out.length - 1]) === nt) {
        continue;
      }
      out.push(tok);
    }
    return out.join(' ').replace(/[,;:\s]+$/, '').trim();
  }

  return dedupeConsecutiveWords(cleaned);
}

/** Converts spoken number words in a date phrase into digit tokens while keeping month names and punctuation. */
function replaceSpokenNumbersForDate(raw: string): string {
  const tokens = raw
    .toLowerCase()
    .replace(/-/g, ' ')
    .replace(/[.,]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .split(' ')
    .filter(Boolean);

  const out: string[] = [];
  let i = 0;

  while (i < tokens.length) {
    const t = tokens[i];

    // Ordinal digits like 12th -> 12
    const ordDigit = /^(\d{1,2})(?:st|nd|rd|th)$/.exec(t);
    if (ordDigit) {
      out.push(ordDigit[1]);
      i += 1;
      continue;
    }

    // "two thousand [and] [twenty six | 26 | five]" -> 2026 / 2005 / 2000
    if ((t === 'two' || t === '2' || t === 'one' || t === '1') && tokens[i + 1] === 'thousand') {
      const base = (t === 'two' || t === '2') ? 2000 : 1000;
      let j = i + 2;
      if (tokens[j] === 'and') j += 1;
      let add = 0;
      if (j < tokens.length && /^\d{1,3}$/.test(tokens[j])) {
        add = Number(tokens[j]);
        j += 1;
      } else if (j < tokens.length && tokens[j] in TENS) {
        add = TENS[tokens[j]];
        j += 1;
        if (j < tokens.length && tokens[j] in ONES && ONES[tokens[j]] >= 1 && ONES[tokens[j]] <= 9) {
          add += ONES[tokens[j]];
          j += 1;
        }
      } else if (j < tokens.length && tokens[j] in ONES && ONES[tokens[j]] <= 19) {
        add = ONES[tokens[j]];
        j += 1;
      }
      out.push(String(base + add));
      i = j;
      continue;
    }

    // "nineteen [hundred] [ninety eight]" -> 1998
    if (t === 'nineteen') {
      let j = i + 1;
      if (tokens[j] === 'hundred') j += 1;
      if (j < tokens.length && tokens[j] === 'and') j += 1;
      if (j < tokens.length && tokens[j] in TENS) {
        let low = TENS[tokens[j]];
        j += 1;
        if (j < tokens.length && tokens[j] in ONES && ONES[tokens[j]] >= 1 && ONES[tokens[j]] <= 9) {
          low += ONES[tokens[j]];
          j += 1;
        }
        out.push(String(1900 + low));
        i = j;
        continue;
      }
      if (j < tokens.length && (tokens[j] === 'oh' || tokens[j] === 'o' || tokens[j] === 'zero') && tokens[j + 1] in ONES && ONES[tokens[j + 1]] <= 9) {
        out.push(String(1900 + ONES[tokens[j + 1]]));
        i = j + 2;
        continue;
      }
      out.push('19');
      i += 1;
      continue;
    }

    // "twenty twenty six" -> 2026, "twenty oh five" -> 2005 (only when followed by another 2-digit year tail)
    if (t === 'twenty' && i + 1 < tokens.length) {
      if ((tokens[i + 1] === 'oh' || tokens[i + 1] === 'o') && tokens[i + 2] in ONES && ONES[tokens[i + 2]] <= 9) {
        out.push(String(2000 + ONES[tokens[i + 2]]));
        i += 3;
        continue;
      }
      if (tokens[i + 1] in TENS) {
        let low = TENS[tokens[i + 1]];
        let j = i + 2;
        if (j < tokens.length && tokens[j] in ONES && ONES[tokens[j]] >= 1 && ONES[tokens[j]] <= 9) {
          low += ONES[tokens[j]];
          j += 1;
        }
        out.push(String(2000 + low));
        i = j;
        continue;
      }
      if (tokens[i + 1] in ONES && ONES[tokens[i + 1]] >= 10 && ONES[tokens[i + 1]] <= 19) {
        out.push(String(2000 + ONES[tokens[i + 1]]));
        i += 2;
        continue;
      }
    }

    // Compound tens + ones (e.g. "twenty six" -> 26, "thirty first" -> 31)
    if (t in TENS) {
      let val = TENS[t];
      if (i + 1 < tokens.length && tokens[i + 1] in ONES && ONES[tokens[i + 1]] >= 1 && ONES[tokens[i + 1]] <= 9) {
        val += ONES[tokens[i + 1]];
        i += 2;
      } else {
        i += 1;
      }
      out.push(String(val));
      continue;
    }

    if (t in ONES) {
      out.push(String(ONES[t]));
      i += 1;
      continue;
    }

    out.push(t);
    i += 1;
  }

  return out.join(' ');
}

function buildNumericDateResult(day: number, month: number, year: number, allowAmbiguity: boolean): ParsedDateResult | { ok: false; message: string } {
  const dmyValid = isValidCalendarDate(year, month, day);
  if (!dmyValid) {
    return {
      ok: false,
      message: `That is not a valid calendar date. Please provide a real date such as 12-12-2026 or 12 December 2026.`,
    };
  }
  const primary = formatDateParts(year, month, day);
  if (allowAmbiguity && day <= 12 && month <= 12 && day !== month && isValidCalendarDate(year, day, month)) {
    const alt = formatDateParts(year, day, month);
    return {
      ok: true,
      ...primary,
      ambiguous: true,
      altIso: alt.iso,
      altDmy: alt.dmy,
      altSpoken: alt.spoken,
    };
  }
  return { ok: true, ...primary, ambiguous: false };
}

export function parseSpokenOrTypedDate(rawInput: string): ParsedDateResult | { ok: false; message: string } {
  const stripped = rawInput
    .trim()
    .replace(/^(?:the\s+)?(?:healing\s+)?date\s+(?:is|was)\s+/i, '')
    .replace(/^(?:it\s+is|it's|on|no,?\s*)/i, '')
    .replace(/[.!?]+$/, '')
    .trim();

  if (!stripped) {
    return { ok: false, message: 'Please provide a healing date, for example 12-12-2026 or 12 December 2026.' };
  }

  // 1. ISO YYYY-MM-DD or YYYY/MM/DD (unambiguous)
  const isoMatch = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(stripped);
  if (isoMatch) {
    return buildNumericDateResult(Number(isoMatch[3]), Number(isoMatch[2]), Number(isoMatch[1]), false);
  }

  // 2. Continuous 8-digit DDMMYYYY (e.g. 12122026)
  const compactDigits = stripped.replace(/\s+/g, '');
  const ddmmyyyy = /^(\d{2})(\d{2})(\d{4})$/.exec(compactDigits);
  if (ddmmyyyy && /^\d+$/.test(compactDigits)) {
    return buildNumericDateResult(Number(ddmmyyyy[1]), Number(ddmmyyyy[2]), Number(ddmmyyyy[3]), true);
  }

  // 3. Separated numeric D/M/YYYY, D-M-YYYY, D.M.YYYY, D M YYYY
  const sepMatch = /^(\d{1,2})\s*[/.\-\s]\s*(\d{1,2})\s*[/.\-\s]\s*(\d{4})$/.exec(stripped);
  if (sepMatch) {
    return buildNumericDateResult(Number(sepMatch[1]), Number(sepMatch[2]), Number(sepMatch[3]), true);
  }

  // 4. Convert spoken words to digits and check again
  const converted = replaceSpokenNumbersForDate(stripped);

  // 4a. Separated numeric after spoken conversion (e.g. "twelve twelve two thousand twenty six" -> "12 12 2026")
  const convSep = /^(\d{1,2})\s+(\d{1,2})\s+(\d{4})$/.exec(converted);
  if (convSep) {
    return buildNumericDateResult(Number(convSep[1]), Number(convSep[2]), Number(convSep[3]), true);
  }

  // 4b. Four single digits for year (e.g. "12 12 2 0 2 6")
  const convYearDigits = /^(\d{1,2})\s+(\d{1,2})\s+(\d)\s+(\d)\s+(\d)\s+(\d)$/.exec(converted);
  if (convYearDigits) {
    const year = Number(`${convYearDigits[3]}${convYearDigits[4]}${convYearDigits[5]}${convYearDigits[6]}`);
    return buildNumericDateResult(Number(convYearDigits[1]), Number(convYearDigits[2]), year, true);
  }

  // 4c. Day Month Year (e.g. "12 [of] december 2026")
  const dmyWord = /^(\d{1,2})\s+(?:of\s+)?([a-z]+)\s+(\d{4})$/.exec(converted);
  if (dmyWord && dmyWord[2] in MONTH_MAP) {
    return buildNumericDateResult(Number(dmyWord[1]), MONTH_MAP[dmyWord[2]], Number(dmyWord[3]), false);
  }
  const dmyWordYearDigits = /^(\d{1,2})\s+(?:of\s+)?([a-z]+)\s+(\d)\s+(\d)\s+(\d)\s+(\d)$/.exec(converted);
  if (dmyWordYearDigits && dmyWordYearDigits[2] in MONTH_MAP) {
    const year = Number(`${dmyWordYearDigits[3]}${dmyWordYearDigits[4]}${dmyWordYearDigits[5]}${dmyWordYearDigits[6]}`);
    return buildNumericDateResult(Number(dmyWordYearDigits[1]), MONTH_MAP[dmyWordYearDigits[2]], year, false);
  }

  // 4d. Month Day Year (e.g. "december 12 2026")
  const mdyWord = /^([a-z]+)\s+(?:the\s+)?(\d{1,2})\s+(\d{4})$/.exec(converted);
  if (mdyWord && mdyWord[1] in MONTH_MAP) {
    return buildNumericDateResult(Number(mdyWord[2]), MONTH_MAP[mdyWord[1]], Number(mdyWord[3]), false);
  }
  const mdyWordYearDigits = /^([a-z]+)\s+(?:the\s+)?(\d{1,2})\s+(\d)\s+(\d)\s+(\d)\s+(\d)$/.exec(converted);
  if (mdyWordYearDigits && mdyWordYearDigits[1] in MONTH_MAP) {
    const year = Number(`${mdyWordYearDigits[3]}${mdyWordYearDigits[4]}${mdyWordYearDigits[5]}${mdyWordYearDigits[6]}`);
    return buildNumericDateResult(Number(mdyWordYearDigits[2]), MONTH_MAP[mdyWordYearDigits[1]], year, false);
  }

  return {
    ok: false,
    message: "Sorry, I couldn't understand that date. Please say or type a date like 12-12-2026 or 12 December 2026.",
  };
}

const DEVANAGARI_DIGITS: Record<string, string> = {
  '०': '0', '१': '1', '२': '2', '३': '3', '४': '4',
  '५': '5', '६': '6', '७': '7', '८': '8', '९': '9',
};

const HINDI_NUMBERS: Record<string, number> = {
  shunya: 0, 'शून्य': 0,
  ek: 1, 'एक': 1,
  do: 2, 'दो': 2,
  teen: 3, 'तीन': 3,
  char: 4, chaar: 4, 'चार': 4,
  paanch: 5, panch: 5, 'पांच': 5, 'पाँच': 5,
  chhe: 6, che: 6, chhah: 6, 'छह': 6, 'छे': 6,
  saat: 7, sat: 7, 'सात': 7,
  aath: 8, ath: 8, 'आठ': 8,
  nau: 9, 'नौ': 9,
  das: 10, dus: 10, 'दस': 10,
};

/**
 * Normalises spoken English (and en-IN Devanagari/Hindi) number words or numeric digits (0–9999) into an integer.
 * Returns null if the string is not a clean single integer (does not guess).
 */
export function normalizeSpokenNumber(raw: string): number | null {
  const norm = raw
    .replace(/[०-९]/g, (d) => DEVANAGARI_DIGITS[d] ?? d)
    .toLowerCase()
    .replace(/-/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!norm) return null;
  if (/^\d{1,4}$/.test(norm)) return Number(norm);
  if (norm in HINDI_NUMBERS) return HINDI_NUMBERS[norm];
  if (norm === 'a hundred' || norm === 'hundred' || norm === 'hundredth') return 100;
  if (norm === 'a thousand' || norm === 'thousand' || norm === 'thousandth') return 1000;
  if (norm in ONES && norm !== 'o' && norm !== 'oh') return ONES[norm];
  if (norm in TENS) return TENS[norm];

  const tokens = norm.split(' ').filter((t) => t !== 'and');
  if (tokens.length === 0) return null;

  let total = 0;
  let current = 0;
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i];
    if (t === 'a' && (tokens[i + 1] === 'hundred' || tokens[i + 1] === 'thousand')) {
      if (current !== 0) return null;
      current = 1;
      continue;
    }
    if (/^\d{1,4}$/.test(t)) {
      if (current !== 0 || total !== 0) return null;
      current = Number(t);
      continue;
    }
    if (t in ONES && t !== 'o' && t !== 'oh') {
      const val = ONES[t];
      // Prevent merging two standalone ones like "two three" into 5
      if (current % 100 >= 20 && val >= 1 && val <= 9 && current % 10 === 0) {
        current += val;
      } else if (current === 0) {
        current = val;
      } else {
        return null;
      }
      continue;
    }
    if (t in TENS) {
      if (current !== 0) return null;
      current = TENS[t];
      continue;
    }
    if (t === 'hundred' || t === 'hundredth') {
      if (current === 0) current = 1;
      if (current >= 100) return null;
      current *= 100;
      total += current;
      current = 0;
      continue;
    }
    if (t === 'thousand' || t === 'thousandth') {
      if (current === 0) current = 1;
      if (current >= 10 || total > 0) return null;
      total += current * 1000;
      current = 0;
      continue;
    }
    return null;
  }

  const result = total + current;
  return result >= 0 && result <= 9999 ? result : null;
}

export function parseSpokenSmallInt(raw: string): number | null {
  const n = normalizeSpokenNumber(raw);
  return n !== null && n <= 999 ? n : null;
}

const RATING_ERROR = 'The rating must be between 0 and 10. Please provide a valid rating.';

export function parseRatingResponse(rawInput: string): { ok: true; value: string; numeric: number } | { ok: false; message: string } {
  const cleaned = rawInput
    .toLowerCase()
    .replace(/[.,!?;:'"()[\]]+/g, (m) => (m === '.' ? '.' : ' '))
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^(?:a\s+)?(?:rating|score|level|scale|discomfort|pain|value|number|no)\s+(?:of|is|was)?\s*/i, '')
    .replace(/^(?:it\s+is|it's|around|about|rate\s+it|give\s+it|is)\s+/i, '')
    .replace(/\s*(?:\/\s*10|out\s+of\s+(?:10|ten))\.?$/i, '')
    .replace(/\.$/, '')
    .trim();

  if (!cleaned) return { ok: false, message: RATING_ERROR };

  // Explicitly reject negative numbers or words
  if (/^-\s*\d/.test(cleaned) || /^(?:minus|negative)\b/.test(cleaned)) {
    return { ok: false, message: RATING_ERROR };
  }

  // Explicitly reject decimals (digits or "point")
  if (/^\d+\.\d+$/.test(cleaned) || /\bpoint\b/.test(cleaned)) {
    return { ok: false, message: RATING_ERROR };
  }

  if (cleaned === 'nil' || cleaned === 'none') {
    return { ok: true, value: '0', numeric: 0 };
  }

  const parsed = parseSpokenSmallInt(cleaned);
  if (parsed !== null) {
    if (parsed < 0 || parsed > 10) {
      return { ok: false, message: RATING_ERROR };
    }
    return { ok: true, value: String(parsed), numeric: parsed };
  }

  // Catch any standalone integer inside a short phrase like "I'd say 8"
  const numMatch = /(?:^|\s)(-?\d+(?:\.\d+)?)(?:$|\s)/.exec(cleaned);
  if (numMatch) {
    const n = Number(numMatch[1]);
    if (!Number.isInteger(n) || n < 0 || n > 10) {
      return { ok: false, message: RATING_ERROR };
    }
    return { ok: true, value: String(n), numeric: n };
  }

  // Common single-syllable speech-recognition homophones for 0–10 ratings (en-IN Chrome)
  const RATING_HOMOPHONES: Record<string, number> = {
    hero: 0, xero: 0,
    won: 1, wan: 1, on: 1, van: 1,
    to: 2, too: 2, tu: 2,
    tree: 3, free: 3, sri: 3, tri: 3,
    for: 4, fore: 4,
    fine: 5,
    sex: 6, sicks: 6,
    heaven: 7,
    ate: 8, eat: 8,
    nigh: 9,
    tin: 10, then: 10,
  };
  if (cleaned in RATING_HOMOPHONES) {
    const n = RATING_HOMOPHONES[cleaned];
    return { ok: true, value: String(n), numeric: n };
  }

  return { ok: false, message: RATING_ERROR };
}

export function parseHealingNumber(rawInput: string): { ok: true; value: string } | { ok: false; message: string } {
  const original = rawInput.trim();
  if (!original) {
    return { ok: false, message: 'Please say or type a healing number, such as 1, 2 or 3.' };
  }

  // Expand contractions BEFORE stripping apostrophes so "it's 3" doesn't become "it s 3"
  let cleaned = original
    .replace(/\bit['’]s\b/gi, 'it is')
    .replace(/\bthat['’]s\b/gi, 'that is')
    .replace(/\bhere['’]s\b/gi, 'here is')
    .replace(/\bno\./gi, 'no')
    .replace(/[,!?;:'"()[\]]+/g, ' ')
    .replace(/\.+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  // Strip optional leading row reference (e.g. "for row 2, three" -> "three")
  cleaned = cleaned.replace(/^(?:for\s+)?row\s+(?:\d+|[a-z]+)\s*(?:it\s+is\s+|is\s+|was\s+)?/i, '').trim();

  // Strip leading filler words in any order (e.g. "the healing number is 3", "it is number three", "healing 3")
  let prev = '';
  while (prev !== cleaned) {
    prev = cleaned;
    cleaned = cleaned
      .replace(/^(?:the\s+answer|answer|it|that|here|this|my)\s+(?:is|was)\s+/i, '')
      .replace(/^(?:the|a|an|this|my)\s+(?=(?:healing|healer|treatment|session|entry|number|no|record|#)\b)/i, '')
      .replace(/^(?:healing|healer|treatment|session|entry|number|no|record)\s+/i, '')
      .replace(/^#\s*/, '')
      .replace(/^(?:is|was|equals|equal\s+to|of)\s+/i, '')
      .trim();
  }

  // Strip trailing filler words (e.g. "three please", "3rd healing")
  cleaned = cleaned
    .replace(/\s+(?:please|thanks|thank\s+you|only|healing|session|entry|number)$/i, '')
    .trim();

  if (!cleaned) {
    return { ok: false, message: `I heard "${original}". Please repeat a healing number, such as 1, 2 or 3.` };
  }

  // Reject negatives and decimals explicitly
  if (/^-\s*\d/.test(cleaned) || /^(?:minus|negative)\b/i.test(cleaned)) {
    return { ok: false, message: `I heard "${original}". Healing number must be a positive whole number, such as 1, 2 or 3.` };
  }
  if (/^\d+\.\d+$/.test(cleaned) || /\bpoint\b/i.test(cleaned)) {
    return { ok: false, message: `I heard "${original}". Healing number must be a positive whole number, such as 1, 2 or 3.` };
  }

  // Reject explicitly ambiguous multi-number phrases like "2 or 3" / "2 and 3"
  if (/\b(?:or|to|and)\b/i.test(cleaned) && !/\bhundred\b|\bthousand\b/i.test(cleaned)) {
    const numHits = cleaned.match(/\b\d+\b/g) ?? [];
    if (numHits.length >= 2) {
      return { ok: false, message: `I heard "${original}", which contains multiple numbers. Please repeat a single healing number.` };
    }
  }

  // Ordinal digits (e.g. 1st, 2nd, 3rd, 25th, 100th)
  const ordDigit = /^(\d{1,4})(?:st|nd|rd|th)$/i.exec(cleaned);
  if (ordDigit) {
    const n = Number(ordDigit[1]);
    if (n <= 0) return { ok: false, message: 'Healing number must be at least 1.' };
    return { ok: true, value: String(n) };
  }

  // Dedicated spoken/numeric integer normalisation (supports 1..9999, e.g. "three", "twenty five", "one hundred")
  const parsed = normalizeSpokenNumber(cleaned);
  if (parsed !== null) {
    if (parsed <= 0) return { ok: false, message: 'Healing number must be at least 1.' };
    return { ok: true, value: String(parsed) };
  }

  // Short alphanumeric code if explicitly typed/spoken (e.g. H3, 1A)
  if (/^[A-Za-z0-9-]{1,12}$/.test(cleaned) && /\d/.test(cleaned) && !cleaned.includes('.')) {
    return { ok: true, value: cleaned };
  }

  // Common single-syllable speech-recognition homophones (e.g. en-IN Chrome hearing "one" as "won"/"on", "three" as "tree"/"free")
  const HOMOPHONES: Record<string, string> = {
    won: '1', wan: '1', on: '1', van: '1',
    to: '2', too: '2', tu: '2',
    tree: '3', free: '3', sri: '3', tri: '3',
    for: '4', fore: '4',
    fine: '5',
    sex: '6', sicks: '6',
    heaven: '7',
    ate: '8', eat: '8',
    nigh: '9',
    tin: '10', then: '10',
  };
  const lower = cleaned.toLowerCase();
  if (lower in HOMOPHONES) {
    return { ok: true, value: HOMOPHONES[lower] };
  }

  // Safe extraction when a short phrase has exactly one standalone integer (e.g. "enter 3", "put 12")
  const digitMatches = cleaned.match(/\b\d{1,4}\b/g);
  if (digitMatches && digitMatches.length === 1 && cleaned.split(' ').length <= 4) {
    const n = Number(digitMatches[0]);
    if (n >= 1 && n <= 9999) return { ok: true, value: String(n) };
  }

  return {
    ok: false,
    message: `I heard "${original}". Please repeat the healing number (for example 1, 2 or 3), or type it below.`,
  };
}

export function getFieldLabel(field: FeedbackFieldKey, symptoms: readonly [string, string, string, string]): string {
  if (field === 'healingNo') return 'Healing Number';
  if (field === 'healingDate') return 'Healing Date';
  const idx = Number(field.replace('scale', '')) as 0 | 1 | 2 | 3;
  const name = symptoms[idx]?.trim();
  return name ? `Symptom ${idx + 1} (${name})` : `Symptom ${idx + 1}`;
}

export function getSymptomNameAtField(field: FeedbackFieldKey, symptoms: readonly [string, string, string, string]): string | null {
  if (!field.startsWith('scale')) return null;
  const idx = Number(field.replace('scale', '')) as 0 | 1 | 2 | 3;
  return symptoms[idx]?.trim() || '';
}

export function isFeedbackRowComplete(entry: FeedbackRatingEntry | undefined, symptoms: readonly [string, string, string, string]): boolean {
  if (!entry) return false;
  if (!entry.healingNo.trim() || !entry.healingDate.trim()) return false;
  for (let i = 0; i < 4; i++) {
    if (symptoms[i]?.trim() && !entry.scales[i].trim()) return false;
  }
  return true;
}

export function countFeedbackRowFilled(entry: FeedbackRatingEntry | undefined): number {
  if (!entry) return 0;
  let c = 0;
  if (entry.healingNo.trim()) c++;
  if (entry.healingDate.trim()) c++;
  for (let i = 0; i < 4; i++) if (entry.scales[i].trim()) c++;
  return c;
}

export function computeFeedbackProgress(sheet: FeedbackSheet, symptoms: readonly [string, string, string, string], activeRowIdx: number | null) {
  const totalRows = Math.min(sheet.entries.length, FIXED_FEEDBACK_ROWS);
  let completedRows = 0;
  let startedRows = 0;
  for (let i = 0; i < totalRows; i++) {
    const e = sheet.entries[i];
    const filled = countFeedbackRowFilled(e);
    if (filled > 0) startedRows++;
    if (isFeedbackRowComplete(e, symptoms)) completedRows++;
  }
  const activeEntry = activeRowIdx !== null ? sheet.entries[activeRowIdx] : undefined;
  return {
    completedRows,
    startedRows,
    totalRows,
    rowFilled: countFeedbackRowFilled(activeEntry),
    rowTotal: 6,
  };
}

export function getStepRowIdx(step: FeedbackStep): number | null {
  if (step.kind === 'field' || step.kind === 'confirm_date') return step.rowIdx;
  if (step.kind === 'continue_row') return step.completedRowIdx;
  return null;
}

export function findFirstIncompleteFeedbackStep(sheet: FeedbackSheet, symptoms: readonly [string, string, string, string]): FeedbackStep {
  const limit = Math.min(sheet.entries.length, FIXED_FEEDBACK_ROWS);
  for (let r = 0; r < limit; r++) {
    const e = sheet.entries[r];
    if (!e.healingNo.trim()) return { kind: 'field', rowIdx: r, fieldIdx: 0 };
    if (!e.healingDate.trim()) return { kind: 'field', rowIdx: r, fieldIdx: 1 };
    for (let s = 0; s < 4; s++) {
      if (symptoms[s]?.trim() && !e.scales[s].trim()) {
        return { kind: 'field', rowIdx: r, fieldIdx: 2 + s };
      }
    }
  }
  return { kind: 'done' };
}

export function getFeedbackStepQuestion(
  sheet: FeedbackSheet,
  step: FeedbackStep,
  symptoms: readonly [string, string, string, string],
  { isFirstStart = false, recordedPrefix }: { isFirstStart?: boolean; recordedPrefix?: string } = {},
): string {
  const prefix = recordedPrefix ? `${recordedPrefix} ` : '';
  if (step.kind === 'done') {
    const prog = computeFeedbackProgress(sheet, symptoms, null);
    return `${prefix}All ${prog.totalRows} rows on this feedback sheet have been reviewed (${prog.completedRows} completed). Use "Add Another Feedback Sheet" if you need another sheet.`;
  }
  if (step.kind === 'confirm_date') {
    if (step.ambiguous && step.altSpoken && step.altDmy) {
      return `That date can be read two ways. Did you mean ${step.spoken} (${step.dmy}) or ${step.altSpoken} (${step.altDmy})? Please say Yes for ${step.spoken}, or say the other date.`;
    }
    return `Healing date recorded as ${step.spoken} (${step.dmy}). Is that correct?`;
  }
  if (step.kind === 'continue_row') {
    const numLabel = step.healingNo || String(step.completedRowIdx + 1);
    const nextRowNum = step.completedRowIdx + 2;
    return `All four symptom ratings have been recorded. Healing entry ${numLabel} is completed. Shall we continue with healing entry ${nextRowNum}?`;
  }

  const field = FEEDBACK_FIELDS[step.fieldIdx];
  if (field === 'healingNo') {
    if (isFirstStart && step.rowIdx === 0) {
      return "Let's start with the healing number.";
    }
    return `${prefix}What is the healing number for Row ${step.rowIdx + 1}?`;
  }
  if (field === 'healingDate') {
    return `${prefix}What is the healing date?`;
  }
  const sIdx = (step.fieldIdx - 2) as 0 | 1 | 2 | 3;
  const sName = symptoms[sIdx]?.trim();
  if (!sName) {
    return `${prefix}Symptom ${sIdx + 1} has not been entered on Page 1 yet. Please enter it on Page 1 first, or say Skip to leave its rating blank.`;
  }
  if (sIdx === 0) {
    return `${prefix}For Symptom 1, ${sName}, rate the discomfort from 0 to 10.`;
  }
  return `${prefix}Now Symptom ${sIdx + 1}, ${sName}. What is the rating from 0 to 10?`;
}

export function getNextFeedbackStep(sheet: FeedbackSheet, current: FeedbackStep, healingNoForRow?: string): FeedbackStep {
  if (current.kind === 'done') return current;
  if (current.kind === 'confirm_date') {
    return { kind: 'field', rowIdx: current.rowIdx, fieldIdx: 2 };
  }
  if (current.kind === 'continue_row') {
    const nextRow = current.completedRowIdx + 1;
    if (nextRow >= Math.min(sheet.entries.length, FIXED_FEEDBACK_ROWS)) return { kind: 'done' };
    return { kind: 'field', rowIdx: nextRow, fieldIdx: 0 };
  }
  // kind === 'field'
  if (current.fieldIdx < FEEDBACK_FIELDS.length - 1) {
    return { kind: 'field', rowIdx: current.rowIdx, fieldIdx: current.fieldIdx + 1 };
  }
  // Finished scale3 (fieldIdx 5)
  const totalRows = Math.min(sheet.entries.length, FIXED_FEEDBACK_ROWS);
  if (current.rowIdx >= totalRows - 1) {
    return { kind: 'done' };
  }
  const hNo = healingNoForRow ?? sheet.entries[current.rowIdx]?.healingNo?.trim() ?? String(current.rowIdx + 1);
  return { kind: 'continue_row', completedRowIdx: current.rowIdx, healingNo: hNo };
}

export function getPreviousFeedbackStep(current: FeedbackStep): FeedbackStep {
  if (current.kind === 'done') {
    return { kind: 'field', rowIdx: FIXED_FEEDBACK_ROWS - 1, fieldIdx: FEEDBACK_FIELDS.length - 1 };
  }
  if (current.kind === 'confirm_date') {
    return { kind: 'field', rowIdx: current.rowIdx, fieldIdx: 1 };
  }
  if (current.kind === 'continue_row') {
    return { kind: 'field', rowIdx: current.completedRowIdx, fieldIdx: FEEDBACK_FIELDS.length - 1 };
  }
  if (current.fieldIdx > 0) {
    return { kind: 'field', rowIdx: current.rowIdx, fieldIdx: current.fieldIdx - 1 };
  }
  if (current.rowIdx === 0) return current;
  return { kind: 'field', rowIdx: current.rowIdx - 1, fieldIdx: FEEDBACK_FIELDS.length - 1 };
}

export function parseFeedbackResponse(
  rawInput: string,
  step: FeedbackStep,
  symptoms: readonly [string, string, string, string],
): ParsedFeedbackResponse {
  const sanitized = sanitizeFeedbackTranscript(rawInput, step);
  const norm = sanitized
    .toLowerCase()
    .replace(/[.,!?;:'"()[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!norm) {
    return { type: 'invalid', message: 'Please say or type an answer.' };
  }

  // 1. Voice control commands (always checked first)
  if (/^(?:stop|stop recording|stop assistant|stop feedback)$/.test(norm)) return { type: 'stop' };
  if (/^(?:pause|wait|hold on)$/.test(norm)) return { type: 'pause' };
  if (/^(?:resume|continue)$/.test(norm) && step.kind !== 'continue_row') return { type: 'resume' };
  if (/^(?:repeat|repeat question|say again|again|pardon)$/.test(norm)) return { type: 'repeat' };
  if (/^(?:skip|pass|leave blank|blank)$/.test(norm)) return { type: 'skip' };
  if (/^(?:previous|previous question|back|go back)$/.test(norm)) return { type: 'previous' };
  if (/^(?:correct|correction|change|change last|change that|undo|fix that|wrong)$/.test(norm)) {
    if (step.kind === 'confirm_date' && norm === 'correct') return { type: 'confirm_yes' };
    return { type: 'correct' };
  }
  if (/^(?:finish|finish session|end session|done|complete|stop and close)$/.test(norm)) return { type: 'finish' };

  // 2. Date confirmation step
  if (step.kind === 'confirm_date') {
    if (/^(?:yes|yeah|yep|yup|correct|right|ok|okay|confirm|confirmed|first|first one|yes correct|yes that is correct|that is correct|thats correct)$/.test(norm)) {
      return { type: 'confirm_yes' };
    }
    if (step.ambiguous && /^(?:second|second one|other|other one|swap|the other date)$/.test(norm)) {
      return { type: 'confirm_alt' };
    }
    if (/^(?:no|nope|nah|incorrect|wrong date|change|change date|no change.*)$/.test(norm)) {
      return { type: 'confirm_no' };
    }
    // Allow user to directly state a replacement date (e.g. "No, 15 December 2026" or "6 May 2026")
    const asDate = parseSpokenOrTypedDate(sanitized);
    if (asDate.ok) {
      if (step.ambiguous && step.altIso && asDate.iso === step.altIso) {
        return { type: 'confirm_alt' };
      }
      if (asDate.iso === step.iso && !asDate.ambiguous) {
        return { type: 'confirm_yes' };
      }
      return { type: 'date', date: asDate };
    }
    return {
      type: 'invalid',
      message: step.ambiguous && step.altSpoken
        ? `Please say Yes for ${step.spoken}, say "other" for ${step.altSpoken}, or say the full date with month name.`
        : `Please say Yes to confirm ${step.spoken}, or No to enter a different date.`,
    };
  }

  // 3. Continue to next row prompt
  if (step.kind === 'continue_row') {
    if (/^(?:yes|yeah|yep|yup|sure|ok|okay|continue|next|yes please|go ahead|proceed)$/.test(norm)) {
      return { type: 'confirm_yes' };
    }
    if (/^(?:no|nope|nah|not now|later|stop|done|finish|no thanks|no thank you)$/.test(norm)) {
      return { type: 'confirm_no' };
    }
    return { type: 'invalid', message: 'Please say Yes to continue to the next healing entry, or No to stop here.' };
  }

  if (step.kind === 'done') {
    return { type: 'invalid', message: 'All 12 rows on this sheet are finished. Click Close or Start New Session.' };
  }

  // 4. Field steps
  const field = FEEDBACK_FIELDS[step.fieldIdx];
  if (field === 'healingNo') {
    const res = parseHealingNumber(sanitized);
    return res.ok ? { type: 'healing_no', value: res.value } : { type: 'invalid', message: res.message };
  }
  if (field === 'healingDate') {
    const res = parseSpokenOrTypedDate(sanitized);
    return res.ok ? { type: 'date', date: res } : { type: 'invalid', message: res.message };
  }

  // Symptom scale 0..10
  const sIdx = (step.fieldIdx - 2) as 0 | 1 | 2 | 3;
  const sName = symptoms[sIdx]?.trim();
  if (!sName) {
    return {
      type: 'invalid',
      message: `Symptom ${sIdx + 1} is empty. Please add it on Page 1 first, or say Skip to leave its rating blank.`,
    };
  }
  const r = parseRatingResponse(sanitized);
  return r.ok ? { type: 'rating', value: r.value, numeric: r.numeric } : { type: 'invalid', message: r.message };
}
