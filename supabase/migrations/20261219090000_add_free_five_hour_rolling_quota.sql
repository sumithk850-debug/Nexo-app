-- Free Low/Medium quota: rolling five-hour window that starts only when exhausted.
-- Coder/Craft V5 and Max remain on their existing UTC daily ledgers.
create table if not exists public.kyvorix_free_ai_quota_state (
  owner_key text primary key,
  user_id uuid null references auth.users(id) on delete cascade,
  session_id text null,
  window_id uuid not null default gen_random_uuid(),
  low_tokens bigint not null default 0 check (low_tokens >= 0),
  medium_tokens bigint not null default 0 check (medium_tokens >= 0),
  reserved_low_tokens bigint not null default 0 check (reserved_low_tokens >= 0),
  reserved_medium_tokens bigint not null default 0 check (reserved_medium_tokens >= 0),
  reset_at timestamptz null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (char_length(owner_key) between 1 and 160),
  check (session_id is null or char_length(session_id) <= 160)
);
alter table public.kyvorix_free_ai_quota_state enable row level security;
revoke all on public.kyvorix_free_ai_quota_state from anon, authenticated;
grant all on public.kyvorix_free_ai_quota_state to service_role;
create unique index if not exists kyvorix_free_ai_quota_window_id_idx
  on public.kyvorix_free_ai_quota_state(window_id);

alter table public.kyvorix_ai_usage_reservations
  add column if not exists free_window_id uuid null;

-- Preserve current-day Free consumption when rolling state is introduced.
insert into public.kyvorix_free_ai_quota_state(
  owner_key,user_id,session_id,low_tokens,medium_tokens,reserved_low_tokens,reserved_medium_tokens,reset_at
)
select
  d.owner_key,d.user_id,d.session_id,d.low_tokens,d.medium_tokens,
  coalesce(r.low_reserved,0),coalesce(r.medium_reserved,0),
  case when d.low_tokens+d.medium_tokens >= 500000
    then now()+interval '5 hours' else null end
from public.kyvorix_daily_ai_usage d
left join (
  select owner_key,usage_date,
    sum(case when mode='low' then reserved_tokens else 0 end) as low_reserved,
    sum(case when mode='medium' then reserved_tokens else 0 end) as medium_reserved
  from public.kyvorix_ai_usage_reservations
  where status='reserved' and mode in ('low','medium')
  group by owner_key,usage_date
) r on r.owner_key=d.owner_key and r.usage_date=d.usage_date
where d.usage_date=(timezone('utc',now()))::date
on conflict(owner_key) do nothing;

-- Bind in-flight pre-migration Free reservations to the new rolling window so
-- their normal finalization/release updates the correct reservation counters.
update public.kyvorix_ai_usage_reservations r
set free_window_id=q.window_id
from public.kyvorix_free_ai_quota_state q
where q.owner_key=r.owner_key
  and r.usage_date=(timezone('utc',now()))::date
  and r.status='reserved'
  and r.mode in ('low','medium')
  and r.free_window_id is null;

create or replace function public.kyvorix_sync_free_quota_reservation()
returns trigger
language plpgsql security definer set search_path=public,pg_temp
as $$
declare v_limit bigint := 500000;
begin
  if old.status = 'reserved' and new.status <> 'reserved' and old.free_window_id is not null then
    update public.kyvorix_free_ai_quota_state q
    set reserved_low_tokens = greatest(0, q.reserved_low_tokens - case when old.mode='low' then old.reserved_tokens else 0 end),
        reserved_medium_tokens = greatest(0, q.reserved_medium_tokens - case when old.mode='medium' then old.reserved_tokens else 0 end),
        low_tokens = q.low_tokens + case when new.status='completed' and old.mode='low' then coalesce(new.actual_tokens,0) else 0 end,
        medium_tokens = q.medium_tokens + case when new.status='completed' and old.mode='medium' then coalesce(new.actual_tokens,0) else 0 end,
        reset_at = case
          when q.low_tokens + q.medium_tokens
            + case when new.status='completed' then coalesce(new.actual_tokens,0) else 0 end
            + greatest(0, q.reserved_low_tokens - case when old.mode='low' then old.reserved_tokens else 0 end)
            + greatest(0, q.reserved_medium_tokens - case when old.mode='medium' then old.reserved_tokens else 0 end)
            >= v_limit
          then coalesce(q.reset_at, now() + interval '5 hours')
          else null
        end,
        updated_at=now()
    where q.window_id=old.free_window_id;
  end if;
  return new;
