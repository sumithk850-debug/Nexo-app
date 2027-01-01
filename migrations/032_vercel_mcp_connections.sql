-- Vercel MCP sign-in (OAuth with a Client ID Metadata Document). Tokens are stored encrypted.
-- Only the server (service role) reads this table: RLS is on and there are no policies.
create table if not exists public.vercel_mcp_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  access_token text not null,
  refresh_token text,
  access_token_expires_at timestamptz,
  connected_at timestamptz not null default now()
);
alter table public.vercel_mcp_connections enable row level security;
