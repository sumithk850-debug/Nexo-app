-- Environment Access is an explicit opt-in and defaults OFF for every account.
-- Server routes must check this column before creating or dispatching any command job.
alter table public.user_settings
  add column if not exists environment_access_enabled boolean not null default false;

comment on column public.user_settings.environment_access_enabled is
  'Explicit user opt-in for restricted command execution. Server-side checks are mandatory.';
