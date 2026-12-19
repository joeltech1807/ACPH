export interface FactPreservationResult {
  ok: boolean;
  warnings: string[];
}

export interface QuickCorrectionResult {
  text: string;
  changed: boolean;
  fixesApplied: number;
  engine: 'harper' | 'rules';
  initMs: number;
  lintMs: number;
  totalMs: number;
  wasCached: boolean;
  factCheck: FactPreservationResult;
  note?: string;
}

export const ACPH_DOMAIN_TERMS: readonly string[] = [
  // Program & methodology
  'ACPH', 'acph', 'Pranic', 'pranic', 'prana', 'Prana', 'energetic', 'energising', 'energizing',
  'energised', 'energized', 'decongest', 'decongested', 'decongesting', 'decongestion',
  're-energise', 're-energize', 'bioplasmic', 'etheric', 'auric', 'aura', 'sushumna',
  'underactivated', 'overactivated', 'under-activated', 'over-activated',
  // Chakras & anatomical terms
  'chakra', 'chakras', 'Chakra', 'Chakras', 'Ajna', 'ajna', 'Meng', 'meng', 'Mein', 'mein',
  'Sahasrara', 'sahasrara', 'Manipura', 'manipura', 'Anahata', 'anahata', 'Vishuddha', 'vishuddha',
  'Svadhisthana', 'svadhisthana', 'Muladhara', 'muladhara', 'Perineum', 'perineum',
  'plexus', 'Plexus', 'spleen', 'Spleen', 'navel', 'Navel',
  // Pranic color prana abbreviations
  'LWG', 'LWB', 'LWO', 'LWV', 'LWR', 'LWY', 'LWOR', 'EV', 'EG', 'EO', 'ER', 'EB', 'EY', 'EW',
  'G', 'B', 'O', 'V', 'R', 'Y', 'W', 'GB', 'OG', 'OV', 'OB', 'OR',
  // Common Indian English / clinical notes
  'diarrhoea', 'diarrhea', 'oedema', 'edema', 'anaemia', 'anemia', 'haemoglobin', 'hemoglobin',
  'paediatric', 'pediatric', 'orthopaedic', 'orthopedic', 'gynaecological', 'gynecological',
  'gastritis', 'spondylosis', 'spondylitis', 'sciatica', 'migraine', 'vertigo', 'tinnitus',
  'sinusitis', 'bronchitis', 'asthma', 'arthralgia', 'myalgia', 'neuralgia', 'neuropathy',
  'hypothyroidism', 'hyperthyroidism', 'hypertension', 'hypotension', 'dyspnoea', 'dyspnea',
  'palpitations', 'insomnia', 'fatigue', 'malaise', 'nausea', 'constipation', 'acidity',
  'bloating', 'flatulence', 'ayurveda', 'ayurvedic', 'allopathic', 'homeopathic', 'homoeopathic',
  'physiotherapy', 'acupressure', 'pranayama', 'asana', 'asanas', 'shavasana', 'savasana',
  'paracetamol', 'metformin', 'thyroxine', 'levothyroxine', 'amlodipine', 'pantoprazole',
];

const ACPH_DOMAIN_SET = new Set(ACPH_DOMAIN_TERMS.map((t) => t.toLowerCase()));

const PROTECTED_LINT_KINDS = new Set([
  'Spelling',
  'Typo',
  'Malapropism',
  'Eggcorn',
  'Nonstandard',
]);

/** Returns true if a Harper lint should be skipped to protect ACPH terminology or acronyms. */
export function shouldSkipHarperLint(lintKind: string, problemText: string): boolean {
  const trimmed = problemText.trim();
  if (!trimmed) return true;
  if (PROTECTED_LINT_KINDS.has(lintKind)) {
    if (ACPH_DOMAIN_SET.has(trimmed.toLowerCase())) return true;
    // Skip short all-caps abbreviations/codes (e.g. C/D/N, U/O/N, BP, MRI, CT, LWG)
    if (/^[A-Z]{2,6}$/.test(trimmed)) return true;
    // Skip numeric tokens, dates, ratings, slash-codes
    if (/^[\d./:%-]+$/.test(trimmed)) return true;
  }
  return false;
}

