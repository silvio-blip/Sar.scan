// Comunidade Sar Scan — Mapa 3D | Amigos | Mensagens | Corridas.
// Privacidade por defeito: perfil privado, rastreio desligado até consentimento
// explícito, zonas seguras guardadas neste dispositivo.
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { useAuth } from "@/lib/auth-context";
import { useCall } from "@/lib/CallContext";
import { toast } from "@/lib/toast";
import {
  ensureCommunityProfile,
  listFriends,
  listMyConversations,
  listSafeZones,
  createRun,
  inviteToRun,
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
import { apiAuthHeaders } from "@/lib/api-auth";
import { CommunitySyncGesture } from "@/components/device-sync";
import { getApiUrl } from "@/lib/utils";
import { toPerson, type Person } from "@/lib/community-person";
// Painéis lazy: abrir o mapa não faz parse de Amigos/Mensagens/Corridas
// (dispositivos fracos/ANR). Carregam só ao entrar na secção.
// Chunk velho em cache após deploy fazia Mensagens rebentar
// ("Algo deu errado") num dispositivo e funcionar noutro: recarregar
// UMA vez para apanhar o chunk novo antes de mostrar erro.
function lazyPanel<K extends "FriendsPanel" | "MessagesPanel" | "RunsPanel" | "PrivacyModal">(key: K) {
  return lazy(() =>
    import("@/components/community-panels")
      .then((m) => ({ default: m[key] as never }))
      .catch((e) => {
        const k = "sar-chunk-reload";
        if (!sessionStorage.getItem(k)) {
          sessionStorage.setItem(k, "1");
          window.location.reload();
          return new Promise<never>(() => undefined);
        }
        throw e;
      }),
  );
}
const FriendsPanel = lazyPanel("FriendsPanel");
const MessagesPanel = lazyPanel("MessagesPanel");
const RunsPanel = lazyPanel("RunsPanel");
const PrivacyModal = lazyPanel("PrivacyModal");

type Tab = "mapa" | "amigos" | "mensagens" | "corridas";

// A secção vive na URL (?seccao=): a barra inferior transformada (em
// _app.tsx) e esta página leem/escrevem o mesmo sítio, sem estado duplicado.
export const Route = createFileRoute("/_app/comunidade")({
  component: ComunidadePage,
  validateSearch: (search: Record<string, unknown>): { seccao: Tab; pessoa?: string; conversa?: string } => ({
    seccao: (["mapa", "amigos", "mensagens", "corridas"] as Tab[]).includes(search.seccao as Tab)
      ? (search.seccao as Tab)
      : "mapa",
    // Tocar notificação (mensagem/chamada) abre a conversa/perfil exato.
    pessoa: typeof search.pessoa === "string" ? search.pessoa : undefined,
    conversa: typeof search.conversa === "string" ? search.conversa : undefined,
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
  const { user, profile, loading, isAdmin } = useAuth();
  const { startCall } = useCall();
  const { seccao: tab, pessoa: pessoaParam } = Route.useSearch();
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
  const [routeRequest, setRouteRequest] = useState<{ lat: number; lng: number; label: string; nonce: number } | null>(null);
  const ensuredForRef = useRef<string | null>(null);
  const openedPessoaRef = useRef<string | null>(null);
  const myId = user?.id ?? "";
  const myName = profile?.nome || profile?.email || "Eu";

  // Notificação tocada: abre logo a conversa exata do remetente/quem ligou.
  useEffect(() => {
    if (!pessoaParam || !myId || openedPessoaRef.current === pessoaParam) return;
    void (async () => {
      const { listPeopleByIds } = await import("@/lib/community");
      const people = await listPeopleByIds([pessoaParam]).catch(() => []);
      const person = people.map(toPerson).find(Boolean);
      // Só marcar aberto após sucesso; sem perfil, abrir na mesma com
      // o id (o painel resolve a conversa) em vez de nunca abrir.
      openedPessoaRef.current = pessoaParam;
      setOpenWith(person ?? ({ id: pessoaParam, name: "Utilizador" } as Person));
    })();
  }, [pessoaParam, myId]);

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
      if (next.locationMode !== prev.locationMode) {
        void updateCommunityProfile(myId, { locationMode: next.locationMode }).catch(() => undefined);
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
          locationMode: cp.locationMode,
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
    (p: Person, video?: boolean) => {
      void startCall(p.id, { video, name: p.name, avatarUrl: p.avatarUrl }).catch(() => toast.error(`Não deu para ligar a ${p.name} agora.`));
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
      <div className="space-y-4 pb-8" aria-busy="true" data-no-swipe="true" data-no-elastic="1">
        <div className="h-10 w-44 animate-pulse rounded-2xl bg-black/[0.07]" />
        <div className="h-[54dvh] min-h-[420px] animate-pulse rounded-[28px] bg-black/[0.07]" />
      </div>
    );
  }

  return (
    // data-no-swipe: arrastar para o lado NUNCA muda de aba aqui dentro
    // (mapa, amigos, mensagens, corridas) — gestos só do conteúdo.
    <div className="space-y-4 pb-8" data-no-swipe="true">
      {/* Sync dispositivos: 4 dedos / NFC em qualquer aba da Comunidade */}
      {myId ? <CommunitySyncGesture myId={myId} /> : null}
      {/* Sem cabeçalho Comunidade/Privacidade no topo (Zerox): a barra
          inferior já diz onde estamos; privacidade vive dentro do mapa. */}

      {/* Mapa pré-carregado e mantido vivo entre abas: nunca recarrega ao voltar. */}
      <CommunityMap
        active={tab === "mapa"}
        myId={myId}
        myName={myName}
        myAvatarUrl={profile?.avatar_url ?? null}
        friendIds={friendIds}
        privacy={privacy}
        onPrivacyChange={changePrivacy}
        onOpenPrivacy={() => setPrivacyOpen(true)}
        onPosition={onPosition}
        routeRequest={routeRequest}
        speedExempt={isAdmin}
        onAdd={(p) => {
          void sendFriendRequest(myId, p.id)
            .then(() => toast.success(`Pedido de amizade enviado a ${p.name}.`))
            .catch(() => toast.error("Não deu para enviar o pedido agora."));
        }}
        onMessage={(p) => message(mapPerson(p))}
        onCall={(p) => call(mapPerson(p))}
        onInviteRun={(p) => {
          // Convidar direto do mapa: cria corrida, convida e dispara push;
          // ao aceitar, localização exata mútua durante a corrida.
          void (async () => {
            try {
              const { run } = await createRun(myId, {
                title: `Corrida com ${p.name.split(" ")[0]}`,
                visibility: "friends",
              });
              await inviteToRun(myId, run.id, [p.id]);
              const headers = await apiAuthHeaders();
              await fetch(getApiUrl("/api/community/notify"), {
                method: "POST",
                headers: { "Content-Type": "application/json", ...headers },
                body: JSON.stringify({
                  targetUserId: p.id,
                  kind: "run",
                  title: "Convite para correr",
                  body: `${myName.split(" ")[0]} convidou-te para correr juntos. Toca para aceitar.`,
                  url: "/comunidade?seccao=corridas",
                }),
              }).catch(() => undefined);
              toast.success(`Convite enviado a ${p.name.split(" ")[0]} — push a caminho.`);
            } catch {
              toast.error("Não deu para convidar agora.");
            }
          })();
        }}
      />
      <AnimatePresence mode="wait" initial={false}>
        <motion.section
          key={tab}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
        >
          {tab === "amigos" && (<Suspense fallback={null}>
            <FriendsPanel myId={myId} onMessage={message} onCall={call} onFriendsChange={onFriendsChange} /></Suspense>
          )}
          {tab === "mensagens" && (<Suspense fallback={null}>
            <MessagesPanel
              myId={myId}
              friends={friends}
              openWith={openWith}
              onOpened={() => setOpenWith(null)}
              onCall={call}
              onOpenLocation={(loc, label) => {
                setRouteRequest({ ...loc, label, nonce: Date.now() });
                setTab("mapa");
              }}
            /></Suspense>
          )}
          {tab === "corridas" && (<Suspense fallback={null}>
            <RunsPanel myId={myId} friends={friends} inviteTitle={inviteTitle} /></Suspense>
          )}
        </motion.section>
      </AnimatePresence>

      <AnimatePresence>
        {privacyOpen && (<Suspense fallback={null}>
          <PrivacyModal
            myId={myId}
            privacy={privacy}
            onChange={changePrivacy}
            currentPos={currentPos}
            onClose={() => setPrivacyOpen(false)}
          /></Suspense>
        )}
      </AnimatePresence>
    </div>
  );
}
