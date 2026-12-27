-- Fragmentos por km (Zerox): ganhar a correr, resgatar na Loja sem
-- pagamento (1 fragmento = 1 scan). TAXA PROPOSTA 0,1/km — aguarda
-- aprovação do Zerox; ajustar aqui muda a taxa. Velocidade anormal
-- (>22 km/h média) NÃO conta fragmentos.
alter table public.scan_wallets
  add column if not exists fragments numeric(12,2) not null default 0
  check (fragments >= 0);

create or replace function public.earn_run_fragments(
  p_user_id uuid, p_distance_km numeric, p_duration_sec int
)
returns numeric language plpgsql security definer set search_path = public as $$
declare v_speed numeric; v_earn numeric := 0;
begin
  if p_distance_km is null or p_distance_km <= 0 or p_duration_sec is null or p_duration_sec <= 0 then
    return 0;
  end if;
  v_speed := p_distance_km / (p_duration_sec / 3600.0); -- km/h média
  if v_speed > 22 then return 0; end if; -- velocidade anormal: não conta
  v_earn := round(p_distance_km * 0.1, 2); -- TAXA PROPOSTA, aguarda aprovação
  if v_earn <= 0 then return 0; end if;
  insert into public.scan_wallets (user_id) values (p_user_id)
  on conflict (user_id) do nothing;
  update public.scan_wallets set fragments = fragments + v_earn
   where user_id = p_user_id;
  return v_earn;
end;
$$;
revoke execute on function public.earn_run_fragments(uuid, numeric, int)
  from public, anon, authenticated;

-- finish_run passa a creditar fragmentos (velocidade anormal = 0).
create or replace function public.finish_run(
  p_run_id uuid, p_distance_km numeric, p_duration_sec int
)
returns boolean language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_target numeric; v_title text; v_status text;
  v_bet record; r record; v_pot int; v_first uuid;
begin
  if v_user is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p_distance_km is null or p_distance_km < 0 or p_duration_sec is null or p_duration_sec <= 0 then
    raise exception 'invalid_finish' using errcode = '22023';
  end if;
  select distance_km, title, status into v_target, v_title, v_status
    from public.runs where id = p_run_id for update;
  if v_title is null then raise exception 'run_not_found' using errcode = 'P0002'; end if;
  if v_status = 'cancelled' then raise exception 'run_closed' using errcode = '23514'; end if;
  update public.run_participants
     set status = 'finished', distance_km = p_distance_km,
         duration_sec = p_duration_sec,
         avg_pace_sec_km = case when p_distance_km > 0
           then round(p_duration_sec / p_distance_km)::int end,
         finished_at = now()
   where run_id = p_run_id and user_id = v_user and status in ('joined','finished');
  if not found then raise exception 'not_participant' using errcode = '42501'; end if;
  perform public.earn_run_fragments(v_user, p_distance_km, p_duration_sec);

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
      insert into public.rewards (user_id, titulo, descricao, bonus_scans)
      values (v_first, 'Prémio da corrida 🏆',
              'Ganhaste o pote de ' || v_pot || ' scans em "' || v_title ||
              '". Reivindica para receber os scans.', v_pot);
    end loop;
    update public.runs set status = 'finished' where id = p_run_id;
  end if;
  return true;
end;
$$;
revoke execute on function public.finish_run(uuid, numeric, int) from public, anon;
grant execute on function public.finish_run(uuid, numeric, int) to authenticated;

-- Resgatar fragmentos na Loja sem pagamento: 1 fragmento = 1 scan bónus.
create or replace function public.redeem_fragments(p_amount int)
returns table(scans_added int, fragments_left numeric)
language plpgsql security definer set search_path = public as $$
declare v_user uuid := auth.uid(); v_left numeric;
begin
  if v_user is null then raise exception 'not_authenticated' using errcode = '42501'; end if;
  if p_amount is null or p_amount <= 0 then
    raise exception 'invalid_amount' using errcode = '22023';
  end if;
  update public.scan_wallets set fragments = fragments - p_amount
   where user_id = v_user and fragments >= p_amount
   returning fragments into v_left;
  if v_left is null then raise exception 'insufficient_fragments' using errcode = '23514'; end if;
  insert into public.scan_usage (user_id, data, count, bonus)
  values (v_user, current_date, 0, p_amount)
  on conflict (user_id, data) do update
    set bonus = public.scan_usage.bonus + excluded.bonus;
  insert into public.scan_ledger (user_id, delta, reason)
  values (v_user, p_amount, 'fragments_redeemed');
  return query select p_amount, v_left;
end;
$$;
revoke execute on function public.redeem_fragments(int) from public, anon;
grant execute on function public.redeem_fragments(int) to authenticated;
