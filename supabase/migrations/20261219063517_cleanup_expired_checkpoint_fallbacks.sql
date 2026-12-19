-- Remove expired fallback checkpoint tokens automatically; checkpoint TTL is 24 hours.
-- pg_cron runs this hourly so expired context is not retained indefinitely.
select cron.schedule(
  'kyvorix-cleanup-expired-checkpoint-fallbacks',
  '15 * * * *',
  $cleanup$
    delete from public.kyvorix_checkpoint_fallbacks
    where expires_at <= now();
  $cleanup$
);
