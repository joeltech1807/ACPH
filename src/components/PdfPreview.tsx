import React, { useCallback, useEffect, useRef, useState } from 'react';
import * as pdfjs from 'pdfjs-dist';
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, ZoomIn, ZoomOut } from 'lucide-react';
import { HealingRecord } from '../types/healingRecord';
import { exportToPdf } from '../export/exportPdf';
import { AcphLogo } from './AcphLogo';

pdfjs.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url,
).toString();

interface Props {
  record: HealingRecord;
  activePage?: number;
  onPageChange?: (page: number) => void;
  healerSignatureImage?: string | null;
}

const ZOOM_STEPS = [0.75, 1, 1.2, 1.5, 2] as const;

/** Renders the same overlaid PDF bytes that the export action downloads. */
export const PdfPreview: React.FC<Props> = ({ record, activePage = 1, onPageChange, healerSignatureImage }) => {
  const [pdfDoc, setPdfDoc] = useState<pdfjs.PDFDocumentProxy | null>(null);
  const [scale, setScale] = useState(1.2);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: pdfjs.PDFDocumentLoadingTask | undefined;
    setLoading(true);
    setError(null);
    setPdfDoc(null);
    exportToPdf(record, undefined, healerSignatureImage)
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
  }, [record, healerSignatureImage]);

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

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const toggleFullscreen = () => {
    const el = containerRef.current;
    if (!el) return;
    if (document.fullscreenElement) {
      void document.exitFullscreen?.();
    } else {
      void el.requestFullscreen?.();
    }
  };

  const pageCount = pdfDoc?.numPages ?? 6;
  const changePage = useCallback((next: number) => onPageChange?.(next), [onPageChange]);

  const stepZoom = (dir: -1 | 1) => {
    const idx = ZOOM_STEPS.findIndex((z) => z >= scale);
    const cur = idx === -1 ? ZOOM_STEPS.length - 1 : idx;
    const next = Math.max(0, Math.min(ZOOM_STEPS.length - 1, cur + dir));
    setScale(ZOOM_STEPS[next]);
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center gap-4 py-16 text-center acph-fade-in">
        <AcphLogo size="lg" className="acph-logo-pulse ring-1 ring-amber-700/15" />
        <div className="space-y-1">
          <p className="acph-heading text-sm font-bold text-[#0c1b2e]">Preparing ACPH Document Preview…</p>
          <p className="text-xs text-slate-500">Rendering official template pages and signatures</p>
        </div>
        <div className="h-1 w-40 overflow-hidden rounded-full bg-slate-200">
          <div className="acph-progress-bar h-full w-2/5 rounded-full bg-gradient-to-r from-[#0c1b2e] via-teal-700 to-[#0c1b2e]" />
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div role="alert" className="mx-auto max-w-md rounded-2xl border border-rose-200 bg-rose-50 p-6 text-center text-sm text-rose-800 shadow-xs">
        {error}
      </div>
    );
  }

  return (
    <div
      ref={containerRef}
      className={`flex w-full flex-col items-center gap-4 acph-enter ${isFullscreen ? 'bg-slate-200/95 p-4 overflow-auto' : ''}`}
    >
      {/* Premium Document Toolbar */}
      <div className="acph-card flex w-full max-w-4xl flex-wrap items-center justify-between gap-2 sm:gap-3 rounded-2xl px-3 sm:px-4 py-2.5">
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => changePage(activePage - 1)}
            disabled={activePage <= 1}
            className="acph-btn inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <ChevronLeft className="h-3.5 w-3.5" /> Prev
          </button>
          <span className="rounded-lg bg-slate-100 px-3 py-1.5 text-xs font-bold tabular-nums text-[#0c1b2e]">
            Page {activePage} of {pageCount}
          </span>
          <button
            type="button"
            onClick={() => changePage(activePage + 1)}
            disabled={activePage >= pageCount}
            className="acph-btn inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            Next <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => stepZoom(-1)}
            disabled={scale <= ZOOM_STEPS[0]}
            aria-label="Zoom out"
            className="acph-btn rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <ZoomOut className="h-3.5 w-3.5" />
          </button>
          <label className="sr-only" htmlFor="pdf-zoom-select">Zoom level</label>
          <select
            id="pdf-zoom-select"
            value={scale}
            onChange={(event) => setScale(Number(event.target.value))}
            className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs font-semibold text-slate-800"
          >
            {ZOOM_STEPS.map((value) => (
              <option key={value} value={value}>{Math.round(value * 100)}%</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => stepZoom(1)}
            disabled={scale >= ZOOM_STEPS[ZOOM_STEPS.length - 1]}
            aria-label="Zoom in"
            className="acph-btn rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-50 disabled:opacity-40"
          >
            <ZoomIn className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={toggleFullscreen}
            aria-label={isFullscreen ? 'Exit full screen' : 'Full screen preview'}
            title={isFullscreen ? 'Exit full screen' : 'Full screen preview'}
            className="acph-btn ml-1 rounded-lg border border-slate-200 bg-white p-1.5 text-slate-700 hover:bg-slate-50"
          >
            {isFullscreen ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Page Pill Selector */}
      <nav aria-label="Document pages" className="flex flex-wrap justify-center gap-1.5">
        {Array.from({ length: pageCount }, (_, index) => index + 1).map((page) => (
          <button
            key={page}
            type="button"
            onClick={() => changePage(page)}
            aria-current={page === activePage ? 'page' : undefined}
            className={`acph-btn min-w-[30px] rounded-lg border px-2 py-1 text-xs font-semibold tabular-nums ${
              page === activePage
                ? 'border-[#0c1b2e] bg-[#0c1b2e] text-white shadow-xs'
                : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300 hover:text-slate-900'
            }`}
          >
            {page}
          </button>
        ))}
      </nav>

      {/* Elevated A4 Sheet Frame (PDF bytes & template 100% untouched) */}
      <div className="max-w-full overflow-auto rounded-sm bg-white ring-1 ring-slate-900/10 shadow-[0_24px_60px_-20px_rgba(12,27,46,0.28)]">
        <canvas ref={canvasRef} className="block" />
      </div>
    </div>
  );
};

export default PdfPreview;
