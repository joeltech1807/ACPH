/**
 * ACPH PDF Field Coordinate Map
 * ─────────────────────────────
 * All coordinates are in PDF-lib / pdfjs-dist coordinate space:
 *   origin = bottom-left corner of page
 *   y increases UPWARD
 * Page dimensions: 595.2 × 841.92 pt (A4)
 *
 * The "y" values here are baseline positions where text is drawn.
 * Field coordinates are calibrated from the page artwork. Text y values are
 * baselines and sit within the unprinted writing area below each label.
 */

export interface FieldSpec {
  page: number;        // 0-based page index
  x: number;          // left edge of text area (pt)
  y: number;          // baseline y for text (pt)
  maxWidth: number;   // available width (pt) – text is clipped/wrapped within this
  fontSize: number;   // font size for the drawn text
  multiline?: boolean;
  lineHeight?: number; // only for multiline fields
  maxLines?: number;   // only for multiline fields
  align?: 'left' | 'center'; // default 'left'
  minFontSize?: number;
}

// ─── PAGE 1 ──────────────────────────────────────────────────────────────────
// Calibrated using sample data positions (jyothi cj at y=745.92, age at y=718.43 etc.)

export const PAGE1: Record<string, FieldSpec> = {
  patientName:    { page: 0, x: 129.6,  y: 727.5, maxWidth: 145, fontSize: 9 },
  age:            { page: 0, x: 81.6,   y: 701.5, maxWidth: 24,  fontSize: 9 },
  email:          { page: 0, x: 56.23,  y: 683.0,  maxWidth: 240, fontSize: 9 },
  contact:        { page: 0, x: 56.23,  y: 658.5,  maxWidth: 240, fontSize: 9 },
  occupation:     { page: 0, x: 56.23,  y: 633.5,  maxWidth: 230, fontSize: 9 },
  addressLine1:   { page: 0, x: 316.54, y: 728.0,  maxWidth: 220, fontSize: 9 },
  addressLine2:   { page: 0, x: 316.54, y: 712.0,  maxWidth: 220, fontSize: 9 },
  city:           { page: 0, x: 316.54, y: 658.5,  maxWidth: 140, fontSize: 9 },
  state:          { page: 0, x: 316.54, y: 633.5,  maxWidth: 140, fontSize: 9 },
  zipCode:        { page: 0, x: 465.29, y: 633.5,  maxWidth: 70,  fontSize: 9 },
  medicalCondition: {
    page: 0, x: 56.23, y: 530.0, maxWidth: 290, fontSize: 9,
    multiline: true, lineHeight: 10.8, maxLines: 12, minFontSize: 7.5,
  },
  symptom1:       { page: 0, x: 378.52, y: 498.0,  maxWidth: 166, fontSize: 9, multiline: true, lineHeight: 10, maxLines: 2 },
  symptom2:       { page: 0, x: 378.52, y: 463.3,  maxWidth: 166, fontSize: 9, multiline: true, lineHeight: 10, maxLines: 2 },
  symptom3:       { page: 0, x: 378.52, y: 428.7,  maxWidth: 166, fontSize: 9, multiline: true, lineHeight: 10, maxLines: 2 },
  symptom4:       { page: 0, x: 378.52, y: 394.0,  maxWidth: 166, fontSize: 9, multiline: true, lineHeight: 10, maxLines: 2 },
  // Declarations: draw 'X' in the small checkbox square to the left of each line
  // Checkbox squares are approximately at x=55, y=307, 285, 253 (small box ~6pt)
  decl1Check:     { page: 0, x: 53.5,   y: 313.0,  maxWidth: 8,   fontSize: 8 },
  decl2Check:     { page: 0, x: 53.5,   y: 292.8,  maxWidth: 8,   fontSize: 8 },
  decl3Check:     { page: 0, x: 53.5,   y: 260.8,  maxWidth: 8,   fontSize: 8 },
  signaturePatient: { page: 0, x: 63.37, y: 195.0, maxWidth: 130,  fontSize: 9 },
  signatureDate:  { page: 0, x: 209.09, y: 195.0,  maxWidth: 100,  fontSize: 9 },
  nameOfHealer:   { page: 0, x: 323.69, y: 195.0,  maxWidth: 170,  fontSize: 9 },
  healingDetails: {
    page: 0, x: 56.23, y: 170.0, maxWidth: 380, fontSize: 9,
    multiline: true, lineHeight: 10.8, maxLines: 10, minFontSize: 7.5,
  },
  basicBookPageNo:  { page: 0, x: 452.92, y: 175.0, maxWidth: 85, fontSize: 8 },
  advancedBookPageNo:{ page: 0, x: 452.92, y: 130.0, maxWidth: 85, fontSize: 8 },
  psychotherapyPageNo:{ page: 0, x: 452.92, y: 85.0, maxWidth: 85, fontSize: 8 },
};

