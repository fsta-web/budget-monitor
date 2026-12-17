-- 003: project worklists (non-routine projects inside a work program).
-- GL accounts marked has_projects (Construction Service, Calibration Expense, Facility Maintenance Service)
-- let their work programs hold projects. A project's cost is added to the program's realization in its cost month.
alter table gl_accounts add column if not exists has_projects boolean not null default false;

create table if not exists wp_projects (
  id              serial primary key,
  work_program_id int  not null references work_programs(id) on delete cascade,
  name            text not null check (name = btrim(name) and name <> ''),
  status          text not null default 'ON_PROGRESS' check (status in ('ON_PROGRESS', 'COMPLETED', 'CANCELLED')),
  budget          numeric(18,2) not null default 0 check (budget >= 0),
  cost            numeric(18,2) not null default 0 check (cost >= 0),
  cost_month      int  not null check (cost_month between 1 and 12),  -- month of the program's budget year the cost is booked in
  remarks         text not null default '',
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  updated_by      int references users(id)
);
create index if not exists wp_projects_program_idx on wp_projects(work_program_id);
