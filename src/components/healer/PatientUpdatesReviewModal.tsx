import React, { useCallback, useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  History,
  MessageSquareWarning,
  RefreshCw,
  ShieldCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  recordsApi,
  type PatientFieldChange,
  type PatientImportHistoryEntry,
  type PatientRevisionDetail,
  type RecordEnvelope,
} from '../../api/client';

interface PatientUpdatesReviewModalProps {
  recordId: string;
  patientName: string;
  onClose: () => void;
  onImported: (updatedEnvelope: RecordEnvelope) => void;
}

function renderFieldValue(change: PatientFieldChange, val: unknown): React.ReactNode {
  if (change.type === 'boolean') {
    return val ? 'Checked (Yes)' : 'Unchecked (No)';
  }
  if (change.type === 'image') {
    if (!val || typeof val !== 'string') return <span className="italic text-[#8E8370]">Empty</span>;
    return <img src={val} alt={change.label} className="max-h-16 rounded border border-[#D8C9A8] bg-white p-1 object-contain" />;
  }
  if (change.type === 'attachments') {
    const list = Array.isArray(val) ? val : [];
    if (list.length === 0) return <span className="italic text-[#8E8370]">No reports</span>;
    return (
      <ul className="list-disc pl-4 space-y-0.5 text-xs">
        {list.map((a: { id?: string; name?: string }, idx: number) => (
          <li key={a.id || idx}>{a.name || 'Attachment'}</li>
        ))}
      </ul>
    );
  }
  const s = String(val ?? '');
  if (!s.trim()) return <span className="italic text-[#8E8370]">Empty</span>;
  return <span className="whitespace-pre-wrap break-words">{s}</span>;
}

