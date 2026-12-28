-- Packs vitalícios nos 2 gateways (ordem Zerox 2026-12-28).
-- Sem assinaturas/recorrência: pack de nível dá benefícios para sempre,
-- só se compra nível MAIOR que o atual (máximo desativa os abaixo);
-- pack avulso de 50 scans compra-se infinitas vezes, mesmo no máximo.
-- subscriptions fica como resumo compatível; a verdade é
-- pack_purchases + pack_entitlements + scan_credit_ledger + rewards.

alter table public.subscriptions
  add column if not exists pack_id text,
  add column if not exists pack_tier int not null default 0,
  add column if not exists pack_lifetime boolean not null default false,
  add column if not exists stripe_customer_id text,
  add column if not exists stripe_subscription_id text,
  add column if not exists play_product_id text,
  add column if not exists play_order_id text,
  add column if not exists play_purchase_token_hash text;

create table if not exists public.pack_catalog (
  id text primary key,
  tier int not null,
  label text not null,
  scans int not null,
  web_amount_cents int not null,
  currency text not null default 'eur',
  play_product_id text not null,
  lifetime boolean not null default true,
  repeatable boolean not null default false,
  active boolean not null default true
);

insert into public.pack_catalog
  (id, tier, label, scans, web_amount_cents, play_product_id, lifetime, repeatable)
values
  ('weekly', 1, 'Pack Básico', 30, 499, 'semanal', true, false),
  ('monthly', 2, 'Pack Premium', 150, 1999, 'mensal', true, false),
  ('yearly', 3, 'Pack Máximo', 1200, 9999, 'anual', true, false),
  ('credits', 0, 'Pack Avulso 50 Scans', 50, 999, 'creditos', false, true)
on conflict (id) do update set
  tier = excluded.tier, label = excluded.label, scans = excluded.scans,
  web_amount_cents = excluded.web_amount_cents,
  play_product_id = excluded.play_product_id,
  lifetime = excluded.lifetime, repeatable = excluded.repeatable,
  active = true;

create table if not exists public.pack_purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  gateway text not null check (gateway in ('stripe', 'google_play', 'migration')),
  pack_id text not null references public.pack_catalog(id),
  tier int not null default 0,
  scans int not null default 0,
  amount_cents int,
  currency text,
  external_ref text not null,
  external_order_id text,
  status text not null default 'pending'
    check (status in ('pending', 'paid', 'refunded', 'revoked', 'conflict')),
  entitlement_active boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  updated_at timestamptz not null default now(),
  unique (gateway, external_ref)
);
create index if not exists pack_purchases_user_created
  on public.pack_purchases (user_id, created_at desc);

create table if not exists public.pack_entitlements (
  user_id uuid primary key references auth.users(id) on delete cascade,
  pack_id text references public.pack_catalog(id),
  tier int not null default 0,
  lifetime boolean not null default true,
  source_purchase_id uuid references public.pack_purchases(id),
  updated_at timestamptz not null default now()
);

alter table public.pack_catalog enable row level security;
alter table public.pack_purchases enable row level security;
alter table public.pack_entitlements enable row level security;

drop policy if exists pack_catalog_read on public.pack_catalog;
create policy pack_catalog_read on public.pack_catalog
  for select using (true);
drop policy if exists pack_purchases_select_own on public.pack_purchases;
create policy pack_purchases_select_own on public.pack_purchases
  for select using (auth.uid() = user_id);
drop policy if exists pack_entitlements_select_own on public.pack_entitlements;
create policy pack_entitlements_select_own on public.pack_entitlements
  for select using (auth.uid() = user_id);

-- Intenção de compra Stripe (PaymentIntent) registada antes do pagamento:
-- o webhook confirma exatamente utilizador/pack/valor desta linha.
create or replace function public.create_pack_purchase_pending(
  p_user_id uuid, p_gateway text, p_pack_id text, p_external_ref text,
  p_amount_cents int, p_currency text
) returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_pack public.pack_catalog;
  v_id uuid;
  v_tier int;
