create or replace function public.kyvorix_finalize_ai_tokens(p_reservation_id uuid,p_actual_tokens bigint,p_release boolean default false)
returns table(finalized boolean,used_tokens bigint,reserved_tokens bigint)
language plpgsql security definer set search_path=public,pg_temp
as $$
declare
  v_reservation public.kyvorix_ai_usage_reservations%rowtype;
  v_used bigint; v_reserved bigint;
begin
  if p_reservation_id is null or p_actual_tokens<0 then raise exception 'Invalid token finalization request'; end if;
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
      finalized_at=now()
  where r.id=p_reservation_id;
  return query select true,coalesce(v_used,0),coalesce(v_reserved,0);
end;
$$;
revoke all on function public.kyvorix_finalize_ai_tokens(uuid,bigint,boolean) from public,anon,authenticated;
grant execute on function public.kyvorix_finalize_ai_tokens(uuid,bigint,boolean) to service_role;
