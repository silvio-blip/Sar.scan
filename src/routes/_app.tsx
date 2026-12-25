import {
  createFileRoute,
  Outlet,
  useLocation,
  useNavigate,
  Navigate,
  useRouter,
} from "@tanstack/react-router";
import { useEffect, useState, useRef, Suspense } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { Camera, Search, User, Sparkles, ShoppingBag } from "lucide-react";
import { motion } from "motion/react";
import { PageElastic } from "@/components/page-elastic";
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
          const { data } = await supabase.functions.invoke("search-food-ai", {
            body: { mode: "popular" },
          });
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

/**
 * Skeletons (regra Zerox): estrutura conhecida a carregar = skeleton com a
 * mesma estrutura, nunca spin. Spin/indicador próprio só quando não se sabe
 * o que vem a seguir (ex.: resposta da IA a gerar, no chat).
 * Só opacity (animate-pulse), paleta branco/preto/verde, sem vidro pesado.
 */
function PageSkeleton() {
  return (
    <div aria-busy="true" className="w-full animate-pulse space-y-4 py-2 motion-reduce:animate-none">
      <div className="h-8 w-2/5 rounded-full bg-black/[0.08]" />
      <div className="h-4 w-3/5 rounded-full bg-black/[0.06]" />
      <div className="h-44 w-full rounded-[28px] border border-black/[0.06] bg-primary/[0.07]" />
      <div className="grid grid-cols-2 gap-3">
        <div className="h-32 rounded-[24px] border border-black/[0.06] bg-black/[0.04]" />
        <div className="h-32 rounded-[24px] border border-black/[0.06] bg-black/[0.04]" />
      </div>
      <div className="space-y-3">
        <div className="h-16 w-full rounded-[24px] border border-black/[0.06] bg-black/[0.04]" />
        <div className="h-16 w-full rounded-[24px] border border-black/[0.06] bg-black/[0.04]" />
      </div>
    </div>
  );
}

