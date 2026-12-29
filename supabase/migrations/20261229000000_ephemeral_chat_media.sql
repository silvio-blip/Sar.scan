-- Mídia efémera do chat (fotos, álbuns, figurinhas e GIFs animados)
-- Passa pelo Supabase apenas durante a entrega e é limpa automaticamente
-- assim que o(s) destinatário(s) descarregam e guardam no dispositivo.

create table if not exists public.transient_chat_media (
  id                 text primary key check (id ~ '^[a-zA-Z0-9_-]{4,64}$'),
  conversation_id    uuid not null references public.conversations(id) on delete cascade,
  sender_id          uuid not null references public.profiles(id) on delete cascade,
  storage_bucket     text not null default 'scan-photos',
  storage_path       text not null,
  pending_recipients uuid[] not null default '{}',
  view_once          boolean not null default false,
  created_at         timestamptz not null default now(),
  expires_at         timestamptz not null default (now() + interval '7 days')
);

create index if not exists transient_chat_media_conv_idx
  on public.transient_chat_media (conversation_id, created_at desc);
create index if not exists transient_chat_media_expires_idx
  on public.transient_chat_media (expires_at);

alter table public.transient_chat_media enable row level security;

drop policy if exists "transient_chat_media_select" on public.transient_chat_media;
create policy "transient_chat_media_select" on public.transient_chat_media
  for select to authenticated
  using (
    sender_id = auth.uid()
    or public.is_conversation_member(conversation_id, auth.uid())
  );

drop policy if exists "transient_chat_media_insert" on public.transient_chat_media;
create policy "transient_chat_media_insert" on public.transient_chat_media
  for insert to authenticated
  with check (
    sender_id = auth.uid()
    and public.is_conversation_member(conversation_id, auth.uid())
  );

drop policy if exists "transient_chat_media_delete" on public.transient_chat_media;
create policy "transient_chat_media_delete" on public.transient_chat_media
  for delete to authenticated
  using (sender_id = auth.uid());

grant select, insert, delete on public.transient_chat_media to authenticated;

-- Confirma entrega ao destinatário; quando já ninguém falta receber,
-- apaga a linha e remove o objeto do Storage imediatamente.
create or replace function public.ack_transient_chat_media(p_id text)
returns text
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  v_me uuid := auth.uid();
  v_row public.transient_chat_media%rowtype;
  v_remaining uuid[];
begin
  if v_me is null then
    return null;
  end if;

  select * into v_row
  from public.transient_chat_media
  where id = p_id;

  if not found then
    return null;
  end if;

  if v_row.sender_id <> v_me
     and not public.is_conversation_member(v_row.conversation_id, v_me) then
    return null;
  end if;

  if v_row.sender_id = v_me then
    return null;
  end if;

  v_remaining := array_remove(coalesce(v_row.pending_recipients, '{}'), v_me);

  if coalesce(array_length(v_remaining, 1), 0) = 0 then
    delete from public.transient_chat_media where id = p_id;
    delete from storage.objects
    where bucket_id = v_row.storage_bucket
      and name = v_row.storage_path;
    return v_row.storage_path;
  else
    update public.transient_chat_media
    set pending_recipients = v_remaining
    where id = p_id;
    return null;
  end if;
end;
$$;

grant execute on function public.ack_transient_chat_media(text) to authenticated;

create or replace function public.cleanup_ephemeral_chat_media()
returns int
language plpgsql
security definer
set search_path = public, storage
as $$
declare
  v_deleted int := 0;
begin
  with expired as (
    delete from public.transient_chat_media
    where expires_at <= now()
    returning storage_bucket, storage_path
  )
  delete from storage.objects o
  using expired e
  where o.bucket_id = e.storage_bucket
    and o.name = e.storage_path;

  get diagnostics v_deleted = row_count;
  return v_deleted;
end;
$$;
