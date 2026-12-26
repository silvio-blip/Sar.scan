import { useEffect, type RefObject } from "react";

/**
 * Vida dos cards SCRUBBED pelo scroll (Zerox, 2026-12-26): a animação
 * acontece conforme o utilizador rola — a posição do scroll manda,
 * não um relógio. Parar o scroll a meio deixa o card exatamente a
 * meio; rolar para trás desfaz ao contrário, frame a frame.
 *
 * Cada card: entra GRANDE (1.10, opacity .38) por baixo e encolhe/
 * agrupa para o lugar (1, opacity 1) à medida que sobe no ecrã;
 * ao sair por cima encolhe para .94 e esbate. Função contínua da
 * posição do card no viewport, escrita direta de transform/opacity
 * (sem transição CSS, sem setState), leituras de rect em lote antes
 * das escritas, no máximo 1x por frame e só com scroll/resize.
 */
export function useScrollCardLife(
  containerRef: RefObject<HTMLElement | null>,
  deps: unknown[],
) {
  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    const cards = [
      ...root.querySelectorAll<HTMLElement>(".search-card-in, .scroll-card-in"),
    ];
    if (!cards.length) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      for (const el of cards) {
        el.classList.add("is-in");
        el.style.transform = "";
        el.style.opacity = "";
      }
      return;
    }

    const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
    let raf = 0;
    const apply = () => {
      raf = 0;
      const vh = window.innerHeight || 1;
      // Leituras primeiro (lote), escritas depois: sem layout thrash.
      const rects = cards.map((el) => el.getBoundingClientRect());
      for (let i = 0; i < cards.length; i++) {
        const el = cards[i];
        const r = rects[i];
        // Longe do ecrã: estado final de entrada, sem escrever sempre.
        // Entrada: topo do card de 115% do ecrã -> 82% = progresso 0->1.
        const enter = clamp01((vh * 1.15 - r.top) / (vh * 0.33));
        // Saída por cima: fundo do card de 18% do ecrã -> -5% = 0->1.
        const exit = clamp01((vh * 0.18 - r.bottom) / (vh * 0.23));
        let scale: number;
        let opacity: number;
        if (exit > 0) {
          scale = 1 - 0.06 * exit;
          opacity = 1 - 0.62 * exit;
        } else {
          // ease-out suave sobre o progresso do scroll (continua scrub).
          const e = 1 - (1 - enter) * (1 - enter);
          scale = 1.1 - 0.1 * e;
          opacity = 0.38 + 0.62 * e;
        }
        const settled = enter >= 1 && exit === 0;
        el.classList.toggle("is-in", settled || (enter > 0.5 && exit < 0.5));
        el.classList.toggle("is-out-top", exit >= 1);
        el.classList.toggle("is-out-bottom", enter === 0);
        const transform = settled
          ? ""
          : `translate3d(0,0,0) scale3d(${scale.toFixed(4)},${scale.toFixed(4)},1)`;
        if (el.style.transform !== transform) el.style.transform = transform;
        const op = settled ? "" : opacity.toFixed(3);
        if (el.style.opacity !== op) el.style.opacity = op;
      }
    };
    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(apply);
    };
    apply();
    window.addEventListener("scroll", schedule, { passive: true, capture: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", schedule);
      if (raf) window.cancelAnimationFrame(raf);
      for (const el of cards) {
        el.style.transform = "";
        el.style.opacity = "";
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
