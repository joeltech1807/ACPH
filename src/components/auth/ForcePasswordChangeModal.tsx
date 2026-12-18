import React, { useState } from 'react';
import { ShieldAlert } from 'lucide-react';
import { authApi, type AuthUser } from '../../api/client';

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
    <div className="min-h-[100dvh] bg-slate-50 flex items-center justify-center p-4">
      <div className="w-full max-w-md rounded-xl border border-amber-200 bg-white p-6 shadow-md space-y-4">
        <div className="flex items-start gap-3">
          <div className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-amber-50 text-amber-700">
            <ShieldAlert className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-base font-bold text-slate-900">Password Change Required</h1>
            <p className="text-xs text-slate-600 mt-1">
              Signed in as <strong>{user.username}</strong> ({user.role}). You must set a new permanent password before accessing the portal.
            </p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3">
          <div>
            <label htmlFor="fp-current" className="block text-xs font-semibold text-slate-700 mb-1">Current / Temporary Password</label>
            <input id="fp-current" type="password" required value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="fp-new" className="block text-xs font-semibold text-slate-700 mb-1">New Password (min 6 characters)</label>
            <input id="fp-new" type="password" required minLength={6} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
          </div>
          <div>
            <label htmlFor="fp-confirm" className="block text-xs font-semibold text-slate-700 mb-1">Confirm New Password</label>
            <input id="fp-confirm" type="password" required minLength={6} value={confirm} onChange={(e) => setConfirm(e.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
          </div>
          {error && <p role="alert" className="rounded-md bg-rose-50 px-3 py-2 text-xs text-rose-800">{error}</p>}
          <button type="submit" disabled={busy} className="w-full rounded-md bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
            {busy ? 'Updating…' : 'Update Password & Continue'}
          </button>
        </form>

        <button type="button" onClick={onLogout} className="w-full text-center text-xs text-slate-500 hover:underline">
          Sign out
        </button>
      </div>
    </div>
  );
};
