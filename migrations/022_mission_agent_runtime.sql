-- Mission Agent runtime (Rev3): append-only event log, tool-run ledger, steering queue, quota pause/resume.
-- Safe to re-run. All new tables are owner-read-only through RLS; writes go through the service role only.

-- 1. Allow the "waiting_for_quota" state (provider quota exhausted: pause, do not fail).
do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
     where conrelid = 'public.mission_jobs'::regclass and contype = 'c'
       and pg_get_constraintdef(oid) ilike '%status in (%'
  loop
    execute format('alter table public.mission_jobs drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.mission_jobs
  add constraint mission_jobs_status_check
  check (status in ('queued','running','retry_wait','waiting_for_quota','completed','failed','cancelled'));

drop index if exists public.mission_jobs_worker_pick_idx;
create index if not exists mission_jobs_worker_pick_idx
  on public.mission_jobs(status, next_run_at, created_at)
  where status in ('queued','running','retry_wait','waiting_for_quota');

-- 2. Append-only event log (durable timeline; the UI replays it after a reconnect).
create table if not exists public.mission_events (
  id bigint generated always as identity primary key,
  mission_id uuid not null references public.mission_jobs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  step_index integer check (step_index is null or step_index >= 0),
  kind text not null check (kind in ('planned','step_started','tool_run','step_saved','steering_applied','quota_paused','quota_resumed','verified','completed','failed','cancelled')),
  detail jsonb not null default '{}'::jsonb check (jsonb_typeof(detail) = 'object'),
  created_at timestamptz not null default now()
);
create index if not exists mission_events_mission_idx on public.mission_events(mission_id, id);

-- 3. Tool-run ledger (what each read-only tool call did; arguments are stored as a hash plus a short preview only).
create table if not exists public.mission_tool_runs (
  id bigint generated always as identity primary key,
  mission_id uuid not null references public.mission_jobs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  step_index integer not null check (step_index >= 0),
  tool_name text not null check (char_length(tool_name) between 1 and 80),
  args_hash text not null check (char_length(args_hash) between 8 and 64),
  status text not null,
  failed boolean not null default false,
  summary text not null default '' check (char_length(summary) <= 400),
  duration_ms integer not null default 0 check (duration_ms >= 0),
  created_at timestamptz not null default now()
);
create index if not exists mission_tool_runs_mission_idx on public.mission_tool_runs(mission_id, id);

-- 4. Steering queue: instructions the user adds while the mission runs; applied at the next safe step boundary.
create table if not exists public.mission_steering (
  id bigint generated always as identity primary key,
  mission_id uuid not null references public.mission_jobs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  mode text not null default 'steer' check (mode in ('steer','follow_up')),
  message text not null check (char_length(message) between 1 and 1500),
  applied_at timestamptz,
  applied_step integer,
  created_at timestamptz not null default now()
);
create index if not exists mission_steering_pending_idx on public.mission_steering(mission_id, id) where applied_at is null;

do $$
declare t text;
begin
  foreach t in array array['mission_events','mission_tool_runs','mission_steering'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select_own', t);
    execute format('create policy %I on public.%I for select to authenticated using (auth.uid() = user_id)', t || '_select_own', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
revoke update, delete on public.mission_events from service_role;
revoke update, delete on public.mission_tool_runs from service_role;
grant usage, select on all sequences in schema public to service_role;

-- 5. Claim function: also claims missions that were paused for quota once their resume time has come.
create or replace function public.claim_mission_job(p_lease_seconds integer default 90)
returns setof public.mission_jobs
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if p_lease_seconds < 20 or p_lease_seconds > 180 then
    raise exception 'Invalid mission lease duration';
  end if;

  update public.mission_jobs
     set status = 'cancelled',
         lease_token = null,
         lease_expires_at = null,
         completed_at = coalesce(completed_at, now()),
         updated_at = now()
   where cancel_requested = true
     and status in ('queued','running','retry_wait','waiting_for_quota')
     and (lease_expires_at is null or lease_expires_at < now());

  update public.mission_jobs
     set status = 'failed',
         last_error = coalesce(last_error, 'Worker lease expired repeatedly before a checkpoint was saved.'),
         lease_token = null,
         lease_expires_at = null,
         completed_at = coalesce(completed_at, now()),
         updated_at = now()
   where cancel_requested = false
     and status = 'running'
     and lease_expires_at < now()
     and attempt_count >= max_attempts;

  return query
  with candidate as (
    select id
      from public.mission_jobs
     where cancel_requested = false
       and status in ('queued','running','retry_wait','waiting_for_quota')
       and next_run_at <= now()
       and (lease_expires_at is null or lease_expires_at < now())
       and attempt_count < max_attempts
     order by next_run_at asc, created_at asc
     for update skip locked
     limit 1
  )
  update public.mission_jobs as j
     set status = 'running',
         lease_token = gen_random_uuid(),
         lease_expires_at = now() + make_interval(secs => p_lease_seconds),
         attempt_count = j.attempt_count + 1,
         started_at = coalesce(j.started_at, now()),
         last_heartbeat_at = now(),
         updated_at = now()
    from candidate
   where j.id = candidate.id
  returning j.*;
end;
$$;

-- 6. Quota pause: does not spend a retry attempt and does not fail the mission.
create or replace function public.pause_mission_for_quota(
  p_job_id uuid,
  p_lease_token uuid,
  p_retry_seconds integer
)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  affected integer;
begin
  update public.mission_jobs
     set status = case when cancel_requested then 'cancelled' else 'waiting_for_quota' end,
         next_run_at = now() + make_interval(secs => greatest(30, least(coalesce(p_retry_seconds, 120), 3600))),
         attempt_count = greatest(attempt_count - 1, 0),
         last_error = 'Waiting for the free AI quota to recover; the mission resumes automatically.',
         lease_token = null,
         lease_expires_at = null,
         completed_at = case when cancel_requested then now() else completed_at end,
         updated_at = now()
   where id = p_job_id
     and lease_token = p_lease_token
     and status = 'running';
  get diagnostics affected = row_count;
  return affected = 1;
end;
$$;

revoke all on function public.claim_mission_job(integer) from public, anon, authenticated;
revoke all on function public.pause_mission_for_quota(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.claim_mission_job(integer) to service_role;
grant execute on function public.pause_mission_for_quota(uuid, uuid, integer) to service_role;
