import {
  createFileRoute,
  Outlet,
  useLocation,
  useNavigate,
  Navigate,
  useRouter,
} from "@tanstack/react-router";
import { useEffect, useMemo, useRef, useState, Suspense } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/lib/toast";
import { Camera, Search, User, Sparkles, ShoppingBag } from "lucide-react";
import { motion } from "motion/react";
import { PageElastic } from "@/components/page-elastic";
import { RoutePageSkeleton } from "@/components/page-skeleton";
import { GlassTabBar } from "@/components/liquid-glass/glass-tab-bar";
import { App } from "@capacitor/app";
import { useTranslation } from "@/lib/strings";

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
            .limit(100);
          if (cached && cached.length >= 50)
            return cached.map((c) => ({ ...c, porcao: "1 porção" }));
          const { invokeEdge } = await import("@/lib/edge-proxy.functions");
          const data: any = await invokeEdge({ name: "search-food-ai", body: { mode: "popular" } });
          return data?.alimentos ?? [];
        },
      });
    }, 1500);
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
]);

// Skeleton (regra Zerox): estrutura conhecida a carregar = skeleton com a
// estrutura REAL dessa página (RoutePageSkeleton) e shimmer a passar.
// A barra de navegação NUNCA entra em skeleton nem recarrega: é sempre a
// barra real do shell; o skeleton vive só na área da página, atrás dela.

