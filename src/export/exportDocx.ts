import { Document, ImageRun, PageBreak, Packer, Paragraph, SectionType } from 'docx';
import * as pdfjs from 'pdfjs-dist';
import { HealingRecord } from '../types/healingRecord';
import { exportToPdf } from './exportPdf';

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

const PAGE_WIDTH_EMU = 7_558_800;
const PAGE_HEIGHT_EMU = 10_692_000;
const PAGE_WIDTH_PX = 794;
const PAGE_HEIGHT_PX = 1123;

async function renderPage(pdf: pdfjs.PDFDocumentProxy, pageNumber: number): Promise<ArrayBuffer> {
  const page = await pdf.getPage(pageNumber);
  const viewport = page.getViewport({ scale: 2 });
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas rendering is unavailable');
  await page.render({ canvasContext: context, viewport, canvas }).promise;
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob((result) => result ? resolve(result) : reject(new Error('Could not render DOCX page')), 'image/png');
  });
  return blob.arrayBuffer();
}

/**
 * Word export uses the completed original-template PDF as six full-page backgrounds.
 * PDF remains the editable, authoritative export; DOCX preserves the same page artwork.
 */
export async function exportToDocx(record: HealingRecord): Promise<Blob> {
  const filledPdf = await exportToPdf(record);
  const pdf = await pdfjs.getDocument({ data: filledPdf }).promise;
  if (pdf.numPages !== 6) throw new Error(`Expected six ACPH pages, received ${pdf.numPages}`);

  const children: Paragraph[] = [];
  for (let page = 1; page <= pdf.numPages; page += 1) {
    const image = await renderPage(pdf, page);
    children.push(new Paragraph({
      children: [new ImageRun({
        data: image,
        type: 'png',
        transformation: { width: PAGE_WIDTH_PX, height: PAGE_HEIGHT_PX },
      })],
      spacing: { before: 0, after: 0, line: 1 },
    }));
    if (page < pdf.numPages) children.push(new Paragraph({ children: [new PageBreak()] }));
  }

  const document = new Document({
    sections: [{
      properties: {
        type: SectionType.CONTINUOUS,
        page: {
          size: { width: PAGE_WIDTH_EMU, height: PAGE_HEIGHT_EMU },
          margin: { top: 0, right: 0, bottom: 0, left: 0, header: 0, footer: 0 },
        },
      },
      children,
    }],
  });
  return Packer.toBlob(document);
}
