import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, CheckCircle2, ClipboardList, Edit3, FileText, Home, Lock, LogOut, Menu, RefreshCw, Save, Sparkles, User, X } from 'lucide-react';
import { ApiError, recordsApi, type AuthUser, type RecordEnvelope } from '../../api/client';
import type { HealingRecord } from '../../types/healingRecord';
import { getRecordProgress } from '../../utils/recordFactory';
import { Section1PatientDetails } from '../sections/Section1PatientDetails';
import { FeedbackSheetEditor } from '../sections/FeedbackSheetEditor';
import { Section4ContinuationSheets } from '../sections/Section4ContinuationSheets';
import { AcphLogo } from '../AcphLogo';
import { AmbientBlobs } from '../AmbientBlobs';
import { LoadingScreen } from '../LoadingScreen';
import { WellnessBannerAccent } from '../Illustrations';
import { FontSizeControl } from '../FontSizeControl';

interface PatientPortalProps {
  user: AuthUser;
  onLogout: () => void;
}

type PatientTab = 'home' | 'details' | 'feedback1' | 'feedback2';

export const PatientPortal: React.FC<PatientPortalProps> = ({ user, onLogout }) => {
  const [envelope, setEnvelope] = useState<RecordEnvelope | null>(null);
  const [record, setRecord] = useState<HealingRecord | null>(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState<PatientTab>('home');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'pending' | 'saving' | 'saved' | 'error'>('idle');
  const [saveError, setSaveError] = useState('');
  const [loadError, setLoadError] = useState('');
  const [requestingUpdate, setRequestingUpdate] = useState(false);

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

  const handleRequestUpdate = useCallback(async () => {
    setRequestingUpdate(true);
    setSaveError('');
    try {
      const updated = await recordsApi.requestPatientUpdate();
      setEnvelope(updated);
      setRecord(updated.record);
      latestRecordRef.current = updated.record;
      latestVersionRef.current = updated.meta.version;
      dirtyRef.current = false;
      setSaveState('idle');
    } catch (err) {
      setSaveState('error');
      setSaveError(err instanceof Error ? err.message : 'Could not start update request.');
    } finally {
      setRequestingUpdate(false);
    }
  }, []);

  const revSummary = envelope?.meta?.patientRevisionSummary;
  const latestRev = revSummary?.latestRevision ?? null;
  const isApprovedLocked = Boolean(
    revSummary &&
      revSummary.hasApprovedHistory &&
      revSummary.lockedFieldKeys.length > 0 &&
      latestRev?.submissionStatus !== 'pending_review' &&
      latestRev?.submissionStatus !== 'clarification_requested',
  );

  const reviewBadge = useMemo(() => {
    if (!latestRev) return null;
    if (latestRev.submissionStatus === 'accepted') {
      return { label: 'Accepted', cls: 'border-emerald-200 bg-emerald-50 text-emerald-800' };
    }
    if (latestRev.submissionStatus === 'partially_accepted') {
      return { label: 'Partially Accepted', cls: 'border-amber-200 bg-amber-50 text-amber-900' };
    }
    if (latestRev.submissionStatus === 'rejected') {
      return { label: 'Rejected', cls: 'border-rose-200 bg-rose-50 text-rose-800' };
    }
    if (latestRev.submissionStatus === 'clarification_requested') {
      return { label: 'Clarification Requested', cls: 'border-amber-300 bg-amber-50 text-amber-900' };
    }
    if (latestRev.reviewStatus === 'under_review') {
      return { label: 'Under Healer Review', cls: 'border-sky-200 bg-sky-50 text-sky-900' };
    }
    return { label: 'Saved – Awaiting Healer Review', cls: 'border-[#F1B501]/45 bg-[#FFF5CE] text-[#6E5410]' };
  }, [latestRev]);

  const progress = useMemo(() => (record ? getRecordProgress(record, { role: 'patient' }) : null), [record]);

  if (loading) {
    return <LoadingScreen message="Loading your Patient Portal…" />;
  }

  if (loadError || !record || !envelope) {
    return (
      <div className="acph-canvas min-h-[100dvh] grid place-items-center p-4">
        <div className="acph-card-luxe relative max-w-md overflow-hidden rounded-2xl p-6 text-center space-y-3">
          <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
          <p className="text-sm font-bold text-[#181510]">{loadError || 'No patient record is linked to this account yet.'}</p>
          <p className="text-xs text-[#786E5C]">Please contact your assigned healer for assistance.</p>
          <button type="button" onClick={onLogout} className="acph-btn acph-btn-gold rounded-xl px-4 py-2 text-xs font-bold">Sign Out</button>
        </div>
      </div>
    );
  }

  const tabs: Array<{ id: PatientTab; label: string; icon: React.ComponentType<{ className?: string }> }> = [
    { id: 'home', label: 'Overview', icon: Home },
    { id: 'details', label: 'My Details', icon: User },
    { id: 'feedback1', label: 'Feedback 1', icon: ClipboardList },
    { id: 'feedback2', label: 'Feedback 2', icon: FileText },
  ];

  return (
    <div className="acph-canvas relative min-h-[100dvh] flex flex-col overflow-x-clip pb-20">
      <AmbientBlobs intensity="moderate" />
      <header className="acph-header-glass sticky top-0 z-30 safe-x py-2.5 shadow-xs" style={{ paddingTop: 'max(0.625rem, env(safe-area-inset-top))' }}>
        <div className="acph-gold-rule absolute inset-x-0 top-0 h-[2px]" aria-hidden="true" />
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open Patient navigation menu"
              className="sm:hidden acph-btn acph-btn-secondary inline-flex shrink-0 items-center justify-center rounded-xl p-2"
            >
              <Menu className="h-4 w-4 text-[#8E6E1B]" />
            </button>
            <AcphLogo size="sm" className="shrink-0" />
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-1.5">
                <span className="acph-heading truncate text-sm font-bold text-[#181510]">{record.patientSection.patientName || user.displayName}</span>
                <span className="hidden min-[360px]:inline-block shrink-0 rounded-full border border-[#BF9B30]/60 bg-gradient-to-r from-[#FFE28A] to-[#FFC004] px-2 py-0.5 text-[10px] font-extrabold uppercase text-[#181510]">
                  Patient
                </span>
              </div>
              <p className="truncate text-[11px] text-[#786E5C]">
                Healer: {envelope.meta.ownerDisplayName} ·{' '}
                {saveState === 'pending' && <span className="font-semibold text-[#8E6E1B]">Unsaved changes…</span>}
                {saveState === 'saving' && <span className="font-semibold text-[#6E5410]">Saving…</span>}
                {saveState === 'saved' && <span className="font-semibold text-amber-700">Saved – Awaiting Healer Review</span>}
                {saveState === 'error' && (
                  <button type="button" onClick={() => void flushSave()} className="font-semibold text-rose-700 underline">
                    Save failed – Retry ({saveError})
                  </button>
                )}
                {saveState === 'idle' && (
                  <span className="inline text-[#5C5343]">
                    {reviewBadge ? reviewBadge.label : 'Synced'}
                  </span>
                )}
              </p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            <div className="hidden md:block">
              <FontSizeControl compact />
            </div>
            <button
              type="button"
              onClick={() => void flushSave()}
              disabled={saveState === 'saving' || (saveState !== 'pending' && saveState !== 'error')}
              title="Save changes now"
              aria-label="Save"
              className="acph-btn acph-btn-gold inline-flex items-center justify-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold disabled:opacity-45"
            >
              <Save className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{saveState === 'saving' ? 'Saving…' : 'Save'}</span>
            </button>
            <button type="button" onClick={() => void loadMyRecord(true)} title="Refresh latest" aria-label="Refresh latest" className="acph-btn acph-btn-secondary hidden min-[360px]:inline-flex items-center justify-center rounded-lg p-2">
              <RefreshCw className="h-4 w-4 text-[#8E6E1B]" />
            </button>
            <button type="button" onClick={onLogout} aria-label="Sign Out" className="acph-btn inline-flex items-center justify-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100">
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
                className={`acph-btn inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold ${
                  active
                    ? 'acph-btn-gold font-bold'
                    : 'acph-btn-secondary'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {t.label}
              </button>
            );
          })}
        </nav>
      </header>

      {/* Mobile slide-in navigation drawer for Patient Portal */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 sm:hidden flex" role="dialog" aria-modal="true" aria-label="Patient Navigation">
          <div className="fixed inset-0 bg-[#12100C]/60 backdrop-blur-[2px]" onClick={() => setMobileMenuOpen(false)} />
          <div className="acph-drawer-enter acph-dark-hero relative z-10 flex h-full w-[min(20rem,86vw)] flex-col border-r border-[#BF9B30]/35 text-white shadow-2xl safe-top safe-bottom">
            <div className="acph-shimmer-bar h-[3px] w-full shrink-0" aria-hidden="true" />
            <div className="flex items-center justify-between gap-2 border-b border-[#3A3224] px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <AcphLogo size="sm" className="border-[#BF9B30]/50" />
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-white">{record.patientSection.patientName || user.displayName}</div>
                  <div className="truncate text-xs text-[#FFE28A]">Patient · Healer: {envelope.meta.ownerDisplayName}</div>
                </div>
              </div>
              <button type="button" onClick={() => setMobileMenuOpen(false)} aria-label="Close navigation menu" className="rounded-lg p-2 text-[#D8CEB8] hover:bg-[#2A2319]">
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3 space-y-1.5" aria-label="Patient sections">
              {tabs.map((t) => {
                const Icon = t.icon;
                const active = tab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => { setTab(t.id); setMobileMenuOpen(false); }}
                    className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-sm font-semibold ${active ? 'acph-btn-gold font-bold' : 'text-[#E8DFC8] hover:bg-[#262017]'}`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    {t.label}
                  </button>
                );
              })}
            </nav>
            <div className="border-t border-[#3A3224] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#D8CEB8]">Text Size</span>
                <FontSizeControl compact dark />
              </div>
              <button type="button" onClick={() => { setMobileMenuOpen(false); void loadMyRecord(true); }} className="flex w-full items-center justify-center gap-2 rounded-xl border border-[#BF9B30]/45 bg-[#251F16] px-4 py-2.5 text-sm font-semibold text-[#FAF6EC] hover:bg-[#31291D]">
                <RefreshCw className="h-4 w-4 text-[#FFE28A]" /> Refresh Latest
              </button>
              <button type="button" onClick={() => { setMobileMenuOpen(false); onLogout(); }} className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2.5 text-sm font-semibold text-rose-200 hover:bg-rose-500/25">
                <LogOut className="h-4 w-4" /> Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      <main className="relative z-10 mx-auto w-full max-w-5xl flex-1 safe-x py-5 sm:px-6">
        {tab === 'home' && progress && (
          <div className="space-y-4">
            <div className="acph-card-luxe relative overflow-hidden rounded-2xl p-6 space-y-3.5 acph-enter">
              <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
              <WellnessBannerAccent className="pointer-events-none absolute right-0 top-0 h-32 w-40 opacity-80 sm:h-36 sm:w-52" />
              <div className="relative z-10 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="acph-eyebrow">Patient Wellness Portal</p>
                  <h1 className="acph-heading text-lg sm:text-xl font-extrabold text-[#181510] mt-0.5">
                    Welcome, {record.patientSection.patientName || user.displayName}
                  </h1>
                  <p className="text-xs text-[#5C5343] mt-0.5">
                    Assigned Healer: <strong className="text-[#181510]">{envelope.meta.ownerDisplayName}</strong> · Overall profile completion:{' '}
                    <strong className="text-[#6E5410] tabular-nums">{progress.percent}%</strong>
                  </p>
                </div>
                <span className={`rounded-full border px-2.5 py-1 text-xs font-bold uppercase ${envelope.meta.status === 'completed' ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-[#F1B501]/45 bg-[#FFF5CE] text-[#6E5410]'}`}>
                  {envelope.meta.status === 'completed' ? 'Completed' : 'Draft'}
                </span>
              </div>

              <div className="acph-progress-track h-2 w-full rounded-full overflow-hidden">
                <div
                  className={`h-full transition-all duration-300 ${progress.percent === 100 ? 'bg-emerald-600' : 'acph-progress-fill-gold'}`}
                  style={{ width: `${progress.percent}%` }}
                />
              </div>

              <p className="text-xs text-[#786E5C]">Last updated: {new Date(envelope.meta.updatedAt).toLocaleString()}</p>
              {reviewBadge && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5DCC8] bg-[#FAF6EC] px-3.5 py-2.5 text-xs">
                  <div className="space-y-0.5">
                    <span className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold ${reviewBadge.cls}`}>
                      {reviewBadge.label}
                    </span>
                    {latestRev?.submissionStatus === 'accepted' && (
                      <p className="text-[#181510] font-semibold mt-1">
                        Your information has been reviewed and accepted by your assigned healer.
                      </p>
                    )}
                    {latestRev?.clarificationNote && (
                      <p className="text-amber-900 font-medium mt-1">
                        Healer note: {latestRev.clarificationNote}
                      </p>
                    )}
                  </div>
                  {isApprovedLocked && (
                    <button
                      type="button"
                      disabled={requestingUpdate}
                      onClick={() => void handleRequestUpdate()}
                      className="acph-btn acph-btn-gold inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold disabled:opacity-50"
                    >
                      <Edit3 className="h-3.5 w-3.5" />
                      {requestingUpdate ? 'Starting…' : 'Request an Update'}
                    </button>
                  )}
                </div>
              )}
              <p className="rounded-xl border border-[#E5DCC8] bg-gradient-to-r from-[#FFFDF7] to-[#FFF6D6]/70 px-3.5 py-2.5 text-xs text-[#4A4335] leading-relaxed">
                Your changes are automatically saved as a pending submission for your healer to review and import into your official ACPH record.
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <button type="button" onClick={() => setTab('details')} className="acph-card acph-card-hover rounded-2xl p-4 text-left space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase text-[#181510]">1. Patient Details</span>
                  <span className={`inline-flex items-center gap-1 text-xs font-extrabold tabular-nums ${progress.sections[1].percent === 100 ? 'text-emerald-700' : 'text-[#6E5410]'}`}>
                    {progress.sections[1].percent === 100 && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />}
                    {progress.sections[1].percent}%
                  </span>
                </div>
                <div className="acph-progress-track h-1.5 w-full rounded-full overflow-hidden">
                  <div className={`h-full ${progress.sections[1].percent === 100 ? 'bg-emerald-600' : 'acph-progress-fill-gold'}`} style={{ width: `${progress.sections[1].percent}%` }} />
                </div>
                <p className="text-xs text-[#786E5C]">Personal info, symptoms, declarations &amp; signature (Page 1)</p>
              </button>

              <button type="button" onClick={() => setTab('feedback1')} className="acph-card acph-card-hover rounded-2xl p-4 text-left space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase text-[#181510]">2. Feedback Sheet 1</span>
                  <span className={`inline-flex items-center gap-1 text-xs font-extrabold tabular-nums ${progress.sections[3].percent === 100 ? 'text-emerald-700' : 'text-[#6E5410]'}`}>
                    {progress.sections[3].percent === 100 && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />}
                    {progress.sections[3].percent}%
                  </span>
                </div>
                <div className="acph-progress-track h-1.5 w-full rounded-full overflow-hidden">
                  <div className={`h-full ${progress.sections[3].percent === 100 ? 'bg-emerald-600' : 'acph-progress-fill-gold'}`} style={{ width: `${progress.sections[3].percent}%` }} />
                </div>
                <p className="text-xs text-[#786E5C]">3 qualitative feedback boxes (Page 3)</p>
              </button>

              <button type="button" onClick={() => setTab('feedback2')} className="acph-card acph-card-hover rounded-2xl p-4 text-left space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold uppercase text-[#181510]">3. Feedback Sheet 2</span>
                  <span className={`inline-flex items-center gap-1 text-xs font-extrabold tabular-nums ${progress.sections[4].percent === 100 ? 'text-emerald-700' : 'text-[#6E5410]'}`}>
                    {progress.sections[4].percent === 100 && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />}
                    {progress.sections[4].percent}%
                  </span>
                </div>
                <div className="acph-progress-track h-1.5 w-full rounded-full overflow-hidden">
                  <div className={`h-full ${progress.sections[4].percent === 100 ? 'bg-emerald-600' : 'acph-progress-fill-gold'}`} style={{ width: `${progress.sections[4].percent}%` }} />
                </div>
                <p className="text-xs text-[#786E5C]">Continuation qualitative feedback boxes (Page 4)</p>
              </button>
            </div>

            <div className="acph-card rounded-2xl p-4 space-y-2 text-xs text-[#4A4335]">
              <p className="inline-flex items-center gap-1.5 font-bold text-[#181510]">
                <Sparkles className="h-3.5 w-3.5 text-[#BF9B30]" />
                Quick Form Guidance
              </p>
              <ul className="list-disc pl-4 space-y-1 text-[#5C5343] leading-relaxed">
                <li><strong className="text-[#181510]">Auto-Save:</strong> All changes you type or upload are automatically saved and synced with your assigned healer.</li>
                <li><strong className="text-[#181510]">Patient Feedback:</strong> Share your qualitative feedback in the three feedback boxes on each feedback sheet, along with the Healing No. and Date.</li>
                <li><strong className="text-[#181510]">Healer-Only Sections:</strong> Scanning Results (Page 2), the 0–10 improvement measurement table, Protocol Understanding (Page 5), and Additional Comments (Page 6) are completed by your healer and are not editable here.</li>
              </ul>
            </div>
          </div>
        )}

        {tab === 'details' && (
          <div className="space-y-4 acph-enter">
            {isApprovedLocked && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Lock className="h-4 w-4 text-emerald-700" />
                  Your information has been reviewed and accepted by your assigned healer. Approved fields are read-only.
                </span>
                <button
                  type="button"
                  disabled={requestingUpdate}
                  onClick={() => void handleRequestUpdate()}
                  className="acph-btn acph-btn-gold inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  {requestingUpdate ? 'Starting…' : 'Request an Update'}
                </button>
              </div>
            )}
            <div className="acph-card relative overflow-hidden rounded-2xl p-4 sm:p-6">
              <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
              <fieldset disabled={isApprovedLocked} className="min-w-0 border-0 p-0 m-0">
                <Section1PatientDetails
                  recordId={envelope.meta.id}
                  data={record.patientSection}
                  patientMode
                  onChange={(updated) => updateRecord((prev) => ({ ...prev, patientSection: updated }))}
                />
              </fieldset>
            </div>
            <div className="flex items-center justify-between gap-3">
              <button type="button" onClick={() => { setTab('home'); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="acph-btn acph-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold">
                <ArrowLeft className="h-4 w-4 text-[#8E6E1B]" /> Back to Overview
              </button>
              <button type="button" onClick={() => { setTab('feedback1'); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="acph-btn acph-btn-gold inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold">
                Next: Feedback 1 <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {tab === 'feedback1' && (
          <div className="space-y-4 acph-enter">
            {isApprovedLocked && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Lock className="h-4 w-4 text-emerald-700" />
                  Approved feedback is read-only. Click Request an Update to propose changes.
                </span>
                <button
                  type="button"
                  disabled={requestingUpdate}
                  onClick={() => void handleRequestUpdate()}
                  className="acph-btn acph-btn-gold inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  {requestingUpdate ? 'Starting…' : 'Request an Update'}
                </button>
              </div>
            )}
            <div className="acph-card relative overflow-hidden rounded-2xl p-4 sm:p-6">
              <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
              <fieldset disabled={isApprovedLocked} className="min-w-0 border-0 p-0 m-0">
                <FeedbackSheetEditor
                  sheet={record.primaryFeedback}
                  pageLabel="ACPH Guidebook – Page 24 (PDF Page 3)"
                  subtitleTag="Feedback Sheet 1"
                  patientMode
                  onChange={(updated) => updateRecord((prev) => ({ ...prev, primaryFeedback: updated }))}
                />
              </fieldset>
            </div>
            <div className="flex items-center justify-between gap-3">
              <button type="button" onClick={() => { setTab('details'); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="acph-btn acph-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold">
                <ArrowLeft className="h-4 w-4 text-[#8E6E1B]" /> Back: My Details
              </button>
              <button type="button" onClick={() => { setTab('feedback2'); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="acph-btn acph-btn-gold inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold">
                Next: Feedback 2 <ArrowRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}

        {tab === 'feedback2' && (
          <div className="space-y-4 acph-enter">
            {isApprovedLocked && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <Lock className="h-4 w-4 text-emerald-700" />
                  Approved feedback is read-only. Click Request an Update to propose changes.
                </span>
                <button
                  type="button"
                  disabled={requestingUpdate}
                  onClick={() => void handleRequestUpdate()}
                  className="acph-btn acph-btn-gold inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold"
                >
                  <Edit3 className="h-3.5 w-3.5" />
                  {requestingUpdate ? 'Starting…' : 'Request an Update'}
                </button>
              </div>
            )}
            <div className="acph-card relative overflow-hidden rounded-2xl p-4 sm:p-6">
              <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
              <fieldset disabled={isApprovedLocked} className="min-w-0 border-0 p-0 m-0">
                <Section4ContinuationSheets
                  sheets={record.continuationSheets}
                  patientMode
                  onChange={(updated) => updateRecord((prev) => ({ ...prev, continuationSheets: updated }))}
                />
              </fieldset>
            </div>
            <div className="flex items-center justify-between gap-3">
              <button type="button" onClick={() => { setTab('feedback1'); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="acph-btn acph-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold">
                <ArrowLeft className="h-4 w-4 text-[#8E6E1B]" /> Back: Feedback 1
              </button>
              <button type="button" onClick={() => { setTab('home'); window.scrollTo({ top: 0, behavior: 'smooth' }); }} className="acph-btn acph-btn-gold inline-flex items-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-bold">
                Done · Back to Overview
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
};
