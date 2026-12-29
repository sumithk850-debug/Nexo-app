-- Add first-class Light mode token tracking inside the shared 500 Free Credits rolling pool.
-- Idempotent and safe to run on existing databases.

alter table public.kyvorix_daily_ai_usage
  add column if not exists light_tokens bigint not null default 0 check (light_tokens >= 0);

alter table public.kyvorix_free_ai_quota_state
  add column if not exists light_tokens bigint not null default 0 check (light_tokens >= 0),
  add column if not exists reserved_light_tokens bigint not null default 0 check (reserved_light_tokens >= 0);

alter table public.kyvorix_ai_usage_reservations
  drop constraint if exists kyvorix_ai_usage_reservations_mode_check;

alter table public.kyvorix_ai_usage_reservations
  add constraint kyvorix_ai_usage_reservations_mode_check
  check (mode in ('low','medium','light','max','coder'));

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
        reserved_light_tokens = greatest(0, q.reserved_light_tokens - case when old.mode='light' then old.reserved_tokens else 0 end),
        low_tokens = q.low_tokens + case when new.status='completed' and old.mode='low' then coalesce(new.actual_tokens,0) else 0 end,
        medium_tokens = q.medium_tokens + case when new.status='completed' and old.mode='medium' then coalesce(new.actual_tokens,0) else 0 end,
        light_tokens = q.light_tokens + case when new.status='completed' and old.mode='light' then coalesce(new.actual_tokens,0) else 0 end,
        reset_at = case
          when q.low_tokens + q.medium_tokens + q.light_tokens
            + case when new.status='completed' then coalesce(new.actual_tokens,0) else 0 end
            + greatest(0, q.reserved_low_tokens - case when old.mode='low' then old.reserved_tokens else 0 end)
            + greatest(0, q.reserved_medium_tokens - case when old.mode='medium' then old.reserved_tokens else 0 end)
            + greatest(0, q.reserved_light_tokens - case when old.mode='light' then old.reserved_tokens else 0 end)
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
  v_low bigint;
  v_medium bigint;
  v_light bigint;
  v_low_reserved bigint;
  v_medium_reserved bigint;
  v_light_reserved bigint;
  v_used bigint;
  v_reserved bigint;
  v_reset_at timestamptz;
  v_reservation_id uuid;
begin
  if p_owner_key is null or char_length(p_owner_key)<1 or char_length(p_owner_key)>160
     or p_mode not in ('low','medium','light')
     or p_reserved_tokens is null or p_reserved_tokens<=0
     or p_daily_limit is null or p_daily_limit<=0 then
    raise exception 'Invalid Free token reservation request';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_owner_key || ':' || v_date::text,0));
  perform public.kyvorix_expire_ai_token_reservations(p_owner_key,500);
  perform pg_advisory_xact_lock(hashtextextended(p_owner_key || ':free-quota',0));

  insert into public.kyvorix_free_ai_quota_state(owner_key,user_id,session_id)
  values(p_owner_key,p_user_id,p_session_id)
  on conflict(owner_key) do nothing;

  select q.window_id,q.low_tokens,q.medium_tokens,q.light_tokens,
         q.reserved_low_tokens,q.reserved_medium_tokens,q.reserved_light_tokens,q.reset_at
  into v_window_id,v_low,v_medium,v_light,v_low_reserved,v_medium_reserved,v_light_reserved,v_reset_at
  from public.kyvorix_free_ai_quota_state q
  where q.owner_key=p_owner_key for update;

  if v_reset_at is not null and v_reset_at <= now() then
    update public.kyvorix_free_ai_quota_state q
    set window_id=gen_random_uuid(),
        low_tokens=0,medium_tokens=0,light_tokens=0,
        reserved_low_tokens=0,reserved_medium_tokens=0,reserved_light_tokens=0,
        reset_at=null,
        user_id=coalesce(p_user_id,q.user_id),session_id=coalesce(p_session_id,q.session_id),updated_at=now()
    where q.owner_key=p_owner_key
    returning q.window_id,q.low_tokens,q.medium_tokens,q.light_tokens,
              q.reserved_low_tokens,q.reserved_medium_tokens,q.reserved_light_tokens,q.reset_at
    into v_window_id,v_low,v_medium,v_light,v_low_reserved,v_medium_reserved,v_light_reserved,v_reset_at;
  end if;

  v_used := v_low + v_medium + v_light;
  v_reserved := v_low_reserved + v_medium_reserved + v_light_reserved;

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
      reserved_light_tokens=q.reserved_light_tokens+case when p_mode='light' then p_reserved_tokens else 0 end,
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
  select q.reset_at into v_reset_at from public.kyvorix_free_ai_quota_state q where q.owner_key=p_owner_key;
  return query select true,v_reservation_id,v_used,v_reserved,greatest(0,p_daily_limit-v_used-v_reserved),v_reset_at;
