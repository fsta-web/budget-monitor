import { Fragment, useEffect, useState } from 'react';
import { api, ApiError } from '../api';
import { MONTHS, PROJECT_STATUS, type Project, type ProjectChange, type ProjectInput, type ProjectStatus } from '../../shared/types';
import { usd2 } from '../format';
import { MoneyInput } from './Controls';
import { Icon } from './Icon';

export function StatusChip({ status }: { status: ProjectStatus }) {
  return <span className={`proj-status ${status.toLowerCase()}`}>{PROJECT_STATUS[status]}</span>;
}

const blank = (month: number): ProjectInput => ({ name: '', status: 'ON_PROGRESS', budget: 0, cost: 0, costMonth: month, remarks: '' });

/**
 * Project worklist of one work program. Changes save immediately; the program's realization is adjusted by the API,
 * and onMonths passes the new months back so the form stays in step.
 */
export function ProjectsSection({ programId, year, rkap, realization, editable, onMonths }: {
  programId: number; year: number; rkap: number; realization: number; editable: boolean;
  onMonths: (months: (number | null)[]) => void;
}) {
  const [list, setList] = useState<Project[] | null>(null);
  const [editing, setEditing] = useState<number | 'new' | null>(null);
  const [draft, setDraft] = useState<ProjectInput>(blank(1));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<Project[]>(`/api/work-programs/${programId}/projects`).then(setList).catch((e) => setError(e.message));
  }, [programId]);

  const now = new Date();
  const defaultMonth = year === now.getFullYear() ? now.getMonth() + 1 : year < now.getFullYear() ? 12 : 1;
  const startNew = () => { setDraft(blank(defaultMonth)); setEditing('new'); setError(''); };
  const startEdit = (p: Project) => { setDraft({ name: p.name, status: p.status, budget: p.budget, cost: p.cost, costMonth: p.costMonth, remarks: p.remarks }); setEditing(p.id); setError(''); };

  const save = async () => {
    setBusy(true); setError('');
    try {
      const r = editing === 'new'
        ? await api.post<ProjectChange>(`/api/work-programs/${programId}/projects`, draft)
        : await api.put<ProjectChange>(`/api/projects/${editing}`, draft);
      setList((l) => {
        const cur = l ?? [];
        return editing === 'new' ? [...cur, r.project!] : cur.map((x) => (x.id === r.project!.id ? r.project! : x));
      });
      onMonths(r.months);
      setEditing(null);
    } catch (e) {
      setError(e instanceof ApiError ? e.message : 'Could not save the project');
    } finally { setBusy(false); }
  };

  const remove = async (p: Project) => {
    if (!window.confirm(`Delete project "${p.name}"? Its cost (${usd2(p.cost)}) is taken out of ${MONTHS[p.costMonth - 1]} realization.`)) return;
    setBusy(true); setError('');
    try {
      const r = await api.del<ProjectChange>(`/api/projects/${p.id}`);
      setList((l) => (l ?? []).filter((x) => x.id !== p.id));
      onMonths(r.months);
    } catch (e) {
      setError((e as Error).message);
    } finally { setBusy(false); }
  };

  const items = list ?? [];
  const live = items.filter((p) => p.status !== 'CANCELLED');
  const allocated = live.reduce((a, p) => a + p.budget, 0);
  const cost = items.reduce((a, p) => a + p.cost, 0);
  const count = (s: ProjectStatus) => items.filter((p) => p.status === s).length;
  const warnings: string[] = [];
  if (allocated > rkap) warnings.push(`Project budgets (${usd2(allocated)}) are above the program's RKAP (${usd2(rkap)})`);
  items.filter((p) => p.cost > p.budget && p.budget > 0).forEach((p) => warnings.push(`"${p.name}": cost is above its budget`));

  const row = (
    <tr className="proj-edit">
      <td colSpan={7}>
        <div className="proj-form">
          <label className="field grow2"><span>Project name</span>
            <input autoFocus value={draft.name} maxLength={300} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="e.g. Pembuatan walkway area A" />
          </label>
          <label className="field"><span>Status</span>
            <select value={draft.status} onChange={(e) => setDraft({ ...draft, status: e.target.value as ProjectStatus })}>
              {(Object.keys(PROJECT_STATUS) as ProjectStatus[]).map((s) => <option key={s} value={s}>{PROJECT_STATUS[s]}</option>)}
            </select>
          </label>
          <label className="field"><span>Budget (USD)</span><MoneyInput value={draft.budget} onChange={(v) => setDraft({ ...draft, budget: v ?? 0 })} /></label>
          <label className="field"><span>Cost (USD)</span><MoneyInput value={draft.cost} onChange={(v) => setDraft({ ...draft, cost: v ?? 0 })} /></label>
          <label className="field"><span>Cost month</span>
            <select value={draft.costMonth} onChange={(e) => setDraft({ ...draft, costMonth: Number(e.target.value) })}>
              {MONTHS.map((m, i) => <option key={m} value={i + 1}>{m} {year}</option>)}
            </select>
          </label>
          <label className="field grow2"><span>Remarks</span>
            <input value={draft.remarks} maxLength={2000} onChange={(e) => setDraft({ ...draft, remarks: e.target.value })} />
          </label>
        </div>
        <div className="row gap end wrap">
          <span className="muted small grow">The cost is added to {MONTHS[draft.costMonth - 1]} {year} realization of this work program.</span>
          <button type="button" className="btn" onClick={() => setEditing(null)} disabled={busy}>Cancel</button>
          <button type="button" className="btn primary" onClick={save} disabled={busy || !draft.name.trim()}>{busy ? 'Saving…' : editing === 'new' ? 'Add project' : 'Save project'}</button>
        </div>
      </td>
    </tr>
  );

  return (
    <fieldset className="months projects">
      <legend>Projects (non-routine work)</legend>
      <div className="proj-summary num">
        <span><strong>{items.length}</strong> project{items.length === 1 ? '' : 's'}</span>
        {items.length > 0 && <span>{count('COMPLETED')} completed · {count('ON_PROGRESS')} on progress · {count('CANCELLED')} cancelled</span>}
        <span>Budget <strong>{usd2(allocated)}</strong> of RKAP {usd2(rkap)}</span>
        <span>Cost <strong>{usd2(cost)}</strong></span>
        <span className="muted">Realization {usd2(realization)} → {usd2(realization - cost)} not from projects</span>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {list === null ? <p className="muted small">Loading…</p> : (
        <div className="table-frame">
          <table className="table c compact">
            <thead>
              <tr><th className="c-no">No</th><th>Project</th><th>Status</th><th>Month</th><th className="r">Budget</th><th className="r">Cost</th><th /></tr>
            </thead>
            <tbody>
              {items.map((p, i) => editing === p.id ? <Fragment key={p.id}>{row}</Fragment> : (
                <tr key={p.id} className={p.status === 'CANCELLED' ? 'dim' : ''}>
                  <td className="c-no muted">{i + 1}</td>
                  <td className="wrap-text"><strong>{p.name}</strong>{p.remarks && <div className="muted small">{p.remarks}</div>}</td>
                  <td><StatusChip status={p.status} /></td>
                  <td>{MONTHS[p.costMonth - 1]}</td>
                  <td className="r">{usd2(p.budget)}</td>
                  <td className={p.budget > 0 && p.cost > p.budget ? 'r over-text' : 'r'}>{usd2(p.cost)}</td>
                  <td className="nowrap r">
                    {editable && (<>
                      <button type="button" className="link-button" onClick={() => startEdit(p)} disabled={busy || editing !== null}>Edit</button>
                      {' · '}
                      <button type="button" className="link-button danger" onClick={() => remove(p)} disabled={busy || editing !== null}>Delete</button>
                    </>)}
                  </td>
                </tr>
              ))}
              {editing === 'new' && row}
              {!items.length && editing === null && <tr><td colSpan={7} className="muted">No projects yet.</td></tr>}
            </tbody>
          </table>
        </div>
      )}
      {warnings.length > 0 && <ul className="warnings">{warnings.map((w) => <li key={w}><Icon name="alert" size={14} /> {w}</li>)}</ul>}
      {editable && editing === null && (
        <div className="row gap wrap">
          <button type="button" className="btn outline" onClick={startNew} disabled={busy}><Icon name="plus" /> Add project</button>
          <span className="muted small">Projects save straight away. Their cost is added to this program's realization in the month you choose, and taken out again if the project is deleted.</span>
        </div>
      )}
    </fieldset>
  );
}
