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
  Loader2,
  Lock,
  MapPin,
  MoreHorizontal,
  Pencil,
  PhoneMissed,
  PhoneIncoming,
  PhoneOutgoing,
  MessageCircle,
  Phone,
  Plus,
  Reply,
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
import { supabase } from "@/integrations/supabase/client";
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
  getConversationReceiptStates,
  getOrCreateDirectConversation,
  getPeerPresence,
  getWallet,
  inviteToRun,
  joinRun,
  markConversationDelivered,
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
  subscribeConversationReceipts,
  subscribeInbox,
  subscribeTombstones,
  syncConversationMessages,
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
import { useTranslation } from "@/lib/strings";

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
      <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-black text-[#aeff00]">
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
  const { t } = useTranslation();
  return (
    <div className="glass-card px-5 py-8 text-center">
      <span className="mx-auto mb-3 flex size-12 items-center justify-center rounded-full bg-black text-[#aeff00]">
        <ShieldCheck className="size-6" strokeWidth={1.5} />
      </span>
      <p className="font-bold text-black">{sessionExpired ? t("community.sessionExpired") : t("community.serverActivating")}</p>
      <p className="mx-auto mt-1 max-w-[300px] text-sm leading-snug text-black/55">
        {sessionExpired ? t("community.sessionExpiredDesc") : t("community.serverActivatingDesc")}
      </p>
      {detail && <p className="mx-auto mt-2 max-w-[320px] break-words text-[11px] leading-snug text-black/35">{detail}</p>}
      {sessionExpired ? (
        <button onClick={() => { window.location.href = "/login"; }}
          className="pressable mt-4 rounded-full bg-black px-5 py-2.5 font-bold text-white">
          {t("community.signInAgain")}
        </button>
      ) : (
        <button onClick={onRetry}
          className="pressable mt-4 rounded-full bg-black px-5 py-2.5 font-bold text-white">
          {t("community.retry")}
        </button>
      )}
    </div>
  );
}

/** Perfil do utilizador (clicar na foto/nome): ver, mensagem, chamada
 *  (sem vídeo — Zerox), bloquear/desbloquear, denunciar com motivo. */
