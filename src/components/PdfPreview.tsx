import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist';
import { HealingRecord } from '../types/healingRecord';
import { exportToPdf } from '../export/exportPdf';

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

interface Props {
  record: HealingRecord;
  activePage?: number;
  onPageChange?: (page: number) => void;
}

/** Renders the same overlaid PDF bytes that the export action downloads. */
export const PdfPreview: React.FC<Props> = ({ record, activePage = 1, onPageChange }) => {
  const [pdfDoc, setPdfDoc] = useState<pdfjs.PDFDocumentProxy | null>(null);
  const [scale, setScale] = useState(1.2);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [overflowWarnings, setOverflowWarnings] = useState<string[]>([]);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  const recordOverflow = useCallback((warning: string) => {
    setOverflowWarnings((previous) => previous.includes(warning) ? previous : [...previous, warning]);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: pdfjs.PDFDocumentLoadingTask | undefined;
    setLoading(true);
    setError(null);
    setOverflowWarnings([]);
    setPdfDoc(null);
    exportToPdf(record, recordOverflow)
      .then((bytes) => {
        if (!cancelled) loadingTask = pdfjs.getDocument({ data: bytes });
        return loadingTask?.promise;
      })
      .then((doc) => {
        if (!cancelled && doc) setPdfDoc(doc);
      })
      .catch((reason: unknown) => {
        if (!cancelled) setError(`Failed to render the ACPH document: ${String(reason)}`);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
      void loadingTask?.destroy();
    };
  }, [record, recordOverflow]);

  useEffect(() => {
    if (!pdfDoc || !canvasRef.current) return;
    let cancelled = false;
    let renderTask: pdfjs.RenderTask | undefined;
    (async () => {
      try {
        const page = await pdfDoc.getPage(activePage);
        if (cancelled || !canvasRef.current) return;
        const viewport = page.getViewport({ scale });
        const canvas = canvasRef.current;
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        const context = canvas.getContext('2d');
        if (!context) throw new Error('Canvas rendering is unavailable');
        renderTask = page.render({ canvasContext: context, viewport, canvas });
        await renderTask.promise;
      } catch (reason) {
        if (!cancelled) setError(String(reason));
      }
    })();
    return () => {
      cancelled = true;
      renderTask?.cancel();
    };
  }, [pdfDoc, activePage, scale]);

  const pageCount = pdfDoc?.numPages ?? 6;
  const changePage = useCallback((next: number) => onPageChange?.(next), [onPageChange]);

  if (loading) return <div className="p-10 text-center text-sm text-gray-500">Preparing original document preview…</div>;
  if (error) return <div role="alert" className="p-6 text-center text-sm text-red-700">{error}</div>;

  return (
    <div className="flex w-full flex-col items-center gap-3">
      <div className="flex w-full max-w-3xl items-center gap-3 rounded-lg border border-gray-200 bg-white px-4 py-2 shadow-sm">
        <button type="button" onClick={() => changePage(activePage - 1)} disabled={activePage <= 1} className="rounded border px-3 py-1 text-sm disabled:opacity-40">← Prev</button>
        <span className="flex-1 text-center text-sm">Page {activePage} of {pageCount}</span>
        <button type="button" onClick={() => changePage(activePage + 1)} disabled={activePage >= pageCount} className="rounded border px-3 py-1 text-sm disabled:opacity-40">Next →</button>
        <label className="flex items-center gap-2 text-xs text-gray-600">Zoom
          <select value={scale} onChange={(event) => setScale(Number(event.target.value))} className="rounded border px-2 py-1">
            {[0.75, 1, 1.2, 1.5, 2].map((value) => <option key={value} value={value}>{Math.round(value * 100)}%</option>)}
          </select>
        </label>
      </div>
      {overflowWarnings.length > 0 && (
        <div role="alert" aria-live="polite" className="w-full max-w-3xl rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-950">
          <p className="font-semibold">Some entries exceed their original writing areas.</p>
          <ul className="mt-1 list-disc pl-5">
            {overflowWarnings.map((warning) => <li key={warning}>{warning}</li>)}
          </ul>
        </div>
      )}
      <nav aria-label="Document pages" className="flex flex-wrap justify-center gap-1">
        {Array.from({ length: pageCount }, (_, index) => index + 1).map((page) => (
          <button key={page} type="button" onClick={() => changePage(page)} aria-current={page === activePage ? 'page' : undefined} className={`rounded border px-2 py-1 text-xs ${page === activePage ? 'border-blue-600 bg-blue-600 text-white' : 'border-gray-300 bg-white text-gray-700'}`}>{page}</button>
        ))}
      </nav>
      <div className="max-w-full overflow-auto border border-gray-300 shadow-lg">
        <canvas ref={canvasRef} className="block" />
      </div>
    </div>
  );
};

export default PdfPreview;
