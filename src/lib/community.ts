// Motor cliente da Comunidade Sar Scan (social, mensagens E2E, presença,
// corridas, apostas em Scans e sinalização de chamadas).
//
// Regras de privacidade de localização (obrigatórias, aplicadas aqui):
// - Sem `tracking_consent` explícito NUNCA se publica presença nem se pede
//   GPS em loop. Consentimento e privacidade vivem em community_profiles.
// - Perfil privado (default): só amigos/autorizados veem. Público: qualquer
//   pessoa, mas só durante atividade `running`.
// - Desligar consentimento/visibilidade apaga a presença imediatamente.
// - Nada de rastreio contínuo/background: o heartbeat só publica com a
//   app/mapa aberto (pausa escondido, para ao sair) e a presença expira
//   em 60s no servidor.
// - Zonas seguras (casa/trabalho) em safe_zones (RLS só-próprio) + cache
//   local; dentro delas não se publica nada. Sem histórico público.
// - Estranhos veem localização aproximada (~500m); exata só para
//   amigos/autorizados/grupo — o corte final é do servidor (RPC/RLS),
//   aqui nunca se guarda exata quando o modo é aproximado.
//
// Mensagens (modelo Zerox 2026-12-27): cópia permanente local
// (community-local) + cópia TEMPORÁRIA na BD (community_messages,
// limite 500/utilizador, ciclo apaga e recomeça) para entrega fiável,
// push com texto exato e sincronização de dispositivo/conta nova.
// O relay E2E antigo continua a ser lido para mensagens em trânsito.

import type { RealtimeChannel, SupabaseClient, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
import { apiAuthHeaders } from "./api-auth";
import { getApiUrl } from "./utils";
import {
  decryptGroupText,
  decryptText,
  encryptGroupText,
  encryptText,
  ensureDeviceKeys,
  isGroupEnvelope,
} from "./community-crypto";
import {
  getLocalMessage,
  listLocalConversations,
  listLocalMessages,
  listLocalSafeZones,
  markLocalDeleted,
  saveLocalMessage,
  saveLocalSafeZones,
  saveLocalSticker,
  setLocalUnread,
  upsertLocalConversation,
  type LocalConversationMeta,
  type LocalMessage,
  type SafeZone,
} from "./community-local";

export type { LocalConversationMeta, LocalMessage, SafeZone };

// As tabelas da Comunidade ainda não estão nos tipos gerados da BD;
// cliente sem genéricos + mapeamento manual das linhas.
const db = supabase as unknown as SupabaseClient;
/** Sessão expirada num dispositivo fazia Amigos dar "Comunidade ainda
 * a ativar" escondendo o erro real. Agora: refresh antes, retry, e se a
 * sessão morreu mesmo -> SessionExpiredError (cartão "Entrar outra vez"),
 * nunca o cartão genérico. */
export class SessionExpiredError extends Error {
  constructor() { super("Sessão expirada neste dispositivo."); this.name = "SessionExpiredError"; }
}
export const isSessionExpired = (e: unknown) => e instanceof SessionExpiredError;
/** Erro real legível (código + mensagem) para diagnóstico no cartão. */
export function describeCommunityError(e: unknown): string {
  if (isSessionExpired(e)) return "sessão expirada";
  const r = (e && typeof e === "object" ? e : {}) as Record<string, unknown>;
  const code = r.code ?? r.status ?? r.name;
  const msg = r.message ?? (e instanceof Error ? e.message : String(e ?? ""));
  return [code, msg].filter(Boolean).join(" · ").slice(0, 220) || "erro desconhecido";
}
const isAuthError = (e: unknown) => {
  const r = (e && typeof e === "object" ? e : {}) as Record<string, unknown>;
  return r.status === 401 || r.code === "PGRST301" || /jwt|token.*expir|not authenticated/i.test(String(r.message ?? ""));
};
async function freshSession(): Promise<boolean> {
  try {
    const { data } = await supabase.auth.getSession();
    const exp = data.session?.expires_at;
    if (data.session && !(exp && exp * 1000 < Date.now() + 60_000)) return true;
    const { data: r, error } = await supabase.auth.refreshSession();
    return !error && !!r.session;
  } catch { return false; }
}
async function withSessionRetry<T>(fn: () => Promise<T>): Promise<T> {
  if (!(await freshSession())) throw new SessionExpiredError();
  let last: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try { return await fn(); } catch (e) {
      last = e;
      if (isAuthError(e)) {
        if (!(await freshSession())) throw new SessionExpiredError();
      } else if (attempt === 0) await freshSession();
      if (attempt < 2) await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
    }
  }
  throw last;
}
type Row = Record<string, any>;

// ---------- tipos ----------

export type CommunityVisibility = "invisible" | "friends" | "nearby" | "running";
export type LocationMode = "exact" | "approx";
export type ProfilePrivacy = "public" | "private";
export type PresenceStatus = "idle" | "running";
export type ConversationKind = "direct" | "group" | "run";

export type CommunityProfile = {
  userId: string;
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  bio: string | null;
  visibility: CommunityVisibility;
  locationMode: LocationMode;
  trackingConsent: boolean;
  profilePrivacy: ProfilePrivacy;
};

export type FriendEntry = {
  friendshipId: string;
  profile: CommunityProfile;
  status: "pending" | "accepted";
  requestedByMe: boolean;
  createdAt: string | null;
};

export type FriendsResult = {
  friends: FriendEntry[];
  incoming: FriendEntry[];
  outgoing: FriendEntry[];
};

export type ConversationSummary = {
  id: string;
  kind: ConversationKind;
  title: string | null;
  avatarUrl?: string | null;
  groupStatus?: "pending" | "active" | "cancelled";
  onlyAdminsEdit?: boolean;
  myRole?: "admin" | "member";
  myInviteStatus?: "pending" | "accepted" | "declined";
  archived?: boolean;
  memberRoles?: Record<string, "admin" | "member">;
  memberStatuses?: Record<string, "pending" | "accepted" | "declined">;
  createdBy: string | null;
  runId: string | null;
  memberIds: string[];
  lastSeq: number;
  lastMessageAt: string | null;
  lastMessagePreview: string | null;
  unread: number;
};

export type SendMessageResult = {
  seq: number;
  deliveredTo: string[];
  /** Destinatários sem chave de dispositivo: ainda não ativaram mensagens seguras. */
  noKeyFor: string[];
};

export type PresenceInput = {
  lat: number;
  lng: number;
  heading?: number | null;
  speedMps?: number | null;
  paceSecKm?: number | null;
  status: PresenceStatus;
  visibility: CommunityVisibility;
  locationMode?: LocationMode;
};

export type NearbyPerson = {
  userId: string;
  username: string | null;
  displayName: string | null;
  avatarUrl: string | null;
  lat: number;
  lng: number;
  heading: number | null;
  speedMps: number | null;
  paceSecKm: number | null;
  status: PresenceStatus;
  visibility: CommunityVisibility;
  /** true quando as coordenadas são aproximadas (~500m). */
  approx: boolean;
  distanceM: number | null;
  updatedAt: string | null;
};

export type Run = {
  id: string;
  creatorId: string;
  title: string;
  startsAt: string | null;
  distanceKm: number | null;
  paceSecKm: number | null;
  meetLat: number | null;
  destination: string | null;
  meetLng: number | null;
  visibility: string | null;
  status: string | null;
  creatorName: string | null;
  creatorAvatarUrl: string | null;
};

export type RunParticipant = {
  runId: string;
  userId: string;
  status: string;
  distanceKm: number | null;
  durationSec: number | null;
  avgPaceSecKm: number | null;
  gpsVerified: boolean;
  profile: CommunityProfile | null;
};

export type Wallet = { userId: string; balance: number; held: number; fragments: number };

export type Bet = {
  id: string;
  runId: string | null;
  creatorId: string;
  opponentId: string | null;
  stakeScans: number;
  condition: string | null;
  status: string | null;
  winnerId: string | null;
};

export type MealShare = {
  id: string;
  runId: string | null;
  userId: string;
  foodName: string;
  calories: number | null;
  photoUrl: string | null;
};

export type CallSignalType =
  | "CALL_REQUEST"
  | "CALL_RESPONSE"
  | "REJECTED"
  | "ENDED";

export type CallSignal = {
  type: CallSignalType;
  from: string;
  peerId?: string;
  [key: string]: unknown;
};

// ---------- erros ----------

export class CommunityError extends Error {
  readonly notReady: boolean;
  constructor(message: string, opts?: { notReady?: boolean }) {
    super(message);
    this.name = "CommunityError";
    this.notReady = opts?.notReady ?? false;
  }
}

const NOT_READY_MESSAGE =
  "Comunidade ainda a ser ativada no servidor. Tenta novamente daqui a pouco.";

/** Tabela/RPC da Comunidade ainda não aplicada na BD live. */
export function isCommunityNotReady(error: unknown): boolean {
  if (error instanceof CommunityError) return error.notReady;
  const e = error as { code?: string; message?: string } | null;
  if (!e) return false;
  if (["42P01", "42883", "PGRST202", "PGRST205"].includes(e.code ?? "")) return true;
  const msg = (e.message ?? "").toLowerCase();
  return (
    msg.includes("schema cache") ||
    (msg.includes("does not exist") && msg.includes("relation")) ||
    msg.includes("could not find the function") ||
    msg.includes("could not find the table")
  );
}

function friendly(error: unknown, fallback: string): CommunityError {
  if (error instanceof CommunityError) return error;
  if (isCommunityNotReady(error)) {
    return new CommunityError(NOT_READY_MESSAGE, { notReady: true });
  }
  const msg = (error as { message?: string } | null)?.message;
  return new CommunityError(msg ? `${fallback} (${msg})` : fallback);
}

function assertNoError(error: unknown, fallback: string): void {
  if (error) throw friendly(error, fallback);
}

// ---------- helpers ----------

const num = (v: unknown): number | null =>
  v === null || v === undefined || v === "" ? null : Number(v);
const str = (v: unknown): string | null =>
  v === null || v === undefined ? null : String(v);

function mapProfile(row: Row): CommunityProfile {
  return {
    userId: String(row.user_id),
    username: String(row.username ?? ""),
    displayName: str(row.display_name),
    avatarUrl: str(row.avatar_url),
    bio: str(row.bio),
    visibility: (row.visibility ?? "friends") as CommunityVisibility,
    locationMode: (row.location_mode ?? "approx") as LocationMode,
    trackingConsent: row.tracking_consent === true,
    profilePrivacy: (row.profile_privacy ?? "private") as ProfilePrivacy,
  };
}

async function fetchProfiles(userIds: string[]): Promise<Map<string, CommunityProfile>> {
  const unique = [...new Set(userIds.filter(Boolean))];
  const map = new Map<string, CommunityProfile>();
  if (unique.length === 0) return map;
  const { data, error } = await db
    .from("community_profiles")
    .select("*")
    .in("user_id", unique);
  // Enriquecimento de perfis NUNCA pode matar Amigos/Mensagens inteiros
  // ("Comunidade ainda a ativar" com BD saudável): sem perfis, os
  // placeholders + RPC mínima abaixo ainda mostram as pessoas.
  if (error) console.warn("[Comunidade] perfis falharam, a continuar:", error);
  for (const row of (data ?? []) as Row[]) {
    const profile = mapProfile(row);
    map.set(profile.userId, profile);
  }
  // RLS: perfil privado só é lido pelo próprio/amigos. Quem tem pedido
  // pendente connosco (ou conversa/corrida partilhada) vem pela RPC
  // mínima — sem isto, pedidos recebidos apareciam sem nome.
  const missing = unique.filter((id) => !map.has(id));
  if (missing.length > 0) {
    const { data: minimal } = await db.rpc("community_profiles_minimal", {
      p_user_ids: missing.slice(0, 100),
    });
    for (const row of (minimal ?? []) as Row[]) {
      const profile = mapProfile(row);
      map.set(profile.userId, profile);
    }
  }
  // Nome/foto reais mesmo sem display_name na comunidade: public_profiles.
  const nameless = unique.filter((id) => !map.get(id)?.displayName || !map.get(id)?.avatarUrl);
  if (nameless.length > 0) {
    try {
      const { data: pub } = await (db as any).from("public_profiles").select("id, nome, avatar_url").in("id", nameless);
      for (const row of (pub ?? []) as Row[]) {
        const id = String(row.id ?? "");
        if (!id) continue;
        const cur = map.get(id) ?? placeholderProfile(id);
        map.set(id, { ...cur, displayName: cur.displayName || (row.nome as string) || null, avatarUrl: cur.avatarUrl || (row.avatar_url as string) || null });
      }
    } catch { /* mantém o que há */ }
  }
  return map;
}

/** Perfis mínimos por id (amigos, pedidos, conversas, corridas). */
export async function listPeopleByIds(
  userIds: string[],
): Promise<CommunityProfile[]> {
  const map = await fetchProfiles(userIds);
  return [...map.values()];
}

function placeholderProfile(userId: string): CommunityProfile {
  return {
    userId,
    username: "",
    displayName: null,
    avatarUrl: null,
    bio: null,
    visibility: "friends",
    locationMode: "approx",
    trackingConsent: false,
    profilePrivacy: "private",
  };
}

export function haversineMeters(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371000;
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Arredonda para uma grelha de ~500m (localização aproximada). */
export function approxCoord(lat: number, lng: number): { lat: number; lng: number } {
  const latStep = 0.0045; // ≈ 500m
  const lngStep = latStep / Math.max(0.2, Math.cos((lat * Math.PI) / 180));
  return {
    lat: Math.round(lat / latStep) * latStep,
    lng: Math.round(lng / lngStep) * lngStep,
  };
}

// ---------- consentimento/privacidade (cache para o heartbeat) ----------

type PrivacyState = { trackingConsent: boolean; profilePrivacy: ProfilePrivacy };
const privacyCache = new Map<string, PrivacyState>();

function cachePrivacy(profile: CommunityProfile): void {
  privacyCache.set(profile.userId, {
    trackingConsent: profile.trackingConsent,
    profilePrivacy: profile.profilePrivacy,
  });
}

export function setCachedProfilePrivacy(userId: string, privacy: ProfilePrivacy): void {
  const prev = privacyCache.get(userId);
  if (prev) {
    privacyCache.set(userId, { ...prev, profilePrivacy: privacy });
  }
}

async function getPrivacyState(myId: string): Promise<PrivacyState> {
  const cached = privacyCache.get(myId);
  if (cached) return cached;
  const profile = await getCommunityProfile(myId);
  // Sem perfil = sem consentimento. Nunca assumir consentimento.
  const state: PrivacyState = profile
    ? { trackingConsent: profile.trackingConsent, profilePrivacy: profile.profilePrivacy }
    : { trackingConsent: false, profilePrivacy: "private" };
  privacyCache.set(myId, state);
  return state;
}

// ---------- perfil ----------

function sanitizeUsername(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9_]/g, "_")
    .replace(/_+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 24);
  return cleaned.length >= 3 ? cleaned : `corredor_${cleaned}`.slice(0, 24);
}

