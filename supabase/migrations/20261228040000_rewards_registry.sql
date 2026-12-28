-- Registo único em Perfil > Recompensas de tudo o que é ganho
-- (ordem Zerox 2026-12-28): planos A/B/C/D comprados (Stripe/Play),
-- campanha, +3 conta nova, top-up diário, prémio/fragmentos de
-- corridas, resgate na Loja e recompensas manuais do admin.
-- Idempotente: (user_id, source, source_ref) único.
-- bonus_aplicado=true = scans já creditados no saldo (só registo);
-- false = reivindicável via claim_reward (prémio de corrida/manual).

alter table public.rewards add column if not exists source text;
alter table public.rewards add column if not exists source_ref text;

create unique index if not exists rewards_source_ref_once
  on public.rewards (user_id, source, source_ref)
  where source_ref is not null;

create or replace function public.record_reward(
  p_user_id uuid,
  p_source text,
  p_source_ref text,
  p_titulo text,
  p_descricao text,
  p_bonus_scans int,
  p_already_applied boolean default true
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if p_user_id is null or p_source is null or p_source_ref is null then
    raise exception 'invalid_reward' using errcode = '22023';
  end if;
  if auth.uid() is not null
     and auth.uid() <> p_user_id
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'forbidden' using errcode = '42501';
  end if;

  insert into public.rewards
    (user_id, titulo, descricao, bonus_scans, bonus_aplicado, source, source_ref)
  values
    (p_user_id, p_titulo, p_descricao, greatest(0, coalesce(p_bonus_scans, 0)),
     coalesce(p_already_applied, true), p_source, p_source_ref)
  on conflict (user_id, source, source_ref) where source_ref is not null
  do nothing
  returning id into v_id;

  if v_id is null then
    select id into v_id from public.rewards
     where user_id = p_user_id and source = p_source and source_ref = p_source_ref;
  end if;
  return v_id;
end;
$$;

revoke execute on function public.record_reward(uuid, text, text, text, text, int, boolean)
  from public, anon;
grant execute on function public.record_reward(uuid, text, text, text, text, int, boolean)
  to authenticated, service_role;

-- +3 conta nova também registados em Recompensas.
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
    perform public.record_reward(
      p_user_id, 'welcome', 'welcome_3',
      'Scans de boas-vindas',
      'Recebeste os 3 scans obrigatórios da tua conta. Já estão no teu saldo.',
      3, true);
    return v_balance + 3;
  end if;

  return v_balance;
end;
$$;

-- Top-up diário (>0) também registado; delta 0 não é ganho, sem registo.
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
    perform public.record_reward(
      p_user_id, 'daily_min_3', v_date::text,
      'Scans diários',
      'O teu saldo foi reposto para o mínimo de 3 scans de hoje. Já estão no teu saldo.',
      v_delta, true);
    return 3;
  end if;

  return v_balance;
end;
$$;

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
  insert into public.rewards
    (user_id, titulo, descricao, bonus_scans, bonus_aplicado, source, source_ref)
  values
    (new.id, 'Scans de boas-vindas',
     'Recebeste os 3 scans obrigatórios da tua conta. Já estão no teu saldo.',
     3, true, 'welcome', 'welcome_3')
  on conflict (user_id, source, source_ref) where source_ref is not null do nothing;
  insert into public.daily_goals (user_id) values (new.id) on conflict do nothing;
  return new;
end;
$$;

-- claim_reward permanente (a versão viva ainda era bónus efémero do dia).
create or replace function public.claim_reward(_reward_id uuid)
returns table(scans_added int)
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.rewards;
  v_before int;
begin
  select * into r from public.rewards where id = _reward_id for update;
  if r.id is null then raise exception 'Recompensa não encontrada'; end if;
  if r.user_id <> auth.uid() then raise exception 'Não autorizado'; end if;
  if r.bonus_aplicado then
    update public.rewards set lida = true where id = _reward_id;
    return query select 0;
    return;
  end if;

  update public.rewards set lida = true, bonus_aplicado = true where id = _reward_id;

  if coalesce(r.bonus_scans, 0) > 0 then
    insert into public.subscriptions (user_id, status, scans_credits)
    values (r.user_id, 'free', 0)
    on conflict (user_id) do nothing;
    select coalesce(scans_credits, 0) into v_before
      from public.subscriptions where user_id = r.user_id for update;
    update public.subscriptions
       set scans_credits = v_before + r.bonus_scans
     where user_id = r.user_id;
    insert into public.scan_credit_ledger
      (user_id, delta, balance_before, balance_after, reason, period_date)
    values
      (r.user_id, r.bonus_scans, v_before, v_before + r.bonus_scans,
       'reward_claim', (now() at time zone 'Europe/Lisbon')::date);
  end if;

  return query select greatest(0, coalesce(r.bonus_scans, 0));
end;
$$;

grant execute on function public.claim_reward(uuid) to authenticated;

-- Corridas: prémio e fragmentos registados, sem duplicar em re-finish.
create or replace function public.finish_run(
  p_run_id uuid, p_distance_km numeric, p_duration_sec int
)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_target numeric; v_title text; v_status text;
  v_bet record; r record; v_pot int; v_first uuid;
  v_was_finished boolean; v_earn numeric;
begin
  if v_user is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p_distance_km is null or p_distance_km < 0 or p_duration_sec is null or p_duration_sec <= 0 then
    raise exception 'invalid_finish' using errcode = '22023';
  end if;
  select distance_km, title, status into v_target, v_title, v_status
    from public.runs where id = p_run_id for update;
  if v_title is null then raise exception 'run_not_found' using errcode = 'P0002'; end if;
  if v_status = 'cancelled' then raise exception 'run_closed' using errcode = '23514'; end if;

  select status = 'finished' into v_was_finished
    from public.run_participants
   where run_id = p_run_id and user_id = v_user;
  if v_was_finished is null then
    raise exception 'not_participant' using errcode = '42501';
  end if;

  update public.run_participants
     set status = 'finished', distance_km = p_distance_km,
         duration_sec = p_duration_sec,
         avg_pace_sec_km = case when p_distance_km > 0
           then round(p_duration_sec / p_distance_km)::int end,
         finished_at = coalesce(finished_at, now())
   where run_id = p_run_id and user_id = v_user and status in ('joined','finished');

  if not v_was_finished then
    v_earn := public.earn_run_fragments(v_user, p_distance_km, p_duration_sec);
    if coalesce(v_earn, 0) > 0 then
      insert into public.rewards
        (user_id, titulo, descricao, bonus_scans, bonus_aplicado, source, source_ref)
      values
        (v_user, 'Fragmentos da corrida',
         'Ganhaste ' || replace(v_earn::text, '.', ',') ||
         ' fragmentos em "' || v_title || '". Resgata na Loja: 1 fragmento = 1 scan.',
         0, true, 'run_fragments', p_run_id::text)
      on conflict (user_id, source, source_ref) where source_ref is not null do nothing;
    end if;
  end if;

  select user_id into v_first from public.run_participants
   where run_id = p_run_id and status = 'finished'
     and (v_target is null or distance_km >= v_target)
   order by finished_at asc nulls last, duration_sec asc nulls last limit 1;

  if v_first is not null then
    for v_bet in select id from public.bets
      where run_id = p_run_id and status = 'accepted'
        and exists (select 1 from public.bet_participants
                     where bet_id = bets.id and user_id = v_first and status = 'held')
      for update
    loop
      select coalesce(sum(stake_scans),0) into v_pot
        from public.bet_participants where bet_id = v_bet.id and status = 'held';
      for r in select user_id, stake_scans from public.bet_participants
        where bet_id = v_bet.id and status = 'held' order by user_id
      loop
        update public.scan_wallets set held = held - r.stake_scans
         where user_id = r.user_id and held >= r.stake_scans;
        insert into public.scan_ledger (user_id, delta, reason, ref_id)
        values (r.user_id, case when r.user_id = v_first then v_pot else 0 end,
                case when r.user_id = v_first then 'bet_prize_reward' else 'bet_lost' end,
                v_bet.id);
      end loop;
      update public.bet_participants
         set status = case when user_id = v_first then 'won' else 'lost' end
       where bet_id = v_bet.id and status = 'held';
      update public.bets set status = 'settled', winner_id = v_first, settled_at = now()
       where id = v_bet.id;
      insert into public.rewards
        (user_id, titulo, descricao, bonus_scans, bonus_aplicado, source, source_ref)
      values
        (v_first, 'Prémio da corrida 🏆',
         'Ganhaste o pote de ' || v_pot || ' scans em "' || v_title ||
         '". Reivindica para receber os scans.',
         v_pot, false, 'run_prize', v_bet.id::text)
      on conflict (user_id, source, source_ref) where source_ref is not null do nothing;
    end loop;
    update public.runs set status = 'finished' where id = p_run_id;
  end if;
  return true;
end;
$$;
revoke execute on function public.finish_run(uuid, numeric, int) from public, anon;
grant execute on function public.finish_run(uuid, numeric, int) to authenticated;

-- Resgate de fragmentos na Loja: scans permanentes + registo.
create or replace function public.redeem_fragments(p_amount int)
returns table(scans_added int, fragments_left numeric)
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_left numeric;
  v_before int;
begin
  if v_user is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  update public.scan_wallets set fragments = fragments - p_amount
   where user_id = v_user and fragments >= p_amount
   returning fragments into v_left;
  if v_left is null then raise exception 'insufficient_fragments' using errcode = '23514'; end if;

  insert into public.subscriptions (user_id, status, scans_credits)
  values (v_user, 'free', 0)
  on conflict (user_id) do nothing;
  select coalesce(scans_credits, 0) into v_before
    from public.subscriptions where user_id = v_user for update;
  update public.subscriptions
     set scans_credits = v_before + p_amount
   where user_id = v_user;

  insert into public.scan_credit_ledger
    (user_id, delta, balance_before, balance_after, reason, period_date)
  values
    (v_user, p_amount, v_before, v_before + p_amount, 'fragments_redeemed',
     (now() at time zone 'Europe/Lisbon')::date);
  insert into public.scan_ledger (user_id, delta, reason)
  values (v_user, p_amount, 'fragments_redeemed');

  perform public.record_reward(
    v_user, 'fragments_redeem', gen_random_uuid()::text,
    'Fragmentos resgatados',
    'Resgataste ' || p_amount || ' fragmentos na Loja por ' || p_amount ||
    ' scans. Já estão no teu saldo.',
    p_amount, true);

  return query select p_amount, v_left;
end;
$$;
revoke execute on function public.redeem_fragments(int) from public, anon;
grant execute on function public.redeem_fragments(int) to authenticated;

-- Backfills seguros (idempotentes).
update public.rewards
   set source = 'campaign', source_ref = 'campaign_bonus'
 where source is null
   and titulo = 'Bónus de Registo a Tempo: Campanha Especial';

update public.rewards
   set source = 'manual', source_ref = id::text
 where source is null;

insert into public.rewards
  (user_id, titulo, descricao, bonus_scans, bonus_aplicado, source, source_ref)
select user_id, 'Scans de boas-vindas',
       'Recebeste os 3 scans obrigatórios da tua conta. Já estão no teu saldo.',
       delta, true, 'welcome', 'welcome_3'
  from public.scan_credit_ledger
 where reason = 'welcome_3' and delta > 0
on conflict (user_id, source, source_ref) where source_ref is not null do nothing;

-- Compras de plano já existentes (ativas/trial): registo do plano.
insert into public.rewards
  (user_id, titulo, descricao, bonus_scans, bonus_aplicado, source, source_ref)
select
  s.user_id,
  case s.plan
    when 'weekly' then 'Plano Semanal ativado'
    when 'monthly' then 'Plano Mensal ativado'
    when 'yearly' then 'Plano Anual ativado'
    when 'credits' then 'Pacote de 50 scans'
    else 'Plano ativado'
  end,
  'Compra do plano registada. Os scans do plano já estão no teu saldo.',
  case s.plan
    when 'weekly' then 30
    when 'monthly' then 150
    when 'yearly' then 1200
    when 'credits' then 50
    else 0
  end,
  true,
  case when s.stripe_subscription_id is not null then 'stripe_plan' else 'plan_backfill' end,
  coalesce(s.stripe_subscription_id,
           s.plan || ':' || coalesce(s.current_period_end::text, 'sem-periodo'))
  from public.subscriptions s
 where s.plan in ('weekly', 'monthly', 'yearly', 'credits')
   and s.status in ('active', 'trialing')
on conflict (user_id, source, source_ref) where source_ref is not null do nothing;
