import React, { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { FeedbackSheet } from '../../types/healingRecord';
import { FIXED_FEEDBACK_ROWS, createBlankFeedbackSheet, getFeedbackSheetProgress, normalizeFeedbackSheet } from '../../utils/recordFactory';
import { FeedbackSheetEditor } from './FeedbackSheetEditor';

interface Section4ContinuationSheetsProps {
  sheets: FeedbackSheet[];
  patientMode?: boolean;
  recordId?: string;
  isPersistedOnServer?: boolean;
  symptomNames?: readonly [string, string, string, string];
  onChange: (updated: FeedbackSheet[]) => void;
}

export const Section4ContinuationSheets: React.FC<Section4ContinuationSheetsProps> = ({
  sheets,
  patientMode = false,
  recordId,
  isPersistedOnServer,
  symptomNames,
  onChange,
}) => {
  const [activeIdx, setActiveIdx] = useState(0);
  const safeIdx = Math.min(activeIdx, Math.max(0, sheets.length - 1));
  const currentSheet = sheets[safeIdx];

  const handleAddSheet = () => {
    const fresh = createBlankFeedbackSheet(FIXED_FEEDBACK_ROWS, String(sheets.length + 2));
    if (symptomNames) {
      fresh.symptomNames = [symptomNames[0], symptomNames[1], symptomNames[2], symptomNames[3]];
    }
    const next = [...sheets, fresh];
    onChange(next);
    setActiveIdx(next.length - 1);
  };

  const handleRemoveSheet = (idx: number) => {
    // Preserve the original mandatory base Feedback Sheet 2 (idx === 0)
    if (idx === 0 || sheets.length <= 1) return;
    const target = sheets[idx];
    const hasData = Boolean(
      target.entries.some((e) => e.healingNo.trim() || e.healingDate.trim() || e.scales.some((s) => s.trim())) ||
      target.qualitativeBoxes.some((b) => b.feedback.trim() || b.healingNo.trim() || b.date.trim()),
    );
    const ok = window.confirm(
      hasData
        ? `Delete Feedback Sheet ${idx + 2}? It contains entered data that will be permanently removed. Other sheets will be renumbered without losing their data.`
        : `Delete blank Feedback Sheet ${idx + 2}?`,
    );
    if (!ok) return;
    const next = sheets
      .filter((_, i) => i !== idx)
      .map((sh, newIdx) => ({ ...sh, sheetNo: String(newIdx + 2) }));
    onChange(next);
    setActiveIdx(Math.max(0, idx - 1));
  };

  const handleUpdateCurrent = (updated: FeedbackSheet) => {
    onChange(sheets.map((s) => (s.id === updated.id ? updated : s)));
  };

  if (!currentSheet) return null;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E5DCC8] bg-[#FAF6EC] px-4 py-3">
        <div className="flex flex-wrap items-center gap-2">
          {sheets.map((s, idx) => (
            <div key={s.id} className="inline-flex items-center">
              <button
                type="button"
                onClick={() => setActiveIdx(idx)}
                className={`acph-btn rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                  idx === safeIdx
                    ? 'acph-pill-active font-bold'
                    : 'border-[#D3C5A6] bg-white text-[#5C5343] hover:border-[#BF9B30] hover:bg-[#FFFDF7]'
                }`}
              >
                Feedback Sheet {idx + 2}
                {s.sheetNo && s.sheetNo !== String(idx + 2) ? ` (#${s.sheetNo})` : ''}
                <span className="ml-1.5 font-bold opacity-85 tabular-nums">
                  {getFeedbackSheetProgress(
                    normalizeFeedbackSheet(s),
                    symptomNames ?? s.symptomNames,
                    `Sheet ${idx + 2}`,
                    patientMode ? 'patient' : 'healer',
                  ).percent}%
                </span>
              </button>
              {!patientMode && idx > 0 && idx === safeIdx && (
                <button
                  type="button"
                  onClick={() => handleRemoveSheet(idx)}
                  title="Remove continuation sheet"
                  className="ml-1 rounded-lg p-1 text-rose-600 hover:bg-rose-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>

        {!patientMode && (
          <button
            type="button"
            onClick={handleAddSheet}
            className="acph-btn acph-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
          >
            <Plus className="h-3.5 w-3.5 text-[#8E6E1B]" />
            Add Another Feedback Sheet
          </button>
        )}
      </div>

      <FeedbackSheetEditor
        sheet={currentSheet}
        pageLabel={`ACPH Guidebook – Page 25 (PDF Page 4${safeIdx > 0 ? ` · Extra Sheet ${safeIdx + 1}` : ''})`}
        subtitleTag={`Feedback Sheet ${safeIdx + 2}`}
        patientMode={patientMode}
        recordId={recordId}
        isPersistedOnServer={isPersistedOnServer}
        symptomNames={symptomNames}
        onChange={handleUpdateCurrent}
      />
    </div>
  );
};

