import { Hono, type Context, type Next } from 'hono';
import { getCookie, setCookie, deleteCookie } from 'hono/cookie';
import type { Db, Stmt } from './db';
import { isMonthKey, monthRange } from '../shared/scurve';
import type {
  AuditRow, DashboardData, ScheduleData, Project, ProjectChange, ProjectInput, ProjectStatus, ProjectsByGl, Department, DepartmentSummary, GlAccount, Me, Meta, Role, Totals, TypeFilter,
  UploadChange, UploadPlan, UploadRequest, UploadRow, UserRow, WorkProgram, WorkProgramInput, WpType,
} from '../shared/types';

export type Env = { DATABASE_URL: string };
type Vars = { db: Db; user: Me; tokenHash: string };
type C = Context<{ Bindings: Env; Variables: Vars }>;

const COOKIE = '__Host-bm_session';
const SESSION_HOURS = 12;
const MAX_FAILED_LOGINS = 5;
const MONTH_COLS = Array.from({ length: 12 }, (_, i) => `m${i + 1}`);
const REAL_SQL = '(' + MONTH_COLS.map((m) => `coalesce(${m},0)`).join('+') + ')';
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

class HttpError extends Error {
  constructor(public status: 400 | 401 | 403 | 404 | 409 | 429, message: string, public code?: string) {
    super(message);
  }
}

// ---------- small helpers ----------

const num = (v: unknown): number => (v == null ? 0 : Number(v));
const numOrNull = (v: unknown): number | null => (v == null ? null : Number(v));
const round2 = (v: number) => Math.round(v * 100) / 100;

function toAmount(v: unknown, label: string, opts: { nullable?: boolean; negative?: boolean } = {}): number | null {
  if (v === null || v === undefined || v === '') {
    if (opts.nullable) return null;
    throw new HttpError(400, `${label} is required`);
  }
  const n = typeof v === 'number' ? v : Number(String(v).replace(/,/g, ''));
  if (!Number.isFinite(n) || Math.abs(n) >= 1e15) throw new HttpError(400, `${label} must be a number`);
  if (!opts.negative && n < 0) throw new HttpError(400, `${label} cannot be negative`);
  return round2(n);
}

function toText(v: unknown, label: string, max: number, required = false): string {
  const s = v == null ? '' : String(v).trim();
  if (required && !s) throw new HttpError(400, `${label} is required`);
  if (s.length > max) throw new HttpError(400, `${label} is too long (max ${max} characters)`);
  return s;
}

function toInt(v: unknown, label: string): number {
  const n = Number(v);
  if (!Number.isInteger(n)) throw new HttpError(400, `${label} is invalid`);
  return n;
}

function toYear(v: unknown): number {
  const y = toInt(v, 'Year');
  if (y < 2000 || y > 2100) throw new HttpError(400, 'Year must be between 2000 and 2100');
  return y;
}

function toType(v: unknown): WpType {
  const t = String(v ?? '').trim().toUpperCase();
  if (t !== 'OPEX' && t !== 'CAPEX') throw new HttpError(400, 'Type must be OPEX or CAPEX');
  return t;
}

function typeFilter(v: string | undefined): TypeFilter {
  const t = (v ?? 'ALL').toUpperCase();
  return t === 'OPEX' || t === 'CAPEX' ? t : 'ALL';
}

async function body<T = Record<string, unknown>>(c: C): Promise<T> {
  try {
    const b = await c.req.json();
    if (!b || typeof b !== 'object') throw new Error();
    return b as T;
  } catch {
    throw new HttpError(400, 'Request body must be JSON');
  }
}

