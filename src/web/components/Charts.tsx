import { MONTHS } from '../../shared/types';
import { pct, short, usd0 } from '../format';

export interface Slice {
  key: string | number;
  label: string;
  value: number;
  color: string;
}

/** Pie chart; each slice is clickable when onSelect is given. */
export function Pie({ slices, size = 240, onSelect, label }: { slices: Slice[]; size?: number; onSelect?: (s: Slice) => void; label: string }) {
  const data = slices.filter((s) => s.value > 0);
  const total = data.reduce((a, s) => a + s.value, 0);
  const r = size / 2;
  const desc = `${label}: ` + data.map((s) => `${s.label} ${pct(s.value, total)}`).join(', ');
  if (total <= 0) {
    return (
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={`${label}: no data`}>
        <circle cx={r} cy={r} r={r - 1} fill="#EEF0F3" />
        <text x={r} y={r + 5} textAnchor="middle" fontSize="14" fill="#5B6474">No budget yet</text>
      </svg>
    );
  }
  let angle = -Math.PI / 2;
  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} role="img" aria-label={desc} className="pie">
      {data.map((s) => {
        const frac = s.value / total;
        const a0 = angle;
        const a1 = angle + frac * Math.PI * 2;
        angle = a1;
        const common = {
          fill: s.color,
          stroke: '#FFFFFF',
          strokeWidth: data.length > 1 ? 1.5 : 0,
          onClick: onSelect ? () => onSelect(s) : undefined,
          className: onSelect ? 'slice clickable' : 'slice',
        };
        const title = <title>{`${s.label}: ${usd0(s.value)} (${pct(s.value, total)})`}</title>;
        if (frac >= 0.9999) return <circle key={s.key} cx={r} cy={r} r={r - 1} {...common}>{title}</circle>;
        const x0 = r + (r - 1) * Math.cos(a0), y0 = r + (r - 1) * Math.sin(a0);
        const x1 = r + (r - 1) * Math.cos(a1), y1 = r + (r - 1) * Math.sin(a1);
        const large = a1 - a0 > Math.PI ? 1 : 0;
        return <path key={s.key} d={`M${r},${r} L${x0},${y0} A${r - 1},${r - 1} 0 ${large} 1 ${x1},${y1} Z`} {...common}>{title}</path>;
      })}
    </svg>
  );
}

/** Monthly realization bars with a dashed "RKAP ÷ 12" line. */
export function MonthlyBars({ months, monthlyPlan, color = '#1D5FA8' }: { months: (number | null)[]; monthlyPlan: number; color?: string }) {
  const max = Math.max(monthlyPlan, ...months.map((m) => m ?? 0), 1) * 1.1;
  const H = 180;
  return (
    <div className="mbars" role="img" aria-label={'Monthly realization: ' + months.map((m, i) => `${MONTHS[i]} ${m == null ? 'not entered' : usd0(m)}`).join(', ')}>
      <div className="mbars-plot" style={{ height: H }}>
        {monthlyPlan > 0 && <div className="mbars-plan" style={{ bottom: (monthlyPlan / max) * H }} title={`RKAP ÷ 12 = ${usd0(monthlyPlan)}`} />}
        {months.map((m, i) => (
          <div className="mbars-col" key={i}>
            <span className="mbars-val">{m == null ? '' : short(m)}</span>
            <div className="mbars-bar" style={{ height: m == null ? 0 : Math.max(1, (Math.max(m, 0) / max) * H), background: color }} title={`${MONTHS[i]}: ${m == null ? 'not entered' : usd0(m)}`} />
          </div>
        ))}
      </div>
      <div className="mbars-labels">{MONTHS.map((m) => <span key={m}>{m}</span>)}</div>
    </div>
  );
}

/** RKAP vs realization per budget year. */
export function YearBars({ years, color }: { years: { year: number; rkap: number; realization: number; lastMonth: number }[]; color: string }) {
  if (!years.length) return <p className="muted">No data yet.</p>;
  const max = Math.max(...years.map((y) => Math.max(y.rkap, y.realization)), 1) * 1.08;
  const H = 180;
  return (
    <div className="ybars">
      <div className="legend">
        <span><i style={{ background: '#C5D6EE' }} />RKAP</span>
        <span><i style={{ background: color }} />Realization</span>
      </div>
      <div className="ybars-plot" style={{ height: H }} role="img" aria-label={'RKAP vs realization per year: ' + years.map((y) => `${y.year} RKAP ${usd0(y.rkap)}, realization ${usd0(y.realization)}`).join('; ')}>
        {years.map((y) => (
          <div className="ybars-group" key={y.year}>
            <div className="ybars-bar" style={{ height: (y.rkap / max) * H, background: '#C5D6EE' }} title={`RKAP ${y.year}: ${usd0(y.rkap)}`}><span>{short(y.rkap)}</span></div>
            <div className="ybars-bar" style={{ height: (Math.max(y.realization, 0) / max) * H, background: color }} title={`Realization ${y.year}: ${usd0(y.realization)}`}><span>{short(y.realization)}</span></div>
          </div>
        ))}
      </div>
      <div className="ybars-labels">
        {years.map((y) => (
          <div key={y.year}>
            <strong>{y.year}</strong>
            <span>{pct(y.realization, y.rkap)} of RKAP{y.lastMonth > 0 && y.lastMonth < 12 ? ` · to ${MONTHS[y.lastMonth - 1]}` : ''}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

export function ProgressBar({ value, color }: { value: number; color: string }) {
  return (
    <span className="pbar" aria-hidden="true">
      <span style={{ width: `${Math.min(100, Math.max(0, value))}%`, background: value > 100 ? '#B42318' : color }} />
    </span>
  );
}
