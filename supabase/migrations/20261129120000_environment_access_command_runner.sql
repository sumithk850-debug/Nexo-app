-- Environment Access is an explicit opt-in and defaults OFF for every account.
-- Server routes must check this column before creating or dispatching any command job.
alter table public.user_settings
  add column if not exists environment_access_enabled boolean not null default false;

comment on column public.user_settings.environment_access_enabled is
  'Explicit user opt-in for restricted command execution. Server-side checks are mandatory.';

-- Command execution state is private to the server. The browser accesses it only
-- through authenticated API routes; no direct Data API grants are required.
create table if not exists public.command_execution_jobs (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  idempotency_key text,
  title text not null check (char_length(title) between 1 and 120),
  repo_full_name text not null check (repo_full_name ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  tasks jsonb not null check (jsonb_typeof(tasks) = 'array' and jsonb_array_length(tasks) between 1 and 7),
  status text not null default 'queued'
    check (status in ('queued','running','completed','failed','cancelled','timed_out')),
  workflow_run_id bigint,
  workflow_url text,
  progress jsonb not null default '[]'::jsonb check (jsonb_typeof(progress) = 'array'),
  last_error text check (last_error is null or char_length(last_error) <= 2000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  started_at timestamptz,
  deadline_at timestamptz,
  completed_at timestamptz
);

create unique index if not exists command_execution_jobs_user_idempotency_uq
  on public.command_execution_jobs(user_id, idempotency_key)
  where idempotency_key is not null;
create unique index if not exists command_execution_jobs_one_active_per_user_uq
  on public.command_execution_jobs(user_id)
  where status in ('queued','running');
create index if not exists command_execution_jobs_user_created_idx
  on public.command_execution_jobs(user_id, created_at desc);

alter table public.command_execution_jobs enable row level security;
revoke all on public.command_execution_jobs from anon, authenticated;
grant all on public.command_execution_jobs to service_role;
