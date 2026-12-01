import { PDFFont } from 'pdf-lib';

/**
 * Normalizes characters outside WinAnsi so pdf-lib's StandardFonts never throw.
 */
export function toWinAnsiSafe(input: string): string {
  if (!input) return '';
  return input
    .replace(/[\u2018\u2019\u201A]/g, "'")
    .replace(/[\u201C\u201D\u201E]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2026/g, '...')
    .replace(/\u2022/g, '*')
    .replace(/\u2192/g, '->')
    .replace(/\u2610/g, '[ ]')
    .replace(/\u2611|\u2713|\u2714/g, '[X]')
    .replace(/[^\x09\x0A\x0D\x20-\x7E\xA0-\xFF]/g, '?');
}

/**
 * Formats date strings into Indian dd/mm/yyyy format for the ACPH template.
 * Converts yyyy-mm-dd, yyyy/mm/dd, and dd-mm-yyyy to dd/mm/yyyy.
 */
export function formatDateIndian(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const iso = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/.exec(trimmed);
  if (iso) {
    const [, yyyy, mm, dd] = iso;
    return `${dd.padStart(2, '0')}/${mm.padStart(2, '0')}/${yyyy}`;
  }
  const dmy = /^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/.exec(trimmed);
  if (dmy) {
    const [, dd, mm, yyyy] = dmy;
    return `${dd.padStart(2, '0')}/${mm.padStart(2, '0')}/${yyyy}`;
  }
  return trimmed;
}

/**
 * Word-wraps text into lines that fit within `maxWidth` using the supplied PDFFont.
 */
export function wrapTextLines(
  rawText: string,
  font: PDFFont,
  fontSize: number,
  maxWidth: number
): string[] {
  const safe = toWinAnsiSafe(rawText).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  if (!safe) return [];

  const paragraphs = safe.split('\n');
  const result: string[] = [];

  for (const para of paragraphs) {
    if (para === '') {
      result.push('');
      continue;
    }

    const words = para.split(/(\s+)/);
    let currentLine = '';

    for (const token of words) {
      if (!token) continue;
      const candidate = currentLine + token;
      const width = font.widthOfTextAtSize(candidate.trimEnd(), fontSize);

      if (width <= maxWidth || currentLine === '') {
        if (font.widthOfTextAtSize(candidate, fontSize) <= maxWidth) {
          currentLine = candidate;
        } else if (currentLine === '') {
          // Single token wider than maxWidth: break by character
          let chunk = '';
          for (const ch of token) {
            if (font.widthOfTextAtSize(chunk + ch, fontSize) > maxWidth && chunk.length > 0) {
              result.push(chunk);
              chunk = ch;
            } else {
              chunk += ch;
            }
          }
          currentLine = chunk;
        } else {
          result.push(currentLine.trimEnd());
          currentLine = token.trimStart();
        }
      } else {
        result.push(currentLine.trimEnd());
        currentLine = token.trimStart();
      }
    }

    if (currentLine.trimEnd().length > 0) {
      result.push(currentLine.trimEnd());
    }
  }

  return result;
}