function AppShellSkeleton() {
  return (
    <div
      aria-busy="true"
      className="flex min-h-[100dvh] flex-col items-center bg-background font-sans"
    >
      <main className="relative flex w-full max-w-[500px] flex-1 flex-col border-x border-border bg-card px-3.5 pt-[max(1.75rem,env(safe-area-inset-top,28px))] shadow-xl sm:px-5">
        <PageSkeleton />
      </main>
      {/* Barra inferior com a mesma estrutura da real (scanner dentro dela). */}
      <div
        aria-hidden="true"
        className="fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-[500px]"
      >
        <div
          style={{
            paddingBottom:
              "calc(var(--android-nav-bottom, 12px) + env(safe-area-inset-bottom, 0px))",
          }}
          className="w-full rounded-t-[24px] border-t border-black/[0.08] bg-white shadow-[0_-10px_28px_rgba(0,0,0,0.08)]"
        >
          <div className="grid w-full animate-pulse grid-cols-5 items-start px-2 pt-2 motion-reduce:animate-none">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="flex flex-col items-center gap-1 px-1 py-1">
                <span className="grid h-7 w-12 place-items-center">
                  <span className="size-[22px] rounded-full bg-black/[0.08]" />
                </span>
                <span className="h-2.5 w-10 rounded-full bg-black/[0.08]" />
                <span className="size-1" />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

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
  const isScannerRoute = loc.pathname.startsWith("/scanner");
  // Elástico nas páginas internas, exceto scanner (home/câmara intocada)
  // e chat (scroll interno e composer próprios, quebraria com o gesto).
  const isElasticDisabled = isScannerRoute || isChatRoute;

  // Bottom navigation is hidden on chat page (which has its own back button)
  const isNavVisible = !isChatRoute;

  // Ondulação da barra: o oval desliza com overshoot, a secção ativa sobe
  // e fica mais cheia, as vizinhas sobem um pouco (crista da onda). A ondulação (anel a expandir) só dispara quando
  // a secção muda de facto, não no primeiro render.

  // Barra que agrupa com o scroll: a descer na página (conteúdo a subir)
  // encolhe e mostra só ícones; a voltar para cima ou no topo, os ícones
  // encolhem um pouco e os labels voltam. Listener passivo + rAF (no
  // máximo 1 leitura de scrollY por frame) e limiar com histerese
  // (descer 28px agrupa, subir 18px expande, topo expande sempre) para
  // não piscar. Estado só muda quando o modo muda; a animação é CSS
  // (height da grelha + transform/opacity de ícones/labels).
  const [navCompact, setNavCompact] = useState(false);
  const navCompactRef = useRef(false);
  const setNavCompactMode = (compact: boolean) => {
    if (navCompactRef.current === compact) return;
    navCompactRef.current = compact;
    setNavCompact(compact);
  };
  useEffect(() => {
    // Nova secção começa expandida (topo ou scroll restaurado).
    setNavCompactMode(false);
    let anchorY = -1;
    let raf = 0;
    const onScroll = () => {
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        const y = Math.max(0, window.scrollY);
        if (anchorY < 0) {
          anchorY = y;
        } else if (y <= 24) {
          anchorY = y;
          setNavCompactMode(false);
        } else if (y - anchorY > 28) {
          anchorY = y;
          // Nunca agrupar a meio do arrasto da bolha.
          setNavCompactMode(true);
        } else if (anchorY - y > 18) {
          anchorY = y;
          setNavCompactMode(false);
        }
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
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

  useEffect(() => {
    const t = setTimeout(() => {
      router.preloadRoute({ to: "/buscar" }).catch(() => {});
    }, 200);
    return () => clearTimeout(t);
  }, [router]);

  // Estrutura do shell é conhecida: skeleton, não spin.
  if (loading) return <AppShellSkeleton />;
  if (!user) return <Navigate to="/login" />;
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
          <PageElastic disabled={isElasticDisabled} resetKey={loc.pathname}>
            {/* Página a carregar: estrutura conhecida = skeleton, não spin. */}
            <Suspense fallback={<PageSkeleton />}>
              <Outlet />
            </Suspense>
          </PageElastic>
        </div>
      </main>

      {/* Barra inferior: GlassTabBar exata da biblioteca Liquid Glass. */}
      <motion.nav
        initial={false}
        animate={{ y: isNavVisible ? 0 : 160, opacity: isNavVisible ? 1 : 0, pointerEvents: isNavVisible ? "auto" : "none" }}
        transition={{ type: "spring", stiffness: 400, damping: 32, mass: 0.45 }}
        className="pointer-events-auto fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-[500px] touch-manipulation transform-gpu px-3"
        style={{ paddingBottom: "calc(var(--android-nav-bottom, 12px) + env(safe-area-inset-bottom, 0px))" }}
      >
        {/* Blur ATRÁS da barra, a subir um pouco acima dela: só
            backdrop-blur mascarado em gradiente suave (sem fundo/cor,
            sem linha delimitadora) — funciona igual em fundo preto. */}
        {!isChatRoute && (
          <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 bottom-0 -z-10 h-[calc(100%+56px)] transform-gpu backdrop-blur-[6px] [mask-image:linear-gradient(to_bottom,transparent_0%,rgba(0,0,0,0.35)_38%,black_72%,black_100%)] [-webkit-mask-image:linear-gradient(to_bottom,transparent_0%,rgba(0,0,0,0.35)_38%,black_72%,black_100%)]" />
        )}
        {/* GlassTabBar EXATA da biblioteca Liquid Glass: cápsula de vidro
            + bolha/lente de seleção que pressiona, arrasta e encaixa.
            Sem overflow/máscara nossa a limitar a bolha. Scroll: agrupa
            (encolhe, labels desvanecem) a descer; expande a subir. */}
        <div className={`origin-bottom transition-[transform] duration-[450ms] ease-[cubic-bezier(0.32,0.72,0,1)] transform-gpu motion-reduce:transition-none [&_[role=tab]>span:last-child]:transition-[opacity,transform] [&_[role=tab]>span:last-child]:duration-[450ms] [&_[role=tab]>span:last-child]:ease-[cubic-bezier(0.32,0.72,0,1)] ${navCompact ? "scale-[0.94] translate-y-1 [&_[role=tab]>span:last-child]:opacity-0 [&_[role=tab]>span:last-child]:translate-y-1" : "scale-100 translate-y-0"}`} style={{ ["--tab-bar-accent" as string]: "#2E4A3B" }}>
          <GlassTabBar
            aria-label="Navegação"
            surface="liquid"
            lens="liquid"
            tint={0.72}
            blur={6}
            value={currentTabIdx === -1 ? tabs[2].to : tabs[currentTabIdx].to}
            onValueChange={(to) => { if (to !== loc.pathname) navigate({ to }); }}
            items={tabs.map(({ to, label, Icon }) => ({ value: to, label, icon: <Icon className="size-[22px]" strokeWidth={2.2} /> }))}
          />
        </div>
      </motion.nav>
    </div>
  );
}
