alter table public.kyvorix_daily_ai_usage
  add column if not exists reserved_low_medium_tokens bigint not null default 0 check (reserved_low_medium_tokens >= 0),
  add column if not exists reserved_max_tokens bigint not null default 0 check (reserved_max_tokens >= 0);
