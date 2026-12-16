export interface BenchmarkCase {
  id: number;
  expected: string;
  category: 'short' | 'medical' | 'long';
  keyTerms: string[];
  hasNegation?: boolean;
}

export const VOICE_BENCHMARK_CASES: readonly BenchmarkCase[] = [
  { id: 1, expected: "The patient's name is Julian.", category: 'short', keyTerms: ['julian'] },
  { id: 2, expected: 'The patient is male.', category: 'short', keyTerms: ['male'] },
  { id: 3, expected: 'The patient is female.', category: 'short', keyTerms: ['female'] },
  { id: 4, expected: 'She is sixteen years old.', category: 'short', keyTerms: ['sixteen', '16'] },
  { id: 5, expected: 'The patient has diarrhea.', category: 'medical', keyTerms: ['diarrhea'] },
  { id: 6, expected: 'The patient has been experiencing diarrhea for five days.', category: 'medical', keyTerms: ['diarrhea', 'five'] },
  { id: 7, expected: 'The patient has abdominal discomfort and occasional nausea.', category: 'medical', keyTerms: ['abdominal', 'discomfort', 'nausea'] },
  { id: 8, expected: 'The patient has severe lower back pain for three months.', category: 'long', keyTerms: ['severe', 'lower', 'back', 'pain', 'three', '3'] },
  { id: 9, expected: 'There is difficulty bending forward and walking for long distances.', category: 'long', keyTerms: ['difficulty', 'bending', 'forward', 'walking'] },
  { id: 10, expected: 'The patient reports improved sleep and reduced discomfort.', category: 'long', keyTerms: ['improved', 'sleep', 'reduced', 'discomfort'] },
];

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/\bdiarrhoea\b/g, 'diarrhea')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
}

/** Standard Levenshtein Word Error Rate (WER) between expected and hypothesis transcripts. */
export function computeWordErrorRate(expected: string, actual: string): number {
  const ref = tokenize(expected);
  const hyp = tokenize(actual);
  if (ref.length === 0) return hyp.length === 0 ? 0 : 1;

  const dp: number[][] = Array.from({ length: ref.length + 1 }, () => new Array<number>(hyp.length + 1).fill(0));
  for (let i = 0; i <= ref.length; i += 1) dp[i][0] = i;
  for (let j = 0; j <= hyp.length; j += 1) dp[0][j] = j;

  for (let i = 1; i <= ref.length; i += 1) {
    for (let j = 1; j <= hyp.length; j += 1) {
      const cost = ref[i - 1] === hyp[j - 1] ? 0 : 1;
      dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
    }
  }
  return Number((dp[ref.length][hyp.length] / ref.length).toFixed(3));
}

export interface BenchmarkEvaluation {
  wer: number;
  exactMatch: boolean;
  keyTermAccuracy: number;
  duplicateWordRate: number;
}

export function evaluateBenchmarkTranscript(testCase: BenchmarkCase, actual: string): BenchmarkEvaluation {
  const wer = computeWordErrorRate(testCase.expected, actual);
  const hypTokens = tokenize(actual);
  const expectedTokens = tokenize(testCase.expected);
  const exactMatch = hypTokens.join(' ') === expectedTokens.join(' ');

  const matchedTerms = testCase.keyTerms.some((t) => hypTokens.includes(t))
    ? testCase.keyTerms.filter((t) => hypTokens.includes(t)).length / Math.max(1, testCase.category === 'short' ? 1 : testCase.keyTerms.length)
    : 0;

  let consecutiveDupes = 0;
  for (let i = 1; i < hypTokens.length; i += 1) {
    if (hypTokens[i] === hypTokens[i - 1]) consecutiveDupes += 1;
  }
  const duplicateWordRate = hypTokens.length > 0 ? Number((consecutiveDupes / hypTokens.length).toFixed(3)) : 0;

  return {
    wer,
    exactMatch,
    keyTermAccuracy: Number(Math.min(1, matchedTerms).toFixed(3)),
    duplicateWordRate,
  };
}
