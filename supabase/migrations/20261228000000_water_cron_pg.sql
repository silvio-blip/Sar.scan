-- Lembretes de água: scheduler gratuito dentro da BD (pg_cron+pg_net),
-- sem cron Vercel e sem chaves na Vercel. A cada minuto chama
-- /api/notifications/water-cron com o CRON_SECRET guardado SÓ em
-- private.ai_provider_keys (gerado aqui, nunca exposto).
create extension if not exists pg_cron;
create extension if not exists pg_net;

insert into private.ai_provider_keys (key, value)
select 'CRON_SECRET', encode(gen_random_bytes(32), 'hex')
where not exists (select 1 from private.ai_provider_keys where key = 'CRON_SECRET');

select cron.unschedule('sar-water-cron')
where exists (select 1 from cron.job where jobname = 'sar-water-cron');

select cron.schedule(
  'sar-water-cron',
  '* * * * *',
  $$
  select net.http_get(
    url := 'https://sar-scan.vercel.app/api/notifications/water-cron',
    headers := jsonb_build_object(
      'Authorization',
      'Bearer ' || (select value from private.ai_provider_keys where key = 'CRON_SECRET')
    ),
    timeout_milliseconds := 30000
  );
  $$
);
