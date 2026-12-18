import {
  isValidActivationCode,
  isValidEnergyCode,
  MAJOR_CHAKRAS,
  MINOR_CHAKRAS,
  type ScanningCode,
  type ScanningRow,
  type ScanningSheet,
} from '../types/healingRecord';

export type ScanFieldKey = 'energyBefore' | 'energyAfter' | 'activationBefore' | 'activationAfter';

export const SCAN_FIELDS: readonly ScanFieldKey[] = [
  'energyBefore',
  'energyAfter',
  'activationBefore',
  'activationAfter',
];

export const SCAN_FIELD_LABELS: Record<ScanFieldKey, string> = {
  energyBefore: 'Energy Level Before Healing',
  energyAfter: 'Energy Level After Healing',
  activationBefore: 'Activation Level Before Healing',
  activationAfter: 'Activation Level After Healing',
};

export const PREDEFINED_ROW_COUNT = MAJOR_CHAKRAS.length + MINOR_CHAKRAS.length; // 14 + 11 = 25

export type ScanStep =
  | { kind: 'field'; rowIdx: number; fieldIdx: number }
  | { kind: 'organ_prompt'; organIdx: 0 | 1 }
  | { kind: 'organ_name'; organIdx: 0 | 1 }
  | { kind: 'done' };

export type ParsedResponse =
  | { type: 'value'; code: Exclude<ScanningCode, ''>; label: string }
  | { type: 'add_organ' }
  | { type: 'organ_decision'; add: boolean }
  | { type: 'organ_name'; name: string }
  | { type: 'explain_options'; message: string }
  | { type: 'wrong_category'; message: string }
  | { type: 'unclear'; message: string }
  | { type: 'skip' }
  | { type: 'repeat' }
  | { type: 'previous' }
  | { type: 'pause' }
  | { type: 'resume' }
  | { type: 'stop_mic' }
  | { type: 'stop' };

export const ENERGY_OPTIONS_TEXT = 'The available options are Congested, Depleted and Normal.';
export const ACTIVATION_OPTIONS_TEXT = 'The available options are Underactivated, Overactivated and Normal.';

export function isEnergyField(field: ScanFieldKey): boolean {
  return field === 'energyBefore' || field === 'energyAfter';
}

export function getRowDisplayName(row: ScanningRow | undefined, rowIdx: number): string {
  if (!row) return `Row ${rowIdx + 1}`;
  if (row.category === 'organ_mini') {
    const trimmed = row.name.trim();
    if (trimmed) return trimmed;
    const organNum = rowIdx - PREDEFINED_ROW_COUNT + 1;
    return `Organ / Mini Chakra ${organNum}`;
  }
  return `${row.name} Chakra`;
}

export function isRowComplete(row: ScanningRow | undefined): boolean {
  if (!row) return false;
  if (row.category === 'organ_mini' && !row.name.trim()) return false;
  return Boolean(row.energyBefore && row.energyAfter && row.activationBefore && row.activationAfter);
}

export function countRowFilledFields(row: ScanningRow | undefined): number {
  if (!row) return 0;
  let count = 0;
  if (row.energyBefore) count++;
  if (row.energyAfter) count++;
  if (row.activationBefore) count++;
  if (row.activationAfter) count++;
  return count;
}

export function computeScanningProgress(sheet: ScanningSheet, activeRowIdx: number | null) {
  const totalRows = sheet.rows.length;
  let completedRows = 0;
  for (const r of sheet.rows) {
    if (isRowComplete(r)) completedRows++;
  }
  const activeRow = activeRowIdx !== null ? sheet.rows[activeRowIdx] : undefined;
  return {
    completedRows,
    totalRows,
    rowFilled: countRowFilledFields(activeRow),
    rowTotal: 4,
    activeRowLabel: activeRowIdx !== null ? getRowDisplayName(activeRow, activeRowIdx) : null,
  };
}

