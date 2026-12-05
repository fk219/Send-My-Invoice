import type { Client, Invoice, InvoiceRecurrence, Profile, RecurrenceFrequency } from '../types';

export type AuthUser = {
  id: string;
  email: string;
  name: string;
  emailVerified?: boolean;
  workspace?: { ownerId: string; role: WorkspaceRole };
};

export type WorkspaceRole = 'owner' | 'editor' | 'viewer';

export type WorkspaceInfo = {
  ownerId: string;
  role: WorkspaceRole;
  ownerName: string;
  businessName: string;
};

export type ReminderEvent = {
  id: string;
  type: string;
  createdAt: string;
};

export type ReminderRecord = {
  id: string;
  kind: 'manual' | 'auto';
  offsetDays: number | null;
  sentAt: string;
  status: string;
  lastEvent: string | null;
  lastEventAt: string | null;
  resendId: string | null;
  events: ReminderEvent[];
};

export type ReminderHistory = {
  reminders: ReminderRecord[];
};

export type TeamMember = {
  id: string;
  email: string;
  name: string;
  role: Exclude<WorkspaceRole, 'owner'>;
  created_at?: string;
};

export type PendingInvite = {
  id: string;
  email: string;
  role: Exclude<WorkspaceRole, 'owner'>;
  expires_at?: string;
  created_at?: string;
};

export type InviteResult = {
  pending: boolean;
  member?: TeamMember;
  invite?: PendingInvite;
  url?: string;
  emailed: boolean;
};

export type InviteInfo = {
  email: string;
  role: Exclude<WorkspaceRole, 'owner'>;
  expiresAt: string;
  ownerName: string;
  workspaceName: string;
};

export type TeamResponse = {
  workspace: { ownerId: string; role: WorkspaceRole };
  owner: { id: string; email: string; name: string } | null;
  members: TeamMember[];
  invites: PendingInvite[];
};

export type Bootstrap = {
  user: AuthUser;
  profile: Profile;
  clients: Client[];
  invoices: Invoice[];
  workspace: WorkspaceInfo;
  workspaces: WorkspaceInfo[];
};

export type PublicInvoice = {
  invoice: Invoice;
  profile: Profile | null;
  client: Client | null;
  sharedAt: string | null;
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(path, {
    credentials: 'same-origin',
    ...options,
    headers: {
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
      ...(options.headers ?? {}),
    },
  });
  const data = (await response.json().catch(() => ({}))) as { error?: string };
  if (!response.ok) {
    if (response.status === 401 && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('clarity:unauthorized'));
    }
    throw new ApiError(response.status, data.error || 'The request failed.');
  }
  return data as T;
}

