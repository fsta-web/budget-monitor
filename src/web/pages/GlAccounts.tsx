import { useState, type FormEvent } from 'react';
import { api, ApiError } from '../api';
import { useApp } from '../state';
import type { GlAccount } from '../../shared/types';
import { Icon } from '../components/Icon';

export function GlAccountsPage() {
  const { me, meta, reloadMeta } = useApp();
  const isAdmin = me.role === 'admin';
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<string | null>(null);
  const [editName, setEditName] = useState('');
  const [q, setQ] = useState('');

  const add = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      await api.post('/api/gl-accounts', { code, name });
      setCode(''); setName('');
      await reloadMeta();
    } catch (err) { setError(err instanceof ApiError ? err.message : 'Could not save'); }
  };
  const save = async (g: GlAccount, patch: Partial<GlAccount>) => {
    setError('');
    try {
      await api.put(`/api/gl-accounts/${encodeURIComponent(g.code)}`, { name: patch.name ?? g.name, active: patch.active ?? g.active, hasProjects: patch.hasProjects ?? g.hasProjects });
      setEditing(null);
      await reloadMeta();
    } catch (err) { setError(err instanceof ApiError ? err.message : 'Could not save'); }
  };

  const list = meta.glAccounts.filter((g) => !q || g.code.includes(q) || g.name.toLowerCase().includes(q.toLowerCase()));
  return (
    <div className="page">
      <header className="page-head"><div><h1>GL accounts</h1><p className="muted">Suggestions for the GL account field on each work program. “Project worklist” lets programs on that GL hold non-routine projects.</p></div></header>
      {isAdmin && (
        <form className="card row wrap gap end-items" onSubmit={add}>
          <label className="field inline"><span>GL code</span><input value={code} onChange={(e) => setCode(e.target.value)} required maxLength={40} placeholder="6110-2010" /></label>
          <label className="field inline grow"><span>Description</span><input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} placeholder="Well services" /></label>
          <button className="btn primary"><Icon name="plus" /> Add</button>
        </form>
      )}
      {error && <p className="error">{error}</p>}
      <section className="card">
        <input className="search" type="search" placeholder="Search…" aria-label="Search GL accounts" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="table-wrap">
          <table className="table">
            <thead><tr><th>Code</th><th>Description</th><th>Project worklist</th><th>Status</th>{isAdmin && <th />}</tr></thead>
            <tbody>
              {list.map((g) => (
                <tr key={g.code} className={g.active ? '' : 'dim'}>
                  <td className="b num">{g.code}</td>
                  <td>{editing === g.code ? <input value={editName} onChange={(e) => setEditName(e.target.value)} aria-label="Description" autoFocus /> : g.name}</td>
                  <td>
                    {isAdmin ? (
                      <label className="check small"><input type="checkbox" checked={g.hasProjects} onChange={(e) => save(g, { hasProjects: e.target.checked })} /> {g.hasProjects ? 'On' : 'Off'}</label>
                    ) : g.hasProjects ? 'On' : '–'}
                  </td>
                  <td>{g.active ? 'In use' : 'Hidden'}</td>
                  {isAdmin && (
                    <td className="nowrap">
                      {editing === g.code ? (
                        <><button className="link-button" onClick={() => save(g, { name: editName })}>Save</button> · <button className="link-button" onClick={() => setEditing(null)}>Cancel</button></>
                      ) : (
                        <><button className="link-button" onClick={() => { setEditing(g.code); setEditName(g.name); }}>Edit</button> · <button className="link-button" onClick={() => save(g, { active: !g.active })}>{g.active ? 'Hide' : 'Show'}</button></>
                      )}
                    </td>
                  )}
                </tr>
              ))}
              {!list.length && <tr><td colSpan={5} className="muted">No GL accounts yet.{isAdmin ? ' Add them above.' : ''}</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
