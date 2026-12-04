// Reading and writing the upload template with ExcelJS (runs in the browser, and in tests under Node).
import type ExcelJS from 'exceljs';
import { MONTHS, codeOf, type UploadRow, type WorkProgram } from './types';

type Workbook = ExcelJS.Workbook;
type Worksheet = ExcelJS.Worksheet;

const MONTH_ALIASES: string[][] = [
  ['jan', 'january', 'januari'], ['feb', 'february', 'februari', 'peb'], ['mar', 'march', 'maret'], ['apr', 'april'],
  ['may', 'mei'], ['jun', 'june', 'juni'], ['jul', 'july', 'juli'], ['aug', 'august', 'agu', 'agt', 'agustus'],
  ['sep', 'sept', 'september'], ['oct', 'october', 'okt', 'oktober'], ['nov', 'november', 'nop', 'nopember'],
  ['dec', 'december', 'des', 'desember'],
];

type Col = 'no' | 'name' | 'type' | 'code' | 'glCode' | 'wbsCode' | 'rkap' | 'wpb' | 'prognosis' | 'remarks';

/** Lower-case, no year numbers, no punctuation, single spaces. "RKAP 2026" → "rkap", "WP&B" → "wp b". */
export function normHeader(v: unknown): string {
  return cellText(v).toLowerCase().replace(/\b(19|20)\d\d\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim();
}

function headerKind(h: string): Col | null {
  if (!h) return null;
  if (h === 'no' || h === 'no urut' || h === 'nomor' || h === 'number') return 'no';
  if (h.includes('rencana kerja') || h.includes('work program') || h.includes('program kerja')) return 'name';
  if (h === 'type' || h === 'tipe' || h === 'jenis' || h === 'opex capex' || h === 'opex or capex') return 'type';
  if (h.startsWith('gl wbs') || h.startsWith('gl account wbs') || h.startsWith('wbs gl')) return 'code';
  if (h === 'wbs' || h.startsWith('wbs no') || h.startsWith('wbs number') || h.startsWith('wbs element') || h.startsWith('nomor wbs') || h.startsWith('no wbs')) return 'wbsCode';
  if (h === 'gl' || h.startsWith('gl account') || h.startsWith('gl code') || h.startsWith('akun gl') || h === 'gl acc') return 'glCode';
  if (h.startsWith('rkap')) return 'rkap';
  if (h === 'wp b' || h === 'wpb' || h === 'wpnb' || h === 'wp n b' || h.startsWith('wp b ') || h.startsWith('wpnb ')) return 'wpb';
  if (h.startsWith('prognosa') || h.startsWith('prognosis')) return 'prognosis';
  if (h.startsWith('remark') || h.startsWith('keterangan') || h.startsWith('catatan') || h === 'note' || h === 'notes') return 'remarks';
  return null;
}

function monthIndex(h: string): number {
  return MONTH_ALIASES.findIndex((a) => a.includes(h));
}

/** Text of a cell value, including rich text, formulas and hyperlinks. */
export function cellText(v: unknown): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (v instanceof Date) return v.toISOString();
  const o = v as Record<string, unknown>;
  if (Array.isArray(o.richText)) return (o.richText as { text: string }[]).map((t) => t.text).join('');
  if ('result' in o) return cellText(o.result);
  if ('text' in o) return cellText(o.text);
  return '';
}

/** Number of a cell value. Blank, "-" and text → null (meaning "leave unchanged"). */
export function cellNumber(v: unknown): number | null | 'invalid' {
  if (v == null) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? Math.round(v * 100) / 100 : 'invalid';
  const o = v as Record<string, unknown>;
  if (typeof v === 'object' && 'result' in o) return cellNumber(o.result);
  if (typeof v === 'object' && 'error' in o) return 'invalid';
  const s = cellText(v).trim();
  if (s === '' || s === '-' || s === '–') return null;
  const n = Number(s.replace(/[,\s$]/g, ''));
  return Number.isFinite(n) ? Math.round(n * 100) / 100 : 'invalid';
}

export interface ParsedSheet {
  sheetName: string;
  year: number | null;
  department: string | null;
  rows: UploadRow[];
  /** Columns that were found, for showing the user */
  columns: string[];
  problems: { row: number; message: string }[];
}

/** Finds the header row (the one with "Rencana Kerja" / "Work Program") and reads every data row under it. */
export function parseWorkbook(wb: Workbook): ParsedSheet {
  for (const ws of wb.worksheets) {
    const parsed = parseSheet(ws);
    if (parsed) return parsed;
  }
  throw new Error('Could not find a header cell "Rencana Kerja" or "Work Program" in the first 20 rows of any sheet.');
}

