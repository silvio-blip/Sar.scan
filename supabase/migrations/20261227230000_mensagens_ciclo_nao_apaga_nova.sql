-- Ciclo 500: ao passar o limite apaga as antigas do remetente, mas
-- NUNCA a mensagem acabada de inserir (o destinatário offline/sync
-- perdia exatamente essa). Idempotente.
create or replace function public.community_messages_cycle()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.community_messages
      where sender_id = new.sender_id) > 500 then
    delete from public.community_messages
    where sender_id = new.sender_id and id <> new.id;
  end if;
  return new;
end;
$$;
