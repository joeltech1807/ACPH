import { describe, expect, it } from 'vitest';
import {
  FIXED_FEEDBACK_ROWS,
  createBlankFeedbackSheet,
  createBlankHealingRecord,
  createBlankScanningSheet,
  getProgressTone,
  getRecordProgress,
} from '../utils/recordFactory';

describe('getRecordProgress – numerical section completion', () => {
  it('returns 0% across all sections on a blank record', () => {
    const rec = createBlankHealingRecord();
    const prog = getRecordProgress(rec);
    expect(prog.percent).toBe(0);
    for (const id of [1, 2, 3, 4, 5, 6] as const) {
      expect(prog.sections[id].percent).toBe(0);
    }
    expect(getProgressTone(0)).toBe('low');
    expect(getProgressTone(29)).toBe('low');
    expect(getProgressTone(30)).toBe('in_progress');
    expect(getProgressTone(70)).toBe('nearly');
    expect(getProgressTone(100)).toBe('complete');
  });

  it('counts Page 2 scanning accurately, skips unused optional organ rows, and ignores invalid codes', () => {
    const rec = createBlankHealingRecord();
    const sheet = rec.scanningSheets[0];
    sheet.healingNumber = '1';
    for (const row of sheet.rows) {
      if (row.category !== 'organ_mini') {
        row.energyBefore = 'C';
        row.energyAfter = 'N';
        row.activationBefore = 'U';
        row.activationAfter = 'N';
      }
    }
    // Both optional organ rows untouched -> 100% (101/101)
    let prog = getRecordProgress(rec);
    expect(prog.sections[2].percent).toBe(100);
    expect(prog.sections[2].totalFields).toBe(101);

    // Invalid legacy code on energy field does not count
    sheet.rows[0].energyBefore = 'U';
    prog = getRecordProgress(rec);
    expect(prog.sections[2].completedFields).toBe(100);
    expect(prog.sections[2].percent).toBe(99);
    sheet.rows[0].energyBefore = 'C';

    // Starting an optional organ row adds 5 applicable fields (name + 4 codes)
    const organ0 = sheet.rows.find((r) => r.category === 'organ_mini')!;
    organ0.name = 'Liver';
    prog = getRecordProgress(rec);
    expect(prog.sections[2].totalFields).toBe(106);
    expect(prog.sections[2].completedFields).toBe(102);

    // Adding a second blank scanning sheet shows independent sheet percentages
    const sheet2 = createBlankScanningSheet();
    rec.scanningSheets.push(sheet2);
    prog = getRecordProgress(rec);
    expect(prog.sections[2].sheets?.[0].percent).toBe(96);
    expect(prog.sections[2].sheets?.[1].percent).toBe(0);
  });

  it('does not penalise unused rows in Feedback tables and tracks continuation sheets independently', () => {
    const rec = createBlankHealingRecord();
    rec.patientSection.symptom1 = 'Fever';
    rec.patientSection.symptom2 = 'Fatigue';
    // Row 1 half-filled (healingNo + healingDate out of 4 applicable fields)
    rec.primaryFeedback.entries[0].healingNo = '1';
    rec.primaryFeedback.entries[0].healingDate = '2026-12-18';
    let prog = getRecordProgress(rec);
    expect(prog.sections[3].completedFields).toBe(2);
    expect(prog.sections[3].totalFields).toBe(4);
    expect(prog.sections[3].percent).toBe(50);

    // Complete Row 1 ratings -> 100% (11 empty rows don't penalise)
    rec.primaryFeedback.entries[0].scales = ['8', '4', '', ''];
    prog = getRecordProgress(rec);
    expect(prog.sections[3].percent).toBe(100);

    // Independent continuation sheets
    rec.continuationSheets[0].entries[0].healingNo = '2';
    rec.continuationSheets[0].entries[0].healingDate = '2026-12-19';
    rec.continuationSheets.push(createBlankFeedbackSheet(FIXED_FEEDBACK_ROWS, '3'));
    prog = getRecordProgress(rec);
    expect(prog.sections[4].sheets?.[0].percent).toBe(50);
    expect(prog.sections[4].sheets?.[1].percent).toBe(0);

    // Clearing a field decreases percentage
    rec.primaryFeedback.entries[0].scales[0] = '';
    prog = getRecordProgress(rec);
    expect(prog.sections[3].percent).toBe(75);
  });

  it('counts uploaded patient signature (Page 1) and uploaded global healer signature (Page 6)', () => {
    const rec = createBlankHealingRecord();
    const base = getRecordProgress(rec);
    expect(base.sections[6].percent).toBe(0);

    const withHealerSig = getRecordProgress(rec, { healerSignatureImage: 'data:image/png;base64,AAA' });
    expect(withHealerSig.sections[6].completedFields).toBe(1);
    expect(withHealerSig.sections[6].totalFields).toBe(6);
    expect(withHealerSig.sections[6].percent).toBe(17);

    rec.patientSection.signatureOfPatientImage = 'data:image/png;base64,BBB';
    const withPatientSig = getRecordProgress(rec, { role: 'patient' });
    expect(withPatientSig.sections[1].completedFields).toBe(1);
  });

  it('scopes progress by role and weights overall percent by actual field counts', () => {
    const rec = createBlankHealingRecord();
    // Fill only healer-only sections (Page 6 = 100%)
    rec.additionalComments = {
      healersAdditionalComments: 'Done',
      totalNoOfHealings: '3',
      isHealingStillContinued: 'NO',
      lastHealingDate: '2026-12-18',
      lastFeedbackDate: '2026-12-18',
      signatureOfHealer: 'Dr. A',
    };
    const healerProg = getRecordProgress(rec, { role: 'healer' });
    expect(healerProg.sections[6].percent).toBe(100);
    // Weighted by actual fields (6 / 169 = 4%), NOT unweighted average (100/6 = 17%)
    expect(healerProg.percent).toBe(Math.round((healerProg.completedFields / healerProg.totalFields) * 100));
    expect(healerProg.percent).toBeLessThan(10);

    // Patient ignores healer-only sections (Page 2, 5, 6 = 0/0)
    const patientProg = getRecordProgress(rec, { role: 'patient' });
    expect(patientProg.sections[2].totalFields).toBe(0);
    expect(patientProg.sections[5].totalFields).toBe(0);
    expect(patientProg.sections[6].totalFields).toBe(0);
    expect(patientProg.percent).toBe(0);
  });
});
