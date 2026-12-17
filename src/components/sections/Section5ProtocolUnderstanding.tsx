import React from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { ProtocolRow } from '../../types/healingRecord';
import { createBlankProtocolRow } from '../../utils/recordFactory';
import { useIsMobile } from '../../hooks/useMediaQuery';

interface Section5ProtocolUnderstandingProps {
  rows: ProtocolRow[];
  onChange: (updated: ProtocolRow[]) => void;
}

export const Section5ProtocolUnderstanding: React.FC<Section5ProtocolUnderstandingProps> = ({
  rows,
  onChange,
}) => {
  const isMobile = useIsMobile();
  const updateCell = (
    rowId: string,
    field: keyof Omit<ProtocolRow, 'id'>,
    value: string
  ) => {
    onChange(rows.map((r) => (r.id === rowId ? { ...r, [field]: value } : r)));
  };

  const addRow = () => {
    onChange([...rows, createBlankProtocolRow()]);
  };

  const deleteRow = (rowId: string) => {
    if (rows.length <= 1) return;
    onChange(rows.filter((r) => r.id !== rowId));
  };

  return (
    <div className="space-y-5">
      {/* Header matching Page 5 */}
      <div className="border-b border-slate-200 pb-4">
        <h2 className="text-lg font-bold uppercase tracking-wide text-slate-900">
          HEALER&apos;S UNDERSTANDING OF PROTOCOL USED
        </h2>
        <p className="mt-1 text-sm text-slate-700">
          Name the treated chakras and explain why have they been treated with these specific colors
          for this ailment
        </p>
        <p className="mt-0.5 text-xs text-slate-500">ACPH Guidebook – Page 26</p>
      </div>

      {/* Mobile stacked cards vs. Tablet/Desktop three-column table */}
      {isMobile ? (
        <div className="space-y-4">
          <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 text-xs italic text-slate-600 space-y-1 leading-relaxed">
            <span className="not-italic font-semibold text-slate-500 block text-[10px] uppercase">
              Instructional Example (Reference Only)
            </span>
            <p><strong>Chakra/Reason:</strong> Front &amp; back SP &amp; Liver (suppressed emotions)</p>
            <p><strong>Cleansing:</strong> LWG (cleansing), LWO (expelling stress)</p>
            <p><strong>Energising:</strong> LWG, LWB (pain relief), LWV (increase potency)</p>
          </div>
          {rows.map((row, idx) => (
            <div key={row.id} className="rounded-lg border border-slate-300 bg-white p-3 space-y-3 shadow-xs">
              <div className="flex items-center justify-between border-b border-slate-200 pb-2">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-800">
                  Protocol Entry {idx + 1}
                </span>
                <button
                  type="button"
                  onClick={() => deleteRow(row.id)}
                  disabled={rows.length <= 1}
                  title="Delete row"
                  aria-label={`Delete protocol row ${idx + 1}`}
                  className="inline-flex items-center gap-1 rounded px-2 py-1 text-xs font-medium text-red-600 hover:bg-red-50 disabled:opacity-30"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Remove
                </button>
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-700">
                  Chakras / Organs / Affected Parts &amp; Reason
                </label>
                <textarea
                  rows={3}
                  value={row.chakrasOrgansReason}
                  onChange={(e) => updateCell(row.id, 'chakrasOrgansReason', e.target.value)}
                  aria-label={`Row ${idx + 1} Chakras / Organs / Affected Parts and Reason`}
                  placeholder="Enter treated chakra / organ and reason..."
                  className="w-full rounded border border-slate-300 px-2.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-700">
                  Cleansing Colors &amp; Properties
                </label>
                <textarea
                  rows={3}
                  value={row.cleansingColorsProperties}
                  onChange={(e) => updateCell(row.id, 'cleansingColorsProperties', e.target.value)}
                  aria-label={`Row ${idx + 1} Cleansing Colors and Properties`}
                  placeholder="Enter cleansing colors and their properties..."
                  className="w-full rounded border border-slate-300 px-2.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wide text-slate-700">
                  Energising Colors &amp; Properties
                </label>
                <textarea
                  rows={3}
                  value={row.energisingColorsProperties}
                  onChange={(e) => updateCell(row.id, 'energisingColorsProperties', e.target.value)}
                  aria-label={`Row ${idx + 1} Energising Colors and Properties`}
                  placeholder="Enter energising colors and their properties..."
                  className="w-full rounded border border-slate-300 px-2.5 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                />
              </div>
            </div>
          ))}
        </div>
      ) : (
      <div className="overflow-x-auto rounded-lg border border-slate-300 bg-white">
        <table className="w-full min-w-[820px] border-collapse text-left text-xs">
          <thead>
            <tr className="bg-slate-100 text-slate-800">
              <th className="border border-slate-300 px-3 py-2.5 font-bold uppercase tracking-wide w-1/3 align-top">
                CHAKRAS / ORGANS / AFFECTED PARTS AND REASON FOR TREATING THEM IN THIS HEALING
              </th>
              <th className="border border-slate-300 px-3 py-2.5 font-bold uppercase tracking-wide w-1/3 align-top">
                CLEANSING COLORS AND THEIR PROPERTIES USED IN THIS PROTOCOL
              </th>
              <th className="border border-slate-300 px-3 py-2.5 font-bold uppercase tracking-wide w-1/3 align-top">
                ENERGISING COLORS AND THEIR PROPERTIES USED IN THIS PROTOCOL
              </th>
              <th className="border border-slate-300 px-2 py-2.5 text-center font-bold uppercase tracking-wide w-12 align-top">
                Del
              </th>
            </tr>
            {/* Instructional Example Row (not patient data) */}
            <tr className="bg-slate-50/90 text-slate-600 italic">
              <td className="border border-slate-300 px-3 py-2 align-top leading-relaxed">
                <span className="not-italic font-semibold text-slate-500 block text-[10px] uppercase mb-0.5">
                  Instructional Example (Reference Only)
                </span>
                e.g. case of lower back pain (1 chakra per row)
                <br />
                Front &amp; back SP &amp; Liver (suppressed emotions)
              </td>
              <td className="border border-slate-300 px-3 py-2 align-top leading-relaxed">
                <span className="not-italic font-semibold text-slate-500 block text-[10px] uppercase mb-0.5">
                  Instructional Example (Reference Only)
                </span>
                LWG (cleansing), LWO (expelling stress)
              </td>
              <td className="border border-slate-300 px-3 py-2 align-top leading-relaxed">
                <span className="not-italic font-semibold text-slate-500 block text-[10px] uppercase mb-0.5">
                  Instructional Example (Reference Only)
                </span>
                LWG (cleansing), LWB (pain relief), LWV (increase the potency of previous colors).
                Together they have a calming effect
              </td>
              <td className="border border-slate-300 bg-slate-50/90" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, idx) => (
              <tr key={row.id} className="hover:bg-slate-50/50">
                <td className="border border-slate-300 p-2 align-top">
                  <textarea
                    rows={3}
                    value={row.chakrasOrgansReason}
                    onChange={(e) => updateCell(row.id, 'chakrasOrgansReason', e.target.value)}
                    aria-label={`Row ${idx + 1} Chakras / Organs / Affected Parts and Reason`}
                    placeholder="Enter treated chakra / organ and reason..."
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                </td>
                <td className="border border-slate-300 p-2 align-top">
                  <textarea
                    rows={3}
                    value={row.cleansingColorsProperties}
                    onChange={(e) =>
                      updateCell(row.id, 'cleansingColorsProperties', e.target.value)
                    }
                    aria-label={`Row ${idx + 1} Cleansing Colors and Properties`}
                    placeholder="Enter cleansing colors and their properties..."
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                </td>
                <td className="border border-slate-300 p-2 align-top">
                  <textarea
                    rows={3}
                    value={row.energisingColorsProperties}
                    onChange={(e) =>
                      updateCell(row.id, 'energisingColorsProperties', e.target.value)
                    }
                    aria-label={`Row ${idx + 1} Energising Colors and Properties`}
                    placeholder="Enter energising colors and their properties..."
                    className="w-full rounded border border-slate-300 px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                </td>
                <td className="border border-slate-300 p-2 text-center align-middle">
                  <button
                    type="button"
                    onClick={() => deleteRow(row.id)}
                    disabled={rows.length <= 1}
                    title="Delete row"
                    className="rounded p-1.5 text-red-600 hover:bg-red-50 disabled:opacity-30 disabled:hover:bg-transparent"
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
        onClick={addRow}
        className="inline-flex items-center gap-1.5 rounded-md border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
      >
        <Plus className="h-3.5 w-3.5" />
        Add Protocol Row
      </button>
    </div>
  );
};

