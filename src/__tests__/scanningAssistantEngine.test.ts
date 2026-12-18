import { describe, expect, it } from 'vitest';
import { createBlankScanningSheet } from '../utils/recordFactory';
import {
  ACTIVATION_OPTIONS_TEXT,
  ENERGY_OPTIONS_TEXT,
  PREDEFINED_ROW_COUNT,
  computeScanningProgress,
  dedupeConsecutiveWords,
  findFirstBlankOrganIdx,
  findFirstIncompleteStep,
  getNextStep,
  getPreviousStep,
  getStepQuestion,
  parseScanningResponse,
  type ScanStep,
} from '../utils/scanningAssistantEngine';

describe('scanningAssistantEngine', () => {
  it('accepts only C/D/N for energy fields and rejects U/O with clear message', () => {
    const step: ScanStep = { kind: 'field', rowIdx: 0, fieldIdx: 0 };
    expect(parseScanningResponse('Congested.', step)).toEqual({ type: 'value', code: 'C', label: 'Congested' });
    expect(parseScanningResponse('d', step)).toEqual({ type: 'value', code: 'D', label: 'Depleted' });
    expect(parseScanningResponse('Normal', step)).toEqual({ type: 'value', code: 'N', label: 'Normal' });

    const wrong = parseScanningResponse('Underactivated', step);
    expect(wrong.type).toBe('wrong_category');
    if (wrong.type === 'wrong_category') {
      expect(wrong.message).toBe('Underactivated is an Activation Level option. For Energy Level, please choose Congested, Depleted or Normal.');
    }
    expect(parseScanningResponse('banana', step).type).toBe('unclear');
  });

  it('accepts only U/O/N for activation fields and rejects C/D with clear message', () => {
    const step: ScanStep = { kind: 'field', rowIdx: 0, fieldIdx: 2 };
    expect(parseScanningResponse('Underactivated', step)).toEqual({ type: 'value', code: 'U', label: 'Underactivated' });
    expect(parseScanningResponse('over active', step)).toEqual({ type: 'value', code: 'O', label: 'Overactivated' });
    expect(parseScanningResponse('N', step)).toEqual({ type: 'value', code: 'N', label: 'Normal' });

    const wrong = parseScanningResponse('Congested', step);
    expect(wrong.type).toBe('wrong_category');
    if (wrong.type === 'wrong_category') {
      expect(wrong.message).toBe('Congested is an Energy Level option. For Activation Level, please choose Underactivated, Overactivated or Normal.');
    }
  });

  it('explains options without treating questions as answers', () => {
    const actStep: ScanStep = { kind: 'field', rowIdx: 0, fieldIdx: 2 };
    expect(parseScanningResponse('What are the options of activation level?', actStep)).toEqual({
      type: 'explain_options',
      message: ACTIVATION_OPTIONS_TEXT,
    });
    expect(parseScanningResponse('What are the energy level options?', actStep)).toEqual({
      type: 'explain_options',
      message: ENERGY_OPTIONS_TEXT,
    });
    expect(parseScanningResponse('What are the options?', actStep)).toEqual({
      type: 'explain_options',
      message: ACTIVATION_OPTIONS_TEXT,
    });
  });

  it('handles optional Organs & Mini Chakras prompt after Perineum (row 24)', () => {
    const sheet = createBlankScanningSheet();
    expect(PREDEFINED_ROW_COUNT).toBe(25);
    const afterPerineum = getNextStep(sheet, { kind: 'field', rowIdx: 24, fieldIdx: 3 });
    expect(afterPerineum).toEqual({ kind: 'organ_prompt', organIdx: 0 });
    expect(getStepQuestion(sheet, afterPerineum)).toContain('Would you like to add an Organ or Mini Chakra for scanning?');

    expect(parseScanningResponse('No', afterPerineum)).toEqual({ type: 'organ_decision', add: false });
    expect(parseScanningResponse('Yes', afterPerineum)).toEqual({ type: 'organ_decision', add: true });

    const afterOrgan0 = getNextStep(sheet, { kind: 'field', rowIdx: 25, fieldIdx: 3 });
    expect(afterOrgan0).toEqual({ kind: 'organ_prompt', organIdx: 1 });
    expect(getStepQuestion(sheet, afterOrgan0)).toContain('another Organ or Mini Chakra');

    expect(getPreviousStep(sheet, { kind: 'organ_prompt', organIdx: 0 })).toEqual({ kind: 'field', rowIdx: 24, fieldIdx: 3 });
  });

  it('does not count skipped or blank fields as completed and finds first incomplete step', () => {
    const sheet = createBlankScanningSheet();
    sheet.rows[0].energyBefore = 'C';
    sheet.rows[0].energyAfter = '';
    sheet.rows[0].activationBefore = 'U';
    sheet.rows[0].activationAfter = 'N';
    const prog = computeScanningProgress(sheet, 0);
    expect(prog.rowFilled).toBe(3);
    expect(prog.completedRows).toBe(0);
    expect(findFirstIncompleteStep(sheet)).toEqual({ kind: 'field', rowIdx: 0, fieldIdx: 1 });
  });

  it('deduplicates repeated words from a single speech utterance without breaking normal phrases', () => {
    expect(dedupeConsecutiveWords('Normal, Normal, Normal')).toBe('Normal');
    expect(dedupeConsecutiveWords('Congested congested')).toBe('Congested');
    expect(dedupeConsecutiveWords('under active, under active')).toBe('under active');
    expect(dedupeConsecutiveWords('What are the energy level options?')).toBe('What are the energy level options?');
    expect(parseScanningResponse('Normal, Normal, Normal', { kind: 'field', rowIdx: 0, fieldIdx: 0 }))
      .toEqual({ type: 'value', code: 'N', label: 'Normal' });
  });

  it('recognises Add Organ / Add Mini Chakra commands, formats names, and enforces 2-row cap', () => {
    const sheet = createBlankScanningSheet();
    const fieldStep: ScanStep = { kind: 'field', rowIdx: 0, fieldIdx: 0 };
    const promptStep: ScanStep = { kind: 'organ_prompt', organIdx: 0 };

    for (const phrase of ['Add Organ', 'Add an Organ', 'Add Mini Chakra', 'Add another Organ', 'Yes, add one']) {
      expect(parseScanningResponse(phrase, fieldStep)).toEqual({ type: 'add_organ' });
      expect(parseScanningResponse(phrase, promptStep)).toEqual({ type: 'add_organ' });
    }
    expect(parseScanningResponse('Finish', promptStep)).toEqual({ type: 'organ_decision', add: false });
    expect(parseScanningResponse('Skip', promptStep)).toEqual({ type: 'skip' });
    expect(parseScanningResponse('Stop', fieldStep)).toEqual({ type: 'stop_mic' });
    expect(parseScanningResponse('Resume', fieldStep)).toEqual({ type: 'resume' });

    const nameStep: ScanStep = { kind: 'organ_name', organIdx: 0 };
    expect(getStepQuestion(sheet, nameStep)).toBe('What is the name of the Organ or Mini Chakra?');
    expect(parseScanningResponse('liver.', nameStep)).toEqual({ type: 'organ_name', name: 'Liver' });
    expect(parseScanningResponse('the name is Spleen Mini Chakra', nameStep)).toEqual({ type: 'organ_name', name: 'Spleen Mini Chakra' });
    // "Normal" as an organ name is treated as a name, not a scanning dropdown value
    expect(parseScanningResponse('Normal', nameStep)).toEqual({ type: 'organ_name', name: 'Normal' });

    expect(findFirstBlankOrganIdx(sheet)).toBe(0);
    sheet.rows[PREDEFINED_ROW_COUNT].name = 'Liver';
    expect(findFirstBlankOrganIdx(sheet)).toBe(1);
    sheet.rows[PREDEFINED_ROW_COUNT + 1].name = 'Kidney';
    expect(findFirstBlankOrganIdx(sheet)).toBeNull();
  });
});
