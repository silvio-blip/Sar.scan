import { isNativeApp } from "@/lib/native-app";
import {
  createFileRoute,
  Outlet,
  useLocation,
  useNavigate,
  Navigate,
  useRouter,
} from "@tanstack/react-router";
import { memo, startTransition, useCallback, useEffect, useMemo, useRef, useState, Suspense } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/lib/toast";
import { Camera, Footprints, House, Map as MapIcon, MessageCircle, Search, User, Sparkles, UserPlus, Users, } from "lucide-react";
import { motion } from "motion/react";
import { PageElastic } from "@/components/page-elastic";
import { RoutePageSkeleton } from "@/components/page-skeleton";
import { GlassTabBar } from "@/components/liquid-glass/glass-tab-bar";
import { App } from "@capacitor/app";
import { useTranslation } from "@/lib/strings";
import { useCamera } from "@/lib/CameraContext";
import { WORLD_FOOD_DATABASE } from "@/data/foodDatabase";
import {
  CommunityInboxProvider,
  InAppMessageBanner,
  useCommunityInbox,
} from "@/lib/community-inbox";

export const Route = createFileRoute("/_app")({ component: AppLayout });

function usePrefetchPopularFoods(enabled: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
    const timer = setTimeout(() => {
      qc.prefetchQuery({
        queryKey: ["foods_popular"],
        staleTime: 1000 * 60 * 60 * 24,
        queryFn: async () => {
          const { data: cached } = await supabase
            .from("foods_basic")
            .select("nome, cal, carb, prot, gord, foto_url")
            .order("nome")
            .limit(1000);
          if (cached && cached.length > 0)
            return cached.map((c) => ({ ...c, porcao: "1 porção" }));
          return WORLD_FOOD_DATABASE;
        },
      });
    }, 900);
    return () => clearTimeout(timer);
  }, [enabled, qc]);
}

const ROOT_ALLOWED_PATHS = new Set([
  "/scanner",
  "/scanner/",
  "/buscar",
  "/buscar/",
  "/chat",
  "/chat/",
  "/diario",
  "/diario/",
  "/perfil",
  "/perfil/",
  "/premium",
  "/premium/",
  "/comunidade",
  "/comunidade/",
]);

// Skeleton (regra Zerox): estrutura conhecida a carregar = skeleton com a
// estrutura REAL dessa página (RoutePageSkeleton) e shimmer a passar.
// A barra de navegação NUNCA entra em skeleton nem recarrega: é sempre a
// barra real do shell; o skeleton vive só na área da página, atrás dela.

// Área da página memoizada por rota: mudar de aba (optimisticTab) re-renderiza
// o shell, mas NÃO reconcilia a árvore inteira da página atual outra vez —
// essa reconciliação síncrona no clique bloqueava a lente líquida.
const PageArea = memo(function PageArea({ pathname, loading }: { pathname: string; loading: boolean }) {
  if (loading) return <RoutePageSkeleton pathname={pathname} />;
  // Mesma transição fluida da Comunidade em TODAS as abas principais:
  // opacity + deslocamento suave (180ms cubic-bezier 0.22, 1, 0.36, 1).
  // Em /chat e /scanner só opacidade (nunca criar ancestral com transform
  // em cima de elementos fixed/câmara/teclado).
  const noTransform = pathname.startsWith("/chat") || pathname.startsWith("/scanner");
  return (
    <PageElastic resetKey={pathname}>
      <motion.div
        key={pathname}
        initial={noTransform ? { opacity: 0 } : { opacity: 0, y: 10 }}
        animate={noTransform ? { opacity: 1 } : { opacity: 1, y: 0 }}
        transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
        className="flex min-h-0 w-full flex-1 flex-col"
      >
        <div data-sar-wave-target="true" className="flex min-h-0 w-full flex-1 flex-col">
          <Suspense fallback={<RoutePageSkeleton pathname={pathname} />}>
            <Outlet />
          </Suspense>
        </div>
      </motion.div>
    </PageElastic>
  );
});

function TabBadge({ count }: { count: number }) {
  if (count <= 0) return null;
  return (
    <span className="pointer-events-none absolute -right-2.5 -top-1.5 flex min-w-[16px] h-[16px] items-center justify-center rounded-full bg-[#aeff00] px-1 text-[10px] font-extrabold leading-none text-[#0e1600] shadow-sm ring-1 ring-white">
      {count > 99 ? "99+" : count}
    </span>
  );
}

function AppLayout() {
  const { user } = useAuth();
  return (
    <CommunityInboxProvider userId={user?.id}>
      <AppLayoutInner />
      <InAppMessageBanner userId={user?.id} />
    </CommunityInboxProvider>
  );
}

