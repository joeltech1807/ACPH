import { describe, expect, it } from 'vitest';
import { createBlankFeedbackSheet, FIXED_FEEDBACK_ROWS } from '../utils/recordFactory';
import {
  formatIsoToDmy,
  getFeedbackStepQuestion,
  getNextFeedbackStep,
  parseFeedbackResponse,
  parseHealingNumber,
  parseRatingResponse,
  parseSpokenOrTypedDate,
  sanitizeFeedbackTranscript,
  type FeedbackStep,
} from '../utils/feedbackAssistantEngine';

const SYMPTOMS: readonly [string, string, string, string] = ['Fever', 'Headache', 'Body Pain', 'Fatigue'];
const PARTIAL_SYMPTOMS: readonly [string, string, string, string] = ['Fever', '', 'Body Pain', ''];

describe('feedbackAssistantEngine – date parsing', () => {
  const cases = [
    '12 12 2026',
    '12122026',
    '12/12/2026',
    '12-12-2026',
    '12.12.2026',
    '2026-12-12',
    '12th December 2026',
    '12th of December 2026',
    'December 12, 2026',
    '12 Dec 2026',
    '12th December two thousand and twenty-six',
    '12 December twenty twenty six',
    'twelve twelve two thousand and twenty-six',
    'The healing date is 12th December 2026',
  ];

  for (const input of cases) {
    it(`parses "${input}" as 12-12-2026 (2026-12-12)`, () => {
      const res = parseSpokenOrTypedDate(input);
      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.iso).toBe('2026-12-12');
        expect(res.dmy).toBe('12-12-2026');
        expect(res.spoken).toBe('12 December 2026');
        expect(res.ambiguous).toBe(false);
      }
    });
  }

  it('flags ambiguous numeric dates without silently hiding alternatives', () => {
    const res = parseSpokenOrTypedDate('05/06/2026');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.ambiguous).toBe(true);
      expect(res.dmy).toBe('05-06-2026');
      expect(res.altDmy).toBe('06-05-2026');
    }
  });

  it('rejects impossible calendar dates', () => {
    for (const bad of ['32-13-2026', '31-02-2026', '29-02-2025', '00-01-2026', 'hello world']) {
      const res = parseSpokenOrTypedDate(bad);
      expect(res.ok).toBe(false);
    }
  });

  it('accepts valid leap-day dates', () => {
    const res = parseSpokenOrTypedDate('29-02-2024');
    expect(res.ok).toBe(true);
    if (res.ok) {
      expect(res.iso).toBe('2024-02-29');
      expect(formatIsoToDmy(res.iso)).toBe('29-02-2024');
    }
  });

  it('preserves repeated numbers in dates while collapsing duplicate utterances', () => {
    const dateStep: FeedbackStep = { kind: 'field', rowIdx: 0, fieldIdx: 1 };
    expect(sanitizeFeedbackTranscript('12 12 2026', dateStep)).toBe('12 12 2026');
    expect(sanitizeFeedbackTranscript('12 12 2026, 12 12 2026', dateStep)).toBe('12 12 2026');
    expect(sanitizeFeedbackTranscript('twelve twelve two thousand twenty six', dateStep)).toBe('twelve twelve two thousand twenty six');

    const ratingStep: FeedbackStep = { kind: 'field', rowIdx: 0, fieldIdx: 2 };
    expect(sanitizeFeedbackTranscript('ten, ten, ten', ratingStep)).toBe('ten');
    expect(sanitizeFeedbackTranscript('6, 6, 6', ratingStep)).toBe('6');
  });
});

