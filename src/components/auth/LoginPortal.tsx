import React, { useState } from 'react';
import { AcphLogo } from '../AcphLogo';
import { AmbientBlobs } from '../AmbientBlobs';
import { AmbientLotusBackdrop, LuxuryChakraMedallion } from '../Illustrations';
import { ArrowRight, CheckCircle2, Eye, EyeOff, KeyRound, Lock, Mic, Phone, ShieldCheck, Sparkles, Stethoscope, User, UserPlus } from 'lucide-react';
import { ApiError, authApi, invitationsApi, type AuthUser, type UserRole, type VerificationState } from '../../api/client';
import { GoogleSignInButton } from './GoogleSignInButton';
import { OtpVerificationPanel } from './OtpVerificationPanel';

interface LoginPortalProps {
  initialInviteCode?: string;
  onAuthenticated: (user: AuthUser) => void;
}

const PORTALS: Array<{ role: UserRole; title: string; subtitle: string; icon: React.ComponentType<{ className?: string }> }> = [
  { role: 'admin', title: 'Admin Login', subtitle: 'Manage healers & own patients', icon: ShieldCheck },
  { role: 'healer', title: 'Healer Login', subtitle: 'Access assigned patient records', icon: Stethoscope },
  { role: 'patient', title: 'Patient Login', subtitle: 'Complete details & feedback', icon: User },
];

