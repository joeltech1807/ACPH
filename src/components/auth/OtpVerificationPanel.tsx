import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Mail, RefreshCw, ShieldCheck } from 'lucide-react';
import { authApi, type VerificationState } from '../../api/client';

interface OtpVerificationPanelProps {
  verificationToken: string;
  initialState: VerificationState;
  initialNotice?: string;
  onActivated?: () => void;
  onBack?: () => void;
}

export const OtpVerificationPanel: React.FC<OtpVerificationPanelProps> = ({
  verificationToken,
  initialState,
  initialNotice = '',
  onActivated,
  onBack,
}) => {
  const [state, setState] = useState<VerificationState>(initialState);
  const [emailCode, setEmailCode] = useState('');
  const [emailCooldown, setEmailCooldown] = useState(0);
  const [busy, setBusy] = useState(false);
  const [emailNotice, setEmailNotice] = useState(initialNotice);
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  useEffect(() => {
    setState(initialState);
  }, [initialState]);

  useEffect(() => {
    if (emailCooldown <= 0) return;
    const t = window.setInterval(() => {
      setEmailCooldown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [emailCooldown]);

  const handleSend = async () => {
    setError('');
    setBusy(true);
    try {
      const res = await authApi.sendOtp(verificationToken, 'email', 'email');
      setEmailNotice(res.message);
      setEmailCooldown(res.cooldownSeconds || 60);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send verification code.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await authApi.verifyOtp(verificationToken, 'email', emailCode.trim());
      setState(res.verification);
      setEmailCode('');
      setEmailNotice('Email verified.');
      if (res.activated) {
        setSuccessMessage('Healer Account Activated Successfully.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setBusy(false);
    }
  };

  const isActivated = state.accountStatus === 'ACTIVE';

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="acph-heading text-base font-bold text-[#181510]">
            Google Email Verification
          </h3>
          <p className="text-xs text-[#786E5C] mt-0.5">
            Verify your registered Google email address with the 6-digit code sent via Resend to activate your account.
          </p>
        </div>
        <span className="rounded-full border border-[#BF9B30]/35 bg-[#FFF6D6] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#6E5410]">
          {state.role}
        </span>
      </div>

      {error && (
        <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
          {error}
        </p>
      )}

      {successMessage && (
        <div role="status" className="rounded-xl border border-emerald-300 bg-emerald-50 px-4 py-3 text-xs font-semibold text-emerald-900 space-y-2">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" />
            <span>{successMessage}</span>
          </div>
          {onActivated && (
            <button
              type="button"
              onClick={onActivated}
              className="acph-btn acph-btn-gold w-full rounded-xl px-4 py-2 text-xs font-bold"
            >
              Continue to Sign In
            </button>
          )}
        </div>
      )}

      <div className="rounded-2xl border border-[#D8C9A8] bg-[#FFFDF8] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Mail className="h-4 w-4 text-[#8E6E1B]" />
            <span className="text-xs font-bold uppercase tracking-wider text-[#181510]">EMAIL VERIFICATION</span>
          </div>
          {state.emailVerified ? (
            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-emerald-800">
              <CheckCircle2 className="h-3 w-3" /> Verified
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-800">
              <Clock className="h-3 w-3" /> Pending
            </span>
          )}
        </div>
        <p className="text-xs text-[#5E5544]">
          Registered Email: <strong className="font-mono text-[#181510]">{state.emailMasked || 'Not set'}</strong>
        </p>
        {emailNotice && (
          <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-[11px] font-medium text-sky-900">
            {emailNotice}
          </p>
        )}
        {!state.emailVerified && (
          <form onSubmit={handleVerify} className="space-y-2.5">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy || emailCooldown > 0}
                onClick={() => void handleSend()}
                className="acph-btn acph-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold disabled:opacity-50"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                {emailCooldown > 0 ? `Resend in ${emailCooldown}s` : emailNotice ? 'Resend Code' : 'Send Verification Code'}
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                required
                value={emailCode}
                onChange={(e) => setEmailCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Enter 6-digit OTP"
                aria-label="Email OTP Code"
                className="flex-1 rounded-xl border border-[#D3C5A6] bg-white px-3 py-2 font-mono text-sm tracking-widest text-[#181510]"
              />
              <button
                type="submit"
                disabled={busy || emailCode.length !== 6}
                className="acph-btn acph-btn-gold rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-50"
              >
                Verify Email
              </button>
            </div>
          </form>
        )}
      </div>

      {onBack && !isActivated && (
        <button
          type="button"
          onClick={onBack}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#6E5410] hover:underline"
        >
          <ShieldCheck className="h-3.5 w-3.5" />
          Back to Login
        </button>
      )}
    </div>
  );
};
