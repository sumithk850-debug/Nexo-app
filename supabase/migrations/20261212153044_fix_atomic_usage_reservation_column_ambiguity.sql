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