export function getStepRowIdx(step: ScanStep): number | null {
  if (step.kind === 'field') return step.rowIdx;
  if (step.kind === 'organ_name') return PREDEFINED_ROW_COUNT + step.organIdx;
  return null;
}

export function getStepFieldKey(step: ScanStep): ScanFieldKey | null {
  if (step.kind !== 'field') return null;
  return SCAN_FIELDS[step.fieldIdx] ?? null;
}

/** Returns the index (0 or 1) of the first unoccupied Organ / Mini Chakra row, or null if both are used. */
export function findFirstBlankOrganIdx(sheet: ScanningSheet): 0 | 1 | null {
  for (const organIdx of [0, 1] as const) {
    const row = sheet.rows[PREDEFINED_ROW_COUNT + organIdx];
    if (row && !row.name.trim()) return organIdx;
  }
  return null;
}

export function getStepQuestion(sheet: ScanningSheet, step: ScanStep, { isFirstStart = false, transitionFrom, isOrganTransition = false }: { isFirstStart?: boolean; transitionFrom?: string; isOrganTransition?: boolean } = {}): string {
  const completionPrefix = transitionFrom
    ? (isOrganTransition ? `${transitionFrom} scanning completed successfully. ` : `${transitionFrom} completed. `)
    : '';
  if (step.kind === 'done') {
    const prog = computeScanningProgress(sheet, null);
    return `${completionPrefix}Scanning sheet completed. ${prog.completedRows} of ${prog.totalRows} rows are fully completed. You can close the assistant or manually edit any dropdown.`;
  }
  if (step.kind === 'organ_prompt') {
    return step.organIdx === 0
      ? `${completionPrefix}Would you like to add an Organ or Mini Chakra for scanning?`
      : `${completionPrefix}Would you like to add another Organ or Mini Chakra?`;
  }
  if (step.kind === 'organ_name') {
    return 'What is the name of the Organ or Mini Chakra?';
  }
  const row = sheet.rows[step.rowIdx];
  const name = getRowDisplayName(row, step.rowIdx);
  const field = SCAN_FIELDS[step.fieldIdx];
  if (field === 'energyBefore') {
    if (isFirstStart && step.rowIdx === 0) {
      return `Let's start with the ${name}. What is its Energy Level Before Healing? The options are Congested, Depleted or Normal.`;
    }
    if (row?.category === 'organ_mini') {
      return `What is the Energy Level Before Healing for ${name}? Congested, Depleted or Normal?`;
    }
    if (transitionFrom) {
      return `${completionPrefix}Let's move to the ${name}. What is its Energy Level Before Healing? The options are Congested, Depleted or Normal.`;
    }
    return `What is the ${name}'s Energy Level Before Healing? The options are Congested, Depleted or Normal.`;
  }
  if (field === 'energyAfter') {
    return 'What is the Energy Level After Healing?';
  }
  if (field === 'activationBefore') {
    return 'What is the Activation Level Before Healing? Underactivated, Overactivated or Normal?';
  }
  return 'What is the Activation Level After Healing?';
}

export function getNextStep(sheet: ScanningSheet, current: ScanStep): ScanStep {
  if (current.kind === 'done') return current;
  if (current.kind === 'organ_name') {
    return { kind: 'field', rowIdx: PREDEFINED_ROW_COUNT + current.organIdx, fieldIdx: 0 };
  }
  if (current.kind === 'organ_prompt') {
    return { kind: 'done' };
  }
  // kind === 'field'
  if (current.fieldIdx < SCAN_FIELDS.length - 1) {
    return { kind: 'field', rowIdx: current.rowIdx, fieldIdx: current.fieldIdx + 1 };
  }
  // End of row
  const nextRowIdx = current.rowIdx + 1;
  if (current.rowIdx < PREDEFINED_ROW_COUNT - 1) {
    return { kind: 'field', rowIdx: nextRowIdx, fieldIdx: 0 };
  }
  if (current.rowIdx === PREDEFINED_ROW_COUNT - 1) {
    // Finished Perineum -> check if organ 0 exists in sheet
    const organ0 = sheet.rows[PREDEFINED_ROW_COUNT];
    if (organ0?.name.trim()) {
      return { kind: 'field', rowIdx: PREDEFINED_ROW_COUNT, fieldIdx: 0 };
    }
    return { kind: 'organ_prompt', organIdx: 0 };
  }
  if (current.rowIdx === PREDEFINED_ROW_COUNT) {
    const organ1 = sheet.rows[PREDEFINED_ROW_COUNT + 1];
    if (organ1?.name.trim()) {
      return { kind: 'field', rowIdx: PREDEFINED_ROW_COUNT + 1, fieldIdx: 0 };
    }
    return { kind: 'organ_prompt', organIdx: 1 };
  }
  return { kind: 'done' };
}

