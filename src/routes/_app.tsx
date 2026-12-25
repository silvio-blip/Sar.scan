import {
  createFileRoute,
  Link,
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
import { Camera, Search, User, Sparkles, ShoppingBag, Loader2 } from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { PageElastic } from "@/components/page-elastic";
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

function AppLayout() {
  const { user, profile, loading } = useAuth();
  const { t } = useTranslation();
  const loc = useLocation();
  const router = useRouter();
  const navigate = useNavigate();

  // Scanner ao centro, destacado; a ordem visual é também a do swipe.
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
    // reserva a altura da barra + scanner elevado no fim do conteúdo.
    const root = document.documentElement;
    if (mode === "buttons") {
      root.style.setProperty("--android-bottom-offset", "8px");
      root.style.setProperty("--android-nav-bottom", "8px");
      root.style.setProperty("--main-padding-bottom", "100px");
    } else {
      root.style.setProperty("--android-bottom-offset", "14px");
      root.style.setProperty("--android-nav-bottom", "14px");
      root.style.setProperty("--main-padding-bottom", "108px");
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

  if (loading)
    return (
      <div className="min-h-screen bg-background grid place-items-center">
        <Loader2 className="size-12 animate-spin text-primary" />
      </div>
    );
  if (!user) return <Navigate to="/login" />;
  if (profile && !profile.onboarding_done) return <Navigate to="/onboarding" />;

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col items-center font-sans tracking-tight antialiased selection:bg-primary/20">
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
            ? "pt-0 border-none shadow-none"
            : "pt-4 sm:pt-6 border-x border-border shadow-xl"
        } relative min-h-screen flex flex-col`}
      >
        <div
          className={`w-full flex-1 flex flex-col min-h-0 ${isChatRoute ? "px-0" : "px-3.5 sm:px-5"}`}
        >
          <PageElastic disabled={isElasticDisabled} resetKey={loc.pathname}>
            <Suspense
              fallback={
                <div className="flex-1 grid place-items-center py-24">
                  <Loader2 className="size-8 animate-spin text-primary" />
                </div>
              }
            >
              <Outlet />
            </Suspense>
          </PageElastic>
        </div>
      </main>

      {/* Barra de navegação inferior: sólida branca, sem vidro.
          Proporção 70% branco / 20% preto / 10% verde existente (#2E4A3B):
          fundo branco, ícones+labels pretos, verde só no ativo e no
          scanner central elevado. Ancorada em baixo, alinhada com a
          coluna de 500px, safe-area no respiro inferior.
          Clicável sempre: fixed z-40 (acima do conteúdo elástico, que
          fica em z-0, e do indicador de refresh z-30 pointer-events-none;
          só diálogos z-50 a cobrem, de propósito) e pointer-events-auto
          explícito — o animate acima só o desliga no chat, onde a barra
          está escondida fora do ecrã. touch-manipulation evita o atraso
          de double-tap-zoom nos toques nas abas. */}
      <motion.nav
        initial={false}
        animate={{
          y: isNavVisible ? 0 : 160,
          opacity: isNavVisible ? 1 : 0,
          pointerEvents: isNavVisible ? "auto" : "none",
        }}
        transition={{
          type: "spring",
          stiffness: 400,
          damping: 32,
          mass: 0.45,
        }}
        className="pointer-events-auto fixed inset-x-0 bottom-0 z-40 mx-auto w-full max-w-[500px] touch-manipulation transform-gpu"
      >
        <div
          style={{
            paddingBottom:
              "calc(var(--android-nav-bottom, 12px) + env(safe-area-inset-bottom, 0px))",
          }}
          className="w-full rounded-t-[24px] border-t border-black/[0.08] bg-white text-black shadow-[0_-10px_28px_rgba(0,0,0,0.08)]"
        >
          <div className="grid w-full grid-cols-5 items-start px-2 pt-2">
            {tabs.map(({ to, Icon, label }) => {
              const active =
                loc.pathname.startsWith(to) ||
                (to === "/perfil" && loc.pathname.startsWith("/diario"));
              const isScanner = to === "/scanner";
              return (
                <Link
                  key={to}
                  to={to}
                  preload="intent"
                  onMouseEnter={() => {
                    if (to === "/buscar") router.preloadRoute({ to: "/buscar" });
                  }}
                  onTouchStart={() => {
                    if (to === "/buscar") router.preloadRoute({ to: "/buscar" });
                  }}
                  aria-label={label}
                  aria-current={active ? "page" : undefined}
                  className="group relative flex flex-col items-center gap-1 rounded-2xl px-1 py-1 outline-none transition-transform duration-150 transform-gpu active:scale-95 focus-visible:ring-2 focus-visible:ring-primary/50"
                >
                  {isScanner ? (
                    <span
                      className={`-mt-6 grid size-14 place-items-center rounded-full bg-primary text-white ring-4 ring-white transition-shadow duration-150 ${
                        active
                          ? "shadow-[0_10px_24px_rgba(46,74,59,0.45)] outline-2 outline-offset-2 outline-primary/40"
                          : "shadow-[0_8px_20px_rgba(46,74,59,0.35)] group-hover:shadow-[0_10px_24px_rgba(46,74,59,0.45)]"
                      }`}
                    >
                      <Icon className="size-6" strokeWidth={2.4} />
                    </span>
                  ) : (
                    <span className="relative grid h-7 w-12 place-items-center">
                      {active && (
                        <motion.span
                          layoutId="active-navbar-indicator"
                          className="absolute inset-0 rounded-full bg-primary/10"
                          transition={{
                            type: "spring",
                            stiffness: 460,
                            damping: 34,
                            mass: 0.4,
                          }}
                        />
                      )}
                      <Icon
                        className={`relative z-10 size-[22px] transition-colors duration-150 ${
                          active ? "text-primary" : "text-black/55 group-hover:text-black"
                        }`}
                        strokeWidth={active ? 2.6 : 2.1}
                      />
                    </span>
                  )}
                  <span
                    className={`max-w-full truncate text-[11px] leading-none transition-colors duration-150 ${
                      active
                        ? "font-semibold text-primary"
                        : isScanner
                          ? "font-semibold text-black/70"
                          : "font-medium text-black/55 group-hover:text-black"
                    }`}
                  >
                    {label}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`size-1 rounded-full transition-opacity duration-150 ${
                      active ? "bg-primary opacity-100" : "bg-transparent opacity-0"
                    }`}
                  />
                </Link>
              );
            })}
          </div>
        </div>
      </motion.nav>
    </div>
  );
}
