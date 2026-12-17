import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { FeedbackRatingEntry, FeedbackSheet } from '../../types/healingRecord';
import { createBlankFeedbackEntry } from '../../utils/recordFactory';
import { useIsMobile } from '../../hooks/useMediaQuery';

interface FeedbackSheetEditorProps {
  sheet: FeedbackSheet;
  pageLabel: string;
  subtitleTag?: string;
  onChange: (updated: FeedbackSheet) => void;
}

const SCALE_VALUES = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10'] as const;

export const FeedbackSheetEditor: React.FC<FeedbackSheetEditorProps> = ({
  sheet,
  pageLabel,
  subtitleTag,
  onChange,
}) => {
  const isMobile = useIsMobile();
  const updateSymptomName = (idx: 0 | 1 | 2 | 3, value: string) => {
    const nextNames = [...sheet.symptomNames] as [string, string, string, string];
    nextNames[idx] = value;
    onChange({ ...sheet, symptomNames: nextNames });
  };

  const updateEntry = (entryId: string, updater: (entry: FeedbackRatingEntry) => FeedbackRatingEntry) => {
    onChange({
      ...sheet,
      entries: sheet.entries.map((e) => (e.id === entryId ? updater(e) : e)),
    });
  };

  const updateEntryScale = (entryId: string, colIdx: 0 | 1 | 2 | 3, value: string) => {
    updateEntry(entryId, (entry) => {
      const nextScales = [...entry.scales] as [string, string, string, string];
      nextScales[colIdx] = value;
      return { ...entry, scales: nextScales };
    });
  };

  const addEntry = () => {
    onChange({
      ...sheet,
      entries: [...sheet.entries, createBlankFeedbackEntry()],
    });
  };

  const deleteEntry = (entryId: string) => {
    if (sheet.entries.length <= 1) return;
    onChange({
      ...sheet,
      entries: sheet.entries.filter((e) => e.id !== entryId),
    });
  };

  const updateQualBox = (
    boxIdx: 0 | 1 | 2,
    field: 'feedback' | 'healingNo' | 'date',
    value: string
  ) => {
    const nextBoxes = [...sheet.qualitativeBoxes] as FeedbackSheet['qualitativeBoxes'];
    nextBoxes[boxIdx] = { ...nextBoxes[boxIdx], [field]: value };
    onChange({ ...sheet, qualitativeBoxes: nextBoxes });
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
          <p className="text-sm font-medium text-slate-800">
            Improvement measurement from the start on a scale of 0-10
          </p>
          <p className="text-xs italic text-slate-600">
            0 means no-discomfort, 10 being quite severe
          </p>
          <p className="text-xs italic text-slate-500">
            Use more sheets if necessary for taking more feedback · {pageLabel}
          </p>
        </div>

        <div className="rounded-md border border-slate-300 bg-white px-3 py-2 self-start">
          <label
            htmlFor={`sheet-no-${sheet.id}`}
            className="block text-[11px] font-bold uppercase tracking-wider text-slate-700 mb-1"
          >
            Sheet No.
          </label>
          <input
            id={`sheet-no-${sheet.id}`}
            type="text"
            value={sheet.sheetNo}
            onChange={(e) => onChange({ ...sheet, sheetNo: e.target.value })}
            placeholder="e.g. 1"
            className="w-24 rounded border border-slate-300 px-2.5 py-1 text-sm font-medium text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
        </div>
      </div>

      {/* Quantitative Rating: stacked cards on mobile, table on tablet/desktop */}
      <div className="space-y-3">
        {isMobile ? (
          <div className="space-y-4">
            <div className="rounded-lg border border-slate-300 bg-slate-50 p-3 space-y-2.5">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-700">
                Symptoms Tracked (Scale 0–10)
              </p>
              <div className="grid grid-cols-1 gap-2">
                {([0, 1, 2, 3] as const).map((idx) => (
                  <div key={idx}>
                    <label
                      htmlFor={`symptom-col-${sheet.id}-${idx}`}
                      className="block text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1"
                    >
                      Symptom Name {idx + 1}
                    </label>
                    <input
                      id={`symptom-col-${sheet.id}-${idx}`}
                      type="text"
                      value={sheet.symptomNames[idx]}
                      onChange={(e) => updateSymptomName(idx, e.target.value)}
                      placeholder={`Enter symptom ${idx + 1}`}
                      className="w-full rounded border border-slate-300 bg-white px-2.5 py-1.5 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                    />
                  </div>
                ))}
              </div>
            </div>

            {sheet.entries.map((entry, rowIdx) => (
              <div key={entry.id} className="rounded-lg border border-slate-300 bg-white p-3 space-y-3 shadow-xs">
                <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-800">
                    Healing Entry {rowIdx + 1}
                  </span>
                  <button
                    type="button"
                    onClick={() => deleteEntry(entry.id)}
                    disabled={sheet.entries.length <= 1}
                    title="Delete healing entry"
                    aria-label={`Delete healing entry ${rowIdx + 1}`}
                    className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-30"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Remove
                  </button>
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
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-2.5">
                  {([0, 1, 2, 3] as const).map((colIdx) => (
                    <div key={colIdx}>
                      <label className="block truncate text-[11px] font-bold uppercase tracking-wider text-slate-600 mb-1">
                        {sheet.symptomNames[colIdx]?.trim() || `Symptom ${colIdx + 1}`}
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
                    <label
                      htmlFor={`symptom-col-${sheet.id}-${idx}`}
                      className="block text-[10px] font-bold uppercase tracking-wider text-slate-600 mb-1"
                    >
                      Symptom Name {idx + 1}
                    </label>
                    <input
                      id={`symptom-col-${sheet.id}-${idx}`}
                      type="text"
                      value={sheet.symptomNames[idx]}
                      onChange={(e) => updateSymptomName(idx, e.target.value)}
                      placeholder={`Enter symptom ${idx + 1}`}
                      className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                    />
                    <div className="mt-1 text-[10px] font-semibold uppercase tracking-wide text-slate-500">
                      SCALE (0-10)
                    </div>
                  </th>
                ))}
                <th className="border border-slate-300 px-2 py-2 text-center font-bold uppercase tracking-wider w-14">
                  Action
                </th>
              </tr>
            </thead>
            <tbody>
              {sheet.entries.map((entry, rowIdx) => (
                <tr key={entry.id} className="hover:bg-slate-50/70">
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
                  <td className="border border-slate-300 px-2 py-1.5 text-center">
                    <button
                      type="button"
                      onClick={() => deleteEntry(entry.id)}
                      disabled={sheet.entries.length <= 1}
                      title="Delete healing entry"
                      className="rounded p-1 text-red-600 hover:bg-red-50 disabled:opacity-30 disabled:hover:bg-transparent"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        )}

        <button
          type="button"
          onClick={addEntry}
          className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
        >
          <Plus className="h-3.5 w-3.5" />
          Add Healing Entry
        </button>
      </div>

      {/* Qualitative Feedback */}
      <div className="space-y-4">
        <h3 className="text-sm font-semibold text-slate-800 text-center border-t border-slate-200 pt-5">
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
                  value={sheet.qualitativeBoxes[boxIdx].feedback}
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
                      value={sheet.qualitativeBoxes[boxIdx].healingNo}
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
                      value={sheet.qualitativeBoxes[boxIdx].date}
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
                  value={sheet.qualitativeBoxes[2].feedback}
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
                    value={sheet.qualitativeBoxes[2].healingNo}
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
                    value={sheet.qualitativeBoxes[2].date}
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

