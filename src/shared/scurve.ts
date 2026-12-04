// Simple S-curve maths for CAPEX programs (shared by the API and the web app).

/** "2026-07" style month keys from start to finish, inclusive. */
export function monthRange(start: string, finish: string): string[] {
  const [sy, sm] = start.split('-').map(Number);
  const [fy, fm] = finish.split('-').map(Number);
  const out: string[] = [];
  let y = sy, m = sm;
  while (y < fy || (y === fy && m <= fm)) {
    out.push(`${y}-${String(m).padStart(2, '0')}`);
    m++;
    if (m > 12) { m = 1; y++; }
    if (out.length > 240) break;
  }
  return out;
}

export const isMonthKey = (s: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(s);

const NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
/** "2026-07" → "Jul 26" */
export function monthLabel(key: string): string {
  const [y, m] = key.split('-').map(Number);
  return `${NAMES[m - 1]} ${String(y).slice(2)}`;
}

/**
 * Standard S-shaped plan: cumulative % at the end of each month.
 * Uses (1 - cos(pi·x)) / 2, which starts slow, peaks mid-project and finishes slow; the last month is 100 %.
 */
export function autoPlan(n: number): number[] {
  return Array.from({ length: n }, (_, i) => Math.round(((1 - Math.cos((Math.PI * (i + 1)) / n)) / 2) * 1000) / 10);
}

export interface CurveRow {
  month: string;
  plan: number;
  planManual: boolean;
  actual: number | null;
  /** cumulative cost % of the project budget; null after the last month with realization */
  cost: number | null;
}

/** Builds the curve rows: automatic plan with manual overrides, actual %, and cumulative cost %. */
export function buildCurve(opts: {
  start: string;
  finish: string;
  plan: Record<string, number>;
  actual: Record<string, number>;
  cost: Record<string, number>;
  budget: number;
}): CurveRow[] {
  const months = monthRange(opts.start, opts.finish);
  const auto = autoPlan(months.length);
  const costKeys = Object.keys(opts.cost).filter((k) => opts.cost[k] != null).sort();
  const lastCost = costKeys[costKeys.length - 1];
  // cost spent before the schedule starts still counts toward the cumulative line
  let cum = costKeys.filter((k) => k < opts.start).reduce((a, k) => a + opts.cost[k], 0);
  return months.map((m, i) => {
    cum += opts.cost[m] ?? 0;
    const manual = opts.plan[m];
    return {
      month: m,
      plan: manual != null ? manual : auto[i],
      planManual: manual != null,
      actual: opts.actual[m] ?? null,
      cost: lastCost && m <= lastCost && opts.budget > 0 ? Math.round((cum / opts.budget) * 1000) / 10 : null,
    };
  });
}

/** Progress status at the last month that has an actual %. */
export function curveStatus(rows: CurveRow[]): { month: string; plan: number; actual: number; deviation: number; label: 'Ahead' | 'On track' | 'Behind' } | null {
  const last = [...rows].reverse().find((r) => r.actual != null);
  if (!last || last.actual == null) return null;
  const deviation = Math.round((last.actual - last.plan) * 10) / 10;
  return { month: last.month, plan: last.plan, actual: last.actual, deviation, label: deviation > 5 ? 'Ahead' : deviation < -5 ? 'Behind' : 'On track' };
}
