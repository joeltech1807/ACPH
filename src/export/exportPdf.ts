/**
 * ACPH PDF OVERLAY EXPORT ENGINE
 * ═══════════════════════════════
 * Loads the original 6-page ACPH template PDF, overlays user-entered data
 * at exact coordinates, and returns the modified PDF bytes.
 *
 * The original PDF's visual appearance (logo, headings, borders, tables,
 * fonts, page layout) is preserved completely. Only user data is added.
 */

import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { HealingRecord, ScanningRow } from '../types/healingRecord';
import { wrapTextLines, toWinAnsiSafe } from './textWrap';
import {
  FieldSpec,
  PAGE1,
  PAGE1_GENDER_MARKS,
  PAGE1_MARITAL_MARKS,
  PAGE2,
  PAGE6,
  SCANNING_COL_X,
  SCANNING_ROWS,
  SCANNING_FONT_SIZE,
  SCANNING_TEXT_Y_OFFSET,
  FEEDBACK_TABLE,
  QUAL_FEEDBACK_BOXES,
  PROTOCOL_TABLE,
} from './pdfFieldMap';

const TEXT_COLOR = rgb(0.05, 0.05, 0.05);
const CHECK_COLOR = rgb(0.05, 0.05, 0.6);

type PdfPage = ReturnType<PDFDocument['getPage']>;
type PdfFont = Awaited<ReturnType<PDFDocument['embedFont']>>;

// ─── Helper: draw text into a FieldSpec cell ──────────────────────────────────
function drawField(
  page: PdfPage,
  font: PdfFont,
  spec: FieldSpec,
  value: string,
  onOverflow?: (warning: string) => void,
): void {
  if (!value || value.trim() === '') return;
  const safe = toWinAnsiSafe(value.trim());
  const minSize = spec.minFontSize ?? 6.5;
  const maxLines = spec.multiline ? (spec.maxLines ?? 20) : 1;
  let layout: { size: number; lines: string[]; lineHeight: number } | undefined;

  // Keep the preferred size whenever possible, then reduce in small steps only as needed.
  for (let size = spec.fontSize; size >= minSize; size -= 0.25) {
    const lines = spec.multiline ? wrapTextLines(safe, font, size, spec.maxWidth) : [safe];
    const lineHeight = spec.lineHeight ?? size * 1.2;
    const widthFits = lines.every((line) => font.widthOfTextAtSize(line, size) <= spec.maxWidth);
    const heightFits = lines.length <= maxLines && lines.length * lineHeight <= maxLines * lineHeight;
    if (widthFits && heightFits) {
      layout = { size, lines, lineHeight };
      break;
    }
  }

  if (!layout) {
    onOverflow?.(`Page ${spec.page + 1}: text does not fit the writing area at x=${spec.x}, y=${spec.y}. Shorten this entry before exporting.`);
    return;
  }
  layout.lines.forEach((line, index) => {
    const lineWidth = font.widthOfTextAtSize(line, layout!.size);
    const align = spec.align ?? 'center';
    const x = align === 'center' ? spec.x + (spec.maxWidth - lineWidth) / 2 : spec.x;
    page.drawText(line, {
    x,
    y: spec.y - index * layout!.lineHeight,
    size: layout!.size,
    font,
    color: TEXT_COLOR,
  });
  });
}

// ─── Helper: draw a small checkmark / X for boolean checkbox ─────────────────
function drawCheck(page: PdfPage, x: number, y: number, checked: boolean) {
  if (!checked) return;
  page.drawLine({ start: { x: x - 2.2, y: y - 0.2 }, end: { x: x - 0.6, y: y - 1.8 }, thickness: 1.15, color: CHECK_COLOR });
  page.drawLine({ start: { x: x - 0.6, y: y - 1.8 }, end: { x: x + 2.5, y: y + 2.1 }, thickness: 1.15, color: CHECK_COLOR });
}

function drawSelection(page: PdfPage, x: number, y: number, selected: boolean) {
  if (!selected) return;
  page.drawCircle({ x, y, size: 2.1, color: rgb(0.05, 0.05, 0.05) });
}

// ─── Helper: draw a scanning code centered in a table cell ───────────────────
function drawScanCode(page: PdfPage, font: PdfFont, colCenterX: number, rowBaseY: number, code: string) {
  if (!code || code === '') return;
  const size = SCANNING_FONT_SIZE;
  const textW = font.widthOfTextAtSize(code, size);
  page.drawText(code, {
    x: colCenterX - textW / 2,
    y: rowBaseY + SCANNING_TEXT_Y_OFFSET,
    size,
    font,
    color: TEXT_COLOR,
  });
}

