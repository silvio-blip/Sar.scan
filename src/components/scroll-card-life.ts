import { useEffect, type RefObject } from "react";

/**
 * Vida dos cards ligada ao scroll (Zerox, 2026-12-25) via
 * IntersectionObserver — NÃO animation-timeline: view().
 * Causa do defeito anterior: view() + content-visibility:auto +
 * animation-delay inline prendia os cards (timeline deslocada, conteúdo
 * saltado fora do ecrã, scale cortado pelo overflow-hidden do contentor)
 * e a saída apagava o card ainda parcialmente visível.
 * Agora: entra GRANDE e encolhe/agrupa no lugar; sai diferente
 * (encolhe por cima, volta a grande por baixo); parcialmente no ecrã
 * fica visível esbatido (opacity .38), nunca desaparece cedo.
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
    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const el = entry.target as HTMLElement;
          if (entry.intersectionRatio > 0.12) {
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
      { threshold: [0, 0.12, 0.5] },
    );
    root
      .querySelectorAll(".search-card-in, .scroll-card-in")
      .forEach((el) => io.observe(el));
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
