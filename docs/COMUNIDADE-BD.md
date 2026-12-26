# Comunidade — Base de Dados

Migração: `supabase/migrations/20261227000000_community_complete.sql`
(idempotente: pode correr 2x; realtime e pg_cron guardados com `exception`).

Estado: **escrita e testada localmente, ainda NÃO aplicada na BD live.**
Teste local: Postgres descartável com stubs de `auth`/roles do Supabase;
migração correu 2x e passaram os cenários de privacidade, mensagens e
apostas descritos no fim. Nota: o Postgres local não trazia a extensão
`citext`, por isso no teste ela foi substituída por `text` (no Supabase
`citext` existe; `username` fica case-insensitive).

## Tabelas (schema `public`, FKs de utilizador → `profiles(id)`)

| Tabela | Para quê | Notas |
|---|---|---|
| `community_profiles` | Perfil social | PK `user_id`; `username citext unique`; `visibility` ∈ invisible/friends/nearby/running (default `friends`); `location_mode` ∈ exact/approx (default `approx`); `profile_privacy` ∈ public/private (default **`private`**); `tracking_consent` bool default **false** + `consent_at` |
| `friendships` | Amizades | `requester_id`, `addressee_id`, `status` ∈ pending/accepted/blocked; unique do par ordenado (`least/greatest`); check partes diferentes |
| `user_blocks` | Bloqueios | PK par (blocker, blocked) |
| `user_reports` | Denúncias | `reason`, `details`, `status` ∈ open/reviewed/dismissed; admin lê/gere |
| `device_keys` | Chaves públicas E2EE | PK (user, device_id), `public_key_jwk jsonb`, `last_seen_at` |
| `safe_zones` | Zonas seguras casa/trabalho | `label`, `lat`, `lng`, `radius_m` default 300 (50–5000); RLS só o próprio, sem exceção |
| `conversations` | Conversas | `kind` ∈ direct/group/run, `title`, `created_by`, `run_id` nullable, `last_seq bigint` |
| `conversation_members` | Membros | PK par, `role` ∈ member/admin, `last_read_seq bigint` |
| `message_relay` | Relay **temporário** cifrado | `seq`, `sender_id`, `recipient_id` nullable, `ciphertext`, `iv`, `sender_public_key_jwk`, `expires_at` (default +7d), `delivered_at`; unique (conversation, seq) |
| `message_tombstones` | Apagado p/ todos | PK (conversation, seq), `sender_id`, `deleted_for_everyone`, `deleted_at`. **Sem texto.** |
| `presence` | Presença **temporária 60 s** | PK user; `lat/lng` exatos, `approx_lat/lng` (~1,1 km), `heading`, `speed_mps`, `pace_sec_km`, `status` ∈ idle/running, `visibility`, `expires_at` |
| `runs` | Corridas | `creator_id`, `title`, `starts_at`, `distance_km`, `pace_sec_km`, `meet_lat/lng`, `visibility` ∈ public/friends/private, `status` ∈ scheduled/live/finished/cancelled |
| `run_participants` | Participantes | PK par, `status` ∈ invited/joined/declined/finished/dnf, resultados, `gps_verified` (só servidor marca) |
| `run_tracks` | GPS temporário | `lat/lng/recorded_at/accuracy_m`; só próprio+participantes; cleanup apaga 7 dias após a corrida |
| `scan_wallets` | Saldo de scans | PK user, `balance ≥ 0`, `held ≥ 0` (escrow). Escrita só servidor/RPC |
| `scan_ledger` | Movimentos | `delta`, `reason`, `ref_id`. Só servidor escreve |
| `bets` | Apostas | `run_id`, `creator_id`, `opponent_id`, `stake_scans > 0`, `condition`, `status` ∈ open/accepted/settled/cancelled/void, `winner_id`, `settled_at`. Escrita só via RPC |
| `bet_participants` | Lados da aposta | PK par, `stake_scans`, `status` ∈ held/won/lost/refunded |
| `call_signals` | Sinalização WebRTC temporária | **Não existia** nas migrações anteriores — criada. `call_id`, `from_user`, `to_user`, `kind` ∈ offer/answer/ice/ringing/accepted/declined/ended, `payload jsonb`, `expires_at` máx. +2 min |
| `active_calls` | Chamadas (já existia) | Acrescentadas `ended_at`, `end_reason`; policies novas no mesmo âmbito |
| `push_tokens` | Tokens push por dispositivo | PK (user, token), `platform` ∈ android/ios/web. Complementa `profiles.fcm_token` (não o substitui) |
| `meal_shares` | Partilha de refeições | `run_id` nullable, `food_name`, `calories`, `photo_url` |

Índices: todas as FKs relevantes, expiração (`expires_at`), geo simples
(`approx_lat/approx_lng`, `meet_lat/meet_lng`) — sem PostGIS, distância por
haversine em `community_distance_m()`.

