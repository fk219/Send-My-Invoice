import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  BarChart3,
  BookOpen,
  ChevronDown,
  Download,
  FileText,
  LogOut,
  Menu,
  Settings as SettingsIcon,
  Users,
  UsersRound,
  X,
} from 'lucide-react';
import ThemeToggle from './ThemeToggle';

type ShellWorkspace = {
  ownerId: string;
  businessName: string;
  role: string;
};

type ShellUser = {
  email: string;
  emailVerified?: boolean;
};

type ShellProfile = {
  name?: string;
  logoUrl?: string;
};

const TITLES: Record<string, string> = {
  dashboard: 'Dashboard',
  invoices: 'New invoice',
  clients: 'Clients',
  team: 'Team',
  settings: 'Settings',
  guide: 'How it works',
};

export function AppShell({
  user,
  profile,
  workspace,
  workspaces,
  activeView,
  canEdit,
  onNavigate,
  onNewInvoice,
  onSwitchWorkspace,
  onExport,
  onLogout,
  children,
}: {
  user: ShellUser;
  profile: ShellProfile;
  workspace: ShellWorkspace | null;
  workspaces: ShellWorkspace[];
  activeView: string;
  canEdit: boolean;
  onNavigate: (view: string) => void;
  onNewInvoice: () => void;
  onSwitchWorkspace: (ownerId: string) => void;
  onExport: () => void;
  onLogout: () => void;
  children: ReactNode;
}) {
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const displayName = profile.name?.trim() || 'Your business';
  const initial = (profile.name?.trim().charAt(0) || user.email.charAt(0) || 'C').toUpperCase();
  const role = workspace?.role || 'owner';
  const title = TITLES[activeView] || 'Dashboard';

  useEffect(() => {
    setDrawerOpen(false);
  }, [activeView]);

  useEffect(() => {
    if (!drawerOpen) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setDrawerOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => {
      document.body.style.overflow = previous;
      window.removeEventListener('keydown', onKey);
    };
  }, [drawerOpen]);

  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (event: MouseEvent) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenuOpen(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [menuOpen]);

  const nav = [
    { id: 'dashboard', label: 'Dashboard', icon: BarChart3 },
    ...(canEdit ? [{ id: 'invoices', label: 'New Invoice', icon: FileText }] : []),
    { id: 'clients', label: 'Clients', icon: Users },
    { id: 'team', label: 'Team', icon: UsersRound },
    { id: 'settings', label: 'Settings', icon: SettingsIcon },
    { id: 'guide', label: 'How it works', icon: BookOpen },
  ];

  function go(id: string) {
    if (id === 'invoices') onNewInvoice();
    else onNavigate(id);
  }

  return (
    <div className="cls-shell">
      <a className="cls-skip" href="#main">
        Skip to content
      </a>

      <button
        type="button"
        aria-label="Close menu"
        onClick={() => setDrawerOpen(false)}
        className={`cls-backdrop ${drawerOpen ? 'is-open' : ''}`}
      />

      <aside className={`cls-sidebar ${drawerOpen ? 'is-open' : ''}`} aria-label="Workspace">
        <div className="cls-brand">
          <button type="button" className="cls-brand-link" onClick={() => go('dashboard')}>
            <span className="cls-mark">C</span>
            <span>
              <strong>Clarity</strong>
              <small>Invoice workspace</small>
            </span>
          </button>
          <button
            type="button"
            onClick={() => setDrawerOpen(false)}
            className="cls-close"
            aria-label="Close menu"
          >
            <X size={18} />
          </button>
        </div>

        <nav className="cls-nav">
          <p className="cls-label">Workspace</p>
          <ul>
            {nav.map((item) => (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => go(item.id)}
                  aria-current={activeView === item.id ? 'page' : undefined}
                  className={activeView === item.id ? 'is-active' : ''}
                >
                  <item.icon size={16} />
                  <span>{item.label}</span>
                </button>
              </li>
            ))}
          </ul>

          {workspaces.length > 1 ? (
            <label className="cls-workspace-picker">
              <span className="cls-label">Workspace · {role}</span>
              <select
                value={workspace?.ownerId || ''}
                onChange={(event) => onSwitchWorkspace(event.target.value)}
              >
                {workspaces.map((item) => (
                  <option key={item.ownerId} value={item.ownerId}>
                    {item.businessName} · {item.role}
                  </option>
                ))}
              </select>
            </label>
          ) : null}

          <p className="cls-label cls-label-spaced">Account</p>
          <ul>
            <li>
              <button type="button" onClick={onExport}>
                <Download size={16} />
                <span>Export snapshot</span>
              </button>
            </li>
            <li>
              <button type="button" onClick={onLogout}>
                <LogOut size={16} />
                <span>Sign out</span>
              </button>
            </li>
          </ul>
        </nav>

        <div className="cls-account">
          <div className="cls-avatar">
            {profile.logoUrl ? (
              <img src={profile.logoUrl} alt="" />
            ) : (
              initial
            )}
          </div>
          <div className="cls-account-copy">
            <strong>{displayName}</strong>
            <span>{user.email}</span>
          </div>
          <span className={`cls-role ${role === 'owner' ? '' : 'is-muted'}`}>{role}</span>
        </div>
      </aside>

      <div className="cls-workspace">
        <header className="cls-header">
          <div className="cls-header-left">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              className="cls-menu"
              aria-label="Open menu"
            >
              <Menu size={20} />
            </button>
            <h1>{title}</h1>
          </div>
          <div className="cls-header-right">
            <ThemeToggle compact />
            <div className="cls-account-menu" ref={menuRef}>
              <button
                type="button"
                onClick={() => setMenuOpen((open) => !open)}
                className="cls-account-pill"
                aria-expanded={menuOpen}
                aria-label="Open account menu"
              >
                <span className="cls-avatar cls-avatar-sm">
                  {profile.logoUrl ? <img src={profile.logoUrl} alt="" /> : initial}
                </span>
                <span className="cls-account-name">{displayName}</span>
                <ChevronDown size={14} />
              </button>
              {menuOpen ? (
                <div className="cls-menu-popover">
                  <div className="cls-menu-meta">
                    <strong>{displayName}</strong>
                    <span>{user.email}</span>
                    <span className="cls-role">{role}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onExport();
                    }}
                  >
                    <Download size={15} /> Export snapshot
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      onLogout();
                    }}
                  >
                    <LogOut size={15} /> Sign out
                  </button>
                </div>
              ) : null}
            </div>
          </div>
        </header>
        <main id="main" className="cls-main">
          {children}
        </main>
      </div>
    </div>
  );
}
