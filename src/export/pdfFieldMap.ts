/**
 * ACPH PDF Field Coordinate Map
 * ─────────────────────────────
 * All coordinates are in PDF-lib / pdfjs-dist coordinate space:
 *   origin = bottom-left corner of page
 *   y increases UPWARD
 * Page dimensions: 595.2 × 841.92 pt (A4)
 *
 * Every field's x, y, maxWidth, and maxHeight are derived from the exact
 * vector container bounds of `public/acph-template.pdf` with inner padding
 * (>= 5–7 pt on each side) so text stays strictly inside its container.
 */

export interface FieldSpec {
  page: number;        // 0-based page index
  x: number;           // left edge of padded text area (pt)
  y: number;           // first-line baseline y inside padded area (pt)
  maxWidth: number;    // padded inner width (pt)
  maxHeight?: number;  // padded inner height (pt) — caps vertical extent
  fontSize: number;    // preferred starting font size (pt)
  minFontSize?: number;// lowest dynamic font size before clamping/warning
  multiline?: boolean;
  lineHeight?: number; // preferred line height at `fontSize` (scales down proportionally)
  maxLines?: number;   // optional hard line cap
  align?: 'left' | 'center';
}

// ─── PAGE 1 ──────────────────────────────────────────────────────────────────
export const PAGE1: Record<string, FieldSpec> = {
  patientName:    { page: 0, x: 56.5,   y: 727.5, maxWidth: 222.0, maxHeight: 16.0, fontSize: 9, align: 'left' },
  age:            { page: 0, x: 54.5,   y: 702.0, maxWidth: 44.5,  maxHeight: 16.0, fontSize: 9, align: 'center' },
  email:          { page: 0, x: 56.5,   y: 677.5, maxWidth: 222.0, maxHeight: 16.0, fontSize: 9, align: 'left' },
  contact:        { page: 0, x: 56.5,   y: 652.8, maxWidth: 222.0, maxHeight: 16.0, fontSize: 9, align: 'left' },
  occupation:     { page: 0, x: 56.5,   y: 628.0, maxWidth: 222.0, maxHeight: 16.0, fontSize: 9, align: 'left' },
  address:        {
    page: 0, x: 316.5, y: 726.0, maxWidth: 222.0, maxHeight: 52.0,
    fontSize: 9, minFontSize: 5.0, multiline: true, lineHeight: 11.5, align: 'left',
  },
  city:           { page: 0, x: 316.5,  y: 652.8, maxWidth: 222.0, maxHeight: 16.0, fontSize: 9, align: 'left' },
  state:          { page: 0, x: 316.5,  y: 628.0, maxWidth: 136.0, maxHeight: 16.0, fontSize: 9, align: 'left' },
  zipCode:        { page: 0, x: 464.5,  y: 628.0, maxWidth: 75.0,  maxHeight: 16.0, fontSize: 9, align: 'center' },
  medicalCondition: {
    page: 0, x: 56.5, y: 530.0, maxWidth: 283.5, maxHeight: 120.0,
    fontSize: 9, minFontSize: 4.5, multiline: true, lineHeight: 11.0, align: 'left',
  },
  symptom1:       { page: 0, x: 378.5, y: 497.5, maxWidth: 160.0, maxHeight: 21.0, fontSize: 9, minFontSize: 5.0, multiline: true, lineHeight: 10.0, align: 'left' },
  symptom2:       { page: 0, x: 378.5, y: 462.8, maxWidth: 160.0, maxHeight: 21.0, fontSize: 9, minFontSize: 5.0, multiline: true, lineHeight: 10.0, align: 'left' },
  symptom3:       { page: 0, x: 378.5, y: 428.2, maxWidth: 160.0, maxHeight: 21.0, fontSize: 9, minFontSize: 5.0, multiline: true, lineHeight: 10.0, align: 'left' },
  symptom4:       { page: 0, x: 378.5, y: 393.5, maxWidth: 160.0, maxHeight: 21.0, fontSize: 9, minFontSize: 5.0, multiline: true, lineHeight: 10.0, align: 'left' },
  decl1Check:     { page: 0, x: 53.5,  y: 313.0, maxWidth: 8,     fontSize: 8 },
  decl2Check:     { page: 0, x: 53.5,  y: 292.8, maxWidth: 8,     fontSize: 8 },
  decl3Check:     { page: 0, x: 53.5,  y: 260.8, maxWidth: 8,     fontSize: 8 },
  // Left signature/date area [50..295, 192..244] holds uploaded patient signature image.
  // Right line [317.04..552.56, y=210.48] has "NAME OF THE HEALER" up to x=393.46; name sits ABOVE the line.
  nameOfHealer:   { page: 0, x: 396.0, y: 213.5, maxWidth: 154.0, maxHeight: 16.0, fontSize: 9, align: 'center' },
  healingDetails: {
    page: 0, x: 56.5, y: 170.0, maxWidth: 358.0, maxHeight: 104.0,
    fontSize: 9, minFontSize: 4.5, multiline: true, lineHeight: 11.0, align: 'left',
  },
  basicBookPageNo:    { page: 0, x: 452.5, y: 161.0, maxWidth: 87.0, maxHeight: 28.0, fontSize: 9, align: 'center' },
  advancedBookPageNo: { page: 0, x: 452.5, y: 115.6, maxWidth: 87.0, maxHeight: 28.0, fontSize: 9, align: 'center' },
  psychotherapyPageNo:{ page: 0, x: 452.5, y: 70.2,  maxWidth: 87.0, maxHeight: 28.0, fontSize: 9, align: 'center' },
};