export function getPreviousStep(sheet: ScanningSheet, current: ScanStep): ScanStep {
  if (current.kind === 'done') {
    const organ1 = sheet.rows[PREDEFINED_ROW_COUNT + 1];
    if (organ1?.name.trim()) return { kind: 'field', rowIdx: PREDEFINED_ROW_COUNT + 1, fieldIdx: 3 };
    const organ0 = sheet.rows[PREDEFINED_ROW_COUNT];
    if (organ0?.name.trim()) return { kind: 'organ_prompt', organIdx: 1 };
    return { kind: 'organ_prompt', organIdx: 0 };
  }
  if (current.kind === 'organ_prompt') {
    if (current.organIdx === 0) return { kind: 'field', rowIdx: PREDEFINED_ROW_COUNT - 1, fieldIdx: 3 };
    return { kind: 'field', rowIdx: PREDEFINED_ROW_COUNT, fieldIdx: 3 };
  }
  if (current.kind === 'organ_name') {
    return { kind: 'organ_prompt', organIdx: current.organIdx };
  }
  // kind === 'field'
  if (current.fieldIdx > 0) {
    return { kind: 'field', rowIdx: current.rowIdx, fieldIdx: current.fieldIdx - 1 };
  }
  if (current.rowIdx === PREDEFINED_ROW_COUNT) {
    return { kind: 'organ_name', organIdx: 0 };
  }
  if (current.rowIdx === PREDEFINED_ROW_COUNT + 1) {
    return { kind: 'organ_name', organIdx: 1 };
  }
  if (current.rowIdx === 0) return current;
  return { kind: 'field', rowIdx: current.rowIdx - 1, fieldIdx: 3 };
}

export function findFirstIncompleteStep(sheet: ScanningSheet): ScanStep {
  for (let r = 0; r < Math.min(PREDEFINED_ROW_COUNT, sheet.rows.length); r++) {
    const row = sheet.rows[r];
    for (let f = 0; f < SCAN_FIELDS.length; f++) {
      const key = SCAN_FIELDS[f];
      const val = row[key];
      const valid = isEnergyField(key) ? isValidEnergyCode(val) : isValidActivationCode(val);
      if (!val || !valid) {
        return { kind: 'field', rowIdx: r, fieldIdx: f };
      }
    }
  }
  // Check optional organs if already named
  for (const organIdx of [0, 1] as const) {
    const rowIdx = PREDEFINED_ROW_COUNT + organIdx;
    const row = sheet.rows[rowIdx];
    if (!row) continue;
    if (row.name.trim()) {
      for (let f = 0; f < SCAN_FIELDS.length; f++) {
        if (!row[SCAN_FIELDS[f]]) return { kind: 'field', rowIdx, fieldIdx: f };
      }
    } else {
      return { kind: 'organ_prompt', organIdx };
    }
  }
  return { kind: 'done' };
}

