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
import { Camera, Search, User, Sparkles, ShoppingBag } from "lucide-react";
import { motion, useReducedMotion } from "motion/react";
import { PageElastic } from "@/components/page-elastic";
import { GlassCard } from "@/components/liquid-glass";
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
  const reduceMotion = useReducedMotion();
  const prevTabIdxRef = useRef(currentTabIdx);
  const tabJustChanged = prevTabIdxRef.current !== currentTabIdx;
  useEffect(() => {
    prevTabIdxRef.current = currentTabIdx;
  }, [currentTabIdx]);

  // Bolha/oval arrastável entre secções: pressionar e arrastar (dedo ou
  // rato) faz o oval seguir o ponteiro só com transform escrito direto no
  // DOM (zero re-render por movimento; estado só muda quando a secção mais
  // próxima muda, para a crista da onda acompanhar). Ao largar, encaixa na
  // secção mais próxima (transição transform com overshoot) e navega.
  // Toque simples não passa o limiar e navega pelo Link como antes.
  // A geometria é lida uma vez no pointerdown; no move não há layout.
  const navGridRef = useRef<HTMLDivElement>(null);
  const navOvalRef = useRef<HTMLSpanElement>(null);
  const navDragRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    firstCenter: number;
    colW: number;
    grabOffset: number;
    dragging: boolean;
    cancelled: boolean;
  } | null>(null);
  const navPreviewRef = useRef<number | null>(null);
  const suppressNavClickRef = useRef(false);
  const [dragPreviewIdx, setDragPreviewIdx] = useState<number | null>(null);
  const effectiveTabIdx = dragPreviewIdx ?? currentTabIdx;
  // Oval base na 1.ª coluna: cada secção = largura do oval + 4px de respiro.
  const ovalTransform = (idx: number) =>
    `translate3d(calc(${idx * 100}% + ${idx * 4}px), 0, 0)`;

  const onNavPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isNavVisible || currentTabIdx === -1 || navDragRef.current) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const grid = navGridRef.current;
    if (!grid) return;
    const rect = grid.getBoundingClientRect();
    const colW = (rect.width - 16) / tabs.length; // px-2 dos dois lados
    if (colW <= 0) return;
    const firstCenter = rect.left + 8 + colW / 2;
    const startIdx = Math.min(
      tabs.length - 1,
      Math.max(0, Math.round((e.clientX - firstCenter) / colW)),
    );
    navDragRef.current = {
      pointerId: e.pointerId,
      startX: e.clientX,
      startY: e.clientY,
      firstCenter,
      colW,
      // Desvio dentro da secção pressionada: ao arrastar, o oval encaixa
      // nessa secção e segue o dedo sem salto relativo a ele.
      grabOffset: e.clientX - (firstCenter + startIdx * colW),
      dragging: false,
      cancelled: false,
    };
  };

  const onNavPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const drag = navDragRef.current;
    if (!drag || e.pointerId !== drag.pointerId || drag.cancelled) return;
    const dx = e.clientX - drag.startX;
    const dy = e.clientY - drag.startY;
    if (!drag.dragging) {
      if (Math.abs(dx) <= 8) {
        // Gesto vertical na barra: não arrasta nem navega ao largar.
        if (Math.abs(dy) > 12) {
          drag.cancelled = true;
          suppressNavClickRef.current = true;
        }
        return;
      }
      if (Math.abs(dx) <= Math.abs(dy)) {
        drag.cancelled = true;
        suppressNavClickRef.current = true;
        return;
      }
      drag.dragging = true;
      suppressNavClickRef.current = true;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // sem captura: o clique continua suprimido pelo ref
      }
      const oval = navOvalRef.current;
      if (oval) {
        oval.style.transition = "none";
        oval.style.willChange = "transform";
      }
    }
    e.preventDefault();
    const lastCenter = drag.firstCenter + (tabs.length - 1) * drag.colW;
    const center = Math.min(
      lastCenter,
      Math.max(drag.firstCenter, e.clientX - drag.grabOffset),
    );
    const oval = navOvalRef.current;
    if (oval) {
      oval.style.transform = `translate3d(${center - drag.firstCenter}px, 0, 0) scale(1.05)`;
    }
    const nearest = Math.round((center - drag.firstCenter) / drag.colW);
    if (nearest !== navPreviewRef.current) {
      navPreviewRef.current = nearest;
      setDragPreviewIdx(nearest);
      router.preloadRoute({ to: tabs[nearest].to }).catch(() => {});
    }
  };

  const endNavDrag = (e: React.PointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const drag = navDragRef.current;
    if (!drag || e.pointerId !== drag.pointerId) return;
    navDragRef.current = null;
    navPreviewRef.current = null;
    setDragPreviewIdx(null);
    if (!drag.dragging) {
      // Toque simples: o Link navega como antes. Se foi gesto vertical
      // cancelado, o clique é suprimido e o ref liberta logo a seguir.
      if (suppressNavClickRef.current) {
        window.setTimeout(() => {
          suppressNavClickRef.current = false;
        }, 80);
      }
      return;
    }
    const lastCenter = drag.firstCenter + (tabs.length - 1) * drag.colW;
    const center = Math.min(
      lastCenter,
      Math.max(drag.firstCenter, e.clientX - drag.grabOffset),
    );
    const nearest = cancelled
      ? currentTabIdx
      : Math.round((center - drag.firstCenter) / drag.colW);
    const oval = navOvalRef.current;
    if (oval) {
      // Repor a transição antes do transform final: encaixe com overshoot
      // a partir de onde o dedo largou. O style prop do React tem o mesmo
      // valor final quando a rota muda, por isso não há salto.
      oval.style.transition = "";
      oval.style.willChange = "";
      oval.style.transform = ovalTransform(nearest);
    }
    window.setTimeout(() => {
      suppressNavClickRef.current = false;
    }, 80);
    if (!cancelled && nearest !== currentTabIdx) {
      navigate({ to: tabs[nearest].to });
    }
  };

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
          if (!navDragRef.current?.dragging) setNavCompactMode(true);
        } else if (anchorY - y > 18) {
          anchorY = y;
          if (!navDragRef.current?.dragging) setNavCompactMode(false);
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

      {/* Barra de navegação inferior em Liquid Glass real (biblioteca
          liquid-glass): UMA só superfície GlassCard para a barra inteira
          (nada de uma instância por aba, para não travar), live desligado.
          Proporção 70% branco / 20% preto / 10% verde existente (#2E4A3B):
          vidro branco translúcido, ícones+labels pretos, verde só no oval
          e no ícone/label ativos (scanner incluído, sem círculo atrás).
          A descer na página agrupa (só ícones), a subir/no topo expande.
          Ancorada em baixo, alinhada
          com a coluna de 500px, safe-area no respiro inferior.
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
        {/* Desfoque subtil em gradiente na borda superior: o conteúdo que
            passa por baixo da barra desfoca e clareia (branco 70%) ao
            aproximar-se, sem faixa dura. Backdrop blur leve (5px) mascarado
            a desvanecer para cima; fora do chat (barra escondida, zero
            custo) e pointer-events-none (nunca bloqueia toques). */}
        {!isChatRoute && (
          <div
            aria-hidden="true"
            style={{
              backdropFilter: "blur(5px)",
              WebkitBackdropFilter: "blur(5px)",
              maskImage: "linear-gradient(to top, black 0%, transparent 100%)",
              WebkitMaskImage:
                "linear-gradient(to top, black 0%, transparent 100%)",
            }}
            className="pointer-events-none absolute inset-x-0 -top-10 h-10 bg-gradient-to-t from-white/45 via-white/15 to-transparent"
          />
        )}
        <GlassCard
          surface="liquid"
          tint={0.72}
          blur={6}
          style={{
            paddingBottom:
              "calc(var(--android-nav-bottom, 12px) + env(safe-area-inset-bottom, 0px))",
          }}
          className="w-full max-w-full overflow-hidden rounded-t-[24px] rounded-b-none border-t border-black/[0.08] text-black shadow-[0_-10px_28px_rgba(0,0,0,0.08)]"
        >
          <div
            ref={navGridRef}
            onPointerDown={onNavPointerDown}
            onPointerMove={onNavPointerMove}
            onPointerUp={(e) => endNavDrag(e, false)}
            onPointerCancel={(e) => endNavDrag(e, true)}
            onClickCapture={(e) => {
              if (suppressNavClickRef.current) {
                e.preventDefault();
                e.stopPropagation();
                suppressNavClickRef.current = false;
              }
            }}
            onDragStart={(e) => e.preventDefault()}
            className={`relative z-10 grid w-full touch-none grid-cols-5 items-start px-2 pt-2 select-none transition-[height] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] [-webkit-tap-highlight-color:transparent] motion-reduce:transition-none ${
              navCompact ? "h-11" : "h-[67px]"
            }`}
          >
            {/* Oval do ativo, único para a barra: zona mais cheia atrás de
                ícone+label. Desliza com overshoot ao mudar de secção e é
                arrastável entre secções (transform direto no DOM durante
                o arrasto, encaixe na mais próxima ao largar). Igual em
                todas as secções, scanner incluído. O anel expande e
                desvanece uma vez ao mudar de secção (ondulação). */}
            {currentTabIdx !== -1 && (
              <span
                ref={navOvalRef}
                aria-hidden="true"
                style={{ transform: ovalTransform(currentTabIdx) }}
                className={`pointer-events-none absolute top-2 bottom-0 left-[10px] z-0 w-[calc((100%-16px)/5-4px)] rounded-full ring-1 transition-transform duration-[380ms] ease-[cubic-bezier(0.34,1.35,0.64,1)] transform-gpu motion-reduce:transition-none ${
                  dragPreviewIdx !== null
                    ? "bg-primary/[0.14] ring-primary/25"
                    : "bg-primary/10 ring-primary/15"
                }`}
              >
                {tabJustChanged && !reduceMotion && (
                  <motion.span
                    aria-hidden="true"
                    key={loc.pathname}
                    initial={{ scale: 0.82, opacity: 0.45 }}
                    animate={{ scale: 1.14, opacity: 0 }}
                    transition={{ duration: 0.55, ease: "easeOut" }}
                    className="pointer-events-none absolute inset-0 rounded-full border border-primary/35"
                  />
                )}
              </span>
            )}
            {tabs.map(({ to, Icon, label }, idx) => {
              const active =
                loc.pathname.startsWith(to) ||
                (to === "/perfil" && loc.pathname.startsWith("/diario"));
              // Crista da onda: ativa sobe e enche, vizinhas sobem um
              // bocadinho, resto fica. Só transform/opacity, com overshoot
              // suave (cubic-bezier elástico) — só transform/opacity nas
              // abas; o vidro é a única superfície GlassCard da barra.
              const highlighted = idx === effectiveTabIdx;
              const distance =
                effectiveTabIdx === -1 ? 99 : Math.abs(idx - effectiveTabIdx);
              const lift =
                distance === 0
                  ? "-translate-y-[3px] scale-110"
                  : distance === 1
                    ? "-translate-y-px scale-[1.04]"
                    : "translate-y-0 scale-100";
              const liftTransition =
                "transition-[transform,translate,scale,box-shadow] duration-300 ease-[cubic-bezier(0.34,1.56,0.64,1)] transform-gpu motion-reduce:transition-none";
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
                  className={`group relative z-10 flex flex-col items-center gap-1 rounded-2xl px-1 py-1 outline-none transition-transform duration-150 transform-gpu focus-visible:ring-2 focus-visible:ring-primary/50 ${
                    dragPreviewIdx !== null ? "" : "active:scale-95"
                  }`}
                >
                  <span
                    className={`relative z-10 grid h-7 w-12 place-items-center ${liftTransition} ${lift}`}
                  >
                    <Icon
                      className={`block size-[22px] transition-[color,transform,translate,scale] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] transform-gpu motion-reduce:transition-none ${
                        navCompact ? "scale-110" : "scale-100"
                      } ${
                        highlighted ? "text-primary" : "text-black/55 group-hover:text-black"
                      }`}
                      strokeWidth={highlighted ? 2.6 : 2.1}
                    />
                  </span>
                  <span
                    aria-hidden={navCompact || undefined}
                    className={`relative z-10 max-w-full truncate text-[11px] leading-none transition-[color,transform,translate,scale,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] transform-gpu motion-reduce:transition-none ${
                      navCompact
                        ? "translate-y-1.5 scale-95 opacity-0"
                        : highlighted
                          ? "-translate-y-px scale-105 opacity-100"
                          : "translate-y-0 scale-100 opacity-100"
                    } ${
                      highlighted
                        ? "font-semibold text-primary"
                        : "font-medium text-black/55 group-hover:text-black"
                    }`}
                  >
                    {label}
                  </span>
                  <span
                    aria-hidden="true"
                    className={`relative z-10 size-1 rounded-full transition-[transform,translate,scale,opacity] duration-300 ease-[cubic-bezier(0.32,0.72,0,1)] transform-gpu motion-reduce:transition-none ${
                      navCompact
                        ? "translate-y-1.5 opacity-0"
                        : highlighted
                          ? "translate-y-0 bg-primary opacity-100"
                          : "translate-y-0 bg-transparent opacity-0"
                    }`}
                  />
                </Link>
              );
            })}
          </div>
        </GlassCard>
      </motion.nav>
    </div>
  );
}
