import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Bell,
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
  type PendingUpdateItem,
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
import { PatientUpdatesReviewModal } from './components/healer/PatientUpdatesReviewModal';
import { HealerSignatureModal } from './components/healer/HealerSignatureModal';
import { AcphLogo } from './components/AcphLogo';
import { AmbientBlobs } from './components/AmbientBlobs';
import { LoadingScreen } from './components/LoadingScreen';
import { FontSizeControl } from './components/FontSizeControl';

type ViewMode = 'dashboard' | 'editor' | 'preview';
type ActionTone = 'neutral' | 'gold' | 'emerald' | 'dark';

const ACTION_TONES: Record<ActionTone, string> = {
  neutral: 'acph-btn acph-btn-secondary text-[#181510]',
  gold: 'acph-btn acph-btn-gold text-[#181510]',
  emerald: 'acph-btn border border-emerald-700/30 bg-gradient-to-b from-emerald-700 to-emerald-800 text-white shadow-xs hover:from-emerald-600 hover:to-emerald-700',
  dark: 'acph-btn acph-btn-dark text-[#FAF6EC]',
};

const ACTION_ICON_TONES: Record<ActionTone, string> = {
  neutral: 'text-[#8E6E1B]',
  gold: 'text-[#8E6E1B]',
  emerald: 'text-emerald-700',
  dark: 'text-[#181510]',
};

const PROGRESS_TEXT_TONE: Record<ProgressTone, string> = {
  low: 'text-[#786E5C]',
  in_progress: 'text-[#8E6E1B]',
  nearly: 'text-[#6E5410]',
  complete: 'text-emerald-700',
};