// Centers measured from the original printed selection outlines on page 1.
export const PAGE1_GENDER_MARKS = {
  M: { x: 119.2, y: 706.5 },
  F: { x: 143.5, y: 706.5 },
} as const;

export const PAGE1_MARITAL_MARKS = {
  SINGLE:  { x: 180.5, y: 706.5 },
  MARRIED: { x: 219.5, y: 706.5 },
  OTHERS:  { x: 261.0, y: 706.5 },
} as const;

// ─── PAGE 2 — SCANNING RESULTS ───────────────────────────────────────────────
// Exact column centers inside [148.75..247.92..347.08..446.25..545.42] (width 99.17 pt each)
export const SCANNING_COL_X = {
  energyBefore:     198.33,
  energyAfter:      297.50,
  activationBefore: 396.67,
  activationAfter:  495.83,
};

export const SCANNING_ROWS: Record<string, number> = {
  // Major Chakras
  basic:            715.48,
  sex:              690.72,
  navel:            665.96,
  mengMein:         641.20,
  frontSpleen:      616.44,
  backSpleen:       591.68,
  frontSolarPlexus: 566.92,
  backSolarPlexus:  542.16,
  frontHeart:       517.40,
  backHeart:        492.64,
  throat:           467.88,
  ajna:             443.12,
  forehead:         418.36,
  crown:            393.60,
  // Minor Chakras
  backHead:         368.84,
  leftTemple:       344.06,
  rightTemple:      319.30,
  leftJaw:          294.54,
  rightJaw:         269.78,
  secondaryThroat:  245.02,
  leftHand:         220.26,
  rightHand:        195.50,
  leftSole:         170.74,
  rightSole:        145.98,
  perineum:         121.22,
};

export const SCANNING_ORGAN_MINI_ROWS = [96.46, 71.70] as const;
export const SCANNING_ORGAN_NAME_SPEC = { x: 58.0, maxWidth: 85.0, fontSize: 7.5 };

export const SCANNING_FONT_SIZE = 7.5;
export const SCANNING_TEXT_Y_OFFSET = 1.5;

/** page 2: healing number box [49.58..89.58, 748.48..788.48], label "NUMBER" down to y=777 */
export const PAGE2: Record<string, FieldSpec> = {
  healingNumber: { page: 1, x: 53.5, y: 760.0, maxWidth: 32.0, maxHeight: 20.0, fontSize: 10, align: 'center' },
};

// ─── PAGES 3 & 4 — FEEDBACK FROM PATIENTS ───────────────────────────────────
// Exact table bounds: [49.58..545.42, 420.95..718.08], 12 rows of 24.76 pt each.
// Column dividers: 49.58 | 99.17 | 173.54 | 266.51 | 359.48 | 452.45 | 545.42
export const FEEDBACK_TABLE = {
  col_healingNo:  { x: 53.5,  w: 41.5 }, // inside 49.58..99.17
  col_date:       { x: 103.5, w: 66.0 }, // inside 99.17..173.54
  col_sym1:       { x: 178.5, w: 83.0 }, // inside 173.54..266.51
  col_sym2:       { x: 271.5, w: 83.0 }, // inside 266.51..359.48
  col_sym3:       { x: 364.5, w: 83.0 }, // inside 359.48..452.45
  col_sym4:       { x: 457.5, w: 83.0 }, // inside 452.45..545.42
  symptomHeaderY: 727.5,
  firstRowY:      702.5,
  rowHeight:      24.76,
  maxRows:        12,
  fontSize:       8.5,
};