export async function getCommunityProfile(
  userId: string,
): Promise<CommunityProfile | null> {
  const { data, error } = await db
    .from("community_profiles")
    .select("*")
    .eq("user_id", userId)
    .maybeSingle();
  assertNoError(error, "Não foi possível carregar o perfil da Comunidade.");
  if (!data) return null;
  const profile = mapProfile(data as Row);
  cachePrivacy(profile);
  return profile;
}

export type CommunityProfilePatch = Partial<{
  username: string;
  displayName: string | null;
  avatarUrl: string | null;
  bio: string | null;
  visibility: CommunityVisibility;
  locationMode: LocationMode;
  trackingConsent: boolean;
  profilePrivacy: ProfilePrivacy;
}>;

function profilePatchToRow(patch: CommunityProfilePatch): Row {
  const row: Row = {};
  if (patch.username !== undefined) row.username = sanitizeUsername(patch.username);
  if (patch.displayName !== undefined) row.display_name = patch.displayName;
  if (patch.avatarUrl !== undefined) row.avatar_url = patch.avatarUrl;
  if (patch.bio !== undefined) row.bio = patch.bio;
  if (patch.visibility !== undefined) row.visibility = patch.visibility;
  if (patch.locationMode !== undefined) row.location_mode = patch.locationMode;
  if (patch.trackingConsent !== undefined) row.tracking_consent = patch.trackingConsent;
  if (patch.profilePrivacy !== undefined) row.profile_privacy = patch.profilePrivacy;
  return row;
}

/**
 * Garante perfil da Comunidade (cria com defaults privados: consentimento
 * de rastreio OFF, perfil privado, localização aproximada) e publica a
 * chave pública deste dispositivo para mensagens E2E.
 */
export async function ensureCommunityProfile(
  user: Pick<User, "id" | "email" | "user_metadata"> | string,
  profile?: CommunityProfilePatch,
): Promise<CommunityProfile> {
  const userId = typeof user === "string" ? user : user.id;
  const existing = await getCommunityProfile(userId);

  let result: CommunityProfile;
  if (existing) {
    // Só preencher o que falta: patch com null (perfil ainda a carregar)
    // nunca apaga nome/avatar já guardados.
    const patch: CommunityProfilePatch = {};
    if (profile?.displayName && !existing.displayName)
      patch.displayName = profile.displayName;
    if (profile?.avatarUrl && !existing.avatarUrl)
      patch.avatarUrl = profile.avatarUrl;
    result =
      Object.keys(patch).length > 0
        ? await updateCommunityProfile(userId, patch)
        : existing;
  } else {
    const meta = typeof user === "string" ? {} : (user.user_metadata ?? {});
    const emailPrefix =
      typeof user === "string" ? "" : (user.email?.split("@")[0] ?? "");
    const baseUsername = sanitizeUsername(
      profile?.username ||
        (typeof meta.username === "string" ? meta.username : "") ||
        profile?.displayName ||
        (typeof meta.full_name === "string" ? meta.full_name : "") ||
        (typeof meta.name === "string" ? meta.name : "") ||
        emailPrefix,
    );
    const displayName =
      profile?.displayName ??
      (typeof meta.full_name === "string" ? meta.full_name : null) ??
      (typeof meta.name === "string" ? meta.name : null);

    let created: CommunityProfile | null = null;
    let lastError: unknown = null;
    for (let attempt = 0; attempt < 4 && !created; attempt++) {
      const username =
        attempt === 0
          ? baseUsername
          : `${baseUsername.slice(0, 19)}_${Math.random().toString(36).slice(2, 6)}`;
      const { data, error } = await db
        .from("community_profiles")
        .insert({
          user_id: userId,
          username,
          display_name: displayName,
          avatar_url:
            profile?.avatarUrl ??
            (typeof meta.avatar_url === "string" ? meta.avatar_url : null),
          bio: profile?.bio ?? null,
          visibility: profile?.visibility ?? "friends",
          location_mode: profile?.locationMode ?? "approx",
          tracking_consent: profile?.trackingConsent ?? false,
          profile_privacy: profile?.profilePrivacy ?? "private",
        })
        .select("*")
        .single();
      if (!error && data) {
        created = mapProfile(data as Row);
      } else if ((error as { code?: string } | null)?.code === "23505") {
        // username ocupado (ou perfil criado em paralelo): reler/retry.
        const raced = await getCommunityProfile(userId);
        if (raced) created = raced;
        lastError = error;
      } else {
        throw friendly(error, "Não foi possível criar o perfil da Comunidade.");
      }
    }
    if (!created) {
      throw friendly(lastError, "Não foi possível criar o perfil da Comunidade.");
    }
    result = created;
  }

  cachePrivacy(result);
  // Chave E2E do dispositivo: sem isto ninguém consegue enviar-nos
  // mensagens. Falha aqui não bloqueia o perfil.
  await publishDeviceKey(userId).catch((err) =>
    console.warn("[Comunidade] publicar chave do dispositivo falhou:", err),
  );
  return result;
}

export async function updateCommunityProfile(
  userId: string,
  patch: CommunityProfilePatch,
): Promise<CommunityProfile> {
  const { data, error } = await db
    .from("community_profiles")
    .update(profilePatchToRow(patch))
    .eq("user_id", userId)
    .select("*")
    .single();
  assertNoError(error, "Não foi possível guardar o perfil.");
  const profile = mapProfile(data as Row);
  cachePrivacy(profile);
  // Desligar visibilidade/consentimento sai do mapa já.
  if (patch.trackingConsent === false || patch.visibility === "invisible") {
    await stopPresence(userId).catch(() => undefined);
  }
  return profile;
}

/** Consentimento explícito de rastreio. Desligar apaga a presença já. */
export async function setTrackingConsent(
  myId: string,
  consent: boolean,
): Promise<CommunityProfile> {
  const profile = await updateCommunityProfile(myId, { trackingConsent: consent });
  if (!consent) {
    stopPresenceHeartbeat();
    await stopPresence(myId).catch(() => undefined);
  }
  return profile;
}

/** Perfil público/privado. Privado (default): só amigos/autorizados. */
export async function setProfilePrivacy(
  myId: string,
  privacy: ProfilePrivacy,
): Promise<CommunityProfile> {
  return updateCommunityProfile(myId, { profilePrivacy: privacy });
}

export async function searchPeople(
  query: string,
  limit = 20,
): Promise<CommunityProfile[]> {
  // RPC de descoberta mínima: encontra quem tem conta mesmo com perfil
  // privado e mesmo sem nunca ter aberto a Comunidade (backfill +
  // trigger criam community_profiles no signup). Ler a tabela direto
  // não serve: a RLS esconde perfis privados de quem não é amigo.
  const q = query.trim().replace(/^@+/, "");
  if (q.length < 2) return [];
  const { data, error } = await db.rpc("search_community_profiles", {
    p_query: q,
  });
  assertNoError(error, "Não foi possível pesquisar pessoas.");
  // Privado SÓ por nome/@username EXATO (Zerox) — nunca em pesquisa
  // parcial nem sugestões. Defesa no cliente além da RPC.
  const fold = (v: string) => v.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
  const fq = fold(q);
  return ((data ?? []) as Row[]).map(mapProfile)
    .filter((p) => p.profilePrivacy === "public"
      || fold(p.username) === fq
      || fold(p.displayName ?? "") === fq)
    .slice(0, limit);
}

/** Sugestões para Adicionar: SÓ perfis públicos, nunca privados. */
export async function suggestPeople(myId: string, limit = 30): Promise<CommunityProfile[]> {
  const { data, error } = await db
    .from("community_profiles")
    .select("*")
    .eq("profile_privacy", "public")
    .neq("visibility", "invisible")
    .neq("user_id", myId)
    .limit(limit);
  if (error) { console.warn("[Comunidade] sugestões falharam:", error); return []; }
  const rows = ((data ?? []) as Row[]).map(mapProfile);
  const enriched = await fetchProfiles(rows.map((r) => r.userId));
  return rows.map((r) => enriched.get(r.userId) ?? r);
}

// ---------- amigos / bloqueios / denúncias ----------

async function listFriendsInner(myId: string): Promise<FriendsResult> {
  const { data, error } = await db
    .from("friendships")
    .select("*")
    .or(`requester_id.eq.${myId},addressee_id.eq.${myId}`);
  assertNoError(error, "Não foi possível carregar os amigos.");
  const rows = ((data ?? []) as Row[]).filter((r) => r.status !== "blocked");
  const peerIds = rows.map((r) =>
    r.requester_id === myId ? String(r.addressee_id) : String(r.requester_id),
  );
  const profiles = await fetchProfiles(peerIds);

  const result: FriendsResult = { friends: [], incoming: [], outgoing: [] };
  for (const row of rows) {
    const requestedByMe = row.requester_id === myId;
    const peerId = requestedByMe ? String(row.addressee_id) : String(row.requester_id);
    const entry: FriendEntry = {
      friendshipId: String(row.id),
      profile: profiles.get(peerId) ?? placeholderProfile(peerId),
      status: row.status === "accepted" ? "accepted" : "pending",
      requestedByMe,
      createdAt: str(row.created_at),
    };
    if (entry.status === "accepted") result.friends.push(entry);
    else if (requestedByMe) result.outgoing.push(entry);
    else result.incoming.push(entry);
  }
  return result;
}

async function findFriendship(myId: string, peerId: string): Promise<Row | null> {
  const { data, error } = await db
    .from("friendships")
    .select("*")
    .or(
      `and(requester_id.eq.${myId},addressee_id.eq.${peerId}),and(requester_id.eq.${peerId},addressee_id.eq.${myId})`,
    )
    .maybeSingle();
  assertNoError(error, "Não foi possível verificar a amizade.");
  return (data as Row | null) ?? null;
}

async function dispatchCommunityPush(payload: Record<string, unknown>): Promise<void> {
  const url = getApiUrl("/api/community/notify");
  const attempt = async () => {
    const headers = await apiAuthHeaders();
    return fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify(payload),
    });
  };
  try {
    const res = await attempt();
    if (res.ok || res.status < 500) return;
  } catch {
    /* tenta mais 1 vez após breve espera */
  }
  await new Promise((r) => setTimeout(r, 700));
  try {
    await attempt();
  } catch {
    /* melhor esforço */
  }
}

export async function sendFriendRequest(myId: string, peerId: string): Promise<void> {
  if (myId === peerId) throw new CommunityError("Não podes adicionar-te a ti próprio.");
  const existing = await findFriendship(myId, peerId);
  if (existing) {
    if (existing.status === "accepted") return;
    if (existing.status === "blocked") {
      throw new CommunityError("Não é possível enviar pedido a esta pessoa.");
    }
    // Pedido inverso pendente = aceitar.
    if (existing.addressee_id === myId) {
      await respondFriendRequest(String(existing.id), true);
    }
    return;
  }
  const { error } = await db
    .from("friendships")
    .insert({ requester_id: myId, addressee_id: peerId, status: "pending" });
  assertNoError(error, "Não foi possível enviar o pedido de amizade.");
  void dispatchCommunityPush({
    targetUserId: peerId,
    kind: "friend_request",
    url: "/comunidade?seccao=amigos",
  });
}

export async function respondFriendRequest(
  friendshipId: string,
  accept: boolean,
): Promise<void> {
  if (accept) {
    const { error } = await db
      .from("friendships")
      .update({ status: "accepted" })
      .eq("id", friendshipId);
    assertNoError(error, "Não foi possível aceitar o pedido.");
  } else {
    const { error } = await db.from("friendships").delete().eq("id", friendshipId);
    assertNoError(error, "Não foi possível recusar o pedido.");
  }
}

export async function removeFriend(myId: string, peerId: string): Promise<void> {
  const existing = await findFriendship(myId, peerId);
  if (!existing) return;
  const { error } = await db.from("friendships").delete().eq("id", existing.id);
  assertNoError(error, "Não foi possível remover o amigo.");
}

/** Bloquear: regista bloqueio, desfaz amizade. Bloqueado não vê presença nem mensagens (servidor). */
export async function blockUser(myId: string, peerId: string): Promise<void> {
  const { error } = await db
    .from("user_blocks")
    .upsert(
      { blocker_id: myId, blocked_id: peerId },
      { onConflict: "blocker_id,blocked_id", ignoreDuplicates: true },
    );
  assertNoError(error, "Não foi possível bloquear esta pessoa.");
  await removeFriend(myId, peerId).catch(() => undefined);
}

export async function unblockUser(myId: string, peerId: string): Promise<void> {
  const { error } = await db
    .from("user_blocks")
    .delete()
    .eq("blocker_id", myId)
    .eq("blocked_id", peerId);
  assertNoError(error, "Não foi possível desbloquear esta pessoa.");
}

export async function listBlocked(myId: string): Promise<CommunityProfile[]> {
  const { data, error } = await db
    .from("user_blocks")
    .select("blocked_id")
    .eq("blocker_id", myId);
  assertNoError(error, "Não foi possível carregar os bloqueios.");
  const ids = ((data ?? []) as Row[]).map((r) => String(r.blocked_id));
  const profiles = await fetchProfiles(ids);
  return ids.map((id) => profiles.get(id) ?? placeholderProfile(id));
}

export async function reportUser(
  myId: string,
  reportedId: string,
  reason: string,
  details?: string,
): Promise<void> {
  const { error } = await db.from("user_reports").insert({
    reporter_id: myId,
    reported_id: reportedId,
    reason,
    details: details ?? null,
  });
  assertNoError(error, "Não foi possível enviar a denúncia.");
}

// ---------- chaves de dispositivo (E2E) ----------

/** Publica a chave pública deste dispositivo em device_keys. */
export async function publishDeviceKey(myId: string): Promise<void> {
  const { deviceId, publicKeyJwk } = await ensureDeviceKeys();
  const { error } = await db.from("device_keys").upsert(
    {
      user_id: myId,
      device_id: deviceId,
      public_key_jwk: publicKeyJwk,
      last_seen_at: new Date().toISOString(),
    },
    { onConflict: "user_id,device_id" },
  );
  assertNoError(error, "Não foi possível ativar as mensagens seguras.");
}

const peerKeyCache = new Map<string, { jwk: JsonWebKey | null; at: number }>();
const PEER_KEY_TTL_MS = 5 * 60 * 1000;

/**
 * Chave pública do destinatário. O relay é uma linha por destinatário,
 * por isso usa-se um dispositivo dele (o primeiro registado devolvido);
 * multi-dispositivo do destinatário fica para evolução do schema.
 */
export async function fetchPeerPublicKey(userId: string): Promise<JsonWebKey | null> {
  const cached = peerKeyCache.get(userId);
  if (cached && Date.now() - cached.at < PEER_KEY_TTL_MS) return cached.jwk;
  const { data, error } = await db
    .from("device_keys")
    .select("public_key_jwk")
    .eq("user_id", userId)
    .order("last_seen_at", { ascending: false })
    .limit(1);
  assertNoError(error, "Não foi possível obter a chave segura do destinatário.");
  const jwk = ((data ?? []) as Row[])[0]?.public_key_jwk as JsonWebKey | undefined;
  const result = jwk?.x && jwk?.y ? jwk : null;
  peerKeyCache.set(userId, { jwk: result, at: Date.now() });
  return result;
}

