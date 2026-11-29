-- Expand the task array limit for the universal, allowlisted task registry.
-- The API still validates every task ID against the server-side registry.
alter table public.command_execution_jobs
  drop constraint if exists command_execution_jobs_tasks_check;

alter table public.command_execution_jobs
  add constraint command_execution_jobs_tasks_check
  check (
    jsonb_typeof(tasks) = 'array'
    and jsonb_array_length(tasks) between 1 and 10
  );
