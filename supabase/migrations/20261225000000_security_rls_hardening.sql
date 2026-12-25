-- ============================================================================
-- Sar scan — endurecimento de segurança (RLS) — 2026-12-25
-- ============================================================================
-- O QUE MUDA:
--   1. password_reset_codes: sem qualquer acesso público/autenticado
--      (só service role no servidor). Colunas expires_at/attempts garantidas.
--   2. profiles: cada utilizador só lê o seu perfil completo (admin lê todos).
--      Para social/chamadas existe a view public_profiles (id, nome, avatar)
--      sem email/peso/fcm_token.
--   3. subscriptions / scan_usage / chat_usage / rewards: utilizador lê os
--      seus, mas já NÃO escreve (premium/créditos/contadores são do servidor,
--      do trigger de signup, do admin e da RPC claim_reward).
--   4. user_roles: só o próprio ou admin (deixa de expor quem é admin).
--   5. app_settings: só chaves campaign_* legíveis por autenticados e
--      editáveis por admin. Linhas com segredos são apagadas (ver abaixo).
--
-- ANTES DE APLICAR NA BD LIVE (ordem obrigatória):
--   a. Definir no servidor (Vercel/ambiente) TODAS as variáveis secretas:
--      SUPABASE_SERVICE_ROLE_KEY, GEMINI_API_KEY, GROQ_API_KEY,
--      STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, GOOGLE_PLAY_CLIENT_EMAIL,
--      GOOGLE_PLAY_PRIVATE_KEY, FCM_SERVER_KEY, SMTP_* (ver .env.example).
--      O código novo já não lê segredos de app_settings; sem env, IA e
--      pagamentos param.
--   b. RODAR a SUPABASE_SERVICE_ROLE_KEY no painel Supabase e atualizar o
--      servidor: ela esteve no cliente/bundle e tem de ser tratada como
--      comprometida. Rodar também Stripe/Gemini/Groq/FCM/Google Play se
--      alguma vez estiveram em app_settings acessíveis a admins.
--   c. Publicar o código novo e aplicar esta migração na mesma janela:
--      cliente antigo com service role / escrita direta deixa de funcionar
--      (é intencional).
--   d. Confirmar no painel que os provedores OAuth Google e Microsoft
--      (azure) estão ativos e com redirect URLs web + deep link
--      com.sarscan.new://auth-callback (configuração externa, não é SQL).
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. password_reset_codes: só servidor (service role ignora RLS)
-- ----------------------------------------------------------------------------
alter table public.password_reset_codes
  add column if not exists expires_at timestamptz,
  add column if not exists attempts int not null default 0;

alter table public.password_reset_codes enable row level security;
drop policy if exists "Allow full operations for service role" on public.password_reset_codes;
-- Sem policies para anon/authenticated = sem acesso. Revogar também grants.
revoke all on public.password_reset_codes from anon, authenticated;

-- ----------------------------------------------------------------------------
-- 2. profiles: completo só para o próprio/admin; público mínimo via view
-- ----------------------------------------------------------------------------
drop policy if exists "profiles_universal_select" on public.profiles;
drop policy if exists "profiles_select_all_authenticated" on public.profiles;
drop policy if exists "profiles_select_authenticated" on public.profiles;
drop policy if exists "profiles_select_own_or_admin" on public.profiles;
create policy "profiles_select_own_or_admin" on public.profiles
  for select to authenticated
  using (auth.uid() = id or public.has_role(auth.uid(), 'admin'::public.app_role));

drop policy if exists "profiles_update_own_or_admin" on public.profiles;
create policy "profiles_update_own_or_admin" on public.profiles
  for update to authenticated
  using (auth.uid() = id or public.has_role(auth.uid(), 'admin'::public.app_role))
  with check (auth.uid() = id or public.has_role(auth.uid(), 'admin'::public.app_role));

drop policy if exists "profiles_insert_own" on public.profiles;
create policy "profiles_insert_own" on public.profiles
  for insert to authenticated
  with check (auth.uid() = id);

-- View pública mínima para social/chamadas (sem email, peso, fcm_token...).
-- Corre com direitos do owner de propósito, mas só expõe estas 3 colunas.
create or replace view public.public_profiles as
  select id, nome, avatar_url from public.profiles;
revoke all on public.public_profiles from public, anon;
grant select on public.public_profiles to authenticated;

-- ----------------------------------------------------------------------------
-- 3. subscriptions: leitura própria/admin; escrita só admin/servidor
-- ----------------------------------------------------------------------------
drop policy if exists "subs_update_own" on public.subscriptions;
drop policy if exists "subs_insert_own" on public.subscriptions;
drop policy if exists "subs_select_own_or_admin" on public.subscriptions;
create policy "subs_select_own_or_admin" on public.subscriptions
  for select to authenticated
  using (auth.uid() = user_id or public.has_role(auth.uid(), 'admin'::public.app_role));
drop policy if exists "subs_admin_all" on public.subscriptions;
create policy "subs_admin_all" on public.subscriptions
  for all to authenticated
  using (public.has_role(auth.uid(), 'admin'::public.app_role))
  with check (public.has_role(auth.uid(), 'admin'::public.app_role));

