import React, { useMemo, useRef, useState } from 'react';
import { AlertTriangle, Play, Plus, Trash2, X } from 'lucide-react';
import {
  ACTIVATION_OPTIONS,
  ENERGY_OPTIONS,
  SCANNING_OPTIONS,
  ScanningCode,
  ScanningOption,
  ScanningRow,
  ScanningSheet,
  isValidActivationCode,
  isValidEnergyCode,
} from '../../types/healingRecord';
import { createBlankScanningSheet, getScanningSheetProgress, normalizeScanningSheet } from '../../utils/recordFactory';
import { useIsMobile } from '../../hooks/useMediaQuery';
import { ScanningAssistantPanel } from './ScanningAssistantPanel';

interface Section2ScanningResultsProps {
  sheets: ScanningSheet[];
  recordId?: string;
  isPersistedOnServer?: boolean;
  onChange: (updated: ScanningSheet[]) => void;
}

const CODE_BADGE_STYLES: Record<Exclude<ScanningCode, ''>, string> = {
  U: 'bg-[#FFF5CE] text-[#6E5410] border-[#F1B501]/55',
  O: 'bg-rose-50 text-rose-800 border-rose-300',
  N: 'bg-emerald-50 text-emerald-800 border-emerald-300',
  C: 'bg-amber-100/80 text-amber-900 border-amber-400',
  D: 'bg-[#F3EDE0] text-[#4A4335] border-[#D3C5A6]',
};

interface ScanningCellSelectProps {
  value: ScanningCode;
  options: ScanningOption[];
  ariaLabel: string;
  onChange: (val: ScanningCode) => void;
}

