-- AI Studio saved projects. Every save of the same name is a new version, so older ones stay.
-- Server-only table: row level security is on and no client role has any access.
create table if not exists public.studio_projects (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  name text not null check (char_length(name) between 1 and 80),
  version integer not null check (version > 0),
  files jsonb not null,
  created_at timestamptz not null default now(),
  unique (user_id, name, version)
);

create index if not exists studio_projects_user_idx on public.studio_projects (user_id, created_at desc);

alter table public.studio_projects enable row level security;
revoke all on public.studio_projects from anon, authenticated;
