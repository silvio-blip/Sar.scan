-- Mensagens da Comunidade guardadas TEMPORARIAMENTE na base de dados
-- (pedido do Zerox, 2026-12-27; substitui o relay E2E como via principal).
--
-- Modelo:
--   * Cópia permanente = dispositivo (IndexedDB local), como antes.
--   * Cópia temporária na BD (community_messages) para entrega fiável,
--     push com texto exato e sincronização de conta/dispositivo novo.
--   * Limite de 500 mensagens por utilizador na BD: ao passar o limite,
--     apagam-se TODAS as mensagens desse utilizador na BD (ficam só as
--     locais) e o ciclo recomeça a guardar as próximas.
--   * RLS: só membros da conversa leem; só o remetente escreve/apaga as suas.
-- Idempotente: pode correr 2x.

create table if not exists public.community_messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  seq bigint not null,
  sender_id uuid not null,
  body text not null check (char_length(body) between 1 and 4000),
  created_at timestamptz not null default now(),
  unique (conversation_id, seq)
);

create index if not exists community_messages_sender_idx
  on public.community_messages (sender_id, created_at desc);
create index if not exists community_messages_conv_idx
  on public.community_messages (conversation_id, seq);

alter table public.community_messages enable row level security;

drop policy if exists "community_messages_select_members" on public.community_messages;
create policy "community_messages_select_members" on public.community_messages
  for select to authenticated using (
    public.community_is_conversation_member(conversation_id, auth.uid())
  );

drop policy if exists "community_messages_insert_own" on public.community_messages;
create policy "community_messages_insert_own" on public.community_messages
  for insert to authenticated with check (
    sender_id = auth.uid()
    and public.community_is_conversation_member(conversation_id, auth.uid())
  );

drop policy if exists "community_messages_delete_own" on public.community_messages;
create policy "community_messages_delete_own" on public.community_messages
  for delete to authenticated using (sender_id = auth.uid());

-- Ciclo temporário: limite 500 por utilizador. Ao passar, apaga TODAS
-- as dele na BD e o ciclo recomeça (as cópias locais ficam).
create or replace function public.community_messages_cycle()
returns trigger
language plpgsql security definer set search_path = public as $$
begin
  if (select count(*) from public.community_messages
      where sender_id = new.sender_id) > 500 then
    delete from public.community_messages where sender_id = new.sender_id;
  end if;
  return new;
end;
$$;

drop trigger if exists community_messages_cycle_trg on public.community_messages;
create trigger community_messages_cycle_trg
  after insert on public.community_messages
  for each row execute function public.community_messages_cycle();

-- Apagar para todos também limpa a cópia temporária na BD.
create or replace function public.delete_message_for_everyone(
  p_conversation_id uuid, p_seq bigint
)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_sender uuid;
begin
  select sender_id into v_sender
  from public.community_messages
  where conversation_id = p_conversation_id and seq = p_seq;
  if v_sender is null then
    select sender_id into v_sender
    from public.message_relay
    where conversation_id = p_conversation_id and seq = p_seq;
  end if;
  if v_sender is null then
    select sender_id into v_sender
    from public.message_tombstones
    where conversation_id = p_conversation_id and seq = p_seq;
  end if;
  if v_sender is null or v_sender <> auth.uid() then
    return false;
  end if;
  insert into public.message_tombstones (
    conversation_id, seq, sender_id, deleted_for_everyone, deleted_at
  ) values (p_conversation_id, p_seq, auth.uid(), true, now())
  on conflict (conversation_id, seq) do update
    set deleted_for_everyone = true, deleted_at = now();
  delete from public.community_messages
  where conversation_id = p_conversation_id and seq = p_seq;
  delete from public.message_relay
  where conversation_id = p_conversation_id and seq = p_seq;
  return true;
end;
$$;

-- Realtime para entrega instantânea aos membros da conversa.
alter table public.community_messages replica identity full;
do $$
begin
  begin
    alter publication supabase_realtime add table public.community_messages;
  exception
    when duplicate_object then null;
    when undefined_object then null;
  end;
end $$;
