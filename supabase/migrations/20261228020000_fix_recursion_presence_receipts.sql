-- ============================================================
-- Sar Scan — Script único e idempotente (SQL Editor Supabase)
-- 1) Corrige "permission denied for function community_fold"
-- 2) Corrige "infinite recursion detected in policy for relation conversation_members"
-- 3) Cria RPC atómica de criar grupo + eliminar grupo (só admin/criador)
-- 4) Adiciona estado Online/Offline + Confirmações de leitura ("Visto")
--    com privacidade recíproca estilo WhatsApp
-- 5) Alcunhas privadas + conversas arquivadas + convites de grupo
-- ============================================================

-- 1) Fix saving Perfil público
do $$
begin
  if exists (
    select 1 from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proname = 'community_fold'
  ) then
    execute 'grant execute on function public.community_fold(text) to anon, authenticated, service_role';
  end if;
end $$;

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

-- 4) Estado Online / Visto + privacidade recíproca em public.community_profiles
alter table public.community_profiles
  add column if not exists last_seen_at timestamptz,
  add column if not exists show_online_status boolean not null default true,
  add column if not exists show_read_receipts boolean not null default true;

-- 5) Alcunhas privadas (cada utilizador vê e edita apenas as suas)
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

-- 6) Helpers SECURITY DEFINER (quebram completamente a recursão RLS!)
create or replace function public.is_conversation_member(p_conversation_id uuid, p_user_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = p_conversation_id
      and cm.user_id = p_user_id
  );
$$;

create or replace function public.is_conversation_admin(p_conversation_id uuid, p_user_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1 from public.conversations c
    where c.id = p_conversation_id
      and c.created_by = p_user_id
  )
  or exists (
    select 1 from public.conversation_members cm
    where cm.conversation_id = p_conversation_id
      and cm.user_id = p_user_id
      and cm.role = 'admin'
      and coalesce(cm.invite_status, 'accepted') = 'accepted'
  );
$$;

create or replace function public.can_edit_group(p_conversation_id uuid, p_user_id uuid)
returns boolean
language sql
security definer
stable
set search_path = public
as $$
  select exists (
    select 1
    from public.conversations c
    join public.conversation_members cm
      on cm.conversation_id = c.id and cm.user_id = p_user_id
    where c.id = p_conversation_id
      and c.kind = 'group'
      and coalesce(cm.invite_status, 'accepted') = 'accepted'
      and (
        cm.role = 'admin'
        or c.created_by = p_user_id
        or not coalesce(c.only_admins_edit, true)
      )
  );
$$;

grant execute on function public.is_conversation_member(uuid, uuid) to authenticated;
grant execute on function public.is_conversation_admin(uuid, uuid) to authenticated;
grant execute on function public.can_edit_group(uuid, uuid) to authenticated;

-- 7) Remove TODAS as policies recursivas antigas e recria limpas (zero recursão)
drop policy if exists "conversations_update_group_members" on public.conversations;
drop policy if exists "conversations_update_admin" on public.conversations;
drop policy if exists "conversations_select_members" on public.conversations;
drop policy if exists "conversations_delete_creator" on public.conversations;

create policy "conversations_select_members" on public.conversations
  for select to authenticated
  using (
    created_by = auth.uid()
    or public.is_conversation_member(id, auth.uid())
  );

create policy "conversations_update_admin" on public.conversations
  for update to authenticated
  using (
    created_by = auth.uid()
    or public.is_conversation_admin(id, auth.uid())
    or public.can_edit_group(id, auth.uid())
  )
  with check (
    created_by = auth.uid()
    or public.is_conversation_admin(id, auth.uid())
    or public.can_edit_group(id, auth.uid())
  );

create policy "conversations_delete_creator" on public.conversations
  for delete to authenticated
  using (
    created_by = auth.uid()
    or public.is_conversation_admin(id, auth.uid())
  );

drop policy if exists "conversation_members_update_self_or_admin" on public.conversation_members;
drop policy if exists "conversation_members_delete_self_or_admin" on public.conversation_members;
drop policy if exists "conversation_members_select" on public.conversation_members;
drop policy if exists "conversation_members_insert" on public.conversation_members;
drop policy if exists "conversation_members_update" on public.conversation_members;
drop policy if exists "conversation_members_delete" on public.conversation_members;

create policy "conversation_members_select" on public.conversation_members
  for select to authenticated
  using (
    user_id = auth.uid()
    or public.is_conversation_member(conversation_id, auth.uid())
    or exists (
      select 1 from public.conversations c
      where c.id = conversation_id and c.created_by = auth.uid()
    )
  );

create policy "conversation_members_insert" on public.conversation_members
  for insert to authenticated
  with check (
    public.is_conversation_admin(conversation_id, auth.uid())
    or exists (
      select 1 from public.conversations c
      where c.id = conversation_id and c.created_by = auth.uid()
    )
    or (
      user_id = auth.uid()
      and exists (
        select 1 from public.conversations c
        join public.run_participants rp on rp.run_id = c.run_id
        where c.id = conversation_id and c.kind = 'run'
          and rp.user_id = auth.uid() and rp.status = 'joined'
      )
    )
  );

create policy "conversation_members_update" on public.conversation_members
  for update to authenticated
  using (
    user_id = auth.uid()
    or public.is_conversation_admin(conversation_id, auth.uid())
  )
  with check (
    user_id = auth.uid()
    or public.is_conversation_admin(conversation_id, auth.uid())
  );

