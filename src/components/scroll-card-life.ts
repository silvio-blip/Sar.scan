import { useEffect, type RefObject } from "react";
import { getPerfTier } from "@/lib/perf-tier";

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
    // Só os cards perto do ecrã entram no frame (IntersectionObserver com
    // margem larga): ler rect de TODOS os cards a cada frame de scroll
    // pesava em listas longas. Longe do ecrã ficam no estado final.
    const schedule = () => {
      if (!raf) raf = window.requestAnimationFrame(apply);
    };
    const near = new Set<HTMLElement>(cards);
    const io = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          if (e.isIntersecting) near.add(e.target as HTMLElement);
          else near.delete(e.target as HTMLElement);
        }
        schedule();
      },
      { rootMargin: getPerfTier() === "weak" ? "15% 0px 15% 0px" : "60% 0px 60% 0px" },
    );
    for (const el of cards) io.observe(el);
    // Geometria em cache (topo no documento + altura, via offsetTop):
    // getBoundingClientRect por card a cada frame de scroll forçava
    // layout depois das escritas de transform do frame anterior.
    // offsetTop ignora transforms (elástico/scale do card), por isso a
    // posição no documento é estável; recalcula só em resize/mudança
    // de altura da raiz (imagens/dados que chegam).
    type Geo = { top: number; height: number; state: string };
    const geo = new Map<HTMLElement, Geo>();
    const measure = () => {
      for (const el of cards) {
        let top = 0;
        let node: HTMLElement | null = el;
        while (node) { top += node.offsetTop; node = node.offsetParent as HTMLElement | null; }
        const prev = geo.get(el);
        geo.set(el, { top, height: el.offsetHeight, state: prev?.state ?? "" });
      }
    };
    measure();
    let measureRaf = 0;
    const ro = typeof ResizeObserver !== "undefined"
      ? new ResizeObserver(() => {
          if (!measureRaf) measureRaf = window.requestAnimationFrame(() => { measureRaf = 0; measure(); schedule(); });
        })
      : null;
    ro?.observe(root);
    const apply = () => {
      raf = 0;
      const vh = window.innerHeight || 1;
      const sy = window.scrollY;
      // Iterar o Set diretamente: sem array/objeto novos por frame.
      for (const el of near) {
        const g = geo.get(el);
        if (!g) continue;
        const top = g.top - sy;
        const bottom = top + g.height;
        // Entrada: topo do card de 108% do ecrã -> 82% = progresso 0->1
        // (assenta com ~21% menos rolagem; scrub direto, sem atraso).
        const enter = clamp01((vh * 1.08 - top) / (vh * 0.26));
        // Saída por cima: fundo do card de 18% do ecrã -> 0% = 0->1.
        const exit = clamp01((vh * 0.18 - bottom) / (vh * 0.18));
        let scaleX: number;
        let scaleY: number;
        let opacity: number;
        if (exit > 0) {
          // Slime a sair por cima: achata e alarga (volume conservado).
          scaleY = 1 - 0.06 * exit;
          scaleX = 1 + 0.015 * exit;
          opacity = 1 - 0.62 * exit;
        } else {
          // ease-out suave sobre o progresso do scroll (continua scrub).
          // Slime a entrar: vem esticado na vertical, assenta firme.
          const e = 1 - (1 - enter) * (1 - enter);
          scaleY = 1.07 - 0.07 * e;
          scaleX = 0.985 + 0.015 * e;
          opacity = 0.5 + 0.5 * e;
        }
        const settled = enter >= 1 && exit === 0;
        // Classes só quando o estado muda (toggle x3/card/frame pesava).
        const state = settled || (enter > 0.5 && exit < 0.5) ? "in" : exit >= 1 ? "top" : enter === 0 ? "bottom" : "mid";
        if (g.state !== state) {
          g.state = state;
          el.classList.toggle("is-in", state === "in");
          el.classList.toggle("is-out-top", state === "top");
          el.classList.toggle("is-out-bottom", state === "bottom");
        }
        const transform = settled
          ? ""
          : `translate3d(0,0,0) scale3d(${scaleX.toFixed(4)},${scaleY.toFixed(4)},1)`;
        if (el.style.transform !== transform) el.style.transform = transform;
        const op = settled ? "" : opacity.toFixed(3);
        if (el.style.opacity !== op) el.style.opacity = op;
      }
    };
    apply();
    window.addEventListener("scroll", schedule, { passive: true, capture: true });
    window.addEventListener("resize", schedule, { passive: true });
    return () => {
      io.disconnect();
      ro?.disconnect();
      if (measureRaf) window.cancelAnimationFrame(measureRaf);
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
