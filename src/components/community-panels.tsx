// Painéis da Comunidade: Amigos, Mensagens (E2E, só neste dispositivo),
// Corridas + apostas de scans e o modal de Privacidade da localização.
// Estilo Sar Scan: premium 70% branco / 20% preto / 10% verde, cards sólidos,
// modais opacos, ícones finos, PT. Sem blur fora de chat/busca/nav.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion, useDragControls } from "motion/react";
import { createPortal } from "react-dom";
import {
  Archive,
  ArchiveRestore,
  Ban,
  Check,
  CheckCheck,
  ChevronDown,
  Coins,
  Flag,
  Footprints,
  Lock,
  MapPin,
  MoreHorizontal,
  PhoneMissed,
  PhoneIncoming,
  PhoneOutgoing,
  MessageCircle,
  Phone,
  Plus,
  Salad,
  Search,
  Send,
  ShieldCheck,
  Trash2,
  Trophy,
  UserPlus,
  Users,
  Video,
  X,
} from "lucide-react";
import { toast } from "@/lib/toast";
import {
  acceptBet,
  cancelBet,
  cancelRun,
  finishRun,
  setRunListState,
  addSafeZone,
  blockUser,
  createRun,
  deleteMessageEveryone,
  deleteMessageMine,
  ensureCommunityProfile,
  getConversationReadStates,
  getOrCreateDirectConversation,
  getPeerPresence,
  getWallet,
  inviteToRun,
  joinRun,
  listBets,
  listBlocked,
  listFriends,
  listMyRunParticipations,
  listPeopleByIds,
  listRunParticipants,
  listRuns,
  placeBet,
  removeSafeZone,
  reportUser,
  removeFriend,
  respondGroupInvite,
  respondRunInvite,
  respondFriendRequest,
  searchPeople,
  suggestPeople,
  sendFriendRequest,
  sendMessage,
  shareMeal,
  describeCommunityError,
  isSessionExpired,
  subscribeInbox,
  subscribeTombstones,
  unblockUser,
  type Bet,
  type CommunityProfile,
  type ConversationSummary,
  type FriendEntry,
  type PeerPresenceInfo,
  type Run,
} from "@/lib/community";
import { useCommunityInbox } from "@/lib/community-inbox";
import {
  ConversationOptionsSheet,
  CreateGroupSheet,
  GroupSettingsSheet,
} from "@/components/community-group-sheets";
import { listLocalMessages } from "@/lib/community-local";
import { apiAuthHeaders } from "@/lib/api-auth";
import { getApiUrl } from "@/lib/utils";
import type { PrivacySettings, SafeZone, VisibilityMode } from "./community-map";

// ---------- leitura defensiva (a lib é de outro agente; integração ajusta) ----------
type Rec = Record<string, unknown>;
/** 4 dedos (sync) só nas páginas iniciais da Comunidade (Zerox): dentro
 * de conversa, perfil/seleção de utilizador ou detalhe fica desligado. */
function useSyncGestureOff(off: boolean) {
  useEffect(() => {
    if (!off) return;
    document.body.dataset.syncGestureOff = "1";
    return () => { delete document.body.dataset.syncGestureOff; };
  }, [off]);
}

const rec = (v: unknown): Rec => (v && typeof v === "object" ? (v as Rec) : {});
const str = (v: unknown): string => (v == null ? "" : String(v));
const num = (v: unknown): number | null => {
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
};

export type { Person } from "@/lib/community-person";
export { toPerson } from "@/lib/community-person";
import { toPerson, type Person } from "@/lib/community-person";
function entryId(raw: unknown): string {
  const r = rec(raw);
  return str(r.friendshipId ?? r.id ?? r.request_id ?? r.friendship_id);
}
export function initialsOf(name: string) {
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "?"
  );
}

export function Avatar({ person, size = 48 }: { person: Person; size?: number }) {
  return (
    <span
      className="flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-black/[0.08] font-bold text-black"
      style={{ width: size, height: size, fontSize: size * 0.34 }}
    >
      {person.avatarUrl ? (
        <img src={person.avatarUrl} alt="" className="h-full w-full object-cover" />
      ) : (
        initialsOf(person.name)
      )}
    </span>
  );
}

