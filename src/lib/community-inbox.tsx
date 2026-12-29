import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  EyeOff,
  Image as ImageIcon,
  Images,
  MapPin,
  MessageCircle,
  PhoneCall,
  Send,
  Smile,
  Sparkles,
  X,
} from "lucide-react";
import { useNavigate } from "@tanstack/react-router";
import { supabase } from "@/integrations/supabase/client";
import {
  getMyPrivacyPrefs,
  listFriends,
  listMyConversations,
  listMyRunParticipations,
  listPeopleByIds,
  listUserNicknames,
  markConversationRead,
  pingMyPresence,
  replyToConversation,
  setConversationArchived,
  setUserNickname,
  subscribeInbox,
  updateMyPrivacyPrefs,
  type ConversationSummary,
  type PrivacyPrefs,
} from "./community";
import { toPerson, type Person } from "./community-person";
import { toast, triggerTopWave } from "./toast";
import { useTranslation } from "./strings";
import { stripMessageFormatting } from "@/components/message-formatting";

type BannerMsgKind =
  | "text"
  | "photo"
  | "album"
  | "viewOnce"
  | "sticker"
  | "gif"
  | "location"
  | "call";

type BannerMsg = {
  senderId: string;
  senderName: string;
  senderAvatar: string | null;
  text: string;
  kind?: BannerMsgKind;
  seq: number;
};

function summarizeInboxMessage(
  rawText: string,
  t: (key: string) => string,
): { text: string; kind: BannerMsgKind } {
  const cleanText = rawText.replace(/^__SAR_REPLY__\{[^\n]*\}\n/, "").trim();
  if (cleanText.startsWith("SARLOC:")) {
    return { text: t("inboxBanner.sharedLocation"), kind: "location" };
  }
  if (cleanText.startsWith("__SAR_CALL_LOG__")) {
    return { text: t("inboxBanner.callLog"), kind: "call" };
  }
  if (cleanText.startsWith("__SAR_EMOJI__")) {
    try {
      const st = JSON.parse(cleanText.slice(13)) as { name?: string; sp?: string; src?: string };
      const isGif = /\.gif($|\?)/i.test(String(st.sp || "")) || /^data:image\/gif/i.test(String(st.src || ""));
      const labelName = String(st.name || "").trim();
      if (isGif) {
        return {
          text: labelName && labelName !== "Figurinha" ? `GIF · ${labelName}` : "Figurinha GIF",
          kind: "gif",
        };
      }
      return {
        text: labelName && labelName !== "Figurinha" ? `Figurinha · ${labelName}` : "Figurinha",
        kind: "sticker",
      };
    } catch {
      return { text: "Figurinha", kind: "sticker" };
    }
  }
  if (cleanText.startsWith("__SAR_MEDIA__")) {
    try {
      const m = JSON.parse(cleanText.slice(13)) as {
        kind?: string;
        items?: { isGif?: boolean }[];
        viewOnce?: boolean;
        caption?: string;
      };
      const cleanCap = m.caption ? stripMessageFormatting(m.caption) : "";
      if (m.viewOnce) {
        return { text: "Foto · Visualização única", kind: "viewOnce" };
      }
      const items = Array.isArray(m.items) ? m.items : [];
      const count = items.length || 1;
      if (m.kind === "album" && count > 1) {
        return {
          text: cleanCap ? `Álbum (${count} fotos) · ${cleanCap}` : `Álbum (${count} fotos)`,
          kind: "album",
        };
      }
      if (items[0]?.isGif) {
        return { text: cleanCap ? `GIF · ${cleanCap}` : "GIF", kind: "gif" };
      }
      return { text: cleanCap ? `Foto · ${cleanCap}` : "Foto", kind: "photo" };
    } catch {
      return { text: "Foto", kind: "photo" };
    }
  }
  return { text: stripMessageFormatting(cleanText), kind: "text" };
}
type InAppBanner = {
  id: string;
  conversationId: string;
  senderId: string;
  senderName: string;
  senderAvatar: string | null;
  groupTitle: string | null;
  messages: BannerMsg[];
  seq: number;
  isGroup: boolean;
};

type CachePayload = {
  conversations: ConversationSummary[];
  friends: Person[];
  incomingCount: number;
  pendingRunInvites: number;
  nicknames: Record<string, string>;
  archivedIds: string[];
};

