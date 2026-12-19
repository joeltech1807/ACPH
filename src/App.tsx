import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  Eye,
  FileText,
  LogOut,
  MessageCircle,
  PenLine,
  Printer,
  Save,
  Share2,
  Menu,
  MoreVertical,
  X,
  type LucideIcon,
} from 'lucide-react';
import {
  HealingRecord,
  RecordStatus,
  SECTIONS,
  SectionId,
} from './types/healingRecord';
import {
  createBlankHealingRecord,
  createId,
  getPrimarySymptomNames,
  getProgressTone,
  getRecordProgress,
  type ProgressTone,
} from './utils/recordFactory';
import {
  ApiError,
  authApi,
  getActiveTabPortal,
  recordsApi,
  setActiveTabSession,
  type AuditLogEntry,
  type AuthUser,
  type RecordEnvelope,
  type RecordMeta,
} from './api/client';
import { downloadBlob, sanitizeFilename } from './utils/download';
import { exportToPdf } from './export/exportPdf';
import { exportToDocx } from './export/exportDocx';
import { Dashboard } from './components/Dashboard';
import { PdfPreview } from './components/PdfPreview';
import { ConfirmDialog } from './components/ConfirmDialog';
import { Section1PatientDetails } from './components/sections/Section1PatientDetails';
import { Section2ScanningResults } from './components/sections/Section2ScanningResults';
import { FeedbackSheetEditor } from './components/sections/FeedbackSheetEditor';
import { Section4ContinuationSheets } from './components/sections/Section4ContinuationSheets';
import { Section5ProtocolUnderstanding } from './components/sections/Section5ProtocolUnderstanding';
import { Section6AdditionalComments } from './components/sections/Section6AdditionalComments';
import { WhatsAppShareDialog } from './components/WhatsAppShareDialog';
import { FloatingTextToolbar } from './components/FloatingTextToolbar';
import { PwaControls } from './components/PwaControls';
import { LoginPortal } from './components/auth/LoginPortal';
import { ForcePasswordChangeModal } from './components/auth/ForcePasswordChangeModal';
import { AdminDashboard } from './components/admin/AdminDashboard';
import { PatientPortal } from './components/patient/PatientPortal';
import { ShareWithPatientModal } from './components/healer/ShareWithPatientModal';
import { HealerSignatureModal } from './components/healer/HealerSignatureModal';
import { AcphLogo } from './components/AcphLogo';
import { LoadingScreen } from './components/LoadingScreen';
import { FontSizeControl } from './components/FontSizeControl';

type ViewMode = 'dashboard' | 'editor' | 'preview';
type ActionTone = 'neutral' | 'emerald' | 'dark' | 'blue';

const ACTION_TONES: Record<ActionTone, string> = {
  neutral: 'border border-slate-300 bg-white text-slate-800 hover:bg-slate-50',
  emerald: 'bg-emerald-700 text-white hover:bg-emerald-800',
  dark: 'bg-slate-900 text-white hover:bg-slate-800',
  blue: 'bg-blue-700 text-white hover:bg-blue-800',
};

const ACTION_ICON_TONES: Record<ActionTone, string> = {
  neutral: 'text-slate-600',
  emerald: 'text-emerald-700',
  dark: 'text-slate-900',
  blue: 'text-blue-700',
};

const PROGRESS_TEXT_TONE: Record<ProgressTone, string> = {
  low: 'text-slate-600',
  in_progress: 'text-amber-700',
  nearly: 'text-blue-700',
  complete: 'text-emerald-700',
};

const PROGRESS_BAR_TONE: Record<ProgressTone, string> = {
  low: 'bg-slate-400',
  in_progress: 'bg-amber-500',
  nearly: 'bg-blue-600',
  complete: 'bg-emerald-600',
};

const PROGRESS_LABEL: Record<ProgressTone, string> = {
  low: 'Low completion',
  in_progress: 'In progress',
  nearly: 'Nearly complete',
  complete: 'Completed',
};

