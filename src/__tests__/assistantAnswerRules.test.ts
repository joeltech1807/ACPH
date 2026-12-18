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
    expect(extractDeterministicAnswer({ path: 'patientSection.age', key: 'age', label: 'Age' }, 'Thirty-five.'))
      .toEqual({ handled: true, value: '35' });
    expect(extractDeterministicAnswer({ path: 'patientSection.gender', key: 'gender', label: 'Gender' }, 'female'))
      .toEqual({ handled: true, value: 'F' });
    expect(extractDeterministicAnswer({ path: 'patientSection.maritalStatus', key: 'maritalStatus', label: 'Marital Status' }, 'I am married'))
      .toEqual({ handled: true, value: 'MARRIED' });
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

  it('normalizes gender variations only when the active field expects gender', () => {
    expect(extractDeterministicAnswer({ path: 'patientSection.gender', key: 'gender', label: 'Gender' }, 'Male.'))
      .toEqual({ handled: true, value: 'M' });
    expect(extractDeterministicAnswer({ path: 'patientSection.gender', key: 'gender', label: 'Gender' }, 'Me.'))
      .toEqual({ handled: true, value: 'M' });
    expect(extractDeterministicAnswer({ path: 'patientSection.gender', key: 'gender', label: 'Gender' }, 'Mee1.'))
      .toEqual({ handled: true, value: 'M' });
    expect(extractDeterministicAnswer({ path: 'patientSection.gender', key: 'gender', label: 'Gender' }, 'Mail.'))
      .toEqual({ handled: true, value: 'M' });
    expect(extractDeterministicAnswer({ path: 'patientSection.gender', key: 'gender', label: 'Gender' }, 'Fe male.'))
      .toEqual({ handled: true, value: 'F' });
    expect(extractDeterministicAnswer({ path: 'patientSection.gender', key: 'gender', label: 'Gender' }, 'Femail.'))
      .toEqual({ handled: true, value: 'F' });
    // Must not apply gender normalization to non-gender fields
    expect(extractDeterministicAnswer({ path: 'patientSection.patientName', key: 'patientName', label: "Patient's Name" }, 'Me.'))
      .toEqual({ handled: true, value: 'Me' });
  });

  it('normalizes scanning codes and spoken ratings deterministically', () => {
    expect(extractDeterministicAnswer({ path: 'scanningSheets[0].rows[0].energyBefore', key: 'energyBefore', label: 'Energy Before' }, 'Congested.'))
      .toEqual({ handled: true, value: 'C' });
    // Strict column separation: U/O rejected for Energy, C/D rejected for Activation
    expect(extractDeterministicAnswer({ path: 'scanningSheets[0].rows[0].energyBefore', key: 'energyBefore', label: 'Energy Before' }, 'Underactivated'))
      .toEqual({ handled: true, value: null });
    expect(extractDeterministicAnswer({ path: 'scanningSheets[0].rows[0].activationBefore', key: 'activationBefore', label: 'Activation Before' }, 'Congested'))
      .toEqual({ handled: true, value: null });
    expect(extractDeterministicAnswer({ path: 'scanningSheets[0].rows[0].activationAfter', key: 'activationAfter', label: 'Activation After' }, 'Overactivated'))
      .toEqual({ handled: true, value: 'O' });
    expect(extractDeterministicAnswer({ path: 'primaryFeedback.entries[0].scales[0]', key: 'scales[0]', label: 'Rating' }, 'eight out of ten'))
      .toEqual({ handled: true, value: '8' });
    expect(extractDeterministicAnswer({ path: 'additionalComments.lastHealingDate', key: 'lastHealingDate', label: 'Date' }, '03/05/2026'))
      .toEqual({ handled: true, value: '2026-05-03' });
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
