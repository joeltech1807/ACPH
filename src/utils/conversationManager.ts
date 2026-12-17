import { PAGE1, PAGE6, PROTOCOL_TABLE, QUAL_FEEDBACK_BOXES } from '../export/pdfFieldMap';
import { parseSpokenInteger } from './assistantAnswerRules';

export interface ConversationCandidate {
  path: string;
  key: string;
  label: string;
  value: string;
  group: string;
}

export interface StructuredFieldUpdate {
  field_id: string;
  value: string;
  source_text?: string;
  requires_confirmation?: boolean;
  confidence?: number;
}

export interface StructuredAssistantResponse {
  intent: string;
  assistant_message: string;
  field_updates: StructuredFieldUpdate[];
  next_action: 'ask_next_question' | 'resume_interrupted' | 'ask_clarification' | 'complete';
  needs_clarification: boolean;
}

export type LocalIntentResolution =
  | { type: 'none' }
  | { type: 'switch_section'; sectionId: 1 | 2 | 3 | 4 | 5 | 6; reply: string }
  | { type: 'request_field_change'; target: ConversationCandidate }
  | { type: 'inline_correction'; target: ConversationCandidate; value: string; reply: string }
  | { type: 'add_symptom'; target: ConversationCandidate; value: string; reply: string };