const ScanningCellSelect: React.FC<ScanningCellSelectProps> = ({
  value,
  options,
  ariaLabel,
  onChange,
}) => {
  const isLegacyInvalid = value !== '' && !options.some((o) => o.code === value);
  return (
    <div className="flex items-center gap-1">
      {value ? (
        <span
          className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded border text-xs font-bold ${
            isLegacyInvalid
              ? 'bg-rose-50 text-rose-800 border-rose-400'
              : (CODE_BADGE_STYLES[value] ?? 'bg-slate-100 text-slate-800 border-slate-300')
          }`}
          title={isLegacyInvalid ? `Invalid value "${value}" for this column — please review and update` : SCANNING_OPTIONS.find((o) => o.code === value)?.label}
        >
          {value}
        </span>
      ) : null}
      <select
        aria-label={ariaLabel}
        aria-invalid={isLegacyInvalid || undefined}
        value={value}
        onChange={(e) => {
          const next = e.target.value as ScanningCode;
          if (next === '' || options.some((o) => o.code === next)) {
            onChange(next);
          }
        }}
        className={`w-full min-w-0 md:min-w-[132px] rounded border bg-white px-2 py-1.5 text-xs text-slate-900 focus:outline-none focus:ring-1 ${
          isLegacyInvalid
            ? 'border-rose-400 focus:border-rose-600 focus:ring-rose-600'
            : 'border-slate-300 focus:border-blue-600 focus:ring-blue-600'
        }`}
      >
        <option value="">— Blank —</option>
        {isLegacyInvalid && (
          <option value={value} disabled>
            {value} (invalid saved value — choose valid)
          </option>
        )}
        {options.map((opt) => (
          <option key={opt.code} value={opt.code}>
            {opt.label}
          </option>
        ))}
      </select>
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          title="Clear cell"
          aria-label={`Clear ${ariaLabel}`}
          className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700 shrink-0"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
    </div>
  );
};

export const Section2ScanningResults: React.FC<Section2ScanningResultsProps> = ({
  sheets,
  recordId = '',
  isPersistedOnServer = false,
  onChange,
}) => {
  const isMobile = useIsMobile();
  const [activeSheetIdx, setActiveSheetIdx] = useState(0);
  const [assistantOpen, setAssistantOpen] = useState(false);
  const [activeAssistantRowId, setActiveAssistantRowId] = useState<string | null>(null);
  const safeIdx = Math.min(activeSheetIdx, Math.max(0, sheets.length - 1));
  const rawSheet = sheets[safeIdx];
  const currentSheet = useMemo(() => (rawSheet ? normalizeScanningSheet(rawSheet) : undefined), [rawSheet]);
  const sheetsRef = useRef(sheets);
  sheetsRef.current = sheets;
  const currentSheetRef = useRef(currentSheet);
  currentSheetRef.current = currentSheet;
  const safeIdxRef = useRef(safeIdx);
  safeIdxRef.current = safeIdx;

  const updateSheet = (idx: number, updated: ScanningSheet) => {
    const next = sheetsRef.current.map((s, i) => (i === idx ? updated : s));
    sheetsRef.current = next;
    onChange(next);
  };

  const updateRowField = <K extends keyof ScanningRow>(
    rowId: string,
    field: K,
    value: ScanningRow[K]
  ) => {
    const cur = currentSheetRef.current;
    if (!cur) return;
    const updated: ScanningSheet = {
      ...cur,
      rows: cur.rows.map((r) => (r.id === rowId ? { ...r, [field]: value } : r)),
    };
    currentSheetRef.current = updated;
    updateSheet(safeIdxRef.current, updated);
  };

  const addScanningSheet = () => {
    const fresh = createBlankScanningSheet();
    fresh.healingNumber = String(sheets.length + 1);
    const next = [...sheets, fresh];
    onChange(next);
    setActiveSheetIdx(next.length - 1);
  };

  const removeScanningSheet = (idx: number) => {
    // Preserve the original mandatory base Scanning Sheet 1 (idx === 0)
    if (idx === 0 || sheets.length <= 1) return;
    const target = sheets[idx];
    const hasData = target.rows.some(
      (r) => r.energyBefore || r.energyAfter || r.activationBefore || r.activationAfter || (r.category === 'organ_mini' && r.name.trim()),
    );
    const ok = window.confirm(
      hasData
        ? `Delete Scanning Sheet ${idx + 1}? It contains entered scanning data that will be permanently removed. Other sheets will be preserved.`
        : `Delete blank Scanning Sheet ${idx + 1}?`,
    );
    if (!ok) return;
    const next = sheets.filter((_, i) => i !== idx);
    onChange(next);
    setActiveSheetIdx(Math.max(0, idx - 1));
  };

  const legacyInvalidEntries = useMemo(() => {
    const issues: string[] = [];
    if (!currentSheet) return issues;
    for (const r of currentSheet.rows) {
      const label = r.name || 'Organ/Mini Chakra';
      if (!isValidEnergyCode(r.energyBefore)) issues.push(`${label} – Energy Before ("${r.energyBefore}")`);
      if (!isValidEnergyCode(r.energyAfter)) issues.push(`${label} – Energy After ("${r.energyAfter}")`);
      if (!isValidActivationCode(r.activationBefore)) issues.push(`${label} – Activation Before ("${r.activationBefore}")`);
      if (!isValidActivationCode(r.activationAfter)) issues.push(`${label} – Activation After ("${r.activationAfter}")`);
    }
    return issues;
  }, [currentSheet]);

  if (!currentSheet) return null;

  const majorRows = currentSheet.rows.filter((r) => r.category === 'major');
  const minorRows = currentSheet.rows.filter((r) => r.category === 'minor');
  const organRows = currentSheet.rows.filter((r) => r.category === 'organ_mini');

  const renderScanningCells = (row: ScanningRow) => (
    <>
      <td className="border border-slate-300 px-2 py-1.5">
        <ScanningCellSelect
          value={row.energyBefore}
          options={ENERGY_OPTIONS}
          ariaLabel={`${row.name || 'Organ/Mini Chakra'} Energy Level Before Healing`}
          onChange={(val) => updateRowField(row.id, 'energyBefore', val)}
        />
      </td>
      <td className="border border-slate-300 px-2 py-1.5">
        <ScanningCellSelect
          value={row.energyAfter}
          options={ENERGY_OPTIONS}
          ariaLabel={`${row.name || 'Organ/Mini Chakra'} Energy Level After Healing`}
          onChange={(val) => updateRowField(row.id, 'energyAfter', val)}
        />
      </td>
      <td className="border border-slate-300 px-2 py-1.5">
        <ScanningCellSelect
          value={row.activationBefore}
          options={ACTIVATION_OPTIONS}
          ariaLabel={`${row.name || 'Organ/Mini Chakra'} Activation Level Before Healing`}
          onChange={(val) => updateRowField(row.id, 'activationBefore', val)}
        />
      </td>
      <td className="border border-slate-300 px-2 py-1.5">
        <ScanningCellSelect
          value={row.activationAfter}
          options={ACTIVATION_OPTIONS}
          ariaLabel={`${row.name || 'Organ/Mini Chakra'} Activation Level After Healing`}
          onChange={(val) => updateRowField(row.id, 'activationAfter', val)}
        />
      </td>
    </>
  );

  return (
    <div className="space-y-5">
      {/* Header matching Page 2 */}
      <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 border-b border-[#E5DCC8] pb-4">
        <div>
          <p className="acph-eyebrow">Section 02 · Chakra &amp; Organ Assessment</p>
          <h2 className="acph-heading text-lg font-bold uppercase tracking-wide text-[#181510]">
            SCANNING RESULTS - BEFORE &amp; AFTER HEALING
          </h2>
          <p className="mt-1 text-xs font-medium text-[#4A4335]">
            <span className="font-bold text-[#6E5410]">U</span> (underactivated) -{' '}
            <span className="font-bold text-rose-800">O</span> (overactivated) -{' '}
            <span className="font-bold text-emerald-800">N</span> (normal) -{' '}
            <span className="font-bold text-amber-900">C</span> (congested) -{' '}
            <span className="font-bold text-[#4A4335]">D</span> (depleted)
          </p>
          <p className="text-xs text-[#786E5C] mt-0.5">ACPH Guidebook – Page 23</p>
        </div>

        <div className="flex items-center gap-3">
          <div className="rounded-xl border border-[#D3C5A6] bg-[#FFFDF8] px-3.5 py-2 shadow-xs">
            <label
              htmlFor={`healing-number-${currentSheet.id}`}
              className="block text-[11px] font-bold uppercase tracking-wider text-[#6E5410] mb-1"
            >
              Healing Number
            </label>
            <input
              id={`healing-number-${currentSheet.id}`}
              type="text"
              value={currentSheet.healingNumber}
              onChange={(e) =>
                updateSheet(safeIdx, { ...currentSheet, healingNumber: e.target.value })
              }
              placeholder="e.g. 1"
              className="w-28 rounded-lg border border-[#D3C5A6] px-2.5 py-1 text-sm font-semibold text-[#181510]"
            />
          </div>
        </div>
      </div>

      {/* Optional multiple scanning sheets tabs */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1.5">
          {sheets.map((s, idx) => (
            <div key={s.id} className="inline-flex items-center">
              <button
                type="button"
                onClick={() => setActiveSheetIdx(idx)}
                className={`acph-btn rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                  idx === safeIdx
                    ? 'acph-pill-active font-bold'
                    : 'border-[#D3C5A6] bg-white text-[#5C5343] hover:border-[#BF9B30] hover:bg-[#FFFDF7]'
                }`}
              >
                Scanning Sheet {idx + 1}
                {s.healingNumber ? ` (#${s.healingNumber})` : ''}
                <span className="ml-1.5 font-bold opacity-85 tabular-nums">
                  {getScanningSheetProgress(normalizeScanningSheet(s), idx).percent}%
                </span>
              </button>
              {idx > 0 && idx === safeIdx && (
                <button
                  type="button"
                  onClick={() => removeScanningSheet(idx)}
                  className="ml-1 rounded-lg p-1 text-rose-600 hover:bg-rose-50"
                  title="Remove this scanning sheet"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {!assistantOpen && (
            <button
              type="button"
              onClick={() => setAssistantOpen(true)}
              className="acph-btn acph-btn-gold inline-flex items-center gap-1.5 rounded-xl px-3.5 py-1.5 text-xs font-bold"
            >
              <Play className="h-3.5 w-3.5" />
              Start Scanning Assistant
            </button>
          )}
          <button
            type="button"
            onClick={addScanningSheet}
            className="acph-btn acph-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
          >
            <Plus className="h-3.5 w-3.5 text-[#8E6E1B]" />
            Add Another Scanning Sheet
          </button>
        </div>
      </div>

      {assistantOpen && (
        <ScanningAssistantPanel
          sheet={currentSheet}
          sheetLabel={`Scanning Sheet ${safeIdx + 1}${currentSheet.healingNumber ? ` (#${currentSheet.healingNumber})` : ''}`}
          recordId={recordId}
          isPersistedOnServer={isPersistedOnServer}
          onUpdateRow={updateRowField}
          onActiveRowChange={setActiveAssistantRowId}
          onClose={() => {
            setAssistantOpen(false);
            setActiveAssistantRowId(null);
          }}
        />
      )}

      {legacyInvalidEntries.length > 0 && (
        <div role="alert" className="flex items-start gap-2.5 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-950">
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
          <div className="space-y-1">
            <p className="font-semibold">
              {legacyInvalidEntries.length} previously saved scanning {legacyInvalidEntries.length === 1 ? 'value does' : 'values do'} not match the allowed column options (Energy: C/D/N · Activation: U/O/N). They have been preserved for your review and omitted from PDF export until updated:
            </p>
            <p className="text-[11px] text-amber-900">{legacyInvalidEntries.join(', ')}</p>
          </div>
        </div>
      )}

      {/* Mobile stacked cards vs. Tablet/Desktop 5-column scanning table */}
      {isMobile ? (
        <div className="space-y-5">
          {[
            { title: 'Major Chakras', rows: majorRows, editableName: false },
            { title: 'Minor Chakras', rows: minorRows, editableName: false },
            { title: 'Organs & Mini Chakras', rows: organRows, editableName: true },
          ].map((group) => (
            <div key={group.title} className="space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-700 border-b border-slate-200 pb-1">
                {group.title}
              </h3>
              {group.rows.map((row, idx) => (
                <div
                  key={row.id}
                  className={`rounded-xl border p-3 space-y-2.5 shadow-xs transition-colors ${
                    activeAssistantRowId === row.id
                      ? 'border-[#F1B501] bg-[#FFF8DC] ring-2 ring-[#FFC004]/35'
                      : 'border-[#D3C5A6] bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    {group.editableName ? (
                      <input
                        type="text"
                        value={row.name}
                        onChange={(e) => updateRowField(row.id, 'name', e.target.value)}
                        placeholder={`Organ / Mini Chakra ${idx + 1}`}
                        aria-label={`Organ or Mini Chakra ${idx + 1} Name`}
                        className="w-full min-w-0 rounded border border-slate-300 px-2.5 py-1.5 text-sm font-medium text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                      />
                    ) : (
                      <span className="text-sm font-semibold text-slate-900">{row.name}</span>
                    )}
                  </div>
                  <div className="grid grid-cols-1 gap-2">
                    <div>
                      <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                        Energy Level – Before Healing (C/D/N)
                      </span>
                      <ScanningCellSelect
                        value={row.energyBefore}
                        options={ENERGY_OPTIONS}
                        ariaLabel={`${row.name || 'Organ/Mini Chakra'} Energy Level Before Healing`}
                        onChange={(val) => updateRowField(row.id, 'energyBefore', val)}
                      />
                    </div>
                    <div>
                      <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                        Energy Level – After Healing (C/D/N)
                      </span>
                      <ScanningCellSelect
                        value={row.energyAfter}
                        options={ENERGY_OPTIONS}
                        ariaLabel={`${row.name || 'Organ/Mini Chakra'} Energy Level After Healing`}
                        onChange={(val) => updateRowField(row.id, 'energyAfter', val)}
                      />
                    </div>
                    <div>
                      <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                        Activation Level – Before Healing (U/O/N)
                      </span>
                      <ScanningCellSelect
                        value={row.activationBefore}
                        options={ACTIVATION_OPTIONS}
                        ariaLabel={`${row.name || 'Organ/Mini Chakra'} Activation Level Before Healing`}
                        onChange={(val) => updateRowField(row.id, 'activationBefore', val)}
                      />
                    </div>
                    <div>
                      <span className="block text-[11px] font-semibold uppercase tracking-wide text-slate-600 mb-1">
                        Activation Level – After Healing (U/O/N)
                      </span>
                      <ScanningCellSelect
                        value={row.activationAfter}
                        options={ACTIVATION_OPTIONS}
                        ariaLabel={`${row.name || 'Organ/Mini Chakra'} Activation Level After Healing`}
                        onChange={(val) => updateRowField(row.id, 'activationAfter', val)}
                      />
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : (
      <div className="acph-table-wrap overflow-x-auto rounded-xl">
        <table className="acph-table w-full min-w-[880px] border-collapse text-left text-xs">
          <thead>
            <tr>
              <th
                rowSpan={2}
                colSpan={2}
                className="border border-[#DED2B8] px-3 py-2.5 font-bold uppercase tracking-wider w-[230px]"
              >
                Chakra / Organ Name
              </th>
              <th
                colSpan={2}
                className="border border-[#DED2B8] px-3 py-2 text-center font-bold uppercase tracking-wider"
              >
                Energy Level (C/D/N)
              </th>
              <th
                colSpan={2}
                className="border border-[#DED2B8] px-3 py-2 text-center font-bold uppercase tracking-wider"
              >
                Activation Level (U/O/N)
              </th>
            </tr>
            <tr>
              <th className="border border-[#DED2B8] px-3 py-2 text-center font-semibold">
                Before Healing
              </th>
              <th className="border border-[#DED2B8] px-3 py-2 text-center font-semibold">
                After Healing
              </th>
              <th className="border border-[#DED2B8] px-3 py-2 text-center font-semibold">
                Before Healing
              </th>
              <th className="border border-[#DED2B8] px-3 py-2 text-center font-semibold">
                After Healing
              </th>
            </tr>
          </thead>
          <tbody>
            {/* A. MAJOR CHAKRAS (14 rows) */}
            {majorRows.map((row, idx) => (
              <tr key={row.id} className={activeAssistantRowId === row.id ? 'acph-row-active' : ''}>
                {idx === 0 && (
                  <th
                    rowSpan={majorRows.length}
                    scope="rowgroup"
                    className="border border-[#DED2B8] bg-gradient-to-b from-[#FAF6EB] to-[#F2EAD7] px-2 py-2 text-center align-middle w-10"
                  >
                    <span className="inline-block [writing-mode:vertical-rl] rotate-180 text-[10px] font-extrabold uppercase tracking-widest text-[#6E5410]">
                      MAJOR CHAKRAS
                    </span>
                  </th>
                )}
                <td className="border border-[#E5DCC8] px-3 py-2 font-semibold text-[#181510] whitespace-nowrap">
                  {row.name}
                </td>
                {renderScanningCells(row)}
              </tr>
            ))}

            {/* B. MINOR CHAKRAS (11 rows) */}
            {minorRows.map((row, idx) => (
              <tr key={row.id} className={activeAssistantRowId === row.id ? 'acph-row-active' : ''}>
                {idx === 0 && (
                  <th
                    rowSpan={minorRows.length}
                    scope="rowgroup"
                    className="border border-[#DED2B8] bg-gradient-to-b from-[#FAF6EB] to-[#F2EAD7] px-2 py-2 text-center align-middle w-10"
                  >
                    <span className="inline-block [writing-mode:vertical-rl] rotate-180 text-[10px] font-extrabold uppercase tracking-widest text-[#6E5410]">
                      MINOR CHAKRAS
                    </span>
                  </th>
                )}
                <td className="border border-[#E5DCC8] px-3 py-2 font-semibold text-[#181510] whitespace-nowrap">
                  {row.name}
                </td>
                {renderScanningCells(row)}
              </tr>
            ))}

            {/* C. CHAKRAS / ORGANS & MINI CHAKRAS (2 initial blank rows + dynamic rows) */}
            {organRows.map((row, idx) => (
              <tr key={row.id} className={activeAssistantRowId === row.id ? 'acph-row-active' : ''}>
                {idx === 0 && (
                  <th
                    rowSpan={organRows.length}
                    scope="rowgroup"
                    className="border border-[#DED2B8] bg-gradient-to-b from-[#FAF6EB] to-[#F2EAD7] px-1.5 py-2 text-center align-middle w-10"
                  >
                    <span className="inline-block [writing-mode:vertical-rl] rotate-180 text-[9px] font-extrabold uppercase tracking-wider text-[#6E5410] leading-tight">
                      ORGANS &amp; MINI CHAKRAS
                    </span>
                  </th>
                )}
                <td className="border border-[#E5DCC8] px-2 py-1.5">
                  <div className="flex items-center gap-1">
                    <input
                      type="text"
                      value={row.name}
                      onChange={(e) => updateRowField(row.id, 'name', e.target.value)}
                      placeholder={`Organ / Mini Chakra ${idx + 1}`}
                      aria-label={`Organ or Mini Chakra ${idx + 1} Name`}
                      className="w-full min-w-[140px] rounded-md border border-[#D3C5A6] px-2 py-1.5 text-xs text-[#181510]"
                    />
                  </div>
                </td>
                {renderScanningCells(row)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-end gap-3">
        <p className="text-xs italic text-slate-600">
          Note : No. of scanning sheets to be submitted will be as per your foundation guidelines,
          please connect with your foundation for the same
        </p>
      </div>
    </div>
  );
};

