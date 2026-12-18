export type AnswerTarget = { path: string; key: string; label: string };

const SIMPLE_KEYS = new Set([
  'patientname', 'age', 'gender', 'maritalstatus', 'email', 'contactwhatsapp',
  'occupation', 'addressline1and2', 'city', 'state', 'zippincode',
  'healingnumber', 'healingno', 'totalnoofhealings',
  'ishealingstillcontinued', 'healingdate', 'lasthealingdate', 'lastfeedbackdate',
  'declarationdate', 'date', 'healersname', 'healername', 'signatureofpatient',
  'bookpagenumbers',
]);

const SHORT_SYMPTOM_KEYS = new Set(['symptom1', 'symptom2', 'symptom3', 'symptom4']);

function stripPrefix(value: string, patterns: RegExp[]) {
  let result = value.trim().replace(/^['“”"]|['“”"]$/g, '').trim();
  for (const pattern of patterns) result = result.replace(pattern, '').trim();
  return result.replace(/[.!?]+$/, '').trim();
}

const ONES_WORDS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9,
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16,
  seventeen: 17, eighteen: 18, nineteen: 19,
};
const TENS_WORDS: Record<string, number> = {
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90,
};

export function parseSpokenInteger(raw: string): string | null {
  const digits = raw.match(/^\d{1,3}$/);
  if (digits) return digits[0];
  const normalized = raw.toLowerCase().replace(/-/g, ' ').replace(/\s+/g, ' ').trim();
  if (!normalized) return null;
  if (normalized in ONES_WORDS) return String(ONES_WORDS[normalized]);
  if (normalized in TENS_WORDS) return String(TENS_WORDS[normalized]);
  const parts = normalized.split(' ');
  if (parts.length === 2 && parts[0] in TENS_WORDS && parts[1] in ONES_WORDS && ONES_WORDS[parts[1]] < 10) {
    return String(TENS_WORDS[parts[0]] + ONES_WORDS[parts[1]]);
  }
  if (parts[0] === 'one' && parts[1] === 'hundred') {
    const rest = parts.slice(2).join(' ').replace(/^and\s+/, '');
    if (!rest) return '100';
    const tail = parseSpokenInteger(rest);
    if (tail !== null && Number(tail) < 100) return String(100 + Number(tail));
  }
  return null;
}

const MALE_VARIATIONS = new Set([
  'm', 'male', 'mail', 'mayl', 'mal', 'me', 'mee', 'mee1', 'meel', 'meal', 'man', 'boy', 'gentleman', 'mr',
]);
const FEMALE_VARIATIONS = new Set([
  'f', 'female', 'femail', 'fe male', 'fe-male', 'femal', 'femeal', 'woman', 'lady', 'girl', 'mrs', 'ms',
]);

/** Context-aware gender normalization applied ONLY when the active field expects gender. */
export function normalizeGenderAnswer(raw: string): 'M' | 'F' | 'Other' | null {
  const cleaned = stripPrefix(raw, [
    /^(?:i am|i'm|the patient is|gender is|he is|she is|it is|it's)\s+/i,
  ]).toLowerCase();
  if (!cleaned) return null;
  if (MALE_VARIATIONS.has(cleaned)) return 'M';
  if (FEMALE_VARIATIONS.has(cleaned)) return 'F';
  if (cleaned === 'other' || cleaned === 'others') return 'Other';
  // Handle phrases like "male patient" or "fe male" with extra spaces
  const collapsed = cleaned.replace(/\s+/g, '');
  if (collapsed === 'male' || collapsed === 'mail' || collapsed === 'mayl') return 'M';
  if (collapsed === 'female' || collapsed === 'femail') return 'F';
  return null;
}

/** Context-aware marital status normalization applied ONLY when the active field expects maritalStatus. */
export function normalizeMaritalAnswer(raw: string): 'SINGLE' | 'MARRIED' | 'OTHERS' | null {
  const cleaned = stripPrefix(raw, [
    /^(?:i am|i'm|the patient is|marital status is)\s+/i,
  ]).toLowerCase();
  if (!cleaned) return null;
  if (['single', 'singl', 'unmarried', 'bachelor'].includes(cleaned)) return 'SINGLE';
  if (['married', 'maried', 'marry', 'wed'].includes(cleaned)) return 'MARRIED';
  if (['other', 'others', 'widowed', 'divorced', 'separated'].includes(cleaned)) return 'OTHERS';
  return null;
}

/** Context-aware scanning code normalization applied ONLY for scanning grid fields. */
export function normalizeScanningCode(raw: string): 'U' | 'O' | 'N' | 'C' | 'D' | null {
  const cleaned = stripPrefix(raw, [/^(?:the answer is|it is|level is|status is)\s+/i]).toLowerCase();
  if (!cleaned) return null;
  if (cleaned === 'u' || cleaned === 'underactivated' || cleaned === 'under activated') return 'U';
  if (cleaned === 'o' || cleaned === 'overactivated' || cleaned === 'over activated') return 'O';
  if (cleaned === 'n' || cleaned === 'normal') return 'N';
  if (cleaned === 'c' || cleaned === 'congested') return 'C';
  if (cleaned === 'd' || cleaned === 'depleted') return 'D';
  return null;
}

function dateToIso(value: string) {
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value ? value : null;
  }
  const dmy = value.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
  if (dmy) {
    const [, dd, mm, yyyy] = dmy;
    const candidate = `${yyyy}-${mm.padStart(2, '0')}-${dd.padStart(2, '0')}`;
    const date = new Date(`${candidate}T00:00:00Z`);
    return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === candidate ? candidate : null;
  }
  const named = value.match(/^(?:(\d{1,2})\s+([A-Za-z]+)|(\w+)\s+(\d{1,2})),?\s+(\d{4})$/);
  if (!named) return null;
  const month = named[2] ?? named[3];
  const day = Number(named[1] ?? named[4]);
  const year = Number(named[5]);
  const date = new Date(`${month} ${day}, ${year} UTC`);
  if (Number.isNaN(date.valueOf()) || date.getUTCDate() !== day || date.getUTCFullYear() !== year) return null;
  return date.toISOString().slice(0, 10);
}

/** Extracts only unambiguous values for a field already selected by the interview controller. */
export function extractDeterministicAnswer(target: AnswerTarget | null, transcript: string): { handled: false } | { handled: true; value: string | null } {
  if (!target) return { handled: false };
  const key = target.key.toLowerCase();
  const answer = transcript.trim();
  if (!answer) return { handled: false };
  // Allow "and" inside street addresses (e.g. "12 Park and Main St"), otherwise defer compound answers to the LLM
  if (key !== 'addressline1and2' && /\b(?:and also|and|also|plus)\b|[;\n]/i.test(answer)) return { handled: false };

  if (key === 'patientname') {
    const value = stripPrefix(answer, [
      /^(?:my name is|the patient's name is|patient'?s? name is|his name is|her name is|name is|i am called|i'm called|i am|i'm|it is|it's)\s+/i,
    ]);
    return { handled: true, value: value && value.length <= 120 && !/[?\n]/.test(value) ? value : null };
  }
  if (key === 'age' || key === 'totalnoofhealings') {
    const cleaned = stripPrefix(answer, [
      /^(?:i am|i'm|she is|he is|they are|the patient is|patient is|age is|there have been)\s+(?:about|around|some|roughly|approximately\s+)?/i,
    ])
      .replace(/\s+(?:years? old|years?|healings?)$/i, '')
      .trim();
    return { handled: true, value: parseSpokenInteger(cleaned) };
  }
  if (key === 'gender') {
    return { handled: true, value: normalizeGenderAnswer(answer) };
  }
  if (key === 'maritalstatus') {
    return { handled: true, value: normalizeMaritalAnswer(answer) };
  }
  if (key === 'email') {
    const value = stripPrefix(answer, [/^(?:my )?e-?mail(?: address)? is\s+/i])
      .replace(/\s+at\s+/gi, '@')
      .replace(/\s+dot\s+/gi, '.')
      .replace(/\s+/g, '');
    return { handled: true, value: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : null };
  }
  if (key === 'contactwhatsapp') {
    const value = stripPrefix(answer, [/^(?:(?:my )?(?:phone|mobile|whats?app)(?: number)? is|you can reach me at)\s+/i]);
    const digits = value.replace(/\D/g, '');
    return { handled: true, value: /^[+\d().\-\s]+$/.test(value) && digits.length >= 7 && digits.length <= 15 ? value : null };
  }
  if (/^scales\[\d+\]$/i.test(key)) {
    const cleaned = stripPrefix(answer, [/^(?:i would say|my rating is|rating is|it is)\s+/i])
      .replace(/\s+out of (?:10|ten)$/i, '')
      .trim();
    const numStr = parseSpokenInteger(cleaned);
    if (numStr === null) return { handled: true, value: null };
    const n = Number(numStr);
    return { handled: true, value: n >= 0 && n <= 10 ? String(n) : null };
  }
  if (key === 'ishealingstillcontinued') {
    const value = stripPrefix(answer, [/^(?:it is|healing is|the healing is)\s+/i]).toLowerCase();
    if (['yes', 'yeah', 'yep', 'yup', 'continuing', 'still continuing'].includes(value)) {
      return { handled: true, value: 'YES' };
    }
    if (['no', 'nope', 'nah', 'stopped', 'not continued', 'discontinued'].includes(value)) {
      return { handled: true, value: 'NO' };
    }
    return { handled: true, value: null };
  }
  if (/^energy(?:before|after)$/i.test(key)) {
    const code = normalizeScanningCode(answer);
    return { handled: true, value: code && (code === 'C' || code === 'D' || code === 'N') ? code : null };
  }
  if (/^activation(?:before|after)$/i.test(key)) {
    const code = normalizeScanningCode(answer);
    return { handled: true, value: code && (code === 'U' || code === 'O' || code === 'N') ? code : null };
  }
  if (key.includes('date')) {
    const value = stripPrefix(answer, [/^(?:the date is|date is)\s+/i]);
    return { handled: true, value: dateToIso(value) };
  }
  if (SHORT_SYMPTOM_KEYS.has(key)) {
    const value = stripPrefix(answer, [/^(?:the symptom is|symptom is|patient has|he has|she has|i have)\s+/i]);
    if (value && value.length <= 100 && !/[?\n]/.test(value) && !/\b(?:actually|instead|change|correct|go to|skip to)\b/i.test(value)) {
      return { handled: true, value };
    }
    return { handled: false };
  }
  if (SIMPLE_KEYS.has(key)) {
    const value = stripPrefix(answer, [
      /^(?:my (?:city|state|pincode|postal code|occupation|address) is|(?:his|her|the patient'?s?) (?:occupation|address|city|state) is|i live (?:in|at)|(?:he|she) lives (?:in|at)|i am an?|he is an?|she is an?|(?:i|he|she) works? as an?|the healing number is|healing number is|address is|occupation is)\s+/i,
    ]);
    return { handled: true, value: value && value.length <= 240 && !/[?\n]/.test(value) ? value : null };
  }
  return { handled: false };
}