function AppLayout() {
  const { user, profile, loading } = useAuth();
  const { t } = useTranslation();
  const loc = useLocation();
  const router = useRouter();
  const navigate = useNavigate();

  // Scanner ao centro, ícone normal como os outros; a ordem visual é também a do swipe.
  const tabs = [
    { to: "/buscar", label: t("nav.search"), Icon: Search },
    { to: "/premium", label: t("nav.shop"), Icon: ShoppingBag },
    { to: "/scanner", label: t("nav.scanner"), Icon: Camera },
    { to: "/perfil", label: t("nav.profile"), Icon: User },
    { to: "/chat", label: t("nav.chat"), Icon: Sparkles },
  ] as const;

  const mainRef = useRef<HTMLElement>(null);
  const currentTabIdx = tabs.findIndex((t) => {
    if (t.to === "/perfil") {
      return loc.pathname.startsWith("/perfil") || loc.pathname.startsWith("/diario");
    }
    return loc.pathname.startsWith(t.to);
  });
  const isTopLevel = ROOT_ALLOWED_PATHS.has(loc.pathname);
  const isChatRoute = loc.pathname.startsWith("/chat");
  // Elástico tecido em TODAS as páginas, inicial/scanner e chat incluídos
  // (Zerox): puxar por cima de cards ou fora, no topo e no fim.

  // Bottom navigation is hidden on chat page (which has its own back button)
  const isNavVisible = !isChatRoute;

  // Ondulação da barra: o oval desliza com overshoot, a secção ativa sobe
  // e fica mais cheia, as vizinhas sobem um pouco (crista da onda). A ondulação (anel a expandir) só dispara quando
  // a secção muda de facto, não no primeiro render.

  // Barra que agrupa com o scroll, PROPORCIONAL ao scroll (scrub, sem
  // gatilho liga/desliga nem histerese): o progresso p (0 expandida com
  // texto, 1 agrupada só-ícones) acumula dy/120px em cada frame — a
  // velocidade da animação é a velocidade do scroll a dividir por 120,
  // por isso scroll lento = animação lenta e fluida, e se o scroll parar
  // a meio a barra fica exatamente a meio. Sem transição CSS (atrasaria
  // o scrub), sem estado React por frame e sem reflow: listener passivo
  // + rAF (no máximo 1 leitura de scrollY por frame) e escrita direta de
  // transform/opacity nos nós já montados (ícones/labels em cache).
  // A escala é com origem em baixo (origin-bottom) e sem translateY: a
  // borda inferior da cápsula nunca se mexe — a barra nunca sobe nem
  // revela o que está por baixo ao agrupar/expandir.
  const navWrapRef = useRef<HTMLDivElement>(null);
  // Vidro da barra "live" enquanto a página rola (+350ms): sem isto a
  // fotografia WebGL ficava velha/deslocada e o texto da página aparecia
  // duplicado dentro da cápsula (Perfil/Diário no vídeo). Parado, dorme.
  const [navLive, setNavLive] = useState(false);
  const navLiveTimerRef = useRef(0);
  const navLiveRef = useRef(false);
  const navLiveTimerAtRef = useRef(0);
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
    const sx = 1 - 0.06 * p;
    const sy = 1 - 0.16 * p;
    wrap.style.transform = p === 0 ? "" : `scale3d(${sx.toFixed(4)},${sy.toFixed(4)},1)`;
    // Labels desvanecem e descem para dentro da cápsula; ícones descem
    // para o centro da barra agrupada e contra-escalam para não ficarem
    // achatados pela escala vertical do wrapper.
    const labelOpacity = Math.max(0, 1 - 1.5 * p);
    const labelTransform =
      p === 0 ? "" : `translate3d(0,${(3 * p).toFixed(2)}px,0) scale(${(1 - 0.08 * p).toFixed(4)})`;
    const iconTransform =
      p === 0
        ? ""
        : `translate3d(0,${(5 * p).toFixed(2)}px,0) scale(${((1 - 0.02 * p) / sx).toFixed(4)},${((1 - 0.02 * p) / sy).toFixed(4)})`;
    for (const label of parts.labels) {
      label.style.opacity = p === 0 ? "" : labelOpacity.toFixed(3);
      label.style.transform = labelTransform;
    }
    for (const icon of parts.icons) icon.style.transform = iconTransform;
  };
  useEffect(() => {
    // Nova secção (e chat, onde a barra está escondida) começa expandida.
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
        p += dy / 120;
        // Junto ao topo expande proporcionalmente até estar totalmente
        // expandida em y=0 (o teto y/48 nunca trava a descida: aí
        // p = y/120 fica sempre abaixo dele).
        if (y < 48) p = Math.min(p, y / 48);
        p = Math.min(1, Math.max(0, p));
      }
      p = Math.round(p * 200) / 200; // quantizado: menos escritas de style/frame, mesmo visual
      if (p !== navProgressRef.current) {
        navProgressRef.current = p;
        applyNavProgress(p);
      }
    };
    const onScroll = () => {
      // Guard: sem isto cada evento de scroll fazia setState e re-render
      // da árvore inteira da app (causa principal do scroll travado).
      if (!navLiveRef.current) { navLiveRef.current = true; setNavLive(true); }
      // Timer só reagendado 4x/s no máximo: clear/setTimeout por evento de
      // scroll (dezenas/s) era churn puro; a cauda de 1400ms mantém-se.
      const nowMs = performance.now();
      if (nowMs - navLiveTimerAtRef.current < 250) { if (!raf) raf = window.requestAnimationFrame(frame); return; }
      navLiveTimerAtRef.current = nowMs;
      window.clearTimeout(navLiveTimerRef.current);
      // Cauda longa: o settle elástico/gravidade continua ~950ms depois do
      // último scroll; desligar aos 350ms congelava a fotografia da barra
      // deslocada (texto duplicado dentro da cápsula no Premium).
      navLiveTimerRef.current = window.setTimeout(() => { navLiveRef.current = false; setNavLive(false); }, 1400);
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
    if (e.touches.length !== 1 || isChatRoute) return;
    if (document.querySelector("[role='dialog'], [data-state='open'], .fixed.inset-0")) {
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
    if (typeof window !== "undefined" && (window as any).Capacitor) {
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
    testDiv.style.bottom = "env(safe-area-inset-bottom, 0px)";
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

  useEffect(() => {
    if (!user) return;

    const requestCorePermissions = async () => {
      const isCap = typeof window !== "undefined" && (window as any).Capacitor !== undefined;
      const cap = isCap ? (window as any).Capacitor : null;

      // Só tenta registrar notificações se o utilizador ativou explicitamente
      if (localStorage.getItem("push_notifications_active") !== "true") {
        return;
      }
      if (isCap) {
        const { PushNotifications } = cap.Plugins || {};
        if (PushNotifications && typeof PushNotifications.checkPermissions === "function") {
          try {
            const check = await PushNotifications.checkPermissions();
            if (check?.receive === "granted") {
              await PushNotifications.register().catch((err: any) => {
                console.warn("[Push] FCM registration skipped:", err);
              });
            }
          } catch (err) {
            console.warn("[Push] Notificações Push não configuradas:", err);
          }
        }
      }
    };

    requestCorePermissions();
  }, [user]);

  useEffect(() => {
    const isCapacitor = typeof window !== "undefined" && (window as any).Capacitor !== undefined;
    let receivedHandle: any = null;
    let actionHandle: any = null;

    if (isCapacitor && localStorage.getItem("push_notifications_active") === "true") {
      const cap = (window as any).Capacitor;
      const { PushNotifications } = cap.Plugins || {};
      if (PushNotifications && typeof PushNotifications.addListener === "function") {
        PushNotifications.addListener("pushNotificationReceived", (notification: any) => {
          toast.message(`💬 ${notification.title || "Nova mensagem"}`, {
            description: notification.body || "Toque para visualizar",
          });
        })
          .then((h: any) => {
            receivedHandle = h;
          })
          .catch((err: any) => console.warn("[Push] listener error:", err));

        PushNotifications.addListener("pushNotificationActionPerformed", () => {
          try {
            router.navigate({ to: "/chat" });
          } catch (routeErr) {
            console.error("[Push] Erro ao redirecionar para o chat:", routeErr);
          }
        })
          .then((h: any) => {
            actionHandle = h;
          })
          .catch((err: any) => console.warn("[Push] action error:", err));
      }
    }

    return () => {
      if (receivedHandle && typeof receivedHandle.remove === "function") {
        receivedHandle.remove();
      }
      if (actionHandle && typeof actionHandle.remove === "function") {
        actionHandle.remove();
      }
    };
  }, [user, router]);

  usePrefetchPopularFoods(!!user && !!profile?.onboarding_done);

  // Prefetch em idle de TODAS as abas (uma a uma, sem competir com o
  // render/scroll): clicar numa aba já tem o chunk parseado = troca
  // instantânea. Save-data/ligação lenta: não pré-carrega nada.
  useEffect(() => {
    if (!user) return;
    const conn = (navigator as { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
    if (conn?.saveData || /(^|-)2g$/.test(conn?.effectiveType ?? "")) return;
    let cancelled = false;
    const routes = ["/buscar", "/scanner", "/chat", "/diario", "/perfil", "/premium"] as const;
    const ric = (window as any).requestIdleCallback as ((cb: () => void, o?: object) => number) | undefined;
    const idle = (fn: () => void) => (ric ? ric(fn, { timeout: 2500 }) : window.setTimeout(fn, 600));
    let i = 0;
    const next = () => {
      if (cancelled || i >= routes.length) return;
      const to = routes[i++];
      if (to !== loc.pathname)
        router.preloadRoute({ to }).catch(() => {}).finally(() => { if (!cancelled) idle(next); });
      else idle(next);
    };
    const start = idle(next);
    // Aquecer o vidro do popup (parse/compile WebGL) em idle: o 1.º modal
    // abre sem pagar esse custo no clique.
    const warm = idle(() => { import("@/components/liquid-glass/glass-popup"); import("@/components/liquid-glass/glass-layer").catch(() => {}); import("@/components/liquid-glass/glass-slide-to-confirm").catch(() => {}); import("@/components/liquid-glass/glass-button").catch(() => {}); import("@/components/glass-grow-modal").catch(() => {}); });
    return () => {
      cancelled = true;
      if (ric) { (window as any).cancelIdleCallback?.(start); (window as any).cancelIdleCallback?.(warm); }
      else { window.clearTimeout(start); window.clearTimeout(warm); }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [router, !!user]);

  // Aba otimista: a bolha move-se no clique, sem esperar pelo chunk/loader.
  const [optimisticTab, setOptimisticTab] = useState<string | null>(null);
  useEffect(() => { setOptimisticTab(null); }, [loc.pathname]);
  const tabItems = useMemo(
    () => tabs.map(({ to, label, Icon }) => ({ value: to, label, icon: <Icon className="size-[22px]" strokeWidth={2.2} /> })),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t],
  );

  if (!loading && !user) return <Navigate to="/login" />;
  if (profile && !profile.onboarding_done) return <Navigate to="/onboarding" />;

  return (
    <div
      className={`bg-background text-foreground flex flex-col items-center font-sans tracking-tight antialiased selection:bg-primary/20 ${
        // Chat é fixed ao visualViewport (chat.tsx): o shell atrás dele não
        // pode ser mais alto que o ecrã, senão a página ganha scroll próprio
        // e o teclado empurra tudo para cima sem voltar ao sítio.
        isChatRoute ? "h-[100dvh] overflow-hidden" : "min-h-screen"
      }`}
    >
      <main
        ref={mainRef}
        onTouchStart={handleTouchStart}
        onTouchEnd={handleTouchEnd}
        style={{
          paddingTop: isChatRoute ? "0px" : "max(1.75rem, env(safe-area-inset-top, 28px))",
          paddingBottom: isChatRoute
            ? "0px"
            : "max(var(--main-padding-bottom, 120px), calc(var(--main-padding-bottom, 120px) + env(safe-area-inset-bottom, 0px)))",
        }}
        className={`flex-1 w-full max-w-[500px] bg-card ${
          isChatRoute
            ? "pt-0 border-none shadow-none min-h-0"
            : "pt-4 sm:pt-6 border-x border-border shadow-xl min-h-screen"
        } relative flex flex-col`}
      >
        <div
          className={`w-full flex-1 flex flex-col min-h-0 ${isChatRoute ? "px-0" : "px-3.5 sm:px-5"}`}
        >
          {loading ? (
            /* A carregar: skeleton da página atual atrás da barra real. */
            <RoutePageSkeleton pathname={loc.pathname} />
          ) : (
            <PageElastic resetKey={loc.pathname}>
              {/* Página a carregar: skeleton da rota, não spin. */}
              <Suspense fallback={<RoutePageSkeleton pathname={loc.pathname} />}>
                <Outlet />
              </Suspense>
            </PageElastic>
          )}
        </div>
      </main>

      {/* Barra inferior: GlassTabBar exata da biblioteca Liquid Glass.
          Ancorada em baixo (fixed bottom + safe-area) e NUNCA se desloca
          na vertical: escondida no chat só por opacidade (sem y), e o
          agrupar do scroll é escala com origem em baixo no wrapper. */}
      <motion.nav
        initial={false}
        animate={{ opacity: isNavVisible ? 1 : 0, pointerEvents: isNavVisible ? "auto" : "none" }}
        transition={{ type: "spring", stiffness: 400, damping: 32, mass: 0.45 }}
        className="pointer-events-auto fixed inset-x-0 bottom-0 z-40 isolate mx-auto w-full max-w-[500px] touch-manipulation transform-gpu px-3"
        style={{ paddingBottom: "calc(var(--android-nav-bottom, 12px) + env(safe-area-inset-bottom, 0px))" }}
      >
        {/* Fundo + blur ATRÁS da barra, fora do wrapper que escala (não
            encolhe nem se mexe com o scrub) e a cobrir até à borda
            inferior do ecrã: backdrop-blur mascarado em gradiente suave
            a subir um pouco acima da cápsula + fundo da página a entrar
            em gradiente até ficar sólido junto ao fundo — ao agrupar,
            arrastar a bolha ou animar, nunca aparece conteúdo por baixo
            nem ao lado da cápsula. Sem linha delimitadora. */}
        {!isChatRoute && (
          <div
            aria-hidden="true"
            data-glass-skip=""
            className="pointer-events-none absolute inset-x-0 bottom-0 z-0 h-[calc(100%+76px)] transform-gpu backdrop-blur-[2.5px] [mask-image:linear-gradient(to_bottom,transparent_0%,rgba(0,0,0,0.3)_34%,black_56%,black_72%,rgba(0,0,0,0.25)_100%)] [-webkit-mask-image:linear-gradient(to_bottom,transparent_0%,rgba(0,0,0,0.3)_34%,black_56%,black_72%,rgba(0,0,0,0.25)_100%)]"
            style={{
              backgroundImage:
                "linear-gradient(to bottom, transparent 40%, color-mix(in oklab, var(--card) 32%, transparent) 62%, color-mix(in oklab, var(--card) 45%, transparent) 78%, color-mix(in oklab, var(--card) 18%, transparent) 100%)",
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
            const wrap = navWrapRef.current;
            if (tabEl && wrap) {
              const idx = [...wrap.querySelectorAll("[role='tab']")].indexOf(tabEl as HTMLElement);
              const to = tabs[idx]?.to;
              if (to && to !== loc.pathname) router.preloadRoute({ to }).catch(() => {});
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
          style={{ ["--tab-bar-accent" as string]: "#2E4A3B" }}
        >
          <GlassTabBar
            aria-label="Navegação"
            surface="liquid"
            lens="liquid"
            live={navLive}
            tint={0.45}
            blur={0}
            value={(optimisticTab ?? (currentTabIdx === -1 ? tabs[2].to : tabs[currentTabIdx].to)) as (typeof tabs)[number]["to"]}
            onValueChange={(to) => { if (to !== loc.pathname) { setOptimisticTab(to); navigate({ to }); } }}
            items={tabItems}
          />
        </div>
      </motion.nav>
    </div>
  );
}
