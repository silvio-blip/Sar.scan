// Comunidade Sar Scan — Mapa 3D | Amigos | Mensagens | Corridas.
// Privacidade por defeito: perfil privado, rastreio desligado até consentimento
// explícito, zonas seguras guardadas neste dispositivo.
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { ShieldCheck } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useCall } from "@/lib/CallContext";
import { toast } from "@/lib/toast";
import {
  ensureCommunityProfile,
  listFriends,
  listMyConversations,
  listSafeZones,
  sendFriendRequest,
  setProfilePrivacy,
  setTrackingConsent,
  updateCommunityProfile,
} from "@/lib/community";
import {
  CommunityMap,
  DEFAULT_PRIVACY,
  type MapPerson,
  type PrivacySettings,
} from "@/components/community-map";
import {
  FriendsPanel,
  MessagesPanel,
  PrivacyModal,
  RunsPanel,
  toPerson,
  type Person,
} from "@/components/community-panels";

type Tab = "mapa" | "amigos" | "mensagens" | "corridas";

// A secção vive na URL (?seccao=): a barra inferior transformada (em
// _app.tsx) e esta página leem/escrevem o mesmo sítio, sem estado duplicado.
export const Route = createFileRoute("/_app/comunidade")({
  component: ComunidadePage,
  validateSearch: (search: Record<string, unknown>): { seccao: Tab } => ({
    seccao: (["mapa", "amigos", "mensagens", "corridas"] as Tab[]).includes(search.seccao as Tab)
      ? (search.seccao as Tab)
      : "mapa",
  }),
});
const PRIVACY_KEY = "sar-community-privacy-v1";

function loadPrivacy(): PrivacySettings {
  try {
    const raw = localStorage.getItem(PRIVACY_KEY);
    if (!raw) return DEFAULT_PRIVACY;
    return { ...DEFAULT_PRIVACY, ...(JSON.parse(raw) as Partial<PrivacySettings>) };
  } catch {
    return DEFAULT_PRIVACY;
  }
}

