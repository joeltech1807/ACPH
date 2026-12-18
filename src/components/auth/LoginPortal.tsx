import React, { useState } from 'react';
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
    <div className="min-h-[100dvh] bg-slate-50 flex flex-col justify-center px-4 py-8">
      <div className="mx-auto w-full max-w-md space-y-6">
        <div className="text-center space-y-2">
          <div className="mx-auto flex h-12 w-14 flex-col items-center justify-center rounded-lg border border-slate-300 bg-slate-900 text-white shadow-xs">
            <span className="text-sm font-black leading-none">PH</span>
            <span className="text-[7px] font-semibold tracking-wider uppercase mt-0.5 text-slate-200">ACPH</span>
          </div>
          <h1 className="text-xl font-bold tracking-tight text-slate-900">ACPH Healing Data Management</h1>
          <p className="text-xs text-slate-600">Select your portal to sign in securely</p>
        </div>

        {/* 3 Separate Portal Tabs */}
        <div className="grid grid-cols-3 gap-2" role="tablist" aria-label="Login Portal">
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
                className={`flex flex-col items-center justify-center gap-1 rounded-xl border p-3 text-center transition-colors ${
                  active
                    ? 'border-blue-700 bg-blue-50 text-blue-900 shadow-xs'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                }`}
              >
                <Icon className={`h-5 w-5 ${active ? 'text-blue-700' : 'text-slate-500'}`} />
                <span className="text-xs font-bold leading-tight">{p.title.replace(' Login', '')}</span>
              </button>
            );
          })}
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-5 sm:p-6 shadow-sm space-y-4">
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
                  className="w-full inline-flex items-center justify-center gap-2 rounded-md bg-blue-700 px-4 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-50"
                >
                  <KeyRound className="h-4 w-4" />
                  {busy ? 'Signing in…' : `Sign in as ${role.charAt(0).toUpperCase() + role.slice(1)}`}
                </button>
              </form>

              {role === 'patient' && (
                <div className="border-t border-slate-200 pt-3 text-center">
                  <button
                    type="button"
                    onClick={() => { setActivateMode(true); setInviteStep('verify'); setError(''); }}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-blue-700 hover:underline"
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
