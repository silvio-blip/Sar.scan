import React, { useEffect, useRef, useState, type ReactNode } from "react";
import { motion, useMotionValue, useTransform, animate } from "motion/react";
import { RefreshCw } from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { RoutePageSkeleton } from "./page-skeleton";

// Efeito elástico reutilizável (Zerox, 2026-12-25), adaptado do AuthElastic:
// envolve o conteúdo scrollável das páginas internas (shell _app).
// - Puxar para baixo já no topo: estica com resistência (rubber-band);
//   além do limiar, ao largar, atualiza SÓ os dados do servidor
//   (invalidate/refetch das queries ativas + perfil), sem refresh do
//   navegador: a barra de navegação e o shell nunca recarregam.
// - Puxar para cima já no fundo: estica e volta com spring, sem atualizar.
//   Só em página realmente scrollável: em página curta (topo e fundo ao
//   mesmo tempo) puxar para cima NÃO engata nem faz preventDefault —
//   senão qualquer arrasto vertical ficava preso no elástico e bloqueava
//   o scroll/taps normais; aí só o puxar-para-baixo (refresh) engata.
// - No meio da página o scroll é o normal da janela: o elástico só entra
//   nas extremidades, incluindo quando se chega à extremidade a meio do
//   mesmo gesto (acumula só o excesso, sem salto).
// - Nunca começa em inputs/botões/links/sliders/canvas/vídeo, em diálogos
//   abertos, nem dentro de listas/áreas com scroll próprio (vertical ou
//   horizontal) — essas mantêm o scroll interno intacto. Gestos mais
//   horizontais que verticais são ignorados (swipe entre tabs do shell).
// - Sem overflow escondido a cortar: é só translateY do conteúdo, que
//   regressa sempre a 0 (spring); nunca fica preso.
// - Ao atualizar (regra skeleton vs spin): a estrutura da página já se
//   conhece, por isso mostra-se um skeleton com essa forma por cima do
//   conteúdo (que fica montado por baixo) em vez de só spin; o indicador
//   fica discreto e sem rodar, até os dados novos chegarem.
// Quem usa decide onde desligar (prop `disabled`): no shell fica desligado
// no scanner (home/câmara intocada) e no chat (scroll e composer próprios).
export const ELASTIC_RELOAD_THRESHOLD = 90; // px de esticão (já com damping) para atualizar dados
const MAX_STRETCH = 150;
const DAMPING = 0.45;
const DIRECTION_LOCK_PX = 10;

export function rubberBand(delta: number) {
  const sign = Math.sign(delta);
  const abs = Math.abs(delta) * DAMPING;
  return sign * (abs > MAX_STRETCH ? MAX_STRETCH + (abs - MAX_STRETCH) * 0.15 : abs);
}

const INTERACTIVE_SELECTOR =
  "input, textarea, select, button, a, [role='button'], [role='slider'], [role='dialog'], [role='alertdialog'], [contenteditable='true'], canvas, video, [data-no-elastic]";

type Gesture = {
  startX: number;
  startY: number;
  lastY: number;
  overscroll: number; // excesso acumulado além da extremidade (sem damping)
  dir: 1 | -1; // 1 = puxar para baixo no topo, -1 = puxar para cima no fundo
  engaged: boolean;
  cancelled: boolean;
};

