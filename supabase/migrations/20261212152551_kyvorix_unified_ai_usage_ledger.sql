create table if not exists public.kyvorix_daily_ai_usage (
  owner_key text not null,
  user_id uuid null references auth.users(id) on delete cascade,
  session_id text null,
  usage_date date not null default (timezone('utc', now()))::date,
  low_tokens bigint not null default 0 check (low_tokens >= 0),
  medium_tokens bigint not null default 0 check (medium_tokens >= 0),
  max_tokens bigint not null default 0 check (max_tokens >= 0),
  reserved_tokens bigint not null default 0 check (reserved_tokens >= 0),
  reserved_low_medium_tokens bigint not null default 0 check (reserved_low_medium_tokens >= 0),
  reserved_max_tokens bigint not null default 0 check (reserved_max_tokens >= 0),
  request_count integer not null default 0 check (request_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (owner_key, usage_date),
  check (char_length(owner_key) between 1 and 160),
  check (session_id is null or char_length(session_id) <= 160)
);

create index if not exists kyvorix_daily_ai_usage_user_date_idx
  on public.kyvorix_daily_ai_usage (user_id, usage_date desc)
  where user_id is not null;

create table if not exists public.kyvorix_ai_usage_reservations (
  id uuid primary key default gen_random_uuid(),
  owner_key text not null,
  usage_date date not null,
  mode text not null check (mode in ('low','medium','max')),
  reserved_tokens bigint not null check (reserved_tokens > 0),
  status text not null default 'reserved' check (status in ('reserved','completed','released')),
  actual_tokens bigint null check (actual_tokens is null or actual_tokens >= 0),
  created_at timestamptz not null default now(),
  finalized_at timestamptz null,
  foreign key (owner_key, usage_date)
    references public.kyvorix_daily_ai_usage(owner_key, usage_date)
    on delete cascade
);

create index if not exists kyvorix_ai_usage_reservations_owner_date_idx
  on public.kyvorix_ai_usage_reservations (owner_key, usage_date, status);

alter table public.kyvorix_daily_ai_usage enable row level security;
alter table public.kyvorix_ai_usage_reservations enable row level security;
revoke all on public.kyvorix_daily_ai_usage from anon, authenticated;
revoke all on public.kyvorix_ai_usage_reservations from anon, authenticated;
grant all on public.kyvorix_daily_ai_usage to service_role;
grant all on public.kyvorix_ai_usage_reservations to service_role;
