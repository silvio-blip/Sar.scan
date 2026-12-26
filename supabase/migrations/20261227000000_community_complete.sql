-- ============================================================================
-- Sar Scan — Comunidade completa (base de dados) — 2026-12-27
-- ============================================================================
-- O QUE CRIA
--   Perfis sociais, amizades, bloqueios, denúncias, chaves de dispositivo
--   (E2EE), conversas + relay temporário de mensagens cifradas, tombstones,
--   presença temporária (60 s) com privacidade de localização, zonas seguras,
--   corridas/participantes/tracks temporários, carteira/ledger de "scans",
--   apostas entre utilizadores (escrow via RPC), sinais de chamada WebRTC,
--   tokens push, partilha de refeições.
--
-- PRIVACIDADE DE LOCALIZAÇÃO (regras do Zerox, obrigatórias)
--   * tracking_consent default FALSE: sem consentimento explícito a presença
--     é recusada (RPC publish_presence + trigger de defesa). Desligar o
--     consentimento ou pôr visibility='invisible' apaga a presença na hora.
--   * profile_privacy default 'private': privado só amigos aceites veem;
--     público qualquer autenticado vê SÓ durante atividade
--     (presence.status='running' e não expirada) e só aproximado.
--   * Exata só autorizados: amigo aceite com location_mode='exact', ou
--     participante 'joined' da mesma corrida. Estranhos: sempre aproximada
--     (~1,1 km, 2 casas decimais) e só via get_nearby_presence().
--   * safe_zones (casa/trabalho): dentro de uma zona segura a presença nunca
--     é publicada, nem exata nem aproximada (publish_presence oculta e
--     apaga qualquer presença anterior).
--   * Presença expira em 60 s (heartbeat republica). Parar a atividade
--     (status='idle' ou stop_presence()) apaga a linha: sai do mapa.
--   * Bloqueio (qualquer direção) impede ver presença/perfil/mensagens.
--   * Sem histórico público: run_tracks só próprio + participantes da
--     corrida e expira (cleanup apaga 7 dias após a corrida).
--   * A app NÃO rastreia sempre: só publica presença com consentimento e
--     durante atividade/mapa aberto (decisão do cliente, BD impõe o resto).
--
-- MENSAGENS
--   message_relay é TEMPORÁRIO: guarda só ciphertext (E2EE no cliente).
--   ack_message_relay() (só destinatário) limpa o ciphertext; o cleanup
--   apaga linhas entregues há >60 s ou expiradas. delete_message_for_everyone()
--   cria message_tombstones (sem texto) e limpa o relay. Em grupos há UMA
--   linha por mensagem (recipient_id null, unique(conversation_id, seq));
--   o ack individual só se aplica a direct — em grupo o ciphertext sai por
--   expires_at/cleanup ou delete-for-everyone. Ver docs/COMUNIDADE-BD.md.
--
-- DINHEIRO/SCANS
--   scan_wallets/scan_ledger: leitura só do próprio; escrita só
--   service_role ou RPC security definer (place/accept/settle/cancel_bet,
--   credit_scans). Cliente nunca escreve saldo diretamente.
--
-- IDEMPOTÊNCIA
--   create table/index if not exists, add column if not exists, drop policy
--   if exists antes de create policy, triggers recriados, realtime e
--   pg_cron guardados com exception. Pode correr 2x sem partir.
--
-- ANTES DE APLICAR LIVE
--   1. Backup/snapshot da BD. 2. Aplicar em staging primeiro se existir.
--   3. Confirmar extensão citext disponível (Supabase: sim).
--   4. pg_cron é opcional: sem ele, um endpoint servidor (service_role)
--      tem de chamar cleanup_community_temporaries() a cada minuto.
-- ============================================================================

create extension if not exists citext;
create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 0. Helper de updated_at (próprio, não depende de migrações antigas)
-- ----------------------------------------------------------------------------
create or replace function public.community_touch_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- Distância haversine em metros (geo simples, sem PostGIS).
create or replace function public.community_distance_m(
  p_lat1 double precision, p_lng1 double precision,
  p_lat2 double precision, p_lng2 double precision
)
returns double precision
language sql
immutable
set search_path = public
as $$
  select 6371000 * 2 * asin(sqrt(
    power(sin(radians(p_lat2 - p_lat1) / 2), 2)
    + cos(radians(p_lat1)) * cos(radians(p_lat2))
      * power(sin(radians(p_lng2 - p_lng1) / 2), 2)
  ));
$$;

-- ============================================================================
-- 1. TABELAS
-- ============================================================================

-- 1.1 Perfil social -----------------------------------------------------------
create table if not exists public.community_profiles (
  user_id          uuid primary key references public.profiles(id) on delete cascade,
  username         citext unique
                     check (username is null or username::text ~ '^[A-Za-z0-9_.]{3,30}$'),
  display_name     text check (display_name is null or char_length(display_name) <= 80),
  avatar_url       text,
  bio              text check (bio is null or char_length(bio) <= 300),
  visibility       text not null default 'friends'
                     check (visibility in ('invisible','friends','nearby','running')),
  location_mode    text not null default 'approx'
                     check (location_mode in ('exact','approx')),
  profile_privacy  text not null default 'private'
                     check (profile_privacy in ('public','private')),
  tracking_consent boolean not null default false,
  consent_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now()
);
-- Colunas de privacidade também se a tabela já existir de uma tentativa anterior.
alter table public.community_profiles
  add column if not exists profile_privacy  text not null default 'private',
  add column if not exists tracking_consent boolean not null default false,
  add column if not exists consent_at       timestamptz;
do $$
begin
  alter table public.community_profiles
    add constraint community_profiles_privacy_check
    check (profile_privacy in ('public','private'));
exception when duplicate_object then null;
end $$;

-- 1.2 Amizades ----------------------------------------------------------------
create table if not exists public.friendships (
  id           uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id) on delete cascade,
  addressee_id uuid not null references public.profiles(id) on delete cascade,
  status       text not null default 'pending'
                 check (status in ('pending','accepted','blocked')),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (requester_id <> addressee_id)
);
-- Um só registo por par, qualquer que seja a direção do pedido.
create unique index if not exists friendships_pair_unique
  on public.friendships (least(requester_id, addressee_id),
                         greatest(requester_id, addressee_id));