end;
$$;
drop trigger if exists kyvorix_free_quota_reservation_sync on public.kyvorix_ai_usage_reservations;
create trigger kyvorix_free_quota_reservation_sync
after update of status on public.kyvorix_ai_usage_reservations
for each row execute function public.kyvorix_sync_free_quota_reservation();
revoke all on function public.kyvorix_sync_free_quota_reservation() from public,anon,authenticated;

create or replace function public.kyvorix_reserve_free_ai_tokens(
  p_owner_key text,p_user_id uuid,p_session_id text,p_mode text,p_reserved_tokens bigint,p_daily_limit bigint default 500000
)
returns table (allowed boolean,reservation_id uuid,used_tokens bigint,reserved_tokens bigint,remaining_tokens bigint,reset_at timestamptz)
language plpgsql security definer set search_path=public,pg_temp
as $$
declare
  v_date date := (timezone('utc',now()))::date;
  v_window_id uuid;
  v_low bigint; v_medium bigint; v_low_reserved bigint; v_medium_reserved bigint;
  v_used bigint; v_reserved bigint; v_reset_at timestamptz; v_reservation_id uuid;
begin
  if p_owner_key is null or char_length(p_owner_key)<1 or char_length(p_owner_key)>160
    or p_mode not in ('low','medium') or p_reserved_tokens<=0 or p_daily_limit<=0 then
    raise exception 'Invalid Free token reservation request';
  end if;

  perform public.kyvorix_expire_ai_token_reservations(p_owner_key,500);
  perform pg_advisory_xact_lock(hashtextextended(p_owner_key || ':free-quota',0));

  insert into public.kyvorix_free_ai_quota_state(owner_key,user_id,session_id)
  values(p_owner_key,p_user_id,p_session_id)
  on conflict(owner_key) do nothing;

  select q.window_id,q.low_tokens,q.medium_tokens,q.reserved_low_tokens,q.reserved_medium_tokens,q.reset_at
  into v_window_id,v_low,v_medium,v_low_reserved,v_medium_reserved,v_reset_at
  from public.kyvorix_free_ai_quota_state q
  where q.owner_key=p_owner_key for update;

  if v_reset_at is not null and v_reset_at <= now() then
    update public.kyvorix_free_ai_quota_state q
    set window_id=gen_random_uuid(),low_tokens=0,medium_tokens=0,
        reserved_low_tokens=0,reserved_medium_tokens=0,reset_at=null,
        user_id=coalesce(p_user_id,q.user_id),session_id=coalesce(p_session_id,q.session_id),updated_at=now()
    where q.owner_key=p_owner_key
    returning q.window_id,q.low_tokens,q.medium_tokens,q.reserved_low_tokens,q.reserved_medium_tokens,q.reset_at
    into v_window_id,v_low,v_medium,v_low_reserved,v_medium_reserved,v_reset_at;
  end if;

  v_used := v_low + v_medium;
  v_reserved := v_low_reserved + v_medium_reserved;
  if v_used + v_reserved + p_reserved_tokens > p_daily_limit then
    if v_used >= p_daily_limit and v_reserved = 0 and v_reset_at is null then
      v_reset_at := now() + interval '5 hours';
      update public.kyvorix_free_ai_quota_state q set reset_at=v_reset_at,updated_at=now() where q.owner_key=p_owner_key;
    end if;
    return query select false,null::uuid,v_used,v_reserved,greatest(0,p_daily_limit-v_used-v_reserved),v_reset_at;
    return;
  end if;

  insert into public.kyvorix_daily_ai_usage(owner_key,user_id,session_id,usage_date)
  values(p_owner_key,p_user_id,p_session_id,v_date)
  on conflict(owner_key,usage_date) do nothing;

  insert into public.kyvorix_ai_usage_reservations(owner_key,usage_date,mode,reserved_tokens,free_window_id)
  values(p_owner_key,v_date,p_mode,p_reserved_tokens,v_window_id)
  returning id into v_reservation_id;

  update public.kyvorix_free_ai_quota_state q
  set reserved_low_tokens=q.reserved_low_tokens+case when p_mode='low' then p_reserved_tokens else 0 end,
      reserved_medium_tokens=q.reserved_medium_tokens+case when p_mode='medium' then p_reserved_tokens else 0 end,
      reset_at=q.reset_at,
      user_id=coalesce(p_user_id,q.user_id),session_id=coalesce(p_session_id,q.session_id),updated_at=now()
  where q.owner_key=p_owner_key;

  update public.kyvorix_daily_ai_usage u
  set reserved_tokens=u.reserved_tokens+p_reserved_tokens,
      reserved_low_medium_tokens=u.reserved_low_medium_tokens+p_reserved_tokens,
      request_count=u.request_count+1,
      user_id=coalesce(p_user_id,u.user_id),session_id=coalesce(p_session_id,u.session_id),updated_at=now()
  where u.owner_key=p_owner_key and u.usage_date=v_date;

  v_reserved := v_reserved + p_reserved_tokens;
  if p_mode='low' then v_low := v_low + 0; else v_medium := v_medium + 0; end if;
  select q.reset_at into v_reset_at from public.kyvorix_free_ai_quota_state q where q.owner_key=p_owner_key;
  return query select true,v_reservation_id,v_used,v_reserved,greatest(0,p_daily_limit-v_used-v_reserved),v_reset_at;