// ---------- conversas ----------

async function addConversationMembers(
  conversationId: string,
  members: { userId: string; role: string }[],
): Promise<void> {
  if (members.length === 0) return;
  const { error } = await db.from("conversation_members").upsert(
    members.map((m) => ({
      conversation_id: conversationId,
      user_id: m.userId,
      role: m.role,
    })),
    { onConflict: "conversation_id,user_id", ignoreDuplicates: true },
  );
  assertNoError(error, "Não foi possível adicionar membros à conversa.");
}

export async function getConversationMembers(
  conversationId: string,
): Promise<string[]> {
  const { data, error } = await db
    .from("conversation_members")
    .select("user_id")
    .eq("conversation_id", conversationId);
  assertNoError(error, "Não foi possível carregar os membros da conversa.");
  return ((data ?? []) as Row[]).map((r) => String(r.user_id));
}

async function getOrCreateDirectConversationInner(
  myId: string,
  peerId: string,
): Promise<string> {
  const [mine, theirs] = await Promise.all([
    db.from("conversation_members").select("conversation_id").eq("user_id", myId),
    db.from("conversation_members").select("conversation_id").eq("user_id", peerId),
  ]);
  assertNoError(mine.error, "Não foi possível procurar a conversa.");
  assertNoError(theirs.error, "Não foi possível procurar a conversa.");
  const myIds = new Set(((mine.data ?? []) as Row[]).map((r) => String(r.conversation_id)));
  const common = ((theirs.data ?? []) as Row[])
    .map((r) => String(r.conversation_id))
    .filter((id) => myIds.has(id));

  if (common.length > 0) {
    const { data, error } = await db
      .from("conversations")
      .select("id")
      .eq("kind", "direct")
      .in("id", common)
      .limit(1);
    assertNoError(error, "Não foi possível procurar a conversa.");
    const found = ((data ?? []) as Row[])[0];
    if (found) {
      await upsertLocalConversation({
        conversationId: String(found.id),
        kind: "direct",
        peerId,
        memberIds: [myId, peerId],
      });
      return String(found.id);
    }
  }

  const { data, error } = await db
    .from("conversations")
    .insert({ kind: "direct", created_by: myId })
    .select("id")
    .single();
  assertNoError(error, "Não foi possível criar a conversa.");
  const conversationId = String((data as Row).id);
  await addConversationMembers(conversationId, [
    { userId: myId, role: "admin" },
    { userId: peerId, role: "member" },
  ]);
  await upsertLocalConversation({
    conversationId,
    kind: "direct",
    peerId,
    memberIds: [myId, peerId],
  });
  return conversationId;
}

export async function createGroupConversation(
  myId: string,
  title: string,
  memberIds: string[],
  opts?: { avatarUrl?: string | null; onlyAdminsEdit?: boolean },
): Promise<string> {
  const cleanTitle = title.trim().slice(0, 120);
  const invitees = [...new Set(memberIds)].filter((id) => id !== myId);
  const initialStatus = invitees.length > 0 ? "pending" : "active";
  const members = [myId, ...invitees];

  let conversationId: string | null = null;

  // 1) Tenta RPC atómica security definer (evita qualquer erro de recursão RLS).
  const rpcRes = await db.rpc("create_group_with_invites", {
    p_title: cleanTitle,
    p_avatar_url: opts?.avatarUrl ?? null,
    p_only_admins_edit: opts?.onlyAdminsEdit ?? true,
    p_member_ids: invitees,
  });
  if (!rpcRes.error && rpcRes.data) {
    conversationId = String(rpcRes.data);
  } else {
    const rpcMsg = String(rpcRes.error?.message || "");
    const rpcMissing =
      rpcRes.error?.code === "PGRST202" ||
      rpcRes.error?.code === "42883" ||
      /could not find the function|does not exist/i.test(rpcMsg);
    if (!rpcMissing && rpcRes.error) {
      assertNoError(rpcRes.error, "Não foi possível criar o grupo.");
    }

    // 2) Fallback caso o SQL novo ainda não tenha sido corrido.
    let inserted = await db
      .from("conversations")
      .insert({
        kind: "group",
        title: cleanTitle,
        created_by: myId,
        avatar_url: opts?.avatarUrl ?? null,
        group_status: initialStatus,
        only_admins_edit: opts?.onlyAdminsEdit ?? true,
      })
      .select("id")
      .single();
    if (inserted.error && /column .* does not exist/i.test(String(inserted.error.message || ""))) {
      inserted = await db
        .from("conversations")
        .insert({ kind: "group", title: cleanTitle, created_by: myId })
        .select("id")
        .single();
    }
    assertNoError(inserted.error, "Não foi possível criar o grupo.");
    conversationId = String((inserted.data as Row).id);

    const fullMemberRows = members.map((userId) => ({
      conversation_id: conversationId,
      user_id: userId,
      role: userId === myId ? "admin" : "member",
      invite_status: userId === myId ? "accepted" : "pending",
    }));
    const mRes = await db
      .from("conversation_members")
      .upsert(fullMemberRows, { onConflict: "conversation_id,user_id" });
    if (mRes.error && /column .* does not exist/i.test(String(mRes.error.message || ""))) {
      await addConversationMembers(
        conversationId,
        members.map((userId) => ({
          userId,
          role: userId === myId ? "admin" : "member",
        })),
      );
    } else if (mRes.error) {
      const msg = String(mRes.error.message || "");
      if (/infinite recursion/i.test(msg)) {
        throw new CommunityError(
          "Falta correr o novo script SQL no Supabase para corrigir a permissão de grupos (infinite recursion).",
        );
      }
      assertNoError(mRes.error, "Não foi possível adicionar os membros ao grupo.");
    }
  }

  await upsertLocalConversation({
    conversationId,
    kind: "group",
    title: cleanTitle,
    memberIds: members,
  });

  // Notifica os convidados por push (fire-and-forget com retry).
  for (const targetUserId of invitees) {
    void dispatchCommunityPush({
      targetUserId,
      kind: "group_invite",
      title: cleanTitle,
      conversationId,
      url: "/comunidade?seccao=mensagens",
    });
  }
  return conversationId;
}

export async function deleteGroupConversation(conversationId: string): Promise<void> {
  const rpcRes = await db.rpc("delete_group_conversation", {
    p_conversation_id: conversationId,
  });
  if (!rpcRes.error) return;
  const rpcMsg = String(rpcRes.error.message || "");
  const rpcMissing =
    rpcRes.error.code === "PGRST202" ||
    rpcRes.error.code === "42883" ||
    /could not find the function|does not exist/i.test(rpcMsg);
  if (!rpcMissing) {
    assertNoError(rpcRes.error, "Não foi possível eliminar o grupo.");
  }
  // Fallback caso o SQL novo ainda não esteja aplicado.
  await db.from("community_messages").delete().eq("conversation_id", conversationId);
  await db.from("conversation_members").delete().eq("conversation_id", conversationId);
  const { error } = await db.from("conversations").delete().eq("id", conversationId);
  assertNoError(error, "Não foi possível eliminar o grupo.");
}

export type PrivacyPrefs = {
  showOnlineStatus: boolean;
  showReadReceipts: boolean;
};

export type PeerPresenceInfo = {
  userId: string;
  online: boolean;
  lastSeenAt: string | null;
  visible: boolean;
};

export async function getMyPrivacyPrefs(myId: string): Promise<PrivacyPrefs> {
  const { data, error } = await db
    .from("community_profiles")
    .select("show_online_status,show_read_receipts")
    .eq("user_id", myId)
    .maybeSingle();
  if (error || !data) {
    return { showOnlineStatus: true, showReadReceipts: true };
  }
  return {
    showOnlineStatus: (data as Row).show_online_status !== false,
    showReadReceipts: (data as Row).show_read_receipts !== false,
  };
}

export async function updateMyPrivacyPrefs(
  myId: string,
  patch: Partial<PrivacyPrefs>,
): Promise<void> {
  const payload: Record<string, unknown> = {};
  if (patch.showOnlineStatus !== undefined) payload.show_online_status = patch.showOnlineStatus;
  if (patch.showReadReceipts !== undefined) payload.show_read_receipts = patch.showReadReceipts;
  if (Object.keys(payload).length === 0) return;
  const { error } = await db
    .from("community_profiles")
    .update(payload)
    .eq("user_id", myId);
  if (error && !/column .* does not exist/i.test(String(error.message || ""))) {
    throw friendly(error, "Não foi possível guardar as preferências de privacidade.");
  }
}

export async function pingMyPresence(myId: string): Promise<void> {
  const { error } = await db
    .from("community_profiles")
    .update({ last_seen_at: new Date().toISOString() })
    .eq("user_id", myId);
  if (error) {
    // Silencioso se a coluna ainda não existir antes do SQL.
  }
}

export async function getPeerPresence(userIds: string[]): Promise<Record<string, PeerPresenceInfo>> {
  const unique = [...new Set(userIds.filter(Boolean))];
  if (unique.length === 0) return {};
  const { data, error } = await db.rpc("get_peer_presence", { p_user_ids: unique });
  if (error || !Array.isArray(data)) return {};
  const out: Record<string, PeerPresenceInfo> = {};
  for (const row of data as Row[]) {
    const uid = str(row.user_id);
    if (!uid) continue;
    out[uid] = {
      userId: uid,
      online: Boolean(row.online),
      lastSeenAt: str(row.last_seen_at),
      visible: row.visible !== false,
    };
  }
  return out;
}

export type ReceiptStates = {
  delivered: Record<string, number>;
  read: Record<string, number>;
};

export type ReceiptBroadcastPayload = {
  userId: string;
  kind: "delivered" | "read";
  seq: number;
};

const activeReceiptChannels = new Map<string, RealtimeChannel>();

function receiptChannelName(conversationId: string) {
  return `sar-receipts:${conversationId}`;
}

export function broadcastConversationReceipt(
  conversationId: string,
  userId: string,
  kind: "delivered" | "read",
  seq: number,
): void {
  if (!conversationId || !userId || !Number.isFinite(seq) || seq <= 0) return;
  const payload: ReceiptBroadcastPayload = { userId, kind, seq };
  const existing = activeReceiptChannels.get(conversationId);
  if (existing) {
    void existing.send({ type: "broadcast", event: "receipt", payload }).catch(() => undefined);
    return;
  }
  const ch = db.channel(receiptChannelName(conversationId));
  ch.subscribe((status) => {
    if (status === "SUBSCRIBED") {
      void ch
        .send({ type: "broadcast", event: "receipt", payload })
        .catch(() => undefined)
        .finally(() => {
          window.setTimeout(() => {
            if (activeReceiptChannels.get(conversationId) !== ch) {
              void db.removeChannel(ch);
            }
          }, 800);
        });
    } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
      void db.removeChannel(ch);
    }
  });
}

export function subscribeConversationReceipts(
  conversationId: string,
  onReceipt: (payload: ReceiptBroadcastPayload) => void,
): () => void {
  const ch = db.channel(receiptChannelName(conversationId));
  activeReceiptChannels.set(conversationId, ch);
  ch.on("broadcast", { event: "receipt" }, ({ payload }) => {
    const p = payload as Partial<ReceiptBroadcastPayload> | undefined;
    if (!p?.userId || (p.kind !== "delivered" && p.kind !== "read")) return;
    const seq = Number(p.seq ?? 0);
    if (!Number.isFinite(seq) || seq <= 0) return;
    onReceipt({ userId: String(p.userId), kind: p.kind, seq });
  }).subscribe();
  return () => {
    if (activeReceiptChannels.get(conversationId) === ch) {
      activeReceiptChannels.delete(conversationId);
    }
    void db.removeChannel(ch);
  };
}

export async function getConversationReceiptStates(
  conversationId: string,
  myId?: string,
): Promise<ReceiptStates> {
  const delivered: Record<string, number> = {};
  const read: Record<string, number> = {};
  if (!conversationId) return { delivered, read };

  // 1) Tenta RPC completa (entregue + visto com privacidade recíproca).
  const full = await db.rpc("get_conversation_delivery_states", {
    p_conversation_id: conversationId,
  });
  if (!full.error && Array.isArray(full.data)) {
    for (const row of full.data as Row[]) {
      const uid = str(row.user_id);
      if (!uid || (myId && uid === myId)) continue;
      const rSeq = Number(row.last_read_seq ?? 0) || 0;
      const dSeq = Math.max(rSeq, Number(row.last_delivered_seq ?? 0) || 0);
      if (dSeq > 0) delivered[uid] = dSeq;
      if (rSeq > 0) read[uid] = rSeq;
    }
    return { delivered, read };
  }

  // 2) Fallback: RPC antiga de leitura + leitura direta de conversation_members.
  const [rpcRes, memRes] = await Promise.all([
    db.rpc("get_conversation_read_states", { p_conversation_id: conversationId }),
    db
      .from("conversation_members")
      .select("user_id,last_read_seq")
      .eq("conversation_id", conversationId),
  ]);

  if (!rpcRes.error && Array.isArray(rpcRes.data)) {
    for (const row of rpcRes.data as Row[]) {
      const uid = str(row.user_id);
      if (!uid || (myId && uid === myId)) continue;
      const rSeq = Number(row.last_read_seq ?? 0) || 0;
      if (rSeq > 0) {
        read[uid] = rSeq;
        delivered[uid] = Math.max(delivered[uid] ?? 0, rSeq);
      }
    }
  } else if (!memRes.error && Array.isArray(memRes.data)) {
    const memberRows = (memRes.data as Row[]).filter((r) => {
      const uid = str(r.user_id);
      return uid && (!myId || uid !== myId);
    });
    const uids = memberRows.map((r) => str(r.user_id)).filter(Boolean);
    const allIds = myId ? [...new Set([myId, ...uids])] : uids;
    const allowedMap = new Map<string, boolean>();
    if (allIds.length > 0) {
      const profRes = await db
        .from("community_profiles")
        .select("user_id,show_read_receipts")
        .in("user_id", allIds);
      if (!profRes.error && Array.isArray(profRes.data)) {
        for (const p of profRes.data as Row[]) {
          allowedMap.set(str(p.user_id), p.show_read_receipts !== false);
        }
      }
    }
    const myAllowed = myId ? allowedMap.get(myId) !== false : true;
    for (const row of memberRows) {
      const uid = str(row.user_id);
      const rSeq = Number(row.last_read_seq ?? 0) || 0;
      if (rSeq <= 0) continue;
      delivered[uid] = Math.max(delivered[uid] ?? 0, rSeq);
      if (myAllowed && allowedMap.get(uid) !== false) {
        read[uid] = rSeq;
      }
    }
  }

  // Tenta também last_delivered_seq diretamente se a coluna já existir.
  try {
    const dRes = await db
      .from("conversation_members")
      .select("user_id,last_delivered_seq")
      .eq("conversation_id", conversationId);
    if (!dRes.error && Array.isArray(dRes.data)) {
      for (const row of dRes.data as Row[]) {
        const uid = str(row.user_id);
        if (!uid || (myId && uid === myId)) continue;
        const dSeq = Number(row.last_delivered_seq ?? 0) || 0;
        if (dSeq > 0) delivered[uid] = Math.max(delivered[uid] ?? 0, dSeq);
      }
    }
  } catch {
    // Coluna opcional ainda não criada.
  }

  return { delivered, read };
}

