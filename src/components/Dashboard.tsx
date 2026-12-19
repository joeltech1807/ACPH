import React, { useMemo, useState } from 'react';
import { AcphLogo } from './AcphLogo';
import {
  CheckCircle2,
  Clock,
  Copy,
  Download,
  Edit3,
  Eye,
  FileText,
  MessageCircle,
  Plus,
  Search,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { HealingRecord, RecordStatus } from '../types/healingRecord';
import {
  extractAllHealingNumbers,
  getRecordProgress,
  matchesSearchQuery,
} from '../utils/recordFactory';
import { ConfirmDialog } from './ConfirmDialog';
import { EmptyRecordsIllustration, EmptySearchIllustration } from './Illustrations';
import { useIsMobile } from '../hooks/useMediaQuery';

interface DashboardProps {
  records: HealingRecord[];
  isLoading: boolean;
  healerSignatureImage?: string | null;
  onNewRecord: () => void;
  onEditRecord: (record: HealingRecord) => void;
  onDuplicateRecord: (record: HealingRecord) => void;
  onPreviewRecord: (record: HealingRecord) => void;
  onExportPdf: (record: HealingRecord) => void;
  onExportDocx: (record: HealingRecord) => void;
  onShareWhatsApp: (record: HealingRecord) => void;
  onDeleteRecord: (recordId: string) => void;
}

export const Dashboard: React.FC<DashboardProps> = ({
  records,
  isLoading,
  healerSignatureImage,
  onNewRecord,
  onEditRecord,
  onDuplicateRecord,
  onPreviewRecord,
  onExportPdf,
  onExportDocx,
  onShareWhatsApp,
  onDeleteRecord,
}) => {
  const isMobile = useIsMobile();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | RecordStatus>('all');
  const [pendingDelete, setPendingDelete] = useState<HealingRecord | null>(null);

  const stats = useMemo(() => {
    const drafts = records.filter((r) => r.status === 'draft').length;
    const completed = records.filter((r) => r.status === 'completed').length;
    return { total: records.length, drafts, completed };
  }, [records]);

  const filteredRecords = useMemo(() => {
    return records.filter((record) => {
      if (statusFilter !== 'all' && record.status !== statusFilter) return false;
      return matchesSearchQuery(record, searchQuery);
    });
  }, [records, statusFilter, searchQuery]);

  return (
    <div className="acph-canvas min-h-[100dvh] pb-20 sm:pb-12">
      {/* Top Navbar */}
      <header className="acph-header-glass border-b border-slate-200/80" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <div className="safe-x mx-auto flex max-w-7xl flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4 sm:px-6 py-3.5 sm:py-4">
          <div className="flex min-w-0 items-center gap-3.5">
            <AcphLogo size="md" className="ring-1 ring-amber-700/10" />
            <div>
              <h1 className="acph-heading text-lg sm:text-xl font-bold text-[#0c1b2e]">
                ACPH Healing Data Management System
              </h1>
              <p className="text-xs text-slate-500">
                Confidential 6-Page Healing Data Sheet, Scanning, Feedback &amp; Protocol Records
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onNewRecord}
            className="acph-btn inline-flex items-center justify-center gap-2 rounded-xl bg-[#0c1b2e] px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#152942]"
          >
            <Plus className="h-4 w-4 text-teal-300" />
            New Healing Record
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 sm:px-6 py-6 space-y-6 acph-enter">
        {/* Privacy Banner */}
        <div className="flex items-center gap-3 rounded-xl border border-teal-200/70 bg-teal-50/50 px-4 py-2.5 text-xs text-slate-700">
          <ShieldCheck className="h-4 w-4 shrink-0 text-teal-700" />
          <span>
            <strong className="text-[#0c1b2e]">Confidential Clinical Workspace:</strong> Patient records and uploaded reports are strictly isolated by role-based access control. AI dictation and text polish run locally in your browser.
          </span>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 min-[360px]:grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
          <div className="acph-card acph-card-hover acph-enter acph-stagger-1 relative overflow-hidden rounded-2xl p-3.5 sm:p-5">
            <div className="absolute inset-x-0 top-0 h-[3px] bg-[#0c1b2e]" aria-hidden="true" />
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Saved Records
              </div>
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-[#0c1b2e]">
                <FileText className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-1.5 sm:mt-2 text-2xl sm:text-3xl font-extrabold tabular-nums text-[#0c1b2e]">{stats.total}</div>
            <p className="mt-1 text-[11px] text-slate-500">Total active &amp; completed sheets</p>
          </div>
          <div className="acph-card acph-card-hover acph-enter acph-stagger-2 relative overflow-hidden rounded-2xl p-3.5 sm:p-5">
            <div className="absolute inset-x-0 top-0 h-[3px] bg-amber-500" aria-hidden="true" />
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Draft Records
              </div>
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
                <Clock className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-1.5 sm:mt-2 text-2xl sm:text-3xl font-extrabold tabular-nums text-amber-700">{stats.drafts}</div>
            <p className="mt-1 text-[11px] text-slate-500">In progress documentation</p>
          </div>
          <div className="acph-card acph-card-hover acph-enter acph-stagger-3 relative overflow-hidden rounded-2xl p-3.5 sm:p-5 min-[360px]:col-span-2 sm:col-span-1">
            <div className="absolute inset-x-0 top-0 h-[3px] bg-teal-600" aria-hidden="true" />
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
                Completed Records
              </div>
              <span className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-teal-50 text-teal-700">
                <CheckCircle2 className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-1.5 sm:mt-2 text-2xl sm:text-3xl font-extrabold tabular-nums text-teal-700">{stats.completed}</div>
            <p className="mt-1 text-[11px] text-slate-500">Ready for archive &amp; export</p>
          </div>
        </div>

        {/* Search & Filter */}
        <div className="acph-card rounded-2xl p-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="relative flex-1 max-w-lg">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by Patient Name, Medical Condition, or Healing Number..."
                aria-label="Search Patient"
                className="w-full rounded-xl border border-slate-200 bg-slate-50/70 pl-10! pr-3 py-2 text-sm text-slate-900 transition-colors focus:border-teal-600 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-600/15"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 rounded-xl bg-slate-100/80 p-1">
              {(['all', 'draft', 'completed'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`acph-btn rounded-lg px-3 py-1.5 text-xs font-semibold capitalize ${
                    statusFilter === st
                      ? 'bg-[#0c1b2e] text-white shadow-xs'
                      : 'text-slate-600 hover:bg-white hover:text-slate-900'
                  }`}
                >
                  {st === 'all' ? `All (${stats.total})` : st === 'draft' ? `Draft (${stats.drafts})` : `Completed (${stats.completed})`}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Records List */}
        <div className="acph-card rounded-2xl overflow-hidden">
          <div className="border-b border-slate-200/80 bg-[#fbfaf7] px-5 py-3.5 flex items-center justify-between">
            <h2 className="acph-heading text-sm font-bold text-[#0c1b2e]">Saved Healing Records</h2>
            <span className="rounded-full border border-slate-200 bg-white px-2.5 py-0.5 text-[11px] font-medium text-slate-600 tabular-nums">
              Showing {filteredRecords.length} of {records.length}
            </span>
          </div>

          {isLoading ? (
            <div className="p-8 space-y-3" aria-busy="true">
              {[0, 1, 2].map((n) => (
                <div key={n} className="h-14 w-full animate-pulse rounded-xl bg-slate-100" />
              ))}
            </div>
          ) : filteredRecords.length === 0 ? (
            <div className="px-6 py-12 text-center flex flex-col items-center space-y-3">
              {records.length === 0 ? <EmptyRecordsIllustration /> : <EmptySearchIllustration />}
              <p className="text-sm font-medium text-slate-700 max-w-sm">
                {records.length === 0
                  ? 'No healing records saved yet. Create your first confidential record to begin.'
                  : 'No records match your current search or filter.'}
              </p>
              {records.length === 0 && (
                <button
                  type="button"
                  onClick={onNewRecord}
                  className="acph-btn mt-1 inline-flex items-center gap-1.5 rounded-xl bg-[#0c1b2e] px-4 py-2 text-xs font-semibold text-white shadow-sm hover:bg-[#152942]"
                >
                  <Plus className="h-3.5 w-3.5 text-teal-300" />
                  Create First Healing Record
                </button>
              )}
            </div>
          ) : isMobile ? (
            <div className="divide-y divide-slate-200">
              {filteredRecords.map((record) => {
                const progress = getRecordProgress(record, { role: 'healer', healerSignatureImage });
                const healingNumbers = extractAllHealingNumbers(record);
                return (
                  <div key={record.id} className="p-3.5 space-y-2.5">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-semibold text-slate-900">
                          {record.patientSection.patientName || 'Untitled Patient'}
                        </div>
                        <div className="text-xs text-slate-500 line-clamp-2">
                          {record.patientSection.medicalConditionDiagnosis || 'No diagnosis entered'}
                        </div>
                      </div>
                      {record.status === 'completed' ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                          <CheckCircle2 className="h-3 w-3" />
                          Completed
                        </span>
                      ) : (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                          <Clock className="h-3 w-3" />
                          Draft
                        </span>
                      )}
                    </div>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-600">
                      <span>Completion: <strong>{progress.percent}%</strong> ({progress.completedCount}/6 pages)</span>
                      {healingNumbers.length > 0 && <span>Healing #: {healingNumbers.join(', ')}</span>}
                      <span>{new Date(record.updatedAt).toLocaleDateString()}</span>
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5 pt-1">
                      <button type="button" onClick={() => onEditRecord(record)} className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"><Edit3 className="h-3.5 w-3.5" />Edit</button>
                      <button type="button" onClick={() => onDuplicateRecord(record)} className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"><Copy className="h-3.5 w-3.5" />Make a Copy</button>
                      <button type="button" onClick={() => onPreviewRecord(record)} className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"><Eye className="h-3.5 w-3.5" />Preview</button>
                      <button type="button" onClick={() => onExportPdf(record)} className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"><Download className="h-3.5 w-3.5" />PDF</button>
                      <button type="button" onClick={() => onExportDocx(record)} className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"><FileText className="h-3.5 w-3.5" />DOCX</button>
                      <button type="button" onClick={() => onShareWhatsApp(record)} className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50"><MessageCircle className="h-3.5 w-3.5" />WhatsApp</button>
                      <button type="button" onClick={() => setPendingDelete(record)} aria-label={`Delete record ${record.patientSection.patientName || 'Untitled'}`} className="inline-flex items-center justify-center rounded border border-red-200 bg-white p-1.5 text-red-600 hover:bg-red-50"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[1080px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold uppercase tracking-wider text-slate-600 [&_th]:whitespace-nowrap">
                    <th className="px-3 py-3">Patient</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3">Healing #</th>
                    <th className="px-3 py-3">Progress</th>
                    <th className="px-3 py-3">Last Updated</th>
                    <th className="px-3 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredRecords.map((record) => {
                    const progress = getRecordProgress(record, { role: 'healer', healerSignatureImage });
                    const healingNumbers = extractAllHealingNumbers(record);
                    return (
                      <tr key={record.id} className="hover:bg-slate-50/70">
                        <td className="px-4 py-3">
                          <div className="font-semibold text-slate-900">
                            {record.patientSection.patientName || 'Untitled Patient'}
                          </div>
                          <div className="text-xs text-slate-500 truncate max-w-[240px]">
                            {record.patientSection.medicalConditionDiagnosis ||
                              'No diagnosis entered'}
                          </div>
                        </td>

                        <td className="px-4 py-3 whitespace-nowrap">
                          {record.status === 'completed' ? (
                            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                              <CheckCircle2 className="h-3 w-3 shrink-0" />
                              Completed
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                              <Clock className="h-3 w-3 shrink-0" />
                              Draft
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3 text-xs text-slate-700 whitespace-nowrap">
                          {healingNumbers.length > 0 ? healingNumbers.join(', ') : '—'}
                        </td>

                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-20 shrink-0 rounded-full bg-slate-200 overflow-hidden">
                              <div
                                className="h-full bg-teal-600"
                                style={{ width: `${progress.percent}%` }}
                              />
                            </div>
                            <span className="whitespace-nowrap text-xs font-bold tabular-nums text-slate-700">
                              {progress.percent}%
                            </span>
                          </div>
                        </td>

                        <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                          {new Date(record.updatedAt).toLocaleString()}
                        </td>

                        <td className="px-3 py-3 whitespace-nowrap">
                          <div className="flex items-center justify-end gap-1 whitespace-nowrap [&_button]:whitespace-nowrap [&_button]:shrink-0 [&_button]:px-2 [&_button]:py-1 [&_button]:text-[11px]">
                            <button
                              type="button"
                              onClick={() => onEditRecord(record)}
                              className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              title="Edit Record"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => onDuplicateRecord(record)}
                              className="inline-flex items-center gap-1 whitespace-nowrap rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              title="Make a Copy of this Record"
                            >
                              <Copy className="h-3.5 w-3.5" />
                              Make a Copy
                            </button>
                            <button
                              type="button"
                              onClick={() => onPreviewRecord(record)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              title="Preview Document"
                            >
                              <Eye className="h-3.5 w-3.5" />
                              Preview
                            </button>
                            <button
                              type="button"
                              onClick={() => onExportPdf(record)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              title="Export as PDF"
                            >
                              <Download className="h-3.5 w-3.5" />
                              PDF
                            </button>
                            <button
                              type="button"
                              onClick={() => onExportDocx(record)}
                              className="inline-flex items-center gap-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
                              title="Export as Word (DOCX)"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              DOCX
                            </button>
                            <button
                              type="button"
                              onClick={() => onShareWhatsApp(record)}
                              className="inline-flex items-center gap-1 rounded border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50"
                              title="Share document with WhatsApp"
                            >
                              <MessageCircle className="h-3.5 w-3.5" />
                              WhatsApp
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDelete(record)}
                              className="inline-flex items-center rounded border border-red-200 bg-white p-1.5 text-red-600 hover:bg-red-50"
                              title="Delete Record"
                              aria-label={`Delete record ${record.patientSection.patientName || 'Untitled'}`}
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </main>

      <ConfirmDialog
        open={Boolean(pendingDelete)}
        title="Permanently Delete Healing Record?"
        message={`This will permanently delete the record for "${
          pendingDelete?.patientSection.patientName || 'Untitled Patient'
        }" along with any uploaded medical reports and protocol attachments. This action cannot be undone.`}
        confirmLabel="Delete Permanently"
        variant="danger"
        onCancel={() => setPendingDelete(null)}
        onConfirm={() => {
          if (pendingDelete) {
            onDeleteRecord(pendingDelete.id);
            setPendingDelete(null);
          }
        }}
      />
    </div>
  );
};