const cacheKey = (uid: string) => `sar_inbox_cache_v1:${uid}`;
const nickKey = (uid: string) => `sar_nicknames_v1:${uid}`;
const archiveKey = (uid: string) => `sar_archived_convs_v1:${uid}`;
const privacyKey = (uid: string) => `sar_privacy_prefs_v1:${uid}`;

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key: string, val: unknown): void {
  try {
    localStorage.setItem(key, JSON.stringify(val));
  } catch {
    /* quota/indisponível */
  }
}

type CommunityInboxContextValue = {
  loaded: boolean;
  conversations: ConversationSummary[];
  friends: Person[];
  incomingFriendsCount: number;
  pendingGroupInvitesCount: number;
  pendingRunInvitesCount: number;
  unreadMessagesCount: number;
  communityBadgeCount: number;
  nicknames: Record<string, string>;
  archivedIds: Set<string>;
  onlineIds: Set<string>;
  showOnlineStatus: boolean;
  showReadReceipts: boolean;
  setPrivacyPrefs: (patch: Partial<PrivacyPrefs>) => Promise<void>;
  getDisplayName: (userId: string, fallback: string) => string;
  setNickname: (targetUserId: string, nickname: string) => Promise<void>;
  toggleArchive: (conversationId: string, archived: boolean) => Promise<void>;
  markRead: (conversationId: string, seq?: number) => Promise<void>;
  setActiveConversationId: (conversationId: string | null) => void;
  refreshAll: (force?: boolean) => Promise<void>;
  banner: InAppBanner | null;
  dismissBanner: () => void;
  holdBanner: (hold: boolean) => void;
};

const CommunityInboxContext = createContext<CommunityInboxContextValue | null>(null);