-- 1.3 Bloqueios ---------------------------------------------------------------
create table if not exists public.user_blocks (
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

-- 1.4 Denúncias ---------------------------------------------------------------
create table if not exists public.user_reports (
  id          uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  reported_id uuid not null references public.profiles(id) on delete cascade,
  reason      text not null check (char_length(reason) between 1 and 120),
  details     text check (details is null or char_length(details) <= 2000),
  status      text not null default 'open'
                check (status in ('open','reviewed','dismissed')),
  created_at  timestamptz not null default now(),
  check (reporter_id <> reported_id)
);

-- 1.5 Chaves públicas por dispositivo (E2EE) -----------------------------------
create table if not exists public.device_keys (
  user_id         uuid not null references public.profiles(id) on delete cascade,
  device_id       text not null check (char_length(device_id) between 1 and 128),
  public_key_jwk  jsonb not null,
  created_at      timestamptz not null default now(),
  last_seen_at    timestamptz not null default now(),
  primary key (user_id, device_id)
);

-- 1.6 Zonas seguras (casa/trabalho) — só o próprio, nunca partilhadas ---------
create table if not exists public.safe_zones (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  label      text not null default 'casa' check (char_length(label) between 1 and 60),
  lat        double precision not null check (lat between -90 and 90),
  lng        double precision not null check (lng between -180 and 180),
  radius_m   int not null default 300 check (radius_m between 50 and 5000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 1.7 Corridas (antes de conversations/bets, que as referenciam) --------------
create table if not exists public.runs (
  id           uuid primary key default gen_random_uuid(),
  creator_id   uuid not null references public.profiles(id) on delete cascade,
  title        text not null check (char_length(title) between 1 and 120),
  starts_at    timestamptz not null,
  distance_km  numeric check (distance_km is null or distance_km > 0),
  pace_sec_km  int check (pace_sec_km is null or pace_sec_km > 0),
  meet_lat     double precision check (meet_lat is null or meet_lat between -90 and 90),
  meet_lng     double precision check (meet_lng is null or meet_lng between -180 and 180),
  visibility   text not null default 'friends'
                 check (visibility in ('public','friends','private')),
  status       text not null default 'scheduled'
                 check (status in ('scheduled','live','finished','cancelled')),
  created_at   timestamptz not null default now()
);

create table if not exists public.run_participants (
  run_id          uuid not null references public.runs(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  status          text not null default 'invited'
                    check (status in ('invited','joined','declined','finished','dnf')),
  joined_at       timestamptz,
  finished_at     timestamptz,
  distance_km     numeric check (distance_km is null or distance_km >= 0),
  duration_sec    int check (duration_sec is null or duration_sec >= 0),
  avg_pace_sec_km int check (avg_pace_sec_km is null or avg_pace_sec_km > 0),
  -- Só o servidor marca gps_verified (trigger abaixo): é a base das apostas.
  gps_verified    boolean not null default false,
  primary key (run_id, user_id)
);

-- Tracks GPS temporários: só próprio + participantes, expira no cleanup.
create table if not exists public.run_tracks (
  id          uuid primary key default gen_random_uuid(),
  run_id      uuid not null references public.runs(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  lat         double precision not null check (lat between -90 and 90),
  lng         double precision not null check (lng between -180 and 180),
  recorded_at timestamptz not null default now(),
  accuracy_m  double precision check (accuracy_m is null or accuracy_m >= 0)
);

-- 1.8 Conversas e membros -----------------------------------------------------
create table if not exists public.conversations (
  id         uuid primary key default gen_random_uuid(),
  kind       text not null check (kind in ('direct','group','run')),
  title      text check (title is null or char_length(title) <= 120),
  created_by uuid not null references public.profiles(id) on delete cascade,
  run_id     uuid references public.runs(id) on delete set null,
  created_at timestamptz not null default now(),
  last_seq   bigint not null default 0 check (last_seq >= 0)
);

create table if not exists public.conversation_members (
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  user_id         uuid not null references public.profiles(id) on delete cascade,
  role            text not null default 'member' check (role in ('member','admin')),
  joined_at       timestamptz not null default now(),
  last_read_seq   bigint not null default 0 check (last_read_seq >= 0),
  primary key (conversation_id, user_id)
);

-- 1.9 Relay temporário de mensagens cifradas ----------------------------------
create table if not exists public.message_relay (
  id                    uuid primary key default gen_random_uuid(),
  conversation_id       uuid not null references public.conversations(id) on delete cascade,
  seq                   bigint not null check (seq > 0),
  sender_id             uuid not null references public.profiles(id) on delete cascade,
  recipient_id          uuid references public.profiles(id) on delete cascade,
  ciphertext            text not null default '',
  iv                    text not null default '',
  sender_public_key_jwk jsonb,
  created_at            timestamptz not null default now(),
  expires_at            timestamptz not null default (now() + interval '7 days'),
  delivered_at          timestamptz,
  unique (conversation_id, seq)
);

-- Fica só isto depois de apagar: sem texto, sem ciphertext.
create table if not exists public.message_tombstones (
  conversation_id      uuid not null references public.conversations(id) on delete cascade,
  seq                  bigint not null check (seq > 0),
  sender_id            uuid not null references public.profiles(id) on delete cascade,
  deleted_for_everyone boolean not null default true,
  deleted_at           timestamptz not null default now(),
  primary key (conversation_id, seq)
);

-- 1.10 Presença temporária (60 s) ---------------------------------------------
create table if not exists public.presence (
  user_id     uuid primary key references public.profiles(id) on delete cascade,
  lat         double precision not null check (lat between -90 and 90),
  lng         double precision not null check (lng between -180 and 180),
  approx_lat  double precision not null,
  approx_lng  double precision not null,
  heading     double precision check (heading is null or heading between 0 and 360),
  speed_mps   double precision check (speed_mps is null or speed_mps >= 0),
  pace_sec_km int check (pace_sec_km is null or pace_sec_km > 0),
  status      text not null default 'idle' check (status in ('idle','running')),
  visibility  text not null default 'friends'
                check (visibility in ('invisible','friends','nearby','running')),
  updated_at  timestamptz not null default now(),
  expires_at  timestamptz not null default (now() + interval '60 seconds')
);

-- 1.11 Carteira e ledger de scans (escrita só servidor/RPC) -------------------
create table if not exists public.scan_wallets (
  user_id    uuid primary key references public.profiles(id) on delete cascade,
  balance    int not null default 0 check (balance >= 0),
  held       int not null default 0 check (held >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.scan_ledger (
  id         uuid primary key default gen_random_uuid(),
  user_id    uuid not null references public.profiles(id) on delete cascade,
  delta      int not null,
  reason     text not null check (char_length(reason) between 1 and 80),
  ref_id     uuid,
  created_at timestamptz not null default now()
);

-- 1.12 Apostas ----------------------------------------------------------------
create table if not exists public.bets (
  id           uuid primary key default gen_random_uuid(),
  run_id       uuid not null references public.runs(id) on delete cascade,
  creator_id   uuid not null references public.profiles(id) on delete cascade,
  opponent_id  uuid references public.profiles(id) on delete set null,
  stake_scans  int not null check (stake_scans > 0),
  condition    text not null check (char_length(condition) between 1 and 500),
  status       text not null default 'open'
                 check (status in ('open','accepted','settled','cancelled','void')),
  winner_id    uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  settled_at   timestamptz
);

create table if not exists public.bet_participants (
  bet_id      uuid not null references public.bets(id) on delete cascade,
  user_id     uuid not null references public.profiles(id) on delete cascade,
  stake_scans int not null check (stake_scans > 0),
  status      text not null default 'held'
                check (status in ('held','won','lost','refunded')),
  primary key (bet_id, user_id)
);

-- 1.13 Chamadas: sinais WebRTC temporários + active_calls existente -----------
-- call_signals NÃO existia nas migrações anteriores: criar.
create table if not exists public.call_signals (
  id         uuid primary key default gen_random_uuid(),
  call_id    uuid not null,
  from_user  uuid not null references public.profiles(id) on delete cascade,
  to_user    uuid not null references public.profiles(id) on delete cascade,
  kind       text not null
               check (kind in ('offer','answer','ice','ringing','accepted','declined','ended')),
  payload    jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '2 minutes'),
  check (from_user <> to_user)
);

-- active_calls já existe (20260509201000); garantir base + colunas em falta.
create table if not exists public.active_calls (
  id          uuid primary key default gen_random_uuid(),
  caller_id   uuid references auth.users(id) on delete cascade,
  receiver_id uuid references auth.users(id) on delete cascade,
  status      text not null default 'ringing',
  created_at  timestamptz default now(),
  updated_at  timestamptz default now()
);
alter table public.active_calls
  add column if not exists ended_at   timestamptz,
  add column if not exists end_reason text;

-- 1.14 Tokens push (além de profiles.fcm_token) -------------------------------
create table if not exists public.push_tokens (
  user_id    uuid not null references public.profiles(id) on delete cascade,
  token      text not null check (char_length(token) between 1 and 512),
  platform   text not null default 'android'
               check (platform in ('android','ios','web')),
  updated_at timestamptz not null default now(),
  primary key (user_id, token)
);

-- 1.15 Partilha de refeições --------------------------------------------------
create table if not exists public.meal_shares (
  id         uuid primary key default gen_random_uuid(),
  run_id     uuid references public.runs(id) on delete set null,
  user_id    uuid not null references public.profiles(id) on delete cascade,
  food_name  text not null check (char_length(food_name) between 1 and 160),
  calories   int check (calories is null or calories >= 0),
  photo_url  text,
  created_at timestamptz not null default now()
);

-- ============================================================================
-- 2. ÍNDICES (FKs, expiração, geo simples)
-- ============================================================================
create index if not exists friendships_requester_idx on public.friendships (requester_id, status);
create index if not exists friendships_addressee_idx on public.friendships (addressee_id, status);
create index if not exists user_blocks_blocked_idx   on public.user_blocks (blocked_id);
create index if not exists user_reports_reported_idx on public.user_reports (reported_id, status);
create index if not exists user_reports_reporter_idx on public.user_reports (reporter_id, created_at desc);
create index if not exists device_keys_user_idx      on public.device_keys (user_id, last_seen_at desc);
create index if not exists safe_zones_user_idx       on public.safe_zones (user_id);
create index if not exists runs_creator_idx          on public.runs (creator_id, starts_at desc);
create index if not exists runs_starts_idx           on public.runs (starts_at) where status in ('scheduled','live');
create index if not exists runs_geo_idx              on public.runs (meet_lat, meet_lng);
create index if not exists run_participants_user_idx on public.run_participants (user_id, status);
create index if not exists run_tracks_run_user_idx   on public.run_tracks (run_id, user_id, recorded_at);
create index if not exists run_tracks_recorded_idx   on public.run_tracks (recorded_at);
create index if not exists conversations_created_idx on public.conversations (created_by);
create index if not exists conversations_run_idx     on public.conversations (run_id) where run_id is not null;
create index if not exists conv_members_user_idx     on public.conversation_members (user_id);
create index if not exists message_relay_recipient_idx on public.message_relay (recipient_id, created_at)
  where delivered_at is null;
create index if not exists message_relay_sender_idx  on public.message_relay (sender_id, created_at desc);
create index if not exists message_relay_expires_idx on public.message_relay (expires_at);
create index if not exists message_relay_delivered_idx on public.message_relay (delivered_at)
  where delivered_at is not null;
create index if not exists presence_geo_idx          on public.presence (approx_lat, approx_lng);
create index if not exists presence_expires_idx      on public.presence (expires_at);
create index if not exists scan_ledger_user_idx      on public.scan_ledger (user_id, created_at desc);
create index if not exists bets_run_idx              on public.bets (run_id, status);
create index if not exists bets_creator_idx          on public.bets (creator_id, created_at desc);
create index if not exists bets_opponent_idx         on public.bets (opponent_id) where opponent_id is not null;
create index if not exists bet_participants_user_idx on public.bet_participants (user_id, status);
create index if not exists call_signals_to_idx       on public.call_signals (to_user, created_at);
create index if not exists call_signals_call_idx     on public.call_signals (call_id, created_at);
create index if not exists call_signals_expires_idx  on public.call_signals (expires_at);
create index if not exists active_calls_caller_idx   on public.active_calls (caller_id);
create index if not exists active_calls_receiver_idx on public.active_calls (receiver_id);
create index if not exists meal_shares_user_idx      on public.meal_shares (user_id, created_at desc);
create index if not exists meal_shares_run_idx       on public.meal_shares (run_id) where run_id is not null;
create index if not exists community_profiles_visibility_idx
  on public.community_profiles (visibility, profile_privacy);

-- ============================================================================
-- 3. HELPERS (security definer, search_path fixo — evitam recursão de RLS)
-- ============================================================================

create or replace function public.community_is_blocked(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.user_blocks
    where (blocker_id = p_a and blocked_id = p_b)
       or (blocker_id = p_b and blocked_id = p_a)
  ) or exists (
    select 1 from public.friendships
    where status = 'blocked'
      and ((requester_id = p_a and addressee_id = p_b)
        or (requester_id = p_b and addressee_id = p_a))
  );
$$;

create or replace function public.community_are_friends(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.friendships
    where status = 'accepted'
      and ((requester_id = p_a and addressee_id = p_b)
        or (requester_id = p_b and addressee_id = p_a))
  ) and not public.community_is_blocked(p_a, p_b);
$$;

create or replace function public.community_is_conversation_member(p_conv uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.conversation_members
    where conversation_id = p_conv and user_id = p_user
  );
$$;

create or replace function public.community_is_conversation_admin(p_conv uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.conversation_members
    where conversation_id = p_conv and user_id = p_user and role = 'admin'
  );
$$;

create or replace function public.community_shares_conversation(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.conversation_members m1
    join public.conversation_members m2
      on m2.conversation_id = m1.conversation_id
    where m1.user_id = p_a and m2.user_id = p_b
  );
$$;

-- Mesma corrida com ambos 'joined' (ou um joined e outro finished/live).
create or replace function public.community_shares_joined_run(p_a uuid, p_b uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
    from public.run_participants r1
    join public.run_participants r2 on r2.run_id = r1.run_id
    join public.runs r on r.id = r1.run_id
    where r1.user_id = p_a and r2.user_id = p_b
      and r1.status in ('joined','finished')
      and r2.status in ('joined','finished')
      and r.status in ('scheduled','live')
  );
$$;

create or replace function public.community_is_run_participant(p_run uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.run_participants
    where run_id = p_run and user_id = p_user
      and status in ('invited','joined','finished')
  );
$$;

-- Pode o viewer ver a corrida? (pública / amigos do criador / participante / criador)
create or replace function public.community_can_see_run(p_run uuid, p_user uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.runs r
    where r.id = p_run
      and (
        r.creator_id = p_user
        or r.visibility = 'public'
        or (r.visibility = 'friends' and public.community_are_friends(r.creator_id, p_user))
        or public.community_is_run_participant(r.id, p_user)
      )
      and not public.community_is_blocked(r.creator_id, p_user)
  );
$$;

-- Dentro de alguma zona segura do próprio? (nunca expor zonas a terceiros:
-- só é chamada dentro de funções security definer / trigger do próprio.)
create or replace function public.community_in_safe_zone(
  p_user uuid, p_lat double precision, p_lng double precision
)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1 from public.safe_zones z
    where z.user_id = p_user
      and public.community_distance_m(z.lat, z.lng, p_lat, p_lng) <= z.radius_m
  );
$$;

-- Viewer pode ver presença EXATA do target?
--   próprio: sim. Amigo aceite + location_mode='exact' + visibility != invisible.
--   Mesma corrida joined: sim (grupo autorizado), se visibility != invisible.
--   Sem tracking_consent, bloqueado, invisível ou expirada: nunca.
create or replace function public.community_can_see_exact_presence(p_viewer uuid, p_target uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select p_viewer = p_target or exists (
    select 1
    from public.community_profiles cp
    join public.presence pr on pr.user_id = cp.user_id
    where cp.user_id = p_target
      and cp.tracking_consent
      and cp.visibility <> 'invisible'
      and pr.visibility <> 'invisible'
      and pr.expires_at > now()
      and not public.community_is_blocked(p_viewer, p_target)
      and not public.community_in_safe_zone(p_target, pr.lat, pr.lng)
      and (
        (cp.location_mode = 'exact' and public.community_are_friends(p_viewer, p_target))
        or public.community_shares_joined_run(p_viewer, p_target)
      )
  );
$$;

revoke execute on function public.community_is_blocked(uuid, uuid) from public, anon;
revoke execute on function public.community_are_friends(uuid, uuid) from public, anon;
revoke execute on function public.community_is_conversation_member(uuid, uuid) from public, anon;
revoke execute on function public.community_is_conversation_admin(uuid, uuid) from public, anon;
revoke execute on function public.community_shares_conversation(uuid, uuid) from public, anon;
revoke execute on function public.community_shares_joined_run(uuid, uuid) from public, anon;
revoke execute on function public.community_is_run_participant(uuid, uuid) from public, anon;
revoke execute on function public.community_can_see_run(uuid, uuid) from public, anon;
-- in_safe_zone / can_see_exact: nem authenticated direto (só RLS/RPC internos).
revoke execute on function public.community_in_safe_zone(uuid, double precision, double precision)
  from public, anon, authenticated;
revoke execute on function public.community_can_see_exact_presence(uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.community_is_blocked(uuid, uuid) to authenticated;
grant execute on function public.community_are_friends(uuid, uuid) to authenticated;
grant execute on function public.community_is_conversation_member(uuid, uuid) to authenticated;
grant execute on function public.community_is_conversation_admin(uuid, uuid) to authenticated;
grant execute on function public.community_shares_conversation(uuid, uuid) to authenticated;
grant execute on function public.community_shares_joined_run(uuid, uuid) to authenticated;
grant execute on function public.community_is_run_participant(uuid, uuid) to authenticated;
grant execute on function public.community_can_see_run(uuid, uuid) to authenticated;

-- ============================================================================
-- 4. TRIGGERS DE DEFESA
-- ============================================================================

-- updated_at
drop trigger if exists community_profiles_touch on public.community_profiles;
create trigger community_profiles_touch before update on public.community_profiles
  for each row execute function public.community_touch_updated_at();
drop trigger if exists friendships_touch on public.friendships;
create trigger friendships_touch before update on public.friendships
  for each row execute function public.community_touch_updated_at();
drop trigger if exists safe_zones_touch on public.safe_zones;
create trigger safe_zones_touch before update on public.safe_zones
  for each row execute function public.community_touch_updated_at();
drop trigger if exists scan_wallets_touch on public.scan_wallets;
create trigger scan_wallets_touch before update on public.scan_wallets
  for each row execute function public.community_touch_updated_at();
drop trigger if exists push_tokens_touch on public.push_tokens;
create trigger push_tokens_touch before update on public.push_tokens
  for each row execute function public.community_touch_updated_at();

-- Consentimento: carimba consent_at ao ligar, limpa ao desligar e apaga
-- presença de imediato se desligar consentimento ou ficar invisível.
create or replace function public.community_profile_consent_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.tracking_consent and not coalesce(old.tracking_consent, false) then
    new.consent_at = now();
  elsif not new.tracking_consent then
    new.consent_at = null;
  end if;
  if tg_op = 'UPDATE'
     and (not new.tracking_consent or new.visibility = 'invisible') then
    delete from public.presence where user_id = new.user_id;
  end if;
  return new;
end;
$$;
drop trigger if exists community_profiles_consent_guard on public.community_profiles;
create trigger community_profiles_consent_guard
  before insert or update on public.community_profiles
  for each row execute function public.community_profile_consent_guard();

-- Presença: defesa em profundidade mesmo se alguém escrever direto
-- (a escrita direta está revogada; publish_presence é o caminho normal).
-- Força approx (~1,1 km), expiração 60 s, exige consentimento, recusa zona
-- segura e visibility invisível.
create or replace function public.community_presence_guard()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_consent boolean;
  v_visibility text;
begin
  select tracking_consent, visibility into v_consent, v_visibility
  from public.community_profiles where user_id = new.user_id;
  if not coalesce(v_consent, false) then
    raise exception 'tracking_consent_required' using errcode = '42501';
  end if;
  if v_visibility = 'invisible' or new.visibility = 'invisible' then
    raise exception 'presence_invisible' using errcode = '42501';
  end if;
  if public.community_in_safe_zone(new.user_id, new.lat, new.lng) then
    raise exception 'presence_in_safe_zone' using errcode = '42501';
  end if;
  new.approx_lat = round(new.lat::numeric, 2)::double precision;
  new.approx_lng = round(new.lng::numeric, 2)::double precision;
  new.updated_at = now();
  new.expires_at = now() + interval '60 seconds';
  return new;
end;
$$;
drop trigger if exists presence_guard on public.presence;
create trigger presence_guard before insert or update on public.presence
  for each row execute function public.community_presence_guard();

-- Criar/mover uma zona segura sobre a presença atual apaga-a na hora.
create or replace function public.community_safe_zone_presence_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  delete from public.presence p
  where p.user_id = new.user_id
    and public.community_distance_m(new.lat, new.lng, p.lat, p.lng) <= new.radius_m;
  return new;
end;
$$;
drop trigger if exists safe_zones_presence_guard on public.safe_zones;
create trigger safe_zones_presence_guard
  after insert or update on public.safe_zones
  for each row execute function public.community_safe_zone_presence_guard();

-- Sinais de chamada: expiração máxima 2 minutos.
create or replace function public.community_call_signal_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if new.expires_at is null or new.expires_at > now() + interval '2 minutes' then
    new.expires_at = now() + interval '2 minutes';
  end if;
  return new;
end;
$$;
drop trigger if exists call_signals_guard on public.call_signals;
create trigger call_signals_guard before insert on public.call_signals
  for each row execute function public.community_call_signal_guard();

-- Amizades: transições válidas. Só o destinatário aceita; qualquer parte
-- pode bloquear; ninguém muda as partes do registo.
create or replace function public.community_friendship_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if tg_op = 'UPDATE' then
    if new.requester_id <> old.requester_id or new.addressee_id <> old.addressee_id then
      raise exception 'friendship_parties_immutable' using errcode = '42501';
    end if;
    if old.status = 'pending' and new.status = 'accepted'
       and auth.uid() is distinct from old.addressee_id
       and coalesce(auth.role(), '') <> 'service_role' then
      raise exception 'only_addressee_can_accept' using errcode = '42501';
    end if;
    if old.status = 'blocked' and new.status <> 'blocked'
       and coalesce(auth.role(), '') <> 'service_role' then
      raise exception 'blocked_friendship_locked' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
drop trigger if exists friendships_guard on public.friendships;
create trigger friendships_guard before update on public.friendships
  for each row execute function public.community_friendship_guard();

-- Membros de conversa: só admin muda role; ninguém muda user/conversa.
create or replace function public.community_member_guard()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if new.conversation_id <> old.conversation_id or new.user_id <> old.user_id then
    raise exception 'member_identity_immutable' using errcode = '42501';
  end if;
  if new.role <> old.role
     and not public.community_is_conversation_admin(old.conversation_id, auth.uid())
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'only_admin_changes_role' using errcode = '42501';
  end if;
  return new;
end;
$$;
drop trigger if exists conversation_members_guard on public.conversation_members;
create trigger conversation_members_guard before update on public.conversation_members
  for each row execute function public.community_member_guard();

-- Participante de corrida: cliente nunca marca gps_verified (só servidor).
create or replace function public.community_run_participant_guard()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(auth.role(), '') = 'authenticated' then
    if tg_op = 'INSERT' then
      new.gps_verified = false;
    elsif new.gps_verified and not old.gps_verified then
      new.gps_verified = false;
    end if;
  end if;
  if new.status = 'joined' and new.joined_at is null then
    new.joined_at = now();
  end if;
  if new.status in ('finished','dnf') and new.finished_at is null then
    new.finished_at = now();
  end if;
  return new;
end;
$$;
drop trigger if exists run_participants_guard on public.run_participants;
create trigger run_participants_guard before insert or update on public.run_participants
  for each row execute function public.community_run_participant_guard();

-- ============================================================================
-- 5. RLS ESTRITA
-- ============================================================================
alter table public.community_profiles   enable row level security;
alter table public.friendships          enable row level security;
alter table public.user_blocks          enable row level security;
alter table public.user_reports         enable row level security;
alter table public.device_keys          enable row level security;
alter table public.safe_zones           enable row level security;
alter table public.runs                 enable row level security;
alter table public.run_participants     enable row level security;
alter table public.run_tracks           enable row level security;
alter table public.conversations        enable row level security;
alter table public.conversation_members enable row level security;
alter table public.message_relay        enable row level security;
alter table public.message_tombstones   enable row level security;
alter table public.presence             enable row level security;
alter table public.scan_wallets         enable row level security;
alter table public.scan_ledger          enable row level security;
alter table public.bets                 enable row level security;
alter table public.bet_participants     enable row level security;
alter table public.call_signals         enable row level security;
alter table public.active_calls         enable row level security;
alter table public.push_tokens          enable row level security;
alter table public.meal_shares          enable row level security;

-- 5.1 community_profiles: próprio, amigos, ou público não-invisível.
--     Privado nunca é lido por estranhos (descoberta por username é via
--     search_community_profiles(), que devolve só campos mínimos).
drop policy if exists "community_profiles_select" on public.community_profiles;
create policy "community_profiles_select" on public.community_profiles
  for select to authenticated using (
    user_id = auth.uid()
    or (
      visibility <> 'invisible'
      and not public.community_is_blocked(auth.uid(), user_id)
      and (
        profile_privacy = 'public'
        or public.community_are_friends(auth.uid(), user_id)
      )
    )
  );
drop policy if exists "community_profiles_insert_own" on public.community_profiles;
create policy "community_profiles_insert_own" on public.community_profiles
  for insert to authenticated with check (user_id = auth.uid());
drop policy if exists "community_profiles_update_own" on public.community_profiles;
create policy "community_profiles_update_own" on public.community_profiles
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "community_profiles_delete_own" on public.community_profiles;
create policy "community_profiles_delete_own" on public.community_profiles
  for delete to authenticated using (user_id = auth.uid());

-- 5.2 friendships: só as duas partes; pedido novo só pending e sem bloqueio.
drop policy if exists "friendships_select_parties" on public.friendships;
create policy "friendships_select_parties" on public.friendships
  for select to authenticated
  using (auth.uid() in (requester_id, addressee_id));
drop policy if exists "friendships_insert_requester" on public.friendships;
create policy "friendships_insert_requester" on public.friendships
  for insert to authenticated with check (
    requester_id = auth.uid()
    and status = 'pending'
    and not public.community_is_blocked(requester_id, addressee_id)
  );
drop policy if exists "friendships_update_parties" on public.friendships;
create policy "friendships_update_parties" on public.friendships
  for update to authenticated
  using (auth.uid() in (requester_id, addressee_id))
  with check (auth.uid() in (requester_id, addressee_id));
drop policy if exists "friendships_delete_parties" on public.friendships;
create policy "friendships_delete_parties" on public.friendships
  for delete to authenticated
  using (auth.uid() in (requester_id, addressee_id));

-- 5.3 user_blocks: só o bloqueador vê/gere os seus bloqueios.
drop policy if exists "user_blocks_own" on public.user_blocks;
create policy "user_blocks_own" on public.user_blocks
  for all to authenticated
  using (blocker_id = auth.uid()) with check (blocker_id = auth.uid());

-- 5.4 user_reports: denunciante lê as suas; admin lê/gere; ninguém edita
--     a denúncia de outro.
drop policy if exists "user_reports_select" on public.user_reports;
create policy "user_reports_select" on public.user_reports
  for select to authenticated using (
    reporter_id = auth.uid()
    or public.has_role(auth.uid(), 'admin'::public.app_role)
  );
drop policy if exists "user_reports_insert_own" on public.user_reports;
create policy "user_reports_insert_own" on public.user_reports
  for insert to authenticated
  with check (reporter_id = auth.uid() and status = 'open');
drop policy if exists "user_reports_update_admin" on public.user_reports;
create policy "user_reports_update_admin" on public.user_reports
  for update to authenticated
  using (public.has_role(auth.uid(), 'admin'::public.app_role))
  with check (public.has_role(auth.uid(), 'admin'::public.app_role));
drop policy if exists "user_reports_delete" on public.user_reports;
create policy "user_reports_delete" on public.user_reports
  for delete to authenticated using (
    reporter_id = auth.uid()
    or public.has_role(auth.uid(), 'admin'::public.app_role)
  );

-- 5.5 device_keys: próprio escreve; leitura próprio/amigos/co-membros
--     (preciso para cifrar para o destinatário), nunca bloqueados.
drop policy if exists "device_keys_select" on public.device_keys;
create policy "device_keys_select" on public.device_keys
  for select to authenticated using (
    user_id = auth.uid()
    or (
      not public.community_is_blocked(auth.uid(), user_id)
      and (
        public.community_are_friends(auth.uid(), user_id)
        or public.community_shares_conversation(auth.uid(), user_id)
      )
    )
  );
drop policy if exists "device_keys_write_own" on public.device_keys;
create policy "device_keys_write_own" on public.device_keys
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 5.6 safe_zones: SÓ o próprio, sem exceção (nem amigos, nem admin via RLS).
drop policy if exists "safe_zones_own_only" on public.safe_zones;
create policy "safe_zones_own_only" on public.safe_zones
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 5.7 runs / participantes / tracks
-- Inline (não community_can_see_run): a função consulta a própria tabela
-- runs e a linha acabada de inserir ainda não é visível ao subquery,
-- o que partiria "insert ... returning id".
drop policy if exists "runs_select" on public.runs;
create policy "runs_select" on public.runs
  for select to authenticated using (
    creator_id = auth.uid()
    or (
      not public.community_is_blocked(creator_id, auth.uid())
      and (
        visibility = 'public'
        or (visibility = 'friends'
            and public.community_are_friends(creator_id, auth.uid()))
        or public.community_is_run_participant(id, auth.uid())
      )
    )
  );
drop policy if exists "runs_insert_creator" on public.runs;
create policy "runs_insert_creator" on public.runs
  for insert to authenticated with check (creator_id = auth.uid());
drop policy if exists "runs_update_creator" on public.runs;
create policy "runs_update_creator" on public.runs
  for update to authenticated
  using (creator_id = auth.uid()) with check (creator_id = auth.uid());
drop policy if exists "runs_delete_creator" on public.runs;
create policy "runs_delete_creator" on public.runs
  for delete to authenticated using (creator_id = auth.uid());

drop policy if exists "run_participants_select" on public.run_participants;
create policy "run_participants_select" on public.run_participants
  for select to authenticated using (
    user_id = auth.uid()
    or public.community_can_see_run(run_id, auth.uid())
  );
-- Entrar: próprio em corrida visível; convidar: criador da corrida.
drop policy if exists "run_participants_insert" on public.run_participants;
create policy "run_participants_insert" on public.run_participants
  for insert to authenticated with check (
    (user_id = auth.uid() and status = 'joined'
      and public.community_can_see_run(run_id, auth.uid()))
    or (status = 'invited' and exists (
      select 1 from public.runs r
      where r.id = run_id and r.creator_id = auth.uid()))
  );
drop policy if exists "run_participants_update" on public.run_participants;
create policy "run_participants_update" on public.run_participants
  for update to authenticated
  using (
    user_id = auth.uid()
    or exists (select 1 from public.runs r
               where r.id = run_id and r.creator_id = auth.uid())
  )
  with check (
    user_id = auth.uid()
    or exists (select 1 from public.runs r
               where r.id = run_id and r.creator_id = auth.uid())
  );
drop policy if exists "run_participants_delete" on public.run_participants;
create policy "run_participants_delete" on public.run_participants
  for delete to authenticated using (
    user_id = auth.uid()
    or exists (select 1 from public.runs r
               where r.id = run_id and r.creator_id = auth.uid())
  );

-- Tracks: só próprio + participantes da mesma corrida + criador. Nunca público.
drop policy if exists "run_tracks_select" on public.run_tracks;
create policy "run_tracks_select" on public.run_tracks
  for select to authenticated using (
    user_id = auth.uid()
    or (
      public.community_is_run_participant(run_id, auth.uid())
      and not public.community_is_blocked(auth.uid(), user_id)
    )
    or exists (select 1 from public.runs r
               where r.id = run_id and r.creator_id = auth.uid())
  );
drop policy if exists "run_tracks_insert_own" on public.run_tracks;
create policy "run_tracks_insert_own" on public.run_tracks
  for insert to authenticated with check (
    user_id = auth.uid()
    and public.community_is_run_participant(run_id, auth.uid())
  );
drop policy if exists "run_tracks_update_own" on public.run_tracks;
create policy "run_tracks_update_own" on public.run_tracks
  for update to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());
drop policy if exists "run_tracks_delete_own" on public.run_tracks;
create policy "run_tracks_delete_own" on public.run_tracks
  for delete to authenticated using (user_id = auth.uid());

-- 5.8 conversations / membros
drop policy if exists "conversations_select_members" on public.conversations;
create policy "conversations_select_members" on public.conversations
  for select to authenticated using (
    created_by = auth.uid()
    or public.community_is_conversation_member(id, auth.uid())
  );
drop policy if exists "conversations_insert_creator" on public.conversations;
create policy "conversations_insert_creator" on public.conversations
  for insert to authenticated with check (
    created_by = auth.uid()
    and (run_id is null or public.community_can_see_run(run_id, auth.uid()))
  );
drop policy if exists "conversations_update_admin" on public.conversations;
create policy "conversations_update_admin" on public.conversations
  for update to authenticated
  using (created_by = auth.uid()
         or public.community_is_conversation_admin(id, auth.uid()))
  with check (created_by = auth.uid()
              or public.community_is_conversation_admin(id, auth.uid()));
drop policy if exists "conversations_delete_creator" on public.conversations;
create policy "conversations_delete_creator" on public.conversations
  for delete to authenticated using (created_by = auth.uid());

drop policy if exists "conversation_members_select" on public.conversation_members;
create policy "conversation_members_select" on public.conversation_members
  for select to authenticated using (
    user_id = auth.uid()
    or public.community_is_conversation_member(conversation_id, auth.uid())
    or exists (select 1 from public.conversations c
               where c.id = conversation_id and c.created_by = auth.uid())
  );
-- Adicionar membros: criador/admin da conversa, ou o próprio a entrar na
-- conversa da sua corrida (participante joined). Ninguém entra em grupo
-- alheio por iniciativa própria.
drop policy if exists "conversation_members_insert" on public.conversation_members;
create policy "conversation_members_insert" on public.conversation_members
  for insert to authenticated with check (
    exists (select 1 from public.conversations c
            where c.id = conversation_id and c.created_by = auth.uid())
    or public.community_is_conversation_admin(conversation_id, auth.uid())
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
drop policy if exists "conversation_members_update" on public.conversation_members;
create policy "conversation_members_update" on public.conversation_members
  for update to authenticated
  using (user_id = auth.uid()
         or public.community_is_conversation_admin(conversation_id, auth.uid()))
  with check (user_id = auth.uid()
              or public.community_is_conversation_admin(conversation_id, auth.uid()));
drop policy if exists "conversation_members_delete" on public.conversation_members;
create policy "conversation_members_delete" on public.conversation_members
  for delete to authenticated using (
    user_id = auth.uid()
    or public.community_is_conversation_admin(conversation_id, auth.uid())
  );

-- 5.9 message_relay: sender/recipient/membros leem; só sender membro escreve;
--     update NÃO existe para cliente (ack é RPC). Delete só sender.
drop policy if exists "message_relay_select" on public.message_relay;
create policy "message_relay_select" on public.message_relay
  for select to authenticated using (
    sender_id = auth.uid()
    or recipient_id = auth.uid()
    or public.community_is_conversation_member(conversation_id, auth.uid())
  );
drop policy if exists "message_relay_insert_sender" on public.message_relay;
create policy "message_relay_insert_sender" on public.message_relay
  for insert to authenticated with check (
    sender_id = auth.uid()
    and char_length(ciphertext) > 0
    and public.community_is_conversation_member(conversation_id, auth.uid())
    and (
      recipient_id is null
      or (
        public.community_is_conversation_member(conversation_id, recipient_id)
        and not public.community_is_blocked(sender_id, recipient_id)
      )
    )
  );
drop policy if exists "message_relay_delete_sender" on public.message_relay;
create policy "message_relay_delete_sender" on public.message_relay
  for delete to authenticated using (sender_id = auth.uid());

-- Tombstones: membros leem; escrita só via delete_message_for_everyone().
drop policy if exists "message_tombstones_select_members" on public.message_tombstones;
create policy "message_tombstones_select_members" on public.message_tombstones
  for select to authenticated using (
    public.community_is_conversation_member(conversation_id, auth.uid())
  );

-- 5.10 presence: leitura direta SÓ próprio ou quem pode ver exata
--      (a linha tem lat/lng exatos). Estranhos/amigos-approx usam
--      get_nearby_presence(). Escrita direta revogada (publish_presence).
-- Nota: a lógica de community_can_see_exact_presence() está inline aqui de
-- propósito. Dar execute dessa função (e de community_in_safe_zone) a
-- authenticated criaria um oráculo para sondar zonas seguras alheias.
-- A parte "fora de zona segura" é garantida por invariante: publish_presence
-- e o trigger de presença recusam publicar dentro de zona, e criar/mover
-- uma zona apaga a presença que ficar dentro dela (trigger abaixo).
drop policy if exists "presence_select_exact_only" on public.presence;
create policy "presence_select_exact_only" on public.presence
  for select to authenticated using (
    user_id = auth.uid()
    or (
      visibility <> 'invisible'
      and expires_at > now()
      and not public.community_is_blocked(auth.uid(), user_id)
      and exists (
        select 1 from public.community_profiles cp
        where cp.user_id = presence.user_id
          and cp.tracking_consent
          and cp.visibility <> 'invisible'
          and (
            (cp.location_mode = 'exact'
              and public.community_are_friends(auth.uid(), presence.user_id))
            or public.community_shares_joined_run(auth.uid(), presence.user_id)
          )
      )
    )
  );

-- 5.11 wallets/ledger: leitura própria; escrita nenhuma para cliente.
drop policy if exists "scan_wallets_select_own" on public.scan_wallets;
create policy "scan_wallets_select_own" on public.scan_wallets
  for select to authenticated using (user_id = auth.uid());
drop policy if exists "scan_ledger_select_own" on public.scan_ledger;
create policy "scan_ledger_select_own" on public.scan_ledger
  for select to authenticated using (user_id = auth.uid());

-- 5.12 bets: leitura das partes / quem vê a corrida; escrita só via RPC.
drop policy if exists "bets_select" on public.bets;
create policy "bets_select" on public.bets
  for select to authenticated using (
    creator_id = auth.uid()
    or opponent_id = auth.uid()
    or public.community_can_see_run(run_id, auth.uid())
  );
drop policy if exists "bet_participants_select" on public.bet_participants;
create policy "bet_participants_select" on public.bet_participants
  for select to authenticated using (
    user_id = auth.uid()
    or exists (select 1 from public.bets b
               where b.id = bet_id
                 and (b.creator_id = auth.uid() or b.opponent_id = auth.uid()))
  );

-- 5.13 call_signals: só remetente/destinatário; sem bloqueio entre ambos.
drop policy if exists "call_signals_select_parties" on public.call_signals;
create policy "call_signals_select_parties" on public.call_signals
  for select to authenticated
  using (auth.uid() in (from_user, to_user) and expires_at > now());
drop policy if exists "call_signals_insert_sender" on public.call_signals;
create policy "call_signals_insert_sender" on public.call_signals
  for insert to authenticated with check (
    from_user = auth.uid()
    and not public.community_is_blocked(from_user, to_user)
  );
drop policy if exists "call_signals_delete_parties" on public.call_signals;
create policy "call_signals_delete_parties" on public.call_signals
  for delete to authenticated using (auth.uid() in (from_user, to_user));

-- active_calls: manter âmbito das policies antigas, nomes próprios novos.
drop policy if exists "active_calls_select_parties" on public.active_calls;
create policy "active_calls_select_parties" on public.active_calls
  for select to authenticated using (auth.uid() in (caller_id, receiver_id));
drop policy if exists "active_calls_insert_caller" on public.active_calls;
create policy "active_calls_insert_caller" on public.active_calls
  for insert to authenticated with check (
    caller_id = auth.uid()
    and not public.community_is_blocked(caller_id, receiver_id)
  );
drop policy if exists "active_calls_update_parties" on public.active_calls;
create policy "active_calls_update_parties" on public.active_calls
  for update to authenticated
  using (auth.uid() in (caller_id, receiver_id))
  with check (auth.uid() in (caller_id, receiver_id));
drop policy if exists "active_calls_delete_parties" on public.active_calls;
create policy "active_calls_delete_parties" on public.active_calls
  for delete to authenticated using (auth.uid() in (caller_id, receiver_id));

-- 5.14 push_tokens: só o próprio (servidor lê via service_role).
drop policy if exists "push_tokens_own" on public.push_tokens;
create policy "push_tokens_own" on public.push_tokens
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 5.15 meal_shares: próprio, amigos, participantes da corrida associada.
drop policy if exists "meal_shares_select" on public.meal_shares;
create policy "meal_shares_select" on public.meal_shares
  for select to authenticated using (
    user_id = auth.uid()
    or (
      not public.community_is_blocked(auth.uid(), user_id)
      and (
        public.community_are_friends(auth.uid(), user_id)
        or (run_id is not null
            and public.community_is_run_participant(run_id, auth.uid()))
      )
    )
  );
drop policy if exists "meal_shares_write_own" on public.meal_shares;
create policy "meal_shares_write_own" on public.meal_shares
  for all to authenticated
  using (user_id = auth.uid()) with check (user_id = auth.uid());

-- 5.16 Grants: anon nada; authenticated conforme RLS; tabelas só-RPC sem
--      grant de escrita (defesa além da ausência de policy).
revoke all on public.community_profiles, public.friendships, public.user_blocks,
  public.user_reports, public.device_keys, public.safe_zones, public.runs,
  public.run_participants, public.run_tracks, public.conversations,
  public.conversation_members, public.message_relay, public.message_tombstones,
  public.presence, public.scan_wallets, public.scan_ledger, public.bets,
  public.bet_participants, public.call_signals, public.active_calls,
  public.push_tokens, public.meal_shares
  from anon, public;

grant select, insert, update, delete on
  public.community_profiles, public.friendships, public.user_blocks,
  public.user_reports, public.device_keys, public.safe_zones, public.runs,
  public.run_participants, public.run_tracks, public.conversations,
  public.conversation_members, public.call_signals, public.active_calls,
  public.push_tokens, public.meal_shares
  to authenticated;

grant select, insert, delete on public.message_relay to authenticated;
grant select on public.message_tombstones, public.presence,
  public.scan_wallets, public.scan_ledger, public.bets,
  public.bet_participants
  to authenticated;

-- ============================================================================
-- 6. RPCs — presença/privacidade
-- ============================================================================

-- Descoberta mínima por username/nome (sem localização, sem bio).
-- Perfis invisíveis e bloqueados nunca aparecem.
create or replace function public.search_community_profiles(p_query text)
returns table (
  user_id uuid, username text, display_name text, avatar_url text,
  profile_privacy text
)
language sql stable security definer set search_path = public as $$
  select cp.user_id, cp.username::text, cp.display_name, cp.avatar_url,
         cp.profile_privacy
  from public.community_profiles cp
  where auth.uid() is not null
    and cp.user_id <> auth.uid()
    and cp.visibility <> 'invisible'
    and not public.community_is_blocked(auth.uid(), cp.user_id)
    and char_length(trim(coalesce(p_query, ''))) >= 2
    and (
      cp.username::text ilike '%' || trim(p_query) || '%'
      or cp.display_name ilike '%' || trim(p_query) || '%'
    )
  order by cp.username::text nulls last
  limit 20;
$$;

-- Publicar presença: ÚNICO caminho de escrita.
-- Devolve true se publicou; false se ocultou (sem consentimento, invisível,
-- dentro de zona segura, ou status idle = parar atividade sai do mapa).
-- Nunca lança erro por privacidade, para a app não entrar em loop; lança
-- apenas por coordenadas inválidas / sem sessão.
create or replace function public.publish_presence(
  p_lat double precision,
  p_lng double precision,
  p_status text default 'running',
  p_visibility text default null,
  p_heading double precision default null,
  p_speed_mps double precision default null,
  p_pace_sec_km int default null
)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_profile public.community_profiles%rowtype;
  v_visibility text;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_lat is null or p_lng is null
     or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'invalid_coordinates' using errcode = '22023';
  end if;
  if p_status not in ('idle','running') then
    raise exception 'invalid_status' using errcode = '22023';
  end if;

  -- Parar atividade: sai do mapa imediatamente.
  if p_status = 'idle' then
    delete from public.presence where user_id = v_user;
    return false;
  end if;

  select * into v_profile
  from public.community_profiles where user_id = v_user;

  v_visibility := coalesce(p_visibility, v_profile.visibility, 'friends');
  if v_visibility not in ('invisible','friends','nearby','running') then
    raise exception 'invalid_visibility' using errcode = '22023';
  end if;

  -- Sem consentimento explícito / invisível / zona segura: oculta e apaga
  -- qualquer presença anterior. Nunca publica exata nem aproximada.
  if v_profile.user_id is null
     or not v_profile.tracking_consent
     or v_profile.visibility = 'invisible'
     or v_visibility = 'invisible'
     or public.community_in_safe_zone(v_user, p_lat, p_lng) then
    delete from public.presence where user_id = v_user;
    return false;
  end if;

  insert into public.presence (
    user_id, lat, lng, approx_lat, approx_lng, heading, speed_mps,
    pace_sec_km, status, visibility, updated_at, expires_at
  ) values (
    v_user, p_lat, p_lng,
    round(p_lat::numeric, 2)::double precision,
    round(p_lng::numeric, 2)::double precision,
    p_heading, p_speed_mps, p_pace_sec_km, p_status, v_visibility,
    now(), now() + interval '60 seconds'
  )
  on conflict (user_id) do update set
    lat = excluded.lat,
    lng = excluded.lng,
    approx_lat = excluded.approx_lat,
    approx_lng = excluded.approx_lng,
    heading = excluded.heading,
    speed_mps = excluded.speed_mps,
    pace_sec_km = excluded.pace_sec_km,
    status = excluded.status,
    visibility = excluded.visibility,
    updated_at = now(),
    expires_at = now() + interval '60 seconds';

  return true;
end;
$$;

-- Sair do mapa já (parar atividade / fechar mapa / desligar localização).
create or replace function public.stop_presence()
returns boolean
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  delete from public.presence where user_id = auth.uid();
  return true;
end;
$$;

-- Quem está perto, com privacidade aplicada no servidor:
--   * amigo aceite: vê (exata só se location_mode='exact', senão aproximada)
--   * mesma corrida joined: exata (grupo autorizado)
--   * estranho: SÓ perfil público + status='running' + visibility
--     nearby/running, e sempre aproximada
--   * privado para estranhos, invisível, sem consentimento, bloqueado,
--     expirada ou dentro de zona segura: nunca aparece
create or replace function public.get_nearby_presence(
  p_lat double precision,
  p_lng double precision,
  p_radius_km double precision default 5
)
returns table (
  user_id uuid, username text, display_name text, avatar_url text,
  lat double precision, lng double precision, is_exact boolean,
  heading double precision, speed_mps double precision,
  pace_sec_km int, status text, visibility text,
  distance_m double precision, updated_at timestamptz
)
language sql stable security definer set search_path = public as $$
  select
    pr.user_id,
    cp.username::text,
    cp.display_name,
    cp.avatar_url,
    case when exact.ok then pr.lat else pr.approx_lat end,
    case when exact.ok then pr.lng else pr.approx_lng end,
    exact.ok,
    pr.heading, pr.speed_mps, pr.pace_sec_km, pr.status, pr.visibility,
    public.community_distance_m(
      p_lat, p_lng,
      case when exact.ok then pr.lat else pr.approx_lat end,
      case when exact.ok then pr.lng else pr.approx_lng end
    ),
    pr.updated_at
  from public.presence pr
  join public.community_profiles cp on cp.user_id = pr.user_id
  cross join lateral (
    select public.community_can_see_exact_presence(auth.uid(), pr.user_id) as ok
  ) exact
  where auth.uid() is not null
    and pr.user_id <> auth.uid()
    and pr.expires_at > now()
    and cp.tracking_consent
    and cp.visibility <> 'invisible'
    and pr.visibility <> 'invisible'
    and not public.community_is_blocked(auth.uid(), pr.user_id)
    and not public.community_in_safe_zone(pr.user_id, pr.lat, pr.lng)
    and public.community_distance_m(p_lat, p_lng, pr.approx_lat, pr.approx_lng)
        <= least(greatest(coalesce(p_radius_km, 5), 0.1), 50) * 1000
    and (
      public.community_are_friends(auth.uid(), pr.user_id)
      or public.community_shares_joined_run(auth.uid(), pr.user_id)
      or (
        cp.profile_privacy = 'public'
        and pr.status = 'running'
        and pr.visibility in ('nearby','running')
      )
    )
  order by 13 asc
  limit 200;
$$;

-- ============================================================================
-- 7. RPCs — mensagens (seq atómico, ack apaga ciphertext, apagar p/ todos)
-- ============================================================================

create or replace function public.next_message_seq(p_conversation_id uuid)
returns bigint
language plpgsql security definer set search_path = public as $$
declare
  v_seq bigint;
begin
  if coalesce(auth.role(), '') <> 'service_role'
     and not public.community_is_conversation_member(p_conversation_id, auth.uid()) then
    raise exception 'not_conversation_member' using errcode = '42501';
  end if;
  update public.conversations
     set last_seq = last_seq + 1
   where id = p_conversation_id
   returning last_seq into v_seq;
  if v_seq is null then
    raise exception 'conversation_not_found' using errcode = 'P0002';
  end if;
  return v_seq;
end;
$$;

-- Só o destinatário confirma; ciphertext e iv são apagados de imediato.
-- A linha vazia fica até ao cleanup (>60 s) para o sender saber que entregou.
create or replace function public.ack_message_relay(p_id uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_rows int;
begin
  update public.message_relay
     set delivered_at = coalesce(delivered_at, now()),
         ciphertext = '',
         iv = ''
   where id = p_id
     and recipient_id = auth.uid();
  get diagnostics v_rows = row_count;
  return v_rows > 0;
end;
$$;

-- Só o sender. Cria tombstone (sem texto) e apaga a linha do relay.
-- Se o relay já foi limpo pelo cleanup, devolve false (sem prova de autoria
-- na BD; o cliente mantém o tombstone local).
create or replace function public.delete_message_for_everyone(
  p_conversation_id uuid, p_seq bigint
)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_sender uuid;
begin
  select sender_id into v_sender
  from public.message_relay
  where conversation_id = p_conversation_id and seq = p_seq;

  if v_sender is null then
    select sender_id into v_sender
    from public.message_tombstones
    where conversation_id = p_conversation_id and seq = p_seq;
  end if;

  if v_sender is null or v_sender <> auth.uid() then
    return false;
  end if;

  insert into public.message_tombstones (
    conversation_id, seq, sender_id, deleted_for_everyone, deleted_at
  ) values (p_conversation_id, p_seq, auth.uid(), true, now())
  on conflict (conversation_id, seq) do update
    set deleted_for_everyone = true, deleted_at = now();

  delete from public.message_relay
  where conversation_id = p_conversation_id and seq = p_seq;

  return true;
end;
$$;

-- ============================================================================
-- 8. Cleanup de temporários (cron/servidor, nunca cliente)
-- ============================================================================
create or replace function public.cleanup_community_temporaries()
returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_relay int; v_presence int; v_signals int; v_tracks int;
begin
  -- Relay: expirado ou entregue há mais de 60 s (ciphertext já apagado no ack).
  delete from public.message_relay
  where expires_at <= now()
     or (delivered_at is not null and delivered_at <= now() - interval '60 seconds');
  get diagnostics v_relay = row_count;

  delete from public.presence where expires_at <= now();
  get diagnostics v_presence = row_count;

  delete from public.call_signals where expires_at <= now();
  get diagnostics v_signals = row_count;

  -- Tracks: 7 dias após a corrida; rede de segurança aos 30 dias do registo.
  delete from public.run_tracks t
  using public.runs r
  where r.id = t.run_id
    and (r.starts_at <= now() - interval '7 days'
         or t.recorded_at <= now() - interval '30 days');
  get diagnostics v_tracks = row_count;

  return jsonb_build_object(
    'message_relay', v_relay,
    'presence', v_presence,
    'call_signals', v_signals,
    'run_tracks', v_tracks
  );
end;
$$;

-- ============================================================================
-- 9. RPCs — scans e apostas (escrow no servidor)
-- ============================================================================

-- Garantir carteira (saldo 0) do próprio. Não credita nada.
create or replace function public.ensure_scan_wallet()
returns table (balance int, held int)
language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  insert into public.scan_wallets (user_id) values (auth.uid())
  on conflict (user_id) do nothing;
  return query
    select w.balance, w.held from public.scan_wallets w
    where w.user_id = auth.uid();
end;
$$;

-- Creditar/debitar scans: SÓ service_role (recompensas, compras, ajustes).
create or replace function public.credit_scans(
  p_user_id uuid, p_delta int, p_reason text, p_ref_id uuid default null
)
returns int
language plpgsql security definer set search_path = public as $$
declare
  v_balance int;
begin
  if coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'service_role_only' using errcode = '42501';
  end if;
  insert into public.scan_wallets (user_id) values (p_user_id)
  on conflict (user_id) do nothing;
  update public.scan_wallets
     set balance = balance + p_delta
   where user_id = p_user_id
     and balance + p_delta >= 0
   returning balance into v_balance;
  if v_balance is null then
    raise exception 'insufficient_balance' using errcode = '23514';
  end if;
  insert into public.scan_ledger (user_id, delta, reason, ref_id)
  values (p_user_id, p_delta, p_reason, p_ref_id);
  return v_balance;
end;
$$;

-- Criar aposta: valida saldo no servidor, move stake balance -> held.
create or replace function public.place_bet(
  p_run_id uuid, p_stake_scans int, p_condition text
)
returns uuid
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_bet uuid;
  v_run_status text;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  if p_stake_scans is null or p_stake_scans <= 0 then
    raise exception 'invalid_stake' using errcode = '22023';
  end if;
  select status into v_run_status from public.runs where id = p_run_id;
  if v_run_status is null then
    raise exception 'run_not_found' using errcode = 'P0002';
  end if;
  if v_run_status in ('finished','cancelled') then
    raise exception 'run_closed' using errcode = '23514';
  end if;
  if not public.community_can_see_run(p_run_id, v_user) then
    raise exception 'run_not_visible' using errcode = '42501';
  end if;

  insert into public.scan_wallets (user_id) values (v_user)
  on conflict (user_id) do nothing;
  update public.scan_wallets
     set balance = balance - p_stake_scans,
         held = held + p_stake_scans
   where user_id = v_user and balance >= p_stake_scans;
  if not found then
    raise exception 'insufficient_balance' using errcode = '23514';
  end if;

  insert into public.bets (run_id, creator_id, stake_scans, condition)
  values (p_run_id, v_user, p_stake_scans, p_condition)
  returning id into v_bet;

  insert into public.bet_participants (bet_id, user_id, stake_scans, status)
  values (v_bet, v_user, p_stake_scans, 'held');
  insert into public.scan_ledger (user_id, delta, reason, ref_id)
  values (v_user, -p_stake_scans, 'bet_hold', v_bet);

  return v_bet;
end;
$$;

-- Aceitar aposta aberta: mesmo stake, balance -> held do oponente.
create or replace function public.accept_bet(p_bet_id uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_user uuid := auth.uid();
  v_bet public.bets%rowtype;
  v_run_status text;
begin
  if v_user is null then
    raise exception 'not_authenticated' using errcode = '42501';
  end if;
  select * into v_bet from public.bets where id = p_bet_id for update;
  if v_bet.id is null then
    raise exception 'bet_not_found' using errcode = 'P0002';
  end if;
  if v_bet.status <> 'open' or v_bet.opponent_id is not null then
    raise exception 'bet_not_open' using errcode = '23514';
  end if;
  if v_bet.creator_id = v_user then
    raise exception 'cannot_accept_own_bet' using errcode = '23514';
  end if;
  if public.community_is_blocked(v_bet.creator_id, v_user) then
    raise exception 'blocked' using errcode = '42501';
  end if;
  select status into v_run_status from public.runs where id = v_bet.run_id;
  if v_run_status in ('finished','cancelled') then
    raise exception 'run_closed' using errcode = '23514';
  end if;

  insert into public.scan_wallets (user_id) values (v_user)
  on conflict (user_id) do nothing;
  update public.scan_wallets
     set balance = balance - v_bet.stake_scans,
         held = held + v_bet.stake_scans
   where user_id = v_user and balance >= v_bet.stake_scans;
  if not found then
    raise exception 'insufficient_balance' using errcode = '23514';
  end if;

  update public.bets
     set opponent_id = v_user, status = 'accepted'
   where id = p_bet_id;
  insert into public.bet_participants (bet_id, user_id, stake_scans, status)
  values (p_bet_id, v_user, v_bet.stake_scans, 'held');
  insert into public.scan_ledger (user_id, delta, reason, ref_id)
  values (v_user, -v_bet.stake_scans, 'bet_hold', p_bet_id);

  return true;
end;
$$;

-- Liquidar: só criador ou servidor, e o vencedor tem de ter gps_verified
-- nessa corrida (marcado pelo servidor, nunca pelo cliente).
-- Paga o pote inteiro ao vencedor via ledger; liberta o held de todos.
create or replace function public.settle_bet(p_bet_id uuid, p_winner_id uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_bet public.bets%rowtype;
  v_pot int;
  r record;
begin
  select * into v_bet from public.bets where id = p_bet_id for update;
  if v_bet.id is null then
    raise exception 'bet_not_found' using errcode = 'P0002';
  end if;
  if coalesce(auth.role(), '') <> 'service_role'
     and auth.uid() is distinct from v_bet.creator_id then
    raise exception 'only_creator_or_server_settles' using errcode = '42501';
  end if;
  if v_bet.status <> 'accepted' then
    raise exception 'bet_not_accepted' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.bet_participants
    where bet_id = p_bet_id and user_id = p_winner_id and status = 'held'
  ) then
    raise exception 'winner_not_participant' using errcode = '23514';
  end if;
  if not exists (
    select 1 from public.run_participants
    where run_id = v_bet.run_id and user_id = p_winner_id and gps_verified
  ) then
    raise exception 'winner_not_gps_verified' using errcode = '23514';
  end if;

  select coalesce(sum(stake_scans), 0) into v_pot
  from public.bet_participants
  where bet_id = p_bet_id and status = 'held';

  for r in
    select user_id, stake_scans from public.bet_participants
    where bet_id = p_bet_id and status = 'held'
    order by user_id
  loop
    update public.scan_wallets
       set held = held - r.stake_scans,
           balance = balance + case when r.user_id = p_winner_id then v_pot else 0 end
     where user_id = r.user_id and held >= r.stake_scans;
    if not found then
      raise exception 'held_balance_inconsistent' using errcode = '23514';
    end if;
    insert into public.scan_ledger (user_id, delta, reason, ref_id)
    values (
      r.user_id,
      case when r.user_id = p_winner_id then v_pot else 0 end,
      case when r.user_id = p_winner_id then 'bet_win' else 'bet_lost' end,
      p_bet_id
    );
  end loop;

  update public.bet_participants
     set status = case when user_id = p_winner_id then 'won' else 'lost' end
   where bet_id = p_bet_id and status = 'held';
  update public.bets
     set status = 'settled', winner_id = p_winner_id, settled_at = now()
   where id = p_bet_id;

  return true;
end;
$$;

-- Cancelar e reembolsar: criador só enquanto open; depois de accepted só
-- servidor (evita cancelar quando se está a perder).
create or replace function public.cancel_bet(p_bet_id uuid)
returns boolean
language plpgsql security definer set search_path = public as $$
declare
  v_bet public.bets%rowtype;
  r record;
begin
  select * into v_bet from public.bets where id = p_bet_id for update;
  if v_bet.id is null then
    raise exception 'bet_not_found' using errcode = 'P0002';
  end if;
  if v_bet.status not in ('open','accepted') then
    raise exception 'bet_not_cancellable' using errcode = '23514';
  end if;
  if coalesce(auth.role(), '') <> 'service_role' then
    if auth.uid() is distinct from v_bet.creator_id or v_bet.status <> 'open' then
      raise exception 'only_creator_cancels_open_bet' using errcode = '42501';
    end if;
  end if;

  for r in
    select user_id, stake_scans from public.bet_participants
    where bet_id = p_bet_id and status = 'held'
    order by user_id
  loop
    update public.scan_wallets
       set held = held - r.stake_scans,
           balance = balance + r.stake_scans
     where user_id = r.user_id and held >= r.stake_scans;
    if not found then
      raise exception 'held_balance_inconsistent' using errcode = '23514';
    end if;
    insert into public.scan_ledger (user_id, delta, reason, ref_id)
    values (r.user_id, r.stake_scans, 'bet_refund', p_bet_id);
  end loop;

  update public.bet_participants set status = 'refunded'
   where bet_id = p_bet_id and status = 'held';
  update public.bets set status = 'cancelled', settled_at = now()
   where id = p_bet_id;

  return true;
end;
$$;

-- Permissões das RPCs
revoke execute on function public.search_community_profiles(text) from public, anon;
revoke execute on function public.publish_presence(double precision, double precision, text, text, double precision, double precision, int) from public, anon;
revoke execute on function public.stop_presence() from public, anon;
revoke execute on function public.get_nearby_presence(double precision, double precision, double precision) from public, anon;
revoke execute on function public.next_message_seq(uuid) from public, anon;
revoke execute on function public.ack_message_relay(uuid) from public, anon;
revoke execute on function public.delete_message_for_everyone(uuid, bigint) from public, anon;
revoke execute on function public.ensure_scan_wallet() from public, anon;
revoke execute on function public.place_bet(uuid, int, text) from public, anon;
revoke execute on function public.accept_bet(uuid) from public, anon;
revoke execute on function public.settle_bet(uuid, uuid) from public, anon;
revoke execute on function public.cancel_bet(uuid) from public, anon;
grant execute on function public.search_community_profiles(text) to authenticated;
grant execute on function public.publish_presence(double precision, double precision, text, text, double precision, double precision, int) to authenticated;
grant execute on function public.stop_presence() to authenticated;
grant execute on function public.get_nearby_presence(double precision, double precision, double precision) to authenticated;
grant execute on function public.next_message_seq(uuid) to authenticated;
grant execute on function public.ack_message_relay(uuid) to authenticated;
grant execute on function public.delete_message_for_everyone(uuid, bigint) to authenticated;
grant execute on function public.ensure_scan_wallet() to authenticated;
grant execute on function public.place_bet(uuid, int, text) to authenticated;
grant execute on function public.accept_bet(uuid) to authenticated;
grant execute on function public.settle_bet(uuid, uuid) to authenticated;
grant execute on function public.cancel_bet(uuid) to authenticated;

-- Só servidor:
revoke execute on function public.cleanup_community_temporaries()
  from public, anon, authenticated;
revoke execute on function public.credit_scans(uuid, int, text, uuid)
  from public, anon, authenticated;
grant execute on function public.cleanup_community_temporaries() to service_role;
grant execute on function public.credit_scans(uuid, int, text, uuid) to service_role;

-- ============================================================================
-- 10. Realtime (guardado: correr 2x ou sem publication não parte)
--     replica identity full nas tabelas onde o cliente precisa de DELETE/
--     UPDATE completo (sair do mapa, ciphertext apagado, tombstone).
-- ============================================================================
alter table public.presence           replica identity full;
alter table public.message_relay      replica identity full;
alter table public.message_tombstones replica identity full;
alter table public.friendships        replica identity full;
alter table public.call_signals       replica identity full;

do $$
declare
  t text;
begin
  foreach t in array array[
    'presence','message_relay','message_tombstones','friendships',
    'runs','run_participants','call_signals'
  ] loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception
      when duplicate_object then null;   -- já estava na publication
      when undefined_object then null;   -- publication não existe (fora do Supabase)
    end;
  end loop;
end $$;

-- ============================================================================
-- 11. pg_cron opcional: cleanup a cada minuto.
--     Se pg_cron não estiver instalado/ativado, ignora em silêncio — nesse
--     caso um endpoint servidor (service_role) chama
--     cleanup_community_temporaries() a cada minuto. Equivalente manual:
--       select cron.schedule('community-cleanup', '* * * * *',
--         $$select public.cleanup_community_temporaries()$$);
-- ============================================================================
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    begin
      perform cron.schedule(
        'community-cleanup',
        '* * * * *',
        'select public.cleanup_community_temporaries()'
      );
    exception when others then
      raise notice 'pg_cron presente mas agendamento falhou: %', sqlerrm;
    end;
  else
    raise notice 'pg_cron não instalado: cleanup fica para endpoint servidor (service_role) a cada minuto.';
  end if;
end $$;
