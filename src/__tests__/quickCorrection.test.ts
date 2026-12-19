import { describe, expect, it } from 'vitest';
import {
  applyDeterministicCleanup,
  runQuickCorrection,
  shouldSkipHarperLint,
  validateMedicalFactPreservation,
} from '../utils/quickCorrection';

describe('applyDeterministicCleanup', () => {
  it('fixes whitespace, punctuation spacing, and capitalisation', () => {
    const input = '  the patient  has mild pain ,and i noted  no fever.after rest it felt better  ';
    const out = applyDeterministicCleanup(input);
    expect(out).toBe('The patient has mild pain, and I noted no fever. After rest it felt better');
  });

  it('preserves line breaks across paragraphs', () => {
    const input = 'first line here.\n\nsecond line here.';
    expect(applyDeterministicCleanup(input)).toBe('First line here.\n\nSecond line here.');
  });
});

describe('shouldSkipHarperLint', () => {
  it('protects ACPH domain terms regardless of casing', () => {
    expect(shouldSkipHarperLint('Spelling', 'Ajna')).toBe(true);
    expect(shouldSkipHarperLint('Spelling', 'meng')).toBe(true);
    expect(shouldSkipHarperLint('Spelling', 'mein')).toBe(true);
    expect(shouldSkipHarperLint('Spelling', 'LWG')).toBe(true);
    expect(shouldSkipHarperLint('Typo', 'Pranic')).toBe(true);
    expect(shouldSkipHarperLint('Spelling', 'ACPH')).toBe(true);
    expect(shouldSkipHarperLint('Spelling', 'underactivated')).toBe(true);
  });

  it('protects uppercase clinical acronyms and numeric tokens', () => {
    expect(shouldSkipHarperLint('Spelling', 'MRI')).toBe(true);
    expect(shouldSkipHarperLint('Spelling', 'BP')).toBe(true);
    expect(shouldSkipHarperLint('Spelling', '14-12-2026')).toBe(true);
  });

  it('does not skip ordinary misspelled words', () => {
    expect(shouldSkipHarperLint('Spelling', 'experincing')).toBe(false);
    expect(shouldSkipHarperLint('Typo', 'pateint')).toBe(false);
  });
});

describe('validateMedicalFactPreservation', () => {
  const sample =
    'After healing number 3 on 14-12-2026, the patient reported slight improvement in headache. No fever or dizziness. Front solar plexus and meng mein felt less congested after LWG and LWO. Patient has not stopped medication.';

  it('passes when all facts, dates, numbers, negations, and chakra terms are preserved', () => {
    const good =
      'Following healing session 3 on 14-12-2026, the patient noted a slight improvement in headache, with no fever or dizziness. The Front Solar Plexus and Meng Mein chakras felt less congested after cleansing with LWG and LWO. The patient has not stopped prescribed medication.';
    const res = validateMedicalFactPreservation(sample, good);
    expect(res.ok).toBe(true);
    expect(res.warnings).toHaveLength(0);
  });

  it('accepts equivalent written-to-digit numbers', () => {
    const orig = 'Lower back pain for three months.';
    const enh = 'The patient has experienced lower back pain for 3 months.';
    expect(validateMedicalFactPreservation(orig, enh).ok).toBe(true);
  });

  it('flags missing or changed numbers and dates', () => {
    const altered = sample.replace('14-12-2026', '15-12-2026').replace('number 3', 'number 4');
    const res = validateMedicalFactPreservation(sample, altered);
    expect(res.ok).toBe(false);
    expect(res.warnings.some((w) => w.includes('Missing number or date'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('Added number or date'))).toBe(true);
  });

  it('flags dropped negations', () => {
    const dropped = sample.replace('No fever or dizziness.', 'Fever or dizziness.');
    const res = validateMedicalFactPreservation(sample, dropped);
    expect(res.ok).toBe(false);
    expect(res.warnings.some((w) => w.toLowerCase().includes('negation'))).toBe(true);
  });

  it('flags newly invented negations', () => {
    const res = validateMedicalFactPreservation('Patient reported mild headache.', 'Patient reported no headache.');
    expect(res.ok).toBe(false);
    expect(res.warnings.some((w) => w.includes('introduced a negation'))).toBe(true);
  });

  it('flags missing chakra or color-prana terms', () => {
    const dropped = sample.replace('and meng mein ', '');
    const res = validateMedicalFactPreservation(sample, dropped);
    expect(res.ok).toBe(false);
    expect(res.warnings.some((w) => w.includes('meng mein'))).toBe(true);
  });

  it('flags overstated clinical outcomes like cured or recovered', () => {
    const overstated = 'Patient reported slight improvement.' ;
    const bad = 'Patient has fully recovered and is cured.';
    const res = validateMedicalFactPreservation(overstated, bad);
    expect(res.ok).toBe(false);
    expect(res.warnings.some((w) => w.includes('cured') || w.includes('recovered'))).toBe(true);
  });

  it('passes meaning-preserving rewrite of the first-person Los Angeles $35k example', () => {
    const orig =
      'For example, my first job out of college after I ran out of money as a music producer (I had a dry spell and pivoted) was working in music. While I was in that industry I started getting paid $35k/year in Los Angeles. Not enough to live.';
    const enh =
      "For example, my first job out of college, after I ran out of money as a music producer (I had a dry spell and pivoted), was working in music. While I was in that industry, I started earning $35k per year in Los Angeles. It wasn't enough to live on.";
    const res = validateMedicalFactPreservation(orig, enh, { mode: 'rewrite' });
    expect(res.ok).toBe(true);
    expect(res.warnings).toHaveLength(0);
  });

  it('flags first-person to third-person perspective shift', () => {
    const orig = 'I felt severe pain in my lower back after work.';
    const shifted = 'The patient felt severe pain in their lower back after work.';
    const res = validateMedicalFactPreservation(orig, shifted, { mode: 'rewrite' });
    expect(res.ok).toBe(false);
    expect(res.warnings.some((w) => w.includes('perspective'))).toBe(true);
  });

  it('flags dropped proper nouns or places and summarised outputs in rewrite mode', () => {
    const orig =
      'For example, my first job out of college after I ran out of money as a music producer (I had a dry spell and pivoted) was working in music. While I was in that industry I started getting paid $35k/year in Los Angeles. Not enough to live.';
    const summarised = 'I worked in music and struggled financially.';
    const res = validateMedicalFactPreservation(orig, summarised, { mode: 'rewrite' });
    expect(res.ok).toBe(false);
    expect(res.warnings.some((w) => w.includes('Missing number'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('Missing name or place'))).toBe(true);
    expect(res.warnings.some((w) => w.includes('summarised'))).toBe(true);
  });
});

describe('runQuickCorrection', () => {
  it('returns deterministic cleanup cleanly when Web Worker is unavailable', async () => {
    const res = await runQuickCorrection('  the patient  has no fever after healing 2.  ');
    expect(res.text).toBe('The patient has no fever after healing 2.');
    expect(res.factCheck.ok).toBe(true);
    expect(res.changed).toBe(true);
  });
});