/** Collapses consecutive identical 1- or 2-word repetitions produced by buggy speech-recognition engines (e.g. "Normal, Normal, Normal" -> "Normal"). */
export function dedupeConsecutiveWords(raw: string): string {
  const cleaned = raw.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  const tokens = cleaned.split(' ');
  const normToken = (t: string) => t.toLowerCase().replace(/^[^a-z0-9]+|[^a-z0-9]+$/g, '');

  // Pass 1: collapse consecutive identical 2-word phrases (e.g. "under active, under active")
  const pass1: string[] = [];
  for (let i = 0; i < tokens.length; i++) {
    if (
      pass1.length >= 2 &&
      i + 1 < tokens.length &&
      normToken(pass1[pass1.length - 2]) === normToken(tokens[i]) &&
      normToken(pass1[pass1.length - 1]) === normToken(tokens[i + 1]) &&
      normToken(tokens[i]).length > 0
    ) {
      i += 1;
      continue;
    }
    pass1.push(tokens[i]);
  }

  // Pass 2: collapse consecutive identical single words (e.g. "Normal, Normal, Normal")
  const pass2: string[] = [];
  for (const tok of pass1) {
    const nt = normToken(tok);
    if (pass2.length > 0 && nt.length > 0 && normToken(pass2[pass2.length - 1]) === nt) {
      continue;
    }
    pass2.push(tok);
  }
  return pass2.join(' ').replace(/[,;:\s]+$/, '').trim();
}

