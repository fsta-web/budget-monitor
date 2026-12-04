// Builds the A4-landscape PDF report in the browser (no data leaves the app).
import type { jsPDF as JsPDF } from 'jspdf';
import type { CellHookData, UserOptions } from 'jspdf-autotable';
import { MONTHS, codeOf, type DashboardData, type DepartmentSummary, type TypeFilter, type WorkProgram } from '../../shared/types';
import logoUrl from '../assets/report-logo.jpg';

export type SortKey = 'rkap' | 'name' | 'entered';

export interface ReportInput {
  fieldName: string;
  year: number;
  type: TypeFilter;
  printedBy: string;
  departments: DepartmentSummary[];
  /** Field-wide data; when given, a field summary page comes first. */
  field?: DashboardData;
  include: { overview: boolean; table: boolean; monthly: boolean };
  sort: SortKey;
}

type RGB = [number, number, number];
const INK: RGB = [23, 32, 51];
const INK2: RGB = [63, 71, 86];
const LINE: RGB = [207, 214, 223];
const GRID: RGB = [220, 227, 236];
const FRAME: RGB = [201, 214, 232];
const ZEBRA: RGB = [250, 251, 253];
const FOOT: RGB = [238, 243, 250];
const TEAL: RGB = [14, 107, 107];
const RED: RGB = [180, 35, 24];
const WARN: RGB = [180, 83, 9];
const SLICE_COLORS = ['#1D5FA8', '#E0892B', '#2B9C8E', '#7A5AC2', '#D4A72C', '#5B95D9', '#B4537A'];

const W = 841.89, H = 595.28, M = 36, TOP = 84, BOTTOM = 40;

const hex = (h: string): RGB => [parseInt(h.slice(1, 3), 16), parseInt(h.slice(3, 5), 16), parseInt(h.slice(5, 7), 16)];
const mix = (c: RGB, w: number, base: RGB = [255, 255, 255]): RGB => c.map((v, i) => Math.round(v * w + base[i] * (1 - w))) as RGB;
const f0 = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const f2 = new Intl.NumberFormat('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (a: number, b: number) => (b ? ((a / b) * 100).toFixed(1) + '%' : '-');
const short = (v: number) => (Math.abs(v) >= 1e6 ? (v / 1e6).toFixed(Math.abs(v) >= 1e7 ? 1 : 2) + 'M' : Math.abs(v) >= 1e3 ? Math.round(v / 1e3) + 'k' : f0.format(v));
const through = (m: number) => (m ? `Jan-${MONTHS[m - 1]}` : 'not entered yet');

/** Chip colours for % of RKAP: green up to 80 %, amber 80–100 %, red above 100 %. */
function chip(p: number): { bg: RGB; fg: RGB } {
  if (p > 100) return { bg: [253, 236, 234], fg: RED };
  if (p >= 80) return { bg: [255, 244, 224], fg: [138, 75, 15] };
  return { bg: [229, 243, 232], fg: [34, 98, 58] };
}

async function loadLogo(): Promise<{ data: string; w: number; h: number } | null> {
  try {
    const blob = await (await fetch(logoUrl)).blob();
    const data = await new Promise<string>((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result)); r.onerror = rej; r.readAsDataURL(blob); });
    const img = new Image();
    img.src = data;
    await img.decode();
    return { data, w: img.naturalWidth, h: img.naturalHeight };
  } catch {
    return null;
  }
}

function sortPrograms(p: WorkProgram[], sort: SortKey): WorkProgram[] {
  const a = [...p];
  if (sort === 'rkap') a.sort((x, y) => y.rkap - x.rkap || x.name.localeCompare(y.name));
  else if (sort === 'name') a.sort((x, y) => x.name.localeCompare(y.name));
  else a.sort((x, y) => x.id - y.id);
  return a;
}

