import { useMemo } from 'react';
import { autoPlan, buildCurve, curveStatus, monthLabel, monthRange, isMonthKey, type CurveRow } from '../../shared/scurve';
import type { CapexSchedule } from '../../shared/types';
import { usd0 } from '../format';
import { MoneyInput } from './Controls';

export interface ScheduleForm {
  start: string;
  finish: string;
  budget: number | null;
  plan: Record<string, number>;
  actual: Record<string, number>;
}

export const scheduleFormFrom = (s: CapexSchedule | null, year: number): ScheduleForm =>
  s ? { start: s.start, finish: s.finish, budget: s.budget, plan: { ...s.plan }, actual: { ...s.actual } }
    : { start: `${year}-01`, finish: `${year}-12`, budget: null, plan: {}, actual: {} };

const COLORS = { plan: '#5B6474', actual: '#1D5FA8', cost: '#E0892B' };

/** S-curve chart: plan (dashed), actual physical progress, cost absorption — all cumulative %. */
export function SCurveChart({ rows }: { rows: CurveRow[] }) {
  const W = 720, H = 250, L = 38, R = 26, T = 12, B = 30;
  const n = rows.length;
  const x = (i: number) => L + (n <= 1 ? (W - L - R) / 2 : (i * (W - L - R)) / (n - 1));
  const y = (v: number) => T + (1 - Math.min(Math.max(v, 0), 110) / 110) * (H - T - B);
  const path = (vals: (number | null)[]) => {
    let d = '';
    vals.forEach((v, i) => { if (v != null) d += `${d && vals[i - 1] != null ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)} `; });
    return d.trim();
  };
  const every = n > 36 ? 6 : n > 18 ? 3 : n > 12 ? 2 : 1;
  const desc = rows.map((r) => `${monthLabel(r.month)}: plan ${r.plan}%${r.actual != null ? `, actual ${r.actual}%` : ''}${r.cost != null ? `, cost ${r.cost}%` : ''}`).join('; ');
  return (
    <div className="scurve">
      <div className="legend">
        <span><i style={{ background: COLORS.plan }} />Plan</span>
        <span><i style={{ background: COLORS.actual }} />Actual (physical)</span>
        <span><i style={{ background: COLORS.cost }} />Cost (realization ÷ budget)</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`S-curve. ${desc}`} style={{ width: '100%', height: 'auto' }}>
        {[0, 25, 50, 75, 100].map((g) => (
          <g key={g}>
            <line x1={L} x2={W - R} y1={y(g)} y2={y(g)} stroke={g === 100 ? '#C9D1DC' : '#EEF0F3'} strokeWidth={1} />
            <text x={L - 6} y={y(g) + 4} textAnchor="end" fontSize="11" fill="#5B6474">{g}%</text>
          </g>
        ))}
        {rows.map((r, i) => (i % every === 0 || i === n - 1) && (
          <text key={r.month} x={x(i)} y={H - 10} textAnchor="middle" fontSize="11" fill="#5B6474">{monthLabel(r.month)}</text>
        ))}
        <path d={path(rows.map((r) => r.plan))} fill="none" stroke={COLORS.plan} strokeWidth={2} strokeDasharray="6 4" />
        <path d={path(rows.map((r) => r.cost))} fill="none" stroke={COLORS.cost} strokeWidth={2.2} />
        <path d={path(rows.map((r) => r.actual))} fill="none" stroke={COLORS.actual} strokeWidth={2.6} />
        {rows.map((r, i) => r.actual != null && <circle key={r.month} cx={x(i)} cy={y(r.actual)} r={3.2} fill={COLORS.actual}><title>{`${monthLabel(r.month)}: actual ${r.actual}% (plan ${r.plan}%)`}</title></circle>)}
      </svg>
    </div>
  );
}

const parsePct = (s: string): number | null | 'bad' => {
  const t = s.trim().replace('%', '').replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n * 10) / 10 : 'bad';
};