begin
  select * into v_pack from public.pack_catalog where id = p_pack_id and active;
  if v_pack.id is null then raise exception 'invalid_pack' using errcode = '22023'; end if;

  insert into public.subscriptions (user_id, status, scans_credits)
  values (p_user_id, 'free', 0) on conflict (user_id) do nothing;
  select greatest(coalesce(pack_tier, 0),
           case plan when 'weekly' then 1 when 'monthly' then 2
                     when 'yearly' then 3 else 0 end)
    into v_tier from public.subscriptions where user_id = p_user_id for update;

  if v_pack.id <> 'credits' and v_pack.tier <= v_tier then
    raise exception 'pack_not_higher' using errcode = 'P0001';
  end if;

  insert into public.pack_purchases
    (user_id, gateway, pack_id, tier, scans, amount_cents, currency, external_ref, status)
  values
    (p_user_id, p_gateway, v_pack.id, v_pack.tier, v_pack.scans,
     p_amount_cents, lower(coalesce(p_currency, 'eur')), p_external_ref, 'pending')
  on conflict (gateway, external_ref) do update
    set updated_at = now()
    where public.pack_purchases.user_id = excluded.user_id
      and public.pack_purchases.pack_id = excluded.pack_id
  returning id into v_id;
  if v_id is null then raise exception 'purchase_belongs_other' using errcode = '42501'; end if;
  return v_id;
end $$;

