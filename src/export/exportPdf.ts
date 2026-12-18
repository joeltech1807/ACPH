/**
 * ACPH PDF OVERLAY EXPORT ENGINE
 * ═══════════════════════════════
 * Loads the original 6-page ACPH template PDF, overlays user-entered data
 * at exact padded container coordinates with dynamic font sizing, and returns
 * the modified PDF bytes.
 *
 * The original PDF's visual appearance (logo, headings, borders, tables,
 * fonts, page layout) is preserved completely. Only user data is added.
 */

import { LineCapStyle, PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { ACTIVATION_CODE_SET, ENERGY_CODE_SET } from '../types/healingRecord';
import { HealingRecord, ScanningRow } from '../types/healingRecord';
import { formatDateIndian, wrapTextLines, toWinAnsiSafe } from './textWrap';
import {
  FieldSpec,
  PAGE1,
  PAGE1_GENDER_MARKS,
  PAGE1_MARITAL_MARKS,
  PAGE2,
  PAGE6,
  PAGE6_HEALER_SIGNATURE_BOX,
  SCANNING_COL_X,
  SCANNING_ORGAN_MINI_ROWS,
  SCANNING_ORGAN_NAME_SPEC,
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

function clipLineToWidth(line: string, font: PdfFont, size: number, maxWidth: number): string {
  if (font.widthOfTextAtSize(line, size) <= maxWidth) return line;
  let clipped = line;
  while (clipped.length > 1 && font.widthOfTextAtSize(`${clipped}...`, size) > maxWidth) {
    clipped = clipped.slice(0, -1);
  }
  return font.widthOfTextAtSize(`${clipped}...`, size) <= maxWidth ? `${clipped}...` : clipped;
}

// ─── Helper: draw text strictly inside a padded FieldSpec container ──────────
function drawField(
  page: PdfPage,
  font: PdfFont,
  spec: FieldSpec,
  value: string,
  onOverflow?: (warning: string) => void,
): void {
  if (!value || value.trim() === '') return;
  const safe = toWinAnsiSafe(value.trim());
  const minSize = spec.minFontSize ?? (spec.multiline ? 4.5 : 5.0);
  const baseLineHeight = spec.lineHeight ?? spec.fontSize * 1.2;
  const availHeight = spec.maxHeight ?? (spec.multiline ? (spec.maxLines ?? 20) * baseLineHeight : spec.fontSize * 1.3);

  let chosenSize = minSize;
  let chosenLines: string[] = [];
  let chosenLineHeight = baseLineHeight * (minSize / spec.fontSize);
  let fitted = false;

  // Dynamically reduce font size (and line height proportionally) until text fits inside container.
  for (let size = spec.fontSize; size >= minSize - 0.001; size -= 0.25) {
    const s = Math.max(minSize, Number(size.toFixed(2)));
    const lineHeight = spec.multiline ? Math.max(s * 1.12, baseLineHeight * (s / spec.fontSize)) : s * 1.15;
    const maxLinesForHeight = spec.multiline
      ? Math.min(spec.maxLines ?? Number.POSITIVE_INFINITY, Math.max(1, Math.floor((availHeight - s) / lineHeight) + 1))
      : 1;

    const lines = spec.multiline
      ? wrapTextLines(safe, font, s, spec.maxWidth)
      : [safe.replace(/\s+/g, ' ')];

    const widthFits = lines.every((line) => font.widthOfTextAtSize(line, s) <= spec.maxWidth);
    const heightFits = lines.length <= maxLinesForHeight;

    chosenSize = s;
    chosenLines = lines;
    chosenLineHeight = lineHeight;

    if (widthFits && heightFits) {
      fitted = true;
      break;
    }
  }

  if (!fitted) {
    onOverflow?.(
      `Page ${spec.page + 1}: text exceeds container limits at x=${spec.x}, y=${spec.y} and was clamped to stay inside the box.`
    );
  }

  // Always enforce hard width + height containment so text never crosses any border.
  const maxRenderLines = spec.multiline
    ? Math.min(spec.maxLines ?? Number.POSITIVE_INFINITY, Math.max(1, Math.floor((availHeight - chosenSize) / chosenLineHeight) + 1))
    : 1;

  const linesToDraw = chosenLines.slice(0, maxRenderLines).map((line, idx, arr) => {
    const isTruncatedLast = !fitted && idx === arr.length - 1 && chosenLines.length > maxRenderLines;
    const text = isTruncatedLast ? `${line}...` : line;
    return clipLineToWidth(text, font, chosenSize, spec.maxWidth);
  });

  linesToDraw.forEach((line, index) => {
    const lineWidth = font.widthOfTextAtSize(line, chosenSize);
    const align = spec.align ?? 'left';
    const x = align === 'center'
      ? spec.x + Math.max(0, (spec.maxWidth - lineWidth) / 2)
      : spec.x;
    page.drawText(line, {
      x,
      y: spec.y - index * chosenLineHeight,
      size: chosenSize,
      font,
      color: TEXT_COLOR,
    });
  });
}

// ─── Helper: draw a crisp checkmark for boolean checkbox ─────────────────────
function drawCheck(page: PdfPage, x: number, y: number, checked: boolean, scale = 1) {
  if (!checked) return;
  const stroke = 1.15 * scale;
  page.drawLine({
    start: { x: x - 2.2 * scale, y: y - 0.2 * scale },
    end: { x: x - 0.6 * scale, y: y - 1.8 * scale },
    thickness: stroke,
    lineCap: LineCapStyle.Round,
    color: CHECK_COLOR,
  });
  page.drawLine({
    start: { x: x - 0.6 * scale, y: y - 1.8 * scale },
    end: { x: x + 2.5 * scale, y: y + 2.1 * scale },
    thickness: stroke,
    lineCap: LineCapStyle.Round,
    color: CHECK_COLOR,
  });
}

function drawSelection(page: PdfPage, x: number, y: number, selected: boolean) {
  drawCheck(page, x, y, selected, 1.35);
}

// ─── Helper: draw a scanning code centered in a table cell ───────────────────
function drawScanCode(
  page: PdfPage,
  font: PdfFont,
  colCenterX: number,
  rowBaseY: number,
  code: string,
  kind: 'energy' | 'activation',
) {
  if (!code || code === '') return;
  const allowed = kind === 'energy' ? ENERGY_CODE_SET : ACTIVATION_CODE_SET;
  if (!allowed.has(code)) return;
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

// ─── Helper: draw text in a padded table cell with dynamic shrink + clamp ───
function drawCell(
  page: PdfPage,
  font: PdfFont,
  x: number,
  y: number,
  maxW: number,
  fontSize: number,
  val: string,
  pageIndex: number,
  onOverflow?: (warning: string) => void,
  align: 'left' | 'center' = 'center',
) {
  if (!val || val.trim() === '') return;
  const safe = toWinAnsiSafe(val.trim()).replace(/\s+/g, ' ');
  let size = fontSize;
  while (size > 4.5 && font.widthOfTextAtSize(safe, size) > maxW) {
    size = Number((size - 0.25).toFixed(2));
  }
  let text = safe;
  if (font.widthOfTextAtSize(text, size) > maxW) {
    onOverflow?.(`Page ${pageIndex + 1}: a table value exceeds its cell width and was clamped to stay inside the cell.`);
    text = clipLineToWidth(text, font, size, maxW);
  }
  const textWidth = font.widthOfTextAtSize(text, size);
  const drawX = align === 'center' ? x + Math.max(0, (maxW - textWidth) / 2) : x;
  page.drawText(text, { x: drawX, y, size, font, color: TEXT_COLOR });
}

/** Converts an image data URL to clean black-and-white (grayscale) PNG when running in the browser. */
async function toGrayscalePngDataUrl(dataUrl: string): Promise<string> {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return dataUrl;
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      try {
        const w = img.naturalWidth || img.width;
        const h = img.naturalHeight || img.height;
        if (!w || !h) return resolve(dataUrl);
        const canvas = document.createElement('canvas');
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(dataUrl);
        ctx.drawImage(img, 0, 0, w, h);
        const imageData = ctx.getImageData(0, 0, w, h);
        const d = imageData.data;
        const contrast = 1.2;
        for (let i = 0; i < d.length; i += 4) {
          const lum = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
          const adj = Math.max(0, Math.min(255, (lum - 128) * contrast + 128));
          d[i] = adj;
          d[i + 1] = adj;
          d[i + 2] = adj;
        }
        ctx.putImageData(imageData, 0, 0);
        resolve(canvas.toDataURL('image/png'));
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

async function drawSignatureImageInBox(
  pdfDoc: PDFDocument,
  page: PdfPage,
  dataUrl: string,
  box: { x: number; y: number; width: number; height: number },
  options: { horizontalStretch?: number; grayscale?: boolean } = {},
) {
  const sourceUrl = options.grayscale ? await toGrayscalePngDataUrl(dataUrl) : dataUrl;
  const commaIdx = sourceUrl.indexOf(',');
  if (commaIdx === -1) return false;
  const header = sourceUrl.slice(0, commaIdx);
  const encoded = sourceUrl.slice(commaIdx + 1).trim();
  if (!encoded) return false;
  const signatureBytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
  const isJpeg = /image\/jpe?g/i.test(header);
  const signatureImage = isJpeg
    ? await pdfDoc.embedJpg(signatureBytes)
    : await pdfDoc.embedPng(signatureBytes);
  const scale = Math.min(box.width / signatureImage.width, box.height / signatureImage.height);
  const stretchX = options.horizontalStretch ?? 1;
  const drawW = Math.min(box.width, signatureImage.width * scale * stretchX);
  const drawH = signatureImage.height * scale;
  page.drawImage(signatureImage, {
    x: box.x + (box.width - drawW) / 2,
    y: box.y + (box.height - drawH) / 2,
    width: drawW,
    height: drawH,
  });
  return true;
}

// ─── Main export function ─────────────────────────────────────────────────────
export async function exportToPdf(
  record: HealingRecord,
  onOverflow?: (warning: string) => void,
  healerSignatureImage?: string | null,
): Promise<Uint8Array> {
  // 1. Fetch the original ACPH template PDF
  const res = await fetch('/acph-template.pdf');
  if (!res.ok) throw new Error(`Failed to load PDF template: HTTP ${res.status}`);
  const templateBytes = await res.arrayBuffer();

  // 2. Load original template and assemble pages dynamically (copying Page 2 for extra scanning sheets & Page 4 for extra feedback sheets)
  const templateDoc = await PDFDocument.load(templateBytes, { ignoreEncryption: true });
  const scanSheets = record.scanningSheets?.length ? record.scanningSheets : [null];
  const contSheets = record.continuationSheets?.length ? record.continuationSheets : [null];
  const templateIndices = [
    0,
    ...scanSheets.map(() => 1),
    2,
    ...contSheets.map(() => 3),
    4,
    5,
  ];
  const pdfDoc = await PDFDocument.create();
  const copiedPages = await pdfDoc.copyPages(templateDoc, templateIndices);
  for (const copied of copiedPages) pdfDoc.addPage(copied);

  // 3. Embed fonts
  const font     = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  void fontBold;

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
  drawField(p1, font, PAGE1.address,       s1.addressLine1And2, onOverflow);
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

  // Mask out the printed "SIGNATURE OF THE PATIENT / DATE" text & line on Page 1
  // so uploaded signature images sit cleanly in that space without overlapping labels.
  p1.drawRectangle({
    x: 49.0,
    y: 204.5,
    width: 247.0,
    height: 12.5,
    color: rgb(1, 1, 1),
  });

  if (s1.signatureOfPatientImage) {
    await drawSignatureImageInBox(pdfDoc, p1, s1.signatureOfPatientImage, {
      x: 56.0,
      y: 192.0,
      width: 230.0,
      height: 48.0,
    });
  }
  drawField(p1, font, PAGE1.nameOfHealer,         s1.nameOfHealer, onOverflow);
  drawField(p1, font, PAGE1.healingDetails,       s1.healingDetails, onOverflow);
  drawField(p1, font, PAGE1.basicBookPageNo,      s1.basicBookPgNo, onOverflow);
  drawField(p1, font, PAGE1.advancedBookPageNo,   s1.advancedBookPgNo, onOverflow);
  drawField(p1, font, PAGE1.psychotherapyPageNo,  s1.psychotherapyPgNo, onOverflow);

  // ═══ PAGE 2+ — Scanning Results (1 page per scanning sheet) ═════════════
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

  scanSheets.forEach((scan, scanIdx) => {
    if (!scan) return;
    const scanPageIdx = 1 + scanIdx;
    const p2 = pg(scanPageIdx);
    drawField(p2, font, PAGE2.healingNumber, scan.healingNumber || String(scanIdx + 1), onOverflow);

    const rowByName: Record<string, ScanningRow> = {};
    for (const row of scan.rows) {
      rowByName[row.name] = row;
    }

    for (const [key, rowY] of Object.entries(SCANNING_ROWS)) {
      const chakraName = keyToName[key];
      if (!chakraName) continue;
      const scanRow = rowByName[chakraName];
      if (!scanRow) continue;

      drawScanCode(p2, font, SCANNING_COL_X.energyBefore,     rowY, scanRow.energyBefore,     'energy');
      drawScanCode(p2, font, SCANNING_COL_X.energyAfter,      rowY, scanRow.energyAfter,      'energy');
      drawScanCode(p2, font, SCANNING_COL_X.activationBefore, rowY, scanRow.activationBefore, 'activation');
      drawScanCode(p2, font, SCANNING_COL_X.activationAfter,  rowY, scanRow.activationAfter,  'activation');
    }

    // Also place Organs & Mini Chakras custom rows cleanly inside the 2 bottom rows.
    const organRows = scan.rows.filter((r) => r.category === 'organ_mini');
    organRows.slice(0, SCANNING_ORGAN_MINI_ROWS.length).forEach((organRow, idx) => {
      const rowY = SCANNING_ORGAN_MINI_ROWS[idx];
      if (organRow.name?.trim()) {
        drawCell(
          p2,
          font,
          SCANNING_ORGAN_NAME_SPEC.x,
          rowY,
          SCANNING_ORGAN_NAME_SPEC.maxWidth,
          SCANNING_ORGAN_NAME_SPEC.fontSize,
          organRow.name,
          scanPageIdx,
          onOverflow,
          'left',
        );
      }
      drawScanCode(p2, font, SCANNING_COL_X.energyBefore,     rowY, organRow.energyBefore,     'energy');
      drawScanCode(p2, font, SCANNING_COL_X.energyAfter,      rowY, organRow.energyAfter,      'energy');
      drawScanCode(p2, font, SCANNING_COL_X.activationBefore, rowY, organRow.activationBefore, 'activation');
      drawScanCode(p2, font, SCANNING_COL_X.activationAfter,  rowY, organRow.activationAfter,  'activation');
    });
  });

  // ═══ FEEDBACK PAGES (Page 3 primary + Page 4 per continuation sheet) ════
  const firstFeedbackPageIdx = 1 + scanSheets.length;
  const feedbackData = [
    { pageIdx: firstFeedbackPageIdx, sheet: record.primaryFeedback, seqNo: 1 },
    ...contSheets.map((sh, i) => ({ pageIdx: firstFeedbackPageIdx + 1 + i, sheet: sh, seqNo: i + 2 })),
  ];

  for (const { pageIdx, sheet, seqNo } of feedbackData) {
    if (!sheet) continue;
    const fbPg = pg(pageIdx);
    const ft = FEEDBACK_TABLE;
    const qfb = QUAL_FEEDBACK_BOXES(pageIdx);

    // Sheet number inside padded SHEET NO. box
    drawField(fbPg, font, qfb.sheetNo, sheet.sheetNo || String(seqNo), onOverflow);

    // Symptom name headers in the 4 header boxes (single source of truth: Page 1 symptoms)
    const symCols = [ft.col_sym1, ft.col_sym2, ft.col_sym3, ft.col_sym4];
    const primarySymptoms = [s1.symptom1 ?? '', s1.symptom2 ?? '', s1.symptom3 ?? '', s1.symptom4 ?? ''];
    primarySymptoms.forEach((symName, idx) => {
      const col = symCols[idx];
      if (col && symName.trim()) {
        drawCell(fbPg, font, col.x, ft.symptomHeaderY, col.w, 8.0, symName, pageIdx, onOverflow, 'center');
      }
    });

    // Quantitative table rows (aligned to exact 24.76 pt grid)
    sheet.entries.slice(0, ft.maxRows).forEach((entry, i) => {
      const rowY = ft.firstRowY - i * ft.rowHeight;
      drawCell(fbPg, font, ft.col_healingNo.x, rowY, ft.col_healingNo.w, ft.fontSize, entry.healingNo,                   pageIdx, onOverflow);
      drawCell(fbPg, font, ft.col_date.x,      rowY, ft.col_date.w,      ft.fontSize, formatDateIndian(entry.healingDate), pageIdx, onOverflow);
      drawCell(fbPg, font, ft.col_sym1.x,      rowY, ft.col_sym1.w,      ft.fontSize, entry.scales[0],                   pageIdx, onOverflow);
      drawCell(fbPg, font, ft.col_sym2.x,      rowY, ft.col_sym2.w,      ft.fontSize, entry.scales[1],                   pageIdx, onOverflow);
      drawCell(fbPg, font, ft.col_sym3.x,      rowY, ft.col_sym3.w,      ft.fontSize, entry.scales[2],                   pageIdx, onOverflow);
      drawCell(fbPg, font, ft.col_sym4.x,      rowY, ft.col_sym4.w,      ft.fontSize, entry.scales[3],                   pageIdx, onOverflow);
    });

    // Qualitative feedback boxes (strictly padded inside each box)
    const qBoxes = sheet.qualitativeBoxes;
    if (qBoxes[0]) {
      drawField(fbPg, font, qfb.box1,          qBoxes[0].feedback,                    onOverflow);
      drawField(fbPg, font, qfb.box1HealingNo, qBoxes[0].healingNo,                   onOverflow);
      drawField(fbPg, font, qfb.box1Date,      formatDateIndian(qBoxes[0].date),      onOverflow);
    }
    if (qBoxes[1]) {
      drawField(fbPg, font, qfb.box2,          qBoxes[1].feedback,                    onOverflow);
      drawField(fbPg, font, qfb.box2HealingNo, qBoxes[1].healingNo,                   onOverflow);
      drawField(fbPg, font, qfb.box2Date,      formatDateIndian(qBoxes[1].date),      onOverflow);
    }
    if (qBoxes[2]) {
      drawField(fbPg, font, qfb.box3,          qBoxes[2].feedback,                    onOverflow);
      drawField(fbPg, font, qfb.box3HealingNo, qBoxes[2].healingNo,                   onOverflow);
      drawField(fbPg, font, qfb.box3Date,      formatDateIndian(qBoxes[2].date),      onOverflow);
    }
  }

  // ═══ PAGE 5 — Healer's Protocol Understanding ═══════════════════════════
  const p5Idx = firstFeedbackPageIdx + 1 + contSheets.length;
  const p5 = pg(p5Idx);
  const pt = PROTOCOL_TABLE;

  record.protocolRows.slice(0, pt.maxRows).forEach((row, i) => {
    const rowY = pt.firstRowY - i * pt.rowHeight;
    const drawProtoCell = (colX: number, val: string) => {
      if (!val || !val.trim()) return;
      drawField(
        p5,
        font,
        {
          page: 4,
          x: colX,
          y: rowY,
          maxWidth: pt.colWidth,
          maxHeight: pt.maxHeight,
          fontSize: pt.fontSize,
          minFontSize: 4.0,
          multiline: true,
          lineHeight: pt.fontSize * 1.18,
          align: 'left',
        },
        val,
        onOverflow,
      );
    };

    drawProtoCell(pt.col1_x, row.chakrasOrgansReason);
    drawProtoCell(pt.col2_x, row.cleansingColorsProperties);
    drawProtoCell(pt.col3_x, row.energisingColorsProperties);
  });

  // ═══ PAGE 6 — Healer's Additional Comments ══════════════════════════════
  const p6 = pg(p5Idx + 1);
  const ac = record.additionalComments;

  drawField(p6, font, PAGE6.additionalComments,  ac.healersAdditionalComments, onOverflow);
  drawField(p6, font, PAGE6.totalHealings,       ac.totalNoOfHealings, onOverflow);
  drawField(p6, font, PAGE6.lastHealingDate,     formatDateIndian(ac.lastHealingDate), onOverflow);
  drawField(p6, font, PAGE6.lastFeedbackDate,    formatDateIndian(ac.lastFeedbackDate), onOverflow);
  // Latest healer-profile signature image takes priority over per-record typed signature
  let drewHealerSig = false;
  if (healerSignatureImage) {
    try {
      drewHealerSig = await drawSignatureImageInBox(pdfDoc, p6, healerSignatureImage, PAGE6_HEALER_SIGNATURE_BOX, {
        horizontalStretch: 1.6,
        grayscale: true,
      });
    } catch {
      drewHealerSig = false;
    }
  }
  if (!drewHealerSig) {
    drawField(p6, font, PAGE6.signatureOfHealer, ac.signatureOfHealer, onOverflow);
  }

  // IS HEALING STILL CONTINUED? YES/NO
  if (ac.isHealingStillContinued === 'YES') drawCheck(p6, PAGE6.healingContinuedCheck.x, PAGE6.healingContinuedCheck.y, true, 1.25);
  if (ac.isHealingStillContinued === 'NO')  drawCheck(p6, PAGE6.healingContinuedNo.x,    PAGE6.healingContinuedNo.y,    true, 1.25);

  return pdfDoc.save();
}
