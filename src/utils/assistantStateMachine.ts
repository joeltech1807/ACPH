export type AssistantState =
  | 'IDLE'
  | 'INITIALISING'
  | 'AI_SPEAKING'
  | 'LISTENING'
  | 'SPEECH_DETECTED'
  | 'END_OF_SPEECH'
  | 'TRANSCRIBING'
  | 'UNDERSTANDING'
  | 'UPDATING_FORM'
  | 'WAITING_FOR_CLARIFICATION'
  | 'PAUSED'
  | 'ERROR'
  | 'COMPLETED';

export const STATE_LABELS: Record<AssistantState, string> = {
  IDLE: 'Gemini AI + local speech recognition',
  INITIALISING: 'Initialising assistant...',
  AI_SPEAKING: 'AI Speaking...',
  LISTENING: 'Listening...',
  SPEECH_DETECTED: 'Speech Detected...',
  END_OF_SPEECH: 'Processing Answer...',
  TRANSCRIBING: 'Processing Answer...',
  UNDERSTANDING: 'Preparing Next Question...',
  UPDATING_FORM: 'Updating ACPH Form...',
  WAITING_FOR_CLARIFICATION: 'Listening...',
  PAUSED: 'Interview Paused.',
  ERROR: 'Microphone Interrupted',
  COMPLETED: 'Interview Completed.',
};

const VALID_TRANSITIONS: Record<AssistantState, readonly AssistantState[]> = {
  IDLE: ['INITIALISING'],
  INITIALISING: ['AI_SPEAKING', 'ERROR', 'IDLE'],
  AI_SPEAKING: ['LISTENING', 'WAITING_FOR_CLARIFICATION', 'UPDATING_FORM', 'PAUSED', 'COMPLETED', 'ERROR', 'IDLE'],
  LISTENING: ['SPEECH_DETECTED', 'AI_SPEAKING', 'TRANSCRIBING', 'UNDERSTANDING', 'PAUSED', 'ERROR', 'IDLE'],
  SPEECH_DETECTED: ['END_OF_SPEECH', 'LISTENING', 'PAUSED', 'ERROR', 'IDLE'],
  END_OF_SPEECH: ['TRANSCRIBING', 'LISTENING', 'PAUSED', 'ERROR', 'IDLE'],
  TRANSCRIBING: ['UNDERSTANDING', 'LISTENING', 'AI_SPEAKING', 'PAUSED', 'ERROR', 'IDLE'],
  UNDERSTANDING: ['UPDATING_FORM', 'AI_SPEAKING', 'WAITING_FOR_CLARIFICATION', 'COMPLETED', 'LISTENING', 'PAUSED', 'ERROR', 'IDLE'],
  UPDATING_FORM: ['AI_SPEAKING', 'COMPLETED', 'LISTENING', 'PAUSED', 'ERROR', 'IDLE'],
  WAITING_FOR_CLARIFICATION: ['SPEECH_DETECTED', 'END_OF_SPEECH', 'AI_SPEAKING', 'LISTENING', 'UNDERSTANDING', 'PAUSED', 'ERROR', 'IDLE'],
  PAUSED: ['AI_SPEAKING', 'LISTENING', 'IDLE', 'ERROR'],
  ERROR: ['INITIALISING', 'LISTENING', 'AI_SPEAKING', 'PAUSED', 'IDLE'],
  COMPLETED: ['IDLE', 'INITIALISING'],
};

export function canTransition(from: AssistantState, to: AssistantState): boolean {
  if (from === to) return true;
  return VALID_TRANSITIONS[from].includes(to);
}

export function transitionAssistantState(from: AssistantState, to: AssistantState): AssistantState {
  if (canTransition(from, to)) return to;
  if (import.meta.env.DEV) {
    console.warn(`[ACPH state machine] Ignored invalid transition ${from} -> ${to}`);
  }
  return from;
}
