import React, { useState } from 'react';
import { KeyRound, ShieldAlert } from 'lucide-react';
import { authApi, type AuthUser } from '../../api/client';
import { AcphLogo } from '../AcphLogo';
import { AmbientBlobs } from '../AmbientBlobs';
import { AmbientLotusBackdrop } from '../Illustrations';

interface ForcePasswordChangeModalProps {
  user: AuthUser;
  onUpdated: (user: AuthUser) => void;
  onLogout: () => void;
}

export const ForcePasswordChangeModal: React.FC<ForcePasswordChangeModalProps> = ({ user, onUpdated, onLogout }) => {
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (newPassword !== confirm) { setError('New passwords do not match.'); return; }
    setBusy(true);
    try {
      const { user: updated } = await authApi.changePassword(currentPassword, newPassword);
      onUpdated(updated);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update password.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="acph-canvas relative min-h-[100dvh] flex items-center justify-center overflow-hidden p-4">
      <AmbientBlobs intensity="expressive" />
      <AmbientLotusBackdrop className="absolute inset-0 h-full w-full object-cover opacity-85" />
      <div className="acph-card-luxe acph-enter relative z-10 w-full max-w-md overflow-hidden rounded-3xl p-6 sm:p-7 shadow-xl space-y-5">
        <div className="acph-shimmer-bar absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="grid h-11 w-11 shrink-0 place-items-center rounded-2xl border border-[#BF9B30]/40 bg-gradient-to-br from-[#FFF6D6] to-[#FFE28A] text-[#6E5410] shadow-xs">
              <ShieldAlert className="h-5 w-5" />
            </div>
            <div>
              <p className="acph-eyebrow">Security Verification</p>
              <h1 className="acph-heading text-base sm:text-lg font-bold text-[#181510]">Password Change Required</h1>
            </div>
          </div>
          <AcphLogo size="sm" />
        </div>

        <p className="rounded-xl border border-[#E5DCC8] bg-[#FAF6EC] px-3.5 py-2.5 text-xs leading-relaxed text-[#4A4335]">
          Signed in as <strong className="text-[#181510]">{user.username}</strong> ({user.role}). Please establish a permanent personal password before entering your workspace.
        </p>

        <form onSubmit={handleSubmit} className="space-y-3.5">
          <div>
            <label htmlFor="fp-current" className="block text-xs font-semibold text-[#4A4335] mb-1">Current / Temporary Password</label>
            <input id="fp-current" type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] bg-white px-3.5 py-2.5 text-sm" />
          </div>
          <div>
            <label htmlFor="fp-new" className="block text-xs font-semibold text-[#4A4335] mb-1">New Password (min 6 characters)</label>
            <input id="fp-new" type="password" required minLength={6} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] bg-white px-3.5 py-2.5 text-sm" />
          </div>
          <div>
            <label htmlFor="fp-confirm" className="block text-xs font-semibold text-[#4A4335] mb-1">Confirm New Password</label>
            <input id="fp-confirm" type="password" required minLength={6} value={confirm} onChange={(e) => setConfirm(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] bg-white px-3.5 py-2.5 text-sm" />
          </div>
          {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">{error}</p>}
          <button type="submit" disabled={busy} className="acph-btn acph-btn-gold w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-50">
            <KeyRound className="h-4 w-4" />
            {busy ? 'Updating…' : 'Update Password & Continue'}
          </button>
        </form>

        <button type="button" onClick={onLogout} className="w-full text-center text-xs font-semibold text-[#786E5C] hover:text-[#181510] hover:underline">
          Sign out
        </button>
      </div>
    </div>
  );
};