/** Schedule editor for one CAPEX program: months, project budget, plan overrides, actual %. */
export function ScheduleEditor({ value, onChange, cost, budgetDefault, linkedYears, disabled }: {
  value: ScheduleForm; onChange: (v: ScheduleForm) => void; cost: Record<string, number>; budgetDefault: number; linkedYears: number[]; disabled?: boolean;
}) {
  const valid = isMonthKey(value.start) && isMonthKey(value.finish) && value.finish >= value.start;
  const months = valid ? monthRange(value.start, value.finish) : [];
  const tooLong = months.length > 120;
  const budget = value.budget ?? budgetDefault;
  const rows = useMemo(
    () => (valid && !tooLong ? buildCurve({ start: value.start, finish: value.finish, plan: value.plan, actual: value.actual, cost, budget }) : []),
    [value, cost, budget, valid, tooLong],
  );
  const auto = useMemo(() => autoPlan(months.length), [months.length]);
  const status = curveStatus(rows);
  const decreasing = rows.some((r, i) => i > 0 && r.actual != null && rows.slice(0, i).some((p) => p.actual != null && p.actual > (r.actual as number)));

  const setPct = (kind: 'plan' | 'actual', m: string, text: string) => {
    const v = parsePct(text);
    if (v === 'bad') return;
    const next = { ...value[kind] };
    if (v === null) delete next[m]; else next[m] = v;
    onChange({ ...value, [kind]: next });
  };

  return (
    <fieldset className="months schedule" disabled={disabled}>
      <legend>Project schedule (S-curve)</legend>
      <div className="grid4">
        <label className="field"><span>Start month</span>
          <input type="month" value={value.start} placeholder="YYYY-MM" onChange={(e) => onChange({ ...value, start: e.target.value })} />
        </label>
        <label className="field"><span>Finish month</span>
          <input type="month" value={value.finish} placeholder="YYYY-MM" onChange={(e) => onChange({ ...value, finish: e.target.value })} />
        </label>
        <label className="field"><span>Project budget for cost % (USD)</span>
          <MoneyInput value={value.budget} onChange={(v) => onChange({ ...value, budget: v })} placeholder={usd0(budgetDefault)} />
        </label>
        <div className="field"><span>Status</span>
          {status ? (
            <span className={`status-pill ${status.label === 'Behind' ? 'over' : status.label === 'Ahead' ? 'ahead' : 'ok'}`}>
              {status.label} · {monthLabel(status.month)}: actual {status.actual}% vs plan {status.plan}% ({status.deviation > 0 ? '+' : ''}{status.deviation})
            </span>
          ) : <span className="muted small">Enter an actual % to see the status</span>}
        </div>
      </div>
      <p className="muted small">
        Empty budget = RKAP{linkedYears.length > 1 ? ` of all years with this WBS number (${linkedYears.join(', ')})` : ' of this program'}: {usd0(budgetDefault)}.
        {' '}For a project that runs over several years, use the same WBS number on each year's row so all its realization counts.
      </p>
      {!valid && <p className="error">Choose a start month and a finish month on or after it.</p>}
      {tooLong && <p className="error">A schedule can cover at most 10 years.</p>}
      {rows.length > 0 && (
        <>
          <SCurveChart rows={rows} />
          <div className="table-wrap">
            <table className="sgrid num">
              <thead>
                <tr><th>Cumulative %</th>{rows.map((r) => <th key={r.month}>{monthLabel(r.month)}</th>)}</tr>
              </thead>
              <tbody>
                <tr>
                  <th>Plan</th>
                  {rows.map((r, i) => (
                    <td key={r.month}>
                      <input aria-label={`Plan % ${monthLabel(r.month)}`} inputMode="decimal" className={r.planManual ? 'manual' : ''}
                        value={value.plan[r.month] ?? ''} placeholder={String(auto[i])} onChange={(e) => setPct('plan', r.month, e.target.value)} />
                    </td>
                  ))}
                </tr>
                <tr>
                  <th>Actual</th>
                  {rows.map((r) => (
                    <td key={r.month}>
                      <input aria-label={`Actual % ${monthLabel(r.month)}`} inputMode="decimal" value={value.actual[r.month] ?? ''} placeholder="–"
                        onChange={(e) => setPct('actual', r.month, e.target.value)} />
                    </td>
                  ))}
                </tr>
                <tr>
                  <th>Cost</th>
                  {rows.map((r) => <td key={r.month} className={r.cost != null && r.cost > 100 ? 'r over-text' : 'r muted'}>{r.cost != null ? r.cost.toFixed(1) : ''}</td>)}
                </tr>
              </tbody>
            </table>
          </div>
          <div className="row wrap gap between">
            <span className="muted small">Plan follows a standard S-curve; grey numbers are automatic — type over any month to change it. Actual = physical progress to the end of the month.</span>
            {Object.keys(value.plan).length > 0 && <button type="button" className="link-button" onClick={() => onChange({ ...value, plan: {} })}>Reset plan to automatic</button>}
          </div>
          {decreasing && <p className="warn-text small">Actual % goes down in a later month — check the numbers (they are cumulative).</p>}
        </>
      )}
    </fieldset>
  );
}