export const LoginPortal: React.FC<LoginPortalProps> = ({ initialInviteCode = '', onAuthenticated }) => {
  const [role, setRole] = useState<UserRole>(initialInviteCode ? 'patient' : 'healer');
  const [activateMode, setActivateMode] = useState(Boolean(initialInviteCode));
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Invitation activation state
  const [inviteStep, setInviteStep] = useState<'verify' | 'create'>('verify');
  const [inviteName, setInviteName] = useState('');
  const [inviteCode, setInviteCode] = useState(initialInviteCode);
  const [healerName, setHealerName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [inviteCountryCode, setInviteCountryCode] = useState('+91');
  const [invitePhone, setInvitePhone] = useState('');

  // Pending OTP verification state
  const [pendingVerification, setPendingVerification] = useState<{
    token: string;
    state: VerificationState;
    notice?: string;
  } | null>(null);

  // Patient Option B: Registered Phone Number + OTP Login
  const [ptPhoneCountry, setPtPhoneCountry] = useState('+91');
  const [ptPhoneNumber, setPtPhoneNumber] = useState('');
  const [ptPhoneChallenge, setPtPhoneChallenge] = useState<{ token: string; phoneMasked: string; message: string } | null>(null);
  const [ptPhoneCode, setPtPhoneCode] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handlePatientPhoneStart = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await authApi.patientPhoneStart(ptPhoneNumber.trim(), ptPhoneCountry.trim() || '+91', 'whatsapp');
      setPtPhoneChallenge({
        token: res.challengeToken,
        phoneMasked: res.phoneMasked,
        message: res.message,
      });
      setPtPhoneCode('');
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VERIFICATION_REQUIRED' && err.data?.verificationToken && err.data?.verification) {
        setPendingVerification({
          token: err.data.verificationToken,
          state: err.data.verification,
          notice: err.message,
        });
      } else {
        setError(err instanceof Error ? err.message : 'Could not start phone login.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handlePatientPhoneVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ptPhoneChallenge) return;
    setError('');
    setBusy(true);
    try {
      const { user } = await authApi.patientPhoneVerify(ptPhoneChallenge.token, ptPhoneCode.trim());
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Invalid login code.');
    } finally {
      setBusy(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const { user } = await authApi.login(username.trim(), password, role);
      onAuthenticated(user);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VERIFICATION_REQUIRED' && err.data?.verificationToken && err.data?.verification) {
        setPendingVerification({
          token: err.data.verificationToken,
          state: err.data.verification,
          notice: err.message,
        });
      } else {
        setError(err instanceof Error ? err.message : 'Sign-in failed.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleGoogleLogin = async (credential: string) => {
    setError('');
    setBusy(true);
    try {
      const { user } = await authApi.googleLogin(credential, role);
      onAuthenticated(user);
    } catch (err) {
      if (err instanceof ApiError && err.code === 'VERIFICATION_REQUIRED' && err.data?.verificationToken && err.data?.verification) {
        setPendingVerification({
          token: err.data.verificationToken,
          state: err.data.verification,
          notice: err.message,
        });
      } else {
        setError(err instanceof Error ? err.message : 'Google Sign-In failed.');
      }
    } finally {
      setBusy(false);
    }
  };

  const handleActivateGoogle = async (credential: string) => {
    setError('');
    setBusy(true);
    try {
      const res = await invitationsApi.activateGoogle({
        patientName: inviteName.trim(),
        code: inviteCode.trim(),
        credential,
        ...(invitePhone.trim() ? { phone: invitePhone.trim(), countryCode: inviteCountryCode.trim() || '+91' } : {}),
      });
      if (window.location.search.includes('invite=')) {
        window.history.replaceState({}, '', window.location.pathname);
      }
      if (res.verificationRequired && res.verificationToken && res.verification) {
        setActivateMode(false);
        setPendingVerification({ token: res.verificationToken, state: res.verification });
      } else if (res.user) {
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not activate account with Google.');
    } finally {
      setBusy(false);
    }
  };

  const handleVerifyInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const res = await invitationsApi.verify(inviteName.trim(), inviteCode.trim());
      setHealerName(res.healerName);
      setInviteStep('create');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not verify invitation.');
    } finally {
      setBusy(false);
    }
  };

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    if (newPassword !== confirmPassword) {
      setError('Passwords do not match.');
      return;
    }
    setBusy(true);
    try {
      const res = await invitationsApi.activate({
        patientName: inviteName.trim(),
        code: inviteCode.trim(),
        username: newUsername.trim(),
        password: newPassword,
        ...(invitePhone.trim() ? { phone: invitePhone.trim(), countryCode: inviteCountryCode.trim() || '+91' } : {}),
      });
      if (window.location.search.includes('invite=')) {
        window.history.replaceState({}, '', window.location.pathname);
      }
      if (res.verificationRequired && res.verificationToken && res.verification) {
        setActivateMode(false);
        setPendingVerification({ token: res.verificationToken, state: res.verification });
      } else if (res.user) {
        onAuthenticated(res.user);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not activate account.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="acph-canvas relative min-h-[100dvh] flex flex-col justify-center overflow-hidden px-4 py-8 sm:py-12">
      <AmbientBlobs intensity="expressive" />
      <AmbientLotusBackdrop className="absolute inset-0 h-full w-full object-cover opacity-90" />

      <div className="relative z-10 mx-auto w-full max-w-[460px] lg:max-w-5xl acph-enter">
        <div className="overflow-hidden rounded-3xl border border-[#D8C9A8] bg-white/95 shadow-[0_28px_68px_-22px_rgba(24,21,16,0.22),0_4px_18px_rgba(191,155,48,0.12)] lg:grid lg:grid-cols-[1.04fr_1fr]">
          {/* Left Desktop Luxury Brand Showcase Panel */}
          <div className="acph-dark-hero relative hidden lg:flex flex-col justify-between overflow-hidden p-10">
            <AmbientBlobs intensity="expressive" dark />
            <AmbientLotusBackdrop dark className="absolute inset-0 h-full w-full object-cover opacity-80" />
            <div className="acph-shimmer-bar absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />

            <div className="relative z-10 flex items-center gap-3.5">
              <AcphLogo size="md" className="border-[#BF9B30]/50 shadow-md" />
              <div>
                <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-[#FFE28A]">
                  ACPH Clinical Suite
                </p>
                <p className="text-sm font-semibold text-white/90">
                  Certification &amp; Patient Care Platform
                </p>
              </div>
            </div>

            <div className="relative z-10 my-6 flex flex-col items-start space-y-5">
              <LuxuryChakraMedallion className="h-36 w-36 -ml-2" />
              <div className="space-y-2.5">
                <h1 className="acph-heading text-3xl font-extrabold leading-tight text-white">
                  Confidential Healing Documentation,{' '}
                  <span className="bg-gradient-to-r from-[#FFE28A] via-[#FFC004] to-[#F1B501] bg-clip-text text-transparent">
                    Crafted with Precision.
                  </span>
                </h1>
                <p className="text-sm leading-relaxed text-[#D8CEB8]">
                  Synchronise patient intake, chakra scanning, improvement tracking, and official six-page ACPH certification exports within a strictly role-isolated workspace.
                </p>
              </div>

              <div className="w-full space-y-2.5 pt-1">
                <div className="flex items-center gap-3 rounded-xl border border-[#BF9B30]/25 bg-white/[0.04] px-3.5 py-2.5 text-xs text-[#F5EFE0]">
                  <Lock className="h-4 w-4 shrink-0 text-[#FFC004]" />
                  <span>Strict server-enforced Admin, Healer &amp; Patient privacy boundaries</span>
                </div>
                <div className="flex items-center gap-3 rounded-xl border border-[#BF9B30]/25 bg-white/[0.04] px-3.5 py-2.5 text-xs text-[#F5EFE0]">
                  <Mic className="h-4 w-4 shrink-0 text-[#FFE28A]" />
                  <span>Guided voice scanning, feedback capture &amp; local browser AI polish</span>
                </div>
                <div className="flex items-center gap-3 rounded-xl border border-[#BF9B30]/25 bg-white/[0.04] px-3.5 py-2.5 text-xs text-[#F5EFE0]">
                  <Sparkles className="h-4 w-4 shrink-0 text-[#FFC004]" />
                  <span>Exact six-page ACPH guidebook PDF &amp; DOCX export fidelity</span>
                </div>
              </div>
            </div>

            <div className="relative z-10 flex items-center justify-between border-t border-white/10 pt-4 text-[11px] text-[#B8AD96]">
              <span>End-to-End Role Isolation</span>
              <span className="text-[#FFE28A] font-semibold">Official 6-Page Standard</span>
            </div>
          </div>

          {/* Right Authentication Column (Pearl Surface, Centred on Mobile) */}
          <div className="relative flex flex-col justify-center bg-gradient-to-b from-white via-[#FDFCF8] to-[#F9F4E8] p-6 sm:p-8 lg:p-10 space-y-6">
            <div className="acph-shimmer-bar absolute inset-x-0 top-0 h-[3px] lg:hidden" aria-hidden="true" />

            {/* Header (compact on desktop, prominent with logo on mobile) */}
            <div className="text-center lg:text-left space-y-2.5">
              <div className="relative inline-flex lg:hidden">
                <div
                  className="absolute -inset-2.5 rounded-2xl blur-lg"
                  style={{ background: 'radial-gradient(circle, rgba(255,226,138,0.55), transparent 70%)' }}
                  aria-hidden="true"
                />
                <AcphLogo size="lg" className="relative mx-auto ring-1 ring-[#BF9B30]/30" />
              </div>
              <div className="space-y-1">
                <p className="acph-eyebrow">
                  Confidential Clinical Workspace
                </p>
                <h2 className="acph-heading text-xl sm:text-2xl font-extrabold text-[#181510]">
                  ACPH Healing Data Management
                </h2>
                <p className="text-xs text-[#786E5C]">
                  Select your dedicated role portal below to sign in securely
                </p>
              </div>
            </div>

            {/* 3 Separate Portal Tabs */}
            <div
              className="grid grid-cols-3 gap-2 rounded-2xl border border-[#E5DCC8] bg-[#F7F2E4]/90 p-1.5 shadow-inner"
              role="tablist"
              aria-label="Login Portal"
            >
              {PORTALS.map((p) => {
                const Icon = p.icon;
                const active = !activateMode && role === p.role;
                return (
                  <button
                    key={p.role}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => { setRole(p.role); setActivateMode(false); setError(''); }}
                    className={`acph-btn flex flex-col items-center justify-center gap-1.5 rounded-xl px-2 py-2.5 text-center ${
                      active
                        ? 'acph-btn-dark shadow-md'
                        : 'bg-transparent text-[#5E5544] hover:bg-white/80 hover:text-[#181510]'
                    }`}
                  >
                    <Icon className={`h-[18px] w-[18px] ${active ? 'text-[#FFC004]' : 'text-[#8E6E1B]'}`} />
                    <span className="text-xs font-bold leading-tight">{p.title.replace(' Login', '')}</span>
                  </button>
                );
              })}
            </div>

            {/* Active Authentication Card */}
            <div className="acph-card-luxe relative overflow-hidden rounded-2xl p-5 sm:p-6 space-y-4">
              <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
              {pendingVerification ? (
                <OtpVerificationPanel
                  verificationToken={pendingVerification.token}
                  initialState={pendingVerification.state}
                  initialNotice={pendingVerification.notice}
                  onActivated={() => {
                    setPendingVerification(null);
                    setError('');
                  }}
                  onBack={() => {
                    setPendingVerification(null);
                    setError('');
                  }}
                />
              ) : !activateMode ? (
                <>
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <h3 className="acph-heading text-base font-bold text-[#181510]">
                        {PORTALS.find((p) => p.role === role)?.title}
                      </h3>
                      <p className="text-xs text-[#786E5C] mt-0.5">
                        {PORTALS.find((p) => p.role === role)?.subtitle}
                      </p>
                    </div>
                    <span className="rounded-full border border-[#BF9B30]/35 bg-[#FFF6D6] px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[#6E5410]">
                      {role}
                    </span>
                  </div>

                  <div className="space-y-2.5">
                    {role === 'patient' && (
                      <div className="text-[10px] font-bold uppercase tracking-wider text-[#6E5410]">
                        Option A — Continue with Google
                      </div>
                    )}
                    <GoogleSignInButton
                      portalLabel={PORTALS.find((p) => p.role === role)?.title ?? role}
                      disabled={busy}
                      onCredential={handleGoogleLogin}
                    />
                    <p className="text-[11px] text-center text-[#786E5C]">
                      {role === 'admin'
                        ? 'Admin Google Sign-In is restricted exclusively to the authorised ACPH Admin account.'
                        : role === 'healer'
                          ? 'Only Healer Google accounts pre-authorised by the Admin can sign in.'
                          : 'Only Patient Google accounts pre-authorised by your Healer or Admin can sign in.'}
                    </p>
                  </div>

                  {role === 'patient' && (
                    <div className="rounded-2xl border border-[#E5DCC8] bg-[#FCF9F0] p-3.5 space-y-2.5">
                      <div className="flex items-center gap-1.5 text-[10px] font-bold uppercase tracking-wider text-[#6E5410]">
                        <Phone className="h-3.5 w-3.5 text-[#8E6E1B]" />
                        <span>Option B — Continue with Registered Phone Number</span>
                      </div>
                      {!ptPhoneChallenge ? (
                        <form onSubmit={handlePatientPhoneStart} className="space-y-2">
                          <div className="grid grid-cols-[5rem_1fr] gap-2">
                            <input
                              type="text"
                              aria-label="Country Code"
                              value={ptPhoneCountry}
                              onChange={(e) => setPtPhoneCountry(e.target.value)}
                              placeholder="+91"
                              className="w-full rounded-xl border border-[#D3C5A6] bg-white px-2.5 py-2 text-xs text-[#181510]"
                            />
                            <input
                              type="tel"
                              required
                              aria-label="Registered Phone Number"
                              value={ptPhoneNumber}
                              onChange={(e) => setPtPhoneNumber(e.target.value)}
                              placeholder="Registered mobile number"
                              className="w-full rounded-xl border border-[#D3C5A6] bg-white px-3 py-2 text-xs text-[#181510]"
                            />
                          </div>
                          <button
                            type="submit"
                            disabled={busy}
                            className="acph-btn acph-btn-secondary w-full rounded-xl px-3 py-2 text-xs font-bold disabled:opacity-50"
                          >
                            {busy ? 'Requesting OTP…' : 'Continue with Phone Number'}
                          </button>
                        </form>
                      ) : (
                        <form onSubmit={handlePatientPhoneVerify} className="space-y-2">
                          <p className="rounded-lg border border-sky-200 bg-sky-50 px-2.5 py-1.5 text-[11px] text-sky-900">
                            {ptPhoneChallenge.message} ({ptPhoneChallenge.phoneMasked})
                          </p>
                          <div className="flex gap-2">
                            <input
                              type="text"
                              inputMode="numeric"
                              pattern="\d{6}"
                              maxLength={6}
                              required
                              aria-label="Patient Login OTP"
                              value={ptPhoneCode}
                              onChange={(e) => setPtPhoneCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                              placeholder="6-digit OTP"
                              className="flex-1 rounded-xl border border-[#D3C5A6] bg-white px-3 py-2 font-mono text-sm tracking-widest text-[#181510]"
                            />
                            <button
                              type="submit"
                              disabled={busy || ptPhoneCode.length !== 6}
                              className="acph-btn acph-btn-gold rounded-xl px-3.5 py-2 text-xs font-bold disabled:opacity-50"
                            >
                              Verify &amp; Sign In
                            </button>
                          </div>
                          <button
                            type="button"
                            onClick={() => { setPtPhoneChallenge(null); setPtPhoneCode(''); setError(''); }}
                            className="text-[11px] font-semibold text-[#6E5410] hover:underline"
                          >
                            Use a different phone number
                          </button>
                        </form>
                      )}
                    </div>
                  )}

                  <div className="relative flex items-center py-0.5">
                    <div className="flex-grow border-t border-[#E5DCC8]" />
                    <span className="mx-3 shrink-0 text-[10px] font-bold uppercase tracking-wider text-[#8E6E1B]">
                      Or sign in with ACPH username
                    </span>
                    <div className="flex-grow border-t border-[#E5DCC8]" />
                  </div>

                  <form onSubmit={handleLogin} className="space-y-3.5">
                    <div>
                      <label htmlFor="login-username" className="block text-xs font-semibold text-[#4A4335] mb-1">
                        Username
                      </label>
                      <input
                        id="login-username"
                        type="text"
                        autoComplete="username"
                        required
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="Enter username"
                        className="w-full rounded-xl border border-[#D3C5A6] bg-white px-3.5 py-2.5 text-sm text-[#181510]"
                      />
                    </div>
                    <div>
                      <label htmlFor="login-password" className="block text-xs font-semibold text-[#4A4335] mb-1">
                        Password
                      </label>
                      <div className="relative">
                        <input
                          id="login-password"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="current-password"
                          required
                          value={password}
                          onChange={(e) => setPassword(e.target.value)}
                          placeholder="Enter password"
                          className="w-full rounded-xl border border-[#D3C5A6] bg-white pl-3.5 pr-11 py-2.5 text-sm text-[#181510]"
                        />
                        <button
                          type="button"
                          onClick={() => setShowPassword((v) => !v)}
                          aria-label={showPassword ? 'Hide password' : 'Show password'}
                          title={showPassword ? 'Hide password' : 'Show password'}
                          className="absolute right-1.5 top-1/2 -translate-y-1/2 inline-flex items-center justify-center rounded-lg p-1.5 text-[#786E5C] hover:bg-[#FAF6EC] hover:text-[#181510]"
                        >
                          {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>

                    {error && (
                      <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
                        {error}
                      </p>
                    )}

                    <button
                      type="submit"
                      disabled={busy}
                      className="acph-btn acph-btn-gold w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-50"
                    >
                      <KeyRound className="h-4 w-4 text-[#181510]" />
                      {busy ? 'Signing in…' : `Sign in as ${role.charAt(0).toUpperCase() + role.slice(1)}`}
                    </button>
                  </form>

                  {role === 'patient' && (
                    <div className="border-t border-[#E5DCC8] pt-3 text-center">
                      <button
                        type="button"
                        onClick={() => { setActivateMode(true); setInviteStep('verify'); setError(''); }}
                        className="inline-flex items-center gap-1.5 text-xs font-bold text-[#6E5410] hover:text-[#181510] hover:underline"
                      >
                        <UserPlus className="h-3.5 w-3.5 text-[#BF9B30]" />
                        Have an invitation code from your healer? Activate here
                      </button>
                    </div>
                  )}
                </>
              ) : inviteStep === 'verify' ? (
                <>
                  <div>
                    <h3 className="acph-heading text-base font-bold text-[#181510]">Activate Patient Access</h3>
                    <p className="text-xs text-[#786E5C] mt-0.5">
                      Enter your full name and the invitation code provided by your healer.
                    </p>
                  </div>
                  <form onSubmit={handleVerifyInvite} className="space-y-3.5">
                    <div>
                      <label htmlFor="invite-name" className="block text-xs font-semibold text-[#4A4335] mb-1">
                        Patient&apos;s Full Name
                      </label>
                      <input
                        id="invite-name"
                        type="text"
                        required
                        value={inviteName}
                        onChange={(e) => setInviteName(e.target.value)}
                        placeholder="Enter your full name"
                        className="w-full rounded-xl border border-[#D3C5A6] bg-white px-3.5 py-2.5 text-sm text-[#181510]"
                      />
                    </div>
                    <div>
                      <label htmlFor="invite-code" className="block text-xs font-semibold text-[#4A4335] mb-1">
                        Invitation Code
                      </label>
                      <input
                        id="invite-code"
                        type="text"
                        required
                        value={inviteCode}
                        onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                        placeholder="e.g. ABCD-EFGH"
                        className="w-full rounded-xl border border-[#D3C5A6] bg-white px-3.5 py-2.5 font-mono text-sm uppercase tracking-wider text-[#181510]"
                      />
                    </div>
                    {error && (
                      <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
                        {error}
                      </p>
                    )}
                    <button
                      type="submit"
                      disabled={busy}
                      className="acph-btn acph-btn-gold w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-50"
                    >
                      {busy ? 'Verifying…' : 'Continue'}
                      <ArrowRight className="h-4 w-4" />
                    </button>
                  </form>
                  <button
                    type="button"
                    onClick={() => { setActivateMode(false); setError(''); }}
                    className="w-full text-center text-xs font-semibold text-[#6E5410] hover:underline"
                  >
                    Back to Patient Login
                  </button>
                </>
              ) : (
                <>
                  <div>
                    <h3 className="acph-heading text-base font-bold text-[#181510]">Create Your Patient Login</h3>
                    <p className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/80 px-2.5 py-1 text-xs text-emerald-800">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-emerald-600" />
                      <span>Invitation verified for <strong>{inviteName}</strong> (Healer: {healerName}).</span>
                    </p>
                  </div>

                  <div className="space-y-2 rounded-xl border border-[#E5DCC8] bg-[#FCF9F0] p-3">
                    <div className="grid grid-cols-[5.5rem_1fr] gap-2">
                      <div>
                        <label htmlFor="act-cc" className="block text-[11px] font-semibold text-[#4A4335] mb-1">Code</label>
                        <input
                          id="act-cc"
                          type="text"
                          value={inviteCountryCode}
                          onChange={(e) => setInviteCountryCode(e.target.value)}
                          placeholder="+91"
                          className="w-full rounded-xl border border-[#D3C5A6] bg-white px-2.5 py-2 text-xs text-[#181510]"
                        />
                      </div>
                      <div>
                        <label htmlFor="act-phone" className="block text-[11px] font-semibold text-[#4A4335] mb-1">Mobile Phone (for OTP verification)</label>
                        <input
                          id="act-phone"
                          type="tel"
                          value={invitePhone}
                          onChange={(e) => setInvitePhone(e.target.value)}
                          placeholder="e.g. 9876543210"
                          className="w-full rounded-xl border border-[#D3C5A6] bg-white px-3 py-2 text-xs text-[#181510]"
                        />
                      </div>
                    </div>
                    <p className="text-[11px] font-semibold text-[#5E5544] text-center pt-1">
                      Link &amp; activate instantly with your Google account
                    </p>
                    <GoogleSignInButton
                      portalLabel="Activate Patient Portal"
                      disabled={busy}
                      onCredential={handleActivateGoogle}
                    />
                  </div>

                  <div className="relative flex items-center py-0.5">
                    <div className="flex-grow border-t border-[#E5DCC8]" />
                    <span className="mx-3 shrink-0 text-[10px] font-bold uppercase tracking-wider text-[#8E6E1B]">
                      Or create a username &amp; password
                    </span>
                    <div className="flex-grow border-t border-[#E5DCC8]" />
                  </div>

                  <form onSubmit={handleActivate} className="space-y-3.5">
                    <div>
                      <label htmlFor="act-username" className="block text-xs font-semibold text-[#4A4335] mb-1">
                        Choose Username
                      </label>
                      <input
                        id="act-username"
                        type="text"
                        required
                        minLength={3}
                        value={newUsername}
                        onChange={(e) => setNewUsername(e.target.value)}
                        placeholder="e.g. joel.patient"
                        className="w-full rounded-xl border border-[#D3C5A6] bg-white px-3.5 py-2.5 text-sm text-[#181510]"
                      />
                    </div>
                    <div>
                      <label htmlFor="act-password" className="block text-xs font-semibold text-[#4A4335] mb-1">
                        Choose Password (min 6 characters)
                      </label>
                      <input
                        id="act-password"
                        type="password"
                        required
                        minLength={6}
                        value={newPassword}
                        onChange={(e) => setNewPassword(e.target.value)}
                        className="w-full rounded-xl border border-[#D3C5A6] bg-white px-3.5 py-2.5 text-sm text-[#181510]"
                      />
                    </div>
                    <div>
                      <label htmlFor="act-confirm" className="block text-xs font-semibold text-[#4A4335] mb-1">
                        Confirm Password
                      </label>
                      <input
                        id="act-confirm"
                        type="password"
                        required
                        minLength={6}
                        value={confirmPassword}
                        onChange={(e) => setConfirmPassword(e.target.value)}
                        className="w-full rounded-xl border border-[#D3C5A6] bg-white px-3.5 py-2.5 text-sm text-[#181510]"
                      />
                    </div>
                    {error && (
                      <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-medium text-rose-800">
                        {error}
                      </p>
                    )}
                    <button
                      type="submit"
                      disabled={busy}
                      className="acph-btn acph-btn-gold w-full inline-flex items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-bold disabled:opacity-50"
                    >
                      {busy ? 'Activating…' : 'Activate & Open My Portal'}
                    </button>
                  </form>
                </>
              )}
            </div>

            <p className="text-center text-[11px] leading-relaxed text-[#786E5C]">
              Role-based access control is strictly enforced on the server. Each healer and patient can access only their own authorized records.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
};
