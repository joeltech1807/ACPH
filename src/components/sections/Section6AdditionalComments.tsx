import React from 'react';
import { PenTool } from 'lucide-react';
import { AdditionalCommentsSectionData } from '../../types/healingRecord';

interface Section6AdditionalCommentsProps {
  data: AdditionalCommentsSectionData;
  healerSignatureImage?: string | null;
  onOpenSignatureUpload?: () => void;
  onChange: (updated: AdditionalCommentsSectionData) => void;
}

export const Section6AdditionalComments: React.FC<Section6AdditionalCommentsProps> = ({
  data,
  healerSignatureImage,
  onOpenSignatureUpload,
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
      <div className="border-b border-[#E5DCC8] pb-4">
        <p className="acph-eyebrow">Section 06 · Concluding Summary &amp; Attestation</p>
        <h2 className="acph-heading text-lg font-bold uppercase tracking-wide text-[#181510]">
          HEALER&apos;S ADDITIONAL COMMENTS
        </h2>
        <p className="mt-0.5 text-xs text-[#786E5C]">ACPH Guidebook – Page 27</p>
      </div>

      {/* Large multiline text area */}
      <div className="acph-subcard rounded-2xl p-5">
        <label
          htmlFor="healers-additional-comments"
          className="block text-xs font-bold uppercase tracking-wider text-[#6E5410] mb-2"
        >
          Healer&apos;s Additional Comments
        </label>
        <textarea
          id="healers-additional-comments"
          rows={16}
          value={data.healersAdditionalComments}
          onChange={(e) => updateField('healersAdditionalComments', e.target.value)}
          placeholder="Enter additional observations, healing progress notes, or concluding comments..."
          className="w-full rounded-xl border border-[#D3C5A6] px-3.5 py-2.5 text-sm text-[#181510] leading-relaxed"
        />
      </div>

      {/* Bottom Row 1: Total No. of Healings + Is the Healing Still Continued? */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="acph-subcard rounded-xl p-4">
          <label
            htmlFor="total-no-healings"
            className="block text-xs font-bold uppercase tracking-wider text-[#6E5410] mb-2"
          >
            Total No. of Healings
          </label>
          <input
            id="total-no-healings"
            type="text"
            value={data.totalNoOfHealings}
            onChange={(e) => updateField('totalNoOfHealings', e.target.value)}
            placeholder="Enter total number of healings"
            className="w-full rounded-lg border border-[#D3C5A6] px-3 py-2 text-sm text-[#181510]"
          />
        </div>

        <div className="acph-subcard rounded-xl p-4">
          <span className="block text-xs font-bold uppercase tracking-wider text-[#6E5410] mb-2">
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
                  className={`acph-btn min-w-[88px] rounded-xl border px-5 py-2 text-xs font-bold tracking-wider ${
                    selected
                      ? 'acph-pill-active'
                      : 'border-[#D3C5A6] bg-white text-[#4A4335] hover:border-[#BF9B30] hover:bg-[#FFFDF7]'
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
                className="text-xs font-medium text-[#786E5C] underline hover:text-[#181510] ml-1"
              >
                Clear
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Bottom Row 2: Last Healing Date, Last Feedback Date, Signature of the Healer */}
      <div className="acph-subcard rounded-xl p-4 grid grid-cols-1 sm:grid-cols-3 gap-4">
        <div>
          <label
            htmlFor="last-healing-date"
            className="block text-xs font-bold uppercase tracking-wider text-[#6E5410] mb-1.5"
          >
            Last Healing Date
          </label>
          <input
            id="last-healing-date"
            type="date"
            value={data.lastHealingDate}
            onChange={(e) => updateField('lastHealingDate', e.target.value)}
            className="w-full rounded-lg border border-[#D3C5A6] px-3 py-2 text-sm text-[#181510]"
          />
        </div>

        <div>
          <label
            htmlFor="last-feedback-date"
            className="block text-xs font-bold uppercase tracking-wider text-[#6E5410] mb-1.5"
          >
            Last Feedback Date
          </label>
          <input
            id="last-feedback-date"
            type="date"
            value={data.lastFeedbackDate}
            onChange={(e) => updateField('lastFeedbackDate', e.target.value)}
            className="w-full rounded-lg border border-[#D3C5A6] px-3 py-2 text-sm text-[#181510]"
          />
        </div>

        <div>
          <label
            htmlFor="signature-healer-final"
            className="block text-xs font-bold uppercase tracking-wider text-[#6E5410] mb-1.5"
          >
            Signature of the Healer
          </label>
          {healerSignatureImage ? (
            <div className="space-y-2">
              <div className="rounded-xl border border-[#BF9B30]/50 bg-gradient-to-b from-white to-[#FFF9E6] px-3 py-2 flex items-center justify-center min-h-[60px] shadow-xs">
                <img
                  src={healerSignatureImage}
                  alt="Healer profile signature"
                  className="max-h-12 max-w-full object-contain grayscale contrast-125"
                />
              </div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[11px] font-medium text-[#6E5410]">
                  Applied automatically from your profile signature.
                </p>
                {onOpenSignatureUpload && (
                  <button
                    type="button"
                    onClick={onOpenSignatureUpload}
                    className="acph-btn acph-btn-secondary inline-flex w-full sm:w-auto items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold"
                  >
                    <PenTool className="h-3.5 w-3.5 text-[#8E6E1B]" />
                    Update Signature
                  </button>
                )}
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <input
                id="signature-healer-final"
                type="text"
                value={data.signatureOfHealer}
                onChange={(e) => updateField('signatureOfHealer', e.target.value)}
                placeholder="Healer signature / full name"
                className="w-full rounded-lg border border-[#D3C5A6] px-3 py-2 text-sm text-[#181510]"
              />
              {onOpenSignatureUpload && (
                <button
                  type="button"
                  onClick={onOpenSignatureUpload}
                  className="acph-btn acph-btn-gold inline-flex w-full items-center justify-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-bold"
                >
                  <PenTool className="h-3.5 w-3.5" />
                  Upload Healer Signature
                </button>
              )}
              <p className="text-[11px] text-[#786E5C]">
                No healer signature found. Upload your signature to automatically apply it to your records.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