export async function getConversationReadStates(
  conversationId: string,
): Promise<Record<string, number>> {
  const { read } = await getConversationReceiptStates(conversationId);
  return read;
}

export async function respondGroupInvite(
  myId: string,
  conversationId: string,
  accept: boolean,
): Promise<void> {
  const rpcName = accept ? "accept_group_invite" : "decline_group_invite";
  const rpcRes = await db.rpc(rpcName, { p_conversation_id: conversationId });
  if (!rpcRes.error) return;
  // Fallback caso as RPCs ainda não estejam aplicadas.
  const { error } = await db
    .from("conversation_members")
    .update({ invite_status: accept ? "accepted" : "declined" })
    .eq("conversation_id", conversationId)
    .eq("user_id", myId);
  if (error) throw new CommunityError(error.message || "Não foi possível responder ao convite.");
  if (accept) {
    await db
      .from("conversations")
      .update({ group_status: "active" })
      .eq("id", conversationId);
  }
}

export async function updateGroupSettings(
  conversationId: string,
  patch: { title?: string; avatarUrl?: string | null; onlyAdminsEdit?: boolean },
): Promise<void> {
  const payload: Record<string, unknown> = {};
  if (patch.title !== undefined) payload.title = patch.title.trim().slice(0, 120);
  if (patch.avatarUrl !== undefined) payload.avatar_url = patch.avatarUrl;
  if (patch.onlyAdminsEdit !== undefined) payload.only_admins_edit = patch.onlyAdminsEdit;
  const { error } = await db.from("conversations").update(payload).eq("id", conversationId);
  assertNoError(error, "Não foi possível atualizar o grupo.");
}

export async function setGroupMemberRole(
  conversationId: string,
  targetUserId: string,
  role: "admin" | "member",
): Promise<void> {
  const { error } = await db
    .from("conversation_members")
    .update({ role })
    .eq("conversation_id", conversationId)
    .eq("user_id", targetUserId);
  assertNoError(error, "Não foi possível alterar o cargo do membro.");
}

export async function addGroupMembers(
  myId: string,
  conversationId: string,
  title: string,
  userIds: string[],
): Promise<void> {
  const invitees = [...new Set(userIds)].filter((id) => id !== myId);
  if (invitees.length === 0) return;
  const rows = invitees.map((userId) => ({
    conversation_id: conversationId,
    user_id: userId,
    role: "member",
    invite_status: "pending",
  }));
  const res = await db
    .from("conversation_members")
    .upsert(rows, { onConflict: "conversation_id,user_id" });
  if (res.error && /column .* does not exist/i.test(String(res.error.message || ""))) {
    await addConversationMembers(
      conversationId,
      invitees.map((userId) => ({ userId, role: "member" })),
    );
  } else {
    assertNoError(res.error, "Não foi possível convidar membros.");
  }
  for (const targetUserId of invitees) {
    void dispatchCommunityPush({
      targetUserId,
      kind: "group_invite",
      title,
      conversationId,
      url: "/comunidade?seccao=mensagens",
    });
  }
}

export async function removeGroupMember(
  conversationId: string,
  targetUserId: string,
): Promise<void> {
  const { error } = await db
    .from("conversation_members")
    .delete()
    .eq("conversation_id", conversationId)
    .eq("user_id", targetUserId);
  assertNoError(error, "Não foi possível remover o membro.");
}

export async function setConversationArchived(
  myId: string,
  conversationId: string,
  archived: boolean,
): Promise<void> {
  const { error } = await db
    .from("conversation_members")
    .update({ archived })
    .eq("conversation_id", conversationId)
    .eq("user_id", myId);
  if (error && !/column .* does not exist/i.test(String(error.message || ""))) {
    throw new CommunityError("Não foi possível atualizar o arquivo da conversa.");
  }
}

export async function listUserNicknames(myId: string): Promise<Record<string, string>> {
  const { data, error } = await db
    .from("user_nicknames")
    .select("target_user_id,nickname")
    .eq("owner_id", myId);
  if (error) return {};
  const map: Record<string, string> = {};
  for (const row of (data ?? []) as Row[]) {
    const id = str(row.target_user_id);
    const nick = str(row.nickname);
    if (id && nick) map[id] = nick;
  }
  return map;
}

export async function setUserNickname(
  myId: string,
  targetUserId: string,
  nickname: string,
): Promise<void> {
  const clean = nickname.trim().slice(0, 40);
  if (!clean) {
    await db
      .from("user_nicknames")
      .delete()
      .eq("owner_id", myId)
      .eq("target_user_id", targetUserId);
    return;
  }
  const { error } = await db.from("user_nicknames").upsert(
    {
      owner_id: myId,
      target_user_id: targetUserId,
      nickname: clean,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "owner_id,target_user_id" },
  );
  if (error && !/relation .* does not exist/i.test(String(error.message || ""))) {
    throw new CommunityError("Não foi possível guardar a alcunha.");
  }
}

async function listMyConversationsInner(
  myId: string,
): Promise<ConversationSummary[]> {
  let memberships = await db
    .from("conversation_members")
    .select("conversation_id,last_read_seq,role,invite_status,archived")
    .eq("user_id", myId);
  if (memberships.error && /column .* does not exist/i.test(String(memberships.error.message || ""))) {
    memberships = await db
      .from("conversation_members")
      .select("conversation_id,last_read_seq,role")
      .eq("user_id", myId);
  }
  assertNoError(memberships.error, "Não foi possível carregar as conversas.");
  const membershipRows = (memberships.data ?? []) as Row[];
  const ids = membershipRows.map((r) => String(r.conversation_id));
  if (ids.length === 0) return [];

  const [conversations, allMembersRes, localMetas] = await Promise.all([
    db.from("conversations").select("*").in("id", ids),
    db
      .from("conversation_members")
      .select("conversation_id,user_id,role,invite_status")
      .in("conversation_id", ids)
      .then((res: { data: Row[] | null; error: { message?: string } | null }) =>
        res.error && /column .* does not exist/i.test(String(res.error.message || ""))
          ? db.from("conversation_members").select("conversation_id,user_id,role").in("conversation_id", ids)
          : res,
      ),
    listLocalConversations(),
  ]);
  assertNoError(conversations.error, "Não foi possível carregar as conversas.");
  assertNoError(allMembersRes.error, "Não foi possível carregar as conversas.");

  const membersByConversation = new Map<string, string[]>();
  const rolesByConversation = new Map<string, Record<string, "admin" | "member">>();
  const statusesByConversation = new Map<string, Record<string, "pending" | "accepted" | "declined">>();
  for (const row of (allMembersRes.data ?? []) as Row[]) {
    const cid = String(row.conversation_id);
    const uid = String(row.user_id);
    const list = membersByConversation.get(cid) ?? [];
    list.push(uid);
    membersByConversation.set(cid, list);
    const roles = rolesByConversation.get(cid) ?? {};
    roles[uid] = row.role === "admin" ? "admin" : "member";
    rolesByConversation.set(cid, roles);
    const statuses = statusesByConversation.get(cid) ?? {};
    const st = row.invite_status;
    statuses[uid] = st === "pending" || st === "declined" ? st : "accepted";
    statusesByConversation.set(cid, statuses);
  }
  const localById = new Map(localMetas.map((m) => [m.conversationId, m]));
  const myMembershipById = new Map(
    membershipRows.map((r) => [String(r.conversation_id), r]),
  );

  const summaries: ConversationSummary[] = ((conversations.data ?? []) as Row[])
    .map((row) => {
      const id = String(row.id);
      const local = localById.get(id);
      const mem = myMembershipById.get(id);
      const readSeq = num(mem?.last_read_seq) ?? 0;
      const lastSeq = Math.max(num(row.last_seq) ?? 0, local?.lastSeq ?? 0);
      const unreadFromSeq = Math.max(0, lastSeq - readSeq);
      const groupStatusRaw = row.group_status;
      const inviteRaw = mem?.invite_status;
      return {
        id,
        kind: (row.kind ?? "direct") as ConversationKind,
        title: str(row.title) || null,
        avatarUrl: str(row.avatar_url) || null,
        groupStatus: (groupStatusRaw === "pending" || groupStatusRaw === "cancelled"
          ? groupStatusRaw
          : "active") as "pending" | "active" | "cancelled",
        onlyAdminsEdit: row.only_admins_edit !== false,
        myRole: (mem?.role === "admin" ? "admin" : "member") as "admin" | "member",
        myInviteStatus: (inviteRaw === "pending" || inviteRaw === "declined"
          ? inviteRaw
          : "accepted") as "pending" | "accepted" | "declined",
        archived: Boolean(mem?.archived),
        memberRoles: rolesByConversation.get(id) ?? {},
        memberStatuses: statusesByConversation.get(id) ?? {},
        createdBy: str(row.created_by) || null,
        runId: str(row.run_id) || null,
        memberIds: membersByConversation.get(id) ?? local?.memberIds ?? [],
        lastSeq,
        lastMessageAt: local?.lastMessageAt ?? null,
        lastMessagePreview: local?.lastMessagePreview ?? null,
        unread: local?.unread ?? unreadFromSeq,
      };
    })
    .filter((c) => c.myInviteStatus !== "declined" && c.groupStatus !== "cancelled");

  return summaries.sort((a, b) =>
    (b.lastMessageAt ?? "").localeCompare(a.lastMessageAt ?? ""),
  );
}

const deliveredCache = new Map<string, number>();

export async function markConversationDelivered(
  myId: string,
  conversationId: string,
  seq: number,
): Promise<void> {
  if (!myId || !conversationId || !Number.isFinite(seq) || seq <= 0) return;
  const cacheKey = `${myId}:${conversationId}`;
  const prev = deliveredCache.get(cacheKey) ?? 0;
  if (seq <= prev) return;
  deliveredCache.set(cacheKey, seq);
  broadcastConversationReceipt(conversationId, myId, "delivered", seq);
  try {
    await db
      .from("conversation_members")
      .update({ last_delivered_seq: seq })
      .eq("conversation_id", conversationId)
      .eq("user_id", myId)
      .or(`last_delivered_seq.is.null,last_delivered_seq.lt.${seq}`);
  } catch {
    // Coluna opcional ainda não aplicada; broadcast já entregou os 2 tracinhos em tempo real.
  }
}

export async function markConversationRead(
  myId: string,
  conversationId: string,
  seq: number,
): Promise<void> {
  await setLocalUnread(conversationId, 0);
  if (!Number.isFinite(seq) || seq <= 0) return;
  // Se o caller mandou MAX_SAFE_INTEGER, resolver para o maior seq real conhecido.
  let safeSeq = seq;
  if (safeSeq > 1_000_000_000_000) {
    const { data: conv } = await db
      .from("conversations")
      .select("last_seq")
      .eq("id", conversationId)
      .maybeSingle();
    safeSeq = Number(conv?.last_seq ?? 0) || 0;
    if (safeSeq <= 0) return;
  }
  broadcastConversationReceipt(conversationId, myId, "delivered", safeSeq);
  broadcastConversationReceipt(conversationId, myId, "read", safeSeq);
  deliveredCache.set(`${myId}:${conversationId}`, Math.max(deliveredCache.get(`${myId}:${conversationId}`) ?? 0, safeSeq));

  // Monotónico e seguro contra NULL: outro dispositivo/notificação antiga nunca
  // faz o last_read_seq andar para trás.
  const { error } = await db
    .from("conversation_members")
    .update({ last_read_seq: safeSeq })
    .eq("conversation_id", conversationId)
    .eq("user_id", myId)
    .or(`last_read_seq.is.null,last_read_seq.lt.${safeSeq}`);
  try {
    await db
      .from("conversation_members")
      .update({ last_delivered_seq: safeSeq })
      .eq("conversation_id", conversationId)
      .eq("user_id", myId)
      .or(`last_delivered_seq.is.null,last_delivered_seq.lt.${safeSeq}`);
  } catch {
    // Coluna opcional.
  }
  assertNoError(error, "Não foi possível marcar a conversa como lida.");
}

// ---------- mensagens E2E ----------

/**
 * Envia mensagem encriptada: seq do servidor (RPC), cópia local imediata e
 * uma linha de relay encriptada por destinatário (expira em 7 dias se ele
 * estiver offline; o servidor apaga após ack dele).
 */
export async function sendMessage(
  myId: string,
  conversationId: string,
  memberIds: string[],
  text: string,
): Promise<SendMessageResult> {
  const trimmed = text.trim();
  if (!trimmed) throw new CommunityError("Mensagem vazia.");
  // Offline: guarda local + fila; envia sozinha quando a internet voltar.
  if (typeof navigator !== "undefined" && !navigator.onLine) {
    const tempSeq = -Date.now();
    await saveLocalMessage({ conversationId, seq: tempSeq, senderId: myId, text: trimmed, createdAt: new Date().toISOString(), mine: true, deleted: false }).catch(() => undefined);
    try {
      const q = JSON.parse(localStorage.getItem("sar-offline-queue") || "[]");
      q.push({ myId, conversationId, memberIds, text: trimmed, tempSeq });
      localStorage.setItem("sar-offline-queue", JSON.stringify(q));
    } catch { /* sem storage */ }
    return { seq: tempSeq, deliveredTo: [], noKeyFor: [] };
  }

  const { data: seqData, error: seqError } = await db.rpc("next_message_seq", {
    p_conversation_id: conversationId,
  });
  if (seqError) {
    throw friendly(seqError, "Não foi possível enviar a mensagem.");
  }
  const seq = Number(seqData);
  if (!Number.isFinite(seq)) {
    throw new CommunityError("Não foi possível enviar a mensagem (sequência inválida).");
  }

  const createdAt = new Date().toISOString();
  const localMsg: LocalMessage = {
    conversationId,
    seq,
    senderId: myId,
    text: trimmed,
    createdAt,
    mine: true,
    deleted: false,
  };
  // Marca persistência e entrega imediatamente para UI/inbox do remetente.
  persistedMessageKeys.add(`${conversationId}:${seq}`);
  emitLocalInboxMessage(localMsg);
  const savePromise = saveLocalMessage(localMsg).catch((err) => {
    persistedMessageKeys.delete(`${conversationId}:${seq}`);
    console.warn("[Comunidade] guardar mensagem local falhou:", err);
  });

  const recipients = [...new Set(memberIds)].filter((id) => id !== myId);
  // Cópia temporária na BD (ciclo de 500/utilizador no servidor):
  // entrega fiável a todos os membros + sincronização de dispositivo
  // novo. Sem chaves por dispositivo a bloquear a entrega.
  const { error } = await db.from("community_messages").insert({
    conversation_id: conversationId,
    seq,
    sender_id: myId,
    body: trimmed.slice(0, 4000),
  });
  await savePromise;
  if (error) {
    throw friendly(error, "Mensagem guardada neste dispositivo, mas não foi entregue.");
  }
  const deliveredTo = recipients;
  const noKeyFor: string[] = [];
  // Push com remetente + tipo/conteúdo limpo: app fechada acorda com a
  // mensagem certa e dá para responder na própria notificação.
  // Reações (__SAR_REACT__) e registos de chamada (__SAR_CALL_LOG__) são silenciosos.
  if (!trimmed.startsWith("__SAR_REACT__") && !trimmed.startsWith("__SAR_CALL_LOG__")) {
    for (const targetUserId of deliveredTo) {
      void dispatchCommunityPush({
        targetUserId,
        kind: "message",
        url: "/comunidade",
        conversationId,
        seq,
        body: trimmed.slice(0, 500),
      });
    }
  }
  return { seq, deliveredTo, noKeyFor };
}