const PROGRESS_BAR_TONE: Record<ProgressTone, string> = {
  low: 'bg-[#C4B79C]',
  in_progress: 'acph-progress-fill-gold',
  nearly: 'acph-progress-fill-gold',
  complete: 'bg-gradient-to-r from-emerald-700 via-emerald-600 to-emerald-500',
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
  const [reviewModalTarget, setReviewModalTarget] = useState<{ recordId: string; patientName: string } | null>(null);
  const [pendingUpdates, setPendingUpdates] = useState<PendingUpdateItem[]>([]);
  const [signatureModalOpen, setSignatureModalOpen] = useState(false);
  const [signatureReturnContext, setSignatureReturnContext] = useState<{
    recordId: string;
    section: SectionId;
    patientName: string;
  } | null>(null);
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
      const [list, pendingRes] = await Promise.all([
        recordsApi.list(),
        recordsApi.listPendingUpdates().catch(() => ({ items: [] as PendingUpdateItem[] })),
      ]);
      setEnvelopes(list);
      setPendingUpdates(pendingRes.items);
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
    setSignatureReturnContext(null);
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
    setSignatureReturnContext(null);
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
        { key: 'complete', label: 'Mark as Completed', icon: CheckCircle2, tone: 'gold', onClick: () => void persistRecord('completed') },
        { key: 'preview', label: 'Preview Before Export', icon: Eye, tone: 'neutral', onClick: () => setView('preview') },
        {
          key: 'import-updates',
          label: activeMeta?.patientRevisionSummary?.hasPendingUpdates
            ? `Import Data from Patient Updates (${activeMeta.patientRevisionSummary.pendingFieldCount})`
            : 'Import Data from Patient Updates',
          icon: Bell,
          tone: activeMeta?.patientRevisionSummary?.hasPendingUpdates ? 'gold' : 'neutral',
          onClick: () => {
            void (async () => {
              const saved = isPersistedOnServer && !isDirty ? activeRecord : await persistRecord('draft', true);
              if (saved) {
                setReviewModalTarget({
                  recordId: saved.id,
                  patientName: saved.patientSection.patientName || 'Patient Record',
                });
              }
            })();
          },
        },
        { key: 'pdf', label: 'EXPORT AS PDF', icon: Download, tone: 'dark', disabled: isExporting, onClick: () => void handleExportPdf(activeRecord) },
        { key: 'docx', label: 'EXPORT AS WORD (DOCX)', icon: FileText, tone: 'neutral', disabled: isExporting, onClick: () => void handleExportDocx(activeRecord) },
        { key: 'share-patient', label: 'Share with Patient', icon: Share2, tone: 'gold', onClick: () => {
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
          className={`no-print acph-enter fixed bottom-16 right-3 left-3 sm:left-auto sm:right-5 sm:bottom-5 sm:max-w-md z-[85] rounded-xl border px-4 py-3 text-sm font-semibold shadow-xl ${
            toast.tone === 'error'
              ? 'border-rose-300 bg-[#FFF5F6] text-rose-900'
              : 'border-[#BF9B30]/50 bg-gradient-to-r from-[#FFFDF7] to-[#FFF6D6] text-[#181510]'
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
            pendingUpdates={pendingUpdates}
            onReviewPatientUpdates={(recordId) => {
              const rec = envelopes.find((e) => e.meta.id === recordId)?.record;
              setReviewModalTarget({ recordId, patientName: rec?.patientSection.patientName || 'Patient Record' });
            }}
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
            <div className="no-print acph-header-glass px-3 sm:px-6 py-2.5 safe-top">
              <div className="mx-auto flex max-w-7xl items-center justify-between gap-2 text-xs">
                <div className="flex min-w-0 items-center gap-2 sm:gap-3.5">
                  <button
                    type="button"
                    onClick={() => setHealerNavOpen(true)}
                    aria-label="Open Healer navigation menu"
                    className="md:hidden acph-btn acph-btn-secondary inline-flex shrink-0 items-center justify-center rounded-xl p-1.5"
                  >
                    <Menu className="h-4 w-4 text-[#8E6E1B]" />
                  </button>
                  <span className="inline-flex min-w-0 items-center gap-2.5">
                    <AcphLogo size="xs" className="shrink-0" />
                    <span className="truncate text-[#181510]">
                      <strong className="text-[#6E5410]">Healer Portal</strong> · {authUser.displayName}{' '}
                      <span className="hidden sm:inline text-[#786E5C]">(@{authUser.username})</span>
                    </span>
                  </span>
                  <div className="hidden md:flex flex-wrap items-center gap-x-3 gap-y-1 border-l border-[#E5DCC8] pl-3.5">
                    <span className="text-[#5C5343]">Total: <strong className="text-[#181510] tabular-nums">{envelopes.length}</strong></span>
                    <span className="text-[#6E5410]">Active Portals: <strong className="tabular-nums">{envelopes.filter((e) => e.meta.hasPatientAccount).length}</strong></span>
                    <span className="text-[#8E6E1B]">Pending Info: <strong className="tabular-nums">{envelopes.filter((e) => !getRecordProgress(e.record).sections[1].isSubstantiallyComplete).length}</strong></span>
                    <span className="text-emerald-700">Completed: <strong className="tabular-nums">{envelopes.filter((e) => e.meta.status === 'completed').length}</strong></span>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
                  <div className="hidden lg:block">
                    <FontSizeControl compact />
                  </div>
                  <button
                    type="button"
                    onClick={() => setSignatureModalOpen(true)}
                    aria-label="Upload Signature"
                    className="acph-btn acph-btn-secondary inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 sm:px-3 py-1.5 text-[11px] font-semibold"
                  >
                    <PenLine className="h-3.5 w-3.5 text-[#8E6E1B]" />
                    <span className="hidden sm:inline">Upload Signature</span>
                    {authUser.signatureImage && (
                      <span className="h-1.5 w-1.5 rounded-full bg-[#F1B501]" title="Signature saved" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleLogout()}
                    aria-label="Sign Out"
                    className="acph-btn hidden md:inline-flex shrink-0 items-center gap-1 rounded-lg border border-rose-200 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-800 hover:bg-rose-100"
                  >
                    <LogOut className="h-3 w-3" /> Sign Out
                  </button>
                </div>
              </div>
            </div>

            {/* Mobile slide-in navigation drawer for Healer Portal */}
            {healerNavOpen && (
              <div className="fixed inset-0 z-50 md:hidden flex" role="dialog" aria-modal="true" aria-label="Healer Navigation">
                <div className="fixed inset-0 bg-[#12100C]/60 backdrop-blur-[2px]" onClick={() => setHealerNavOpen(false)} />
                <div className="acph-drawer-enter acph-dark-hero relative z-10 flex h-full w-[min(20rem,86vw)] flex-col border-r border-[#BF9B30]/30 text-white shadow-2xl safe-top safe-bottom">
                  <div className="acph-shimmer-bar h-[3px] w-full shrink-0" aria-hidden="true" />
                  <div className="flex items-center justify-between gap-2 border-b border-[#3A3224] px-4 py-3.5">
                    <div className="flex min-w-0 items-center gap-2.5">
                      <AcphLogo size="sm" className="border-[#BF9B30]/50" />
                      <div className="min-w-0">
                        <div className="truncate text-sm font-bold text-white">{authUser.displayName}</div>
                        <div className="truncate text-xs text-[#FFE28A]/85">Healer · @{authUser.username}</div>
                      </div>
                    </div>
                    <button type="button" onClick={() => setHealerNavOpen(false)} aria-label="Close navigation menu" className="rounded-lg p-2 text-[#D8CEB8] hover:bg-[#2A2319]">
                      <X className="h-5 w-5" />
                    </button>
                  </div>
                  <div className="flex-1 overflow-y-auto p-4 space-y-4">
                    <div className="grid grid-cols-2 gap-2.5 text-xs">
                      <div className="rounded-xl border border-[#3A3224] bg-[#1C1812]/90 p-3">
                        <div className="text-[#B9AE97]">Total Records</div>
                        <div className="mt-1 text-lg font-bold tabular-nums text-white">{envelopes.length}</div>
                      </div>
                      <div className="rounded-xl border border-[#BF9B30]/35 bg-[#231D14] p-3">
                        <div className="text-[#FFE28A]">Active Portals</div>
                        <div className="mt-1 text-lg font-bold tabular-nums text-[#FFE28A]">{envelopes.filter((e) => e.meta.hasPatientAccount).length}</div>
                      </div>
                      <div className="rounded-xl border border-[#3A3224] bg-[#1C1812]/90 p-3">
                        <div className="text-[#FFC004]">Pending Info</div>
                        <div className="mt-1 text-lg font-bold tabular-nums text-[#FFC004]">{envelopes.filter((e) => !getRecordProgress(e.record).sections[1].isSubstantiallyComplete).length}</div>
                      </div>
                      <div className="rounded-xl border border-[#3A3224] bg-[#1C1812]/90 p-3">
                        <div className="text-emerald-300">Completed</div>
                        <div className="mt-1 text-lg font-bold tabular-nums text-emerald-300">{envelopes.filter((e) => e.meta.status === 'completed').length}</div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => { setHealerNavOpen(false); setSignatureModalOpen(true); }}
                      className="acph-btn flex w-full items-center gap-3 rounded-xl border border-[#BF9B30]/45 bg-[#251F16] px-3.5 py-3 text-sm font-semibold text-[#FAF6EC] hover:border-[#FFE28A] hover:bg-[#31291D]"
                    >
                      <PenLine className="h-4 w-4 text-[#FFC004]" />
                      <span>{authUser.signatureImage ? 'My Signature ✓' : 'Upload Signature'}</span>
                    </button>
                  </div>
                  <div className="border-t border-[#3A3224] p-4 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-[#D8CEB8]">Text Size</span>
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
            {signatureReturnContext && activeRecord && activeRecord.id === signatureReturnContext.recordId && (
              <div className="relative z-10 mx-auto max-w-7xl px-4 pt-4 sm:px-6">
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#BF9B30]/55 bg-[#FFF9E6] px-4 py-3 shadow-xs">
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-[#181510]">
                      Editing: {signatureReturnContext.patientName} (Page {signatureReturnContext.section})
                    </p>
                    <p className="text-[11px] text-[#6E5410]">
                      Your form changes are preserved. Return to Page 6 when ready.
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        setActiveSection(signatureReturnContext.section);
                        setView('editor');
                        setSignatureReturnContext(null);
                      }}
                      className="acph-btn acph-btn-gold inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" />
                      Return to Patient Record
                    </button>
                    <button
                      type="button"
                      onClick={() => setSignatureReturnContext(null)}
                      aria-label="Dismiss return banner"
                      className="rounded-lg p-1.5 text-[#786E5C] hover:bg-[#F3E5B5]/60 hover:text-[#181510]"
                    >
                      <X className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              </div>
            )}
            <Dashboard
              records={records}
              isLoading={isLoading}
              healerSignatureImage={resolvedHealerSignature}
              pendingUpdates={pendingUpdates}
              onReviewPatientUpdates={(recordId) => {
                const rec = records.find((r) => r.id === recordId);
                setReviewModalTarget({ recordId, patientName: rec?.patientSection.patientName || 'Patient Record' });
              }}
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
        <div className="acph-canvas relative min-h-[100dvh] flex flex-col overflow-x-clip">
          <AmbientBlobs intensity="subtle" />
          <header className="acph-header-glass sticky top-0 z-30 safe-x py-2.5 flex flex-wrap items-center gap-2.5 shadow-xs" style={{ paddingTop: 'max(0.625rem, env(safe-area-inset-top))' }}>
            <button
              type="button"
              onClick={() => setView('editor')}
              aria-label="Back to Editor"
              className="acph-btn acph-btn-secondary inline-flex shrink-0 items-center gap-1.5 rounded-lg px-2.5 sm:px-3 py-1.5 text-xs font-semibold"
            >
              <ArrowLeft className="h-4 w-4 sm:h-3.5 sm:w-3.5 text-[#8E6E1B]" />
              <span className="hidden sm:inline">Back to Editor</span>
            </button>
            <span className="min-w-0 truncate text-xs sm:text-sm font-bold text-[#181510] flex-1">
              <span className="hidden md:inline text-[#6E5410]">Original ACPH Document Preview — </span>
              {activeRecord.patientSection.patientName || 'New Record'}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                disabled={isExporting}
                onClick={() => void handleExportPdf(activeRecord)}
                className="acph-btn acph-btn-gold inline-flex items-center gap-1.5 rounded-lg px-2.5 sm:px-3.5 py-1.5 text-xs font-bold disabled:opacity-50"
              >
                <Download className="h-3.5 w-3.5" />
                <span>PDF</span>
              </button>
              <button
                type="button"
                disabled={isExporting}
                onClick={() => void handleExportDocx(activeRecord)}
                className="acph-btn acph-btn-secondary inline-flex items-center gap-1.5 rounded-lg px-2.5 sm:px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
              >
                <FileText className="h-3.5 w-3.5 text-[#8E6E1B]" />
                <span>Word</span>
              </button>
              <button
                type="button"
                onClick={() => handleShareWhatsApp(activeRecord)}
                aria-label="Share on WhatsApp"
                className="acph-btn inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
              >
                <MessageCircle className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">WhatsApp</span>
              </button>
            </div>
          </header>
          <div className="relative z-10 flex-1 p-2 sm:p-5 pb-20 flex justify-center overflow-x-auto">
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
        <div className="acph-canvas relative min-h-[100dvh] flex flex-col overflow-x-clip">
          <AmbientBlobs intensity="subtle" />
          <FloatingTextToolbar />
          {/* Top sticky action bar: full toolbar on wide screens, compact bar + More menu below xl */}
          <header className="no-print acph-header-glass sticky top-0 z-30 shadow-xs" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
            <div className="acph-gold-rule h-[2px] w-full" aria-hidden="true" />
            <div className="safe-x mx-auto flex w-full max-w-[1600px] flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2 sm:px-6 md:py-2.5">
              <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3 2xl:min-w-[300px]">
                <button
                  type="button"
                  onClick={handleBackToDashboard}
                  aria-label="Back to Dashboard"
                  className="acph-btn acph-btn-secondary inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold sm:px-3"
                >
                  <ArrowLeft className="h-4 w-4 sm:h-3.5 sm:w-3.5 text-[#8E6E1B]" />
                  <span className="hidden sm:inline">Back to Dashboard</span>
                </button>
                <AcphLogo size="xs" className="hidden sm:inline-flex" />
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="acph-heading truncate text-sm font-bold text-[#181510]">
                      {activeRecord.patientSection.patientName || 'New Healing Record'}
                    </span>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-bold uppercase tracking-wide ${
                        activeRecord.status === 'completed'
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-[#FFF5CE] text-[#6E5410] border border-[#F1B501]/45'
                      }`}
                    >
                      {activeRecord.status}
                    </span>
                    {saveState === 'saving' && (
                      <span className="hidden shrink-0 text-[11px] font-semibold text-[#8E6E1B] sm:inline">• Saving…</span>
                    )}
                    {saveState === 'saved' && !isDirty && (
                      <span className="hidden shrink-0 text-[11px] font-semibold text-emerald-700 sm:inline">• Saved successfully</span>
                    )}
                    {saveState === 'error' && (
                      <button type="button" onClick={() => void persistRecord()} className="hidden shrink-0 text-[11px] font-semibold text-rose-700 underline sm:inline">
                        • Save failed – Retry
                      </button>
                    )}
                    {isDirty && saveState !== 'saving' && saveState !== 'error' && (
                      <span className="hidden shrink-0 text-[11px] font-semibold text-[#8E6E1B] sm:inline">
                        • Unsaved changes
                      </span>
                    )}
                  </div>
                  <p className="truncate text-xs text-[#786E5C]">
                    {isDirty && <span className="font-semibold text-[#8E6E1B] sm:hidden">Unsaved · </span>}
                    <span className="hidden sm:inline">ACPH Healing Data Management System · </span>
                    {progress.completedCount} of 6 sections populated
                  </p>
                </div>
              </div>

              {/* Wide screens: clean dedicated action row directly beneath title */}
              <div className="hidden xl:flex w-full flex-wrap items-center gap-1.5 border-t border-[#ECE3CF] pt-2">
                {editorActions.map((action) => (
                  <button
                    key={action.key}
                    type="button"
                    disabled={action.disabled}
                    onClick={action.onClick}
                    className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50 ${ACTION_TONES[action.tone]}`}
                  >
                    <action.icon className={`h-3.5 w-3.5 shrink-0 ${action.tone === 'dark' ? 'text-[#FFE28A]' : ''}`} />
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
                  className="acph-btn acph-btn-secondary inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold sm:px-3"
                >
                  <Save className="h-4 w-4 sm:h-3.5 sm:w-3.5 text-[#8E6E1B]" />
                  <span className="hidden sm:inline">Save Draft</span>
                </button>
                <button
                  type="button"
                  onClick={() => setActionsOpen((v) => !v)}
                  aria-haspopup="menu"
                  aria-expanded={actionsOpen}
                  aria-label="More actions: export, share, complete"
                  className="acph-btn acph-btn-dark inline-flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold sm:px-3"
                >
                  <MoreVertical className="h-4 w-4 sm:h-3.5 sm:w-3.5 text-[#FFE28A]" />
                  <span className="hidden sm:inline">Export &amp; More</span>
                </button>
                {actionsOpen && (
                  <>
                    <div className="fixed inset-0 z-40" aria-hidden="true" onClick={() => setActionsOpen(false)} />
                    <div
                      role="menu"
                      aria-label="Record actions"
                      className="acph-card-luxe absolute right-0 top-full z-50 mt-2 w-[min(18rem,calc(100vw-1.5rem))] overflow-hidden rounded-2xl p-1.5 shadow-2xl"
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
                          className="flex w-full items-center gap-3 rounded-xl px-3 py-2.5 text-left text-sm font-medium text-[#181510] hover:bg-[#FFF6D6]/70 disabled:opacity-50"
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

          {activeMeta?.patientRevisionSummary?.hasPendingUpdates && (
            <div
              role="status"
              className="relative z-10 safe-x mx-auto mt-3 w-full max-w-[1600px] sm:px-6"
            >
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border-2 border-[#BF9B30] bg-gradient-to-r from-[#FFFDF5] via-[#FFF6D6] to-[#FFFDF5] px-4 py-3 shadow-sm">
                <div className="flex items-center gap-3 min-w-0">
                  <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#FFE28A] to-[#F1B501] text-[#181510]">
                    <Bell className="h-4 w-4" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-xs font-extrabold text-[#181510]">
                      Patient has submitted new updates – Review Required
                    </p>
                    <p className="text-[11px] text-[#5C5343]">
                      <strong>{activeRecord.patientSection.patientName || 'Patient'}</strong> ·{' '}
                      <strong>{activeMeta.patientRevisionSummary.pendingFieldCount}</strong> changed field(s) ·{' '}
                      Status: <strong className="uppercase">{activeMeta.patientRevisionSummary.latestRevision?.submissionStatus.replace(/_/g, ' ')}</strong> ·{' '}
                      Last updated: {activeMeta.patientRevisionSummary.latestRevision?.updatedAt ? new Date(activeMeta.patientRevisionSummary.latestRevision.updatedAt).toLocaleString() : ''}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setReviewModalTarget({
                    recordId: activeRecord.id,
                    patientName: activeRecord.patientSection.patientName || 'Patient Record',
                  })}
                  className="acph-btn acph-btn-gold shrink-0 rounded-xl px-4 py-2 text-xs font-bold"
                >
                  Import Data from Patient Updates
                </button>
              </div>
            </div>
          )}

          {/* Main Editor Workspace: Responsive 2-Column CSS Grid (Sidebar + Document) */}
          <div className="relative z-10 safe-x mx-auto w-full max-w-[1600px] min-h-[calc(100dvh-5rem)] flex-1 pt-3 pb-24 sm:px-6 md:py-5 md:pb-10 grid grid-cols-1 gap-3 md:gap-5 items-start md:grid-cols-[220px_minmax(0,1fr)] lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[280px_minmax(0,1fr)]">
            {/* Phone toolbar row: Sections drawer button + quick Preview toggle */}
            <div className="md:hidden flex min-w-0 items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => setMobileNavOpen(true)}
                aria-expanded={mobileNavOpen}
                aria-controls="acph-section-drawer"
                className="acph-btn acph-btn-secondary inline-flex min-w-0 flex-1 items-center gap-2 rounded-xl px-3 py-2 text-xs font-semibold"
              >
                <Menu className="h-4 w-4 shrink-0 text-[#8E6E1B]" />
                <span className="truncate">Sections ({progress.percent}%) · {activeSection}. {SECTIONS.find((s) => s.id === activeSection)?.shortTitle}</span>
              </button>
              <button
                type="button"
                onClick={() => { setPreviewPage(activeSection); setView('preview'); }}
                className="acph-btn acph-btn-gold inline-flex shrink-0 items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-bold"
              >
                <Eye className="h-3.5 w-3.5" />
                Preview
              </button>
            </div>

            {mobileNavOpen && (
              <div className="md:hidden fixed inset-0 z-40 bg-[#12100C]/50 backdrop-blur-[1px]" aria-hidden="true" onClick={() => setMobileNavOpen(false)} />
            )}

            {/* Left Column: 6-Section Sidebar Navigation (off-canvas drawer on phones) */}
            <aside
              id="acph-section-drawer"
              aria-label="Section navigation"
              className={`${
                mobileNavOpen ? 'translate-x-0 visible' : '-translate-x-full invisible'
              } fixed inset-y-0 left-0 z-50 w-[min(86vw,320px)] overflow-y-auto bg-[#FAF6EC] p-3 shadow-2xl transition-transform duration-200 safe-bottom md:visible md:sticky md:top-20 xl:top-[7.25rem] md:bottom-auto md:z-auto md:w-full md:min-w-0 md:translate-x-0 md:max-h-[calc(100dvh-7.5rem)] xl:max-h-[calc(100dvh-9rem)] md:overflow-y-auto md:bg-transparent md:p-0 md:shadow-none md:transition-none md:col-start-1 md:row-start-1 md:row-span-2`}
              style={mobileNavOpen ? { paddingTop: 'max(0.75rem, env(safe-area-inset-top))' } : undefined}
            >
              <div className="md:hidden mb-2 flex items-center justify-between gap-2">
                <span className="acph-heading text-sm font-bold text-[#181510]">ACPH Form Sections</span>
                <div className="flex items-center gap-1.5">
                  <FontSizeControl compact />
                  <button
                    type="button"
                    onClick={() => setMobileNavOpen(false)}
                    aria-label="Close sections menu"
                    className="acph-btn acph-btn-secondary inline-flex items-center justify-center rounded-lg p-2"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
              <div className="acph-card-luxe relative overflow-hidden rounded-2xl p-4 space-y-3.5">
                <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
                <div>
                  <div className="flex items-center justify-between text-xs font-bold text-[#181510] mb-1.5">
                    <span className="uppercase tracking-wider text-[11px] text-[#6E5410]">Section Progress</span>
                    <span className={`text-sm font-extrabold tabular-nums ${PROGRESS_TEXT_TONE[getProgressTone(progress.percent)]}`}>
                      {progress.percent}%
                    </span>
                  </div>
                  <div className="acph-progress-track h-2 w-full rounded-full overflow-hidden">
                    <div
                      className={`h-full transition-all duration-300 ${PROGRESS_BAR_TONE[getProgressTone(progress.percent)]}`}
                      style={{ width: `${progress.percent}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[10px] text-[#786E5C]">
                    <span className="font-medium">{PROGRESS_LABEL[getProgressTone(progress.percent)]}</span>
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
                          className={`acph-btn w-full rounded-xl border px-3 py-2.5 text-left ${
                            isActive
                              ? 'acph-pill-active'
                              : 'border-[#E5DCC8] bg-white/95 text-[#4A4335] hover:border-[#BF9B30]/55 hover:bg-[#FFFDF7]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className={`text-xs font-bold leading-snug ${isActive ? 'text-[#181510]' : 'text-[#2B251C]'}`}>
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
                          <div className="acph-progress-track mt-1.5 h-1.5 w-full rounded-full overflow-hidden">
                            <div
                              className={`h-full transition-all duration-300 ${PROGRESS_BAR_TONE[tone]}`}
                              style={{ width: `${secProg.percent}%` }}
                            />
                          </div>
                          <div className="mt-1 flex items-center justify-between text-[10px] text-[#786E5C]">
                            <span>{sec.pageLabel}</span>
                            {secProg.sheets && secProg.sheets.length === 1 && secProg.sheets[0].startedRows !== undefined && (
                              <span>{secProg.sheets[0].startedRows}/{secProg.sheets[0].totalRows} rows</span>
                            )}
                          </div>
                        </button>
                        {hasMultipleSheets && secProg.sheets && (
                          <div className="ml-3 border-l-2 border-[#D8CAAE] pl-2.5 space-y-0.5 py-0.5">
                            {secProg.sheets.map((sh) => {
                              const shTone = getProgressTone(sh.percent);
                              return (
                                <div key={sh.id} className="flex items-center justify-between text-[11px]">
                                  <span className="text-[#5C5343]">{sh.label}</span>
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

                <div className="border-t border-[#E5DCC8] pt-3 flex flex-col gap-2">
                  <button
                    type="button"
                    onClick={() => setView('preview')}
                    className="acph-btn acph-btn-dark w-full inline-flex items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold"
                  >
                    <Printer className="h-3.5 w-3.5 text-[#FFE28A]" />
                    Preview / Print All 6 Pages
                  </button>
                </div>
              </div>
            </aside>

            {/* Main ACPH Document Column */}
            <section className="w-full min-w-0 max-w-5xl mx-auto space-y-3 md:space-y-5 md:col-start-2 md:row-start-1">
              <div key={activeSection} className="acph-card acph-enter relative overflow-hidden rounded-2xl p-4 sm:p-6">
                <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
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
                    recordId={activeRecord.id}
                    isPersistedOnServer={isPersistedOnServer}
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
                    onOpenSignatureUpload={() => {
                      setSignatureReturnContext({
                        recordId: activeRecord.id,
                        section: 6,
                        patientName: activeRecord.patientSection.patientName || 'Patient Record',
                      });
                      setView('dashboard');
                      setSignatureModalOpen(true);
                    }}
                    onChange={(updated) =>
                      updateActiveRecord((prev) => ({ ...prev, additionalComments: updated }))
                    }
                  />
                )}
              </div>

              {/* Section Footer Navigation & Quick Save */}
              <div className="acph-card grid grid-cols-2 items-center gap-2 rounded-2xl p-3 sm:flex sm:flex-wrap sm:justify-between sm:gap-3 sm:px-5">
                <button
                  type="button"
                  disabled={activeSection === 1}
                  onClick={() => setActiveSection((s) => Math.max(1, s - 1) as SectionId)}
                  className="acph-btn acph-btn-secondary inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5 text-[#8E6E1B]" />
                  Previous<span className="hidden sm:inline">&nbsp;Section</span>
                </button>

                <div className="contents sm:flex sm:flex-wrap sm:items-center sm:gap-2">
                  <button
                    type="button"
                    onClick={() => void persistRecord('draft')}
                    className="acph-btn acph-btn-secondary order-3 col-span-2 inline-flex items-center justify-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold sm:order-none"
                  >
                    <Save className="h-3.5 w-3.5 text-[#8E6E1B]" />
                    Save Draft
                  </button>

                  {activeSection === 6 ? (
                    <button
                      type="button"
                      onClick={() => void persistRecord('completed')}
                      className="acph-btn acph-btn-gold inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Save &amp; Complete
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setActiveSection((s) => Math.min(6, s + 1) as SectionId)}
                      className="acph-btn acph-btn-gold inline-flex items-center justify-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold"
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

      {reviewModalTarget && (
        <PatientUpdatesReviewModal
          recordId={reviewModalTarget.recordId}
          patientName={reviewModalTarget.patientName}
          onClose={() => {
            setReviewModalTarget(null);
            void refreshRecords(true);
          }}
          onImported={(updatedEnv) => {
            if (activeRecord && activeRecord.id === updatedEnv.meta.id) {
              setActiveRecord(updatedEnv.record);
              setActiveMeta(updatedEnv.meta);
            }
            setEnvelopes((prev) => prev.map((e) => (e.meta.id === updatedEnv.meta.id ? updatedEnv : e)));
            void refreshRecords(true);
            showToast('Accepted patient updates imported into the official record.');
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
