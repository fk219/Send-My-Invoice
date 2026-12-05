import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertCircle,
  Check,
  Clock,
  Copy,
  Crown,
  Loader2,
  LogOut,
  Mail,
  Shield,
  Trash2,
  UserPlus,
  Users,
} from 'lucide-react';
import {
  api,
  type PendingInvite,
  type TeamMember,
  type WorkspaceInfo,
  type WorkspaceRole,
} from '../services/api';

const ROLE_COPY: Record<WorkspaceRole, { label: string; detail: string }> = {
  owner: { label: 'Owner', detail: 'Billing, brand, team and every invoice.' },
  editor: { label: 'Editor', detail: 'Create and send invoices, clients and reminders.' },
  viewer: { label: 'Viewer', detail: 'Read-only access to the workspace.' },
};

export default function TeamPage({
  workspace,
  workspaces,
  onChanged,
}: {
  workspace: WorkspaceInfo | null;
  workspaces: WorkspaceInfo[];
  onChanged: () => Promise<void>;
}) {
  const [members, setMembers] = useState<TeamMember[]>([]);
  const [invites, setInvites] = useState<PendingInvite[]>([]);
  const [owner, setOwner] = useState<{ id: string; email: string; name: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<'editor' | 'viewer'>('editor');
  const [inviting, setInviting] = useState(false);
  const [inviteResult, setInviteResult] = useState<string | null>(null);
  const [inviteLink, setInviteLink] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [busyMember, setBusyMember] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  const isOwner = workspace?.role === 'owner';
  const ownerId = workspace?.ownerId;

  const loadTeam = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await api.getTeam();
      setMembers(data.members);
      setInvites(data.invites);
      setOwner(data.owner);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load the team.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadTeam();
  }, [loadTeam, ownerId]);

  async function invite(event: React.FormEvent) {
    event.preventDefault();
    if (inviting || !inviteEmail.trim()) return;
    setInviting(true);
    setError(null);
    setInviteResult(null);
    setInviteLink(null);
    setCopied(false);
    try {
      const result = await api.inviteTeamMember({
        email: inviteEmail.trim(),
        role: inviteRole,
      });
      if (result.pending && result.invite) {
        setInvites((current) => [
          ...current.filter((row) => row.email.toLowerCase() !== result.invite!.email.toLowerCase()),
          result.invite!,
        ]);
        setInviteResult(
          result.emailed
            ? `Invitation emailed to ${result.invite.email}. It expires in seven days.`
            : `Invitation created for ${result.invite.email}. The email could not be sent — copy the link below.`,
        );
        setInviteLink(result.url ?? null);
      } else if (result.member) {
        setMembers((current) => [...current, result.member!]);
        setInvites((current) =>
          current.filter((row) => row.email.toLowerCase() !== result.member!.email.toLowerCase()),
        );
        setInviteResult(
          result.emailed
            ? `${result.member.name || result.member.email} was added and notified by email.`
            : `${result.member.name || result.member.email} was added. The notification email could not be sent.`,
        );
      }
      setInviteEmail('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not add that person.');
    } finally {
      setInviting(false);
    }
  }

  async function changeRole(member: TeamMember, role: 'editor' | 'viewer') {
    if (busyMember) return;
    setBusyMember(member.id);
    setError(null);
    try {
      await api.updateTeamMember(member.id, role);
      setMembers((current) =>
        current.map((row) => (row.id === member.id ? { ...row, role } : row)),
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not update that role.');
    } finally {
      setBusyMember(null);
    }
  }

  async function remove(member: TeamMember) {
    if (
      busyMember ||
      !window.confirm(`Remove ${member.name || member.email} from this workspace?`)
    ) {
      return;
    }
    setBusyMember(member.id);
    setError(null);
    try {
      await api.removeTeamMember(member.id);
      setMembers((current) => current.filter((row) => row.id !== member.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not remove that person.');
    } finally {
      setBusyMember(null);
    }
  }

  async function revokeInvite(invite: PendingInvite) {
    if (busyMember || !window.confirm(`Revoke the invitation for ${invite.email}?`)) return;
    setBusyMember(invite.id);
    setError(null);
    try {
      await api.revokeTeamInvite(invite.id);
      setInvites((current) => current.filter((row) => row.id !== invite.id));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not revoke that invitation.');
    } finally {
      setBusyMember(null);
    }
  }

  async function copyInviteLink() {
    if (!inviteLink) return;
    try {
      await navigator.clipboard.writeText(inviteLink);
      setCopied(true);
    } catch {
      window.prompt('Copy this invitation link', inviteLink);
    }
  }

  async function leave() {
    if (leaving) return;
    if (!window.confirm('Leave this workspace? You will lose access to its invoices and clients.')) {
      return;
    }
    setLeaving(true);
    setError(null);
    try {
      await api.leaveWorkspace();
      await onChanged();
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not leave the workspace.');
      setLeaving(false);
    }
  }

  const sharedWorkspaces = workspaces.filter((item) => item.role !== 'owner');

  return (
    <div className="mx-auto max-w-4xl p-8 pb-24">
      <div className="mb-10">
        <p className="text-[10px] uppercase tracking-[0.16em] text-lime-400/70">Workspace</p>
        <h1 className="mt-2 font-display text-3xl font-bold tracking-wide text-white">Team</h1>
        <p className="mt-2 font-light text-slate-400">
          Everyone here works from the same invoices, clients and branding.
        </p>
      </div>

      <div className="space-y-6">
        <section className="overflow-hidden rounded-2xl border border-white/10 bg-white/5 backdrop-blur-sm">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-white/5 bg-white/[0.02] p-6">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-lime-400/20 bg-lime-400/10 text-lime-300">
                <Crown size={20} />
              </div>
              <div>
                <p className="font-display text-lg font-semibold tracking-wide text-white">
                  {workspace?.businessName || 'Your workspace'}
                </p>
                <p className="text-xs text-slate-500">
                  {isOwner ? 'You own this workspace' : `Owned by ${workspace?.ownerName || 'the owner'}`}
                </p>
              </div>
            </div>
            <span className="rounded-full border border-white/10 bg-black/20 px-3 py-1 text-[10px] font-medium uppercase tracking-[0.14em] text-slate-400">
              {workspace?.role || 'owner'}
            </span>
          </div>

          <div className="p-6">
            <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.14em] text-slate-500">
              <Users size={13} /> {members.length + 1} {members.length === 0 ? 'member' : 'members'}
              {invites.length > 0 ? <span>· {invites.length} pending</span> : null}
            </div>

            {loading ? (
              <div className="mt-6 flex items-center gap-2 text-sm text-slate-400">
                <Loader2 size={15} className="animate-spin" /> Loading the team…
              </div>
            ) : (
              <ul className="mt-4 divide-y divide-white/5">
                <li className="flex items-center gap-3 py-4">
                  <div className="flex h-9 w-9 items-center justify-center rounded-full border border-lime-400/20 bg-lime-400/10 text-xs font-semibold text-lime-300">
                    {(owner?.name || workspace?.ownerName || 'O').slice(0, 1).toUpperCase()}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium text-white">
                      {owner?.name || workspace?.ownerName}
                    </p>
                    <p className="truncate text-xs text-slate-500">{owner?.email}</p>
                  </div>
                  <span className="flex items-center gap-1 rounded-full border border-lime-400/20 bg-lime-400/5 px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider text-lime-300">
                    <Crown size={11} /> Owner
                  </span>
                </li>

                {members.map((member) => (
                  <li key={member.id} className="flex flex-wrap items-center gap-3 py-4">
                    <div className="flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-xs font-semibold text-slate-200">
                      {(member.name || member.email).slice(0, 1).toUpperCase()}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-white">
                        {member.name || member.email.split('@')[0]}
                      </p>
                      <p className="truncate text-xs text-slate-500">{member.email}</p>
                    </div>
                    {isOwner ? (
                      <div className="flex items-center gap-1.5">
                        <select
                          value={member.role}
                          disabled={busyMember === member.id}
                          onChange={(event) =>
                            void changeRole(member, event.target.value as 'editor' | 'viewer')
                          }
                          className="rounded-lg border border-white/10 bg-slate-800 px-2 py-1.5 text-xs text-slate-200 outline-none focus:border-lime-400/50 disabled:opacity-50"
                          aria-label={`Role for ${member.email}`}
                        >
                          <option value="editor">Editor</option>
                          <option value="viewer">Viewer</option>
                        </select>
                        <button
                          type="button"
                          onClick={() => void remove(member)}
                          disabled={busyMember === member.id}
                          className="rounded-lg border border-red-400/20 bg-red-400/10 p-1.5 text-red-300 transition-colors hover:bg-red-400/20 disabled:opacity-50"
                          aria-label={`Remove ${member.email}`}
                          title="Remove from workspace"
                        >
                          {busyMember === member.id ? (
                            <Loader2 size={13} className="animate-spin" />
                          ) : (
                            <Trash2 size={13} />
                          )}
                        </button>
                      </div>
                    ) : (
                      <span className="rounded-full border border-white/10 bg-black/20 px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider text-slate-400">
                        {member.role}
                      </span>
                    )}
                  </li>
                ))}

                {invites.map((invite) => (
                  <li key={invite.id} className="flex flex-wrap items-center gap-3 py-4">
                    <div className="flex h-9 w-9 items-center justify-center rounded-full border border-amber-400/20 bg-amber-400/10 text-amber-300">
                      <Mail size={14} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-white">{invite.email}</p>
                      <p className="truncate text-xs text-slate-500">
                        Invitation · {invite.role} · expires{' '}
                        {invite.expires_at
                          ? new Date(invite.expires_at).toLocaleDateString(undefined, {
                              month: 'short',
                              day: 'numeric',
                            })
                          : 'in seven days'}
                      </p>
                    </div>
                    <span className="rounded-full border border-amber-400/20 bg-amber-400/5 px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider text-amber-300">
                      Pending
                    </span>
                    <button
                      type="button"
                      onClick={() => void revokeInvite(invite)}
                      disabled={busyMember === invite.id}
                      className="rounded-lg border border-red-400/20 bg-red-400/10 p-1.5 text-red-300 transition-colors hover:bg-red-400/20 disabled:opacity-50"
                      aria-label={`Revoke invitation for ${invite.email}`}
                      title="Revoke invitation"
                    >
                      {busyMember === invite.id ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <Trash2 size={13} />
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}

            {!loading && members.length === 0 && invites.length === 0 ? (
              <p className="mt-4 rounded-xl border border-dashed border-white/10 px-4 py-5 text-xs leading-relaxed text-slate-500">
                {isOwner
                  ? 'No teammates yet. Invite an editor or viewer by email and choose what they can do.'
                  : 'You are the only teammate in this workspace right now.'}
              </p>
            ) : null}
          </div>
        </section>

        {error ? (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-xl border border-red-400/20 bg-red-400/10 px-4 py-3 text-xs text-red-300"
          >
            <AlertCircle size={14} className="mt-0.5 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}

        {isOwner ? (
          <section className="overflow-hidden rounded-2xl border border-white/10 bg-white/5 backdrop-blur-sm">
            <div className="border-b border-white/5 bg-white/[0.02] p-6">
              <div className="flex items-center gap-2">
                <UserPlus size={16} className="text-lime-300" />
                <h2 className="font-display text-base font-semibold tracking-wide text-white">
                  Add a teammate
                </h2>
              </div>
              <p className="mt-1 text-xs text-slate-500">
                We email a join link. If they already have a Clarity account, they are added
                immediately.
              </p>
            </div>
            <form onSubmit={invite} className="grid gap-3 p-6 sm:grid-cols-[1fr_150px_auto]">
              <label className="block">
                <span className="text-[10px] uppercase tracking-wider text-slate-500">Email</span>
                <div className="mt-1.5 flex items-center gap-2 rounded-xl border border-white/10 bg-black/20 px-3 focus-within:border-lime-400/50">
                  <Mail size={14} className="text-slate-500" />
                  <input
                    type="email"
                    required
                    value={inviteEmail}
                    onChange={(event) => setInviteEmail(event.target.value)}
                    placeholder="teammate@studio.com"
                    className="w-full bg-transparent py-2.5 text-sm text-white outline-none placeholder:text-slate-600"
                  />
                </div>
              </label>
              <label className="block">
                <span className="text-[10px] uppercase tracking-wider text-slate-500">Role</span>
                <select
                  value={inviteRole}
                  onChange={(event) => setInviteRole(event.target.value as 'editor' | 'viewer')}
                  className="mt-1.5 w-full rounded-xl border border-white/10 bg-slate-800 px-3 py-2.5 text-sm text-slate-200 outline-none focus:border-lime-400/50"
                >
                  <option value="editor">Editor</option>
                  <option value="viewer">Viewer</option>
                </select>
              </label>
              <button
                type="submit"
                disabled={inviting || !inviteEmail.trim()}
                className="mt-auto flex items-center justify-center gap-2 rounded-xl bg-lime-400 px-4 py-2.5 text-sm font-semibold text-slate-950 transition-colors hover:bg-lime-300 disabled:opacity-50"
              >
                {inviting ? <Loader2 size={15} className="animate-spin" /> : <UserPlus size={15} />}
                Add
              </button>
            </form>
            {inviteResult ? (
              <div className="mx-6 mb-6 rounded-xl border border-lime-400/20 bg-lime-400/5 px-3 py-2.5 text-xs text-lime-200">
                <div className="flex items-start gap-2">
                  <Check size={14} className="mt-0.5 shrink-0" />
                  <span className="flex-1">{inviteResult}</span>
                  {inviteLink ? (
                    <button
                      type="button"
                      onClick={() => void copyInviteLink()}
                      className="flex shrink-0 items-center gap-1 rounded-lg border border-lime-300/30 px-2 py-1 text-[10px] font-medium text-lime-100 transition-colors hover:bg-lime-300/10"
                    >
                      <Copy size={11} /> {copied ? 'Copied' : 'Copy link'}
                    </button>
                  ) : null}
                </div>
              </div>
            ) : null}
          </section>
        ) : (
          <section className="rounded-2xl border border-white/10 bg-white/5 p-6 backdrop-blur-sm">
            <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.14em] text-slate-500">
              <Shield size={13} /> Read-only controls
            </div>
            <p className="mt-3 text-sm leading-relaxed text-slate-400">
              {ROLE_COPY[workspace?.role || 'viewer'].detail} Ask the workspace owner to change your
              role or remove you.
            </p>
          </section>
        )}

        <section className="rounded-2xl border border-white/10 bg-white/5 p-6 backdrop-blur-sm">
          <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.14em] text-slate-500">
            <Users size={13} /> Your workspaces
          </div>
          <ul className="mt-3 space-y-2">
            {(workspaces.length > 0 ? workspaces : workspace ? [workspace] : []).map((item) => (
              <li
                key={item.ownerId}
                className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/10 px-3 py-2.5"
              >
                <span className="text-sm text-slate-200">
                  {item.businessName}
                  <span className="ml-2 text-[10px] uppercase tracking-wider text-slate-500">
                    {item.role}
                  </span>
                </span>
                {item.ownerId === workspace?.ownerId ? (
                  <span className="text-[10px] uppercase tracking-wider text-lime-300">Current</span>
                ) : (
                  <span className="flex items-center gap-1 text-[10px] uppercase tracking-wider text-slate-500">
                    <Clock size={11} /> Switch in the sidebar
                  </span>
                )}
              </li>
            ))}
          </ul>
        </section>

        {sharedWorkspaces.length > 0 ? (
          <section className="rounded-2xl border border-red-400/20 bg-red-400/[0.04] p-6">
            <div className="flex items-center gap-2 text-[10px] uppercase tracking-[0.14em] text-red-300/80">
              <LogOut size={13} /> Leave workspace
            </div>
            <p className="mt-3 text-xs leading-relaxed text-slate-400">
              You will keep your own workspace. The owner will need to add you again to restore
              access to this one.
            </p>
            <button
              type="button"
              onClick={() => void leave()}
              disabled={leaving}
              className="mt-4 flex items-center gap-2 rounded-xl border border-red-400/30 bg-red-400/10 px-4 py-2.5 text-sm font-medium text-red-200 transition-colors hover:bg-red-400/20 disabled:opacity-50"
            >
              {leaving ? <Loader2 size={14} className="animate-spin" /> : <LogOut size={14} />}
              Leave {workspace?.businessName || 'workspace'}
            </button>
          </section>
        ) : null}
      </div>
    </div>
  );
}