export function CommunityInboxProvider({
  userId,
  children,
}: {
  userId: string | undefined;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  const [loaded, setLoaded] = useState(false);
  const [conversations, setConversations] = useState<ConversationSummary[]>([]);
  const [friends, setFriends] = useState<Person[]>([]);
  const [incomingFriendsCount, setIncomingFriendsCount] = useState(0);
  const [pendingRunInvitesCount, setPendingRunInvitesCount] = useState(0);
  const [nicknames, setNicknames] = useState<Record<string, string>>({});
  const [archivedList, setArchivedList] = useState<string[]>([]);
  const [onlineIds, setOnlineIds] = useState<Set<string>>(() => new Set());
  const [privacyPrefs, setPrivacyPrefsState] = useState<PrivacyPrefs>({
    showOnlineStatus: true,
    showReadReceipts: true,
  });
  const [banner, setBanner] = useState<InAppBanner | null>(null);

  const activeConvRef = useRef<string | null>(null);
  const lastFetchRef = useRef(0);
  const inFlightRef = useRef<Promise<void> | null>(null);
  const bannerTimerRef = useRef<number | null>(null);
  const bannerHeldRef = useRef(false);
  const bannerRef = useRef<InAppBanner | null>(null);
  const pendingBannerRef = useRef<InAppBanner | null>(null);
  const userIdRef = useRef<string | undefined>(userId);
  userIdRef.current = userId;
  const friendsRef = useRef<Person[]>(friends);
  friendsRef.current = friends;
  const nicknamesRef = useRef<Record<string, string>>(nicknames);
  nicknamesRef.current = nicknames;
  const conversationsRef = useRef<ConversationSummary[]>(conversations);
  conversationsRef.current = conversations;
  const showOnlineRef = useRef(privacyPrefs.showOnlineStatus);
  showOnlineRef.current = privacyPrefs.showOnlineStatus;

  // Hidratação instantânea do cache local ao abrir a app (zero-flash!).
  useEffect(() => {
    if (!userId) {
      setConversations([]);
      setFriends([]);
      setIncomingFriendsCount(0);
      setPendingRunInvitesCount(0);
      setNicknames({});
      setArchivedList([]);
      setOnlineIds(new Set());
      setPrivacyPrefsState({ showOnlineStatus: true, showReadReceipts: true });
      setLoaded(false);
      return;
    }
    const cached = readJson<CachePayload | null>(cacheKey(userId), null);
    if (cached) {
      setConversations(Array.isArray(cached.conversations) ? cached.conversations : []);
      setFriends(Array.isArray(cached.friends) ? cached.friends : []);
      setIncomingFriendsCount(cached.incomingCount || 0);
      setPendingRunInvitesCount(cached.pendingRunInvites || 0);
      setLoaded(true);
    }
    setNicknames(readJson<Record<string, string>>(nickKey(userId), {}));
    setArchivedList(readJson<string[]>(archiveKey(userId), []));
    setPrivacyPrefsState(
      readJson<PrivacyPrefs>(privacyKey(userId), {
        showOnlineStatus: true,
        showReadReceipts: true,
      }),
    );
  }, [userId]);

  const persistCache = useCallback(
    (
      uid: string,
      nextConvs: ConversationSummary[],
      nextFriends: Person[],
      nextIncoming: number,
      nextRunInvites: number,
    ) => {
      writeJson(cacheKey(uid), {
        conversations: nextConvs,
        friends: nextFriends,
        incomingCount: nextIncoming,
        pendingRunInvites: nextRunInvites,
        nicknames: nicknamesRef.current,
        archivedIds: readJson<string[]>(archiveKey(uid), []),
      } satisfies CachePayload);
    },
    [],
  );

  const refreshAll = useCallback(
    async (force = false) => {
      if (!userId) return;
      const now = Date.now();
      if (!force && lastFetchRef.current > 0 && now - lastFetchRef.current < 8_000) return;
      if (inFlightRef.current) return inFlightRef.current;

      const task = (async () => {
        try {
          const [convRows, friendData, runParts, remoteNicks, remotePrefs] = await Promise.all([
            listMyConversations(userId).catch(() => null),
            listFriends(userId).catch(() => null),
            listMyRunParticipations(userId).catch(() => null),
            listUserNicknames(userId).catch(() => null),
            getMyPrivacyPrefs(userId).catch(() => null),
          ]);
          if (userIdRef.current !== userId) return;

          const nextConvs = convRows ?? conversations;
          const nextFriends = friendData
            ? (friendData.friends ?? [])
                .map(toPerson)
                .filter((x): x is Person => !!x && x.id !== userId)
            : friends;
          const nextIncoming = friendData
            ? (friendData.incoming ?? []).length
            : incomingFriendsCount;
          const nextRunInvites = runParts
            ? runParts.filter((p) => p.status === "invited").length
            : pendingRunInvitesCount;

          if (convRows) {
            setConversations(convRows);
            const serverArchived = convRows.filter((c) => c.archived).map((c) => c.id);
            if (serverArchived.length > 0) {
              setArchivedList((prev) => {
                const merged = [...new Set([...prev, ...serverArchived])];
                writeJson(archiveKey(userId), merged);
                return merged;
              });
            }
          }
          if (friendData) {
            setFriends(nextFriends);
            setIncomingFriendsCount(nextIncoming);
          }
          if (runParts) setPendingRunInvitesCount(nextRunInvites);
          if (remotePrefs) {
            setPrivacyPrefsState(remotePrefs);
            writeJson(privacyKey(userId), remotePrefs);
          }
          if (remoteNicks && Object.keys(remoteNicks).length > 0) {
            setNicknames((prev) => {
              const merged = { ...prev, ...remoteNicks };
              writeJson(nickKey(userId), merged);
              return merged;
            });
          }

          lastFetchRef.current = Date.now();
          setLoaded(true);
          persistCache(userId, nextConvs, nextFriends, nextIncoming, nextRunInvites);
        } finally {
          inFlightRef.current = null;
        }
      })();

      inFlightRef.current = task;
      return task;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [userId, persistCache],
  );

  // Pré-carrega automaticamente assim que o utilizador entra na app (sem esperar pela aba Comunidade).
  useEffect(() => {
    if (!userId) return;
    const t = window.setTimeout(() => {
      void refreshAll(true);
    }, 150);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // Presença em tempo real (Online / Visto) com privacidade recíproca estilo WhatsApp.
  useEffect(() => {
    if (!userId) return;
    const channel = supabase.channel("community_presence", {
      config: { presence: { key: userId } },
    });

    const syncOnline = () => {
      if (!showOnlineRef.current) {
        setOnlineIds(new Set());
        return;
      }
      const state = channel.presenceState<{ visible?: boolean }>();
      const next = new Set<string>();
      for (const [uid, entries] of Object.entries(state)) {
        if (Array.isArray(entries) && entries.some((e) => e?.visible !== false)) {
          next.add(uid);
        }
      }
      setOnlineIds(next);
    };

    const ping = () => {
      if (document.visibilityState !== "visible") return;
      if (showOnlineRef.current) {
        void pingMyPresence(userId);
        void channel.track({ visible: true, at: Date.now() }).catch(() => undefined);
      } else {
        void channel.untrack().catch(() => undefined);
      }
    };

    channel
      .on("presence", { event: "sync" }, syncOnline)
      .on("presence", { event: "join" }, syncOnline)
      .on("presence", { event: "leave" }, syncOnline)
      .subscribe((status) => {
        if (status === "SUBSCRIBED") ping();
      });

    const interval = window.setInterval(ping, 25_000);
    const onVis = () => {
      if (document.visibilityState === "visible") ping();
      else void channel.untrack().catch(() => undefined);
    };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("focus", ping);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener("visibilitychange", onVis);
      window.removeEventListener("focus", ping);
      void supabase.removeChannel(channel);
    };
  }, [userId, privacyPrefs.showOnlineStatus]);

  const armBannerTimer = useCallback(() => {
    if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    bannerTimerRef.current = null;
    if (bannerHeldRef.current) return; // a digitar/interagir: nunca desaparece
    bannerTimerRef.current = window.setTimeout(() => {
      bannerRef.current = null;
      setBanner(null);
      const pending = pendingBannerRef.current;
      pendingBannerRef.current = null;
      if (pending) {
        bannerRef.current = pending;
        setBanner(pending);
        armBannerTimer();
      }
    }, 9000);
  }, []);

  const dismissBanner = useCallback(() => {
    if (bannerTimerRef.current) {
      window.clearTimeout(bannerTimerRef.current);
      bannerTimerRef.current = null;
    }
    bannerHeldRef.current = false;
    bannerRef.current = null;
    setBanner(null);
    const pending = pendingBannerRef.current;
    pendingBannerRef.current = null;
    if (pending) {
      bannerRef.current = pending;
      setBanner(pending);
      armBannerTimer();
    }
  }, [armBannerTimer]);

  const holdBanner = useCallback(
    (hold: boolean) => {
      bannerHeldRef.current = hold;
      if (hold) {
        if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
        bannerTimerRef.current = null;
      } else if (bannerRef.current) {
        armBannerTimer();
      }
    },
    [armBannerTimer],
  );

  // Subscrição em tempo real: atualiza conversas, contadores e dispara banner interno no topo.
  useEffect(() => {
    if (!userId) return;
    const unsub = subscribeInbox(userId, (msg) => {
      const isViewing = activeConvRef.current === msg.conversationId;
      const isRecent = Date.now() - new Date(msg.createdAt).getTime() <= 2 * 60 * 1000;

      // Atualiza resumo da conversa em memória instantaneamente.
      setConversations((prev) => {
        const idx = prev.findIndex((c) => c.id === msg.conversationId);
        if (idx === -1) {
          void refreshAll(true);
          return prev;
        }
        const summary = summarizeInboxMessage(msg.text, t);
        const cur = prev[idx];
        const next: ConversationSummary = {
          ...cur,
          lastSeq: Math.max(cur.lastSeq, msg.seq),
          lastMessageAt: msg.createdAt,
          lastMessagePreview: msg.deleted ? t("inboxBanner.deleted") : summary.text,
          unread: msg.mine || isViewing ? 0 : msg.replay ? (cur.unread || 0) : (cur.unread || 0) + 1,
        };
        const list = [next, ...prev.slice(0, idx), ...prev.slice(idx + 1)];
        writeJson(cacheKey(userId), {
          conversations: list,
          friends: friendsRef.current,
          incomingCount: incomingFriendsCount,
          pendingRunInvites: pendingRunInvitesCount,
          nicknames: nicknamesRef.current,
          archivedIds: readJson<string[]>(archiveKey(userId), []),
        } satisfies CachePayload);
        return list;
      });

      if (msg.mine || msg.replay || isViewing || !isRecent || msg.deleted) return;
      if (msg.text.startsWith("__SAR_REACT__")) return;
      if (document.visibilityState !== "visible") return;

      void (async () => {
        let senderName = t("inboxBanner.newMessage");
        let senderAvatar: string | null = null;
        const localFriend = friendsRef.current.find((f) => f.id === msg.senderId);
        if (localFriend) {
          senderName = nicknamesRef.current[localFriend.id] || localFriend.name;
          senderAvatar = localFriend.avatarUrl ?? null;
        } else {
          const people = await listPeopleByIds([msg.senderId]).catch(() => []);
          const person = people.map(toPerson).find(Boolean);
          if (person) {
            senderName = nicknamesRef.current[person.id] || person.name;
            senderAvatar = person.avatarUrl ?? null;
          }
        }
        const conv = conversationsRef.current.find((c) => c.id === msg.conversationId);
        const isGroup = conv?.kind === "group";
        const { text, kind } = summarizeInboxMessage(msg.text, t);
        const entry: BannerMsg = {
          senderId: msg.senderId,
          senderName,
          senderAvatar,
          text,
          kind,
          seq: msg.seq,
        };
        const cur = bannerRef.current;
        triggerTopWave();
        if (cur && cur.conversationId === msg.conversationId) {
          // Mesma conversa: acrescenta em tempo real, sem reset ao que está a digitar.
          const next: InAppBanner = {
            ...cur,
            senderId: msg.senderId,
            senderName,
            senderAvatar,
            seq: msg.seq,
            messages: [...cur.messages.filter((m) => m.seq !== msg.seq), entry].slice(-3),
          };
          bannerRef.current = next;
          setBanner(next);
          armBannerTimer();
          return;
        }
        const next: InAppBanner = {
          id: msg.conversationId,
          conversationId: msg.conversationId,
          senderId: msg.senderId,
          senderName,
          senderAvatar,
          groupTitle: isGroup ? conv?.title || null : null,
          messages: [entry],
          seq: msg.seq,
          isGroup,
        };
        if (cur && bannerHeldRef.current) {
          // A interagir com outro card: não rouba o card, fica pendente.
          pendingBannerRef.current = next;
          return;
        }
        bannerRef.current = next;
        setBanner(next);
        armBannerTimer();
      })();
    });
    return () => {
      unsub();
      if (bannerTimerRef.current) window.clearTimeout(bannerTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  // Lidas noutro dispositivo: last_read_seq realtime limpa não-lidas aqui.
  useEffect(() => {
    if (!userId) return;
    const ch = supabase.channel(`read-sync-${userId}`)
      .on("postgres_changes", { event: "UPDATE", schema: "public", table: "conversation_members", filter: `user_id=eq.${userId}` },
        (payload) => {
          const row = payload.new as { conversation_id?: string; last_read_seq?: number };
          if (!row.conversation_id) return;
          setConversations((prev) => prev.map((c) =>
            c.id === row.conversation_id && Number(row.last_read_seq ?? 0) >= c.lastSeq
              ? { ...c, unread: 0 } : c));
          void import("./community-local").then((m) => m.setLocalUnread(row.conversation_id!, 0)).catch(() => undefined);
        })
      .subscribe();
    return () => { void supabase.removeChannel(ch); };
  }, [userId]);

  const archivedIds = useMemo(() => new Set(archivedList), [archivedList]);

  const pendingGroupInvitesCount = useMemo(
    () =>
      conversations.filter((c) => c.kind === "group" && c.myInviteStatus === "pending").length,
    [conversations],
  );

  const unreadMessagesCount = useMemo(
    () =>
      conversations.reduce((sum, c) => {
        if (archivedIds.has(c.id)) return sum;
        if (c.kind === "group" && c.myInviteStatus === "pending") return sum;
        return sum + Math.max(0, c.unread || 0);
      }, 0),
    [conversations, archivedIds],
  );

  const communityBadgeCount =
    unreadMessagesCount +
    incomingFriendsCount +
    pendingGroupInvitesCount +
    pendingRunInvitesCount;

  const getDisplayName = useCallback(
    (targetUserId: string, fallback: string) => nicknames[targetUserId] || fallback,
    [nicknames],
  );

  const setNickname = useCallback(
    async (targetUserId: string, nickname: string) => {
      if (!userId) return;
      const clean = nickname.trim().slice(0, 40);
      setNicknames((prev) => {
        const next = { ...prev };
        if (clean) next[targetUserId] = clean;
        else delete next[targetUserId];
        writeJson(nickKey(userId), next);
        return next;
      });
      await setUserNickname(userId, targetUserId, clean).catch(() => undefined);
    },
    [userId],
  );

  const toggleArchive = useCallback(
    async (conversationId: string, archived: boolean) => {
      if (!userId) return;
      setArchivedList((prev) => {
        const next = archived
          ? [...new Set([...prev, conversationId])]
          : prev.filter((id) => id !== conversationId);
        writeJson(archiveKey(userId), next);
        return next;
      });
      setConversations((prev) =>
        prev.map((c) => (c.id === conversationId ? { ...c, archived } : c)),
      );
      await setConversationArchived(userId, conversationId, archived).catch(() => undefined);
    },
    [userId],
  );

  const markRead = useCallback(
    async (conversationId: string, seq = Number.MAX_SAFE_INTEGER) => {
      if (!userId) return;
      setConversations((prev) =>
        prev.map((c) => (c.id === conversationId ? { ...c, unread: 0 } : c)),
      );
      await markConversationRead(userId, conversationId, seq).catch(() => undefined);
    },
    [userId],
  );

  const setPrivacyPrefs = useCallback(
    async (patch: Partial<PrivacyPrefs>) => {
      if (!userId) return;
      setPrivacyPrefsState((prev) => {
        const next = { ...prev, ...patch };
        writeJson(privacyKey(userId), next);
        return next;
      });
      await updateMyPrivacyPrefs(userId, patch).catch(() => undefined);
    },
    [userId],
  );

  const setActiveConversationId = useCallback((conversationId: string | null) => {
    activeConvRef.current = conversationId;
    if (conversationId && bannerRef.current?.conversationId === conversationId) {
      dismissBanner();
    }
  }, [dismissBanner]);

  const value = useMemo<CommunityInboxContextValue>(
    () => ({
      loaded,
      conversations,
      friends,
      incomingFriendsCount,
      pendingGroupInvitesCount,
      pendingRunInvitesCount,
      unreadMessagesCount,
      communityBadgeCount,
      nicknames,
      archivedIds,
      onlineIds,
      showOnlineStatus: privacyPrefs.showOnlineStatus,
      showReadReceipts: privacyPrefs.showReadReceipts,
      setPrivacyPrefs,
      getDisplayName,
      setNickname,
      toggleArchive,
      markRead,
      setActiveConversationId,
      refreshAll,
      banner,
      dismissBanner,
      holdBanner,
    }),
    [
      loaded,
      conversations,
      friends,
      incomingFriendsCount,
      pendingGroupInvitesCount,
      pendingRunInvitesCount,
      unreadMessagesCount,
      communityBadgeCount,
      nicknames,
      archivedIds,
      onlineIds,
      privacyPrefs.showOnlineStatus,
      privacyPrefs.showReadReceipts,
      setPrivacyPrefs,
      getDisplayName,
      setNickname,
      toggleArchive,
      markRead,
      setActiveConversationId,
      refreshAll,
      banner,
      dismissBanner,
      holdBanner,
    ],
  );

  return (
    <CommunityInboxContext.Provider value={value}>{children}</CommunityInboxContext.Provider>
  );
}

export function useCommunityInbox() {
  const ctx = useContext(CommunityInboxContext);
  if (!ctx) {
    throw new Error("useCommunityInbox must be used inside CommunityInboxProvider");
  }
  return ctx;
}

/** Notificação flutuante no topo DENTRO da app com resposta rápida inline
 * sem sair da página onde o utilizador está. */
export function InAppMessageBanner({ userId }: { userId: string | undefined }) {
  const { banner, dismissBanner, holdBanner, markRead } = useCommunityInbox();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const [reply, setReply] = useState("");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    setReply("");
  }, [banner?.id]);

  const sendQuickReply = async () => {
    if (!userId || !banner) return;
    const text = reply.trim();
    if (!text) return;
    setSending(true);
    try {
      await markRead(banner.conversationId, banner.seq).catch(() => undefined);
      await replyToConversation(userId, banner.conversationId, text);
      toast.success(t("inboxBanner.repliedTo", { name: banner.senderName.split(" ")[0] }));
      setReply("");
      holdBanner(false);
      dismissBanner();
    } catch {
      toast.error(t("inboxBanner.sendError"));
    } finally {
      setSending(false);
    }
  };

  return (
    <AnimatePresence>
      {banner && (
        <motion.div
          key={banner.id}
          initial={{ y: -96, opacity: 0, scaleX: 0.86, scaleY: 1.14 }}
          animate={{ y: 0, opacity: 1, scaleX: 1, scaleY: 1 }}
          exit={{ y: -88, opacity: 0, scaleX: 0.9, scaleY: 1.08 }}
          transition={{ type: "spring", stiffness: 380, damping: 24, mass: 0.8 }}
          style={{ top: "max(10px, var(--safe-top, 10px))", transformOrigin: "50% 0%" }}
          className="fixed inset-x-3 z-[130] mx-auto w-[calc(100%-24px)] max-w-[476px] rounded-[24px] bg-black p-3.5 text-white shadow-[0_22px_54px_rgba(0,0,0,0.42)]"
          onPointerDown={() => holdBanner(true)}
          onPointerUp={() => { if (!reply.trim()) holdBanner(false); }}
        >
          <div className="flex items-start gap-3">
            <button
              type="button"
              onClick={() => {
                const sid = banner.senderId;
                const cid = banner.conversationId;
                const isGroup = banner.isGroup;
                dismissBanner();
                void navigate({
                  to: "/comunidade",
                  search: isGroup
                    ? { seccao: "mensagens", conversa: cid }
                    : { seccao: "mensagens", pessoa: sid },
                });
              }}
              className="flex min-w-0 flex-1 items-center gap-3 text-left"
            >
              <span className="flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white/15 text-sm font-bold text-white">
                {banner.senderAvatar ? (
                  <img src={banner.senderAvatar} alt="" className="h-full w-full object-cover" />
                ) : (
                  banner.senderName.slice(0, 2).toUpperCase()
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-bold leading-tight text-white">
                  {banner.isGroup && banner.groupTitle ? banner.groupTitle : banner.senderName}
                </span>
                {banner.messages.map((m) => {
                  const KindIcon =
                    m.kind === "photo"
                      ? ImageIcon
                      : m.kind === "album"
                        ? Images
                        : m.kind === "viewOnce"
                          ? EyeOff
                          : m.kind === "sticker"
                            ? Smile
                            : m.kind === "gif"
                              ? Sparkles
                              : m.kind === "location"
                                ? MapPin
                                : m.kind === "call"
                                  ? PhoneCall
                                  : MessageCircle;
                  return (
                    <span key={m.seq} className="mt-1 flex items-center gap-1.5 text-[13px] leading-snug text-white/80">
                      {banner.isGroup && (
                        <span className="flex size-4 shrink-0 items-center justify-center overflow-hidden rounded-full bg-white/20 text-[8px] font-bold text-white">
                          {m.senderAvatar ? (
                            <img src={m.senderAvatar} alt="" className="h-full w-full object-cover" />
                          ) : (
                            m.senderName.slice(0, 1).toUpperCase()
                          )}
                        </span>
                      )}
                      <KindIcon className="size-3.5 shrink-0 text-[#aeff00]" strokeWidth={2.1} />
                      <span className="min-w-0 truncate">
                        {banner.isGroup ? `${m.senderName}: ${m.text}` : m.text}
                      </span>
                    </span>
                  );
                })}
              </span>
            </button>
            <button
              type="button"
              aria-label={t("inboxBanner.closeAria")}
              onClick={dismissBanner}
              className="pressable flex size-7 shrink-0 items-center justify-center rounded-full bg-white/12 text-white/80"
            >
              <X className="size-4" />
            </button>
          </div>
          <div className="mt-2.5 flex items-center gap-2">
            <input
              value={reply}
              onFocus={() => holdBanner(true)}
              onBlur={() => { if (!reply.trim()) holdBanner(false); }}
              onChange={(e) => { setReply(e.target.value); holdBanner(true); }}
              onKeyDown={(e) => {
                if (e.key === "Enter") void sendQuickReply();
              }}
              placeholder={t("inboxBanner.placeholder")}
              className="min-w-0 flex-1 rounded-full bg-white/12 px-3.5 py-2 text-[13px] text-white outline-none placeholder:text-white/45"
            />
            <button
              type="button"
              aria-label={t("inboxBanner.sendAria")}
              disabled={!reply.trim() || sending}
              onClick={() => void sendQuickReply()}
              className="pressable flex size-9 shrink-0 items-center justify-center rounded-full bg-[#aeff00] text-black disabled:opacity-40"
            >
              <Send className="size-4" strokeWidth={1.9} />
            </button>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
