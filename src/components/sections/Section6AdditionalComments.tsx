import React from 'react';
import { AdditionalCommentsSectionData } from '../../types/healingRecord';

interface Section6AdditionalCommentsProps {
  data: AdditionalCommentsSectionData;
  healerSignatureImage?: string | null;
  onChange: (updated: AdditionalCommentsSectionData) => void;
}

export const Section6AdditionalComments: React.FC<Section6AdditionalCommentsProps> = ({
  data,
  healerSignatureImage,
  onChange,
}) => {
  const updateField = <K extends keyof AdditionalCommentsSectionData>(
    key: K,
    value: AdditionalCommentsSectionData[K]
  ) => {
    onChange({ ...data, [key]: value });
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-slate-200 pb-4">
        <h2 className="text-lg font-bold uppercase tracking-wide text-slate-900">
          HEALER&apos;S ADDITIONAL COMMENTS
        </h2>
        <p className="mt-0.5 text-xs text-slate-500">ACPH Guidebook – Page 27</p>
      </div>

      {/* Large multiline text area */}
      <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs">
        <label
          htmlFor="healers-additional-comments"
          className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-2"
        >
          Healer&apos;s Additional Comments
        </label>
        <textarea
          id="healers-additional-comments"
          rows={16}
          value={data.healersAdditionalComments}
          onChange={(e) => updateField('healersAdditionalComments', e.target.value)}
          placeholder="Enter additional observations, healing progress notes, or concluding comments..."
          className="w-full rounded-md border border-slate-300 px-3 py-2.5 text-sm text-slate-900 leading-relaxed focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
        />
      </div>

      {/* Bottom Row 1: Total No. of Healings + Is the Healing Still Continued? */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="rounded-lg border border-slate-300 bg-white p-4">
          <label
            htmlFor="total-no-healings"
            className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-2"
          >
            Total No. of Healings
          </label>
          <input
            id="total-no-healings"
            type="text"
            value={data.totalNoOfHealings}
            onChange={(e) => updateField('totalNoOfHealings', e.target.value)}
            placeholder="Enter total number of healings"
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
        </div>

        <div className="rounded-lg border border-slate-300 bg-white p-4">
          <span className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-2">
            Is the Healing Still Continued?
          </span>
          <div className="flex items-center gap-3">
            {(['YES', 'NO'] as const).map((opt) => {
              const selected = data.isHealingStillContinued === opt;
              return (
                <button
                  key={opt}
                  type="button"
                  onClick={() => updateField('isHealingStillContinued', selected ? '' : opt)}
                  aria-pressed={selected}
                  className={`min-w-[84px] rounded-md border px-5 py-2 text-xs font-bold tracking-wider transition-colors ${
                    selected
                      ? 'border-blue-700 bg-blue-50 text-blue-800'
                      : 'border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
                  }`}
                >
                  {opt}
                </button>
              );
            })}
            {data.isHealingStillContinued && (
              <button
                type="button"
                onClick={() => updateField('isHealingStillContinued', '')}
                className="text-xs text-slate-500 underline hover:text-slate-700 ml-1"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Row 2: Last Healing Date, Last Feedback Date, Signature of the Healer */}
      <div className="rounded-lg border border-slate-300 bg-white p-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <label
            htmlFor="last-healing-date"
            className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
          >
            Last Healing Date
          </label>
          <input
            id="last-healing-date"
            type="date"
            value={data.lastHealingDate}
            onChange={(e) => updateField('lastHealingDate', e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
        </div>

        <div>
          <label
            htmlFor="last-feedback-date"
            className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
          >
            Last Feedback Date
          </label>
          <input
            id="last-feedback-date"
            type="date"
            value={data.lastFeedbackDate}
            onChange={(e) => updateField('lastFeedbackDate', e.target.value)}
            className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
          />
        </div>

        <div>
          <label
            htmlFor="signature-healer-final"
            className="block text-xs font-bold uppercase tracking-wider text-slate-700 mb-1.5"
          >
            Signature of the Healer
          </label>
          {healerSignatureImage ? (
            <div className="space-y-1.5">
              <div className="rounded-md border border-emerald-200 bg-slate-50 px-3 py-2 flex items-center justify-center min-h-[60px]">
                <img
                  src={healerSignatureImage}
                  alt="Healer profile signature"
                  className="max-h-12 max-w-full object-contain grayscale contrast-125"
                />
              </div>
              <p className="text-[11px] text-emerald-800">
                Applied automatically from your profile signature.
              </p>
            </div>
          ) : (
            <div className="space-y-1">
              <input
                id="signature-healer-final"
                type="text"
                value={data.signatureOfHealer}
                onChange={(e) => updateField('signatureOfHealer', e.target.value)}
                placeholder="Healer signature / full name"
                className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
              />
              <p className="text-[11px] text-slate-500">
                Upload once via <strong>Upload Signature</strong> in the top bar in home dashboard page to apply automatically.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

