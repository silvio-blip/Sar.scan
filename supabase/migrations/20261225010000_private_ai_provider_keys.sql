-- Chaves de IA na base de dados, só servidor (NÃO aplicar sem ordem do Zerox).
-- Tabela em schema privado, RLS fechada, sem grants a anon/authenticated.
-- Leitura apenas via RPC security definer executável só por service_role.
-- O cliente/APK nunca vê estas chaves; quem chama os fornecedores é o servidor.

create schema if not exists private;
revoke all on schema private from anon, authenticated, public;

create table if not exists private.ai_provider_keys (
  key text primary key,
  value text not null,
  updated_at timestamptz not null default now()
);
alter table private.ai_provider_keys enable row level security;
revoke all on private.ai_provider_keys from anon, authenticated, public;
grant select, insert, update, delete on private.ai_provider_keys to service_role;
-- Sem políticas RLS: anon/authenticated não leem nem escrevem nada.

create or replace function public.get_ai_provider_keys()
returns table (key text, value text)
language sql
security definer
set search_path = private
as $$
  select key, value from private.ai_provider_keys;
$$;
revoke all on function public.get_ai_provider_keys() from anon, authenticated, public;
grant execute on function public.get_ai_provider_keys() to service_role;

-- Inserir chaves (exemplo, valores reais só no painel SQL do Supabase):
-- insert into private.ai_provider_keys (key, value) values
--   ('MISTRAL_API_KEY', '...'),
--   ('CLOUDFLARE_API_TOKEN', '...'),
--   ('CLOUDFLARE_ACCOUNT_ID', '...'),
--   ('OPENROUTER_API_KEY', '...'),
--   ('GEMINI_API_KEY', '...'),
--   ('GROQ_API_KEY', '...')
-- on conflict (key) do update set value = excluded.value, updated_at = now();
