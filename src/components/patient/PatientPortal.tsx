import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { CheckCircle2, ClipboardList, Clock, Download, Eye, FileText, Home, LogOut, RefreshCw, Save, User } from 'lucide-react';
import { ApiError, recordsApi, type AuthUser, type RecordEnvelope } from '../../api/client';
import type { HealingRecord } from '../../types/healingRecord';
import { getRecordProgress } from '../../utils/recordFactory';
import { Section1PatientDetails } from '../sections/Section1PatientDetails';
import { FeedbackSheetEditor } from '../sections/FeedbackSheetEditor';
import { Section4ContinuationSheets } from '../sections/Section4ContinuationSheets';
import { PdfPreview } from '../PdfPreview';
import { FloatingTextToolbar } from '../FloatingTextToolbar';
import { exportToPdf } from '../../export/exportPdf';
import { downloadBlob, sanitizeFilename } from '../../utils/download';

interface PatientPortalProps {
  user: AuthUser;
  onLogout: () => void;
}

type PatientTab = 'home' | 'details' | 'feedback1' | 'feedback2' | 'preview';

export const PatientPortal: React.FC<PatientPortalProps> = ({ user, onLogout }) => {
  const [envelope, setEnvelope] = useState<RecordEnvelope | null>(null);
  const [record, setRecord] = useState<HealingRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<PatientTab>('home');
  const [previewPage, setPreviewPage] = useState(1);
  const [saveState, setSaveState] = useState<'idle' | 'pending' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [exporting, setExporting] = useState(false);

  const dirtyRef = useRef(false);
  const savingRef = useRef(false);
  const editSeqRef = useRef(0);
  const saveTimerRef = useRef<number | null>(null);
  const latestRecordRef = useRef<HealingRecord | null>(null);
  const latestRecordIdRef = useRef<string | null>(null);
  const latestVersionRef = useRef<number>(1);

  const loadMyRecord = useCallback(async (silent = false) => {
    if (!silent) setLoading(true);
    if (!silent) setLoadError('');
    try {
      const mine = await recordsApi.getMyPatientRecord();
      if (!dirtyRef.current && !savingRef.current) {
        setEnvelope(mine);
        setRecord(mine.record);
        latestRecordRef.current = mine.record;
        latestRecordIdRef.current = mine.meta.id;
        latestVersionRef.current = mine.meta.version;
      } else if (!latestRecordIdRef.current) {
        latestRecordIdRef.current = mine.meta.id;
      }
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.code === 'SESSION_MISMATCH')) {
        setSaveState('error');
        setSaveError(err.message);
        if (!silent) setLoadError(err.message);
        return;
      }
      if (err instanceof ApiError && err.status === 404) {
        setEnvelope(null);
        setRecord(null);
      }
      if (!silent) setLoadError(err instanceof Error ? err.message : 'Could not load your record.');
    } finally {
      if (!silent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadMyRecord(false);
    const interval = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !dirtyRef.current && !savingRef.current) void loadMyRecord(true);
    }, 10000);
    return () => {
      window.clearInterval(interval);
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
    };
  }, [loadMyRecord]);

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (dirtyRef.current || savingRef.current) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, []);

  const flushSave = useCallback(async () => {
    const rec = latestRecordRef.current;
    const recordId = latestRecordIdRef.current || rec?.id;
    if (!rec || !recordId || !dirtyRef.current || savingRef.current) return;
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const sentSeq = editSeqRef.current;
    savingRef.current = true;
    setSaveState('saving');
    setSaveError('');
    try {
      const saved = await recordsApi.update(recordId, { ...rec, id: recordId }, latestVersionRef.current);
      latestRecordIdRef.current = saved.meta.id;
      latestVersionRef.current = saved.meta.version;
      setEnvelope(saved);
      if (editSeqRef.current === sentSeq) {
        dirtyRef.current = false;
        setRecord(saved.record);
        latestRecordRef.current = saved.record;
        setSaveState('saved');
      } else {
        // Newer edits arrived while the previous PUT was in flight; schedule a follow-up save without clobbering user input.
        dirtyRef.current = true;
        saveTimerRef.current = window.setTimeout(() => void flushSave(), 600);
      }
    } catch (err) {
      setSaveState('error');
      setSaveError(err instanceof Error ? err.message : 'Save failed.');
    } finally {
      savingRef.current = false;
    }
  }, []);

  const updateRecord = useCallback((updater: (prev: HealingRecord) => HealingRecord) => {
    setRecord((prev) => {
      if (!prev) return prev;
      const next = updater(prev);
      editSeqRef.current += 1;
      latestRecordRef.current = next;
      dirtyRef.current = true;
      setSaveState('pending');
      setSaveError('');
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => void flushSave(), 1200);
      return next;
    });
  }, [flushSave]);

  const handleDownloadPdf = async () => {
    if (!record) return;
    setExporting(true);
    try {
      if (dirtyRef.current) await flushSave();
      const target = latestRecordRef.current ?? record;
      const bytes = await exportToPdf(target);
      const base = sanitizeFilename(target.patientSection.patientName || 'ACPH_Healing_Sheet');
      downloadBlob(new Blob([bytes.buffer as ArrayBuffer], { type: 'application/pdf' }), `${base}_ACPH_Sheet.pdf`);
    } finally {
      setExporting(false);
    }
  };

  const progress = useMemo(() => (record ? getRecordProgress(record) : null), [record]);

  if (loading) {
    return <div className="min-h-[100dvh] grid place-items-center bg-slate-50 text-sm text-slate-600">Loading your Patient Portal…</div>;
  }

  if (loadError || !record || !envelope) {
    return (
      <div className="min-h-[100dvh] grid place-items-center bg-slate-50 p-4">
        <div className="max-w-md rounded-xl border border-slate-200 bg-white p-6 text-center space-y-3">
          <p className="text-sm font-semibold text-slate-900">{loadError || 'No patient record is linked to this account yet.'}</p>
          <p className="text-xs text-slate-600">Please contact your assigned healer for assistance.</p>
          <button type="button" onClick={onLogout} className="rounded-md bg-slate-900 px-4 py-2 text-xs font-semibold text-white">Sign Out</button>
        </div>
      </div>
    );
  }

  const tabs: Array<{ id: PatientTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'home', label: 'Overview', icon: Home },
    { id: 'details', label: 'My Details', icon: User },
    { id: 'feedback1', label: 'Feedback 1', icon: ClipboardList },
    { id: 'feedback2', label: 'Feedback 2', icon: FileText },
    { id: 'preview', label: 'Preview PDF', icon: Eye },
  ];

  return (
    <div className="min-h-[100dvh] bg-slate-50 flex flex-col pb-20">
      <FloatingTextToolbar />
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white safe-x py-2.5" style={{ paddingTop: 'max(0.625rem, env(safe-area-inset-top))' }}>
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <span className="truncate text-sm font-bold text-slate-900">{record.patientSection.patientName || user.displayName}</span>
              <span className="shrink-0 rounded-full border border-emerald-200 bg-emerald-50 px-2 py-0.5 text-[10px] font-bold uppercase text-emerald-800">Patient</span>
            </div>
            <p className="truncate text-[11px] text-slate-500">
              Healer: {envelope.meta.ownerDisplayName} ·{' '}
              {saveState === 'pending' && <span className="font-semibold text-amber-700">Unsaved changes…</span>}
              {saveState === 'saving' && <span className="font-semibold text-blue-700">Saving…</span>}
              {saveState === 'saved' && <span className="font-semibold text-emerald-700">Saved successfully.</span>}
              {saveState === 'error' && (
                <button type="button" onClick={() => void flushSave()} className="font-semibold text-rose-700 underline">
                  Save failed – Retry ({saveError})
                </button>
              )}
              {saveState === 'idle' && <span>Synced with your healer</span>}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              onClick={() => void flushSave()}
              disabled={saveState === 'saving' || (saveState !== 'pending' && saveState !== 'error')}
              title="Save changes now"
              className="inline-flex items-center gap-1 rounded-md bg-blue-700 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <Save className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{saveState === 'saving' ? 'Saving…' : 'Save'}</span>
            </button>
            <button type="button" onClick={() => void loadMyRecord(true)} title="Refresh latest" className="rounded-md border border-slate-300 bg-white p-2 text-slate-700 hover:bg-slate-50">
              <RefreshCw className="h-4 w-4" />
            </button>
            <button type="button" onClick={onLogout} className="inline-flex items-center gap-1 rounded-md border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100">
              <LogOut className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Sign Out</span>
            </button>
          </div>
        </div>

        <nav aria-label="Patient Portal Navigation" className="mx-auto mt-2.5 flex max-w-5xl gap-1.5 overflow-x-auto pb-0.5">
          {tabs.map((t) => {
            const Icon = t.icon;
            const active = tab === t.id;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold transition-colors ${
                  active ? 'border-blue-700 bg-blue-50 text-blue-900' : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto w-full max-w-5xl flex-1 safe-x py-4 sm:px-6">
        {tab === 'home' && progress && (
          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-white p-5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h1 className="text-base font-bold text-slate-900">Welcome, {record.patientSection.patientName || user.displayName}</h1>
                  <p className="text-xs text-slate-600 mt-0.5">Assigned Healer: <strong>{envelope.meta.ownerDisplayName}</strong></p>
                </div>
                <span className={`rounded-full border px-2.5 py-1 text-xs font-semibold uppercase ${envelope.meta.status === 'completed' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-800'}`}>
                  {envelope.meta.status === 'completed' ? 'Completed' : 'Draft'}
                </span>
              </div>
              <p className="text-xs text-slate-500">Last updated: {new Date(envelope.meta.updatedAt).toLocaleString()}</p>
              <p className="rounded-lg border border-blue-100 bg-blue-50/70 px-3.5 py-2.5 text-xs text-blue-950 leading-relaxed">
                Your changes are automatically saved to the single shared record for your healer. Use the tabs above to complete your details, upload medical reports, sign the declaration, and fill in your feedback sheets.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button type="button" onClick={() => setTab('details')} className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-blue-300 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase text-slate-700">1. Patient Details</span>
                  {progress.sections[1].isSubstantiallyComplete ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <Clock className="h-4 w-4 text-amber-500" />}
                </div>
                <p className="text-xs text-slate-500">Personal info, symptoms, declarations &amp; signature (Page 1)</p>
              </button>

              <button type="button" onClick={() => setTab('feedback1')} className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-blue-300 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase text-slate-700">2. Feedback Sheet 1</span>
                  {progress.sections[3].hasAnyData ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <Clock className="h-4 w-4 text-amber-500" />}
                </div>
                <p className="text-xs text-slate-500">12-row 0–10 rating table &amp; 3 feedback boxes (Page 3)</p>
              </button>

              <button type="button" onClick={() => setTab('feedback2')} className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-blue-300 space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-xs font-bold uppercase text-slate-700">3. Feedback Sheet 2</span>
                  {progress.sections[4].hasAnyData ? <CheckCircle2 className="h-4 w-4 text-emerald-600" /> : <Clock className="h-4 w-4 text-amber-500" />}
                </div>
                <p className="text-xs text-slate-500">Continuation 12-row table &amp; 3 feedback boxes (Page 4)</p>
              </button>
            </div>

            <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-4 space-y-2 text-xs text-indigo-950">
              <p className="font-bold text-indigo-900">Quick Form &amp; Local AI Guidance</p>
              <ul className="list-disc pl-4 space-y-1 text-indigo-900/90 leading-relaxed">
                <li><strong>Voice Dictation &amp; Polish:</strong> Tap inside any text box to open the free, on-device <em>Dictate</em> and <em>Enhance with AI</em> toolbar. Nothing is changed without your approval.</li>
                <li><strong>Feedback Scale (0–10):</strong> <code>0</code> means no discomfort; <code>10</code> means quite severe. Fill in up to 4 symptoms in the header and rate each healing session.</li>
                <li><strong>Healer-Only Sections:</strong> Scanning Results (Page 2), Protocol Understanding (Page 5), and Additional Comments (Page 6) are completed by your healer and shown read-only in your PDF preview.</li>
                <li><strong>Medical Notice:</strong> Local AI helps only with grammar and typing—it does not diagnose conditions, invent symptoms, or advise stopping conventional medical care.</li>
              </ul>
            </div>

            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setTab('preview')} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800">
                <Eye className="h-4 w-4" /> Preview My Document
              </button>
              <button type="button" disabled={exporting} onClick={() => void handleDownloadPdf()} className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50">
                <Download className="h-4 w-4" /> {exporting ? 'Generating…' : 'Download PDF'}
              </button>
            </div>
          </div>
        )}

        {tab === 'details' && (
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-6">
            <Section1PatientDetails
              recordId={envelope.meta.id}
              data={record.patientSection}
              patientMode
              onChange={(updated) => updateRecord((prev) => ({ ...prev, patientSection: updated }))}
            />
          </div>
        )}

        {tab === 'feedback1' && (
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-6">
            <FeedbackSheetEditor
              sheet={record.primaryFeedback}
              pageLabel="ACPH Guidebook – Page 24 (PDF Page 3)"
              subtitleTag="Feedback Sheet 1"
              onChange={(updated) => updateRecord((prev) => ({ ...prev, primaryFeedback: updated }))}
            />
          </div>
        )}

        {tab === 'feedback2' && (
          <div className="rounded-xl border border-slate-200 bg-white p-3.5 sm:p-6">
            <Section4ContinuationSheets
              sheets={record.continuationSheets}
              onChange={(updated) => updateRecord((prev) => ({ ...prev, continuationSheets: updated }))}
            />
          </div>
        )}

        {tab === 'preview' && (
          <div className="space-y-3">
            {envelope.meta.status === 'draft' && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-900">
                <strong>DRAFT:</strong> This document is not yet marked completed by your healer. Healer-only sections (Pages 2, 5, and 6) are shown read-only as entered by your healer.
              </div>
            )}
            <div className="flex justify-end">
              <button type="button" disabled={exporting} onClick={() => void handleDownloadPdf()} className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50">
                <Download className="h-3.5 w-3.5" /> {exporting ? 'Exporting…' : 'Download PDF'}
              </button>
            </div>
            <PdfPreview record={record} activePage={previewPage} onPageChange={setPreviewPage} />
          </div>
        )}
      </main>
    </div>
  );
};