const STORAGE_MEDIA_BUCKET = "scan-photos";
const SAFE_STORAGE_PATH_RE = /^[0-9a-f-]{36}\/chat-media\/[a-zA-Z0-9_.-]{4,96}$/i;

export function isSafeStorageMediaPath(p: unknown): p is string {
  return typeof p === "string" && SAFE_STORAGE_PATH_RE.test(p);
}

export function getTransientMediaPublicUrl(storagePath: string): string {
  const { data } = db.storage.from(STORAGE_MEDIA_BUCKET).getPublicUrl(storagePath);
  return data.publicUrl;
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error ?? new Error("Falha ao converter mídia."));
    reader.readAsDataURL(blob);
  });
}

export function extractStoragePathsFromBody(text: string): string[] {
  if (!text) return [];
  const body = text.replace(/^__SAR_REPLY__\{[^\n]*\}\n/, "");
  const out: string[] = [];
  if (body.startsWith("__SAR_MEDIA__")) {
    try {
      const p = JSON.parse(body.slice(13)) as { items?: Array<{ sp?: unknown }> };
      for (const it of p.items ?? []) {
        if (isSafeStorageMediaPath(it?.sp)) out.push(it.sp);
      }
    } catch {
      /* ignore */
    }
  } else if (body.startsWith("__SAR_EMOJI__")) {
    try {
      const e = JSON.parse(body.slice(13)) as { sp?: unknown };
      if (isSafeStorageMediaPath(e?.sp)) out.push(e.sp);
    } catch {
      /* ignore */
    }
  }
  return out;
}

export async function removeStorageMediaPaths(paths: string[]): Promise<void> {
  const valid = [...new Set(paths.filter((p) => isSafeStorageMediaPath(p)))];
  if (valid.length === 0) return;
  try {
    await db.storage.from(STORAGE_MEDIA_BUCKET).remove(valid);
  } catch {
    /* ignore */
  }
}

export function subscribeMediaAck(
  conversationId: string,
  onAck: (payload: { ids: string[]; paths: string[]; fromUserId?: string }) => void,
): () => void {
  if (!conversationId) return () => undefined;
  const ch = db
    .channel(`sar-media-ack-${conversationId}`)
    .on("broadcast", { event: "media_ack" }, (msg) => {
      const p = (msg?.payload || {}) as {
        ids?: unknown;
        paths?: unknown;
        fromUserId?: unknown;
      };
      const ids = Array.isArray(p.ids) ? p.ids.filter((x): x is string => typeof x === "string") : [];
      const paths = Array.isArray(p.paths)
        ? p.paths.filter((x): x is string => isSafeStorageMediaPath(x))
        : [];
      if (ids.length > 0 || paths.length > 0) {
        onAck({
          ids,
          paths,
          fromUserId: typeof p.fromUserId === "string" ? p.fromUserId : undefined,
        });
      }
    })
    .subscribe();
  return () => {
    void db.removeChannel(ch);
  };
}

export async function ackTransientMedia(params: {
  id: string;
  storagePath?: string;
  conversationId?: string;
  isGroup?: boolean;
}): Promise<void> {
  const { id, storagePath, conversationId, isGroup } = params;
  // 1) RPC na BD (se aplicada): remove da fila efémera e do Storage ao completar destinatários.
  try {
    await db.rpc("ack_transient_chat_media", { p_id: id });
  } catch {
    /* ignora se RPC ainda não existir */
  }
  // 2) Broadcast instantâneo para o remetente limpar o próprio Storage em direto.
  if (conversationId && !isGroup && isSafeStorageMediaPath(storagePath)) {
    try {
      const { data: sess } = await supabase.auth.getSession();
      const myUid = sess.session?.user?.id;
      const ch = db.channel(`sar-media-ack-${conversationId}`);
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        const t = setTimeout(finish, 900);
        ch.subscribe((status) => {
          if (status === "SUBSCRIBED") {
            clearTimeout(t);
            finish();
          }
        });
      });
      await ch.send({
        type: "broadcast",
        event: "media_ack",
        payload: { ids: [id], paths: [storagePath], fromUserId: myUid },
      });
      setTimeout(() => void db.removeChannel(ch), 600);
    } catch {
      /* ignore */
    }
  }
  // 3) Confirmação no endpoint do servidor (limpa relay em memória e Storage com Admin).
  try {
    const headers = await apiAuthHeaders();
    await fetch(getApiUrl("/api/community/media-ack"), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({
        ids: [id],
        paths: isSafeStorageMediaPath(storagePath) ? [storagePath] : [],
        conversationId,
        isGroup: Boolean(isGroup),
      }),
    });
  } catch {
    /* ignore */
  }
}

/** Limpa ficheiros chat-media antigos (>48h) do próprio utilizador se o destinatário nunca os abriu. */
export async function cleanupOrphanedChatMedia(myId: string): Promise<void> {
  if (!myId) return;
  try {
    const key = `sar_chat_media_sweep_${myId}`;
    const last = Number(localStorage.getItem(key) || 0);
    if (Date.now() - last < 30 * 60_000) return;
    localStorage.setItem(key, String(Date.now()));
  } catch {
    /* ignore */
  }
  try {
    const { data: files, error } = await db.storage
      .from(STORAGE_MEDIA_BUCKET)
      .list(`${myId}/chat-media`, { limit: 100 });
    if (error || !files || files.length === 0) return;
    const cutoff = Date.now() - 48 * 60 * 60 * 1000;
    const stalePaths: string[] = [];
    for (const f of files) {
      if (!f?.name) continue;
      const ts = f.created_at ? Date.parse(f.created_at) : 0;
      if (ts > 0 && ts < cutoff) {
        const candidate = `${myId}/chat-media/${f.name}`;
        if (isSafeStorageMediaPath(candidate)) stalePaths.push(candidate);
      }
    }
    if (stalePaths.length > 0) {
      await removeStorageMediaPaths(stalePaths);
    }
  } catch {
    /* ignore */
  }
}

export async function uploadTransientMediaBlob(params: {
  id: string;
  myId: string;
  conversationId: string;
  recipientIds?: string[];
  name: string;
  blob: Blob;
  contentType: string;
  ext: string;
  kind?: "sticker" | "photo";
  viewOnce?: boolean;
  skipLocalCache?: boolean;
  localSrc?: string;
  fallbackDataUrl?: () => Promise<string>;
}): Promise<{ relayed: boolean; storagePath?: string }> {
  const isPhoto = params.kind === "photo";
  await freshSession().catch(() => false);

  if (!params.skipLocalCache) {
    const srcToSave = params.localSrc || (await blobToDataUrl(params.blob).catch(() => ""));
    if (srcToSave) {
      await saveLocalSticker({ id: params.id, name: params.name, src: srcToSave }).catch(
        () => undefined,
      );
    }
  }

  const safeExt = params.ext.replace(/[^a-z0-9]/gi, "").toLowerCase() || "webp";
  const storagePath = `${params.myId}/chat-media/${params.id}.${safeExt}`;

  // Via principal: upload binário direto ao bucket Storage do Supabase (zero limite 4MB JSON,
  // preserva qualidade máxima e GIFs animados sem pesar nas linhas da BD).
  try {
    const { error: uploadErr } = await db.storage
      .from(STORAGE_MEDIA_BUCKET)
      .upload(storagePath, params.blob, {
        contentType: params.contentType || "application/octet-stream",
        upsert: true,
        cacheControl: "3600",
      });
    if (!uploadErr) {
      const pending = [...new Set((params.recipientIds ?? []).filter((u) => u && u !== params.myId))];
      void Promise.resolve(
        db.from("transient_chat_media").upsert({
          id: params.id,
          conversation_id: params.conversationId,
          sender_id: params.myId,
          storage_bucket: STORAGE_MEDIA_BUCKET,
          storage_path: storagePath,
          pending_recipients: pending,
          view_once: Boolean(params.viewOnce),
        }),
      ).catch(() => undefined);
      return { relayed: true, storagePath };
    }
    console.warn("[Comunidade] upload Storage falhou, tentando relay:", uploadErr.message);
  } catch (err) {
    console.warn("[Comunidade] exceção no upload Storage:", err);
  }

  // Fallback: envia data URL para o endpoint do servidor (que guarda em Storage ou RAM efémera)
  const dataUrl =
    params.localSrc ||
    (params.fallbackDataUrl ? await params.fallbackDataUrl() : await blobToDataUrl(params.blob));
  return uploadTransientSticker({
    id: params.id,
    conversationId: params.conversationId,
    name: params.name,
    src: dataUrl,
    kind: isPhoto ? "photo" : "sticker",
    skipLocalCache: true,
  });
}

export async function uploadTransientSticker(params: {
  id: string;
  conversationId: string;
  name: string;
  src: string;
  kind?: "sticker" | "photo";
  skipLocalCache?: boolean;
}): Promise<{ relayed: boolean; storagePath?: string }> {
  if (!params.skipLocalCache) {
    await saveLocalSticker({ id: params.id, name: params.name, src: params.src });
  }
  const isBuiltin = params.id.startsWith("sar_");
  const isPhoto = params.kind === "photo";
  try {
    const headers = await apiAuthHeaders();
    const res = await fetch(getApiUrl("/api/community/stickers"), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({
        id: params.id,
        conversationId: params.conversationId,
        name: params.name,
        kind: isPhoto ? "photo" : "sticker",
        src: params.src,
      }),
    });
    if (!res.ok) {
      let msg = isPhoto
        ? "Não foi possível enviar a foto."
        : "Não foi possível enviar a figurinha.";
      try {
        const body = (await res.json()) as { error?: string };
        if (body?.error) msg = body.error;
      } catch {
        /* ignora corpo não-JSON */
      }
      if (isPhoto) {
        throw new CommunityError(msg);
      }
      return { relayed: false };
    }
    const data = (await res.json().catch(() => ({}))) as { storagePath?: string };
    return { relayed: true, storagePath: data.storagePath };
  } catch (err) {
    if (isBuiltin) return { relayed: false };
    if (isPhoto) {
      if (err instanceof CommunityError) throw err;
      throw new CommunityError("Não foi possível enviar a foto.");
    }
    return { relayed: false };
  }
}

const stickerFetchInFlight = new Map<string, Promise<string | null>>();

export function fetchAndAckTransientSticker(
  id: string,
  opts?: {
    skipLocalCache?: boolean;
    ack?: boolean;
    storagePath?: string;
    name?: string;
    conversationId?: string;
    isGroup?: boolean;
  },
): Promise<string | null> {
  if (!id) return Promise.resolve(null);
  const cacheKey = `${id}:${opts?.storagePath || ""}:${opts?.skipLocalCache ? "nocache" : "cache"}:${opts?.ack === false ? "noack" : "ack"}`;
  const existing = stickerFetchInFlight.get(cacheKey);
  if (existing) return existing;
  const ackParam = opts?.ack === false ? "0" : "1";

  const p = (async () => {
    try {
      // 1) Se tiver storagePath no Supabase Storage, descarrega o binário nítido original
      if (isSafeStorageMediaPath(opts?.storagePath)) {
        const sp = opts.storagePath;
        let downloadedBlob: Blob | null = null;
        try {
          const { data: dlBlob, error: dlErr } = await db.storage
            .from(STORAGE_MEDIA_BUCKET)
            .download(sp);
          if (!dlErr && dlBlob && dlBlob.size > 0) {
            downloadedBlob = dlBlob;
          }
        } catch {
          /* fallback fetch URL pública */
        }
        if (!downloadedBlob) {
          try {
            const pubRes = await fetch(getTransientMediaPublicUrl(sp));
            if (pubRes.ok) {
              const b = await pubRes.blob();
              if (b.size > 0) downloadedBlob = b;
            }
          } catch {
            /* fallback API */
          }
        }
        if (downloadedBlob) {
          const rawUrl = await blobToDataUrl(downloadedBlob);
          // Garante MIME correto caso Storage devolva octet-stream
          const fixedSrc = rawUrl.startsWith("data:application/octet-stream")
            ? rawUrl.replace(
                /^data:application\/octet-stream/,
                sp.endsWith(".gif")
                  ? "data:image/gif"
                  : sp.endsWith(".png")
                    ? "data:image/png"
                    : sp.endsWith(".jpg")
                      ? "data:image/jpeg"
                      : "data:image/webp",
              )
            : rawUrl;
          if (!opts?.skipLocalCache) {
            await saveLocalSticker({
              id,
              name: opts?.name || "Figurinha",
              src: fixedSrc,
            }).catch(() => undefined);
          }
          if (opts?.ack !== false) {
            void ackTransientMedia({
              id,
              storagePath: sp,
              conversationId: opts?.conversationId,
              isGroup: opts?.isGroup,
            });
          }
          return fixedSrc;
        }
      }

      // 2) Fallback: endpoint do servidor /api/community/stickers/:id
      const headers = await apiAuthHeaders();
      const spQuery = isSafeStorageMediaPath(opts?.storagePath)
        ? `&sp=${encodeURIComponent(opts.storagePath)}`
        : "";
      const res = await fetch(
        getApiUrl(`/api/community/stickers/${encodeURIComponent(id)}?ack=${ackParam}${spQuery}`),
        { headers },
      );
      if (!res.ok) return null;
      const data = (await res.json()) as { id?: string; name?: string; src?: string };
      if (!data?.src) return null;
      if (!opts?.skipLocalCache) {
        await saveLocalSticker({ id, name: data.name || opts?.name || "Figurinha", src: data.src });
      }
      if (opts?.ack !== false && isSafeStorageMediaPath(opts?.storagePath)) {
        void ackTransientMedia({
          id,
          storagePath: opts.storagePath,
          conversationId: opts.conversationId,
          isGroup: opts.isGroup,
        });
      }
      return data.src;
    } catch {
      return null;
    } finally {
      stickerFetchInFlight.delete(cacheKey);
    }
  })();
  stickerFetchInFlight.set(cacheKey, p);
  return p;
}