export const api = {
  me: () => request<{ user: AuthUser }>('/api/auth/me'),
  signup: (input: { name: string; email: string; password: string }) =>
    request<{ user: AuthUser }>('/api/auth/signup', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  login: (input: { email: string; password: string }) =>
    request<{ user: AuthUser }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  logout: () => request<{ ok: true }>('/api/auth/logout', { method: 'POST' }),
  forgotPassword: (input: { email: string }) =>
    request<{ ok: true; message: string }>('/api/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  resetPassword: (input: { token: string; password: string }) =>
    request<{ ok: true }>('/api/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  verifyEmail: (input: { token: string }) =>
    request<{ ok: true }>('/api/auth/verify-email', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  resendVerification: () =>
    request<{ ok: true; sent?: boolean; alreadyVerified?: boolean }>('/api/auth/verify-email/resend', {
      method: 'POST',
    }),
  bootstrap: () => request<Bootstrap>('/api/bootstrap'),
  saveProfile: (profile: Profile) =>
    request<{ profile: Profile }>('/api/profile', {
      method: 'PUT',
      body: JSON.stringify(profile),
    }),
  createClient: (input: Pick<Client, 'name' | 'email' | 'address'>) =>
    request<{ client: Client }>('/api/clients', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  updateClient: (id: string, input: Pick<Client, 'name' | 'email' | 'address'>) =>
    request<{ client: Client }>(`/api/clients/${encodeURIComponent(id)}`, {
      method: 'PUT',
      body: JSON.stringify(input),
    }),
  deleteClient: (id: string) =>
    request<{ ok: true }>(`/api/clients/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  createInvoice: (invoice: Invoice) =>
    request<{ invoice: Invoice }>('/api/invoices', {
      method: 'POST',
      body: JSON.stringify(invoice),
    }),
  updateInvoice: (invoice: Invoice) =>
    request<{ invoice: Invoice }>(`/api/invoices/${encodeURIComponent(invoice.id)}`, {
      method: 'PUT',
      body: JSON.stringify(invoice),
    }),
  deleteInvoice: (id: string) =>
    request<{ ok: true }>(`/api/invoices/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  shareInvoice: (id: string) =>
    request<{ token: string; url: string }>(
      `/api/invoices/${encodeURIComponent(id)}/share`,
      { method: 'POST' },
    ),
  revokeInvoiceShare: (id: string) =>
    request<{ ok: true }>(`/api/invoices/${encodeURIComponent(id)}/share`, {
      method: 'DELETE',
    }),
  remindInvoice: (id: string) =>
    request<{
      ok: true;
      sentTo: string;
      remindedAt: string;
      reminderCount: number;
      reminderStatus?: string;
      resendId?: string | null;
    }>(`/api/invoices/${encodeURIComponent(id)}/remind`, { method: 'POST' }),
  refreshReminderStatus: (id: string) =>
    request<{ status: string | null }>(
      `/api/invoices/${encodeURIComponent(id)}/reminder-status`,
      { method: 'POST' },
    ),
  getReminderHistory: (id: string) =>
    request<ReminderHistory>(`/api/invoices/${encodeURIComponent(id)}/reminders`),
  setInvoiceAutoRemind: (id: string, enabled: boolean) =>
    request<{ autoRemind: boolean }>(
      `/api/invoices/${encodeURIComponent(id)}/auto-remind`,
      { method: 'PATCH', body: JSON.stringify({ enabled }) },
    ),
  saveRecurrence: (id: string, input: { frequency: RecurrenceFrequency; startDate: string }) =>
    request<{ recurrence: InvoiceRecurrence }>(
      `/api/invoices/${encodeURIComponent(id)}/recurrence`,
      { method: 'POST', body: JSON.stringify(input) },
    ),
  deleteRecurrence: (id: string) =>
    request<{ ok: true }>(`/api/invoices/${encodeURIComponent(id)}/recurrence`, {
      method: 'DELETE',
    }),
  deleteAccount: (input: { password: string; confirm: 'DELETE' }) =>
    request<{ ok: true }>('/api/account', {
      method: 'DELETE',
      body: JSON.stringify(input),
    }),
  getTeam: () => request<TeamResponse>('/api/team'),
  inviteTeamMember: (input: { email: string; role: 'editor' | 'viewer' }) =>
    request<InviteResult>('/api/team/invite', {
      method: 'POST',
      body: JSON.stringify(input),
    }),
  revokeTeamInvite: (id: string) =>
    request<{ ok: true }>(`/api/team/invites/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  getInvite: (token: string) =>
    request<{ invite: InviteInfo }>(`/api/team/invite/${encodeURIComponent(token)}`),
  acceptInvite: (token: string) =>
    request<{ workspace: { ownerId: string; role: WorkspaceRole } }>('/api/team/accept', {
      method: 'POST',
      body: JSON.stringify({ token }),
    }),
  updateTeamMember: (id: string, role: 'editor' | 'viewer') =>
    request<{ member: { id: string; role: 'editor' | 'viewer' } }>(
      `/api/team/members/${encodeURIComponent(id)}`,
      { method: 'PATCH', body: JSON.stringify({ role }) },
    ),
  removeTeamMember: (id: string) =>
    request<{ ok: true }>(`/api/team/members/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    }),
  switchWorkspace: (ownerId: string) =>
    request<{ workspace: { ownerId: string; role: WorkspaceRole } }>('/api/workspace/switch', {
      method: 'POST',
      body: JSON.stringify({ ownerId }),
    }),
  leaveWorkspace: () =>
    request<{ ok: true }>('/api/workspace/leave', { method: 'POST' }),
  getPublicInvoice: (token: string) =>
    request<PublicInvoice>(`/api/public/invoices/${encodeURIComponent(token)}`),
};
