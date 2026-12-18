import React, { useState } from 'react';
import { AcphLogo } from '../AcphLogo';
import { AmbientLotusBackdrop } from '../Illustrations';
import { ArrowRight, KeyRound, ShieldCheck, Stethoscope, User, UserPlus } from 'lucide-react';
import { authApi, invitationsApi, type AuthUser, type UserRole } from '../../api/client';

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

  // Invitation activation state
  const [inviteStep, setInviteStep] = useState<'verify' | 'create'>('verify');
  const [inviteName, setInviteName] = useState('');
  const [inviteCode, setInviteCode] = useState(initialInviteCode);
  const [healerName, setHealerName] = useState('');
  const [newUsername, setNewUsername] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');

  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      const { user } = await authApi.login(username.trim(), password, role);
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed.');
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
      const { user } = await invitationsApi.activate({
        patientName: inviteName.trim(),
        code: inviteCode.trim(),
        username: newUsername.trim(),
        password: newPassword,
      });
      // Remove ?invite= from URL cleanly
      if (window.location.search.includes('invite=')) {
        window.history.replaceState({}, '', window.location.pathname);
      }
      onAuthenticated(user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not activate account.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="acph-canvas relative min-h-[100dvh] flex flex-col justify-center overflow-hidden px-4 py-10">
      <AmbientLotusBackdrop className="absolute inset-0 h-full w-full object-cover opacity-85" />
      <div className="relative z-10 mx-auto w-full max-w-[440px] space-y-6 acph-enter">
        <div className="text-center space-y-3">
          <div className="relative inline-flex">
            <div className="absolute -inset-2.5 rounded-2xl bg-teal-600/10 blur-lg" aria-hidden="true" />
            <AcphLogo size="lg" className="relative mx-auto ring-1 ring-amber-700/15 shadow-md border-white" />
          </div>
          <div className="space-y-1">
            <p className="text-[10px] font-bold uppercase tracking-[0.22em] text-teal-800/80">
              Confidential Clinical Workspace
            </p>
            <h1 className="acph-heading text-2xl font-bold text-[#0c1b2e]">ACPH Healing Data Management</h1>
            <p className="text-xs text-slate-600">Select your portal to sign in securely</p>
          </div>
        </div>

        {/* 3 Separate Portal Tabs */}
        <div className="grid grid-cols-3 gap-2.5 rounded-2xl border border-slate-200/80 bg-white/80 p-1.5 shadow-xs backdrop-blur-sm" role="tablist" aria-label="Login Portal">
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
                className={`acph-btn flex flex-col items-center justify-center gap-1.5 rounded-xl px-2 py-3 text-center ${
                  active
                    ? 'bg-[#0c1b2e] text-white shadow-sm'
                    : 'bg-transparent text-slate-600 hover:bg-slate-100/80 hover:text-slate-900'
                }`}
              >
                <Icon className={`h-[18px] w-[18px] ${active ? 'text-teal-300' : 'text-slate-500'}`} />
                <span className="text-xs font-bold leading-tight">{p.title.replace(' Login', '')}</span>
              </button>
            );
          })}
        </div>

        <div className="acph-card relative overflow-hidden rounded-2xl p-6 sm:p-7 space-y-5">
          <div className="absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-[#0c1b2e] via-teal-700 to-[#c7a96b]" aria-hidden="true" />
          {!activateMode ? (
            <>
              <div>
                <h2 className="text-base font-bold text-slate-900">
                  {PORTALS.find((p) => p.role === role)?.title}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {PORTALS.find((p) => p.role === role)?.subtitle}
                </p>
              </div>

              <form onSubmit={handleLogin} className="space-y-3.5">
                <div>
                  <label htmlFor="login-username" className="block text-xs font-semibold text-slate-700 mb-1">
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
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700 mb-1">
                    Password
                  </label>
                  <input
                    id="login-password"
                    type="password"
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter password"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                </div>

                {error && (
                  <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    {error}
                  </p>
                )}

                <button
                  type="submit"
                  disabled={busy}
                  className="acph-btn w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#0c1b2e] px-4 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-[#152942] disabled:opacity-50"
                >
                  <KeyRound className="h-4 w-4 text-teal-300" />
                  {busy ? 'Signing in…' : `Sign in as ${role.charAt(0).toUpperCase() + role.slice(1)}`}
                </button>
              </form>

              {role === 'patient' && (
                <div className="border-t border-slate-200 pt-3 text-center">
                  <button
                    type="button"
                    onClick={() => { setActivateMode(true); setInviteStep('verify'); setError(''); }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-teal-800 hover:text-teal-950 hover:underline"
                  >
                    <UserPlus className="h-3.5 w-3.5" />
                    Have an invitation code from your healer? Activate here
                  </button>
                </div>
              )}
            </>
          ) : inviteStep === 'verify' ? (
            <>
              <div>
                <h2 className="text-base font-bold text-slate-900">Activate Patient Access</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Enter your full name and the invitation code provided by your healer.
                </p>
              </div>
              <form onSubmit={handleVerifyInvite} className="space-y-3.5">
                <div>
                  <label htmlFor="invite-name" className="block text-xs font-semibold text-slate-700 mb-1">
                    Patient&apos;s Full Name
                  </label>
                  <input
                    id="invite-name"
                    type="text"
                    required
                    value={inviteName}
                    onChange={(e) => setInviteName(e.target.value)}
                    placeholder="Enter your full name"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="invite-code" className="block text-xs font-semibold text-slate-700 mb-1">
                    Invitation Code
                  </label>
                  <input
                    id="invite-code"
                    type="text"
                    required
                    value={inviteCode}
                    onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                    placeholder="e.g. ABCD-EFGH"
                    className="w-full rounded-md border border-slate-300 px-3 py-2 font-mono text-sm uppercase tracking-wider text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                </div>
                {error && (
                  <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    {error}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  {busy ? 'Verifying…' : 'Continue'}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </form>
              <button
                type="button"
                onClick={() => { setActivateMode(false); setError(''); }}
                className="w-full text-center text-xs font-medium text-slate-600 hover:underline"
              >
                Back to Patient Login
              </button>
            </>
          ) : (
            <>
              <div>
                <h2 className="text-base font-bold text-slate-900">Create Your Patient Login</h2>
                <p className="text-xs text-emerald-700 mt-0.5">
                  Invitation verified for <strong>{inviteName}</strong> (Healer: {healerName}).
                </p>
              </div>
              <form onSubmit={handleActivate} className="space-y-3.5">
                <div>
                  <label htmlFor="act-username" className="block text-xs font-semibold text-slate-700 mb-1">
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
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="act-password" className="block text-xs font-semibold text-slate-700 mb-1">
                    Choose Password (min 6 characters)
                  </label>
                  <input
                    id="act-password"
                    type="password"
                    required
                    minLength={6}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label htmlFor="act-confirm" className="block text-xs font-semibold text-slate-700 mb-1">
                    Confirm Password
                  </label>
                  <input
                    id="act-confirm"
                    type="password"
                    required
                    minLength={6}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full rounded-md border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none focus:ring-1 focus:ring-blue-600"
                  />
                </div>
                {error && (
                  <p role="alert" className="rounded-md border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-800">
                    {error}
                  </p>
                )}
                <button
                  type="submit"
                  disabled={busy}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-emerald-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-800 disabled:opacity-50"
                >
                  {busy ? 'Activating…' : 'Activate & Open My Portal'}
                </button>
              </form>
            </>
          )}
        </div>

        <p className="text-center text-[11px] text-slate-500">
          Role-based access control is strictly enforced on the server. Each healer and patient can access only their own authorized records.
        </p>
      </div>
    </div>
  );
};