async function sha256(text: string): Promise<string> {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomToken(): string {
  const b = new Uint8Array(32);
  crypto.getRandomValues(b);
  return btoa(String.fromCharCode(...b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function isUniqueViolation(e: unknown): boolean {
  const code = (e as { code?: string })?.code;
  return code === '23505' || /duplicate key/i.test(String((e as Error)?.message ?? ''));
}

function wpOut(r: Record<string, unknown>): WorkProgram {
  const months = MONTH_COLS.map((m) => numOrNull(r[m]));
  return {
    id: num(r.id),
    departmentId: num(r.department_id),
    year: num(r.year),
    type: r.type as WpType,
    name: String(r.name),
    glCode: (r.gl_code as string | null) ?? null,
    wbsCode: (r.wbs_code as string | null) ?? null,
    rkap: num(r.rkap),
    wpb: num(r.wpb),
    prognosis: num(r.prognosis),
    months,
    realization: round2(months.reduce<number>((a, b) => a + (b ?? 0), 0)),
    remarks: String(r.remarks ?? ''),
    updatedAt: String(r.updated_at),
    updatedBy: (r.updated_by_name as string | null) ?? null,
  };
}

const glOut = (g: Record<string, unknown>): GlAccount => ({ code: String(g.code), name: String(g.name), active: !!g.active, hasProjects: !!g.has_projects });

const PROJECT_STATUSES: ProjectStatus[] = ['ON_PROGRESS', 'COMPLETED', 'CANCELLED'];
function projectOut(r: Record<string, unknown>): Project {
  return {
    id: num(r.id), workProgramId: num(r.work_program_id), name: String(r.name), status: r.status as ProjectStatus,
    budget: num(r.budget), cost: num(r.cost), costMonth: num(r.cost_month), remarks: String(r.remarks ?? ''),
    updatedAt: String(r.updated_at), updatedBy: (r.updated_by_name as string | null) ?? null,
  };
}
function parseProjectInput(b: Record<string, unknown>): ProjectInput {
  const status = String(b.status ?? 'ON_PROGRESS').toUpperCase() as ProjectStatus;
  if (!PROJECT_STATUSES.includes(status)) throw new HttpError(400, 'Status must be On progress, Completed or Cancelled');
  const month = toInt(b.costMonth, 'Cost month');
  if (month < 1 || month > 12) throw new HttpError(400, 'Cost month must be January to December');
  return {
    name: toText(b.name, 'Project name', 300, true),
    status,
    budget: toAmount(b.budget ?? 0, 'Project budget') as number,
    cost: toAmount(b.cost ?? 0, 'Project cost') as number,
    costMonth: month,
    remarks: toText(b.remarks, 'Remarks', 2000),
  };
}
/** Adds `delta` to one month of a program's realization; a month that ends at exactly 0 goes back to "not entered". */
function realizationDelta(programId: number, month: number, delta: number, userId: number): Stmt {
  const col = `m${month}`; // month is validated 1-12
  return {
    text: `update work_programs set ${col} = nullif(round(coalesce(${col}, 0) + $2, 2), 0), updated_at = now(), updated_by = $3 where id = $1`,
    params: [programId, delta, userId],
  };
}
const PROJECT_SELECT = `select p.*, u.display_name as updated_by_name from wp_projects p left join users u on u.id = p.updated_by`;

const WP_SELECT = `select w.*, u.display_name as updated_by_name from work_programs w left join users u on u.id = w.updated_by`;

function canEdit(user: Me, departmentId: number): boolean {
  return user.role === 'admin' || (user.role === 'editor' && user.departmentId === departmentId);
}

function requireEdit(user: Me, departmentId: number) {
  if (!canEdit(user, departmentId)) throw new HttpError(403, 'You can only change work programs of your own department');
}

function requireAdmin(user: Me) {
  if (user.role !== 'admin') throw new HttpError(403, 'Admin only');
}

function audit(userId: number | null, action: string, entity: string, entityId: string | number | null, detail: unknown = {}): Stmt {
  return {
    text: 'insert into audit_log (user_id, action, entity, entity_id, detail) values ($1, $2, $3, $4, $5::jsonb)',
    params: [userId, action, entity, entityId == null ? null : String(entityId), JSON.stringify(detail)],
  };
}

async function fieldId(db: Db): Promise<number> {
  const rows = await db.query<{ id: number }>('select id from fields order by id limit 1');
  if (!rows.length) throw new HttpError(404, 'No field configured');
  return num(rows[0].id);
}

async function department(db: Db, id: number): Promise<Department> {
  const rows = await db.query<Department>('select id, name, color from departments where id = $1', [id]);
  if (!rows.length) throw new HttpError(404, 'Department not found');
  return { id: num(rows[0].id), name: rows[0].name, color: rows[0].color };
}

function lastMonthOf(row: Record<string, unknown>): number {
  let last = 0;
  MONTH_COLS.forEach((m, i) => { if (row[m] != null) last = i + 1; });
  return last;
}

function totalsOut(r: Record<string, unknown>): Totals {
  return { rkap: num(r.rkap), wpb: num(r.wpb), prognosis: num(r.prognosis), realization: round2(num(r.realization)), count: num(r.count) };
}

function parseWpInput(b: Record<string, unknown>): WorkProgramInput {
  const monthsIn = Array.isArray(b.months) ? b.months : [];
  if (monthsIn.length > 12) throw new HttpError(400, 'Too many months');
  const months = MONTH_NAMES.map((m, i) => toAmount(monthsIn[i], `Realization ${m}`, { nullable: true, negative: true }));
  const gl = toText(b.glCode, 'GL account', 40);
  const wbs = toText(b.wbsCode, 'WBS number', 60);
  return {
    departmentId: toInt(b.departmentId, 'Department'),
    year: toYear(b.year),
    type: toType(b.type),
    name: toText(b.name, 'Work program name', 300, true),
    glCode: gl || null,
    wbsCode: wbs || null,
    rkap: toAmount(b.rkap ?? 0, 'RKAP') as number,
    wpb: toAmount(b.wpb ?? 0, 'WP&B') as number,
    prognosis: toAmount(b.prognosis ?? 0, 'Prognosis') as number,
    months,
    remarks: toText(b.remarks, 'Remarks', 2000),
  };
}

// ---------- spreadsheet upload planning ----------

const UPLOAD_FIELDS: { key: 'type' | 'glCode' | 'wbsCode' | 'rkap' | 'wpb' | 'prognosis' | 'remarks'; col: string; label: string }[] = [
  { key: 'type', col: 'type', label: 'Type' },
  { key: 'glCode', col: 'gl_code', label: 'GL account' },
  { key: 'wbsCode', col: 'wbs_code', label: 'WBS number' },
  { key: 'rkap', col: 'rkap', label: 'RKAP' },
  { key: 'wpb', col: 'wpb', label: 'WP&B' },
  { key: 'prognosis', col: 'prognosis', label: 'Prognosis' },
  { key: 'remarks', col: 'remarks', label: 'Remarks' },
];

interface PlannedUpdate { id: number; name: string; set: Record<string, unknown> }
interface PlannedCreate { name: string; values: Record<string, unknown> }

async function planUpload(db: Db, user: Me, req: UploadRequest) {
  const year = toYear(req.year);
  const departmentId = toInt(req.departmentId, 'Department');
  const dept = await department(db, departmentId);
  requireEdit(user, departmentId);
  if (!Array.isArray(req.rows)) throw new HttpError(400, 'No rows in the file');
  if (req.rows.length > 3000) throw new HttpError(400, 'Too many rows (max 3000)');
  const addNew = !!req.addNew && user.role === 'admin';
  const fid = await fieldId(db);

  const existing = await db.query(`select * from work_programs where field_id = $1 and department_id = $2 and year = $3`, [fid, departmentId, year]);
  const byName = new Map(existing.map((r) => [String(r.name), r]));

  const plan: UploadPlan = { matched: [], unchanged: [], created: [], unmatched: [], errors: [] };
  const updates: PlannedUpdate[] = [];
  const creates: PlannedCreate[] = [];

  const seen = new Map<string, number>();
  for (const raw of req.rows as UploadRow[]) {
    const rowNo = Number(raw?.row) || 0;
    const name = String(raw?.name ?? '').trim();
    if (!name) continue;
    if (seen.has(name)) {
      plan.errors.push({ row: rowNo, name, message: `Same work program name as row ${seen.get(name)}; only the first one is used` });
      continue;
    }
    seen.set(name, rowNo);

    // Read the values that are filled in; blank = leave unchanged.
    const vals: Record<string, unknown> = {};
    try {
      if (raw.type != null && String(raw.type).trim() !== '') vals.type = toType(raw.type);
      // A combined "GL / WBS" column is a WBS number for CAPEX and a GL account for OPEX.
      if (raw.code != null && String(raw.code).trim() !== '') {
        const finalType = (vals.type as string | undefined) ?? (byName.get(name)?.type as string | undefined) ?? 'OPEX';
        if (finalType === 'CAPEX') vals.wbs_code = toText(raw.code, 'WBS number', 60);
        else vals.gl_code = toText(raw.code, 'GL account', 40);
      }
      if (raw.glCode != null && String(raw.glCode).trim() !== '') vals.gl_code = toText(raw.glCode, 'GL account', 40);
      if (raw.wbsCode != null && String(raw.wbsCode).trim() !== '') vals.wbs_code = toText(raw.wbsCode, 'WBS number', 60);
      if (raw.rkap != null) vals.rkap = toAmount(raw.rkap, 'RKAP');
      if (raw.wpb != null) vals.wpb = toAmount(raw.wpb, 'WP&B');
      if (raw.prognosis != null) vals.prognosis = toAmount(raw.prognosis, 'Prognosis');
      if (raw.remarks != null && String(raw.remarks).trim() !== '') vals.remarks = toText(raw.remarks, 'Remarks', 2000);
      const months = Array.isArray(raw.months) ? raw.months : [];
      MONTH_COLS.forEach((m, i) => {
        if (months[i] != null) vals[m] = toAmount(months[i], `Realization ${MONTH_NAMES[i]}`, { negative: true });
      });
      if (name.length > 300) throw new HttpError(400, 'Work program name is too long');
    } catch (e) {
      plan.errors.push({ row: rowNo, name, message: (e as Error).message });
      continue;
    }

    const cur = byName.get(name);
    if (cur) {
      const changes: UploadChange[] = [];
      const set: Record<string, unknown> = {};
      for (const f of UPLOAD_FIELDS) {
        if (!(f.col in vals)) continue;
        const from = f.col === 'rkap' || f.col === 'wpb' || f.col === 'prognosis' ? num(cur[f.col]) : ((cur[f.col] as string | null) ?? null);
        if (from !== vals[f.col]) {
          changes.push({ field: f.key, label: f.label, from, to: vals[f.col] as string | number });
          set[f.col] = vals[f.col];
        }
      }
      MONTH_COLS.forEach((m, i) => {
        if (!(m in vals)) return;
        const from = numOrNull(cur[m]);
        if (from !== vals[m]) {
          changes.push({ field: m, label: `Realization ${MONTH_NAMES[i]}`, from, to: vals[m] as number });
          set[m] = vals[m];
        }
      });
      const after = { ...cur, ...set };
      const warnings = budgetWarnings(after);
      if (changes.length) {
        plan.matched.push({ row: rowNo, id: num(cur.id), name, changes, warnings });
        updates.push({ id: num(cur.id), name, set });
      } else {
        plan.unchanged.push({ row: rowNo, name });
      }
    } else if (addNew) {
      const values = { type: 'OPEX', ...vals };
      plan.created.push({ row: rowNo, name, warnings: budgetWarnings(values) });
      creates.push({ name, values });
    } else {
      plan.unmatched.push({ row: rowNo, name });
    }
  }
  return { plan, updates, creates, fid, year, departmentId, dept, addNew };
}

function budgetWarnings(r: Record<string, unknown>): string[] {
  const w: string[] = [];
  const rkap = num(r.rkap);
  if (num(r.prognosis) > rkap) w.push('Prognosis is above RKAP');
  const real = MONTH_COLS.reduce((a, m) => a + num(r[m]), 0);
  if (real > rkap) w.push('Realization is above RKAP');
  return w;
}

// ---------- the app ----------

export function createApp(makeDb: (env: Env) => Db, opts: { secureCookies?: boolean } = {}) {
  const secure = opts.secureCookies ?? true;
  const app = new Hono<{ Bindings: Env; Variables: Vars }>();

  app.onError((err, c) => {
    if (err instanceof HttpError) return c.json({ error: err.message, code: err.code }, err.status);
    console.error(err);
    return c.json({ error: 'Something went wrong. Please try again.' }, 500);
  });

  // Every API response: never cached, never indexed; cross-site writes refused.
  app.use('/api/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
      const origin = c.req.header('origin');
      if (origin) {
        let ok = false;
        try { ok = new URL(origin).host === new URL(c.req.url).host; } catch { ok = false; }
        if (!ok) throw new HttpError(403, 'Cross-site request refused');
      } else if (!(c.req.header('content-type') ?? '').includes('application/json')) {
        throw new HttpError(400, 'Request body must be JSON');
      }
    }
    c.set('db', makeDb(c.env));
    await next();
  });

  app.get('/api/health', (c) => c.json({ ok: true }));

  // ----- sign in -----
  app.post('/api/auth/login', async (c) => {
    const db = c.get('db');
    const b = await body(c);
    const username = toText(b.username, 'Username', 60).toLowerCase();
    const password = typeof b.password === 'string' ? b.password : '';
    if (!username || !password || password.length > 200) throw new HttpError(400, 'Enter your username and password');
    const rows = await db.query(
      `select id, active, coalesce(locked_until > now(), false) as locked, (password_hash = crypt($2, password_hash)) as ok
       from users where username = $1`,
      [username, password],
    );
    const u = rows[0];
    if (!u || !u.active) throw new HttpError(401, 'Wrong username or password');
    if (u.locked) throw new HttpError(429, 'Too many wrong attempts. Try again in 15 minutes.');
    if (!u.ok) {
      await db.batch([
        {
          text: `update users set failed_logins = failed_logins + 1,
                 locked_until = case when failed_logins + 1 >= $2 then now() + interval '15 minutes' else locked_until end
                 where id = $1`,
          params: [u.id, MAX_FAILED_LOGINS],
        },
        audit(num(u.id), 'login_failed', 'user', num(u.id)),
      ]);
      throw new HttpError(401, 'Wrong username or password');
    }
    const token = randomToken();
    await db.batch([
      { text: 'update users set failed_logins = 0, locked_until = null where id = $1', params: [u.id] },
      { text: 'delete from sessions where expires_at < now()' },
      {
        text: `insert into sessions (token_hash, user_id, expires_at) values ($1, $2, now() + make_interval(hours => $3))`,
        params: [await sha256(token), u.id, SESSION_HOURS],
      },
      audit(num(u.id), 'login', 'user', num(u.id)),
    ]);
    setCookie(c, COOKIE, token, { httpOnly: true, secure, sameSite: 'Strict', path: '/', maxAge: SESSION_HOURS * 3600 });
    return c.json(await loadMe(db, num(u.id)));
  });

  async function loadMe(db: Db, id: number): Promise<Me> {
    const r = (await db.query(`select id, username, display_name, role, department_id, must_change_password from users where id = $1`, [id]))[0];
    return {
      id: num(r.id), username: String(r.username), displayName: String(r.display_name), role: r.role as Role,
      departmentId: numOrNull(r.department_id), mustChangePassword: !!r.must_change_password,
    };
  }

  // ----- everything below needs a session -----
  const requireSession = async (c: C, next: Next) => {
    const db = c.get('db');
    const token = getCookie(c, COOKIE);
    if (!token) throw new HttpError(401, 'Please sign in');
    const th = await sha256(token);
    const rows = await db.query(
      `select u.id, u.username, u.display_name, u.role, u.department_id, u.must_change_password
       from sessions s join users u on u.id = s.user_id
       where s.token_hash = $1 and s.expires_at > now() and u.active`,
      [th],
    );
    if (!rows.length) {
      deleteCookie(c, COOKIE, { path: '/', secure });
      throw new HttpError(401, 'Your session has ended. Please sign in again.');
    }
    const r = rows[0];
    const user: Me = {
      id: num(r.id), username: String(r.username), displayName: String(r.display_name), role: r.role as Role,
      departmentId: numOrNull(r.department_id), mustChangePassword: !!r.must_change_password,
    };
    c.set('user', user);
    c.set('tokenHash', th);
    if (user.mustChangePassword && !c.req.path.startsWith('/api/auth/')) {
      throw new HttpError(403, 'Please set a new password first', 'MUST_CHANGE_PASSWORD');
    }
    await next();
  };
  app.use('/api/*', async (c, next) => {
    if (c.req.path === '/api/health' || c.req.path === '/api/auth/login') return next();
    return requireSession(c, next);
  });

  app.get('/api/auth/me', (c) => c.json(c.get('user')));

  app.post('/api/auth/logout', async (c) => {
    await c.get('db').query('delete from sessions where token_hash = $1', [c.get('tokenHash')]);
    deleteCookie(c, COOKIE, { path: '/', secure });
    return c.json({ ok: true });
  });

  app.post('/api/auth/password', async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const b = await body(c);
    const current = typeof b.current === 'string' ? b.current : '';
    const next = typeof b.next === 'string' ? b.next : '';
    if (next.length < 10) throw new HttpError(400, 'New password must be at least 10 characters');
    if (next.length > 200) throw new HttpError(400, 'New password is too long');
    if (next === current) throw new HttpError(400, 'New password must be different from the current one');
    const ok = await db.query(`select (password_hash = crypt($2, password_hash)) as ok from users where id = $1`, [user.id, current]);
    if (!ok[0]?.ok) throw new HttpError(400, 'Current password is wrong');
    await db.batch([
      { text: `update users set password_hash = crypt($2, gen_salt('bf', 10)), must_change_password = false where id = $1`, params: [user.id, next] },
      { text: 'delete from sessions where user_id = $1 and token_hash <> $2', params: [user.id, c.get('tokenHash')] },
      audit(user.id, 'password_changed', 'user', user.id),
    ]);
    return c.json(await loadMe(db, user.id));
  });

  // ----- reference data -----
  app.get('/api/meta', async (c) => {
    const db = c.get('db');
    const [field] = await db.query('select id, name from fields order by id limit 1');
    const departments = await db.query('select id, name, color from departments order by sort, id');
    const years = (await db.query('select distinct year from work_programs order by year')).map((r) => num(r.year));
    const gl = await db.query('select code, name, active, has_projects from gl_accounts order by code');
    const thisYear = new Date().getUTCFullYear();
    const meta: Meta = {
      field: { id: num(field.id), name: String(field.name) },
      departments: departments.map((d) => ({ id: num(d.id), name: String(d.name), color: String(d.color) })),
      years,
      defaultYear: years.includes(thisYear) || years.length === 0 ? thisYear : years[years.length - 1],
      glAccounts: gl.map(glOut),
    };
    return c.json(meta);
  });

  // ----- dashboard -----
  app.get('/api/dashboard', async (c) => {
    const db = c.get('db');
    const year = toYear(c.req.query('year') ?? new Date().getUTCFullYear());
    const type = typeFilter(c.req.query('type'));
    const fid = await fieldId(db);
    const tf = type === 'ALL' ? null : type;
    const depts = await db.query(
      `select d.id, d.name, d.color,
              coalesce(sum(w.rkap),0) rkap, coalesce(sum(w.wpb),0) wpb, coalesce(sum(w.prognosis),0) prognosis,
              coalesce(sum(${REAL_SQL}),0) realization, count(w.id) count
       from departments d
       left join work_programs w on w.department_id = d.id and w.field_id = $1 and w.year = $2 and ($3::text is null or w.type = $3)
       group by d.id order by d.sort, d.id`,
      [fid, year, tf],
    );
    const [m] = await db.query(
      `select ${MONTH_COLS.map((x) => `sum(${x}) ${x}`).join(', ')},
              coalesce(sum(${REAL_SQL}) filter (where type = 'OPEX'),0) opex_real,
              coalesce(sum(${REAL_SQL}) filter (where type = 'CAPEX'),0) capex_real
       from work_programs where field_id = $1 and year = $2 and ($3::text is null or type = $3)`,
      [fid, year, tf],
    );
    const departments = depts.map((d) => ({ id: num(d.id), name: String(d.name), color: String(d.color), ...totalsOut(d) }));
    const sum = (k: keyof Totals) => round2(departments.reduce((a, d) => a + d[k], 0));
    const data: DashboardData = {
      year, type,
      totals: {
        rkap: sum('rkap'), wpb: sum('wpb'), prognosis: sum('prognosis'), realization: sum('realization'), count: sum('count'),
        opexRealization: num(m.opex_real), capexRealization: num(m.capex_real),
      },
      departments,
      months: MONTH_COLS.map((x) => numOrNull(m[x])),
      lastMonth: lastMonthOf(m),
    };
    return c.json(data);
  });

  app.get('/api/departments/:id/summary', async (c) => {
    const db = c.get('db');
    const dept = await department(db, toInt(c.req.param('id'), 'Department'));
    const year = toYear(c.req.query('year') ?? new Date().getUTCFullYear());
    const type = typeFilter(c.req.query('type'));
    const tf = type === 'ALL' ? null : type;
    const fid = await fieldId(db);
    const programs = (await db.query(
      `${WP_SELECT} where w.field_id = $1 and w.department_id = $2 and w.year = $3 and ($4::text is null or w.type = $4) order by w.rkap desc, w.name`,
      [fid, dept.id, year, tf],
    )).map(wpOut);
    const [f] = await db.query(`select coalesce(sum(rkap),0) rkap from work_programs where field_id = $1 and year = $2 and ($3::text is null or type = $3)`, [fid, year, tf]);
    const yearly = await db.query(
      `select year, sum(rkap) rkap, sum(${REAL_SQL}) realization, ${MONTH_COLS.map((x) => `sum(${x}) ${x}`).join(', ')}
       from work_programs where field_id = $1 and department_id = $2 and ($3::text is null or type = $3)
       group by year order by year`,
      [fid, dept.id, tf],
    );
    const t = programs.reduce(
      (a, p) => ({ rkap: a.rkap + p.rkap, wpb: a.wpb + p.wpb, prognosis: a.prognosis + p.prognosis, realization: a.realization + p.realization, count: a.count + 1 }),
      { rkap: 0, wpb: 0, prognosis: 0, realization: 0, count: 0 },
    );
    const yearRow = yearly.find((y) => num(y.year) === year);
    const out: DepartmentSummary = {
      department: dept, year, type,
      totals: { rkap: round2(t.rkap), wpb: round2(t.wpb), prognosis: round2(t.prognosis), realization: round2(t.realization), count: t.count },
      fieldRkap: num(f.rkap),
      lastMonth: yearRow ? lastMonthOf(yearRow) : 0,
      programs,
      yearly: yearly.map((y) => ({ year: num(y.year), rkap: num(y.rkap), realization: round2(num(y.realization)), lastMonth: lastMonthOf(y) })),
    };
    return c.json(out);
  });

  // ----- work programs -----
  app.get('/api/work-programs', async (c) => {
    const db = c.get('db');
    const year = toYear(c.req.query('year') ?? new Date().getUTCFullYear());
    const dept = c.req.query('departmentId');
    const type = typeFilter(c.req.query('type'));
    const fid = await fieldId(db);
    const rows = await db.query(
      `${WP_SELECT} where w.field_id = $1 and w.year = $2 and ($3::int is null or w.department_id = $3) and ($4::text is null or w.type = $4)
       order by w.department_id, w.id`,
      [fid, year, dept ? toInt(dept, 'Department') : null, type === 'ALL' ? null : type],
    );
    return c.json(rows.map(wpOut));
  });

  app.get('/api/work-programs/:id', async (c) => {
    const rows = await c.get('db').query(`${WP_SELECT} where w.id = $1`, [toInt(c.req.param('id'), 'Id')]);
    if (!rows.length) throw new HttpError(404, 'Work program not found');
    return c.json(wpOut(rows[0]));
  });

  const WP_COLS = ['department_id', 'year', 'type', 'name', 'gl_code', 'wbs_code', 'rkap', 'wpb', 'prognosis', ...MONTH_COLS, 'remarks'];
  const wpValues = (i: WorkProgramInput) => [i.departmentId, i.year, i.type, i.name, i.glCode, i.wbsCode, i.rkap, i.wpb, i.prognosis, ...i.months, i.remarks];

  app.post('/api/work-programs', async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const input = parseWpInput(await body(c));
    await department(db, input.departmentId);
    requireEdit(user, input.departmentId);
    const fid = await fieldId(db);
    const vals = wpValues(input);
    try {
      const [rows] = await db.batch([
        {
          text: `insert into work_programs (field_id, ${WP_COLS.join(', ')}, updated_by)
                 values ($1, ${WP_COLS.map((_, i) => `$${i + 2}`).join(', ')}, $${WP_COLS.length + 2}) returning id`,
          params: [fid, ...vals, user.id],
        },
        audit(user.id, 'create', 'work_program', null, { name: input.name, year: input.year, departmentId: input.departmentId }),
      ]);
      const id = num(rows[0].id);
      const out = await db.query(`${WP_SELECT} where w.id = $1`, [id]);
      return c.json(wpOut(out[0]), 201);
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, 'A work program with this exact name already exists for this department and year');
      throw e;
    }
  });

  app.put('/api/work-programs/:id', async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const id = toInt(c.req.param('id'), 'Id');
    const cur = (await db.query('select * from work_programs where id = $1', [id]))[0];
    if (!cur) throw new HttpError(404, 'Work program not found');
    requireEdit(user, num(cur.department_id));
    const input = parseWpInput(await body(c));
    await department(db, input.departmentId);
    requireEdit(user, input.departmentId);
    const vals = wpValues(input);
    const changed: Record<string, { from: unknown; to: unknown }> = {};
    WP_COLS.forEach((col, i) => {
      const from = cur[col] == null ? null : ['rkap', 'wpb', 'prognosis', ...MONTH_COLS, 'department_id', 'year'].includes(col) ? num(cur[col]) : cur[col];
      if (from !== vals[i]) changed[col] = { from, to: vals[i] };
    });
    try {
      await db.batch([
        {
          text: `update work_programs set ${WP_COLS.map((col, i) => `${col} = $${i + 2}`).join(', ')},
                 updated_at = now(), updated_by = $${WP_COLS.length + 2} where id = $1`,
          params: [id, ...vals, user.id],
        },
        audit(user.id, 'update', 'work_program', id, { name: input.name, changed }),
      ]);
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, 'A work program with this exact name already exists for this department and year');
      throw e;
    }
    const out = await db.query(`${WP_SELECT} where w.id = $1`, [id]);
    return c.json(wpOut(out[0]));
  });

  app.delete('/api/work-programs/:id', async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const id = toInt(c.req.param('id'), 'Id');
    const cur = (await db.query('select * from work_programs where id = $1', [id]))[0];
    if (!cur) throw new HttpError(404, 'Work program not found');
    requireEdit(user, num(cur.department_id));
    await db.batch([
      { text: 'delete from work_programs where id = $1', params: [id] },
      audit(user.id, 'delete', 'work_program', id, { snapshot: wpOut(cur) }),
    ]);
    return c.json({ ok: true });
  });

  // ----- project worklists (non-routine projects inside a work program) -----
  async function programMonths(db: Db, id: number): Promise<(number | null)[]> {
    const [r] = await db.query(`select ${MONTH_COLS.join(', ')} from work_programs where id = $1`, [id]);
    return MONTH_COLS.map((m) => numOrNull(r?.[m]));
  }

  app.get('/api/work-programs/:id/projects', async (c) => {
    const rows = await c.get('db').query(`${PROJECT_SELECT} where p.work_program_id = $1 order by p.id`, [toInt(c.req.param('id'), 'Id')]);
    return c.json(rows.map(projectOut));
  });

  app.post('/api/work-programs/:id/projects', async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const wpId = toInt(c.req.param('id'), 'Id');
    const [wp] = await db.query(
      `select w.*, coalesce(g.has_projects, false) as gl_has_projects from work_programs w left join gl_accounts g on g.code = w.gl_code where w.id = $1`, [wpId]);
    if (!wp) throw new HttpError(404, 'Work program not found');
    requireEdit(user, num(wp.department_id));
    if (!wp.gl_has_projects) throw new HttpError(400, 'This work program\'s GL account has no project worklist');
    const p = parseProjectInput(await body(c));
    const stmts: Stmt[] = [
      {
        text: `insert into wp_projects (work_program_id, name, status, budget, cost, cost_month, remarks, updated_by)
               values ($1, $2, $3, $4, $5, $6, $7, $8) returning id`,
        params: [wpId, p.name, p.status, p.budget, p.cost, p.costMonth, p.remarks, user.id],
      },
    ];
    if (p.cost) stmts.push(realizationDelta(wpId, p.costMonth, p.cost, user.id));
    stmts.push(audit(user.id, 'create', 'project', null, { program: wp.name, project: p.name, cost: p.cost, month: p.costMonth, status: p.status }));
    const [ins] = await db.batch(stmts);
    const [row] = await db.query(`${PROJECT_SELECT} where p.id = $1`, [ins[0].id]);
    const out: ProjectChange = { project: projectOut(row), months: await programMonths(db, wpId) };
    return c.json(out, 201);
  });

  app.put('/api/projects/:id', async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const id = toInt(c.req.param('id'), 'Id');
    const [cur] = await db.query(`select p.*, w.department_id, w.name as program_name from wp_projects p join work_programs w on w.id = p.work_program_id where p.id = $1`, [id]);
    if (!cur) throw new HttpError(404, 'Project not found');
    requireEdit(user, num(cur.department_id));
    const p = parseProjectInput(await body(c));
    const wpId = num(cur.work_program_id);
    const oldCost = num(cur.cost), oldMonth = num(cur.cost_month);
    const stmts: Stmt[] = [{
      text: `update wp_projects set name = $2, status = $3, budget = $4, cost = $5, cost_month = $6, remarks = $7, updated_at = now(), updated_by = $8 where id = $1`,
      params: [id, p.name, p.status, p.budget, p.cost, p.costMonth, p.remarks, user.id],
    }];
    // Move the cost in the program's realization: take the old amount out of the old month, put the new one in the new month.
    if (oldMonth === p.costMonth) {
      if (p.cost !== oldCost) stmts.push(realizationDelta(wpId, p.costMonth, round2(p.cost - oldCost), user.id));
    } else {
      if (oldCost) stmts.push(realizationDelta(wpId, oldMonth, -oldCost, user.id));
      if (p.cost) stmts.push(realizationDelta(wpId, p.costMonth, p.cost, user.id));
    }
    stmts.push(audit(user.id, 'update', 'project', id, {
      program: cur.program_name, project: p.name, status: p.status,
      cost: oldCost !== p.cost || oldMonth !== p.costMonth ? { from: `${oldCost} (month ${oldMonth})`, to: `${p.cost} (month ${p.costMonth})` } : undefined,
    }));
    await db.batch(stmts);
    const [row] = await db.query(`${PROJECT_SELECT} where p.id = $1`, [id]);
    const out: ProjectChange = { project: projectOut(row), months: await programMonths(db, wpId) };
    return c.json(out);
  });

  app.delete('/api/projects/:id', async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const id = toInt(c.req.param('id'), 'Id');
    const [cur] = await db.query(`select p.*, w.department_id, w.name as program_name from wp_projects p join work_programs w on w.id = p.work_program_id where p.id = $1`, [id]);
    if (!cur) throw new HttpError(404, 'Project not found');
    requireEdit(user, num(cur.department_id));
    const wpId = num(cur.work_program_id);
    const stmts: Stmt[] = [{ text: 'delete from wp_projects where id = $1', params: [id] }];
    if (num(cur.cost)) stmts.push(realizationDelta(wpId, num(cur.cost_month), -num(cur.cost), user.id));
    stmts.push(audit(user.id, 'delete', 'project', id, { program: cur.program_name, snapshot: projectOut(cur) }));
    await db.batch(stmts);
    const out: ProjectChange = { project: null, months: await programMonths(db, wpId) };
    return c.json(out);
  });

  /** GL account → work programs → projects, for one budget year. */
  app.get('/api/projects-by-gl', async (c) => {
    const db = c.get('db');
    const year = toYear(c.req.query('year') ?? new Date().getUTCFullYear());
    const dept = c.req.query('departmentId');
    const fid = await fieldId(db);
    const gls = await db.query('select code, name, active, has_projects from gl_accounts where has_projects order by code');
    const programs = await db.query(
      `select w.id, w.name, w.department_id, w.gl_code, w.rkap, ${REAL_SQL} as realization
       from work_programs w left join gl_accounts g on g.code = w.gl_code
       where w.field_id = $1 and w.year = $2 and ($3::int is null or w.department_id = $3)
         and (coalesce(g.has_projects, false) or exists (select 1 from wp_projects p where p.work_program_id = w.id))
       order by w.gl_code, w.name`,
      [fid, year, dept ? toInt(dept, 'Department') : null],
    );
    const ids = programs.map((r) => num(r.id));
    const projects = ids.length ? await db.query(`${PROJECT_SELECT} where p.work_program_id = any($1::int[]) order by p.work_program_id, p.id`, [ids]) : [];
    const known = new Set(gls.map((g) => String(g.code)));
    // a program whose GL was un-ticked but still has projects keeps showing under its GL
    const extra = [...new Set(programs.map((p) => String(p.gl_code ?? '')).filter((g) => g && !known.has(g)))];
    const extraGl = extra.length ? await db.query('select code, name, active, has_projects from gl_accounts where code = any($1::text[])', [extra]) : [];
    const out: ProjectsByGl = {
      year,
      glAccounts: [...gls, ...extraGl].map(glOut),
      programs: programs.map((r) => ({ id: num(r.id), name: String(r.name), departmentId: num(r.department_id), glCode: String(r.gl_code ?? ''), rkap: num(r.rkap), realization: round2(num(r.realization)) })),
      projects: projects.map(projectOut),
    };
    return c.json(out);
  });

  // ----- CAPEX S-curve schedule -----
  async function scheduleData(db: Db, cur: Record<string, unknown>): Promise<ScheduleData> {
    const wbs = (cur.wbs_code as string | null)?.trim();
    // Rows of the same project in other budget years share the WBS number; their realization feeds the cost line.
    const linked = wbs
      ? await db.query(`select * from work_programs where field_id = $1 and department_id = $2 and type = 'CAPEX' and wbs_code = $3 order by year`, [cur.field_id, cur.department_id, wbs])
      : [cur];
    const cost: Record<string, number> = {};
    for (const r of linked) {
      MONTH_COLS.forEach((m, i) => {
        if (r[m] != null) {
          const k = `${num(r.year)}-${String(i + 1).padStart(2, '0')}`;
          cost[k] = round2((cost[k] ?? 0) + num(r[m]));
        }
      });
    }
    const [sch] = await db.query(
      `select s.*, u.display_name as updated_by_name from capex_schedules s left join users u on u.id = s.updated_by where s.work_program_id = $1`,
      [cur.id],
    );
    const parse = (v: unknown) => (typeof v === 'string' ? JSON.parse(v) : v ?? {}) as Record<string, number>;
    return {
      schedule: sch
        ? {
            start: String(sch.start_month), finish: String(sch.finish_month), budget: numOrNull(sch.budget),
            plan: parse(sch.plan), actual: parse(sch.actual), updatedAt: String(sch.updated_at), updatedBy: (sch.updated_by_name as string | null) ?? null,
          }
        : null,
      cost,
      budgetDefault: round2(linked.reduce((a, r) => a + num(r.rkap), 0)),
      linkedYears: [...new Set(linked.map((r) => num(r.year)))],
    };
  }

  app.get('/api/work-programs/:id/schedule', async (c) => {
    const db = c.get('db');
    const cur = (await db.query('select * from work_programs where id = $1', [toInt(c.req.param('id'), 'Id')]))[0];
    if (!cur) throw new HttpError(404, 'Work program not found');
    return c.json(await scheduleData(db, cur));
  });

  app.put('/api/work-programs/:id/schedule', async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const id = toInt(c.req.param('id'), 'Id');
    const cur = (await db.query('select * from work_programs where id = $1', [id]))[0];
    if (!cur) throw new HttpError(404, 'Work program not found');
    requireEdit(user, num(cur.department_id));
    if (cur.type !== 'CAPEX') throw new HttpError(400, 'Only CAPEX programs have an S-curve schedule');
    const b = await body(c);
    const start = String(b.start ?? '').trim();
    const finish = String(b.finish ?? '').trim();
    if (!isMonthKey(start)) throw new HttpError(400, 'Start month is invalid');
    if (!isMonthKey(finish)) throw new HttpError(400, 'Finish month is invalid');
    if (finish < start) throw new HttpError(400, 'Finish month must be on or after the start month');
    const months = monthRange(start, finish);
    if (months.length > 120) throw new HttpError(400, 'A schedule can cover at most 10 years');
    const budget = b.budget == null || b.budget === '' ? null : toAmount(b.budget, 'Project budget');
    const pcts = (v: unknown, label: string) => {
      const out: Record<string, number> = {};
      if (v && typeof v === 'object') {
        for (const [k, raw] of Object.entries(v as Record<string, unknown>)) {
          if (raw == null || raw === '') continue;
          if (!months.includes(k)) continue; // months outside the schedule are dropped
          const n = Number(raw);
          if (!Number.isFinite(n) || n < 0 || n > 100) throw new HttpError(400, `${label} for ${k} must be between 0 and 100`);
          out[k] = Math.round(n * 10) / 10;
        }
      }
      return out;
    };
    const plan = pcts(b.plan, 'Plan %');
    const actual = pcts(b.actual, 'Actual %');
    await db.batch([
      {
        text: `insert into capex_schedules (work_program_id, start_month, finish_month, budget, plan, actual, updated_by, updated_at)
               values ($1, $2, $3, $4, $5::jsonb, $6::jsonb, $7, now())
               on conflict (work_program_id) do update set start_month = $2, finish_month = $3, budget = $4, plan = $5::jsonb,
                 actual = $6::jsonb, updated_by = $7, updated_at = now()`,
        params: [id, start, finish, budget, JSON.stringify(plan), JSON.stringify(actual), user.id],
      },
      audit(user.id, 'update', 'schedule', id, { name: cur.name, start, finish, actualMonths: Object.keys(actual).length }),
    ]);
    return c.json(await scheduleData(db, cur));
  });

  // ----- spreadsheet upload -----
  app.post('/api/upload/preview', async (c) => {
    const { plan } = await planUpload(c.get('db'), c.get('user'), await body<UploadRequest>(c));
    return c.json(plan);
  });

  app.post('/api/upload/apply', async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    const req = await body<UploadRequest>(c);
    const p = await planUpload(db, user, req);
    const stmts: Stmt[] = [];
    for (const u of p.updates) {
      const cols = Object.keys(u.set);
      stmts.push({
        text: `update work_programs set ${cols.map((col, i) => `${col} = $${i + 2}`).join(', ')}, updated_at = now(), updated_by = $${cols.length + 2} where id = $1`,
        params: [u.id, ...cols.map((col) => u.set[col]), user.id],
      });
    }
    for (const cr of p.creates) {
      const cols = Object.keys(cr.values);
      stmts.push({
        text: `insert into work_programs (field_id, department_id, year, name, ${cols.join(', ')}, updated_by)
               values ($1, $2, $3, $4, ${cols.map((_, i) => `$${i + 5}`).join(', ')}, $${cols.length + 5})`,
        params: [p.fid, p.departmentId, p.year, cr.name, ...cols.map((col) => cr.values[col]), user.id],
      });
    }
    stmts.push(audit(user.id, 'upload', 'work_program', null, {
      year: p.year, department: p.dept.name, updated: p.plan.matched.map((m) => m.name), created: p.plan.created.map((m) => m.name),
      unmatched: p.plan.unmatched.length, errors: p.plan.errors.length,
    }));
    try {
      await db.batch(stmts);
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, 'Someone changed these work programs at the same time. Please upload again.');
      throw e;
    }
    return c.json({ ...p.plan, applied: true });
  });

  // ----- GL accounts -----
  app.get('/api/gl-accounts', async (c) => {
    const rows = await c.get('db').query('select code, name, active, has_projects from gl_accounts order by code');
    return c.json(rows.map(glOut));
  });

  app.post('/api/gl-accounts', async (c) => {
    const user = c.get('user');
    requireAdmin(user);
    const b = await body(c);
    const code = toText(b.code, 'GL code', 40, true);
    const name = toText(b.name, 'GL name', 200);
    const hasProjects = b.hasProjects === true;
    try {
      await c.get('db').batch([
        { text: 'insert into gl_accounts (code, name, has_projects) values ($1, $2, $3)', params: [code, name, hasProjects] },
        audit(user.id, 'create', 'gl_account', code, { name, hasProjects }),
      ]);
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, 'This GL code already exists');
      throw e;
    }
    return c.json({ code, name, active: true, hasProjects }, 201);
  });

  app.put('/api/gl-accounts/:code', async (c) => {
    const user = c.get('user');
    requireAdmin(user);
    const code = c.req.param('code');
    const b = await body(c);
    const name = toText(b.name, 'GL name', 200);
    const active = b.active !== false;
    const hasProjects = b.hasProjects === true;
    const [r] = await c.get('db').batch([
      { text: 'update gl_accounts set name = $2, active = $3, has_projects = $4 where code = $1 returning code', params: [code, name, active, hasProjects] },
      audit(user.id, 'update', 'gl_account', code, { name, active, hasProjects }),
    ]);
    if (!r.length) throw new HttpError(404, 'GL account not found');
    return c.json({ code, name, active, hasProjects });
  });

  // ----- users (admin) -----
  const userOut = (r: Record<string, unknown>): UserRow => ({
    id: num(r.id), username: String(r.username), displayName: String(r.display_name), role: r.role as Role,
    departmentId: numOrNull(r.department_id), active: !!r.active, mustChangePassword: !!r.must_change_password,
    lockedUntil: r.locked_until && new Date(String(r.locked_until)) > new Date() ? String(r.locked_until) : null,
    createdAt: String(r.created_at),
  });

  async function parseUserInput(db: Db, b: Record<string, unknown>) {
    const role = String(b.role ?? '') as Role;
    if (!['admin', 'editor', 'viewer'].includes(role)) throw new HttpError(400, 'Role must be admin, editor or viewer');
    const departmentId = b.departmentId == null || b.departmentId === '' ? null : toInt(b.departmentId, 'Department');
    if (departmentId != null) await department(db, departmentId);
    if (role === 'editor' && departmentId == null) throw new HttpError(400, 'An editor needs a department');
    return { role, departmentId, displayName: toText(b.displayName, 'Name', 100, true) };
  }

  app.get('/api/users', async (c) => {
    requireAdmin(c.get('user'));
    const rows = await c.get('db').query('select * from users order by id');
    return c.json(rows.map(userOut));
  });

  app.post('/api/users', async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    requireAdmin(user);
    const b = await body(c);
    const username = toText(b.username, 'Username', 60, true).toLowerCase();
    if (!/^[a-z0-9._-]{3,60}$/.test(username)) throw new HttpError(400, 'Username: 3–60 characters, letters, numbers, dot, dash or underscore');
    const password = typeof b.password === 'string' ? b.password : '';
    if (password.length < 10) throw new HttpError(400, 'Temporary password must be at least 10 characters');
    const u = await parseUserInput(db, b);
    try {
      const [rows] = await db.batch([
        {
          text: `insert into users (username, display_name, password_hash, role, department_id, must_change_password)
                 values ($1, $2, crypt($3, gen_salt('bf', 10)), $4, $5, true) returning *`,
          params: [username, u.displayName, password, u.role, u.departmentId],
        },
        audit(user.id, 'create', 'user', username, { role: u.role, departmentId: u.departmentId }),
      ]);
      return c.json(userOut(rows[0]), 201);
    } catch (e) {
      if (isUniqueViolation(e)) throw new HttpError(409, 'This username is already taken');
      throw e;
    }
  });

  app.put('/api/users/:id', async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    requireAdmin(user);
    const id = toInt(c.req.param('id'), 'Id');
    const b = await body(c);
    const u = await parseUserInput(db, b);
    const active = b.active !== false;
    if (id === user.id && (u.role !== 'admin' || !active)) throw new HttpError(400, 'You cannot remove your own admin access');
    const [rows] = await db.batch([
      { text: 'update users set display_name = $2, role = $3, department_id = $4, active = $5 where id = $1 returning *', params: [id, u.displayName, u.role, u.departmentId, active] },
      { text: 'delete from sessions where user_id = $1 and $2 = false', params: [id, active] },
      audit(user.id, 'update', 'user', id, { ...u, active }),
    ]);
    if (!rows.length) throw new HttpError(404, 'User not found');
    return c.json(userOut(rows[0]));
  });

  app.post('/api/users/:id/password', async (c) => {
    const db = c.get('db');
    const user = c.get('user');
    requireAdmin(user);
    const id = toInt(c.req.param('id'), 'Id');
    const b = await body(c);
    const password = typeof b.password === 'string' ? b.password : '';
    if (password.length < 10) throw new HttpError(400, 'Temporary password must be at least 10 characters');
    const [rows] = await db.batch([
      {
        text: `update users set password_hash = crypt($2, gen_salt('bf', 10)), must_change_password = true, failed_logins = 0, locked_until = null
               where id = $1 returning *`,
        params: [id, password],
      },
      { text: 'delete from sessions where user_id = $1', params: [id] },
      audit(user.id, 'reset_password', 'user', id),
    ]);
    if (!rows.length) throw new HttpError(404, 'User not found');
    return c.json(userOut(rows[0]));
  });

  // ----- activity log (admin) -----
  app.get('/api/audit', async (c) => {
    requireAdmin(c.get('user'));
    const rows = await c.get('db').query(
      `select a.*, u.display_name from audit_log a left join users u on u.id = a.user_id order by a.at desc, a.id desc limit 300`,
    );
    return c.json(rows.map((r): AuditRow => ({
      id: num(r.id), at: String(r.at), user: (r.display_name as string) ?? null, action: String(r.action),
      entity: String(r.entity), entityId: (r.entity_id as string) ?? null,
      detail: (typeof r.detail === 'string' ? JSON.parse(r.detail) : r.detail) as Record<string, unknown>,
    })));
  });

  // ----- PDF export (the PDF is built in the browser; this only records who exported what) -----
  app.post('/api/exports', async (c) => {
    const user = c.get('user');
    const b = await body(c);
    const list = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, max).map((x) => toText(x, 'Value', 60)) : []);
    const detail = { year: toYear(b.year), type: typeFilter(String(b.type ?? 'ALL')), departments: list(b.departments, 10), pages: list(b.pages, 5) };
    const s = audit(user.id, 'export_pdf', 'report', null, detail);
    await c.get('db').query(s.text, s.params);
    return c.json({ ok: true });
  });

  app.all('/api/*', () => { throw new HttpError(404, 'Not found'); });

  return app;
}
