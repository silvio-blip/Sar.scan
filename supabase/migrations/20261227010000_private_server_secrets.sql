-- Regra Zerox: NENHUMA chave de fornecedor no projeto Vercel.
-- Todas as chaves vivem restritamente na BD Supabase privada, como as de IA.
-- Fora da BD só ficam as credenciais de ligação ao Supabase (URL + publishable
-- no cliente; service-role só no servidor para ler esta tabela via RPC).
-- Firebase service account: guardar como FIREBASE_SERVICE_ACCOUNT_JSON aqui.
create schema if not exists private;
revoke all on schema private from anon, authenticated, public;

create table if not exists private.server_secrets (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
alter table private.server_secrets enable row level security;
revoke all on private.server_secrets from anon, authenticated, public;
grant select, insert, update, delete on private.server_secrets to service_role;
-- Sem políticas RLS: anon/authenticated não leem nem escrevem nada.

create or replace function public.get_server_secrets()
returns table (key text, value text)
language sql
security definer
set search_path = private
as $$
  select key, value from private.server_secrets;
$$;
revoke all on function public.get_server_secrets() from anon, authenticated, public;
grant execute on function public.get_server_secrets() to service_role;

-- Inserir (valores reais só no painel SQL do Supabase, nunca no Git/Vercel):
-- insert into private.server_secrets (key, value) values
--   ('FIREBASE_SERVICE_ACCOUNT_JSON', '{...json da service account...}'),
--   ('CRON_SECRET', '...')
-- on conflict (key) do update set value = excluded.value, updated_at = now();
