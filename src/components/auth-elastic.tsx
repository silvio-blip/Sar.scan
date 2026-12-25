import React, { useEffect, useRef, type ReactNode } from "react";
import { motion, useMotionValue, useTransform, animate } from "motion/react";
import { RefreshCw } from "lucide-react";

// Efeito elástico sem scroll nas páginas de autenticação (Zerox, 2026-12-25):
// a página tem altura fixa (h-dvh) e nunca faz scroll; ao puxar para baixo
// ou para cima ela estica com resistência e volta com spring. Puxar muito
// para baixo (além do limiar) atualiza/recarrega a página. Se o conteúdo
// não couber (ex.: formulário de email aberto em ecrã pequeno), só a área
// interna faz scroll — nunca a página. O gesto não bloqueia cliques nem
// escrita: começa apenas fora de inputs/botões/links e com movimento
// vertical claro.
const RELOAD_THRESHOLD = 90; // px de esticão (já com damping) para recarregar
const MAX_STRETCH = 150;
const DAMPING = 0.45;

function rubberBand(delta: number) {
  const sign = Math.sign(delta);
  const abs = Math.abs(delta) * DAMPING;
  return sign * (abs > MAX_STRETCH ? MAX_STRETCH + (abs - MAX_STRETCH) * 0.15 : abs);
}

export function AuthElastic({ children }: { children: ReactNode }) {
  const y = useMotionValue(0);
  const scrollRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ startY: number; active: boolean; pulling: boolean } | null>(null);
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
      !!target.closest("input, textarea, select, button, a, [data-no-elastic]");

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || isInteractive(e.target)) {
        gesture.current = null;
        return;
      }
      gesture.current = { startY: e.touches[0].clientY, active: true, pulling: false };
    };

    const onTouchMove = (e: TouchEvent) => {
      const g = gesture.current;
      if (!g?.active || e.touches.length !== 1) return;
      const delta = e.touches[0].clientY - g.startY;
      const atTop = el.scrollTop <= 0;
      const atBottom = el.scrollTop + el.clientHeight >= el.scrollHeight - 1;
      // Só estica nas extremidades; no meio, o scroll interno é normal.
      if ((delta > 0 && atTop) || (delta < 0 && atBottom)) {
        if (Math.abs(delta) > 8) g.pulling = true;
        if (g.pulling) {
          e.preventDefault(); // sem scroll/pull-refresh nativo a competir
          y.set(rubberBand(delta));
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
      if (!g?.pulling) return;
      if (y.get() >= RELOAD_THRESHOLD) {
        window.location.reload();
        return;
      }
      animate(y, 0, { type: "spring", stiffness: 260, damping: 24, mass: 0.9 });
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", endGesture, { passive: true });
    el.addEventListener("touchcancel", endGesture, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", endGesture);
      el.removeEventListener("touchcancel", endGesture);
    };
  }, [y]);

  return (
    <div className="relative h-dvh w-full overflow-hidden overscroll-none bg-black text-white">
      {/* Indicador discreto de atualizar ao puxar para baixo */}
      <motion.div
        aria-hidden="true"
        style={{ opacity: indicatorOpacity }}
        className="pointer-events-none absolute inset-x-0 top-[max(0.75rem,env(safe-area-inset-top))] z-20 flex justify-center"
      >
        <motion.span style={{ rotate: indicatorRotate }} className="text-white/70">
          <RefreshCw className="size-5" />
        </motion.span>
      </motion.div>
      <motion.div
        ref={scrollRef}
        style={{ y }}
        className="relative h-full w-full overflow-x-hidden overflow-y-auto overscroll-none [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        {children}
      </motion.div>
    </div>
  );
}
