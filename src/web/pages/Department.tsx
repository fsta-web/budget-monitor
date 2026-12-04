import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { api, qs } from '../api';
import { useApp } from '../state';
import { codeOf, type DepartmentSummary } from '../../shared/types';
import { pct, throughLabel, usd0, usd2 } from '../format';
import { Pie, YearBars, type Slice } from '../components/Charts';
import { PctChip, TypeBadge, TypeChips, YearSelect } from '../components/Controls';
import { Kpi } from './Dashboard';
import { Icon } from '../components/Icon';
import { ExportButton } from '../components/ExportDialog';

// Distinct colours for the work-program slices (largest first); the rest are grouped in grey.
const SLICE_COLORS = ['#1D5FA8', '#E0892B', '#2B9C8E', '#7A5AC2', '#D4A72C', '#5B95D9', '#B4537A', '#6E8B3D'];
const MAX_SLICES = 7;

export function DepartmentPage() {
  const { id } = useParams();
  const { meta, year, setYear, type, setType, canEdit } = useApp();
  const [data, setData] = useState<DepartmentSummary | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const nav = useNavigate();

  useEffect(() => {
    setError('');
    setData(null);
    api.get<DepartmentSummary>(`/api/departments/${id}/summary` + qs({ year, type })).then(setData).catch((e) => setError(e.message));
  }, [id, year, type]);

  const slices = useMemo<Slice[]>(() => {
    if (!data) return [];
    const sorted = [...data.programs].sort((a, b) => b.rkap - a.rkap).filter((p) => p.rkap > 0);
    const top: Slice[] = sorted.slice(0, MAX_SLICES).map((p, i) => ({ key: p.id, label: p.name, value: p.rkap, color: SLICE_COLORS[i % SLICE_COLORS.length] }));
    const rest = sorted.slice(MAX_SLICES);
    if (rest.length) top.push({ key: 'others', label: `${rest.length} other work programs`, value: rest.reduce((a, p) => a + p.rkap, 0), color: '#9AA3AF' });
    return top;
  }, [data]);

  const dept = meta.departments.find((d) => String(d.id) === id);
  const list = (data?.programs ?? []).filter((p) => !q || p.name.toLowerCase().includes(q.toLowerCase()) || (codeOf(p) ?? '').toLowerCase().includes(q.toLowerCase()));
  const t = data?.totals;

  return (
    <div className="page">
      <nav className="crumbs" aria-label="Breadcrumb"><Link to="/">{meta.field.name} dashboard</Link> / {dept?.name ?? 'Department'}</nav>
      <header className="page-head">
        <h1 className="with-dot"><i className="dot big" style={{ background: dept?.color }} />{dept?.name} · {year}</h1>
        <div className="toolbar">
          <YearSelect value={year} onChange={setYear} />
          <TypeChips value={type} onChange={setType} />
          {dept && <ExportButton departmentIds={[dept.id]} />}
          {dept && canEdit(dept.id) && (
            <Link className="btn primary" to={`/work-programs?new=1&departmentId=${dept.id}`}><Icon name="plus" /> Add work program</Link>
          )}
        </div>
      </header>
      {error && <p className="error">{error}</p>}
      {!data || !t ? <p className="muted">Loading…</p> : (
        <>
          <section className="kpis">
            <Kpi label="RKAP" value={usd0(t.rkap)} sub={`${pct(t.rkap, data.fieldRkap)} of ${meta.field.name}`} />
            <Kpi label="WP&B" value={usd0(t.wpb)} sub={`${pct(t.wpb, t.rkap)} of RKAP`} />
            <Kpi label="Prognosis (full year)" value={usd0(t.prognosis)} sub={`${pct(t.prognosis, t.rkap)} of RKAP`} />
            <Kpi label={`Realization ${data.lastMonth ? throughLabel(data.lastMonth) : ''}`} value={usd0(t.realization)} sub={`Remaining ${usd0(t.rkap - t.realization)}`} />
            <Kpi label="Absorption vs RKAP" value={pct(t.realization, t.rkap)} sub={`${t.count} work programs`} strong />
          </section>

          <section className="grid2">
            <div className="card">
              <h2>Budget composition (RKAP) by work program</h2>
              <div className="pie-row">
                <Pie size={210} label={`${dept?.name} RKAP by work program`} slices={slices}
                  onSelect={(s) => { if (s.key !== 'others') nav(`/work-programs?id=${s.key}`); }} />
                <ul className="legend-list">
                  {slices.map((s) => (
                    <li key={s.key}>
                      <i className="dot" style={{ background: s.color }} />
                      <span className="grow">{s.label}</span>
                      <span className="num b">{pct(s.value, t.rkap)}</span>
                    </li>
                  ))}
                  {!slices.length && <li className="muted">No RKAP entered for {year} yet.</li>}
                </ul>
              </div>
            </div>
            <div className="card">
              <h2>RKAP vs realization per year</h2>
              <YearBars years={data.yearly} color={dept?.color ?? '#1D5FA8'} />
              <p className="muted small">Each year shows its full RKAP and the realization entered so far. Earlier years appear once their data is uploaded.</p>
            </div>
          </section>

          <section className="card">
            <div className="row between wrap gap">
              <h2>Work programs · {dept?.name} ({data.programs.length}) <span className="muted small">click a name to {dept && canEdit(dept.id) ? 'edit' : 'view'}</span></h2>
              <input className="search" type="search" placeholder="Search name or GL…" aria-label="Search work programs" value={q} onChange={(e) => setQ(e.target.value)} />
            </div>
            <div className="table-frame" style={{ ['--dept' as string]: dept?.color ?? '#1D5FA8' }}>
              <table className="table c">
                <thead>
                  <tr>
                    <th className="c-no">No</th><th>Type</th><th>Work program</th><th>GL / WBS</th><th className="r">RKAP</th><th className="r">WP&amp;B</th>
                    <th className="r">Prognosis</th><th className="r">Realization</th><th className="r">% of RKAP</th><th>Remarks</th>
                  </tr>
                </thead>
                <tbody>
                  {list.map((p, i) => (
                    <tr key={p.id}>
                      <td className="c-no muted">{i + 1}</td>
                      <td><TypeBadge type={p.type} /></td>
                      <td className="wrap-text"><Link className="b" to={`/work-programs?id=${p.id}`} title={canEdit(p.departmentId) ? 'Edit' : 'View'}>{p.name}</Link></td>
                      <td className="muted">{codeOf(p) ?? '–'}</td>
                      <td className="r">{usd2(p.rkap)}</td>
                      <td className="r">{usd2(p.wpb)}</td>
                      <td className={p.prognosis > p.rkap ? 'r warn-text' : 'r'}>{usd2(p.prognosis)}</td>
                      <td className="r b">{usd2(p.realization)}</td>
                      <td className="r"><PctChip part={p.realization} whole={p.rkap} /></td>
                      <td className="muted small wrap-text">{p.remarks}</td>
                    </tr>
                  ))}
                  {!list.length && <tr><td colSpan={10} className="muted">No work programs.</td></tr>}
                </tbody>
                {list.length > 0 && (
                  <tfoot>
                    <tr>
                      <td /><td /><td>Total{q ? ` (${list.length} shown)` : ''}</td><td />
                      <td className="r">{usd2(list.reduce((a, p) => a + p.rkap, 0))}</td>
                      <td className="r">{usd2(list.reduce((a, p) => a + p.wpb, 0))}</td>
                      <td className="r">{usd2(list.reduce((a, p) => a + p.prognosis, 0))}</td>
                      <td className="r">{usd2(list.reduce((a, p) => a + p.realization, 0))}</td>
                      <td className="r">{pct(list.reduce((a, p) => a + p.realization, 0), list.reduce((a, p) => a + p.rkap, 0))}</td>
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
            </div>
          </section>
        </>
      )}
    </div>
  );
}
