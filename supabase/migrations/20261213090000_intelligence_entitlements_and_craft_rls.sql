-- Restrict Craft V5 client access and add a trusted, idempotent plan-entitlement writer.

alter table public.craft_v5_trials enable row level security;
alter table public.craft_v5_token_windows enable row level security;

revoke all on table public.craft_v5_trials from public, anon;
revoke all on table public.craft_v5_token_windows from public, anon;
revoke insert, update, delete, truncate, references, trigger
  on table public.craft_v5_trials from authenticated;
revoke insert, update, delete, truncate, references, trigger
  on table public.craft_v5_token_windows from authenticated;
grant select on table public.craft_v5_trials to authenticated;
grant select on table public.craft_v5_token_windows to authenticated;
grant all on table public.craft_v5_trials to service_role;
grant all on table public.craft_v5_token_windows to service_role;

revoke execute on function public.consume_craft_v5_tokens(uuid, integer, integer)
  from public, anon, authenticated;
grant execute on function public.consume_craft_v5_tokens(uuid, integer, integer)
  to service_role;

create table if not exists public.kyvorix_entitlement_events (
  event_id text primary key check (char_length(event_id) between 8 and 160),
  user_id uuid not null references auth.users(id) on delete cascade,
  plan text not null check (plan in ('free', 'pro', 'ultra')),
  received_at timestamptz not null default now()
);

alter table public.kyvorix_entitlement_events enable row level security;
revoke all on table public.kyvorix_entitlement_events from public, anon, authenticated;
grant all on table public.kyvorix_entitlement_events to service_role;

create or replace function public.apply_kyvorix_plan_entitlement(
  p_event_id text,
  p_user_id uuid,
  p_plan text
)
returns boolean
language plpgsql
security definer
set search_path = public, auth
as $$
declare
  inserted_event_id text;
begin
  if p_event_id is null or char_length(p_event_id) < 8 or char_length(p_event_id) > 160 then
    raise exception 'Invalid entitlement event identifier.';
  end if;
  if p_plan not in ('free', 'pro', 'ultra') then
    raise exception 'Unsupported entitlement plan.';
  end if;

  insert into public.kyvorix_entitlement_events(event_id, user_id, plan)
  values (p_event_id, p_user_id, p_plan)
  on conflict (event_id) do nothing
  returning event_id into inserted_event_id;

  if inserted_event_id is null then
    return false;
  end if;

  update auth.users
  set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb)
        || jsonb_build_object('plan', p_plan, 'subscription_tier', p_plan),
      updated_at = now()
  where id = p_user_id;

  if not found then
    raise exception 'Entitlement user does not exist.';
  end if;

  return true;
end;
$$;

revoke all on function public.apply_kyvorix_plan_entitlement(text, uuid, text)
  from public, anon, authenticated;
grant execute on function public.apply_kyvorix_plan_entitlement(text, uuid, text)
  to service_role;