async function processRelayRow(
  myId: string,
  row: Row,
  onMessage: (message: LocalMessage) => void,
  onError?: (error: Error) => void,
): Promise<void> {
  if (String(row.sender_id) === myId) return; // as minhas já estão locais
  if (!row.ciphertext) return; // já confirmada/apagada no servidor
  const conversationId = String(row.conversation_id);
  const seq = Number(row.seq);
  const isForMe = row.recipient_id === myId;
  const ack = async () => {
    // Ack individual só em direct; em grupo apagaria para todos.
    if (!isForMe) return;
    const { error } = await db.rpc("ack_message_relay", { p_id: row.id });
    if (error) console.warn("[Comunidade] ack do relay falhou:", error);
  };

  const existing = await getLocalMessage(conversationId, seq);
  if (existing && !existing.deleted) {
    await ack(); // duplicado (realtime + pendentes): só confirmar
    return;
  }

  let text: string;
  try {
    text = isGroupEnvelope(String(row.ciphertext))
      ? await decryptGroupText(
          myId,
          row.sender_public_key_jwk as JsonWebKey,
          String(row.ciphertext),
          String(row.iv),
        )
      : await decryptText(
          row.sender_public_key_jwk as JsonWebKey,
          String(row.ciphertext),
          String(row.iv),
        );
  } catch (err) {
    // Ciphertext ilegível neste dispositivo (ex.: chave de outro
    // dispositivo): confirmar na mesma para não ficar preso no relay
    // a falhar em loop até expirar.
    console.warn("[Comunidade] mensagem ilegível neste dispositivo:", err);
    onError?.(
      new CommunityError("Recebeste uma mensagem que este dispositivo não consegue ler."),
    );
    await ack();
    return;
  }

  const message: LocalMessage = {
    conversationId,
    seq,
    senderId: String(row.sender_id),
    text,
    createdAt: str(row.created_at) ?? new Date().toISOString(),
    mine: String(row.sender_id) === myId,
    deleted: false,
  };
  const saved = await saveLocalMessage(message);
  // Guardado localmente: o servidor pode apagar o ciphertext.
  await ack();
  if (!saved.deleted) {
    const metas = await listLocalConversations();
    const meta = metas.find((m) => m.conversationId === conversationId);
    if (!message.mine) {
      await setLocalUnread(conversationId, (meta?.unread ?? 0) + 1);
    }
    onMessage(saved);
  }
}

/** Mensagens da cópia temporária na BD: guardar local (permanente).
 * Dedupe de persistência separado por processo, e entrega em memória
 * garantida para CADA subscrição ativa (painel + inbox global + notificações). */
const persistedMessageKeys = new Set<string>();
const localInboxListeners = new Set<(message: LocalMessage) => void>();

/** Notifica imediatamente todas as subscrições ativas (ex.: após envio local). */
export function emitLocalInboxMessage(message: LocalMessage): void {
  for (const cb of localInboxListeners) {
    try {
      cb(message);
    } catch {
      /* listener isolado */
    }
  }
}

async function processDbMessage(
  myId: string,
  row: Row,
  onMessage: (message: LocalMessage) => void,
  seen: Set<string>,
  uiFirst = false,
  replay = false,
): Promise<void> {
  const conversationId = String(row.conversation_id);
  const seq = Number(row.seq);
  const key = `${conversationId}:${seq}`;
  if (seen.has(key)) return;
  seen.add(key);
  if (seen.size > 4000) seen.clear();

  const message: LocalMessage = {
    conversationId,
    seq,
    senderId: String(row.sender_id),
    text: String(row.body ?? ""),
    createdAt: str(row.created_at) ?? new Date().toISOString(),
    mine: String(row.sender_id) === myId,
    deleted: false,
    replay,
  };
  if (!message.text) return;

  // Entrega imediata ao listener desta subscrição em modo realtime
  // mesmo que outro listener já tenha persistido a mensagem no disco.
  if (uiFirst) {
    onMessage(message);
  }

  const alreadyPersisted = persistedMessageKeys.has(key);
  if (!alreadyPersisted) {
    persistedMessageKeys.add(key);
    if (persistedMessageKeys.size > 4000) persistedMessageKeys.clear();
    const existing = await getLocalMessage(conversationId, seq);
    if (existing && !existing.deleted) {
      if (!uiFirst) onMessage({ ...existing, replay });
      return;
    }
    let saved: LocalMessage;
    try {
      saved = await saveLocalMessage(message);
    } catch (e) {
      persistedMessageKeys.delete(key);
      seen.delete(key);
      throw e;
    }
    if (!saved.deleted) {
      if (!message.mine && !replay) {
        const metas = await listLocalConversations();
        const meta = metas.find((m) => m.conversationId === conversationId);
        await setLocalUnread(conversationId, (meta?.unread ?? 0) + 1);
      }
      if (!uiFirst) onMessage({ ...saved, replay });
    }
  } else if (!uiFirst) {
    const existing = await getLocalMessage(conversationId, seq);
    onMessage(existing && !existing.deleted ? existing : message);
  }
}

/** Catch-up direcionado para uma conversa específica ao abri-la, garantindo
 * que mensagens recentes apareçam imediatamente mesmo se o socket caiu. */
export async function syncConversationMessages(
  myId: string,
  conversationId: string,
  limit = 120,
): Promise<LocalMessage[]> {
  if (!myId || !conversationId) return [];
  const { data, error } = await db
    .from("community_messages")
    .select("*")
    .eq("conversation_id", conversationId)
    .order("created_at", { ascending: false })
    .limit(limit);
  if (error || !data) return [];
  const synced: LocalMessage[] = [];
  for (const row of (data as Row[]).reverse()) {
    const seq = Number(row.seq);
    const text = String(row.body ?? "");
    if (!text || !Number.isFinite(seq)) continue;
    const msg: LocalMessage = {
      conversationId,
      seq,
      senderId: String(row.sender_id),
      text,
      createdAt: str(row.created_at) ?? new Date().toISOString(),
      mine: String(row.sender_id) === myId,
      deleted: false,
    };
    const key = `${conversationId}:${seq}`;
    if (!persistedMessageKeys.has(key)) {
      persistedMessageKeys.add(key);
      if (persistedMessageKeys.size > 4000) persistedMessageKeys.clear();
      const existing = await getLocalMessage(conversationId, seq);
      if (!existing || existing.deleted) {
        const saved = await saveLocalMessage(msg).catch(() => msg);
        synced.push(saved);
        continue;
      }
      synced.push(existing);
    } else {
      synced.push(msg);
    }
  }
  return synced;
}

/**
 * Caixa de entrada: entrega pendentes do relay + realtime. Cada mensagem
 * é desencriptada, guardada local e confirmada (servidor apaga o
 * ciphertext). Devolve função para cancelar a subscrição.
 */
