-- Fragmentos: taxa APROVADA pelo Zerox (2026-12-27) 0,1/km
-- (10 km = 1 fragmento = 1 scan) com LIMITE de 1 scan grátis/dia:
-- no máximo 1,00 fragmento ganho por dia (Europe/Lisbon).
alter table public.scan_wallets
  add column if not exists fragments_day date,
  add column if not exists fragments_today numeric(12,2) not null default 0
  check (fragments_today >= 0);

create or replace function public.earn_run_fragments(
  p_user_id uuid, p_distance_km numeric, p_duration_sec int
)
returns numeric language plpgsql security definer set search_path = public as $$
declare
  v_speed numeric; v_earn numeric := 0;
  v_today date := (now() at time zone 'Europe/Lisbon')::date;
  v_already numeric := 0;
begin
  if p_distance_km is null or p_distance_km <= 0 or p_duration_sec is null or p_duration_sec <= 0 then
    return 0;
  end if;
  v_speed := p_distance_km / (p_duration_sec / 3600.0);
  if v_speed > 22 and not public.has_role(p_user_id, 'admin'::public.app_role) then
    return 0; -- velocidade anormal não conta (admin isento)
  end if;
  insert into public.scan_wallets (user_id) values (p_user_id)
  on conflict (user_id) do nothing;
  select case when fragments_day = v_today then fragments_today else 0 end
    into v_already
    from public.scan_wallets where user_id = p_user_id for update;
  -- Taxa aprovada 0,1/km, cortada pelo limite diário de 1,00.
  v_earn := least(round(p_distance_km * 0.1, 2), greatest(1.00 - coalesce(v_already, 0), 0));
  if v_earn <= 0 then return 0; end if;
  update public.scan_wallets
     set fragments = fragments + v_earn,
         fragments_day = v_today,
         fragments_today = coalesce(v_already, 0) + v_earn
   where user_id = p_user_id;
  return v_earn;
end;
$$;
revoke execute on function public.earn_run_fragments(uuid, numeric, int)
  from public, anon, authenticated;
