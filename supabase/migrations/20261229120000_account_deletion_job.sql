-- Eliminação efetiva de conta/dados (Play/RGPD).
-- Pedido em profiles.deletion_requested_at; carência de 7 dias para cancelar,
-- conclusão obrigatória até 30 dias. Job horário chama endpoint servidor
-- (auth+Storage) que usa estas RPCs service_role-only. Idempotente/auditável.
create schema if not exists private;
create extension if not exists pgcrypto;
create extension if not exists pg_cron;
create extension if not exists pg_net;

create table if not exists private.account_deletion_audit (
  id uuid primary key default gen_random_uuid(),
  subject_hash text not null,
  user_id uuid,
  requested_at timestamptz not null,
  due_at timestamptz not null,
  deadline_at timestamptz not null,
  status text not null check (status in ('pending','processing','data_deleted','completed','blocked_protected','failed')),
  attempts int not null default 0,
  counts jsonb not null default '{}'::jsonb,
  last_error text,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(subject_hash, requested_at)
);
create table if not exists private.account_deletion_retention (
  id uuid primary key default gen_random_uuid(),
  source_key text not null unique,
  subject_hash text not null,
  kind text not null,
  payload jsonb not null,
  retain_until timestamptz not null,
  created_at timestamptz not null default now()
);
create table if not exists private.account_deletion_protected (
  user_id uuid primary key,
  reason text not null,
  created_at timestamptz not null default now()
);
alter table private.account_deletion_audit enable row level security;
alter table private.account_deletion_retention enable row level security;
alter table private.account_deletion_protected enable row level security;
revoke all on private.account_deletion_audit, private.account_deletion_retention, private.account_deletion_protected from public, anon, authenticated;
grant all on private.account_deletion_audit, private.account_deletion_retention, private.account_deletion_protected to service_role;

-- Não destruir conversas/corridas/apostas de terceiros por cascade do criador.
alter table public.conversations alter column created_by drop not null;
alter table public.runs alter column creator_id drop not null;
alter table public.bets alter column creator_id drop not null;
alter table public.conversations drop constraint if exists conversations_created_by_fkey;
alter table public.conversations add constraint conversations_created_by_fkey foreign key(created_by) references public.profiles(id) on delete set null;
alter table public.runs drop constraint if exists runs_creator_id_fkey;
alter table public.runs add constraint runs_creator_id_fkey foreign key(creator_id) references public.profiles(id) on delete set null;
alter table public.bets drop constraint if exists bets_creator_id_fkey;
alter table public.bets add constraint bets_creator_id_fkey foreign key(creator_id) references public.profiles(id) on delete set null;

create or replace function private.account_deletion_subject(p_user uuid) returns text
language sql immutable as $$ select encode(extensions.digest(p_user::text,'sha256'),'hex') $$;

create or replace function private.is_protected_account(p_user uuid, p_email text) returns boolean
language sql stable security definer set search_path=public,private as $$
  select exists(select 1 from private.account_deletion_protected where user_id=p_user)
      or exists(select 1 from public.user_roles where user_id=p_user and role='admin')
      or lower(coalesce(p_email,'')) = 'silviok5000@gmail.com'
      or lower(coalesce(p_email,'')) like '%@example.com'
      or lower(coalesce(p_email,'')) like 'sart-test-%'
      or lower(coalesce(p_email,'')) like 'teste-%'
      or lower(coalesce(p_email,'')) like '%+teste@%'
      or lower(coalesce(p_email,'')) like '%+test@%';
$$;

create or replace function public.list_account_deletions_due(p_limit int default 20)
returns table(user_id uuid, requested_at timestamptz, email text, status text)
language sql security definer set search_path=public,private as $$
  select p.id,p.deletion_requested_at,p.email,coalesce(a.status,'pending')
  from public.profiles p
  left join private.account_deletion_audit a
    on a.subject_hash=private.account_deletion_subject(p.id) and a.requested_at=p.deletion_requested_at
  where p.deletion_requested_at is not null
    and p.deletion_requested_at <= now()-interval '7 days'
    and coalesce(a.status,'pending') not in ('completed','blocked_protected')
  union all
  select a.user_id,a.requested_at,null::text,a.status
  from private.account_deletion_audit a
  where a.status='data_deleted' and a.user_id is not null
    and not exists(select 1 from public.profiles p where p.id=a.user_id)
  order by 2
  limit greatest(1,least(coalesce(p_limit,20),50));
$$;