export function subscribeInbox(
  myId: string,
  onMessage: (message: LocalMessage) => void,
  onError?: (error: Error) => void,
): () => void {
  let cancelled = false;
  const seen = new Set<string>();
  const wrappedOnMessage = (msg: LocalMessage) => {
    if (cancelled) return;
    const key = `${msg.conversationId}:${msg.seq}`;
    seen.add(key);
    onMessage(msg);
  };
  localInboxListeners.add(wrappedOnMessage);

  // Novo sistema: realtime + leitura do ciclo atual na BD (é isto que
  // sincroniza um dispositivo/conta nova com as mensagens recentes).
  const dbChannel: RealtimeChannel = db
    .channel(`community-messages-${myId}-${Math.random().toString(36).slice(2, 8)}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "community_messages" },
      (payload) => {
        if (cancelled) return;
        void processDbMessage(myId, payload.new as Row, onMessage, seen, true).catch(
          (err) => onError?.(friendly(err, "Erro a receber mensagem.")),
        );
      },
    )
    .subscribe();
  // Catch-up: sincronização inicial (dispositivo novo) E recuperação
  // quando o realtime cai (background/troca de rede) — sem isto a
  // mensagem só aparecia ao remontar a página (atraso grande).
  let catchingUp = false;
  const catchUp = async (limit: number) => {
    if (catchingUp || cancelled) return;
    catchingUp = true;
    try {
      const { data: memberships } = await db
        .from("conversation_members")
        .select("conversation_id")
        .eq("user_id", myId);
      const ids = ((memberships ?? []) as Row[]).map((r) => String(r.conversation_id));
      if (!ids.length || cancelled) return;
      const { data, error } = await db
        .from("community_messages")
        .select("*")
        .in("conversation_id", ids)
        .order("created_at", { ascending: false })
        .limit(limit);
      if (cancelled || error) return;
      const rows = ((data ?? []) as Row[]).reverse();
      for (let i = 0; i < rows.length; i++) {
        if (cancelled) return;
        // Pré-carregado = replay silencioso; ceder a thread a cada 20
        // (2000 mensagens em série = ANR "não está a responder").
        await processDbMessage(myId, rows[i], onMessage, seen, false, true).catch(() => undefined);
        if (i % 20 === 19) await new Promise((r) => setTimeout(r, 0));
      }
    } finally { catchingUp = false; }
  };
  void catchUp(300);
  const onWake = () => {
    if (document.visibilityState === "visible") void catchUp(200);
  };
  document.addEventListener("visibilitychange", onWake);
  window.addEventListener("online", onWake);
  const channel: RealtimeChannel = db
    .channel(`community-inbox-${myId}-${Math.random().toString(36).slice(2, 8)}`)
    .on(
      "postgres_changes",
      {
        // Sem filtro: direct tem recipient_id=eu, grupo tem null.
        // A RLS só entrega linhas de conversas de que sou membro.
        event: "INSERT",
        schema: "public",
        table: "message_relay",
      },
      (payload) => {
        if (cancelled) return;
        void processRelayRow(myId, payload.new as Row, wrappedOnMessage, onError).catch(
          (err) => onError?.(friendly(err, "Erro a receber mensagem.")),
        );
      },
    )
    .subscribe();

  void (async () => {
    const { data, error } = await db
      .from("message_relay")
      .select("*")
      .or(`recipient_id.eq.${myId},recipient_id.is.null`)
      .neq("sender_id", myId)
      .neq("ciphertext", "")
      .order("created_at", { ascending: true });
    if (cancelled) return;
    if (error) {
      onError?.(friendly(error, "Não foi possível carregar mensagens pendentes."));
      return;
    }
    for (const row of (data ?? []) as Row[]) {
      if (cancelled) return;
      await processRelayRow(myId, row, wrappedOnMessage, onError).catch((err) =>
        onError?.(friendly(err, "Erro a receber mensagem.")),
      );
    }
  })();

  return () => {
    cancelled = true;
    localInboxListeners.delete(wrappedOnMessage);
    document.removeEventListener("visibilitychange", onWake);
    window.removeEventListener("online", onWake);
    void db.removeChannel(dbChannel);
    void db.removeChannel(channel);
  };
}

/** Apagamentos para todos (tombstones) em realtime. */
export function subscribeTombstones(
  onDelete: (event: {
    conversationId: string;
    seq: number;
    senderId: string;
  }) => void,
  onError?: (error: Error) => void,
): () => void {
  const channel: RealtimeChannel = db
    .channel(`community-tombstones-${Math.random().toString(36).slice(2, 8)}`)
    .on(
      "postgres_changes",
      { event: "INSERT", schema: "public", table: "message_tombstones" },
      (payload) => {
        const row = payload.new as Row;
        const event = {
          conversationId: String(row.conversation_id),
          seq: Number(row.seq),
          senderId: String(row.sender_id),
        };
        void markLocalDeleted(event.conversationId, event.seq, {
          forEveryone: row.deleted_for_everyone !== false,
        })
          .then(() => onDelete(event))
          .catch((err) => onError?.(friendly(err, "Erro a apagar mensagem.")));
      },
    )
    .subscribe();
  return () => {
    void db.removeChannel(channel);
  };
}

/** Apagar só para mim (local; os outros continuam a ver). */
export async function deleteMessageMine(
  conversationId: string,
  seq: number,
): Promise<void> {
  await markLocalDeleted(conversationId, seq, { forEveryone: false });
}

/** Apagar para todos: tombstone no servidor + limpar mídia do Storage + apagar local já. */
export async function deleteMessageEveryone(
  conversationId: string,
  seq: number,
): Promise<void> {
  const existing = await getLocalMessage(conversationId, seq).catch(() => null);
  const pathsToClean = existing?.text ? extractStoragePathsFromBody(existing.text) : [];
  await markLocalDeleted(conversationId, seq, { forEveryone: true });
  if (pathsToClean.length > 0) {
    void removeStorageMediaPaths(pathsToClean);
  }
  const { error } = await db.rpc("delete_message_for_everyone", {
    p_conversation_id: conversationId,
    p_seq: seq,
  });
  if (error) {
    throw friendly(
      error,
      "Mensagem apagada neste dispositivo, mas não foi possível apagar para todos.",
    );
  }
}

// ---------- zonas seguras (só no dispositivo) ----------

function mapSafeZone(row: Row): SafeZone {
  return {
    id: String(row.id),
    label: String(row.label ?? "Zona segura"),
    lat: Number(row.lat),
    lng: Number(row.lng),
    radiusM: num(row.radius_m) ?? 300,
  };
}

/**
 * Zonas seguras vivem no servidor (safe_zones, RLS só-próprio) porque é lá
 * que publish_presence as impõe; o cache local serve o check instantâneo
 * no cliente. Sem servidor ainda, funciona só local.
 */
export async function listSafeZones(myId: string): Promise<SafeZone[]> {
  const { data, error } = await db
    .from("safe_zones")
    .select("*")
    .eq("user_id", myId);
  if (error) {
    if (isCommunityNotReady(error)) return listLocalSafeZones();
    throw friendly(error, "Não foi possível carregar as zonas seguras.");
  }
  const zones = ((data ?? []) as Row[]).map(mapSafeZone);
  await saveLocalSafeZones(zones);
  return zones;
}

export async function addSafeZone(
  myId: string,
  zone: { label: string; lat: number; lng: number; radiusM?: number },
): Promise<SafeZone> {
  const radiusM = Math.min(5000, Math.max(50, Math.round(zone.radiusM ?? 300)));
  const { data, error } = await db
    .from("safe_zones")
    .insert({
      user_id: myId,
      label: zone.label.trim().slice(0, 60) || "casa",
      lat: zone.lat,
      lng: zone.lng,
      radius_m: radiusM,
    })
    .select("*")
    .single();
  if (error && !isCommunityNotReady(error)) {
    throw friendly(error, "Não foi possível guardar a zona segura.");
  }
  const created: SafeZone =
    !error && data
      ? mapSafeZone(data as Row)
      : {
          id:
            typeof crypto !== "undefined" && "randomUUID" in crypto
              ? crypto.randomUUID()
              : `zone-${Date.now().toString(36)}`,
          label: zone.label.trim() || "Zona segura",
          lat: zone.lat,
          lng: zone.lng,
          radiusM,
        };
  const zones = await listLocalSafeZones();
  await saveLocalSafeZones([...zones.filter((z) => z.id !== created.id), created]);
  // Entrar numa zona nova sai do mapa já, se lá estiver.
  await stopPresence(myId).catch(() => undefined);
  return created;
}

export async function removeSafeZone(myId: string, zoneId: string): Promise<void> {
  const { error } = await db
    .from("safe_zones")
    .delete()
    .eq("id", zoneId)
    .eq("user_id", myId);
  if (error && !isCommunityNotReady(error)) {
    throw friendly(error, "Não foi possível remover a zona segura.");
  }
  const zones = await listLocalSafeZones();
  await saveLocalSafeZones(zones.filter((z) => z.id !== zoneId));
}

export async function isInSafeZone(lat: number, lng: number): Promise<boolean> {
  const zones = await listLocalSafeZones();
  return zones.some(
    (zone) => haversineMeters(lat, lng, zone.lat, zone.lng) <= zone.radiusM,
  );
}

// ---------- presença (localização) ----------

/**
 * Publica presença SE houver consentimento explícito e fora de zonas
 * seguras. Devolve false quando não publicou (sem consentimento,
 * invisível ou dentro de zona segura — nesses casos apaga qualquer
 * presença anterior). Nunca pede GPS: as coordenadas vêm da UI, que só
 * deve obtê-las após consentimento e com mapa/atividade aberto.
 */
export async function publishPresence(
  myId: string,
  input: PresenceInput,
): Promise<boolean> {
  const privacy = await getPrivacyState(myId);
  if (!privacy.trackingConsent || input.visibility === "invisible") {
    await stopPresence(myId).catch(() => undefined);
    return false;
  }
  // Parar atividade = sair do mapa (o servidor faz o mesmo com idle).
  if (input.status !== "running") {
    await stopPresence(myId).catch(() => undefined);
    return false;
  }
  if (await isInSafeZone(input.lat, input.lng)) {
    await stopPresence(myId).catch(() => undefined);
    return false;
  }

  // Perfil privado: só amigos/autorizados. Público: qualquer pessoa só
  // durante atividade running (aqui já garantido acima).
  let effectiveVisibility = input.visibility;
  if (privacy.profilePrivacy === "private" && effectiveVisibility !== "friends") {
    effectiveVisibility = "friends";
  }

  // A exata vai ao servidor (presença expira em 60 s) mas NUNCA é
  // exposta sem autorização: RLS da presence só deixa ler a linha a
  // quem pode ver exata e get_nearby_presence devolve aproximada
  // (desvio real de 80 m) a todos os outros. Antes, o modo aproximado
  // arredondava para grelha de ~500 m no cliente: dois telemóveis no
  // mesmo sítio apareciam a ~200 m um do outro (Zerox).
  const coords = { lat: input.lat, lng: input.lng };

  const { data, error } = await db.rpc("publish_presence", {
    p_lat: coords.lat,
    p_lng: coords.lng,
    p_status: input.status,
    p_visibility: effectiveVisibility,
    p_heading: input.heading ?? null,
    p_speed_mps: input.speedMps ?? null,
    p_pace_sec_km:
      input.paceSecKm != null ? Math.round(input.paceSecKm) : null,
  });
  if (error) {
    if (isCommunityNotReady(error)) {
      throw new CommunityError(NOT_READY_MESSAGE, { notReady: true });
    }
    throw friendly(error, "Não foi possível publicar a presença.");
  }
  // false = servidor ocultou (sem consentimento/zona segura/invisível).
  return data === true;
}

/** Sai do mapa já (RPC stop_presence; fallback apagar a linha). */
export async function stopPresence(myId: string): Promise<void> {
  const { error } = await db.rpc("stop_presence");
  if (!error) return;
  if (isCommunityNotReady(error)) {
    const { error: deleteError } = await db
      .from("presence")
      .delete()
      .eq("user_id", myId);
    if (deleteError && !isCommunityNotReady(deleteError)) {
      throw friendly(deleteError, "Não foi possível sair do mapa.");
    }
    return;
  }
  throw friendly(error, "Não foi possível sair do mapa.");
}

let activeHeartbeatStop: (() => void) | null = null;

export function stopPresenceHeartbeat(): void {
  activeHeartbeatStop?.();
}

/**
 * Heartbeat de presença (5s) só enquanto a atividade/mapa está aberto:
 * pausa com a app escondida (sem rastreio em background), retoma ao
 * voltar, para quando getState devolve null (atividade terminada) e
 * apaga a presença ao parar/sair da página. Sem consentimento, nem
 * arranca o loop. Devolve função para parar manualmente.
 */
export function startPresenceHeartbeat(
  myId: string,
  getState: () => PresenceInput | null,
  opts?: { intervalMs?: number; onError?: (error: Error) => void },
): () => void {
  stopPresenceHeartbeat();
  let stopped = false;
  let timer: ReturnType<typeof setInterval> | null = null;

  const tick = async () => {
    if (stopped) return;
    if (typeof document !== "undefined" && document.hidden) return;
    const state = getState();
    if (!state) {
      stop();
      return;
    }
    try {
      await publishPresence(myId, state);
    } catch (err) {
      opts?.onError?.(friendly(err, "Erro a publicar presença."));
    }
  };

  const onVisibilityChange = () => {
    if (typeof document !== "undefined" && !document.hidden) void tick();
  };
  const onPageHide = () => {
    void stopPresence(myId).catch(() => undefined);
  };

  const stop = () => {
    if (stopped) return;
    stopped = true;
    if (timer) clearInterval(timer);
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", onVisibilityChange);
    }
    if (typeof window !== "undefined") {
      window.removeEventListener("pagehide", onPageHide);
    }
    if (activeHeartbeatStop === stop) activeHeartbeatStop = null;
    // Parar atividade = sair do mapa.
    void stopPresence(myId).catch(() => undefined);
  };

  void (async () => {
    const privacy = await getPrivacyState(myId).catch(() => ({
      trackingConsent: false,
      profilePrivacy: "private" as ProfilePrivacy,
    }));
    if (stopped) return;
    if (!privacy.trackingConsent) {
      opts?.onError?.(
        new CommunityError(
          "Rastreio desligado. Ativa a permissão de localização da Comunidade para apareceres no mapa.",
        ),
      );
      stopped = true;
      if (activeHeartbeatStop === stop) activeHeartbeatStop = null;
      return;
    }
    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisibilityChange);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("pagehide", onPageHide);
    }
    await tick();
    if (!stopped) timer = setInterval(() => void tick(), opts?.intervalMs ?? 5000);
  })();

  activeHeartbeatStop = stop;
  return stop;
}

function mapNearbyRow(row: Row, fromLat: number, fromLng: number): NearbyPerson | null {
  const lat = num(row.lat);
  const lng = num(row.lng);
  if (lat === null || lng === null) return null;
  return {
    userId: String(row.user_id),
    username: str(row.username),
    displayName: str(row.display_name),
    avatarUrl: str(row.avatar_url),
    lat,
    lng,
    heading: num(row.heading),
    speedMps: num(row.speed_mps),
    paceSecKm: num(row.pace_sec_km),
    status: row.status === "running" ? "running" : "idle",
    visibility: (row.visibility ?? "nearby") as CommunityVisibility,
    approx: row.is_exact !== true,
    distanceM: num(row.distance_m) ?? haversineMeters(fromLat, fromLng, lat, lng),
    updatedAt: str(row.updated_at),
  };
}

/**
 * Pessoas perto. Via RPC get_nearby_presence (servidor decide exata vs
 * aproximada, amigos vs estranhos, bloqueios e perfil privado/público).
 * Fallback sem RPC: só presença pública em atividade, coordenadas
 * aproximadas.
 */
export async function fetchNearby(
  myId: string | null,
  lat: number,
  lng: number,
  radiusM = 5000,
): Promise<NearbyPerson[]> {
  const { data, error } = await db.rpc("get_nearby_presence", {
    p_lat: lat,
    p_lng: lng,
    p_radius_km: radiusM / 1000,
  });
  if (!error) {
    return ((data ?? []) as Row[])
      .map((row) => mapNearbyRow(row, lat, lng))
      .filter((p): p is NearbyPerson => p !== null && p.userId !== myId)
      .sort((a, b) => (a.distanceM ?? 0) - (b.distanceM ?? 0));
  }
  if (!isCommunityNotReady(error)) {
    throw friendly(error, "Não foi possível carregar pessoas perto de ti.");
  }

  const { data: rows, error: selectError } = await db
    .from("presence")
    .select("*")
    .in("visibility", ["nearby", "running"])
    .eq("status", "running")
    .gt("expires_at", new Date().toISOString());
  assertNoError(selectError, "Não foi possível carregar pessoas perto de ti.");
  const people: NearbyPerson[] = [];
  for (const row of (rows ?? []) as Row[]) {
    if (myId && String(row.user_id) === myId) continue;
    // Fallback nunca expõe exata: só aproximada.
    const approxLat = num(row.approx_lat) ?? num(row.lat);
    const approxLng = num(row.approx_lng) ?? num(row.lng);
    if (approxLat === null || approxLng === null) continue;
    const distanceM = haversineMeters(lat, lng, approxLat, approxLng);
    if (distanceM > radiusM) continue;
    people.push({
      userId: String(row.user_id),
      username: null,
      displayName: null,
      avatarUrl: null,
      lat: approxLat,
      lng: approxLng,
      heading: num(row.heading),
      speedMps: num(row.speed_mps),
      paceSecKm: num(row.pace_sec_km),
      status: "running",
      visibility: (row.visibility ?? "nearby") as CommunityVisibility,
      approx: true,
      distanceM,
      updatedAt: str(row.updated_at),
    });
  }
  const profiles = await fetchProfiles(people.map((p) => p.userId)).catch(
    () => new Map<string, CommunityProfile>(),
  );
  for (const person of people) {
    const profile = profiles.get(person.userId);
    if (profile) {
      person.displayName = profile.displayName;
      person.avatarUrl = profile.avatarUrl;
    }
  }
  return people.sort((a, b) => (a.distanceM ?? 0) - (b.distanceM ?? 0));
}

/** Mudanças de presença em realtime (a UI refaz fetchNearby). */
export function subscribePresence(
  onChange: (event: { userId: string; type: "INSERT" | "UPDATE" | "DELETE" }) => void,
): () => void {
  const channel: RealtimeChannel = db
    .channel(`community-presence-${Math.random().toString(36).slice(2, 8)}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "presence" },
      (payload) => {
        const row = (payload.new ?? payload.old) as Row;
        if (row?.user_id) {
          onChange({
            userId: String(row.user_id),
            type: payload.eventType as "INSERT" | "UPDATE" | "DELETE",
          });
        }
      },
    )
    .subscribe();
  return () => {
    void db.removeChannel(channel);
  };
}

// ---------- corridas ----------

function mapRun(row: Row): Run {
  return {
    id: String(row.id),
    creatorId: String(row.creator_id),
    title: String(row.title ?? ""),
    startsAt: str(row.starts_at),
    distanceKm: num(row.distance_km),
    paceSecKm: num(row.pace_sec_km),
    meetLat: num(row.meet_lat),
    destination: str(row.destination) || null,
    meetLng: num(row.meet_lng),
    visibility: str(row.visibility),
    status: str(row.status),
    creatorName: null,
    creatorAvatarUrl: null,
  };
}

export async function listRuns(opts?: {
  status?: string;
  limit?: number;
}): Promise<Run[]> {
  let query = db.from("runs").select("*").order("starts_at", { ascending: true });
  if (opts?.status) query = query.eq("status", opts.status);
  const { data, error } = await query.limit(opts?.limit ?? 50);
  assertNoError(error, "Não foi possível carregar as corridas.");
  const runs = ((data ?? []) as Row[]).map(mapRun);
  // Foto/nome do criador no convite e na corrida (Zerox).
  const creators = await fetchProfiles([...new Set(runs.map((r) => r.creatorId))]).catch(
    () => new Map(),
  );
  for (const run of runs) {
    const cp = creators.get(run.creatorId);
    if (cp) {
      run.creatorName = cp.displayName;
      run.creatorAvatarUrl = cp.avatarUrl;
    }
  }
  return runs;
}

async function getOrCreateRunConversation(
  myId: string,
  runId: string,
  title?: string,
): Promise<string> {
  const { data, error } = await db
    .from("conversations")
    .select("id")
    .eq("run_id", runId)
    .eq("kind", "run")
    .limit(1);
  assertNoError(error, "Não foi possível abrir a conversa da corrida.");
  const found = ((data ?? []) as Row[])[0];
  if (found) return String(found.id);

  const { data: created, error: createError } = await db
    .from("conversations")
    .insert({ kind: "run", title: title ?? null, created_by: myId, run_id: runId })
    .select("id")
    .single();
  assertNoError(createError, "Não foi possível criar a conversa da corrida.");
  const conversationId = String((created as Row).id);
  await addConversationMembers(conversationId, [{ userId: myId, role: "admin" }]);
  await upsertLocalConversation({
    conversationId,
    kind: "run",
    title: title ?? null,
    runId,
  });
  return conversationId;
}

export async function createRun(
  myId: string,
  input: {
    title: string;
    startsAt?: string | null;
    distanceKm?: number | null;
    paceSecKm?: number | null;
    meetLat?: number | null;
    destination?: string | null;
    meetLng?: number | null;
    visibility?: string;
  },
): Promise<{ run: Run; conversationId: string }> {
  const { data, error } = await db
    .from("runs")
    .insert({
      creator_id: myId,
      title: input.title,
      starts_at: input.startsAt ?? new Date().toISOString(),
      distance_km: input.distanceKm ?? null,
      pace_sec_km: input.paceSecKm ?? null,
      meet_lat: input.meetLat ?? null,
      destination: input.destination ?? null,
      meet_lng: input.meetLng ?? null,
      visibility: input.visibility ?? "friends",
      status: "scheduled",
    })
    .select("*")
    .single();
  assertNoError(error, "Não foi possível criar a corrida.");
  const run = mapRun(data as Row);
  const { error: participantError } = await db.from("run_participants").upsert(
    { run_id: run.id, user_id: myId, status: "joined" },
    { onConflict: "run_id,user_id" },
  );
  assertNoError(participantError, "Corrida criada, mas falhou a inscrição.");
  const conversationId = await getOrCreateRunConversation(myId, run.id, run.title);
  return { run, conversationId };
}

export async function joinRun(myId: string, runId: string): Promise<string> {
  const { error } = await db.from("run_participants").upsert(
    { run_id: runId, user_id: myId, status: "joined" },
    { onConflict: "run_id,user_id" },
  );
  assertNoError(error, "Não foi possível entrar na corrida.");
  const conversationId = await getOrCreateRunConversation(myId, runId);
  await addConversationMembers(conversationId, [{ userId: myId, role: "member" }]);
  return conversationId;
}

/** Convida pessoas: participante `invited` + membros da conversa da corrida. */
export async function inviteToRun(
  myId: string,
  runId: string,
  userIds: string[],
): Promise<string> {
  const invitees = [...new Set(userIds)].filter((id) => id !== myId);
  if (invitees.length > 0) {
    const { error } = await db.from("run_participants").upsert(
      invitees.map((userId) => ({ run_id: runId, user_id: userId, status: "invited" })),
      { onConflict: "run_id,user_id", ignoreDuplicates: true },
    );
    assertNoError(error, "Não foi possível convidar para a corrida.");
  }
  const conversationId = await getOrCreateRunConversation(myId, runId);
  await addConversationMembers(
    conversationId,
    invitees.map((userId) => ({ userId, role: "member" })),
  );
  for (const targetUserId of invitees) {
    void dispatchCommunityPush({
      targetUserId,
      kind: "run",
      conversationId,
      url: `/comunidade?seccao=mensagens&conversa=${conversationId}`,
    });
  }
  return conversationId;
}

