import { useEffect, type RefObject } from "react";

/**
 * Vida dos cards ligada ao scroll (Zerox, 2026-12-25) via
 * IntersectionObserver — NÃO animation-timeline: view().
 * Entra GRANDE e encolhe/agrupa no lugar; sai diferente
 * (encolhe por cima, volta a grande por baixo).
 *
 * Tempo real (Zerox, 2026-12-25): o foco acontece ENQUANTO rola,
 * nunca depois de deslizar e esperar.
 * - rootMargin 30% acima/abaixo: o card começa a focar ANTES de
 *   entrar no ecrã, já chega focado.
 * - Velocidade do scroll manda na duração: scroll rápido =
 *   animação rápida (130ms), scroll lento = 300ms, via
 *   --card-dur no contentor.
 * - A rolar, o stagger desaparece (--card-stagger-scale 0):
 *   nenhum card fica à espera da sua vez.
 */
export function useScrollCardLife(
  containerRef: RefObject<HTMLElement | null>,
  deps: unknown[],
) {
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      root
        .querySelectorAll(".search-card-in, .scroll-card-in")
        .forEach((el) => el.classList.add("is-in"));
      return;
    }

    // Velocidade do scroll -> duração/stagger em tempo real.
    let lastY = window.scrollY;
    let lastT = performance.now();
    let velocity = 0; // px/ms suavizada
    let settleTimer = 0;
    let raf = 0;
    let lastDur = 300;
    let lastStaggerCss = "1";
    const onScroll = () => {
      if (raf || document.hidden) return; // no máximo 1 cálculo/escrita por frame
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        const now = performance.now();
        const dt = Math.max(now - lastT, 1);
        const y = window.scrollY;
        const dy = Math.abs(y - lastY);
        lastY = y;
        lastT = now;
        if (dy === 0 && velocity < 0.01) return;
        velocity = velocity * 0.6 + (dy / dt) * 0.4;
        // 0 px/ms -> 300ms; >=2.5 px/ms (deslize rápido) -> 130ms (quantizado a cada ~40ms para evitar recalc em toda a árvore).
        const rawDur = 300 - Math.min(velocity / 2.5, 1) * 170;
        const dur = Math.round(rawDur / 40) * 40;
        if (Math.abs(dur - lastDur) >= 40) {
          lastDur = dur;
          root.style.setProperty("--card-dur", `${Math.max(130, Math.min(300, dur))}ms`);
        }
        const staggerCss = velocity > 0.15 ? "0" : "1";
        if (lastStaggerCss !== staggerCss) {
          lastStaggerCss = staggerCss;
          root.style.setProperty("--card-stagger-scale", staggerCss);
        }
        window.clearTimeout(settleTimer);
        settleTimer = window.setTimeout(() => {
          velocity = 0;
          if (lastDur !== 300) {
            lastDur = 300;
            root.style.setProperty("--card-dur", "300ms");
          }
          if (lastStaggerCss !== "1") {
            lastStaggerCss = "1";
            root.style.setProperty("--card-stagger-scale", "1");
          }
        }, 160);
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          if (entry.isIntersecting) {
            el.classList.add("is-in");
            el.classList.remove("is-out-top", "is-out-bottom");
          } else {
            el.classList.remove("is-in");
            const above = entry.boundingClientRect.top < 0;
            el.classList.toggle("is-out-top", above);
            el.classList.toggle("is-out-bottom", !above);
          }
        }
      },
      // Começa 30% de ecrã antes de aparecer: foco em tempo real,
      // sem esperar depois do deslize.
      { rootMargin: "30% 0px 30% 0px", threshold: 0 },
    );
    root
      .querySelectorAll(".search-card-in, .scroll-card-in")
      .forEach((el) => io.observe(el));
    return () => {
      io.disconnect();
      window.removeEventListener("scroll", onScroll);
      window.clearTimeout(settleTimer);
      if (raf) window.cancelAnimationFrame(raf);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
