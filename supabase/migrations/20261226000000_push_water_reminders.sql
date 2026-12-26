-- Push Firebase: preferências de lembrete de água no perfil para o
-- servidor enviar push automático com a app fechada (cron water-cron).
-- fcm_token já existe (20260523174200).
alter table public.profiles
  add column if not exists water_reminder_active boolean not null default false,
  add column if not exists water_reminder_times jsonb not null default '[]'::jsonb,
  add column if not exists water_reminder_timezone text,
  add column if not exists last_water_push_slot text;
