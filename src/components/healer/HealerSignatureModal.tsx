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
      className="no-print fixed inset-0 z-[95] flex items-center justify-center bg-slate-950/50 p-3 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="healer-signature-title"
    >
      <div className="w-full max-w-md rounded-xl bg-white p-5 shadow-2xl space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-2">
            <span className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-slate-900 text-white">
              <PenLine className="h-4 w-4" />
            </span>
            <div>
              <h2 id="healer-signature-title" className="text-base font-bold text-slate-900">
                Healer Signature
              </h2>
              <p className="text-[11px] text-slate-500">
                Saved to {displayName}&apos;s profile
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close signature dialog"
            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <p className="text-xs text-slate-600 leading-relaxed">
          Upload your handwritten signature once (PNG or JPG/JPEG, max 2&nbsp;MB). It will automatically appear on <strong>Page 6 – SIGNATURE OF THE HEALER</strong> across all of your existing and future patient records, previews, PDFs, and DOCX exports.
        </p>

        {/* Preview box */}
        <div className="rounded-lg border border-dashed border-slate-300 bg-slate-50 p-4 flex flex-col items-center justify-center min-h-[136px] gap-2">
          {draft ? (
            <>
              <div className="w-full max-w-[260px] rounded border border-slate-200 bg-white px-3 py-2 flex items-center justify-center min-h-[76px]">
                <img
                  src={draft}
                  alt="Healer signature preview"
                  className="max-h-16 max-w-full object-contain grayscale contrast-125"
                />
              </div>
              <div className="w-full max-w-[260px] border-t border-slate-400 pt-1 text-center text-[10px] font-bold uppercase tracking-wider text-slate-600">
                Signature of the Healer
              </div>
              {fileName && <p className="text-[11px] text-slate-500 truncate max-w-full">{fileName}</p>}
            </>
          ) : (
            <p className="text-xs text-slate-500 text-center">No signature uploaded yet.</p>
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
            className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50"
          >
            <Upload className="h-3.5 w-3.5" />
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
              className="inline-flex items-center justify-center gap-1.5 rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-100 disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Remove Signature
            </button>
          )}
        </div>

        {error && (
          <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
            {error}
          </p>
        )}

        <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="rounded-md border border-slate-300 bg-white px-3.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={busy || !hasChanged}
            onClick={() => void handleSave()}
            className="inline-flex items-center gap-1.5 rounded-md bg-blue-700 px-4 py-1.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
          >
            <Check className="h-3.5 w-3.5" />
            {busy ? 'Saving…' : 'Save'}
          </button>
        </div>
      </div>
    </div>
  );
};
