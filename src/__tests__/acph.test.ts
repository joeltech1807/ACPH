import { describe, expect, it, vi } from 'vitest';
import { readFile } from 'node:fs/promises';
import { PDFDocument } from 'pdf-lib';
import { createCanvas } from '@napi-rs/canvas';
import {
  MAJOR_CHAKRAS,
  MINOR_CHAKRAS,
  ACTIVATION_OPTIONS,
  ENERGY_OPTIONS,
  SCANNING_OPTIONS,
} from '../types/healingRecord';
import {
  FIXED_FEEDBACK_ROWS,
  FIXED_PROTOCOL_ROWS,
  createBlankFeedbackEntry,
  createBlankFeedbackSheet,
  createBlankHealingRecord,
  createBlankScanningSheet,
  extractAllHealingNumbers,
  matchesSearchQuery,
  normalizeHealingRecord,
} from '../utils/recordFactory';
// Tests use mock-friendly wrappers that call the real overlay functions
// but skip the fetch (the template fetch will fail in Node test env — that's expected)
// We test only that the functions are callable and return expected shapes.
import { exportToPdf } from '../export/exportPdf';

describe('ACPH Healing Record Schema & Defaults', () => {
  it('initializes a blank record without prefilled patient data or auto-checked boxes', () => {
    const rec = createBlankHealingRecord();
    expect(rec.status).toBe('draft');
    expect(rec.patientSection.patientName).toBe('');
    expect(rec.patientSection.gender).toBe('');
    expect(rec.patientSection.maritalStatus).toBe('');
    expect(rec.patientSection.declarationComplementMedicine).toBe(false);
    expect(rec.patientSection.declarationReleaseLiability).toBe(false);
    expect(rec.patientSection.declarationTestimonialConsent).toBe(false);
    expect(rec.additionalComments.isHealingStillContinued).toBe('');
  });

  it('contains exactly 14 Major Chakras, 11 Minor Chakras, and 2 blank Organ/Mini rows', () => {
    const rec = createBlankHealingRecord();
    const sheet = rec.scanningSheets[0];
    const major = sheet.rows.filter((r) => r.category === 'major');
    const minor = sheet.rows.filter((r) => r.category === 'minor');
    const organ = sheet.rows.filter((r) => r.category === 'organ_mini');

    expect(major).toHaveLength(14);
    expect(major.map((r) => r.name)).toEqual(MAJOR_CHAKRAS);
    expect(minor).toHaveLength(11);
    expect(minor.map((r) => r.name)).toEqual(MINOR_CHAKRAS);
    expect(organ).toHaveLength(2);
    expect(organ.every((r) => r.name === '')).toBe(true);

    // Normalizing a legacy sheet with 4 organ rows clamps strictly to 2 while keeping data
    const legacy = createBlankHealingRecord();
    legacy.scanningSheets[0].rows[0].energyBefore = 'C';
    legacy.scanningSheets[0].rows.push(
      { ...organ[0], id: 'extra_3', name: 'Extra 3' },
      { ...organ[0], id: 'extra_4', name: 'Extra 4' },
    );
    const norm = normalizeHealingRecord(legacy);
    expect(norm.scanningSheets[0].rows).toHaveLength(27);
    expect(norm.scanningSheets[0].rows.filter((r) => r.category === 'organ_mini')).toHaveLength(2);
    expect(norm.scanningSheets[0].rows[0].energyBefore).toBe('C');
  });

  it('defines exactly the five U/O/N/C/D scanning dropdown options', () => {
    expect(SCANNING_OPTIONS.map((o) => o.code)).toEqual(['U', 'O', 'N', 'C', 'D']);
    expect(SCANNING_OPTIONS.map((o) => o.label)).toEqual([
      'U – Underactivated',
      'O – Overactivated',
      'N – Normal',
      'C – Congested',
      'D – Depleted',
    ]);
    expect(ENERGY_OPTIONS.map((o) => o.code)).toEqual(['C', 'D', 'N']);
    expect(ENERGY_OPTIONS.map((o) => o.label)).toEqual([
      'C – Congested',
      'D – Depleted',
      'N – Normal',
    ]);
    expect(ACTIVATION_OPTIONS.map((o) => o.code)).toEqual(['U', 'O', 'N']);
    expect(ACTIVATION_OPTIONS.map((o) => o.label)).toEqual([
      'U – Underactivated',
      'O – Overactivated',
      'N – Normal',
    ]);
  });

  it('enforces exactly 12 fixed rows and 3 qualitative boxes per feedback sheet without losing legacy data', () => {
    const rec = createBlankHealingRecord();
    expect(rec.primaryFeedback.sheetNo).toBe('1');
    expect(rec.primaryFeedback.entries).toHaveLength(FIXED_FEEDBACK_ROWS);
    expect(rec.primaryFeedback.qualitativeBoxes).toHaveLength(3);
    expect(rec.continuationSheets[0].sheetNo).toBe('2');
    expect(rec.continuationSheets[0].entries).toHaveLength(FIXED_FEEDBACK_ROWS);
    expect(rec.continuationSheets[0].qualitativeBoxes).toHaveLength(3);

    // Legacy 5-row sheet is padded to 12 while keeping existing entry data
    const legacyShort = createBlankHealingRecord();
    legacyShort.primaryFeedback.entries = legacyShort.primaryFeedback.entries.slice(0, 5);
    legacyShort.primaryFeedback.entries[2].healingNo = 'H-3';
    const normShort = normalizeHealingRecord(legacyShort);
    expect(normShort.primaryFeedback.entries).toHaveLength(12);
    expect(normShort.primaryFeedback.entries[2].healingNo).toBe('H-3');

    // Legacy 14-row sheet preserves non-empty rows 13-14 in a new 12-row continuation sheet
    const legacyLong = createBlankHealingRecord();
    const extra13 = { ...createBlankFeedbackEntry(), healingNo: 'H-13' };
    const extra14 = { ...createBlankFeedbackEntry(), healingNo: 'H-14' };
    legacyLong.primaryFeedback.entries.push(extra13, extra14);
    const normLong = normalizeHealingRecord(legacyLong);
    expect(normLong.primaryFeedback.entries).toHaveLength(12);
    expect(normLong.continuationSheets.length).toBe(2);
    expect(normLong.continuationSheets[1].entries).toHaveLength(12);
    expect(normLong.continuationSheets[1].entries[0].healingNo).toBe('H-13');
    expect(normLong.continuationSheets[1].entries[1].healingNo).toBe('H-14');
  });

  it('enforces exactly 13 fixed protocol rows on page 5 without losing legacy data', () => {
    const rec = createBlankHealingRecord();
    expect(rec.protocolRows).toHaveLength(FIXED_PROTOCOL_ROWS);

    const legacy = createBlankHealingRecord();
    legacy.protocolRows = legacy.protocolRows.slice(0, 5);
    legacy.protocolRows[1].chakrasOrgansReason = 'Front SP - stress';
    const norm = normalizeHealingRecord(legacy);
    expect(norm.protocolRows).toHaveLength(13);
    expect(norm.protocolRows[1].chakrasOrgansReason).toBe('Front SP - stress');
  });

  it('searches records by patient name and healing numbers across all sheets', () => {
    const rec = createBlankHealingRecord();
    rec.patientSection.patientName = 'Aarav Sharma';
    rec.scanningSheets[0].healingNumber = 'H-101';
    rec.primaryFeedback.entries[0].healingNo = 'H-102';
    rec.continuationSheets[0].qualitativeBoxes[0].healingNo = 'H-103';

    expect(extractAllHealingNumbers(rec)).toEqual(['H-101', 'H-102', 'H-103']);
    expect(matchesSearchQuery(rec, 'aarav')).toBe(true);
    expect(matchesSearchQuery(rec, 'H-102')).toBe(true);
    expect(matchesSearchQuery(rec, 'H-103')).toBe(true);
    expect(matchesSearchQuery(rec, 'nonexistent')).toBe(false);
  });
});

