-- Privado só por nome/@username EXATO (Zerox): pesquisa parcial e
-- sugestões nunca mostram perfis privados. Público: parcial como antes.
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
       (cp.profile_privacy = 'public' and (
         position(public.community_fold(trim(p_query)) in public.community_fold(cp.username::text)) > 0
         or position(public.community_fold(trim(p_query)) in public.community_fold(cp.display_name)) > 0
         or position(public.community_fold(trim(p_query)) in public.community_fold(p.nome)) > 0
       ))
       or (cp.profile_privacy <> 'public' and (
         public.community_fold(cp.username::text) = public.community_fold(trim(p_query))
         or public.community_fold(cp.display_name) = public.community_fold(trim(p_query))
         or public.community_fold(p.nome) = public.community_fold(trim(p_query))
       ))
     )
   order by public.community_fold(coalesce(cp.display_name, p.nome, '')), cp.username::text nulls last
   limit 20;
$$;
revoke execute on function public.search_community_profiles(text) from public, anon;
grant execute on function public.search_community_profiles(text) to authenticated;
