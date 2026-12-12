-- Carry forward today's legacy chat usage into the unified quota ledger.
-- Historical rate_limits rows remain untouched; Coder/Craft tokens stay separate.
with legacy_rows as (
  select
    rl.session_id,
    rl.date as usage_date,
    coalesce(rl.nexio_tokens,0)::bigint as low_tokens,
    (coalesce(rl.spadec_tokens,0)+coalesce(rl.galex_tokens,0))::bigint as medium_tokens,
    coalesce(rl.brainex_tokens,0)::bigint as max_tokens,
    coalesce(rl.message_count,0)::integer as request_count,
    owner_map.user_id
  from public.rate_limits rl
  left join lateral (
    select case when count(distinct c.user_id)=1 then min(c.user_id::text)::uuid else null end as user_id
    from public.chats c
    where c.session_id=rl.session_id and c.user_id is not null
  ) owner_map on true
  where rl.date=(timezone('utc',now()))::date
),
grouped as (
  select
    case when user_id is not null then 'user:'||user_id::text
         else 'guest:'||encode(digest(session_id,'sha256'),'hex') end as owner_key,
    user_id,
    case when user_id is null then min(session_id) else null end as session_id,
    usage_date,
    sum(low_tokens) as low_tokens,
    sum(medium_tokens) as medium_tokens,
    sum(max_tokens) as max_tokens,
    sum(request_count)::integer as request_count
  from legacy_rows
  group by user_id, usage_date,
    case when user_id is not null then 'user:'||user_id::text
         else 'guest:'||encode(digest(session_id,'sha256'),'hex') end,
    case when user_id is null then session_id else null end
)
insert into public.kyvorix_daily_ai_usage
  (owner_key,user_id,session_id,usage_date,low_tokens,medium_tokens,max_tokens,request_count)
select owner_key,user_id,session_id,usage_date,low_tokens,medium_tokens,max_tokens,request_count
from grouped
on conflict (owner_key,usage_date) do nothing;