-- Concessão atómica e idempotente: compra + scans + nível máximo +
-- ledger + recompensa, tudo ou nada. Repetir (webhook/verify/restore)
-- devolve duplicate=true sem creditar outra vez.
create or replace function public.grant_pack_purchase(
  p_user_id uuid, p_gateway text, p_pack_id text, p_external_ref text,
  p_amount_cents int default null, p_currency text default null,
  p_external_order_id text default null, p_metadata jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_pack public.pack_catalog;
  v_purchase public.pack_purchases;
  v_balance int;
  v_tier int;
  v_new_balance int;
begin
  select * into v_pack from public.pack_catalog where id = p_pack_id and active;
  if v_pack.id is null then raise exception 'invalid_pack' using errcode = '22023'; end if;
  if p_external_ref is null or length(p_external_ref) < 4 then
    raise exception 'invalid_external_ref' using errcode = '22023';
  end if;

  insert into public.subscriptions (user_id, status, scans_credits)
  values (p_user_id, 'free', 0) on conflict (user_id) do nothing;
  select coalesce(scans_credits, 0),
         greatest(coalesce(pack_tier, 0),
           case plan when 'weekly' then 1 when 'monthly' then 2
                     when 'yearly' then 3 else 0 end)
    into v_balance, v_tier
    from public.subscriptions where user_id = p_user_id for update;

  select * into v_purchase from public.pack_purchases
   where gateway = p_gateway and external_ref = p_external_ref for update;
  if v_purchase.id is not null then
    if v_purchase.user_id <> p_user_id or v_purchase.pack_id <> v_pack.id then
      raise exception 'purchase_belongs_other' using errcode = '42501';
    end if;
    if v_purchase.status = 'paid' then
      return jsonb_build_object('granted', false, 'duplicate', true,
        'purchase_id', v_purchase.id, 'pack', v_pack.id,
        'tier', v_tier, 'balance', v_balance);
    end if;
    if v_purchase.status in ('refunded', 'revoked') then
      raise exception 'purchase_refunded' using errcode = 'P0001';
    end if;
  end if;

  -- Regra central: nível só maior. Avulso sempre.
  if v_pack.id <> 'credits' and v_pack.tier <= v_tier then
    if v_purchase.id is not null then
      update public.pack_purchases set status = 'conflict', updated_at = now()
       where id = v_purchase.id;
    end if;
    raise exception 'pack_not_higher' using errcode = 'P0001';
  end if;

  if v_purchase.id is null then
    insert into public.pack_purchases
      (user_id, gateway, pack_id, tier, scans, amount_cents, currency,
       external_ref, external_order_id, status, paid_at, metadata)
    values
      (p_user_id, p_gateway, v_pack.id, v_pack.tier, v_pack.scans,
       p_amount_cents, lower(coalesce(p_currency, 'eur')), p_external_ref,
       p_external_order_id, 'paid', now(), coalesce(p_metadata, '{}'::jsonb))
    returning * into v_purchase;
  else
    update public.pack_purchases
       set status = 'paid', paid_at = now(), updated_at = now(),
           amount_cents = coalesce(p_amount_cents, amount_cents),
           currency = coalesce(lower(p_currency), currency),
           external_order_id = coalesce(p_external_order_id, external_order_id),
           metadata = coalesce(p_metadata, '{}'::jsonb)
     where id = v_purchase.id returning * into v_purchase;
  end if;

  v_new_balance := v_balance + v_pack.scans;
  insert into public.scan_credit_ledger
    (user_id, delta, balance_before, balance_after, reason, period_date)
  values
    (p_user_id, v_pack.scans, v_balance, v_new_balance, 'pack_purchase',
     (now() at time zone 'Europe/Lisbon')::date);

  if v_pack.id = 'credits' then
    update public.subscriptions
       set scans_credits = v_new_balance, updated_at = now()
     where user_id = p_user_id;
  else
    -- Comprar maior desativa os packs de nível anteriores.
    update public.pack_purchases set entitlement_active = false, updated_at = now()
     where user_id = p_user_id and tier > 0 and id <> v_purchase.id;
    update public.pack_purchases set entitlement_active = true, updated_at = now()
     where id = v_purchase.id;
    insert into public.pack_entitlements
      (user_id, pack_id, tier, lifetime, source_purchase_id, updated_at)
    values (p_user_id, v_pack.id, v_pack.tier, true, v_purchase.id, now())
    on conflict (user_id) do update set
      pack_id = excluded.pack_id, tier = excluded.tier, lifetime = true,
      source_purchase_id = excluded.source_purchase_id, updated_at = now();
    update public.subscriptions
       set scans_credits = v_new_balance, plan = v_pack.id,
           pack_id = v_pack.id, pack_tier = v_pack.tier,
           pack_lifetime = true, status = 'active',
           ai_agent_enabled = true, trial_end = null,
           current_period_end = null, updated_at = now()
     where user_id = p_user_id;
    v_tier := v_pack.tier;
  end if;

  perform public.record_reward(
    p_user_id,
    case p_gateway when 'stripe' then 'stripe_pack'
                   when 'google_play' then 'google_play_pack'
                   else 'migration_pack' end,
    v_purchase.id::text,
    v_pack.label || ' ativado',
    'Compra registada. Os ' || v_pack.scans ||
      ' scans do pack já estão no teu saldo.' ||
      case when v_pack.id = 'credits' then ''
           else ' Os benefícios deste pack são vitalícios.' end,
    v_pack.scans, true);

  return jsonb_build_object('granted', true, 'duplicate', false,
    'purchase_id', v_purchase.id, 'pack', v_pack.id,
    'tier', v_tier, 'balance', v_new_balance);
end $$;

-- Reembolso/anulação: retira scans ainda não gastos (sem saldo negativo)
-- e, se era o nível ativo, desce para o maior pack pago restante.
create or replace function public.revoke_pack_purchase(
  p_gateway text, p_external_ref text
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_purchase public.pack_purchases;
  v_balance int;
  v_remove int;
  v_next public.pack_purchases;
begin
  select * into v_purchase from public.pack_purchases
   where gateway = p_gateway and external_ref = p_external_ref for update;
  if v_purchase.id is null or v_purchase.status <> 'paid' then
    return jsonb_build_object('revoked', false);
  end if;
  select coalesce(scans_credits, 0) into v_balance
    from public.subscriptions where user_id = v_purchase.user_id for update;
  v_remove := least(v_balance, v_purchase.scans);
  update public.pack_purchases
     set status = 'refunded', entitlement_active = false, updated_at = now()
   where id = v_purchase.id;
  insert into public.scan_credit_ledger
    (user_id, delta, balance_before, balance_after, reason, period_date)
  values (v_purchase.user_id, -v_remove, v_balance, v_balance - v_remove,
          'pack_refund', (now() at time zone 'Europe/Lisbon')::date);

  if v_purchase.tier > 0 then
    select * into v_next from public.pack_purchases
     where user_id = v_purchase.user_id and status = 'paid' and tier > 0
     order by tier desc, created_at desc limit 1;
    if v_next.id is not null then
      update public.pack_purchases set entitlement_active = true where id = v_next.id;
      insert into public.pack_entitlements
        (user_id, pack_id, tier, lifetime, source_purchase_id, updated_at)
      values (v_purchase.user_id, v_next.pack_id, v_next.tier, true, v_next.id, now())
      on conflict (user_id) do update set pack_id = excluded.pack_id,
        tier = excluded.tier, source_purchase_id = excluded.source_purchase_id,
        updated_at = now();
      update public.subscriptions
         set scans_credits = v_balance - v_remove, plan = v_next.pack_id,
             pack_id = v_next.pack_id, pack_tier = v_next.tier,
             pack_lifetime = true, status = 'active', ai_agent_enabled = true,
             current_period_end = null, trial_end = null, updated_at = now()
       where user_id = v_purchase.user_id;
    else
      delete from public.pack_entitlements where user_id = v_purchase.user_id;
      update public.subscriptions
         set scans_credits = v_balance - v_remove, plan = null,
             pack_id = null, pack_tier = 0, pack_lifetime = false,
             status = 'free', ai_agent_enabled = false,
             current_period_end = null, trial_end = null, updated_at = now()
       where user_id = v_purchase.user_id;
    end if;
  else
    update public.subscriptions set scans_credits = v_balance - v_remove,
      updated_at = now() where user_id = v_purchase.user_id;
  end if;
  return jsonb_build_object('revoked', true, 'removed_scans', v_remove);
end $$;

revoke execute on function public.create_pack_purchase_pending(uuid, text, text, text, int, text)
  from public, anon, authenticated;
revoke execute on function public.grant_pack_purchase(uuid, text, text, text, int, text, text, jsonb)
  from public, anon, authenticated;
revoke execute on function public.revoke_pack_purchase(text, text)
  from public, anon, authenticated;
grant execute on function public.create_pack_purchase_pending(uuid, text, text, text, int, text)
  to service_role;
grant execute on function public.grant_pack_purchase(uuid, text, text, text, int, text, text, jsonb)
  to service_role;
grant execute on function public.revoke_pack_purchase(text, text)
  to service_role;

-- Migração dos utilizadores atuais: quem tinha plano registado fica com
-- esse nível VITALÍCIO, sem perder scans nem benefícios e sem creditar
-- scans outra vez (scans=0 na linha de migração).
do $$
declare
  r record;
  v_tier int;
  v_purchase_id uuid;
begin
  for r in
    select * from public.subscriptions
     where plan in ('weekly', 'monthly', 'yearly')
  loop
    v_tier := case r.plan when 'weekly' then 1 when 'monthly' then 2 else 3 end;
    insert into public.pack_purchases
      (user_id, gateway, pack_id, tier, scans, external_ref, status,
       entitlement_active, paid_at, metadata)
    values
      (r.user_id, 'migration', r.plan, v_tier, 0,
       'legacy:' || r.user_id::text || ':' || r.plan, 'paid', true, now(),
       jsonb_build_object('migrated_from', 'subscription',
                          'previous_status', r.status,
                          'previous_period_end', r.current_period_end))
    on conflict (gateway, external_ref) do update
      set entitlement_active = true, updated_at = now()
    returning id into v_purchase_id;

    insert into public.pack_entitlements
      (user_id, pack_id, tier, lifetime, source_purchase_id, updated_at)
    values (r.user_id, r.plan, v_tier, true, v_purchase_id, now())
    on conflict (user_id) do update set
      pack_id = excluded.pack_id, tier = excluded.tier, lifetime = true,
      source_purchase_id = excluded.source_purchase_id, updated_at = now()
      where public.pack_entitlements.tier <= excluded.tier;

    update public.subscriptions
       set pack_id = r.plan, pack_tier = greatest(coalesce(pack_tier, 0), v_tier),
           pack_lifetime = true, status = 'active', ai_agent_enabled = true,
           trial_end = null, current_period_end = null, updated_at = now()
     where user_id = r.user_id;
  end loop;
end $$;

-- Fechar auto-concessão: pack/scans só mudam por servidor/RPC/admin.
-- Cliente lê o próprio resumo; admin mantém gestão; service_role ignora RLS.
drop policy if exists "subs_insert_own" on public.subscriptions;
drop policy if exists "subs_update_own" on public.subscriptions;
revoke insert, update, delete, truncate on public.subscriptions from anon, authenticated;
grant select on public.subscriptions to authenticated;
grant insert, update, delete on public.subscriptions to authenticated;
-- A policy subs_admin_all continua a limitar escrita a admin; sem policy
-- de escrita própria, utilizador comum não escreve mesmo com grant.

-- app_settings: remover policy pública ALL se existir; leitura de campanha
-- e escrita admin ficam explícitas.
do $$
declare r record;
begin
  for r in
    select policyname from pg_policies
     where schemaname = 'public' and tablename = 'app_settings'
       and cmd = 'ALL' and 'public' = any(roles)
  loop
    execute format('drop policy %I on public.app_settings', r.policyname);
  end loop;
end $$;
drop policy if exists "app_settings_campaign_select" on public.app_settings;
create policy "app_settings_campaign_select" on public.app_settings
  for select using (key like 'campaign_%' or public.has_role(auth.uid(), 'admin'::public.app_role));
drop policy if exists "app_settings_admin_all" on public.app_settings;
create policy "app_settings_admin_all" on public.app_settings
  for all using (public.has_role(auth.uid(), 'admin'::public.app_role))
  with check (public.has_role(auth.uid(), 'admin'::public.app_role));
revoke all on public.app_settings from anon;
grant select, insert, update, delete on public.app_settings to authenticated;

-- Recompensas: dono só marca lida; valores só servidor/admin.
drop policy if exists "rewards_update_own" on public.rewards;
create policy "rewards_update_own" on public.rewards
  for update using (auth.uid() = user_id) with check (auth.uid() = user_id);
revoke insert, update, delete, truncate on public.rewards from anon, authenticated;
grant select on public.rewards to authenticated;
grant update (lida) on public.rewards to authenticated;
grant insert, delete on public.rewards to authenticated;
revoke execute on function public.record_reward(uuid, text, text, text, text, int, boolean)
  from public, anon, authenticated;
grant execute on function public.record_reward(uuid, text, text, text, text, int, boolean)
  to service_role;

-- claim_reward: anon nunca reclama; dono autenticado continua a poder.
create or replace function public.claim_reward(_reward_id uuid)
returns table(scans_added int)
language plpgsql security definer set search_path = public as $$
declare
  r public.rewards;
  v_before int;
begin
  if auth.uid() is null then raise exception 'Não autorizado'; end if;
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
    values (r.user_id, 'free', 0) on conflict (user_id) do nothing;
    select coalesce(scans_credits, 0) into v_before
      from public.subscriptions where user_id = r.user_id for update;
    update public.subscriptions
       set scans_credits = v_before + r.bonus_scans
     where user_id = r.user_id;
    insert into public.scan_credit_ledger
      (user_id, delta, balance_before, balance_after, reason, period_date)
    values (r.user_id, r.bonus_scans, v_before, v_before + r.bonus_scans,
            'reward_claim', (now() at time zone 'Europe/Lisbon')::date);
  end if;
  return query select greatest(0, coalesce(r.bonus_scans, 0));
end $$;
revoke execute on function public.claim_reward(uuid) from public, anon;
grant execute on function public.claim_reward(uuid) to authenticated, service_role;