/** Light, deterministic formatting cleanup that never alters clinical meaning. */
export function applyDeterministicCleanup(input: string): string {
  const lines = input.replace(/\r\n?/g, '\n').split('\n');
  const cleanedLines = lines.map((line) => {
    let s = line.trim().replace(/[ \t]{2,}/g, ' ');
    if (!s) return '';
    // Remove stray space before punctuation (except opening brackets)
    s = s.replace(/\s+([,;:.!?])/g, '$1');
    // Ensure single space after punctuation when followed by a letter (skip decimals/URLs/codes)
    s = s.replace(/([,;:.!?])([A-Za-z])/g, '$1 $2');
    // Capitalise standalone lowercase "i"
    s = s.replace(/\bi\b/g, 'I');
    // Capitalise first alphabetic character of the line
    s = s.replace(/^([a-z])/, (m) => m.toUpperCase());
    // Capitalise after sentence-ending punctuation
    s = s.replace(/([.!?]\s+)([a-z])/g, (_, sep: string, ch: string) => sep + ch.toUpperCase());
    return s;
  });
  return cleanedLines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const CHAKRA_AND_PROTOCOL_PHRASES = [
  'meng mein', 'front spleen', 'back spleen', 'front solar plexus', 'back solar plexus',
  'front heart', 'back heart', 'secondary throat', 'back head', 'left temple', 'right temple',
  'left jaw', 'right jaw', 'left hand', 'right hand', 'left sole', 'right sole',
  'solar plexus', 'basic chakra', 'sex chakra', 'navel chakra', 'heart chakra',
  'throat chakra', 'ajna', 'forehead chakra', 'crown chakra', 'perineum', 'sahasrara',
  'lwg', 'lwb', 'lwo', 'lwv', 'lwr', 'lwy',
];

const NEGATION_PATTERN = /\b(?:no|not|never|without|none|neither|nor|cannot|can't|won't|wouldn't|shouldn't|couldn't|doesn't|don't|didn't|isn't|aren't|wasn't|weren't|hasn't|haven't|hadn't|denies|denied|absent)\b/gi;

const OVERSTATED_OUTCOME_PATTERNS: Array<{ label: string; regex: RegExp }> = [
  { label: 'cured', regex: /\bcured\b/i },
  { label: 'completely healed', regex: /\bcompletely\s+healed\b/i },
  { label: 'fully recovered', regex: /\bfully\s+recovered\b/i },
  { label: 'recovered', regex: /\brecovered\b/i },
  { label: 'completely resolved', regex: /\bcompletely\s+resolved\b/i },
  { label: 'eliminated', regex: /\beliminated\b/i },
  { label: 'no longer has', regex: /\bno\s+longer\s+(?:has|have|experiences?)\b/i },
];

const WRITTEN_NUMBERS: Record<string, string> = {
  zero: '0', one: '1', two: '2', three: '3', four: '4', five: '5',
  six: '6', seven: '7', eight: '8', nine: '9', ten: '10',
  eleven: '11', twelve: '12', thirteen: '13', fourteen: '14', fifteen: '15',
  sixteen: '16', seventeen: '17', eighteen: '18', nineteen: '19', twenty: '20',
};

function extractNumericTokens(text: string): string[] {
  const normalized = text.toLowerCase().replace(
    /\b(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/g,
    (m) => WRITTEN_NUMBERS[m] ?? m,
  );
  // Extract dates (dd-mm-yyyy or dd/mm/yyyy), decimals, and integers
  const matches = normalized.match(/\d+(?:[./-]\d+)*/g) ?? [];
  return matches.map((tok) => tok.replace(/\//g, '-'));
}

function tokenCounts(tokens: string[]): Map<string, number> {
  const map = new Map<string, number>();
  for (const t of tokens) map.set(t, (map.get(t) ?? 0) + 1);
  return map;
}

function extractProperNouns(text: string): string[] {
  // Match capitalized words that are not at the start of a sentence
  const matches: string[] = [];
  const re = /(?:^|[.!?]\s+|\n)([^\n.!?]+)/g;
  let sentMatch: RegExpExecArray | null;
  while ((sentMatch = re.exec(text)) !== null) {
    const sentence = sentMatch[1].trim();
    const words = sentence.split(/\s+/);
    for (let i = 1; i < words.length; i++) {
      const clean = words[i].replace(/^[^a-zA-Z]+|[^a-zA-Z]+$/g, '');
      if (clean.length >= 2 && /^[A-Z][a-z]+$/.test(clean) && clean !== 'I') {
        matches.push(clean);
      }
    }
  }
  return Array.from(new Set(matches));
}

function hasFirstPerson(text: string): boolean {
  return /\bI\b|\b(?:me|my|mine|myself|we|us|our|ours)\b/i.test(text);
}

/**
 * Deterministic check verifying that an enhanced clinical note preserves all
 * numbers, dates, negations, names/places, perspective, chakra/protocol terms,
 * and does not summarise or overstate outcomes.
 */
export function validateMedicalFactPreservation(
  original: string,
  enhanced: string,
  options?: { mode?: 'quick' | 'rewrite' | 'concise' },
): FactPreservationResult {
  const mode = options?.mode ?? 'rewrite';
  const warnings: string[] = [];
  const origLower = original.toLowerCase();
  const enhLower = enhanced.toLowerCase();

  // 1. Numeric tokens & dates
  const origNums = tokenCounts(extractNumericTokens(original));
  const enhNums = tokenCounts(extractNumericTokens(enhanced));
  const missingNums: string[] = [];
  const addedNums: string[] = [];
  for (const [num, count] of origNums) {
    if ((enhNums.get(num) ?? 0) < count) missingNums.push(num);
  }
  for (const [num, count] of enhNums) {
    if ((origNums.get(num) ?? 0) < count) addedNums.push(num);
  }
  if (missingNums.length > 0) {
    warnings.push(`Missing number or date from original: ${missingNums.join(', ')}.`);
  }
  if (addedNums.length > 0) {
    warnings.push(`Added number or date not in original: ${addedNums.join(', ')}.`);
  }

  // 2. Negations
  const origNegCount = (origLower.match(NEGATION_PATTERN) ?? []).length;
  const enhNegCount = (enhLower.match(NEGATION_PATTERN) ?? []).length;
  if (origNegCount > 0 && enhNegCount === 0) {
    warnings.push('A negation (e.g. "no", "not", "never") from the original text was removed.');
  } else if (origNegCount > enhNegCount) {
    warnings.push(`Fewer negations in suggestion (${enhNegCount}) than in original (${origNegCount}).`);
  } else if (origNegCount === 0 && enhNegCount > 0) {
    warnings.push('The suggestion introduced a negation not present in the original text.');
  }

  // 3. Narrative perspective (preserve first-person narration)
  if (hasFirstPerson(original) && !hasFirstPerson(enhanced)) {
    warnings.push('Narrative perspective changed (first-person narration was removed or shifted to third-person).');
  } else if (hasFirstPerson(original) && /\bthe patient\b/i.test(enhanced) && !/\bthe patient\b/i.test(original)) {
    warnings.push('Narrative perspective changed ("the patient" introduced into first-person text).');
  }

  // 4. Proper nouns / names / places
  const missingNames = extractProperNouns(original).filter(
    (noun) => !new RegExp(`\\b${noun}\\b`, 'i').test(enhanced),
  );
  if (missingNames.length > 0) {
    warnings.push(`Missing name or place from original: ${missingNames.join(', ')}.`);
  }

  // 5. Chakra & protocol terms
  const missingTerms: string[] = [];
  for (const phrase of CHAKRA_AND_PROTOCOL_PHRASES) {
    const escaped = phrase.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`\\b${escaped}\\b`, 'i');
    if (re.test(original) && !re.test(enhanced)) {
      missingTerms.push(phrase);
    }
  }
  if (missingTerms.length > 0) {
    warnings.push(`Missing chakra or protocol term: ${missingTerms.join(', ')}.`);
  }

  // 6. Overstated clinical outcomes not in original
  for (const { label, regex } of OVERSTATED_OUTCOME_PATTERNS) {
    if (regex.test(enhanced) && !regex.test(original)) {
      warnings.push(`Suggestion introduced outcome wording ("${label}") not in the original.`);
    }
  }

  // 7. Summarisation / accidental sentence or detail removal
  const origWords = original.trim().split(/\s+/).filter(Boolean).length;
  const enhWords = enhanced.trim().split(/\s+/).filter(Boolean).length;
  const origSentences = original.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 0).length;
  const enhSentences = enhanced.split(/(?<=[.!?])\s+/).filter((s) => s.trim().length > 0).length;
  if (mode !== 'concise') {
    if ((origSentences >= 3 && enhSentences <= Math.floor(origSentences * 0.5)) || (origWords >= 12 && enhWords < Math.floor(origWords * 0.65))) {
      warnings.push('Output appears summarised or missing original sentences/details.');
    }
  } else if (origWords >= 12 && enhWords < Math.floor(origWords * 0.35)) {
    warnings.push('Output appears overly shortened and may have dropped important details.');
  }

  return { ok: warnings.length === 0, warnings };
}

type GrammarPending = {
  resolve: (value: Omit<QuickCorrectionResult, 'totalMs' | 'factCheck' | 'changed'>) => void;
  reject: (err: Error) => void;
};

let grammarWorker: Worker | null = null;
let grammarReady = false;
let grammarSeq = 0;
const grammarPending = new Map<string, GrammarPending>();

function getGrammarWorker(): Worker | null {
  if (typeof Worker === 'undefined') return null;
  if (!grammarWorker) {
    grammarWorker = new Worker(new URL('../workers/grammarWorker.ts', import.meta.url), { type: 'module' });
    grammarWorker.addEventListener('message', (event: MessageEvent) => {
      const data = event.data;
      if (data?.type === 'ready') {
        grammarReady = true;
        return;
      }
      const item = grammarPending.get(data?.requestId);
      if (!item) return;
      grammarPending.delete(data.requestId);
      if (data.type === 'result') {
        grammarReady = true;
        item.resolve({
          text: data.text,
          fixesApplied: data.fixesApplied ?? 0,
          engine: 'harper',
          initMs: data.initMs ?? 0,
          lintMs: data.lintMs ?? 0,
          wasCached: Boolean(data.wasCached),
        });
      } else {
        item.reject(new Error(data?.error || 'Grammar worker failed.'));
      }
    });
    grammarWorker.addEventListener('error', (event) => {
      const detail = event.message || 'Grammar checker worker stopped unexpectedly.';
      for (const item of grammarPending.values()) item.reject(new Error(detail));
      grammarPending.clear();
      grammarWorker = null;
      grammarReady = false;
    });
  }
  return grammarWorker;
}

export function isQuickCorrectionReady(): boolean {
  return grammarReady;
}

/** Pre-warms the Harper.js WebAssembly worker lazily when the user opens the Enhance dialog. */
export function warmupQuickCorrection(): void {
  try {
    const worker = getGrammarWorker();
    worker?.postMessage({ type: 'warmup' });
  } catch { /* ignore */ }
}

/**
 * Runs instant, 100% local grammar, spelling, capitalisation, and punctuation correction
 * using Harper.js (WebAssembly in a Web Worker) plus deterministic cleanup rules.
 */
export async function runQuickCorrection(text: string): Promise<QuickCorrectionResult> {
  const started = performance.now();
  const trimmed = text.trim();
  if (!trimmed) {
    return {
      text: '',
      changed: false,
      fixesApplied: 0,
      engine: 'rules',
      initMs: 0,
      lintMs: 0,
      totalMs: 0,
      wasCached: false,
      factCheck: { ok: true, warnings: [] },
    };
  }

  const worker = getGrammarWorker();
  if (worker) {
    try {
      const requestId = `grammar_${Date.now()}_${grammarSeq++}`;
      const res = await new Promise<Omit<QuickCorrectionResult, 'totalMs' | 'factCheck' | 'changed'>>((resolve, reject) => {
        const timeout = setTimeout(() => {
          if (grammarPending.delete(requestId)) {
            reject(new Error('Grammar check timed out.'));
          }
        }, 15000);
        grammarPending.set(requestId, {
          resolve: (val) => { clearTimeout(timeout); resolve(val); },
          reject: (err) => { clearTimeout(timeout); reject(err); },
        });
        worker.postMessage({ type: 'correct', requestId, text: trimmed });
      });
      const totalMs = Math.round(performance.now() - started);
      const factCheck = validateMedicalFactPreservation(trimmed, res.text, { mode: 'quick' });
      return {
        ...res,
        changed: res.text !== trimmed,
        totalMs,
        factCheck,
      };
    } catch {
      // Fall through to deterministic cleanup rules (never to an external API)
    }
  }

  const cleaned = applyDeterministicCleanup(trimmed);
  const totalMs = Math.round(performance.now() - started);
  return {
    text: cleaned,
    changed: cleaned !== trimmed,
    fixesApplied: cleaned !== trimmed ? 1 : 0,
    engine: 'rules',
    initMs: 0,
    lintMs: totalMs,
    totalMs,
    wasCached: true,
    factCheck: validateMedicalFactPreservation(trimmed, cleaned, { mode: 'quick' }),
    note: 'Used built-in formatting rules (Harper WASM unavailable in this environment).',
  };
}
