-- Admin isento da regra de velocidade anormal nos fragmentos.
create or replace function public.earn_run_fragments(
  p_user_id uuid, p_distance_km numeric, p_duration_sec int
)
returns numeric language plpgsql security definer set search_path = public as $$
declare v_speed numeric; v_earn numeric := 0;
begin
  if p_distance_km is null or p_distance_km <= 0 or p_duration_sec is null or p_duration_sec <= 0 then
    return 0;
  end if;
  v_speed := p_distance_km / (p_duration_sec / 3600.0);
  if v_speed > 22 and not public.has_role(p_user_id, 'admin'::public.app_role) then
    return 0; -- velocidade anormal não conta (admin isento)
  end if;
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
