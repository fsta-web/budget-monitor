-- 002: WBS number for CAPEX programs, and a simple S-curve schedule per CAPEX program.
alter table work_programs add column if not exists wbs_code text;

create table if not exists capex_schedules (
  work_program_id int primary key references work_programs(id) on delete cascade,
  start_month  text not null check (start_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),   -- e.g. 2026-07
  finish_month text not null check (finish_month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$' and finish_month >= start_month),
  budget       numeric(18,2),                       -- total project budget for the cost line; NULL = RKAP of the linked rows
  plan         jsonb not null default '{}'::jsonb,  -- manual cumulative plan % by month {"2026-09": 40}; other months follow the automatic S-curve
  actual       jsonb not null default '{}'::jsonb,  -- cumulative actual physical progress % by month
  updated_at   timestamptz not null default now(),
  updated_by   int references users(id)
);