const FIELD_ALIASES: Array<[RegExp, RegExp]> = [
  [/\b(?:patient(?:'s)?\s+name|name)\b/i, /patientName/i],
  [/\bage\b/i, /\.age$/i],
  [/\bgender\b/i, /\.gender$/i],
  [/\bmarital\b/i, /\.maritalStatus$/i],
  [/\b(?:email|e-mail)\b/i, /\.email$/i],
  [/\b(?:phone|mobile|whatsapp|contact)\b/i, /contactWhatsapp/i],
  [/\boccupation|job|work\b/i, /\.occupation$/i],
  [/\baddress\b/i, /addressLine1And2/i],
  [/\bcity|town\b/i, /\.city$/i],
  [/\bstate\b/i, /\.state$/i],
  [/\b(?:pin|pincode|postal|zip)\b/i, /zipPincode/i],
  [/\b(?:condition|diagnosis|ailment)\b/i, /medicalConditionDiagnosis/i],
  [/\bsymptom\b/i, /symptom\d/i],
];

/** Returns approximate PDF character capacity for a field using pdfFieldMap coordinates. */
export function getFieldPdfCapacity(fieldPath: string): number {
  const key = fieldPath.split('.').at(-1) ?? '';
  const qfb = QUAL_FEEDBACK_BOXES(2);
  const spec =
    key === 'medicalConditionDiagnosis' ? PAGE1.medicalCondition :
    key === 'healingDetails' ? PAGE1.healingDetails :
    key === 'healersAdditionalComments' ? PAGE6.additionalComments :
    key === 'symptom1' ? PAGE1.symptom1 :
    key === 'symptom2' ? PAGE1.symptom2 :
    key === 'symptom3' ? PAGE1.symptom3 :
    key === 'symptom4' ? PAGE1.symptom4 :
    fieldPath.includes('qualitativeBoxes[0]') ? qfb.box1 :
    fieldPath.includes('qualitativeBoxes[1]') ? qfb.box2 :
    fieldPath.includes('qualitativeBoxes[2]') ? qfb.box3 :
    null;

  if (spec && spec.maxHeight) {
    const minFont = spec.minFontSize ?? 4.5;
    const lineHeight = minFont * 1.12;
    const maxLines = Math.max(1, Math.floor((spec.maxHeight - minFont) / lineHeight) + 1);
    const charsPerLine = Math.max(1, Math.floor(spec.maxWidth / (minFont * 0.52)));
    return maxLines * charsPerLine;
  }
  if (fieldPath.includes('protocolRows')) {
    const minFont = 4.0;
    const maxLines = Math.max(1, Math.floor((PROTOCOL_TABLE.maxHeight - minFont) / (minFont * 1.12)) + 1);
    const charsPerLine = Math.max(1, Math.floor(PROTOCOL_TABLE.colWidth / (minFont * 0.52)));
    return maxLines * charsPerLine;
  }
  return 240;
}

/**
 * Detects natural conversational intents before calling Qwen:
 * - Topic changes / requests to correct an earlier field ("Actually, I need to change the patient's name")
 * - Inline corrections ("The age I gave earlier was wrong. The patient is sixteen, not seventeen.")
 * - Additional symptom additions ("I forgot to mention that the patient also feels weak.")
 */
export function detectConversationalIntent(
  transcript: string,
  allCandidates: ConversationCandidate[],
): LocalIntentResolution {
  const clean = transcript.trim();
  if (!clean) return { type: 'none' };

  // 0. Section switching ("Go back to patient details.", "Add this to the feedback.")
  if (/\b(?:go back to|switch to|move to|open)\s+(?:patient details|section 1|page 1)\b/i.test(clean)) {
    return { type: 'switch_section', sectionId: 1, reply: 'Switching back to Patient Details.' };
  }
  if (/\b(?:go to|switch to|move to|open)\s+(?:scanning|section 2|page 2)\b/i.test(clean)) {
    return { type: 'switch_section', sectionId: 2, reply: 'Switching to Scanning Results.' };
  }
  if (/\b(?:go to|switch to|add (?:this )?to(?: the)?|open)\s+(?:patient )?feedback\b/i.test(clean)) {
    return { type: 'switch_section', sectionId: 3, reply: 'Switching to Patient Feedback.' };
  }
  if (/\b(?:go to|switch to|open)\s+(?:protocol|section 5)\b/i.test(clean)) {
    return { type: 'switch_section', sectionId: 5, reply: "Switching to Healer's Protocol Understanding." };
  }
  if (/\b(?:go to|switch to|open)\s+(?:additional comments|section 6)\b/i.test(clean)) {
    return { type: 'switch_section', sectionId: 6, reply: 'Switching to Additional Comments.' };
  }

  // 1a. Inline correction of patient name ("Actually, the patient's name should be Julian, not Joel.")
  if (/\bname\b/i.test(clean) && /\b(?:should be|is actually|not\s+\w+|name\s+to\s+)\b/i.test(clean)) {
    const nameCandidate = allCandidates.find((c) => /patientName$/i.test(c.path));
    const nameMatch = clean.match(/\bname\b.*?\b(?:should be|is actually|to)\s+([A-Za-z][A-Za-z\s.'-]{0,60}?)(?:,\s*not\b|[.!?]|$)/i);
    if (nameCandidate && nameMatch?.[1]?.trim()) {
      const value = nameMatch[1].trim();
      return {
        type: 'inline_correction',
        target: nameCandidate,
        value,
        reply: `I've updated the patient's name to ${value}.`,
      };
    }
  }

  // 1b. Inline correction of age ("The age I gave earlier was wrong. The patient is sixteen, not seventeen.")
  if (/\b(?:wrong|mistake|earlier|actually|not\s+\w+)\b/i.test(clean) && /\bage\b/i.test(clean)) {
    const ageCandidate = allCandidates.find((c) => /\.age$/i.test(c.path));
    const isMatch = clean.match(/\b(?:is|am|to)\s+([a-z0-9-]+)(?:[.,!]|(?:\s+years?|\s*,\s*not))/i);
    if (ageCandidate && isMatch?.[1]) {
      const parsed = parseSpokenInteger(isMatch[1]);
      if (parsed !== null && Number(parsed) >= 0 && Number(parsed) <= 130) {
        return {
          type: 'inline_correction',
          target: ageCandidate,
          value: parsed,
          reply: `I've corrected the patient's age to ${parsed}.`,
        };
      }
    }
  }

  // 2. Request to change/correct another field ("Actually, I need to change the patient's name.")
  if (/\b(?:change|correct|update|fix|edit)\b/i.test(clean) && clean.split(/\s+/).length <= 16) {
    for (const [aliasPattern, pathPattern] of FIELD_ALIASES) {
      if (aliasPattern.test(clean)) {
        const target = allCandidates.find((c) => pathPattern.test(c.path));
        if (target) {
          return { type: 'request_field_change', target };
        }
      }
    }
  }

  // 3. Additional symptom ("I forgot to mention that the patient also feels weak.")
  if (/\b(?:forgot to mention|also\s+(?:feels?|has|have|experiencing)|add(?:itional)?\s+symptom)\b/i.test(clean)) {
    const nextSymptom = allCandidates.find(
      (c) => /^patientSection\.symptom[1-4]$/.test(c.path) && !c.value.trim(),
    );
    const cleaned = clean
      .replace(/^(?:i\s+forgot\s+to\s+mention\s+(?:that\s+)?(?:the\s+patient\s+)?(?:also\s+)?)/i, '')
      .replace(/^(?:the\s+patient\s+also\s+)/i, '')
      .replace(/^(?:feels?\s+)/i, 'Feels ')
      .replace(/[.!?]+$/, '')
      .trim();
    if (nextSymptom && cleaned && cleaned.length <= 140) {
      const value = cleaned.charAt(0).toUpperCase() + cleaned.slice(1);
      return {
        type: 'add_symptom',
        target: nextSymptom,
        value,
        reply: `Added "${value}" to ${nextSymptom.label}.`,
      };
    }
  }

  return { type: 'none' };
}

/**
 * Extracts natural age phrases like "She is some sixteen years old." deterministically
 * when the current question is asking for age.
 */
export function extractNaturalAge(transcript: string): string | null {
  const clean = transcript.trim().replace(/[.!?]+$/, '');
  const match = clean.match(
    /^(?:she|he|they|patient|the patient|i)\s+(?:is|am|'s|'m)\s+(?:about|around|some|roughly|approximately)?\s*([a-z0-9-]+)(?:\s+years?(?:\s+old)?)?$/i,
  );
  if (!match?.[1]) return null;
  const parsed = parseSpokenInteger(match[1]);
  if (parsed === null) return null;
  const num = Number(parsed);
  return num >= 0 && num <= 130 ? String(num) : null;
}

/** Parses either the structured JSON schema or the legacy compact JSON schema, stripping <think> tags. */
export function parseStructuredAssistantResponse(rawText: string): StructuredAssistantResponse {
  const cleaned = rawText.replace(/<think>[\s\S]*?<\/think>/gi, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new Error('The local model returned an unreadable answer. Please try again or type your response.');
  }
  const parsed = JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;

  const rawUpdates = Array.isArray(parsed.field_updates)
    ? parsed.field_updates
    : Array.isArray(parsed.updates)
      ? parsed.updates
      : null;

  if (!rawUpdates) {
    throw new Error('I could not safely interpret that answer. Please rephrase it or type it.');
  }

  const field_updates: StructuredFieldUpdate[] = [];
  for (const entry of rawUpdates) {
    if (!entry || typeof entry !== 'object') continue;
    const item = entry as Record<string, unknown>;
    const fieldId = typeof item.field_id === 'string'
      ? item.field_id
      : typeof item.field_path === 'string'
        ? item.field_path
        : '';
    if (!fieldId) continue;
    const rawVal = item.value;
    const value = typeof rawVal === 'string' ? rawVal : typeof rawVal === 'number' ? String(rawVal) : '';
    if (!value.trim()) continue;
    field_updates.push({
      field_id: fieldId,
      value: value.trim(),
      source_text: typeof item.source_text === 'string' ? item.source_text : undefined,
      requires_confirmation: Boolean(item.requires_confirmation),
      confidence: typeof item.confidence === 'number' ? item.confidence : 0.9,
    });
  }

  const assistant_message =
    typeof parsed.assistant_message === 'string'
      ? parsed.assistant_message
      : typeof parsed.reply === 'string'
        ? parsed.reply
        : '';

  const nextActionRaw = parsed.next_action;
  const next_action =
    nextActionRaw === 'ask_next_question' ||
    nextActionRaw === 'resume_interrupted' ||
    nextActionRaw === 'ask_clarification' ||
    nextActionRaw === 'complete'
      ? nextActionRaw
      : 'ask_next_question';

  return {
    intent: typeof parsed.intent === 'string' ? parsed.intent : 'update_fields',
    assistant_message: assistant_message.slice(0, 240),
    field_updates,
    next_action,
    needs_clarification: Boolean(parsed.needs_clarification),
  };
}
