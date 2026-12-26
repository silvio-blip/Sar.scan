-- ============================================================================
-- Sar Scan — Comunidade: perfis existentes pesquisáveis (2026-12-27)
-- ============================================================================
-- CAUSA (confirmada live: 5 auth/profiles, só 1 community_profile)
--   1. community_profiles só era criado no cliente ao abrir a Comunidade
--      (ensureCommunityProfile). Quem nunca abriu não existia na pesquisa.
--   2. A pesquisa do cliente lia community_profiles direto: com RLS,
--      perfil privado (default) só é lido pelo próprio/amigos — estranhos
--      nunca apareciam. A descoberta tem de ser a RPC mínima
--      search_community_profiles() (sem localização/bio/email).
--
-- O QUE FAZ (idempotente, pode correr 2x)
--   * Backfill auth.users -> profiles (só em falta) e profiles ->
--     community_profiles (todos), display_name/avatar a partir do perfil,
--     username único derivado do nome. Defaults privados mantidos:
--     profile_privacy='private', tracking_consent=false, approx.
--     Ser pesquisável por nome/@username NÃO expõe localização.
--   * Trigger em public.profiles (insert/update nome/avatar/email):
--     signup (handle_new_user cria o profile) passa a criar também o
--     perfil social — sem novo login e sem abrir a Comunidade.
--   * search_community_profiles(): match sem acentos/caixa em username,
--     display_name e profiles.nome; invisíveis/bloqueados/próprio fora.
--   * community_profiles_minimal(ids): nome/avatar mínimos para pedidos
--     pendentes (aceitar), amigos, conversas e corridas — antes um pedido
--     recebido de perfil privado aparecia sem nome (RLS).
-- ============================================================================

-- Dobra acentos/caixa para pesquisa ("joao" encontra "João").
create or replace function public.community_fold(p_text text)
returns text
language sql
immutable
set search_path = public
as $$
  select translate(
    lower(coalesce(p_text, '')),
    'áàâãäéèêëíìîïóòôõöúùûüçñýÿ',
    'aaaaaeeeeiiiiooooouuuucnyy'
  );
$$;

create or replace function public.community_username_base(p_hint text)
returns text
language plpgsql
immutable
set search_path = public
as $$
declare
  v_base text;
begin
  v_base := public.community_fold(p_hint);
  v_base := regexp_replace(v_base, '[^a-z0-9_.]+', '_', 'g');
  v_base := regexp_replace(v_base, '_+', '_', 'g');
  v_base := trim(both '._' from v_base);
  v_base := trim(both '._' from left(v_base, 24));
  if char_length(v_base) < 3 then
    v_base := left('corredor_' || v_base, 24);
    v_base := trim(both '._' from v_base);
  end if;
  return v_base;
end;
$$;

-- Cria o perfil social se faltar; se existir, só preenche nome/avatar
-- vazios (nunca apaga o que a pessoa já personalizou).
create or replace function public.ensure_community_profile(
  p_user_id uuid,
  p_display_name text default null,
  p_avatar_url text default null,
  p_username_hint text default null
)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_base text;
  v_username text;
  v_try int := 0;
  v_display text := nullif(btrim(coalesce(p_display_name, '')), '');
  v_avatar text := nullif(btrim(coalesce(p_avatar_url, '')), '');
