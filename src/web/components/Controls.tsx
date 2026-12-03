import { useEffect, useState } from 'react';
import { useApp, yearOptions } from '../state';
import type { TypeFilter } from '../../shared/types';
import { parseAmount, pct, usd2 } from '../format';

export function YearSelect({ value, onChange, label = 'Budget year' }: { value: number; onChange: (y: number) => void; label?: string }) {
  const { meta } = useApp();
  return (
    <label className="field inline">
      <span>{label}</span>
      <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {yearOptions(meta, value).map((y) => <option key={y} value={y}>{y}</option>)}
      </select>
    </label>
  );
}

export function TypeChips({ value, onChange }: { value: TypeFilter; onChange: (t: TypeFilter) => void }) {
  const opts: { v: TypeFilter; label: string }[] = [{ v: 'ALL', label: 'OPEX + CAPEX' }, { v: 'OPEX', label: 'OPEX' }, { v: 'CAPEX', label: 'CAPEX' }];
  return (
    <div className="chips" role="group" aria-label="Type">
      {opts.map((o) => (
        <button key={o.v} type="button" aria-pressed={value === o.v} className={value === o.v ? 'chip on' : 'chip'} onClick={() => onChange(o.v)}>{o.label}</button>
      ))}
    </div>
  );
}

export function TypeBadge({ type }: { type: string }) {
  return <span className={type === 'CAPEX' ? 'badge capex' : 'badge opex'}>{type}</span>;
}

/** Amount input: shows 1,234.56 when not focused, plain number while typing. */
export function MoneyInput({ value, onChange, id, disabled, placeholder, invalid, ariaLabel }: {
  value: number | null; onChange: (v: number | null) => void; id?: string; disabled?: boolean; placeholder?: string; invalid?: boolean; ariaLabel?: string;
}) {
  const [focused, setFocused] = useState(false);
  const [text, setText] = useState(value == null ? '' : String(value));
  useEffect(() => { if (!focused) setText(value == null ? '' : String(value)); }, [value, focused]);
  const bad = invalid || (text !== '' && Number.isNaN(parseAmount(text)));
  return (
    <input
      id={id}
      aria-label={ariaLabel}
      className={bad ? 'num invalid' : 'num'}
      inputMode="decimal"
      autoComplete="off"
      disabled={disabled}
      placeholder={placeholder}
      value={focused ? text : value == null ? '' : usd2(value)}
      onFocus={(e) => { setFocused(true); setText(value == null ? '' : String(value)); requestAnimationFrame(() => e.target.select()); }}
      onBlur={() => setFocused(false)}
      onChange={(e) => {
        setText(e.target.value);
        const n = parseAmount(e.target.value);
        if (n === null) onChange(null);
        else if (!Number.isNaN(n)) onChange(Math.round(n * 100) / 100);
      }}
    />
  );
}

/** % of RKAP as a coloured chip: green up to 80 %, amber 80–100 %, red above 100 %. */
export function PctChip({ part, whole }: { part: number; whole: number }) {
  if (!whole) return <span className="muted">–</span>;
  const p = (part / whole) * 100;
  const cls = p > 100 ? 'pct-chip over' : p >= 80 ? 'pct-chip mid' : 'pct-chip ok';
  return <span className={cls} title={p > 100 ? 'Above RKAP' : p >= 80 ? '80–100% of RKAP' : 'Up to 80% of RKAP'}>{pct(part, whole)}</span>;
}
