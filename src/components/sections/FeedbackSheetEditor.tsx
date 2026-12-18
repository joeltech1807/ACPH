import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Play } from 'lucide-react';
import { FeedbackRatingEntry, FeedbackSheet } from '../../types/healingRecord';
import { normalizeFeedbackSheet } from '../../utils/recordFactory';
import { formatIsoToDmy } from '../../utils/feedbackAssistantEngine';
import { useIsMobile } from '../../hooks/useMediaQuery';
import { FeedbackAssistantPanel } from './FeedbackAssistantPanel';

interface FeedbackSheetEditorProps {
  sheet: FeedbackSheet;
  pageLabel: string;
  subtitleTag?: string;
  patientMode?: boolean;
  /** Parent record ID & server persistence flag (used for healer-only Feedback Assistant history). */
  recordId?: string;
  isPersistedOnServer?: boolean;
  /** Authoritative 4 symptom names synced from Page 1 Patient Details (single source of truth). */
  symptomNames?: readonly [string, string, string, string];
  onChange: (updated: FeedbackSheet) => void;
}

const SCALE_VALUES = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'] as const;

export const FeedbackSheetEditor: React.FC<FeedbackSheetEditorProps> = ({
  sheet,
  pageLabel,
  subtitleTag,
  patientMode = false,
  recordId = '',
  isPersistedOnServer = false,
  symptomNames,
  onChange,
}) => {
  const isMobile = useIsMobile();
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [activeAssistantRowId, setActiveAssistantRowId] = useState<string | null>(null);
  const normalized = useMemo(() => normalizeFeedbackSheet(sheet), [sheet]);
  const normalizedRef = useRef(normalized);
  normalizedRef.current = normalized;
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;

  useEffect(() => {
    setActiveAssistantRowId(null);
  }, [sheet.id]);

  const resolvedSymptoms = useMemo<[string, string, string, string]>(
    () => (symptomNames
      ? [symptomNames[0] ?? '', symptomNames[1] ?? '', symptomNames[2] ?? '', symptomNames[3] ?? '']
      : normalized.symptomNames),
    [symptomNames, normalized.symptomNames],
  );

  const updateEntry = useCallback((entryId: string, updater: (entry: FeedbackRatingEntry) => FeedbackRatingEntry) => {
    const cur = normalizedRef.current;
    const next: FeedbackSheet = {
      ...cur,
      entries: cur.entries.map((e) => (e.id === entryId ? updater(e) : e)),
    };
    normalizedRef.current = next;
    onChangeRef.current(next);
  }, []);

  const updateEntryScale = (entryId: string, colIdx: 0 | 1 | 2 | 3, value: string) => {
    updateEntry(entryId, (entry) => {
      const nextScales = [...entry.scales] as [string, string, string, string];
      nextScales[colIdx] = value;
      return { ...entry, scales: nextScales };
    });
  };

  const updateQualBox = (
    boxIdx: 0 | 1 | 2,
    field: 'feedback' | 'healingNo' | 'date',
    value: string
  ) => {
    const nextBoxes = [...normalized.qualitativeBoxes] as FeedbackSheet['qualitativeBoxes'];
    nextBoxes[boxIdx] = { ...nextBoxes[boxIdx], [field]: value };
    onChange({ ...normalized, qualitativeBoxes: nextBoxes });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 border-b border-slate-200 pb-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold uppercase tracking-wide text-slate-900">
              FEEDBACK FROM PATIENTS
            </h2>
            {subtitleTag && (
              <span className="rounded bg-slate-100 border border-slate-300 px-2 py-0.5 text-xs font-semibold text-slate-700">
                {subtitleTag}
              </span>
            )}
          </div>
          {!patientMode && (
            <>
              <p className="text-sm font-medium text-slate-800">
                Improvement measurement from the start on a scale of 0-10
              </p>
              <p className="text-xs italic text-slate-600">
                0 means no-discomfort, 10 being quite severe
              </p>
            </>
          )}
          <p className="text-xs italic text-slate-500">
            {patientMode ? pageLabel : `Use more sheets if necessary for taking more feedback · ${pageLabel}`}
          </p>
        </div>

        <div className="rounded-md border border-slate-300 bg-white px-3 py-2 self-start">
          <label
            htmlFor={`sheet-no-${sheet.id}`}
            className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1"
          >
            Sheet No.
          </label>
          {patientMode ? (
            <div id={`sheet-no-${sheet.id}`} className="w-24 rounded border border-slate-200 bg-slate-50 px-2.5 py-1 text-sm font-medium text-slate-700">
              {normalized.sheetNo || '—'}
            </div>
          ) : (
            <input
              id={`sheet-no-${sheet.id}`}
              type="text"
              value={normalized.sheetNo}
              onChange={(e) => onChange({ ...normalized, sheetNo: e.target.value })}
              placeholder="e.g. 1"
              className="w-24 rounded border border-slate-300 px-2.5 py-1 text-sm font-medium text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
            />
          )}
        </div>
      </div>

      {/* Quantitative Rating: exclusively healer-facing (completely omitted in patientMode) */}
      {!patientMode && (
      <div className="space-y-3">
        <div className="no-print flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs font-medium text-slate-600">
            12 fixed rows · dates displayed as DD-MM-YYYY
          </p>
          {!assistantOpen && (
            <button
              type="button"
              onClick={() => setAssistantOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-md bg-indigo-700 px-3 py-1.5 text-xs font-semibold text-white shadow-xs hover:bg-indigo-800 transition-colors"
            >
              <Play className="h-3.5 w-3.5" />
              Start Feedback Assistant
            </button>
          )}
        </div>

        {assistantOpen && (
          <FeedbackAssistantPanel
            recordId={recordId}
            isPersistedOnServer={isPersistedOnServer}
            sheet={normalized}
            sheetLabel={subtitleTag || `Feedback Sheet ${normalized.sheetNo || '1'}`}
            symptomNames={resolvedSymptoms}
            onUpdateEntry={updateEntry}
            onActiveRowChange={setActiveAssistantRowId}
            onClose={() => {
              setAssistantOpen(false);
              setActiveAssistantRowId(null);
            }}
          />
        )}

        {isMobile ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-300 bg-slate-50 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-bold uppercase tracking-wider text-slate-700">
                  Symptoms Tracked (Scale 0–10)
                </p>
                <span className="text-[10px] font-medium text-slate-500">Synced from Page 1</span>
              </div>
              <div className="grid grid-cols-1 gap-1.5">
                {([0, 1, 2, 3] as const).map((idx) => (
                  <div
                    key={idx}
                    id={`symptom-col-${sheet.id}-${idx}`}
                    className="flex items-baseline gap-2 rounded border border-slate-200 bg-white px-2.5 py-1.5 text-xs"
                  >
                    <span className="shrink-0 text-[10px] font-bold uppercase tracking-wider text-slate-500">
                      S{idx + 1}:
                    </span>
                    <span className="min-w-0 break-words font-medium text-slate-900">
                      {resolvedSymptoms[idx].trim() || (
                        <span className="italic font-normal text-slate-400">Not set on Page 1</span>
                      )}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            {normalized.entries.map((entry, rowIdx) => (
              <div
                key={entry.id}
                className={`rounded-lg border p-3 space-y-3 shadow-xs transition-colors ${
                  entry.id === activeAssistantRowId
                    ? 'border-indigo-400 bg-indigo-50/60 ring-1 ring-indigo-300'
                    : 'border-slate-300 bg-white'
                }`}
              >
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    Row {rowIdx + 1} of 12
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                      Healing No.
                    </label>
                    <input
                      type="text"
                      value={entry.healingNo}
                      onChange={(e) =>
                        updateEntry(entry.id, (prev) => ({ ...prev, healingNo: e.target.value }))
                      }
                      aria-label={`Row ${rowIdx + 1} Healing No`}
                      placeholder="#"
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                      Healing Date
                    </label>
                    <input
                      type="date"
                      value={entry.healingDate}
                      onChange={(e) =>
                        updateEntry(entry.id, (prev) => ({ ...prev, healingDate: e.target.value }))
                      }
                      aria-label={`Row ${rowIdx + 1} Healing Date`}
                      className="w-full rounded border border-slate-300 px-2 py-1.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                    />
                    {entry.healingDate && (
                      <span className="mt-0.5 block text-[10px] font-medium text-slate-500">
                        {formatIsoToDmy(entry.healingDate)}
                      </span>
                    )}
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {([0, 1, 2, 3] as const).map((colIdx) => (
                    <div key={colIdx}>
                      <label className="block truncate text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                        {resolvedSymptoms[colIdx].trim() || `Symptom ${colIdx + 1}`}
                      </label>
                      <select
                        value={entry.scales[colIdx]}
                        onChange={(e) => updateEntryScale(entry.id, colIdx, e.target.value)}
                        aria-label={`Row ${rowIdx + 1} Symptom ${colIdx + 1} Scale 0 to 10`}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                      >
                        <option value="">— (0–10)</option>
                        {SCALE_VALUES.map((num) => (
                          <option key={num} value={num}>
                            {num}
                          </option>
                        ))}
                      </select>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        ) : (
        <div className="overflow-x-auto rounded-lg border border-slate-300 bg-white">
          <table className="w-full min-w-[780px] border-collapse text-left text-xs">
            <thead>
              <tr className="bg-slate-100 text-slate-800">
                <th className="border border-slate-300 px-2.5 py-2 font-bold uppercase tracking-wider w-28">
                  Healing No.
                </th>
                <th className="border border-slate-300 px-2.5 py-2 font-bold uppercase tracking-wider w-36">
                  Healing Date
                </th>
                {([0, 1, 2, 3] as const).map((idx) => (
                  <th key={idx} className="border border-slate-300 px-2 py-2 align-top">
                    <div className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                      Symptom Name {idx + 1}
                    </div>
                    <div
                      id={`symptom-col-${sheet.id}-${idx}`}
                      title={resolvedSymptoms[idx].trim() ? `${resolvedSymptoms[idx].trim()} (edit on Page 1)` : 'Edit Symptom on Page 1 – Patient Details'}
                      className="w-full rounded border border-slate-200 bg-white/80 px-2 py-1 text-xs font-semibold text-slate-900 break-words leading-snug min-h-[26px]"
                    >
                      {resolvedSymptoms[idx].trim() || (
                        <span className="italic font-normal text-slate-400">Set on Page 1</span>
                      )}
                    </div>
                    <div className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      SCALE (0-10)
                    </div>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {normalized.entries.map((entry, rowIdx) => (
                <tr
                  key={entry.id}
                  className={entry.id === activeAssistantRowId ? 'bg-indigo-50/70' : 'hover:bg-slate-50/70'}
                >
                  <td className="border border-slate-300 px-2 py-1.5">
                    <input
                      type="text"
                      value={entry.healingNo}
                      onChange={(e) =>
                        updateEntry(entry.id, (prev) => ({ ...prev, healingNo: e.target.value }))
                      }
                      aria-label={`Row ${rowIdx + 1} Healing No`}
                      placeholder="#"
                      className="w-full rounded border border-slate-300 px-2 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                    />
                  </td>
                  <td className="border border-slate-300 px-2 py-1.5">
                    <input
                      type="date"
                      value={entry.healingDate}
                      onChange={(e) =>
                        updateEntry(entry.id, (prev) => ({
                          ...prev,
                          healingDate: e.target.value,
                        }))
                      }
                      aria-label={`Row ${rowIdx + 1} Healing Date`}
                      className="w-full rounded border border-slate-300 px-2 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                    />
                    {entry.healingDate && (
                      <span className="mt-0.5 block text-[10px] font-medium text-slate-500">
                        {formatIsoToDmy(entry.healingDate)}
                      </span>
                    )}
                  </td>
                  {([0, 1, 2, 3] as const).map((colIdx) => (
                    <td key={colIdx} className="border border-slate-300 px-2 py-1.5">
                      <select
                        value={entry.scales[colIdx]}
                        onChange={(e) => updateEntryScale(entry.id, colIdx, e.target.value)}
                        aria-label={`Row ${rowIdx + 1} Symptom ${colIdx + 1} Scale 0 to 10`}
                        className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                      >
                        <option value="">— (0–10)</option>
                        {SCALE_VALUES.map((num) => (
                          <option key={num} value={num}>
                            {num}
                          </option>
                        ))}
                      </select>
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}
      </div>
      )}

      {/* Qualitative Feedback */}
      <div className="space-y-4">
        <h3 className={`text-sm font-semibold text-slate-800 text-center ${patientMode ? '' : 'border-t border-slate-200 pt-5'}`}>
          Qualitative Feedback from patients on important and relevant changes in condition to be
          recorded
        </h3>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          {/* Left column: Box 1 and Box 2 */}
          <div className="lg:col-span-5 space-y-5">
            {([0, 1] as const).map((boxIdx) => (
              <div
                key={boxIdx}
                className="rounded-lg border border-slate-300 bg-white p-4 space-y-3"
              >
                <label
                  htmlFor={`qual-feedback-${sheet.id}-${boxIdx}`}
                  className="block text-xs font-bold uppercase tracking-wider text-slate-700"
                >
                  Patient&apos;s Feedback – Box {boxIdx + 1}
                </label>
                <textarea
                  id={`qual-feedback-${sheet.id}-${boxIdx}`}
                  rows={5}
                  value={normalized.qualitativeBoxes[boxIdx].feedback}
                  onChange={(e) => updateQualBox(boxIdx, 'feedback', e.target.value)}
                  placeholder="Record patient's qualitative feedback..."
                  className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
                <div className="grid grid-cols-2 gap-3 pt-1 border-t border-slate-200">
                  <div>
                    <label
                      htmlFor={`qual-hno-${sheet.id}-${boxIdx}`}
                      className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1"
                    >
                      Healing No.
                    </label>
                    <input
                      id={`qual-hno-${sheet.id}-${boxIdx}`}
                      type="text"
                      value={normalized.qualitativeBoxes[boxIdx].healingNo}
                      onChange={(e) => updateQualBox(boxIdx, 'healingNo', e.target.value)}
                      placeholder="e.g. 2"
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor={`qual-date-${sheet.id}-${boxIdx}`}
                      className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1"
                    >
                      Date
                    </label>
                    <input
                      id={`qual-date-${sheet.id}-${boxIdx}`}
                      type="date"
                      value={normalized.qualitativeBoxes[boxIdx].date}
                      onChange={(e) => updateQualBox(boxIdx, 'date', e.target.value)}
                      className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                    />
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Right column: Box 3 (tall box with original example text as helper caption) */}
          <div className="lg:col-span-7">
            <div className="h-full rounded-lg border border-slate-300 bg-white p-4 flex flex-col justify-between space-y-3">
              <div className="flex-1 flex flex-col space-y-2">
                <label
                  htmlFor={`qual-feedback-${sheet.id}-2`}
                  className="block text-xs font-bold uppercase tracking-wider text-slate-700"
                >
                  Patient&apos;s Feedback – Box 3
                </label>
                <textarea
                  id={`qual-feedback-${sheet.id}-2`}
                  rows={12}
                  value={normalized.qualitativeBoxes[2].feedback}
                  onChange={(e) => updateQualBox(2, 'feedback', e.target.value)}
                  placeholder="Record detailed qualitative feedback from the patient..."
                  className="w-full flex-1 rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
                <p className="rounded bg-slate-50 border border-slate-200 px-3 py-2 text-xs italic text-slate-600 leading-relaxed">
                  e.g. &ldquo;I usually don&apos;t like to go out, but after the previous healing
                  session, I actually stepped out for a walk. I am feeling peaceful&rdquo; OR
                  &ldquo;Today, I was about to get into a physical fight, but I walked away&rdquo;
                </p>
              </div>

              <div className="grid grid-cols-2 gap-3 pt-2 border-t border-slate-200">
                <div>
                  <label
                    htmlFor={`qual-hno-${sheet.id}-2`}
                    className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1"
                  >
                    Healing No.
                  </label>
                  <input
                    id={`qual-hno-${sheet.id}-2`}
                    type="text"
                    value={normalized.qualitativeBoxes[2].healingNo}
                    onChange={(e) => updateQualBox(2, 'healingNo', e.target.value)}
                    placeholder="e.g. 4"
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label
                    htmlFor={`qual-date-${sheet.id}-2`}
                    className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1"
                  >
                    Date
                  </label>
                  <input
                    id={`qual-date-${sheet.id}-2`}
                    type="date"
                    value={normalized.qualitativeBoxes[2].date}
                    onChange={(e) => updateQualBox(2, 'date', e.target.value)}
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

