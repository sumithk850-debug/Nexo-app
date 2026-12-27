-- Live browser automation. One row per browser run (the id is the command job's id).
-- Only the newest picture is kept, so the row stays small however long the run is.
-- Server-only table: row level security is on and no client role has any access.
create table if not exists public.browser_sessions (
  job_id uuid primary key references public.command_execution_jobs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  goal text not null,
  start_url text not null,
  status text not null default 'starting' check (status in ('starting','running','waiting_approval','done','failed','cancelled')),
  steps jsonb not null default '[]'::jsonb,
  history jsonb not null default '[]'::jsonb,
  current_url text,
  frame text,
  frame_seq integer not null default 0,
  action_count integer not null default 0,
  pending jsonb,
  decision text check (decision in ('approved','denied')),
  answer text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists browser_sessions_user_idx on public.browser_sessions (user_id, created_at desc);

alter table public.browser_sessions enable row level security;
revoke all on public.browser_sessions from anon, authenticated;