end;
$$;
revoke all on function public.kyvorix_reserve_free_ai_tokens(text,uuid,text,text,bigint,bigint) from public,anon,authenticated;
grant execute on function public.kyvorix_reserve_free_ai_tokens(text,uuid,text,text,bigint,bigint) to service_role;

-- Move guest rolling quota state into the authenticated owner before the legacy
-- daily usage claim moves its reservations and daily counters.
create or replace function public.kyvorix_claim_guest_free_ai_quota(p_guest_owner_key text,p_user_id uuid,p_session_id text)
returns boolean language plpgsql security definer set search_path=public,pg_temp
as $$
declare
  v_user_owner_key text := 'user:' || p_user_id::text;
  v_date date := (timezone('utc',now()))::date;
  v_lock_date date;
  v_guest public.kyvorix_free_ai_quota_state%rowtype;
  v_user public.kyvorix_free_ai_quota_state%rowtype;
begin
  if p_guest_owner_key is null or p_user_id is null or p_session_id is null or p_guest_owner_key not like 'guest:%' then
    raise exception 'Invalid guest Free quota claim';
  end if;
  -- Lock every day containing an active guest reservation before the quota state
  -- and reservation rows, matching finalization's owner/day -> reservation -> state order.
  for v_lock_date in
    select distinct usage_date
    from public.kyvorix_ai_usage_reservations
    where owner_key=p_guest_owner_key and status='reserved'
    union
    select v_date
    order by 1
  loop
    if p_guest_owner_key < v_user_owner_key then
      perform pg_advisory_xact_lock(hashtextextended(p_guest_owner_key || ':' || v_lock_date::text,0));
      perform pg_advisory_xact_lock(hashtextextended(v_user_owner_key || ':' || v_lock_date::text,0));
    else
      perform pg_advisory_xact_lock(hashtextextended(v_user_owner_key || ':' || v_lock_date::text,0));
      perform pg_advisory_xact_lock(hashtextextended(p_guest_owner_key || ':' || v_lock_date::text,0));
    end if;
  end loop;
  if p_guest_owner_key < v_user_owner_key then
    perform pg_advisory_xact_lock(hashtextextended(p_guest_owner_key || ':free-quota',0));
    perform pg_advisory_xact_lock(hashtextextended(v_user_owner_key || ':free-quota',0));
  else
    perform pg_advisory_xact_lock(hashtextextended(v_user_owner_key || ':free-quota',0));
    perform pg_advisory_xact_lock(hashtextextended(p_guest_owner_key || ':free-quota',0));
  end if;
  select * into v_guest from public.kyvorix_free_ai_quota_state where owner_key=p_guest_owner_key for update;
  if not found then return false; end if;
  select * into v_user from public.kyvorix_free_ai_quota_state where owner_key=v_user_owner_key for update;
  if not found then
    update public.kyvorix_free_ai_quota_state
    set owner_key=v_user_owner_key,user_id=p_user_id,session_id=p_session_id,updated_at=now()
    where owner_key=p_guest_owner_key;
    return true;
  end if;

  update public.kyvorix_free_ai_quota_state q
  set low_tokens=q.low_tokens+v_guest.low_tokens,
      medium_tokens=q.medium_tokens+v_guest.medium_tokens,
      reserved_low_tokens=q.reserved_low_tokens+v_guest.reserved_low_tokens,
      reserved_medium_tokens=q.reserved_medium_tokens+v_guest.reserved_medium_tokens,
      reset_at=case
        when q.low_tokens+q.medium_tokens+v_guest.low_tokens+v_guest.medium_tokens >= 500000
        then coalesce(greatest(
          case when q.reset_at > now() then q.reset_at end,
          case when v_guest.reset_at > now() then v_guest.reset_at end
        ),now()+interval '5 hours')
        else null end,
      user_id=p_user_id,session_id=p_session_id,updated_at=now()
  where q.owner_key=v_user_owner_key;

  update public.kyvorix_ai_usage_reservations
  set free_window_id=v_user.window_id
  where owner_key=p_guest_owner_key and free_window_id=v_guest.window_id and status='reserved';
  delete from public.kyvorix_free_ai_quota_state where owner_key=p_guest_owner_key;
  return true;
