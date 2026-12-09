import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from './auth/AuthContext.js';
import { navItemsFor } from './auth/permissions.js';
import { Icon, type IconName } from './components/Icon.js';
import { ThemeSwitch } from './components/ThemeSwitch.js';

const NAV_ICONS: Record<string, IconName> = {
  '/': 'overview',
  '/users': 'users',
  '/review': 'review',
  '/rewards': 'rewards',
  '/redemptions': 'redemptions',
  '/waitlist': 'waitlist',
  '/config': 'config',
  '/audit': 'audit',
};

function initials(email: string | undefined): string {
  if (!email) return '?';
  const name = email.split('@')[0] ?? '';
  const parts = name.split(/[._-]+/).filter(Boolean);
  return ((parts[0]?.[0] ?? '') + (parts[1]?.[0] ?? parts[0]?.[1] ?? '')).toUpperCase() || '?';
}

export function Layout() {
  const { user, logout } = useAuth();
  const location = useLocation();
  const items = navItemsFor(user?.role);
  const current =
    items.find((i) => (i.path === '/' ? location.pathname === '/' : location.pathname.startsWith(i.path)))?.label ??
    'Dashboard';
  const today = new Date().toLocaleDateString('en-IN', { weekday: 'long', month: 'short', day: 'numeric' });

  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-mark">
            <Icon name="leaf" size={20} />
          </div>
          <div>
            <div className="brand-name">
              Nourvana <b>Club</b>
            </div>
            <div className="brand-sub">Admin console</div>
          </div>
        </div>
        <nav aria-label="Main" className="nav">
          <div className="nav-label">Workspace</div>
          {items.map((item) => (
            <NavLink key={item.path} to={item.path} end={item.path === '/'}>
              <Icon name={NAV_ICONS[item.path] ?? 'overview'} />
              {item.label}
            </NavLink>
          ))}
        </nav>
        <div className="sidebar-footer">
          <div className="user-chip">
            <div className="avatar">{initials(user?.email)}</div>
            <div style={{ minWidth: 0 }}>
              <div className="email">{user?.email}</div>
              <div className="role">{user?.role?.replace("_", " ")}</div>
            </div>
          </div>
          <button type="button" className="logout" onClick={() => void logout()}>
            <Icon name="logout" size={16} />
            Log out
          </button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <div className="crumbs">
            Nourvana Club / <strong>{current}</strong>
          </div>
          <div className="topbar-meta">
            <span className="live-dot" aria-hidden="true" />
            {today}
            <ThemeSwitch />
          </div>
        </header>
        <main className="content">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
