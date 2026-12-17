// End-to-end tests: spreadsheet parsing + the full API against a real Postgres.
// Usage: TEST_DATABASE_URL=postgres://... SAMPLE_XLSX=path/to/Sample_template.xlsx npm test
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import pg from 'pg';
import { createApp } from '../src/worker/app';
import type { Db } from '../src/worker/db';
import { buildTemplate, parseWorkbook } from '../src/shared/xlsx';
import type { DashboardData, DepartmentSummary, Meta, ProjectChange, ProjectsByGl, ScheduleData, UploadPlan, WorkProgram } from '../src/shared/types';
import { autoPlan, buildCurve, curveStatus, monthRange } from '../src/shared/scurve';

const url = process.env.TEST_DATABASE_URL;
if (!url) throw new Error('TEST_DATABASE_URL is required');
const pool = new pg.Pool({ connectionString: url });

const db: Db = {
  query: async (text, params = []) => (await pool.query(text, params)).rows,
  batch: async (stmts) => {
    const client = await pool.connect();
    try {
      await client.query('begin');
      const out = [];
      for (const s of stmts) out.push((await client.query(s.text, s.params ?? [])).rows);
      await client.query('commit');
      return out;
    } catch (e) {
      await client.query('rollback');
      throw e;
    } finally {
      client.release();
    }
  },
};
const app = createApp(() => db);
const ORIGIN = 'https://budget.example.com';

let passed = 0;
async function test(name: string, fn: () => Promise<void>) {
  await fn();
  passed++;
  console.log('  ✓', name);
}

class Client {
  cookie = '';
  async req<T = any>(method: string, path: string, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<{ status: number; data: T }> {
    const headers: Record<string, string> = { origin: ORIGIN, ...extraHeaders };
    if (this.cookie) headers.cookie = this.cookie;
    if (body !== undefined) headers['content-type'] = 'application/json';
    const res = await app.fetch(new Request(ORIGIN + path, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) }), { DATABASE_URL: '' });
    const set = res.headers.get('set-cookie');
    if (set) {
      const m = set.match(/__Host-bm_session=([^;]*)/);
      if (m) this.cookie = m[1] ? `__Host-bm_session=${m[1]}` : '';
      if (set.includes('Max-Age=0')) this.cookie = '';
    }
    const text = await res.text();
    return { status: res.status, data: text ? JSON.parse(text) : null };
  }
  get<T = any>(p: string) { return this.req<T>('GET', p); }
  post<T = any>(p: string, b: unknown = {}) { return this.req<T>('POST', p, b); }
  put<T = any>(p: string, b: unknown) { return this.req<T>('PUT', p, b); }
  del<T = any>(p: string) { return this.req<T>('DELETE', p, {}); }
}

