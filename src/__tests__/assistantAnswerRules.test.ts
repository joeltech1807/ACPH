import { describe, expect, it } from 'vitest';
import { extractDeterministicAnswer } from '../utils/assistantAnswerRules';

describe('deterministic ACPH interview answers', () => {
  it('keeps a short patient name exactly as supplied', () => {
    expect(extractDeterministicAnswer({ path: 'patientSection.patientName', key: 'patientName', label: "Patient's Name" }, 'Joel.'))
      .toEqual({ handled: true, value: 'Joel' });
    expect(extractDeterministicAnswer({ path: 'patientSection.patientName', key: 'patientName', label: "Patient's Name" }, 'My name is Joel Anto Edwin'))
      .toEqual({ handled: true, value: 'Joel Anto Edwin' });
  });

  it('validates common direct age, gender, and marital answers', () => {
    expect(extractDeterministicAnswer({ path: 'patientSection.age', key: 'age', label: 'Age' }, '35 years old'))
      .toEqual({ handled: true, value: '35' });
    expect(extractDeterministicAnswer({ path: 'patientSection.gender', key: 'gender', label: 'Gender' }, 'female'))
      .toEqual({ handled: true, value: 'female' });
    expect(extractDeterministicAnswer({ path: 'patientSection.maritalStatus', key: 'maritalStatus', label: 'Marital Status' }, 'I am married'))
      .toEqual({ handled: true, value: 'married' });
  });

  it('handles contact, rating, yes/no, and explicit dates without guessing', () => {
    expect(extractDeterministicAnswer({ path: 'patientSection.email', key: 'email', label: 'Email' }, 'joel@example.com'))
      .toEqual({ handled: true, value: 'joel@example.com' });
    expect(extractDeterministicAnswer({ path: 'primaryFeedback.entries[0].scales[0]', key: 'scales[0]', label: 'Rating' }, '8 out of 10'))
      .toEqual({ handled: true, value: '8' });
    expect(extractDeterministicAnswer({ path: 'additionalComments.isHealingStillContinued', key: 'isHealingStillContinued', label: 'Continued' }, 'no'))
      .toEqual({ handled: true, value: 'NO' });
    expect(extractDeterministicAnswer({ path: 'additionalComments.lastHealingDate', key: 'lastHealingDate', label: 'Date' }, '2026-05-03'))
      .toEqual({ handled: true, value: '2026-05-03' });
    expect(extractDeterministicAnswer({ path: 'additionalComments.lastHealingDate', key: 'lastHealingDate', label: 'Date' }, 'sometime last spring'))
      .toEqual({ handled: true, value: null });
  });

  it('leaves medical descriptions and ambiguous values for the language model', () => {
    expect(extractDeterministicAnswer({ path: 'patientSection.medicalConditionDiagnosis', key: 'medicalConditionDiagnosis', label: 'Condition' }, 'Severe back pain for three months'))
      .toEqual({ handled: false });
    expect(extractDeterministicAnswer({ path: 'patientSection.age', key: 'age', label: 'Age' }, 'about 35, maybe 36'))
      .toEqual({ handled: true, value: null });
    expect(extractDeterministicAnswer({ path: 'patientSection.age', key: 'age', label: 'Age' }, 'I am 35 and female'))
      .toEqual({ handled: false });
  });
});
