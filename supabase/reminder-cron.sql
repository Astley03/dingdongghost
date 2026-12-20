-- Store the same strong random REMINDER_CRON_TOKEN in Edge Function Secrets
-- and in Vault as dingdongghost_reminder_cron_token before running this file.
begin;
create extension if not exists pg_cron;
create extension if not exists pg_net;

do $$
begin
  if not exists (
    select 1 from vault.decrypted_secrets
    where name = 'dingdongghost_reminder_cron_token'
      and length(decrypted_secret) >= 32
  ) then
    raise exception 'Create the reminder token in Vault first';
  end if;
end;
$$;

select cron.schedule('dingdongghost-reminder-worker', '* * * * *', $cron$
  select net.http_post(
    url := 'https://fqldcnainlbiqrttlmpo.supabase.co/functions/v1/reminder-worker',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'X-Reminder-Token', decrypted_secret
    ),
    body := '{}'::jsonb,
    timeout_milliseconds := 55000
  )
  from vault.decrypted_secrets
  where name = 'dingdongghost_reminder_cron_token';
$cron$);
commit;