create or replace function public.record_account_deletion_state(
  p_user uuid,p_requested timestamptz,p_status text,p_error text default null,p_counts jsonb default null
) returns void language plpgsql security definer set search_path=public,private as $$
begin
  insert into private.account_deletion_audit(subject_hash,user_id,requested_at,due_at,deadline_at,status,attempts,counts,last_error,completed_at)
  values(private.account_deletion_subject(p_user),case when p_status='completed' then null else p_user end,p_requested,p_requested+interval '7 days',p_requested+interval '30 days',p_status,1,coalesce(p_counts,'{}'),left(p_error,500),case when p_status='completed' then now() end)
  on conflict(subject_hash,requested_at) do update set
    user_id=case when p_status='completed' then null else p_user end,
    status=p_status,attempts=private.account_deletion_audit.attempts+1,
    counts=coalesce(p_counts,private.account_deletion_audit.counts),
    last_error=left(p_error,500),
    completed_at=case when p_status='completed' then now() else private.account_deletion_audit.completed_at end,
    updated_at=now();
end $$;

create or replace function public.process_account_deletion_data(p_user uuid,p_requested timestamptz)
returns jsonb language plpgsql security definer set search_path=public,private as $$
declare
  v_email text; v_req timestamptz; v_hash text:=private.account_deletion_subject(p_user);
  v_counts jsonb:='{}'::jsonb; v_n int; r record;
begin
  select email,deletion_requested_at into v_email,v_req from public.profiles where id=p_user for update;
  if not found then
    if exists(select 1 from private.account_deletion_audit where subject_hash=v_hash and requested_at=p_requested and status in ('data_deleted','completed')) then
      return jsonb_build_object('already_deleted',true);
    end if;
    raise exception 'profile_not_found';
  end if;
  if v_req is distinct from p_requested then raise exception 'deletion_request_changed'; end if;
  if p_requested > now()-interval '7 days' then raise exception 'deletion_grace_period'; end if;
  if private.is_protected_account(p_user,v_email) then
    perform public.record_account_deletion_state(p_user,p_requested,'blocked_protected','admin_or_test_account');
    return jsonb_build_object('blocked_protected',true);
  end if;
  perform public.record_account_deletion_state(p_user,p_requested,'processing');

  -- Retenção mínima privada: faturação 10 anos, denúncias/segurança 2 anos.
  insert into private.account_deletion_retention(source_key,subject_hash,kind,payload,retain_until)
  select encode(extensions.digest('pack_purchase:'||id::text,'sha256'),'hex'),v_hash,'pack_purchase',
    jsonb_build_object('gateway',gateway,'pack_id',pack_id,'tier',tier,'scans',scans,'amount_cents',amount_cents,'currency',currency,'external_ref',external_ref,'external_order_id',external_order_id,'status',status,'created_at',created_at,'paid_at',paid_at),
    coalesce(paid_at,created_at)+interval '10 years'
  from public.pack_purchases where user_id=p_user
  on conflict(source_key) do nothing;
  insert into private.account_deletion_retention(source_key,subject_hash,kind,payload,retain_until)
  select encode(extensions.digest('subscription:'||p_user::text||':'||coalesce(stripe_subscription_id,play_order_id,plan,'none'),'sha256'),'hex'),v_hash,'subscription_billing',
    jsonb_build_object('status',status,'plan',plan,'pack_id',pack_id,'stripe_customer_id',stripe_customer_id,'stripe_subscription_id',stripe_subscription_id,'play_product_id',play_product_id,'play_order_id',play_order_id,'current_period_end',current_period_end),
    now()+interval '10 years'
  from public.subscriptions where user_id=p_user
  on conflict(source_key) do nothing;
  insert into private.account_deletion_retention(source_key,subject_hash,kind,payload,retain_until)
  select encode(extensions.digest('report:'||id::text,'sha256'),'hex'),v_hash,'user_report',
    jsonb_build_object('role',case when reporter_id=p_user then 'reporter' else 'reported' end,'reason',left(reason,120),'status',status,'created_at',created_at),
    created_at+interval '2 years'
  from public.user_reports where reporter_id=p_user or reported_id=p_user
  on conflict(source_key) do nothing;

  -- Transferir administração de grupos e apagar conversas diretas do utilizador.
  update public.conversation_members cm set role='admin'
  where cm.conversation_id in (
      select c.id from public.conversations c join public.conversation_members mine on mine.conversation_id=c.id
      where c.kind='group' and mine.user_id=p_user and mine.role='admin'
        and not exists(select 1 from public.conversation_members o where o.conversation_id=c.id and o.user_id<>p_user and o.role='admin'))
    and cm.user_id=(select o.user_id from public.conversation_members o where o.conversation_id=cm.conversation_id and o.user_id<>p_user order by o.joined_at limit 1);
  delete from public.conversations c where c.kind='direct' and exists(
    select 1 from public.conversation_members cm where cm.conversation_id=c.id and cm.user_id=p_user);
  get diagnostics v_n=row_count; v_counts:=v_counts||jsonb_build_object('direct_conversations',v_n);

  -- Anonimizar registos partilhados; apagar participação/localização própria.
  update public.conversations set created_by=null,title=case when kind='group' then title else null end,avatar_url=case when kind='group' then avatar_url else null end where created_by=p_user;
  update public.runs set creator_id=null,title='Corrida',meet_lat=null,meet_lng=null,destination=null,
    status=case when status in ('open','active','scheduled') then 'cancelled' else status end where creator_id=p_user;
  update public.bets set creator_id=null,
    status=case when status in ('open','pending','active') and not exists(select 1 from public.bet_participants bp where bp.bet_id=bets.id and bp.user_id<>p_user) then 'cancelled' else status end
    where creator_id=p_user;
  update public.bets set opponent_id=null where opponent_id=p_user;
  update public.bets set winner_id=null where winner_id=p_user;

  -- Tabelas simples sem FK/cascade suficiente (allowlist fixa).
  for r in select * from (values
    ('ai_search_usage','user_id'),('chat_messages','user_id'),('chat_usage','user_id'),
    ('community_messages','sender_id'),('daily_goals','user_id'),('food_entries','user_id'),
    ('pack_entitlements','user_id'),('pack_purchases','user_id'),('rewards','user_id'),
    ('scan_credit_ledger','user_id'),('scan_ledger','user_id'),('scan_usage','user_id'),
    ('scan_wallets','user_id'),('subscriptions','user_id'),('user_roles','user_id'),
    ('active_calls','caller_id'),('active_calls','receiver_id')
  ) as t(tbl,col) loop
    execute format('delete from public.%I where %I=$1',r.tbl,r.col) using p_user;
    get diagnostics v_n=row_count;
    v_counts:=v_counts||jsonb_build_object(r.tbl||'.'||r.col,coalesce((v_counts->>(r.tbl||'.'||r.col))::int,0)+v_n);
  end loop;
  if to_regclass('public.transient_chat_media') is not null then
    execute 'delete from public.transient_chat_media where sender_id=$1 or recipient_id=$1' using p_user;
  end if;
  delete from public.friends where sender_id=p_user or receiver_id=p_user;
  delete from public.password_reset_codes where lower(email)=lower(coalesce(v_email,''));
  delete from public.password_resets where lower(email)=lower(coalesce(v_email,''));
  delete from public.user_reports where reporter_id=p_user or reported_id=p_user;

  -- Perfil por último: cascades tratam comunidade, presença, tokens, amigos,
  -- mensagens temporárias, corridas/tracks, apostas próprias, bloqueios, etc.
  delete from public.profiles where id=p_user;
  get diagnostics v_n=row_count; v_counts:=v_counts||jsonb_build_object('profiles',v_n);
  perform public.record_account_deletion_state(p_user,p_requested,'data_deleted',null,v_counts);
  return v_counts;