export function App() {
  const [authUser, setAuthUser] = useState<AuthUser | null>(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);
  const [initialRecordsLoaded, setInitialRecordsLoaded] = useState(false);
  const initialInviteCode = useMemo(() => {
    try { return new URLSearchParams(window.location.search).get('invite')?.trim().toUpperCase() ?? ''; }
    catch { return ''; }
  }, []);

  const [view, setView] = useState<ViewMode>('dashboard');
  const [envelopes, setEnvelopes] = useState<RecordEnvelope[]>([]);
  const records = useMemo(() => envelopes.map((e) => e.record), [envelopes]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeRecord, setActiveRecord] = useState<HealingRecord | null>(null);
  const [activeMeta, setActiveMeta] = useState<RecordMeta | null>(null);
  const [activeAuditLogs, setActiveAuditLogs] = useState<AuditLogEntry[]>([]);
  const [isPersistedOnServer, setIsPersistedOnServer] = useState(false);
  const [sharePatientOpen, setSharePatientOpen] = useState(false);
  const [signatureModalOpen, setSignatureModalOpen] = useState(false);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [shareRecord, setShareRecord] = useState<HealingRecord | null>(null);
  const [activeSection, setActiveSection] = useState<SectionId>(1);
  const [previewPage, setPreviewPage] = useState(1);
  const [isDirty, setIsDirty] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);
  const autoSaveTimerRef = useRef<number | null>(null);

  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [healerNavOpen, setHealerNavOpen] = useState(false);
  const [actionsOpen, setActionsOpen] = useState(false);

  // Escape closes the phone section drawer and the header "More" menu
  useEffect(() => {
    if (!mobileNavOpen && !actionsOpen && !healerNavOpen) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMobileNavOpen(false);
        setHealerNavOpen(false);
        setActionsOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mobileNavOpen, actionsOpen, healerNavOpen]);

  // Close the phone drawer automatically if the viewport grows to tablet/desktop
  useEffect(() => {
    const mql = window.matchMedia('(min-width: 768px)');
    const onChange = () => { if (mql.matches) { setMobileNavOpen(false); setHealerNavOpen(false); } };
    mql.addEventListener?.('change', onChange);
    return () => mql.removeEventListener?.('change', onChange);
  }, []);

  const showToast = useCallback((text: string, tone: 'success' | 'error' = 'success') => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const refreshRecords = useCallback(async (silent = false) => {
    if (!authUser || authUser.mustChangePassword || authUser.role === 'patient') {
      setIsLoading(false);
      return;
    }
    if (!silent) setIsLoading(true);
    try {
      const list = await recordsApi.list();
      setEnvelopes(list);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setAuthUser(null);
      } else if (!silent) {
        showToast('Failed to load records from the server.', 'error');
      }
    } finally {
      if (!silent) {
        setIsLoading(false);
        setInitialRecordsLoaded(true);
      }
    }
  }, [authUser, showToast]);

  // Check active session on startup (if an invite link is opened in a fresh tab, show patient activation instead of hijacking into Admin/Healer)
  const checkSession = useCallback(() => {
    setAuthError(null);
    if (initialInviteCode && !getActiveTabPortal()) {
      setAuthChecked(true);
      return;
    }
    setAuthChecked(false);
    void authApi.me()
      .then((res) => {
        setActiveTabSession(res.user);
        setAuthUser(res.user);
      })
      .catch((err) => {
        if (err instanceof ApiError && (err.status === 401 || err.status === 403)) {
          setActiveTabSession(null);
          setAuthUser(null);
        } else {
          setAuthError('Unable to connect to the server. Please check your internet connection and try again.');
        }
      })
      .finally(() => setAuthChecked(true));
  }, [initialInviteCode]);

  useEffect(() => {
    checkSession();
  }, [checkSession]);

  useEffect(() => {
    if (!authChecked) return;
    if (authUser && !authUser.mustChangePassword && authUser.role !== 'patient') {
      void refreshRecords(false);
    } else {
      setEnvelopes([]);
      setIsLoading(false);
      setInitialRecordsLoaded(true);
    }
  }, [authChecked, authUser, refreshRecords]);

  // Poll for automatic sync with patient updates
  useEffect(() => {
    if (!authUser || authUser.mustChangePassword || authUser.role === 'patient') return;
    const poll = () => {
      if (document.visibilityState !== 'visible') return;
      if (view === 'dashboard') {
        void refreshRecords(true);
      } else if ((view === 'editor' || view === 'preview') && activeRecord && isPersistedOnServer && !isDirty) {
        void recordsApi.get(activeRecord.id)
          .then((env) => {
            if (!activeMeta || env.meta.version > activeMeta.version) {
              setActiveRecord(env.record);
              setActiveMeta(env.meta);
            }
          })
          .catch(() => { /* ignore transient poll error */ });
      }
    };
    const interval = window.setInterval(poll, 8000);
    window.addEventListener('focus', poll);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('focus', poll);
    };
  }, [authUser, view, activeRecord, activeMeta, isPersistedOnServer, isDirty, refreshRecords]);

  const handleLogout = async () => {
    try { await authApi.logout(); } catch { /* ignore */ }
    setActiveTabSession(null);
    setAuthUser(null);
    setActiveRecord(null);
    setActiveMeta(null);
    setEnvelopes([]);
    setIsDirty(false);
    setView('dashboard');
  };

  // Warn before closing browser tab with unsaved edits
  useEffect(() => {
    const handler = (e: BeforeUnloadEvent) => {
      if (isDirty) {
        e.preventDefault();
        e.returnValue = '';
      }
    };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [isDirty]);

  const handleNewRecord = () => {
    const fresh = createBlankHealingRecord();
    if (authUser) fresh.patientSection.nameOfHealer = authUser.displayName;
    setActiveRecord(fresh);
    setActiveMeta(null);
    setIsPersistedOnServer(false);
    setActiveSection(1);
    setIsDirty(false);
    setSaveState('idle');
    setView('editor');
  };

  const handleEditRecord = (record: HealingRecord) => {
    const env = envelopes.find((e) => e.record.id === record.id) ?? null;
    setActiveRecord(structuredClone(record));
    setActiveMeta(env?.meta ?? null);
    setIsPersistedOnServer(Boolean(env));
    setActiveSection(1);
    setIsDirty(false);
    setSaveState('idle');
    setView('editor');
    // Fetch freshest version from server
    if (env) {
      void recordsApi.get(record.id).then((fresh) => {
        setActiveRecord(fresh.record);
        setActiveMeta(fresh.meta);
        setActiveAuditLogs(fresh.auditLogs ?? []);
      }).catch(() => { /* keep list copy */ });
    }
  };

  const handlePreviewFromDashboard = (record: HealingRecord) => {
    const env = envelopes.find((e) => e.record.id === record.id) ?? null;
    setActiveRecord(structuredClone(record));
    setActiveMeta(env?.meta ?? null);
    setIsPersistedOnServer(Boolean(env));
    setIsDirty(false);
    setView('preview');
  };

  const updateActiveRecord = (updater: (prev: HealingRecord) => HealingRecord) => {
    setActiveRecord((prev) => {
      if (!prev) return prev;
      return updater(prev);
    });
    setIsDirty(true);
    setSaveState('idle');
  };

  const persistRecord = useCallback(async (statusOverride?: RecordStatus, silent = false): Promise<HealingRecord | null> => {
    if (!activeRecord) return null;
    setSaveState('saving');
    try {
      const toSave: HealingRecord = {
        ...activeRecord,
        status: statusOverride ?? activeRecord.status,
      };
      const savedEnv = isPersistedOnServer
        ? await recordsApi.update(toSave.id, toSave, activeMeta?.version)
        : await recordsApi.create(toSave);
      setActiveRecord(savedEnv.record);
      setActiveMeta(savedEnv.meta);
      setIsPersistedOnServer(true);
      setIsDirty(false);
      setSaveState('saved');
      await refreshRecords(true);
      if (!silent) {
        showToast(
          savedEnv.record.status === 'completed'
            ? 'Record saved and marked as Completed.'
            : 'Saved successfully.'
        );
      }
      return savedEnv.record;
    } catch (err) {
      setSaveState('error');
      if (err instanceof ApiError && err.status === 409 && err.data?.latest) {
        const latest = err.data.latest as RecordEnvelope;
        setActiveRecord(latest.record);
        setActiveMeta(latest.meta);
        setIsDirty(false);
        showToast('Record was updated concurrently by the patient. Reloaded latest version.', 'error');
        return null;
      }
      if (!silent) {
        showToast(err instanceof Error ? `Save failed: ${err.message}` : 'Failed to save record.', 'error');
      }
      return null;
    }
  }, [activeRecord, isPersistedOnServer, activeMeta?.version, refreshRecords, showToast]);

  // Debounced auto-save for already-persisted records
  useEffect(() => {
    if (!isDirty || !isPersistedOnServer || view !== 'editor') return;
    if (autoSaveTimerRef.current !== null) window.clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = window.setTimeout(() => {
      void persistRecord(undefined, true);
    }, 1500);
    return () => {
      if (autoSaveTimerRef.current !== null) window.clearTimeout(autoSaveTimerRef.current);
    };
  }, [isDirty, isPersistedOnServer, view, persistRecord]);

  const handleDeleteRecord = async (recordId: string) => {
    try {
      await recordsApi.remove(recordId);
      await refreshRecords(true);
      showToast('Record permanently deleted.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to delete record.', 'error');
    }
  };

  const handleDuplicateRecord = async (record: HealingRecord) => {
    try {
      const now = new Date().toISOString();
      const copy = structuredClone(record);
      copy.id = createId('record');
      copy.status = 'draft';
      copy.createdAt = now;
      copy.updatedAt = now;
      const baseName = copy.patientSection.patientName.trim() || 'Untitled Patient';
      copy.patientSection.patientName = `${baseName} (Copy)`;
      // Do not carry over attachment links pointing at the original record's ID
      copy.patientSection.attachments = [];
      copy.scanningSheets = copy.scanningSheets.map((sh) => ({ ...sh, id: createId('scan_sheet') }));
      copy.primaryFeedback = { ...copy.primaryFeedback, id: createId('feedback_sheet') };
      copy.continuationSheets = copy.continuationSheets.map((sh) => ({ ...sh, id: createId('feedback_sheet') }));
      await recordsApi.create(copy);
      await refreshRecords(true);
      showToast(`Created a copy of "${baseName}".`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Failed to copy record.', 'error');
    }
  };

  const resolvedHealerSignature =
    authUser && authUser.role !== 'patient' ? (authUser.signatureImage ?? null) : null;

  const handleExportPdf = async (targetRecord?: HealingRecord) => {
    const rec = targetRecord ?? activeRecord;
    if (!rec) return;
    setIsExporting(true);
    try {
      const pdfBytes = await exportToPdf(rec, undefined, resolvedHealerSignature);
      const blob = new Blob([pdfBytes.buffer as ArrayBuffer], { type: 'application/pdf' });
      const base = sanitizeFilename(rec.patientSection.patientName || 'ACPH_Healing_Data_Sheet');
      downloadBlob(blob, `${base}_ACPH_Healing_Sheet.pdf`);
      showToast('PDF exported with the original ACPH document template.');
    } catch (err) {
      console.error(err);
      showToast(`Failed to export PDF: ${err instanceof Error ? err.message : String(err)}`, 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportDocx = async (targetRecord?: HealingRecord) => {
    const rec = targetRecord ?? activeRecord;
    if (!rec) return;
    setIsExporting(true);
    try {
      const blob = await exportToDocx(rec, resolvedHealerSignature);
      const base = sanitizeFilename(rec.patientSection.patientName || 'ACPH_Healing_Data_Sheet');
      downloadBlob(blob, `${base}_ACPH_Healing_Sheet.docx`);
      showToast('Word (DOCX) document exported successfully.');
    } catch (err) {
      console.error(err);
      showToast('Failed to generate DOCX document.', 'error');
    } finally {
      setIsExporting(false);
    }
  };

  const handleShareWhatsApp = (record: HealingRecord) => {
    setShareRecord(structuredClone(record));
  };

  const generateShareFile = async (record: HealingRecord, format: 'pdf' | 'docx'): Promise<File> => {
    const base = sanitizeFilename(record.patientSection.patientName || 'ACPH_Healing_Data_Sheet');
    if (format === 'pdf') {
      const bytes = await exportToPdf(record, undefined, resolvedHealerSignature);
      return new File([bytes.buffer as ArrayBuffer], `${base}_ACPH_Healing_Sheet.pdf`, { type: 'application/pdf' });
    }
    const blob = await exportToDocx(record, resolvedHealerSignature);
    return new File([blob], `${base}_ACPH_Healing_Sheet.docx`, { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });
  };

  const handleClearForm = () => {
    if (!activeRecord) return;
    const fresh = createBlankHealingRecord();
    fresh.id = activeRecord.id;
    fresh.createdAt = activeRecord.createdAt;
    setActiveRecord(fresh);
    setIsDirty(true);
    setShowClearConfirm(false);
    showToast('Form cleared. Save Draft to persist or continue editing.');
  };

  const handleBackToDashboard = () => {
    if (isDirty) {
      setShowLeaveConfirm(true);
      return;
    }
    setView('dashboard');
  };

  const progress = useMemo(
    () => (activeRecord ? getRecordProgress(activeRecord, { role: 'healer', healerSignatureImage: resolvedHealerSignature }) : null),
    [activeRecord, resolvedHealerSignature]
  );

  // Single source of truth for header actions (inline on wide screens, "More" menu below xl)
  const editorActions: Array<{ key: string; label: string; icon: LucideIcon; tone: ActionTone; disabled?: boolean; onClick: () => void }> = activeRecord
    ? [
        { key: 'clear', label: 'Clear Form', icon: Eraser, tone: 'neutral', onClick: () => setShowClearConfirm(true) },
        { key: 'save', label: 'Save Draft', icon: Save, tone: 'neutral', onClick: () => void persistRecord('draft') },
        { key: 'complete', label: 'Mark as Completed', icon: CheckCircle2, tone: 'emerald', onClick: () => void persistRecord('completed') },
        { key: 'preview', label: 'Preview Before Export', icon: Eye, tone: 'neutral', onClick: () => setView('preview') },
        { key: 'pdf', label: 'EXPORT AS PDF', icon: Download, tone: 'dark', disabled: isExporting, onClick: () => void handleExportPdf(activeRecord) },
        { key: 'docx', label: 'EXPORT AS WORD (DOCX)', icon: FileText, tone: 'blue', disabled: isExporting, onClick: () => void handleExportDocx(activeRecord) },
        { key: 'share-patient', label: 'Share with Patient', icon: Share2, tone: 'blue', onClick: () => {
          void (async () => {
            const saved = isPersistedOnServer && !isDirty ? activeRecord : await persistRecord('draft', true);
            if (saved) setSharePatientOpen(true);
          })();
        } },
        { key: 'whatsapp', label: 'WhatsApp', icon: MessageCircle, tone: 'emerald', onClick: () => handleShareWhatsApp(activeRecord) },
      ]
    : [];

  const pwaControls = <PwaControls blockUpdate={Boolean(authUser && authUser.role !== 'patient' && view === 'editor' && isDirty)} />;

  if (!authChecked || authError) {
    return (
      <>
        {pwaControls}
        <LoadingScreen
          message="Checking session…"
          error={authError}
          onRetry={checkSession}
        />
      </>
    );
  }

  if (authUser && !authUser.mustChangePassword && authUser.role !== 'patient' && !initialRecordsLoaded && isLoading) {
    return (
      <>
        {pwaControls}
        <LoadingScreen message="Loading your workspace…" />
      </>
    );
  }

  if (!authUser) {
    return (
      <>
        {pwaControls}
        <LoginPortal
          initialInviteCode={initialInviteCode}
          onAuthenticated={(user) => {
            setActiveTabSession(user);
            setAuthUser(user);
            setView('dashboard');
          }}
        />
      </>
    );
  }

  if (authUser.mustChangePassword && authUser.role !== 'patient') {
    return (
      <>
        {pwaControls}
        <ForcePasswordChangeModal
          user={authUser}
          onUpdated={(updated) => {
            setActiveTabSession(updated);
            setAuthUser(updated);
          }}
          onLogout={() => void handleLogout()}
        />
      </>
    );
  }

  if (authUser.role === 'patient') {
    return (
      <>
        {pwaControls}
        <PatientPortal user={authUser} onLogout={() => void handleLogout()} />
      </>
    );
  }

  return (
    <>
      {pwaControls}
      {toast && (
        <div
          role="status"
          className={`no-print fixed bottom-16 right-3 left-3 sm:left-auto sm:right-5 sm:bottom-5 sm:max-w-md z-[85] rounded-lg border px-4 py-3 text-sm font-medium shadow-lg ${
            toast.tone === 'error'
              ? 'border-red-300 bg-red-50 text-red-900'
              : 'border-emerald-300 bg-emerald-50 text-emerald-900'
          }`}
        >
          {toast.text}
        </div>
      )}

      {view === 'dashboard' && (
        authUser.role === 'admin' ? (
          <AdminDashboard
            user={authUser}
            envelopes={envelopes}
            isLoading={isLoading}
            onUserUpdated={setAuthUser}
            onLogout={() => void handleLogout()}
            onNewRecord={handleNewRecord}
            onEditRecord={handleEditRecord}
            onDuplicateRecord={(rec) => void handleDuplicateRecord(rec)}
            onPreviewRecord={handlePreviewFromDashboard}
            onExportPdf={(rec) => void handleExportPdf(rec)}
            onExportDocx={(rec) => void handleExportDocx(rec)}
            onShareWhatsApp={handleShareWhatsApp}
            onDeleteRecord={(id) => void handleDeleteRecord(id)}
            onOpenSignature={() => setSignatureModalOpen(true)}
          />
        ) : (
          <div>
            <div className="no-print border-b border-slate-800 bg-[#0c1b2e] text-white px-3 sm:px-6 py-2 safe-top">
              <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 text-xs">
                <div className="flex min-w-0 items-center gap-2 sm:gap-3">
                  <button
                    type="button"
                    onClick={() => setHealerNavOpen(true)}
                    aria-label="Open Healer navigation menu"
                    className="md:hidden inline-flex shrink-0 items-center justify-center rounded-lg border border-slate-700 bg-slate-800/80 p-1.5 text-white hover:bg-slate-700"
                  >
                    <Menu className="h-4 w-4" />
                  </button>
                  <span className="inline-flex min-w-0 items-center gap-2">
                    <AcphLogo size="xs" className="shrink-0 border-slate-700" />
                    <span className="truncate"><strong>Healer Portal</strong> · {authUser.displayName} <span className="hidden sm:inline">(@{authUser.username})</span></span>
                  </span>
                  <div className="hidden md:flex flex-wrap items-center gap-x-3 gap-y-1">
                    <span className="text-slate-300">Total: <strong>{envelopes.length}</strong></span>
                    <span className="text-emerald-300">Active Portals: <strong>{envelopes.filter((e) => e.meta.hasPatientAccount).length}</strong></span>
                    <span className="text-amber-300">Pending Info: <strong>{envelopes.filter((e) => !getRecordProgress(e.record).sections[1].isSubstantiallyComplete).length}</strong></span>
                    <span className="text-sky-300">Completed: <strong>{envelopes.filter((e) => e.meta.status === 'completed').length}</strong></span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                  <div className="hidden lg:block">
                    <FontSizeControl compact dark />
                  </div>
                  <button
                    type="button"
                    onClick={() => setSignatureModalOpen(true)}
                    aria-label="Upload Signature"
                    className="inline-flex shrink-0 items-center gap-1.5 rounded border border-slate-600 bg-slate-800 px-2 sm:px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-slate-700"
                  >
                    <PenLine className="h-3.5 w-3.5 text-emerald-300" />
                    <span className="hidden sm:inline">Upload Signature</span>
                    {authUser.signatureImage && (
                      <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" title="Signature saved" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLogout()}
                    aria-label="Sign Out"
                    className="hidden md:inline-flex shrink-0 items-center gap-1 rounded border border-slate-600 px-2.5 py-1 text-[11px] font-semibold hover:bg-slate-800"
                  >
                    <LogOut className="h-3 w-3" /> Sign Out
                  </button>
                </div>
              </div>
            </div>

            {/* Mobile slide-in navigation drawer for Healer Portal */}
            {healerNavOpen && (
              <div className="fixed inset-0 z-50 md:hidden flex" role="dialog" aria-modal="true" aria-label="Healer Navigation">
                <div className="fixed inset-0 bg-slate-950/50 backdrop-blur-[1px]" onClick={() => setHealerNavOpen(false)} />
                <div className="acph-drawer-enter relative z-10 flex h-full w-[min(20rem,86vw)] flex-col bg-[#0c1b2e] text-white shadow-2xl safe-top safe-bottom">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-800 px-4 py-3.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <AcphLogo size="sm" className="border-slate-700" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-white">{authUser.displayName}</div>
                        <div className="truncate text-xs text-slate-400">Healer · @{authUser.username}</div>
                      </div>
                    </div>
                    <button type="button" onClick={() => setHealerNavOpen(false)} aria-label="Close navigation menu" className="rounded-lg p-2 text-slate-300 hover:bg-slate-800">
                      <X className="h-5 w-5" />
                    </button>
                  </div>
                  <div className="flex-1 overflow-y-auto p-4 space-y-4">
                    <div className="grid grid-cols-2 gap-2.5 text-xs">
                      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                        <div className="text-slate-400">Total Records</div>
                        <div className="mt-1 text-lg font-bold tabular-nums">{envelopes.length}</div>
                      </div>
                      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                        <div className="text-emerald-300">Active Portals</div>
                        <div className="mt-1 text-lg font-bold tabular-nums text-emerald-300">{envelopes.filter((e) => e.meta.hasPatientAccount).length}</div>
                      </div>
                      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                        <div className="text-amber-300">Pending Info</div>
                        <div className="mt-1 text-lg font-bold tabular-nums text-amber-300">{envelopes.filter((e) => !getRecordProgress(e.record).sections[1].isSubstantiallyComplete).length}</div>
                      </div>
                      <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
                        <div className="text-sky-300">Completed</div>
                        <div className="mt-1 text-lg font-bold tabular-nums text-sky-300">{envelopes.filter((e) => e.meta.status === 'completed').length}</div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => { setHealerNavOpen(false); setSignatureModalOpen(true); }}
                      className="flex w-full items-center gap-3 rounded-xl border border-slate-700 bg-slate-800/80 px-3.5 py-3 text-sm font-semibold text-white hover:bg-slate-700"
                    >
                      <PenLine className="h-4 w-4 text-emerald-300" />
                      <span>{authUser.signatureImage ? 'My Signature ✓' : 'Upload Signature'}</span>
                    </button>
                  </div>
                  <div className="border-t border-slate-800 p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-slate-300">Text Size</span>
                      <FontSizeControl compact dark />
                    </div>
                    <button
                      type="button"
                      onClick={() => { setHealerNavOpen(false); void handleLogout(); }}
                      className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2.5 text-sm font-semibold text-rose-200 hover:bg-rose-500/25"
                    >
                      <LogOut className="h-4 w-4" /> Sign Out
                    </button>
                  </div>
                </div>
              </div>
            )}
            <Dashboard
              records={records}
              isLoading={isLoading}
              healerSignatureImage={resolvedHealerSignature}
              onNewRecord={handleNewRecord}
              onEditRecord={handleEditRecord}
              onDuplicateRecord={(rec) => void handleDuplicateRecord(rec)}
              onPreviewRecord={handlePreviewFromDashboard}
              onExportPdf={(rec) => void handleExportPdf(rec)}
              onExportDocx={(rec) => void handleExportDocx(rec)}
              onShareWhatsApp={handleShareWhatsApp}
              onDeleteRecord={(id) => void handleDeleteRecord(id)}
            />
          </div>
        )
      )}

      {view === 'preview' && activeRecord && (
        <div className="acph-canvas min-h-[100dvh] flex flex-col">
          <header className="acph-header-glass sticky top-0 z-30 border-b border-slate-200/80 safe-x py-2.5 flex flex-wrap items-center gap-2 shadow-xs" style={{ paddingTop: 'max(0.625rem, env(safe-area-inset-top))' }}>
            <button
              type="button"
              onClick={() => setView('editor')}
              aria-label="Back to Editor"
              className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
              <span className="hidden sm:inline">Back to Editor</span>
            </button>
            <span className="min-w-0 truncate text-xs sm:text-sm font-bold text-slate-900 flex-1">
              <span className="hidden md:inline">Original ACPH Document Preview — </span>
              {activeRecord.patientSection.patientName || 'New Record'}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={isExporting}
                onClick={() => void handleExportPdf(activeRecord)}
                className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                disabled={isExporting}
                onClick={() => void handleExportDocx(activeRecord)}
                className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>Word</span>
              </button>
              <button
                type="button"
                onClick={() => handleShareWhatsApp(activeRecord)}
                aria-label="Share on WhatsApp"
                className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">WhatsApp</span>
              </button>
            </div>
          </header>
          <div className="flex-1 p-2 sm:p-4 pb-20 flex justify-center overflow-x-auto">
            <div className="w-full max-w-5xl">
              <PdfPreview
                record={activeRecord}
                activePage={previewPage}
                onPageChange={setPreviewPage}
                healerSignatureImage={resolvedHealerSignature}
              />
            </div>
          </div>
        </div>
      )}

      {view === 'editor' && activeRecord && progress && (
        <div className="acph-canvas min-h-[100dvh] flex flex-col">
          <FloatingTextToolbar />
          {/* Top sticky action bar: full toolbar on wide screens, compact bar + More menu below xl */}
          <header className="no-print acph-header-glass sticky top-0 z-30 border-b border-slate-200/80 shadow-xs" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
            <div className="safe-x mx-auto flex w-full max-w-[1600px] flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2 sm:px-6 md:py-2.5">
              <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3 2xl:min-w-[300px]">
                <button
                  type="button"
                  onClick={handleBackToDashboard}
                  aria-label="Back to Dashboard"
                  className="inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 sm:px-3"
                >
                  <ArrowLeft className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                  <span className="hidden sm:inline">Back to Dashboard</span>
                </button>
                <AcphLogo size="xs" className="hidden sm:inline-flex" />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="truncate text-sm font-bold text-slate-900">
                      {activeRecord.patientSection.patientName || 'New Healing Record'}
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase ${
                        activeRecord.status === 'completed'
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {activeRecord.status}
                    </span>
                    {saveState === 'saving' && (
                      <span className="hidden shrink-0 text-[11px] font-medium text-blue-700 sm:inline">• Saving…</span>
                    )}
                    {saveState === 'saved' && !isDirty && (
                      <span className="hidden shrink-0 text-[11px] font-medium text-emerald-700 sm:inline">• Saved successfully</span>
                    )}
                    {saveState === 'error' && (
                      <button type="button" onClick={() => void persistRecord()} className="hidden shrink-0 text-[11px] font-medium text-rose-700 underline sm:inline">
                        • Save failed – Retry
                      </button>
                    )}
                    {isDirty && saveState !== 'saving' && saveState !== 'error' && (
                      <span className="hidden shrink-0 text-[11px] font-medium text-amber-700 sm:inline">
                        • Unsaved changes
                      </span>
                    )}
                  </div>
                  <p className="truncate text-xs text-slate-500">
                    {isDirty && <span className="font-medium text-amber-700 sm:hidden">Unsaved · </span>}
                    <span className="hidden sm:inline">ACPH Healing Data Management System · </span>
                    {progress.completedCount} of 6 sections populated
                  </p>
                </div>
              </div>

              {/* Wide screens: clean dedicated action row directly beneath title */}
              <div className="hidden xl:flex w-full flex-wrap items-center gap-1.5 border-t border-slate-100 pt-2">
                {editorActions.map((action) => (
                  <button
                    key={action.key}
                    type="button"
                    disabled={action.disabled}
                    onClick={action.onClick}
                    className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-md px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50 ${ACTION_TONES[action.tone]}`}
                  >
                    <action.icon className="h-3.5 w-3.5 shrink-0" />
                    {action.label}
                  </button>
                ))}
              </div>

              {/* Phones, tablets, small laptops: Save + More menu */}
              <div className="relative flex shrink-0 items-center gap-1.5 xl:hidden">
                <button
                  type="button"
                  onClick={() => void persistRecord('draft')}
                  aria-label="Save Draft"
                  className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50 sm:px-3"
                >
                  <Save className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                  <span className="hidden sm:inline">Save Draft</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActionsOpen((v) => !v)}
                  aria-haspopup="menu"
                  aria-expanded={actionsOpen}
                  aria-label="More actions: export, share, complete"
                  className="inline-flex items-center justify-center gap-1.5 rounded-md bg-slate-900 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 sm:px-3"
                >
                  <MoreVertical className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                  <span className="hidden sm:inline">Export &amp; More</span>
                </button>
                {actionsOpen && (
                  <>
                    <div className="fixed inset-0 z-40" aria-hidden="true" onClick={() => setActionsOpen(false)} />
                    <div
                      role="menu"
                      aria-label="Record actions"
                      className="absolute right-0 top-full z-50 mt-2 w-[min(18rem,calc(100vw-1.5rem))] overflow-hidden rounded-xl border border-slate-200 bg-white p-1.5 shadow-xl"
                    >
                      {editorActions.map((action) => (
                        <button
                          key={action.key}
                          type="button"
                          role="menuitem"
                          disabled={action.disabled}
                          onClick={() => {
                            setActionsOpen(false);
                            action.onClick();
                          }}
                          className="flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left text-sm font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50"
                        >
                          <action.icon className={`h-4 w-4 shrink-0 ${ACTION_ICON_TONES[action.tone]}`} />
                          {action.label}
                        </button>
                      ))}
                    </div>
                  </>
                )}
              </div>
            </div>
          </header>

          {/* Main Editor Workspace: Responsive 2-Column CSS Grid (Sidebar + Document) */}
          <div className="safe-x mx-auto w-full max-w-[1600px] min-h-[calc(100dvh-5rem)] flex-1 pt-3 pb-24 sm:px-6 md:py-5 md:pb-10 grid grid-cols-1 gap-3 md:gap-5 items-start md:grid-cols-[220px_minmax(0,1fr)] lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[280px_minmax(0,1fr)]">
            {/* Phone toolbar row: Sections drawer button + quick Preview toggle */}
            <div className="md:hidden flex min-w-0 items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-expanded={mobileNavOpen}
                aria-controls="acph-section-drawer"
                className="inline-flex min-w-0 flex-1 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 shadow-xs"
              >
                <Menu className="h-4 w-4 shrink-0" />
                <span className="truncate">Sections ({progress.percent}%) · {activeSection}. {SECTIONS.find((s) => s.id === activeSection)?.shortTitle}</span>
              </button>
              <button
                type="button"
                onClick={() => { setPreviewPage(activeSection); setView('preview'); }}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-[#0c1b2e] shadow-xs hover:bg-slate-50"
              >
                <Eye className="h-3.5 w-3.5 text-teal-700" />
                Preview
              </button>
            </div>

            {mobileNavOpen && (
              <div className="md:hidden fixed inset-0 z-40 bg-slate-950/40" aria-hidden="true" onClick={() => setMobileNavOpen(false)} />
            )}

            {/* Left Column: 6-Section Sidebar Navigation (off-canvas drawer on phones) */}
            <aside
              id="acph-section-drawer"
              aria-label="Section navigation"
              className={`${
                mobileNavOpen ? 'translate-x-0 visible' : '-translate-x-full invisible'
              } fixed inset-y-0 left-0 z-50 w-[min(86vw,320px)] overflow-y-auto bg-slate-50 p-3 shadow-2xl transition-transform duration-200 safe-bottom md:visible md:sticky md:top-20 xl:top-[7.25rem] md:bottom-auto md:z-auto md:w-full md:min-w-0 md:translate-x-0 md:max-h-[calc(100dvh-7.5rem)] xl:max-h-[calc(100dvh-9rem)] md:overflow-y-auto md:bg-transparent md:p-0 md:shadow-none md:transition-none md:col-start-1 md:row-start-1 md:row-span-2`}
              style={mobileNavOpen ? { paddingTop: 'max(0.75rem, env(safe-area-inset-top))' } : undefined}
            >
              <div className="md:hidden mb-2 flex items-center justify-between gap-2">
                <span className="text-sm font-bold text-slate-900">ACPH Form Sections</span>
                <div className="flex items-center gap-1.5">
                  <FontSizeControl compact />
                  <button
                    type="button"
                    onClick={() => setMobileNavOpen(false)}
                    aria-label="Close sections menu"
                    className="inline-flex items-center justify-center rounded-md border border-slate-300 bg-white p-2 text-slate-700"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div className="acph-card rounded-2xl p-4 space-y-3">
                <div>
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-700 mb-1">
                    <span>Section Progress</span>
                    <span className={`text-sm font-extrabold tabular-nums ${PROGRESS_TEXT_TONE[getProgressTone(progress.percent)]}`}>
                      {progress.percent}%
                    </span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${PROGRESS_BAR_TONE[getProgressTone(progress.percent)]}`}
                      style={{ width: `${progress.percent}%` }}
                    />
                  </div>
                  <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500">
                    <span>{PROGRESS_LABEL[getProgressTone(progress.percent)]}</span>
                    <span>{progress.completedFields}/{progress.totalFields} fields · {progress.completedCount}/6 pages</span>
                  </div>
                </div>

                <nav aria-label="ACPH Form Sections" className="space-y-1.5">
                  {SECTIONS.map((sec) => {
                    const isActive = activeSection === sec.id;
                    const secProg = progress.sections[sec.id];
                    const tone = getProgressTone(secProg.percent);
                    const hasMultipleSheets = Boolean(secProg.sheets && secProg.sheets.length > 1);
                    return (
                      <div key={sec.id} className="space-y-1">
                        <button
                          type="button"
                          onClick={() => {
                            setActiveSection(sec.id);
                            setMobileNavOpen(false);
                          }}
                          className={`w-full rounded-md border px-3 py-2 text-left transition-colors ${
                            isActive
                              ? 'border-blue-700 bg-blue-50 text-blue-900'
                              : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-bold leading-snug">
                              {sec.id}. {sec.shortTitle}
                            </span>
                            <span
                              title={`${PROGRESS_LABEL[tone]} (${secProg.completedFields}/${secProg.totalFields} applicable fields)`}
                              className={`inline-flex shrink-0 items-center gap-1 text-xs font-extrabold tabular-nums ${PROGRESS_TEXT_TONE[tone]}`}
                            >
                              {secProg.percent === 100 && <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />}
                              {secProg.percent}%
                            </span>
                          </div>
                          <div className="mt-1.5 h-1 w-full rounded-full bg-slate-200 overflow-hidden">
                            <div
                              className={`h-full transition-all duration-300 ${PROGRESS_BAR_TONE[tone]}`}
                              style={{ width: `${secProg.percent}%` }}
                            />
                          </div>
                          <div className="mt-1 flex items-center justify-between text-[10px] text-slate-500">
                            <span>{sec.pageLabel}</span>
                            {secProg.sheets && secProg.sheets.length === 1 && secProg.sheets[0].startedRows !== undefined && (
                              <span>{secProg.sheets[0].startedRows}/{secProg.sheets[0].totalRows} rows</span>
                            )}
                          </div>
                        </button>
                        {hasMultipleSheets && secProg.sheets && (
                          <div className="ml-3 border-l-2 border-slate-200 pl-2.5 space-y-0.5 py-0.5">
                            {secProg.sheets.map((sh) => {
                              const shTone = getProgressTone(sh.percent);
                              return (
                                <div key={sh.id} className="flex items-center justify-between text-[11px]">
                                  <span className="text-slate-600">{sh.label}</span>
                                  <span className={`font-bold tabular-nums ${PROGRESS_TEXT_TONE[shTone]}`}>
                                    {sh.percent}%
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </nav>

                <div className="border-t border-slate-200 pt-3 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => setView('preview')}
                    className="w-full inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                  >
                    <Printer className="h-3.5 w-3.5" />
                    Preview / Print All 6 Pages
                  </button>
                </div>
              </div>
            </aside>

            {/* Main ACPH Document Column */}
            <section className="w-full min-w-0 max-w-5xl mx-auto space-y-3 md:space-y-5 md:col-start-2 md:row-start-1">
              <div key={activeSection} className="acph-card acph-enter rounded-2xl p-4 sm:p-6">
                {activeSection === 1 && (
                  <Section1PatientDetails
                    recordId={activeRecord.id}
                    data={activeRecord.patientSection}
                    onChange={(updated) =>
                      updateActiveRecord((prev) => ({ ...prev, patientSection: updated }))
                    }
                  />
                )}

                {activeSection === 2 && (
                  <Section2ScanningResults
                    sheets={activeRecord.scanningSheets}
                    onChange={(updated) =>
                      updateActiveRecord((prev) => ({ ...prev, scanningSheets: updated }))
                    }
                  />
                )}

                {activeSection === 3 && (
                  <FeedbackSheetEditor
                    sheet={activeRecord.primaryFeedback}
                    pageLabel="ACPH Guidebook – Page 24 (PDF Page 3)"
                    subtitleTag="Feedback Sheet 1"
                    recordId={activeRecord.id}
                    isPersistedOnServer={isPersistedOnServer}
                    symptomNames={getPrimarySymptomNames(activeRecord)}
                    onChange={(updated) =>
                      updateActiveRecord((prev) => ({ ...prev, primaryFeedback: updated }))
                    }
                  />
                )}

                {activeSection === 4 && (
                  <Section4ContinuationSheets
                    sheets={activeRecord.continuationSheets}
                    recordId={activeRecord.id}
                    isPersistedOnServer={isPersistedOnServer}
                    symptomNames={getPrimarySymptomNames(activeRecord)}
                    onChange={(updated) =>
                      updateActiveRecord((prev) => ({ ...prev, continuationSheets: updated }))
                    }
                  />
                )}

                {activeSection === 5 && (
                  <Section5ProtocolUnderstanding
                    rows={activeRecord.protocolRows}
                    onChange={(updated) =>
                      updateActiveRecord((prev) => ({ ...prev, protocolRows: updated }))
                    }
                  />
                )}

                {activeSection === 6 && (
                  <Section6AdditionalComments
                    data={activeRecord.additionalComments}
                    healerSignatureImage={resolvedHealerSignature}
                    onChange={(updated) =>
                      updateActiveRecord((prev) => ({ ...prev, additionalComments: updated }))
                    }
                  />
                )}
              </div>

              {/* Section Footer Navigation & Quick Save */}
              <div className="grid grid-cols-2 items-center gap-2 rounded-lg border border-slate-200 bg-white p-3 sm:flex sm:flex-wrap sm:justify-between sm:gap-3 sm:px-5">
                <button
                  type="button"
                  disabled={activeSection === 1}
                  onClick={() => setActiveSection((s) => Math.max(1, s - 1) as SectionId)}
                  className="inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Previous<span className="hidden sm:inline">&nbsp;Section</span>
                </button>

                <div className="contents sm:flex sm:flex-wrap sm:items-center sm:gap-2">
                  <button
                    type="button"
                    onClick={() => void persistRecord('draft')}
                    className="order-3 col-span-2 inline-flex items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 sm:order-none"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save Draft
                  </button>

                  {activeSection === 6 ? (
                    <button
                      type="button"
                      onClick={() => void persistRecord('completed')}
                      className="inline-flex items-center justify-center gap-1.5 rounded-md bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Save &amp; Complete
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setActiveSection((s) => Math.min(6, s + 1) as SectionId)}
                      className="inline-flex items-center justify-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
                    >
                      Next<span className="hidden sm:inline">&nbsp;Section</span>
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </section>
          </div>
        </div>
      )}

      {signatureModalOpen && (
        <HealerSignatureModal
          currentSignature={authUser.signatureImage ?? null}
          displayName={authUser.displayName}
          onClose={() => setSignatureModalOpen(false)}
          onSaved={(updated, removed) => {
            setAuthUser(updated);
            setSignatureModalOpen(false);
            showToast(removed ? 'Healer signature removed.' : 'Healer signature saved and applied to all your records.');
          }}
        />
      )}

      {sharePatientOpen && activeRecord && (
        <ShareWithPatientModal
          recordId={activeRecord.id}
          patientName={activeRecord.patientSection.patientName}
          patientPhone={activeRecord.patientSection.contactWhatsapp}
          meta={activeMeta}
          auditLogs={activeAuditLogs}
          onClose={() => setSharePatientOpen(false)}
          onMetaUpdated={() => {
            void recordsApi.get(activeRecord.id).then((fresh) => {
              setActiveMeta(fresh.meta);
              setActiveAuditLogs(fresh.auditLogs ?? []);
            }).catch(() => {});
          }}
        />
      )}

      {shareRecord && (
        <WhatsAppShareDialog
          record={shareRecord}
          onClose={() => setShareRecord(null)}
          generateFile={(format) => generateShareFile(shareRecord, format)}
        />
      )}

      <ConfirmDialog
        open={showClearConfirm}
        title="Clear All Fields in This Form?"
        message="This will reset all six sections of the current record back to blank fields. You can still cancel without saving if you haven't saved yet."
        confirmLabel="Clear Form"
        variant="warning"
        onCancel={() => setShowClearConfirm(false)}
        onConfirm={handleClearForm}
      />

      <ConfirmDialog
        open={showLeaveConfirm}
        title="Unsaved Changes"
        message="You have unsaved changes in this healing record. Do you want to save your draft before returning to the dashboard?"
        confirmLabel="Save Draft & Leave"
        secondaryLabel="Discard & Leave"
        cancelLabel="Stay in Editor"
        variant="warning"
        onCancel={() => setShowLeaveConfirm(false)}
        onSecondary={() => {
          setShowLeaveConfirm(false);
          setIsDirty(false);
          setView('dashboard');
        }}
        onConfirm={() => {
          setShowLeaveConfirm(false);
          void persistRecord('draft').then(() => setView('dashboard'));
        }}
      />
    </>
  );
}

export default App;
