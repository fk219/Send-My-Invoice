import React, { useEffect, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  Download,
  FileText,
  LogOut,
  Settings as SettingsIcon,
  Users,
  UsersRound,
} from 'lucide-react';
import Dashboard from './components/Dashboard';
import InvoiceEditor from './components/InvoiceEditor';
import ClientList from './components/ClientList';
import Settings from './components/Settings';
import Guide from './components/Guide';
import ThemeToggle from './components/ThemeToggle';
import AuthScreen from './components/AuthScreen';
import { ResetPasswordScreen, VerifyEmailScreen } from './components/AuthFlow';
import PublicInvoicePage from './components/PublicInvoicePage';
import TeamPage from './components/TeamPage';
import LandingPage from './components/landing/LandingPage';
import { Invoice, Client, Profile } from './types';
import { defaultProfile } from './constants';
import { api, type AuthUser, type InviteInfo, type WorkspaceInfo } from './services/api';

type View = 'dashboard' | 'invoices' | 'clients' | 'team' | 'settings' | 'guide';

function readAuthLink():
  | { kind: 'reset'; token: string }
  | { kind: 'verify'; token: string }
  | null {
  if (typeof window === 'undefined') return null;
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  const token = new URLSearchParams(window.location.search).get('token') || '';
  if (path === '/reset-password') return { kind: 'reset', token };
  if (path === '/verify-email') return { kind: 'verify', token };
  return null;
}

function readInvoiceLink(): string | null {
  if (typeof window === 'undefined') return null;
  const match = window.location.pathname.match(/^\/i\/([A-Za-z0-9_-]+)\/?$/);
  return match?.[1] ?? null;
}

function readInviteLink(): string | null {
  if (typeof window === 'undefined') return null;
  const path = window.location.pathname.replace(/\/+$/, '') || '/';
  if (path !== '/accept-invite') return null;
  return new URLSearchParams(window.location.search).get('token') || '';
}

