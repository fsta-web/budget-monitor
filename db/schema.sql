-- Budget Monitor schema (PostgreSQL / Neon)
-- Amounts are stored in USD with 2 decimals. Realization is stored per month (m1 = Jan … m12 = Dec);
-- NULL means "not entered yet", which is different from 0.

create extension if not exists pgcrypto; -- password hashing runs inside Postgres: crypt() + gen_salt('bf')

create table if not exists fields (
  id   serial primary key,
  name text not null unique
);

create table if not exists departments (
  id    serial primary key,
  name  text not null unique,
  color text not null,
  sort  int  not null default 0
);

create table if not exists users (
  id                   serial primary key,
  username             text not null unique check (username = lower(btrim(username)) and username <> ''),
  display_name         text not null,
  password_hash        text not null,
  role                 text not null check (role in ('admin', 'editor', 'viewer')),
  department_id        int references departments(id),
  must_change_password boolean not null default true,
  active               boolean not null default true,
  failed_logins        int not null default 0,
  locked_until         timestamptz,
  created_at           timestamptz not null default now(),
  check (role <> 'editor' or department_id is not null)
);

create table if not exists sessions (
  token_hash text primary key,          -- sha-256 of the cookie token; the token itself is never stored
  user_id    int not null references users(id) on delete cascade,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);
create index if not exists sessions_user_idx on sessions(user_id);

create table if not exists gl_accounts (
  code   text primary key check (code = btrim(code) and code <> ''),
  name   text not null default '',
  active boolean not null default true,
  has_projects boolean not null default false  -- work programs on this GL keep a project worklist
);

create table if not exists work_programs (
  id            serial primary key,
  field_id      int  not null references fields(id),
  department_id int  not null references departments(id),
  year          int  not null check (year between 2000 and 2100),
  type          text not null default 'OPEX' check (type in ('OPEX', 'CAPEX')),
  name          text not null check (name = btrim(name) and name <> ''),
  gl_code       text,                -- OPEX: GL account
  wbs_code      text,                -- CAPEX: WBS number (links a multi-year project's rows for the S-curve cost line)
  rkap          numeric(18,2) not null default 0,
  wpb           numeric(18,2) not null default 0,
  prognosis     numeric(18,2) not null default 0,
  m1  numeric(18,2), m2  numeric(18,2), m3  numeric(18,2), m4  numeric(18,2),
  m5  numeric(18,2), m6  numeric(18,2), m7  numeric(18,2), m8  numeric(18,2),
  m9  numeric(18,2), m10 numeric(18,2), m11 numeric(18,2), m12 numeric(18,2),
  remarks       text not null default '',
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  updated_by    int references users(id),
  unique (field_id, department_id, year, name)  -- the spreadsheet upload matches on this exact name
);
create index if not exists work_programs_year_idx on work_programs(field_id, year);

-- Simple S-curve schedule for a CAPEX program (see db/migrations/002_wbs_and_capex_schedule.sql)
create table if not exists capex_schedules (
  work_program_id int primary key references work_programs(id) on delete cascade,
  start_month  text not null check (start_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  finish_month text not null check (finish_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and finish_month >= start_month),
  budget       numeric(18,2),
  plan         jsonb not null default '{}'::jsonb,
  actual       jsonb not null default '{}'::jsonb,
  updated_at   timestamptz not null default now(),
  updated_by   int references users(id)
);

-- Non-routine projects inside a work program; cost is added to the program's realization in cost_month.
create table if not exists wp_projects (
  id              serial primary key,
  work_program_id int  not null references work_programs(id) on delete cascade,
  name            text not null check (name = btrim(name) and name <> ''),
  status          text not null default 'ON_PROGRESS' check (status in ('ON_PROGRESS', 'COMPLETED', 'CANCELLED')),
  budget          numeric(18,2) not null default 0 check (budget >= 0),
  cost            numeric(18,2) not null default 0 check (cost >= 0),
  cost_month      int  not null check (cost_month between 1 and 12),
  remarks         text not null default '',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  updated_by      int references users(id)
);
create index if not exists wp_projects_program_idx on wp_projects(work_program_id);

create table if not exists audit_log (
  id        bigserial primary key,
  at        timestamptz not null default now(),
  user_id   int references users(id),
  action    text not null,
  entity    text not null,
  entity_id text,
  detail    jsonb not null default '{}'::jsonb
);
create index if not exists audit_log_at_idx on audit_log(at desc);
