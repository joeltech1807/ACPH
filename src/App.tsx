import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eraser,
  Eye,
  FileText,
  MessageCircle,
  Printer,
  Save,
} from 'lucide-react';
import {
  HealingRecord,
  RecordStatus,
  SECTIONS,
  SectionId,
} from './types/healingRecord';
import {
  createBlankHealingRecord,
  getRecordProgress,
} from './utils/recordFactory';
import {
  deleteRecord as dbDeleteRecord,
  listRecords,
  saveRecord as dbSaveRecord,
} from './db/storage';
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
import { AcpHVoiceAssistant } from './components/AcpHVoiceAssistant';
import { PwaControls } from './components/PwaControls';

type ViewMode = 'dashboard' | 'editor' | 'preview';

export function App() {
  const [view, setView] = useState<ViewMode>('dashboard');
  const [records, setRecords] = useState<HealingRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [activeRecord, setActiveRecord] = useState<HealingRecord | null>(null);
  const [shareRecord, setShareRecord] = useState<HealingRecord | null>(null);
  const [activeSection, setActiveSection] = useState<SectionId>(1);
  const [previewPage, setPreviewPage] = useState(1);
  const [isDirty, setIsDirty] = useState(false);
  const [isExporting, setIsExporting] = useState(false);
  const [toast, setToast] = useState<{ text: string; tone: 'success' | 'error' } | null>(null);

  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [assistantExpanded, setAssistantExpanded] = useState(false);
  const [mobileNavOpen, setMobileNavOpen] = useState(false);

  const showToast = useCallback((text: string, tone: 'success' | 'error' = 'success') => {
    setToast({ text, tone });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(t);
  }, [toast]);

  const refreshRecords = useCallback(async () => {
    setIsLoading(true);
    try {
      const list = await listRecords();
      setRecords(list);
    } catch {
      showToast('Failed to read local database.', 'error');
    } finally {
      setIsLoading(false);
    }
  }, [showToast]);

  useEffect(() => {
    void refreshRecords();
  }, [refreshRecords]);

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
    setActiveRecord(createBlankHealingRecord());
    setActiveSection(1);
    setIsDirty(false);
    setView('editor');
  };

  const handleEditRecord = (record: HealingRecord) => {
    setActiveRecord(structuredClone(record));
    setActiveSection(1);
    setIsDirty(false);
    setView('editor');
  };

  const handlePreviewFromDashboard = (record: HealingRecord) => {
    setActiveRecord(structuredClone(record));
    setIsDirty(false);
    setView('preview');
  };

  const updateActiveRecord = (updater: (prev: HealingRecord) => HealingRecord) => {
    setActiveRecord((prev) => {
      if (!prev) return prev;
      return updater(prev);
    });
    setIsDirty(true);
  };

  const persistRecord = async (statusOverride?: RecordStatus): Promise<HealingRecord | null> => {
    if (!activeRecord) return null;
    try {
      const toSave: HealingRecord = {
        ...activeRecord,
        status: statusOverride ?? activeRecord.status,
      };
      const saved = await dbSaveRecord(toSave);
      setActiveRecord(saved);
      setIsDirty(false);
      await refreshRecords();
      showToast(
        saved.status === 'completed'
          ? 'Record saved and marked as Completed.'
          : 'Draft saved locally.'
      );
      return saved;
    } catch {
      showToast('Failed to save record to IndexedDB.', 'error');
      return null;
    }
  };

  const handleDeleteRecord = async (recordId: string) => {
    try {
      await dbDeleteRecord(recordId);
      await refreshRecords();
      showToast('Record permanently deleted.');
    } catch {
      showToast('Failed to delete record.', 'error');
    }
  };

  const handleExportPdf = async (targetRecord?: HealingRecord) => {
    const rec = targetRecord ?? activeRecord;
    if (!rec) return;
    setIsExporting(true);
    try {
      const pdfBytes = await exportToPdf(rec);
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
      const blob = await exportToDocx(rec);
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
      const bytes = await exportToPdf(record);
      return new File([bytes.buffer as ArrayBuffer], `${base}_ACPH_Healing_Sheet.pdf`, { type: 'application/pdf' });
    }
    const blob = await exportToDocx(record);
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
    () => (activeRecord ? getRecordProgress(activeRecord) : null),
    [activeRecord]
  );

  return (
    <>
      <PwaControls blockUpdate={view === 'editor' && isDirty} />
      {toast && (
        <div
          role="status"
          className={`no-print fixed bottom-5 right-5 z-50 rounded-lg border px-4 py-3 text-sm font-medium shadow-lg ${
            toast.tone === 'error'
              ? 'border-red-300 bg-red-50 text-red-900'
              : 'border-emerald-300 bg-emerald-50 text-emerald-900'
          }`}
        >
          {toast.text}
        </div>
      )}

      {view === 'dashboard' && (
        <Dashboard
          records={records}
          isLoading={isLoading}
          onNewRecord={handleNewRecord}
          onEditRecord={handleEditRecord}
          onPreviewRecord={handlePreviewFromDashboard}
          onExportPdf={(rec) => void handleExportPdf(rec)}
          onExportDocx={(rec) => void handleExportDocx(rec)}
          onShareWhatsApp={handleShareWhatsApp}
          onDeleteRecord={(id) => void handleDeleteRecord(id)}
        />
      )}

      {view === 'preview' && activeRecord && (
        <div className="min-h-screen bg-slate-100 flex flex-col">
          <header className="sticky top-0 z-30 border-b border-slate-200 bg-white px-4 py-3 flex items-center gap-3 shadow-sm">
            <button
              onClick={() => setView('editor')}
              className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Back to Editor
            </button>
            <span className="text-sm font-bold text-slate-900 flex-1">
              Original ACPH Document Preview — {activeRecord.patientSection.patientName || 'New Record'}
            </span>
            <button
              disabled={isExporting}
              onClick={() => void handleExportPdf(activeRecord)}
              className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              Export PDF
            </button>
            <button
              disabled={isExporting}
              onClick={() => void handleExportDocx(activeRecord)}
              className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
            >
              <FileText className="h-3.5 w-3.5" />
              Export Word
            </button>
            <button type="button" onClick={() => handleShareWhatsApp(activeRecord)} className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800">
              <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
            </button>
          </header>
          <div className="flex-1 p-4 flex justify-center">
            <div className="w-full max-w-3xl">
              <PdfPreview
                record={activeRecord}
                activePage={previewPage}
                onPageChange={setPreviewPage}
              />
            </div>
          </div>
        </div>
      )}

      {view === 'editor' && activeRecord && progress && (
        <div className="min-h-screen bg-slate-50 flex flex-col">
          <FloatingTextToolbar />
          {/* Top sticky action bar */}
          <header className="no-print sticky top-0 z-30 border-b border-slate-200 bg-white">
            <div className="mx-auto flex w-full max-w-[1600px] flex-wrap items-center justify-between gap-2.5 px-4 sm:px-6 py-3">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={handleBackToDashboard}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                  Back to Dashboard
                </button>
                <div>
                  <div className="flex items-center gap-2">
                    <span className="text-sm font-bold text-slate-900">
                      {activeRecord.patientSection.patientName || 'New Healing Record'}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-semibold uppercase ${
                        activeRecord.status === 'completed'
                          ? 'bg-emerald-50 text-emerald-800 border border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border border-amber-200'
                      }`}
                    >
                      {activeRecord.status}
                    </span>
                    {isDirty && (
                      <span className="text-[11px] font-medium text-amber-700">
                        • Unsaved changes
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-slate-500">
                    ACPH Healing Data Management System · {progress.completedCount} of 6 sections
                    populated
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowClearConfirm(true)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  <Eraser className="h-3.5 w-3.5" />
                  Clear Form
                </button>
                <button
                  type="button"
                  onClick={() => void persistRecord('draft')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <Save className="h-3.5 w-3.5" />
                  Save Draft
                </button>
                <button
                  type="button"
                  onClick={() => void persistRecord('completed')}
                  className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  Mark as Completed
                </button>
                <button
                  type="button"
                  onClick={() => setView('preview')}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                >
                  <Eye className="h-3.5 w-3.5" />
                  Preview Before Export
                </button>
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => void handleExportPdf(activeRecord)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50"
                >
                  <Download className="h-3.5 w-3.5" />
                  EXPORT AS PDF
                </button>
                <button
                  type="button"
                  disabled={isExporting}
                  onClick={() => void handleExportDocx(activeRecord)}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <FileText className="h-3.5 w-3.5" />
                  EXPORT AS WORD (DOCX)
                </button>
                <button type="button" onClick={() => handleShareWhatsApp(activeRecord)} className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-800">
                  <MessageCircle className="h-3.5 w-3.5" /> WhatsApp
                </button>
              </div>
            </div>
          </header>

          {/* Main Editor Workspace: Responsive CSS Grid (Sidebar + Document + Top-Right AI Assistant) */}
          <div
            className={`mx-auto w-full max-w-[1600px] flex-1 px-4 sm:px-6 py-5 grid grid-cols-1 gap-5 items-start ${
              assistantExpanded
                ? 'md:grid-cols-[220px_minmax(0,1fr)] lg:grid-cols-[230px_minmax(0,1fr)_360px] xl:grid-cols-[260px_minmax(0,1fr)_400px]'
                : 'md:grid-cols-[220px_minmax(0,1fr)] lg:grid-cols-[260px_minmax(0,1fr)] xl:grid-cols-[280px_minmax(0,1fr)]'
            }`}
          >
            {/* Mobile Collapsible Section Drawer Toggle */}
            <div className="md:hidden flex items-center justify-between gap-2 w-full order-1">
              <button
                type="button"
                onClick={() => setMobileNavOpen((v) => !v)}
                aria-expanded={mobileNavOpen}
                className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 shadow-xs"
              >
                <span>Sections ({progress.completedCount}/6)</span>
                <span className="text-slate-500">{mobileNavOpen ? '▲' : '▼'}</span>
              </button>
            </div>

            {/* Left Column: 6-Section Sidebar Navigation */}
            <aside
              className={`${
                mobileNavOpen ? 'block' : 'hidden'
              } md:block w-full min-w-0 order-2 md:order-none md:col-start-1 md:row-start-1 md:row-span-2 lg:row-span-1 md:sticky md:top-28 xl:top-20`}
            >
              <div className="rounded-lg border border-slate-200 bg-white p-4 space-y-3">
                <div>
                  <div className="flex items-center justify-between text-xs font-semibold text-slate-700 mb-1.5">
                    <span>Section Progress</span>
                    <span>{progress.completedCount}/6</span>
                  </div>
                  <div className="h-2 w-full rounded-full bg-slate-200 overflow-hidden">
                    <div
                      className="h-full bg-blue-700 transition-all"
                      style={{ width: `${progress.percent}%` }}
                    />
                  </div>
                </div>

                <nav aria-label="ACPH Form Sections" className="space-y-1.5">
                  {SECTIONS.map((sec) => {
                    const isActive = activeSection === sec.id;
                    const secProg = progress.sections[sec.id];
                    return (
                      <button
                        key={sec.id}
                        type="button"
                        onClick={() => {
                          setActiveSection(sec.id);
                          setMobileNavOpen(false);
                        }}
                        className={`w-full rounded-md border px-3 py-2.5 text-left transition-colors ${
                          isActive
                            ? 'border-blue-700 bg-blue-50 text-blue-900'
                            : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold">
                            {sec.id}. {sec.shortTitle}
                          </span>
                          {secProg.isSubstantiallyComplete ? (
                            <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                          ) : secProg.hasAnyData ? (
                            <span className="h-2 w-2 rounded-full bg-amber-500 shrink-0" />
                          ) : (
                            <span className="h-2 w-2 rounded-full bg-slate-300 shrink-0" />
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">{sec.pageLabel}</div>
                      </button>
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
            <section
              className={`w-full min-w-0 max-w-5xl mx-auto space-y-5 order-4 md:order-none md:col-start-2 ${
                assistantExpanded ? 'md:row-start-2 lg:row-start-1' : 'md:row-start-2'
              }`}
            >
              <div className="rounded-lg border border-slate-200 bg-white p-5 sm:p-6 shadow-xs">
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
                    pageLabel="ACPH Guidebook – Page 24"
                    onChange={(updated) =>
                      updateActiveRecord((prev) => ({ ...prev, primaryFeedback: updated }))
                    }
                  />
                )}

                {activeSection === 4 && (
                  <Section4ContinuationSheets
                    sheets={activeRecord.continuationSheets}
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
                    onChange={(updated) =>
                      updateActiveRecord((prev) => ({ ...prev, additionalComments: updated }))
                    }
                  />
                )}
              </div>

              {/* Section Footer Navigation & Quick Save */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-5 py-3">
                <button
                  type="button"
                  disabled={activeSection === 1}
                  onClick={() => setActiveSection((s) => Math.max(1, s - 1) as SectionId)}
                  className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-40"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                  Previous Section
                </button>

                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void persistRecord('draft')}
                    className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Save Draft
                  </button>

                  {activeSection === 6 ? (
                    <button
                      type="button"
                      onClick={() => void persistRecord('completed')}
                      className="inline-flex items-center gap-1.5 rounded-md bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Save &amp; Complete
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setActiveSection((s) => Math.min(6, s + 1) as SectionId)}
                      className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
                    >
                      Next Section
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </section>

            {/* Single Persistent AI Assistant Instance (Top-Right when collapsed, Right-Docked when expanded) */}
            <div
              className={
                assistantExpanded
                  ? 'w-full min-w-0 order-3 md:order-none md:col-start-2 md:row-start-1 lg:col-start-3 lg:row-start-1 lg:sticky lg:top-24 xl:top-20'
                  : 'w-full flex justify-end order-3 md:order-none md:col-start-2 md:row-start-1'
              }
            >
              <AcpHVoiceAssistant
                record={activeRecord}
                section={activeSection}
                onSectionChange={setActiveSection}
                onUpdateRecord={updateActiveRecord}
                onExpandedChange={setAssistantExpanded}
              />
            </div>
          </div>
        </div>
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