function AppLayoutInner() {
  const { user, profile, loading } = useAuth();
  const {
    communityBadgeCount,
    unreadMessagesCount,
    incomingFriendsCount,
    pendingGroupInvitesCount,
    pendingRunInvitesCount,
  } = useCommunityInbox();
  const { t } = useTranslation();
  const { prepareCamera } = useCamera();
  const qc = useQueryClient();
  const loc = useLocation();
  const router = useRouter();
  const navigate = useNavigate();

  // Scanner ao centro, ícone normal como os outros; a ordem visual é também a do swipe.
  const tabs = useMemo(
    () =>
      [
        { to: "/buscar", label: t("nav.search"), Icon: Search },
        { to: "/comunidade", label: t("nav.community"), Icon: Users },
        { to: "/scanner", label: t("nav.scanner"), Icon: Camera },
        { to: "/perfil", label: t("nav.profile"), Icon: User },
        { to: "/chat", label: t("nav.chat"), Icon: Sparkles },
      ] as const,
    [t],
  );

  const mainRef = useRef<HTMLElement>(null);
  const [isOnline, setIsOnline] = useState(() => typeof navigator === "undefined" || navigator.onLine);
  useEffect(() => {
    const flush = () => { void import("@/lib/community").then((m) => m.flushOfflineQueue()).catch(() => undefined); };
    const on = () => { setIsOnline(true); flush(); };
    const off = () => setIsOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    if (navigator.onLine) flush();
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);
  const currentTabIdx = tabs.findIndex((t) => {
    if (t.to === "/perfil") {
      return loc.pathname.startsWith("/perfil") || loc.pathname.startsWith("/diario");
    }
    return loc.pathname.startsWith(t.to);
  });
  const isTopLevel = ROOT_ALLOWED_PATHS.has(loc.pathname);
  // Comunidade: a barra inferior TRANSFORMA-SE (Zerox) — Mapa/Amigos/
  // Mensagens/Corridas/Voltar, sem barra superior na página. A secção
  // vive em ?seccao=; Voltar (canto direito) restaura os ícones da app.
  const isCommunity = loc.pathname.startsWith("/comunidade");
  const communitySectionRaw =
    ((loc.search as { seccao?: string } | undefined)?.seccao as string) || "mapa";
  // Seletor sincronizado com a secção REAL da página: valor inválido/
  // ausente = Mapa (igual ao validateSearch da rota), nunca outra aba.
  const communitySection = ["mensagens", "amigos", "mapa", "corridas"].includes(communitySectionRaw)
    ? communitySectionRaw
    : "mapa";
  const isChatRoute = loc.pathname.startsWith("/chat");
  const [emojiDockOpen, setEmojiDockOpen] = useState(false);
  useEffect(() => {
    const onDock = (e: Event) => {
      const detail = (e as CustomEvent<boolean>).detail;
      setEmojiDockOpen(Boolean(detail));
    };
    window.addEventListener("sar:emoji-dock", onDock);
    return () => window.removeEventListener("sar:emoji-dock", onDock);
  }, []);
  // Elástico tecido em TODAS as páginas, inicial/scanner e chat incluídos
  // (Zerox): puxar por cima de cards ou fora, no topo e no fim.

  // Bottom navigation is hidden on chat page (which has its own back button)
  // or when the bottom-docked emoji/figurinhas keyboard takes over the dock.
  const isNavVisible = !isChatRoute && !emojiDockOpen;

  // Ondulação da barra: o oval desliza com overshoot, a secção ativa sobe
  // e fica mais cheia, as vizinhas sobem um pouco (crista da onda). A ondulação (anel a expandir) só dispara quando
  // a secção muda de facto, não no primeiro render.

  // Barra que agrupa com o scroll, PROPORCIONAL ao scroll (scrub, sem
  // gatilho liga/desliga nem histerese): o progresso p (0 expandida com
  // texto, 1 agrupada só-ícones) acumula dy/92px em cada frame — a
  // velocidade da animação é a velocidade do scroll a dividir por 92,
  // por isso scroll lento = animação lenta e fluida, e se o scroll parar
  // a meio a barra fica exatamente a meio. Sem transição CSS (atrasaria
  // o scrub), sem estado React por frame e sem reflow: listener passivo
  // + rAF (no máximo 1 leitura de scrollY por frame) e escrita direta de
  // transform/opacity nos nós já montados (ícones/labels em cache).
  // A escala é com origem em baixo (origin-bottom) e sem translateY: a
  // borda inferior da cápsula nunca se mexe — a barra nunca sobe nem
  // revela o que está por baixo ao agrupar/expandir.
  const navWrapRef = useRef<HTMLDivElement>(null);
  // Casinha Voltar: navegar no pointerdown fazia a barra re-renderizar com
  // as abas da app ANTES do click do mesmo toque — o click caía no 5.º
  // botão já transformado em /chat (Sar IA). Por isso: marcar no
  // pointerdown, navegar no pointerup e suprimir click/value-change do
  // mesmo toque durante 400 ms.
  const casinhaDownRef = useRef(false);
  const suppressNavUntilRef = useRef(0);
  // Entrar na Comunidade = 2 cliques rápidos (Zerox); 1 clique avisa.
  const communityGateRef = useRef({ firstAt: 0, lastCallAt: 0 });
  // Barra sólida (pedido Zerox 2026-12-26): sem vidro/fotografia WebGL
  // contínua nem "live" no scroll — a lente só anima no clique/arrasto.
  const navProgressRef = useRef(0);
  const navHeldRef = useRef(false);
  const navPartsRef = useRef<{ icons: HTMLElement[]; labels: HTMLElement[] } | null>(null);
  const applyNavProgress = (p: number) => {
    const wrap = navWrapRef.current;
    if (!wrap) return;
    let parts = navPartsRef.current;
    if (!parts || !parts.labels[0]?.isConnected) {
      const tabs = wrap.querySelectorAll<HTMLElement>("[role='tab']");
      parts = {
        icons: [...tabs].map((tab) => tab.children[0] as HTMLElement).filter(Boolean),
        labels: [...tabs].map((tab) => tab.children[1] as HTMLElement).filter(Boolean),
      };
      navPartsRef.current = parts;
    }
    // Encolhe PROPORCIONALMENTE (Zerox 2026-12-26): mesma escala nos dois
    // eixos, nunca achatar. Ícones ficam MAIORES (+18% no fim) e agrupam
    // para o centro, tudo scrubbed pela posição do scroll.
    const s = 1 - 0.1 * p;
    wrap.style.transform = p === 0 ? "" : `scale3d(${s.toFixed(4)},${s.toFixed(4)},1)`;
    const labelOpacity = Math.max(0, 1 - 1.5 * p);
    const labelTransform =
      p === 0 ? "" : `translate3d(0,${(3 * p).toFixed(2)}px,0) scale(${(1 - 0.08 * p).toFixed(4)})`;
    const iconScale = (1 + 0.18 * p) / s;
    for (const label of parts.labels) {
      label.style.opacity = p === 0 ? "" : labelOpacity.toFixed(3);
      label.style.transform = labelTransform;
    }
    // Sem deslocamento horizontal dos ícones: o agrupar vem da barra a
    // encolher (botões aproximam-se). Deslocar só o ícone tirava-o do
    // centro do botão e a lente/seleção ficava descentrada dele.
    for (const icon of parts.icons) {
      icon.style.transform =
        p === 0
          ? ""
          : `translate3d(0,${(6 * p).toFixed(2)}px,0) scale(${iconScale.toFixed(4)})`;
    }
  };
  useEffect(() => {
    // Nova secção (e chat, onde a barra está escondida) começa expandida.
    navPartsRef.current = null;
    navProgressRef.current = 0;
    applyNavProgress(0);
    if (isChatRoute) return;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
    let lastY = Math.max(0, window.scrollY);
    let raf = 0;
    const frame = () => {
      raf = 0;
      const y = Math.max(0, window.scrollY);
      const dy = y - lastY;
      lastY = y;
      // Nunca agrupar/expandir a meio do arrasto da bolha (o lastY já
      // avançou, por isso não há salto quando o dedo levanta).
      if (dy === 0 || navHeldRef.current) return;
      let p = navProgressRef.current;
      if (reduced.matches) {
        p = y <= 24 || dy < 0 ? 0 : 1;
      } else {
        p += dy / 92;
        // Junto ao topo expande proporcionalmente até estar totalmente
        // expandida em y=0 (o teto y/48 nunca trava a descida: aí
        // p = y/120 fica sempre abaixo dele).
        if (y < 40) p = Math.min(p, y / 40);
        p = Math.min(1, Math.max(0, p));
      }
      p = Math.round(p * 200) / 200; // quantizado: menos escritas de style/frame, mesmo visual
      if (p !== navProgressRef.current) {
        navProgressRef.current = p;
        applyNavProgress(p);
      }
    };
    const onScroll = () => {
      // Só o scrub proporcional (rAF, escrita direta de transform).
      // Nada de setState por evento de scroll (causa principal do travamento).
      if (!raf) raf = window.requestAnimationFrame(frame);
    };
    const releaseHold = () => {
      navHeldRef.current = false;
    };
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });
    window.addEventListener("pointerup", releaseHold, { passive: true });
    window.addEventListener("pointercancel", releaseHold, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll, { capture: true });
      window.removeEventListener("pointerup", releaseHold);
      window.removeEventListener("pointercancel", releaseHold);
      if (raf) window.cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.pathname]);

  // Touch tracking for top-level tab horizontal swipe gestures
  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);

  const handleTouchStart = (e: React.TouchEvent) => {
    // Comunidade: arrastar para o lado NUNCA muda de aba (Zerox) — os
    // gestos são só do conteúdo (mapa, listas, mensagens). Abas só por toque.
    if (loc.pathname.startsWith("/comunidade")) {
      touchStartRef.current = null;
      return;
    }
    if (e.touches.length !== 1 || isChatRoute) return;
    if (document.querySelector("[role='dialog']")) {
      touchStartRef.current = null;
      return;
    }
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        "input, textarea, select, canvas, video, [role='slider'], [data-no-swipe], .no-swipe, [data-category-bar], .overflow-x-auto, [class*='overflow-x']",
      )
    ) {
      touchStartRef.current = null;
      return;
    }
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      time: Date.now(),
    };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (loc.pathname.startsWith("/comunidade")) {
      touchStartRef.current = null;
      return;
    }
    if (!touchStartRef.current || isChatRoute) return;
    const target = e.target as HTMLElement | null;
    if (
      target?.closest(
        "input, textarea, select, canvas, video, [role='slider'], [data-no-swipe], .no-swipe, [data-category-bar], .overflow-x-auto, [class*='overflow-x']",
      )
    ) {
      touchStartRef.current = null;
      return;
    }
    const touch = e.changedTouches[0];
    const deltaX = touch.clientX - touchStartRef.current.x;
    const deltaY = touch.clientY - touchStartRef.current.y;
    const elapsed = Date.now() - touchStartRef.current.time;
    touchStartRef.current = null;

    // Top-level horizontal swipe between tabs (only when on exact root tabs)
    const isExactRoot = tabs.some((t) => t.to === loc.pathname || t.to + "/" === loc.pathname);
    if (isTopLevel && isExactRoot) {
      if (Math.abs(deltaX) > 60 && Math.abs(deltaX) > Math.abs(deltaY) * 1.6 && elapsed < 450) {
        if (currentTabIdx !== -1) {
          if (deltaX < 0) {
            const nextIdx = (currentTabIdx + 1) % tabs.length;
            navigate({ to: tabs[nextIdx].to });
          } else if (deltaX > 0) {
            const prevIdx = (currentTabIdx - 1 + tabs.length) % tabs.length;
            navigate({ to: tabs[prevIdx].to });
          }
        }
      }
    }
  };

  useEffect(() => {
    let handle: any = null;
    if (isNativeApp()) {
      try {
        App.addListener("backButton", ({ canGoBack }: { canGoBack?: boolean }) => {
          if (canGoBack) {
            router.history.back();
          } else {
            App.exitApp();
          }
        })
          .then((h: any) => {
            handle = h;
          })
          .catch((err: any) => console.warn("Erro backButton listener:", err));
      } catch (e) {
        console.warn("Capacitor App listener não disponível:", e);
      }
    }
    return () => {
      if (handle && typeof handle.remove === "function") {
        handle.remove();
      }
    };
  }, [router]);

  useEffect(() => {
    const testDiv = document.createElement("div");
    testDiv.style.position = "fixed";
    testDiv.style.bottom = "var(--safe-bottom, 0px)";
    document.body.appendChild(testDiv);
    const bottomVal = window.getComputedStyle(testDiv).bottom;
    document.body.removeChild(testDiv);

    const parsed = parseFloat(bottomVal) || 0;
    const aspectRatio = window.screen.height / window.screen.width;
    const isTall = aspectRatio >= 2.05;

    let mode: "buttons" | "infinite" = "infinite";
    if (parsed > 0) {
      mode = "infinite";
    } else if (/Android/i.test(navigator.userAgent)) {
      mode = isTall ? "infinite" : "buttons";
    }

    // Barra sólida ancorada em baixo: --android-nav-bottom é o respiro
    // interior sob os labels (além da safe-area) e --main-padding-bottom
    // reserva a altura da barra (scanner dentro dela, sem elevação)
    // no fim do conteúdo.
    const root = document.documentElement;
    if (mode === "buttons") {
      root.style.setProperty("--android-bottom-offset", "8px");
      root.style.setProperty("--android-nav-bottom", "8px");
      root.style.setProperty("--main-padding-bottom", "84px");
    } else {
      root.style.setProperty("--android-bottom-offset", "14px");
      root.style.setProperty("--android-nav-bottom", "14px");
      root.style.setProperty("--main-padding-bottom", "92px");
    }
  }, []);

  // Push Firebase: regista o token na BD (profiles.fcm_token) para o
  // servidor acordar o telemóvel com a app fechada. Ligado por omissão;
  // só o toggle do perfil desliga ("false").
  useEffect(() => {
    if (!user?.id) return;
    if (localStorage.getItem("push_notifications_active") === "false") return;
    void import("@/lib/push").then((m) => m.registerPush(user.id)).catch(() => {});
    // Lembretes de água: agenda local logo ao abrir (qualquer página),
    // não só ao entrar no Perfil.
    void import("@/lib/water-reminders").then((m) => m.initWaterReminders(user.id)).catch(() => {});
  }, [user?.id]);

  // Widgets do ecrã principal: envia totais de calorias/macros/água/comunidade e
  // guarda toques "+250 ml" feitos diretamente no widget quando o utilizador retoma a app.
  useEffect(() => {
    if (!user?.id) return;
    let active = true;
    const syncAll = async () => {
      try {
        const mod = await import("@/lib/widgets-sync");
        const added = await mod.flushPendingWidgetWater(user.id);
        if (added > 0 && active) {
          void qc.invalidateQueries({ queryKey: ["water"] });
          void qc.invalidateQueries({ queryKey: ["water_history"] });
          void qc.invalidateQueries({ queryKey: ["weekly_water"] });
        }
        await mod.syncWidgetsFromSupabase(user.id, { unreadMsgs: unreadMessagesCount });
      } catch { /* sem impacto na UI */ }
    };
    void syncAll();
    const onVis = () => {
      if (document.visibilityState === "visible") void syncAll();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      active = false;
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [user?.id, unreadMessagesCount, qc]);

  // Mensagens E2E em qualquer página: desencripta neste dispositivo e,
  // com a app escondida/fechada em segundo plano, a notificação nativa
  // passa a mostrar nome + texto real (nunca via servidor/push).
  useEffect(() => {
    if (!user?.id) return;
    let unsub: (() => void) | undefined;
    let cancelled = false;
    void (async () => {
      const [{ subscribeInbox, listPeopleByIds }, { nativeCallPlugin, onNativeAction, consumeNonCallNativeActions }] =
        await Promise.all([import("@/lib/community"), import("@/lib/native-call")]);
      if (cancelled) return;
      unsub = subscribeInbox(user.id, (msg) => {
        if (!msg.mine && msg.seq > 0) {
          void import("@/lib/community")
            .then((c) => c.markConversationDelivered(user.id, msg.conversationId, msg.seq))
            .catch(() => undefined);
        }
        if (msg.mine || msg.replay || document.visibilityState === "visible") return;
        // Sincronização inicial traz mensagens antigas: só notificar recentes.
        if (Date.now() - new Date(msg.createdAt).getTime() > 2 * 60 * 1000) return;
        void (async () => {
          const people = await listPeopleByIds([msg.senderId]).catch(() => []);
          const person = people[0] as { displayName?: string; avatarUrl?: string } | undefined;
          const sender = person?.displayName || t("app.newMessage");
          await nativeCallPlugin()?.showMessage?.({
            sender, text: msg.text, conversationId: msg.conversationId,
            seq: String(msg.seq), senderId: msg.senderId, avatar: person?.avatarUrl || "",
          }).catch(() => undefined);
        })();
      });
      const handleNative = (a: { type: string; conversationId?: string; text?: string; url?: string; seq?: string }) => {
        void (async () => {
          const community = await import("@/lib/community");
          const hintSeq = a.seq && /^\d+$/.test(a.seq) ? Number(a.seq) : undefined;
          if (a.type === "reply" && a.conversationId && a.text) {
            try {
              if (hintSeq) await community.markConversationRead(user.id, a.conversationId, hintSeq).catch(() => undefined);
              await community.replyToConversation(user.id, a.conversationId, a.text);
              toast.success(t("app.replySent"));
            } catch { toast.error(t("app.replyFailed")); }
          } else if (a.type === "markSeen" && a.conversationId) {
            await community.markSeenByConversation(user.id, a.conversationId, hintSeq).catch(() => undefined);
          } else if (a.type === "openUrl" && a.url?.startsWith("/")) {
            void navigate({ to: a.url as never }).catch(() => undefined); // sem reload: recarregar matava chamada a atender
          }
        })();
      };
      const off = onNativeAction(handleNative as never);
      const consume = (force = false) => void consumeNonCallNativeActions(force).then((actions) =>
        actions.filter((a) => ["reply", "markSeen", "openUrl"].includes(a.type)).forEach(handleNative));
      consume();
      const onVisible = () => { if (document.visibilityState === "visible") consume(true); };
      document.addEventListener("visibilitychange", onVisible);
      unsub = (() => { const u = unsub; return () => { u?.(); off(); document.removeEventListener("visibilitychange", onVisible); }; })();
    })();
    return () => { cancelled = true; unsub?.(); };
  }, [user?.id]);

  usePrefetchPopularFoods(!!user && !!profile?.onboarding_done);

  // Prefetch preditivo em idle de TODAS as abas, calibração da mão,
  // módulos da câmara e dados do scanner: clicar numa aba ou no scan
  // já tem chunks + permissões + dados prontos = troca instantânea.
  useEffect(() => {
    if (!user?.id) return;
    const conn = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (conn?.saveData || /(^|-)2g$/.test(conn?.effectiveType ?? "")) return;
    let cancelled = false;
    const routes = [
      "/scanner",
      "/buscar",
      "/chat",
      "/perfil",
      "/diario",
      "/perfil/calibracao-mao",
      "/perfil/editar",
      "/comunidade",
      "/premium",
    ] as const;
    const ric = (window as any).requestIdleCallback as ((cb: () => void, o?: object) => number) | undefined;
    const idle = (fn: () => void) => (ric ? ric(fn, { timeout: 2200 }) : window.setTimeout(fn, 500));
    let i = 0;
    const next = () => {
      if (cancelled || i >= routes.length) return;
      const to = routes[i++];
      if (to !== loc.pathname)
        router.preloadRoute({ to }).catch(() => {}).finally(() => { if (!cancelled) idle(next); });
      else idle(next);
    };
    const start = idle(next);
    // Aquecer câmara (permissão + sensores, sem popup), calibração da mão,
    // vidro do popup e markdown do chat em idle.
    const warm = idle(() => {
      void prepareCamera();
      import("@/components/liquid-glass/glass-popup").catch(() => {});
      import("@/components/liquid-glass/glass-slide-to-confirm").catch(() => {});
      import("@/components/liquid-glass/glass-button").catch(() => {});
      import("@/components/glass-grow-modal").catch(() => {});
      import("@/lib/hand-calibration").catch(() => {});
      import("@/components/chat-markdown").catch(() => {});
      const todayStr = new Date().toISOString().slice(0, 10);
      const uid = user.id;
      void Promise.allSettled([
        qc.prefetchQuery({
          queryKey: ["scan_usage", uid],
          staleTime: 30_000,
          queryFn: async () => {
            const { data } = await supabase
              .from("scan_usage")
              .select("count, bonus")
              .eq("user_id", uid)
              .eq("data", todayStr)
              .maybeSingle();
            return data ?? { count: 0, bonus: 0 };
          },
        }),
        qc.prefetchQuery({
          queryKey: ["water", uid, todayStr],
          staleTime: 30_000,
          queryFn: async () => {
            const { data } = await supabase
              .from("water_intake")
              .select("ml")
              .eq("user_id", uid)
              .eq("data", todayStr);
            return (data ?? []).reduce((s, r) => s + r.ml, 0);
          },
        }),
        qc.prefetchQuery({
          queryKey: ["consumption", uid, todayStr],
          staleTime: 30_000,
          queryFn: async () => {
            const { data } = await supabase
              .from("food_entries")
              .select("calorias")
              .eq("user_id", uid)
              .gte("created_at", todayStr);
            return (data ?? []).reduce((s, r) => s + r.calorias, 0);
          },
        }),
        qc.prefetchQuery({
          queryKey: ["foods_sugestoes"],
          staleTime: 1000 * 60 * 60,
          queryFn: async () => {
            const { data } = await supabase
              .from("foods_basic")
              .select("nome, cal, carb, prot, gord, foto_url")
              .order("nome")
              .limit(2);
            return data ?? [];
          },
        }),
      ]);
    });
    return () => {
      cancelled = true;
      if (ric) { (window as any).cancelIdleCallback?.(start); (window as any).cancelIdleCallback?.(warm); }
      else { window.clearTimeout(start); window.clearTimeout(warm); }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router, qc, prepareCamera, user?.id]);

  // Aba otimista: a bolha move-se no clique, sem esperar pelo chunk/loader.
  const [optimisticTab, setOptimisticTab] = useState<string | null>(null);
  useEffect(() => { setOptimisticTab(null); }, [loc.pathname]);
  const activeTab = optimisticTab ?? (currentTabIdx === -1 ? tabs[2].to : tabs[currentTabIdx].to);
  // Ícones (Zerox 2026-12-26, corrigido): borda BEM fininha sempre —
  // inativo 1.35, ativo só um toque mais (1.7), nunca grossa/rígida.
  // Muda já no clique (optimisticTab), sincronizado com a lente.
  // Zerox: Mensagens à esquerda (onde estava o Mapa) e Mapa ao centro
  // (onde estava Mensagens): Mensagens/Amigos/Mapa/Corridas/Voltar.
  const communityTabs = useMemo(
    () =>
      [
        { value: "mensagens", label: t("app.tabMessages"), Icon: MessageCircle },
        { value: "amigos", label: t("app.tabSearch"), Icon: UserPlus },
        { value: "mapa", label: t("app.tabMap"), Icon: MapIcon },
        { value: "corridas", label: t("app.tabRuns"), Icon: Footprints },
        { value: "voltar", label: t("app.tabBack"), Icon: House },
      ] as const,
    [t],
  );
  // Só anima entrada ao trocar entre barra da app e da Comunidade;
  // mudar de aba dentro da mesma barra só atualiza strokeWidth sem
  // remontar motion.span em todos os botões.
  const tabItems = useMemo(
    () =>
      isCommunity
        ? communityTabs.map(({ value, label, Icon }, i) => {
            const badge =
              value === "mensagens"
                ? unreadMessagesCount + pendingGroupInvitesCount
                : value === "amigos"
                  ? incomingFriendsCount
                  : value === "corridas"
                    ? pendingRunInvitesCount
                    : 0;
            return {
              value: value as string,
              label,
              icon: (
                <motion.span
                  key={`comunidade-${value}`}
                  initial={{ scale: 0.72, rotate: -10, opacity: 0.2 }}
                  animate={{ scale: 1, rotate: 0, opacity: 1 }}
                  transition={{ type: "spring", stiffness: 520, damping: 28, mass: 0.5, delay: i * 0.02 }}
                  className="relative flex items-center justify-center"
                >
                  <Icon
                    className="size-[20px] transition-[stroke-width] duration-150"
                    strokeWidth={value === communitySection ? 1.7 : 1.35}
                  />
                  <TabBadge count={badge} />
                </motion.span>
              ),
            };
          })
        : tabs.map(({ to, label, Icon }, i) => {
            const badge = to === "/comunidade" ? communityBadgeCount : 0;
            return {
              value: to as string,
              label,
              icon: (
                <motion.span
                  key={`app-${to}`}
                  initial={{ scale: 0.72, rotate: 10, opacity: 0.2 }}
                  animate={{ scale: 1, rotate: 0, opacity: 1 }}
                  transition={{ type: "spring", stiffness: 520, damping: 28, mass: 0.5, delay: i * 0.02 }}
                  className="relative flex items-center justify-center"
                >
                  <Icon
                    className="size-[20px] transition-[stroke-width] duration-150"
                    strokeWidth={to === activeTab ? 1.7 : 1.35}
                  />
                  <TabBadge count={badge} />
                </motion.span>
              ),
            };
          }),
    [
      tabs,
      communityTabs,
      activeTab,
      isCommunity,
      communitySection,
      communityBadgeCount,
      unreadMessagesCount,
      pendingGroupInvitesCount,
      incomingFriendsCount,
      pendingRunInvitesCount,
    ],
  );

  const tabIndexOf = (tabEl: Element | null): number => {
    if (!tabEl || !tabEl.parentElement) return -1;
    let idx = 0;
    let el = tabEl.parentElement.firstElementChild;
    while (el) {
      if (el.getAttribute("role") === "tab") {
        if (el === tabEl) return idx;
        idx++;
      }
      el = el.nextElementSibling;
    }
    return -1;
  };

  const handleTabChange = useCallback(
    (to: string) => {
      // Click residual do toque na casinha (barra já transformada):
      // nunca deixar esse toque abrir /chat nem outra aba.
      if (Date.now() < suppressNavUntilRef.current && to !== "/scanner") return;
      if (isCommunity) {
        if (to === "voltar") {
          suppressNavUntilRef.current = Date.now() + 400;
          setOptimisticTab("/scanner");
          startTransition(() => { navigate({ to: "/scanner" }); });
        } else if (to !== communitySection) {
          startTransition(() => {
            navigate({
              to: "/comunidade",
              search: { seccao: to as "mapa" | "amigos" | "mensagens" | "corridas" },
              replace: true,
            });
          });
        }
      } else if (to === "/comunidade") {
        // 2 cliques rápidos para entrar (Zerox); 1 clique avisa.
        const now = Date.now();
        const gate = communityGateRef.current;
        if (now - gate.lastCallAt < 200) return;
        gate.lastCallAt = now;
        if (gate.firstAt && now - gate.firstAt < 900) {
          gate.firstAt = 0;
          suppressNavUntilRef.current = now + 400;
          setOptimisticTab(to);
          startTransition(() => { navigate({ to: "/comunidade" }); });
        } else {
          gate.firstAt = now;
          toast.info(t("app.tapAgainCommunity"));
        }
      } else if (to !== loc.pathname) {
        setOptimisticTab(to);
        requestAnimationFrame(() => {
          startTransition(() => { navigate({ to: to as (typeof tabs)[number]["to"] }); });
        });
      }
    },
    [isCommunity, communitySection, loc.pathname, navigate, t],
  );

  if (!loading && !user) return <Navigate to="/login" replace />;

  return (
    <div
      className={`bg-background text-foreground flex flex-col items-center font-sans tracking-tight antialiased selection:bg-primary/20 ${
        // Chat é fixed ao visualViewport (chat.tsx): o shell atrás dele não
        // pode ser mais alto que o ecrã, senão a página ganha scroll próprio
        // e o teclado empurra tudo para cima sem voltar ao sítio.
        isChatRoute ? "h-[100dvh] overflow-hidden" : "min-h-screen"
      }`}
    >
      {/* Sem véu de blur global no topo (Zerox): Início/Premium/Scan/
          Perfil sem blur. Blur só no chat, na Busca (input/categorias)
          e por baixo da barra de navegação inferior. */}
      {!isOnline && (
        <div className="fixed inset-x-0 top-0 z-[38] flex justify-center pt-[max(0.5rem,var(--safe-top,0px))] pointer-events-none">
          <p className="rounded-full bg-black px-4 py-1.5 text-[13px] font-bold text-white shadow-lg">
            {t("app.offlineBanner")}
          </p>
        </div>
      )}
      <main
        ref={mainRef}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        style={{
          paddingTop: isChatRoute ? "0px" : "max(1.75rem, var(--safe-top, 28px))",
          paddingBottom: isChatRoute
            ? "0px"
            : "calc(var(--main-padding-bottom, 120px) + var(--safe-bottom, 0px))",
        }}
        className={`relative flex flex-1 w-full flex-col bg-background ${
          isChatRoute ? "pt-0 min-h-0" : "pt-4 sm:pt-6 min-h-screen"
        }`}
      >
        <div
          className={`flex w-full flex-1 flex-col min-h-0 ${
            isChatRoute ? "px-0" : "px-5 sm:px-6 lg:px-8"
          }`}
        >
          <PageArea pathname={loc.pathname} loading={loading} />
        </div>
      </main>

      {/* Barra inferior: GlassTabBar exata da biblioteca Liquid Glass.
          Ancorada em baixo (fixed bottom + safe-area) e NUNCA se desloca
          na vertical: escondida no chat só por opacidade (sem y), e o
          agrupar do scroll é escala com origem em baixo no wrapper. */}
      <motion.nav
        initial={false}
        animate={{ opacity: isNavVisible ? 1 : 0, pointerEvents: isNavVisible ? "auto" : "none" }}
        transition={{ type: "spring", stiffness: 560, damping: 38, mass: 0.45 }}
        className="pointer-events-auto fixed inset-x-0 bottom-0 z-40 isolate mx-auto w-full max-w-[560px] touch-manipulation transform-gpu px-4"
        style={{ paddingBottom: "calc(var(--android-nav-bottom, 12px) + var(--safe-bottom, 0px))" }}
      >
        {/* Fundo + blur ATRÁS da barra, fora do wrapper que escala (não
            encolhe nem se mexe com o scrub) e a cobrir até à borda
            inferior do ecrã: mascarado em gradiente suave
            a subir um pouco acima da cápsula + fundo da página a entrar
            em gradiente até ficar sólido junto ao fundo — ao agrupar,
            arrastar a bolha ou animar, nunca aparece conteúdo por baixo
            nem ao lado da cápsula. Sem linha delimitadora. */}
        {!isChatRoute && (
          <div
            aria-hidden="true"
            data-glass-skip=""
            className="bottom-blur-veil pointer-events-none fixed inset-x-0 bottom-0 z-0 h-[calc(100px+var(--safe-bottom,0px))]"
            style={{
              backgroundImage:
                "linear-gradient(to bottom, transparent 15%, color-mix(in oklab, var(--background) 62%, transparent) 50%, var(--background) 80%, var(--background) 100%)",
            }}
          />
        )}
        {/* GlassTabBar EXATA da biblioteca Liquid Glass: cápsula de vidro
            + bolha/lente de seleção que pressiona, arrasta e encaixa
            (scanner dentro da barra, ao centro). Sem overflow/máscara
            nossa a limitar a bolha. Scroll proporcional (scrub, ver
            applyNavProgress): agrupa só-ícones a descer, expande com
            texto a subir, borda inferior sempre fixa. */}
        <div
          ref={navWrapRef}
          onPointerDownCapture={(e) => {
            navHeldRef.current = true;
            // Preload já no toque (antes do clique soltar): ganha ~100ms.
            const tabEl = (e.target as HTMLElement).closest?.("[role='tab']");
            if (tabEl) {
              const idx = tabIndexOf(tabEl);
              // Casinha (Voltar, 5.º) = SCANNER sempre.
              if (isCommunity && idx === 4) {
                e.preventDefault(); e.stopPropagation();
                casinhaDownRef.current = true;
                void prepareCamera();
                return;
              }
              const to = isCommunity ? undefined : tabs[idx]?.to;
              if (to === "/scanner") {
                void prepareCamera();
              } else if (to === "/chat") {
                import("@/components/chat-markdown").catch(() => {});
              }
              if (to && to !== loc.pathname) router.preloadRoute({ to }).catch(() => {});
            }
          }}
          onPointerUpCapture={(e) => {
            const tabEl = (e.target as HTMLElement).closest?.("[role='tab']");
            const idx = tabIndexOf(tabEl);
            if (casinhaDownRef.current || (isCommunity && idx === 4)) {
              casinhaDownRef.current = false;
              e.preventDefault(); e.stopPropagation();
              suppressNavUntilRef.current = Date.now() + 400;
              setOptimisticTab("/scanner");
              navigate({ to: "/scanner" });
            }
          }}
          onClickCapture={(e) => {
            if (Date.now() < suppressNavUntilRef.current) {
              e.preventDefault(); e.stopPropagation();
              return;
            }
            if (!isCommunity) return;
            const tabEl = (e.target as HTMLElement).closest?.("[role='tab']");
            if (tabIndexOf(tabEl) === 4) {
              e.preventDefault(); e.stopPropagation();
              suppressNavUntilRef.current = Date.now() + 400;
              setOptimisticTab("/scanner");
              navigate({ to: "/scanner" });
            }
          }}
          onFocusCapture={() => {
            // Teclado na barra: labels sempre visíveis.
            if (navProgressRef.current !== 0) {
              navProgressRef.current = 0;
              applyNavProgress(0);
            }
          }}
          className="relative z-10 origin-bottom transform-gpu"
          style={{ ["--tab-bar-accent" as string]: "#2f4a00" }}
        >
          <GlassTabBar
            aria-label={t("app.navAria")}
            solid
            lens="liquid"
            value={isCommunity ? communitySection : activeTab}
            onValueChange={handleTabChange}
            items={tabItems}
          />
        </div>
      </motion.nav>
    </div>
  );
}
