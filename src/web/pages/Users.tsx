import { useEffect, useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import { useApp } from '../state';
import type { Role, UserRow } from '../../shared/types';
import { dateTime } from '../format';
import { Icon } from '../components/Icon';

/** Readable temporary password, e.g. "Kite-Mango-4827" */
function tempPassword(): string {
  const words = ['Amber', 'Brook', 'Cedar', 'Delta', 'Ember', 'Flint', 'Grove', 'Harbor', 'Indigo', 'Juniper', 'Kite', 'Lotus', 'Maple', 'Nova', 'Orbit', 'Pine', 'Quartz', 'River', 'Sierra', 'Tide', 'Umber', 'Vale', 'Willow', 'Zephyr'];
  const r = new Uint32Array(3);
  crypto.getRandomValues(r);
  return `${words[r[0] % words.length]}-${words[r[1] % words.length]}-${1000 + (r[2] % 9000)}`;
}

const ROLE_LABEL: Record<Role, string> = { admin: 'Admin', editor: 'Department editor', viewer: 'Viewer' };

export function UsersPage() {
  const { me, meta } = useApp();
  const [users, setUsers] = useState<UserRow[] | null>(null);
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<UserRow | 'new' | null>(null);
  const [shownPassword, setShownPassword] = useState<{ user: string; password: string } | null>(null);

  const load = () => api.get<UserRow[]>('/api/users').then(setUsers).catch((e) => setError(e.message));
  useEffect(() => { load(); }, []);

  const resetPassword = async (u: UserRow) => {
    if (!window.confirm(`Give ${u.displayName} a new temporary password? They will be signed out everywhere.`)) return;
    const password = tempPassword();
    try {
      await api.post(`/api/users/${u.id}/password`, { password });
      setShownPassword({ user: u.username, password });
      load();
    } catch (e) { setError((e as Error).message); }
  };

  const deptName = (id: number | null) => meta.departments.find((d) => d.id === id)?.name ?? '–';

  return (
    <div className="page">
      <header className="page-head">
        <div><h1>Users</h1><p className="muted">Each department enters its own data with its own account.</p></div>
        <button className="btn primary" onClick={() => setEditing('new')}><Icon name="plus" /> Add user</button>
      </header>
      {error && <p className="error">{error}</p>}
      {shownPassword && (
        <div className="note strong" role="status">
          Temporary password for <strong>{shownPassword.user}</strong>: <code className="pw">{shownPassword.password}</code>
          <span className="muted small"> — give it to the user privately. It is shown only now; they must change it at first sign-in.</span>
          <button className="link-button" onClick={() => setShownPassword(null)}>Hide</button>
        </div>
      )}
      {editing && (
        <UserForm
          user={editing === 'new' ? null : editing}
          isSelf={editing !== 'new' && editing.id === me.id}
          onClose={() => setEditing(null)}
          onSaved={(pw, username) => { setEditing(null); if (pw) setShownPassword({ user: username, password: pw }); load(); }}
        />
      )}
      <section className="card">
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Name</th><th>Username</th><th>Role</th><th>Department</th><th>Status</th><th>Created</th><th /></tr></thead>
            <tbody>
              {(users ?? []).map((u) => (
                <tr key={u.id} className={u.active ? '' : 'dim'}>
                  <td className="b">{u.displayName}{u.id === me.id ? ' (you)' : ''}</td>
                  <td>{u.username}</td>
                  <td>{ROLE_LABEL[u.role]}</td>
                  <td>{u.role === 'editor' ? deptName(u.departmentId) : u.departmentId ? deptName(u.departmentId) : '–'}</td>
                  <td>
                    {!u.active ? 'Disabled' : u.lockedUntil ? <span className="warn-text">Locked (wrong passwords)</span> : u.mustChangePassword ? 'Waiting for first sign-in' : 'Active'}
                  </td>
                  <td className="muted small">{dateTime(u.createdAt)}</td>
                  <td className="nowrap">
                    <button className="link-button" onClick={() => setEditing(u)}>Edit</button>
                    {' · '}
                    <button className="link-button" onClick={() => resetPassword(u)}>Reset password</button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}

function UserForm({ user, isSelf, onClose, onSaved }: { user: UserRow | null; isSelf: boolean; onClose: () => void; onSaved: (pw: string | null, username: string) => void }) {
  const { meta } = useApp();
  const [username, setUsername] = useState(user?.username ?? '');
  const [displayName, setDisplayName] = useState(user?.displayName ?? '');
  const [role, setRole] = useState<Role>(user?.role ?? 'editor');
  const [departmentId, setDepartmentId] = useState<number | ''>(user?.departmentId ?? meta.departments[0].id);
  const [active, setActive] = useState(user?.active ?? true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true); setError('');
    try {
      const body = { displayName, role, departmentId: role === 'editor' ? departmentId : departmentId || null, active };
      if (user) {
        await api.put(`/api/users/${user.id}`, body);
        onSaved(null, user.username);
      } else {
        const password = tempPassword();
        await api.post('/api/users', { ...body, username, password });
        onSaved(password, username.toLowerCase());
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Could not save');
    } finally { setBusy(false); }
  };

  return (
    <form className="card" onSubmit={submit}>
      <div className="row between"><h2>{user ? `Edit ${user.displayName}` : 'Add user'}</h2>
        <button type="button" className="icon-btn" aria-label="Close" onClick={onClose}><Icon name="x" /></button></div>
      <div className="grid4">
        <label className="field"><span>Username</span>
          <input value={username} onChange={(e) => setUsername(e.target.value)} disabled={!!user} required pattern="[A-Za-z0-9._\-]{3,60}" title="3–60 letters, numbers, dot, dash or underscore" placeholder="e.g. maintenance.planner" />
        </label>
        <label className="field"><span>Full name</span><input value={displayName} onChange={(e) => setDisplayName(e.target.value)} required maxLength={100} /></label>
        <label className="field"><span>Role</span>
          <select value={role} onChange={(e) => setRole(e.target.value as Role)} disabled={isSelf}>
            <option value="editor">Department editor (own department only)</option>
            <option value="viewer">Viewer (read only)</option>
            <option value="admin">Admin (everything)</option>
          </select>
        </label>
        <label className="field"><span>Department</span>
          <select value={departmentId} onChange={(e) => setDepartmentId(e.target.value ? Number(e.target.value) : '')}>
            {role !== 'editor' && <option value="">None</option>}
            {meta.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
      </div>
      {user && !isSelf && <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} /> Account active</label>}
      {!user && <p className="muted small">A temporary password is created and shown once after saving.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <div className="row gap end">
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={busy}>{busy ? 'Saving…' : 'Save'}</button>
      </div>
    </form>
  );
}
