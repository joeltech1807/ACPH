import React, { useMemo, useState } from 'react';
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
import { useIsMobile } from '../hooks/useMediaQuery';

interface DashboardProps {
  records: HealingRecord[];
  isLoading: boolean;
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
    <div className="min-h-[100dvh] bg-slate-50 pb-20 sm:pb-10">
      {/* Top Navbar */}
      <header className="border-b border-slate-200 bg-white" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <div className="safe-x mx-auto flex max-w-7xl flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4 sm:px-6 py-3 sm:py-4">
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-10 w-12 shrink-0 flex-col items-center justify-center rounded border border-slate-300 bg-slate-900 text-white">
              <span className="text-xs font-black leading-none">PH</span>
              <span className="text-[6px] font-semibold tracking-wider uppercase mt-0.5 text-slate-200">
                ACPH
              </span>
            </div>
            <div>
              <h1 className="text-lg sm:text-xl font-bold tracking-tight text-slate-900">
                ACPH Healing Data Management System
              </h1>
              <p className="text-xs text-slate-500">
                Digital 6-Page Confidential Healing Data Sheet, Scanning, Feedback &amp; Protocol
                Records
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onNewRecord}
            className="inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white shadow-xs hover:bg-blue-800 transition-colors"
          >
            <Plus className="h-4 w-4" />
            New Healing Record
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 sm:px-6 py-6 space-y-6">
        {/* Local Privacy Banner */}
        <div className="flex items-center gap-2.5 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600">
          <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700" />
          <span>
            <strong>Local-Only Privacy:</strong> All confidential patient records and uploaded
            medical reports are stored locally in your browser&apos;s IndexedDB database and never
            transmitted to external servers.
          </span>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Saved Records
            </div>
            <div className="mt-1 text-2xl font-bold text-slate-900">{stats.total}</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Draft Records
            </div>
            <div className="mt-1 text-2xl font-bold text-amber-700">{stats.drafts}</div>
          </div>
          <div className="rounded-lg border border-slate-200 bg-white p-4">
            <div className="text-xs font-semibold uppercase tracking-wider text-slate-500">
              Completed Records
            </div>
            <div className="mt-1 text-2xl font-bold text-emerald-700">{stats.completed}</div>
          </div>
        </div>

        {/* Search & Filter */}
        <div className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="relative flex-1 max-w-lg">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by Patient Name, Medical Condition, or Healing Number..."
                aria-label="Search Patient"
                className="w-full rounded-md border border-slate-300 bg-white pl-9 pr-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {(['all', 'draft', 'completed'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`rounded-md border px-3 py-1.5 text-xs font-semibold capitalize transition-colors ${
                    statusFilter === st
                      ? 'border-slate-900 bg-slate-900 text-white'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {st === 'all' ? `All (${stats.total})` : st === 'draft' ? `Draft (${stats.drafts})` : `Completed (${stats.completed})`}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Records List */}
        <div className="rounded-lg border border-slate-200 bg-white overflow-hidden">
          <div className="border-b border-slate-200 bg-slate-50 px-4 py-3 flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-800">Saved Healing Records</h2>
            <span className="text-xs text-slate-500">
              Showing {filteredRecords.length} of {records.length}
            </span>
          </div>

          {isLoading ? (
            <div className="p-10 text-center text-sm text-slate-500">Loading local records...</div>
          ) : filteredRecords.length === 0 ? (
            <div className="p-10 text-center space-y-3">
              <p className="text-sm text-slate-600">
                {records.length === 0
                  ? 'No healing records saved yet. Create a new record to begin.'
                  : 'No records match your search criteria.'}
              </p>
              {records.length === 0 && (
                <button
                  type="button"
                  onClick={onNewRecord}
                  className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Create First Healing Record
                </button>
              )}
            </div>
          ) : isMobile ? (
            <div className="divide-y divide-slate-200">
              {filteredRecords.map((record) => {
                const progress = getRecordProgress(record);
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
                      <span>Sections: {progress.completedCount}/6</span>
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
              <table className="w-full min-w-[960px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50/70 text-xs font-semibold uppercase tracking-wider text-slate-600">
                    <th className="px-4 py-3">Patient</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Healing No(s)</th>
                    <th className="px-4 py-3">Sections</th>
                    <th className="px-4 py-3">Last Updated</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200">
                  {filteredRecords.map((record) => {
                    const progress = getRecordProgress(record);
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

                        <td className="px-4 py-3">
                          {record.status === 'completed' ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                              <CheckCircle2 className="h-3 w-3" />
                              Completed
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2.5 py-0.5 text-xs font-semibold text-amber-800">
                              <Clock className="h-3 w-3" />
                              Draft
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3 text-xs text-slate-700">
                          {healingNumbers.length > 0 ? healingNumbers.join(', ') : '—'}
                        </td>

                        <td className="px-4 py-3">
                          <div className="flex items-center gap-2">
                            <div className="h-1.5 w-20 rounded-full bg-slate-200 overflow-hidden">
                              <div
                                className="h-full bg-blue-700"
                                style={{ width: `${progress.percent}%` }}
                              />
                            </div>
                            <span className="text-xs text-slate-600">
                              {progress.completedCount}/6
                            </span>
                          </div>
                        </td>

                        <td className="px-4 py-3 text-xs text-slate-600 whitespace-nowrap">
                          {new Date(record.updatedAt).toLocaleString()}
                        </td>

                        <td className="px-4 py-3">
                          <div className="flex items-center justify-end gap-1.5">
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

