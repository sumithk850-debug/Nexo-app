-- KYVORIX Agentic OS v2: Self-learning Repo Playbooks, Mid-flight Sub-Agent Steering,
-- Mission Decision Checkpoints, Proactive Agent Watchers, and Closed-Loop Self-Heal.
-- Safe to re-run. All tables enforce owner-scoped RLS.

-- 1. Self-learning procedural memory ("Repo Playbooks")
create table if not exists public.repo_playbooks (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  repo_full_name text not null default 'global' check (char_length(repo_full_name) between 1 and 200),
  symptom_hash text not null check (char_length(symptom_hash) between 8 and 64),
  title text not null check (char_length(title) between 3 and 180),
  symptom text not null check (char_length(symptom) between 3 and 2000),
  root_cause text not null check (char_length(root_cause) between 3 and 2000),
  verified_fix text not null check (char_length(verified_fix) between 3 and 2500),
  prevention_rule text not null check (char_length(prevention_rule) between 3 and 1000),
  tags text[] not null default '{}',
  confidence numeric(4,3) not null default 0.720 check (confidence >= 0.050 and confidence <= 0.995),
  success_count integer not null default 1 check (success_count >= 0),
  failure_count integer not null default 0 check (failure_count >= 0),
  source_kind text not null default 'manual' check (source_kind in ('chat','coder','mission','watcher','self_heal','manual')),
  last_used_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists repo_playbooks_user_repo_hash_uq
  on public.repo_playbooks(user_id, repo_full_name, symptom_hash);

create index if not exists repo_playbooks_user_repo_conf_idx
  on public.repo_playbooks(user_id, repo_full_name, confidence desc, updated_at desc);

-- 2. Mid-flight Sub-Agent steering & skip controls
create table if not exists public.subagent_run_controls (
  id bigint generated always as identity primary key,
  run_id text not null check (char_length(run_id) between 6 and 120),
  user_id uuid references auth.users(id) on delete cascade,
  session_id text not null check (char_length(session_id) between 4 and 120),
  subagent_id text not null check (char_length(subagent_id) between 1 and 80),
  action text not null check (action in ('steer','skip','reprioritize')),
  instruction text not null default '' check (char_length(instruction) <= 1500),
  applied_at timestamptz,
  created_at timestamptz not null default now()
);

create index if not exists subagent_run_controls_pending_idx
  on public.subagent_run_controls(run_id, id)
  where applied_at is null;

-- 3. Mission Decision Checkpoints: allow awaiting_decision status + pending_decision payload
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
  check (status in ('queued','running','retry_wait','waiting_for_quota','awaiting_decision','completed','failed','cancelled'));

alter table public.mission_jobs
  add column if not exists pending_decision jsonb;

do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.mission_events'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%kind in (%'
  loop
    execute format('alter table public.mission_events drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.mission_events
  add constraint mission_events_kind_check
  check (kind in ('planned','step_started','tool_run','step_saved','steering_applied','decision_requested','quota_paused','quota_resumed','verified','completed','failed','cancelled'));

-- 4. Event-driven Autonomous Watchers
create table if not exists public.agent_watchers (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  repo_full_name text not null check (char_length(repo_full_name) between 3 and 200),
  watcher_type text not null check (watcher_type in ('ci_failure_autofix','pr_auto_review','vercel_deploy_watch','scheduled_repo_audit')),
  enabled boolean not null default true,
  branch_filter text not null default 'main' check (char_length(branch_filter) between 1 and 120),
  last_triggered_at timestamptz,
  last_status text,
  last_summary text,
  last_mission_id uuid references public.mission_jobs(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists agent_watchers_user_repo_type_uq
  on public.agent_watchers(user_id, repo_full_name, watcher_type);

create table if not exists public.watcher_events (
  id bigint generated always as identity primary key,
  watcher_id uuid not null references public.agent_watchers(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  repo_full_name text not null,
  event_type text not null,
  ref_name text,
  status text not null check (status in ('queued_mission','ignored','error')),
  summary text not null default '' check (char_length(summary) <= 2000),
  mission_id uuid references public.mission_jobs(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists watcher_events_user_created_idx
  on public.watcher_events(user_id, created_at desc);

-- 5. Closed-loop Self-Healing Build -> Test -> Visual Verify sessions
create table if not exists public.self_heal_loops (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  repo_full_name text not null check (char_length(repo_full_name) between 3 and 200),
  branch_name text not null default 'main',
  goal text not null check (char_length(goal) between 3 and 2000),
  status text not null default 'planning' check (status in ('planning','running_checks','diagnosing','patching','visual_review','verified_ready','needs_attention')),
  iteration integer not null default 1 check (iteration >= 1 and iteration <= 5),
  max_iterations integer not null default 3 check (max_iterations >= 1 and max_iterations <= 5),
  latest_command_job_id uuid,
  iterations jsonb not null default '[]'::jsonb,
  visual_verdict text,
  learned_playbook_id uuid references public.repo_playbooks(id) on delete set null,
  prepared_diff_summary text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists self_heal_loops_user_created_idx
  on public.self_heal_loops(user_id, created_at desc);

-- RLS hardening: owner-read only for authenticated users; writes managed server-side via service_role.
do $$
declare t text;
begin
  foreach t in array array['repo_playbooks','subagent_run_controls','agent_watchers','watcher_events','self_heal_loops'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists %I on public.%I', t || '_select_own', t);
    execute format('create policy %I on public.%I for select to authenticated using ((select auth.uid()) = user_id)', t || '_select_own', t);
    execute format('revoke all on public.%I from anon', t);
    execute format('revoke insert, update, delete on public.%I from authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
