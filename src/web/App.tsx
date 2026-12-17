import { useEffect, useState } from 'react';
import { Navigate, NavLink, Route, Routes } from 'react-router-dom';
import { api, onAuthProblem } from './api';
import { AppProvider, useApp } from './state';
import type { Me } from '../shared/types';
import { LoginPage } from './pages/Login';
import { ChangePasswordPage } from './pages/ChangePassword';
import { DashboardPage } from './pages/Dashboard';
import { DepartmentPage } from './pages/Department';
import { WorkProgramsPage } from './pages/WorkPrograms';
import { UploadPage } from './pages/Upload';
import { UsersPage } from './pages/Users';
import { GlAccountsPage } from './pages/GlAccounts';
import { ActivityPage } from './pages/Activity';
import { ProjectsByGlPage } from './pages/ProjectsByGl';
import { Icon } from './components/Icon';

export function App() {
  // undefined = still checking the session; null = signed out
  const [me, setMe] = useState<Me | null | undefined>(undefined);

  useEffect(() => {
    api.get<Me>('/api/auth/me').then(setMe).catch(() => setMe(null));
    return onAuthProblem((e) => {
      if (e.status === 401) setMe(null);
      else if (e.code === 'MUST_CHANGE_PASSWORD') setMe((m) => (m ? { ...m, mustChangePassword: true } : m));
    });
  }, []);

  if (me === undefined) return <div className="center-page"><p className="muted">Loading…</p></div>;
  // Nothing but the sign-in page is shown until a session exists.
  if (me === null) return <LoginPage onSignedIn={setMe} />;
  if (me.mustChangePassword) return <ChangePasswordPage me={me} onDone={setMe} forced />;

  return (
    <AppProvider me={me} setMe={setMe}>
      <Shell />
    </AppProvider>
  );
}

function Shell() {
  const { me, setMe, meta } = useApp();
  const [menuOpen, setMenuOpen] = useState(false);
  const signOut = async () => {
    try { await api.post('/api/auth/logout'); } finally { setMe(null); }
  };
  const dept = meta.departments.find((d) => d.id === me.departmentId);
  const links: { to: string; label: string; icon: Parameters<typeof Icon>[0]['name']; admin?: boolean }[] = [
    { to: '/', label: 'Dashboard', icon: 'chart' },
    { to: '/work-programs', label: 'Work programs', icon: 'list' },
    { to: '/projects', label: 'Projects by GL', icon: 'folder' },
    { to: '/upload', label: 'Upload spreadsheet', icon: 'upload' },
    { to: '/gl-accounts', label: 'GL accounts', icon: 'book' },
    { to: '/users', label: 'Users', icon: 'users', admin: true },
    { to: '/activity', label: 'Activity log', icon: 'clock', admin: true },
  ];
  return (
    <div className="shell">
      <aside className="sidebar">
        <div className="brand">
          <span className="brand-mark" aria-hidden="true"><Icon name="chart" /></span>
          <span>
            <strong>Budget Monitor</strong>
            <small>{meta.field.name}</small>
          </span>
          <button className="menu-toggle" aria-label="Menu" aria-expanded={menuOpen} onClick={() => setMenuOpen((o) => !o)}>
            <Icon name="menu" />
          </button>
        </div>
        <nav className={menuOpen ? 'open' : ''} onClick={() => setMenuOpen(false)}>
          {links.filter((l) => !l.admin || me.role === 'admin').map((l) => (
            <NavLink key={l.to} to={l.to} end={l.to === '/'}>
              <Icon name={l.icon} /> {l.label}
            </NavLink>
          ))}
          <div className="sidebar-user">
            <span className="who">{me.displayName}</span>
            <span className="role">{me.role === 'admin' ? 'Admin' : me.role === 'editor' ? `Editor · ${dept?.name ?? ''}` : 'Viewer'}</span>
            <NavLink to="/account">Change password</NavLink>
            <button className="link-button" onClick={signOut}>Sign out</button>
          </div>
        </nav>
      </aside>
      <main className="content">
        <Routes>
          <Route path="/" element={<DashboardPage />} />
          <Route path="/departments/:id" element={<DepartmentPage />} />
          <Route path="/work-programs" element={<WorkProgramsPage />} />
          <Route path="/projects" element={<ProjectsByGlPage />} />
          <Route path="/upload" element={<UploadPage />} />
          <Route path="/gl-accounts" element={<GlAccountsPage />} />
          <Route path="/users" element={me.role === 'admin' ? <UsersPage /> : <Navigate to="/" />} />
          <Route path="/activity" element={me.role === 'admin' ? <ActivityPage /> : <Navigate to="/" />} />
          <Route path="/account" element={<ChangePasswordPage me={me} onDone={setMe} />} />
          <Route path="*" element={<Navigate to="/" />} />
        </Routes>
      </main>
    </div>
  );
}
