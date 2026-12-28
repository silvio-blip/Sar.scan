-- Mínimo diário de 3 scans para TODOS os utilizadores (ordem Zerox 2026-12-28):
--  * conta nova: +3 obrigatórios (trigger), independente da campanha;
--    campanha ativa soma o bónus por cima destes 3.
--  * todos os dias à meia-noite Europe/Lisbon: saldo < 3 redefine para 3
--    (não soma 3); saldo >= 3 não muda.
--  * idempotente: ledger com unicidade welcome (1x/conta) e daily
--    (1x/conta/dia Lisboa); re-login/retry não duplica nem repõe no
--    mesmo dia depois de gastar.
-- O saldo real dos scans é public.subscriptions.scans_credits
-- (scan_wallets/scan_ledger são a carteira da Comunidade/apostas).

create table if not exists public.scan_credit_ledger (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  delta int not null,
  balance_before int not null,
  balance_after int not null,
  reason text not null,
  period_date date,
  created_at timestamptz not null default now()
);

create unique index if not exists scan_credit_ledger_welcome_once
  on public.scan_credit_ledger (user_id)
  where reason = 'welcome_3';

create unique index if not exists scan_credit_ledger_daily_once
  on public.scan_credit_ledger (user_id, period_date)
  where reason = 'daily_min_3';

create index if not exists scan_credit_ledger_user_created
  on public.scan_credit_ledger (user_id, created_at desc);

alter table public.scan_credit_ledger enable row level security;

drop policy if exists scan_credit_ledger_select_own on public.scan_credit_ledger;
create policy scan_credit_ledger_select_own
  on public.scan_credit_ledger for select
  using (auth.uid() = user_id);

-- +3 obrigatórios da primeira vez, uma única vez por conta.
create or replace function public.ensure_welcome_scans(p_user_id uuid default auth.uid())
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance int;
  v_ledger uuid;
begin
  if p_user_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if auth.uid() is not null
     and auth.uid() <> p_user_id
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  insert into public.subscriptions (user_id, status, scans_credits)
  values (p_user_id, 'free', 0)
  on conflict (user_id) do nothing;

  select coalesce(scans_credits, 0) into v_balance
    from public.subscriptions
   where user_id = p_user_id
   for update;

  insert into public.scan_credit_ledger
    (user_id, delta, balance_before, balance_after, reason, period_date)
  values
    (p_user_id, 3, v_balance, v_balance + 3, 'welcome_3',
     (now() at time zone 'Europe/Lisbon')::date)
  on conflict (user_id) where reason = 'welcome_3' do nothing
  returning id into v_ledger;

  if v_ledger is not null then
    update public.subscriptions
       set scans_credits = v_balance + 3
     where user_id = p_user_id;
    return v_balance + 3;
  end if;

  return v_balance;
end;
$$;

-- Verificação diária: saldo < 3 redefine para 3; >= 3 regista delta 0
-- (a verificação do dia fica marcada e gastar depois não repõe no
-- mesmo dia). Conta sem welcome recebe primeiro os +3 obrigatórios.
create or replace function public.ensure_daily_min_scans(
  p_user_id uuid default auth.uid(),
  p_period_date date default null
)
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance int;
  v_delta int;
  v_date date;
  v_ledger uuid;
begin
  if p_user_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if auth.uid() is not null
     and auth.uid() <> p_user_id
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  -- Utilizador autenticado nunca escolhe a data (evita farm de dias
  -- futuros); só service_role/cron podem passar p_period_date.
  if coalesce(auth.role(), '') = 'service_role' or auth.uid() is null then
    v_date := coalesce(p_period_date, (now() at time zone 'Europe/Lisbon')::date);
  else
    v_date := (now() at time zone 'Europe/Lisbon')::date;
  end if;

  if not exists (
    select 1 from public.scan_credit_ledger
     where user_id = p_user_id and reason = 'welcome_3'
  ) then
    return public.ensure_welcome_scans(p_user_id);
  end if;

  insert into public.subscriptions (user_id, status, scans_credits)
  values (p_user_id, 'free', 0)
  on conflict (user_id) do nothing;

  select coalesce(scans_credits, 0) into v_balance
    from public.subscriptions
   where user_id = p_user_id
   for update;

  -- Conta criada hoje: os +3 de hoje já são o mínimo de hoje.
  if exists (
    select 1 from public.scan_credit_ledger
     where user_id = p_user_id
       and reason = 'welcome_3'
       and period_date = v_date
  ) then
    return v_balance;
  end if;

  v_delta := greatest(0, 3 - v_balance);

  insert into public.scan_credit_ledger
    (user_id, delta, balance_before, balance_after, reason, period_date)
  values
    (p_user_id, v_delta, v_balance, v_balance + v_delta, 'daily_min_3', v_date)
  on conflict (user_id, period_date) where reason = 'daily_min_3' do nothing
  returning id into v_ledger;

  if v_ledger is not null and v_delta > 0 then
    update public.subscriptions
       set scans_credits = 3
     where user_id = p_user_id;
    return 3;
  end if;

  return v_balance;
end;
$$;

-- Todas as contas (cron da meia-noite / backfill manual).
create or replace function public.ensure_daily_min_scans_all()
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user uuid;
  v_count int := 0;
