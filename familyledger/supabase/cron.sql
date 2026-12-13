-- Run ONCE in the Supabase SQL editor of your project after deploying the Edge Functions.
-- Requires the pg_cron and pg_net extensions (Database → Extensions) and two Vault secrets:
--   select vault.create_secret('https://<project-ref>.supabase.co', 'project_url');
--   select vault.create_secret('<same value as the CRON_SECRET function secret>', 'cron_secret');
-- Nothing in this file contains a secret.

select cron.schedule('familyledger-email-sync', '*/30 * * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/email-sync',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 120000);
$$);

-- 07:15 America/New_York ≈ 12:15 UTC (pg_cron runs in UTC; adjust for DST if you prefer exact local time).
select cron.schedule('familyledger-daily-jobs', '15 12 * * *', $$
  select net.http_post(
    url := (select decrypted_secret from vault.decrypted_secrets where name = 'project_url') || '/functions/v1/scheduled-jobs',
    headers := jsonb_build_object('Content-Type', 'application/json',
      'x-cron-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'cron_secret')),
    body := '{}'::jsonb, timeout_milliseconds := 300000);
$$);
