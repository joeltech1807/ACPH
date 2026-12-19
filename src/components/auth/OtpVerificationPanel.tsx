import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Mail, MessageCircle, Phone, RefreshCw, ShieldCheck } from 'lucide-react';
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
  const [phoneCode, setPhoneCode] = useState('');
  const [phoneChannel, setPhoneChannel] = useState<'sms' | 'whatsapp'>('sms');

  const [emailCooldown, setEmailCooldown] = useState(0);
  const [phoneCooldown, setPhoneCooldown] = useState(0);
  const [busyTarget, setBusyTarget] = useState<'email' | 'phone' | null>(null);
  const [emailNotice, setEmailNotice] = useState(initialNotice);
  const [phoneNotice, setPhoneNotice] = useState('');
  const [error, setError] = useState('');
  const [successMessage, setSuccessMessage] = useState('');

  useEffect(() => {
    setState(initialState);
  }, [initialState]);

  useEffect(() => {
    if (emailCooldown <= 0 && phoneCooldown <= 0) return;
    const t = window.setInterval(() => {
      setEmailCooldown((c) => (c > 0 ? c - 1 : 0));
      setPhoneCooldown((c) => (c > 0 ? c - 1 : 0));
    }, 1000);
    return () => window.clearInterval(t);
  }, [emailCooldown, phoneCooldown]);

  const handleSend = async (targetType: 'email' | 'phone', chosenChannel?: 'sms' | 'whatsapp') => {
    setError('');
    setBusyTarget(targetType);
    const ch = targetType === 'email' ? 'email' : (chosenChannel ?? phoneChannel);
    if (chosenChannel) setPhoneChannel(chosenChannel);
    try {
      const res = await authApi.sendOtp(verificationToken, targetType, ch);
      if (targetType === 'email') {
        setEmailNotice(res.message);
        setEmailCooldown(res.cooldownSeconds || 60);
      } else {
        setPhoneNotice(res.message);
        setPhoneCooldown(res.cooldownSeconds || 60);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send verification code.');
    } finally {
      setBusyTarget(null);
    }
  };

  const handleVerify = async (e: React.FormEvent, targetType: 'email' | 'phone') => {
    e.preventDefault();
    setError('');
    setBusyTarget(targetType);
    const code = (targetType === 'email' ? emailCode : phoneCode).trim();
    try {
      const res = await authApi.verifyOtp(verificationToken, targetType, code);
      setState(res.verification);
      if (targetType === 'email') {
        setEmailCode('');
        setEmailNotice('Email verified.');
      } else {
        setPhoneCode('');
        setPhoneNotice('Phone verified.');
      }
      if (res.activated) {
        setSuccessMessage(
          state.role === 'healer'
            ? 'Healer Account Activated Successfully.'
            : 'Your phone number has been successfully verified.',
        );
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Verification failed.');
    } finally {
      setBusyTarget(null);
    }
  };

  const isHealer = state.role === 'healer';
  const isActivated = state.accountStatus === 'ACTIVE';

  return (
    <div className="space-y-4">
      <div className="flex items-start justify-between gap-2">
        <div>
          <h3 className="acph-heading text-base font-bold text-[#181510]">
            {isHealer ? 'Healer Account Verification' : 'Patient Phone Verification'}
          </h3>
          <p className="text-xs text-[#786E5C] mt-0.5">
            {isHealer
              ? 'Both Email and Phone OTP verification are mandatory before your Healer account becomes active.'
              : 'Verify your registered phone number to activate your Patient Portal.'}
          </p>
        </div>
        <span className="rounded-full border border-[#BF9B30]/35 bg-[#FFF6D6] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#6E5410]">
          {state.role}
        </span>
      </div>

      {/* Activation Progress Strip */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-xs">
        {isHealer && (
          <div className="rounded-xl border border-[#E5DCC8] bg-[#FAF6EC] px-3 py-2 flex items-center justify-between">
            <span className="font-semibold text-[#5E5544]">Email:</span>
            <span className={`font-bold ${state.emailVerified ? 'text-emerald-700' : 'text-amber-700'}`}>
              {state.emailVerified ? 'Verified' : 'Pending'}
            </span>
          </div>
        )}
        <div className="rounded-xl border border-[#E5DCC8] bg-[#FAF6EC] px-3 py-2 flex items-center justify-between">
          <span className="font-semibold text-[#5E5544]">Phone:</span>
          <span className={`font-bold ${state.phoneVerified ? 'text-emerald-700' : 'text-amber-700'}`}>
            {state.phoneVerified ? 'Verified' : 'Pending'}
          </span>
        </div>
        <div className={`rounded-xl border border-[#E5DCC8] bg-[#FAF6EC] px-3 py-2 flex items-center justify-between ${!isHealer ? 'sm:col-span-2' : ''}`}>
          <span className="font-semibold text-[#5E5544]">Account:</span>
          <span className={`font-bold ${isActivated ? 'text-emerald-700' : 'text-amber-700'}`}>
            {isActivated ? 'Active' : 'Awaiting Verification'}
          </span>
        </div>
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

      {/* Healer Email Verification Card */}
      {isHealer && (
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
            <form onSubmit={(e) => handleVerify(e, 'email')} className="space-y-2.5">
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busyTarget === 'email' || emailCooldown > 0}
                  onClick={() => void handleSend('email')}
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
                  disabled={busyTarget === 'email' || emailCode.length !== 6}
                  className="acph-btn acph-btn-gold rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-50"
                >
                  Verify Email
                </button>
              </div>
            </form>
          )}
        </div>
      )}

      {/* Phone Verification Card (Healer & Patient) */}
      <div className="rounded-2xl border border-[#D8C9A8] bg-[#FFFDF8] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Phone className="h-4 w-4 text-[#8E6E1B]" />
            <span className="text-xs font-bold uppercase tracking-wider text-[#181510]">
              {isHealer ? 'PHONE VERIFICATION' : 'PHONE NUMBER VERIFICATION'}
            </span>
          </div>
          {state.phoneVerified ? (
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
          Registered Phone: <strong className="font-mono text-[#181510]">{state.phoneMasked || 'Not set'}</strong>
        </p>
        {phoneNotice && (
          <p className="rounded-lg border border-sky-200 bg-sky-50 px-3 py-1.5 text-[11px] font-medium text-sky-900">
            {phoneNotice}
          </p>
        )}
        {!state.phoneVerified && (
          <form onSubmit={(e) => handleVerify(e, 'phone')} className="space-y-2.5">
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busyTarget === 'phone' || phoneCooldown > 0}
                onClick={() => void handleSend('phone', 'sms')}
                className={`acph-btn inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                  phoneChannel === 'sms' ? 'border-[#BF9B30] bg-[#FFF5CE] text-[#6E5410]' : 'acph-btn-secondary'
                }`}
              >
                <Phone className="h-3.5 w-3.5" />
                {phoneCooldown > 0 && phoneChannel === 'sms' ? `SMS (${phoneCooldown}s)` : 'Send Code by SMS'}
              </button>
              <button
                type="button"
                disabled={busyTarget === 'phone' || phoneCooldown > 0}
                onClick={() => void handleSend('phone', 'whatsapp')}
                className={`acph-btn inline-flex items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold disabled:opacity-50 ${
                  phoneChannel === 'whatsapp' ? 'border-emerald-400 bg-emerald-50 text-emerald-900' : 'acph-btn-secondary'
                }`}
              >
                <MessageCircle className="h-3.5 w-3.5" />
                {phoneCooldown > 0 && phoneChannel === 'whatsapp' ? `WhatsApp (${phoneCooldown}s)` : 'Send Code by WhatsApp'}
              </button>
            </div>
            <div className="flex gap-2">
              <input
                type="text"
                inputMode="numeric"
                pattern="\d{6}"
                maxLength={6}
                required
                value={phoneCode}
                onChange={(e) => setPhoneCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Enter 6-digit OTP"
                aria-label="Phone OTP Code"
                className="flex-1 rounded-xl border border-[#D3C5A6] bg-white px-3 py-2 font-mono text-sm tracking-widest text-[#181510]"
              />
              <button
                type="submit"
                disabled={busyTarget === 'phone' || phoneCode.length !== 6}
                className="acph-btn acph-btn-gold rounded-xl px-4 py-2 text-xs font-bold disabled:opacity-50"
              >
                Verify Phone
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