-- ----------------------------------------------------------------------------
-- 4. scan_usage: leitura própria/admin; escrita só admin/servidor
--    (claim_reward é security definer e continua a creditar bónus)
-- ----------------------------------------------------------------------------
drop policy if exists "scan_modify_own" on public.scan_usage;
drop policy if exists "scan_select_own_or_admin" on public.scan_usage;
create policy "scan_select_own_or_admin" on public.scan_usage
  for select to authenticated
  using (auth.uid() = user_id or public.has_role(auth.uid(), 'admin'::public.app_role));
drop policy if exists "scan_admin_all" on public.scan_usage;
create policy "scan_admin_all" on public.scan_usage
  for all to authenticated
  using (public.has_role(auth.uid(), 'admin'::public.app_role))
  with check (public.has_role(auth.uid(), 'admin'::public.app_role));

-- ----------------------------------------------------------------------------
-- 5. chat_usage: leitura própria/admin; escrita só servidor
-- ----------------------------------------------------------------------------
drop policy if exists "Users can update their own chat usage" on public.chat_usage;
drop policy if exists "Users can modify their own chat usage" on public.chat_usage;
drop policy if exists "Users can read their own chat usage" on public.chat_usage;
create policy "chat_usage_select_own_or_admin" on public.chat_usage
  for select to authenticated
  using (auth.uid() = user_id or public.has_role(auth.uid(), 'admin'::public.app_role));

-- ----------------------------------------------------------------------------
-- 6. rewards: leitura própria/admin; reclamar via RPC claim_reward;
--    criar/apagar só admin
-- ----------------------------------------------------------------------------
drop policy if exists "rewards_update_own" on public.rewards;
drop policy if exists "rewards_select_own_or_admin" on public.rewards;
create policy "rewards_select_own_or_admin" on public.rewards
  for select to authenticated
  using (auth.uid() = user_id or public.has_role(auth.uid(), 'admin'::public.app_role));
drop policy if exists "rewards_admin_insert" on public.rewards;
create policy "rewards_admin_insert" on public.rewards
  for insert to authenticated
  with check (public.has_role(auth.uid(), 'admin'::public.app_role));
drop policy if exists "rewards_admin_delete" on public.rewards;
create policy "rewards_admin_delete" on public.rewards
  for delete to authenticated
  using (public.has_role(auth.uid(), 'admin'::public.app_role));

-- ----------------------------------------------------------------------------
-- 7. user_roles: só o próprio ou admin
-- ----------------------------------------------------------------------------
drop policy if exists "roles_universal_read" on public.user_roles;
drop policy if exists "roles_select_all" on public.user_roles;
drop policy if exists "roles_select_own_or_admin" on public.user_roles;
create policy "roles_select_own_or_admin" on public.user_roles
  for select to authenticated
  using (auth.uid() = user_id or public.has_role(auth.uid(), 'admin'::public.app_role));
drop policy if exists "roles_admin_all" on public.user_roles;
create policy "roles_admin_all" on public.user_roles
  for all to authenticated
  using (public.has_role(auth.uid(), 'admin'::public.app_role))
  with check (public.has_role(auth.uid(), 'admin'::public.app_role));

-- ----------------------------------------------------------------------------
-- 8. app_settings: só campaign_*; segredos fora da tabela
-- ----------------------------------------------------------------------------
alter table public.app_settings enable row level security;
drop policy if exists "Apenas administradores podem ler as configurações" on public.app_settings;
drop policy if exists "Apenas administradores podem modificar as configurações" on public.app_settings;

create policy "app_settings_campaign_select" on public.app_settings
  for select to authenticated
  using (key like 'campaign\_%');

create policy "app_settings_campaign_admin_insert" on public.app_settings
  for insert to authenticated
  with check (
    key like 'campaign\_%'
    and public.has_role(auth.uid(), 'admin'::public.app_role)
  );

create policy "app_settings_campaign_admin_update" on public.app_settings
  for update to authenticated
  using (
    key like 'campaign\_%'
    and public.has_role(auth.uid(), 'admin'::public.app_role)
  )
  with check (
    key like 'campaign\_%'
    and public.has_role(auth.uid(), 'admin'::public.app_role)
  );

create policy "app_settings_campaign_admin_delete" on public.app_settings
  for delete to authenticated
  using (
    key like 'campaign\_%'
    and public.has_role(auth.uid(), 'admin'::public.app_role)
  );

grant select, insert, update, delete on public.app_settings to authenticated;
revoke all on public.app_settings from anon;

-- Apagar segredos que viviam na tabela (já têm de estar em env do servidor,
-- ver cabeçalho). Não apaga campaign_*.
delete from public.app_settings
where key in (
  'stripe_secret_key', 'stripe_webhook_secret',
  'gemini_api_key', 'GEMINI_API_KEY', 'gemini_key', 'GEMINI_KEY',
  'GoogleGeminiApiKey', 'GROQ_API_KEY', 'groq_api_key',
  'google_play_client_email', 'google_play_private_key',
  'fcm_server_key',
  'SMTP_HOST', 'SMTP_PORT', 'SMTP_SECURE', 'SMTP_USER', 'SMTP_PASS', 'SMTP_SENDER'
);
