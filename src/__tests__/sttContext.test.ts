import { describe, expect, it } from 'vitest';
import {
  getKeytermsForContext,
  validateTranscriptForContext,
} from '../utils/sttContext';

describe('getKeytermsForContext', () => {
  it('returns only C/D/N terms for energy level and U/O/N terms for activation level', () => {
    const energy = getKeytermsForContext('energy');
    expect(energy).toContain('Congested');
    expect(energy).toContain('Depleted');
    expect(energy).toContain('Normal');
    expect(energy).not.toContain('Underactivated');
    expect(energy).not.toContain('Overactivated');

    const activation = getKeytermsForContext('activation');
    expect(activation).toContain('Underactivated');
    expect(activation).toContain('Overactivated');
    expect(activation).toContain('Normal');
    expect(activation).not.toContain('Congested');
    expect(activation).not.toContain('Depleted');
  });

  it('includes ACPH chakra names for organ_name context', () => {
    const organs = getKeytermsForContext('organ_name');
    expect(organs).toContain('Meng Mein');
    expect(organs).toContain('Front Solar Plexus');
    expect(organs).toContain('Back Spleen');
    expect(organs).toContain('Liver');
  });
});

describe('validateTranscriptForContext', () => {
  it('validates energy level strictly as C, D, or N', () => {
    expect(validateTranscriptForContext('Congested', 'energy')).toMatchObject({ ok: true, value: 'C' });
    expect(validateTranscriptForContext('depleted', 'energy')).toMatchObject({ ok: true, value: 'D' });
    expect(validateTranscriptForContext('Normal.', 'energy')).toMatchObject({ ok: true, value: 'N' });
    expect(validateTranscriptForContext('Underactivated', 'energy').ok).toBe(false);
    expect(validateTranscriptForContext('maybe', 'energy').ok).toBe(false);
  });

  it('validates activation level strictly as U, O, or N', () => {
    expect(validateTranscriptForContext('Underactivated', 'activation')).toMatchObject({ ok: true, value: 'U' });
    expect(validateTranscriptForContext('Overactivated', 'activation')).toMatchObject({ ok: true, value: 'O' });
    expect(validateTranscriptForContext('Normal', 'activation')).toMatchObject({ ok: true, value: 'N' });
    expect(validateTranscriptForContext('Congested', 'activation').ok).toBe(false);
  });

  it('parses spoken healing numbers as positive integers', () => {
    expect(validateTranscriptForContext('three', 'healing_number')).toMatchObject({ ok: true, value: '3' });
    expect(validateTranscriptForContext('twelve', 'healing_number')).toMatchObject({ ok: true, value: '12' });
    expect(validateTranscriptForContext('twenty-five', 'healing_number')).toMatchObject({ ok: true, value: '25' });
    expect(validateTranscriptForContext('healing number 7', 'healing_number')).toMatchObject({ ok: true, value: '7' });
    expect(validateTranscriptForContext('hello', 'healing_number').ok).toBe(false);
  });

  it('parses numeric and spoken healing dates', () => {
    const res = validateTranscriptForContext('12th December 2026', 'healing_date');
    expect(res).toMatchObject({ ok: true, value: '12-12-2026' });
    expect(validateTranscriptForContext('not a date', 'healing_date').ok).toBe(false);
  });

  it('restricts symptom ratings to 0–10 integers', () => {
    expect(validateTranscriptForContext('seven', 'symptom_rating')).toMatchObject({ ok: true, value: '7' });
    expect(validateTranscriptForContext('0', 'symptom_rating')).toMatchObject({ ok: true, value: '0' });
    expect(validateTranscriptForContext('10', 'symptom_rating')).toMatchObject({ ok: true, value: '10' });
    expect(validateTranscriptForContext('15', 'symptom_rating').ok).toBe(false);
  });

  it('accepts organ / mini chakra names without scanning-value validation', () => {
    expect(validateTranscriptForContext('Liver.', 'organ_name')).toMatchObject({ ok: true, value: 'Liver' });
    expect(validateTranscriptForContext('Meng Mein,', 'organ_name')).toMatchObject({ ok: true, value: 'Meng Mein' });
  });

  it('preserves natural sentences in free_text without structured conversion', () => {
    const sentence = 'The patient has diarrhea and mild fever.';
    expect(validateTranscriptForContext(sentence, 'free_text')).toMatchObject({ ok: true, value: sentence });
  });
});