function parseSheet(ws: Worksheet): ParsedSheet | null {
  let headerRow = 0;
  for (let r = 1; r <= Math.min(20, ws.rowCount); r++) {
    const row = ws.getRow(r);
    for (let c = 1; c <= Math.min(40, ws.columnCount); c++) {
      if (headerKind(normHeader(row.getCell(c).value)) === 'name') { headerRow = r; break; }
    }
    if (headerRow) break;
  }
  if (!headerRow) return null;

  // Column map from the header row and the row under it (merged headers, month names).
  const cols = new Map<Col, number>();
  const monthCols: number[] = new Array(12).fill(0);
  let headerYear: number | null = null;
  for (const r of [headerRow, headerRow + 1]) {
    const row = ws.getRow(r);
    for (let c = 1; c <= Math.min(60, ws.columnCount); c++) {
      const raw = cellText(row.getCell(c).value);
      const h = normHeader(raw);
      const mi = monthIndex(h);
      if (mi >= 0 && !monthCols[mi]) { monthCols[mi] = c; continue; }
      const k = headerKind(h);
      if (k && !cols.has(k)) cols.set(k, c);
      const y = raw.match(/\b(20\d\d)\b/);
      if (y && headerYear == null && k && ['rkap', 'wpb', 'prognosis'].includes(k)) headerYear = Number(y[1]);
    }
  }
  const nameCol = cols.get('name')!;

  // YEAR / DEPARTMENT labels above the header ("YEAR | 2026", "DEPARTMENT | Production").
  let year: number | null = null;
  let department: string | null = null;
  for (let r = 1; r < headerRow; r++) {
    const row = ws.getRow(r);
    for (let c = 1; c <= Math.min(20, ws.columnCount); c++) {
      const label = normHeader(row.getCell(c).value);
      if (!label) continue;
      const next = row.getCell(c + 1).value;
      if ((label === 'year' || label === 'tahun' || label === 'budget year' || label === 'tahun anggaran') && year == null) {
        const n = cellNumber(next);
        if (typeof n === 'number' && n >= 2000 && n <= 2100) year = n;
      }
      if (['department', 'departement', 'departemen', 'dept', 'fungsi', 'bagian'].includes(label) && department == null) {
        const t = cellText(next).trim();
        if (t) department = t;
      }
    }
  }
  if (year == null) year = headerYear;

  const headerName = normHeader(ws.getRow(headerRow).getCell(nameCol).value);
  const rows: UploadRow[] = [];
  const problems: { row: number; message: string }[] = [];
  for (let r = headerRow + 1; r <= ws.rowCount; r++) {
    const row = ws.getRow(r);
    const name = cellText(row.getCell(nameCol).value).trim();
    if (!name) continue;
    const n = normHeader(name);
    if (n === headerName || n === 'total' || n === 'grand total' || n === 'jumlah' || n === 'sub total' || n === 'subtotal') continue;

    const out: UploadRow = { row: r, name };
    const num = (k: 'rkap' | 'wpb' | 'prognosis') => {
      const c = cols.get(k);
      if (!c) return;
      const v = cellNumber(row.getCell(c).value);
      if (v === 'invalid') problems.push({ row: r, message: `${k.toUpperCase()} is not a number` });
      else if (v != null) out[k] = v;
    };
    num('rkap'); num('wpb'); num('prognosis');
    const tc = cols.get('type');
    if (tc) { const t = cellText(row.getCell(tc).value).trim(); if (t) out.type = t.toUpperCase(); }
    const gc = cols.get('glCode');
    if (gc) { const g = cellText(row.getCell(gc).value).trim(); if (g) out.glCode = g; }
    const wc = cols.get('wbsCode');
    if (wc) { const g = cellText(row.getCell(wc).value).trim(); if (g) out.wbsCode = g; }
    const cc = cols.get('code');
    if (cc) { const g = cellText(row.getCell(cc).value).trim(); if (g) out.code = g; }
    const rc = cols.get('remarks');
    if (rc) { const t = cellText(row.getCell(rc).value).trim(); if (t) out.remarks = t; }
    if (monthCols.some(Boolean)) {
      out.months = monthCols.map((c, i) => {
        if (!c) return null;
        const v = cellNumber(row.getCell(c).value);
        if (v === 'invalid') { problems.push({ row: r, message: `${MONTHS[i]} is not a number` }); return null; }
        return v;
      });
    }
    rows.push(out);
  }

  const columns = [...cols.keys()].map((k) => ({ no: 'No', name: 'Work program', type: 'Type', code: 'GL / WBS', glCode: 'GL account', wbsCode: 'WBS number', rkap: 'RKAP', wpb: 'WP&B', prognosis: 'Prognosis', remarks: 'Remarks' })[k]);
  const monthsFound = monthCols.filter(Boolean).length;
  if (monthsFound) columns.push(`Realization (${monthsFound} months)`);
  return { sheetName: ws.name, year, department, rows, columns, problems };
}

