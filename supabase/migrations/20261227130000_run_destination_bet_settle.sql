-- Corrida com destino + liquidação justa da aposta (Zerox 2026-12-27):
-- nome/destino/distância fica no ar; aceitar debita scans para o pote
-- (held, place_bet/accept_bet existentes); primeiro a completar a
-- distância (GPS verificado pelo servidor) ganha o pote total;
-- cancelar aposta aberta reembolsa (cancel_bet existente).
alter table public.runs add column if not exists destination text
  check (destination is null or char_length(destination) between 1 and 160);
alter table public.run_participants add column if not exists finished_at timestamptz;

-- Liquida apostas aceites de uma corrida para o primeiro participante
-- verificado a completar a distância alvo. Sem vencedor verificado,
-- não mexe em nada (pote fica guardado na BD).
create or replace function public.settle_run_bets(p_run_id uuid)
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_target numeric;
  v_winner uuid;
  v_bet record;
  v_count int := 0;
begin
  select distance_km into v_target from public.runs where id = p_run_id;
  if v_target is null then return 0; end if;
  select user_id into v_winner
    from public.run_participants
   where run_id = p_run_id and status = 'finished'
     and gps_verified and distance_km >= v_target
   order by finished_at asc nulls last, duration_sec asc nulls last
   limit 1;
  if v_winner is null then return 0; end if;
  for v_bet in
    select id from public.bets
     where run_id = p_run_id and status = 'accepted'
       and exists (select 1 from public.bet_participants
                    where bet_id = bets.id and user_id = v_winner and status = 'held')
  loop
    perform public.settle_bet(v_bet.id, v_winner);
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;
revoke execute on function public.settle_run_bets(uuid) from public, anon;
grant execute on function public.settle_run_bets(uuid) to authenticated;