begin
  if auth.uid() is not null and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  for v_user in select id from auth.users loop
    perform public.ensure_daily_min_scans(v_user);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- Wrapper do cron: só age na hora 00 Europe/Lisbon. O pg_cron corre em
-- UTC, por isso agenda 23:00 e 00:00 UTC: no inverno (WET=UTC) age o
-- das 00:00, no verão (WEST=UTC+1) age o das 23:00 UTC = 00:00 Lisboa.
create or replace function public.run_daily_min_scans_cron()
returns int
language plpgsql
security definer
set search_path = public
as $$
begin
  if extract(hour from (now() at time zone 'Europe/Lisbon')) <> 0 then
    return 0;
  end if;
  return public.ensure_daily_min_scans_all();
end;
$$;

-- Débito atómico de 1 scan (continua igual, sem corrida com o top-up).
create or replace function public.deduct_scan_credit(p_user_id uuid default auth.uid())
returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_balance int;
begin
  if p_user_id is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if auth.uid() is not null
     and auth.uid() <> p_user_id
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  update public.subscriptions
     set scans_credits = scans_credits - 1
   where user_id = p_user_id
     and coalesce(scans_credits, 0) > 0
  returning scans_credits into v_balance;

  if v_balance is null then
    return -1;
  end if;

  insert into public.scan_credit_ledger
    (user_id, delta, balance_before, balance_after, reason, period_date)
  values
    (p_user_id, -1, v_balance + 1, v_balance, 'scan_debit',
     (now() at time zone 'Europe/Lisbon')::date);

  return v_balance;
end;
$$;

revoke execute on function public.ensure_welcome_scans(uuid) from public, anon;
revoke execute on function public.ensure_daily_min_scans(uuid, date) from public, anon;
revoke execute on function public.ensure_daily_min_scans_all() from public, anon, authenticated;
revoke execute on function public.run_daily_min_scans_cron() from public, anon, authenticated;
revoke execute on function public.deduct_scan_credit(uuid) from public, anon;
grant execute on function public.ensure_welcome_scans(uuid) to authenticated, service_role;
grant execute on function public.ensure_daily_min_scans(uuid, date) to authenticated, service_role;
grant execute on function public.ensure_daily_min_scans_all() to service_role;
grant execute on function public.run_daily_min_scans_cron() to service_role;
grant execute on function public.deduct_scan_credit(uuid) to authenticated, service_role;

-- Conta nova nasce logo com os 3 obrigatórios (+ ledger welcome).
create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.profiles (id, email, nome)
  values (new.id, new.email, coalesce(new.raw_user_meta_data->>'nome', split_part(new.email,'@',1)));
  if new.email = 'silviok5000@gmail.com' then
    insert into public.user_roles (user_id, role) values (new.id, 'admin'::public.app_role) on conflict do nothing;
  end if;
  insert into public.user_roles (user_id, role) values (new.id, 'user'::public.app_role) on conflict do nothing;
  insert into public.subscriptions (user_id, status, scans_credits)
  values (new.id, 'free', 3)
  on conflict (user_id) do nothing;
  insert into public.scan_credit_ledger
    (user_id, delta, balance_before, balance_after, reason, period_date)
  values
    (new.id, 3, 0, 3, 'welcome_3', (now() at time zone 'Europe/Lisbon')::date)
  on conflict (user_id) where reason = 'welcome_3' do nothing;
  insert into public.daily_goals (user_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;

-- Backfill contas existentes: < 3 sobe para 3 agora, >= 3 não muda.
-- Marca welcome (já tiveram a primeira vez) e a verificação de hoje,
-- para gastar hoje não repor outra vez hoje.
do $$
declare
  v_user uuid;
  v_balance int;
  v_delta int;
  v_today date := (now() at time zone 'Europe/Lisbon')::date;
begin
  for v_user in select id from auth.users loop
    insert into public.subscriptions (user_id, status, scans_credits)
    values (v_user, 'free', 0)
    on conflict (user_id) do nothing;

    select coalesce(scans_credits, 0) into v_balance
      from public.subscriptions
     where user_id = v_user
     for update;

    v_delta := greatest(0, 3 - v_balance);

    insert into public.scan_credit_ledger
      (user_id, delta, balance_before, balance_after, reason, period_date)
    values
      (v_user, v_delta, v_balance, v_balance + v_delta, 'welcome_3', v_today)
    on conflict (user_id) where reason = 'welcome_3' do nothing;

    if v_delta > 0 then
      update public.subscriptions
         set scans_credits = 3
       where user_id = v_user;
    end if;

    insert into public.scan_credit_ledger
      (user_id, delta, balance_before, balance_after, reason, period_date)
    values
      (v_user, 0, v_balance + v_delta, v_balance + v_delta, 'daily_min_3', v_today)
    on conflict (user_id, period_date) where reason = 'daily_min_3' do nothing;
  end loop;
end;
$$;

-- Cron meia-noite Lisboa (ver wrapper acima; pg_cron em UTC).
create extension if not exists pg_cron;

select cron.unschedule('sar-daily-min-scans')
where exists (select 1 from cron.job where jobname = 'sar-daily-min-scans');

select cron.schedule(
  'sar-daily-min-scans',
  '0 23,0 * * *',
  $$select public.run_daily_min_scans_cron();$$
);
