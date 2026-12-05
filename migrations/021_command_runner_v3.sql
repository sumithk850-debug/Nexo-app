-- Runner v3: live output, several concurrent runs, and chat-confirmed commands / pushes.
-- Safe to run more than once. The app keeps working (with fewer features) until it is run.

-- 1. Live output from the runner. Only a hash of the per-job callback token is stored.
alter table public.command_execution_jobs
  add column if not exists callback_hash text,
  add column if not exists log_tail text;

-- 2. Several runs at once. The application enforces the limit (3 active runs per user).
drop index if exists public.command_execution_jobs_one_active_per_user_uq;
create index if not exists command_execution_jobs_user_status_idx
  on public.command_execution_jobs(user_id, status);

-- 3. A command or push the assistant proposed and the user must confirm in chat.
--    The server executes exactly what is stored here, never what the model later says.
create table if not exists public.command_approval_requests (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  repo_full_name text not null check (repo_full_name ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  target_ref text,
  tasks jsonb not null check (jsonb_typeof(tasks) = 'array' and jsonb_array_length(tasks) between 1 and 10),
  command text check (command is null or char_length(command) <= 4000),
  push_branch text,
  push_message text check (push_message is null or char_length(push_message) <= 200),
  summary text not null check (char_length(summary) <= 2000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz
);
create index if not exists command_approval_requests_user_created_idx
  on public.command_approval_requests(user_id, created_at desc);
alter table public.command_approval_requests enable row level security;
revoke all on public.command_approval_requests from public, anon, authenticated;
grant all on public.command_approval_requests to service_role;