async function main() {
  console.log('Spreadsheet');
  const sample = process.env.SAMPLE_XLSX;
  if (sample) {
    await test('reads the sample template (24 programs, year 2026, names trimmed, TOTAL skipped)', async () => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.readFile(sample);
      const p = parseWorkbook(wb);
      assert.equal(p.year, 2026);
      assert.equal(p.department, null);
      assert.equal(p.rows.length, 24);
      assert.equal(p.rows[0].name, 'Pembelian Peralatan Kerja Produksi');
      assert.equal(p.rows[0].rkap, 15254.9);
      assert.equal(p.rows[0].prognosis, 13878.71);
      assert.equal(p.rows[10].name, 'Biaya Perjalanan Dinas PO'); // had a leading space
      assert.equal(p.rows[13].name, 'Biaya Event Meeting  PO'); // inner double space kept
      assert.ok(!p.rows.some((r) => r.name === 'TOTAL'));
      assert.deepEqual(p.problems, []);
    });
  }

  await test('template round-trip keeps every value', async () => {
    const programs: WorkProgram[] = [{
      id: 1, departmentId: 1, year: 2027, type: 'CAPEX', name: 'Flowline replacement – Cluster 3', glCode: null, wbsCode: 'C.27.PRD.001',
      rkap: 900000, wpb: 850000, prognosis: 780000, months: [0, 0, 120000.5, null, null, 210000, null, null, null, null, null, null],
      realization: 330000.5, remarks: 'Phase 2 tender', updatedAt: '', updatedBy: null,
    }];
    const wb = buildTemplate(ExcelJS, { year: 2027, department: 'Production', programs });
    const buf = await wb.xlsx.writeBuffer();
    const wb2 = new ExcelJS.Workbook();
    await wb2.xlsx.load(buf as ArrayBuffer);
    const p = parseWorkbook(wb2);
    assert.equal(p.year, 2027);
    assert.equal(p.department, 'Production');
    assert.equal(p.rows.length, 1);
    const r = p.rows[0];
    assert.equal(r.name, 'Flowline replacement – Cluster 3');
    assert.equal(r.type, 'CAPEX');
    assert.equal(r.code, 'C.27.PRD.001');
    assert.equal(r.rkap, 900000);
    assert.equal(r.wpb, 850000);
    assert.equal(r.prognosis, 780000);
    assert.deepEqual(r.months, [0, 0, 120000.5, null, null, 210000, null, null, null, null, null, null]);
    assert.equal(r.remarks, 'Phase 2 tender');
  });

  await test('S-curve maths: S-shaped plan ending at 100 %, cumulative cost, status', async () => {
    assert.deepEqual(monthRange('2026-11', '2027-02'), ['2026-11', '2026-12', '2027-01', '2027-02']);
    const p = autoPlan(12);
    assert.equal(p[11], 100);
    assert.ok(p[0] < 3 && p[5] === 50 && p.every((v, i) => i === 0 || v >= p[i - 1]));
    const rows = buildCurve({ start: '2026-11', finish: '2027-02', plan: { '2027-01': 70 }, actual: { '2026-11': 10, '2026-12': 20 }, cost: { '2026-10': 50, '2026-12': 150 }, budget: 1000 });
    assert.deepEqual(rows.map((r) => r.cost), [5, 20, null, null]); // spend before the start counts; nothing after the last realization month
    assert.equal(rows[2].plan, 70);
    assert.equal(rows[2].planManual, true);
    assert.equal(curveStatus(rows)!.label, 'Behind'); // Dec: plan 75, actual 20
  });

  console.log('API');
  await pool.query(`delete from sessions; delete from audit_log; delete from users;`);
  await pool.query(`insert into users (username, display_name, password_hash, role, must_change_password)
                    values ('admin', 'Admin', crypt('TempAdmin#2026', gen_salt('bf', 4)), 'admin', true)`);
  await pool.query(`insert into users (username, display_name, password_hash, role, department_id, must_change_password)
                    select 'production.planner', 'Production Planner', crypt('TempPlanner#2026', gen_salt('bf', 4)), 'editor', id, true
                    from departments where name = 'Production'`);

  const admin = new Client();
  const planner = new Client();
  const anon = new Client();

  await test('nothing is readable without signing in', async () => {
    for (const p of ['/api/meta', '/api/dashboard?year=2026', '/api/work-programs?year=2026', '/api/users', '/api/departments/1/summary']) {
      assert.equal((await anon.get(p)).status, 401, p);
    }
    assert.equal((await anon.get('/api/health')).status, 200);
  });

  await test('wrong password is refused; cross-site login is refused', async () => {
    assert.equal((await anon.post('/api/auth/login', { username: 'admin', password: 'nope' })).status, 401);
    const x = await anon.req('POST', '/api/auth/login', { username: 'admin', password: 'TempAdmin#2026' }, { origin: 'https://evil.example' });
    assert.equal(x.status, 403);
  });

  await test('first sign-in must set a new password before seeing data', async () => {
    const r = await admin.post('/api/auth/login', { username: 'Admin', password: 'TempAdmin#2026' });
    assert.equal(r.status, 200);
    assert.equal(r.data.mustChangePassword, true);
    const blocked = await admin.get('/api/meta');
    assert.equal(blocked.status, 403);
    assert.equal(blocked.data.code, 'MUST_CHANGE_PASSWORD');
    assert.equal((await admin.post('/api/auth/password', { current: 'TempAdmin#2026', next: 'short' })).status, 400);
    assert.equal((await admin.post('/api/auth/password', { current: 'wrong', next: 'AdminNewPass#1' })).status, 400);
    const ok = await admin.post('/api/auth/password', { current: 'TempAdmin#2026', next: 'AdminNewPass#1' });
    assert.equal(ok.status, 200);
    assert.equal(ok.data.mustChangePassword, false);
    assert.equal((await admin.get('/api/meta')).status, 200);
  });

  await test('planner signs in and changes password', async () => {
    assert.equal((await planner.post('/api/auth/login', { username: 'production.planner', password: 'TempPlanner#2026' })).status, 200);
    assert.equal((await planner.post('/api/auth/password', { current: 'TempPlanner#2026', next: 'PlannerNew#123' })).status, 200);
  });

  let meta!: Meta;
  await test('meta: 99 FIELD, 5 departments, year 2026 with the 24 seeded programs', async () => {
    meta = (await admin.get<Meta>('/api/meta')).data;
    assert.equal(meta.field.name, '99 FIELD');
    assert.deepEqual(meta.departments.map((d) => d.name), ['Production', 'Maintenance', 'Engineering', 'SCM', 'HSSE']);
    assert.deepEqual(meta.years, [2026]);
    assert.equal(meta.defaultYear, 2026);
  });
  const prod = () => meta.departments.find((d) => d.name === 'Production')!.id;
  const maint = () => meta.departments.find((d) => d.name === 'Maintenance')!.id;

  await test('dashboard totals match the sample file', async () => {
    const d = (await admin.get<DashboardData>('/api/dashboard?year=2026')).data;
    assert.equal(d.totals.rkap, 9271703.1);
    assert.equal(d.totals.prognosis, 7823901.3);
    assert.equal(d.totals.count, 24);
    assert.equal(d.departments.find((x) => x.name === 'Production')!.count, 24);
    assert.equal(d.lastMonth, 0);
  });

  let created!: WorkProgram;
  await test('planner can add a Production program; not a Maintenance one', async () => {
    const body = {
      departmentId: prod(), year: 2026, type: 'CAPEX', name: '  New Pump Skid  ', glCode: '1510-2001',
      rkap: 100000, wpb: 95000, prognosis: 90000, months: [10000, 20000.25, null], remarks: 'test',
    };
    const r = await planner.post<WorkProgram>('/api/work-programs', body);
    assert.equal(r.status, 201, JSON.stringify(r.data));
    created = r.data;
    assert.equal(created.name, 'New Pump Skid');
    assert.equal(created.realization, 30000.25);
    assert.equal(created.months.length, 12);
    assert.equal((await planner.post('/api/work-programs', { ...body, departmentId: maint() })).status, 403);
    assert.equal((await planner.post('/api/work-programs', body)).status, 409); // same exact name
  });

  await test('planner edits own program; validation errors are clear', async () => {
    const r = await planner.put<WorkProgram>(`/api/work-programs/${created.id}`, { ...created, rkap: 120000, months: [10000, 20000.25, 5000] });
    assert.equal(r.status, 200);
    assert.equal(r.data.rkap, 120000);
    assert.equal(r.data.realization, 35000.25);
    const bad = await planner.put(`/api/work-programs/${created.id}`, { ...created, rkap: 'abc' });
    assert.equal(bad.status, 400);
    assert.match(bad.data.error, /RKAP/);
    const neg = await planner.put(`/api/work-programs/${created.id}`, { ...created, rkap: -5 });
    assert.equal(neg.status, 400);
  });

  await test('department page: composition, yearly series, share of field', async () => {
    const s = (await admin.get<DepartmentSummary>(`/api/departments/${prod()}/summary?year=2026`)).data;
    assert.equal(s.programs.length, 25);
    assert.equal(s.totals.rkap, 9391703.1);
    assert.equal(s.fieldRkap, 9391703.1);
    assert.equal(s.yearly.length, 1);
    assert.equal(s.yearly[0].realization, 35000.25);
    assert.equal(s.lastMonth, 3);
    const capex = (await admin.get<DepartmentSummary>(`/api/departments/${prod()}/summary?year=2026&type=CAPEX`)).data;
    assert.equal(capex.programs.length, 1);
  });

  await test('upload preview: exact names update, others listed as not matched, blanks unchanged', async () => {
    const rows = [
      { row: 4, name: 'Pembelian Peralatan Kerja Produksi', rkap: 16000, prognosis: 13878.71, months: [1000, null, null, null, null, null, null, null, null, null, null, null] },
      { row: 5, name: 'kalibrasi instrument custody', rkap: 1 }, // wrong capitals → not matched
      { row: 6, name: 'Tera Ulang Tangki' }, // nothing filled → unchanged
      { row: 7, name: 'Brand new program', rkap: 5000 },
      { row: 8, name: 'Pembelian Chemical PPD', type: 'XYZ' },
      { row: 9, name: 'Pembelian Peralatan Kerja Produksi', rkap: 1 },
    ];
    const p = (await planner.post<UploadPlan>('/api/upload/preview', { year: 2026, departmentId: prod(), addNew: true, rows })).data;
    assert.equal(p.matched.length, 1);
    assert.deepEqual(p.matched[0].changes.map((c) => c.field), ['rkap', 'm1']);
    assert.deepEqual(p.unmatched.map((u) => u.name), ['kalibrasi instrument custody', 'Brand new program']); // planner cannot add new
    assert.equal(p.created.length, 0);
    assert.equal(p.unchanged.length, 1);
    assert.equal(p.errors.length, 2);
    const other = await planner.post('/api/upload/preview', { year: 2026, departmentId: maint(), addNew: false, rows });
    assert.equal(other.status, 403);
  });

  await test('upload apply (admin, add new on) saves in one go and is logged', async () => {
    const rows = [
      { row: 4, name: 'Pembelian Peralatan Kerja Produksi', rkap: 16000, wpb: 15500, months: [1000, 2000] },
      { row: 7, name: 'Brand new program', type: 'capex', rkap: 5000, prognosis: 6000 },
    ];
    const r = await admin.post<UploadPlan & { applied: boolean }>('/api/upload/apply', { year: 2026, departmentId: prod(), addNew: true, rows });
    assert.equal(r.status, 200, JSON.stringify(r.data));
    assert.equal(r.data.matched.length, 1);
    assert.equal(r.data.created.length, 1);
    assert.deepEqual(r.data.created[0].warnings, ['Prognosis is above RKAP']);
    const list = (await admin.get<WorkProgram[]>(`/api/work-programs?year=2026&departmentId=${prod()}`)).data;
    const a = list.find((w) => w.name === 'Pembelian Peralatan Kerja Produksi')!;
    assert.equal(a.rkap, 16000);
    assert.equal(a.wpb, 15500);
    assert.equal(a.prognosis, 13878.71); // untouched
    assert.deepEqual(a.months.slice(0, 3), [1000, 2000, null]);
    const b = list.find((w) => w.name === 'Brand new program')!;
    assert.equal(b.type, 'CAPEX');
    const log = (await admin.get('/api/audit')).data as { action: string }[];
    assert.ok(log.some((l) => l.action === 'upload'));
  });

  await test('the sample file uploads cleanly over the seeded data (all 24 match)', async () => {
    if (!sample) return;
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.readFile(sample);
    const parsed = parseWorkbook(wb);
    const p = (await admin.post<UploadPlan>('/api/upload/preview', { year: 2026, departmentId: prod(), addNew: false, rows: parsed.rows })).data;
    assert.equal(p.unmatched.length, 0);
    assert.equal(p.errors.length, 0);
    assert.equal(p.matched.length + p.unchanged.length, 24);
    assert.equal(p.matched.length, 1); // only the program changed by the previous test differs (RKAP 16000 → 15254.9)
  });

  await test('PDF exports are recorded in the activity log', async () => {
    assert.equal((await planner.post('/api/exports', { year: 2026, type: 'ALL', departments: ['Production'], pages: ['overview', 'table'] })).status, 200);
    assert.equal((await anon.post('/api/exports', { year: 2026 })).status, 401);
    const log = (await admin.get('/api/audit')).data as { action: string; detail: { departments: string[] } }[];
    const e = log.find((l) => l.action === 'export_pdf')!;
    assert.deepEqual(e.detail.departments, ['Production']);
  });

  await test('CAPEX: WBS number, multi-year S-curve schedule with cost from both years', async () => {
    const base = { departmentId: prod(), type: 'CAPEX', name: 'Flowline replacement Cluster 3', glCode: null, wbsCode: 'C.26.PRD.001', wpb: 0, prognosis: 0, remarks: '' };
    const a = await planner.post<WorkProgram>('/api/work-programs', { ...base, year: 2026, rkap: 600000, months: [null, null, null, null, null, null, 100000, 50000] });
    const b = await planner.post<WorkProgram>('/api/work-programs', { ...base, year: 2027, rkap: 400000, months: [80000] });
    assert.equal(a.status, 201, JSON.stringify(a.data));
    assert.equal(b.status, 201, JSON.stringify(b.data));
    assert.equal(a.data.wbsCode, 'C.26.PRD.001');
    const put = await planner.put<ScheduleData>(`/api/work-programs/${a.data.id}/schedule`, {
      start: '2026-07', finish: '2027-06', budget: null, plan: { '2026-12': 45 }, actual: { '2026-07': 5, '2026-08': 12, '2030-01': 50 },
    });
    assert.equal(put.status, 200, JSON.stringify(put.data));
    const d = put.data;
    assert.deepEqual(d.linkedYears, [2026, 2027]);
    assert.equal(d.budgetDefault, 1000000);
    assert.deepEqual(d.cost, { '2026-07': 100000, '2026-08': 50000, '2027-01': 80000 });
    assert.deepEqual(d.schedule!.actual, { '2026-07': 5, '2026-08': 12 }); // month outside the schedule dropped
    assert.equal((await planner.put(`/api/work-programs/${a.data.id}/schedule`, { start: '2026-07', finish: '2026-05' })).status, 400);
    assert.equal((await planner.put(`/api/work-programs/${a.data.id}/schedule`, { start: '2026-07', finish: '2026-12', actual: { '2026-08': 120 } })).status, 400);
    const opex = (await admin.get<WorkProgram[]>(`/api/work-programs?year=2026&departmentId=${prod()}&type=OPEX`)).data[0];
    assert.equal((await admin.put(`/api/work-programs/${opex.id}/schedule`, { start: '2026-01', finish: '2026-12' })).status, 400);
    const m = await admin.post<WorkProgram>('/api/work-programs', { ...base, departmentId: maint(), year: 2026, rkap: 1, months: [] });
    assert.equal((await planner.put(`/api/work-programs/${m.data.id}/schedule`, { start: '2026-01', finish: '2026-12' })).status, 403);
    assert.equal((await planner.get<ScheduleData>(`/api/work-programs/${m.data.id}/schedule`)).data.schedule, null);
    // spreadsheet "GL / WBS No." column goes to the WBS for CAPEX rows
    const up = await planner.post<UploadPlan>('/api/upload/apply', { year: 2027, departmentId: prod(), addNew: false, rows: [{ row: 5, name: 'Flowline replacement Cluster 3', code: 'C.26.PRD.001-A' }] });
    assert.deepEqual(up.data.matched[0].changes.map((c) => c.field), ['wbsCode']);
  });

  await test('projects: cost goes into realization, moves with the month, comes out on delete', async () => {
    assert.equal((await planner.post('/api/gl-accounts', { code: '6001014250', name: 'Construction Service', hasProjects: true })).status, 403);
    assert.equal((await admin.post('/api/gl-accounts', { code: '6001014250', name: 'Construction Service', hasProjects: true })).status, 201);
    assert.equal((await admin.post('/api/gl-accounts', { code: '6001008100', name: 'Employee Travel Expense' })).status, 201);
    const list = (await planner.get<WorkProgram[]>(`/api/work-programs?year=2026&departmentId=${prod()}`)).data;
    const wp = list.find((w) => w.name === 'Perbaikan Tangga dan Walkway Instalasi produksi')!;
    const travel = list.find((w) => w.name === 'Biaya Perjalanan Dinas PO')!;
    assert.equal((await planner.put(`/api/work-programs/${wp.id}`, { ...wp, glCode: '6001014250', months: [null, null, 500] })).status, 200);
    assert.equal((await planner.put(`/api/work-programs/${travel.id}`, { ...travel, glCode: '6001008100' })).status, 200);
    // not a project GL → refused
    assert.equal((await planner.post(`/api/work-programs/${travel.id}/projects`, { name: 'X', costMonth: 1 })).status, 400);
    const a = await planner.post<ProjectChange>(`/api/work-programs/${wp.id}/projects`, { name: 'Pembuatan walkway area A', status: 'COMPLETED', budget: 12000, cost: 10000, costMonth: 3 });
    assert.equal(a.status, 201, JSON.stringify(a.data));
    assert.equal(a.data.months[2], 10500); // 500 typed by hand + 10,000 project
    const b = await planner.post<ProjectChange>(`/api/work-programs/${wp.id}/projects`, { name: 'Pengecatan walkway area B', budget: 3000, cost: 2500, costMonth: 3 });
    assert.equal(b.data.months[2], 13000);
    assert.equal(b.data.project!.status, 'ON_PROGRESS');
    const moved = await planner.put<ProjectChange>(`/api/projects/${a.data.project!.id}`, { name: 'Pembuatan walkway area A', status: 'COMPLETED', budget: 12000, cost: 9000, costMonth: 4 });
    assert.equal(moved.status, 200, JSON.stringify(moved.data));
    assert.equal(moved.data.months[2], 3000);
    assert.equal(moved.data.months[3], 9000);
    const del = await planner.del<ProjectChange>(`/api/projects/${b.data.project!.id}`);
    assert.equal(del.data.months[2], 500);
    const del2 = await planner.del<ProjectChange>(`/api/projects/${a.data.project!.id}`);
    assert.equal(del2.data.months[3], null); // back to "not entered"
    const again = await planner.post<ProjectChange>(`/api/work-programs/${wp.id}/projects`, { name: 'Pembuatan walkway area A', status: 'COMPLETED', budget: 12000, cost: 10000, costMonth: 3 });
    assert.equal((await planner.post(`/api/work-programs/${wp.id}/projects`, { name: 'Bad', status: 'DONE', costMonth: 3 })).status, 400);
    assert.equal((await planner.post(`/api/work-programs/${wp.id}/projects`, { name: 'Bad', costMonth: 13 })).status, 400);
    assert.equal((await planner.post(`/api/work-programs/${wp.id}/projects`, { name: 'Bad', cost: -1, costMonth: 2 })).status, 400);
    // another department's program: planner may not add projects
    const m = await admin.post<WorkProgram>('/api/work-programs', { departmentId: maint(), year: 2026, type: 'OPEX', name: 'Facility repairs', glCode: '6001014250', rkap: 5000, months: [] });
    assert.equal((await planner.post(`/api/work-programs/${m.data.id}/projects`, { name: 'Roof', costMonth: 1 })).status, 403);
    // GL → program → project view
    const g = (await planner.get<ProjectsByGl>('/api/projects-by-gl?year=2026')).data;
    assert.deepEqual(g.glAccounts.map((x) => x.code), ['6001014250']);
    assert.deepEqual(g.programs.map((x) => x.name).sort(), ['Facility repairs', 'Perbaikan Tangga dan Walkway Instalasi produksi']);
    assert.deepEqual(g.projects.map((x) => x.name), ['Pembuatan walkway area A']);
    assert.equal(g.programs.find((x) => x.id === wp.id)!.realization, 10500);
    assert.equal(again.status, 201);
    // deleting the work program removes its projects too
    assert.equal((await admin.del(`/api/work-programs/${m.data.id}`)).status, 200);
  });

  await test('admin manages users; planner cannot', async () => {
    assert.equal((await planner.get('/api/users')).status, 403);
    const c = await admin.post('/api/users', { username: 'hsse.lead', displayName: 'HSSE Lead', role: 'editor', departmentId: meta.departments[4].id, password: 'Temporary#001' });
    assert.equal(c.status, 201, JSON.stringify(c.data));
    assert.equal((await admin.post('/api/users', { username: 'x', displayName: 'X', role: 'editor', password: 'Temporary#001' })).status, 400);
    const self = (await admin.get('/api/users')).data.find((u: { username: string }) => u.username === 'admin');
    assert.equal((await admin.put(`/api/users/${self.id}`, { displayName: 'Admin', role: 'viewer' })).status, 400);
  });

  await test('viewer cannot change anything', async () => {
    await admin.post('/api/users', { username: 'viewer1', displayName: 'Viewer', role: 'viewer', password: 'Temporary#002' });
    const v = new Client();
    await v.post('/api/auth/login', { username: 'viewer1', password: 'Temporary#002' });
    await v.post('/api/auth/password', { current: 'Temporary#002', next: 'ViewerNew#123' });
    assert.equal((await v.get('/api/dashboard?year=2026')).status, 200);
    assert.equal((await v.put(`/api/work-programs/${created.id}`, created)).status, 403);
    assert.equal((await v.del(`/api/work-programs/${created.id}`)).status, 403);
  });

  await test('5 wrong passwords lock the account for 15 minutes', async () => {
    const x = new Client();
    for (let i = 0; i < 5; i++) await x.post('/api/auth/login', { username: 'hsse.lead', password: 'bad' });
    assert.equal((await x.post('/api/auth/login', { username: 'hsse.lead', password: 'Temporary#001' })).status, 429);
  });

  await test('planner deletes own program; sign out ends the session', async () => {
    assert.equal((await planner.del(`/api/work-programs/${created.id}`)).status, 200);
    assert.equal((await planner.post('/api/auth/logout')).status, 200);
    assert.equal((await planner.get('/api/meta')).status, 401);
  });

  console.log(`\n${passed} tests passed`);
}

main()
  .catch((e) => { console.error(e); process.exitCode = 1; })
  .finally(() => pool.end());