export function EmptyCard({ title, text }: { title: string; text: string }) {
  return (
    <div className="glass-card px-5 py-8 text-center">
      <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-black text-[#4ade80]">
        <Users className="size-6" strokeWidth={1.5} />
      </span>
      <p className="font-bold text-black">{title}</p>
      <p className="mx-auto mt-1 max-w-[300px] text-sm leading-snug text-black/55">{text}</p>
    </div>
  );
}

export function ServerCard({ onRetry, detail, sessionExpired }: {
  onRetry: () => void; detail?: string | null; sessionExpired?: boolean;
}) {
  return (
    <div className="glass-card px-5 py-8 text-center">
      <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-black text-[#4ade80]">
        <ShieldCheck className="size-6" strokeWidth={1.5} />
      </span>
      <p className="font-bold text-black">{sessionExpired ? "Sessão expirada" : "Comunidade ainda a ativar"}</p>
      <p className="mx-auto mt-1 max-w-[300px] text-sm leading-snug text-black/55">
        {sessionExpired
          ? "A tua sessão neste dispositivo terminou. Entra outra vez para voltar à Comunidade — nada se perdeu."
          : "O servidor da comunidade ainda não respondeu. Nada se perdeu — tenta outra vez daqui a pouco."}
      </p>
      {detail && <p className="mx-auto mt-2 max-w-[320px] break-words text-[11px] leading-snug text-black/35">{detail}</p>}
      {sessionExpired ? (
        <button onClick={() => { window.location.href = "/login"; }}
          className="pressable mt-4 rounded-full bg-black px-5 py-2.5 font-bold text-white">
          Entrar outra vez
        </button>
      ) : (
        <button onClick={onRetry}
          className="pressable mt-4 rounded-full bg-black px-5 py-2.5 font-bold text-white">
          Tentar outra vez
        </button>
      )}
    </div>
  );
}

/** Perfil do utilizador (clicar na foto/nome): ver, mensagem, chamada
 *  (sem vídeo — Zerox), bloquear/desbloquear, denunciar com motivo. */
export function ProfileSheet({
  person,
  isFriend,
  isBlocked,
  onClose,
  onMessage,
  onCall,
  onToggleBlock,
  onReport,
  onRemoveFriend,
}: {
  person: Person;
  isFriend: boolean;
  isBlocked: boolean;
  onClose: () => void;
  onMessage?: (p: Person) => void;
  onCall?: (p: Person, video?: boolean) => void;
  onToggleBlock: (p: Person, blocked: boolean) => void;
  onReport: (p: Person, reason: string) => void;
  onRemoveFriend?: (p: Person) => void;
}) {
  // Denunciar pede o motivo primeiro (Zerox): formulário dentro da
  // própria folha, enviar só com motivo escrito.
  const [reporting, setReporting] = useState(false);
  const [reportReason, setReportReason] = useState("");
  if (reporting) {
    return (
      <Sheet onClose={onClose}>
        <p className="text-lg font-bold text-black">Denunciar {person.name}</p>
        <p className="mt-1 text-sm leading-snug text-black/60">
          Diz o motivo da denúncia. A equipa Sar Scan vai rever esta conta e a pessoa não sabe que denunciaste.
        </p>
        <textarea
          value={reportReason}
          onChange={(e) => setReportReason(e.target.value)}
          rows={4}
          autoFocus
          placeholder="Motivo da denúncia…"
          className="mt-3 w-full resize-none rounded-3xl bg-black/[0.04] px-4 py-3 text-black outline-none placeholder:text-black/40"
        />
        <div className="mt-3 flex gap-2">
          <button
            onClick={() => setReporting(false)}
            className="pressable flex-1 rounded-full bg-black/[0.06] py-3 font-semibold text-black"
          >
            Cancelar
          </button>
          <button
            disabled={!reportReason.trim()}
            onClick={() => onReport(person, reportReason.trim())}
            className="pressable flex-1 rounded-full bg-black py-3 font-bold text-white disabled:opacity-35"
          >
            Enviar denúncia
          </button>
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet onClose={onClose}>
      <div className="flex flex-col items-center text-center">
        <Avatar person={person} size={88} />
        <p className="mt-3 text-xl font-bold tracking-tight text-black">{person.name}</p>
        {person.username && <p className="text-sm text-black/50">@{person.username}</p>}
        <p className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-black/45">
          <span className={`size-2 rounded-full ${isBlocked ? "bg-red-500" : "bg-[#22c55e]"}`} />
          {isBlocked ? "Bloqueado por ti" : isFriend ? "Amigo · Comunidade Sar Scan" : "Comunidade Sar Scan"}
        </p>
      </div>
      <div className="mt-5 grid grid-cols-2 gap-2">
        <button
          onClick={() => { onClose(); onMessage?.(person); }}
          disabled={!isFriend || isBlocked}
          className="pressable flex flex-col items-center gap-1.5 rounded-3xl bg-black py-3.5 text-sm font-bold text-white disabled:opacity-35"
        >
          <MessageCircle className="size-5 text-[#4ade80]" strokeWidth={1.6} /> Mensagem
        </button>
        <button
          onClick={() => { onClose(); onCall?.(person, false); }}
          disabled={!isFriend || isBlocked}
          className="pressable flex flex-col items-center gap-1.5 rounded-3xl bg-black/[0.05] py-3.5 text-sm font-bold text-black disabled:opacity-35"
        >
          <Phone className="size-5" strokeWidth={1.6} /> Chamada
        </button>
      </div>
      <div className="mt-2 space-y-2">
        {isFriend && onRemoveFriend && (
          <button
            onClick={() => onRemoveFriend(person)}
            className="pressable flex w-full items-center justify-center gap-2 rounded-full bg-black/[0.05] py-3 font-bold text-black"
          >
            <Users className="size-4.5" strokeWidth={1.7} />
            Remover amigo
          </button>
        )}
        <button
          onClick={() => onToggleBlock(person, isBlocked)}
          className={`pressable flex w-full items-center justify-center gap-2 rounded-full py-3 font-bold ${isBlocked ? "bg-[#dcfce7] text-[#166534]" : "bg-red-50 text-red-600"}`}
        >
          <Ban className="size-4.5" strokeWidth={1.7} />
          {isBlocked ? `Desbloquear ${person.name.split(" ")[0]}` : `Bloquear ${person.name.split(" ")[0]}`}
        </button>
        <button
          onClick={() => setReporting(true)}
          className="pressable flex w-full items-center justify-center gap-2 rounded-full bg-black/[0.05] py-3 font-semibold text-black"
        >
          <Flag className="size-4.5" strokeWidth={1.7} /> Denunciar
        </button>
      </div>
    </Sheet>
  );
}

/** Garante perfil social + chave E2E deste dispositivo (idempotente). */
function useEnsureCommunity(myId: string) {
  useEffect(() => {
    if (myId) void ensureCommunityProfile(myId).catch(() => undefined);
  }, [myId]);
}

function IconBtn({
  label,
  onClick,
  danger,
  children,
}: {
  label: string;
  onClick: (e: React.MouseEvent) => void;
  danger?: boolean;
  children: React.ReactNode;
}) {
  return (
    <button
      aria-label={label}
      title={label}
      onClick={onClick}
      className={`pressable flex size-10 shrink-0 items-center justify-center rounded-full ${
        danger ? "bg-red-50 text-red-600" : "bg-black/[0.05] text-black"
      }`}
    >
      {children}
    </button>
  );
}

// ============================ AMIGOS ============================
export function FriendsPanel({
  myId,
  onMessage,
  onCall,
  onFriendsChange,
}: {
  myId: string;
  onMessage: (p: Person) => void;
  onCall: (p: Person, video?: boolean) => void;
  onFriendsChange?: (friends: Person[], incomingCount?: number) => void;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<Person[]>([]);
  const [friends, setFriends] = useState<Person[]>([]);
  const [incoming, setIncoming] = useState<{ entry: FriendEntry; person: Person }[]>([]);
  const [outgoingIds, setOutgoingIds] = useState<Set<string>>(new Set());
  const [error, setError] = useState<{ detail: string; session: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState(false);
  const [confirm, setConfirm] = useState<{ kind: "block"; person: Person } | null>(null);
  const [blocked, setBlocked] = useState<Person[]>([]);
  const [suggestions, setSuggestions] = useState<Person[]>([]);
  const [requestsOpen, setRequestsOpen] = useState(false);
  const [profileOf, setProfileOf] = useState<Person | null>(null);
  useSyncGestureOff(Boolean(profileOf || confirm));
  useEnsureCommunity(myId);

  const load = useCallback(async () => {
    if (!myId) return; // sessão ainda a restaurar: nunca erro falso
    try {
      const data = await listFriends(myId);
      const f = (data.friends ?? []).map(toPerson).filter((p): p is Person => !!p && p.id !== myId);
      setFriends(f);
      onFriendsChange?.(f, (data.incoming ?? []).length);
      setIncoming(
        (data.incoming ?? [])
          .map((e) => ({ entry: e, person: toPerson(e) }))
          .filter((x): x is { entry: FriendEntry; person: Person } => !!x.person),
      );
      setOutgoingIds(new Set((data.outgoing ?? []).map((e) => toPerson(e)?.id).filter(Boolean) as string[]));
      void listBlocked(myId)
        .then((rows) => setBlocked(rows.map(toPerson).filter((p): p is Person => !!p && p.id !== myId)))
        .catch(() => undefined);
      void suggestPeople(myId)
        .then((rows) => setSuggestions(rows.map(toPerson).filter((p): p is Person => !!p && p.id !== myId)))
        .catch(() => undefined);
      setError(null);
    } catch (e) {
      console.warn("[Comunidade] Adicionar falhou:", e);
      setError({ detail: describeCommunityError(e), session: isSessionExpired(e) });
    } finally {
      setLoading(false);
    }
  }, [myId, onFriendsChange]);

  useEffect(() => {
    void load();
    // Erro transitório nunca fica preso: voltar à app / internet voltar
    // tenta outra vez sozinho.
    const retry = () => { if (!document.hidden) void load(); };
    document.addEventListener("visibilitychange", retry);
    window.addEventListener("online", retry);
    window.addEventListener("focus", retry);
    return () => {
      document.removeEventListener("visibilitychange", retry);
      window.removeEventListener("online", retry);
      window.removeEventListener("focus", retry);
    };
  }, [load]);

  useEffect(() => {
    const q = query.trim().replace(/^@+/, "");
    if (q.length < 2) {
      setResults([]);
      setSearching(false);
      setSearchError(false);
      return;
    }
    setSearching(true);
    let cancelled = false;
    const id = setTimeout(async () => {
      try {
        const rows: CommunityProfile[] = await searchPeople(q);
        if (cancelled) return;
        setResults(rows.map(toPerson).filter((p): p is Person => !!p && p.id !== myId));
        setSearchError(false);
      } catch {
        if (!cancelled) {
          setResults([]);
          setSearchError(true);
        }
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 300);
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [query, myId]);

  const friendIds = useMemo(() => new Set(friends.map((f) => f.id)), [friends]);
  const incomingById = useMemo(
    () => new Map(incoming.map(({ entry, person }) => [person.id, entry])),
    [incoming],
  );

  const act = async (fn: () => Promise<unknown>, ok: string) => {
    try {
      await fn();
      toast.success(ok);
      await load();
    } catch {
      toast.error("Não deu agora. Tenta outra vez.");
    }
  };

  if (error && !loading) return <ServerCard detail={error.detail} sessionExpired={error.session} onRetry={() => { setError(null); setLoading(true); void load(); }} />;

  const requestRow = ({ entry, person }: { entry: FriendEntry; person: Person }) => (
    <div key={entryId(entry) || person.id} className="flex items-center gap-3 px-4 py-3">
      <button aria-label={`Ver perfil de ${person.name}`} onClick={() => setProfileOf(person)} className="pressable shrink-0 rounded-full"><Avatar person={person} /></button>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-black">{person.name}</p>
        <p className="truncate text-sm text-black/50">Quer ser teu amigo</p>
      </div>
      <button
        onClick={() => void act(() => respondFriendRequest(entryId(entry), true), `${person.name} é agora teu amigo. Já podes enviar mensagens.`)}
        className="pressable rounded-full bg-black px-4 py-2 text-sm font-bold text-white"
      >Aceitar</button>
      <button
        onClick={() => void act(() => respondFriendRequest(entryId(entry), false), "Pedido recusado.")}
        className="pressable rounded-full bg-black/[0.06] px-4 py-2 text-sm font-semibold text-black"
      >Recusar</button>
    </div>
  );

  return (
    <div className="space-y-5">
      {incoming.length === 1 && (
        <section>
          <h2 className="section-label mb-2 px-1">Pedido recebido</h2>
          <div className="glass-card overflow-hidden">{requestRow(incoming[0])}</div>
        </section>
      )}
      {incoming.length > 1 && (
        <button
          onClick={() => setRequestsOpen(true)}
          className="pressable flex w-full items-center gap-3 rounded-3xl bg-black px-5 py-4 text-left font-bold text-white"
        >
          <Users className="size-5 text-[#4ade80]" strokeWidth={1.7} />
          <span className="flex-1">Pedidos recebidos</span>
          <span className="flex size-7 items-center justify-center rounded-full bg-[#22c55e] text-sm font-black text-black">{incoming.length}</span>
        </button>
      )}
      <label className="flex items-center gap-2.5 rounded-full bg-white px-4 py-3 shadow-[0_10px_30px_rgba(0,0,0,0.10)]">
        <Search className="size-5 shrink-0 text-black/40" strokeWidth={1.6} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Pesquisar pelo nome ou @username…"
          className="min-w-0 flex-1 bg-transparent text-black outline-none placeholder:text-black/40"
        />
        {query && (
          <button aria-label="Limpar" onClick={() => setQuery("")}>
            <X className="size-4 text-black/40" strokeWidth={1.7} />
          </button>
        )}
      </label>

      {query.trim().length >= 2 && (
        <section>
          <h2 className="section-label mb-2 px-1">Resultados</h2>
          {searching ? (
            <div className="glass-card px-5 py-8 text-center text-sm text-black/50">A pesquisar…</div>
          ) : searchError ? (
            <EmptyCard title="Pesquisa falhou" text="Não deu para pesquisar agora. Confirma a ligação e tenta outra vez." />
          ) : results.length === 0 ? (
            <EmptyCard title="Ninguém encontrado" text="Perfis públicos aparecem na pesquisa; perfil privado só pelo nome ou @username exato." />
          ) : (
            <div className="glass-card divide-y divide-black/[0.05] overflow-hidden">
              {results.filter((p) => !friendIds.has(p.id)).map((p) => (
                <div
                  key={p.id}
                  {...(friendIds.has(p.id)
                    ? {
                        role: "button",
                        tabIndex: 0,
                        "aria-label": `Conversar com ${p.name}`,
                        onClick: () => onMessage(p),
                        onKeyDown: (e: React.KeyboardEvent) => e.key === "Enter" && onMessage(p),
                      }
                    : {})}
                  className={`flex items-center gap-3 px-4 py-3 ${friendIds.has(p.id) ? "pressable cursor-pointer" : ""}`}
                >
                  <button aria-label={`Ver perfil de ${p.name}`} onClick={(e) => { e.stopPropagation(); setProfileOf(p); }} className="pressable shrink-0 rounded-full"><Avatar person={p} /></button>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-black">{p.name}</p>
                    {p.username && <p className="truncate text-sm text-black/50">@{p.username}</p>}
                  </div>
                  {friendIds.has(p.id) ? (
                    <>
                      <span className="flex items-center gap-1 rounded-full bg-[#dcfce7] px-3 py-1.5 text-xs font-bold text-[#166534]">
                        <Check className="size-3.5" strokeWidth={2} /> Amigo
                      </span>
                      <IconBtn label={`Mensagem para ${p.name}`} onClick={() => onMessage(p)}>
                        <MessageCircle className="size-5" strokeWidth={1.6} />
                      </IconBtn>
                    </>
                  ) : incomingById.has(p.id) ? (
                    <button
                      onClick={() =>
                        void act(
                          () => respondFriendRequest(entryId(incomingById.get(p.id)), true),
                          `${p.name} é agora teu amigo. Já podes enviar mensagens.`,
                        )
                      }
                      className="pressable rounded-full bg-black px-4 py-2 text-sm font-bold text-white"
                    >
                      Aceitar pedido
                    </button>
                  ) : outgoingIds.has(p.id) ? (
                    <span className="rounded-full bg-black/[0.06] px-3 py-1.5 text-xs font-semibold text-black/55">
                      Pedido enviado
                    </span>
                  ) : (
                    <button
                      onClick={() => void act(() => sendFriendRequest(myId, p.id), `Pedido enviado a ${p.name}.`)}
                      className="pressable flex items-center gap-1.5 rounded-full bg-black px-3.5 py-2 text-sm font-bold text-white"
                    >
                      <UserPlus className="size-4" strokeWidth={1.7} /> Adicionar
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {query.trim().length < 2 && (
        <section>
          <h2 className="section-label mb-2 px-1">Sugestões</h2>
          {loading ? (
            <div className="glass-card px-5 py-8 text-center text-sm text-black/50">A carregar sugestões…</div>
          ) : suggestions.filter((p) => !friendIds.has(p.id) && !incomingById.has(p.id) && !outgoingIds.has(p.id)).length === 0 ? (
            <EmptyCard
              title="Sem sugestões agora"
              text="Só aparecem aqui perfis públicos. Pesquisa pelo nome exato para encontrar quem tem perfil privado."
            />
          ) : (
            <div className="glass-card divide-y divide-black/[0.05] overflow-hidden">
              {suggestions
                .filter((p) => !friendIds.has(p.id) && !incomingById.has(p.id) && !outgoingIds.has(p.id))
                .map((p) => (
                  <div key={p.id} className="flex items-center gap-3 px-4 py-3">
                    <button aria-label={`Ver perfil de ${p.name}`} onClick={() => setProfileOf(p)} className="pressable shrink-0 rounded-full"><Avatar person={p} /></button>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-black">{p.name}</p>
                      {p.username && <p className="truncate text-sm text-black/50">@{p.username}</p>}
                    </div>
                    <button
                      onClick={() => void act(() => sendFriendRequest(myId, p.id), `Pedido enviado a ${p.name}.`)}
                      className="pressable flex items-center gap-1.5 rounded-full bg-black px-3.5 py-2 text-sm font-bold text-white"
                    >
                      <UserPlus className="size-4" strokeWidth={1.7} /> Adicionar
                    </button>
                  </div>
                ))}
            </div>
          )}
        </section>
      )}

      {blocked.length > 0 && (
        <section>
          <h2 className="section-label mb-2 px-1">Bloqueados · {blocked.length}</h2>
          <div className="glass-card divide-y divide-black/[0.05] overflow-hidden">
            {blocked.map((p) => (
              <div key={p.id} className="flex items-center gap-3 px-4 py-3">
                <button aria-label={`Ver perfil de ${p.name}`} onClick={() => setProfileOf(p)} className="pressable shrink-0 rounded-full">
                  <Avatar person={p} />
                </button>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-black">{p.name}</p>
                  <p className="truncate text-sm text-red-500">Bloqueado por ti</p>
                </div>
                <button
                  onClick={() => void act(() => unblockUser(myId, p.id), `${p.name} desbloqueado.`)}
                  className="pressable rounded-full bg-[#dcfce7] px-4 py-2 text-sm font-bold text-[#166534]"
                >
                  Desbloquear
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <AnimatePresence>
        {requestsOpen && (
          <Sheet onClose={() => setRequestsOpen(false)}>
            <p className="text-lg font-bold text-black">Pedidos recebidos · {incoming.length}</p>
            <div className="mt-3 divide-y divide-black/[0.05] overflow-hidden rounded-3xl bg-black/[0.03]">
              {incoming.map(requestRow)}
            </div>
          </Sheet>
        )}
      </AnimatePresence>

      <AnimatePresence>
        {profileOf && (
          <ProfileSheet
            person={profileOf}
            isFriend={friendIds.has(profileOf.id)}
            isBlocked={blocked.some((b) => b.id === profileOf.id)}
            onClose={() => setProfileOf(null)}
            onMessage={onMessage}
            onCall={onCall}
            onToggleBlock={(person, isBlocked) => {
              setProfileOf(null);
              if (isBlocked) void act(() => unblockUser(myId, person.id), `${person.name} desbloqueado.`);
              else setConfirm({ kind: "block", person });
            }}
            onReport={(person, reason) => {
              setProfileOf(null);
              void act(() => reportUser(myId, person.id, reason), "Denúncia enviada. Obrigado.");
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {confirm && (
          <Sheet onClose={() => setConfirm(null)}>
            <p className="text-lg font-bold text-black">Bloquear {confirm.person.name}?</p>
            <p className="mt-1 text-sm leading-snug text-black/60">
              Deixa de te ver no mapa, de te enviar mensagens e de te ligar. Podes desbloquear depois.
            </p>
            <div className="mt-4 flex gap-2">
              <button
                onClick={() => setConfirm(null)}
                className="pressable flex-1 rounded-full bg-black/[0.06] py-3 font-semibold text-black"
              >
                Cancelar
              </button>
              <button
                onClick={() => {
                  const { person } = confirm;
                  setConfirm(null);
                  void act(() => blockUser(myId, person.id), `${person.name} bloqueado.`);
                }}
                className="pressable flex-1 rounded-full bg-black py-3 font-bold text-white"
              >
                Bloquear
              </button>
            </div>
          </Sheet>
        )}
      </AnimatePresence>
    </div>
  );
}

// ============================ MENSAGENS ============================
interface LocalMsg {
  seq: number;
  senderId: string;
  text: string;
  mine: boolean;
  ts: number;
  deleted: boolean;
}
function toMsg(raw: unknown, myId: string): LocalMsg | null {
  const r = rec(raw);
  const seq = num(r.seq);
  if (seq == null) return null;
  const sender = str(r.senderId ?? r.sender_id ?? r.from);
  return {
    seq,
    senderId: sender,
    text: str(r.text ?? r.body ?? r.content),
    mine: r.mine === true || (sender !== "" && sender === myId),
    ts: r.createdAt ? Date.parse(str(r.createdAt)) : Date.now(),
    deleted: r.deleted === true || r.deletedForEveryone === true,
  };
}

const LOC_PREFIX = "SARLOC:";
const CALL_LOG_PREFIX = "__SAR_CALL_LOG__";
type CallLog = { callerId: string; callerName: string; video: boolean;
  outcome: "atendida" | "perdida" | "recusada"; durationSec: number; at: string };
function parseCallLog(text: string): CallLog | null {
  if (!text.startsWith(CALL_LOG_PREFIX)) return null;
  try { return JSON.parse(text.slice(CALL_LOG_PREFIX.length)) as CallLog; }
  catch { return null; }
}
function fmtDuration(sec: number): string {
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`
    : `${m}:${String(s).padStart(2, "0")}`;
}
function parseLocation(text: string): { lat: number; lng: number } | null {
  if (!text.startsWith(LOC_PREFIX)) return null;
  const [lat, lng] = text.slice(LOC_PREFIX.length).split(",").map(Number);
  return Number.isFinite(lat) && Number.isFinite(lng) ? { lat, lng } : null;
}

const CONV_KEY = "sar-community-convs-v1";
function loadConvs(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(CONV_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

export function MessagesPanel({
  myId,
  friends,
  openWith,
  onOpened,
  openConvId,
  onOpenedConv,
  onCall,
  onOpenLocation,
}: {
  myId: string;
  friends: Person[];
  openWith: Person | null;
  onOpened: () => void;
  openConvId?: string | null;
  onOpenedConv?: () => void;
  onCall: (p: Person, video?: boolean) => void;
  /** Localização partilhada abre DENTRO da app (mapa próprio + rota a pé). */
  onOpenLocation?: (loc: { lat: number; lng: number }, label: string) => void;
}) {
  const {
    conversations: cachedConvs,
    friends: cachedFriends,
    nicknames,
    archivedIds,
    onlineIds,
    showOnlineStatus,
    showReadReceipts,
    getDisplayName,
    setNickname,
    toggleArchive,
    markRead,
    setActiveConversationId,
    refreshAll,
  } = useCommunityInbox();

  const [active, setActive] = useState<Person | null>(null);
  const [activeGroup, setActiveGroup] = useState<ConversationSummary | null>(null);
  const [convId, setConvId] = useState<string | null>(null);
  const [msgs, setMsgs] = useState<LocalMsg[]>([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ detail: string; session: boolean } | null>(null);
  const [menuFor, setMenuFor] = useState<LocalMsg | null>(null);
  const [query, setQuery] = useState("");
  const [peerProfiles, setPeerProfiles] = useState<Record<string, Person>>({});
  const [peerPresence, setPeerPresence] = useState<PeerPresenceInfo | null>(null);
  const [readStates, setReadStates] = useState<Record<string, number>>({});
  const [profileOf, setProfileOf] = useState<Person | null>(null);
  const [blockedIds, setBlockedIds] = useState<Set<string>>(new Set());
  const [showArchived, setShowArchived] = useState(false);
  const [showCreateGroup, setShowCreateGroup] = useState(false);
  const [showGroupSettings, setShowGroupSettings] = useState(false);
  const [busyInviteId, setBusyInviteId] = useState<string | null>(null);
  const [optionsFor, setOptionsFor] = useState<{
    conversationId: string | null;
    isDirect: boolean;
    targetUserId?: string;
    targetName: string;
    person?: Person;
  } | null>(null);

  const pressTimerRef = useRef<number | null>(null);
  const pressStartRef = useRef<{ x: number; y: number } | null>(null);
  const longPressFiredRef = useRef(false);

  // Dentro da conversa/perfil/modais: 4 dedos nunca abre a sincronização.
  useSyncGestureOff(
    Boolean(active || activeGroup || profileOf || menuFor || showCreateGroup || showGroupSettings || optionsFor),
  );
  useEffect(() => {
    void listBlocked(myId)
      .then((rows) => setBlockedIds(new Set(rows.map(toPerson).filter(Boolean).map((p) => p!.id))))
      .catch(() => undefined);
  }, [myId, profileOf]);
  const bottomRef = useRef<HTMLDivElement>(null);
  useEnsureCommunity(myId);

  // Mantém activeGroup sincronizado com a cache (quando nome/foto/membros mudam).
  useEffect(() => {
    if (!activeGroup) return;
    const latest = cachedConvs.find((c) => c.id === activeGroup.id);
    if (latest) setActiveGroup(latest);
  }, [cachedConvs, activeGroup?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sincroniza conversa aberta com o contexto global (evita banner para a conversa atual).
  useEffect(() => {
    setActiveConversationId(convId);
    return () => setActiveConversationId(null);
  }, [convId, setActiveConversationId]);

  // Amigos vêm pré-carregados da cache global + prop do pai.
  const allFriends = useMemo(() => {
    const byId = new Map<string, Person>();
    for (const f of [...cachedFriends, ...friends]) if (f.id !== myId) byId.set(f.id, f);
    return [...byId.values()];
  }, [cachedFriends, friends, myId]);

  const membersMap = useMemo(() => {
    const map: Record<string, Person> = { ...peerProfiles };
    for (const f of allFriends) map[f.id] = f;
    return map;
  }, [peerProfiles, allFriends]);

  const convRef = useRef<string | null>(null);
  convRef.current = convId;

  const refreshMsgs = useCallback(
    async (id: string) => {
      try {
        const rows = await listLocalMessages(id);
        setMsgs(
          (rows ?? [])
            .map((r) => toMsg(r, myId))
            .filter((m): m is LocalMsg => !!m)
            .sort((a, b) => a.ts - b.ts),
        );
      } catch {
        /* mensagens locais indisponíveis */
      }
    },
    [myId],
  );

  const open = useCallback(
    async (p: Person) => {
      setActiveGroup(null);
      setActive(p);
      setMsgs([]);
      setPeerPresence(null);
      setReadStates({});
      setError(null);
      try {
        const cachedDirect = cachedConvs.find(
          (c) => c.kind === "direct" && c.memberIds.includes(p.id),
        );
        if (cachedDirect) {
          setConvId(cachedDirect.id);
          void refreshMsgs(cachedDirect.id);
          if (cachedDirect.lastSeq > 0) void markRead(cachedDirect.id, cachedDirect.lastSeq);
        }
        const id = str(await getOrCreateDirectConversation(myId, p.id));
        if (id) {
          const all = loadConvs();
          all[`${myId}:${p.id}`] = id;
          localStorage.setItem(CONV_KEY, JSON.stringify(all));
        }
        setConvId(id || null);
        if (id) {
          await refreshMsgs(id);
          const curConv = cachedConvs.find((c) => c.id === id);
          if (curConv && curConv.lastSeq > 0) void markRead(id, curConv.lastSeq);
        }
      } catch (e) {
        setError({ detail: describeCommunityError(e), session: isSessionExpired(e) });
      }
    },
    [myId, refreshMsgs, cachedConvs, markRead],
  );

  const openGroup = useCallback(
    async (group: ConversationSummary) => {
      setActive(null);
      setActiveGroup(group);
      setConvId(group.id);
      setMsgs([]);
      setPeerPresence(null);
      setReadStates({});
      setError(null);
      await refreshMsgs(group.id);
      if (group.lastSeq > 0) void markRead(group.id, group.lastSeq);
    },
    [refreshMsgs, markRead],
  );

  // Atualiza estado Online/Visto do contacto na conversa direta (privacidade recíproca).
  useEffect(() => {
    if (!active || activeGroup) {
      setPeerPresence(null);
      return;
    }
    if (!showOnlineStatus) {
      setPeerPresence({ userId: active.id, online: false, lastSeenAt: null, visible: false });
      return;
    }
    let alive = true;
    const load = () => {
      void getPeerPresence([active.id]).then((map) => {
        if (!alive) return;
        setPeerPresence(map[active.id] ?? null);
      });
    };
    load();
    const timer = window.setInterval(load, 20_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [active, activeGroup, showOnlineStatus]);

  // Atualiza confirmações de leitura ("Visto") na conversa aberta (privacidade recíproca).
  useEffect(() => {
    if (!convId || !showReadReceipts) {
      setReadStates({});
      return;
    }
    let alive = true;
    const load = () => {
      void getConversationReadStates(convId).then((map) => {
        if (!alive) return;
        setReadStates(map);
      });
    };
    load();
    const timer = window.setInterval(load, 10_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [convId, showReadReceipts, msgs.length]);

  useEffect(() => {
    if (openWith) {
      void open(openWith);
      onOpened();
    }
  }, [openWith, open, onOpened]);

  useEffect(() => {
    if (!openConvId) return;
    const target = cachedConvs.find((c) => c.id === openConvId);
    if (target) {
      if (target.kind === "group") void openGroup(target);
      else {
        const peerId = target.memberIds.find((id) => id !== myId) ?? "";
        const person = membersMap[peerId] ?? ({ id: peerId, name: target.title || "Utilizador Sar Scan", avatarUrl: null, username: null } as Person);
        void open(person);
      }
      onOpenedConv?.();
    }
  }, [openConvId, cachedConvs, membersMap, myId, open, openGroup, onOpenedConv]);

  // Inbox realtime + tombstones (apagar para todos) refrescam a conversa aberta.
  useEffect(() => {
    const unsubs: (() => void)[] = [];
    try {
      unsubs.push(
        subscribeInbox(myId, (msg) => {
          if (convRef.current && msg.conversationId === convRef.current) {
            const m = toMsg(msg, myId);
            if (m) {
              setMsgs((prev) =>
                prev.some((x) => x.seq === m.seq)
                  ? prev
                  : [...prev, m].sort((a, b) => a.ts - b.ts),
              );
              if (!m.mine) void markRead(msg.conversationId, m.seq);
            } else {
              void refreshMsgs(convRef.current);
            }
          }
        }),
      );
    } catch {
      /* sem realtime */
    }
    try {
      unsubs.push(
        subscribeTombstones(() => {
          if (convRef.current) void refreshMsgs(convRef.current);
        }),
      );
    } catch {
      /* sem realtime */
    }
    return () => unsubs.forEach((u) => u?.());
  }, [myId, refreshMsgs, markRead]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth", block: "end" });
  }, [msgs.length, active, activeGroup]);

  // Atualização silenciosa em segundo plano (sem apagar cache nem piscar lista).
  useEffect(() => {
    if (!active && !activeGroup) void refreshAll(false);
  }, [active, activeGroup, refreshAll]);

  // Carrega perfis de membros/contactos desconhecidos.
  useEffect(() => {
    const ids = new Set<string>();
    for (const c of cachedConvs) {
      for (const id of c.memberIds) {
        if (id && id !== myId && !allFriends.some((f) => f.id === id) && !peerProfiles[id]) {
          ids.add(id);
        }
      }
    }
    const unknown = [...ids];
    if (unknown.length === 0) return;
    let cancelled = false;
    listPeopleByIds(unknown)
      .then((rows) => {
        if (cancelled) return;
        setPeerProfiles((cur) => {
          const next = { ...cur };
          for (const r of rows) {
            const person = toPerson(r);
            if (person) next[person.id] = person;
          }
          return next;
        });
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [cachedConvs, allFriends, myId]);

  const sendWithRetry = async (text: string) => {
    if (activeGroup && convId) {
      const recipients = activeGroup.memberIds.filter(
        (id) => activeGroup.memberStatuses?.[id] !== "declined",
      );
      if (!recipients.includes(myId)) recipients.push(myId);
      return { result: await sendMessage(myId, convId, recipients, text), id: convId };
    }
    if (!active || !convId) throw new Error("Conversa ainda a abrir.");
    try {
      return { result: await sendMessage(myId, convId, [myId, active.id], text), id: convId };
    } catch (firstErr) {
      console.warn("[Comunidade] envio falhou, retry conversa fresca:", firstErr);
      const freshId = str(await getOrCreateDirectConversation(myId, active.id));
      if (!freshId) throw firstErr;
      setConvId(freshId);
      return { result: await sendMessage(myId, freshId, [myId, active.id], text), id: freshId };
    }
  };

  const send = async () => {
    const text = draft.trim();
    if (!text || (!active && !activeGroup) || !convId) return;
    setSending(true);
    setDraft("");
    try {
      const { result, id } = await sendWithRetry(text);
      if (result?.noKeyFor?.length) {
        toast.info(
          active
            ? `${getDisplayName(active.id, active.name).split(" ")[0]} ainda não ativou as mensagens seguras.`
            : "Alguns membros ainda não ativaram as mensagens seguras.",
        );
      }
      await refreshMsgs(id);
    } catch (err) {
      console.warn("[Comunidade] mensagem não enviada:", err);
      setDraft(text);
      toast.error(err instanceof Error && err.message ? err.message : "Mensagem não enviada. Tenta outra vez.");
    } finally {
      setSending(false);
    }
  };

  const shareLocation = async () => {
    if ((!active && !activeGroup) || !convId || sending) return;
    if (!("geolocation" in navigator)) {
      toast.error("Este dispositivo não tem GPS.");
      return;
    }
    setSending(true);
    let pos: GeolocationPosition;
    try {
      pos = await new Promise<GeolocationPosition>((resolve, reject) =>
        navigator.geolocation.getCurrentPosition(resolve, reject, {
          enableHighAccuracy: true,
          timeout: 15000,
        }),
      );
    } catch {
      setSending(false);
      toast.error("Sem permissão de localização. Ativa-a nas definições do telemóvel.");
      return;
    }
    try {
      const text = `${LOC_PREFIX}${pos.coords.latitude.toFixed(6)},${pos.coords.longitude.toFixed(6)}`;
      const { result, id } = await sendWithRetry(text);
      if (result?.noKeyFor?.length) {
        toast.info(
          active
            ? `${getDisplayName(active.id, active.name).split(" ")[0]} ainda não ativou as mensagens seguras.`
            : "Alguns membros ainda não ativaram as mensagens seguras.",
        );
      } else {
        toast.success("Localização partilhada (encriptada).");
      }
      await refreshMsgs(id);
    } catch (err) {
      console.warn("[Comunidade] partilhar localização falhou:", err);
      toast.error(err instanceof Error && err.message ? err.message : "Localização não enviada. Tenta outra vez.");
    } finally {
      setSending(false);
    }
  };

  const remove = async (m: LocalMsg, everyone: boolean) => {
    if (!convId) return;
    setMenuFor(null);
    try {
      if (everyone) await deleteMessageEveryone(convId, m.seq);
      else await deleteMessageMine(convId, m.seq);
      await refreshMsgs(convId);
      toast.success(everyone ? "Apagada para todos." : "Apagada só para ti.");
    } catch {
      toast.error("Não deu para apagar agora.");
    }
  };

  const handleGroupInvite = async (conv: ConversationSummary, accept: boolean) => {
    setBusyInviteId(conv.id);
    try {
      await respondGroupInvite(myId, conv.id, accept);
      await refreshAll(true);
      toast.success(accept ? `Entraste no grupo "${conv.title || "Grupo"}"!` : "Convite recusado.");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Não deu para responder ao convite.");
    } finally {
      setBusyInviteId(null);
    }
  };

  const clearPressTimer = () => {
    if (pressTimerRef.current) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
    pressStartRef.current = null;
  };

  const startLongPress = (
    e: React.TouchEvent,
    payload: NonNullable<typeof optionsFor>,
  ) => {
    clearPressTimer();
    longPressFiredRef.current = false;
    const t = e.touches[0];
    pressStartRef.current = { x: t.clientX, y: t.clientY };
    pressTimerRef.current = window.setTimeout(() => {
      longPressFiredRef.current = true;
      setOptionsFor(payload);
      try {
        navigator.vibrate?.(18);
      } catch {
        /* sem vibração */
      }
    }, 450);
  };

  const moveLongPress = (e: React.TouchEvent) => {
    if (!pressStartRef.current) return;
    const t = e.touches[0];
    if (
      Math.hypot(t.clientX - pressStartRef.current.x, t.clientY - pressStartRef.current.y) > 10
    ) {
      clearPressTimer();
    }
  };

  if (!active && !activeGroup) {
    const peerOf = (c: ConversationSummary) => c.memberIds.find((id) => id !== myId) ?? "";
    const directConvs = cachedConvs.filter((c) => c.kind === "direct");
    const pendingGroupInvites = cachedConvs.filter(
      (c) => c.kind === "group" && c.myInviteStatus === "pending",
    );
    const activeGroupConvs = cachedConvs.filter(
      (c) => c.kind === "group" && c.myInviteStatus !== "pending" && c.myInviteStatus !== "declined" && c.groupStatus !== "cancelled",
    );
    const knownPeers = new Set(directConvs.map(peerOf));

    type RowItem =
      | {
          kind: "direct";
          key: string;
          convId: string | null;
          person: Person;
          displayName: string;
          preview: string;
          unread: number;
          archived: boolean;
          lastAt: number;
        }
      | {
          kind: "group";
          key: string;
          convId: string;
          conv: ConversationSummary;
          displayName: string;
          preview: string;
          unread: number;
          archived: boolean;
          pendingCreation: boolean;
          lastAt: number;
        };

    const allRows: RowItem[] = [
      ...activeGroupConvs.map((c) => ({
        kind: "group" as const,
        key: `g:${c.id}`,
        convId: c.id,
        conv: c,
        displayName: c.title || "Grupo",
        preview: c.lastMessagePreview?.startsWith("SARLOC:")
          ? "📍 Localização partilhada"
          : c.lastMessagePreview?.startsWith("__SAR_CALL_LOG__")
            ? "Registo de chamada"
            : c.lastMessagePreview ||
              (c.groupStatus === "pending" ? "Aguardando aceitação" : `${c.memberIds.length} membros`),
        unread: c.unread || 0,
        archived: archivedIds.has(c.id),
        pendingCreation: c.groupStatus === "pending",
        lastAt: c.lastMessageAt ? Date.parse(c.lastMessageAt) : 0,
      })),
      ...directConvs.map((c) => {
        const pid = peerOf(c);
        const person =
          allFriends.find((f) => f.id === pid) ??
          peerProfiles[pid] ??
          ({ id: pid, name: c.title || "Utilizador Sar Scan", avatarUrl: null, username: null } as Person);
        return {
          kind: "direct" as const,
          key: `d:${c.id}`,
          convId: c.id,
          person,
          displayName: getDisplayName(person.id, person.name),
          preview: c.lastMessagePreview?.startsWith("SARLOC:")
            ? "📍 Localização partilhada"
            : c.lastMessagePreview?.startsWith("__SAR_CALL_LOG__")
              ? "Registo de chamada"
              : c.lastMessagePreview || "Toca para conversar",
          unread: c.unread || 0,
          archived: archivedIds.has(c.id),
          lastAt: c.lastMessageAt ? Date.parse(c.lastMessageAt) : 0,
        };
      }),
      ...allFriends
        .filter((f) => !knownPeers.has(f.id))
        .map((person) => ({
          kind: "direct" as const,
          key: `f:${person.id}`,
          convId: null,
          person,
          displayName: getDisplayName(person.id, person.name),
          preview: "Toca para conversar",
          unread: 0,
          archived: false,
          lastAt: 0,
        })),
    ]
      .filter((r) => (r.kind === "group" ? true : !!r.person.id))
      .sort((a, b) => b.lastAt - a.lastAt);

    const norm = (v: string) => v.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "");
    const q = norm(query.trim());
    const matchesQuery = (r: RowItem) => {
      if (!q) return true;
      if (norm(r.displayName).includes(q)) return true;
      if (r.kind === "direct" && norm(r.person.name).includes(q)) return true;
      return false;
    };
    const activeRows = allRows.filter((r) => !r.archived && matchesQuery(r));
    const archivedRows = allRows.filter((r) => r.archived && matchesQuery(r));

    const renderRow = (r: RowItem) => {
      const payload: NonNullable<typeof optionsFor> =
        r.kind === "group"
          ? { conversationId: r.convId, isDirect: false, targetName: r.displayName }
          : {
              conversationId: r.convId,
              isDirect: true,
              targetUserId: r.person.id,
              targetName: r.person.name,
              person: r.person,
            };
      return (
        <div
          key={r.key}
          role="button"
          tabIndex={0}
          aria-label={`Conversar com ${r.displayName}`}
          onClick={() => {
            if (longPressFiredRef.current) {
              longPressFiredRef.current = false;
              return;
            }
            if (r.kind === "group") void openGroup(r.conv);
            else void open(r.person);
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              if (r.kind === "group") void openGroup(r.conv);
              else void open(r.person);
            }
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            setOptionsFor(payload);
          }}
          onTouchStart={(e) => startLongPress(e, payload)}
          onTouchMove={moveLongPress}
          onTouchEnd={clearPressTimer}
          onTouchCancel={clearPressTimer}
          className="liquid-card pressable flex w-full cursor-pointer select-none items-center gap-3 px-4 py-3 text-left"
        >
          {r.kind === "group" ? (
            <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-full bg-black/[0.08] text-black">
              {r.conv.avatarUrl ? (
                <img src={r.conv.avatarUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                <Users className="size-5 text-black/60" strokeWidth={1.7} />
              )}
            </span>
          ) : (
            <button
              aria-label={`Ver perfil de ${r.displayName}`}
              onClick={(e) => {
                e.stopPropagation();
                setProfileOf(r.person);
              }}
              className="pressable shrink-0 rounded-full"
            >
              <Avatar person={r.person} />
            </button>
          )}
          <span className="min-w-0 flex-1">
            <span className="flex items-center gap-1.5">
              <span className="truncate font-semibold text-black">{r.displayName}</span>
              {r.kind === "group" && r.pendingCreation && (
                <span className="shrink-0 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                  Aguardando
                </span>
              )}
            </span>
            <span className="block truncate text-sm text-black/50">{r.preview}</span>
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            {r.unread > 0 ? (
              <span className="flex size-6 items-center justify-center rounded-full bg-black text-xs font-bold text-[#4ade80]">
                {r.unread}
              </span>
            ) : (
              <MessageCircle className="size-4 text-black/30" strokeWidth={1.6} />
            )}
            <button
              type="button"
              aria-label={`Opções de ${r.displayName}`}
              onClick={(e) => {
                e.stopPropagation();
                setOptionsFor(payload);
              }}
              className="pressable flex size-7 items-center justify-center rounded-full text-black/45 hover:bg-black/[0.06] hover:text-black"
            >
              <MoreHorizontal className="size-4" strokeWidth={1.8} />
            </button>
          </div>
        </div>
      );
    };

    return (
      <div className="flex min-h-[52dvh] flex-col space-y-4">
        {/* Pesquisa de conversas + botão criar grupo */}
        <div className="flex items-center gap-2">
          <label className="flex min-w-0 flex-1 items-center gap-2.5 rounded-full bg-white px-4 py-3 shadow-[0_10px_30px_rgba(0,0,0,0.14)]">
            <Search className="size-5 shrink-0 text-black/40" strokeWidth={1.6} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Pesquisar conversas…"
              aria-label="Pesquisar conversas"
              className="min-w-0 flex-1 bg-transparent text-black outline-none placeholder:text-black/40"
            />
            {query && (
              <button
                aria-label="Limpar pesquisa"
                onClick={() => setQuery("")}
                className="pressable flex size-7 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-black"
              >
                <X className="size-4" strokeWidth={1.7} />
              </button>
            )}
          </label>
          <button
            type="button"
            aria-label="Criar grupo"
            title="Criar grupo"
            onClick={() => setShowCreateGroup(true)}
            className="pressable flex size-12 shrink-0 items-center justify-center rounded-full bg-black text-[#4ade80] shadow-[0_10px_24px_rgba(0,0,0,0.18)]"
          >
            <Users className="size-5" strokeWidth={1.85} />
          </button>
        </div>

        <div className="flex-1 space-y-4">
          {pendingGroupInvites.length > 0 && (
            <div className="space-y-2">
              <p className="px-1 text-xs font-bold uppercase tracking-wider text-black/50">
                Convites de grupo ({pendingGroupInvites.length})
              </p>
              <div className="glass-card liquid-pop divide-y divide-black/[0.05] overflow-hidden">
                {pendingGroupInvites.map((g) => (
                  <div key={g.id} className="flex items-center gap-3 px-4 py-3">
                    <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-black/[0.08]">
                      {g.avatarUrl ? (
                        <img src={g.avatarUrl} alt="" className="h-full w-full object-cover" />
                      ) : (
                        <Users className="size-5 text-black/60" strokeWidth={1.7} />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-black">{g.title || "Grupo"}</p>
                      <p className="text-xs text-black/50">
                        Convite pendente · {g.memberIds.length} pessoas
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyInviteId === g.id}
                        onClick={() => void handleGroupInvite(g, false)}
                        className="pressable rounded-full bg-black/[0.07] px-3 py-1.5 text-xs font-bold text-black/70 disabled:opacity-50"
                      >
                        Recusar
                      </button>
                      <button
                        type="button"
                        disabled={busyInviteId === g.id}
                        onClick={() => void handleGroupInvite(g, true)}
                        className="pressable rounded-full bg-black px-3 py-1.5 text-xs font-bold text-[#4ade80] disabled:opacity-50"
                      >
                        Aceitar
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          <div className="flex items-center justify-between gap-3 px-1">
            <p className="flex items-center gap-2 text-sm text-black/55">
              <Lock className="size-4 shrink-0" strokeWidth={1.6} />
              Guardadas neste dispositivo e sincronizadas temporariamente.
            </p>
          </div>

          {activeRows.length === 0 && archivedRows.length === 0 ? (
            <EmptyCard
              title="Sem conversas ainda"
              text="Adiciona amigos no separador Busca: assim que o pedido for aceite, a pessoa aparece aqui para conversarem ou criares um grupo."
            />
          ) : (
            <>
              {activeRows.length > 0 && (
                <div className="glass-card divide-y divide-black/[0.05] overflow-hidden">
                  {activeRows.map(renderRow)}
                </div>
              )}

              {archivedRows.length > 0 && (
                <div className="space-y-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowArchived((v) => !v)}
                    className="pressable flex w-full items-center justify-between rounded-2xl bg-black/[0.04] px-4 py-2.5 text-sm font-semibold text-black/70"
                  >
                    <span className="flex items-center gap-2">
                      <Archive className="size-4" strokeWidth={1.7} />
                      Arquivadas ({archivedRows.length})
                    </span>
                    <ChevronDown
                      className={`size-4 transition-transform ${showArchived ? "rotate-180" : ""}`}
                      strokeWidth={1.8}
                    />
                  </button>
                  {showArchived && (
                    <div className="glass-card divide-y divide-black/[0.05] overflow-hidden">
                      {archivedRows.map(renderRow)}
                    </div>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        <AnimatePresence>
          {profileOf && (
            <ProfileSheet
              person={profileOf}
              isFriend={allFriends.some((f) => f.id === profileOf.id)}
              isBlocked={blockedIds.has(profileOf.id)}
              onClose={() => setProfileOf(null)}
              onMessage={(person) => void open(person)}
              onCall={onCall}
              onToggleBlock={(person, isBlocked) => {
                setProfileOf(null);
                void (isBlocked ? unblockUser(myId, person.id) : blockUser(myId, person.id))
                  .then(() =>
                    toast.success(isBlocked ? `${person.name} desbloqueado.` : `${person.name} bloqueado.`),
                  )
                  .catch(() => toast.error("Não deu agora. Tenta outra vez."));
              }}
              onRemoveFriend={(person) => {
                setProfileOf(null);
                void removeFriend(myId, person.id)
                  .then(() => toast.success(`${person.name} removido dos amigos.`))
                  .catch(() => toast.error("Não deu agora. Tenta outra vez."));
              }}
              onReport={(person, reason) => {
                setProfileOf(null);
                void reportUser(myId, person.id, reason)
                  .then(() => toast.success("Denúncia enviada. Obrigado."))
                  .catch(() => toast.error("Não deu agora. Tenta outra vez."));
              }}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {optionsFor && (
            <ConversationOptionsSheet
              targetName={optionsFor.targetName}
              currentNickname={
                optionsFor.isDirect && optionsFor.targetUserId
                  ? nicknames[optionsFor.targetUserId] || ""
                  : ""
              }
              isDirect={optionsFor.isDirect}
              archived={Boolean(optionsFor.conversationId && archivedIds.has(optionsFor.conversationId))}
              onSaveNickname={async (nickname) => {
                if (!optionsFor.targetUserId) return;
                await setNickname(optionsFor.targetUserId, nickname);
              }}
              onToggleArchive={async (nextArchived) => {
                let targetConvId = optionsFor.conversationId;
                if (!targetConvId && optionsFor.isDirect && optionsFor.targetUserId) {
                  targetConvId = str(await getOrCreateDirectConversation(myId, optionsFor.targetUserId));
                }
                if (!targetConvId) throw new Error("Conversa não encontrada.");
                await toggleArchive(targetConvId, nextArchived);
              }}
              onViewProfile={
                optionsFor.person ? () => setProfileOf(optionsFor.person!) : undefined
              }
              onClose={() => setOptionsFor(null)}
            />
          )}
        </AnimatePresence>

        <AnimatePresence>
          {showCreateGroup && (
            <CreateGroupSheet
              myId={myId}
              friends={Object.values(membersMap).filter((p) => p.id !== myId)}
              nicknames={nicknames}
              onCreated={async () => {
                await refreshAll(true);
              }}
              onClose={() => setShowCreateGroup(false)}
            />
          )}
        </AnimatePresence>
      </div>
    );
  }

  // Conversa aberta (direta ou grupo)
  const isGroupChat = Boolean(activeGroup);
  const headerName = activeGroup
    ? activeGroup.title || "Grupo"
    : getDisplayName(active!.id, active!.name);
  const activeFirstName = headerName.split(" ")[0];

  return createPortal(
    <div
      data-no-elastic="1"
      style={{ bottom: "calc(64px + var(--android-nav-bottom, 12px) + var(--safe-bottom, 0px))" }}
      className="fixed inset-x-0 top-0 z-30 mx-auto flex w-full max-w-[500px] flex-col overflow-hidden bg-white text-black"
    >
      <header
        style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top, 24px))" }}
        className="relative isolate z-20 flex shrink-0 items-center gap-3 px-4 pb-3"
      >
        <div
          aria-hidden="true"
          data-glass-skip=""
          className="top-blur-veil pointer-events-none absolute -inset-x-4 top-0 -bottom-16 z-0 transform-gpu"
        />
        <button
          aria-label="Voltar às conversas"
          onClick={() => {
            setActive(null);
            setActiveGroup(null);
            setConvId(null);
          }}
          className="pressable relative z-10 flex size-10 shrink-0 items-center justify-center rounded-full bg-black/[0.05] text-black"
        >
          <ChevronDown className="size-5 rotate-90" strokeWidth={1.7} />
        </button>

        {activeGroup ? (
          <button
            aria-label={`Definições do grupo ${headerName}`}
            onClick={() => setShowGroupSettings(true)}
            className="pressable relative z-10 flex min-w-0 flex-1 items-center gap-3 text-left"
          >
            <span className="flex size-[42px] shrink-0 items-center justify-center overflow-hidden rounded-full bg-black/[0.08]">
              {activeGroup.avatarUrl ? (
                <img src={activeGroup.avatarUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                <Users className="size-5 text-black/60" strokeWidth={1.7} />
              )}
            </span>
            <span className="min-w-0">
              <span className="block truncate text-[17px] font-bold tracking-tight text-black">
                {headerName}
              </span>
              <span className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-black/55">
                <span
                  className={`size-2 shrink-0 rounded-full ${
                    activeGroup.groupStatus === "pending" ? "bg-amber-400" : "bg-[#22c55e]"
                  }`}
                />
                {activeGroup.groupStatus === "pending"
                  ? "Aguardando aceitação"
                  : `${activeGroup.memberIds.length} membros · Toca para gerir`}
              </span>
            </span>
          </button>
        ) : (
          <button
            aria-label={`Ver perfil de ${headerName}`}
            onClick={() => setProfileOf(active!)}
            className="pressable relative z-10 flex min-w-0 flex-1 items-center gap-3 text-left"
          >
            <Avatar person={active!} size={42} />
            <span className="min-w-0">
              <span className="block truncate text-[17px] font-bold tracking-tight text-black">
                {headerName}
              </span>
              {(() => {
                const canShow = showOnlineStatus && peerPresence?.visible !== false;
                const isOnlineNow = canShow && (onlineIds.has(active!.id) || Boolean(peerPresence?.online));
                const lastSeenLabel =
                  canShow && !isOnlineNow && peerPresence?.lastSeenAt
                    ? `Visto às ${new Date(peerPresence.lastSeenAt).toLocaleTimeString("pt-PT", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}`
                    : null;
                const statusText = !canShow
                  ? active!.username
                    ? `@${active!.username}`
                    : "Conversa encriptada"
                  : isOnlineNow
                    ? "Online"
                    : lastSeenLabel || "Offline";
                return (
                  <span className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-black/55">
                    {canShow && (
                      <span
                        className={`size-2 shrink-0 rounded-full ${
                          isOnlineNow ? "bg-[#22c55e]" : "bg-black/25"
                        }`}
                      />
                    )}
                    <span className={isOnlineNow ? "font-semibold text-[#16a34a]" : ""}>
                      {statusText}
                    </span>
                  </span>
                );
              })()}
            </span>
          </button>
        )}

        {activeGroup ? (
          <button
            type="button"
            aria-label="Definições do grupo"
            onClick={() => setShowGroupSettings(true)}
            className="pressable relative z-20 flex size-10 shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-full bg-black/[0.06] text-black"
          >
            <MoreHorizontal className="size-5" strokeWidth={1.7} />
          </button>
        ) : (
          <button
            type="button"
            aria-label={`Ligar a ${headerName}`}
            title={`Ligar a ${headerName}`}
            onClick={() => onCall(active!, false)}
            className="pressable relative z-20 flex size-10 shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-full bg-black text-[#4ade80]"
          >
            <Phone className="size-5" strokeWidth={1.6} />
          </button>
        )}
      </header>

      {error ? (
        <ServerCard
          detail={error.detail}
          sessionExpired={error.session}
          onRetry={() => {
            setError(null);
            if (activeGroup) void openGroup(activeGroup);
            else if (active) void open(active);
          }}
        />
      ) : (
        <>
          {activeGroup?.groupStatus === "pending" && (
            <div className="mx-3.5 mb-1 rounded-2xl bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900">
              Aguardando que pelo menos 1 pessoa aceite o convite para o grupo ficar ativo.
            </div>
          )}
          <div className="min-h-0 flex-1 space-y-2 overflow-y-auto px-3.5 pb-3 pt-1">
            {msgs.length === 0 && (
              <p className="py-10 text-center text-sm text-black/50">
                Ainda sem mensagens. Diz olá{isGroupChat ? " ao grupo" : ` a ${activeFirstName}`}.
              </p>
            )}
            {msgs.map((m) => {
              const log = !m.deleted ? parseCallLog(m.text) : null;
              if (log && active) {
                const mine = log.callerId === myId;
                const Icon =
                  log.outcome === "perdida"
                    ? PhoneMissed
                    : mine
                      ? PhoneOutgoing
                      : PhoneIncoming;
                const label =
                  log.outcome === "atendida"
                    ? `Chamada ${log.video ? "de vídeo" : "de voz"} atendida`
                    : log.outcome === "recusada"
                      ? "Chamada recusada"
                      : "Chamada perdida";
                return (
                  <div key={m.seq} className="flex justify-center">
                    <div className="flex items-center gap-3 rounded-[22px] bg-black/[0.05] px-4 py-3">
                      <span
                        className={`flex size-10 shrink-0 items-center justify-center rounded-full ${
                          log.outcome === "atendida"
                            ? "bg-[#dcfce7] text-[#166534]"
                            : "bg-[#fee2e2] text-[#b91c1c]"
                        }`}
                      >
                        <Icon className="size-5" strokeWidth={1.8} />
                      </span>
                      <span className="min-w-0">
                        <span className="block text-[14px] font-bold leading-tight text-black">
                          {label}
                        </span>
                        <span className="block text-[12px] leading-tight text-black/50">
                          {mine ? "Ligaste tu" : `${log.callerName} ligou`}
                          {log.durationSec > 0 ? ` · ${fmtDuration(log.durationSec)}` : ""}
                          {" · "}
                          {new Date(m.ts).toLocaleString("pt-PT", {
                            day: "2-digit",
                            month: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </span>
                      <button
                        type="button"
                        aria-label="Ligar outra vez"
                        onClick={() => onCall(active, false)}
                        className="pressable flex size-9 shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-full bg-black text-[#4ade80]"
                      >
                        {log.video ? (
                          <Video className="size-4" strokeWidth={1.8} />
                        ) : (
                          <Phone className="size-4" strokeWidth={1.8} />
                        )}
                      </button>
                    </div>
                  </div>
                );
              }
              const senderPerson = !m.mine && m.senderId ? membersMap[m.senderId] : null;
              const senderLabel =
                isGroupChat && !m.mine && !m.deleted && m.senderId
                  ? getDisplayName(m.senderId, senderPerson?.name || "Membro")
                  : null;
              return (
                <div key={m.seq} className={`flex ${m.mine ? "justify-end" : "justify-start"}`}>
                  <button
                    onClick={() => setMenuFor(m)}
                    onContextMenu={(e) => {
                      e.preventDefault();
                      setMenuFor(m);
                    }}
                    className={`max-w-[80%] rounded-[22px] px-4 py-2.5 text-left text-[15px] leading-snug ${
                      m.mine
                        ? "rounded-br-md bg-black text-white"
                        : "rounded-bl-md bg-black/[0.06] text-black"
                    } ${m.deleted ? "italic opacity-60" : ""}`}
                  >
                    {senderLabel && (
                      <span className="mb-0.5 block text-[11px] font-bold text-[#166534]">
                        {senderLabel}
                      </span>
                    )}
                    {m.deleted ? (
                      "Mensagem apagada"
                    ) : parseLocation(m.text) ? (
                      <span className="block">
                        <span className="flex items-center gap-1.5 font-bold">
                          <MapPin className="size-4 shrink-0" strokeWidth={1.8} /> Localização partilhada
                        </span>
                        <span
                          role="button"
                          tabIndex={0}
                          onClick={(e) => {
                            e.stopPropagation();
                            onOpenLocation?.(parseLocation(m.text)!, headerName);
                          }}
                          className={`mt-1 inline-block font-semibold underline ${
                            m.mine ? "text-[#4ade80]" : "text-[#166534]"
                          }`}
                        >
                          Abrir no mapa da app · rota a pé
                        </span>
                      </span>
                    ) : (
                      m.text
                    )}
                    <span
                      className={`mt-1 flex items-center justify-end gap-1 text-[11px] ${
                        m.mine ? "text-white/55" : "text-black/40"
                      }`}
                    >
                      <span>
                        {new Date(m.ts).toLocaleTimeString("pt-PT", {
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </span>
                      {m.mine && !m.deleted && m.seq > 0 && (() => {
                        const peerMaxRead = showReadReceipts
                          ? Math.max(0, ...Object.values(readStates))
                          : 0;
                        const seen = showReadReceipts && peerMaxRead >= m.seq;
                        return seen ? (
                          <CheckCheck
                            className="size-3.5 text-[#4ade80]"
                            strokeWidth={2.2}
                            aria-label="Visto"
                          />
                        ) : (
                          <Check
                            className="size-3.5 text-white/55"
                            strokeWidth={2}
                            aria-label="Enviada"
                          />
                        );
                      })()}
                    </span>
                  </button>
                </div>
              );
            })}
            <div ref={bottomRef} />
          </div>
          <div
            style={{ paddingBottom: "0.25rem" }}
            className="flex w-full shrink-0 items-center gap-2 px-4 pt-2"
          >
            <button
              aria-label="Partilhar a minha localização"
              title="Partilhar a minha localização"
              onClick={() => void shareLocation()}
              disabled={sending}
              className="pressable flex size-12 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-black disabled:opacity-40"
            >
              <MapPin className="size-5" strokeWidth={1.7} />
            </button>
            <label className="flex flex-1 items-center rounded-full bg-white px-4 py-3 shadow-[0_10px_30px_rgba(0,0,0,0.12)]">
              <input
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && void send()}
                placeholder="Mensagem…"
                className="min-w-0 flex-1 bg-transparent text-black outline-none placeholder:text-black/40"
              />
            </label>
            <button
              aria-label="Enviar"
              onClick={() => void send()}
              disabled={!draft.trim()}
              className="pressable flex size-12 shrink-0 items-center justify-center rounded-full bg-black text-[#4ade80] disabled:opacity-40"
            >
              <Send className="size-5" strokeWidth={1.7} />
            </button>
          </div>
        </>
      )}

      <AnimatePresence>
        {profileOf && (
          <ProfileSheet
            person={profileOf}
            isFriend={allFriends.some((f) => f.id === profileOf.id)}
            isBlocked={blockedIds.has(profileOf.id)}
            onClose={() => setProfileOf(null)}
            onMessage={() => setProfileOf(null)}
            onCall={onCall}
            onToggleBlock={(person, isBlocked) => {
              setProfileOf(null);
              void (isBlocked ? unblockUser(myId, person.id) : blockUser(myId, person.id))
                .then(() =>
                  toast.success(isBlocked ? `${person.name} desbloqueado.` : `${person.name} bloqueado.`),
                )
                .catch(() => toast.error("Não deu agora. Tenta outra vez."));
            }}
            onRemoveFriend={(person) => {
              setProfileOf(null);
              void removeFriend(myId, person.id)
                .then(() => toast.success(`${person.name} removido dos amigos.`))
                .catch(() => toast.error("Não deu agora. Tenta outra vez."));
            }}
            onReport={(person, reason) => {
              setProfileOf(null);
              void reportUser(myId, person.id, reason)
                .then(() => toast.success("Denúncia enviada. Obrigado."))
                .catch(() => toast.error("Não deu agora. Tenta outra vez."));
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {showGroupSettings && activeGroup && (
          <GroupSettingsSheet
            myId={myId}
            conversation={activeGroup}
            friends={allFriends}
            membersMap={membersMap}
            onUpdated={async () => {
              await refreshAll(true);
            }}
            onLeft={() => {
              setActiveGroup(null);
              setConvId(null);
            }}
            onClose={() => setShowGroupSettings(false)}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {menuFor && (
          <Sheet onClose={() => setMenuFor(null)}>
            <p className="font-bold text-black">Apagar mensagem</p>
            <p className="mt-1 truncate text-sm text-black/55">
              “{parseLocation(menuFor.text) ? "Localização partilhada" : menuFor.text}”
            </p>
            <div className="mt-4 space-y-2">
              <button
                onClick={() => void remove(menuFor, false)}
                className="pressable flex w-full items-center gap-2.5 rounded-2xl bg-black/[0.05] px-4 py-3 font-semibold text-black"
              >
                <Trash2 className="size-5" strokeWidth={1.6} /> Apagar só para mim
              </button>
              {menuFor.mine && (
                <button
                  onClick={() => void remove(menuFor, true)}
                  className="pressable flex w-full items-center gap-2.5 rounded-2xl bg-red-50 px-4 py-3 font-semibold text-red-600"
                >
                  <Trash2 className="size-5" strokeWidth={1.6} /> Apagar para todos
                </button>
              )}
              <button
                onClick={() => setMenuFor(null)}
                className="pressable w-full rounded-2xl py-3 font-semibold text-black/60"
              >
                Cancelar
              </button>
            </div>
          </Sheet>
        )}
      </AnimatePresence>
    </div>,
    document.body,
  );
}

// ============================ CORRIDAS ============================
interface RunView {
  id: string;
  title: string;
  startsAt: number | null;
  distanceKm: number | null;
  pace: string | null;
  creatorId: string;
  participants: number | null;
  destination: string | null;
  status: string;
  creatorName: string | null;
  creatorAvatarUrl: string | null;
}
function fmtPaceSec(sec: number | null): string | null {
  if (!sec || sec <= 0) return null;
  return `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, "0")}`;
}
function parsePaceSec(pace: string): number | null {
  const m = pace.trim().match(/^(\d+)[:.](\d{1,2})$/);
  if (m) return Number(m[1]) * 60 + Number(m[2]);
  const n = Number(pace.replace(",", "."));
  return Number.isFinite(n) && n > 0 ? Math.round(n * 60) : null;
}
function toRun(raw: Run): RunView | null {
  if (!raw.id) return null;
  return {
    id: raw.id,
    title: raw.title || "Corrida Sar Scan",
    startsAt: raw.startsAt ? Date.parse(raw.startsAt) : null,
    distanceKm: raw.distanceKm,
    pace: fmtPaceSec(raw.paceSecKm),
    creatorId: raw.creatorId,
    participants: null,
    destination: raw.destination,
    status: raw.status ?? "scheduled",
    creatorName: raw.creatorName,
    creatorAvatarUrl: raw.creatorAvatarUrl,
  };
}
interface BetView {
  id: string;
  runId: string;
  stake: number | null;
  condition: string;
  status: string;
  creatorId: string;
  winnerId: string | null;
  opponentId: string | null;
}
function toBet(raw: Bet): BetView | null {
  if (!raw.id) return null;
  return {
    id: raw.id,
    runId: raw.runId ?? "",
    stake: raw.stakeScans,
    condition: raw.condition ?? "",
    status: raw.status ?? "open",
    creatorId: raw.creatorId,
    winnerId: raw.winnerId,
    opponentId: raw.opponentId,
  };
}

/** Swipe numa corrida (Zerox): esquerda arquiva/desarquiva, direita
 *  remove (só terminadas — o pai recusa e avisa nas outras). */
function SwipeRunCard({
  finished,
  archived,
  onSwipe,
  children,
}: {
  finished: boolean;
  archived: boolean;
  onSwipe: (dir: "left" | "right") => void;
  children: React.ReactNode;
}) {
  return (
    <div className="relative overflow-hidden rounded-[24px]">
      {/* Atrás do card: só ícone, sem texto — vermelho eliminar (arrastar
          para a direita), verde arquivar/desarquivar (para a esquerda). */}
      <div className="absolute inset-0 flex" aria-hidden="true">
        <span
          className={`flex w-1/2 items-center pl-5 text-white ${
            finished ? "bg-red-600" : "bg-black/25"
          }`}
        >
          <Trash2 className="size-6" />
        </span>
        <span className="flex w-1/2 items-center justify-end bg-[#16a34a] pr-5 text-white">
          {archived ? <ArchiveRestore className="size-6" /> : <Archive className="size-6" />}
        </span>
      </div>
      <motion.div
        drag="x"
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={0.55}
        dragDirectionLock
        onDragEnd={(_, info) => {
          if (info.offset.x < -90) onSwipe("left");
          else if (info.offset.x > 90) onSwipe("right");
        }}
        // Fundo OPACO: o glass-card é translúcido e deixava ver o que
        // está por baixo (ícones/texto) mesmo sem arrastar.
        className="relative rounded-[24px] bg-white [&_.glass-card]:bg-white"
        style={{ touchAction: "pan-y" }}
      >
        {children}
      </motion.div>
    </div>
  );
}

export function RunsPanel({
  myId,
  friends,
  inviteTitle,
}: {
  myId: string;
  friends: Person[];
  inviteTitle: string | null;
}) {
  const [runs, setRuns] = useState<RunView[]>([]);
  const [bets, setBets] = useState<BetView[]>([]);
  const [wallet, setWallet] = useState<number | null>(null);
  const [fragments, setFragments] = useState<number>(0);
  const [error, setError] = useState<{ detail: string; session: boolean } | null>(null);
  const [loading, setLoading] = useState(true);
  const [joined, setJoined] = useState<Set<string>>(new Set());
  const [openRun, setOpenRun] = useState<string | null>(null);
  const [participants, setParticipants] = useState<Record<string, (Person & { paceSecKm?: number | null; distanceKm?: number | null; durationSec?: number | null; status?: string })[]>>({});
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState({ title: "", destination: "", distance: "5", pace: "5:30", stake: "" });
  const [when, setWhen] = useState(() => { const d = new Date(Date.now() + 3600_000); d.setMinutes(0,0,0); return d; });
  const [betForm, setBetForm] = useState<Record<string, { stake: string; condition: string }>>({});
  const [mealShared, setMealShared] = useState(false);
  const [myStatus, setMyStatus] = useState<Record<string, string>>({});
  const [invitedIds, setInvitedIds] = useState<Record<string, Set<string>>>({});
  const [archivedIds, setArchivedIds] = useState<Set<string>>(new Set());
  const [removedIds, setRemovedIds] = useState<Set<string>>(new Set());
  const [showArchived, setShowArchived] = useState(false);
  const [confirmCancelRun, setConfirmCancelRun] = useState<RunView | null>(null);
  const [finishFor, setFinishFor] = useState<RunView | null>(null);
  const [finishForm, setFinishForm] = useState({ distance: "", minutes: "" });
  useSyncGestureOff(Boolean(openRun || showCreate));
  useEnsureCommunity(myId);

  useEffect(() => {
    if (inviteTitle) {
      setForm((f) => ({ ...f, title: inviteTitle }));
      setShowCreate(true);
    }
  }, [inviteTitle]);

  const load = useCallback(async () => {
    try {
      const [runRows, betRows, w] = await Promise.all([
        listRuns().catch(() => [] as Run[]),
        listBets().catch(() => [] as Bet[]),
        getWallet(myId).catch(() => null),
      ]);
      setRuns(runRows.map(toRun).filter((r): r is RunView => !!r));
      const mine = await listMyRunParticipations(myId).catch(() => []);
      setMyStatus(Object.fromEntries(mine.map((m) => [m.runId, m.status])));
      setArchivedIds(new Set(mine.filter((m) => m.archived).map((m) => m.runId)));
      setRemovedIds(new Set(mine.filter((m) => m.removed).map((m) => m.runId)));
      setBets(betRows.map(toBet).filter((b): b is BetView => !!b));
      setWallet(w ? w.balance : null);
      setFragments(w ? w.fragments : 0);
      setError(null);
    } catch (e) {
      setError({ detail: describeCommunityError(e), session: isSessionExpired(e) });
    } finally {
      setLoading(false);
    }
  }, [myId]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleRun = async (run: RunView) => {
    const next = openRun === run.id ? null : run.id;
    setOpenRun(next);
    if (next) {
      try {
        const rows = await listRunParticipants(run.id);
        const people = (rows ?? [])
          .map((r) => {
            const person =
              toPerson(r.profile) ??
              ({ id: r.userId, name: "Utilizador Sar Scan", avatarUrl: null, username: null } as Person);
            return { ...person, paceSecKm: r.avgPaceSecKm, distanceKm: r.distanceKm, durationSec: r.durationSec, status: r.status };
          })
          .sort((a, b) => (b.distanceKm ?? -1) - (a.distanceKm ?? -1) || (a.durationSec ?? Infinity) - (b.durationSec ?? Infinity));
        setParticipants((p) => ({ ...p, [run.id]: people }));
        setInvitedIds((cur) => ({
          ...cur,
          [run.id]: new Set((rows ?? []).map((r) => r.userId)),
        }));
      } catch {
        setParticipants((p) => ({ ...p, [run.id]: [] }));
      }
    }
  };

  const create = async () => {
    if (!form.title.trim()) {
      toast.error("Dá um nome à corrida.");
      return;
    }
    const stake = Math.floor(Number(form.stake));
    if (form.stake && (!stake || stake <= 0 || (wallet != null && stake > wallet))) {
      toast.error(wallet != null && stake > wallet ? `Só tens ${wallet} scans.` : "Aposta inválida.");
      return;
    }
    try {
      const dist = Number(form.distance.replace(",", ".")) || null;
      const { run } = await createRun(myId, {
        title: form.title.trim(),
        destination: form.destination.trim() || null,
        startsAt: when.toISOString(),
        distanceKm: dist,
        paceSecKm: parsePaceSec(form.pace),
      });
      // Aposta fica no ar: scans debitados já para o pote (held na BD);
      // quem aceitar debita igual; primeiro a completar ganha o total.
      if (stake > 0) await placeBet(run.id, stake, `Primeiro a completar ${dist ?? form.distance} km ganha o pote`);
      toast.success(stake > 0 ? `Corrida no ar com ${stake} scans no pote.` : "Corrida criada. Convida os teus amigos!");
      setShowCreate(false);
      await load();
    } catch {
      toast.error("Não deu para criar agora.");
    }
  };

  const join = async (run: RunView) => {
    // Aposta simples (Zerox): só o criador estipula; entrar exige scans
    // suficientes e debita logo para o pote. Primeiro ao alvo leva tudo.
    const openBet = bets.find((b) => b.runId === run.id && b.status === "open" && b.creatorId !== myId);
    if (openBet) {
      if (wallet != null && (openBet.stake ?? 0) > wallet) {
        toast.error(`Precisas de ${openBet.stake} scans para entrar — só tens ${wallet}.`);
        return;
      }
      try {
        await acceptBet(openBet.id);
      } catch {
        toast.error("Não deu para debitar a aposta. Verifica os teus scans.");
        return;
      }
    }
    try {
      await joinRun(myId, run.id);
      setJoined((s) => new Set(s).add(run.id));
      toast.success(`Estás dentro: ${run.title}.`);
      await load();
    } catch {
      toast.error("Não deu para entrar agora.");
    }
  };

  const respondInvite = async (run: RunView, accept: boolean) => {
    try {
      if (accept) { await join(run); return; }
      else await respondRunInvite(myId, run.id, false);
      toast.success(accept ? `Convite aceite: ${run.title}.` : "Convite recusado.");
      await load();
    } catch {
      toast.error("Não deu para responder ao convite agora.");
    }
  };

  const inviteFriend = async (run: RunView, friend: Person) => {
    try {
      await inviteToRun(myId, run.id, [friend.id]);
      setInvitedIds((cur) => ({
        ...cur,
        [run.id]: new Set([...(cur[run.id] ?? []), friend.id]),
      }));
      // Push do convite (aparece em Corridas próximas do convidado).
      const headers = await apiAuthHeaders().catch(() => ({}));
      await fetch(getApiUrl("/api/community/notify"), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          targetUserId: friend.id,
          kind: "run",
          title: "Convite para correr",
          body: `Foste convidado para "${run.title}". Toca para aceitar.`,
          url: "/comunidade?seccao=corridas",
        }),
      }).catch(() => undefined);
      toast.success(`Convite enviado a ${friend.name}.`);
    } catch {
      toast.error("Não deu para convidar agora.");
    }
  };

  const createBet = async (run: RunView) => {
    const f = betForm[run.id] ?? { stake: "", condition: "" };
    const stake = Math.floor(Number(f.stake));
    if (run.creatorId !== myId) {
      toast.error("Só o criador estipula a aposta.");
      return;
    }
    if (!stake || stake <= 0) {
      toast.error("Escolhe quantos scans cada um aposta.");
      return;
    }
    if (wallet != null && stake > wallet) {
      toast.error(`Só tens ${wallet} scans na carteira.`);
      return;
    }
    try {
      await placeBet(run.id, stake, `Primeiro a completar ${run.distanceKm ?? "?"} km leva o pote`);
      toast.success(`Aposta de ${stake} scans criada.`);
      setBetForm((b) => ({ ...b, [run.id]: { stake: "", condition: "" } }));
      await load();
    } catch {
      toast.error("Não deu para apostar agora.");
    }
  };

  if (error && !loading) return <ServerCard detail={error.detail} sessionExpired={error.session} onRetry={() => { setError(null); setLoading(true); void load(); }} />;

  const isFinishedRun = (run: RunView) =>
    run.status === "finished" || run.status === "cancelled" || myStatus[run.id] === "finished";
  const swipeRun = async (run: RunView, dir: "left" | "right") => {
    try {
      if (dir === "left") {
        if (archivedIds.has(run.id)) {
          await setRunListState(myId, run.id, "visible");
          setArchivedIds((s) => { const n = new Set(s); n.delete(run.id); return n; });
          toast.success("Corrida desarquivada.");
        } else {
          await setRunListState(myId, run.id, "archived");
          setArchivedIds((s) => new Set(s).add(run.id));
          toast.success("Corrida arquivada.");
        }
      } else {
        // Remover SÓ terminadas; agendadas/em curso só arquivar.
        if (!isFinishedRun(run)) {
          toast.info("Esta corrida ainda não terminou — só podes arquivar (arrasta para a esquerda).");
          return;
        }
        await setRunListState(myId, run.id, "removed");
        setRemovedIds((s) => new Set(s).add(run.id));
        toast.success("Corrida removida da tua lista.");
      }
    } catch {
      toast.error("Não deu para atualizar a lista agora.");
    }
  };
  const proximas = runs.filter((r) => !removedIds.has(r.id) && !archivedIds.has(r.id) && !isFinishedRun(r))
    .sort((a, b) => Number(myStatus[b.id] === "invited") - Number(myStatus[a.id] === "invited"));
  const terminadas = runs.filter((r) => !removedIds.has(r.id) && !archivedIds.has(r.id) && isFinishedRun(r));
  const arquivadas = runs.filter((r) => !removedIds.has(r.id) && archivedIds.has(r.id));

  const renderRun = (run: RunView) => {
            const runBets = bets.filter((b) => b.runId === run.id);
            const people = participants[run.id] ?? [];
            const isIn =
              joined.has(run.id) ||
              run.creatorId === myId ||
              myStatus[run.id] === "joined" ||
              myStatus[run.id] === "finished";
            const isInvited = myStatus[run.id] === "invited";
            return (
              <SwipeRunCard
                key={run.id}
                finished={isFinishedRun(run)}
                archived={archivedIds.has(run.id)}
                onSwipe={(dir) => void swipeRun(run, dir)}
              >
              <article className="glass-card overflow-hidden">
                <button onClick={() => void toggleRun(run)} className="pressable w-full px-4 py-4 text-left">
                  <div className="flex items-start gap-3">
                    <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-black text-[#4ade80]">
                      {run.creatorAvatarUrl ? (
                        <img src={run.creatorAvatarUrl} alt={run.creatorName ?? "Criador da corrida"} className="h-full w-full object-cover" />
                      ) : (
                        <Footprints className="size-5" strokeWidth={1.6} />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="min-w-0 truncate font-bold text-black">{run.title}</span>
                        {isInvited && <span className="shrink-0 rounded-full bg-[#dcfce7] px-2 py-0.5 text-[11px] font-extrabold text-[#166534]">Convite</span>}
                        {run.status === "finished" && <span className="shrink-0 rounded-full bg-black px-2 py-0.5 text-[11px] font-extrabold text-[#4ade80]">Terminada</span>}
                        {run.status === "cancelled" && <span className="shrink-0 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-extrabold text-red-600">Cancelada</span>}
                      </span>
                      <span className="mt-0.5 block text-sm text-black/55">
                        {run.startsAt
                          ? new Date(run.startsAt).toLocaleString("pt-PT", {
                              weekday: "short",
                              day: "numeric",
                              month: "short",
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : "Hora a combinar"}
                        {run.destination ? ` · → ${run.destination}` : ""}{run.distanceKm ? ` · ${String(run.distanceKm).replace(".", ",")} km` : ""}
                        {run.pace ? ` · ${run.pace} /km` : ""}
                        {run.participants != null ? ` · ${run.participants} dentro` : ""}
                      </span>
                    </span>
                    <ChevronDown
                      className={`size-5 shrink-0 text-black/35 transition-transform ${openRun === run.id ? "rotate-180" : ""}`}
                      strokeWidth={1.7}
                    />
                  </div>
                </button>
                {openRun === run.id && (
                  <div className="space-y-4 px-4 pb-4">
                    {isInvited ? (
                      <div className="rounded-2xl bg-[#dcfce7] px-4 py-3">
                        <p className="text-sm font-bold text-[#166534]">
                          {run.creatorName ? `${run.creatorName} convidou-te para esta corrida.` : "Foste convidado para esta corrida."}
                        </p>
                        <div className="mt-2 flex gap-2">
                          <button
                            onClick={() => void respondInvite(run, true)}
                            className="pressable flex-1 rounded-full bg-black py-2.5 font-bold text-white"
                          >
                            Aceitar convite
                          </button>
                          <button
                            onClick={() => void respondInvite(run, false)}
                            className="pressable flex-1 rounded-full bg-white/70 py-2.5 font-semibold text-black"
                          >
                            Recusar
                          </button>
                        </div>
                      </div>
                    ) : !isIn ? (
                      <button
                        onClick={() => void join(run)}
                        className="pressable w-full rounded-full bg-black py-3 font-bold text-white"
                      >
                        {(() => {
                          const ob = runBets.find((b) => b.status === "open" && b.creatorId !== myId);
                          return ob ? `Entrar e apostar ${ob.stake} scans` : "Entrar na corrida";
                        })()}
                      </button>
                    ) : (
                      <p className="flex items-center justify-center gap-1.5 rounded-full bg-[#dcfce7] py-2.5 text-sm font-bold text-[#166534]">
                        <Check className="size-4" strokeWidth={2} /> {myStatus[run.id] === "finished" ? "Terminaste esta corrida" : "Estás dentro"}
                      </p>
                    )}
                    {isIn && myStatus[run.id] !== "finished" && run.status !== "cancelled" && run.status !== "finished" && (
                      <button
                        onClick={() => { setFinishFor(run); setFinishForm({ distance: run.distanceKm ? String(run.distanceKm).replace(".", ",") : "", minutes: "" }); }}
                        className="pressable w-full rounded-full bg-black py-3 font-bold text-white"
                      >
                        Terminar corrida
                      </button>
                    )}
                    {run.creatorId === myId && run.status !== "cancelled" && run.status !== "finished" && (
                      <button
                        onClick={() => setConfirmCancelRun(run)}
                        className="pressable w-full rounded-full bg-red-50 py-3 font-bold text-red-600"
                      >
                        Cancelar corrida
                      </button>
                    )}

                    {run.creatorId === myId && friends.length > 0 && (
                      <div>
                        <h3 className="section-label mb-2">Convidar amigos</h3>
                        <div className="space-y-1.5">
                          {friends.map((f) => {
                            const already = invitedIds[run.id]?.has(f.id);
                            return (
                              <div
                                key={f.id}
                                className="flex items-center gap-3 rounded-2xl bg-black/[0.04] px-3 py-2"
                              >
                                <Avatar person={f} size={32} />
                                <span className="min-w-0 flex-1 truncate font-semibold text-black">
                                  {f.name}
                                </span>
                                {already ? (
                                  <span className="shrink-0 text-xs font-bold text-[#166534]">
                                    Convidado
                                  </span>
                                ) : (
                                  <button
                                    onClick={() => void inviteFriend(run, f)}
                                    className="pressable shrink-0 rounded-full bg-black px-3.5 py-1.5 text-sm font-bold text-white"
                                  >
                                    Convidar
                                  </button>
                                )}
                              </div>
                            );
          })}
                        </div>
                      </div>
                    )}

                    <div>
                      <h3 className="section-label mb-2 flex items-center gap-1.5">
                        <Trophy className="size-3.5" strokeWidth={1.7} /> {isFinishedRun(run) ? "Ranking final — distâncias e prémio" : "Ranking de participantes"}
                      </h3>
                      {people.length === 0 ? (
                        <p className="text-sm text-black/50">Ainda ninguém confirmado — sê o primeiro.</p>
                      ) : (
                        <ol className="space-y-1.5">
                          {people.map((p, i) => (
                            <li key={p.id} className="flex items-center gap-3 rounded-2xl bg-black/[0.04] px-3 py-2">
                              <span
                                className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ${
                                  i === 0 ? "bg-black text-[#4ade80]" : "bg-black/[0.08] text-black"
                                }`}
                              >
                                {i + 1}
                              </span>
                              <Avatar person={p} size={32} />
                              <span className="min-w-0 flex-1 truncate font-semibold text-black">{p.name}</span>
                              <span className="shrink-0 text-xs font-semibold text-black/50">
                                {p.distanceKm != null ? `${String(p.distanceKm).replace(".", ",")} km` : ""}
                                {p.durationSec ? ` · ${Math.floor(p.durationSec / 60)}:${String(p.durationSec % 60).padStart(2, "0")}` : ""}
                                {fmtPaceSec(p.paceSecKm ?? null) ? ` · ${fmtPaceSec(p.paceSecKm ?? null)} /km` : ""}
                                {runBets.some((b) => b.status === "settled" && b.winnerId === p.id)
                                  ? ` · 🏆 ${runBets.filter((b) => b.status === "settled" && b.winnerId === p.id).reduce((s, b) => s + (b.stake ?? 0) * 2, 0)} scans`
                                  : ""}
                              </span>
                              {p.id === myId && <span className="text-xs font-bold text-[#166534]">Tu</span>}
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>

                    <div>
                      <h3 className="section-label mb-2 flex items-center gap-1.5">
                        <Coins className="size-3.5" strokeWidth={1.7} /> Apostas de scans
                      </h3>
                      {runBets.length === 0 ? (
                        <p className="mb-2 text-sm text-black/50">{run.creatorId === myId ? "Estipula a aposta: quem entrar debita igual, primeiro ao alvo leva o pote." : "Sem aposta nesta corrida."}</p>
                      ) : (
                        <ul className="mb-2 space-y-1.5">
                          {runBets.map((b) => (
                            <li key={b.id} className="flex items-center gap-3 rounded-2xl bg-black/[0.04] px-3 py-2.5">
                              <span className="shrink-0 rounded-full bg-black px-2.5 py-1 text-xs font-bold text-white">
                                {b.status === "accepted" ? `Pote ${(b.stake ?? 0) * 2}` : b.stake ?? "—"} scans
                              </span>
                              <span className="min-w-0 flex-1 truncate text-sm font-medium text-black">
                                {b.condition || "Desafio"}
                              </span>
                              {b.creatorId === myId && b.status === "open" ? (
                                <button onClick={() => void cancelBet(b.id).then(() => { toast.success("Aposta cancelada, scans reembolsados."); return load(); }).catch(() => toast.error("Não deu para cancelar agora."))}
                                  className="pressable shrink-0 rounded-full bg-black/[0.07] px-3.5 py-1.5 text-sm font-bold text-black">Cancelar</button>
                              ) : b.creatorId !== myId && b.status === "open" ? (
                                <button
                                  onClick={() =>
                                    void acceptBet(b.id)
                                      .then(() => joinRun(myId, run.id).catch(() => undefined))
                                      .then(() => {
                                        toast.success("Aposta aceite. Boa corrida!");
                                        return load();
                                      })
                                      .catch(() => toast.error("Não deu para aceitar agora."))
                                  }
                                  className="pressable shrink-0 rounded-full bg-black px-3.5 py-1.5 text-sm font-bold text-white"
                                >
                                  Aceitar
                                </button>
                              ) : (
                                <span className="shrink-0 text-xs font-semibold text-black/45">
                                  {b.status === "open" ? "À espera" : b.status === "settled" ? "Prémio em Recompensas" : b.status === "cancelled" ? "Reembolsada" : b.status}
                                </span>
                              )}
                            </li>
                          ))}
                        </ul>
                      )}
                      {run.creatorId === myId && runBets.length === 0 && run.status !== "cancelled" && run.status !== "finished" && (
                      <div className="flex gap-2">
                        <input
                          inputMode="numeric"
                          placeholder="Scans"
                          value={betForm[run.id]?.stake ?? ""}
                          onChange={(e) =>
                            setBetForm((b) => ({
                              ...b,
                              [run.id]: { stake: e.target.value, condition: b[run.id]?.condition ?? "" },
                            }))
                          }
                          className="w-24 shrink-0 rounded-2xl bg-black/[0.04] px-3 py-2.5 text-black outline-none placeholder:text-black/40"
                        />
                        <button
                          onClick={() => void createBet(run)}
                          className="pressable shrink-0 rounded-full bg-black px-4 font-bold text-white"
                        >
                          Apostar
                        </button>
                      </div>
                      )}
                    </div>
                  </div>
                )}
              </article>
              </SwipeRunCard>
            );
  };

  const nextRun = runs.find((r) => r.startsAt && r.startsAt > Date.now()) ?? runs[0];

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-2">
        <span className="flex items-center gap-2 rounded-full bg-black px-4 py-2.5 font-bold text-white">
          <Coins className="size-4 text-[#4ade80]" strokeWidth={1.7} />
          {wallet == null ? "—" : wallet} scans · {String(fragments).replace(".", ",")} fragmentos
        </span>
        <button
          onClick={() => setShowCreate((s) => !s)}
          className="pressable ml-auto flex items-center gap-1.5 rounded-full bg-black/[0.06] px-4 py-2.5 font-bold text-black"
        >
          <Plus className="size-4" strokeWidth={1.8} /> Nova corrida
        </button>
      </div>

      <AnimatePresence>
        {showCreate && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <div className="glass-card space-y-3 p-4">
              <input
                value={form.title}
                onChange={(e) => setForm({ ...form, title: e.target.value })}
                placeholder="Título — ex.: Corrida ao pôr do sol"
                className="w-full rounded-2xl bg-black/[0.04] px-4 py-3 text-black outline-none placeholder:text-black/40"
              />
              <input
                value={form.destination}
                onChange={(e) => setForm({ ...form, destination: e.target.value })}
                placeholder="Destino — ex.: Parque das Nações"
                className="w-full rounded-2xl bg-black/[0.04] px-4 py-3 text-black outline-none placeholder:text-black/40"
              />
              {/* Seletor de data/hora próprio da app (nunca modal nativo) */}
              <div className="rounded-2xl bg-black/[0.04] p-3">
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {Array.from({ length: 14 }, (_, i) => {
                    const d = new Date(); d.setDate(d.getDate() + i);
                    const sel = d.toDateString() === when.toDateString();
                    return (
                      <button key={i} onClick={() => { const n = new Date(when); n.setFullYear(d.getFullYear(), d.getMonth(), d.getDate()); setWhen(n); }}
                        className={`pressable shrink-0 rounded-2xl px-3 py-2 text-center ${sel ? "bg-black text-white" : "bg-white text-black"}`}>
                        <span className="block text-[10px] font-bold uppercase opacity-60">{i === 0 ? "Hoje" : d.toLocaleDateString("pt-PT", { weekday: "short" })}</span>
                        <span className="block text-base font-extrabold leading-none">{d.getDate()}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 flex items-center justify-center gap-2">
                  {([["hour", when.getHours()], ["minute", when.getMinutes()]] as const).map(([unit, val], idx) => (
                    <span key={unit} className="flex items-center gap-2">
                      {idx === 1 && <span className="font-extrabold text-black/40">:</span>}
                      <button aria-label="Menos" onClick={() => { const n = new Date(when); if (unit === "hour") n.setHours((val + 23) % 24); else n.setMinutes((val + 55) % 60); setWhen(n); }} className="pressable flex size-9 items-center justify-center rounded-full bg-white font-extrabold text-black">−</button>
                      <span className="w-10 text-center text-xl font-extrabold tabular-nums text-black">{String(val).padStart(2, "0")}</span>
                      <button aria-label="Mais" onClick={() => { const n = new Date(when); if (unit === "hour") n.setHours((val + 1) % 24); else n.setMinutes((val + 5) % 60); setWhen(n); }} className="pressable flex size-9 items-center justify-center rounded-full bg-white font-extrabold text-black">+</button>
                    </span>
                  ))}
                </div>
                <p className="mt-1 text-center text-xs font-semibold text-black/50">{when.toLocaleString("pt-PT", { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}</p>
              </div>
              <label className="flex items-center gap-2 rounded-2xl bg-black/[0.04] px-4 py-3">
                <Coins className="size-4 shrink-0 text-black/50" />
                <input inputMode="numeric" value={form.stake} onChange={(e) => setForm({ ...form, stake: e.target.value })} placeholder="Aposta em scans (opcional)" className="min-w-0 flex-1 bg-transparent font-semibold text-black outline-none placeholder:font-normal placeholder:text-black/40" />
                <span className="text-sm text-black/50">scans</span>
              </label>
              <div className="flex gap-2">
                <label className="flex flex-1 items-center gap-2 rounded-2xl bg-black/[0.04] px-4 py-3">
                  <input
                    inputMode="decimal"
                    value={form.distance}
                    onChange={(e) => setForm({ ...form, distance: e.target.value })}
                    className="min-w-0 flex-1 bg-transparent font-semibold text-black outline-none"
                  />
                  <span className="text-sm text-black/50">km</span>
                </label>
                <label className="flex flex-1 items-center gap-2 rounded-2xl bg-black/[0.04] px-4 py-3">
                  <input
                    value={form.pace}
                    onChange={(e) => setForm({ ...form, pace: e.target.value })}
                    className="min-w-0 flex-1 bg-transparent font-semibold text-black outline-none"
                  />
                  <span className="text-sm text-black/50">/km</span>
                </label>
              </div>
              <button
                onClick={() => void create()}
                className="pressable flex w-full items-center justify-center gap-2 rounded-full bg-black py-3.5 font-bold text-white"
              >
                <Footprints className="size-4" strokeWidth={1.7} /> Criar corrida
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <section>
        <h2 className="section-label mb-2 px-1">Corridas próximas</h2>
        {loading ? (
          <div className="glass-card px-5 py-8 text-center text-sm text-black/50">A carregar corridas…</div>
        ) : runs.length === 0 ? (
          <EmptyCard
            title="Ainda sem corridas"
            text="Cria a primeira corrida e convida amigos do mapa. Quem entrar aparece no ranking e pode apostar scans."
          />
        ) : (
          <div className="space-y-3">
            {proximas.map(renderRun)}
            {proximas.length === 0 && <p className="px-1 text-sm text-black/50">Sem corridas próximas. Arrasta uma corrida para a esquerda para arquivar.</p>}
          </div>
        )}
      </section>

      {terminadas.length > 0 && (
        <section>
          <h2 className="section-label mb-2 px-1">Terminadas</h2>
          <div className="space-y-3">{terminadas.map(renderRun)}</div>
          <p className="mt-2 px-1 text-xs text-black/45">Arrasta para a direita para remover, para a esquerda para arquivar.</p>
        </section>
      )}
      {arquivadas.length > 0 && (
        <section>
          <button onClick={() => setShowArchived((s) => !s)} className="pressable section-label mb-2 flex items-center gap-1.5 px-1">
            <Archive className="size-3.5" /> Arquivadas ({arquivadas.length}) {showArchived ? "▾" : "▴"}
          </button>
          {showArchived && <div className="space-y-3">{arquivadas.map(renderRun)}</div>}
        </section>
      )}

      <AnimatePresence>
        {confirmCancelRun && (
          <Sheet onClose={() => setConfirmCancelRun(null)}>
            <p className="text-lg font-bold text-black">Cancelar "{confirmCancelRun.title}"?</p>
            <p className="mt-1 text-sm leading-snug text-black/60">
              A corrida é cancelada para todos e as apostas são reembolsadas a quem apostou.
            </p>
            <div className="mt-4 flex gap-2">
              <button onClick={() => setConfirmCancelRun(null)} className="pressable flex-1 rounded-full bg-black/[0.06] py-3 font-semibold text-black">Manter corrida</button>
              <button
                onClick={() => {
                  const run = confirmCancelRun;
                  setConfirmCancelRun(null);
                  void cancelRun(run.id)
                    .then(() => { toast.success("Corrida cancelada. Apostas reembolsadas."); return load(); })
                    .catch(() => toast.error("Não deu para cancelar agora."));
                }}
                className="pressable flex-1 rounded-full bg-black py-3 font-bold text-white"
              >
                Cancelar corrida
              </button>
            </div>
          </Sheet>
        )}
        {finishFor && (
          <Sheet onClose={() => setFinishFor(null)}>
            <p className="text-lg font-bold text-black">Terminar "{finishFor.title}"</p>
            <p className="mt-1 text-sm leading-snug text-black/60">
              Regista a tua distância e tempo finais. O primeiro a completar
              {finishFor.distanceKm ? ` ${String(finishFor.distanceKm).replace(".", ",")} km` : " a corrida"} ganha o pote,
              que fica em Perfil → Recompensas para reivindicar. Ganhas fragmentos
              por km (0,1/km — 10 km = 1 scan, máximo 1 scan grátis por dia); velocidade anormal não conta.
            </p>
            <div className="mt-3 flex gap-2">
              <label className="flex flex-1 items-center gap-2 rounded-2xl bg-black/[0.04] px-4 py-3">
                <input inputMode="decimal" value={finishForm.distance} onChange={(e) => setFinishForm({ ...finishForm, distance: e.target.value })} placeholder="Distância" className="min-w-0 flex-1 bg-transparent font-semibold text-black outline-none placeholder:font-normal placeholder:text-black/40" />
                <span className="text-sm text-black/50">km</span>
              </label>
              <label className="flex flex-1 items-center gap-2 rounded-2xl bg-black/[0.04] px-4 py-3">
                <input inputMode="numeric" value={finishForm.minutes} onChange={(e) => setFinishForm({ ...finishForm, minutes: e.target.value })} placeholder="Tempo" className="min-w-0 flex-1 bg-transparent font-semibold text-black outline-none placeholder:font-normal placeholder:text-black/40" />
                <span className="text-sm text-black/50">min</span>
              </label>
            </div>
            <button
              onClick={() => {
                const dist = Number(finishForm.distance.replace(",", "."));
                const mins = Number(finishForm.minutes.replace(",", "."));
                if (!dist || dist <= 0 || !mins || mins <= 0) { toast.error("Indica distância e tempo finais."); return; }
                const run = finishFor;
                setFinishFor(null);
                void finishRun(myId, run.id, { distanceKm: dist, durationSec: Math.round(mins * 60) })
                  .then(() => { toast.success("Corrida terminada! Vê o ranking final e o prémio em Recompensas."); return load(); })
                  .catch(() => toast.error("Não deu para terminar agora."));
              }}
              className="pressable mt-3 w-full rounded-full bg-black py-3.5 font-bold text-white"
            >
              Registar final
            </button>
          </Sheet>
        )}
      </AnimatePresence>

      {/* Pós-corrida: nutrição de recuperação */}
      <section className="glass-card p-4">
        <div className="flex items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#dcfce7] text-[#166534]">
            <Salad className="size-5" strokeWidth={1.6} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-bold text-black">Depois da corrida, recupera bem</p>
            <p className="mt-1 text-sm leading-snug text-black/60">
              {nextRun?.distanceKm
                ? `Para ${String(nextRun.distanceKm).replace(".", ",")} km, aponta a ~${Math.round(nextRun.distanceKm * 65)} kcal de recuperação: proteína (iogurte grego ou ovos), hidratos (banana ou aveia) e água com uma pitada de sal.`
                : "Proteína + hidratos na primeira hora: iogurte grego com banana e aveia, e água com uma pitada de sal."}{" "}
              Faz scan à refeição para registar.
            </p>
            <button
              onClick={() => {
                void shareMeal(myId, {
                  runId: nextRun?.id ?? null,
                  foodName: "Refeição de recuperação",
                  calories: nextRun?.distanceKm ? Math.round(nextRun.distanceKm * 65) : null,
                })
                  .then(() => {
                    setMealShared(true);
                    toast.success("Refeição de recuperação partilhada com o grupo.");
                  })
                  .catch(() => toast.error("Não deu para partilhar agora."));
              }}
              className={`pressable mt-3 rounded-full px-4 py-2.5 text-sm font-bold ${
                mealShared ? "bg-[#dcfce7] text-[#166534]" : "bg-black text-white"
              }`}
            >
              {mealShared ? "Partilhada com o grupo" : "Partilhar refeição de recuperação"}
            </button>
          </div>
        </div>
      </section>
    </div>
  );
}

// ============================ PRIVACIDADE ============================
export function PrivacyModal({
  myId,
  privacy,
  onChange,
  currentPos,
  onClose,
}: {
  myId: string;
  privacy: PrivacySettings;
  onChange: (next: PrivacySettings) => void;
  currentPos: { lat: number; lng: number } | null;
  onClose: () => void;
}) {
  const [zoneLabel, setZoneLabel] = useState("Casa");
  const [zoneRadius, setZoneRadius] = useState(300);

  const set = (patch: Partial<PrivacySettings>) => onChange({ ...privacy, ...patch });

  const addZone = async () => {
    if (!currentPos) {
      toast.error("Preciso da tua localização atual — ativa o rastreio primeiro.");
      return;
    }
    try {
      // Zonas seguras via lib: dentro delas a presença nunca é publicada.
      const zone = await addSafeZone(myId, {
        label: zoneLabel.trim() || "Zona segura",
        lat: currentPos.lat,
        lng: currentPos.lng,
        radiusM: zoneRadius,
      });
      set({ safeZones: [...privacy.safeZones, zone] });
      toast.success(`Zona segura "${zone.label}" guardada. Aí dentro, nunca apareces no mapa.`);
    } catch {
      toast.error("Não deu para guardar a zona agora.");
    }
  };

  const visibilityOptions: { id: VisibilityMode; label: string; hint: string }[] = [
    { id: "invisible", label: "Invisível", hint: "Ninguém te vê, mesmo durante a atividade." },
    { id: "friends", label: "Só amigos", hint: "Só amigos autorizados te veem no mapa." },
    { id: "nearby", label: "Quem está perto", hint: "Estranhos veem só uma posição aproximada." },
    { id: "running", label: "Quem está a correr", hint: "Só apareces para quem também está em atividade." },
  ];

  return (
    <Sheet onClose={onClose} tall>
      <div className="flex items-center gap-3">
        <span className="flex size-11 items-center justify-center rounded-2xl bg-black text-[#4ade80]">
          <ShieldCheck className="size-5" strokeWidth={1.6} />
        </span>
        <div>
          <p className="py-0.5 text-lg font-bold leading-snug text-black">Privacidade da localização</p>
          <p className="text-sm text-black/55">Proteção máxima contra perseguição.</p>
        </div>
      </div>

      <div className="mt-4 rounded-2xl bg-[#dcfce7] px-4 py-3 text-sm leading-snug text-[#14532d]">
        <strong>A app não rastreia sempre</strong> — só durante a atividade que tu iniciares. Ao parar, sais do mapa
        na hora e a presença expira. Não há histórico público da tua localização.
      </div>

      <ToggleRow
        title="Permitir rastreio durante a atividade"
        hint="Sem isto, o GPS nunca é pedido. Desligar apaga a tua presença do mapa imediatamente."
        value={privacy.trackingConsent}
        onChange={(v) => {
          set({ trackingConsent: v });
          if (!v) toast.success("Rastreio desligado — presença apagada do mapa.");
        }}
      />
      <ToggleRow
        title="Perfil público"
        hint={
          privacy.publicProfile
            ? "Qualquer pessoa te pode encontrar — mas só durante a atividade."
            : "Privado (recomendado): só pessoas autorizadas por ti te veem."
        }
        value={privacy.publicProfile}
        onChange={(v) => set({ publicProfile: v })}
      />

      <h3 className="section-label mb-2 mt-5">Quem me vê no mapa</h3>
      <div className="space-y-1.5">
        {visibilityOptions.map((o) => (
          <button
            key={o.id}
            onClick={() => set({ visibility: o.id })}
            className={`pressable flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left ${
              privacy.visibility === o.id ? "bg-black text-white" : "bg-black/[0.04] text-black"
            }`}
          >
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{o.label}</span>
              <span className={`block text-xs ${privacy.visibility === o.id ? "text-white/60" : "text-black/50"}`}>
                {o.hint}
              </span>
            </span>
            {privacy.visibility === o.id && <Check className="size-5 shrink-0 text-[#4ade80]" strokeWidth={2} />}
          </button>
        ))}
      </div>
      <h3 className="section-label mb-2 mt-5">Precisão da minha localização</h3>
      <div className="space-y-1.5">
        {([
          {
            id: "exact" as const,
            label: "Localização exata",
            hint: "Amigos autorizados veem o sítio exato onde estás. Estranhos veem sempre aproximada.",
          },
          {
            id: "approx" as const,
            label: "Localização aproximada",
            hint: "Todos veem só a zona onde estás, deslocada cerca de 60 a 100 m do sítio real.",
          },
        ]).map((o) => (
          <button
            key={o.id}
            onClick={() => set({ locationMode: o.id })}
            className={`pressable flex w-full items-center gap-3 rounded-2xl px-4 py-3 text-left ${
              privacy.locationMode === o.id ? "bg-black text-white" : "bg-black/[0.04] text-black"
            }`}
          >
            <span className="min-w-0 flex-1">
              <span className="block font-semibold">{o.label}</span>
              <span className={`block text-xs ${privacy.locationMode === o.id ? "text-white/60" : "text-black/50"}`}>
                {o.hint}
              </span>
            </span>
            {privacy.locationMode === o.id && <Check className="size-5 shrink-0 text-[#4ade80]" strokeWidth={2} />}
          </button>
        ))}
      </div>
      <p className="mt-2 px-1 text-xs leading-snug text-black/50">
        Estranhos veem sempre uma posição aproximada; a exata é só para amigos autorizados e para o teu grupo de
        corrida.
      </p>

      <h3 className="section-label mb-2 mt-5">Zonas seguras (casa / trabalho)</h3>
      <p className="mb-2 px-1 text-xs leading-snug text-black/50">
        Dentro de uma zona segura nunca apareces no mapa — nem para amigos.
      </p>
      {privacy.safeZones.length > 0 && (
        <ul className="mb-2 space-y-1.5">
          {privacy.safeZones.map((z) => (
            <li key={z.id} className="flex items-center gap-3 rounded-2xl bg-black/[0.04] px-4 py-2.5">
              <MapPin className="size-4 shrink-0 text-[#166534]" strokeWidth={1.7} />
              <span className="min-w-0 flex-1 truncate font-semibold text-black">{z.label}</span>
              <span className="text-sm text-black/50">raio {z.radiusM} m</span>
              <button
                aria-label={`Remover zona ${z.label}`}
                onClick={() => {
                  void removeSafeZone(myId, z.id).catch(() => undefined);
                  set({ safeZones: privacy.safeZones.filter((x) => x.id !== z.id) });
                }}
                className="pressable flex size-8 items-center justify-center rounded-full bg-white text-red-600"
              >
                <Trash2 className="size-4" strokeWidth={1.7} />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <input
          value={zoneLabel}
          onChange={(e) => setZoneLabel(e.target.value)}
          placeholder="Nome — Casa, Trabalho…"
          className="min-w-0 flex-1 rounded-2xl bg-black/[0.04] px-3 py-2.5 text-black outline-none placeholder:text-black/40"
        />
        <select
          value={zoneRadius}
          onChange={(e) => setZoneRadius(Number(e.target.value))}
          className="shrink-0 rounded-2xl bg-black/[0.04] px-3 py-2.5 font-semibold text-black outline-none"
          aria-label="Raio da zona segura"
        >
          {[150, 300, 500, 1000].map((r) => (
            <option key={r} value={r}>
              {r} m
            </option>
          ))}
        </select>
      </div>
      <button
        onClick={() => void addZone()}
        className="pressable mt-2 flex w-full items-center justify-center gap-2 rounded-full bg-black py-3 font-bold text-white"
      >
        <Plus className="size-4" strokeWidth={1.8} /> Adicionar zona onde estou agora
      </button>
      {!currentPos && (
        <p className="mt-2 px-1 text-xs text-black/50">
          Para guardar uma zona, ativa primeiro o rastreio e fica no local (ex.: em casa).
        </p>
      )}

      <button
        onClick={onClose}
        className="pressable mt-5 w-full rounded-full bg-black/[0.06] py-3 font-bold text-black"
      >
        Concluir
      </button>
    </Sheet>
  );
}

function ToggleRow({
  title,
  hint,
  value,
  onChange,
}: {
  title: string;
  hint: string;
  value: boolean;
  onChange: (v: boolean) => void;
}) {
  return (
    <button
      role="switch"
      aria-checked={value}
      onClick={() => onChange(!value)}
      className="pressable mt-3 flex w-full items-center gap-3 rounded-2xl bg-black/[0.04] px-4 py-3 text-left"
    >
      <span className="min-w-0 flex-1">
        <span className="block font-semibold text-black">{title}</span>
        <span className="block text-xs leading-snug text-black/50">{hint}</span>
      </span>
      <span
        className={`relative h-8 w-[52px] shrink-0 rounded-full transition-colors ${value ? "bg-[#16a34a]" : "bg-black/20"}`}
      >
        <span
          className={`pointer-events-none absolute left-1 top-1 size-6 rounded-full bg-white shadow transition-transform duration-200 ease-out ${value ? "translate-x-5" : "translate-x-0"}`}
        />
      </span>
    </button>
  );
}

// Sheet opaco (sem blur), nasce de baixo — padrão dos modais Sar Scan.
// Portal para o body: dentro do <main> (transformado pelo elástico) o
// z-index ficava preso e a barra de navegação passava por cima dos botões.
// Arrastável para baixo pelo puxador para fechar (Zerox).
export function Sheet({
  children,
  onClose,
  tall,
}: {
  children: React.ReactNode;
  onClose: () => void;
  tall?: boolean;
}) {
  const dragControls = useDragControls();
  if (typeof document === "undefined") return null;
  return createPortal(
    <motion.div
      data-no-elastic="1"
      className="fixed inset-0 z-[120] flex items-end justify-center"
      initial={false}
    >
      <motion.button
        aria-label="Fechar"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.18 }}
        onClick={onClose}
        className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
      />
      <motion.div
        initial={{ opacity: 0, y: 56, scaleX: 0.9, scaleY: 1.12 }}
        animate={{ opacity: 1, y: 0, scaleX: 1, scaleY: 1 }}
        exit={{ opacity: 0, y: 40, scaleX: 0.94, scaleY: 1.06 }}
        transition={{ type: "spring", stiffness: 380, damping: 25, mass: 0.8 }}
        drag="y"
        dragListener={false}
        dragControls={dragControls}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.6 }}
        dragMomentum={false}
        dragSnapToOrigin
        onDragEnd={(_, info) => {
          if (info.offset.y > 90 || info.velocity.y > 550) onClose();
        }}
        style={{
          maxHeight: "calc(100dvh - max(12px, env(safe-area-inset-top, 12px)))",
          paddingBottom:
            "calc(var(--main-padding-bottom, 92px) + var(--safe-bottom, 0px) + 14px)",
        }}
        className={`relative flex w-full max-w-[500px] flex-col overflow-hidden rounded-t-[28px] bg-white shadow-[0_-18px_50px_rgba(0,0,0,0.3)] ${tall ? "" : ""}`}
      >
        <div
          aria-hidden="true"
          data-no-elastic="1"
          data-no-swipe="1"
          onPointerDown={(e) => { e.stopPropagation(); dragControls.start(e); }}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          className="shrink-0 cursor-grab touch-none select-none px-5 pb-3 pt-3 active:cursor-grabbing"
        >
          <div className="mx-auto h-1.5 w-12 rounded-full bg-black/20" />
        </div>
        <div className="min-h-0 overflow-y-auto px-5 pb-1 pt-3">{children}</div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}