/** Builds the upload template, filled with the given work programs (or empty). */
export function buildTemplate(Excel: typeof ExcelJS, opts: { year: number; department: string; programs: WorkProgram[] }): Workbook {
  const wb = new Excel.Workbook();
  wb.creator = 'Budget Monitor';
  const ws = wb.addWorksheet('Budget', { views: [{ state: 'frozen', xSplit: 2, ySplit: 4 }] });
  const { year } = opts;
  const head = { bold: true };
  const fill = (argb: string) => ({ type: 'pattern' as const, pattern: 'solid' as const, fgColor: { argb } });
  const border = { top: { style: 'thin' as const }, left: { style: 'thin' as const }, bottom: { style: 'thin' as const }, right: { style: 'thin' as const } };

  ws.getCell('A1').value = 'YEAR';
  ws.getCell('B1').value = year;
  ws.getCell('A2').value = 'DEPARTMENT';
  ws.getCell('B2').value = opts.department;
  for (const a of ['A1', 'A2']) ws.getCell(a).font = head;
  for (const a of ['B1', 'B2']) { ws.getCell(a).font = head; ws.getCell(a).fill = fill('FFFFF2CC'); }

  // Columns: A No | B Work program | C Type | D GL / WBS | E RKAP | F WP&B | G Prognosis | H..S Jan..Dec | T Total | U Remarks
  const top = ['No', 'Rencana Kerja (Work Program)', 'Type', 'GL / WBS No.', `RKAP ${year}`, `WP&B ${year}`, `Prognosa ${year}`];
  top.forEach((t, i) => {
    const col = i + 1;
    ws.mergeCells(3, col, 4, col);
    ws.getCell(3, col).value = t;
  });
  ws.mergeCells(3, 8, 3, 19);
  ws.getCell(3, 8).value = `Realization ${year}`;
  MONTHS.forEach((m, i) => { ws.getCell(4, 8 + i).value = m; });
  ws.mergeCells(3, 20, 4, 20);
  ws.getCell(3, 20).value = 'Total Realization';
  ws.mergeCells(3, 21, 4, 21);
  ws.getCell(3, 21).value = 'Remarks';
  for (let r = 3; r <= 4; r++) {
    for (let c = 1; c <= 21; c++) {
      const cell = ws.getCell(r, c);
      cell.font = head;
      cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
      cell.fill = fill(c >= 8 && c <= 20 ? 'FFE2EFDA' : 'FFD9E1F2');
      cell.border = border;
    }
  }

  const first = 5;
  const progs = opts.programs;
  const n = Math.max(progs.length, 20);
  for (let i = 0; i < n; i++) {
    const r = first + i;
    const p = progs[i];
    const row = ws.getRow(r);
    row.getCell(1).value = i + 1;
    if (p) {
      row.getCell(2).value = p.name;
      row.getCell(3).value = p.type;
      row.getCell(4).value = codeOf(p) ?? null;
      row.getCell(5).value = p.rkap;
      row.getCell(6).value = p.wpb;
      row.getCell(7).value = p.prognosis;
      p.months.forEach((v, mi) => { row.getCell(8 + mi).value = v; });
      row.getCell(21).value = p.remarks || null;
    }
    row.getCell(20).value = { formula: `SUM(H${r}:S${r})` };
    for (let c = 1; c <= 21; c++) {
      const cell = row.getCell(c);
      cell.border = border;
      if (c >= 5 && c <= 20) cell.numFmt = '#,##0.00';
    }
    row.getCell(20).fill = fill('FFF2F2F2');
    ws.getCell(r, 3).dataValidation = { type: 'list', allowBlank: true, formulae: ['"OPEX,CAPEX"'] };
  }
  const last = first + n - 1;
  const totalRow = ws.getRow(last + 1);
  totalRow.getCell(2).value = 'TOTAL';
  for (let c = 5; c <= 20; c++) {
    const L = ws.getColumn(c).letter;
    totalRow.getCell(c).value = { formula: `SUM(${L}${first}:${L}${last})` };
    totalRow.getCell(c).numFmt = '#,##0.00';
  }
  for (let c = 1; c <= 21; c++) { totalRow.getCell(c).font = head; totalRow.getCell(c).border = border; totalRow.getCell(c).fill = fill('FFF2F2F2'); }

  ws.getColumn(1).width = 5;
  ws.getColumn(2).width = 52;
  ws.getColumn(3).width = 9;
  ws.getColumn(4).width = 13;
  for (let c = 5; c <= 7; c++) ws.getColumn(c).width = 15;
  for (let c = 8; c <= 19; c++) ws.getColumn(c).width = 12;
  ws.getColumn(20).width = 15;
  ws.getColumn(21).width = 40;

  const help = wb.addWorksheet('How to use');
  [
    'How to fill this template',
    '1. Keep YEAR (B1) and DEPARTMENT (B2) as they are, or change them to the year and department you are uploading.',
    '2. Work program names must match the web exactly (capital letters and spaces inside the name count). Rows that do not match are not uploaded.',
    '3. An empty cell leaves the value on the web unchanged. Type 0 to set a value to zero.',
    '4. Type must be OPEX or CAPEX. GL / WBS No.: the GL account for OPEX, the WBS number for CAPEX. All amounts are in USD.',
    '5. The TOTAL row and the Total Realization column are calculated and are ignored on upload.',
    '6. Upload the file on the web page "Upload spreadsheet"; you see a preview before anything is saved.',
  ].forEach((t, i) => { help.getCell(i + 1, 1).value = t; if (i === 0) help.getCell(1, 1).font = head; });
  help.getColumn(1).width = 120;
  return wb;
}