end $$;

create or replace function public.cleanup_account_deletion_retention()
returns jsonb language plpgsql security definer set search_path=private as $$
declare v_ret int; v_audit int;
begin
  delete from private.account_deletion_retention where retain_until<=now();
  get diagnostics v_ret=row_count;
  delete from private.account_deletion_audit where status='completed' and completed_at<now()-interval '2 years';
  get diagnostics v_audit=row_count;
  return jsonb_build_object('retention_deleted',v_ret,'audit_deleted',v_audit);
end $$;

revoke all on function public.list_account_deletions_due(int),public.record_account_deletion_state(uuid,timestamptz,text,text,jsonb),public.process_account_deletion_data(uuid,timestamptz),public.cleanup_account_deletion_retention() from public,anon,authenticated;
grant execute on function public.list_account_deletions_due(int),public.record_account_deletion_state(uuid,timestamptz,text,text,jsonb),public.process_account_deletion_data(uuid,timestamptz),public.cleanup_account_deletion_retention() to service_role;

insert into private.ai_provider_keys(key,value)
select 'CRON_SECRET',encode(extensions.gen_random_bytes(32),'hex')
where not exists(select 1 from private.ai_provider_keys where key='CRON_SECRET');
select cron.unschedule('sar-account-deletion') where exists(select 1 from cron.job where jobname='sar-account-deletion');
select cron.schedule('sar-account-deletion','17 * * * *',$$
  select net.http_get(
    url:='https://sar-scan.vercel.app/api/account/deletion-cron',
    headers:=jsonb_build_object('Authorization','Bearer '||(select value from private.ai_provider_keys where key='CRON_SECRET')),
    timeout_milliseconds:=55000);
$$);
