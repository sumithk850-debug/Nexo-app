-- Short-lived, single-use approvals for exact GitHub MCP write operations.
-- The stored arguments are executed server-side after a clear yes in a later chat turn.
create table if not exists public.github_mcp_write_approvals (
  id uuid primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  repo_full_name text not null check (repo_full_name ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  tool_name text not null check (char_length(tool_name) between 1 and 120),
  arguments jsonb not null check (jsonb_typeof(arguments) = 'object'),
  arguments_sha256 text not null check (arguments_sha256 ~ '^[a-f0-9]{64}$'),
  summary text not null check (char_length(summary) between 1 and 2000),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  consumed_at timestamptz
);

create index if not exists github_mcp_write_approvals_pending_idx
  on public.github_mcp_write_approvals(user_id, created_at desc)
  where consumed_at is null;

alter table public.github_mcp_write_approvals enable row level security;
revoke all on public.github_mcp_write_approvals from public, anon, authenticated;
grant all on public.github_mcp_write_approvals to service_role;
