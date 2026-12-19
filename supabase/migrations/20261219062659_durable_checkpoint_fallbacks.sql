-- Durable, owner-scoped fallback storage for checkpoints that cannot be written to GitHub.
-- Tokens are signed by the application and are only accessed by the server service role.
create table if not exists public.kyvorix_checkpoint_fallbacks (
  checkpoint_id text not null check (checkpoint_id ~ '^[A-Za-z0-9_-]{4,80}$'),
  owner_scope text not null check (char_length(owner_scope) between 1 and 200),
  fallback_token text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  primary key (checkpoint_id, owner_scope)
);

create index if not exists kyvorix_checkpoint_fallbacks_expires_at_idx
  on public.kyvorix_checkpoint_fallbacks (expires_at);

alter table public.kyvorix_checkpoint_fallbacks enable row level security;
revoke all on table public.kyvorix_checkpoint_fallbacks from public, anon, authenticated;
grant all on table public.kyvorix_checkpoint_fallbacks to service_role;
