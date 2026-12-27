-- Corridas (Zerox 2026-12-27): criador cancela (reembolso total das
-- apostas), arquivar/remover por utilizador (swipe), final com
-- distâncias e prémio do pote como Recompensa reivindicável no perfil.
alter table public.run_participants add column if not exists archived_at timestamptz;
alter table public.run_participants add column if not exists removed_at timestamptz;

-- Reembolsa todas as apostas abertas/aceites de uma corrida.
create or replace function public.refund_run_bets(p_run_id uuid)
returns int language plpgsql security definer set search_path = public as $$
declare v_bet record; r record; v_count int := 0;
begin
  for v_bet in select id from public.bets
    where run_id = p_run_id and status in ('open','accepted') for update
  loop
    for r in select user_id, stake_scans from public.bet_participants
      where bet_id = v_bet.id and status = 'held' order by user_id
    loop
      update public.scan_wallets
         set held = held - r.stake_scans, balance = balance + r.stake_scans
       where user_id = r.user_id and held >= r.stake_scans;
      insert into public.scan_ledger (user_id, delta, reason, ref_id)
      values (r.user_id, r.stake_scans, 'bet_refund', v_bet.id);
    end loop;
    update public.bet_participants set status = 'refunded'
     where bet_id = v_bet.id and status = 'held';
    update public.bets set status = 'cancelled', settled_at = now() where id = v_bet.id;
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke execute on function public.refund_run_bets(uuid) from public, anon, authenticated;

-- Criador cancela a corrida: apostas reembolsadas a todos.
create or replace function public.cancel_run(p_run_id uuid)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_creator uuid; v_status text;
begin
  select creator_id, status into v_creator, v_status
    from public.runs where id = p_run_id for update;
  if v_creator is null then raise exception 'run_not_found' using errcode = 'P0002'; end if;
  if auth.uid() is distinct from v_creator then
    raise exception 'only_creator_cancels_run' using errcode = '42501';
  end if;
  if v_status in ('finished','cancelled') then
    raise exception 'run_closed' using errcode = '23514';
  end if;
  perform public.refund_run_bets(p_run_id);
  update public.runs set status = 'cancelled' where id = p_run_id;
  return true;
end;
$$;
revoke execute on function public.cancel_run(uuid) from public, anon;
grant execute on function public.cancel_run(uuid) to authenticated;

-- Terminar a minha corrida: regista distância/duração; se fui o
-- primeiro a completar o alvo, liquida apostas aceites e o pote vira
-- Recompensa reivindicável em Perfil > Recompensas (claim_reward).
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

  -- Primeiro a completar o alvo (ou, sem alvo, primeiro a terminar).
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