export function ProfileSheet({
  person,
  nickname = "",
  isFriend,
  isBlocked,
  onClose,
  onMessage,
  onCall,
  onSaveNickname,
  onToggleBlock,
  onReport,
  onRemoveFriend,
}: {
  person: Person;
  nickname?: string;
  isFriend: boolean;
  isBlocked: boolean;
  onClose: () => void;
  onMessage?: (p: Person) => void;
  onCall?: (p: Person, video?: boolean) => void;
  onSaveNickname?: (nickname: string) => Promise<void>;
  onToggleBlock: (p: Person, blocked: boolean) => void;
  onReport: (p: Person, reason: string) => void;
  onRemoveFriend?: (p: Person) => void;
}) {
  const { t } = useTranslation();
  // Denunciar pede o motivo primeiro (Zerox): formulário dentro da
  // própria folha, enviar só com motivo escrito.
  const [reporting, setReporting] = useState(false);
  const [reportReason, setReportReason] = useState("");
  const [editingNick, setEditingNick] = useState(false);
  const [nickDraft, setNickDraft] = useState(nickname);
  const [savingNick, setSavingNick] = useState(false);

  useEffect(() => {
    setNickDraft(nickname);
  }, [nickname, person.id]);

  const cleanNick = nickname.trim();
  const displayName = cleanNick || person.name;

  const submitNick = async (value: string) => {
    if (!onSaveNickname) return;
    setSavingNick(true);
    try {
      await onSaveNickname(value);
      toast.success(value.trim() ? t("groupSheets.nickSaved") : t("groupSheets.nickRemoved"));
      setEditingNick(false);
    } catch {
      toast.error(t("groupSheets.nickSaveErr"));
    } finally {
      setSavingNick(false);
    }
  };

  if (reporting) {
    return (
      <Sheet onClose={onClose}>
        <p className="text-lg font-bold text-black">{t("community.reportTitle", { name: displayName })}</p>
        <p className="mt-1 text-sm leading-snug text-black/60">
          {t("community.reportDesc")}
        </p>
        <textarea
          value={reportReason}
          onChange={(e) => setReportReason(e.target.value)}
          rows={4}
          autoFocus
          placeholder={t("community.reportPlaceholder")}
          className="mt-3 w-full resize-none rounded-3xl bg-black/[0.04] px-4 py-3 text-black outline-none placeholder:text-black/40"
        />
        <div className="mt-3 flex gap-2">
          <button
            onClick={() => setReporting(false)}
            className="pressable flex-1 rounded-full bg-black/[0.06] py-3 font-semibold text-black"
          >
            {t("community.cancel")}
          </button>
          <button
            disabled={!reportReason.trim()}
            onClick={() => onReport(person, reportReason.trim())}
            className="pressable flex-1 rounded-full bg-black py-3 font-bold text-white disabled:opacity-35"
          >
            {t("community.reportSend")}
          </button>
        </div>
      </Sheet>
    );
  }
  return (
    <Sheet onClose={onClose}>
      <div className="flex flex-col items-center text-center">
        <Avatar person={person} size={88} />
        <p className="mt-3 text-xl font-bold tracking-tight text-black">{displayName}</p>
        {cleanNick && (
          <p className="mt-0.5 text-xs font-semibold text-black/50">
            {t("groupSheets.originalName", { name: person.name })}
          </p>
        )}
        {person.username && <p className="text-sm text-black/50">@{person.username}</p>}
        <p className="mt-1.5 flex items-center gap-1.5 text-xs font-semibold text-black/45">
          <span className={`size-2 rounded-full ${isBlocked ? "bg-red-500" : "bg-[#aeff00]"}`} />
          {isBlocked ? t("community.blockedByYou") : isFriend ? t("community.friendBadge") : t("community.memberBadge")}
        </p>
      </div>

      {onSaveNickname && (
        <div className="mt-4">
          {editingNick ? (
            <div className="space-y-2.5 rounded-3xl bg-black/[0.04] p-3.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-semibold uppercase tracking-wide text-black/50">
                  {t("groupSheets.nickLabel")}
                </label>
                <button
                  type="button"
                  aria-label={t("community.cancel")}
                  onClick={() => {
                    setNickDraft(nickname);
                    setEditingNick(false);
                  }}
                  className="pressable flex size-6 items-center justify-center rounded-full bg-black/[0.06] text-black/60"
                >
                  <X className="size-3.5" />
                </button>
              </div>
              <input
                value={nickDraft}
                onChange={(e) => setNickDraft(e.target.value)}
                maxLength={40}
                autoFocus
                placeholder={person.name}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    void submitNick(nickDraft);
                  } else if (e.key === "Escape") {
                    setNickDraft(nickname);
                    setEditingNick(false);
                  }
                }}
                className="w-full rounded-2xl bg-white px-4 py-2.5 text-sm font-semibold text-black outline-none ring-1 ring-black/[0.08] placeholder:text-black/35 focus:ring-2 focus:ring-[#aeff00]"
              />
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={savingNick}
                  onClick={() => void submitNick(nickDraft)}
                  className="pressable flex flex-1 items-center justify-center gap-1.5 rounded-full bg-[#aeff00] py-2.5 text-sm font-bold text-[#0e1600] disabled:opacity-50"
                >
                  {savingNick ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" strokeWidth={2.5} />}
                  {t("groupSheets.save")}
                </button>
                {cleanNick && (
                  <button
                    type="button"
                    disabled={savingNick}
                    onClick={() => void submitNick("")}
                    className="pressable rounded-full bg-red-50 px-4 py-2.5 text-sm font-bold text-red-600 disabled:opacity-50"
                  >
                    {t("groupSheets.clear")}
                  </button>
                )}
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                setNickDraft(nickname);
                setEditingNick(true);
              }}
              className="pressable flex w-full items-center justify-center gap-2 rounded-full bg-black/[0.05] px-4 py-2.5 text-sm font-bold text-black"
            >
              <Pencil className="size-4" strokeWidth={1.8} />
              {cleanNick ? t("groupSheets.editNick") : t("groupSheets.setNick")}
            </button>
          )}
        </div>
      )}

      <div className="mt-4 grid grid-cols-2 gap-2">
        <button
          onClick={() => { onClose(); onMessage?.(person); }}
          disabled={!isFriend || isBlocked}
          className="pressable flex flex-col items-center gap-1.5 rounded-3xl bg-black py-3.5 text-sm font-bold text-white disabled:opacity-35"
        >
          <MessageCircle className="size-5 text-[#aeff00]" strokeWidth={1.6} /> {t("community.message")}
        </button>
        <button
          onClick={() => { onClose(); onCall?.(person, false); }}
          disabled={!isFriend || isBlocked}
          className="pressable flex flex-col items-center gap-1.5 rounded-3xl bg-black/[0.05] py-3.5 text-sm font-bold text-black disabled:opacity-35"
        >
          <Phone className="size-5" strokeWidth={1.6} /> {t("community.call")}
        </button>
      </div>
      <div className="mt-2 space-y-2">
        {isFriend && onRemoveFriend && (
          <button
            onClick={() => onRemoveFriend(person)}
            className="pressable flex w-full items-center justify-center gap-2 rounded-full bg-black/[0.05] py-3 font-bold text-black"
          >
            <Users className="size-4.5" strokeWidth={1.7} />
            {t("community.removeFriend")}
          </button>
        )}
        <button
          onClick={() => onToggleBlock(person, isBlocked)}
          className={`pressable flex w-full items-center justify-center gap-2 rounded-full py-3 font-bold ${isBlocked ? "bg-[#ecffbf] text-[#2f4a00]" : "bg-red-50 text-red-600"}`}
        >
          <Ban className="size-4.5" strokeWidth={1.7} />
          {isBlocked
            ? t("community.unblockName", { name: person.name.split(" ")[0] })
            : t("community.blockName", { name: person.name.split(" ")[0] })}
        </button>
        <button
          onClick={() => setReporting(true)}
          className="pressable flex w-full items-center justify-center gap-2 rounded-full bg-black/[0.05] py-3 font-semibold text-black"
        >
          <Flag className="size-4.5" strokeWidth={1.7} /> {t("community.report")}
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
  const { t } = useTranslation();
  const { nicknames, setNickname } = useCommunityInbox();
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
      toast.error(t("community.tryAgainLater"));
    }
  };

  if (error && !loading) return <ServerCard detail={error.detail} sessionExpired={error.session} onRetry={() => { setError(null); setLoading(true); void load(); }} />;

  const requestRow = ({ entry, person }: { entry: FriendEntry; person: Person }) => (
    <div key={entryId(entry) || person.id} className="flex items-center gap-3 px-4 py-3">
      <button aria-label={t("community.viewProfileOf", { name: person.name })} onClick={() => setProfileOf(person)} className="pressable shrink-0 rounded-full"><Avatar person={person} /></button>
      <div className="min-w-0 flex-1">
        <p className="truncate font-semibold text-black">{person.name}</p>
        <p className="truncate text-sm text-black/50">{t("community.wantsFriend")}</p>
      </div>
      <button
        onClick={() => void act(() => respondFriendRequest(entryId(entry), true), t("community.requestAccepted", { name: person.name }))}
        className="pressable rounded-full bg-black px-4 py-2 text-sm font-bold text-white"
      >{t("community.accept")}</button>
      <button
        onClick={() => void act(() => respondFriendRequest(entryId(entry), false), t("community.requestDeclined"))}
        className="pressable rounded-full bg-black/[0.06] px-4 py-2 text-sm font-semibold text-black"
      >{t("community.decline")}</button>
    </div>
  );

  return (
    <div className="space-y-5">
      {incoming.length === 1 && (
        <section>
          <h2 className="section-label mb-2 px-1">{t("community.incomingOne")}</h2>
          <div className="glass-card overflow-hidden">{requestRow(incoming[0])}</div>
        </section>
      )}
      {incoming.length > 1 && (
        <button
          onClick={() => setRequestsOpen(true)}
          className="pressable flex w-full items-center gap-3 rounded-3xl bg-black px-5 py-4 text-left font-bold text-white"
        >
          <Users className="size-5 text-[#aeff00]" strokeWidth={1.7} />
          <span className="flex-1">{t("community.incomingMany")}</span>
          <span className="flex size-7 items-center justify-center rounded-full bg-[#aeff00] text-sm font-black text-black">{incoming.length}</span>
        </button>
      )}
      <label className="flex items-center gap-2.5 rounded-full bg-white px-4 py-3 shadow-[0_10px_30px_rgba(0,0,0,0.08)]">
        <Search className="size-5 shrink-0 text-black/40" strokeWidth={1.6} />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder={t("community.searchPeoplePlaceholder")}
          className="min-w-0 flex-1 bg-transparent text-black outline-none placeholder:text-black/40"
        />
        {query && (
          <button aria-label={t("community.clear")} onClick={() => setQuery("")}>
            <X className="size-4 text-black/40" strokeWidth={1.7} />
          </button>
        )}
      </label>

      {query.trim().length >= 2 && (
        <section>
          <h2 className="section-label mb-2 px-1">{t("community.results")}</h2>
          {searching ? (
            <div className="glass-card px-5 py-8 text-center text-sm text-black/50">{t("community.searching")}</div>
          ) : searchError ? (
            <EmptyCard title={t("community.searchFailedTitle")} text={t("community.searchFailedDesc")} />
          ) : results.length === 0 ? (
            <EmptyCard title={t("community.nobodyFoundTitle")} text={t("community.nobodyFoundDesc")} />
          ) : (
            <div className="glass-card divide-y divide-black/[0.05] overflow-hidden">
              {results.filter((p) => !friendIds.has(p.id)).map((p) => (
                <div
                  key={p.id}
                  {...(friendIds.has(p.id)
                    ? {
                        role: "button",
                        tabIndex: 0,
                        "aria-label": t("community.chatWith", { name: p.name }),
                        onClick: () => onMessage(p),
                        onKeyDown: (e: React.KeyboardEvent) => e.key === "Enter" && onMessage(p),
                      }
                    : {})}
                  className={`flex items-center gap-3 px-4 py-3 ${friendIds.has(p.id) ? "pressable cursor-pointer" : ""}`}
                >
                  <button aria-label={t("community.viewProfileOf", { name: p.name })} onClick={(e) => { e.stopPropagation(); setProfileOf(p); }} className="pressable shrink-0 rounded-full"><Avatar person={p} /></button>
                  <div className="min-w-0 flex-1">
                    <p className="truncate font-semibold text-black">{p.name}</p>
                    {p.username && <p className="truncate text-sm text-black/50">@{p.username}</p>}
                  </div>
                  {friendIds.has(p.id) ? (
                    <>
                      <span className="flex items-center gap-1 rounded-full bg-[#ecffbf] px-3 py-1.5 text-xs font-bold text-[#2f4a00]">
                        <Check className="size-3.5" strokeWidth={2} /> {t("community.friend")}
                      </span>
                      <IconBtn label={t("community.messageTo", { name: p.name })} onClick={() => onMessage(p)}>
                        <MessageCircle className="size-5" strokeWidth={1.6} />
                      </IconBtn>
                    </>
                  ) : incomingById.has(p.id) ? (
                    <button
                      onClick={() =>
                        void act(
                          () => respondFriendRequest(entryId(incomingById.get(p.id)), true),
                          t("community.requestAccepted", { name: p.name }),
                        )
                      }
                      className="pressable rounded-full bg-black px-4 py-2 text-sm font-bold text-white"
                    >
                      {t("community.acceptRequest")}
                    </button>
                  ) : outgoingIds.has(p.id) ? (
                    <span className="rounded-full bg-black/[0.06] px-3 py-1.5 text-xs font-semibold text-black/55">
                      {t("community.requestSent")}
                    </span>
                  ) : (
                    <button
                      onClick={() => void act(() => sendFriendRequest(myId, p.id), t("community.friendReqSent", { name: p.name }))}
                      className="pressable flex items-center gap-1.5 rounded-full bg-black px-3.5 py-2 text-sm font-bold text-white"
                    >
                      <UserPlus className="size-4" strokeWidth={1.7} /> {t("community.add")}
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
          <h2 className="section-label mb-2 px-1">{t("community.suggestions")}</h2>
          {loading ? (
            <div className="glass-card px-5 py-8 text-center text-sm text-black/50">{t("community.loadingSuggestions")}</div>
          ) : suggestions.filter((p) => !friendIds.has(p.id) && !incomingById.has(p.id) && !outgoingIds.has(p.id)).length === 0 ? (
            <EmptyCard
              title={t("community.noSuggestionsTitle")}
              text={t("community.noSuggestionsDesc")}
            />
          ) : (
            <div className="glass-card divide-y divide-black/[0.05] overflow-hidden">
              {suggestions
                .filter((p) => !friendIds.has(p.id) && !incomingById.has(p.id) && !outgoingIds.has(p.id))
                .map((p) => (
                  <div key={p.id} className="flex items-center gap-3 px-4 py-3">
                    <button aria-label={t("community.viewProfileOf", { name: p.name })} onClick={() => setProfileOf(p)} className="pressable shrink-0 rounded-full"><Avatar person={p} /></button>
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-semibold text-black">{p.name}</p>
                      {p.username && <p className="truncate text-sm text-black/50">@{p.username}</p>}
                    </div>
                    <button
                      onClick={() => void act(() => sendFriendRequest(myId, p.id), t("community.friendReqSent", { name: p.name }))}
                      className="pressable flex items-center gap-1.5 rounded-full bg-black px-3.5 py-2 text-sm font-bold text-white"
                    >
                      <UserPlus className="size-4" strokeWidth={1.7} /> {t("community.add")}
                    </button>
                  </div>
                ))}
            </div>
          )}
        </section>
      )}

      {blocked.length > 0 && (
        <section>
          <h2 className="section-label mb-2 px-1">{t("community.blockedCount", { count: blocked.length })}</h2>
          <div className="glass-card divide-y divide-black/[0.05] overflow-hidden">
            {blocked.map((p) => (
              <div key={p.id} className="flex items-center gap-3 px-4 py-3">
                <button aria-label={t("community.viewProfileOf", { name: p.name })} onClick={() => setProfileOf(p)} className="pressable shrink-0 rounded-full">
                  <Avatar person={p} />
                </button>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-black">{p.name}</p>
                  <p className="truncate text-sm text-red-500">{t("community.blockedByYou")}</p>
                </div>
                <button
                  onClick={() => void act(() => unblockUser(myId, p.id), t("community.unblockedToast", { name: p.name }))}
                  className="pressable rounded-full bg-[#ecffbf] px-4 py-2 text-sm font-bold text-[#2f4a00]"
                >
                  {t("community.unblock")}
                </button>
              </div>
            ))}
          </div>
        </section>
      )}

      <AnimatePresence>
        {requestsOpen && (
          <Sheet onClose={() => setRequestsOpen(false)}>
            <p className="text-lg font-bold text-black">{t("communityExtra.requestsCount", { n: incoming.length })}</p>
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
            nickname={nicknames[profileOf.id] || ""}
            isFriend={friendIds.has(profileOf.id)}
            isBlocked={blocked.some((b) => b.id === profileOf.id)}
            onClose={() => setProfileOf(null)}
            onMessage={onMessage}
            onCall={onCall}
            onSaveNickname={(nick) => setNickname(profileOf.id, nick)}
            onToggleBlock={(person, isBlocked) => {
              setProfileOf(null);
              if (isBlocked) void act(() => unblockUser(myId, person.id), t("community.unblockedToast", { name: person.name }));
              else setConfirm({ kind: "block", person });
            }}
            onReport={(person, reason) => {
              setProfileOf(null);
              void act(() => reportUser(myId, person.id, reason), t("community.reportSent"));
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {confirm && (
          <Sheet onClose={() => setConfirm(null)}>
            <p className="text-lg font-bold text-black">{t("community.blockConfirmTitle", { name: confirm.person.name })}</p>
            <p className="mt-1 text-sm leading-snug text-black/60">
              {t("community.blockConfirmDesc")}
            </p>
            <div className="mt-4 flex gap-2">
              <button
                onClick={() => setConfirm(null)}
                className="pressable flex-1 rounded-full bg-black/[0.06] py-3 font-semibold text-black"
              >
                {t("community.cancel")}
              </button>
              <button
                onClick={() => {
                  const { person } = confirm;
                  setConfirm(null);
                  void act(() => blockUser(myId, person.id), t("community.blockedToast", { name: person.name }));
                }}
                className="pressable flex-1 rounded-full bg-black py-3 font-bold text-white"
              >
                {t("community.block")}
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

const REPLY_PREFIX = "__SAR_REPLY__";
type ReplyQuote = { seq: number; name: string; text: string };
function parseReply(text: string): { quote: ReplyQuote | null; body: string } {
  if (!text.startsWith(REPLY_PREFIX)) return { quote: null, body: text };
  const nl = text.indexOf("\n");
  if (nl < 0) return { quote: null, body: text };
  try {
    const q = JSON.parse(text.slice(REPLY_PREFIX.length, nl)) as ReplyQuote;
    return { quote: q, body: text.slice(nl + 1) };
  } catch {
    return { quote: null, body: text };
  }
}
function stripReplyPrefix(text: string): string {
  return parseReply(text).body;
}

const CONV_KEY = "sar-community-convs-v1";
const RECEIPT_CACHE_KEY = (id: string) => `sar_conv_receipts_v1:${id}`;
function loadConvs(): Record<string, string> {
  try {
    return JSON.parse(localStorage.getItem(CONV_KEY) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}
function loadReceiptCache(convId: string): { delivered: Record<string, number>; read: Record<string, number> } {
  try {
    const raw = localStorage.getItem(RECEIPT_CACHE_KEY(convId));
    if (!raw) return { delivered: {}, read: {} };
    const parsed = JSON.parse(raw) as { delivered?: Record<string, number>; read?: Record<string, number> };
    return {
      delivered: parsed.delivered && typeof parsed.delivered === "object" ? parsed.delivered : {},
      read: parsed.read && typeof parsed.read === "object" ? parsed.read : {},
    };
  } catch {
    return { delivered: {}, read: {} };
  }
}
function saveReceiptCache(
  convId: string,
  delivered: Record<string, number>,
  read: Record<string, number>,
): void {
  try {
    localStorage.setItem(RECEIPT_CACHE_KEY(convId), JSON.stringify({ delivered, read }));
  } catch {
    /* quota/indisponível */
  }
}

/** Linha de mensagem com gesto fluido de arrastar para responder (DM e grupo). */
function SwipeableMessageRow({
  mine,
  disabled,
  onReply,
  onTap,
  onLongPressMenu,
  children,
}: {
  mine: boolean;
  disabled?: boolean;
  onReply: () => void;
  onTap: () => void;
  onLongPressMenu: () => void;
  children: React.ReactNode;
}) {
  const [dx, setDx] = useState(0);
  const dxRef = useRef(0);
  const [dragging, setDragging] = useState(false);
  const startRef = useRef<{ x: number; y: number; locked: "h" | "v" | null; fired: boolean } | null>(null);
  const didSwipeRef = useRef(false);
  const THRESHOLD = 52;
  const MAX_DRAG = 78;

  const progress = Math.min(1, Math.abs(dx) / THRESHOLD);
  const armed = Math.abs(dx) >= THRESHOLD;

  const updateDx = (val: number) => {
    dxRef.current = val;
    setDx(val);
  };

  const handleMove = (clientX: number, clientY: number) => {
    const st = startRef.current;
    if (!st || disabled) return;
    const rawDx = clientX - st.x;
    const rawDy = clientY - st.y;
    if (!st.locked) {
      if (Math.abs(rawDx) < 8 && Math.abs(rawDy) < 8) return;
      st.locked = Math.abs(rawDx) >= Math.abs(rawDy) ? "h" : "v";
      if (st.locked === "v") return;
      setDragging(true);
    }
    if (st.locked !== "h") return;
    // Arrastar para dentro: msg recebida -> direita; msg própria -> esquerda.
    const allowed = mine ? rawDx < 0 : rawDx > 0;
    if (!allowed) {
      updateDx(0);
      return;
    }
    const abs = Math.abs(rawDx);
    const damped = abs <= THRESHOLD ? abs : THRESHOLD + (abs - THRESHOLD) * 0.32;
    const clamped = Math.min(MAX_DRAG, damped) * (mine ? -1 : 1);
    updateDx(clamped);
    if (abs >= 14) didSwipeRef.current = true;
    if (!st.fired && abs >= THRESHOLD) {
      st.fired = true;
      try {
        navigator.vibrate?.(14);
      } catch {
        /* sem vibração */
      }
    } else if (st.fired && abs < THRESHOLD - 8) {
      st.fired = false;
    }
  };

  const finish = () => {
    const st = startRef.current;
    startRef.current = null;
    setDragging(false);
    const shouldReply = Boolean(st && st.locked === "h" && Math.abs(dxRef.current) >= THRESHOLD - 4);
    updateDx(0);
    if (shouldReply) {
      didSwipeRef.current = true;
      onReply();
      window.setTimeout(() => {
        didSwipeRef.current = false;
      }, 260);
    } else if (didSwipeRef.current) {
      window.setTimeout(() => {
        didSwipeRef.current = false;
      }, 180);
    }
  };

  return (
    <div
      data-no-swipe="1"
      className={`relative flex touch-pan-y select-none items-center ${mine ? "justify-end" : "justify-start"}`}
      onTouchStart={(e) => {
        if (disabled || e.touches.length !== 1) return;
        const t0 = e.touches[0];
        didSwipeRef.current = false;
        startRef.current = { x: t0.clientX, y: t0.clientY, locked: null, fired: false };
      }}
      onTouchMove={(e) => {
        if (e.touches.length !== 1) return;
        handleMove(e.touches[0].clientX, e.touches[0].clientY);
      }}
      onTouchEnd={finish}
      onTouchCancel={finish}
      onMouseDown={(e) => {
        if (disabled || e.button !== 0) return;
        didSwipeRef.current = false;
        startRef.current = { x: e.clientX, y: e.clientY, locked: null, fired: false };
        const onWinMove = (ev: MouseEvent) => handleMove(ev.clientX, ev.clientY);
        const onWinUp = () => {
          window.removeEventListener("mousemove", onWinMove);
          window.removeEventListener("mouseup", onWinUp);
          finish();
        };
        window.addEventListener("mousemove", onWinMove);
        window.addEventListener("mouseup", onWinUp);
      }}
    >
      {!disabled && Math.abs(dx) > 4 && (
        <span
          aria-hidden="true"
          style={{
            opacity: Math.max(0.15, progress),
            transform: `translateY(-50%) scale(${0.65 + progress * 0.4})`,
          }}
          className={`pointer-events-none absolute top-1/2 flex size-8 items-center justify-center rounded-full transition-colors duration-150 ${
            mine ? "right-1" : "left-1"
          } ${armed ? "bg-black text-[#aeff00] shadow-md" : "bg-black/[0.08] text-black/55"}`}
        >
          <Reply className="size-4" strokeWidth={2.2} />
        </span>
      )}
      <div
        style={{
          transform: dx !== 0 ? `translate3d(${dx}px, 0, 0)` : undefined,
          transition: dragging ? "none" : "transform 260ms cubic-bezier(0.22, 1, 0.36, 1)",
        }}
        className="flex max-w-[82%]"
      >
        <button
          type="button"
          onClick={() => {
            if (didSwipeRef.current) return;
            onTap();
          }}
          onContextMenu={(e) => {
            e.preventDefault();
            onLongPressMenu();
          }}
          className="w-full text-left"
        >
          {children}
        </button>
      </div>
    </div>
  );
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
  const { t, locale } = useTranslation();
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
  const [replyTo, setReplyTo] = useState<ReplyQuote | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<{ detail: string; session: boolean } | null>(null);
  const [menuFor, setMenuFor] = useState<LocalMsg | null>(null);
  const [query, setQuery] = useState("");
  const [peerProfiles, setPeerProfiles] = useState<Record<string, Person>>({});
  const [peerPresence, setPeerPresence] = useState<PeerPresenceInfo | null>(null);
  const [readStates, setReadStates] = useState<Record<string, number>>({});
  const [deliveredStates, setDeliveredStates] = useState<Record<string, number>>({});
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
  const optionsOpenedAtRef = useRef(0);
  const activeTouchCountRef = useRef(0);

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
      setDeliveredStates({});
      setReplyTo(null);
      setError(null);
      try {
        const cachedDirect = cachedConvs.find(
          (c) => c.kind === "direct" && c.memberIds.includes(p.id),
        );
        if (cachedDirect) {
          const cachedRec = loadReceiptCache(cachedDirect.id);
          setDeliveredStates(cachedRec.delivered);
          setReadStates(cachedRec.read);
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
          void syncConversationMessages(myId, id)
            .then(() => {
              if (convRef.current === id) void refreshMsgs(id);
            })
            .catch(() => undefined);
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
      const cachedRec = loadReceiptCache(group.id);
      setDeliveredStates(cachedRec.delivered);
      setReadStates(cachedRec.read);
      setReplyTo(null);
      setError(null);
      await refreshMsgs(group.id);
      void syncConversationMessages(myId, group.id)
        .then(() => {
          if (convRef.current === group.id) void refreshMsgs(group.id);
        })
        .catch(() => undefined);
      if (group.lastSeq > 0) void markRead(group.id, group.lastSeq);
    },
    [myId, refreshMsgs, markRead],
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

  // Atualiza confirmações de entrega e leitura ("Entregue"/"Visto") em tempo real
  // via broadcast + postgres_changes + cache local (privacidade recíproca).
  useEffect(() => {
    if (!convId) {
      setReadStates({});
      setDeliveredStates({});
      return;
    }
    const cachedRec = loadReceiptCache(convId);
    setDeliveredStates(cachedRec.delivered);
    setReadStates(showReadReceipts ? cachedRec.read : {});
    let alive = true;
    const mergeStates = (nextDelivered: Record<string, number>, nextRead: Record<string, number>) => {
      if (!alive) return;
      setDeliveredStates((prev) => {
        const merged = { ...prev };
        for (const [uid, s] of Object.entries(nextDelivered)) {
          if (uid !== myId) merged[uid] = Math.max(merged[uid] ?? 0, s);
        }
        setReadStates((prevR) => {
          const mergedR = showReadReceipts ? { ...prevR } : {};
          if (showReadReceipts) {
            for (const [uid, s] of Object.entries(nextRead)) {
              if (uid !== myId) mergedR[uid] = Math.max(mergedR[uid] ?? 0, s);
            }
          }
          saveReceiptCache(convId, merged, mergedR);
          return mergedR;
        });
        return merged;
      });
    };
    const load = () => {
      void getConversationReceiptStates(convId, myId).then((st) => {
        mergeStates(st.delivered, st.read);
      });
    };
    load();
    const timer = window.setInterval(load, 8_000);
    // Broadcast instantâneo (<100ms): funciona mesmo sem publication na tabela.
    const unsubBroadcast = subscribeConversationReceipts(convId, (p) => {
      if (!alive || p.userId === myId) return;
      if (p.kind === "delivered") {
        mergeStates({ [p.userId]: p.seq }, {});
      } else if (p.kind === "read") {
        mergeStates({ [p.userId]: p.seq }, showReadReceipts ? { [p.userId]: p.seq } : {});
        if (showReadReceipts) load();
      }
    });
    // Fallback DB realtime se conversation_members estiver na publication.
    const ch = supabase
      .channel(`read-states-${convId}`)
      .on(
        "postgres_changes",
        { event: "UPDATE", schema: "public", table: "conversation_members", filter: `conversation_id=eq.${convId}` },
        load,
      )
      .subscribe();
    return () => {
      alive = false;
      window.clearInterval(timer);
      unsubBroadcast();
      void supabase.removeChannel(ch);
    };
  }, [convId, myId, showReadReceipts]);

  // Conversa aberta e visível: marcar entregue/lido até à maior seq REAL vista.
  // Reset ao mudar de conversa para evitar que uma conversa bloqueie outra!
  const markedSeqRef = useRef<{ convId: string | null; seq: number }>({ convId: null, seq: 0 });
  useEffect(() => {
    if (!convId) {
      markedSeqRef.current = { convId: null, seq: 0 };
      return;
    }
    if (markedSeqRef.current.convId !== convId) {
      markedSeqRef.current = { convId, seq: 0 };
    }
    const maxSeq = msgs.reduce((m, x) => Math.max(m, x.seq || 0), 0);
    if (maxSeq <= 0) return;
    const markVisible = () => {
      if (document.visibilityState !== "visible") return;
      if (maxSeq > markedSeqRef.current.seq) {
        markedSeqRef.current = { convId, seq: maxSeq };
        void markConversationDelivered(myId, convId, maxSeq);
        void markRead(convId, maxSeq);
      }
    };
    markVisible();
    document.addEventListener("visibilitychange", markVisible);
    return () => document.removeEventListener("visibilitychange", markVisible);
  }, [convId, myId, msgs, markRead]);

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
              if (!m.mine) {
                void markConversationDelivered(myId, msg.conversationId, m.seq);
                if (document.visibilityState === "visible") {
                  void markRead(msg.conversationId, m.seq);
                }
              }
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
    const raw = draft.trim();
    if (!raw || (!active && !activeGroup) || !convId) return;
    const text = replyTo
      ? `${REPLY_PREFIX}${JSON.stringify(replyTo)}\n${raw}`
      : raw;
    setSending(true);
    setDraft("");
    setReplyTo(null);
    try {
      const { result, id } = await sendWithRetry(text);
      if (result?.noKeyFor?.length) {
        toast.info(
          active
            ? t("community.noKeysInfo", { name: getDisplayName(active.id, active.name).split(" ")[0] })
            : t("communityExtra.someMembersNoKeys"),
        );
      }
      if (result?.seq) {
        const sent: LocalMsg = {
          seq: result.seq,
          senderId: myId,
          text,
          ts: Date.now(),
          mine: true,
          deleted: false,
        };
        setMsgs((prev) =>
          prev.some((x) => x.seq === sent.seq)
            ? prev
            : [...prev, sent].sort((a, b) => a.ts - b.ts),
        );
      }
      await refreshMsgs(id);
      void refreshAll(true);
    } catch (err) {
      console.warn("[Comunidade] mensagem não enviada:", err);
      setDraft(raw);
      toast.error(err instanceof Error && err.message ? err.message : t("community.msgSendFailed"));
    } finally {
      setSending(false);
    }
  };

  const shareLocation = async () => {
    if ((!active && !activeGroup) || !convId || sending) return;
    if (!("geolocation" in navigator)) {
      toast.error(t("community.noGps"));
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
      toast.error(t("community.noLocationPerm"));
      return;
    }
    try {
      const text = `${LOC_PREFIX}${pos.coords.latitude.toFixed(6)},${pos.coords.longitude.toFixed(6)}`;
      const { result, id } = await sendWithRetry(text);
      if (result?.noKeyFor?.length) {
        toast.info(
          active
            ? t("community.noKeysInfo", { name: getDisplayName(active.id, active.name).split(" ")[0] })
            : t("communityExtra.someMembersNoKeys"),
        );
      } else {
        toast.success(t("community.locationShared"));
      }
      if (result?.seq) {
        const sent: LocalMsg = {
          seq: result.seq,
          senderId: myId,
          text,
          ts: Date.now(),
          mine: true,
          deleted: false,
        };
        setMsgs((prev) =>
          prev.some((x) => x.seq === sent.seq)
            ? prev
            : [...prev, sent].sort((a, b) => a.ts - b.ts),
        );
      }
      await refreshMsgs(id);
      void refreshAll(true);
    } catch (err) {
      console.warn("[Comunidade] partilhar localização falhou:", err);
      toast.error(err instanceof Error && err.message ? err.message : t("community.locationSendFailed"));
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
      toast.success(everyone ? t("community.deletedForAll") : t("community.deletedForMe"));
    } catch {
      toast.error(t("community.deleteFailed"));
    }
  };

  const handleGroupInvite = async (conv: ConversationSummary, accept: boolean) => {
    setBusyInviteId(conv.id);
    try {
      await respondGroupInvite(myId, conv.id, accept);
      await refreshAll(true);
      toast.success(
        accept
          ? t("communityExtra.joinedGroup", { name: conv.title || t("communityExtra.groupFallback") })
          : t("community.requestDeclined"),
      );
    } catch (e) {
      toast.error(e instanceof Error ? e.message : t("communityExtra.inviteRespondErr"));
    } finally {
      setBusyInviteId(null);
    }
  };

  const clearPressTimer = useCallback(() => {
    if (pressTimerRef.current) {
      window.clearTimeout(pressTimerRef.current);
      pressTimerRef.current = null;
    }
    pressStartRef.current = null;
  }, []);

  useEffect(() => {
    const cancelAllPress = () => {
      clearPressTimer();
      longPressFiredRef.current = false;
      // Se optionsFor abriu por corrida milissegundos antes do 2.º/4.º dedo, fecha já.
      if (Date.now() - optionsOpenedAtRef.current < 450) {
        setOptionsFor(null);
      }
    };
    const trackTouches = (e: TouchEvent) => {
      activeTouchCountRef.current = e.touches.length;
      if (e.touches.length >= 2) {
        cancelAllPress();
      }
    };
    window.addEventListener("sar:multitouch-cancel", cancelAllPress);
    window.addEventListener("touchstart", trackTouches, { capture: true, passive: true });
    window.addEventListener("touchend", trackTouches, { capture: true, passive: true });
    window.addEventListener("touchcancel", trackTouches, { capture: true, passive: true });
    return () => {
      window.removeEventListener("sar:multitouch-cancel", cancelAllPress);
      window.removeEventListener("touchstart", trackTouches, { capture: true });
      window.removeEventListener("touchend", trackTouches, { capture: true });
      window.removeEventListener("touchcancel", trackTouches, { capture: true });
    };
  }, [clearPressTimer]);

  const startLongPress = (
    e: React.TouchEvent,
    payload: NonNullable<typeof optionsFor>,
  ) => {
    const win = window as unknown as { __sarMultiTouchAt?: number };
    activeTouchCountRef.current = e.touches.length;
    if (e.touches.length !== 1 || Date.now() - (win.__sarMultiTouchAt ?? 0) < 600) {
      clearPressTimer();
      longPressFiredRef.current = false;
      return;
    }
    clearPressTimer();
    longPressFiredRef.current = false;
    const touch = e.touches[0];
    pressStartRef.current = { x: touch.clientX, y: touch.clientY };
    pressTimerRef.current = window.setTimeout(() => {
      pressTimerRef.current = null;
      if (activeTouchCountRef.current !== 1 || Date.now() - (win.__sarMultiTouchAt ?? 0) < 800) {
        longPressFiredRef.current = false;
        return;
      }
      longPressFiredRef.current = true;
      optionsOpenedAtRef.current = Date.now();
      setOptionsFor(payload);
      try {
        navigator.vibrate?.(18);
      } catch {
        /* sem vibração */
      }
    }, 450);
  };

  const moveLongPress = (e: React.TouchEvent) => {
    activeTouchCountRef.current = e.touches.length;
    if (e.touches.length !== 1) {
      clearPressTimer();
      longPressFiredRef.current = false;
      return;
    }
    if (!pressStartRef.current) return;
    const touch = e.touches[0];
    if (
      Math.hypot(touch.clientX - pressStartRef.current.x, touch.clientY - pressStartRef.current.y) > 10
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
        displayName: c.title || t("communityExtra.groupFallback"),
        preview: c.lastMessagePreview?.startsWith("SARLOC:")
          ? t("community.sharedLocationEmoji")
          : c.lastMessagePreview?.startsWith("__SAR_CALL_LOG__")
            ? t("inboxBanner.callLog")
            : stripReplyPrefix(c.lastMessagePreview || "") ||
              (c.groupStatus === "pending"
                ? t("communityExtra.waitingAcceptance")
                : t("communityExtra.membersCount", { n: c.memberIds.length })),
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
          ({ id: pid, name: c.title || t("community.sarUser"), avatarUrl: null, username: null } as Person);
        return {
          kind: "direct" as const,
          key: `d:${c.id}`,
          convId: c.id,
          person,
          displayName: getDisplayName(person.id, person.name),
          preview: c.lastMessagePreview?.startsWith("SARLOC:")
            ? t("community.sharedLocationEmoji")
            : c.lastMessagePreview?.startsWith("__SAR_CALL_LOG__")
              ? t("inboxBanner.callLog")
              : stripReplyPrefix(c.lastMessagePreview || "") || t("community.tapToChat"),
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
          preview: t("community.tapToChat"),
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
          aria-label={t("community.chatWith", { name: r.displayName })}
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
            const win = window as unknown as { __sarMultiTouchAt?: number };
            if (activeTouchCountRef.current > 1 || Date.now() - (win.__sarMultiTouchAt ?? 0) < 900) {
              return;
            }
            optionsOpenedAtRef.current = Date.now();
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
              aria-label={t("community.viewProfileOf", { name: r.displayName })}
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
                  {t("communityExtra.waiting")}
                </span>
              )}
            </span>
            <span className="block truncate text-sm text-black/50">{r.preview}</span>
          </span>
          <div className="flex shrink-0 items-center gap-1.5">
            {r.unread > 0 ? (
              <span className="flex size-6 items-center justify-center rounded-full bg-black text-xs font-bold text-[#aeff00]">
                {r.unread}
              </span>
            ) : (
              <MessageCircle className="size-4 text-black/30" strokeWidth={1.6} />
            )}
            <button
              type="button"
              aria-label={t("communityExtra.optionsOf", { name: r.displayName })}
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
        <div className="flex items-center gap-2">
          <label className="flex min-w-0 flex-1 items-center gap-2.5 rounded-full bg-white px-4 py-3 shadow-[0_10px_30px_rgba(0,0,0,0.14)]">
            <Search className="size-5 shrink-0 text-black/40" strokeWidth={1.6} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={t("community.searchChatsPlaceholder")}
              aria-label={t("community.searchChatsAria")}
              className="min-w-0 flex-1 bg-transparent text-black outline-none placeholder:text-black/40"
            />
            {query && (
              <button
                aria-label={t("communityExtra.clearSearch")}
                onClick={() => setQuery("")}
                className="pressable flex size-7 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-black"
              >
                <X className="size-4" strokeWidth={1.7} />
              </button>
            )}
          </label>
          <button
            type="button"
            aria-label={t("communityExtra.createGroup")}
            title={t("communityExtra.createGroup")}
            onClick={() => setShowCreateGroup(true)}
            className="pressable flex size-12 shrink-0 items-center justify-center rounded-full bg-black text-[#aeff00] shadow-[0_10px_24px_rgba(0,0,0,0.18)]"
          >
            <Users className="size-5" strokeWidth={1.85} />
          </button>
        </div>

        <div className="flex-1 space-y-4">
          {pendingGroupInvites.length > 0 && (
            <div className="space-y-2">
              <p className="px-1 text-xs font-bold uppercase tracking-wider text-black/50">
                {t("communityExtra.groupInvites", { n: pendingGroupInvites.length })}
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
                      <p className="truncate font-semibold text-black">{g.title || t("communityExtra.groupFallback")}</p>
                      <p className="text-xs text-black/50">
                        {t("communityExtra.pendingInvitePeople", { n: g.memberIds.length })}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        disabled={busyInviteId === g.id}
                        onClick={() => void handleGroupInvite(g, false)}
                        className="pressable rounded-full bg-black/[0.07] px-3 py-1.5 text-xs font-bold text-black/70 disabled:opacity-50"
                      >
                        {t("community.decline")}
                      </button>
                      <button
                        type="button"
                        disabled={busyInviteId === g.id}
                        onClick={() => void handleGroupInvite(g, true)}
                        className="pressable rounded-full bg-black px-3 py-1.5 text-xs font-bold text-[#aeff00] disabled:opacity-50"
                      >
                        {t("community.accept")}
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
              {t("community.encryptedHint")}
            </p>
          </div>

          {activeRows.length === 0 && archivedRows.length === 0 ? (
            <EmptyCard
              title={t("community.noChatsTitle")}
              text={t("communityExtra.noChatsDescGroup")}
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
                      {t("community.archivedRuns", { count: archivedRows.length })}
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
              nickname={nicknames[profileOf.id] || ""}
              isFriend={allFriends.some((f) => f.id === profileOf.id)}
              isBlocked={blockedIds.has(profileOf.id)}
              onClose={() => setProfileOf(null)}
              onMessage={(person) => void open(person)}
              onCall={onCall}
              onSaveNickname={(nick) => setNickname(profileOf.id, nick)}
              onToggleBlock={(person, isBlocked) => {
                setProfileOf(null);
                void (isBlocked ? unblockUser(myId, person.id) : blockUser(myId, person.id))
                  .then(() =>
                    toast.success(
                      isBlocked
                        ? t("community.unblockedToast", { name: person.name })
                        : t("community.blockedToast", { name: person.name }),
                    ),
                  )
                  .catch(() => toast.error(t("community.tryAgainLater")));
              }}
              onRemoveFriend={(person) => {
                setProfileOf(null);
                void removeFriend(myId, person.id)
                  .then(() => toast.success(t("community.friendRemoved", { name: person.name })))
                  .catch(() => toast.error(t("community.tryAgainLater")));
              }}
              onReport={(person, reason) => {
                setProfileOf(null);
                void reportUser(myId, person.id, reason)
                  .then(() => toast.success(t("community.reportSent")))
                  .catch(() => toast.error(t("community.tryAgainLater")));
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
                if (!targetConvId) throw new Error(t("community.tryAgainLater"));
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
    ? activeGroup.title || t("communityExtra.groupFallback")
    : getDisplayName(active!.id, active!.name);
  const activeFirstName = headerName.split(" ")[0];

  return createPortal(
    <div
      data-no-elastic="1"
      style={{ bottom: "calc(64px + var(--android-nav-bottom, 12px) + var(--safe-bottom, 0px))" }}
      className="fixed inset-x-0 top-0 z-30 flex w-full flex-col overflow-hidden bg-background text-foreground"
    >
      <header
        style={{ paddingTop: "max(0.75rem, env(safe-area-inset-top, 24px))" }}
        className="relative isolate z-20 flex shrink-0 items-center gap-3 px-4 pb-3"
      >
        <div
          aria-hidden="true"
          data-glass-skip=""
          className="top-blur-veil pointer-events-none absolute -inset-x-4 top-0 -bottom-14 z-0 transform-gpu"
        />
        <button
          aria-label={t("community.backToChats")}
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
            aria-label={t("communityExtra.groupSettingsOf", { name: headerName })}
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
                    activeGroup.groupStatus === "pending" ? "bg-amber-400" : "bg-[#aeff00]"
                  }`}
                />
                {activeGroup.groupStatus === "pending"
                  ? t("communityExtra.waitingAcceptance")
                  : t("communityExtra.membersManage", { n: activeGroup.memberIds.length })}
              </span>
            </span>
          </button>
        ) : (
          <button
            aria-label={t("community.viewProfileOf", { name: headerName })}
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
                    ? t("communityExtra.lastSeenAt", {
                        time: new Date(peerPresence.lastSeenAt).toLocaleTimeString(locale, {
                          hour: "2-digit",
                          minute: "2-digit",
                        }),
                      })
                    : null;
                const statusText = !canShow
                  ? active!.username
                    ? `@${active!.username}`
                    : t("communityExtra.encryptedChat")
                  : isOnlineNow
                    ? t("communityExtra.online")
                    : lastSeenLabel || t("communityExtra.offline");
                return (
                  <span className="mt-0.5 flex items-center gap-1.5 truncate text-xs text-black/55">
                    {canShow && (
                      <span
                        className={`size-2 shrink-0 rounded-full ${
                          isOnlineNow ? "bg-[#aeff00]" : "bg-black/25"
                        }`}
                      />
                    )}
                    <span className={isOnlineNow ? "font-semibold text-[#aeff00]" : ""}>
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
            aria-label={t("communityExtra.groupSettings")}
            onClick={() => setShowGroupSettings(true)}
            className="pressable relative z-20 flex size-10 shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-full bg-black/[0.06] text-black"
          >
            <MoreHorizontal className="size-5" strokeWidth={1.7} />
          </button>
        ) : (
          <button
            type="button"
            aria-label={t("community.callTo", { name: headerName })}
            title={t("community.callTo", { name: headerName })}
            onClick={() => onCall(active!, false)}
            className="pressable relative z-20 flex size-10 shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-full bg-black text-[#aeff00]"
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
        <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
          {activeGroup?.groupStatus === "pending" && (
            <div className="relative z-10 mx-3.5 mb-1 rounded-2xl bg-amber-50 px-3.5 py-2 text-xs font-medium text-amber-900">
              {t("communityExtra.pendingGroupBanner")}
            </div>
          )}
          <div
            className={`min-h-0 flex-1 space-y-2 overflow-y-auto px-3.5 pt-1 transition-[padding] duration-200 ${
              replyTo ? "pb-40" : "pb-24"
            }`}
          >
            {msgs.length === 0 && (
              <p className="py-10 text-center text-sm text-black/50">
                {isGroupChat
                  ? t("communityExtra.noMessagesGroup")
                  : t("community.noMessagesYet", { name: activeFirstName })}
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
                    ? t("community.callAnswered", {
                        kind: log.video ? t("community.video") : t("community.voice"),
                      })
                    : log.outcome === "recusada"
                      ? t("community.callDeclined")
                      : t("community.callMissed");
                return (
                  <div key={m.seq} className="flex justify-center">
                    <div className="flex items-center gap-3 rounded-[22px] bg-black/[0.05] px-4 py-3">
                      <span
                        className={`flex size-10 shrink-0 items-center justify-center rounded-full ${
                          log.outcome === "atendida"
                            ? "bg-[#ecffbf] text-[#2f4a00]"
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
                          {mine
                            ? t("community.youCalled")
                            : t("community.theyCalled", { name: log.callerName })}
                          {log.durationSec > 0 ? ` · ${fmtDuration(log.durationSec)}` : ""}
                          {" · "}
                          {new Date(m.ts).toLocaleString(locale, {
                            day: "2-digit",
                            month: "2-digit",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                      </span>
                      <button
                        type="button"
                        aria-label={t("community.callAgain")}
                        onClick={() => onCall(active, false)}
                        className="pressable flex size-9 shrink-0 cursor-pointer touch-manipulation items-center justify-center rounded-full bg-black text-[#aeff00]"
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
                  ? getDisplayName(m.senderId, senderPerson?.name || t("communityExtra.memberFallback"))
                  : null;
              const parsed = parseReply(m.text);
              const hasQuote = Boolean(parsed.quote && !m.deleted);
              const peerMaxRead = showReadReceipts
                ? Math.max(0, ...Object.values(readStates))
                : 0;
              const peerMaxDelivered = Math.max(
                peerMaxRead,
                ...Object.values(deliveredStates),
              );
              const seen = showReadReceipts && m.seq > 0 && peerMaxRead >= m.seq;
              const delivered = !seen && m.seq > 0 && peerMaxDelivered >= m.seq;
              return (
                <SwipeableMessageRow
                  key={m.seq}
                  mine={m.mine}
                  disabled={m.deleted}
                  onTap={() => setMenuFor(m)}
                  onLongPressMenu={() => setMenuFor(m)}
                  onReply={() => {
                    const author = m.mine
                      ? t("community.you")
                      : getDisplayName(m.senderId, senderPerson?.name || headerName);
                    setReplyTo({
                      seq: m.seq,
                      name: author,
                      text: stripReplyPrefix(m.text).slice(0, 140),
                    });
                    window.setTimeout(() => inputRef.current?.focus(), 60);
                  }}
                >
                  <div
                    className={`rounded-[22px] text-left text-[15px] leading-snug ${
                      hasQuote ? "p-[6px]" : "px-4 py-2.5"
                    } ${
                      m.mine
                        ? "rounded-br-[6px] bg-black text-white"
                        : "rounded-bl-[6px] bg-black/[0.06] text-black"
                    } ${m.deleted ? "italic opacity-60" : ""}`}
                  >
                    {senderLabel && (
                      <span
                        className={`block text-[11px] font-bold text-[#2f4a00] ${
                          hasQuote ? "px-2.5 pb-1 pt-1" : "mb-0.5"
                        }`}
                      >
                        {senderLabel}
                      </span>
                    )}
                    {hasQuote && parsed.quote && (
                      <div
                        className={`mb-1.5 flex items-stretch gap-2.5 rounded-[16px] px-2.5 py-2 text-[12px] leading-snug ${
                          m.mine
                            ? "bg-white/[0.12] text-white/85"
                            : "bg-black/[0.06] text-black/75"
                        }`}
                      >
                        <span
                          aria-hidden="true"
                          className={`w-[3px] shrink-0 rounded-full ${
                            m.mine ? "bg-[#aeff00]" : "bg-[#2f4a00]"
                          }`}
                        />
                        <span className="min-w-0 flex-1">
                          <span
                            className={`block truncate font-bold ${
                              m.mine ? "text-[#aeff00]" : "text-[#2f4a00]"
                            }`}
                          >
                            {parsed.quote.name}
                          </span>
                          <span className="block truncate">{parsed.quote.text}</span>
                        </span>
                      </div>
                    )}
                    <div className={hasQuote ? "px-2.5 pb-1.5 pt-0.5" : undefined}>
                      {m.deleted ? (
                        t("community.messageDeleted")
                      ) : parseLocation(parsed.body) ? (
                        <span className="block">
                          <span className="flex items-center gap-1.5 font-bold">
                            <MapPin className="size-4 shrink-0" strokeWidth={1.8} /> {t("community.sharedLocation")}
                          </span>
                          <span
                            role="button"
                            tabIndex={0}
                            onClick={(e) => {
                              e.stopPropagation();
                              onOpenLocation?.(parseLocation(parsed.body)!, headerName);
                            }}
                            className={`mt-1 inline-block font-semibold underline ${
                              m.mine ? "text-[#aeff00]" : "text-[#2f4a00]"
                            }`}
                          >
                            {t("community.openInMapRoute")}
                          </span>
                        </span>
                      ) : (
                        parsed.body
                      )}
                      <span
                        className={`mt-1 flex items-center justify-end gap-1 text-[11px] ${
                          m.mine ? "text-white/55" : "text-black/40"
                        }`}
                      >
                        <span>
                          {new Date(m.ts).toLocaleTimeString(locale, {
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </span>
                        {m.mine && !m.deleted && (
                          seen ? (
                            <CheckCheck
                              className="size-3.5 text-[#aeff00]"
                              strokeWidth={2.3}
                              aria-label={t("communityExtra.seen")}
                            />
                          ) : delivered ? (
                            <CheckCheck
                              className="size-3.5 text-white/65"
                              strokeWidth={2}
                              aria-label={t("communityExtra.delivered")}
                            />
                          ) : (
                            <Check
                              className="size-3.5 text-white/50"
                              strokeWidth={2}
                              aria-label={t("communityExtra.sent")}
                            />
                          )
                        )}
                      </span>
                    </div>
                  </div>
                </SwipeableMessageRow>
              );
            })}
            <div ref={bottomRef} />
          </div>
          <div
            aria-hidden="true"
            data-glass-skip=""
            className="bottom-blur-veil pointer-events-none absolute inset-x-0 bottom-0 z-[5] h-[112px] transform-gpu"
          />
          <div
            style={{ paddingBottom: "0.35rem" }}
            className="absolute inset-x-0 bottom-0 z-10 flex w-full items-end gap-2 px-4 pt-2"
          >
            <button
              aria-label={t("community.shareMyLocation")}
              title={t("community.shareMyLocation")}
              onClick={() => void shareLocation()}
              disabled={sending}
              className="pressable flex size-12 shrink-0 items-center justify-center rounded-full bg-white/85 text-black ring-1 ring-black/[0.06] disabled:opacity-40"
            >
              <MapPin className="size-5" strokeWidth={1.7} />
            </button>
            <div
              className={`min-w-0 flex-1 bg-white/95 ring-1 ring-black/[0.08] transition-[border-radius,padding] duration-200 ${
                replyTo
                  ? "rounded-[24px] p-[6px] shadow-[0_10px_30px_rgba(0,0,0,0.08)]"
                  : "rounded-full px-4 py-3"
              }`}
            >
              <AnimatePresence initial={false}>
                {replyTo && (
                  <motion.div
                    initial={{ opacity: 0, height: 0, marginBottom: 0 }}
                    animate={{ opacity: 1, height: "auto", marginBottom: 6 }}
                    exit={{ opacity: 0, height: 0, marginBottom: 0 }}
                    transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
                    className="overflow-hidden"
                  >
                    <div className="flex items-stretch gap-2.5 rounded-[17px] bg-black/[0.05] px-3 py-2">
                      <span
                        aria-hidden="true"
                        className="w-[3px] shrink-0 rounded-full bg-[#2f4a00]"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-[12px] font-bold text-[#2f4a00]">
                          {replyTo.name}
                        </span>
                        <span className="block truncate text-[12px] text-black/65">
                          {replyTo.text}
                        </span>
                      </span>
                      <button
                        type="button"
                        aria-label={t("community.cancel")}
                        onClick={() => setReplyTo(null)}
                        className="pressable flex size-6 shrink-0 self-center items-center justify-center rounded-full bg-black/[0.08] text-black/75"
                      >
                        <X className="size-3.5" strokeWidth={2.2} />
                      </button>
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>
              <label className={`flex w-full items-center ${replyTo ? "px-3 py-1.5" : ""}`}>
                <input
                  ref={inputRef}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void send()}
                  placeholder={t("community.msgPlaceholder")}
                  className="min-w-0 flex-1 bg-transparent text-black outline-none placeholder:text-black/40"
                />
              </label>
            </div>
            <button
              aria-label={t("community.send")}
              onClick={() => void send()}
              disabled={!draft.trim()}
              className="pressable flex size-12 shrink-0 items-center justify-center rounded-full bg-black text-[#aeff00] disabled:opacity-40"
            >
              <Send className="size-5" strokeWidth={1.7} />
            </button>
          </div>
        </div>
      )}

      <AnimatePresence>
        {profileOf && (
          <ProfileSheet
            person={profileOf}
            nickname={nicknames[profileOf.id] || ""}
            isFriend={allFriends.some((f) => f.id === profileOf.id)}
            isBlocked={blockedIds.has(profileOf.id)}
            onClose={() => setProfileOf(null)}
            onMessage={() => setProfileOf(null)}
            onCall={onCall}
            onSaveNickname={(nick) => setNickname(profileOf.id, nick)}
            onToggleBlock={(person, isBlocked) => {
              setProfileOf(null);
              void (isBlocked ? unblockUser(myId, person.id) : blockUser(myId, person.id))
                .then(() =>
                  toast.success(
                    isBlocked
                      ? t("community.unblockedToast", { name: person.name })
                      : t("community.blockedToast", { name: person.name }),
                  ),
                )
                .catch(() => toast.error(t("community.tryAgainLater")));
            }}
            onRemoveFriend={(person) => {
              setProfileOf(null);
              void removeFriend(myId, person.id)
                .then(() => toast.success(t("community.friendRemoved", { name: person.name })))
                .catch(() => toast.error(t("community.tryAgainLater")));
            }}
            onReport={(person, reason) => {
              setProfileOf(null);
              void reportUser(myId, person.id, reason)
                .then(() => toast.success(t("community.reportSent")))
                .catch(() => toast.error(t("community.tryAgainLater")));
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
            <p className="font-bold text-black">{t("community.deleteMsgTitle")}</p>
            <p className="mt-1 truncate text-sm text-black/55">
              “{parseLocation(menuFor.text) ? t("community.sharedLocation") : menuFor.text}”
            </p>
            <div className="mt-4 space-y-2">
              <button
                onClick={() => void remove(menuFor, false)}
                className="pressable flex w-full items-center gap-2.5 rounded-2xl bg-black/[0.05] px-4 py-3 font-semibold text-black"
              >
                <Trash2 className="size-5" strokeWidth={1.6} /> {t("community.deleteForMe")}
              </button>
              {menuFor.mine && (
                <button
                  onClick={() => void remove(menuFor, true)}
                  className="pressable flex w-full items-center gap-2.5 rounded-2xl bg-red-50 px-4 py-3 font-semibold text-red-600"
                >
                  <Trash2 className="size-5" strokeWidth={1.6} /> {t("community.deleteForAll")}
                </button>
              )}
              <button
                onClick={() => setMenuFor(null)}
                className="pressable w-full rounded-2xl py-3 font-semibold text-black/60"
              >
                {t("community.cancel")}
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
        <span className="flex w-1/2 items-center justify-end bg-[#aeff00] pr-5 text-[#0e1600]">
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
  const { t, locale, formatDecimal } = useTranslation();
  const fmtDec = (n: number) => (Number.isInteger(n) ? String(n) : formatDecimal(n, 1));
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
              ({ id: r.userId, name: t("community.sarUser"), avatarUrl: null, username: null } as Person);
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
      toast.error(t("community.runNameRequired"));
      return;
    }
    const stake = Math.floor(Number(form.stake));
    if (form.stake && (!stake || stake <= 0 || (wallet != null && stake > wallet))) {
      toast.error(
        wallet != null && stake > wallet
          ? t("community.onlyScansLeft", { wallet })
          : t("community.invalidStake"),
      );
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
      if (stake > 0) {
        await placeBet(
          run.id,
          stake,
          t("communityExtra.firstToFinishBet", { dist: dist ?? form.distance }),
        );
      }
      toast.success(
        stake > 0
          ? t("community.runCreatedPot", { stake })
          : t("community.runCreated"),
      );
      setShowCreate(false);
      await load();
    } catch {
      toast.error(t("communityExtra.createFailed"));
    }
  };

  const join = async (run: RunView) => {
    const openBet = bets.find((b) => b.runId === run.id && b.status === "open" && b.creatorId !== myId);
    if (openBet) {
      if (wallet != null && (openBet.stake ?? 0) > wallet) {
        toast.error(t("communityExtra.needScansToJoin", { stake: openBet.stake ?? 0, wallet }));
        return;
      }
      try {
        await acceptBet(openBet.id);
      } catch {
        toast.error(t("communityExtra.betDebitFailed"));
        return;
      }
    }
    try {
      await joinRun(myId, run.id);
      setJoined((s) => new Set(s).add(run.id));
      toast.success(t("communityExtra.joinedToast", { title: run.title }));
      await load();
    } catch {
      toast.error(t("communityExtra.joinFailed"));
    }
  };

  const respondInvite = async (run: RunView, accept: boolean) => {
    try {
      if (accept) { await join(run); return; }
      else await respondRunInvite(myId, run.id, false);
      toast.success(
        accept
          ? t("communityExtra.inviteAcceptedToast", { title: run.title })
          : t("communityExtra.inviteDeclinedToast"),
      );
      await load();
    } catch {
      toast.error(t("communityExtra.inviteRespondErr"));
    }
  };

  const inviteFriend = async (run: RunView, friend: Person) => {
    try {
      await inviteToRun(myId, run.id, [friend.id]);
      setInvitedIds((cur) => ({
        ...cur,
        [run.id]: new Set([...(cur[run.id] ?? []), friend.id]),
      }));
      const headers = await apiAuthHeaders().catch(() => ({}));
      await fetch(getApiUrl("/api/community/notify"), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify({
          targetUserId: friend.id,
          kind: "run",
          title: t("community.runInviteTitle"),
          body: t("communityExtra.inviteRunPushBody", { title: run.title }),
          url: "/comunidade?seccao=corridas",
        }),
      }).catch(() => undefined);
      toast.success(t("communityExtra.inviteSentToast", { name: friend.name }));
    } catch {
      toast.error(t("community.inviteFailed"));
    }
  };

  const createBet = async (run: RunView) => {
    const f = betForm[run.id] ?? { stake: "", condition: "" };
    const stake = Math.floor(Number(f.stake));
    if (run.creatorId !== myId) {
      toast.error(t("communityExtra.onlyCreatorBets"));
      return;
    }
    if (!stake || stake <= 0) {
      toast.error(t("communityExtra.chooseBetScans"));
      return;
    }
    if (wallet != null && stake > wallet) {
      toast.error(t("communityExtra.onlyScansWallet", { wallet }));
      return;
    }
    try {
      await placeBet(
        run.id,
        stake,
        t("communityExtra.firstToFinishBet", { dist: run.distanceKm ?? "?" }),
      );
      toast.success(t("communityExtra.betCreatedToast", { stake }));
      setBetForm((b) => ({ ...b, [run.id]: { stake: "", condition: "" } }));
      await load();
    } catch {
      toast.error(t("communityExtra.betFailed"));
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
          toast.success(t("communityExtra.runUnarchived"));
        } else {
          await setRunListState(myId, run.id, "archived");
          setArchivedIds((s) => new Set(s).add(run.id));
          toast.success(t("communityExtra.runArchived"));
        }
      } else {
        if (!isFinishedRun(run)) {
          toast.info(t("communityExtra.cannotRemoveActive"));
          return;
        }
        await setRunListState(myId, run.id, "removed");
        setRemovedIds((s) => new Set(s).add(run.id));
        toast.success(t("communityExtra.runRemoved"));
      }
    } catch {
      toast.error(t("communityExtra.listUpdateFailed"));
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
                    <span className="flex size-11 shrink-0 items-center justify-center overflow-hidden rounded-2xl bg-black text-[#aeff00]">
                      {run.creatorAvatarUrl ? (
                        <img src={run.creatorAvatarUrl} alt={run.creatorName ?? t("communityExtra.creatorAlt")} className="h-full w-full object-cover" />
                      ) : (
                        <Footprints className="size-5" strokeWidth={1.6} />
                      )}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-2">
                        <span className="min-w-0 truncate font-bold text-black">{run.title}</span>
                        {isInvited && <span className="shrink-0 rounded-full bg-[#ecffbf] px-2 py-0.5 text-[11px] font-extrabold text-[#2f4a00]">{t("communityExtra.inviteTag")}</span>}
                        {run.status === "finished" && <span className="shrink-0 rounded-full bg-black px-2 py-0.5 text-[11px] font-extrabold text-[#aeff00]">{t("communityExtra.finishedTag")}</span>}
                        {run.status === "cancelled" && <span className="shrink-0 rounded-full bg-red-50 px-2 py-0.5 text-[11px] font-extrabold text-red-600">{t("communityExtra.cancelledTag")}</span>}
                      </span>
                      <span className="mt-0.5 block text-sm text-black/55">
                        {run.startsAt
                          ? new Date(run.startsAt).toLocaleString(locale, {
                              weekday: "short",
                              day: "numeric",
                              month: "short",
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : t("community.timeTbd")}
                        {run.destination ? ` · → ${run.destination}` : ""}{run.distanceKm ? ` · ${fmtDec(run.distanceKm)} km` : ""}
                        {run.pace ? ` · ${run.pace} /km` : ""}
                        {run.participants != null ? ` · ${t("communityExtra.joinedCount", { n: run.participants })}` : ""}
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
                      <div className="rounded-2xl bg-[#ecffbf] px-4 py-3">
                        <p className="text-sm font-bold text-[#2f4a00]">
                          {run.creatorName
                            ? t("communityExtra.invitedToRunBy", { name: run.creatorName })
                            : t("communityExtra.invitedToRun")}
                        </p>
                        <div className="mt-2 flex gap-2">
                          <button
                            onClick={() => void respondInvite(run, true)}
                            className="pressable flex-1 rounded-full bg-black py-2.5 font-bold text-white"
                          >
                            {t("communityExtra.acceptInvite")}
                          </button>
                          <button
                            onClick={() => void respondInvite(run, false)}
                            className="pressable flex-1 rounded-full bg-white/70 py-2.5 font-semibold text-black"
                          >
                            {t("community.decline")}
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
                          return ob
                            ? t("communityExtra.joinAndBet", { stake: ob.stake ?? 0 })
                            : t("communityExtra.joinRun");
                        })()}
                      </button>
                    ) : (
                      <p className="flex items-center justify-center gap-1.5 rounded-full bg-[#ecffbf] py-2.5 text-sm font-bold text-[#2f4a00]">
                        <Check className="size-4" strokeWidth={2} />{" "}
                        {myStatus[run.id] === "finished"
                          ? t("communityExtra.youFinishedRun")
                          : t("communityExtra.youAreIn")}
                      </p>
                    )}
                    {isIn && myStatus[run.id] !== "finished" && run.status !== "cancelled" && run.status !== "finished" && (
                      <button
                        onClick={() => { setFinishFor(run); setFinishForm({ distance: run.distanceKm ? fmtDec(run.distanceKm) : "", minutes: "" }); }}
                        className="pressable w-full rounded-full bg-black py-3 font-bold text-white"
                      >
                        {t("communityExtra.finishRun")}
                      </button>
                    )}
                    {run.creatorId === myId && run.status !== "cancelled" && run.status !== "finished" && (
                      <button
                        onClick={() => setConfirmCancelRun(run)}
                        className="pressable w-full rounded-full bg-red-50 py-3 font-bold text-red-600"
                      >
                        {t("communityExtra.cancelRun")}
                      </button>
                    )}

                    {run.creatorId === myId && friends.length > 0 && (
                      <div>
                        <h3 className="section-label mb-2">{t("communityExtra.inviteFriends")}</h3>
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
                                  <span className="shrink-0 text-xs font-bold text-[#2f4a00]">
                                    {t("communityExtra.invited")}
                                  </span>
                                ) : (
                                  <button
                                    onClick={() => void inviteFriend(run, f)}
                                    className="pressable shrink-0 rounded-full bg-black px-3.5 py-1.5 text-sm font-bold text-white"
                                  >
                                    {t("communityExtra.invite")}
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
                        <Trophy className="size-3.5" strokeWidth={1.7} />{" "}
                        {isFinishedRun(run)
                          ? t("communityExtra.rankingFinal")
                          : t("communityExtra.rankingParticipants")}
                      </h3>
                      {people.length === 0 ? (
                        <p className="text-sm text-black/50">{t("communityExtra.noParticipants")}</p>
                      ) : (
                        <ol className="space-y-1.5">
                          {people.map((p, i) => (
                            <li key={p.id} className="flex items-center gap-3 rounded-2xl bg-black/[0.04] px-3 py-2">
                              <span
                                className={`flex size-7 shrink-0 items-center justify-center rounded-full text-xs font-extrabold ${
                                  i === 0 ? "bg-black text-[#aeff00]" : "bg-black/[0.08] text-black"
                                }`}
                              >
                                {i + 1}
                              </span>
                              <Avatar person={p} size={32} />
                              <span className="min-w-0 flex-1 truncate font-semibold text-black">{p.name}</span>
                              <span className="shrink-0 text-xs font-semibold text-black/50">
                                {p.distanceKm != null ? `${fmtDec(p.distanceKm)} km` : ""}
                                {p.durationSec ? ` · ${Math.floor(p.durationSec / 60)}:${String(p.durationSec % 60).padStart(2, "0")}` : ""}
                                {fmtPaceSec(p.paceSecKm ?? null) ? ` · ${fmtPaceSec(p.paceSecKm ?? null)} /km` : ""}
                                {runBets.some((b) => b.status === "settled" && b.winnerId === p.id)
                                  ? ` · 🏆 ${runBets.filter((b) => b.status === "settled" && b.winnerId === p.id).reduce((s, b) => s + (b.stake ?? 0) * 2, 0)} scans`
                                  : ""}
                              </span>
                              {p.id === myId && <span className="text-xs font-bold text-[#2f4a00]">{t("communityExtra.you")}</span>}
                            </li>
                          ))}
                        </ol>
                      )}
                    </div>

                    <div>
                      <h3 className="section-label mb-2 flex items-center gap-1.5">
                        <Coins className="size-3.5" strokeWidth={1.7} /> {t("communityExtra.scanBets")}
                      </h3>
                      {runBets.length === 0 ? (
                        <p className="mb-2 text-sm text-black/50">
                          {run.creatorId === myId
                            ? t("communityExtra.betHintCreator")
                            : t("communityExtra.betHintNone")}
                        </p>
                      ) : (
                        <ul className="mb-2 space-y-1.5">
                          {runBets.map((b) => (
                            <li key={b.id} className="flex items-center gap-3 rounded-2xl bg-black/[0.04] px-3 py-2.5">
                              <span className="shrink-0 rounded-full bg-black px-2.5 py-1 text-xs font-bold text-white">
                                {b.status === "accepted"
                                  ? t("communityExtra.potScans", { n: (b.stake ?? 0) * 2 })
                                  : b.stake ?? "—"}{" "}
                                scans
                              </span>
                              <span className="min-w-0 flex-1 truncate text-sm font-medium text-black">
                                {b.condition || t("communityExtra.challenge")}
                              </span>
                              {b.creatorId === myId && b.status === "open" ? (
                                <button
                                  onClick={() =>
                                    void cancelBet(b.id)
                                      .then(() => {
                                        toast.success(t("communityExtra.betCancelled"));
                                        return load();
                                      })
                                      .catch(() => toast.error(t("communityExtra.cancelFailed")))
                                  }
                                  className="pressable shrink-0 rounded-full bg-black/[0.07] px-3.5 py-1.5 text-sm font-bold text-black"
                                >
                                  {t("community.cancel")}
                                </button>
                              ) : b.creatorId !== myId && b.status === "open" ? (
                                <button
                                  onClick={() =>
                                    void acceptBet(b.id)
                                      .then(() => joinRun(myId, run.id).catch(() => undefined))
                                      .then(() => {
                                        toast.success(t("communityExtra.betAccepted"));
                                        return load();
                                      })
                                      .catch(() => toast.error(t("communityExtra.acceptFailed")))
                                  }
                                  className="pressable shrink-0 rounded-full bg-black px-3.5 py-1.5 text-sm font-bold text-white"
                                >
                                  {t("community.accept")}
                                </button>
                              ) : (
                                <span className="shrink-0 text-xs font-semibold text-black/45">
                                  {b.status === "open"
                                    ? t("communityExtra.waitingStatus")
                                    : b.status === "settled"
                                      ? t("communityExtra.settledRewards")
                                      : b.status === "cancelled"
                                        ? t("communityExtra.refunded")
                                        : b.status}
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
                          {t("communityExtra.bet")}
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
          <Coins className="size-4 text-[#aeff00]" strokeWidth={1.7} />
          {t("communityExtra.scansFragments", {
            wallet: wallet == null ? "—" : wallet,
            frags: fmtDec(fragments),
          })}
        </span>
        <button
          onClick={() => setShowCreate((s) => !s)}
          className="pressable ml-auto flex items-center gap-1.5 rounded-full bg-black/[0.06] px-4 py-2.5 font-bold text-black"
        >
          <Plus className="size-4" strokeWidth={1.8} /> {t("community.newRun")}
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
                placeholder={t("communityExtra.runTitlePlaceholder")}
                className="w-full rounded-2xl bg-black/[0.04] px-4 py-3 text-black outline-none placeholder:text-black/40"
              />
              <input
                value={form.destination}
                onChange={(e) => setForm({ ...form, destination: e.target.value })}
                placeholder={t("communityExtra.runDestPlaceholder")}
                className="w-full rounded-2xl bg-black/[0.04] px-4 py-3 text-black outline-none placeholder:text-black/40"
              />
              <div className="rounded-2xl bg-black/[0.04] p-3">
                <div className="flex gap-1.5 overflow-x-auto pb-1">
                  {Array.from({ length: 14 }, (_, i) => {
                    const d = new Date(); d.setDate(d.getDate() + i);
                    const sel = d.toDateString() === when.toDateString();
                    return (
                      <button key={i} onClick={() => { const n = new Date(when); n.setFullYear(d.getFullYear(), d.getMonth(), d.getDate()); setWhen(n); }}
                        className={`pressable shrink-0 rounded-2xl px-3 py-2 text-center ${sel ? "bg-black text-white" : "bg-white text-black"}`}>
                        <span className="block text-[10px] font-bold uppercase opacity-60">{i === 0 ? t("community.today") : d.toLocaleDateString(locale, { weekday: "short" })}</span>
                        <span className="block text-base font-extrabold leading-none">{d.getDate()}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 flex items-center justify-center gap-2">
                  {([["hour", when.getHours()], ["minute", when.getMinutes()]] as const).map(([unit, val], idx) => (
                    <span key={unit} className="flex items-center gap-2">
                      {idx === 1 && <span className="font-extrabold text-black/40">:</span>}
                      <button aria-label={t("communityExtra.minus")} onClick={() => { const n = new Date(when); if (unit === "hour") n.setHours((val + 23) % 24); else n.setMinutes((val + 55) % 60); setWhen(n); }} className="pressable flex size-9 items-center justify-center rounded-full bg-white font-extrabold text-black">−</button>
                      <span className="w-10 text-center text-xl font-extrabold tabular-nums text-black">{String(val).padStart(2, "0")}</span>
                      <button aria-label={t("communityExtra.plus")} onClick={() => { const n = new Date(when); if (unit === "hour") n.setHours((val + 1) % 24); else n.setMinutes((val + 5) % 60); setWhen(n); }} className="pressable flex size-9 items-center justify-center rounded-full bg-white font-extrabold text-black">+</button>
                    </span>
                  ))}
                </div>
                <p className="mt-1 text-center text-xs font-semibold text-black/50">{when.toLocaleString(locale, { weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" })}</p>
              </div>
              <label className="flex items-center gap-2 rounded-2xl bg-black/[0.04] px-4 py-3">
                <Coins className="size-4 shrink-0 text-black/50" />
                <input inputMode="numeric" value={form.stake} onChange={(e) => setForm({ ...form, stake: e.target.value })} placeholder={t("communityExtra.stakeOptional")} className="min-w-0 flex-1 bg-transparent font-semibold text-black outline-none placeholder:font-normal placeholder:text-black/40" />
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
                <Footprints className="size-4" strokeWidth={1.7} /> {t("community.createRun")}
              </button>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      <section>
        <h2 className="section-label mb-2 px-1">{t("community.upcomingRuns")}</h2>
        {loading ? (
          <div className="glass-card px-5 py-8 text-center text-sm text-black/50">{t("community.loadingRuns")}</div>
        ) : runs.length === 0 ? (
          <EmptyCard
            title={t("community.noRunsTitle")}
            text={t("community.noRunsDesc")}
          />
        ) : (
          <div className="space-y-3">
            {proximas.map(renderRun)}
            {proximas.length === 0 && <p className="px-1 text-sm text-black/50">{t("community.noUpcomingHint")}</p>}
          </div>
        )}
      </section>

      {terminadas.length > 0 && (
        <section>
          <h2 className="section-label mb-2 px-1">{t("community.finishedRuns")}</h2>
          <div className="space-y-3">{terminadas.map(renderRun)}</div>
          <p className="mt-2 px-1 text-xs text-black/45">{t("community.swipeHint")}</p>
        </section>
      )}
      {arquivadas.length > 0 && (
        <section>
          <button onClick={() => setShowArchived((s) => !s)} className="pressable section-label mb-2 flex items-center gap-1.5 px-1">
            <Archive className="size-3.5" /> {t("community.archivedRuns", { count: arquivadas.length })} {showArchived ? "▾" : "▴"}
          </button>
          {showArchived && <div className="space-y-3">{arquivadas.map(renderRun)}</div>}
        </section>
      )}

      <AnimatePresence>
        {confirmCancelRun && (
          <Sheet onClose={() => setConfirmCancelRun(null)}>
            <p className="text-lg font-bold text-black">{t("communityExtra.cancelRunTitle", { title: confirmCancelRun.title })}</p>
            <p className="mt-1 text-sm leading-snug text-black/60">
              {t("communityExtra.cancelRunDesc")}
            </p>
            <div className="mt-4 flex gap-2">
              <button onClick={() => setConfirmCancelRun(null)} className="pressable flex-1 rounded-full bg-black/[0.06] py-3 font-semibold text-black">{t("communityExtra.keepRun")}</button>
              <button
                onClick={() => {
                  const run = confirmCancelRun;
                  setConfirmCancelRun(null);
                  void cancelRun(run.id)
                    .then(() => { toast.success(t("communityExtra.runCancelledToast")); return load(); })
                    .catch(() => toast.error(t("communityExtra.cancelFailed")));
                }}
                className="pressable flex-1 rounded-full bg-black py-3 font-bold text-white"
              >
                {t("communityExtra.cancelRun")}
              </button>
            </div>
          </Sheet>
        )}
        {finishFor && (
          <Sheet onClose={() => setFinishFor(null)}>
            <p className="text-lg font-bold text-black">{t("communityExtra.finishRunTitle", { title: finishFor.title })}</p>
            <p className="mt-1 text-sm leading-snug text-black/60">
              {t("communityExtra.finishRunDesc", {
                target: finishFor.distanceKm
                  ? `${fmtDec(finishFor.distanceKm)} km`
                  : t("communityExtra.theRun"),
              })}
            </p>
            <div className="mt-3 flex gap-2">
              <label className="flex flex-1 items-center gap-2 rounded-2xl bg-black/[0.04] px-4 py-3">
                <input inputMode="decimal" value={finishForm.distance} onChange={(e) => setFinishForm({ ...finishForm, distance: e.target.value })} placeholder={t("communityExtra.distancePlaceholder")} className="min-w-0 flex-1 bg-transparent font-semibold text-black outline-none placeholder:font-normal placeholder:text-black/40" />
                <span className="text-sm text-black/50">km</span>
              </label>
              <label className="flex flex-1 items-center gap-2 rounded-2xl bg-black/[0.04] px-4 py-3">
                <input inputMode="numeric" value={finishForm.minutes} onChange={(e) => setFinishForm({ ...finishForm, minutes: e.target.value })} placeholder={t("communityExtra.timePlaceholder")} className="min-w-0 flex-1 bg-transparent font-semibold text-black outline-none placeholder:font-normal placeholder:text-black/40" />
                <span className="text-sm text-black/50">min</span>
              </label>
            </div>
            <button
              onClick={() => {
                const dist = Number(finishForm.distance.replace(",", "."));
                const mins = Number(finishForm.minutes.replace(",", "."));
                if (!dist || dist <= 0 || !mins || mins <= 0) { toast.error(t("communityExtra.distTimeRequired")); return; }
                const run = finishFor;
                setFinishFor(null);
                void finishRun(myId, run.id, { distanceKm: dist, durationSec: Math.round(mins * 60) })
                  .then(() => { toast.success(t("communityExtra.runFinishedToast")); return load(); })
                  .catch(() => toast.error(t("communityExtra.finishFailed")));
              }}
              className="pressable mt-3 w-full rounded-full bg-black py-3.5 font-bold text-white"
            >
              {t("communityExtra.registerFinish")}
            </button>
          </Sheet>
        )}
      </AnimatePresence>

      <section className="glass-card p-4">
        <div className="flex items-start gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#ecffbf] text-[#2f4a00]">
            <Salad className="size-5" strokeWidth={1.6} />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-bold text-black">{t("communityExtra.recoverTitle")}</p>
            <p className="mt-1 text-sm leading-snug text-black/60">
              {nextRun?.distanceKm
                ? t("communityExtra.recoverWithDist", {
                    dist: fmtDec(nextRun.distanceKm),
                    kcal: Math.round(nextRun.distanceKm * 65),
                  })
                : t("communityExtra.recoverDefault")}{" "}
              {t("communityExtra.recoverScanHint")}
            </p>
            <button
              onClick={() => {
                void shareMeal(myId, {
                  runId: nextRun?.id ?? null,
                  foodName: t("communityExtra.recoveryMeal"),
                  calories: nextRun?.distanceKm ? Math.round(nextRun.distanceKm * 65) : null,
                })
                  .then(() => {
                    setMealShared(true);
                    toast.success(t("communityExtra.mealSharedToast"));
                  })
                  .catch(() => toast.error(t("communityExtra.shareFailed")));
              }}
              className={`pressable mt-3 rounded-full px-4 py-2.5 text-sm font-bold ${
                mealShared ? "bg-[#ecffbf] text-[#2f4a00]" : "bg-black text-white"
              }`}
            >
              {mealShared ? t("communityExtra.mealSharedBtn") : t("communityExtra.shareMealBtn")}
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
  const { t } = useTranslation();
  const [zoneLabel, setZoneLabel] = useState(() => t("communityExtra.defaultHome"));
  const [zoneRadius, setZoneRadius] = useState(300);

  const set = (patch: Partial<PrivacySettings>) => onChange({ ...privacy, ...patch });

  const addZone = async () => {
    if (!currentPos) {
      toast.error(t("community.safeZoneNeedLoc"));
      return;
    }
    try {
      const zone = await addSafeZone(myId, {
        label: zoneLabel.trim() || t("communityExtra.safeZoneFallback"),
        lat: currentPos.lat,
        lng: currentPos.lng,
        radiusM: zoneRadius,
      });
      set({ safeZones: [...privacy.safeZones, zone] });
      toast.success(t("community.safeZoneSaved", { label: zone.label }));
    } catch {
      toast.error(t("community.safeZoneError"));
    }
  };

  const visibilityOptions: { id: VisibilityMode; label: string; hint: string }[] = [
    { id: "invisible", label: t("communityExtra.visInvisible"), hint: t("communityExtra.visInvisibleHint") },
    { id: "friends", label: t("communityExtra.visFriends"), hint: t("communityExtra.visFriendsHint") },
    { id: "nearby", label: t("communityExtra.visNearby"), hint: t("communityExtra.visNearbyHint") },
    { id: "running", label: t("communityExtra.visRunning"), hint: t("communityExtra.visRunningHint") },
  ];

  return (
    <Sheet onClose={onClose} tall>
      <div className="flex items-center gap-3">
        <span className="flex size-11 items-center justify-center rounded-2xl bg-black text-[#aeff00]">
          <ShieldCheck className="size-5" strokeWidth={1.6} />
        </span>
        <div>
          <p className="py-0.5 text-lg font-bold leading-snug text-black">{t("community.privacyTitle")}</p>
          <p className="text-sm text-black/55">{t("community.privacySubtitle")}</p>
        </div>
      </div>

      <div className="mt-4 rounded-2xl bg-[#ecffbf] px-4 py-3 text-sm leading-snug text-[#2b4500]">
        {t("community.privacyBanner")}
      </div>

      <ToggleRow
        title={t("community.allowTracking")}
        hint={t("community.allowTrackingHint")}
        value={privacy.trackingConsent}
        onChange={(v) => {
          set({ trackingConsent: v });
          if (!v) toast.success(t("community.trackingOffToast"));
        }}
      />
      <ToggleRow
        title={t("community.publicProfile")}
        hint={
          privacy.publicProfile
            ? t("community.publicProfileOnHint")
            : t("community.publicProfileOffHint")
        }
        value={privacy.publicProfile}
        onChange={(v) => set({ publicProfile: v })}
      />

      <h3 className="section-label mb-2 mt-5">{t("community.whoSeesMe")}</h3>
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
            {privacy.visibility === o.id && <Check className="size-5 shrink-0 text-[#aeff00]" strokeWidth={2} />}
          </button>
        ))}
      </div>
      <h3 className="section-label mb-2 mt-5">{t("community.locationPrecision")}</h3>
      <div className="space-y-1.5">
        {([
          {
            id: "exact" as const,
            label: t("community.exactLoc"),
            hint: t("community.exactLocHint"),
          },
          {
            id: "approx" as const,
            label: t("community.approxLoc"),
            hint: t("community.approxLocHint"),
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
            {privacy.locationMode === o.id && <Check className="size-5 shrink-0 text-[#aeff00]" strokeWidth={2} />}
          </button>
        ))}
      </div>
      <p className="mt-2 px-1 text-xs leading-snug text-black/50">
        {t("communityExtra.strangersApproxNote")}
      </p>

      <h3 className="section-label mb-2 mt-5">{t("community.safeZonesTitle")}</h3>
      <p className="mb-2 px-1 text-xs leading-snug text-black/50">
        {t("community.safeZonesHint")}
      </p>
      {privacy.safeZones.length > 0 && (
        <ul className="mb-2 space-y-1.5">
          {privacy.safeZones.map((z) => (
            <li key={z.id} className="flex items-center gap-3 rounded-2xl bg-black/[0.04] px-4 py-2.5">
              <MapPin className="size-4 shrink-0 text-[#2f4a00]" strokeWidth={1.7} />
              <span className="min-w-0 flex-1 truncate font-semibold text-black">{z.label}</span>
              <span className="text-sm text-black/50">{t("communityExtra.radiusLabel", { r: z.radiusM })}</span>
              <button
                aria-label={t("communityExtra.removeZone", { label: z.label })}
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
          placeholder={t("community.safeZonePlaceholder")}
          className="min-w-0 flex-1 rounded-2xl bg-black/[0.04] px-3 py-2.5 text-black outline-none placeholder:text-black/40"
        />
        <select
          value={zoneRadius}
          onChange={(e) => setZoneRadius(Number(e.target.value))}
          className="shrink-0 rounded-2xl bg-black/[0.04] px-3 py-2.5 font-semibold text-black outline-none"
          aria-label={t("community.safeZoneRadiusAria")}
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
        <Plus className="size-4" strokeWidth={1.8} /> {t("community.addSafeZone")}
      </button>
      {!currentPos && (
        <p className="mt-2 px-1 text-xs text-black/50">
          {t("community.safeZoneNeedLoc")}
        </p>
      )}

      <button
        onClick={onClose}
        className="pressable mt-5 w-full rounded-full bg-black/[0.06] py-3 font-bold text-black"
      >
        {t("community.done")}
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
        className={`relative h-8 w-[52px] shrink-0 rounded-full transition-colors ${value ? "bg-[#aeff00]" : "bg-black/20"}`}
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
  const { t } = useTranslation();
  const dragControls = useDragControls();
  if (typeof document === "undefined") return null;
  return createPortal(
    <motion.div
      data-no-elastic="1"
      className="fixed inset-0 z-[38] flex items-end justify-center"
      initial={false}
    >
      <motion.button
        aria-label={t("community.close")}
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
        className={`relative flex w-full max-w-[560px] flex-col overflow-hidden rounded-t-[28px] bg-white shadow-[0_-18px_50px_rgba(0,0,0,0.3)] ${tall ? "" : ""}`}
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