function ComunidadePage() {
  const { user, profile, loading } = useAuth();
  const { startCall } = useCall();
  const { seccao: tab } = Route.useSearch();
  const navigate = useNavigate();
  const setTab = useCallback(
    (next: Tab) => void navigate({ to: "/comunidade", search: { seccao: next }, replace: true }),
    [navigate],
  );
  const [privacy, setPrivacy] = useState<PrivacySettings>(loadPrivacy);
  const [privacyOpen, setPrivacyOpen] = useState(false);
  const [friends, setFriends] = useState<Person[]>([]);
  const [incomingCount, setIncomingCount] = useState(0);
  const [unreadCount, setUnreadCount] = useState(0);
  const [openWith, setOpenWith] = useState<Person | null>(null);
  const [inviteTitle, setInviteTitle] = useState<string | null>(null);
  const [currentPos, setCurrentPos] = useState<{ lat: number; lng: number } | null>(null);
  const ensuredForRef = useRef<string | null>(null);

  const myId = user?.id ?? "";
  const myName = profile?.nome || profile?.email || "Eu";

  const privacyRef = useRef(privacy);
  privacyRef.current = privacy;
  const changePrivacy = useCallback(
    (next: PrivacySettings) => {
      const prev = privacyRef.current;
      setPrivacy(next);
      if (!myId) return;
      // Consentimento/privacidade/visibilidade vivem no perfil (lib impõe
      // as regras ao publicar presença; desligar apaga a presença já).
      if (next.trackingConsent !== prev.trackingConsent) {
        void setTrackingConsent(myId, next.trackingConsent).catch(() => undefined);
      }
      if (next.publicProfile !== prev.publicProfile) {
        void setProfilePrivacy(myId, next.publicProfile ? "public" : "private").catch(() => undefined);
      }
      if (next.visibility !== prev.visibility) {
        void updateCommunityProfile(myId, { visibility: next.visibility }).catch(() => undefined);
      }
    },
    [myId],
  );

  useEffect(() => {
    try {
      const { safeZones: _zones, ...rest } = privacy;
      localStorage.setItem(PRIVACY_KEY, JSON.stringify(rest));
    } catch {
      /* armazenamento indisponível */
    }
  }, [privacy]);

  // Perfil da comunidade (o servidor já o cria no signup/backfill; isto
  // publica a chave E2E deste dispositivo e lê consentimento/privacidade).
  // Se falhar, tenta outra vez ao mudar de separador — nunca fica preso.
  useEffect(() => {
    if (!myId || ensuredForRef.current === myId) return;
    void ensureCommunityProfile(myId, {
      displayName: profile?.nome ?? null,
      avatarUrl: profile?.avatar_url ?? null,
    })
      .then((cp) => {
        ensuredForRef.current = myId;
        // O servidor é a fonte de verdade do consentimento/privacidade.
        setPrivacy((cur) => ({
          ...cur,
          trackingConsent: cp.trackingConsent,
          publicProfile: cp.profilePrivacy === "public",
          visibility: cp.visibility,
        }));
      })
      .catch(() => undefined);
    void listSafeZones(myId)
      .then((zones) => setPrivacy((cur) => ({ ...cur, safeZones: zones })))
      .catch(() => undefined);
  }, [myId, profile?.nome, profile?.avatar_url, tab]);

  // Amigos + contadores da barra (pedidos recebidos / mensagens por ler),
  // refrescados ao mudar de separador para nunca ficarem velhos.
  const refreshSocial = useCallback(() => {
    if (!myId) return;
    void listFriends(myId)
      .then((data) => {
        setFriends(
          (data.friends ?? []).map(toPerson).filter((x): x is Person => !!x && x.id !== myId),
        );
        setIncomingCount((data.incoming ?? []).length);
      })
      .catch(() => undefined);
    void listMyConversations(myId)
      .then((rows) => setUnreadCount(rows.reduce((sum, c) => sum + (c.unread || 0), 0)))
      .catch(() => undefined);
  }, [myId]);

  useEffect(() => {
    refreshSocial();
  }, [refreshSocial, tab]);

  const friendIds = useMemo(() => new Set(friends.map((f) => f.id)), [friends]);
  const onFriendsChange = useCallback((f: Person[], incoming?: number) => {
    setFriends(f);
    if (incoming != null) setIncomingCount(incoming);
  }, []);
  const onPosition = useCallback((p: { lat: number; lng: number } | null) => setCurrentPos(p), []);

  const call = useCallback(
    (p: Person) => {
      void startCall(p.id).catch(() => toast.error(`Não deu para ligar a ${p.name} agora.`));
    },
    [startCall],
  );
  const message = useCallback((p: Person) => {
    setOpenWith(p);
    setTab("mensagens");
  }, []);

  const mapPerson = (p: MapPerson): Person => ({ id: p.id, name: p.name, avatarUrl: p.avatarUrl, username: null });


  if (loading && !user) {
    return (
      <div className="space-y-4 pb-8" aria-busy="true" data-no-swipe="true">
        <div className="h-10 w-44 animate-pulse rounded-2xl bg-black/[0.07]" />
        <div className="h-[54dvh] min-h-[420px] animate-pulse rounded-[28px] bg-black/[0.07]" />
      </div>
    );
  }

  return (
    // data-no-swipe: arrastar para o lado NUNCA muda de aba aqui dentro
    // (mapa, amigos, mensagens, corridas) — gestos só do conteúdo.
    <div className="space-y-4 pb-8" data-no-swipe="true">
      <header className="flex items-start gap-3 pt-1">
        <div className="min-w-0 flex-1">
          <h1 className="ios-large-title text-black">Comunidade</h1>
          <p className="mt-1 text-sm text-black/55">
            Corre com amigos, sem seres rastreado fora da atividade.
          </p>
        </div>
        <button
          onClick={() => setPrivacyOpen(true)}
          className="pressable mt-1 flex shrink-0 items-center gap-1.5 rounded-full bg-black px-3.5 py-2.5 text-sm font-bold text-white"
        >
          <ShieldCheck className="size-4 text-[#4ade80]" strokeWidth={1.7} /> Privacidade
        </button>
      </header>


      <AnimatePresence mode="wait" initial={false}>
        <motion.section
          key={tab}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        >
          {tab === "mapa" && (
            <CommunityMap
              myId={myId}
              myName={myName}
              myAvatarUrl={profile?.avatar_url ?? null}
              friendIds={friendIds}
              privacy={privacy}
              onPrivacyChange={changePrivacy}
              onOpenPrivacy={() => setPrivacyOpen(true)}
              onPosition={onPosition}
              onAdd={(p) => {
                void sendFriendRequest(myId, p.id)
                  .then(() => toast.success(`Pedido enviado a ${p.name}.`))
                  .catch(() => toast.error("Não deu para enviar o pedido agora."));
              }}
              onMessage={(p) => message(mapPerson(p))}
              onCall={(p) => call(mapPerson(p))}
              onInviteRun={(p) => {
                setInviteTitle(`Corrida com ${p.name.split(" ")[0]}`);
                setTab("corridas");
                toast.success(`Cria a corrida e convida ${p.name.split(" ")[0]}.`);
              }}
            />
          )}
          {tab === "amigos" && (
            <FriendsPanel myId={myId} onMessage={message} onCall={call} onFriendsChange={onFriendsChange} />
          )}
          {tab === "mensagens" && (
            <MessagesPanel
              myId={myId}
              friends={friends}
              openWith={openWith}
              onOpened={() => setOpenWith(null)}
            />
          )}
          {tab === "corridas" && (
            <RunsPanel myId={myId} friends={friends} inviteTitle={inviteTitle} />
          )}
        </motion.section>
      </AnimatePresence>

      <AnimatePresence>
        {privacyOpen && (
          <PrivacyModal
            myId={myId}
            privacy={privacy}
            onChange={changePrivacy}
            currentPos={currentPos}
            onClose={() => setPrivacyOpen(false)}
          />
        )}
      </AnimatePresence>
    </div>
  );
}