export async function createReport(input: ReportInput): Promise<{ doc: JsPDF; fileName: string }> {
  const [{ jsPDF }, { autoTable }, logo] = await Promise.all([import('jspdf'), import('jspdf-autotable'), loadLogo()]);
  const doc = new jsPDF({ orientation: 'landscape', unit: 'pt', format: 'a4', compress: true });
  doc.setProperties({ title: `${input.fieldName} budget report ${input.year}`, subject: 'Confidential', creator: 'Budget Monitor' });

  const meta: Record<number, { title: string; sub: string }> = {};
  let current = { title: '', sub: '' };
  let first = true;
  const newPage = (title: string, sub: string) => {
    if (!first) doc.addPage();
    first = false;
    current = { title, sub };
    meta[doc.getNumberOfPages()] = current;
  };
  const typeLabel = input.type === 'ALL' ? 'OPEX + CAPEX' : input.type;
  const printed = new Date().toLocaleString('en-GB', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });

  // ---------- drawing helpers ----------
  const text = (s: string, x: number, y: number, size: number, opts: { bold?: boolean; color?: RGB; align?: 'left' | 'right' | 'center'; maxWidth?: number } = {}) => {
    doc.setFont('helvetica', opts.bold ? 'bold' : 'normal');
    doc.setFontSize(size);
    doc.setTextColor(...(opts.color ?? INK));
    doc.text(s, x, y, { align: opts.align ?? 'left', maxWidth: opts.maxWidth });
  };
  const fit = (s: string, width: number, size: number) => {
    doc.setFontSize(size);
    if (doc.getTextWidth(s) <= width) return s;
    let t = s;
    while (t.length > 1 && doc.getTextWidth(t + '...') > width) t = t.slice(0, -1);
    return t + '...';
  };
  const card = (x: number, y: number, w: number, h: number, title?: string) => {
    doc.setDrawColor(...LINE);
    doc.setLineWidth(0.8);
    doc.roundedRect(x, y, w, h, 4, 4, 'S');
    if (title) text(title, x + 12, y + 18, 10, { bold: true });
  };
  const kpis = (y: number, items: { label: string; value: string; sub: string; strong?: boolean }[]) => {
    const gap = 8, w = (W - 2 * M - gap * (items.length - 1)) / items.length, h = 48;
    items.forEach((k, i) => {
      const x = M + i * (w + gap);
      if (k.strong) { doc.setFillColor(231, 241, 241); doc.roundedRect(x, y, w, h, 4, 4, 'F'); }
      doc.setDrawColor(...LINE); doc.setLineWidth(0.8); doc.roundedRect(x, y, w, h, 4, 4, 'S');
      text(k.label, x + 9, y + 13, 7.5, { bold: true, color: INK2 });
      text(k.value, x + 9, y + 30, 13.5, { bold: true, color: k.strong ? TEAL : INK });
      text(fit(k.sub, w - 18, 7.5), x + 9, y + 41, 7.5, { color: INK2 });
    });
    return y + h;
  };
  const pie = (cx: number, cy: number, r: number, slices: { value: number; color: string }[]) => {
    const data = slices.filter((s) => s.value > 0);
    const total = data.reduce((a, s) => a + s.value, 0);
    if (total <= 0) {
      doc.setFillColor(238, 240, 243); doc.circle(cx, cy, r, 'F');
      text('No budget', cx, cy + 3, 8, { color: INK2, align: 'center' });
      return;
    }
    let a0 = -Math.PI / 2;
    const bounds: number[] = [];
    for (const s of data) {
      const a1 = a0 + (s.value / total) * Math.PI * 2;
      doc.setFillColor(...hex(s.color));
      if (data.length === 1) doc.circle(cx, cy, r, 'F');
      else {
        const pts: [number, number][] = [[cx, cy]];
        const steps = Math.max(2, Math.ceil(((a1 - a0) * 180) / Math.PI / 2));
        for (let i = 0; i <= steps; i++) { const a = a0 + ((a1 - a0) * i) / steps; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); }
        const deltas = pts.slice(1).map((p, i) => [p[0] - pts[i][0], p[1] - pts[i][1]]);
        doc.lines(deltas, cx, cy, [1, 1], 'F', true);
      }
      bounds.push(a0);
      a0 = a1;
    }
    if (data.length > 1) {
      doc.setDrawColor(255, 255, 255); doc.setLineWidth(1);
      for (const a of bounds) doc.line(cx, cy, cx + r * Math.cos(a), cy + r * Math.sin(a));
    }
  };
  /** Legend rows; long names wrap onto a second line. */
  const legend = (x: number, y: number, w: number, items: { name: string; color: string; value: string }[], step = 17) => {
    let yy = y;
    for (const it of items) {
      doc.setFont('helvetica', 'normal'); doc.setFontSize(8);
      let lines = doc.splitTextToSize(it.name, w - 56) as string[];
      if (lines.length > 2) lines = [lines[0], fit(lines.slice(1).join(' '), w - 56, 8)];
      doc.setFillColor(...hex(it.color)); doc.rect(x, yy - 6.5, 7, 7, 'F');
      lines.forEach((l, i) => text(l, x + 12, yy + i * 9.5, 8));
      text(it.value, x + w, yy, 8, { bold: true, align: 'right' });
      yy += step + (lines.length - 1) * 9.5;
    }
  };
  const monthBars = (x: number, y: number, w: number, h: number, months: (number | null)[], plan: number, color: string) => {
    const max = Math.max(plan, ...months.map((m) => m ?? 0), 1) * 1.15;
    const base = y + h - 14, plotH = h - 30, colW = w / 12;
    months.forEach((m, i) => {
      const cx = x + colW * i;
      if (m != null && m > 0) {
        const bh = (m / max) * plotH;
        doc.setFillColor(...hex(color)); doc.rect(cx + colW * 0.18, base - bh, colW * 0.64, bh, 'F');
        text(short(m), cx + colW / 2, base - bh - 3, 6.5, { align: 'center', color: INK2 });
      }
      text(MONTHS[i], cx + colW / 2, base + 10, 7.5, { align: 'center', color: INK2 });
    });
    doc.setDrawColor(140, 149, 163); doc.setLineWidth(0.6); doc.line(x, base, x + w, base);
    if (plan > 0) {
      const py = base - (plan / max) * plotH;
      doc.setDrawColor(...WARN); doc.setLineWidth(1); doc.setLineDashPattern([3, 2], 0); doc.line(x, py, x + w, py); doc.setLineDashPattern([], 0);
    }
  };
  const yearBars = (x: number, y: number, w: number, h: number, years: DepartmentSummary['yearly'], color: string) => {
    if (!years.length) { text('No data yet', x + w / 2, y + h / 2, 8, { align: 'center', color: INK2 }); return; }
    const max = Math.max(...years.map((v) => Math.max(v.rkap, v.realization)), 1) * 1.15;
    const base = y + h - 24, plotH = h - 40, colW = w / years.length, bw = Math.min(34, colW * 0.3);
    years.forEach((v, i) => {
      const cx = x + colW * i + colW / 2;
      const hr = (v.rkap / max) * plotH, ha = (Math.max(v.realization, 0) / max) * plotH;
      doc.setFillColor(185, 204, 230); doc.rect(cx - bw - 2, base - hr, bw, hr, 'F');
      doc.setFillColor(...hex(color)); doc.rect(cx + 2, base - ha, bw, ha, 'F');
      text(short(v.rkap), cx - bw / 2 - 2, base - hr - 3, 6.5, { align: 'center', color: INK2 });
      text(short(v.realization), cx + bw / 2 + 2, base - ha - 3, 6.5, { align: 'center', color: INK2 });
      text(String(v.year), cx, base + 11, 8, { align: 'center', bold: true });
      text(`${pct(v.realization, v.rkap)} of RKAP${v.lastMonth > 0 && v.lastMonth < 12 ? ' (to ' + MONTHS[v.lastMonth - 1] + ')' : ''}`, cx, base + 21, 7, { align: 'center', color: INK2 });
    });
    doc.setDrawColor(140, 149, 163); doc.setLineWidth(0.6); doc.line(x, base, x + w, base);
    doc.setFillColor(185, 204, 230); doc.rect(x + w - 120, y - 9, 7, 7, 'F'); text('RKAP', x + w - 110, y - 3, 7.5, { color: INK2 });
    doc.setFillColor(...hex(color)); doc.rect(x + w - 70, y - 9, 7, 7, 'F'); text('Realization', x + w - 60, y - 3, 7.5, { color: INK2 });
  };

  /** Style C table: department-tinted header, soft grid, zebra rows, % of RKAP chip. */
  const table = (opts: UserOptions & { tint: string; chipCol?: number; warnCol?: { col: number; over: (row: number) => boolean }; chipPct?: (row: number) => number }) => {
    const t = hex(opts.tint);
    const { tint: _tint, chipCol, warnCol, chipPct, ...rest } = opts;
    void _tint;
    autoTable(doc, {
      theme: 'grid',
      margin: { top: TOP, bottom: BOTTOM, left: M, right: M },
      showHead: 'everyPage',
      showFoot: 'lastPage',
      tableLineColor: FRAME,
      tableLineWidth: 0.8,
      styles: { font: 'helvetica', fontSize: 8, textColor: INK, lineColor: GRID, lineWidth: 0.5, cellPadding: { top: 3.2, bottom: 3.2, left: 4, right: 4 }, valign: 'middle', overflow: 'linebreak' },
      headStyles: { fillColor: mix(t, 0.15), textColor: mix(t, 0.75, [0, 0, 0]), fontStyle: 'bold', lineColor: FRAME, lineWidth: 0.6 },
      footStyles: { fillColor: FOOT, textColor: INK, fontStyle: 'bold', lineColor: FRAME, lineWidth: 0.6 },
      alternateRowStyles: { fillColor: ZEBRA },
      bodyStyles: { fillColor: [255, 255, 255] },
      didParseCell: (d: CellHookData) => {
        const cs = (rest.columnStyles as Record<number, { halign?: 'left' | 'right' | 'center' }> | undefined)?.[d.column.index];
        if (d.section !== 'body') { if (cs?.halign) d.cell.styles.halign = cs.halign; return; }
        if (warnCol && d.column.index === warnCol.col && warnCol.over(d.row.index)) d.cell.styles.textColor = WARN;
        if (chipCol != null && chipPct && d.column.index === chipCol) {
          d.cell.styles.textColor = chip(chipPct(d.row.index)).fg;
          d.cell.styles.fontStyle = 'bold';
        }
      },
      didDrawCell: (d: CellHookData) => {
        if (d.section !== 'body' || chipCol == null || !chipPct || d.column.index !== chipCol) return;
        const raw = String(d.cell.raw ?? '');
        if (!raw || raw === '-') return;
        const c = chip(chipPct(d.row.index));
        doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
        const tw = doc.getTextWidth(raw);
        const right = d.cell.x + d.cell.width - 4;
        doc.setFillColor(...c.bg);
        doc.roundedRect(right - tw - 5, d.cell.y + d.cell.height / 2 - 6, tw + 9, 12, 5.5, 5.5, 'F');
        doc.setTextColor(...c.fg);
        doc.text(raw, right - 0.5, d.cell.y + d.cell.height / 2, { align: 'right', baseline: 'middle' });
      },
      didDrawPage: () => { meta[doc.getNumberOfPages()] = current; },
      ...rest,
    });
  };

  // ---------- pages ----------
  if (input.field) {
    const f = input.field;
    const t = f.totals;
    newPage(`${input.fieldName} · Budget Year ${input.year} · Summary`, `${typeLabel} · Realization ${through(f.lastMonth)} · USD · % compared with RKAP`);
    let y = kpis(TOP, [
      { label: 'RKAP', value: f0.format(t.rkap), sub: `${t.count} work programs` },
      { label: 'WP&B', value: f0.format(t.wpb), sub: `${pct(t.wpb, t.rkap)} of RKAP` },
      { label: 'Prognosis (full year)', value: f0.format(t.prognosis), sub: `${pct(t.prognosis, t.rkap)} of RKAP` },
      { label: `Realization ${through(f.lastMonth)}`, value: f0.format(t.realization), sub: `OPEX ${f0.format(t.opexRealization)} · CAPEX ${f0.format(t.capexRealization)}` },
      { label: 'Absorption vs RKAP', value: pct(t.realization, t.rkap), sub: `Remaining ${f0.format(t.rkap - t.realization)}`, strong: true },
    ]) + 12;
    const leftW = 300;
    card(M, y, leftW, H - BOTTOM - y, `${input.fieldName} budget (RKAP) by department`);
    pie(M + leftW / 2, y + 115, 82, f.departments.map((d) => ({ value: d.rkap, color: d.color })));
    legend(M + 20, y + 222, leftW - 40, f.departments.map((d) => ({ name: d.name, color: d.color, value: pct(d.rkap, t.rkap) })), 18);
    const rx = M + leftW + 12, rw = W - M - rx;
    table({
      tint: '#1D5FA8', startY: y, margin: { top: TOP, bottom: BOTTOM, left: rx, right: M },
      head: [['Department', 'Share', 'RKAP', 'WP&B', 'Prognosis', 'Realization', '% RKAP']],
      body: f.departments.map((d) => [d.name, pct(d.rkap, t.rkap), f0.format(d.rkap), f0.format(d.wpb), f0.format(d.prognosis), f0.format(d.realization), pct(d.realization, d.rkap)]),
      foot: [[`${input.fieldName} total`, '100%', f0.format(t.rkap), f0.format(t.wpb), f0.format(t.prognosis), f0.format(t.realization), pct(t.realization, t.rkap)]],
      columnStyles: { 0: { cellWidth: 'auto' }, 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' }, 5: { halign: 'right' }, 6: { halign: 'right', cellWidth: 52 } },
      chipCol: 6, chipPct: (r) => { const d = f.departments[r]; return d.rkap ? (d.realization / d.rkap) * 100 : 0; },
    });
    const ty = ((doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY) + 12;
    card(rx, ty, rw, H - BOTTOM - ty, `Monthly realization ${input.year}`);
    text(`dashed line = RKAP / 12 (${f0.format(t.rkap / 12)})`, rx + rw - 12, ty + 18, 7.5, { align: 'right', color: INK2 });
    monthBars(rx + 14, ty + 26, rw - 28, H - BOTTOM - ty - 32, f.months, t.rkap / 12, '#1D5FA8');
  }

  for (const s of input.departments) {
    const d = s.department;
    const programs = sortPrograms(s.programs, input.sort);
    const t = s.totals;
    const head = `${d.name} Department · Budget Year ${input.year}`;
    const sub = `${typeLabel} · Realization ${through(s.lastMonth)} · USD · % compared with RKAP`;

    if (input.include.overview) {
      newPage(head, sub);
      let y = kpis(TOP, [
        { label: 'RKAP', value: f0.format(t.rkap), sub: `${pct(t.rkap, s.fieldRkap)} of ${input.fieldName} RKAP` },
        { label: 'WP&B', value: f0.format(t.wpb), sub: `${pct(t.wpb, t.rkap)} of RKAP` },
        { label: 'Prognosis (full year)', value: f0.format(t.prognosis), sub: `${pct(t.prognosis, t.rkap)} of RKAP` },
        { label: `Realization ${through(s.lastMonth)}`, value: f0.format(t.realization), sub: `Remaining ${f0.format(t.rkap - t.realization)}` },
        { label: 'Absorption vs RKAP', value: pct(t.realization, t.rkap), sub: `${t.count} work programs`, strong: true },
      ]) + 12;
      const leftW = 380;
      card(M, y, leftW, H - BOTTOM - y, 'Budget composition (RKAP) by work program');
      const byRkap = [...s.programs].filter((p) => p.rkap > 0).sort((a, b) => b.rkap - a.rkap);
      const slices = byRkap.slice(0, 7).map((p, i) => ({ name: p.name, value: p.rkap, color: SLICE_COLORS[i] }));
      const rest = byRkap.slice(7);
      if (rest.length) slices.push({ name: `${rest.length} other work programs`, value: rest.reduce((a, p) => a + p.rkap, 0), color: '#9AA3AF' });
      pie(M + 88, y + 108, 72, slices);
      legend(M + 172, y + 46, leftW - 186, slices.map((x) => ({ name: x.name, color: x.color, value: pct(x.value, t.rkap) })));
      if (!slices.length) text('No RKAP entered for this year.', M + 172, y + 46, 8, { color: INK2 });
      // OPEX / CAPEX split
      const split = (['OPEX', 'CAPEX'] as const).map((k) => {
        const ps = s.programs.filter((p) => p.type === k);
        const rk = ps.reduce((a, p) => a + p.rkap, 0), re = ps.reduce((a, p) => a + p.realization, 0);
        return [k, String(ps.length), f0.format(rk), f0.format(re), pct(re, rk)];
      });
      table({
        tint: d.color, startY: y + 200, margin: { top: TOP, bottom: BOTTOM, left: M + 12, right: W - M - leftW + 12 },
        head: [['Type', 'Programs', 'RKAP', 'Realization', '% RKAP']], body: split,
        columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right' }, 4: { halign: 'right' } },
      });
      const rx = M + leftW + 12, rw = W - M - rx, half = (H - BOTTOM - y - 12) / 2;
      card(rx, y, rw, half, `Monthly realization ${input.year}`);
      text(`dashed line = RKAP / 12 (${f0.format(t.rkap / 12)})`, rx + rw - 12, y + 18, 7.5, { align: 'right', color: INK2 });
      const monthTotals = MONTHS.map((_, i) => {
        const vals = s.programs.map((p) => p.months[i]).filter((v): v is number => v != null);
        return vals.length ? vals.reduce((a, b) => a + b, 0) : null;
      });
      monthBars(rx + 14, y + 26, rw - 28, half - 32, monthTotals, t.rkap / 12, d.color);
      const y2 = y + half + 12;
      card(rx, y2, rw, half, 'RKAP vs realization per year');
      yearBars(rx + 20, y2 + 34, rw - 40, half - 40, s.yearly, d.color);
    }

    if (input.include.table) {
      newPage(`${d.name} · Work programs ${input.year}`, `${programs.length} work programs · ${typeLabel} · USD · Realization ${through(s.lastMonth)} · orange prognosis = above RKAP`);
      table({
        tint: d.color, startY: TOP,
        head: [['No', 'Type', 'Work program', 'GL / WBS', 'RKAP', 'WP&B', 'Prognosis', 'Realization', '% RKAP', 'Remarks']],
        body: programs.length
          ? programs.map((p, i) => [String(i + 1), p.type, p.name, codeOf(p) ?? '-', f2.format(p.rkap), f2.format(p.wpb), f2.format(p.prognosis), f2.format(p.realization), p.rkap ? pct(p.realization, p.rkap) : '-', p.remarks])
          : [['', '', 'No work programs for this year', '', '', '', '', '', '', '']],
        foot: [['', '', `TOTAL · ${d.name}`, '', f2.format(t.rkap), f2.format(t.wpb), f2.format(t.prognosis), f2.format(t.realization), pct(t.realization, t.rkap), '']],
        columnStyles: {
          0: { cellWidth: 20, halign: 'center', textColor: INK2 }, 1: { cellWidth: 36 }, 2: { cellWidth: 'auto', fontStyle: 'bold' }, 3: { cellWidth: 62, textColor: INK2, fontSize: 7.5 },
          4: { cellWidth: 72, halign: 'right' }, 5: { cellWidth: 72, halign: 'right' }, 6: { cellWidth: 72, halign: 'right' }, 7: { cellWidth: 72, halign: 'right', fontStyle: 'bold' },
          8: { cellWidth: 50, halign: 'right' }, 9: { cellWidth: 110, textColor: INK2, fontSize: 7.5 },
        },
        warnCol: { col: 6, over: (r) => !!programs[r] && programs[r].prognosis > programs[r].rkap },
        chipCol: 8, chipPct: (r) => (programs[r] && programs[r].rkap ? (programs[r].realization / programs[r].rkap) * 100 : 0),
      });
    }

    if (input.include.monthly) {
      newPage(`${d.name} · Monthly realization ${input.year}`, `${typeLabel} · USD · blank = not entered yet`);
      const monthSum = (i: number) => {
        const vals = programs.map((p) => p.months[i]).filter((v): v is number => v != null);
        return vals.length ? f0.format(vals.reduce((a, b) => a + b, 0)) : '';
      };
      table({
        tint: d.color, startY: TOP,
        styles: { font: 'helvetica', fontSize: 7.2, textColor: INK, lineColor: GRID, lineWidth: 0.5, cellPadding: { top: 3, bottom: 3, left: 2.5, right: 2.5 }, valign: 'middle', overflow: 'linebreak' },
        head: [['No', 'Work program', ...MONTHS, 'Total', '% RKAP']],
        body: programs.map((p, i) => [String(i + 1), p.name, ...p.months.map((v) => (v == null ? '' : f0.format(v))), f0.format(p.realization), p.rkap ? pct(p.realization, p.rkap) : '-']),
        foot: [['', 'TOTAL', ...MONTHS.map((_, i) => monthSum(i)), f0.format(t.realization), pct(t.realization, t.rkap)]],
        columnStyles: {
          0: { cellWidth: 16, halign: 'center', textColor: INK2 }, 1: { cellWidth: 'auto', fontStyle: 'bold' },
          ...Object.fromEntries(MONTHS.map((_, i) => [i + 2, { cellWidth: 40, halign: 'right' as const }])),
          14: { cellWidth: 52, halign: 'right', fontStyle: 'bold', fillColor: [234, 243, 243] }, 15: { cellWidth: 44, halign: 'right' },
        },
        chipCol: 15, chipPct: (r) => (programs[r] && programs[r].rkap ? (programs[r].realization / programs[r].rkap) * 100 : 0),
      });
    }
  }

  // ---------- header & footer on every page ----------
  const n = doc.getNumberOfPages();
  let last = { title: '', sub: '' };
  for (let i = 1; i <= n; i++) {
    doc.setPage(i);
    const m = meta[i] ?? last;
    last = m;
    let tx = M;
    if (logo) {
      const lh = 36, lw = (logo.w / logo.h) * lh;
      doc.addImage(logo.data, 'JPEG', M, 24, lw, lh, 'logo', 'FAST');
      tx = M + lw + 12;
    }
    text(`BUDGET MONITORING REPORT · ${input.fieldName}`, tx, 33, 7.5, { bold: true, color: TEAL });
    text(fit(m.title, W - M - tx - 190, 13), tx, 48, 13, { bold: true });
    text(fit(m.sub, W - M - tx - 190, 8), tx, 60, 8, { color: INK2 });
    // CONFIDENTIAL stamp
    doc.setFont('helvetica', 'bold'); doc.setFontSize(8);
    const cw = doc.getTextWidth('CONFIDENTIAL') + 14;
    doc.setDrawColor(...RED); doc.setLineWidth(1.2); doc.roundedRect(W - M - cw, 24, cw, 15, 3, 3, 'S');
    text('CONFIDENTIAL', W - M - cw / 2, 34.5, 8, { bold: true, color: RED, align: 'center' });
    text(`Printed ${printed} by ${input.printedBy}`, W - M, 52, 7.5, { color: INK2, align: 'right' });
    doc.setDrawColor(31, 42, 68); doc.setLineWidth(1.5); doc.line(M, 68, W - M, 68);
    doc.setDrawColor(...LINE); doc.setLineWidth(0.6); doc.line(M, H - 28, W - M, H - 28);
    text(`Budget Monitor · ${input.fieldName} · Confidential - for internal use only`, M, H - 17, 7.5, { color: INK2 });
    text(`Page ${i} of ${n}`, W - M, H - 17, 7.5, { color: INK2, align: 'right' });
  }

  const names = input.departments.map((s) => s.department.name);
  const fileName = `${input.fieldName} - ${names.length === 1 ? names[0] + ' - ' : 'Budget Report - '}${input.year}${input.type === 'ALL' ? '' : ' ' + input.type}.pdf`;
  return { doc, fileName };
}
