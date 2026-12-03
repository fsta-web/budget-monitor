import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { api, qs } from '../api';
import { useApp } from '../state';
import type { DashboardData } from '../../shared/types';
import { pct, pctNum, throughLabel, usd0 } from '../format';
import { MonthlyBars, Pie, ProgressBar } from '../components/Charts';
import { TypeChips, YearSelect } from '../components/Controls';
import { Icon } from '../components/Icon';
import { ExportButton } from '../components/ExportDialog';
import { PctChip } from '../components/Controls';

export function DashboardPage() {
  const { meta, year, setYear, type, setType } = useApp();
  const [data, setData] = useState<DashboardData | null>(null);
  const [error, setError] = useState('');
  const nav = useNavigate();

  useEffect(() => {
    setError('');
    api.get<DashboardData>('/api/dashboard' + qs({ year, type })).then(setData).catch((e) => setError(e.message));
  }, [year, type]);

  const t = data?.totals;
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{meta.field.name} · Budget year {year}</h1>
          <p className="muted">{!data ? '…' : data.lastMonth ? `Realization ${throughLabel(data.lastMonth)}` : 'No realization entered yet'} · USD · % compared with RKAP</p>
        </div>
        <div className="toolbar">
          <YearSelect value={year} onChange={setYear} />
          <TypeChips value={type} onChange={setType} />
          <ExportButton departmentIds={meta.departments.map((d) => d.id)} />
        </div>
      </header>
      {error && <p className="error">{error}</p>}
      {!data || !t ? <p className="muted">Loading…</p> : (
        <>
          <section className="kpis">
            <Kpi label="RKAP" value={usd0(t.rkap)} sub={`${t.count} work programs`} />
            <Kpi label="WP&B" value={usd0(t.wpb)} sub={`${pct(t.wpb, t.rkap)} of RKAP`} />
            <Kpi label="Prognosis (full year)" value={usd0(t.prognosis)} sub={`${pct(t.prognosis, t.rkap)} of RKAP`} />
            <Kpi label={`Realization ${data.lastMonth ? throughLabel(data.lastMonth) : ''}`} value={usd0(t.realization)}
              sub={type === 'ALL' ? `OPEX ${usd0(t.opexRealization)} · CAPEX ${usd0(t.capexRealization)}` : `${type} only`} />
            <Kpi label="Absorption vs RKAP" value={pct(t.realization, t.rkap)} sub={`Remaining ${usd0(t.rkap - t.realization)}`} strong />
          </section>

          <section className="card split">
            <div className="pie-box">
              <h2>{meta.field.name} budget (RKAP) by department</h2>
              <Pie
                label={`${meta.field.name} RKAP by department`}
                slices={data.departments.map((d) => ({ key: d.id, label: d.name, value: d.rkap, color: d.color }))}
                onSelect={(s) => nav(`/departments/${s.key}`)}
              />
              <p className="muted small">Click a slice or a department to see its work programs</p>
            </div>
            <div className="table-frame grow">
              <table className="table c">
                <thead>
                  <tr>
                    <th>Department</th><th className="r">Share</th><th className="r">RKAP</th><th className="r">WP&amp;B</th>
                    <th className="r">Prognosis</th><th className="r">Realization</th><th className="r">% of RKAP</th>
                  </tr>
                </thead>
                <tbody>
                  {data.departments.map((d) => (
                    <tr key={d.id}>
                      <td>
                        <Link className="dept-link" to={`/departments/${d.id}`}>
                          <i className="dot" style={{ background: d.color }} />{d.name}
                          <span className="muted small">{d.count} WP</span>
                          <Icon name="next" size={14} />
                        </Link>
                      </td>
                      <td className="r muted">{pct(d.rkap, t.rkap)}</td>
                      <td className="r">{usd0(d.rkap)}</td>
                      <td className="r">{usd0(d.wpb)}</td>
                      <td className="r">{usd0(d.prognosis)}</td>
                      <td className="r b">{usd0(d.realization)}</td>
                      <td className="r"><span className="pcell"><ProgressBar value={pctNum(d.realization, d.rkap)} color={d.color} /><PctChip part={d.realization} whole={d.rkap} /></span></td>
                    </tr>
                  ))}
                </tbody>
                <tfoot>
                  <tr>
                    <td>{meta.field.name} total</td><td className="r">100%</td><td className="r">{usd0(t.rkap)}</td><td className="r">{usd0(t.wpb)}</td>
                    <td className="r">{usd0(t.prognosis)}</td><td className="r">{usd0(t.realization)}</td><td className="r">{pct(t.realization, t.rkap)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          </section>

          <section className="card">
            <h2>Monthly realization {year}</h2>
            <MonthlyBars months={data.months} monthlyPlan={t.rkap / 12} />
            <p className="muted small">Dashed line = RKAP ÷ 12 ({usd0(t.rkap / 12)})</p>
          </section>
        </>
      )}
    </div>
  );
}

export function Kpi({ label, value, sub, strong }: { label: string; value: string; sub?: string; strong?: boolean }) {
  return (
    <div className={strong ? 'kpi strong' : 'kpi'}>
      <span className="kpi-label">{label}</span>
      <span className="kpi-value num">{value}</span>
      {sub && <span className="kpi-sub">{sub}</span>}
    </div>
  );
}
