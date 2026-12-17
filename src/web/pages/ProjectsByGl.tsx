import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, qs } from '../api';
import { useApp } from '../state';
import { MONTHS, PROJECT_STATUS, type ProjectStatus, type ProjectsByGl } from '../../shared/types';
import { usd2 } from '../format';
import { YearSelect } from '../components/Controls';
import { StatusChip } from '../components/Projects';

type StatusFilter = 'ALL' | ProjectStatus;

export function ProjectsByGlPage() {
  const { meta, year, setYear } = useApp();
  const [dept, setDept] = useState<number | ''>('');
  const [status, setStatus] = useState<StatusFilter>('ALL');
  const [q, setQ] = useState('');
  const [data, setData] = useState<ProjectsByGl | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setData(null); setError('');
    api.get<ProjectsByGl>('/api/projects-by-gl' + qs({ year, departmentId: dept })).then(setData).catch((e) => setError(e.message));
  }, [year, dept]);

  const deptOf = (id: number) => meta.departments.find((d) => d.id === id);
  const s = q.trim().toLowerCase();

  // GL → programs → projects, after the status and search filters
  const tree = useMemo(() => {
    if (!data) return [];
    return data.glAccounts.map((g) => {
      const programs = data.programs.filter((p) => p.glCode === g.code).map((p) => {
        const all = data.projects.filter((x) => x.workProgramId === p.id);
        const projects = all.filter((x) => (status === 'ALL' || x.status === status) && (!s || x.name.toLowerCase().includes(s) || p.name.toLowerCase().includes(s) || x.remarks.toLowerCase().includes(s)));
        return { ...p, projects, total: all.length };
      }).filter((p) => (status === 'ALL' && !s) || p.projects.length > 0);
      const projects = programs.flatMap((p) => p.projects);
      return {
        gl: g, programs,
        budget: projects.filter((x) => x.status !== 'CANCELLED').reduce((a, x) => a + x.budget, 0),
        cost: projects.reduce((a, x) => a + x.cost, 0),
        counts: (Object.keys(PROJECT_STATUS) as ProjectStatus[]).map((k) => ({ k, n: projects.filter((x) => x.status === k).length })),
        rkap: programs.reduce((a, p) => a + p.rkap, 0),
      };
    }).filter((g) => g.programs.length > 0 || (status === 'ALL' && !s));
  }, [data, status, s]);

  return (
    <div className="page">
      <header className="page-head">
        <div><h1>Projects by GL account</h1><p className="muted">Non-routine projects, traced to their work program and GL account · USD</p></div>
        <div className="toolbar">
          <YearSelect value={year} onChange={setYear} />
          <label className="field inline"><span>Department</span>
            <select value={dept} onChange={(e) => setDept(e.target.value ? Number(e.target.value) : '')}>
              <option value="">All departments</option>
              {meta.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
            </select>
          </label>
          <label className="field inline"><span>Status</span>
            <select value={status} onChange={(e) => setStatus(e.target.value as StatusFilter)}>
              <option value="ALL">All statuses</option>
              {(Object.keys(PROJECT_STATUS) as ProjectStatus[]).map((k) => <option key={k} value={k}>{PROJECT_STATUS[k]}</option>)}
            </select>
          </label>
          <input className="search" type="search" placeholder="Search project or program…" aria-label="Search projects" value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
      </header>
      {error && <p className="error">{error}</p>}
      {!data ? <p className="muted">Loading…</p> : !tree.length ? (
        <section className="card"><p className="muted">{data.glAccounts.length ? 'Nothing matches these filters.' : 'No GL account has a project worklist yet. An admin can switch it on under GL accounts.'}</p></section>
      ) : tree.map((g) => (
        <section className="card gl-card" key={g.gl.code}>
          <div className="gl-head">
            <div>
              <h2><span className="num">{g.gl.code}</span> · {g.gl.name}</h2>
              <span className="muted small">{g.programs.length} work program{g.programs.length === 1 ? '' : 's'} · RKAP {usd2(g.rkap)}</span>
            </div>
            <div className="gl-totals num">
              <span>Project budget <strong>{usd2(g.budget)}</strong></span>
              <span>Cost <strong>{usd2(g.cost)}</strong></span>
              <span className="gl-counts">{g.counts.filter((c) => c.n).map((c) => <span key={c.k}><StatusChip status={c.k} /> {c.n}</span>)}</span>
            </div>
          </div>
          {g.programs.map((p) => {
            const d = deptOf(p.departmentId);
            return (
              <div className="gl-program" key={p.id}>
                <div className="row between wrap gap">
                  <Link className="b" to={`/work-programs?id=${p.id}`}>{p.name}</Link>
                  <span className="muted small num"><i className="dot sm" style={{ background: d?.color }} />{d?.name} · RKAP {usd2(p.rkap)} · Realization {usd2(p.realization)}</span>
                </div>
                {p.projects.length ? (
                  <div className="table-frame" style={{ ['--dept' as string]: d?.color ?? '#1D5FA8' }}>
                    <table className="table c compact">
                      <thead><tr><th>Project</th><th>Status</th><th>Month</th><th className="r">Budget</th><th className="r">Cost</th><th>Remarks</th></tr></thead>
                      <tbody>
                        {p.projects.map((x) => (
                          <tr key={x.id} className={x.status === 'CANCELLED' ? 'dim' : ''}>
                            <td className="wrap-text b">{x.name}</td>
                            <td><StatusChip status={x.status} /></td>
                            <td>{MONTHS[x.costMonth - 1]}</td>
                            <td className="r">{usd2(x.budget)}</td>
                            <td className={x.budget > 0 && x.cost > x.budget ? 'r over-text' : 'r'}>{usd2(x.cost)}</td>
                            <td className="wrap-text small muted">{x.remarks}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="muted small">No projects yet · <Link to={`/work-programs?id=${p.id}`}>add one</Link></p>}
              </div>
            );
          })}
        </section>
      ))}
    </div>
  );
}
