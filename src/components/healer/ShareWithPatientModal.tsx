import React, { useEffect, useState } from 'react';
import { Check, Copy, Eye, EyeOff, History, KeyRound, Link2, MessageCircle, ShieldCheck, X } from 'lucide-react';
import { recordsApi, type AuditLogEntry, type RecordMeta, type VerificationState } from '../../api/client';
import { OtpVerificationPanel } from '../auth/OtpVerificationPanel';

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

  // Credentials & Google Auth form (only for responsible owner)
  const existingAccount = meta?.patientAccount ?? null;
  const [username, setUsername] = useState(existingAccount?.username ?? '');
  const [password, setPassword] = useState('');
  const [googleEmail, setGoogleEmail] = useState(existingAccount?.googleEmail ?? '');
  const [countryCode, setCountryCode] = useState(existingAccount?.countryCode ?? '+91');
  const [phone, setPhone] = useState(existingAccount?.phoneE164 || existingAccount?.phone || patientPhone);
  const [active, setActive] = useState(existingAccount?.active ?? true);
  const [showSavedPassword, setShowSavedPassword] = useState(false);
  const [showInputPassword, setShowInputPassword] = useState(false);
  const [otpVerification, setOtpVerification] = useState<{ token: string; state: VerificationState } | null>(null);
  const [manualOtp, setManualOtp] = useState<{ pending: boolean; purpose?: string; expiresAt?: string; phoneMasked?: string; whatsappUrl?: string } | null>(null);

  const loadManualOtp = async () => {
    if (!existingAccount) {
      setManualOtp(null);
      return;
    }
    try {
      const res = await recordsApi.getPatientManualOtp(recordId);
      setManualOtp(res);
    } catch {
      setManualOtp(null);
    }
  };

  useEffect(() => {
    if (tab === 'credentials' && existingAccount) {
      void loadManualOtp();
    }
  }, [tab, recordId, existingAccount?.id]);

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
    const prevGoogle = (existingAccount?.googleEmail ?? '').trim().toLowerCase();
    const nextGoogle = googleEmail.trim().toLowerCase();
    if (prevGoogle && prevGoogle !== nextGoogle) {
      const ok = window.confirm(
        `Change authorised patient Google email from "${prevGoogle}" to "${nextGoogle || '(none)'}"? The previous Google account will be unlinked immediately while preserving this patient's record and data.`,
      );
      if (!ok) return;
    }
    setError('');
    setNotice('');
    setBusy(true);
    try {
      const trimmedUser = username.trim();
      const res = await recordsApi.upsertPatientAccount(recordId, {
        ...(trimmedUser ? { username: trimmedUser } : {}),
        ...(password ? { password } : {}),
        googleEmail: googleEmail.trim(),
        phone: phone.trim(),
        countryCode: countryCode.trim() || '+91',
        active,
      });
      setPassword('');
      setNotice(existingAccount
        ? 'Patient account & phone verification status updated.'
        : 'Patient account created. Phone OTP verification is required before patient login.');
      if (res.verification && !res.verification.phoneVerified) {
        setOtpVerification({ token: res.verificationToken, state: res.verification });
      }
      onMetaUpdated();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update patient account settings.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center bg-[#12100C]/60 p-3 sm:p-4 backdrop-blur-[2px]" role="dialog" aria-modal="true" aria-labelledby="share-patient-title">
      <div className="acph-card-luxe acph-enter relative w-full max-w-lg overflow-hidden rounded-2xl p-5 shadow-2xl space-y-4 max-h-[92dvh] overflow-y-auto">
        <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
        <div className="flex items-start justify-between gap-3">
          <div>
            <p className="acph-eyebrow">Patient Portal Access</p>
            <h2 id="share-patient-title" className="acph-heading text-base font-bold text-[#181510]">Share with Patient</h2>
            <p className="text-xs text-[#786E5C] mt-0.5">
              Record: <strong className="text-[#181510]">{patientName || 'Unnamed Patient'}</strong>
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="rounded-lg p-1.5 text-[#786E5C] hover:bg-[#F3EDE0] hover:text-[#181510]">
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex flex-wrap gap-1.5 border-b border-[#E5DCC8] pb-2.5">
          <button
            type="button"
            onClick={() => { setTab('invite'); setError(''); setNotice(''); }}
            className={`acph-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold ${tab === 'invite' ? 'acph-pill-active font-bold' : 'text-[#5C5343] hover:bg-[#FAF6EC]'}`}
          >
            <Link2 className="h-3.5 w-3.5 text-[#8E6E1B]" />
            Invitation Code
          </button>
          <button
            type="button"
            onClick={() => { setTab('credentials'); setError(''); setNotice(''); }}
            className={`acph-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold ${tab === 'credentials' ? 'acph-pill-active font-bold' : 'text-[#5C5343] hover:bg-[#FAF6EC]'}`}
          >
            <KeyRound className="h-3.5 w-3.5 text-[#8E6E1B]" />
            Patient Login Credentials
          </button>
          <button
            type="button"
            onClick={() => { setTab('audit'); setError(''); setNotice(''); }}
            className={`acph-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold ${tab === 'audit' ? 'acph-pill-active font-bold' : 'text-[#5C5343] hover:bg-[#FAF6EC]'}`}
          >
            <History className="h-3.5 w-3.5 text-[#8E6E1B]" />
            History ({auditLogs.length})
          </button>
        </div>

        {tab === 'invite' ? (
          <div className="space-y-3.5">
            {meta?.hasPatientAccount ? (
              <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-900">
                This patient already has an active portal login (<strong>{meta.patientAccount?.username}</strong>). Use the <strong>Patient Login Credentials</strong> tab to reset their password or disable access.
              </div>
            ) : (
              <>
                <p className="text-xs text-[#4A4335] leading-relaxed">
                  Generate a secure, single-use invitation code linked <strong className="text-[#181510]">only</strong> to this patient record. The patient must enter their exact full name (<strong className="text-[#181510]">{patientName || 'save name first'}</strong>) and this code to activate their own portal account.
                </p>
                {!patientName.trim() && (
                  <p className="rounded-xl bg-[#FFF5CE] border border-[#F1B501]/45 px-3 py-2 text-xs text-[#6E5410]">
                    Please enter and save the patient&apos;s full name first.
                  </p>
                )}
                <button
                  type="button"
                  disabled={busy || !patientName.trim()}
                  onClick={handleGenerateInvite}
                  className="acph-btn acph-btn-gold w-full rounded-xl px-4 py-2.5 text-xs font-bold disabled:opacity-50"
                >
                  {busy ? 'Generating…' : invite ? 'Generate New Invitation Code' : 'Generate Invitation Code'}
                </button>

                {invite && (
                  <div className="rounded-xl border border-[#D8CAAE] bg-[#FAF6EC] p-3.5 space-y-3">
                    <div>
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-[#6E5410]">Invitation Code</span>
                      <div className="mt-1 flex items-center gap-2">
                        <code className="flex-1 rounded-xl border border-[#BF9B30]/50 bg-white px-3 py-2 font-mono text-base font-bold tracking-widest text-[#181510] text-center">
                          {invite.code}
                        </code>
                        <button type="button" onClick={() => void copyText(invite.code, 'code')} className="acph-btn acph-btn-secondary inline-flex items-center gap-1 rounded-xl px-3 py-2 text-xs font-semibold">
                          {copied === 'code' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5 text-[#8E6E1B]" />}
                          {copied === 'code' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </div>
                    <div>
                      <span className="block text-[10px] font-bold uppercase tracking-wider text-[#6E5410]">Direct Activation Link</span>
                      <div className="mt-1 flex items-center gap-2">
                        <input readOnly value={inviteUrl} className="min-w-0 flex-1 rounded-xl border border-[#D3C5A6] bg-white px-2.5 py-1.5 text-xs text-[#4A4335]" />
                        <button type="button" onClick={() => void copyText(inviteUrl, 'link')} className="acph-btn acph-btn-secondary inline-flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-semibold">
                          {copied === 'link' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5 text-[#8E6E1B]" />}
                          {copied === 'link' ? 'Copied' : 'Copy'}
                        </button>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={openWhatsAppInvite}
                      className="acph-btn w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                    >
                      <MessageCircle className="h-4 w-4" />
                      Share Invitation via WhatsApp
                    </button>
                    <p className="text-[11px] text-[#786E5C]">
                      Expires: {new Date(invite.expiresAt).toLocaleString()}
                    </p>
                  </div>
                )}
              </>
            )}
          </div>
        ) : tab === 'credentials' ? (
          <form onSubmit={handleSaveCredentials} className="space-y-3">
            <div className="flex items-start gap-2 rounded-xl border border-[#E5DCC8] bg-[#FAF6EC] p-2.5 text-[11px] text-[#4A4335]">
              <ShieldCheck className="h-4 w-4 shrink-0 text-[#8E6E1B] mt-0.5" />
              <span>Only you (the responsible owner of this record) can create, change, reset, or disable this patient&apos;s username and password. The patient, other healers, and the Admin cannot edit it.</span>
            </div>
            {existingAccount && (
              <div className="rounded-xl border border-[#BF9B30]/40 bg-gradient-to-r from-[#FFFDF7] to-[#FFF6D6]/70 p-3 space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-[#6E5410]">Saved Patient Access (Visible Only to You)</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                      existingAccount.active
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-rose-200 bg-rose-50 text-rose-800'
                    }`}>
                      {existingAccount.active ? 'Active' : 'Disabled'}
                    </span>
                    <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                      existingAccount.phoneVerified
                        ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                        : 'border-amber-200 bg-amber-50 text-amber-800'
                    }`}>
                      {existingAccount.phoneVerified ? 'Phone: Verified' : 'Phone: Pending OTP'}
                    </span>
                    {existingAccount.googleEmail ? (
                      <span className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                        existingAccount.googleLinked
                          ? 'border-sky-200 bg-sky-50 text-sky-800'
                          : 'border-amber-200 bg-amber-50 text-amber-800'
                      }`}>
                        {existingAccount.googleLinked ? 'Google: Linked' : 'Google: Pending Sign-In'}
                      </span>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#5C5343]">
                  <span className="font-semibold">Enabled Login Methods:</span>
                  {existingAccount.phoneVerified ? (
                    <>
                      {existingAccount.googleEmail && (
                        <span className="rounded-md bg-white border border-[#E5DCC8] px-1.5 py-0.5 font-semibold text-[#181510]">Google Sign-In</span>
                      )}
                      <span className="rounded-md bg-white border border-[#E5DCC8] px-1.5 py-0.5 font-semibold text-[#181510]">Phone Number OTP</span>
                    </>
                  ) : (
                    <span className="text-amber-800 font-semibold">Blocked until Phone OTP is verified</span>
                  )}
                </div>
                {existingAccount.lastLoginAt && (
                  <p className="text-[11px] text-[#5C5343]">
                    Last login: {new Date(existingAccount.lastLoginAt).toLocaleString()}
                  </p>
                )}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  <div className="flex items-center justify-between gap-1.5 rounded-xl border border-[#E5DCC8] bg-white px-2.5 py-1.5">
                    <div className="min-w-0">
                      <span className="block text-[10px] text-[#786E5C]">Username</span>
                      <span className="block truncate font-mono text-xs font-semibold text-[#181510]">{existingAccount.username}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => void copyText(existingAccount.username, 'username')}
                      title="Copy username"
                      className="shrink-0 rounded p-1 text-[#786E5C] hover:bg-[#F3EDE0] hover:text-[#181510]"
                    >
                      {copied === 'username' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                    </button>
                  </div>
                  <div className="flex items-center justify-between gap-1.5 rounded-xl border border-[#E5DCC8] bg-white px-2.5 py-1.5">
                    <div className="min-w-0">
                      <span className="block text-[10px] text-[#786E5C]">Password</span>
                      {existingAccount.password ? (
                        <span className="block truncate font-mono text-xs font-semibold text-[#181510]">
                          {showSavedPassword ? existingAccount.password : '••••••••'}
                        </span>
                      ) : (
                        <span className="block text-[11px] italic text-[#9A8F7A]">Set below to save</span>
                      )}
                    </div>
                    {existingAccount.password && (
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() => setShowSavedPassword((v) => !v)}
                          title={showSavedPassword ? 'Hide password' : 'Show password'}
                          aria-label={showSavedPassword ? 'Hide password' : 'Show password'}
                          className="rounded p-1 text-[#786E5C] hover:bg-[#F3EDE0] hover:text-[#181510]"
                        >
                          {showSavedPassword ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => void copyText(existingAccount.password ?? '', 'password')}
                          title="Copy password"
                          className="rounded p-1 text-[#786E5C] hover:bg-[#F3EDE0] hover:text-[#181510]"
                        >
                          {copied === 'password' ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
                {existingAccount.password === null && (
                  <p className="text-[11px] text-[#5C5343]">
                    This login was created before encrypted password viewing was enabled. Enter a new password below once to store and view it here.
                  </p>
                )}
              </div>
            )}
            {manualOtp?.pending && manualOtp.whatsappUrl && (
              <div className="rounded-2xl border border-emerald-300 bg-emerald-50/70 p-3.5 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-emerald-900">
                    Pending {manualOtp.purpose === 'patient_login' ? 'Patient Login' : 'Phone Verification'} OTP
                  </span>
                  <button
                    type="button"
                    onClick={() => void loadManualOtp()}
                    className="text-[11px] font-semibold text-emerald-800 hover:underline"
                  >
                    Refresh
                  </button>
                </div>
                <p className="text-[11px] text-emerald-900 leading-relaxed">
                  Zero-cost manual WhatsApp delivery for <strong>{manualOtp.phoneMasked}</strong>: click below to open WhatsApp Click-to-Chat and manually press Send. (Opening WhatsApp does not auto-verify; the patient must enter the code.)
                </p>
                <a
                  href={manualOtp.whatsappUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="acph-btn inline-flex w-full items-center justify-center gap-2 rounded-xl bg-emerald-700 px-3.5 py-2 text-xs font-bold text-white hover:bg-emerald-800"
                >
                  <MessageCircle className="h-4 w-4" />
                  Send Patient OTP via WhatsApp (Manual)
                </a>
              </div>
            )}
            {otpVerification && (
              <div className="rounded-2xl border border-[#BF9B30]/40 bg-[#FFFDF8] p-4">
                <OtpVerificationPanel
                  verificationToken={otpVerification.token}
                  initialState={otpVerification.state}
                  onActivated={() => {
                    setOtpVerification(null);
                    setNotice('Your phone number has been successfully verified.');
                    void loadManualOtp();
                    onMetaUpdated();
                  }}
                />
              </div>
            )}
            <div className="grid grid-cols-[5.5rem_1fr] gap-2">
              <div>
                <label htmlFor="pt-cc" className="block text-xs font-semibold text-[#4A4335] mb-1">Code</label>
                <input
                  id="pt-cc"
                  type="text"
                  required
                  value={countryCode}
                  onChange={(e) => setCountryCode(e.target.value)}
                  placeholder="+91"
                  className="w-full rounded-xl border border-[#D3C5A6] px-2.5 py-2 text-sm"
                />
              </div>
              <div>
                <label htmlFor="pt-phone" className="block text-xs font-semibold text-[#4A4335] mb-1">
                  Patient Phone Number (Mandatory for OTP)
                </label>
                <input
                  id="pt-phone"
                  type="tel"
                  required
                  placeholder="9876543210"
                  value={phone}
                  onChange={(e) => setPhone(e.target.value)}
                  className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm"
                />
              </div>
            </div>
            <div>
              <label htmlFor="pt-google-email" className="block text-xs font-semibold text-[#4A4335] mb-1">
                Authorised Patient Google Email
              </label>
              <input
                id="pt-google-email"
                type="email"
                placeholder="patient@gmail.com"
                value={googleEmail}
                onChange={(e) => setGoogleEmail(e.target.value)}
                className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm"
              />
              <p className="mt-1 text-[11px] text-[#786E5C]">
                Only this Google email can sign in to this patient&apos;s portal via Patient Login → Continue with Google.
              </p>
            </div>
            <div>
              <label htmlFor="pt-cred-user" className="block text-xs font-semibold text-[#4A4335] mb-1">
                Patient Username {existingAccount || googleEmail.trim() ? '(optional if using Google Sign-In)' : ''}
              </label>
              <input id="pt-cred-user" type="text" required={!existingAccount && !googleEmail.trim()} minLength={3} value={username} onChange={(e) => setUsername(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm" />
            </div>
            <div>
              <label htmlFor="pt-cred-pass" className="block text-xs font-semibold text-[#4A4335] mb-1">
                {existingAccount ? 'New Password (leave blank to keep current)' : googleEmail.trim() ? 'Password (optional if using Google Sign-In)' : 'Password (min 6 chars)'}
              </label>
              <div className="relative">
                <input
                  id="pt-cred-pass"
                  type={showInputPassword ? 'text' : 'password'}
                  required={!existingAccount && !googleEmail.trim()}
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 pr-9 text-sm"
                />
                <button
                  type="button"
                  onClick={() => setShowInputPassword((v) => !v)}
                  title={showInputPassword ? 'Hide password' : 'Show password'}
                  aria-label={showInputPassword ? 'Hide password' : 'Show password'}
                  className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-[#786E5C] hover:bg-[#F3EDE0] hover:text-[#181510]"
                >
                  {showInputPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>
            {existingAccount && (
              <label className="inline-flex items-center gap-2 text-xs font-medium text-[#4A4335]">
                <input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />
                Account active (uncheck to disable patient login)
              </label>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="submit" disabled={busy} className="acph-btn acph-btn-gold flex-1 rounded-xl px-4 py-2.5 text-xs font-bold disabled:opacity-50">
                {busy ? 'Saving…' : existingAccount ? 'Update Patient Account' : 'Create Patient Account'}
              </button>
              {existingAccount && !existingAccount.phoneVerified && !otpVerification && (
                <button
                  type="button"
                  onClick={async () => {
                    setError('');
                    try {
                      const res = await recordsApi.getPatientVerificationToken(recordId);
                      setOtpVerification({ token: res.verificationToken, state: res.verification });
                    } catch (err) {
                      setError(err instanceof Error ? err.message : 'Failed to open phone verification.');
                    }
                  }}
                  className="acph-btn acph-btn-secondary rounded-xl px-3.5 py-2.5 text-xs font-bold"
                >
                  Verify Phone OTP
                </button>
              )}
            </div>
          </form>
        ) : (
          <div className="space-y-2 max-h-72 overflow-y-auto">
            {auditLogs.length === 0 ? (
              <p className="text-xs text-[#786E5C] py-4 text-center">No activity logged yet.</p>
            ) : (
              auditLogs.map((log) => (
                <div key={log.id} className="rounded-xl border border-[#E5DCC8] bg-[#FAF6EC] px-3 py-2 text-xs flex items-start justify-between gap-2">
                  <div>
                    <span className="font-semibold text-[#181510]">{log.actor_name || log.actor_role}</span>{' '}
                    <span className="text-[#5C5343]">({log.actor_role})</span> ·{' '}
                    <span className="font-mono text-[11px] font-semibold text-[#6E5410]">{log.action}</span>
                    {log.details && <span className="text-[#786E5C]"> · {log.details}</span>}
                  </div>
                  <span className="shrink-0 text-[10px] text-[#786E5C]">{new Date(log.created_at).toLocaleString()}</span>
                </div>
              ))
            )}
          </div>
        )}

        {notice && <p role="status" className="rounded-xl bg-emerald-50 border border-emerald-200 px-3 py-2 text-xs text-emerald-900">{notice}</p>}
        {error && <p role="alert" className="rounded-xl bg-rose-50 border border-rose-200 px-3 py-2 text-xs text-rose-800">{error}</p>}
      </div>
    </div>
  );
};
