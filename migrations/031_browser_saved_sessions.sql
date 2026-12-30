-- Opt-in encrypted saved browser login sessions (cookies/storageState per user + origin).
-- Strictly server-only: RLS enabled and no client role access.
create table if not exists public.browser_saved_sessions (
  user_id uuid not null references auth.users(id) on delete cascade,
  origin text not null,
  state_encrypted text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, origin)
);

alter table public.browser_saved_sessions enable row level security;
revoke all on public.browser_saved_sessions from anon, authenticated;