// Exact qualitative box bounds from vector artwork:
// Box 1 (upper-left): [49.58..247.92, 222.85..371.42], sub-bar [222.85..247.61] split at x=111.56
// Box 2 (lower-left): [49.58..247.92, 49.52..198.09],  sub-bar [49.52..74.28]   split at x=111.56
// Box 3 (right):      [272.71..545.42, 49.52..371.42], sub-bar [49.52..74.28]   split at x=334.69 (e.g. printed y<=111)
// Sheet No. box:      [485.42..545.42, 762.53..787.29], label y=784.06..790.53
export const QUAL_FEEDBACK_BOXES = (pageIdx: number) => ({
  box1: {
    page: pageIdx, x: 56.0, y: 356.0, maxWidth: 185.5, maxHeight: 102.0,
    fontSize: 8.5, minFontSize: 4.5, multiline: true, lineHeight: 10.5, align: 'left',
  } as FieldSpec,
  box2: {
    page: pageIdx, x: 56.0, y: 182.5, maxWidth: 185.5, maxHeight: 102.5,
    fontSize: 8.5, minFontSize: 4.5, multiline: true, lineHeight: 10.5, align: 'left',
  } as FieldSpec,
  box3: {
    page: pageIdx, x: 279.0, y: 356.0, maxWidth: 260.0, maxHeight: 238.0,
    fontSize: 8.5, minFontSize: 4.5, multiline: true, lineHeight: 10.5, align: 'left',
  } as FieldSpec,
  box1HealingNo: { page: pageIdx, x: 54.0,  y: 231.5, maxWidth: 53.0,  maxHeight: 14.0, fontSize: 8.5, align: 'center' } as FieldSpec,
  box1Date:      { page: pageIdx, x: 117.0, y: 231.5, maxWidth: 125.0, maxHeight: 14.0, fontSize: 8.5, align: 'center' } as FieldSpec,
  box2HealingNo: { page: pageIdx, x: 54.0,  y: 58.2,  maxWidth: 53.0,  maxHeight: 14.0, fontSize: 8.5, align: 'center' } as FieldSpec,
  box2Date:      { page: pageIdx, x: 117.0, y: 58.2,  maxWidth: 125.0, maxHeight: 14.0, fontSize: 8.5, align: 'center' } as FieldSpec,
  box3HealingNo: { page: pageIdx, x: 277.0, y: 58.2,  maxWidth: 53.0,  maxHeight: 14.0, fontSize: 8.5, align: 'center' } as FieldSpec,
  box3Date:      { page: pageIdx, x: 340.0, y: 58.2,  maxWidth: 199.0, maxHeight: 14.0, fontSize: 8.5, align: 'center' } as FieldSpec,
  sheetNo:       { page: pageIdx, x: 490.4, y: 770.8, maxWidth: 50.0,  maxHeight: 16.0, fontSize: 10,  align: 'center' } as FieldSpec,
});

// ─── PAGE 5 — HEALER'S PROTOCOL UNDERSTANDING ────────────────────────────────
// Column dividers: 49.58 | 214.86 | 380.14 | 545.42 (165.28 pt each)
// Row 0 [693.32..742.84] holds header + example; 13 blank data rows [49.52..693.32] of 49.52 pt each
export const PROTOCOL_TABLE = {
  col1_x:     55.5,
  col2_x:     220.8,
  col3_x:     386.1,
  colWidth:   153.5, // ~6 pt padding on both sides inside 165.28 pt col
  firstRowY:  681.0,
  rowHeight:  49.52,
  maxHeight:  38.0,  // stays strictly inside 49.52 pt row height with top/bottom padding
  maxRows:    13,
  fontSize:   8.5,
};

// ─── PAGE 6 — ADDITIONAL COMMENTS ────────────────────────────────────────────
export const PAGE6: Record<string, FieldSpec> = {
  additionalComments: {
    page: 5, x: 56.5, y: 777.0, maxWidth: 482.0, maxHeight: 622.0,
    fontSize: 9, minFontSize: 4.5, multiline: true, lineHeight: 11.2, align: 'left',
  },
  totalHealings: { page: 5, x: 54.0, y: 107.2, maxWidth: 214.0, maxHeight: 16.0, fontSize: 10, align: 'center' },
  // Left interior space of the original outlined YES and NO boxes (clear of "YES"/"NO" text).
  healingContinuedCheck: { page: 5, x: 470.1, y: 111.45, maxWidth: 10, fontSize: 7 },
  healingContinuedNo:    { page: 5, x: 509.0, y: 111.45, maxWidth: 10, fontSize: 7 },
  lastHealingDate:    { page: 5, x: 120.5, y: 52.0, maxWidth: 77.0, maxHeight: 14.0, fontSize: 9, align: 'center' },
  lastFeedbackDate:   { page: 5, x: 301.0, y: 52.0, maxWidth: 71.0, maxHeight: 14.0, fontSize: 9, align: 'center' },
  signatureOfHealer:  { page: 5, x: 491.0, y: 52.0, maxWidth: 54.0, maxHeight: 14.0, fontSize: 9, align: 'center' },
};

// Open area directly above the printed "SIGNATURE OF THE HEALER" line & label (y=46.29..52.75)
// and below the "IS THE HEALING STILL CONTINUED?" YES/NO box (y=99.05..123.81), clear of LAST FEEDBACK DATE (x<=372).
export const PAGE6_HEALER_SIGNATURE_BOX = {
  x: 398.0,
  y: 53.5,
  width: 146.0,
  height: 41.0,
};