Realtime (`supabase_realtime`, guardado): `presence`, `message_relay`,
`message_tombstones`, `friendships`, `runs`, `run_participants`,
`call_signals` (+ `active_calls` já lá estava). `replica identity full` em
presence/relay/tombstones/friendships/call_signals para o cliente receber
DELETE/UPDATE completos (sair do mapa, ciphertext apagado).

## Privacidade de localização (obrigatório)

1. **Consentimento explícito**: `tracking_consent` default `false`. Sem
   consentimento, `publish_presence()` devolve `false` e não grava nada;
   um trigger recusa qualquer escrita direta. Desligar o consentimento ou
   pôr `visibility='invisible'` **apaga a presença de imediato** (trigger).
   `consent_at` é carimbado ao ligar e limpo ao desligar.
2. **Público/privado**: `profile_privacy` default `private`.
   - Privado: só amigos aceites veem presença.
   - Público: qualquer autenticado vê **só durante atividade**
     (`status='running'` e não expirada) e **só aproximado**.
3. **Exata só autorizados**: amigo aceite **e** `location_mode='exact'`, ou
   participante `joined` da mesma corrida (grupo autorizado). Todos os
   outros: aproximada (~1,1 km, 2 casas decimais) e só via
   `get_nearby_presence()` — a leitura direta da tabela `presence` (que tem
   lat/lng exatos) está limitada por RLS a próprio + quem pode ver exata.
4. **Zonas seguras**: dentro de uma `safe_zones` do próprio, a presença
   nunca é publicada, nem exata nem aproximada. `publish_presence()`
   devolve `false` e apaga presença anterior. Criar/mover uma zona sobre a
   presença atual também a apaga (trigger). Zonas são RLS só-próprio e as
   funções internas que as consultam **não** têm execute para
   `authenticated` (sem oráculo de sondagem).
5. **Expiração 60 s**: heartbeat republica; sem heartbeat, sai do mapa
   (RLS/RPC ignoram expiradas e o cleanup apaga).
6. **Parar atividade sai do mapa**: `publish_presence(..., 'idle')` ou
   `stop_presence()` apaga a linha.
7. **Bloqueio impede ver**: bloqueio em qualquer direção (ou friendship
   `blocked`) esconde perfil, presença, chaves, tracks, refeições e impede
   mensagens/chamadas/pedidos de amizade.
8. **Sem histórico público**: `run_tracks` só próprio + participantes da
   corrida + criador; expira no cleanup.
9. **App não rastreia sempre**: a BD impõe consentimento/expiração/zonas;
   o cliente só deve chamar `publish_presence()` com consentimento e
   durante atividade/mapa aberto.

Escrita direta em `presence` está revogada para `authenticated` —
`publish_presence()` é o único caminho.

## RPCs (todas `security definer`, `search_path` fixo)

### Presença / descoberta
```sql
publish_presence(p_lat float, p_lng float, p_status text = 'running',
                 p_visibility text = null, p_heading float = null,
                 p_speed_mps float = null, p_pace_sec_km int = null)
  returns boolean   -- true publicou; false ocultou (sem consentimento /
                    -- invisível / zona segura / idle). Não lança erro
                    -- por privacidade.
stop_presence() returns boolean
get_nearby_presence(p_lat float, p_lng float, p_radius_km float = 5)
  returns table(user_id, username, display_name, avatar_url,
                lat, lng, is_exact, heading, speed_mps, pace_sec_km,
                status, visibility, distance_m, updated_at)
                    -- raio limitado a 0,1–50 km; máx. 200 linhas
search_community_profiles(p_query text)
  returns table(user_id, username, display_name, avatar_url, profile_privacy)
                    -- descoberta mínima (sem localização/bio); invisíveis
                    -- e bloqueados nunca aparecem; query ≥ 2 caracteres
```

### Mensagens
```sql
next_message_seq(p_conversation_id uuid) returns bigint  -- atómico, só membros
ack_message_relay(p_id uuid) returns boolean
  -- só o recipient; apaga ciphertext+iv já, marca delivered_at.
  -- A linha vazia fica ≤60 s para o sender ver a entrega; cleanup apaga.
delete_message_for_everyone(p_conversation_id uuid, p_seq bigint) returns boolean
  -- só o sender; cria tombstone e apaga a linha do relay.
```
Fluxo: `next_message_seq` → insert em `message_relay` (sender membro;
recipient membro ou `null` em grupo) → destinatário lê (RLS/realtime),
decifra local, `ack_message_relay`. Em **grupo** há uma linha por mensagem
(unique conversation+seq), por isso o ack individual só se aplica a
*direct*; em grupo o ciphertext sai por `expires_at`/cleanup ou
delete-for-everyone. Se o relay já foi limpo, `delete_message_for_everyone`
devolve `false` (sem prova de autoria na BD; cliente guarda tombstone local).