export const PatientUpdatesReviewModal: React.FC<PatientUpdatesReviewModalProps> = ({
  recordId,
  patientName,
  onClose,
  onImported,
}) => {
  const [tab, setTab] = useState<'review' | 'history'>('review');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const [latestRevision, setLatestRevision] = useState<PatientRevisionDetail | null>(null);
  const [revisions, setRevisions] = useState<PatientRevisionDetail[]>([]);
  const [importHistory, setImportHistory] = useState<PatientImportHistoryEntry[]>([]);
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(new Set());
  const [clarificationNote, setClarificationNote] = useState('');
  const [showClarifyBox, setShowClarifyBox] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await recordsApi.getRevisions(recordId, true);
      setLatestRevision(res.latestRevision);
      setRevisions(res.revisions);
      setImportHistory(res.importHistory);
      const pending = (res.latestRevision?.changes ?? []).filter((c) => c.status === 'pending').map((c) => c.fieldKey);
      setSelectedKeys(new Set(pending));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load patient updates.');
    } finally {
      setLoading(false);
    }
  }, [recordId]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const pendingChanges = (latestRevision?.changes ?? []).filter((c) => c.status === 'pending');

  const toggleKey = (key: string) => {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleAction = async (
    action: 'accept_selected' | 'accept_all' | 'reject_selected' | 'reject_all' | 'request_clarification',
  ) => {
    if (!latestRevision) return;
    const keys = Array.from(selectedKeys);
    if ((action === 'accept_selected' || action === 'reject_selected') && keys.length === 0) {
      setError('Select at least one pending field.');
      return;
    }
    if (action === 'accept_all' || action === 'accept_selected') {
      const count = action === 'accept_all' ? pendingChanges.length : keys.length;
      const ok = window.confirm(
        `Import ${count} patient-submitted field(s) into the official ACPH healer record? Healer-only clinical sections will not be changed.`,
      );
      if (!ok) return;
    }
    if (action === 'request_clarification' && !clarificationNote.trim()) {
      setError('Please enter a clarification note for the patient.');
      return;
    }

    setBusy(true);
    setError('');
    setNotice('');
    try {
      const res = await recordsApi.reviewRevision(recordId, latestRevision.id, {
        action,
        fieldKeys: keys,
        note: clarificationNote.trim(),
      });
      onImported(res.envelope);
      setShowClarifyBox(false);
      setClarificationNote('');
      if (action === 'accept_all' || action === 'accept_selected') {
        setNotice(`Imported ${res.acceptedFields.length} field(s) into the official record.${res.remainingPending > 0 ? ` ${res.remainingPending} field(s) still pending.` : ''}`);
      } else if (action === 'reject_all' || action === 'reject_selected') {
        setNotice(`Rejected ${res.rejectedFields.length} field(s). Official record unchanged.`);
      } else {
        setNotice('Clarification requested from patient.');
      }
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Review action failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[95] flex items-center justify-center bg-[#12100C]/65 p-3 sm:p-5 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-labelledby="patient-updates-review-title">
      <div className="acph-card-luxe acph-enter relative flex w-full max-w-4xl max-h-[92dvh] flex-col overflow-hidden rounded-2xl shadow-2xl">
        <div className="acph-gold-rule h-[3px] w-full shrink-0" aria-hidden="true" />
        <div className="flex items-start justify-between gap-3 border-b border-[#E5DCC8] px-5 py-4 shrink-0">
          <div>
            <h2 id="patient-updates-review-title" className="acph-heading text-base font-bold text-[#181510]">
              Import Data from Patient Updates — {patientName || 'Patient Record'}
            </h2>
            <p className="text-xs text-[#786E5C] mt-0.5">
              Compare official approved values against patient-submitted updates before importing into the official ACPH record.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => void loadData()}
              title="Refresh latest revision"
              className="acph-btn acph-btn-secondary rounded-lg p-1.5"
            >
              <RefreshCw className="h-4 w-4 text-[#8E6E1B]" />
            </button>
            <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-[#786E5C] hover:bg-[#F3EDE0] hover:text-[#181510]">
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="flex items-center gap-1.5 border-b border-[#E5DCC8] bg-[#FAF6EC] px-5 py-2 shrink-0">
          <button
            type="button"
            onClick={() => setTab('review')}
            className={`acph-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold ${tab === 'review' ? 'acph-btn-gold font-bold' : 'acph-btn-secondary'}`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            Review Pending Changes ({pendingChanges.length})
          </button>
          <button
            type="button"
            onClick={() => setTab('history')}
            className={`acph-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold ${tab === 'history' ? 'acph-btn-gold font-bold' : 'acph-btn-secondary'}`}
          >
            <History className="h-3.5 w-3.5" />
            View Full History ({importHistory.length})
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-900">{notice}</p>}
          {error && (
            <div role="alert" className="flex items-start justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
              <span>{error}</span>
              <button type="button" onClick={() => void loadData()} className="font-bold underline shrink-0">Refresh</button>
            </div>
          )}

          {loading ? (
            <p className="py-10 text-center text-xs text-[#786E5C]">Loading patient revisions…</p>
          ) : tab === 'review' ? (
            !latestRevision || latestRevision.changes.length === 0 ? (
              <div className="rounded-2xl border border-[#E5DCC8] bg-[#FFFDF8] p-8 text-center space-y-1">
                <CheckCircle2 className="mx-auto h-7 w-7 text-emerald-600" />
                <p className="text-sm font-bold text-[#181510]">No pending patient updates</p>
                <p className="text-xs text-[#786E5C]">The official healer record is currently up to date with all patient submissions.</p>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E5DCC8] bg-[#FAF6EC] px-3.5 py-2 text-xs">
                  <span>
                    Revision <strong>#{latestRevision.revisionNumber}</strong> · Status:{' '}
                    <strong className="uppercase">{latestRevision.submissionStatus.replace(/_/g, ' ')}</strong>
                  </span>
                  <span className="text-[#786E5C]">
                    Last modified: {new Date(latestRevision.updatedAt).toLocaleString()}
                  </span>
                </div>

                <div className="space-y-2.5">
                  {latestRevision.changes.map((ch) => {
                    const isPending = ch.status === 'pending';
                    const checked = selectedKeys.has(ch.fieldKey);
                    return (
                      <div
                        key={ch.fieldKey}
                        className={`rounded-2xl border p-3.5 space-y-2.5 ${
                          isPending
                            ? 'border-[#BF9B30]/50 bg-[#FFFDF7]'
                            : ch.status === 'accepted'
                              ? 'border-emerald-200 bg-emerald-50/40'
                              : 'border-rose-200 bg-rose-50/40'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <label className="inline-flex items-center gap-2 text-xs font-bold text-[#181510]">
                            {isPending && (
                              <input
                                type="checkbox"
                                checked={checked}
                                onChange={() => toggleKey(ch.fieldKey)}
                                aria-label={`Select ${ch.label}`}
                              />
                            )}
                            <span>{ch.label}</span>
                            <span className="text-[11px] font-normal text-[#786E5C]">({ch.section})</span>
                          </label>
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-bold uppercase ${
                              ch.status === 'accepted'
                                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                                : ch.status === 'rejected'
                                  ? 'border-rose-200 bg-rose-50 text-rose-800'
                                  : 'border-amber-200 bg-amber-50 text-amber-900'
                            }`}
                          >
                            {ch.status === 'pending' ? 'Pending review' : ch.status}
                          </span>
                        </div>

                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                          <div className="rounded-xl border border-[#E5DCC8] bg-white p-2.5">
                            <span className="block text-[10px] font-bold uppercase tracking-wider text-[#786E5C] mb-1">
                              Existing Approved Value (Official)
                            </span>
                            <div className="text-[#4A4335]">{renderFieldValue(ch, ch.previousValue)}</div>
                          </div>
                          <div className="rounded-xl border border-[#BF9B30]/45 bg-[#FFF9E6]/60 p-2.5">
                            <span className="block text-[10px] font-bold uppercase tracking-wider text-[#6E5410] mb-1">
                              Patient-Submitted Value (Proposed)
                            </span>
                            <div className="font-medium text-[#181510]">{renderFieldValue(ch, ch.proposedValue)}</div>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {showClarifyBox && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-3 space-y-2">
                    <label htmlFor="clarify-note" className="block text-xs font-bold text-amber-950">
                      Clarification Message to Patient
                    </label>
                    <textarea
                      id="clarify-note"
                      rows={2}
                      value={clarificationNote}
                      onChange={(e) => setClarificationNote(e.target.value)}
                      placeholder="Explain what needs clarification or correction…"
                      className="w-full rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs"
                    />
                    <div className="flex justify-end gap-2">
                      <button type="button" onClick={() => setShowClarifyBox(false)} className="acph-btn acph-btn-secondary rounded-xl px-3 py-1.5 text-xs font-semibold">
                        Cancel
                      </button>
                      <button type="button" disabled={busy} onClick={() => void handleAction('request_clarification')} className="acph-btn acph-btn-gold rounded-xl px-3.5 py-1.5 text-xs font-bold">
                        Send Clarification Request
                      </button>
                    </div>
                  </div>
                )}

                {pendingChanges.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 border-t border-[#E5DCC8] pt-3">
                    <button
                      type="button"
                      disabled={busy || selectedKeys.size === 0}
                      onClick={() => void handleAction('accept_selected')}
                      className="acph-btn acph-btn-gold inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-bold disabled:opacity-50"
                    >
                      <Check className="h-3.5 w-3.5" /> Accept &amp; Import Selected ({selectedKeys.size})
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleAction('accept_all')}
                      className="acph-btn inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2 text-xs font-bold text-emerald-900 hover:bg-emerald-100 disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-3.5 w-3.5" /> Accept All &amp; Import
                    </button>
                    <button
                      type="button"
                      disabled={busy || selectedKeys.size === 0}
                      onClick={() => void handleAction('reject_selected')}
                      className="acph-btn inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Reject Selected
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleAction('reject_all')}
                      className="acph-btn inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-800 hover:bg-rose-100 disabled:opacity-50"
                    >
                      Reject All
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setShowClarifyBox((v) => !v)}
                      className="acph-btn acph-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold"
                    >
                      <MessageSquareWarning className="h-3.5 w-3.5 text-amber-700" /> Request Clarification
                    </button>
                  </div>
                )}
              </>
            )
          ) : (
            <div className="space-y-4">
              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#6E5410]">Import &amp; Review Decisions</h3>
                {importHistory.length === 0 ? (
                  <p className="text-xs text-[#786E5C]">No review decisions recorded yet.</p>
                ) : (
                  importHistory.map((h) => (
                    <div key={h.id} className="rounded-xl border border-[#E5DCC8] bg-[#FFFDF8] p-3 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-bold text-[#181510]">
                          Revision #{h.revisionNumber} · {h.decision.replace(/_/g, ' ').toUpperCase()}
                        </span>
                        <span className="text-[#786E5C]">
                          By {h.actorName || 'Owner'} · {new Date(h.createdAt).toLocaleString()}
                        </span>
                      </div>
                      {h.acceptedFields.length > 0 && (
                        <p className="text-emerald-800">Accepted fields: {h.acceptedFields.join(', ')}</p>
                      )}
                      {h.rejectedFields.length > 0 && (
                        <p className="text-rose-800">Rejected fields: {h.rejectedFields.join(', ')}</p>
                      )}
                      {h.note && <p className="text-amber-900">Note: {h.note}</p>}
                    </div>
                  ))
                )}
              </div>

              <div className="space-y-2">
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#6E5410]">All Submitted Revisions</h3>
                {revisions.map((r) => (
                  <div key={r.id} className="rounded-xl border border-[#E5DCC8] bg-[#FAF6EC] px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
                    <span>
                      <strong>Revision #{r.revisionNumber}</strong> · {r.changes.length} field(s) ·{' '}
                      <span className="uppercase font-semibold">{r.submissionStatus.replace(/_/g, ' ')}</span>
                    </span>
                    <span className="inline-flex items-center gap-1 text-[#786E5C]">
                      <Clock className="h-3 w-3" /> {new Date(r.updatedAt).toLocaleString()}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
