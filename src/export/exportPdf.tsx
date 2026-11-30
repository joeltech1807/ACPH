import { createRoot } from 'react-dom/client';
import html2canvas from 'html2canvas';
import { jsPDF } from 'jspdf';
import { HealingRecord } from '../types/healingRecord';
import { DocumentPreview } from '../components/DocumentPreview';

/**
 * Export the same semantic HTML pages shown in DocumentPreview. Table rows stay
 * unified while they wrap; no template background or independently positioned
 * text is used to create the PDF.
 */
export async function exportToPdf(record: HealingRecord, _onOverflow?: (warning: string) => void): Promise<Uint8Array> {
  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  Object.assign(host.style, {
    position: 'fixed',
    left: '-10000px',
    top: '0',
    width: '852px',
    background: '#ffffff',
    pointerEvents: 'none',
    zIndex: '-1',
  });
  document.body.appendChild(host);

  const root = createRoot(host);
  try {
    root.render(
      <DocumentPreview
        record={record}
        onBack={() => undefined}
        onEdit={() => undefined}
        onExportPdf={() => undefined}
        onExportDocx={() => undefined}
        isExporting={false}
      />,
    );

    await document.fonts?.ready;
    await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));

    const pages = Array.from(host.querySelectorAll<HTMLElement>('.print-page'));
    if (pages.length === 0) throw new Error('The structured document preview contains no pages.');
    pages.forEach((page, index) => { page.id = `pdf-export-page-${index + 1}`; });

    const capturePage = (page: HTMLElement) => html2canvas(page, {
        backgroundColor: '#ffffff',
        scale: 2,
        useCORS: true,
        logging: false,
        windowWidth: 852,
        onclone: (clonedDocument) => {
          // Tailwind v4 uses OKLCH tokens; html2canvas currently expects RGB
          // colors. Resolve those tokens through the browser's own CSS parser.
          const colorProperties = [
            'color', 'backgroundColor', 'borderTopColor', 'borderRightColor',
            'borderBottomColor', 'borderLeftColor', 'outlineColor',
            'textDecorationColor', 'fill', 'stroke',
          ] as const;
          const clonedPage = clonedDocument.getElementById(page.id);
          if (!clonedPage) return;
          for (const element of [clonedPage, ...clonedPage.querySelectorAll<HTMLElement>('*')]) {
            const computed = clonedDocument.defaultView?.getComputedStyle(element);
            if (!computed) continue;
            for (const property of colorProperties) {
              const value = computed[property];
              if (!value.includes('oklch(') && !value.includes('oklab(')) continue;
              element.style[property] = property === 'backgroundColor'
                ? '#f8fafc'
                : property === 'color' || property === 'outlineColor' || property === 'textDecorationColor'
                  ? '#0f172a'
                  : '#334155';
            }
            element.style.boxShadow = 'none';
          }
        },
      });

    // Capture each complete flow-layout page. A taller page gets a taller PDF
    // page, keeping all wrapped content legible instead of clipping or shrinking it.
    const firstCanvas = await capturePage(pages[0]);
    const pageWidth = 595.28;
    const a4Height = 841.89;
    const firstHeight = Math.max(a4Height, pageWidth * firstCanvas.height / firstCanvas.width);
    const pdf = new jsPDF({ orientation: 'portrait', unit: 'pt', format: [pageWidth, firstHeight], compress: true });
    pdf.addImage(firstCanvas.toDataURL('image/png'), 'PNG', 0, 0, pageWidth, firstHeight, undefined, 'FAST');

    for (const page of pages.slice(1)) {
      const canvas = await capturePage(page);
      const pageHeight = Math.max(a4Height, pageWidth * canvas.height / canvas.width);
      pdf.addPage([pageWidth, pageHeight], 'portrait');
      pdf.addImage(canvas.toDataURL('image/png'), 'PNG', 0, 0, pageWidth, pageHeight, undefined, 'FAST');
    }

    return new Uint8Array(pdf.output('arraybuffer'));
  } finally {
    root.unmount();
    host.remove();
  }
}
