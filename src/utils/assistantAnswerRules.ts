export type AnswerTarget = { path: string; key: string; label: string };

const SIMPLE_KEYS = new Set([
  'patientname', 'age', 'gender', 'maritalstatus', 'email', 'contactwhatsapp',
  'city', 'state', 'zippincode', 'healingnumber', 'healingno', 'totalnoofhealings',
  'ishealingstillcontinued', 'healingdate', 'lasthealingdate', 'lastfeedbackdate',
  'declarationdate', 'date',
]);

function stripPrefix(value: string, patterns: RegExp[]) {
  let result = value.trim().replace(/^['“”"]|['“”"]$/g, '').trim();
  for (const pattern of patterns) result = result.replace(pattern, '').trim();
  return result.replace(/[.!?]+$/, '').trim();
}

function dateToIso(value: string) {
  const iso = value.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (iso) {
    const date = new Date(`${value}T00:00:00Z`);
    return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === value ? value : null;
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
  if (/\b(?:and also|and|also|plus)\b|[;\n]/i.test(answer)) return { handled: false };

  if (key === 'patientname') {
    const value = stripPrefix(answer, [/^(?:my name is|the patient's name is|patient name is|i am called|i'm called)\s+/i]);
    return { handled: true, value: value && value.length <= 120 && !/[?\n]/.test(value) ? value : null };
  }
  if (key === 'age' || key === 'totalnoofhealings') {
    const match = answer.match(/^(?:(?:i am|i'm|the patient is|age is|there have been)\s+)?(\d{1,3})(?:\s+(?:years? old|years?|healings?))?[.!]?$/i);
    return { handled: true, value: match?.[1] ?? null };
  }
  if (key === 'gender') {
    const value = stripPrefix(answer, [/^(?:i am|the patient is|gender is)\s+/i]);
    return { handled: true, value: /^(?:m|male|f|female|other)$/i.test(value) ? value : null };
  }
  if (key === 'maritalstatus') {
    const value = stripPrefix(answer, [/^(?:i am|the patient is|marital status is)\s+/i]);
    return { handled: true, value: /^(?:single|married|others?)$/i.test(value) ? value : null };
  }
  if (key === 'email') {
    const value = stripPrefix(answer, [/^(?:my )?e-?mail(?: address)? is\s+/i]);
    return { handled: true, value: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) ? value : null };
  }
  if (key === 'contactwhatsapp') {
    const value = stripPrefix(answer, [/^(?:(?:my )?(?:phone|mobile|whats?app)(?: number)? is|you can reach me at)\s+/i]);
    const digits = value.replace(/\D/g, '');
    return { handled: true, value: /^[+\d().\-\s]+$/.test(value) && digits.length >= 7 && digits.length <= 15 ? value : null };
  }
  if (/^scales\[\d+\]$/i.test(key)) {
    const match = answer.match(/^(?:(?:i would say|my rating is)\s+)?(10|[0-9])(?:\s+out of 10)?[.!]?$/i);
    return { handled: true, value: match?.[1] ?? null };
  }
  if (key === 'ishealingstillcontinued') {
    const value = stripPrefix(answer, [/^(?:it is|healing is|the healing is)\s+/i]);
    return { handled: true, value: /^(?:yes|no)$/i.test(value) ? value.toUpperCase() : null };
  }
  if (/^(?:energy|activation)(?:before|after)$/i.test(key)) {
    const value = stripPrefix(answer, [/^(?:the answer is|it is)\s+/i]).toUpperCase();
    return { handled: true, value: /^[UONCD]$/.test(value) ? value : null };
  }
  if (key.includes('date')) {
    const value = stripPrefix(answer, [/^(?:the date is|date is)\s+/i]);
    return { handled: true, value: dateToIso(value) };
  }
  if (SIMPLE_KEYS.has(key)) {
    const value = stripPrefix(answer, [/^(?:my (?:city|state|pincode|postal code) is|i live in|the healing number is|healing number is)\s+/i]);
    return { handled: true, value: value && value.length <= 180 && !/[?\n]/.test(value) ? value : null };
  }
  return { handled: false };
}
