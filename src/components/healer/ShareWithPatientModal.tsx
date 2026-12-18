import React, { useState } from 'react';
import { Check, Copy, Eye, EyeOff, History, KeyRound, Link2, MessageCircle, ShieldCheck, X } from 'lucide-react';
import { recordsApi, type AuditLogEntry, type RecordMeta } from '../../api/client';

interface ShareWithPatientModalProps {
  recordId: string;
  patientName: string;
  patientPhone?: string;
  meta: RecordMeta | null;
  auditLogs?: AuditLogEntry[];
  onClose: () => void;
  onMetaUpdated: () => void;
}

export const ShareWithPatientModal: React.FC<ShareWithPatientModalProps> = ({
  recordId,
  patientName,
  patientPhone = '',
  meta,
  auditLogs = [],
  onClose,
  onMetaUpdated,
}) => {
  const [tab, setTab] = useState<'invite' | 'credentials' | 'audit'>(meta?.hasPatientAccount ? 'credentials' : 'invite');
  const [invite, setInvite] = useState<{ code: string; expiresAt: string } | null>(null);
  const [copied, setCopied] = useState<'code' | 'link' | 'username' | 'password' | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  // Credentials form (only for responsible owner)
  const existingAccount = meta?.patientAccount ?? null;
  const [username, setUsername] = useState(existingAccount?.username ?? '');
  const [password, setPassword] = useState('');
  const [active, setActive] = useState(existingAccount?.active ?? true);
  const [showSavedPassword, setShowSavedPassword] = useState(false);
  const [showInputPassword, setShowInputPassword] = useState(false);

  const inviteUrl = invite ? `${window.location.origin}/?invite=${encodeURIComponent(invite.code)}` : '';

  const handleGenerateInvite = async () => {
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const res = await recordsApi.createInvitation(recordId);
      setInvite({ code: res.invitation.code, expiresAt: res.invitation.expiresAt });
      setNotice('Single-use invitation generated (valid for 7 days). Copy it now — the code is only stored as a hash.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate invitation.');
    } finally {
      setBusy(false);
    }
  };

  const copyText = async (text: string, kind: 'code' | 'link' | 'username' | 'password') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(kind);
      window.setTimeout(() => setCopied(null), 2000);
    } catch { /* ignore */ }
  };

  const openWhatsAppInvite = () => {
    if (!invite) return;
    const msg = `Hello ${patientName}, please activate your ACPH Patient Portal to complete your details and feedback.\n\nLink: ${inviteUrl}\nInvitation Code: ${invite.code}\n(Enter your full name exactly as: ${patientName})`;
    const digits = patientPhone.replace(/\D/g, '');
    const url = digits ? `https://wa.me/${digits}?text=${encodeURIComponent(msg)}` : `https://wa.me/?text=${encodeURIComponent(msg)}`;
    window.open(url, '_blank', 'noopener,noreferrer');
  };

  const handleSaveCredentials = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await recordsApi.upsertPatientAccount(recordId, {
        username: username.trim(),
        ...(password ? { password } : {}),
        active,
      });
      setPassword('');
      setNotice(existingAccount
        ? 'Patient login updated. Only you can change their username or password.'
        : 'Patient login created. Only you can change their username or password.');
      onMetaUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update patient credentials.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/50 p-3 sm:p-4" role="dialog" aria-modal="true" aria-labelledby="share-patient-title">
      <div className="w-full max-w-lg rounded-xl bg-white p-5 shadow-2xl space-y-4 max-h-[92dvh] overflow-y-auto">
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 id="share-patient-title" className="text-base font-bold text-slate-900">Share with Patient</h2>
            <p className="text-xs text-slate-600 mt-0.5">
              Record: <strong>{patientName || 'Unnamed Patient'}</strong>
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded p-1.5 text-slate-500 hover:bg-slate-100">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex gap-2 border-b border-slate-200 pb-2">
          <button
            type="button"
            onClick={() => { setTab('invite'); setError(''); setNotice(''); }}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${tab === 'invite' ? 'bg-blue-50 text-blue-800 border border-blue-200' : 'text-slate-600 hover:bg-slate-50'}`}
          >
            <Link2 className="h-3.5 w-3.5" />
            Invitation Code
          </button>
          <button
            type="button"
            onClick={() => { setTab('credentials'); setError(''); setNotice(''); }}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${tab === 'credentials' ? 'bg-blue-50 text-blue-800 border border-blue-200' : 'text-slate-600 hover:bg-slate-50'}`}
          >
            <KeyRound className="h-3.5 w-3.5" />
            Patient Login Credentials
          </button>
          <button
            type="button"
            onClick={() => { setTab('audit'); setError(''); setNotice(''); }}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${tab === 'audit' ? 'bg-blue-50 text-blue-800 border border-blue-200' : 'text-slate-600 hover:bg-slate-50'}`}
          >
            <History className="h-3.5 w-3.5" />
            History ({auditLogs.length})
          </button>
        </div>

        {tab === 'invite' ? (
          <div className="space-y-3.5">
            {meta?.hasPatientAccount ? (
              <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                This patient already has an active portal login (<strong>{meta.patientAccount?.username}</strong>). Use the <strong>Patient Login Credentials</strong> tab to reset their password or disable access.
              </div>
            ) : (
              <>
                <p className="text-xs text-slate-600 leading-relaxed">
                  Generate a secure, single-use invitation code linked <strong>only</strong> to this patient record. The patient must enter their exact full name (<strong>{patientName || 'save name first'}</strong>) and this code to activate their own portal account.
                </p>
                {!patientName.trim() && (
                  <p className="rounded-md bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-900">
                    Please enter and save the patient&apos;s full name first.
                  </p>
                )}
                <button
                  type="button"
                  disabled={busy || !patientName.trim()}
                  onClick={handleGenerateInvite}
                  className="w-full rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {busy ? 'Generating…' : invite ? 'Generate New Invitation Code' : 'Generate Invitation Code'}
                </button>

                {invite && (
                  <div className="rounded-lg border border-slate-200 bg-slate-50 p-3.5 space-y-3">
                    <div>
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">Invitation Code</span>
                      <div className="mt-1 flex items-center gap-2">
                        <code className="flex-1 rounded border border-slate-300 bg-white px-3 py-2 font-mono text-base font-bold tracking-widest text-slate-900 text-center">
                          {invite.code}
                        </code>
                        <button type="button" onClick={() => void copyText(invite.code, 'code')} className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                          {copied === 'code' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                          {copied === 'code' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </div>
                    <div>
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-slate-500">Direct Activation Link</span>
                      <div className="mt-1 flex items-center gap-2">
                        <input readOnly value={inviteUrl} className="min-w-0 flex-1 rounded border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-700" />
                        <button type="button" onClick={() => void copyText(inviteUrl, 'link')} className="inline-flex items-center gap-1 rounded-md border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-100">
                          {copied === 'link' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                          {copied === 'link' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={openWhatsAppInvite}
                      className="w-full inline-flex items-center justify-center gap-1.5 rounded-md bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      <MessageCircle className="h-4 w-4" />
                      Share Invitation via WhatsApp
                    </button>
                    <p className="text-[11px] text-slate-500">
                      Expires: {new Date(invite.expiresAt).toLocaleString()}
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        ) : tab === 'credentials' ? (
          <form onSubmit={handleSaveCredentials} className="space-y-3">
            <div className="flex items-start gap-2 rounded-lg border border-slate-200 bg-slate-50 p-2.5 text-[11px] text-slate-600">
              <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-700 mt-0.5" />
              <span>Only you (the responsible owner of this record) can create, change, reset, or disable this patient&apos;s username and password. The patient, other healers, and the Admin cannot edit it.</span>
            </div>
            {existingAccount && (
              <div className="rounded-lg border border-blue-100 bg-blue-50/50 p-3 space-y-2">
                <span className="block text-[10px] font-bold uppercase tracking-wider text-blue-900">Saved Patient Login (Visible Only to You)</span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="flex items-center justify-between gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5">
                    <div className="min-w-0">
                      <span className="block text-[10px] text-slate-500">Username</span>
                      <span className="block truncate font-mono text-xs font-semibold text-slate-900">{existingAccount.username}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyText(existingAccount.username, 'username')}
                      title="Copy username"
                      className="shrink-0 rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                    >
                      {copied === 'username' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-1.5 rounded-md border border-slate-200 bg-white px-2.5 py-1.5">
                    <div className="min-w-0">
                      <span className="block text-[10px] text-slate-500">Password</span>
                      {existingAccount.password ? (
                        <span className="block truncate font-mono text-xs font-semibold text-slate-900">
                          {showSavedPassword ? existingAccount.password : '••••••••'}
                        </span>
                      ) : (
                        <span className="block text-[11px] italic text-slate-400">Set below to save</span>
                      )}
                    </div>
                    {existingAccount.password && (
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => setShowSavedPassword((v) => !v)}
                          title={showSavedPassword ? 'Hide password' : 'Show password'}
                          aria-label={showSavedPassword ? 'Hide password' : 'Show password'}
                          className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                        >
                          {showSavedPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => void copyText(existingAccount.password ?? '', 'password')}
                          title="Copy password"
                          className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                        >
                          {copied === 'password' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                {existingAccount.password === null && (
                  <p className="text-[11px] text-slate-600">
                    This login was created before encrypted password viewing was enabled. Enter a new password below once to store and view it here.
                  </p>
                )}
              </div>
            )}
            <div>
              <label htmlFor="pt-cred-user" className="block text-xs font-semibold text-slate-700 mb-1">Patient Username</label>
              <input id="pt-cred-user" type="text" required minLength={3} value={username} onChange={(e) => setUsername(e.target.value)} className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm" />
            </div>
            <div>
              <label htmlFor="pt-cred-pass" className="block text-xs font-semibold text-slate-700 mb-1">
                {existingAccount ? 'New Password (leave blank to keep current)' : 'Password (min 6 chars)'}
              </label>
              <div className="relative">
                <input
                  id="pt-cred-pass"
                  type={showInputPassword ? 'text' : 'password'}
                  required={!existingAccount}
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-md border border-slate-300 px-3 py-2 pr-9 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowInputPassword((v) => !v)}
                  title={showInputPassword ? 'Hide password' : 'Show password'}
                  aria-label={showInputPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                >
                  {showInputPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            {existingAccount && (
              <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
                Account active (uncheck to disable patient login)
              </label>
            )}
            <button type="submit" disabled={busy} className="w-full rounded-md bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-50">
              {busy ? 'Saving…' : existingAccount ? 'Update Patient Credentials' : 'Create Patient Login'}
            </button>
          </form>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {auditLogs.length === 0 ? (
              <p className="text-xs text-slate-500 py-4 text-center">No activity logged yet.</p>
            ) : (
              auditLogs.map((log) => (
                <div key={log.id} className="rounded-lg border border-slate-200 bg-slate-50 px-3 py-2 text-xs flex items-start justify-between gap-2">
                  <div>
                    <span className="font-semibold text-slate-800">{log.actor_name || log.actor_role}</span>{' '}
                    <span className="text-slate-600">({log.actor_role})</span> ·{' '}
                    <span className="font-mono text-[11px] text-blue-800">{log.action}</span>
                    {log.details && <span className="text-slate-500"> · {log.details}</span>}
                  </div>
                  <span className="shrink-0 text-[10px] text-slate-500">{new Date(log.created_at).toLocaleString()}</span>
                </div>
              ))
            )}
          </div>
        )}

        {notice && <p role="status" className="rounded-md bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-900">{notice}</p>}
        {error && <p role="alert" className="rounded-md bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800">{error}</p>}
      </div>
    </div>
  );
};
