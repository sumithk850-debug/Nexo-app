-- Mission task graph + checkpoints (Rev3 phase 2). Safe to re-run. Owner-read-only through RLS; the worker writes with the service role.

create table if not exists public.mission_tasks (
  mission_id uuid not null references public.mission_jobs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  step_index integer not null check (step_index >= 0 and step_index < 20),
  title text not null check (char_length(title) between 1 and 120),
  depends_on integer[] not null default '{}',
  acceptance text check (acceptance is null or char_length(acceptance) <= 600),
  allowed_tools text[] not null default '{}',
  status text not null default 'pending' check (status in ('pending','running','done','failed','skipped')),
  tool_calls integer not null default 0 check (tool_calls >= 0),
  tool_failures integer not null default 0 check (tool_failures >= 0),
  started_at timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (mission_id, step_index)
);

-- One checkpoint per saved step. The unique key makes a duplicate or stale-worker write a no-op (idempotency).
create table if not exists public.mission_checkpoints (
  mission_id uuid not null references public.mission_jobs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  step_index integer not null check (step_index >= 0 and step_index < 20),
  output_chars integer not null default 0 check (output_chars >= 0),
  output_sha256 text not null check (output_sha256 ~ '^[0-9a-f]{64}$'),
  evidence_level text not null check (evidence_level in ('content_only','tool_evidenced')),
  acceptance_met boolean,
  created_at timestamptz not null default now(),
  primary key (mission_id, step_index)
);

do $$
declare t text;
begin
  foreach t in array array['mission_tasks','mission_checkpoints'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select_own', t);
    execute format('create policy %I on public.%I for select to authenticated using (auth.uid() = user_id)', t || '_select_own', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
