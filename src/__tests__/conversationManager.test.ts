import { describe, expect, it } from 'vitest';
import {
  type ConversationCandidate,
  detectConversationalIntent,
  extractNaturalAge,
  getFieldPdfCapacity,
  parseStructuredAssistantResponse,
} from '../utils/conversationManager';
import { extractDeterministicAnswer } from '../utils/assistantAnswerRules';

const SAMPLE_CANDIDATES: ConversationCandidate[] = [
  { path: 'patientSection.patientName', key: 'patientName', label: "Patient's Name", value: 'Aarav', group: 'Patient Details' },
  { path: 'patientSection.age', key: 'age', label: 'Age', value: '17', group: 'Patient Details' },
  { path: 'patientSection.symptom1', key: 'symptom1', label: 'Symptom 1', value: 'Headache', group: 'Patient Details' },
  { path: 'patientSection.symptom2', key: 'symptom2', label: 'Symptom 2', value: '', group: 'Patient Details' },
];

describe('Conversation Manager & Hybrid Intent Orchestration', () => {
  it('extracts natural age phrases like "She is some sixteen years old." deterministically', () => {
    expect(extractNaturalAge('She is some sixteen years old.')).toBe('16');
    expect(
      extractDeterministicAnswer({ path: 'patientSection.age', key: 'age', label: 'Age' }, 'She is some sixteen years old.'),
    ).toEqual({ handled: true, value: '16' });
  });

  it('detects topic change / correction requests and preserves interrupted state', () => {
    const res = detectConversationalIntent("Actually, I need to change the patient's name.", SAMPLE_CANDIDATES);
    expect(res.type).toBe('request_field_change');
    if (res.type === 'request_field_change') {
      expect(res.target.path).toBe('patientSection.patientName');
    }
  });

  it('detects inline corrections of earlier answers', () => {
    const res = detectConversationalIntent(
      'The age I gave earlier was wrong. The patient is sixteen, not seventeen.',
      SAMPLE_CANDIDATES,
    );
    expect(res.type).toBe('inline_correction');
    if (res.type === 'inline_correction') {
      expect(res.target.path).toBe('patientSection.age');
      expect(res.value).toBe('16');
    }
  });

  it('detects additional symptom statements and targets the next empty symptom slot', () => {
    const res = detectConversationalIntent(
      'I forgot to mention that the patient also feels weak.',
      SAMPLE_CANDIDATES,
    );
    expect(res.type).toBe('add_symptom');
    if (res.type === 'add_symptom') {
      expect(res.target.path).toBe('patientSection.symptom2');
      expect(res.value).toBe('Feels weak');
    }
  });

  it('detects inline name corrections and section-switch commands', () => {
    const nameFix = detectConversationalIntent("Actually, the patient's name should be Julian, not Joel.", SAMPLE_CANDIDATES);
    expect(nameFix.type).toBe('inline_correction');
    if (nameFix.type === 'inline_correction') {
      expect(nameFix.target.path).toBe('patientSection.patientName');
      expect(nameFix.value).toBe('Julian');
    }

    const goBack = detectConversationalIntent('Go back to patient details.', SAMPLE_CANDIDATES);
    expect(goBack.type).toBe('switch_section');
    if (goBack.type === 'switch_section') expect(goBack.sectionId).toBe(1);

    const addFeedback = detectConversationalIntent('Add this to the feedback.', SAMPLE_CANDIDATES);
    expect(addFeedback.type).toBe('switch_section');
    if (addFeedback.type === 'switch_section') expect(addFeedback.sectionId).toBe(3);
  });

  it('strips <think> tags and parses structured JSON with pdfFieldMap capacities', () => {
    const parsed = parseStructuredAssistantResponse(
      `<think>\n</think>\n${JSON.stringify({
        intent: 'update_patient_age',
        assistant_message: "Thank you. I have updated the patient's age.",
        field_updates: [
          { field_id: 'patientSection.age', value: 16, source_text: 'She is some sixteen years old.', requires_confirmation: false },
        ],
        next_action: 'ask_next_question',
        needs_clarification: false,
      })}`,
    );
    expect(parsed.intent).toBe('update_patient_age');
    expect(parsed.field_updates).toHaveLength(1);
    expect(parsed.field_updates[0].value).toBe('16');
    expect(getFieldPdfCapacity('patientSection.medicalConditionDiagnosis')).toBeGreaterThan(200);
  });
});
