-- Exact provider usage reconciliation, reservation expiry and overage visibility.
alter table public.kyvorix_ai_usage_reservations
  add column if not exists expires_at timestamptz,
  add column if not exists overage_tokens bigint not null default 0 check (overage_tokens >= 0);

update public.kyvorix_ai_usage_reservations
set expires_at = created_at + interval '15 minutes'
where expires_at is null;

alter table public.kyvorix_ai_usage_reservations
  alter column expires_at set default (now() + interval '15 minutes'),
  alter column expires_at set not null;

create index if not exists kyvorix_ai_usage_reservations_expiry_idx
  on public.kyvorix_ai_usage_reservations (expires_at)
  where status = 'reserved';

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

  -- All token-accounting mutations lock owner/day advisory keys before row locks.
  -- Claim locks both owners in deterministic lexical order to avoid cross-claim deadlocks.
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
    max_tokens=u.max_tokens+v_guest.max_tokens,
    reserved_tokens=u.reserved_tokens+v_guest.reserved_tokens,
    reserved_low_medium_tokens=u.reserved_low_medium_tokens+v_guest.reserved_low_medium_tokens,
    reserved_max_tokens=u.reserved_max_tokens+v_guest.reserved_max_tokens,
    request_count=u.request_count+v_guest.request_count,
    user_id=p_user_id,session_id=p_session_id,updated_at=now()
  where u.owner_key=v_user_owner_key and u.usage_date=v_date;

  update public.kyvorix_ai_usage_reservations r
  set owner_key=v_user_owner_key
  where r.owner_key=p_guest_owner_key and r.usage_date=v_date;

  delete from public.kyvorix_daily_ai_usage
  where owner_key=p_guest_owner_key and usage_date=v_date;
  return true;
end;
$claim$;
revoke all on function public.kyvorix_claim_guest_ai_usage(text,uuid,text) from public,anon,authenticated;
grant execute on function public.kyvorix_claim_guest_ai_usage(text,uuid,text) to service_role;

create or replace function public.kyvorix_stage_ai_token_usage(p_reservation_id uuid,p_actual_tokens bigint)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $stage$
declare v_status text; v_actual bigint;
begin
  if p_reservation_id is null or p_actual_tokens is null or p_actual_tokens < 0 then raise exception 'Invalid staged token usage'; end if;
  select r.status,r.actual_tokens into v_status,v_actual from public.kyvorix_ai_usage_reservations r where r.id=p_reservation_id for update;
  if not found then return false; end if;
  if v_status <> 'reserved' then return v_status='completed' and v_actual=p_actual_tokens; end if;
  if v_actual is not null and v_actual <> p_actual_tokens then raise exception 'Conflicting token usage already staged for reservation'; end if;
  update public.kyvorix_ai_usage_reservations set actual_tokens=p_actual_tokens where id=p_reservation_id and status='reserved';
  return true;
end; $stage$;
revoke all on function public.kyvorix_stage_ai_token_usage(uuid,bigint) from public,anon,authenticated;
grant execute on function public.kyvorix_stage_ai_token_usage(uuid,bigint) to service_role;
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
  -- Read candidate ids without row locks. Acquire the owner/day advisory lock first,
  -- then lock the reservation row, matching reserve/finalize/guest-claim lock order.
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

    if not found then
      continue;
    end if;

    if v_row.actual_tokens is not null then
      update public.kyvorix_daily_ai_usage u
      set reserved_tokens=greatest(0,u.reserved_tokens-v_row.reserved_tokens),
          reserved_low_medium_tokens=greatest(0,u.reserved_low_medium_tokens-case when v_row.mode in ('low','medium') then v_row.reserved_tokens else 0 end),
          reserved_max_tokens=greatest(0,u.reserved_max_tokens-case when v_row.mode='max' then v_row.reserved_tokens else 0 end),
          low_tokens=u.low_tokens+case when v_row.mode='low' then v_row.actual_tokens else 0 end,
          medium_tokens=u.medium_tokens+case when v_row.mode='medium' then v_row.actual_tokens else 0 end,
          max_tokens=u.max_tokens+case when v_row.mode='max' then v_row.actual_tokens else 0 end,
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
          reserved_low_medium_tokens=greatest(0,u.reserved_low_medium_tokens-case when v_row.mode in ('low','medium') then v_row.reserved_tokens else 0 end),
          reserved_max_tokens=greatest(0,u.reserved_max_tokens-case when v_row.mode='max' then v_row.reserved_tokens else 0 end),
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

