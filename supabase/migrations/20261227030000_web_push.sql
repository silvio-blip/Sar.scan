-- Web Push mensagem recebida: subscrição JSON em push_tokens (platform web).
-- Chaves VAPID ficam SÓ em private.ai_provider_keys (VAPID_PUBLIC_KEY /
-- VAPID_PRIVATE_KEY), nunca no repo/Vercel/cliente.
alter table public.push_tokens drop constraint if exists push_tokens_token_check;
alter table public.push_tokens add constraint push_tokens_token_check
  check (char_length(token) between 1 and 4096);