begin
  if p_user_id is null then
    return;
  end if;
  -- FK community_profiles -> profiles: sem profile não há perfil social.
  if not exists (select 1 from public.profiles where id = p_user_id) then
    return;
  end if;

  update public.community_profiles
     set display_name = coalesce(nullif(btrim(coalesce(display_name, '')), ''),
                                 left(v_display, 80), display_name),
         avatar_url   = coalesce(nullif(btrim(coalesce(avatar_url, '')), ''),
                                 v_avatar, avatar_url)
   where user_id = p_user_id;
  if found then
    return;
  end if;

  v_base := public.community_username_base(
    coalesce(nullif(btrim(coalesce(p_username_hint, '')), ''), v_display, 'corredor')
  );
  loop
    v_try := v_try + 1;
    v_username := case
      when v_try = 1 then v_base
      else left(v_base, 19) || '_' ||
           substr(md5(p_user_id::text || ':' || v_try::text), 1, 6)
    end;
    begin
      insert into public.community_profiles
        (user_id, username, display_name, avatar_url)
      values
        (p_user_id, v_username, left(v_display, 80), v_avatar)
      on conflict (user_id) do nothing;
      return;
    exception when unique_violation then
      -- Username ocupado por outra pessoa: tenta com sufixo estável.
      if exists (select 1 from public.community_profiles
                  where user_id = p_user_id) then
        return;
      end if;
      if v_try >= 8 then
        raise;
      end if;
    end;
  end loop;
end;
$$;

revoke execute on function public.community_fold(text)
  from public, anon, authenticated;
revoke execute on function public.community_username_base(text)
  from public, anon, authenticated;
revoke execute on function public.ensure_community_profile(uuid, text, text, text)
  from public, anon, authenticated;

-- Signup/profile -> perfil social automático.
-- handle_new_user (auth.users) cria public.profiles; este trigger trata
-- do resto. Também preenche nome/avatar quando o perfil é editado.
create or replace function public.community_profile_from_profile()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text := coalesce(nullif(btrim(coalesce(new.nome, '')), ''),
                          nullif(split_part(coalesce(new.email, ''), '@', 1), ''));
begin
  perform public.ensure_community_profile(new.id, v_name, new.avatar_url, v_name);
  return new;
end;
$$;

revoke execute on function public.community_profile_from_profile()
  from public, anon, authenticated;

drop trigger if exists profiles_ensure_community_profile on public.profiles;
create trigger profiles_ensure_community_profile
  after insert or update of nome, avatar_url, email on public.profiles
  for each row execute function public.community_profile_from_profile();

-- Backfill 1: contas auth sem profile (não devia acontecer; idempotente).
insert into public.profiles (id, email, nome, avatar_url)
select u.id,
       u.email,
       coalesce(nullif(btrim(coalesce(u.raw_user_meta_data ->> 'nome', '')), ''),
                nullif(btrim(coalesce(u.raw_user_meta_data ->> 'full_name', '')), ''),
                nullif(btrim(coalesce(u.raw_user_meta_data ->> 'name', '')), ''),
                split_part(coalesce(u.email, ''), '@', 1)),
       coalesce(u.raw_user_meta_data ->> 'avatar_url',
                u.raw_user_meta_data ->> 'picture')
  from auth.users u
 where not exists (select 1 from public.profiles p where p.id = u.id)
on conflict (id) do nothing;

-- Backfill 2: todos os profiles -> community_profiles (cria os em falta,
-- preenche nome/avatar vazios nos existentes). Sem novo login.
do $$
declare
  r record;
begin
  for r in
    select p.id,
           coalesce(nullif(btrim(coalesce(p.nome, '')), ''),
                    nullif(split_part(coalesce(p.email, ''), '@', 1), '')) as nome,
           p.avatar_url
      from public.profiles p
     order by p.created_at nulls last, p.id
  loop
    perform public.ensure_community_profile(r.id, r.nome, r.avatar_url, r.nome);
  end loop;
end $$;

create index if not exists community_profiles_display_fold_idx
  on public.community_profiles (public.community_fold(display_name));
create index if not exists profiles_nome_fold_idx
  on public.profiles (public.community_fold(nome));