export function PageElastic({
  children,
  disabled = false,
  resetKey,
  className = "w-full flex-1 flex flex-col min-h-0",
}: {
  children: ReactNode;
  disabled?: boolean;
  /** Muda a cada rota: repõe o esticão a 0 para nunca ficar preso. */
  resetKey?: string;
  className?: string;
}) {
  const y = useMotionValue(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const controls = useRef<ReturnType<typeof animate> | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const queryClient = useQueryClient();
  // Geração do refresh: mudar de rota/desmontar invalida o refresh em
  // curso para ele nunca esconder o skeleton de outra página.
  const refreshGen = useRef(0);

  const indicatorOpacity = useTransform(y, [10, ELASTIC_RELOAD_THRESHOLD], [0, 1]);
  const indicatorRotate = useTransform(y, [0, ELASTIC_RELOAD_THRESHOLD], [0, 180]);
  const indicatorScale = useTransform(y, [0, ELASTIC_RELOAD_THRESHOLD], [0.7, 1]);
  const indicatorY = useTransform(y, (v) => Math.max(0, v) * 0.45);

  // Nova rota: nunca herdar esticão/gesto da página anterior.
  useEffect(() => {
    gesture.current = null;
    controls.current?.stop();
    refreshGen.current++;
    y.set(0);
    refreshingRef.current = false;
    setRefreshing(false);
  }, [resetKey, y]);

  useEffect(
    () => () => {
      refreshGen.current++;
    },
    [],
  );

  useEffect(() => {
    if (disabled) return;
    const el = wrapRef.current;
    if (!el) return;

    // Sem pull-to-refresh/overscroll nativo a competir com o elástico.
    const html = document.documentElement;
    const body = document.body;
    const prevHtml = html.style.overscrollBehaviorY;
    const prevBody = body.style.overscrollBehaviorY;
    html.style.overscrollBehaviorY = "none";
    body.style.overscrollBehaviorY = "none";

    const startsBlocked = (target: EventTarget | null) => {
      if (document.querySelector("[role='dialog'][data-state='open'], [role='alertdialog'][data-state='open']"))
        return true;
      const start = target instanceof Element ? target : null;
      if (!start) return false;
      // Interativo dentro do wrapper: um único closest() nativo em vez de
      // matches() em cada ancestral (o contains() exclui ancestrais acima
      // do wrapper, como antes o ciclo parava em `el`).
      const interactive = start.closest(INTERACTIVE_SELECTOR);
      if (interactive && el.contains(interactive)) return true;
      let node: Element | null = start;
      while (node && node !== el) {
        // Área com scroll próprio (lista, chat, carrossel): não interferir.
        // Dimensões primeiro: só quem realmente transborda paga o
        // getComputedStyle (caro, força cálculo de estilo) — a maioria
        // dos ancestrais de um toque não transborda e salta essa chamada.
        if (node instanceof HTMLElement) {
          const overflowsY = node.scrollHeight > node.clientHeight + 4;
          const overflowsX = node.scrollWidth > node.clientWidth + 4;
          if (overflowsY || overflowsX) {
            const style = window.getComputedStyle(node);
            const scrollsY =
              overflowsY && (style.overflowY === "auto" || style.overflowY === "scroll");
            const scrollsX =
              overflowsX && (style.overflowX === "auto" || style.overflowX === "scroll");
            if (scrollsY || scrollsX) return true;
          }
        }
        node = node.parentElement;
      }
      return false;
    };

    const atTop = () => window.scrollY <= 0;
    const atBottom = () =>
      window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
    // Página realmente scrollável (mais alta que o ecrã além da tolerância
    // do atBottom). Em página curta atTop() e atBottom() são ambos true.
    const pageScrollable = () =>
      document.documentElement.scrollHeight > window.innerHeight + 2;

    const onTouchStart = (e: TouchEvent) => {
      if (e.touches.length !== 1 || refreshingRef.current || startsBlocked(e.target)) {
        gesture.current = null;
        return;
      }
      controls.current?.stop();
      gesture.current = {
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        lastY: e.touches[0].clientY,
        overscroll: 0,
        dir: 1,
        engaged: false,
        cancelled: false,
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      const g = gesture.current;
      if (!g || g.cancelled || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const increment = touch.clientY - g.lastY;
      g.lastY = touch.clientY;

      if (!g.engaged) {
        const dx = touch.clientX - g.startX;
        const dy = touch.clientY - g.startY;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < DIRECTION_LOCK_PX) return;
        if (Math.abs(dx) > Math.abs(dy) * 1.2) {
          g.cancelled = true; // gesto horizontal: é do swipe entre tabs
          return;
        }
        // Só entra na extremidade e na direção para fora dela; no meio,
        // continua a acompanhar para poder entrar ao chegar ao topo/fundo.
        // Puxar para cima só engata se a página for realmente scrollável:
        // em página curta (atTop e atBottom ao mesmo tempo) esse gesto é
        // scroll/tap normal e nunca pode levar preventDefault — só o
        // puxar-para-baixo no topo (refresh) engata aí.
        if (
          !(
            (increment > 0 && atTop()) ||
            (increment < 0 && atBottom() && pageScrollable())
          )
        )
          return;
        g.engaged = true;
        g.dir = increment > 0 ? 1 : -1;
        g.overscroll = increment;
      } else {
        g.overscroll += increment;
        if (g.overscroll * g.dir <= 0) {
          // Empurrou de volta para lá da origem: devolve o scroll à página
          // (só reentra na outra extremidade se ela engatar pelas regras
          // acima — em página curta, puxar para cima nunca reentra).
          g.engaged = false;
          g.overscroll = 0;
          g.startX = touch.clientX;
          g.startY = touch.clientY;
          y.set(0);
          return;
        }
      }

      e.preventDefault(); // sem scroll/pull-refresh nativo enquanto estica
      y.set(rubberBand(g.overscroll));
    };

    const endGesture = (allowRefresh: boolean) => {
      const g = gesture.current;
      gesture.current = null;
      if (!g?.engaged) return;
      if (allowRefresh && y.get() >= ELASTIC_RELOAD_THRESHOLD) {
        refreshingRef.current = true;
        setRefreshing(true);
        const gen = ++refreshGen.current;
        // O skeleton é o feedback: o conteúdo assenta de volta a 0 para o
        // skeleton alinhar com o topo da página, em vez de ficar pendurado
        // a mostrar um spinner. A barra de navegação fica intacta: nada
        // recarrega, só os dados vêm do servidor.
        controls.current = animate(y, 0, { type: "spring", stiffness: 260, damping: 24, mass: 0.9 });
        const started = Date.now();
        // Perfil/assinatura (auth-context) + todas as queries ativas da
        // página atual. Teto de espera: rede lenta/offline nunca deixa a
        // página presa no skeleton.
        window.dispatchEvent(new Event("auth:refresh"));
        Promise.race([
          queryClient.invalidateQueries({ refetchType: "active" }),
          new Promise((resolve) => window.setTimeout(resolve, 8000)),
        ])
          .catch(() => {})
          .finally(() => {
            // Skeleton visível um instante mínimo para não piscar.
            const wait = Math.max(0, 450 - (Date.now() - started));
            window.setTimeout(() => {
              if (refreshGen.current !== gen) return;
              refreshingRef.current = false;
              setRefreshing(false);
            }, wait);
          });
        return;
      }
      controls.current = animate(y, 0, { type: "spring", stiffness: 260, damping: 24, mass: 0.9 });
    };
    const onTouchEnd = () => endGesture(true);
    const onTouchCancel = () => endGesture(false);

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: false });
    el.addEventListener("touchend", onTouchEnd, { passive: true });
    el.addEventListener("touchcancel", onTouchCancel, { passive: true });
    return () => {
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", onTouchEnd);
      el.removeEventListener("touchcancel", onTouchCancel);
      html.style.overscrollBehaviorY = prevHtml;
      body.style.overscrollBehaviorY = prevBody;
    };
  }, [disabled, y, queryClient]);

  // Desligado (scanner/chat): conteúdo exatamente como estava, sem wrapper.
  if (disabled) return <>{children}</>;

  return (
    <>
      {/* Indicador do gesto: aparece ao puxar para baixo, roda e cresce até
          ao limiar. Ao atualizar não roda (sem spin): quem mostra o
          carregamento é o skeleton, o indicador fica só discreto a pulsar. */}
      <motion.div
        aria-hidden="true"
        style={{ opacity: refreshing ? 1 : indicatorOpacity, x: "-50%", y: indicatorY }}
        className="pointer-events-none fixed left-1/2 top-[max(0.75rem,env(safe-area-inset-top))] z-30"
      >
        <motion.span
          style={{ rotate: refreshing ? 0 : indicatorRotate, scale: indicatorScale }}
          className="grid size-10 place-items-center rounded-full border border-black/[0.06] bg-white text-primary shadow-[0_8px_20px_rgba(0,0,0,0.14)]"
        >
          <RefreshCw
            className={`size-5 ${refreshing ? "animate-pulse motion-reduce:animate-none" : ""}`}
            strokeWidth={2.4}
          />
        </motion.span>
      </motion.div>
      {/* relative z-0: o conteúdo esticado (translateY) fica sempre abaixo
          da barra de navegação inferior (fixed z-40 no shell) e nunca a
          cobre nem lhe rouba toques, mesmo puxado para baixo. */}
      <motion.div ref={wrapRef} style={{ y }} className={`relative z-0 ${className}`}>
        {children}
        {/* Skeleton da atualização: por cima do conteúdo (que continua
            montado e com o estado intacto por baixo), só até à altura do
            ecrã, sem bloquear toques/scroll nem criar overflow — a página
            nunca fica presa nem salta de layout. */}
        {refreshing && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.18, ease: "easeOut" }}
            className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[min(100%,100dvh)] overflow-hidden bg-white/[0.92] backdrop-blur-[3px]"
          >
            <RoutePageSkeleton pathname={resetKey} className="h-full" />
          </motion.div>
        )}
      </motion.div>
    </>
  );
}