### Scans / apostas (escrow no servidor)
```sql
ensure_scan_wallet() returns table(balance int, held int)  -- cria saldo 0
credit_scans(p_user_id uuid, p_delta int, p_reason text, p_ref_id uuid = null)
  returns int  -- SÓ service_role (recompensas/compras/ajustes)
place_bet(p_run_id uuid, p_stake_scans int, p_condition text) returns uuid
  -- valida saldo, move stake balance -> held, ledger 'bet_hold'
accept_bet(p_bet_id uuid) returns boolean
  -- oponente, mesmo stake balance -> held; recusa própria/bloqueado/corrida fechada
settle_bet(p_bet_id uuid, p_winner_id uuid) returns boolean
  -- só criador ou service_role; vencedor tem de ser participante da aposta
  -- E ter run_participants.gps_verified nessa corrida; paga o pote inteiro
  -- ao vencedor ('bet_win'), liberta held de todos, 'bet_lost' no ledger
cancel_bet(p_bet_id uuid) returns boolean
  -- criador só enquanto 'open'; depois de 'accepted' só service_role.
  -- Reembolsa held -> balance de todos ('bet_refund')
```
`gps_verified` nunca é marcável pelo cliente (trigger força `false` em
escritas `authenticated`); o servidor valida o GPS e marca via service_role
antes de liquidar. Confiança residual: o criador pode liquidar a favor de
quem tiver `gps_verified`; para apostas a sério, liquidar pelo servidor.

### Cleanup (só servidor)
```sql
cleanup_community_temporaries() returns jsonb  -- contagens apagadas
  -- relay expirado ou entregue há >60 s; presença expirada;
  -- call_signals expirados; run_tracks 7 dias após a corrida
  -- (rede de segurança: registos com >30 dias)
```
Sem execute para `authenticated`. A migração tenta agendar via `pg_cron`
(job `community-cleanup`, cada minuto) **se** a extensão existir; caso
contrário regista um `notice` e um endpoint servidor (service_role) tem de
a chamar a cada minuto.

## RLS — resumo

- `anon`: sem acesso a nada disto. Tudo `authenticated` + RLS.
- Perfil social: próprio, amigos, ou público não-invisível. Privado nunca é
  lido por estranhos (descoberta só pela RPC mínima).
- Amizades: só as partes; só o destinatário aceita (trigger); partes
  imutáveis; friendship `blocked` não reabre pelo cliente.
- Conversas/membros/relay/tombstones: só membros (relay também
  sender/recipient). Adicionar membros: criador/admin, ou o próprio a
  entrar na conversa da sua corrida (`joined`). Só admin muda roles.
- Corridas: pública / amigos do criador / participante / criador.
  Entrar: próprio em corrida visível; convidar: criador.
- Wallets/ledger/bets/tombstones/presence: cliente **lê** (o seu / o
  permitido), **não escreve** — escrita só RPC/service_role (grant revogado
  além da ausência de policy).
- `device_keys`: próprio escreve; leitura próprio/amigos/co-membros
  (para cifrar para o destinatário), nunca bloqueados.
- `push_tokens`, `safe_zones`: só o próprio.
- `call_signals`/`active_calls`: só as duas partes, sem bloqueio entre elas.

## O que falta aplicar live

1. **Aplicar a migração na BD live** (Supabase SQL editor ou CLI), depois de
   backup/snapshot. Confirmar que corre sem erro (extensão `citext`).
2. **Agendar o cleanup**: ativar `pg_cron` no Supabase (Database →
   Extensions) e confirmar o job `community-cleanup`, **ou** criar endpoint
   servidor com service_role a chamar `cleanup_community_temporaries()`
   a cada minuto. Sem isto, relay/presença/signals/tracks acumulam
   (continuam invisíveis por expiração nas leituras, mas não são apagados).
3. **Servidor marcar `gps_verified`** (validação GPS) antes de
   `settle_bet`; decidir se a liquidação fica só no servidor.
4. **Creditar scans** só via `credit_scans` (service_role) — ligar a
   recompensas/compras quando existirem.
5. Cliente: criar `community_profiles` no primeiro uso da Comunidade
   (defaults seguros: privado, sem consentimento), pedir consentimento
   explícito antes de qualquer `publish_presence`, heartbeat ≤60 s só
   durante atividade, `stop_presence()` ao parar/fechar mapa.
6. Regenerar tipos TS do Supabase depois de aplicar (outra frente).

## Teste local feito (não live)

Postgres descartável + stubs Supabase (`auth.uid/role`, roles, `profiles`,
`has_role`, publication). Migração aplicada **2x** (idempotência) e cenários
verificados com RLS como `authenticated`:

- amizade pedido→aceite pelo destinatário;
- publicar sem consentimento → `false`, nada gravado;
- amigo com `location_mode='exact'` vê exata; estranho com perfil privado
  não vê nada (nem leitura direta da tabela);
- perfil público + `running`: estranho vê só aproximada (38.72, -9.14);
- publicar dentro de zona segura → `false` e presença apagada;
- `idle` e desligar consentimento apagam presença; bloquear esconde;
- relay: seq atómico, ack do destinatário apaga ciphertext,
  delete-for-everyone cria tombstone e apaga relay;
- apostas: crédito servidor 100/100, stake 30+30 em `held`, settle sem
  `gps_verified` recusado, com `gps_verified` paga pote 60 (130/70),
  ledger completo; cleanup devolve contagens.