export async function respondRunInvite(
  myId: string,
  runId: string,
  accept: boolean,
): Promise<void> {
  const { error } = await db
    .from("run_participants")
    .update({ status: accept ? "joined" : "declined" })
    .eq("run_id", runId)
    .eq("user_id", myId);
  assertNoError(error, "Não foi possível responder ao convite.");
}

/** Termina a minha corrida: servidor regista distância/duração,
 *  liquida apostas aceites para o primeiro a completar o alvo e o
 *  pote vira Recompensa reivindicável no perfil. */
export async function finishRun(
  myId: string,
  runId: string,
  stats: { distanceKm: number; durationSec: number },
): Promise<void> {
  const { error } = await db.rpc("finish_run", {
    p_run_id: runId,
    p_distance_km: stats.distanceKm,
    p_duration_sec: Math.round(stats.durationSec),
  });
  if (error) throw friendly(error, "Não foi possível terminar a corrida.");
  stopPresenceHeartbeat();
  await stopPresence(myId).catch(() => undefined);
}

/** Criador cancela a corrida (apostas reembolsadas no servidor). */
export async function cancelRun(runId: string): Promise<void> {
  const { error } = await db.rpc("cancel_run", { p_run_id: runId });
  if (error) throw friendly(error, "Não foi possível cancelar a corrida.");
}

/** Arquivar/desarquivar ou remover (só terminadas) da minha lista. */
export async function setRunListState(
  myId: string,
  runId: string,
  state: "archived" | "removed" | "visible",
): Promise<void> {
  const patch =
    state === "archived"
      ? { archived_at: new Date().toISOString(), removed_at: null }
      : state === "removed"
        ? { removed_at: new Date().toISOString(), archived_at: null }
        : { archived_at: null, removed_at: null };
  const { error } = await db
    .from("run_participants")
    .update(patch)
    .eq("run_id", runId)
    .eq("user_id", myId);
  assertNoError(error, "Não foi possível atualizar a lista de corridas.");
}

/** As minhas participações (para ver convites recebidos e o meu estado). */
export async function listMyRunParticipations(
  myId: string,
): Promise<{ runId: string; status: string; archived: boolean; removed: boolean }[]> {
  const { data, error } = await db
    .from("run_participants")
    .select("run_id,status,archived_at,removed_at")
    .eq("user_id", myId);
  assertNoError(error, "Não foi possível carregar os teus convites de corrida.");
  return ((data ?? []) as Row[]).map((r) => ({
    runId: String(r.run_id),
    status: String(r.status ?? ""),
    archived: !!r.archived_at,
    removed: !!r.removed_at,
  }));
}

export async function listRunParticipants(runId: string): Promise<RunParticipant[]> {
  const { data, error } = await db
    .from("run_participants")
    .select("*")
    .eq("run_id", runId);
  assertNoError(error, "Não foi possível carregar os participantes.");
  const rows = (data ?? []) as Row[];
  const profiles = await fetchProfiles(rows.map((r) => String(r.user_id)));
  return rows.map((row) => ({
    runId: String(row.run_id),
    userId: String(row.user_id),
    status: String(row.status ?? ""),
    distanceKm: num(row.distance_km),
    durationSec: num(row.duration_sec),
    avgPaceSecKm: num(row.avg_pace_sec_km),
    gpsVerified: row.gps_verified === true,
    profile: profiles.get(String(row.user_id)) ?? null,
  }));
}

// ---------- refeições partilhadas ----------

export async function shareMeal(
  myId: string,
  input: {
    runId?: string | null;
    foodName: string;
    calories?: number | null;
    photoUrl?: string | null;
  },
): Promise<MealShare> {
  const { data, error } = await db
    .from("meal_shares")
    .insert({
      run_id: input.runId ?? null,
      user_id: myId,
      food_name: input.foodName,
      calories: input.calories ?? null,
      photo_url: input.photoUrl ?? null,
    })
    .select("*")
    .single();
  assertNoError(error, "Não foi possível partilhar a refeição.");
  const row = data as Row;
  return {
    id: String(row.id),
    runId: str(row.run_id),
    userId: String(row.user_id),
    foodName: String(row.food_name ?? ""),
    calories: num(row.calories),
    photoUrl: str(row.photo_url),
  };
}

export async function listMealShares(runId: string): Promise<MealShare[]> {
  const { data, error } = await db
    .from("meal_shares")
    .select("*")
    .eq("run_id", runId);
  assertNoError(error, "Não foi possível carregar as refeições partilhadas.");
  return ((data ?? []) as Row[]).map((row) => ({
    id: String(row.id),
    runId: str(row.run_id),
    userId: String(row.user_id),
    foodName: String(row.food_name ?? ""),
    calories: num(row.calories),
    photoUrl: str(row.photo_url),
  }));
}

// ---------- carteira + apostas (Scans) ----------

export async function getWallet(myId: string): Promise<Wallet> {
  const { data, error } = await db
    .from("scan_wallets")
    .select("*")
    .eq("user_id", myId)
    .maybeSingle();
  assertNoError(error, "Não foi possível carregar a carteira.");
  if (!data) return { userId: myId, balance: 0, held: 0, fragments: 0 };
  const row = data as Row;
  return {
    userId: myId,
    balance: num(row.balance) ?? 0,
    held: num(row.held) ?? 0,
    fragments: num(row.fragments) ?? 0,
  };
}

function mapBet(row: Row): Bet {
  return {
    id: String(row.id),
    runId: str(row.run_id),
    creatorId: String(row.creator_id),
    opponentId: str(row.opponent_id),
    stakeScans: num(row.stake_scans) ?? 0,
    condition: str(row.condition),
    status: str(row.status),
    winnerId: str(row.winner_id),
  };
}

export async function listBets(opts?: {
  runId?: string;
  userId?: string;
}): Promise<Bet[]> {
  let query = db.from("bets").select("*");
  if (opts?.runId) query = query.eq("run_id", opts.runId);
  if (opts?.userId) {
    query = query.or(`creator_id.eq.${opts.userId},opponent_id.eq.${opts.userId}`);
  }
  const { data, error } = await query;
  assertNoError(error, "Não foi possível carregar as apostas.");
  return ((data ?? []) as Row[]).map(mapBet);
}

/** Aposta Scans numa corrida (débito/held tratados no servidor via RPC). */
export async function placeBet(
  runId: string,
  stakeScans: number,
  condition: string,
): Promise<string> {
  if (!Number.isInteger(stakeScans) || stakeScans <= 0) {
    throw new CommunityError("Valor da aposta inválido.");
  }
  const { data, error } = await db.rpc("place_bet", {
    p_run_id: runId,
    p_stake_scans: stakeScans,
    p_condition: condition,
  });
  if (error) throw friendly(error, "Não foi possível fazer a aposta.");
  return String(data);
}

export async function acceptBet(betId: string): Promise<void> {
  const { error } = await db.rpc("accept_bet", { p_bet_id: betId });
  if (error) throw friendly(error, "Não foi possível aceitar a aposta.");
}

export async function cancelBet(betId: string): Promise<void> {
  const { error } = await db.rpc("cancel_bet", { p_bet_id: betId });
  if (error) throw friendly(error, "Não foi possível cancelar a aposta.");
}

// ---------- chamadas (sinalização) ----------
//
// Reutiliza o padrão existente do CallContext: broadcast realtime no canal
// `call_signals_<userId>` (evento "call-signal") + tabela `active_calls`
// (caller_id/receiver_id/status), e grava também em `call_signals`
// (kind ringing/accepted/declined/ended, expira em 2 min no servidor)
// para o sinal sobreviver a app fechada/reaberta.

const CALL_SIGNAL_KIND: Record<CallSignalType, string> = {
  CALL_REQUEST: "ringing",
  CALL_RESPONSE: "accepted",
  REJECTED: "declined",
  ENDED: "ended",
};
const CALL_SIGNAL_TYPE: Record<string, CallSignalType> = {
  ringing: "CALL_REQUEST",
  accepted: "CALL_RESPONSE",
  declined: "REJECTED",
  ended: "ENDED",
};

export async function startCallSignal(
  myId: string,
  targetId: string,
  type: CallSignalType,
  payload?: Record<string, unknown>,
): Promise<void> {
  const callId =
    typeof payload?.callId === "string"
      ? payload.callId
      : typeof crypto !== "undefined" && "randomUUID" in crypto
        ? crypto.randomUUID()
        : undefined;
  if (callId) {
    const { error } = await db.from("call_signals").insert({
      call_id: callId,
      from_user: myId,
      to_user: targetId,
      kind: CALL_SIGNAL_KIND[type],
      payload: { ...payload, callId },
    });
    if (error && !isCommunityNotReady(error)) {
      console.warn("[Comunidade] gravar call_signals falhou:", error);
    }
  }
  if (type === "CALL_REQUEST") {
    const { error } = await db.from("active_calls").insert({
      caller_id: myId,
      receiver_id: targetId,
      status: "ringing",
    });
    if (error && !isCommunityNotReady(error)) {
      console.warn("[Comunidade] registar active_calls falhou:", error);
    }
  } else if (type === "ENDED" || type === "REJECTED") {
    await db
      .from("active_calls")
      .delete()
      .or(
        `and(caller_id.eq.${myId},receiver_id.eq.${targetId}),and(caller_id.eq.${targetId},receiver_id.eq.${myId})`,
      )
      .then(
        () => undefined,
        () => undefined,
      );
  }

  const channel = db.channel(`call_signals_${targetId}`);
  await new Promise<void>((resolve) => {
    void channel.subscribe((status) => {
      if (status === "SUBSCRIBED") {
        void channel
          .send({
            type: "broadcast",
            event: "call-signal",
            payload: { type, from: myId, callId, ...payload },
          })
          .then(() => {
            setTimeout(() => void db.removeChannel(channel), 1000);
            resolve();
          });
      } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        void db.removeChannel(channel);
        resolve();
      }
    });
  });
}

export function subscribeCallSignals(
  myId: string,
  onSignal: (signal: CallSignal) => void,
): () => void {
  const broadcastChannel = db
    .channel(`call_signals_${myId}`)
    .on("broadcast", { event: "call-signal" }, ({ payload }) => {
      const signal = payload as CallSignal;
      if (signal?.type && signal?.from) onSignal(signal);
    })
    .subscribe();

  const activeCallsChannel = db
    .channel(`community-active-calls-${myId}-${Math.random().toString(36).slice(2, 8)}`)
    .on(
      "postgres_changes",
      { event: "*", schema: "public", table: "active_calls" },
      (payload) => {
        if (payload.eventType === "INSERT") {
          const row = payload.new as Row;
          if (row.receiver_id === myId) {
            onSignal({ type: "CALL_REQUEST", from: String(row.caller_id) });
          }
        } else if (payload.eventType === "UPDATE") {
          const row = payload.new as Row;
          if (row.status === "connected" && row.caller_id === myId) {
            onSignal({ type: "CALL_RESPONSE", from: String(row.receiver_id) });
          }
        } else if (payload.eventType === "DELETE") {
          const row = payload.old as Row;
          if (row.caller_id === myId || row.receiver_id === myId) {
            const from = row.caller_id === myId ? row.receiver_id : row.caller_id;
            onSignal({ type: "ENDED", from: String(from) });
          }
        }
      },
    )
    .subscribe();

  const signalsChannel = db
    .channel(`community-call-signals-${myId}-${Math.random().toString(36).slice(2, 8)}`)
    .on(
      "postgres_changes",
      {
        event: "INSERT",
        schema: "public",
        table: "call_signals",
        filter: `to_user=eq.${myId}`,
      },
      (payload) => {
        const row = payload.new as Row;
        const type = CALL_SIGNAL_TYPE[String(row.kind)];
        if (!type) return; // offer/answer/ice são do WebRTC, não daqui
        const extra =
          row.payload && typeof row.payload === "object"
            ? (row.payload as Record<string, unknown>)
            : {};
        onSignal({
          ...extra,
          type,
          from: String(row.from_user),
          callId: String(row.call_id),
        });
      },
    )
    .subscribe();

  return () => {
    void db.removeChannel(broadcastChannel);
    void db.removeChannel(activeCallsChannel);
    void db.removeChannel(signalsChannel);
  };
}

/** Responder direto da notificação nativa: membros da conversa + envio
 * E2E normal (encripta neste dispositivo, como qualquer mensagem). */
export async function replyToConversation(
  myId: string,
  conversationId: string,
  text: string,
): Promise<void> {
  // Responder pela notificação ou banner também marca as mensagens recebidas como lidas.
  await markSeenByConversation(myId, conversationId).catch(() => undefined);
  const { data } = await db
    .from("conversation_members")
    .select("user_id, invite_status")
    .eq("conversation_id", conversationId);
  const memberIds = (data ?? [])
    .filter((r: Row) => r.invite_status !== "declined")
    .map((r: Row) => String(r.user_id));
  if (!memberIds.includes(myId)) memberIds.push(myId);
  await sendMessage(myId, conversationId, memberIds, text);
}

/** Marcar como visto da notificação: lê o last_seq atual e as mensagens locais. */
export async function markSeenByConversation(
  myId: string,
  conversationId: string,
  hintSeq?: number,
): Promise<void> {
  const [{ data }, localRows] = await Promise.all([
    db
      .from("conversations")
      .select("last_seq")
      .eq("id", conversationId)
      .maybeSingle(),
    listLocalMessages(conversationId).catch(() => []),
  ]);
  const dbSeq = Number(data?.last_seq ?? 0) || 0;
  const localSeq = (localRows ?? []).reduce((m, r) => Math.max(m, r.seq || 0), 0);
  const targetSeq = Math.max(dbSeq, localSeq, hintSeq && Number.isFinite(hintSeq) ? hintSeq : 0);
  if (targetSeq > 0) {
    await markConversationRead(myId, conversationId, targetSeq);
  } else {
    await setLocalUnread(conversationId, 0);
  }
}

// Wrappers com refresh de sessão (ver withSessionRetry).
export const listFriends = (myId: string) => withSessionRetry(() => listFriendsInner(myId));
export const listMyConversations = (myId: string) => withSessionRetry(() => listMyConversationsInner(myId));
export const getOrCreateDirectConversation = (myId: string, peerId: string) =>
  withSessionRetry(() => getOrCreateDirectConversationInner(myId, peerId));

/** Fila offline: reenvia mensagens em espera quando a internet volta. */
export async function flushOfflineQueue(): Promise<number> {
  let q: { myId: string; conversationId: string; memberIds: string[]; text: string; tempSeq: number }[] = [];
  try { q = JSON.parse(localStorage.getItem("sar-offline-queue") || "[]"); } catch { return 0; }
  if (!q.length || !navigator.onLine) return 0;
  const rest = [];
  let sent = 0;
  for (const item of q) {
    try {
      await sendMessage(item.myId, item.conversationId, item.memberIds, item.text);
      await markLocalDeleted(item.conversationId, item.tempSeq).catch(() => undefined);
      sent++;
    } catch { rest.push(item); }
  }
  try { localStorage.setItem("sar-offline-queue", JSON.stringify(rest)); } catch { /* ok */ }
  return sent;
}
