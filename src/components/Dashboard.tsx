import React, { useMemo, useState } from 'react';
import { AcphLogo } from './AcphLogo';
import {
  Bell,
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
import type { PendingUpdateItem } from '../api/client';
import { HealingRecord, RecordStatus } from '../types/healingRecord';
import {
  extractAllHealingNumbers,
  getRecordProgress,
  matchesSearchQuery,
} from '../utils/recordFactory';
import { ConfirmDialog } from './ConfirmDialog';
import { AmbientBlobs } from './AmbientBlobs';
import { EmptyRecordsIllustration, EmptySearchIllustration, WellnessBannerAccent } from './Illustrations';
import { useIsMobile } from '../hooks/useMediaQuery';

interface DashboardProps {
  records: HealingRecord[];
  isLoading: boolean;
  healerSignatureImage?: string | null;
  pendingUpdates?: PendingUpdateItem[];
  onReviewPatientUpdates?: (recordId: string) => void;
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
  pendingUpdates = [],
  onReviewPatientUpdates,
  onNewRecord,
  onEditRecord,
  onDuplicateRecord,
  onPreviewRecord,
  onExportPdf,
  onExportDocx,
  onShareWhatsApp,
  onDeleteRecord,
}) => {
  const pendingByRecord = useMemo(() => {
    const map = new Map<string, PendingUpdateItem>();
    for (const item of pendingUpdates) map.set(item.recordId, item);
    return map;
  }, [pendingUpdates]);
  const isMobile = useIsMobile();
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | RecordStatus>('all');
  const [pendingDelete, setPendingDelete] = useState<HealingRecord | null>(null);

  const stats = useMemo(() => {
    const drafts = records.filter((r) => r.status === 'draft').length;
    const completed = records.filter((r) => r.status === 'completed').length;
    const completedRatio = records.length > 0 ? Math.round((completed / records.length) * 100) : 0;
    return { total: records.length, drafts, completed, completedRatio };
  }, [records]);

  const filteredRecords = useMemo(() => {
    return records.filter((record) => {
      if (statusFilter !== 'all' && record.status !== statusFilter) return false;
      return matchesSearchQuery(record, searchQuery);
    });
  }, [records, statusFilter, searchQuery]);

  return (
    <div className="acph-canvas relative min-h-[100dvh] overflow-x-clip pb-20 sm:pb-12">
      <AmbientBlobs intensity="moderate" />
      {/* Top Luxury Hero Header */}
      <header className="acph-header-glass relative z-10 overflow-hidden" style={{ paddingTop: 'env(safe-area-inset-top)' }}>
        <WellnessBannerAccent className="pointer-events-none absolute right-2 top-0 h-36 w-56 opacity-80 hidden sm:block" />
        <div className="safe-x relative z-10 mx-auto flex max-w-7xl flex-col sm:flex-row sm:items-center sm:justify-between gap-3 sm:gap-4 sm:px-6 py-4 sm:py-5">
          <div className="flex min-w-0 items-center gap-3.5">
            <AcphLogo size="md" className="ring-1 ring-[#BF9B30]/30" />
            <div className="min-w-0">
              <p className="acph-eyebrow hidden sm:block">Clinical Documentation Workspace</p>
              <h1 className="acph-heading text-lg sm:text-xl font-extrabold text-[#181510]">
                ACPH Healing Data Management System
              </h1>
              <p className="text-xs text-[#786E5C]">
                Confidential 6-Page Healing Data Sheet, Scanning, Feedback &amp; Protocol Records
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={onNewRecord}
            className="acph-btn acph-btn-gold inline-flex items-center justify-center gap-2 rounded-xl px-4.5 py-2.5 text-sm font-bold"
          >
            <Plus className="h-4 w-4 text-[#181510]" />
            New Healing Record
          </button>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-7xl px-4 sm:px-6 py-6 space-y-6 acph-enter">
        {/* Privacy Banner */}
        <div className="flex items-center gap-3 rounded-2xl border border-[#D8C79F] bg-gradient-to-r from-[#FFFDF7] via-[#FFF8E2] to-[#FAF5E6] px-4 py-3 text-xs text-[#4A4335] shadow-xs">
          <span className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-[#BF9B30]/35 bg-white text-[#8E6E1B]">
            <ShieldCheck className="h-4 w-4" />
          </span>
          <span>
            <strong className="text-[#181510]">Confidential Clinical Workspace:</strong> Patient records and uploaded reports are strictly isolated by role-based access control. AI dictation and text polish run locally in your browser.
          </span>
        </div>

        {/* Summary Cards */}
        <div className="grid grid-cols-1 min-[360px]:grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4">
          <div className="acph-card-luxe acph-card-hover acph-enter acph-stagger-1 relative overflow-hidden rounded-2xl p-4 sm:p-5">
            <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#6E5410]">
                Saved Records
              </div>
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#BF9B30]/35 bg-[#FFF6D6] text-[#6E5410]">
                <FileText className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2 text-2xl sm:text-3xl font-extrabold tabular-nums text-[#181510]">{stats.total}</div>
            <p className="mt-1 text-[11px] text-[#786E5C]">Total active &amp; completed sheets</p>
          </div>

          <div className="acph-card acph-card-hover acph-enter acph-stagger-2 relative overflow-hidden rounded-2xl p-4 sm:p-5">
            <div className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#F1B501] to-[#FFE28A]" aria-hidden="true" />
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#786E5C]">
                Draft Records
              </div>
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-[#F1B501]/35 bg-[#FFF8DC] text-[#8E6E1B]">
                <Clock className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2 text-2xl sm:text-3xl font-extrabold tabular-nums text-[#8E6E1B]">{stats.drafts}</div>
            <p className="mt-1 text-[11px] text-[#786E5C]">In progress documentation</p>
          </div>

          <div className="acph-card acph-card-hover acph-enter acph-stagger-3 relative overflow-hidden rounded-2xl p-4 sm:p-5 min-[360px]:col-span-2 sm:col-span-1">
            <div className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-emerald-700 to-emerald-500" aria-hidden="true" />
            <div className="flex items-center justify-between gap-2">
              <div className="text-[11px] font-bold uppercase tracking-wider text-[#786E5C]">
                Completed Records
              </div>
              <span className="inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-emerald-200 bg-emerald-50 text-emerald-700">
                <CheckCircle2 className="h-4 w-4" />
              </span>
            </div>
            <div className="mt-2 flex items-baseline gap-2">
              <span className="text-2xl sm:text-3xl font-extrabold tabular-nums text-emerald-700">{stats.completed}</span>
              {stats.total > 0 && (
                <span className="text-xs font-bold tabular-nums text-[#786E5C]">({stats.completedRatio}%)</span>
              )}
            </div>
            <p className="mt-1 text-[11px] text-[#786E5C]">Ready for archive &amp; export</p>
          </div>
        </div>

        {/* Patient Updates Awaiting Review */}
        {pendingUpdates.length > 0 && (
          <section
            aria-label="Patient Updates Awaiting Review"
            className="acph-card-luxe relative overflow-hidden rounded-2xl border-2 border-[#BF9B30]/70 p-4 sm:p-5 space-y-3"
          >
            <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-[#FFE28A] to-[#F1B501] text-[#181510] shadow-xs">
                  <Bell className="h-4 w-4" />
                </span>
                <div>
                  <h2 className="acph-heading text-sm font-extrabold text-[#181510]">
                    Patient Updates Awaiting Review ({pendingUpdates.length})
                  </h2>
                  <p className="text-[11px] text-[#5C5343]">
                    Patient changes are stored separately and will NOT overwrite your official records until you accept &amp; import them.
                  </p>
                </div>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              {pendingUpdates.map((item) => (
                <div
                  key={item.revisionId}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#D8C9A8] bg-white px-3.5 py-2.5 shadow-xs"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5 flex-wrap">
                      <span className="text-sm font-bold text-[#181510] truncate">{item.patientName}</span>
                      {item.unread && (
                        <span className="rounded-full bg-[#FFC004] px-2 py-0.5 text-[10px] font-extrabold uppercase text-[#181510]">
                          New
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-[#5C5343] mt-0.5">
                      <strong>{item.pendingFieldCount}</strong> updated field(s) · {new Date(item.updatedAt).toLocaleString()}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      if (onReviewPatientUpdates) {
                        onReviewPatientUpdates(item.recordId);
                      } else {
                        const found = records.find((r) => r.id === item.recordId);
                        if (found) onEditRecord(found);
                      }
                    }}
                    className="acph-btn acph-btn-gold shrink-0 rounded-xl px-3.5 py-1.5 text-xs font-bold"
                  >
                    Review Updates
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Search & Filter */}
        <div className="acph-card rounded-2xl p-4">
          <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-3">
            <div className="relative flex-1 max-w-lg">
              <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8E6E1B]" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by Patient Name, Medical Condition, or Healing Number..."
                aria-label="Search Patient"
                className="w-full rounded-xl border border-[#D3C5A6] bg-[#FCFBF7] pl-10! pr-3 py-2 text-sm text-[#181510] transition-colors focus:bg-white"
              />
            </div>

            <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-[#E5DCC8] bg-[#F7F2E4] p-1">
              {(['all', 'draft', 'completed'] as const).map((st) => (
                <button
                  key={st}
                  type="button"
                  onClick={() => setStatusFilter(st)}
                  className={`acph-btn rounded-lg px-3 py-1.5 text-xs font-semibold capitalize ${
                    statusFilter === st
                      ? 'acph-btn-dark font-bold shadow-xs'
                      : 'text-[#5C5343] hover:bg-white hover:text-[#181510]'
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
          <div className="acph-gold-rule h-[2px] w-full" aria-hidden="true" />
          <div className="border-b border-[#E5DCC8] bg-gradient-to-r from-[#FAF6EB] to-[#FFFDF8] px-5 py-3.5 flex items-center justify-between">
            <h2 className="acph-heading text-sm font-bold text-[#181510]">Saved Healing Records</h2>
            <span className="rounded-full border border-[#D8CAAE] bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#5C5343] tabular-nums">
              Showing {filteredRecords.length} of {records.length}
            </span>
          </div>

          {isLoading ? (
            <div className="p-8 space-y-3" aria-busy="true">
              {[0, 1, 2].map((n) => (
                <div key={n} className="h-14 w-full animate-pulse rounded-xl bg-[#F3EDE0]" />
              ))}
            </div>
          ) : filteredRecords.length === 0 ? (
            <div className="px-6 py-12 text-center flex flex-col items-center space-y-3">
              {records.length === 0 ? <EmptyRecordsIllustration /> : <EmptySearchIllustration />}
              <p className="text-sm font-medium text-[#4A4335] max-w-sm">
                {records.length === 0
                  ? 'No healing records saved yet. Create your first confidential record to begin.'
                  : 'No records match your current search or filter.'}
              </p>
              {records.length === 0 && (
                <button
                  type="button"
                  onClick={onNewRecord}
                  className="acph-btn acph-btn-gold mt-1 inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-bold"
                >
                  <Plus className="h-3.5 w-3.5 text-[#181510]" />
                  Create First Healing Record
                </button>
              )}
            </div>
          ) : isMobile ? (
            <div className="divide-y divide-[#ECE3D0]">
              {filteredRecords.map((record) => {
                const progress = getRecordProgress(record, { role: 'healer', healerSignatureImage });
                const healingNumbers = extractAllHealingNumbers(record);
                return (
                  <div
                    key={record.id}
                    role="button"
                    tabIndex={0}
                    aria-label={`Open healing record for ${record.patientSection.patientName || 'Untitled Patient'}`}
                    onClick={() => onEditRecord(record)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        onEditRecord(record);
                      }
                    }}
                    className="p-4 space-y-3 cursor-pointer hover:bg-[#FFFDF8] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#BF9B30]"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="truncate font-bold text-[#181510]">
                          {record.patientSection.patientName || 'Untitled Patient'}
                        </div>
                        <div className="text-xs text-[#786E5C] line-clamp-2">
                          {record.patientSection.medicalConditionDiagnosis || 'No diagnosis entered'}
                        </div>
                      </div>
                      {record.status === 'completed' ? (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2.5 py-0.5 text-xs font-semibold text-emerald-800">
                          <CheckCircle2 className="h-3 w-3" />
                          Completed
                        </span>
                      ) : (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-[#FFF5CE] border border-[#F1B501]/45 px-2.5 py-0.5 text-xs font-semibold text-[#6E5410]">
                          <Clock className="h-3 w-3" />
                          Draft
                        </span>
                      )}
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between text-xs text-[#4A4335]">
                        <span>Completion: <strong>{progress.percent}%</strong> ({progress.completedCount}/6 pages)</span>
                        <span className="text-[#786E5C]">{new Date(record.updatedAt).toLocaleDateString()}</span>
                      </div>
                      <div className="acph-progress-track h-1.5 w-full rounded-full overflow-hidden">
                        <div className="acph-progress-fill-gold h-full transition-all duration-300" style={{ width: `${progress.percent}%` }} />
                      </div>
                      {healingNumbers.length > 0 && (
                        <div className="text-xs text-[#786E5C]">Healing #: {healingNumbers.join(', ')}</div>
                      )}
                    </div>
                    <div
                      className="flex flex-wrap items-center gap-1.5 pt-1"
                      onClick={(e) => e.stopPropagation()}
                      onKeyDown={(e) => e.stopPropagation()}
                    >
                      <button type="button" onClick={() => onEditRecord(record)} className="acph-btn acph-btn-gold inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-bold"><Edit3 className="h-3.5 w-3.5" />Edit</button>
                      <button type="button" onClick={() => onDuplicateRecord(record)} className="acph-btn acph-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium"><Copy className="h-3.5 w-3.5 text-[#8E6E1B]" />Make a Copy</button>
                      <button type="button" onClick={() => onPreviewRecord(record)} className="acph-btn acph-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium"><Eye className="h-3.5 w-3.5 text-[#8E6E1B]" />Preview</button>
                      <button type="button" onClick={() => onExportPdf(record)} className="acph-btn acph-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium"><Download className="h-3.5 w-3.5 text-[#8E6E1B]" />PDF</button>
                      <button type="button" onClick={() => onExportDocx(record)} className="acph-btn acph-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium"><FileText className="h-3.5 w-3.5 text-[#8E6E1B]" />DOCX</button>
                      <button type="button" onClick={() => onShareWhatsApp(record)} className="acph-btn inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50/70 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"><MessageCircle className="h-3.5 w-3.5" />WhatsApp</button>
                      <button type="button" onClick={() => setPendingDelete(record)} aria-label={`Delete record ${record.patientSection.patientName || 'Untitled'}`} className="acph-btn inline-flex items-center justify-center rounded-lg border border-rose-200 bg-rose-50/60 p-1.5 text-rose-700 hover:bg-rose-100"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="acph-table w-full min-w-[1080px] border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[#E5DCC8] text-xs font-bold uppercase tracking-wider text-[#5C5343] [&_th]:whitespace-nowrap">
                    <th className="px-3 py-3">Patient</th>
                    <th className="px-3 py-3">Status</th>
                    <th className="px-3 py-3">Healing #</th>
                    <th className="px-3 py-3">Progress</th>
                    <th className="px-3 py-3">Last Updated</th>
                    <th className="px-3 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#ECE3D0]">
                  {filteredRecords.map((record) => {
                    const progress = getRecordProgress(record, { role: 'healer', healerSignatureImage });
                    const healingNumbers = extractAllHealingNumbers(record);
                    const pendingItem = pendingByRecord.get(record.id);
                    return (
                      <tr
                        key={record.id}
                        tabIndex={0}
                        aria-label={`Open healing record for ${record.patientSection.patientName || 'Untitled Patient'}`}
                        onClick={() => onEditRecord(record)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onEditRecord(record);
                          }
                        }}
                        className="cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#BF9B30]"
                      >
                        <td className="px-4 py-3">
                          <div className="font-bold text-[#181510] flex items-center gap-1.5 flex-wrap">
                            <span>{record.patientSection.patientName || 'Untitled Patient'}</span>
                            {pendingItem && (
                              <span className="rounded-full border border-[#BF9B30] bg-[#FFF5CE] px-2 py-0.5 text-[10px] font-extrabold text-[#6E5410]">
                                Review Required ({pendingItem.pendingFieldCount})
                              </span>
                            )}
                          </div>
                          <div className="text-xs text-[#786E5C] truncate max-w-[240px]">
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
                            <span className="inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-[#FFF5CE] border border-[#F1B501]/45 px-2.5 py-0.5 text-xs font-semibold text-[#6E5410]">
                              <Clock className="h-3 w-3 shrink-0" />
                              Draft
                            </span>
                          )}
                        </td>

                        <td className="px-4 py-3 text-xs text-[#4A4335] whitespace-nowrap">
                          {healingNumbers.length > 0 ? healingNumbers.join(', ') : '—'}
                        </td>

                        <td className="px-4 py-3 whitespace-nowrap">
                          <div className="flex items-center gap-2">
                            <div className="acph-progress-track h-1.5 w-20 shrink-0 rounded-full overflow-hidden">
                              <div
                                className={`h-full ${progress.percent === 100 ? 'bg-emerald-600' : 'acph-progress-fill-gold'}`}
                                style={{ width: `${progress.percent}%` }}
                              />
                            </div>
                            <span className="whitespace-nowrap text-xs font-bold tabular-nums text-[#4A4335]">
                              {progress.percent}%
                            </span>
                          </div>
                        </td>

                        <td className="px-4 py-3 text-xs text-[#786E5C] whitespace-nowrap">
                          {new Date(record.updatedAt).toLocaleString()}
                        </td>

                        <td
                          className="px-3 py-3 whitespace-nowrap"
                          onClick={(e) => e.stopPropagation()}
                          onKeyDown={(e) => e.stopPropagation()}
                        >
                          <div className="flex items-center justify-end gap-1 whitespace-nowrap [&_button]:whitespace-nowrap [&_button]:shrink-0 [&_button]:px-2 [&_button]:py-1 [&_button]:text-[11px]">
                            <button
                              type="button"
                              onClick={() => onEditRecord(record)}
                              className="acph-btn acph-btn-gold inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-bold"
                              title="Edit Record"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => onDuplicateRecord(record)}
                              className="acph-btn acph-btn-secondary inline-flex items-center gap-1 whitespace-nowrap rounded-lg px-2.5 py-1.5 text-xs font-medium"
                              title="Make a Copy of this Record"
                            >
                              <Copy className="h-3.5 w-3.5 text-[#8E6E1B]" />
                              Make a Copy
                            </button>
                            <button
                              type="button"
                              onClick={() => onPreviewRecord(record)}
                              className="acph-btn acph-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium"
                              title="Preview Document"
                            >
                              <Eye className="h-3.5 w-3.5 text-[#8E6E1B]" />
                              Preview
                            </button>
                            <button
                              type="button"
                              onClick={() => onExportPdf(record)}
                              className="acph-btn acph-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium"
                              title="Export as PDF"
                            >
                              <Download className="h-3.5 w-3.5 text-[#8E6E1B]" />
                              PDF
                            </button>
                            <button
                              type="button"
                              onClick={() => onExportDocx(record)}
                              className="acph-btn acph-btn-secondary inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-medium"
                              title="Export as Word (DOCX)"
                            >
                              <FileText className="h-3.5 w-3.5 text-[#8E6E1B]" />
                              DOCX
                            </button>
                            <button
                              type="button"
                              onClick={() => onShareWhatsApp(record)}
                              className="acph-btn inline-flex items-center gap-1 rounded-lg border border-emerald-300 bg-emerald-50/70 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100"
                              title="Share document with WhatsApp"
                            >
                              <MessageCircle className="h-3.5 w-3.5" />
                              WhatsApp
                            </button>
                            <button
                              type="button"
                              onClick={() => setPendingDelete(record)}
                              className="acph-btn inline-flex items-center rounded-lg border border-rose-200 bg-rose-50/60 p-1.5 text-rose-700 hover:bg-rose-100"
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