function cleanText(raw: string): string {
  return dedupeConsecutiveWords(raw)
    .toLowerCase()
    .replace(/[.,!?;:'"()[\]]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const ENERGY_PATTERNS: Array<{ code: 'C' | 'D' | 'N'; label: string; regex: RegExp }> = [
  { code: 'C', label: 'Congested', regex: /\b(?:c|congested|congestion|congest)\b/ },
  { code: 'D', label: 'Depleted', regex: /\b(?:d|depleted|depletion|deplete)\b/ },
  { code: 'N', label: 'Normal', regex: /\b(?:n|normal|balanced|ok|okay)\b/ },
];

const ACTIVATION_PATTERNS: Array<{ code: 'U' | 'O' | 'N'; label: string; regex: RegExp }> = [
  { code: 'U', label: 'Underactivated', regex: /\b(?:u|underactivated|under\s*active|underactive|under\s*activated|under)\b/ },
  { code: 'O', label: 'Overactivated', regex: /\b(?:o|overactivated|over\s*active|overactive|over\s*activated|over)\b/ },
  { code: 'N', label: 'Normal', regex: /\b(?:n|normal|balanced|ok|okay)\b/ },
];

export function parseScanningResponse(rawInput: string, step: ScanStep): ParsedResponse {
  const trimmed = dedupeConsecutiveWords(rawInput);
  const norm = cleanText(trimmed);

  // 1. Options / help questions (check BEFORE value matching so "what are the activation options?" is never treated as an answer)
  const asksOptions =
    /\b(?:option|options|choices|values|list|what can i say|help)\b/.test(norm) ||
    /^(?:what are|tell me|show me|give me|which)\b/.test(norm);
  if (asksOptions) {
    if (/\benergy\b/.test(norm)) return { type: 'explain_options', message: ENERGY_OPTIONS_TEXT };
    if (/\bactivation\b/.test(norm)) return { type: 'explain_options', message: ACTIVATION_OPTIONS_TEXT };
    if (step.kind === 'field') {
      const field = SCAN_FIELDS[step.fieldIdx];
      return { type: 'explain_options', message: isEnergyField(field) ? ENERGY_OPTIONS_TEXT : ACTIVATION_OPTIONS_TEXT };
    }
    if (step.kind === 'organ_prompt') {
      return { type: 'explain_options', message: 'You can say Yes to add an Organ or Mini Chakra, or No to skip.' };
    }
    if (step.kind === 'organ_name') {
      return { type: 'explain_options', message: 'Type or say the name of the Organ or Mini Chakra (or say Skip).' };
    }
  }

  // 2. Global control commands
  if (/^(?:skip|pass|leave blank|blank|next)$/.test(norm)) return { type: 'skip' };
  if (/^(?:repeat|repeat question|say again|again|pardon)$/.test(norm)) return { type: 'repeat' };
  if (/^(?:back|previous|previous question|go back)$/.test(norm)) return { type: 'previous' };
  if (/^(?:pause|wait|hold on)$/.test(norm)) return { type: 'pause' };
  if (/^(?:resume|continue)$/.test(norm)) return { type: 'resume' };
  if (/^(?:stop|stop recording|stop microphone|stop mic|stop listening)$/.test(norm)) return { type: 'stop_mic' };
  if (/^(?:stop scanning|exit|close|quit)$/.test(norm)) return { type: 'stop' };

  // 2b. Global "Add Organ" / "Add Mini Chakra" command (must NOT be treated as a scanning value)
  if (
    step.kind !== 'organ_name' &&
    /^(?:yes\s+)?(?:please\s+)?add(?:\s+(?:an|a|one|another|new))?\s*(?:organ|organs|mini\s*chakra|mini\s*chakras|organ\s+or\s+mini\s*chakra|one)$/.test(norm)
  ) {
    return { type: 'add_organ' };
  }

  // 3. Organ prompt (Yes / No)
  if (step.kind === 'organ_prompt') {
    if (/^(?:yes|yeah|yep|yup|sure|add|add organ|yes add.*)$/.test(norm)) {
      return { type: 'organ_decision', add: true };
    }
    if (/^(?:no|nope|nah|none|done|finish|no skip.*|no thanks.*|no thank you.*)$/.test(norm)) {
      return { type: 'organ_decision', add: false };
    }
    return { type: 'unclear', message: 'Please say "Add Organ", "Add Mini Chakra", or "Yes" to add a row, or "No" to skip.' };
  }

  // 4. Organ name (never treated as a scanning dropdown value)
  if (step.kind === 'organ_name') {
    const cleanedName = trimmed
      .replace(/^(?:the\s+)?(?:name\s+is|organ\s+is|mini\s*chakra\s+is|it\s+is|it's)\s+/i, '')
      .replace(/[.!?;:]+$/, '')
      .trim();
    if (!cleanedName) {
      return { type: 'unclear', message: 'Please say or type the name of the Organ or Mini Chakra, or click Skip.' };
    }
    // Capitalise first character when speech recognition emits all-lowercase (e.g. "liver" -> "Liver")
    const formattedName =
      cleanedName === cleanedName.toLowerCase()
        ? cleanedName.replace(/\b[a-z]/g, (ch) => ch.toUpperCase())
        : cleanedName;
    return { type: 'organ_name', name: formattedName.slice(0, 80) };
  }

  if (step.kind === 'done') {
    return { type: 'unclear', message: 'This scanning sheet is already finished.' };
  }

  // 5. Scanning field (Energy vs Activation)
  const field = SCAN_FIELDS[step.fieldIdx];
  const energy = isEnergyField(field);
  const validPatterns = energy ? ENERGY_PATTERNS : ACTIVATION_PATTERNS;
  const wrongPatterns = energy
    ? ACTIVATION_PATTERNS.filter((p) => p.code !== 'N')
    : ENERGY_PATTERNS.filter((p) => p.code !== 'N');

  const validMatches = validPatterns.filter((p) => p.regex.test(norm));
  if (validMatches.length === 1 && !wrongPatterns.some((p) => p.regex.test(norm))) {
    return { type: 'value', code: validMatches[0].code, label: validMatches[0].label };
  }

  const wrongMatches = wrongPatterns.filter((p) => p.regex.test(norm));
  if (wrongMatches.length === 1) {
    const word = wrongMatches[0].label;
    return {
      type: 'wrong_category',
      message: energy
        ? `${word} is an Activation Level option. For Energy Level, please choose Congested, Depleted or Normal.`
        : `${word} is an Energy Level option. For Activation Level, please choose Underactivated, Overactivated or Normal.`,
    };
  }

  return {
    type: 'unclear',
    message: energy
      ? "Sorry, I couldn't identify that value. Please say Congested, Depleted or Normal."
      : "Sorry, I couldn't identify that value. Please say Underactivated, Overactivated or Normal.",
  };
}
