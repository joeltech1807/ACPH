import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, CheckCircle2, Copy, Eye, EyeOff, FileText, KeyRound, LogOut, Menu, PenLine, ShieldCheck, Stethoscope, UserPlus, Users, X, XCircle } from 'lucide-react';
import { adminApi, authApi, type AuthUser, type HealerSummary, type PendingUpdateItem, type RecordEnvelope, type VerificationState } from '../../api/client';
import type { HealingRecord } from '../../types/healingRecord';
import { OtpVerificationPanel } from '../auth/OtpVerificationPanel';
import { Dashboard } from '../Dashboard';
import { AcphLogo } from '../AcphLogo';
import { AmbientBlobs } from '../AmbientBlobs';
import { FontSizeControl } from '../FontSizeControl';
import { WellnessBannerAccent } from '../Illustrations';

interface AdminDashboardProps {
  user: AuthUser;
  envelopes: RecordEnvelope[];
  pendingUpdates?: PendingUpdateItem[];
  onReviewPatientUpdates?: (recordId: string) => void;
  isLoading: boolean;
  onUserUpdated: (user: AuthUser) => void;
  onLogout: () => void;
  onNewRecord: () => void;
  onEditRecord: (record: HealingRecord) => void;
  onDuplicateRecord: (record: HealingRecord) => void;
  onPreviewRecord: (record: HealingRecord) => void;
  onExportPdf: (record: HealingRecord) => void;
  onExportDocx: (record: HealingRecord) => void;
  onShareWhatsApp: (record: HealingRecord) => void;
  onDeleteRecord: (id: string) => void;
  onOpenSignature: () => void;
}

