# Budget Monitor – 99 FIELD

Monitoring of yearly OPEX & CAPEX spending: **RKAP, WP&B, Prognosis (full year) and monthly Realization (Jan–Dec)** per work program, per department (Production, Maintenance, Engineering, SCM, HSSE). All amounts in USD; every percentage is compared with RKAP.

Confidential: nothing but the sign-in page is shown until a user signs in. Every data request needs a valid session; pages and API responses are marked `noindex` and never cached.

## Screens

| Screen | What it does |
|---|---|
| Dashboard | Totals for the selected year (and OPEX / CAPEX filter), pie of 99 FIELD RKAP by department, department table, monthly realization chart. Click a slice or a department to open it. |
| Department page | Pie of the department's RKAP by work program, RKAP vs realization per year, full work program list (style C table: tinted header, soft grid, % of RKAP chip). |
| Export PDF | On the dashboard and each department page. A4 landscape PDF built in the browser: overview, work program table, optional monthly realization table; several departments = one file with a 99 FIELD summary first. Logo, CONFIDENTIAL, printed-by and page numbers on every page; every export is logged. |
| Work programs | List + form panel: department, year, type, name, GL account (OPEX) or WBS number (CAPEX), RKAP, WP&B, prognosis, Jan–Dec realization, remarks. Totals and % of RKAP calculate while typing. |
| CAPEX S-curve | In the form of every CAPEX program: start and finish month (may cross years), an automatic S-shaped plan (any month can be overwritten), monthly actual physical progress %, and cost % = cumulative realization ÷ project budget. Rows of other budget years with the same WBS number count toward the cost line. Status: Ahead / On track (±5 points) / Behind. |
| Upload spreadsheet | Download the template (filled with the web data) and upload it back. Preview before anything is saved. |
| GL accounts | Suggestion list for the GL account field (admin edits), with a *Project worklist* switch per GL. |
| Projects (worklist) | In every OPEX work program whose GL account has the worklist on (Construction Service, Calibration Expense, Facility Maintenance Service): non-routine projects with status (On progress / Completed / Cancelled), budget, cost and cost month. A project's cost is added to the program's realization in its cost month, moved when the cost or month changes, and taken out when the project is deleted. |
| Projects by GL | GL account → work program → project, with budget, cost and status counts; filter by year, department, status; search. |
| Users / Activity log | Admin only: accounts, roles, password resets, and a log of every change and sign-in. |

## Roles

- **Admin** – everything, including users, GL accounts and adding new programs from an upload.
- **Department editor** – sees all dashboards; adds, edits, deletes and uploads only for their own department.
- **Viewer** – read only.

New accounts get a temporary password and must set their own at first sign-in. Five wrong passwords lock an account for 15 minutes.

## Spreadsheet upload rules

- The header row is found by the column named **Rencana Kerja** / **Work Program**; other columns are found by name (English or Indonesian): `No`, `Type`, `GL / WBS No.` (GL for OPEX, WBS for CAPEX; separate `GL Account` / `WBS` columns also work), `RKAP`, `WP&B`/`WPnB`, `Prognosa`/`Prognosis`, month names `Jan`…`Dec`, `Remarks`/`Keterangan`. `YEAR` and `DEPARTMENT` are read from the cells above the header.
- A row updates a work program only when its name **matches the web exactly** for the same year and department (spaces at the start/end are ignored; capitals and inner spaces count). Other rows are listed as *not matched* and are not saved — unless an admin ticks *Add unmatched rows as new work programs*.
- Empty cells leave the web value unchanged; `0` sets zero. The TOTAL row is ignored.
- Everything in one upload is saved in a single transaction, and logged.

## Stack

- **Cloudflare Workers** (free plan): the React app is served as static assets; only `/api/*` runs the Worker (`src/worker`, Hono).
- **Neon Postgres** (free plan, Singapore), reached over HTTPS with `@neondatabase/serverless`. Passwords are hashed inside Postgres with `pgcrypto` (bcrypt). Sessions are random tokens; only their SHA-256 is stored.
- Excel files are read and written in the browser with ExcelJS, so the Worker stays small.

```
src/worker/   API (app.ts = all routes, db.ts = Neon connection)
src/web/      React app (pages/, components/)
src/shared/   types + spreadsheet reader/writer used by both
db/           schema.sql and seed.sql (99 FIELD, departments, 24 sample Production programs for 2026);
              migrations/ holds changes to apply to an existing database
tests/        API + spreadsheet tests against a real Postgres
```

## Deploy (Cloudflare Workers Builds)

1. Cloudflare dashboard → **Workers & Pages** → **Create** → **Import a repository** → pick `fsta-web/budget-monitor`.
2. Build settings: leave *Build command* empty, *Deploy command* `npx wrangler deploy` (the Wrangler config runs `npm run build` itself).
3. After the first deploy: the Worker → **Settings → Variables and Secrets** → add a **Secret** named `DATABASE_URL` with the Neon connection string (Neon console → project *budget-monitor* → **Connect** → pooled connection string). Then **Deployments → Retry/redeploy**.

Every push to `main` deploys again automatically.

## Database setup (new database only)

```sql
-- run db/schema.sql, then db/seed.sql, then create the first admin:
insert into users (username, display_name, password_hash, role)
values ('admin', 'Admin', crypt('<temporary password>', gen_salt('bf', 10)), 'admin');
```

## Local development and tests

```bash
npm install
# tests need a Postgres with schema.sql + seed.sql loaded
TEST_DATABASE_URL=postgres://user@localhost:5432/budget SAMPLE_XLSX=./Sample_template.xlsx npm test
npm run build        # type-check + build the web app
npx wrangler dev     # API + app on http://localhost:8787 (put DATABASE_URL in .dev.vars)
```
