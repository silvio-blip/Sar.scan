-- Store claimed reward scans permanently on public.subscriptions.scans_credits
-- instead of ephemeral daily scan_usage.bonus so redeemed scans never vanish next day.
create or replace function public.claim_reward(_reward_id uuid)
returns table(scans_added int)
language plpgsql
security definer
set search_path = public
as $$
declare
  r public.rewards;
  add_amount int;
begin
  select * into r from public.rewards where id = _reward_id for update;
  if r.id is null then raise exception 'Recompensa não encontrada'; end if;
  if r.user_id <> auth.uid() then raise exception 'Não autorizado'; end if;
  if r.bonus_aplicado then
    return query select 0;
    return;
  end if;

  update public.rewards set lida = true, bonus_aplicado = true where id = _reward_id;

  add_amount := greatest(0, coalesce(r.bonus_scans, 0));
  if add_amount > 0 then
    insert into public.subscriptions (user_id, status, scans_credits)
    values (r.user_id, 'free', add_amount)
    on conflict (user_id) do update
      set scans_credits = coalesce(public.subscriptions.scans_credits, 0) + add_amount;
  end if;

  return query select add_amount;
end;
$$;

grant execute on function public.claim_reward(uuid) to authenticated;
