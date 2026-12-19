import type { HealingRecord } from '../types/healingRecord';
import { normalizeHealingRecord } from '../utils/recordFactory';

export type UserRole = 'admin' | 'healer' | 'patient';

export interface OtpProviderStatus {
  emailConfigured: boolean;
  smsConfigured: boolean;
  whatsappConfigured: boolean;
  testMode: boolean;
}

export interface VerificationState {
  role: 'healer' | 'patient';
  displayName: string;
  emailMasked: string;
  phoneMasked: string;
  emailVerified: boolean;
  phoneVerified: boolean;
  accountStatus: 'PENDING_VERIFICATION' | 'ACTIVE' | 'DISABLED';
  providers: OtpProviderStatus;
}

export interface AuthUser {
  id: string;
  username: string;
  role: UserRole;
  displayName: string;
  email: string;
  phone: string;
  countryCode?: string;
  phoneE164?: string;
  emailVerified?: boolean;
  emailVerifiedAt?: string | null;
  phoneVerified?: boolean;
  phoneVerifiedAt?: string | null;
  accountStatus?: 'PENDING_VERIFICATION' | 'ACTIVE' | 'DISABLED';
  googleEmail?: string;
  googleLinked?: boolean;
  googleLinkedAt?: string | null;
  lastLoginAt?: string | null;
  signatureImage?: string | null;
  active: boolean;
  mustChangePassword: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface HealerSummary extends AuthUser {
  patientCount: number;
  /** Decrypted password returned strictly to Admin on /api/admin/healers (encrypted at rest). */
  password?: string | null;
}

export interface PatientAccountSummary {
  id: string;
  username: string;
  displayName: string;
  active: boolean;
  updatedAt: string;
  phone?: string;
  countryCode?: string;
  phoneE164?: string;
  phoneVerified?: boolean;
  phoneVerifiedAt?: string | null;
  accountStatus?: 'PENDING_VERIFICATION' | 'ACTIVE' | 'DISABLED';
  googleEmail?: string;
  googleLinked?: boolean;
  googleLinkedAt?: string | null;
  lastLoginAt?: string | null;
  /** Decrypted password returned strictly to the responsible record owner on GET /api/records/:id. */
  password?: string | null;
}

export type RevisionSubmissionStatus =
  | 'pending_review'
  | 'partially_accepted'
  | 'accepted'
  | 'rejected'
  | 'clarification_requested'
  | 'superseded';

export interface PatientFieldChange {
  fieldKey: string;
  label: string;
  section: string;
  type: 'string' | 'boolean' | 'image' | 'attachments';
  previousValue: unknown;
  proposedValue: unknown;
  status: 'pending' | 'accepted' | 'rejected';
}

export interface PatientRevisionSummary {
  hasPendingUpdates: boolean;
  pendingFieldCount: number;
  unread: boolean;
  hasApprovedHistory: boolean;
  lockedFieldKeys: string[];
  latestRevision: {
    id: string;
    revisionNumber: number;
    submissionStatus: RevisionSubmissionStatus;
    reviewStatus: string;
    clarificationNote: string;
    pendingFieldCount: number;
    totalChangeCount: number;
    createdAt: string;
    updatedAt: string;
    reviewedAt: string | null;
    importedAt: string | null;
  } | null;
}

export interface PatientRevisionDetail {
  id: string;
  revisionNumber: number;
  baseVersion: number;
  submissionStatus: RevisionSubmissionStatus;
  reviewStatus: string;
  clarificationNote: string;
  changes: PatientFieldChange[];
  createdAt: string;
  updatedAt: string;
  reviewedAt: string | null;
  importedAt: string | null;
}

export interface PatientImportHistoryEntry {
  id: string;
  revisionId: string;
  revisionNumber: number;
  decision: 'accepted' | 'partially_accepted' | 'rejected' | 'clarification_requested';
  acceptedFields: string[];
  rejectedFields: string[];
  previousValues: Record<string, unknown>;
  acceptedValues: Record<string, unknown>;
  note: string;
  actorName: string;
  createdAt: string;
}

export interface PendingUpdateItem {
  revisionId: string;
  recordId: string;
  revisionNumber: number;
  patientName: string;
  pendingFieldCount: number;
  totalChangeCount: number;
  submissionStatus: RevisionSubmissionStatus;
  reviewStatus: string;
  unread: boolean;
  updatedAt: string;
}

export interface RecordMeta {
  id: string;
  ownerType: 'admin' | 'healer';
  ownerId: string;
  ownerDisplayName: string;
  ownerSignatureImage?: string | null;
  patientUserId: string | null;
  hasPatientAccount: boolean;
  status: 'draft' | 'completed';
  version: number;
  updatedBy: string | null;
  createdAt: string;
  updatedAt: string;
  patientAccount: PatientAccountSummary | null;
  patientRevisionSummary?: PatientRevisionSummary;
}

export interface AuditLogEntry {
  id: number;
  actor_role: string;
  actor_name: string | null;
  action: string;
  details: string;
  created_at: string;
}

export interface RecordEnvelope {
  record: HealingRecord;
  meta: RecordMeta;
  auditLogs?: AuditLogEntry[];
}

export class ApiError extends Error {
  status: number;
  code?: string;
  data?: any;
  constructor(message: string, status: number, code?: string, data?: any) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

const TAB_PORTAL_KEY = 'acph_tab_portal';
const TAB_USER_KEY = 'acph_tab_user_id';

export function getActiveTabPortal(): UserRole | null {
  try {
    const v = window.sessionStorage.getItem(TAB_PORTAL_KEY);
    return v === 'admin' || v === 'healer' || v === 'patient' ? v : null;
  } catch {
    return null;
  }
}

export function getActiveTabUserId(): string | null {
  try {
    const v = window.sessionStorage.getItem(TAB_USER_KEY);
    return v && v.trim() ? v.trim() : null;
  } catch {
    return null;
  }
}

/** Stores ONLY the tab's active portal role and user ID in per-tab sessionStorage (never the HttpOnly session token). */
export function setActiveTabSession(user: AuthUser | null): void {
  try {
    if (!user) {
      window.sessionStorage.removeItem(TAB_PORTAL_KEY);
      window.sessionStorage.removeItem(TAB_USER_KEY);
    } else {
      window.sessionStorage.setItem(TAB_PORTAL_KEY, user.role);
      window.sessionStorage.setItem(TAB_USER_KEY, user.id);
    }
  } catch {
    // Ignore storage restriction (e.g. strict private browsing)
  }
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const tabHeaders: Record<string, string> = {};
  const isAuthBootstrap =
    path === '/api/auth/login' ||
    path === '/api/auth/google' ||
    path === '/api/auth/google/config' ||
    path.startsWith('/api/auth/otp/') ||
    path.startsWith('/api/auth/patient/phone/') ||
    path.startsWith('/api/invitations/');
  if (!isAuthBootstrap) {
    const portal = getActiveTabPortal();
    if (portal) tabHeaders['x-acph-portal'] = portal;
    if (path !== '/api/auth/me' && path !== '/api/auth/logout') {
      const uid = getActiveTabUserId();
      if (uid) tabHeaders['x-acph-user-id'] = uid;
    }
  }
  const res = await fetch(path, {
    credentials: 'same-origin',
    headers: {
      ...(init?.body ? { 'content-type': 'application/json' } : {}),
      ...tabHeaders,
      ...(init?.headers ?? {}),
    },
    ...init,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(data?.error || `Request failed (HTTP ${res.status})`, res.status, data?.code, data);
  }
  return data as T;
}

function hydrateEnvelope(env: RecordEnvelope): RecordEnvelope {
  const canonicalId = env.meta?.id || env.record.id;
  return { ...env, record: normalizeHealingRecord({ ...env.record, id: canonicalId }) };
}

export const authApi = {
  me: () => api<{ user: AuthUser | null }>('/api/auth/me'),
  googleConfig: () => api<{ enabled: boolean; clientId: string }>('/api/auth/google/config'),
  googleLogin: (credential: string, portalRole: UserRole) =>
    api<{ user: AuthUser }>('/api/auth/google', {
      method: 'POST',
      body: JSON.stringify({ credential, portalRole }),
    }),
  login: (username: string, password: string, portalRole: UserRole) =>
    api<{ user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password, portalRole }),
    }),
  logout: () => api<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),
  logoutAll: () => api<{ ok: boolean }>('/api/auth/logout-all', { method: 'POST' }),
  changePassword: (currentPassword: string, newPassword: string) =>
    api<{ user: AuthUser }>('/api/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),
  updateProfile: (payload: { displayName: string; email: string; phone: string }) =>
    api<{ user: AuthUser }>('/api/auth/profile', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updateAdminAccount: (payload: { displayName?: string; username?: string; phone?: string; currentPassword?: string; reauthCredential?: string }) =>
    api<{ user: AuthUser }>('/api/auth/admin-account', {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  updateSignature: (signatureImage: string | null) =>
    api<{ user: AuthUser }>('/api/auth/signature', {
      method: 'PUT',
      body: JSON.stringify({ signatureImage }),
    }),
  otpStatus: (verificationToken: string) =>
    api<{ verification: VerificationState }>('/api/auth/otp/status', {
      method: 'POST',
      body: JSON.stringify({ verificationToken }),
    }),
  sendOtp: (verificationToken: string, targetType: 'email' | 'phone', channel?: 'email' | 'sms' | 'whatsapp') =>
    api<{ ok: boolean; channel: string; targetMasked: string; expiresInSeconds: number; cooldownSeconds: number; message: string }>(
      '/api/auth/otp/send',
      {
        method: 'POST',
        body: JSON.stringify({ verificationToken, targetType, channel }),
      },
    ),
  verifyOtp: (verificationToken: string, targetType: 'email' | 'phone', code: string) =>
    api<{ ok: boolean; activated: boolean; verification: VerificationState; message: string }>('/api/auth/otp/verify', {
      method: 'POST',
      body: JSON.stringify({ verificationToken, targetType, code }),
    }),
  patientPhoneStart: (phone: string, countryCode = '+91', channel: 'sms' | 'whatsapp' = 'whatsapp') =>
    api<{ ok: boolean; challengeToken: string; phoneMasked: string; deliveryMode: string; expiresInSeconds: number; cooldownSeconds: number; message: string }>(
      '/api/auth/patient/phone/start',
      {
        method: 'POST',
        body: JSON.stringify({ phone, countryCode, channel }),
      },
    ),
  patientPhoneVerify: (challengeToken: string, code: string) =>
    api<{ user: AuthUser }>('/api/auth/patient/phone/verify', {
      method: 'POST',
      body: JSON.stringify({ challengeToken, code }),
    }),
};

export const adminApi = {
  listHealers: () => api<{ healers: HealerSummary[] }>('/api/admin/healers'),
  createHealer: (payload: {
    username: string;
    password: string;
    displayName: string;
    googleEmail: string;
    email?: string;
    phone: string;
    countryCode?: string;
  }) =>
    api<{ healer: HealerSummary; emailOtpSent: boolean; emailOtpMessage: string; verificationToken: string; verification: VerificationState }>(
      '/api/admin/healers',
      {
        method: 'POST',
        body: JSON.stringify(payload),
      },
    ),
  updateHealer: (id: string, payload: { displayName?: string; googleEmail?: string; email?: string; phone?: string; countryCode?: string; active?: boolean; password?: string }) =>
    api<{ healer: HealerSummary }>(`/api/admin/healers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),
  getHealerVerificationToken: (id: string) =>
    api<{ verificationToken: string; verification: VerificationState }>(`/api/admin/healers/${encodeURIComponent(id)}/verification-token`, {
      method: 'POST',
    }),
  reauthoriseHealerGoogle: (id: string) =>
    api<{ healer: HealerSummary }>(`/api/admin/healers/${encodeURIComponent(id)}/reauthorise-google`, {
      method: 'POST',
    }),
  revokeHealerGoogle: (id: string, clearEmail = false) =>
    api<{ healer: HealerSummary }>(`/api/admin/healers/${encodeURIComponent(id)}/revoke-google`, {
      method: 'POST',
      body: JSON.stringify({ clearEmail }),
    }),
};

export const recordsApi = {
  list: async (): Promise<RecordEnvelope[]> => {
    const res = await api<{ items: RecordEnvelope[] }>('/api/records');
    return res.items.map(hydrateEnvelope);
  },
  getMyPatientRecord: async (): Promise<RecordEnvelope> => {
    const res = await api<RecordEnvelope>('/api/patient/record');
    return hydrateEnvelope(res);
  },
  requestPatientUpdate: async (): Promise<RecordEnvelope> => {
    const res = await api<RecordEnvelope>('/api/patient/record/request-update', { method: 'POST' });
    return hydrateEnvelope(res);
  },
  listPendingUpdates: () => api<{ items: PendingUpdateItem[] }>('/api/healer/pending-updates'),
  getRevisions: (id: string, markUnderReview = false) =>
    api<{
      recordId: string;
      officialVersion: number;
      officialRecord: HealingRecord;
      latestRevision: PatientRevisionDetail | null;
      revisions: PatientRevisionDetail[];
      importHistory: PatientImportHistoryEntry[];
    }>(`/api/records/${encodeURIComponent(id)}/revisions${markUnderReview ? '?markUnderReview=1' : ''}`),
  reviewRevision: async (
    id: string,
    revId: string,
    payload: {
      action: 'accept_selected' | 'accept_all' | 'reject_selected' | 'reject_all' | 'request_clarification';
      fieldKeys?: string[];
      note?: string;
    },
  ) => {
    const res = await api<{
      ok: boolean;
      decision: string;
      acceptedFields: string[];
      rejectedFields: string[];
      remainingPending: number;
      envelope: RecordEnvelope;
    }>(`/api/records/${encodeURIComponent(id)}/revisions/${encodeURIComponent(revId)}/review`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return { ...res, envelope: hydrateEnvelope(res.envelope) };
  },
  get: async (id: string): Promise<RecordEnvelope> => {
    const res = await api<RecordEnvelope>(`/api/records/${encodeURIComponent(id)}`);
    return hydrateEnvelope(res);
  },
  create: async (record: HealingRecord): Promise<RecordEnvelope> => {
    const res = await api<RecordEnvelope>('/api/records', {
      method: 'POST',
      body: JSON.stringify({ record }),
    });
    return hydrateEnvelope(res);
  },
  update: async (id: string, record: HealingRecord, expectedVersion?: number): Promise<RecordEnvelope> => {
    const res = await api<RecordEnvelope>(`/api/records/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify({ record, expectedVersion }),
    });
    return hydrateEnvelope(res);
  },
  remove: (id: string) => api<{ ok: boolean }>(`/api/records/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  createInvitation: (id: string) =>
    api<{ invitation: { id: string; code: string; patientName: string; expiresAt: string } }>(
      `/api/records/${encodeURIComponent(id)}/invitations`,
      { method: 'POST' },
    ),
  listInvitations: (id: string) =>
    api<{ invitations: Array<{ id: string; expires_at: string; used_at: string | null; failed_attempts: number; created_at: string }> }>(
      `/api/records/${encodeURIComponent(id)}/invitations`,
    ),
  upsertPatientAccount: (id: string, payload: { username?: string; password?: string; googleEmail?: string; phone?: string; countryCode?: string; active?: boolean }) =>
    api<{ patientAccount: AuthUser; verificationToken: string; verification: VerificationState }>(`/api/records/${encodeURIComponent(id)}/patient-account`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  getPatientVerificationToken: (id: string) =>
    api<{ verificationToken: string; verification: VerificationState }>(`/api/records/${encodeURIComponent(id)}/patient-verification-token`, {
      method: 'POST',
    }),
  getPatientManualOtp: (id: string) =>
    api<{ pending: boolean; purpose?: string; expiresAt?: string; phoneMasked?: string; whatsappUrl?: string }>(
      `/api/records/${encodeURIComponent(id)}/patient-manual-otp`,
    ),
  uploadAttachment: async (recordId: string, meta: { id: string; name: string; mimeType: string; size: number; category: 'medical_report' | 'protocol' }, file: File) => {
    const dataBase64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
      reader.onerror = () => reject(new Error('Failed to read file.'));
      reader.readAsDataURL(file);
    });
    return api(`/api/records/${encodeURIComponent(recordId)}/attachments`, {
      method: 'POST',
      body: JSON.stringify({ ...meta, dataBase64 }),
    });
  },
  getAttachment: (recordId: string, attId: string) =>
    api<{ id: string; recordId: string; category: string; name: string; mimeType: string; size: number; dataBase64: string; uploadedAt: string }>(
      `/api/records/${encodeURIComponent(recordId)}/attachments/${encodeURIComponent(attId)}`,
    ),
  deleteAttachment: (recordId: string, attId: string) =>
    api(`/api/records/${encodeURIComponent(recordId)}/attachments/${encodeURIComponent(attId)}`, { method: 'DELETE' }),
  getFeedbackAssistantHistory: <T = unknown>(recordId: string, sheetId: string) =>
    api<{ history: T | null; status?: string; updatedAt?: string }>(
      `/api/records/${encodeURIComponent(recordId)}/feedback-assistant/${encodeURIComponent(sheetId)}`,
    ),
  saveFeedbackAssistantHistory: (recordId: string, sheetId: string, history: unknown) =>
    api<{ ok: boolean; status: string; updatedAt: string }>(
      `/api/records/${encodeURIComponent(recordId)}/feedback-assistant/${encodeURIComponent(sheetId)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ history }),
      },
    ),
  getScanningAssistantHistory: <T = unknown>(recordId: string, sheetId: string) =>
    api<{ history: T | null; status?: string; updatedAt?: string }>(
      `/api/records/${encodeURIComponent(recordId)}/scanning-assistant/${encodeURIComponent(sheetId)}`,
    ),
  saveScanningAssistantHistory: (recordId: string, sheetId: string, history: unknown) =>
    api<{ ok: boolean; status: string; updatedAt: string }>(
      `/api/records/${encodeURIComponent(recordId)}/scanning-assistant/${encodeURIComponent(sheetId)}`,
      {
        method: 'PUT',
        body: JSON.stringify({ history }),
      },
    ),
};

export const invitationsApi = {
  verify: (patientName: string, code: string) =>
    api<{ valid: boolean; healerName: string }>('/api/invitations/verify', {
      method: 'POST',
      body: JSON.stringify({ patientName, code }),
    }),
  activate: (payload: { patientName: string; code: string; username: string; password: string; phone?: string; countryCode?: string }) =>
    api<{ verificationRequired?: boolean; verificationToken?: string; verification?: VerificationState; user?: AuthUser; recordId: string }>('/api/invitations/activate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  activateGoogle: (payload: { patientName: string; code: string; credential: string; phone?: string; countryCode?: string }) =>
    api<{ verificationRequired?: boolean; verificationToken?: string; verification?: VerificationState; user?: AuthUser; recordId: string }>('/api/invitations/activate-google', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
};
