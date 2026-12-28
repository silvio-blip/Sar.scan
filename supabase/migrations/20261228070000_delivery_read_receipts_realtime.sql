-- ============================================================
-- Sar Scan — Entregas & Confirmações de Leitura em Tempo Real
-- 1) Adiciona last_delivered_seq em public.conversation_members
-- 2) Garante public.conversation_members na publicação supabase_realtime
-- 3) Cria RPC get_conversation_delivery_states (entregue + visto)
--    mantendo privacidade recíproca de show_read_receipts para "visto"
-- ============================================================

alter table public.conversation_members
  add column if not exists last_delivered_seq bigint not null default 0;

alter table public.conversation_members replica identity full;

do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'conversation_members'
  ) then
    alter publication supabase_realtime add table public.conversation_members;
  end if;
end $$;

create or replace function public.get_conversation_delivery_states(p_conversation_id uuid)
returns table(user_id uuid, last_delivered_seq bigint, last_read_seq bigint)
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

  return query
    select
      cm.user_id,
      greatest(coalesce(cm.last_delivered_seq, 0), coalesce(cm.last_read_seq, 0))::bigint as last_delivered_seq,
      case
        when coalesce(v_my_show, true) and coalesce(cp.show_read_receipts, true)
          then coalesce(cm.last_read_seq, 0)::bigint
        else 0::bigint
      end as last_read_seq
    from public.conversation_members cm
    left join public.community_profiles cp on cp.user_id = cm.user_id
    where cm.conversation_id = p_conversation_id
      and cm.user_id <> v_me;
end;
$$;

grant execute on function public.get_conversation_delivery_states(uuid) to authenticated;
