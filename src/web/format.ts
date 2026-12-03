import { MONTHS } from '../shared/types';

const f0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const f2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Whole dollars with thousands separators: 1,234,568 */
export const usd0 = (v: number | null | undefined) => (v == null ? '–' : f0.format(v));
/** Dollars and cents: 1,234,567.89 */
export const usd2 = (v: number | null | undefined) => (v == null ? '–' : f2.format(v));
/** Short form for chart labels: 1.2M, 950k */
export function short(v: number): string {
  const a = Math.abs(v);
  if (a >= 1e9) return (v / 1e9).toFixed(1) + 'B';
  if (a >= 1e6) return (v / 1e6).toFixed(a >= 1e7 ? 1 : 2) + 'M';
  if (a >= 1e3) return (v / 1e3).toFixed(0) + 'k';
  return f0.format(v);
}
export function pct(part: number, whole: number): string {
  if (!whole) return '–';
  return ((part / whole) * 100).toFixed(1) + '%';
}
export function pctNum(part: number, whole: number): number {
  return whole ? (part / whole) * 100 : 0;
}
export function throughLabel(lastMonth: number): string {
  return lastMonth ? `Jan–${MONTHS[lastMonth - 1]}` : 'none entered yet';
}
export function dateTime(iso: string): string {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? iso : d.toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
/** Parses "1,234.50" → 1234.5; "" → null; junk → NaN */
export function parseAmount(s: string): number | null {
  const t = s.replace(/[,\s$]/g, '');
  if (t === '' || t === '-') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}