end;
$$;
revoke all on function public.kyvorix_reserve_free_ai_tokens(text,uuid,text,text,bigint,bigint) from public,anon,authenticated;
grant execute on function public.kyvorix_reserve_free_ai_tokens(text,uuid,text,text,bigint,bigint) to service_role;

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
      light_tokens=q.light_tokens+v_guest.light_tokens,
      reserved_low_tokens=q.reserved_low_tokens+v_guest.reserved_low_tokens,
      reserved_medium_tokens=q.reserved_medium_tokens+v_guest.reserved_medium_tokens,
      reserved_light_tokens=q.reserved_light_tokens+v_guest.reserved_light_tokens,
      reset_at=case
        when q.low_tokens+q.medium_tokens+q.light_tokens+v_guest.low_tokens+v_guest.medium_tokens+v_guest.light_tokens >= 500000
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

create or replace function public.kyvorix_claim_guest_ai_usage(p_guest_owner_key text,p_user_id uuid,p_session_id text)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $claim$
declare
  v_user_owner_key text;
  v_date date := (timezone('utc',now()))::date;
  v_guest public.kyvorix_daily_ai_usage%rowtype;
begin
  if p_guest_owner_key is null or p_user_id is null or p_session_id is null or p_guest_owner_key not like 'guest:%' then
    raise exception 'Invalid guest usage claim';
  end if;
  v_user_owner_key := 'user:' || p_user_id::text;
  if p_guest_owner_key < v_user_owner_key then
    perform pg_advisory_xact_lock(hashtextextended(p_guest_owner_key || ':' || v_date::text, 0));
    perform pg_advisory_xact_lock(hashtextextended(v_user_owner_key || ':' || v_date::text, 0));
  else
    perform pg_advisory_xact_lock(hashtextextended(v_user_owner_key || ':' || v_date::text, 0));
    perform pg_advisory_xact_lock(hashtextextended(p_guest_owner_key || ':' || v_date::text, 0));
  end if;
  select * into v_guest
  from public.kyvorix_daily_ai_usage
  where owner_key=p_guest_owner_key and usage_date=v_date
  for update;
  if not found then return false; end if;
  insert into public.kyvorix_daily_ai_usage(owner_key,user_id,session_id,usage_date)
  values(v_user_owner_key,p_user_id,p_session_id,v_date)
  on conflict(owner_key,usage_date) do nothing;
  update public.kyvorix_daily_ai_usage u set
    low_tokens=u.low_tokens+v_guest.low_tokens,
    medium_tokens=u.medium_tokens+v_guest.medium_tokens,
    light_tokens=u.light_tokens+v_guest.light_tokens,
    max_tokens=u.max_tokens+v_guest.max_tokens,
    coder_tokens=u.coder_tokens+v_guest.coder_tokens,
    reserved_tokens=u.reserved_tokens+v_guest.reserved_tokens,
    reserved_low_medium_tokens=u.reserved_low_medium_tokens+v_guest.reserved_low_medium_tokens,
    reserved_max_tokens=u.reserved_max_tokens+v_guest.reserved_max_tokens,
    reserved_coder_tokens=u.reserved_coder_tokens+v_guest.reserved_coder_tokens,
    request_count=u.request_count+v_guest.request_count,
    user_id=p_user_id,session_id=p_session_id,updated_at=now()
  where u.owner_key=v_user_owner_key and u.usage_date=v_date;
  update public.kyvorix_ai_usage_reservations r
  set owner_key=v_user_owner_key
  where r.owner_key=p_guest_owner_key and r.usage_date=v_date;
  delete from public.kyvorix_daily_ai_usage
  where owner_key=p_guest_owner_key and usage_date=v_date;
  return true;
