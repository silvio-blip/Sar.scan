-- Modo do lembrete de água (Zerox): push ou alarme que desperta.
alter table public.profiles
  add column if not exists water_reminder_mode text not null default 'notification'
  check (water_reminder_mode in ('notification','alarm'));
