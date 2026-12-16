import { describe, expect, it } from 'vitest';
import {
  computeWordErrorRate,
  evaluateBenchmarkTranscript,
  VOICE_BENCHMARK_CASES,
} from '../utils/voiceBenchmark';

describe('ACPH Voice Quality Benchmark Suite', () => {
  it('defines all 10 controlled short, medical, and long spoken test cases', () => {
    expect(VOICE_BENCHMARK_CASES).toHaveLength(10);
    expect(VOICE_BENCHMARK_CASES.some((c) => c.expected.includes('diarrhea'))).toBe(true);
    expect(VOICE_BENCHMARK_CASES.some((c) => c.expected.includes('lower back pain'))).toBe(true);
  });

  it('computes WER, key term accuracy, and duplicate-word rate accurately', () => {
    const case5 = VOICE_BENCHMARK_CASES[4]; // "The patient has diarrhea."
    const perfect = evaluateBenchmarkTranscript(case5, 'The patient has diarrhea.');
    expect(perfect.wer).toBe(0);
    expect(perfect.exactMatch).toBe(true);
    expect(perfect.keyTermAccuracy).toBe(1);
    expect(perfect.duplicateWordRate).toBe(0);

    const duped = evaluateBenchmarkTranscript(case5, 'The patient patient has diarrhea.');
    expect(duped.duplicateWordRate).toBeGreaterThan(0);
    expect(computeWordErrorRate('The patient is male.', 'The patient is me.')).toBe(0.25);
  });
});