end;$claim$;
revoke all on function public.kyvorix_claim_guest_ai_usage(text,uuid,text) from public,anon,authenticated;
grant execute on function public.kyvorix_claim_guest_ai_usage(text,uuid,text) to service_role;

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
  set window_id=gen_random_uuid(),
      low_tokens=0,medium_tokens=0,light_tokens=0,
      reserved_low_tokens=0,reserved_medium_tokens=0,reserved_light_tokens=0,
      reset_at=null,updated_at=now()
  where q.owner_key=p_owner_key;
  return true;
end;
$$;
revoke all on function public.kyvorix_refresh_free_ai_quota(text) from public,anon,authenticated;
grant execute on function public.kyvorix_refresh_free_ai_quota(text) to service_role;

create or replace function public.kyvorix_expire_ai_token_reservations(
  p_owner_key text default null,
  p_batch_size integer default 500
)
returns integer
language plpgsql
security definer
set search_path=public,pg_temp
as $$
declare
  v_candidate record;
  v_row record;
  v_count integer := 0;
begin
  for v_candidate in
    select r.id,r.owner_key,r.usage_date
    from public.kyvorix_ai_usage_reservations r
    where r.status='reserved'
      and (r.expires_at <= now() or r.actual_tokens is not null)
      and (p_owner_key is null or r.owner_key=p_owner_key)
    order by r.owner_key,r.usage_date,r.expires_at
    limit least(greatest(coalesce(p_batch_size,500),1),5000)
  loop
    perform pg_advisory_xact_lock(
      hashtextextended(v_candidate.owner_key || ':' || v_candidate.usage_date::text, 0)
    );
    select r.id,r.owner_key,r.usage_date,r.mode,r.reserved_tokens,r.actual_tokens
    into v_row
    from public.kyvorix_ai_usage_reservations r
    where r.id=v_candidate.id
      and r.status='reserved'
      and (r.expires_at <= now() or r.actual_tokens is not null)
    for update skip locked;
    if not found then continue; end if;

    if v_row.actual_tokens is not null then
      update public.kyvorix_daily_ai_usage u
      set reserved_tokens=greatest(0,u.reserved_tokens-v_row.reserved_tokens),
          reserved_low_medium_tokens=greatest(0,u.reserved_low_medium_tokens-case when v_row.mode in ('low','medium','light') then v_row.reserved_tokens else 0 end),
          reserved_max_tokens=greatest(0,u.reserved_max_tokens-case when v_row.mode='max' then v_row.reserved_tokens else 0 end),
          reserved_coder_tokens=greatest(0,u.reserved_coder_tokens-case when v_row.mode='coder' then v_row.reserved_tokens else 0 end),
          low_tokens=u.low_tokens+case when v_row.mode='low' then v_row.actual_tokens else 0 end,
          medium_tokens=u.medium_tokens+case when v_row.mode='medium' then v_row.actual_tokens else 0 end,
          light_tokens=u.light_tokens+case when v_row.mode='light' then v_row.actual_tokens else 0 end,
          max_tokens=u.max_tokens+case when v_row.mode='max' then v_row.actual_tokens else 0 end,
          coder_tokens=u.coder_tokens+case when v_row.mode='coder' then v_row.actual_tokens else 0 end,
          updated_at=now()
      where u.owner_key=v_row.owner_key and u.usage_date=v_row.usage_date;

      update public.kyvorix_ai_usage_reservations
      set status='completed',
          overage_tokens=greatest(0,v_row.actual_tokens-v_row.reserved_tokens),
          finalized_at=now()
      where id=v_row.id and status='reserved';
    else
      update public.kyvorix_ai_usage_reservations
      set status='released',actual_tokens=null,finalized_at=now()
      where id=v_row.id and status='reserved';

      update public.kyvorix_daily_ai_usage u
      set reserved_tokens=greatest(0,u.reserved_tokens-v_row.reserved_tokens),
          reserved_low_medium_tokens=greatest(0,u.reserved_low_medium_tokens-case when v_row.mode in ('low','medium','light') then v_row.reserved_tokens else 0 end),
          reserved_max_tokens=greatest(0,u.reserved_max_tokens-case when v_row.mode='max' then v_row.reserved_tokens else 0 end),
          reserved_coder_tokens=greatest(0,u.reserved_coder_tokens-case when v_row.mode='coder' then v_row.reserved_tokens else 0 end),
          updated_at=now()
      where u.owner_key=v_row.owner_key and u.usage_date=v_row.usage_date;
    end if;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke all on function public.kyvorix_expire_ai_token_reservations(text,integer) from public,anon,authenticated;