// ─── Helper: draw text in a table cell with width clipping ───────────────────
function drawCell(page: PdfPage, font: PdfFont, x: number, y: number, maxW: number, fontSize: number, val: string, pageIndex: number, onOverflow?: (warning: string) => void) {
  if (!val || val.trim() === '') return;
  const safe = toWinAnsiSafe(val.trim());
  let size = fontSize;
  while (size >= 6.5 && font.widthOfTextAtSize(safe, size) > maxW - 4) {
    size -= 0.25;
  }
  if (font.widthOfTextAtSize(safe, size) > maxW - 4) {
    onOverflow?.(`Page ${pageIndex + 1}: a feedback-table value is too long for its cell. Shorten it before exporting.`);
    return;
  }
  const textWidth = font.widthOfTextAtSize(safe, size);
  page.drawText(safe, { x: x + (maxW - textWidth) / 2, y, size, font, color: TEXT_COLOR });
}

// ─── Main export function ─────────────────────────────────────────────────────
export async function exportToPdf(record: HealingRecord, onOverflow?: (warning: string) => void): Promise<Uint8Array> {
  // 1. Fetch the original ACPH template PDF
  const res = await fetch('/acph-template.pdf');
  if (!res.ok) throw new Error(`Failed to load PDF template: HTTP ${res.status}`);
  const templateBytes = await res.arrayBuffer();

  // 2. Load into pdf-lib (preserves ALL original content)
  const pdfDoc = await PDFDocument.load(templateBytes, { ignoreEncryption: true });

  // 3. Embed fonts
  const font     = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  void fontBold; // may use for labels if needed

  const pages = pdfDoc.getPages();
  const pg = (i: number) => pages[i];

  // ═══ PAGE 1 — Confidential Healing Data Sheet ═══════════════════════════
  const s1 = record.patientSection;
  const p1 = pg(0);

  drawField(p1, font, PAGE1.patientName,   s1.patientName, onOverflow);
  drawField(p1, font, PAGE1.age,           s1.age, onOverflow);
  drawField(p1, font, PAGE1.email,         s1.email, onOverflow);
  drawField(p1, font, PAGE1.contact,       s1.contactWhatsapp, onOverflow);
  drawField(p1, font, PAGE1.occupation,    s1.occupation, onOverflow);
  drawField(p1, font, PAGE1.addressLine1,  s1.addressLine1And2.split('\n')[0] ?? '', onOverflow);
  drawField(p1, font, PAGE1.addressLine2,  s1.addressLine1And2.split('\n')[1] ?? '', onOverflow);
  drawField(p1, font, PAGE1.city,          s1.city, onOverflow);
  drawField(p1, font, PAGE1.state,         s1.state, onOverflow);
  drawField(p1, font, PAGE1.zipCode,       s1.zipPincode, onOverflow);

  // Mark the centers of the original printed circles and boxes.
  drawSelection(p1, PAGE1_GENDER_MARKS.M.x, PAGE1_GENDER_MARKS.M.y, s1.gender === 'M');
  drawSelection(p1, PAGE1_GENDER_MARKS.F.x, PAGE1_GENDER_MARKS.F.y, s1.gender === 'F');
  drawSelection(p1, PAGE1_MARITAL_MARKS.SINGLE.x, PAGE1_MARITAL_MARKS.SINGLE.y, s1.maritalStatus === 'SINGLE');
  drawSelection(p1, PAGE1_MARITAL_MARKS.MARRIED.x, PAGE1_MARITAL_MARKS.MARRIED.y, s1.maritalStatus === 'MARRIED');
  drawSelection(p1, PAGE1_MARITAL_MARKS.OTHERS.x, PAGE1_MARITAL_MARKS.OTHERS.y, s1.maritalStatus === 'OTHERS');

  drawField(p1, font, PAGE1.medicalCondition,    s1.medicalConditionDiagnosis, onOverflow);
  drawField(p1, font, PAGE1.symptom1,            s1.symptom1, onOverflow);
  drawField(p1, font, PAGE1.symptom2,            s1.symptom2, onOverflow);
  drawField(p1, font, PAGE1.symptom3,            s1.symptom3, onOverflow);
  drawField(p1, font, PAGE1.symptom4,            s1.symptom4, onOverflow);

  // Declarations
  drawCheck(p1, PAGE1.decl1Check.x, PAGE1.decl1Check.y, s1.declarationComplementMedicine);
  drawCheck(p1, PAGE1.decl2Check.x, PAGE1.decl2Check.y, s1.declarationReleaseLiability);
  drawCheck(p1, PAGE1.decl3Check.x, PAGE1.decl3Check.y, s1.declarationTestimonialConsent);

  if (s1.signatureOfPatientImage) {
    const encoded = s1.signatureOfPatientImage.split(',')[1] ?? '';
    const signatureBytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
    const signatureImage = await pdfDoc.embedPng(signatureBytes);
    const scale = Math.min(120 / signatureImage.width, 22 / signatureImage.height);
    p1.drawImage(signatureImage, {
      x: PAGE1.signaturePatient.x,
      y: PAGE1.signaturePatient.y - 2,
      width: signatureImage.width * scale,
      height: signatureImage.height * scale,
    });
  } else {
    drawField(p1, font, PAGE1.signaturePatient, s1.signatureOfPatient, onOverflow);
  }
  drawField(p1, font, PAGE1.signatureDate,        s1.declarationDate, onOverflow);
  drawField(p1, font, PAGE1.nameOfHealer,         s1.nameOfHealer, onOverflow);
  drawField(p1, font, PAGE1.healingDetails,       s1.healingDetails, onOverflow);
  drawField(p1, font, PAGE1.basicBookPageNo,      s1.basicBookPgNo, onOverflow);
  drawField(p1, font, PAGE1.advancedBookPageNo,   s1.advancedBookPgNo, onOverflow);
  drawField(p1, font, PAGE1.psychotherapyPageNo,  s1.psychotherapyPgNo, onOverflow);

  // ═══ PAGE 2 — Scanning Results ══════════════════════════════════════════
  const p2 = pg(1);
  const scanSheets = record.scanningSheets ?? [];
  const scan = scanSheets[0]; // first scanning sheet maps to page 2

  if (scan) {
    drawField(p2, font, PAGE2.healingNumber, scan.healingNumber, onOverflow);

    // Build a quick lookup: chakra name → ScanningRow
    const rowByName: Record<string, ScanningRow> = {};
    for (const row of scan.rows) {
      rowByName[row.name] = row;
    }

    // Map from SCANNING_ROWS keys (camelCase) → chakra display names (match MAJOR_CHAKRAS / MINOR_CHAKRAS)
    const keyToName: Record<string, string> = {
      basic:            'Basic',
      sex:              'Sex',
      navel:            'Navel',
      mengMein:         'Meng Mein',
      frontSpleen:      'Front Spleen',
      backSpleen:       'Back Spleen',
      frontSolarPlexus: 'Front Solar Plexus',
      backSolarPlexus:  'Back Solar Plexus',
      frontHeart:       'Front Heart',
      backHeart:        'Back Heart',
      throat:           'Throat',
      ajna:             'Ajna',
      forehead:         'Forehead',
      crown:            'Crown',
      backHead:         'Back Head',
      leftTemple:       'Left Temple',
      rightTemple:      'Right Temple',
      leftJaw:          'Left Jaw',
      rightJaw:         'Right Jaw',
      secondaryThroat:  'Secondary Throat',
      leftHand:         'Left Hand',
      rightHand:        'Right Hand',
      leftSole:         'Left Sole',
      rightSole:        'Right Sole',
      perineum:         'Perineum',
    };

    for (const [key, rowY] of Object.entries(SCANNING_ROWS)) {
      const chakraName = keyToName[key];
      if (!chakraName) continue;
      const scanRow = rowByName[chakraName];
      if (!scanRow) continue;

      drawScanCode(p2, font, SCANNING_COL_X.energyBefore,     rowY, scanRow.energyBefore);
      drawScanCode(p2, font, SCANNING_COL_X.energyAfter,      rowY, scanRow.energyAfter);
      drawScanCode(p2, font, SCANNING_COL_X.activationBefore, rowY, scanRow.activationBefore);
      drawScanCode(p2, font, SCANNING_COL_X.activationAfter,  rowY, scanRow.activationAfter);
    }
  }

  // ═══ PAGES 3 & 4 — Feedback From Patients ══════════════════════════════
  const feedbackData = [
    { pageIdx: 2, sheet: record.primaryFeedback },
    ...record.continuationSheets.map((sh, i) => ({ pageIdx: 3 + i, sheet: sh })),
  ];

  for (const { pageIdx, sheet } of feedbackData.slice(0, 2)) {
    if (!sheet) continue;
    const fbPg = pg(pageIdx);
    const ft = FEEDBACK_TABLE;
    const qfb = QUAL_FEEDBACK_BOXES(pageIdx);

    // Sheet number
    drawField(fbPg, font, qfb.sheetNo, sheet.sheetNo || String(pageIdx - 1), onOverflow);

    // Quantitative table rows
    sheet.entries.slice(0, ft.maxRows).forEach((entry, i) => {
      const rowY = ft.firstRowY - i * ft.rowHeight;
      drawCell(fbPg, font, ft.col_healingNo, rowY, 46, ft.fontSize, entry.healingNo, pageIdx, onOverflow);
      drawCell(fbPg, font, ft.col_date,      rowY, 90, ft.fontSize, entry.healingDate, pageIdx, onOverflow);
      drawCell(fbPg, font, ft.col_sym1, rowY, ft.colWidth, ft.fontSize, entry.scales[0], pageIdx, onOverflow);
      drawCell(fbPg, font, ft.col_sym2, rowY, ft.colWidth, ft.fontSize, entry.scales[1], pageIdx, onOverflow);
      drawCell(fbPg, font, ft.col_sym3, rowY, ft.colWidth, ft.fontSize, entry.scales[2], pageIdx, onOverflow);
      drawCell(fbPg, font, ft.col_sym4, rowY, ft.colWidth, ft.fontSize, entry.scales[3], pageIdx, onOverflow);
    });

    // Qualitative feedback boxes (3 boxes per page)
    const qBoxes = sheet.qualitativeBoxes;
    if (qBoxes[0]) {
      drawField(fbPg, font, qfb.box1, qBoxes[0].feedback, onOverflow);
      drawField(fbPg, font, qfb.box1HealingNo, qBoxes[0].healingNo, onOverflow);
      drawField(fbPg, font, qfb.box1Date,      qBoxes[0].date, onOverflow);
    }
    if (qBoxes[1]) {
      drawField(fbPg, font, qfb.box2, qBoxes[1].feedback, onOverflow);
      drawField(fbPg, font, qfb.box2HealingNo, qBoxes[1].healingNo, onOverflow);
      drawField(fbPg, font, qfb.box2Date,      qBoxes[1].date, onOverflow);
    }
    if (qBoxes[2]) {
      drawField(fbPg, font, qfb.box3, qBoxes[2].feedback, onOverflow);
      drawField(fbPg, font, qfb.box3HealingNo, qBoxes[2].healingNo, onOverflow);
      drawField(fbPg, font, qfb.box3Date,      qBoxes[2].date, onOverflow);
    }
  }

  // ═══ PAGE 5 — Healer's Protocol Understanding ═══════════════════════════
  const p5 = pg(4);
  const pt = PROTOCOL_TABLE;

  record.protocolRows.slice(0, pt.maxRows).forEach((row, i) => {
    const rowY = pt.firstRowY - i * pt.rowHeight;
    const drawProtoCell = (colX: number, colW: number, val: string) => {
      if (!val) return;
      const safe = toWinAnsiSafe(val);
      const cellWidth = colW - 10;
      const maxHeight = pt.rowHeight - 10;
      let size = pt.fontSize;
      let lineHeight = size * 1.18;
      let lines = wrapTextLines(safe, font, size, cellWidth);
      while ((lines.length * lineHeight > maxHeight || lines.some((line) => font.widthOfTextAtSize(line, size) > cellWidth)) && size > 0.5) {
        size = Math.max(0.5, size - 0.25);
        lineHeight = size * 1.18;
        lines = wrapTextLines(safe, font, size, cellWidth);
      }
      lines.forEach((line, li) => {
        p5.drawText(line, {
          x: colX + 5,
          y: rowY - li * lineHeight,
          size,
          font,
          color: TEXT_COLOR,
        });
      });
    };

    drawProtoCell(pt.col1_x, pt.col1_width, row.chakrasOrgansReason);
    drawProtoCell(pt.col2_x, pt.col2_width, row.cleansingColorsProperties);
    drawProtoCell(pt.col3_x, pt.col3_width, row.energisingColorsProperties);
  });

  // ═══ PAGE 6 — Healer's Additional Comments ══════════════════════════════
  const p6 = pg(5);
  const ac = record.additionalComments;

  drawField(p6, font, PAGE6.additionalComments,  ac.healersAdditionalComments, onOverflow);
  drawField(p6, font, PAGE6.totalHealings,       ac.totalNoOfHealings, onOverflow);
  drawField(p6, font, PAGE6.lastHealingDate,     ac.lastHealingDate, onOverflow);
  drawField(p6, font, PAGE6.lastFeedbackDate,    ac.lastFeedbackDate, onOverflow);
  drawField(p6, font, PAGE6.signatureOfHealer,   ac.signatureOfHealer, onOverflow);

  // IS HEALING STILL CONTINUED? YES/NO
  if (ac.isHealingStillContinued === 'YES') drawCheck(p6, PAGE6.healingContinuedCheck.x, PAGE6.healingContinuedCheck.y, true);
  if (ac.isHealingStillContinued === 'NO')  drawCheck(p6, PAGE6.healingContinuedNo.x,    PAGE6.healingContinuedNo.y,    true);

  // 4. Serialize and return
  return pdfDoc.save();
}
