-- Live browser: user control (take over / pause), a plan to approve, and one picture per step.
alter table public.browser_sessions
  add column if not exists control text not null default 'agent' check (control in ('agent','user')),
  add column if not exists paused boolean not null default false,
  add column if not exists held_since timestamptz,
  add column if not exists viewed_at timestamptz,
  add column if not exists plan jsonb not null default '[]'::jsonb,
  add column if not exists cursor jsonb,
  add column if not exists elements jsonb not null default '[]'::jsonb,
  add column if not exists tools jsonb not null default '[]'::jsonb;

create table if not exists public.browser_frames (
  job_id uuid not null references public.browser_sessions(job_id) on delete cascade,
  seq integer not null,
  frame text not null,
  primary key (job_id, seq)
);

-- What the user tapped or typed while in control. Encrypted, and deleted as soon as the browser takes it.
create table if not exists public.browser_inputs (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.browser_sessions(job_id) on delete cascade,
  payload text not null
);
create index if not exists browser_inputs_job_idx on public.browser_inputs (job_id, id);

alter table public.browser_frames enable row level security;
alter table public.browser_inputs enable row level security;
revoke all on public.browser_frames from anon, authenticated;
revoke all on public.browser_inputs from anon, authenticated;