create or replace function public.kyvorix_reserve_ai_tokens(
  p_owner_key text,p_user_id uuid,p_session_id text,p_mode text,p_reserved_tokens bigint,p_daily_limit bigint default 18000
)
returns table (allowed boolean,reservation_id uuid,used_tokens bigint,reserved_tokens bigint,remaining_tokens bigint,reset_at timestamptz)
language plpgsql security definer set search_path=public,pg_temp
as $$
declare
  v_date date := (timezone('utc',now()))::date;
  v_used bigint; v_reserved bigint; v_reservation_id uuid;
begin
  if p_owner_key is null or char_length(p_owner_key)<1 or char_length(p_owner_key)>160
    or p_mode not in ('low','medium','max') or p_reserved_tokens<=0 or p_daily_limit<=0 then
    raise exception 'Invalid token reservation request';
  end if;

  -- Serialize all usage mutations for this owner/day before touching reservation or usage rows.
  perform pg_advisory_xact_lock(hashtextextended(p_owner_key || ':' || v_date::text, 0));
  perform public.kyvorix_expire_ai_token_reservations(p_owner_key,500);

  insert into public.kyvorix_daily_ai_usage(owner_key,user_id,session_id,usage_date)
  values(p_owner_key,p_user_id,p_session_id,v_date)
  on conflict(owner_key,usage_date) do nothing;

  select
    case when p_mode='max' then u.max_tokens else u.low_tokens+u.medium_tokens end,
    case when p_mode='max' then u.reserved_max_tokens else u.reserved_low_medium_tokens end
  into v_used,v_reserved
  from public.kyvorix_daily_ai_usage as u
  where u.owner_key=p_owner_key and u.usage_date=v_date
  for update;

  if v_used+v_reserved+p_reserved_tokens>p_daily_limit then
    return query select false,null::uuid,v_used,v_reserved,greatest(0,p_daily_limit-v_used-v_reserved),((v_date+1)::timestamp at time zone 'UTC');
    return;
  end if;

  insert into public.kyvorix_ai_usage_reservations(owner_key,usage_date,mode,reserved_tokens)
  values(p_owner_key,v_date,p_mode,p_reserved_tokens) returning id into v_reservation_id;

  update public.kyvorix_daily_ai_usage as u
  set reserved_tokens=u.reserved_tokens+p_reserved_tokens,
      reserved_low_medium_tokens=u.reserved_low_medium_tokens+case when p_mode in ('low','medium') then p_reserved_tokens else 0 end,
      reserved_max_tokens=u.reserved_max_tokens+case when p_mode='max' then p_reserved_tokens else 0 end,
      request_count=u.request_count+1,
      user_id=coalesce(p_user_id,u.user_id),
      session_id=coalesce(p_session_id,u.session_id),
      updated_at=now()
  where u.owner_key=p_owner_key and u.usage_date=v_date
  returning case when p_mode='max' then u.reserved_max_tokens else u.reserved_low_medium_tokens end into v_reserved;

  if p_mode='max' then
    select u.max_tokens into v_used from public.kyvorix_daily_ai_usage as u where u.owner_key=p_owner_key and u.usage_date=v_date;
  else
    select u.low_tokens+u.medium_tokens into v_used from public.kyvorix_daily_ai_usage as u where u.owner_key=p_owner_key and u.usage_date=v_date;
  end if;
  return query select true,v_reservation_id,v_used,v_reserved,greatest(0,p_daily_limit-v_used-v_reserved),((v_date+1)::timestamp at time zone 'UTC');