export const AdminDashboard: React.FC<AdminDashboardProps> = ({
  user,
  envelopes,
  pendingUpdates = [],
  onReviewPatientUpdates,
  isLoading,
  onUserUpdated,
  onLogout,
  onNewRecord,
  onEditRecord,
  onDuplicateRecord,
  onPreviewRecord,
  onExportPdf,
  onExportDocx,
  onShareWhatsApp,
  onDeleteRecord,
  onOpenSignature,
}) => {
  const [tab, setTab] = useState<'healers' | 'patients' | 'profile'>('healers');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [healers, setHealers] = useState<HealerSummary[]>([]);
  const [healersLoading, setHealersLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [revealedIds, setRevealedIds] = useState<Record<string, boolean>>({});
  const [copiedKey, setCopiedKey] = useState('');

  const handleCopy = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      window.setTimeout(() => setCopiedKey((cur) => (cur === key ? '' : cur)), 1500);
    } catch {
      // Ignore clipboard failure
    }
  };

  // Create healer form
  const [newUser, setNewUser] = useState('');
  const [newPass, setNewPass] = useState('');
  const [newName, setNewName] = useState('');
  const [newGoogleEmail, setNewGoogleEmail] = useState('');
  const [newCountryCode, setNewCountryCode] = useState('+91');
  const [newPhone, setNewPhone] = useState('');
  const [creating, setCreating] = useState(false);

  // OTP Verification Modal for pending healers
  const [healerOtpModal, setHealerOtpModal] = useState<{
    token: string;
    state: VerificationState;
    notice?: string;
  } | null>(null);

  // Edit / Reset password modal inline
  const [editingHealer, setEditingHealer] = useState<HealerSummary | null>(null);
  const [editName, setEditName] = useState('');
  const [editGoogleEmail, setEditGoogleEmail] = useState('');
  const [editCountryCode, setEditCountryCode] = useState('+91');
  const [editPhone, setEditPhone] = useState('');
  const [editPassword, setEditPassword] = useState('');

  // Admin profile & security
  const [profileName, setProfileName] = useState(user.displayName);
  const [profileUsername, setProfileUsername] = useState(user.username);
  const [profilePhone, setProfilePhone] = useState(user.phone);
  const [profileReauthPw, setProfileReauthPw] = useState('');
  const [curPw, setCurPw] = useState('');
  const [nxtPw, setNxtPw] = useState('');

  const loadHealers = useCallback(async () => {
    setHealersLoading(true);
    try {
      const res = await adminApi.listHealers();
      setHealers(res.healers);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load healers.');
    } finally {
      setHealersLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadHealers();
  }, [loadHealers]);

  const adminStats = useMemo(() => {
    const activeHealers = healers.filter((h) => h.active).length;
    const totalHealerPatients = healers.reduce((acc, h) => acc + (h.patientCount || 0), 0);
    return {
      totalHealers: healers.length,
      activeHealers,
      totalHealerPatients,
      myAdminPatients: envelopes.length,
    };
  }, [healers, envelopes.length]);

  const handleCreateHealer = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setNotice(''); setCreating(true);
    try {
      const res = await adminApi.createHealer({
        username: newUser.trim(),
        password: newPass,
        displayName: newName.trim(),
        googleEmail: newGoogleEmail.trim(),
        email: newGoogleEmail.trim(),
        phone: newPhone.trim(),
        countryCode: newCountryCode.trim() || '+91',
      });
      setHealers((prev) => [res.healer, ...prev]);
      setNewUser(''); setNewPass(''); setNewName(''); setNewGoogleEmail(''); setNewPhone('');
      setNotice(`Healer "${res.healer.displayName}" registered (awaiting Email & Phone OTP verification). ${res.emailOtpMessage}`);
      setHealerOtpModal({
        token: res.verificationToken,
        state: res.verification,
        notice: res.emailOtpSent ? res.emailOtpMessage : undefined,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create healer.');
    } finally {
      setCreating(false);
    }
  };

  const handleOpenHealerOtp = async (h: HealerSummary) => {
    setError('');
    try {
      const res = await adminApi.getHealerVerificationToken(h.id);
      setHealerOtpModal({ token: res.verificationToken, state: res.verification });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to open verification panel.');
    }
  };

  const toggleHealerActive = async (h: HealerSummary) => {
    setError(''); setNotice('');
    try {
      const { healer } = await adminApi.updateHealer(h.id, { active: !h.active });
      setHealers((prev) => prev.map((x) => (x.id === h.id ? healer : x)));
      setNotice(`Healer "${healer.displayName}" ${healer.active ? 'activated' : 'deactivated'}.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update healer.');
    }
  };

  const handleReauthoriseHealerGoogle = async (h: HealerSummary) => {
    if (!window.confirm(`Require "${h.displayName}" to re-verify their Google account (${h.googleEmail}) on next sign-in?`)) return;
    setError(''); setNotice('');
    try {
      const { healer } = await adminApi.reauthoriseHealerGoogle(h.id);
      setHealers((prev) => prev.map((x) => (x.id === h.id ? healer : x)));
      setNotice(`Google link reset for "${healer.displayName}". They must sign in with ${healer.googleEmail} to re-link.`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to reset Google link.');
    }
  };

  const handleRevokeHealerGoogle = async (h: HealerSummary) => {
    if (!window.confirm(`Revoke access and sign out all active sessions for "${h.displayName}"?`)) return;
    setError(''); setNotice('');
    try {
      const { healer } = await adminApi.revokeHealerGoogle(h.id, false);
      setHealers((prev) => prev.map((x) => (x.id === h.id ? healer : x)));
      setNotice(`Access revoked for "${healer.displayName}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke healer access.');
    }
  };

  const handleSaveHealerEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingHealer) return;
    const prevGoogle = (editingHealer.googleEmail ?? '').trim().toLowerCase();
    const nextGoogle = editGoogleEmail.trim().toLowerCase();
    if (prevGoogle && prevGoogle !== nextGoogle) {
      const ok = window.confirm(
        `Change authorised Google email from "${prevGoogle}" to "${nextGoogle || '(none)'}"? The old Google account will be unlinked immediately.`,
      );
      if (!ok) return;
    }
    setError(''); setNotice('');
    try {
      const { healer } = await adminApi.updateHealer(editingHealer.id, {
        displayName: editName.trim(),
        googleEmail: editGoogleEmail.trim(),
        email: editGoogleEmail.trim() || editingHealer.email,
        phone: editPhone.trim(),
        countryCode: editCountryCode.trim() || '+91',
        ...(editPassword ? { password: editPassword } : {}),
      });
      setHealers((prev) => prev.map((x) => (x.id === healer.id ? healer : x)));
      setEditingHealer(null);
      setEditPassword('');
      setNotice(`Updated healer "${healer.displayName}".`);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update healer.');
    }
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setNotice('');
    try {
      const { user: updated } = await authApi.updateAdminAccount({
        displayName: profileName.trim(),
        username: profileUsername.trim(),
        phone: profilePhone.trim(),
        currentPassword: profileReauthPw,
      });
      onUserUpdated(updated);
      setProfileReauthPw('');
      setNotice('Admin ACPH account updated. Your authorised Google email remains unchanged.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to update Admin account.');
    }
  };

  const handleLogoutAllSessions = async () => {
    if (!window.confirm('Sign out of all active Admin sessions across all devices?')) return;
    setError(''); setNotice('');
    try {
      await authApi.logoutAll();
      onLogout();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to sign out of all sessions.');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(''); setNotice('');
    try {
      const { user: updated } = await authApi.changePassword(curPw, nxtPw);
      onUserUpdated(updated);
      setCurPw(''); setNxtPw('');
      setNotice('Password changed successfully.');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to change password.');
    }
  };

  return (
    <div className="acph-canvas relative min-h-[100dvh] overflow-x-clip pb-16">
      <AmbientBlobs intensity="moderate" />
      <header className="acph-header-glass sticky top-0 z-30 shadow-xs safe-top">
        <div className="acph-gold-rule h-[2px] w-full" aria-hidden="true" />
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-2.5 px-3 sm:px-6 py-2.5 sm:py-3">
          <div className="flex min-w-0 items-center gap-2.5 sm:gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              aria-label="Open Admin navigation menu"
              className="md:hidden acph-btn acph-btn-secondary inline-flex shrink-0 items-center justify-center rounded-xl p-2"
            >
              <Menu className="h-5 w-5 text-[#8E6E1B]" />
            </button>
            <AcphLogo size="sm" className="shrink-0" />
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 sm:gap-2">
                <span className="acph-heading truncate text-sm font-bold text-[#181510]">ACPH Admin Portal</span>
                <span className="shrink-0 rounded-full border border-[#BF9B30]/60 bg-gradient-to-r from-[#FFE28A] via-[#FFC004] to-[#F1B501] px-2 py-0.5 text-[10px] font-extrabold uppercase tracking-wider text-[#181510]">
                  Admin
                </span>
              </div>
              <p className="truncate text-xs text-[#786E5C]">{user.displayName} (@{user.username})</p>
            </div>
          </div>

          {/* Desktop navigation */}
          <div className="hidden md:flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setTab('healers')}
              className={`acph-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold ${
                tab === 'healers'
                  ? 'acph-btn-gold font-bold'
                  : 'acph-btn-secondary'
              }`}
            >
              <Stethoscope className="h-3.5 w-3.5" /> Healers ({healers.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('patients')}
              className={`acph-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold ${
                tab === 'patients'
                  ? 'acph-btn-gold font-bold'
                  : 'acph-btn-secondary'
              }`}
            >
              <Users className="h-3.5 w-3.5" /> My Patients ({envelopes.length})
            </button>
            <button
              type="button"
              onClick={() => setTab('profile')}
              className={`acph-btn inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold ${
                tab === 'profile'
                  ? 'acph-btn-gold font-bold'
                  : 'acph-btn-secondary'
              }`}
            >
              <KeyRound className="h-3.5 w-3.5" /> Profile
            </button>
            <button
              type="button"
              onClick={onOpenSignature}
              className="acph-btn acph-btn-secondary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold"
            >
              <PenLine className="h-3.5 w-3.5 text-[#8E6E1B]" />
              {user.signatureImage ? 'My Signature ✓' : 'Upload Signature'}
            </button>
            <FontSizeControl compact />
            <button
              type="button"
              onClick={onLogout}
              className="acph-btn inline-flex items-center gap-1.5 rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100"
            >
              <LogOut className="h-3.5 w-3.5" /> Sign Out
            </button>
          </div>

          {/* Mobile quick sign-out pill */}
          <div className="flex md:hidden shrink-0 items-center gap-1">
            <button
              type="button"
              onClick={onLogout}
              aria-label="Sign Out"
              className="inline-flex items-center justify-center rounded-xl border border-rose-200 bg-rose-50 p-2 text-rose-800 hover:bg-rose-100"
            >
              <LogOut className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      {/* Mobile slide-in navigation drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 md:hidden flex" role="dialog" aria-modal="true" aria-label="Admin Navigation">
          <div className="fixed inset-0 bg-[#12100C]/60 backdrop-blur-[2px]" onClick={() => setMobileMenuOpen(false)} />
          <div className="acph-drawer-enter acph-dark-hero relative z-10 flex h-full w-[min(20rem,86vw)] flex-col border-r border-[#BF9B30]/35 text-white shadow-2xl safe-top safe-bottom">
            <div className="acph-shimmer-bar h-[3px] w-full shrink-0" aria-hidden="true" />
            <div className="flex items-center justify-between gap-2 border-b border-[#3A3224] px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-2.5">
                <AcphLogo size="sm" className="border-[#BF9B30]/50" />
                <div className="min-w-0">
                  <div className="truncate text-sm font-bold text-white">{user.displayName}</div>
                  <div className="truncate text-xs text-[#FFE28A]">Admin · @{user.username}</div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                aria-label="Close navigation menu"
                className="rounded-lg p-2 text-[#D8CEB8] hover:bg-[#2A2319]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <nav className="flex-1 overflow-y-auto p-3 space-y-1.5" aria-label="Admin sections">
              <button type="button" onClick={() => { setTab('healers'); setMobileMenuOpen(false); }} className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-sm font-semibold ${tab === 'healers' ? 'acph-btn-gold font-bold' : 'text-[#E8DFC8] hover:bg-[#262017]'}`}>
                <Stethoscope className="h-4 w-4 shrink-0" /> Healers ({healers.length})
              </button>
              <button type="button" onClick={() => { setTab('patients'); setMobileMenuOpen(false); }} className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-sm font-semibold ${tab === 'patients' ? 'acph-btn-gold font-bold' : 'text-[#E8DFC8] hover:bg-[#262017]'}`}>
                <Users className="h-4 w-4 shrink-0" /> My Patients ({envelopes.length})
              </button>
              <button type="button" onClick={() => { setTab('profile'); setMobileMenuOpen(false); }} className={`flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-sm font-semibold ${tab === 'profile' ? 'acph-btn-gold font-bold' : 'text-[#E8DFC8] hover:bg-[#262017]'}`}>
                <KeyRound className="h-4 w-4 shrink-0" /> Profile &amp; Security
              </button>
              <button type="button" onClick={() => { setMobileMenuOpen(false); onOpenSignature(); }} className="flex w-full items-center gap-3 rounded-xl px-3.5 py-3 text-sm font-semibold text-[#E8DFC8] hover:bg-[#262017]">
                <PenLine className="h-4 w-4 shrink-0 text-[#FFC004]" /> {user.signatureImage ? 'My Signature ✓' : 'Upload Signature'}
              </button>
            </nav>
            <div className="border-t border-[#3A3224] p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#D8CEB8]">Display Text Size</span>
                <FontSizeControl compact dark />
              </div>
              <button type="button" onClick={() => { setMobileMenuOpen(false); onLogout(); }} className="flex w-full items-center justify-center gap-2 rounded-xl border border-rose-500/40 bg-rose-500/15 px-4 py-2.5 text-sm font-semibold text-rose-200 hover:bg-rose-500/25">
                <LogOut className="h-4 w-4" /> Sign Out
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'patients' ? (
        <Dashboard
          records={envelopes.map((e) => e.record)}
          isLoading={isLoading}
          healerSignatureImage={user.signatureImage}
          pendingUpdates={pendingUpdates}
          onReviewPatientUpdates={onReviewPatientUpdates}
          onNewRecord={onNewRecord}
          onEditRecord={onEditRecord}
          onDuplicateRecord={onDuplicateRecord}
          onPreviewRecord={onPreviewRecord}
          onExportPdf={onExportPdf}
          onExportDocx={onExportDocx}
          onShareWhatsApp={onShareWhatsApp}
          onDeleteRecord={onDeleteRecord}
        />
      ) : (
        <main className="relative z-10 mx-auto max-w-7xl px-4 sm:px-6 py-6 space-y-6 acph-enter">
          {/* Enterprise Hero & KPI Summary Strip */}
          <div className="acph-card-luxe relative overflow-hidden rounded-2xl p-5 sm:p-6">
            <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
            <WellnessBannerAccent className="pointer-events-none absolute right-0 top-0 h-36 w-52 opacity-85" />
            <div className="relative z-10 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
              <div className="space-y-1 max-w-2xl">
                <p className="acph-eyebrow">Enterprise Administration</p>
                <h1 className="acph-heading text-lg sm:text-xl font-extrabold text-[#181510]">
                  Practitioner Governance &amp; Clinical Directory
                </h1>
                <p className="text-xs leading-relaxed text-[#5C5343]">
                  <strong className="text-[#181510]">Patient Privacy Boundary:</strong> As Admin, you manage healer accounts and your own Admin-owned patients. Patient records and patient credentials belonging to individual healers are strictly isolated on the backend and cannot be viewed or edited here.
                </p>
              </div>
              <div className="inline-flex items-center gap-2 self-start rounded-xl border border-[#BF9B30]/40 bg-[#FFF6D6]/80 px-3.5 py-2 text-xs font-semibold text-[#6E5410]">
                <ShieldCheck className="h-4 w-4 shrink-0 text-[#8E6E1B]" />
                <span>Zero Cross-Practitioner Exposure</span>
              </div>
            </div>

            <div className="relative z-10 mt-5 grid grid-cols-2 lg:grid-cols-4 gap-3">
              <div className="rounded-xl border border-[#E5DCC8] bg-white/95 p-3.5 shadow-xs">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#786E5C]">
                  <span>Healer Accounts</span>
                  <Stethoscope className="h-3.5 w-3.5 text-[#BF9B30]" />
                </div>
                <div className="mt-1.5 text-2xl font-extrabold tabular-nums text-[#181510]">{adminStats.totalHealers}</div>
                <div className="mt-0.5 text-[11px] text-[#786E5C]">Registered practitioners</div>
              </div>
              <div className="rounded-xl border border-[#E5DCC8] bg-white/95 p-3.5 shadow-xs">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#786E5C]">
                  <span>Active Licences</span>
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-600" />
                </div>
                <div className="mt-1.5 text-2xl font-extrabold tabular-nums text-emerald-700">{adminStats.activeHealers}</div>
                <div className="mt-0.5 text-[11px] text-[#786E5C]">Currently enabled logins</div>
              </div>
              <div className="rounded-xl border border-[#E5DCC8] bg-white/95 p-3.5 shadow-xs">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#786E5C]">
                  <span>Isolated Records</span>
                  <ShieldCheck className="h-3.5 w-3.5 text-[#8E6E1B]" />
                </div>
                <div className="mt-1.5 text-2xl font-extrabold tabular-nums text-[#6E5410]">{adminStats.totalHealerPatients}</div>
                <div className="mt-0.5 text-[11px] text-[#786E5C]">Private healer patient files</div>
              </div>
              <div className="rounded-xl border border-[#E5DCC8] bg-white/95 p-3.5 shadow-xs">
                <div className="flex items-center justify-between text-[11px] font-bold uppercase tracking-wider text-[#786E5C]">
                  <span>Admin Patients</span>
                  <FileText className="h-3.5 w-3.5 text-[#BF9B30]" />
                </div>
                <div className="mt-1.5 text-2xl font-extrabold tabular-nums text-[#181510]">{adminStats.myAdminPatients}</div>
                <div className="mt-0.5 text-[11px] text-[#786E5C]">Owned directly by you</div>
              </div>
            </div>
          </div>

          {notice && <p role="status" className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-xs font-semibold text-emerald-900">{notice}</p>}
          {error && <p role="alert" className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-2.5 text-xs font-semibold text-rose-800">{error}</p>}

          {tab === 'healers' && (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
              <div className="lg:col-span-4 acph-card-luxe relative overflow-hidden rounded-2xl p-5 space-y-4 self-start">
                <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
                <h2 className="acph-heading flex items-center gap-2 text-sm font-bold text-[#181510]">
                  <span className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-[#FFF5CE] text-[#6E5410] border border-[#BF9B30]/35">
                    <UserPlus className="h-4 w-4" />
                  </span>
                  Create Healer Account
                </h2>
                <form onSubmit={handleCreateHealer} className="space-y-3">
                  <div>
                    <label htmlFor="h-name" className="block text-xs font-semibold text-[#4A4335] mb-1">Healer&apos;s Full Name</label>
                    <input id="h-name" required value={newName} onChange={(e) => setNewName(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="h-google-email" className="block text-xs font-semibold text-[#4A4335] mb-1">Registered &amp; Authorised Google Email</label>
                    <input id="h-google-email" type="email" required placeholder="healer@gmail.com" value={newGoogleEmail} onChange={(e) => setNewGoogleEmail(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="h-user" className="block text-xs font-semibold text-[#4A4335] mb-1">ACPH Username</label>
                    <input id="h-user" required minLength={3} value={newUser} onChange={(e) => setNewUser(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label htmlFor="h-pass" className="block text-xs font-semibold text-[#4A4335] mb-1">Temporary Password (min 6)</label>
                    <input id="h-pass" type="password" required minLength={6} value={newPass} onChange={(e) => setNewPass(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm" />
                  </div>
                  <div className="grid grid-cols-[5.5rem_1fr] gap-2">
                    <div>
                      <label htmlFor="h-cc" className="block text-xs font-semibold text-[#4A4335] mb-1">Code</label>
                      <input id="h-cc" required value={newCountryCode} onChange={(e) => setNewCountryCode(e.target.value)} placeholder="+91" className="w-full rounded-xl border border-[#D3C5A6] px-2.5 py-2 text-sm" />
                    </div>
                    <div>
                      <label htmlFor="h-phone" className="block text-xs font-semibold text-[#4A4335] mb-1">Registered Phone Number</label>
                      <input id="h-phone" type="tel" required placeholder="9876543210" value={newPhone} onChange={(e) => setNewPhone(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm" />
                    </div>
                  </div>
                  <button type="submit" disabled={creating} className="acph-btn acph-btn-gold w-full rounded-xl px-4 py-2.5 text-xs font-bold disabled:opacity-50">
                    {creating ? 'Creating…' : 'Create Healer'}
                  </button>
                </form>
              </div>

              <div className="lg:col-span-8 acph-card relative overflow-hidden rounded-2xl">
                <div className="acph-gold-rule h-[3px] w-full" aria-hidden="true" />
                <div className="border-b border-[#E5DCC8] bg-gradient-to-r from-[#FAF6EB] to-[#FFFDF8] px-5 py-3.5 flex items-center justify-between">
                  <h2 className="acph-heading text-sm font-bold text-[#181510]">Registered Healers</h2>
                  <span className="rounded-full border border-emerald-200 bg-emerald-50 px-2.5 py-0.5 text-[11px] font-semibold text-emerald-800 tabular-nums">
                    {healers.filter((h) => h.active).length} active
                  </span>
                </div>
                {healersLoading ? (
                  <p className="p-8 text-center text-xs text-[#786E5C]">Loading healers…</p>
                ) : healers.length === 0 ? (
                  <p className="p-8 text-center text-xs text-[#786E5C]">No healers registered yet.</p>
                ) : (
                  <div className="divide-y divide-[#ECE3D0]">
                    {healers.map((h) => (
                      <div key={h.id} className="p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 transition-colors hover:bg-[#FFFDF7]">
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-bold text-sm text-[#181510]">{h.displayName}</span>
                            <span className="text-xs font-medium text-[#786E5C]">@{h.username}</span>
                            {h.active ? (
                              h.accountStatus === 'ACTIVE' ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-semibold text-emerald-800"><CheckCircle2 className="h-3 w-3" />Active</span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-800">Pending Verification</span>
                              )
                            ) : (
                              <span className="inline-flex items-center gap-1 rounded-full bg-rose-50 border border-rose-200 px-2 py-0.5 text-[10px] font-semibold text-rose-800"><XCircle className="h-3 w-3" />Inactive</span>
                            )}
                            <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${h.emailVerified ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
                              Email: {h.emailVerified ? 'Verified' : 'Pending'}
                            </span>
                            <span className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-semibold ${h.phoneVerified ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-amber-50 border-amber-200 text-amber-800'}`}>
                              Phone: {h.phoneVerified ? 'Verified' : 'Pending'}
                            </span>
                            {h.googleEmail ? (
                              h.googleLinked ? (
                                <span className="inline-flex items-center gap-1 rounded-full bg-sky-50 border border-sky-200 px-2 py-0.5 text-[10px] font-semibold text-sky-800">Google: Linked</span>
                              ) : (
                                <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-semibold text-amber-800">Google: Pending Activation</span>
                              )
                            ) : null}
                          </div>
                          <p className="text-xs text-[#786E5C] mt-0.5">
                            Google: <strong className="text-[#4A4335]">{h.googleEmail || 'Not assigned'}</strong> · {h.phone || 'No phone'} · <strong className="text-[#4A4335]">{h.patientCount}</strong> private patient record(s)
                            {h.lastLoginAt ? ` · Last login: ${new Date(h.lastLoginAt).toLocaleString()}` : ''}
                          </p>
                          <div className="mt-2.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-xl border border-[#E5DCC8] bg-[#FAF6EC] px-3 py-1.5 text-[11px] text-[#4A4335]">
                            <span className="inline-flex items-center gap-1">
                              <span className="font-semibold text-[#786E5C]">Username:</span>
                              <code className="rounded-md bg-white border border-[#D8CAAE] px-1.5 py-0.5 font-mono text-[#181510]">{h.username}</code>
                              <button
                                type="button"
                                onClick={() => void handleCopy(`u:${h.id}`, h.username)}
                                title="Copy username"
                                aria-label={`Copy username for ${h.displayName}`}
                                className="rounded p-0.5 text-[#786E5C] hover:bg-[#EFE6D2] hover:text-[#181510]"
                              >
                                {copiedKey === `u:${h.id}` ? <Check className="h-3 w-3 text-emerald-700" /> : <Copy className="h-3 w-3" />}
                              </button>
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <span className="font-semibold text-[#786E5C]">Password:</span>
                              {h.password ? (
                                <>
                                  <code className="rounded-md bg-white border border-[#D8CAAE] px-1.5 py-0.5 font-mono text-[#181510]">
                                    {revealedIds[h.id] ? h.password : '••••••••'}
                                  </code>
                                  <button
                                    type="button"
                                    onClick={() => setRevealedIds((prev) => ({ ...prev, [h.id]: !prev[h.id] }))}
                                    title={revealedIds[h.id] ? 'Hide password' : 'Show password'}
                                    aria-label={revealedIds[h.id] ? `Hide password for ${h.displayName}` : `Show password for ${h.displayName}`}
                                    className="rounded p-0.5 text-[#786E5C] hover:bg-[#EFE6D2] hover:text-[#181510]"
                                  >
                                    {revealedIds[h.id] ? <EyeOff className="h-3 w-3" /> : <Eye className="h-3 w-3" />}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => void handleCopy(`p:${h.id}`, h.password!)}
                                    title="Copy password"
                                    aria-label={`Copy password for ${h.displayName}`}
                                    className="rounded p-0.5 text-[#786E5C] hover:bg-[#EFE6D2] hover:text-[#181510]"
                                  >
                                    {copiedKey === `p:${h.id}` ? <Check className="h-3 w-3 text-emerald-700" /> : <Copy className="h-3 w-3" />}
                                  </button>
                                </>
                              ) : (
                                <span className="italic text-[#9A8F7A]">Not saved — use Edit / Reset PW</span>
                              )}
                            </span>
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-1.5 shrink-0">
                          {(!h.emailVerified || !h.phoneVerified) && h.active && (
                            <button
                              type="button"
                              onClick={() => void handleOpenHealerOtp(h)}
                              className="acph-btn acph-btn-gold rounded-xl px-3 py-1.5 text-xs font-bold"
                            >
                              Verify OTP
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => {
                              setEditingHealer(h);
                              setEditName(h.displayName);
                              setEditGoogleEmail(h.googleEmail || h.email || '');
                              setEditCountryCode(h.countryCode || '+91');
                              setEditPhone(h.phoneE164 || h.phone);
                              setEditPassword('');
                            }}
                            className="acph-btn acph-btn-secondary rounded-xl px-3 py-1.5 text-xs font-semibold"
                          >
                            Edit / Reset PW
                          </button>
                          {h.googleEmail && (
                            <button
                              type="button"
                              onClick={() => void handleReauthoriseHealerGoogle(h)}
                              className="acph-btn rounded-xl border border-sky-200 bg-sky-50 px-3 py-1.5 text-xs font-semibold text-sky-900 hover:bg-sky-100"
                            >
                              Reauthorise Google
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => void toggleHealerActive(h)}
                            className={`acph-btn rounded-xl border px-3 py-1.5 text-xs font-semibold ${
                              h.active
                                ? 'border-[#F1B501]/50 bg-[#FFF5CE] text-[#6E5410] hover:bg-[#FFE28A]/65'
                                : 'border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                            }`}
                          >
                            {h.active ? 'Deactivate' : 'Activate'}
                          </button>
                          {h.active && (
                            <button
                              type="button"
                              onClick={() => void handleRevokeHealerGoogle(h)}
                              className="acph-btn rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100"
                            >
                              Revoke Access
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {tab === 'profile' && (
            <div className="space-y-6 max-w-4xl">
              <div className="acph-card-luxe relative overflow-hidden rounded-2xl p-5 space-y-3">
                <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="acph-heading text-sm font-bold text-[#181510]">Linked Google Account &amp; Security</h2>
                    <p className="text-xs text-[#786E5C] mt-0.5">
                      Admin Google Sign-In is locked to the authorised backend allowlist. Changing your ACPH username or local password does not change your Google email.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleLogoutAllSessions()}
                    className="acph-btn rounded-xl border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-semibold text-rose-800 hover:bg-rose-100"
                  >
                    Sign Out of All Sessions
                  </button>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div className="rounded-xl border border-[#E5DCC8] bg-[#FAF6EC] px-3 py-2.5">
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-[#786E5C]">Authorised Google Account</span>
                    <span className="mt-0.5 block font-mono font-semibold text-[#181510]">{user.googleEmail || '24l142@psgitech.ac.in'}</span>
                  </div>
                  <div className="rounded-xl border border-[#E5DCC8] bg-[#FAF6EC] px-3 py-2.5">
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-[#786E5C]">Google Link Status</span>
                    <span className="mt-0.5 block font-semibold text-[#181510]">
                      {user.googleLinked ? 'Linked & Verified' : 'Pending First Google Sign-In'}
                    </span>
                  </div>
                  <div className="rounded-xl border border-[#E5DCC8] bg-[#FAF6EC] px-3 py-2.5">
                    <span className="block text-[10px] font-bold uppercase tracking-wider text-[#786E5C]">Last Login / Status</span>
                    <span className="mt-0.5 block font-semibold text-[#181510]">
                      {user.lastLoginAt ? new Date(user.lastLoginAt).toLocaleString() : 'Active Session'} · {user.active ? 'Active' : 'Inactive'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <form onSubmit={handleSaveProfile} className="acph-card-luxe relative overflow-hidden rounded-2xl p-5 space-y-3.5">
                  <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
                  <h2 className="acph-heading text-sm font-bold text-[#181510]">Admin ACPH Account Settings</h2>
                  <div>
                    <label className="block text-xs font-semibold text-[#4A4335] mb-1">ACPH Display Name</label>
                    <input required value={profileName} onChange={(e) => setProfileName(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#4A4335] mb-1">ACPH Local Username</label>
                    <input required minLength={3} value={profileUsername} onChange={(e) => setProfileUsername(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#4A4335] mb-1">Phone</label>
                    <input value={profilePhone} onChange={(e) => setProfilePhone(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#4A4335] mb-1">Current Local Password (reauthentication required)</label>
                    <input type="password" required value={profileReauthPw} onChange={(e) => setProfileReauthPw(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm" />
                  </div>
                  <button type="submit" className="acph-btn acph-btn-gold rounded-xl px-4 py-2 text-xs font-bold">Save Account Settings</button>
                </form>

                <form onSubmit={handleChangePassword} className="acph-card relative overflow-hidden rounded-2xl p-5 space-y-3.5">
                  <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
                  <h2 className="acph-heading text-sm font-bold text-[#181510]">Change ACPH Local Password</h2>
                  <p className="text-[11px] text-[#786E5C]">
                    Updates only your local ACPH password. Your Google Account password is managed through Google Account security settings.
                  </p>
                  <div>
                    <label className="block text-xs font-semibold text-[#4A4335] mb-1">Current Password</label>
                    <input type="password" required value={curPw} onChange={(e) => setCurPw(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm" />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-[#4A4335] mb-1">New Password (min 6)</label>
                    <input type="password" required minLength={6} value={nxtPw} onChange={(e) => setNxtPw(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm" />
                  </div>
                  <button type="submit" className="acph-btn acph-btn-dark rounded-xl px-4 py-2 text-xs font-semibold">Update Local Password</button>
                </form>
              </div>
            </div>
          )}
        </main>
      )}

      {editingHealer && (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-[#12100C]/60 p-4 backdrop-blur-[2px]" role="dialog" aria-modal="true">
          <form onSubmit={handleSaveHealerEdit} className="acph-card-luxe acph-enter relative w-full max-w-md overflow-hidden rounded-2xl p-5 shadow-2xl space-y-3.5">
            <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
            <h3 className="acph-heading text-base font-bold text-[#181510]">Edit Healer: @{editingHealer.username}</h3>
            <div>
              <label className="block text-xs font-semibold text-[#4A4335] mb-1">Full Name</label>
              <input required value={editName} onChange={(e) => setEditName(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm" />
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#4A4335] mb-1">Authorised Google Account (Email)</label>
              <input type="email" placeholder="healer@gmail.com" value={editGoogleEmail} onChange={(e) => setEditGoogleEmail(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm" />
              {editingHealer.googleEmail && editGoogleEmail.trim().toLowerCase() !== editingHealer.googleEmail.trim().toLowerCase() && (
                <p className="mt-1 text-[11px] text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1">
                  Changing this email will immediately unlink the previous Google account and require re-verification.
                </p>
              )}
            </div>
            <div className="grid grid-cols-[5.5rem_1fr] gap-2">
              <div>
                <label className="block text-xs font-semibold text-[#4A4335] mb-1">Code</label>
                <input value={editCountryCode} onChange={(e) => setEditCountryCode(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] px-2.5 py-2 text-sm" />
              </div>
              <div>
                <label className="block text-xs font-semibold text-[#4A4335] mb-1">Phone</label>
                <input value={editPhone} onChange={(e) => setEditPhone(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm" />
              </div>
            </div>
            <div>
              <label className="block text-xs font-semibold text-[#4A4335] mb-1">Reset Password (leave blank to keep)</label>
              <input type="password" minLength={6} value={editPassword} onChange={(e) => setEditPassword(e.target.value)} className="w-full rounded-xl border border-[#D3C5A6] px-3 py-2 text-sm" />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" onClick={() => setEditingHealer(null)} className="acph-btn acph-btn-secondary rounded-xl px-3.5 py-1.5 text-xs font-semibold">Cancel</button>
              <button type="submit" className="acph-btn acph-btn-gold rounded-xl px-4 py-1.5 text-xs font-bold">Save Changes</button>
            </div>
          </form>
        </div>
      )}

      {healerOtpModal && (
        <div className="fixed inset-0 z-[95] flex items-center justify-center bg-[#12100C]/60 p-4 backdrop-blur-[2px]" role="dialog" aria-modal="true">
          <div className="acph-card-luxe acph-enter relative w-full max-w-lg overflow-hidden rounded-2xl p-5 shadow-2xl space-y-4 max-h-[92dvh] overflow-y-auto">
            <div className="acph-gold-rule absolute inset-x-0 top-0 h-[3px]" aria-hidden="true" />
            <div className="flex justify-end">
              <button
                type="button"
                onClick={() => { setHealerOtpModal(null); void loadHealers(); }}
                aria-label="Close OTP verification"
                className="rounded-lg p-1 text-[#786E5C] hover:bg-[#F3EDE0] hover:text-[#181510]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <OtpVerificationPanel
              verificationToken={healerOtpModal.token}
              initialState={healerOtpModal.state}
              initialNotice={healerOtpModal.notice}
              onActivated={() => {
                setHealerOtpModal(null);
                void loadHealers();
              }}
            />
          </div>
        </div>
      )}
    </div>
  );
};
