-- Short-lived GitHub tokens a user provides for ONE specific repository, so KYVORIX can
-- reach a private repository that the connected GitHub account or App cannot see.
--
-- * The token is stored encrypted (AES-256-GCM, see lib/githubToken.server.ts), never in plain text.
-- * expires_at comes from GitHub's own token-expiry header; the API rejects tokens that do not
--   expire within about 30 days, and expired rows are ignored and deleted on read.
-- * Only the server (service role) can touch this table; no browser access is granted.
create table if not exists public.github_repo_tokens (
  user_id uuid not null references auth.users(id) on delete cascade,
  repo_full_name text not null check (repo_full_name ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  encrypted_token text not null check (char_length(encrypted_token) between 20 and 2000),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_id, repo_full_name)
);

create index if not exists github_repo_tokens_expires_at_idx
  on public.github_repo_tokens(expires_at);

alter table public.github_repo_tokens enable row level security;
revoke all on public.github_repo_tokens from public, anon, authenticated;
grant all on public.github_repo_tokens to service_role;

comment on table public.github_repo_tokens is
  'Encrypted, expiring per-repository GitHub tokens supplied by the user. Server-only access.';