describe('feedbackAssistantEngine – ratings & healing number', () => {
  it('accepts integers 0–10 and spoken forms', () => {
    const valid: Array<[string, string]> = [
      ['0', '0'],
      ['10', '10'],
      ['Zero.', '0'],
      ['Five.', '5'],
      ['Ten.', '10'],
      ['A rating of eight.', '8'],
      ['7 out of 10', '7'],
    ];
    for (const [input, expected] of valid) {
      const res = parseRatingResponse(input);
      expect(res.ok).toBe(true);
      if (res.ok) expect(res.value).toBe(expected);
    }
  });

  it('rejects out-of-range, negative, and decimal ratings', () => {
    for (const bad of ['-1', '11', '5.5', 'five point five', 'eleven', 'minus two', 'maybe']) {
      const res = parseRatingResponse(bad);
      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.message).toBe('The rating must be between 0 and 10. Please provide a valid rating.');
      }
    }
  });

  it('parses spoken and numeric healing numbers (including >10 and phrases) and rejects invalid/ambiguous inputs', () => {
    const cases: Array<[string, string]> = [
      ['One', '1'],
      ['Two', '2'],
      ['Three', '3'],
      ['Five', '5'],
      ['Ten', '10'],
      ['Twelve', '12'],
      ['Twenty five', '25'],
      ['Twenty-five', '25'],
      ['One hundred', '100'],
      ['A hundred', '100'],
      ['One hundred and five', '105'],
      ['3', '3'],
      ['12', '12'],
      ['25', '25'],
      ['100', '100'],
      ['3.', '3'],
      ['Number three', '3'],
      ['Healing number three', '3'],
      ['The healing number is 3', '3'],
      ["It's 3", '3'],
      ["It's number three", '3'],
      ['Healing 3', '3'],
      ['Session number twelve', '12'],
      ['For row 2, three', '3'],
      ['3rd healing', '3'],
      ['#3', '3'],
      ['first', '1'],
      ['H3', 'H3'],
      ['tree', '3'],
      ['free', '3'],
      ['to', '2'],
      ['for', '4'],
    ];
    for (const [input, expected] of cases) {
      expect(parseHealingNumber(input), `input: "${input}"`).toEqual({ ok: true, value: expected });
    }
    // Rejects zero, negative, decimal, ambiguous, and non-numeric
    for (const bad of ['0', 'zero', '-2', 'minus three', '3.5', 'three point five', '2 or 3', '2 and 3', 'maybe']) {
      const res = parseHealingNumber(bad);
      expect(res.ok, `should reject "${bad}"`).toBe(false);
    }
    // Unclear error includes the heard transcript
    const unclear = parseHealingNumber('maybe');
    if (!unclear.ok) expect(unclear.message).toContain('maybe');
  });
});

describe('feedbackAssistantEngine – workflow & commands', () => {
  it('uses dynamic Page 1 symptom names and requires skip when empty', () => {
    const sheet = createBlankFeedbackSheet(FIXED_FEEDBACK_ROWS, '1');
    const q1 = getFeedbackStepQuestion(sheet, { kind: 'field', rowIdx: 0, fieldIdx: 2 }, SYMPTOMS);
    expect(q1).toContain('Fever');

    const emptyStep: FeedbackStep = { kind: 'field', rowIdx: 0, fieldIdx: 3 };
    const qEmpty = getFeedbackStepQuestion(sheet, emptyStep, PARTIAL_SYMPTOMS);
    expect(qEmpty).toContain('Page 1');
    expect(parseFeedbackResponse('5', emptyStep, PARTIAL_SYMPTOMS).type).toBe('invalid');
    expect(parseFeedbackResponse('skip', emptyStep, PARTIAL_SYMPTOMS).type).toBe('skip');
  });

  it('recognises all voice commands and treats "correct" as yes during date confirmation', () => {
    const ratingStep: FeedbackStep = { kind: 'field', rowIdx: 0, fieldIdx: 2 };
    expect(parseFeedbackResponse('stop', ratingStep, SYMPTOMS).type).toBe('stop');
    expect(parseFeedbackResponse('pause', ratingStep, SYMPTOMS).type).toBe('pause');
    expect(parseFeedbackResponse('resume', ratingStep, SYMPTOMS).type).toBe('resume');
    expect(parseFeedbackResponse('repeat', ratingStep, SYMPTOMS).type).toBe('repeat');
    expect(parseFeedbackResponse('skip', ratingStep, SYMPTOMS).type).toBe('skip');
    expect(parseFeedbackResponse('previous', ratingStep, SYMPTOMS).type).toBe('previous');
    expect(parseFeedbackResponse('correct', ratingStep, SYMPTOMS).type).toBe('correct');
    expect(parseFeedbackResponse('finish', ratingStep, SYMPTOMS).type).toBe('finish');

    const confirmStep: FeedbackStep = {
      kind: 'confirm_date',
      rowIdx: 0,
      iso: '2026-12-12',
      dmy: '12-12-2026',
      spoken: '12 December 2026',
      ambiguous: false,
    };
    expect(parseFeedbackResponse('correct', confirmStep, SYMPTOMS).type).toBe('confirm_yes');
    expect(parseFeedbackResponse('yes', confirmStep, SYMPTOMS).type).toBe('confirm_yes');
    expect(parseFeedbackResponse('no', confirmStep, SYMPTOMS).type).toBe('confirm_no');
  });

  it('stops at row 12 (index 11) and never creates a 13th row', () => {
    const sheet = createBlankFeedbackSheet(FIXED_FEEDBACK_ROWS, '1');
    expect(sheet.entries).toHaveLength(12);
    const afterRow1 = getNextFeedbackStep(sheet, { kind: 'field', rowIdx: 0, fieldIdx: 5 }, '1');
    expect(afterRow1).toEqual({ kind: 'continue_row', completedRowIdx: 0, healingNo: '1' });

    const afterRow12 = getNextFeedbackStep(sheet, { kind: 'field', rowIdx: 11, fieldIdx: 5 }, '12');
    expect(afterRow12).toEqual({ kind: 'done' });
  });
});