end;
$$;
revoke all on function public.kyvorix_claim_guest_free_ai_quota(text,uuid,text) from public,anon,authenticated;
grant execute on function public.kyvorix_claim_guest_free_ai_quota(text,uuid,text) to service_role;


create or replace function public.kyvorix_refresh_free_ai_quota(p_owner_key text)
returns boolean language plpgsql security definer set search_path=public,pg_temp
as $$
declare v_reset_at timestamptz;
begin
  if p_owner_key is null or char_length(p_owner_key)<1 or char_length(p_owner_key)>160 then
    raise exception 'Invalid Free quota owner';
  end if;
  perform pg_advisory_xact_lock(hashtextextended(p_owner_key || ':free-quota',0));
  select q.reset_at into v_reset_at
  from public.kyvorix_free_ai_quota_state q
  where q.owner_key=p_owner_key for update;
  if not found or v_reset_at is null or v_reset_at > now() then return false; end if;
  update public.kyvorix_free_ai_quota_state q
  set window_id=gen_random_uuid(),low_tokens=0,medium_tokens=0,
      reserved_low_tokens=0,reserved_medium_tokens=0,reset_at=null,updated_at=now()
  where q.owner_key=p_owner_key;
  return true;
end;
$$;
revoke all on function public.kyvorix_refresh_free_ai_quota(text) from public,anon,authenticated;
grant execute on function public.kyvorix_refresh_free_ai_quota(text) to service_role;
