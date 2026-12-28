-- ============================================================
-- Sar Scan — Fix community_fold + Grupos com convite/admin
--            + Alcunhas + Conversas arquivadas
-- Script idempotente: seguro para correr no SQL Editor do Supabase.
-- ============================================================

-- 1) Corrige erro: "permission denied for function community_fold"
--    (índices em profiles/community_profiles usam community_fold ao salvar Perfil público)
grant execute on function public.community_fold(text) to anon, authenticated, service_role;

-- 2) Campos de grupo em public.conversations
alter table public.conversations
  add column if not exists avatar_url text,
  add column if not exists group_status text not null default 'active',
  add column if not exists only_admins_edit boolean not null default true;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'conversations_group_status_check'
      and conrelid = 'public.conversations'::regclass
  ) then
    alter table public.conversations
      add constraint conversations_group_status_check
      check (group_status in ('pending', 'active', 'cancelled'));
  end if;
end $$;

-- 3) Convites e arquivo por membro em public.conversation_members
alter table public.conversation_members
  add column if not exists invite_status text not null default 'accepted',
  add column if not exists archived boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'conversation_members_invite_status_check'
      and conrelid = 'public.conversation_members'::regclass
  ) then
    alter table public.conversation_members
      add constraint conversation_members_invite_status_check
      check (invite_status in ('pending', 'accepted', 'declined'));
  end if;
end $$;

-- 4) Alcunhas privadas (cada utilizador vê e edita apenas as suas)
create table if not exists public.user_nicknames (
  owner_id       uuid not null references public.profiles(id) on delete cascade,
  target_user_id uuid not null references public.profiles(id) on delete cascade,
  nickname       text not null check (char_length(btrim(nickname)) between 1 and 40),
  updated_at     timestamptz not null default now(),
  primary key (owner_id, target_user_id)
);

alter table public.user_nicknames enable row level security;

drop policy if exists "user_nicknames_own" on public.user_nicknames;
create policy "user_nicknames_own" on public.user_nicknames
  for all to authenticated
  using (owner_id = auth.uid())
  with check (owner_id = auth.uid());

grant select, insert, update, delete on public.user_nicknames to authenticated;

-- 5) Políticas RLS para gestão de grupos (admins / only_admins_edit / convites)
drop policy if exists "conversations_update_group_members" on public.conversations;
create policy "conversations_update_group_members" on public.conversations
  for update to authenticated
  using (
    kind = 'group'
    and exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = id
        and cm.user_id = auth.uid()
        and cm.invite_status = 'accepted'
        and (cm.role = 'admin' or not only_admins_edit)
    )
  )
  with check (kind = 'group');

drop policy if exists "conversation_members_update_self_or_admin" on public.conversation_members;
create policy "conversation_members_update_self_or_admin" on public.conversation_members
  for update to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = conversation_id
        and cm.user_id = auth.uid()
        and cm.role = 'admin'
        and cm.invite_status = 'accepted'
    )
  )
  with check (
    user_id = auth.uid()
    or exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = conversation_id
        and cm.user_id = auth.uid()
        and cm.role = 'admin'
        and cm.invite_status = 'accepted'
    )
  );

drop policy if exists "conversation_members_delete_self_or_admin" on public.conversation_members;
create policy "conversation_members_delete_self_or_admin" on public.conversation_members
  for delete to authenticated
  using (
    user_id = auth.uid()
    or exists (
      select 1 from public.conversation_members cm
      where cm.conversation_id = conversation_id
        and cm.user_id = auth.uid()
        and cm.role = 'admin'
        and cm.invite_status = 'accepted'
    )
  );

-- 6) RPCs seguras para aceitar/recusar convite de grupo
create or replace function public.accept_group_invite(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'Não autenticado';
  end if;

  update public.conversation_members
  set invite_status = 'accepted', joined_at = now()
  where conversation_id = p_conversation_id
    and user_id = auth.uid();

  if not found then
    raise exception 'Convite não encontrado';
  end if;

  update public.conversations
  set group_status = 'active'
  where id = p_conversation_id
    and kind = 'group'
    and group_status = 'pending';
end;
$$;

create or replace function public.decline_group_invite(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_accepted_others int;
  v_pending_left int;
begin
  if auth.uid() is null then
    raise exception 'Não autenticado';
  end if;

  update public.conversation_members
  set invite_status = 'declined'
  where conversation_id = p_conversation_id
    and user_id = auth.uid();

  select count(*) into v_accepted_others
  from public.conversation_members cm
  join public.conversations c on c.id = cm.conversation_id
  where cm.conversation_id = p_conversation_id
    and cm.invite_status = 'accepted'
    and cm.user_id <> c.created_by;

  select count(*) into v_pending_left
  from public.conversation_members cm
  where cm.conversation_id = p_conversation_id
    and cm.invite_status = 'pending';

  if v_accepted_others = 0 and v_pending_left = 0 then
    update public.conversations
    set group_status = 'cancelled'
    where id = p_conversation_id
      and kind = 'group'
      and group_status = 'pending';
  end if;
end;
$$;

grant execute on function public.accept_group_invite(uuid) to authenticated;
grant execute on function public.decline_group_invite(uuid) to authenticated;
