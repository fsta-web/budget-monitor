import { useEffect, useState } from 'react';
import { api } from '../api';
import type { AuditRow } from '../../shared/types';
import { dateTime } from '../format';

const ACTION: Record<string, string> = {
  login: 'Signed in', login_failed: 'Wrong password', password_changed: 'Changed password', reset_password: 'Reset a password',
  create: 'Added', update: 'Changed', delete: 'Deleted', upload: 'Uploaded spreadsheet', export_pdf: 'Exported PDF report',
};
const ENTITY: Record<string, string> = { work_program: 'work program', user: 'user', gl_account: 'GL account', project: 'project', schedule: 'S-curve schedule' };

function describe(a: AuditRow): string {
  const d = a.detail as Record<string, unknown>;
  if (a.action === 'upload') {
    const up = (d.updated as string[] | undefined)?.length ?? 0;
    const cr = (d.created as string[] | undefined)?.length ?? 0;
    return `${d.department} ${d.year}: ${up} updated${cr ? `, ${cr} added` : ''}${d.unmatched ? `, ${d.unmatched} not matched` : ''}`;
  }
  if (a.action === 'export_pdf') return `${(d.departments as string[] | undefined)?.join(', ') ?? ''} ${d.year} (${(d.pages as string[] | undefined)?.join(', ') ?? ''})`;
  if (a.entity === 'work_program') {
    const name = (d.name as string) ?? ((d.snapshot as { name?: string })?.name ?? '');
    const changed = d.changed ? Object.keys(d.changed as object).map((k) => k.replace(/^m(\d+)$/, 'month $1')).join(', ') : '';
    return `${name}${changed ? ` (${changed})` : ''}`;
  }
  if (a.entity === 'project') {
    const snap = d.snapshot as { name?: string; cost?: number } | undefined;
    return `${d.project ?? snap?.name ?? ''} — in ${d.program ?? ''}${d.cost != null && typeof d.cost !== 'object' ? ` (cost ${d.cost}, month ${d.month})` : ''}`;
  }
  if (a.entity === 'gl_account') return a.entityId ?? '';
  if (a.entity === 'user' && a.action === 'create') return a.entityId ?? '';
  return '';
}

export function ActivityPage() {
  const [rows, setRows] = useState<AuditRow[] | null>(null);
  const [error, setError] = useState('');
  useEffect(() => { api.get<AuditRow[]>('/api/audit').then(setRows).catch((e) => setError(e.message)); }, []);
  return (
    <div className="page">
      <header className="page-head"><div><h1>Activity log</h1><p className="muted">The latest 300 changes and sign-ins.</p></div></header>
      {error && <p className="error">{error}</p>}
      <section className="card">
        <div className="table-wrap">
          <table className="table compact">
            <thead><tr><th>When</th><th>Who</th><th>What</th><th>Details</th></tr></thead>
            <tbody>
              {(rows ?? []).map((a) => (
                <tr key={a.id}>
                  <td className="nowrap muted small">{dateTime(a.at)}</td>
                  <td>{a.user ?? '–'}</td>
                  <td>{ACTION[a.action] ?? a.action} {a.action !== 'upload' && a.action !== 'export_pdf' && !a.action.startsWith('login') && a.action !== 'password_changed' ? ENTITY[a.entity] ?? a.entity : ''}</td>
                  <td className="small wrap-text">{describe(a)}</td>
                </tr>
              ))}
              {rows && !rows.length && <tr><td colSpan={4} className="muted">Nothing yet.</td></tr>}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