-- Descoberta mínima por nome/@username (sem localização, bio ou email).
-- Perfil privado continua pesquisável por nome — é assim que se adicionam
-- amigos; a privacidade protege localização/presença, não a existência.
create or replace function public.search_community_profiles(p_query text)
returns table (
  user_id uuid, username text, display_name text, avatar_url text,
  profile_privacy text
)
language sql
stable
security definer
set search_path = public
as $$
  select cp.user_id,
         cp.username::text,
         coalesce(nullif(btrim(coalesce(cp.display_name, '')), ''), p.nome),
         coalesce(nullif(btrim(coalesce(cp.avatar_url, '')), ''), p.avatar_url),
         cp.profile_privacy
    from public.community_profiles cp
    join public.profiles p on p.id = cp.user_id
   where auth.uid() is not null
     and cp.user_id <> auth.uid()
     and cp.visibility <> 'invisible'
     and not public.community_is_blocked(auth.uid(), cp.user_id)
     and char_length(public.community_fold(trim(coalesce(p_query, '')))) >= 2
     and (
       position(public.community_fold(trim(p_query))
                in public.community_fold(cp.username::text)) > 0
       or position(public.community_fold(trim(p_query))
                in public.community_fold(cp.display_name)) > 0
       or position(public.community_fold(trim(p_query))
                in public.community_fold(p.nome)) > 0
     )
   order by
     case when starts_with(public.community_fold(cp.username::text),
                           public.community_fold(trim(p_query)))
            or starts_with(public.community_fold(
                             coalesce(cp.display_name, p.nome, '')),
                           public.community_fold(trim(p_query)))
          then 0 else 1 end,
     public.community_fold(coalesce(cp.display_name, p.nome, '')),
     cp.username::text nulls last
   limit 20;
$$;

-- Nome/avatar mínimos de pessoas com relação connosco (pedido pendente ou
-- aceite, conversa partilhada, corrida partilhada, perfil público, ou
-- pessoa que NÓS bloqueámos — para a lista de bloqueios ter nome).
-- Quem nos bloqueou nunca aparece.
create or replace function public.community_profiles_minimal(p_user_ids uuid[])
returns table (
  user_id uuid, username text, display_name text, avatar_url text,
  profile_privacy text, visibility text
)
language sql
stable
security definer
set search_path = public
as $$
  select cp.user_id,
         cp.username::text,
         coalesce(nullif(btrim(coalesce(cp.display_name, '')), ''), p.nome),
         coalesce(nullif(btrim(coalesce(cp.avatar_url, '')), ''), p.avatar_url),
         cp.profile_privacy,
         cp.visibility
    from public.community_profiles cp
    join public.profiles p on p.id = cp.user_id
   where auth.uid() is not null
     and p_user_ids is not null
     and cardinality(p_user_ids) between 1 and 100
     and cp.user_id = any (p_user_ids)
     and (
       cp.user_id = auth.uid()
       or exists (select 1 from public.user_blocks b
                   where b.blocker_id = auth.uid()
                     and b.blocked_id = cp.user_id)
       or (
         not exists (select 1 from public.user_blocks b
                      where b.blocker_id = cp.user_id
                        and b.blocked_id = auth.uid())
         and not exists (select 1 from public.friendships f
                          where f.status = 'blocked'
                            and ((f.requester_id = auth.uid()
                                  and f.addressee_id = cp.user_id)
                              or (f.requester_id = cp.user_id
                                  and f.addressee_id = auth.uid())))
         and (
           (cp.profile_privacy = 'public' and cp.visibility <> 'invisible')
           or exists (select 1 from public.friendships f
                       where f.status in ('pending', 'accepted')
                         and ((f.requester_id = auth.uid()
                               and f.addressee_id = cp.user_id)
                           or (f.requester_id = cp.user_id
                               and f.addressee_id = auth.uid())))
           or public.community_shares_conversation(auth.uid(), cp.user_id)
           or public.community_shares_joined_run(auth.uid(), cp.user_id)
         )
       )
     );
$$;

revoke execute on function public.search_community_profiles(text)
  from public, anon;
revoke execute on function public.community_profiles_minimal(uuid[])
  from public, anon;
grant execute on function public.search_community_profiles(text)
  to authenticated;
grant execute on function public.community_profiles_minimal(uuid[])
  to authenticated;
