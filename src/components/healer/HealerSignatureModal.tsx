import React, { useRef, useState } from 'react';
import { Check, PenLine, Trash2, Upload, X } from 'lucide-react';
import { authApi, type AuthUser } from '../../api/client';

const MAX_SIGNATURE_BYTES = 2 * 1024 * 1024; // 2 MB
const ACCEPTED_TYPES = new Set(['image/png', 'image/jpeg', 'image/jpg']);

interface HealerSignatureModalProps {
  currentSignature: string | null;
  displayName: string;
  onSaved: (updatedUser: AuthUser, removed: boolean) => void;
  onClose: () => void;
}

export const HealerSignatureModal: React.FC<HealerSignatureModalProps> = ({
  currentSignature,
  displayName,
  onSaved,
  onClose,
}) => {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [draft, setDraft] = useState<string | null>(currentSignature);
  const [fileName, setFileName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const hasChanged = draft !== currentSignature;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError('');
    const lowerName = file.name.toLowerCase();
    const validExt = lowerName.endsWith('.png') || lowerName.endsWith('.jpg') || lowerName.endsWith('.jpeg');
    if (!ACCEPTED_TYPES.has(file.type.toLowerCase()) && !validExt) {
      setError('Unsupported file format. Please select a PNG or JPG/JPEG image.');
      return;
    }
    if (file.size > MAX_SIGNATURE_BYTES) {
      setError('Signature image must be smaller than 2 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      if (!/^data:image\/(?:png|jpeg|jpg);base64,/i.test(result)) {
        setError('Could not read a valid PNG or JPEG image.');
        return;
      }
      setDraft(result);
      setFileName(file.name);
    };
    reader.onerror = () => setError('Failed to read the selected image file.');
    reader.readAsDataURL(file);
  };

  const handleSave = async () => {
    setBusy(true);
    setError('');
    try {
      const { user } = await authApi.updateSignature(draft);
      onSaved(user, !draft);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save signature.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      className="no-print fixed inset-0 z-[95] flex items-center justify-center bg-[#12100C]/60 p-3 sm:p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="healer-signature-title"
    >
      <div className="acph-card-luxe acph-enter relative w-full max-w-md overflow-hidden rounded-2xl p-5 shadow-2xl space-y-4">
        <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl border border-[#BF9B30]/45 bg-[#181510] text-[#FFE28A]">
              <PenLine className="h-4 w-4" />
            </span>
            <div>
              <h2 id="healer-signature-title" className="acph-heading text-base font-bold text-[#181510]">
                Healer Signature
              </h2>
              <p className="text-[11px] text-[#786E5C]">
                Saved to {displayName}&apos;s profile
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close signature dialog"
            className="rounded-lg p-1 text-[#786E5C] hover:bg-[#F3EDE0] hover:text-[#181510]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-xs text-[#4A4335] leading-relaxed">
          Upload your handwritten signature once (PNG or JPG/JPEG, max 2&nbsp;MB). It will automatically appear on <strong className="text-[#181510]">Page 6 – SIGNATURE OF THE HEALER</strong> across all of your existing and future patient records, previews, PDFs, and DOCX exports.
        </p>

        {/* Preview box */}
        <div className="rounded-xl border border-dashed border-[#BF9B30]/55 bg-gradient-to-b from-[#FFFDF7] to-[#FAF5E6] p-4 flex flex-col items-center justify-center min-h-[140px] gap-2">
          {draft ? (
            <>
              <div className="w-full max-w-[260px] rounded-xl border border-[#E5DCC8] bg-white px-3 py-2.5 flex items-center justify-center min-h-[78px] shadow-xs">
                <img
                  src={draft}
                  alt="Healer signature preview"
                  className="max-h-16 max-w-full object-contain grayscale contrast-125"
                />
              </div>
              <div className="w-full max-w-[260px] border-t border-[#8E6E1B]/50 pt-1 text-center text-[10px] font-bold uppercase tracking-wider text-[#6E5410]">
                Signature of the Healer
              </div>
              {fileName && <p className="text-[11px] text-[#786E5C] truncate max-w-full">{fileName}</p>}
            </>
          ) : (
            <p className="text-xs text-[#786E5C] text-center">No signature uploaded yet.</p>
          )}
        </div>

        <input
          ref={inputRef}
          type="file"
          accept=".png,.jpg,.jpeg,image/png,image/jpeg"
          onChange={handleFileChange}
          className="hidden"
          aria-label="Choose signature image file"
        />

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => inputRef.current?.click()}
            className="acph-btn acph-btn-secondary inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5 text-[#8E6E1B]" />
            {draft ? 'Replace Signature' : 'Upload Signature'}
          </button>
          {draft && (
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setDraft(null);
                setFileName('');
                setError('');
              }}
              className="acph-btn inline-flex items-center justify-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Remove Signature
            </button>
          )}
        </div>

        {error && (
          <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-[#E5DCC8] pt-3">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="acph-btn acph-btn-secondary rounded-xl px-3.5 py-1.5 text-xs font-semibold disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !hasChanged}
            onClick={() => void handleSave()}
            className="acph-btn acph-btn-gold inline-flex items-center gap-1.5 rounded-xl px-4 py-1.5 text-xs font-bold disabled:opacity-50"
          >
            <Check className="h-3.5 w-3.5" />
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
};