end;
$$;
revoke all on function public.kyvorix_reserve_ai_tokens(text,uuid,text,text,bigint,bigint) from public,anon,authenticated;
grant execute on function public.kyvorix_reserve_ai_tokens(text,uuid,text,text,bigint,bigint) to service_role;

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

  -- Discover the lock key without locking the reservation row; then use the common
  -- owner/day lock before acquiring row locks, consistent with expiry and reservation.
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
    select u.low_tokens+u.medium_tokens+u.max_tokens,u.reserved_tokens
    into v_used,v_reserved
    from public.kyvorix_daily_ai_usage u
    where u.owner_key=v_reservation.owner_key and u.usage_date=v_reservation.usage_date;
    return query select false,coalesce(v_used,0),coalesce(v_reserved,0);
    return;
  end if;

  update public.kyvorix_daily_ai_usage u
  set reserved_tokens=greatest(0,u.reserved_tokens-v_reservation.reserved_tokens),
      reserved_low_medium_tokens=greatest(0,u.reserved_low_medium_tokens-case when v_reservation.mode in ('low','medium') then v_reservation.reserved_tokens else 0 end),
      reserved_max_tokens=greatest(0,u.reserved_max_tokens-case when v_reservation.mode='max' then v_reservation.reserved_tokens else 0 end),
      low_tokens=u.low_tokens+case when not p_release and v_reservation.mode='low' then p_actual_tokens else 0 end,
      medium_tokens=u.medium_tokens+case when not p_release and v_reservation.mode='medium' then p_actual_tokens else 0 end,
      max_tokens=u.max_tokens+case when not p_release and v_reservation.mode='max' then p_actual_tokens else 0 end,
      updated_at=now()
  where u.owner_key=v_reservation.owner_key and u.usage_date=v_reservation.usage_date
  returning u.low_tokens+u.medium_tokens+u.max_tokens,u.reserved_tokens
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

create or replace function public.kyvorix_finalize_ai_tokens(p_reservation_id uuid,p_actual_tokens bigint,p_release boolean default false)
returns table(finalized boolean,used_tokens bigint,reserved_tokens bigint)
language plpgsql security definer set search_path=public,pg_temp
as $$
declare
  v_reservation public.kyvorix_ai_usage_reservations%rowtype;
  v_used bigint; v_reserved bigint;
begin
  if p_reservation_id is null or p_actual_tokens is null or p_actual_tokens<0 then raise exception 'Invalid token finalization request'; end if;
  select * into v_reservation from public.kyvorix_ai_usage_reservations as r where r.id=p_reservation_id for update;
  if not found then return query select false,0::bigint,0::bigint; return; end if;
  if v_reservation.status<>'reserved' then
    select u.low_tokens+u.medium_tokens+u.max_tokens,u.reserved_tokens into v_used,v_reserved
    from public.kyvorix_daily_ai_usage as u
    where u.owner_key=v_reservation.owner_key and u.usage_date=v_reservation.usage_date;
    return query select false,coalesce(v_used,0),coalesce(v_reserved,0); return;
  end if;

  update public.kyvorix_daily_ai_usage as u
  set reserved_tokens=greatest(0,u.reserved_tokens-v_reservation.reserved_tokens),
      reserved_low_medium_tokens=greatest(0,u.reserved_low_medium_tokens-case when v_reservation.mode in ('low','medium') then v_reservation.reserved_tokens else 0 end),
      reserved_max_tokens=greatest(0,u.reserved_max_tokens-case when v_reservation.mode='max' then v_reservation.reserved_tokens else 0 end),
      low_tokens=u.low_tokens+case when not p_release and v_reservation.mode='low' then p_actual_tokens else 0 end,
      medium_tokens=u.medium_tokens+case when not p_release and v_reservation.mode='medium' then p_actual_tokens else 0 end,
      max_tokens=u.max_tokens+case when not p_release and v_reservation.mode='max' then p_actual_tokens else 0 end,
      updated_at=now()
  where u.owner_key=v_reservation.owner_key and u.usage_date=v_reservation.usage_date
  returning u.low_tokens+u.medium_tokens+u.max_tokens,u.reserved_tokens into v_used,v_reserved;

  update public.kyvorix_ai_usage_reservations as r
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