grant execute on function public.kyvorix_expire_ai_token_reservations(text,integer) to service_role;

create or replace function public.kyvorix_finalize_ai_tokens(p_reservation_id uuid,p_actual_tokens bigint,p_release boolean default false)
returns table(finalized boolean,used_tokens bigint,reserved_tokens bigint)
language plpgsql security definer set search_path=public,pg_temp
as $$
declare
  v_reservation public.kyvorix_ai_usage_reservations%rowtype;
  v_owner_key text;
  v_usage_date date;
  v_used bigint;
  v_reserved bigint;
begin
  if p_reservation_id is null or p_actual_tokens is null or p_actual_tokens<0 then
    raise exception 'Invalid token finalization request';
  end if;
  select r.owner_key,r.usage_date
  into v_owner_key,v_usage_date
  from public.kyvorix_ai_usage_reservations r
  where r.id=p_reservation_id;
  if not found then
    return query select false,0::bigint,0::bigint;
    return;
  end if;
  perform pg_advisory_xact_lock(hashtextextended(v_owner_key || ':' || v_usage_date::text, 0));
  select * into v_reservation
  from public.kyvorix_ai_usage_reservations r
  where r.id=p_reservation_id
  for update;
  if not found then
    return query select false,0::bigint,0::bigint;
    return;
  end if;
  if v_reservation.status<>'reserved' then
    select u.low_tokens+u.medium_tokens+u.light_tokens+u.max_tokens+u.coder_tokens,u.reserved_tokens
    into v_used,v_reserved
    from public.kyvorix_daily_ai_usage u
    where u.owner_key=v_reservation.owner_key and u.usage_date=v_reservation.usage_date;
    return query select false,coalesce(v_used,0),coalesce(v_reserved,0);
    return;
  end if;
  update public.kyvorix_daily_ai_usage u
  set reserved_tokens=greatest(0,u.reserved_tokens-v_reservation.reserved_tokens),
      reserved_low_medium_tokens=greatest(0,u.reserved_low_medium_tokens-case when v_reservation.mode in ('low','medium','light') then v_reservation.reserved_tokens else 0 end),
      reserved_max_tokens=greatest(0,u.reserved_max_tokens-case when v_reservation.mode='max' then v_reservation.reserved_tokens else 0 end),
      reserved_coder_tokens=greatest(0,u.reserved_coder_tokens-case when v_reservation.mode='coder' then v_reservation.reserved_tokens else 0 end),
      low_tokens=u.low_tokens+case when not p_release and v_reservation.mode='low' then p_actual_tokens else 0 end,
      medium_tokens=u.medium_tokens+case when not p_release and v_reservation.mode='medium' then p_actual_tokens else 0 end,
      light_tokens=u.light_tokens+case when not p_release and v_reservation.mode='light' then p_actual_tokens else 0 end,
      max_tokens=u.max_tokens+case when not p_release and v_reservation.mode='max' then p_actual_tokens else 0 end,
      coder_tokens=u.coder_tokens+case when not p_release and v_reservation.mode='coder' then p_actual_tokens else 0 end,
      updated_at=now()
  where u.owner_key=v_reservation.owner_key and u.usage_date=v_reservation.usage_date
  returning u.low_tokens+u.medium_tokens+u.light_tokens+u.max_tokens+u.coder_tokens,u.reserved_tokens
  into v_used,v_reserved;

  update public.kyvorix_ai_usage_reservations r
  set status=case when p_release then 'released' else 'completed' end,
      actual_tokens=case when p_release then null else p_actual_tokens end,
      overage_tokens=case when p_release then 0 else greatest(0,p_actual_tokens-v_reservation.reserved_tokens) end,
      finalized_at=now()
  where r.id=p_reservation_id;

  return query select true,coalesce(v_used,0),coalesce(v_reserved,0);
end;
$$;
revoke all on function public.kyvorix_finalize_ai_tokens(uuid,bigint,boolean) from public,anon,authenticated;
grant execute on function public.kyvorix_finalize_ai_tokens(uuid,bigint,boolean) to service_role;