// Centers measured from the original printed selection outlines on page 1.
export const PAGE1_GENDER_MARKS = {
  M: { x: 119.2, y: 706.5 },
  F: { x: 143.5, y: 706.5 },
} as const;

export const PAGE1_MARITAL_MARKS = {
  SINGLE: { x: 180.5, y: 706.5 },
  MARRIED: { x: 219.5, y: 706.5 },
  OTHERS: { x: 261.0, y: 706.5 },
} as const;

// ─── PAGE 2 — SCANNING RESULTS ───────────────────────────────────────────────
// Column X centers for the 4 data columns (derived from header positions):
// EnergyBefore header x=171.87 → col center ~200
// EnergyAfter  header x=274.38 → col center ~300
// ActivBefore  header x=370.21 → col center ~398
// ActivAfter   header x=472.71 → col center ~500
// Row height = 24.76 pt (Basic=715.48, Sex=690.72 → diff=24.76)
// Text y = row_y + 8  (to sit inside the row cell, above baseline)

export const SCANNING_COL_X = {
  energyBefore:     195,  // center of "Before Healing" under ENERGY LEVEL
  energyAfter:      298,  // center of "After Healing"  under ENERGY LEVEL
  activationBefore: 395,  // center of "Before Healing" under ACTIVATION LEVEL
  activationAfter:  498,  // center of "After Healing"  under ACTIVATION LEVEL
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

export const SCANNING_FONT_SIZE = 7;
export const SCANNING_TEXT_Y_OFFSET = 8; // add this to row_y to get text baseline inside cell

/** page 2: healing number field */
export const PAGE2: Record<string, FieldSpec> = {
  healingNumber: { page: 1, x: 83.5, y: 782.0, maxWidth: 60, fontSize: 9 },
};

// ─── PAGES 3 & 4 — FEEDBACK FROM PATIENTS ───────────────────────────────────
// Symptom column X positions (name row y=740.58, scale row y=715.82):
// Sym1 name x=180.19, Sym2 name x=273.15, Sym3 name x=366.12, Sym4 name x=459.09
//
// Data rows start below the header (y=715.82). Each row is ~18 pt tall.
// Based on the form, rows start at y≈697 and go DOWN (y decreasing).
// The feedback table has ~15 data rows visible. Row spacing = 18.5 pt
// Row 1 y≈697, row 2 y≈678.5, ... row N = 697 - (N-1)*18.5
// Symptom column widths: each column ~89 pt wide

export const FEEDBACK_TABLE = {
  col_healingNo:  56.23,
  col_date:       105.81,
  col_sym1:       180.19,
  col_sym2:       273.15,
  col_sym3:       366.12,
  col_sym4:       459.09,
  firstRowY:      698.0,
  rowHeight:      18.5,
  maxRows:        15,
  colWidth:       89,
  fontSize:       8,
};

// Qualitative feedback boxes (3 boxes per page):
// Box layout (page 3): 
//   Box1 label at y=369.16  → data written from y≈355 downward
//   Box2 label at y=195.83  → data from y≈180 downward
//   Box3 label at y=369.16, x=279.35 → data from y≈355 downward
// Box dimensions approx: left-col width=215, right-col x=279, right-col width=255
// Each box is ~160 pt tall (the labels for bottom box labels at y=72)
export const QUAL_FEEDBACK_BOXES = (pageIdx: number) => ({
  box1: { page: pageIdx, x: 58.0, y: 358.0, maxWidth: 212, fontSize: 8, multiline: true, lineHeight: 9.5, maxLines: 12, minFontSize: 6.5 } as FieldSpec,
  box2: { page: pageIdx, x: 58.0, y: 183.0, maxWidth: 212, fontSize: 8, multiline: true, lineHeight: 9.5, maxLines: 10, minFontSize: 6.5 } as FieldSpec,
  box3: { page: pageIdx, x: 281.0, y: 358.0, maxWidth: 258, fontSize: 8, multiline: true, lineHeight: 9.5, maxLines: 12, minFontSize: 6.5 } as FieldSpec,
  box1HealingNo: { page: pageIdx, x: 56.23, y: 237.0, maxWidth: 55, fontSize: 8 } as FieldSpec,
  box1Date:      { page: pageIdx, x: 118.21, y: 237.0, maxWidth: 80, fontSize: 8 } as FieldSpec,
  box2HealingNo: { page: pageIdx, x: 56.23, y: 64.0, maxWidth: 55, fontSize: 8 } as FieldSpec,
  box2Date:      { page: pageIdx, x: 118.21, y: 64.0, maxWidth: 80, fontSize: 8 } as FieldSpec,
  box3HealingNo: { page: pageIdx, x: 279.35, y: 64.0, maxWidth: 55, fontSize: 8 } as FieldSpec,
  box3Date:      { page: pageIdx, x: 341.33, y: 64.0, maxWidth: 80, fontSize: 8 } as FieldSpec,
  sheetNo:       { page: pageIdx, x: 530.0, y: 785.0, maxWidth: 30, fontSize: 7 } as FieldSpec,
});

// ─── PAGE 5 — HEALER'S PROTOCOL UNDERSTANDING ────────────────────────────────
// 3 column table. Column X starts:
//   col1 (chakra/organ): x=55.42
//   col2 (cleansing):    x=220.36
//   col3 (energising):   x=386.78
// First data row y ≈ 684.83 (from sample "Solar Plexus" row).
// Subsequent rows: spacing ~18 pt (estimated from general form spacing)
export const PROTOCOL_TABLE = {
  col1_x: 56.0,
  col2_x: 220.0,
  col3_x: 386.0,
  col1_width: 158,
  col2_width: 160,
  col3_width: 160,
  firstRowY: 684.0,
  rowHeight: 49.4,
  maxRows: 12,
  fontSize: 8,
};

// ─── PAGE 6 — ADDITIONAL COMMENTS ────────────────────────────────────────────
export const PAGE6: Record<string, FieldSpec> = {
  additionalComments: {
    page: 5, x: 58.0, y: 775.0, maxWidth: 480, fontSize: 9,
    multiline: true, lineHeight: 10.8, maxLines: 54, minFontSize: 7.5,
  },
  totalHealings: { page: 5, x: 159.5, y: 101.5, maxWidth: 100, fontSize: 9 },
  // Centers of the original outlined YES and NO boxes, measured from page artwork.
  healingContinuedCheck: { page: 5, x: 481.0, y: 107.5, maxWidth: 10, fontSize: 7 },
  healingContinuedNo:    { page: 5, x: 520.0, y: 107.5, maxWidth: 10, fontSize: 7 },
  lastHealingDate:    { page: 5, x: 120.5, y: 52.0, maxWidth: 77, fontSize: 9 },
  lastFeedbackDate:   { page: 5, x: 300.0, y: 52.0, maxWidth: 96, fontSize: 9 },
  signatureOfHealer:  { page: 5, x: 489.5, y: 52.0, maxWidth: 55, fontSize: 9 },
};
