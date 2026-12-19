import React from 'react';
import { AlertTriangle, X } from 'lucide-react';

interface ConfirmDialogProps {
  open: boolean;
  title: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  secondaryLabel?: string;
  variant?: 'danger' | 'warning';
  onConfirm: () => void;
  onCancel: () => void;
  onSecondary?: () => void;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  open,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  secondaryLabel,
  variant = 'danger',
  onConfirm,
  onCancel,
  onSecondary,
}) => {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#12100C]/55 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="confirm-dialog-title"
    >
      <div className="acph-card acph-enter relative w-full max-w-md overflow-hidden rounded-2xl shadow-2xl">
        <div
          className={`h-[3px] w-full ${variant === 'danger' ? 'bg-gradient-to-r from-rose-700 to-rose-500' : 'acph-gold-rule'}`}
          aria-hidden="true"
        />
        <div className="flex items-start justify-between border-b border-[#E5DCC8] px-5 py-4">
          <div className="flex items-center gap-3">
            <div
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${
                variant === 'danger'
                  ? 'border-rose-200 bg-rose-50 text-rose-700'
                  : 'border-[#BF9B30]/40 bg-[#FFF5CE] text-[#6E5410]'
              }`}
            >
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h3 id="confirm-dialog-title" className="acph-heading text-base font-bold text-[#181510]">
              {title}
            </h3>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg p-1 text-[#786E5C] hover:bg-[#F3EDE0] hover:text-[#181510]"
            aria-label="Close dialog"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="px-5 py-4 text-sm leading-relaxed text-[#4A4335]">{message}</div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-[#E5DCC8] bg-[#FAF6EC] px-5 py-3">
          <button
            type="button"
            onClick={onCancel}
            className="acph-btn acph-btn-secondary rounded-xl px-4 py-2 text-sm font-semibold"
          >
            {cancelLabel}
          </button>
          {secondaryLabel && onSecondary && (
            <button
              type="button"
              onClick={onSecondary}
              className="acph-btn rounded-xl border border-rose-300 bg-white px-4 py-2 text-sm font-semibold text-rose-700 hover:bg-rose-50"
            >
              {secondaryLabel}
            </button>
          )}
          <button
            type="button"
            onClick={onConfirm}
            className={`acph-btn rounded-xl px-4 py-2 text-sm font-bold ${
              variant === 'danger'
                ? 'bg-rose-600 text-white hover:bg-rose-700 shadow-xs'
                : 'acph-btn-gold'
            }`}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </div>
  );
};