export default function App() {
  const [currentView, setCurrentView] = useState<View>('dashboard');
  const [isSidebarCollapsed, setIsSidebarCollapsed] = useState(false);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authMode, setAuthMode] = useState<'login' | 'signup' | null>(null);
  const [authLink, setAuthLink] = useState(readAuthLink);
  const [invoiceToken, setInvoiceToken] = useState(readInvoiceLink);
  const [inviteToken, setInviteToken] = useState(readInviteLink);
  const [inviteInfo, setInviteInfo] = useState<InviteInfo | null>(null);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [inviteBusy, setInviteBusy] = useState(false);
  const acceptingInvite = useRef(false);
  const [booting, setBooting] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [profile, setProfile] = useState<Profile>(defaultProfile);
  const [clients, setClients] = useState<Client[]>([]);
  const [invoices, setInvoices] = useState<Invoice[]>([]);
  const [workspace, setWorkspace] = useState<WorkspaceInfo | null>(null);
  const [workspaces, setWorkspaces] = useState<WorkspaceInfo[]>([]);
  const [editingInvoice, setEditingInvoice] = useState<Invoice | null>(null);
  const skipProfileSave = useRef(true);
  const savingInvoice = useRef(false);

  const loadWorkspace = async (nextUser: AuthUser) => {
    const data = await api.bootstrap();
    skipProfileSave.current = true;
    setUser(nextUser);
    setProfile(data.profile);
    setClients(data.clients);
    setInvoices(data.invoices);
    setWorkspace(data.workspace);
    setWorkspaces(data.workspaces);
    setCurrentView('dashboard');
  };

  const refreshWorkspace = async () => {
    try {
      const data = await api.bootstrap();
      skipProfileSave.current = true;
      setProfile(data.profile);
      setClients(data.clients);
      setInvoices(data.invoices);
      setWorkspace(data.workspace);
      setWorkspaces(data.workspaces);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not refresh the workspace.');
    }
  };

  const switchWorkspace = async (ownerId: string) => {
    if (!workspace || ownerId === workspace.ownerId) return;
    try {
      await api.switchWorkspace(ownerId);
      window.location.reload();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not switch workspace.');
    }
  };

  useEffect(() => {
    if (!inviteToken || user || inviteInfo) return;
    let alive = true;
    setInviteError(null);
    api
      .getInvite(inviteToken)
      .then(({ invite }) => {
        if (alive) setInviteInfo(invite);
      })
      .catch((err) => {
        if (alive) {
          setInviteError(err instanceof Error ? err.message : 'This invitation is not available.');
        }
      });
    return () => {
      alive = false;
    };
  }, [inviteToken, user, inviteInfo]);

  useEffect(() => {
    if (!inviteToken || !user || acceptingInvite.current) return;
    let alive = true;
    acceptingInvite.current = true;
    setInviteBusy(true);
    setInviteError(null);
    (async () => {
      try {
        await api.acceptInvite(inviteToken);
        await loadWorkspace(user);
        if (!alive) return;
        window.history.replaceState({}, '', '/');
        setInviteToken(null);
        setInviteInfo(null);
      } catch (err) {
        if (alive) {
          setInviteError(
            err instanceof Error ? err.message : 'Could not join that workspace.',
          );
        }
      } finally {
        acceptingInvite.current = false;
        if (alive) setInviteBusy(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [inviteToken, user]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const { user: current } = await api.me();
        const data = await api.bootstrap();
        if (!alive) return;
        skipProfileSave.current = true;
        setUser(current);
        setProfile(data.profile);
        setClients(data.clients);
        setInvoices(data.invoices);
        setWorkspace(data.workspace);
        setWorkspaces(data.workspaces);
      } catch {
        if (alive) setUser(null);
      } finally {
        if (alive) setBooting(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  // Settings are auto-saved, but the first profile load must not write the
  // server's own data back. Only the workspace owner may change the profile.
  useEffect(() => {
    if (!user) return;
    if (workspace && workspace.role !== 'owner') return;
    if (skipProfileSave.current) {
      skipProfileSave.current = false;
      return;
    }
    const timer = window.setTimeout(() => {
      void api.saveProfile(profile).catch((err) => {
        setError(err instanceof Error ? err.message : 'Could not save settings.');
      });
    }, 700);
    return () => window.clearTimeout(timer);
  }, [profile, user, workspace]);

  const handleAuthenticated = async (nextUser: AuthUser) => {
    try {
      setError(null);
      if (inviteToken) {
        setUser(nextUser);
        setAuthMode(null);
        return;
      }
      await loadWorkspace(nextUser);
      setAuthMode(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load your workspace.');
    }
  };

  const resetWorkspace = () => {
    skipProfileSave.current = true;
    setUser(null);
    setAuthMode(null);
    setProfile(defaultProfile);
    setClients([]);
    setInvoices([]);
    setWorkspace(null);
    setWorkspaces([]);
    setCurrentView('dashboard');
  };

  const closeAuthLink = (kind: 'reset' | 'verify') => {
    window.history.replaceState({}, '', '/');
    setAuthLink(null);
    if (kind === 'reset') {
      resetWorkspace();
      setAuthMode('login');
    } else if (!user) {
      setAuthMode('login');
    } else {
      setUser({ ...user, emailVerified: true });
    }
  };

  const closeInvoiceLink = () => {
    window.history.replaceState({}, '', '/');
    setInvoiceToken(null);
  };

  const closeInviteLink = () => {
    window.history.replaceState({}, '', '/');
    setInviteToken(null);
    setInviteInfo(null);
    setInviteError(null);
    setAuthMode(null);
    if (user) void refreshWorkspace();
  };

  const logout = async () => {
    try {
      await api.logout();
    } finally {
      resetWorkspace();
    }
  };

  useEffect(() => {
    const handleUnauthorized = () => resetWorkspace();
    window.addEventListener('clarity:unauthorized', handleUnauthorized);
    return () => window.removeEventListener('clarity:unauthorized', handleUnauthorized);
  }, []);

  const exportData = () => {
    const payload = {
      version: 1,
      exportedAt: new Date().toISOString(),
      profile,
      clients,
      invoices,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `clarity-backup-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const handleCreateInvoice = () => {
    setEditingInvoice(null);
    setCurrentView('invoices');
  };

  const handleEditInvoice = (invoice: Invoice) => {
    setEditingInvoice(invoice);
    setCurrentView('invoices');
  };

  const handleSaveInvoice = async (invoice: Invoice) => {
    if (savingInvoice.current) return;
    savingInvoice.current = true;
    try {
      setError(null);
      const exists = invoices.some((item) => item.id === invoice.id);
      const result = exists ? await api.updateInvoice(invoice) : await api.createInvoice(invoice);
      setInvoices((prev) =>
        exists
          ? prev.map((item) => (item.id === result.invoice.id ? result.invoice : item))
          : [result.invoice, ...prev],
      );
      localStorage.removeItem('clarity_invoice_draft');
      setCurrentView('dashboard');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the invoice.');
    } finally {
      savingInvoice.current = false;
    }
  };

  const handleAddClient = async (input: Pick<Client, 'name' | 'email' | 'address'>) => {
    const result = await api.createClient(input);
    setClients((prev) => [...prev, result.client]);
    return result.client;
  };

  const handleUpdateClient = async (
    id: string,
    input: Pick<Client, 'name' | 'email' | 'address'>,
  ) => {
    const result = await api.updateClient(id, input);
    setClients((prev) => prev.map((client) => (client.id === id ? result.client : client)));
    return result.client;
  };

  const handleDeleteClient = async (id: string) => {
    await api.deleteClient(id);
    setClients((prev) => prev.filter((client) => client.id !== id));
  };

  const renderContent = () => {
    switch (currentView) {
      case 'dashboard':
        return (
          <Dashboard
            invoices={invoices}
            clients={clients}
            profile={profile}
            onNewInvoice={handleCreateInvoice}
            onEditInvoice={handleEditInvoice}
            onRecurrenceChanged={refreshWorkspace}
            canEdit={workspace?.role !== 'viewer'}
          />
        );
      case 'invoices':
        return (
          <InvoiceEditor
            profile={profile}
            setProfile={setProfile}
            clients={clients}
            existingInvoices={invoices}
            initialData={editingInvoice}
            onSave={handleSaveInvoice}
            onCancel={() => setCurrentView('dashboard')}
            onAddClient={handleAddClient}
          />
        );
      case 'clients':
        return (
          <ClientList
            clients={clients}
            onCreate={handleAddClient}
            onUpdate={handleUpdateClient}
            onDelete={handleDeleteClient}
            canEdit={workspace?.role !== 'viewer'}
          />
        );
      case 'team':
        return (
          <TeamPage
            workspace={workspace}
            workspaces={workspaces}
            onChanged={refreshWorkspace}
          />
        );
      case 'settings':
        return (
          <Settings
            profile={profile}
            setProfile={setProfile}
            canEditProfile={workspace?.role === 'owner'}
          />
        );
      case 'guide':
        return <Guide />;
      default:
        return <div>Not Found</div>;
    }
  };

  if (invoiceToken) {
    return <PublicInvoicePage token={invoiceToken} onClose={closeInvoiceLink} />;
  }

  if (authLink?.kind === 'reset') {
    return <ResetPasswordScreen token={authLink.token} onDone={() => closeAuthLink('reset')} />;
  }

  if (authLink?.kind === 'verify') {
    return <VerifyEmailScreen token={authLink.token} onDone={() => closeAuthLink('verify')} />;
  }

  if (inviteToken) {
    if (booting) {
      return <InviteStatus message="Checking your invitation…" />;
    }

    if (!user) {
      if (inviteError) {
        return <InviteErrorScreen message={inviteError} onBack={closeInviteLink} />;
      }
      if (!inviteInfo) {
        return <InviteStatus message="Checking your invitation…" />;
      }
      return (
        <AuthScreen
          initialMode="signup"
          initialEmail={inviteInfo.email}
          headingOverride="Join the workspace."
          subcopyOverride="Create your account with the invited email. The owner keeps control of branding and billing."
          banner={
            <div className="rounded-xl border border-lime-400/25 bg-lime-400/10 px-4 py-3 text-sm">
              <p className="font-medium text-lime-200">Join {inviteInfo.workspaceName}</p>
              <p className="mt-1 text-xs leading-relaxed text-lime-100/80">
                {inviteInfo.ownerName} invited{' '}
                <span className="font-mono">{inviteInfo.email}</span> as {inviteInfo.role}.
                Create an account with that email, or switch to sign in.
              </p>
            </div>
          }
          onBack={closeInviteLink}
          onAuthenticated={handleAuthenticated}
        />
      );
    }

    if (inviteError) {
      return (
        <InviteErrorScreen
          message={inviteError}
          action="Go to my dashboard"
          onBack={closeInviteLink}
        />
      );
    }

    return (
      <InviteStatus
        message={inviteBusy ? 'Joining the workspace…' : 'Preparing your invitation…'}
      />
    );
  }

  if (booting) {
    return (
      <div className="min-h-screen bg-slate-950 text-slate-300 flex items-center justify-center">
        <div className="flex items-center gap-3 text-sm">
          <div className="w-4 h-4 border-2 border-lime-400 border-t-transparent rounded-full animate-spin" />
          Loading your workspace…
        </div>
      </div>
    );
  }

  if (!user) {
    if (!authMode) {
      return (
        <LandingPage
          onSignIn={() => setAuthMode('login')}
          onStart={() => setAuthMode('signup')}
        />
      );
    }
    return (
      <AuthScreen
        initialMode={authMode}
        onBack={() => setAuthMode(null)}
        onAuthenticated={handleAuthenticated}
      />
    );
  }

  return (
    <div className="flex h-screen w-full bg-slate-950 text-slate-200 font-sans selection:bg-lime-500/30">
      <div className="fixed inset-0 bg-[radial-gradient(circle_at_top_right,_var(--tw-gradient-stops))] from-lime-900/10 via-slate-950/0 to-slate-950/0 pointer-events-none" />
      <div className="fixed inset-0 bg-[radial-gradient(circle_at_bottom_left,_var(--tw-gradient-stops))] from-blue-900/5 via-slate-950/0 to-slate-950/0 pointer-events-none" />

      {error && (
        <div className="fixed right-4 top-4 z-50 flex max-w-md items-start gap-3 rounded-xl border border-red-400/20 bg-red-950/90 px-4 py-3 text-sm text-red-200 shadow-xl">
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError(null)} className="text-red-300 hover:text-white">
            ×
          </button>
        </div>
      )}

      <aside
        className={`${isSidebarCollapsed ? 'w-20' : 'w-20 lg:w-64'} flex-shrink-0 flex flex-col justify-between sticky top-0 h-screen border-r border-white/5 bg-slate-900/50 backdrop-blur-xl z-20 transition-all duration-300 ease-in-out`}
      >
        <div>
          <div className={`h-20 flex items-center ${isSidebarCollapsed ? 'justify-center' : 'justify-center lg:justify-between lg:px-6'} border-b border-white/5 transition-all`}>
            <div className="flex items-center gap-4">
              <div className="w-8 h-8 rounded-lg bg-gradient-to-br from-lime-400 to-lime-600 flex items-center justify-center text-slate-950 font-bold shadow-[0_0_15px_rgba(132,204,22,0.5)] flex-shrink-0">
                C
              </div>
              {!isSidebarCollapsed && (
                <span className="hidden lg:block font-display font-semibold text-2xl tracking-wide text-white animate-in fade-in duration-300">Clarity</span>
              )}
            </div>

            <button
              onClick={() => setIsSidebarCollapsed(!isSidebarCollapsed)}
              className={`hidden lg:flex p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-white/5 transition-colors ${isSidebarCollapsed ? 'absolute -right-3 top-8 bg-slate-800 border border-white/10 shadow-lg' : ''}`}
            >
              {isSidebarCollapsed ? <ChevronRight size={14} /> : <ChevronLeft size={14} />}
            </button>
          </div>

          <nav className="p-4 space-y-2 mt-4">
            <NavItem active={currentView === 'dashboard'} onClick={() => setCurrentView('dashboard')} icon={<BarChart3 size={20} />} label="Dashboard" collapsed={isSidebarCollapsed} />
            {workspace?.role !== 'viewer' && (
              <NavItem active={currentView === 'invoices'} onClick={handleCreateInvoice} icon={<FileText size={20} />} label="New Invoice" collapsed={isSidebarCollapsed} />
            )}
            <NavItem active={currentView === 'clients'} onClick={() => setCurrentView('clients')} icon={<Users size={20} />} label="Clients" collapsed={isSidebarCollapsed} />
            <NavItem active={currentView === 'team'} onClick={() => setCurrentView('team')} icon={<UsersRound size={20} />} label="Team" collapsed={isSidebarCollapsed} />
            <NavItem active={currentView === 'settings'} onClick={() => setCurrentView('settings')} icon={<SettingsIcon size={20} />} label="Settings" collapsed={isSidebarCollapsed} />
            <NavItem active={currentView === 'guide'} onClick={() => setCurrentView('guide')} icon={<BookOpen size={20} />} label="How it works" collapsed={isSidebarCollapsed} />
          </nav>
        </div>

        <div className="p-4 border-t border-white/5 bg-white/[0.02] space-y-3">
          {workspaces.length > 1 && (
            <label className="hidden lg:block">
              <span className="text-[9px] font-medium uppercase tracking-[0.14em] text-slate-500">
                Workspace · {workspace?.role || 'owner'}
              </span>
              <select
                value={workspace?.ownerId || ''}
                onChange={(event) => void switchWorkspace(event.target.value)}
                className="mt-1.5 w-full rounded-lg border border-white/10 bg-slate-800 px-2 py-2 text-xs text-slate-200 outline-none focus:border-lime-400/50"
              >
                {workspaces.map((item) => (
                  <option key={item.ownerId} value={item.ownerId}>
                    {item.businessName} · {item.role}
                  </option>
                ))}
              </select>
            </label>
          )}
          <ThemeToggle compact={isSidebarCollapsed} />
          <div className={`flex ${isSidebarCollapsed ? 'justify-center' : 'gap-2'} transition-all`}>
            <button
              onClick={exportData}
              title="Export a JSON snapshot"
              className="flex-1 flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg text-[11px] font-medium text-slate-300 bg-white/5 hover:bg-white/10 transition-colors"
            >
              <Download size={13} /> {!isSidebarCollapsed && <span className="hidden lg:inline">Export</span>}
            </button>
            <button
              onClick={() => void logout()}
              title="Sign out"
              className="flex-1 flex items-center justify-center gap-1.5 px-2 py-2 rounded-lg text-[11px] font-medium text-slate-300 bg-white/5 hover:bg-white/10 transition-colors"
            >
              <LogOut size={13} /> {!isSidebarCollapsed && <span className="hidden lg:inline">Sign out</span>}
            </button>
          </div>
          <div className={`flex items-center ${isSidebarCollapsed ? 'justify-center' : 'gap-3'} transition-all`}>
            <div className="w-9 h-9 rounded-full bg-slate-800 border border-white/10 overflow-hidden ring-2 ring-transparent group-hover:ring-lime-500/50 transition-all flex-shrink-0">
              {profile.logoUrl ? (
                <img src={profile.logoUrl} alt="Profile" className="w-full h-full object-cover opacity-80 hover:opacity-100 transition-opacity" />
              ) : (
                <div className="w-full h-full flex items-center justify-center text-sm font-semibold text-slate-300">
                  {(profile.name?.trim().charAt(0) || user.email.charAt(0) || 'C').toUpperCase()}
                </div>
              )}
            </div>
            {!isSidebarCollapsed && (
              <div className="hidden lg:block text-sm overflow-hidden animate-in fade-in duration-300">
                <p className="font-medium text-slate-200 truncate max-w-[120px] font-display tracking-wide">{profile.name || 'Your business'}</p>
                <p className="text-slate-500 text-[10px] font-light tracking-wider truncate max-w-[120px]">{user.email}</p>
                <p className="text-[9px] font-medium uppercase tracking-[0.14em] text-lime-400/60">{workspace?.role || 'owner'}</p>
              </div>
            )}
          </div>
        </div>
      </aside>

      <main className="flex-1 overflow-y-auto relative z-10 scrollbar-thin scrollbar-thumb-slate-800 scrollbar-track-transparent">
        {user.emailVerified === false && <VerifyEmailBanner email={user.email} />}
        {renderContent()}
      </main>
    </div>
  );
}

const VerifyEmailBanner = ({ email }: { email: string }) => {
  const [status, setStatus] = useState<'idle' | 'sending' | 'sent' | 'error'>('idle');
  const [message, setMessage] = useState('');

  async function resend() {
    setStatus('sending');
    setMessage('');
    try {
      const result = await api.resendVerification();
      setStatus('sent');
      setMessage(result.sent === false ? 'The mail service is not configured yet.' : 'A fresh link is on its way.');
    } catch (err) {
      setStatus('error');
      setMessage(err instanceof Error ? err.message : 'Could not send the email.');
    }
  }

  return (
    <div className="mx-4 mt-4 flex flex-col gap-3 rounded-xl border border-amber-400/20 bg-amber-400/[0.06] px-4 py-3 sm:mx-6 sm:flex-row sm:items-center sm:justify-between lg:mx-8">
      <div>
        <p className="text-sm font-medium text-amber-200">Confirm your email address.</p>
        <p className="mt-1 text-xs leading-relaxed text-amber-200/60">
          We sent a link to <span className="font-mono">{email}</span>. It keeps password reset and invoice
          delivery reliable.
          {message && (
            <span role="status" aria-live="polite" className="ml-1 text-amber-100">
              {message}
            </span>
          )}
        </p>
      </div>
      <button
        type="button"
        onClick={() => void resend()}
        disabled={status === 'sending' || status === 'sent'}
        className="flex-shrink-0 rounded-lg border border-amber-300/30 px-3 py-2 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-300/10 disabled:opacity-50"
      >
        {status === 'sending' ? 'Sending…' : status === 'sent' ? 'Link sent' : 'Resend link'}
      </button>
    </div>
  );
};

const InviteStatus = ({ message }: { message: string }) => (
  <div className="flex min-h-screen items-center justify-center bg-slate-950 p-6 text-slate-300">
    <div className="flex items-center gap-3 text-sm">
      <div className="h-4 w-4 animate-spin rounded-full border-2 border-lime-400 border-t-transparent" />
      {message}
    </div>
  </div>
);

const InviteErrorScreen = ({
  message,
  action = 'Back to Clarity',
  onBack,
}: {
  message: string;
  action?: string;
  onBack: () => void;
}) => (
  <div className="flex min-h-screen items-center justify-center bg-slate-950 p-6 text-white">
    <div className="w-full max-w-md rounded-2xl border border-white/10 bg-white/[0.04] p-8 shadow-2xl backdrop-blur-xl">
      <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-lime-400 to-lime-600 font-bold text-slate-950">
        C
      </div>
      <h1 className="mt-6 font-display text-2xl font-semibold tracking-wide">
        That invitation did not work.
      </h1>
      <p className="mt-3 text-sm leading-relaxed text-slate-400">{message}</p>
      <p className="mt-3 text-xs leading-relaxed text-slate-500">
        Ask the workspace owner for a fresh invitation. Invitations expire after seven days and
        only work for the email address they were sent to.
      </p>
      <button
        type="button"
        onClick={onBack}
        className="mt-6 w-full rounded-xl bg-lime-400 px-4 py-3 text-sm font-semibold text-slate-950 transition-colors hover:bg-lime-300"
      >
        {action}
      </button>
    </div>
  </div>
);

const NavItem = ({ active, onClick, icon, label, collapsed }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string; collapsed: boolean }) => (
  <button
    onClick={onClick}
    className={`w-full flex items-center ${collapsed ? 'justify-center' : 'justify-center lg:justify-start'} gap-3 px-4 py-3 rounded-xl transition-all duration-300 group relative overflow-hidden ${active
      ? 'text-lime-400 bg-lime-400/10 shadow-[0_0_20px_rgba(132,204,22,0.1)] border border-lime-400/20'
      : 'text-slate-400 hover:text-slate-100 hover:bg-white/5 border border-transparent'
      }`}
    title={collapsed ? label : undefined}
  >
    {active && <div className="absolute left-0 top-0 bottom-0 w-1 bg-lime-400 rounded-r-full shadow-[0_0_10px_#84cc16]" />}
    <span className="relative z-10 transition-transform duration-300 group-hover:scale-110">{icon}</span>
    {!collapsed && (
      <span className={`hidden lg:block relative z-10 font-light tracking-wide animate-in fade-in slide-in-from-left-2 duration-300 ${active ? 'font-medium' : ''}`}>{label}</span>
    )}
  </button>
);