create policy "conversation_members_delete" on public.conversation_members
  for delete to authenticated
  using (
    user_id = auth.uid()
    or public.is_conversation_admin(conversation_id, auth.uid())
  );

-- 8) RPC atómica: criar grupo com convites (evita qualquer bloqueio RLS)
create or replace function public.create_group_with_invites(
  p_title text,
  p_avatar_url text default null,
  p_only_admins_edit boolean default true,
  p_member_ids uuid[] default '{}'
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_clean_title text := left(btrim(coalesce(p_title, '')), 120);
  v_invitees uuid[];
  v_conv_id uuid;
  v_status text;
  v_uid uuid;
begin
  if v_me is null then
    raise exception 'Não autenticado';
  end if;
  if v_clean_title = '' then
    raise exception 'Escolhe um nome para o grupo.';
  end if;

  select coalesce(array_agg(distinct u), '{}') into v_invitees
  from unnest(coalesce(p_member_ids, '{}')) as u
  where u is not null and u <> v_me;

  v_status := case when array_length(v_invitees, 1) > 0 then 'pending' else 'active' end;

  insert into public.conversations (kind, title, created_by, avatar_url, group_status, only_admins_edit)
  values ('group', v_clean_title, v_me, p_avatar_url, v_status, coalesce(p_only_admins_edit, true))
  returning id into v_conv_id;

  insert into public.conversation_members (conversation_id, user_id, role, invite_status)
  values (v_conv_id, v_me, 'admin', 'accepted')
  on conflict (conversation_id, user_id) do update
    set role = 'admin', invite_status = 'accepted';

  foreach v_uid in array v_invitees loop
    insert into public.conversation_members (conversation_id, user_id, role, invite_status)
    values (v_conv_id, v_uid, 'member', 'pending')
    on conflict (conversation_id, user_id) do update
      set invite_status = 'pending';
  end loop;

  return v_conv_id;
end;
$$;

-- 9) RPC segura: eliminar grupo para todos (só admin ou criador)
create or replace function public.delete_group_conversation(p_conversation_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_kind text;
begin
  if v_me is null then
    raise exception 'Não autenticado';
  end if;

  select kind into v_kind from public.conversations where id = p_conversation_id;
  if not found then
    return;
  end if;
  if v_kind <> 'group' then
    raise exception 'Apenas grupos podem ser eliminados aqui.';
  end if;
  if not public.is_conversation_admin(p_conversation_id, v_me) then
    raise exception 'Apenas administradores podem eliminar o grupo.';
  end if;

  delete from public.community_messages where conversation_id = p_conversation_id;
  delete from public.message_relay where conversation_id = p_conversation_id;
  delete from public.message_tombstones where conversation_id = p_conversation_id;
  delete from public.conversation_members where conversation_id = p_conversation_id;
  delete from public.conversations where id = p_conversation_id;
end;
$$;

-- 10) RPCs seguras: aceitar / recusar convite de grupo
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

-- 11) RPC de estado Online/Visto com privacidade recíproca estilo WhatsApp
create or replace function public.get_peer_presence(p_user_ids uuid[])
returns table(user_id uuid, online boolean, last_seen_at timestamptz, visible boolean)
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_my_show boolean := true;
begin
  if v_me is null then
    return;
  end if;

  select coalesce(cp.show_online_status, true) into v_my_show
  from public.community_profiles cp
  where cp.user_id = v_me;

  if not coalesce(v_my_show, true) then
    return query
      select u, false, null::timestamptz, false
      from unnest(coalesce(p_user_ids, '{}')) as u
      where u is not null;
    return;
  end if;

  return query
    select
      cp.user_id,
      (coalesce(cp.show_online_status, true) and cp.last_seen_at is not null and cp.last_seen_at > now() - interval '90 seconds') as online,
      case when coalesce(cp.show_online_status, true) then cp.last_seen_at else null end as last_seen_at,
      coalesce(cp.show_online_status, true) as visible
    from public.community_profiles cp
    where cp.user_id = any(coalesce(p_user_ids, '{}'));
end;
$$;

-- 12) RPC de confirmações de leitura ("Visto") com privacidade recíproca estilo WhatsApp
create or replace function public.get_conversation_read_states(p_conversation_id uuid)
returns table(user_id uuid, last_read_seq bigint)
language plpgsql
security definer
stable
set search_path = public
as $$
declare
  v_me uuid := auth.uid();
  v_my_show boolean := true;
begin
  if v_me is null then
    return;
  end if;
  if not public.is_conversation_member(p_conversation_id, v_me) then
    return;
  end if;

  select coalesce(cp.show_read_receipts, true) into v_my_show
  from public.community_profiles cp
  where cp.user_id = v_me;

  if not coalesce(v_my_show, true) then
    return;
  end if;

  return query
    select cm.user_id, coalesce(cm.last_read_seq, 0)::bigint
    from public.conversation_members cm
    left join public.community_profiles cp on cp.user_id = cm.user_id
    where cm.conversation_id = p_conversation_id
      and cm.user_id <> v_me
      and coalesce(cp.show_read_receipts, true) = true;
end;
$$;

grant execute on function public.create_group_with_invites(text, text, boolean, uuid[]) to authenticated;
grant execute on function public.delete_group_conversation(uuid) to authenticated;
grant execute on function public.accept_group_invite(uuid) to authenticated;
grant execute on function public.decline_group_invite(uuid) to authenticated;
grant execute on function public.get_peer_presence(uuid[]) to authenticated;
grant execute on function public.get_conversation_read_states(uuid) to authenticated;
