import React, { useEffect, useRef, useState, type ReactNode } from "react";
import { motion, useMotionValue, useTransform, animate } from "motion/react";
import { RefreshCw } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { CLOTH_SPRING, TOP_SPRING, ELASTIC_RELOAD_THRESHOLD, rubberBand, useClothTransform } from "./page-elastic";

// Efeito elástico sem scroll nas páginas de autenticação (Zerox, 2026-12-25):
// a página tem altura fixa (h-dvh) e nunca faz scroll; ao puxar para baixo
// ou para cima ela estica com resistência e volta com spring. Puxar muito
// para baixo (além do limiar) atualiza só os dados do servidor
// (sessão/perfil + queries ativas), sem refresh do navegador. Se o conteúdo
// não couber (ex.: formulário de email aberto em ecrã pequeno), só a área
// interna faz scroll — nunca a página. O gesto não bloqueia cliques nem
// escrita: só não começa em inputs/sliders/[data-no-elastic] — por cima
// de botões/links também estica (clique após arrastar é suprimido), com
// movimento vertical claro.
// Limiar e rubber-band partilhados com o PageElastic (páginas internas).
const RELOAD_THRESHOLD = ELASTIC_RELOAD_THRESHOLD;

export function AuthElastic({ children, pullRefresh = true }: { children: ReactNode; pullRefresh?: boolean }) {
  const y = useMotionValue(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ startY: number; active: boolean; pulling: boolean } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const controls = useRef<{ stop: () => void } | null>(null);
  // Clamp duro (Zerox 2026-12-27): arrastos repetidos acumulavam
  // velocidade da mola e descontrolavam o login. y nunca passa disto.
  const clampY = (v: number) => Math.max(-80, Math.min(pullRefresh ? 180 : 0, v));
  const springBack = () => {
    controls.current?.stop();
    controls.current = animate(y, 0, {
      ...(y.get() >= 0 ? TOP_SPRING : CLOTH_SPRING),
      onUpdate: (v) => y.set(clampY(v)),
      onComplete: () => y.set(0),
    });
  };
  const queryClient = useQueryClient();
  const cloth = useClothTransform(y);
  const indicatorOpacity = useTransform(y, [10, RELOAD_THRESHOLD], [0, 1]);
  const indicatorRotate = useTransform(y, [0, RELOAD_THRESHOLD], [0, 180]);

  useEffect(() => {
    // Ao atualizar, a página nunca fica cortada em cima.
    if ("scrollRestoration" in window.history) window.history.scrollRestoration = "manual";
    window.scrollTo(0, 0);
    scrollRef.current?.scrollTo(0, 0);
  }, []);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;

    const isInteractive = (target: EventTarget | null) =>
      target instanceof HTMLElement &&
      !!target.closest(
        "[role='slider'], [data-no-elastic]",
      );
    let suppressClickUntil = 0;
    const onClickCapture = (e: MouseEvent) => {
      if (Date.now() < suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || refreshingRef.current || isInteractive(e.target)) {
        gesture.current = null;
        return;
      }
      controls.current?.stop(); // agarrar a meio da mola não soma velocidade
      if (!pullRefresh && y.get() > 0) y.set(0);
      gesture.current = { startY: e.touches[0].clientY, active: true, pulling: false };
    };

    const onTouchMove = (e: TouchEvent) => {
      const g = gesture.current;
      if (!g?.active || e.touches.length !== 1) return;
      const delta = e.touches[0].clientY - g.startY;
      const atTop = el.scrollTop <= 0;
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      // Login (pullRefresh=false): sem arrastar para baixo/atualizar —
      // bloqueia só o pull-refresh nativo, sem esticar; fica só o
      // elástico subtil ao arrastar para cima já no limite (fundo).
      if (!pullRefresh && delta > 0 && atTop) { e.preventDefault(); return; }
      // Só estica nas extremidades; no meio, o scroll interno é normal.
      if ((delta > 0 && atTop) || (delta < 0 && atBottom)) {
        if (Math.abs(delta) > 8) g.pulling = true;
        if (g.pulling) {
          e.preventDefault(); // sem scroll/pull-refresh nativo a competir
          y.set(clampY(rubberBand(delta)));
        }
      } else if (g.pulling) {
        y.set(0);
        g.pulling = false;
        g.startY = e.touches[0].clientY;
      }
    };

    const endGesture = () => {
      const g = gesture.current;
      gesture.current = null;
      if (!g?.pulling) { if (y.get() !== 0) springBack(); return; }
      if (Math.abs(y.get()) > 8) suppressClickUntil = Date.now() + 350;
      if (pullRefresh && y.get() >= RELOAD_THRESHOLD) {
        // Sem reload: puxa sessão/perfil e queries ativas do servidor,
        // indicador a pulsar um instante e a página volta com spring.
        refreshingRef.current = true;
        setRefreshing(true);
        // Auth/inicial: elástico simples, SEM mão (só páginas internas).
        springBack();
        window.dispatchEvent(new Event("auth:refresh"));
        const started = Date.now();
        Promise.race([
          queryClient.invalidateQueries({ refetchType: "active" }),
          new Promise((resolve) => window.setTimeout(resolve, 8000)),
        ])
          .catch(() => {})
          .finally(() => {
            const wait = Math.max(0, 450 - (Date.now() - started));
            window.setTimeout(() => {
              refreshingRef.current = false;
              setRefreshing(false);
            }, wait);
          });
        return;
      }
      springBack();
    };

    window.addEventListener("click", onClickCapture, true);
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", endGesture, { passive: true });
    window.addEventListener("touchcancel", endGesture, { passive: true });
    return () => {
      window.removeEventListener("click", onClickCapture, true);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", endGesture);
      window.removeEventListener("touchcancel", endGesture);
    };
  }, [y, queryClient, pullRefresh]);

  return (
    <div className="relative h-dvh w-full overflow-hidden overscroll-none bg-black text-white">
      {/* Indicador discreto de atualizar ao puxar para baixo (sem ele no login) */}
      {pullRefresh && (
      <motion.div
        aria-hidden="true"
        style={{ opacity: refreshing ? 1 : indicatorOpacity }}
        className="pointer-events-none absolute inset-x-0 top-[max(0.75rem,env(safe-area-inset-top))] z-20 flex justify-center"
      >
        <motion.span style={{ rotate: indicatorRotate }} className="text-white/70">
          <RefreshCw className={`size-5 ${refreshing ? "animate-pulse motion-reduce:animate-none" : ""}`} />
        </motion.span>
      </motion.div>
      )}
      <motion.div
        ref={scrollRef}
        style={cloth}
        className="relative h-full w-full overflow-x-hidden overflow-y-auto overscroll-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </motion.div>
    </div>
  );
}