describe('ACPH PDF & DOCX Document Generation', () => {
  function buildSampleRecord() {
    const rec = createBlankHealingRecord();
    rec.status = 'completed';
    rec.patientSection.patientName = 'Sample Patient Test';
    rec.patientSection.age = '42';
    rec.patientSection.gender = 'F';
    rec.patientSection.maritalStatus = 'MARRIED';
    rec.patientSection.email = 'patient@example.com';
    rec.patientSection.contactWhatsapp = '+91-9876543210';
    rec.patientSection.occupation = 'Teacher';
    rec.patientSection.addressLine1And2 = '12 MG Road\nIndiranagar';
    rec.patientSection.city = 'Bengaluru';
    rec.patientSection.state = 'Karnataka';
    rec.patientSection.zipPincode = '560038';
    rec.patientSection.medicalConditionDiagnosis =
      'Chronic lower back pain.\nFasting glucose: 112 mg/dL.';
    rec.patientSection.symptom1 = 'Pain in lower back';
    rec.patientSection.symptom2 = 'Stiffness when bending';
    rec.patientSection.declarationComplementMedicine = true;
    rec.patientSection.declarationReleaseLiability = true;
    rec.patientSection.declarationTestimonialConsent = false;
    rec.patientSection.signatureOfPatient = 'Sample Patient Test';
    rec.patientSection.declarationDate = '2026-11-30';
    rec.patientSection.nameOfHealer = 'SAGAYA MOURICIA JENNIFER.J';
    rec.patientSection.healingDetails =
      'Applied General Sweeping and localized sweeping on Basic and Solar Plexus.';
    rec.patientSection.basicBookPgNo = '145';
    rec.patientSection.advancedBookPgNo = '220';
    rec.patientSection.psychotherapyPgNo = 'N/A';

    rec.scanningSheets[0].healingNumber = '1';
    rec.scanningSheets[0].rows[0].energyBefore = 'C';
    rec.scanningSheets[0].rows[0].energyAfter = 'N';
    rec.scanningSheets[0].rows[0].activationBefore = 'O';
    rec.scanningSheets[0].rows[0].activationAfter = 'N';
    const organRow = rec.scanningSheets[0].rows.find((r) => r.category === 'organ_mini')!;
    organRow.name = 'Lumbar Spine';
    organRow.energyBefore = 'D';
    organRow.energyAfter = 'N';

    rec.primaryFeedback.sheetNo = '1';
    rec.primaryFeedback.symptomNames = ['Back Pain', 'Stiffness', '', ''];
    rec.primaryFeedback.entries[0].healingNo = '1';
    rec.primaryFeedback.entries[0].healingDate = '2026-11-30';
    rec.primaryFeedback.entries[0].scales = ['8', '7', '', ''];
    rec.primaryFeedback.qualitativeBoxes[0] = {
      feedback: 'Patient felt warmth and reduced lower back tension.',
      healingNo: '1',
      date: '2026-11-30',
    };

    rec.continuationSheets[0].sheetNo = '2';
    rec.continuationSheets[0].symptomNames = ['Back Pain', 'Stiffness', '', ''];
    rec.continuationSheets[0].entries[0].healingNo = '2';
    rec.continuationSheets[0].entries[0].healingDate = '2026-12-02';
    rec.continuationSheets[0].entries[0].scales = ['4', '3', '', ''];

    rec.protocolRows[0] = {
      id: 'test_proto_1',
      chakrasOrgansReason: 'Front & Back Solar Plexus — emotional stress',
      cleansingColorsProperties: 'LWG (cleansing), LWO (expelling)',
      energisingColorsProperties: 'LWB (soothing), LWV (potency)',
    };

    rec.additionalComments = {
      healersAdditionalComments: 'Consistent improvement observed after two sessions.',
      totalNoOfHealings: '2',
      isHealingStillContinued: 'YES',
      lastHealingDate: '2026-12-02',
      lastFeedbackDate: '2026-12-02',
      signatureOfHealer: 'Healer Demo',
    };
    return rec;
  }

  it('exports on the clean six-page template and places values within their fields', async () => {
    const rec = buildSampleRecord();
    const template = new Uint8Array(await readFile(new URL('../../public/acph-template.pdf', import.meta.url)));
    const fetchStub = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(template));
    try {
      const bytes = await exportToPdf(rec);
      const output = await PDFDocument.load(bytes);
      expect(output.getPageCount()).toBe(6);
      expect(output.getPages().every((page) => {
        const { width, height } = page.getSize();
        return Math.abs(width - 595.2) < 0.1 && Math.abs(height - 841.92) < 0.1;
      })).toBe(true);

      const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
      const preview = await pdfjs.getDocument({ data: bytes }).promise;
      const textOnPage1 = (await (await preview.getPage(1)).getTextContent()).items;
      const nameItem = textOnPage1.find((item) => 'str' in item && item.str === 'Sample Patient Test');
      expect(nameItem && 'transform' in nameItem ? nameItem.transform[5] : 0).toBeCloseTo(727.5, 1);
      const healerItem = textOnPage1.find((item) => 'str' in item && item.str === 'SAGAYA MOURICIA JENNIFER.J');
      expect(healerItem && 'transform' in healerItem ? healerItem.transform[5] : 0).toBeGreaterThan(211);
      expect(textOnPage1.some((item) => 'str' in item && item.str === 'jyothi cj')).toBe(false);
      expect(textOnPage1.some((item) => 'str' in item && item.str === '55')).toBe(false);

      const textOnPage3 = (await (await preview.getPage(3)).getTextContent()).items;
      expect(textOnPage3.some((item) => 'str' in item && item.str.includes('RELIEVED AND HAPPY'))).toBe(false);
      expect(textOnPage3.some((item) => 'str' in item && item.str === '30/11/2026')).toBe(true);
      expect(textOnPage3.some((item) => 'str' in item && item.str === '2026-11-30')).toBe(false);
      // Page 3 headers must sync from Page 1 symptom1..4 (not stale primaryFeedback.symptomNames)
      const p3Joined = textOnPage3.map((item) => ('str' in item ? item.str : '')).join(' ');
      expect(p3Joined).toContain('Pain in lower back');
      expect(p3Joined).not.toContain('Back Pain');

      const textOnPage5 = (await (await preview.getPage(5)).getTextContent()).items;
      expect(textOnPage5.some((item) => 'str' in item && item.str === 'Solar Plexus - to relieve the tension')).toBe(false);
      expect(textOnPage5.some((item) => 'str' in item && item.str === 'LWG - cleansing')).toBe(false);
      expect(textOnPage5.some((item) => 'str' in item && item.str.includes('Front & Back Solar Plexus'))).toBe(true);

      const cleanTemplate = await pdfjs.getDocument({ data: template.slice() }).promise;
      const renderPage = async (document: typeof preview, pageNumber: number) => {
        const page = await document.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1 });
        const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
        await page.render({ canvasContext: canvas.getContext('2d') as unknown as CanvasRenderingContext2D, viewport, canvas: canvas as unknown as HTMLCanvasElement }).promise;
        return { canvas, width: canvas.width, height: canvas.height };
      };
      const hasVisualMark = (pageNumber: number, xPt: number, yPt: number) => {
        const px = Math.round(xPt);
        const py = Math.round(841.92 - yPt);
        const pageIndex = pageNumber === 1 ? 0 : 1;
        const rendered = renderedPages[pageIndex];
        const baseline = cleanPages[pageIndex === 0 ? 0 : 2];
        const currentData = rendered.canvas.getContext('2d').getImageData(0, 0, rendered.width, rendered.height).data;
        const baseData = baseline.canvas.getContext('2d').getImageData(0, 0, baseline.width, baseline.height).data;
        for (let y = py - 10; y <= py + 10; y += 1) {
          for (let x = px - 10; x <= px + 10; x += 1) {
            const pixel = (y * rendered.width + x) * 4;
            if (currentData[pixel] !== baseData[pixel] || currentData[pixel + 1] !== baseData[pixel + 1] || currentData[pixel + 2] !== baseData[pixel + 2]) return true;
          }
        }
        return false;
      };
      const renderedPages = await Promise.all([1, 6].map((page) => renderPage(preview, page)));
      const cleanPages = await Promise.all([1, 5, 6].map((page) => renderPage(cleanTemplate, page)));
      expect(hasVisualMark(1, 143.5, 706.5)).toBe(true); // Female dot
      expect(hasVisualMark(1, 219.5, 706.5)).toBe(true); // Married dot
      expect(hasVisualMark(1, 53.5, 313.0)).toBe(true); // Declaration tick
      expect(hasVisualMark(1, 53.5, 292.8)).toBe(true); // Declaration tick
      expect(hasVisualMark(1, 53.5, 260.8)).toBe(false); // Unselected declaration
      expect(hasVisualMark(6, 470.1, 111.45)).toBe(true); // Healing continued: yes
      expect(hasVisualMark(6, 509.0, 111.45)).toBe(false); // Healing continued: no (unselected)

      const textOnPage6 = (await (await preview.getPage(6)).getTextContent()).items;
      expect(textOnPage6.some((item) => 'str' in item && item.str === '02/12/2026')).toBe(true);
      expect(textOnPage6.some((item) => 'str' in item && item.str === '2026-12-02')).toBe(false);
      const healingsItem = textOnPage6.find((item) => 'str' in item && item.str === '2');
      expect(healingsItem && 'transform' in healingsItem ? healingsItem.transform[4] : 0).toBeGreaterThan(150);
      expect(healingsItem && 'transform' in healingsItem ? healingsItem.transform[4] : 0).toBeLessThan(170);
      expect(healingsItem && 'transform' in healingsItem ? healingsItem.transform[5] : 0).toBeCloseTo(107.2, 1);
    } finally {
      fetchStub.mockRestore();
    }
  });

  it('warns when an entry cannot fit instead of silently clipping it', async () => {
    const rec = buildSampleRecord();
    rec.patientSection.patientName = 'A patient name that is deliberately far too long to fit inside the original name field '.repeat(3);
    const template = new Uint8Array(await readFile(new URL('../../public/acph-template.pdf', import.meta.url)));
    const fetchStub = vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(template));
    const warnings: string[] = [];
    try {
      await exportToPdf(rec, (warning) => warnings.push(warning));
      expect(warnings.some((warning) => warning.includes('Page 1'))).toBe(true);
    } finally {
      fetchStub.mockRestore();
    }
  });

  it('inserts additional scanning and feedback sheets into the PDF at exact section positions (8 pages)', async () => {
    const templateBytes = await readFile(new URL('../../public/acph-template.pdf', import.meta.url));
    const fetchStub = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(templateBytes, { status: 200, headers: { 'content-type': 'application/pdf' } }),
    );
    try {
      const rec = createBlankHealingRecord();
      rec.patientSection.patientName = 'Dynamic Sheets Patient';
      const scan2 = createBlankScanningSheet();
      scan2.healingNumber = '2';
      scan2.rows[0].energyBefore = 'D';
      rec.scanningSheets.push(scan2);
      const fb3 = createBlankFeedbackSheet(12, '3');
      fb3.entries[0].healingNo = 'H25';
      rec.continuationSheets.push(fb3);

      const bytes = await exportToPdf(rec);
      const doc = await PDFDocument.load(bytes);
      expect(doc.getPageCount()).toBe(8);
    } finally {
      fetchStub.mockRestore();
    }
  });
});
