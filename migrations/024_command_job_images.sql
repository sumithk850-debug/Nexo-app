-- Screenshots captured by the KYVORIX runner "screenshot" task.
-- Only the server (service role) reads or writes this table: the browser never talks to it directly,
-- it asks /api/command-execution/images, which checks that the job belongs to the signed-in user.
create table if not exists public.command_job_images (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references public.command_execution_jobs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  seq integer not null check (seq >= 0 and seq < 6),
  name text not null check (char_length(name) <= 80),
  path text not null check (char_length(path) <= 230),
  viewport text not null check (viewport in ('mobile', 'tablet', 'desktop')),
  mime text not null check (mime in ('image/jpeg', 'image/png')),
  width integer not null default 0 check (width >= 0 and width <= 5000),
  height integer not null default 0 check (height >= 0 and height <= 5000),
  bytes integer not null check (bytes > 0 and bytes <= 340000),
  data text not null check (char_length(data) <= 460000),
  created_at timestamptz not null default now(),
  unique (job_id, seq)
);

create index if not exists command_job_images_user_created_idx on public.command_job_images (user_id, created_at desc);

alter table public.command_job_images enable row level security;
-- No policies on purpose: anon and authenticated roles get no direct access.
revoke all on public.command_job_images from anon, authenticated;
