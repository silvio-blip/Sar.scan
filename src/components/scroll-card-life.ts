import { useEffect, type RefObject } from "react";
import { getPerfTier } from "@/lib/perf-tier";

/**
 * Scroll-linked enter & exit card animations (compositor-only: transform + opacity).
 * Tracks scroll position 1:1 with zero CSS transition lag:
 * - `.search-card-in` (Search food cards): crisp, clearly visible glide-in from the
 *   bottom and graceful shrink/fade-out right beneath the sticky Search/Category bar.
 * - `.scroll-card-in` (Home / Scanner sections): softer, subtle motion matching the
 *   calm feel of Camera & Profile.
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
    const isSearchList = cards[0].classList.contains("search-card-in");
    const stickyEl = isSearchList
      ? document.querySelector<HTMLElement>("[data-elastic-sticky]")
      : null;

    let raf = 0;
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
      { rootMargin: getPerfTier() === "weak" ? "20% 0px 20% 0px" : "60% 0px 60% 0px" },
    );
    for (const el of cards) io.observe(el);

    type Geo = { top: number; height: number; state: string; isSearch: boolean };
    const geo = new Map<HTMLElement, Geo>();
    let stickyBottom = 0;

    const measure = () => {
      if (stickyEl) {
        stickyBottom = stickyEl.getBoundingClientRect().bottom;
      } else {
        stickyBottom = 0;
      }
      const sy = window.scrollY;
      // Temporarily read offsetTop without forced reflow per write:
      // offsetTop ignores CSS transforms, so positions stay rock-solid.
      for (const el of cards) {
        let top = 0;
        let node: HTMLElement | null = el;
        while (node) {
          top += node.offsetTop;
          node = node.offsetParent as HTMLElement | null;
        }
        const prev = geo.get(el);
        const h = el.offsetHeight || 76;
        // Fallback safety if nested inside a CSS-transformed ancestor where offsetParent ended early
        const docTop = Number.isFinite(top) ? top : el.getBoundingClientRect().top + sy;
        geo.set(el, {
          top: docTop,
          height: h,
          state: prev?.state ?? "",
          isSearch: el.classList.contains("search-card-in"),
        });
      }
    };

    measure();
    let measureRaf = 0;
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            if (!measureRaf) {
              measureRaf = window.requestAnimationFrame(() => {
                measureRaf = 0;
                measure();
                schedule();
              });
            }
          })
        : null;
    ro?.observe(root);
    if (stickyEl && ro) ro.observe(stickyEl);

    const apply = () => {
      raf = 0;
      const vh = window.innerHeight || 1;
      const sy = window.scrollY;
      // Dynamic top exit boundary: just below the sticky search/category bar on Search
      const topZoneEnd = stickyEl ? Math.max(stickyBottom, vh * 0.14) : vh * 0.16;
      const topZoneSpan = Math.max(84, vh * 0.13);
      // Bottom enter boundary: clear of bottom nav bar so cards animate visibly as they enter
      const bottomStart = vh * 1.02;
      const bottomSpan = Math.max(110, vh * 0.22);

      for (const el of near) {
        const g = geo.get(el);
        if (!g) continue;
        const top = g.top - sy;
        const bottom = top + g.height;

        // Enter: 0 (below bottom edge) -> 1 (settled comfortably in viewport)
        const enter = clamp01((bottomStart - top) / bottomSpan);
        // Exit: 0 (in viewport) -> 1 (gone above the sticky header / top edge)
        const exit = clamp01((topZoneEnd + 28 - bottom) / topZoneSpan);

        let scaleX: number;
        let scaleY: number;
        let translateY: number;
        let opacity: number;

        if (exit > 0) {
          // Ease-in subtly so cards start easing smoothly as they pass under the blur veil
          const ex = exit * exit * (3 - 2 * exit);
          if (g.isSearch) {
            scaleX = 1 - 0.065 * ex;
            scaleY = 1 - 0.065 * ex;
            translateY = -14 * ex;
            opacity = 1 - 0.82 * ex;
          } else {
            scaleX = 1 - 0.03 * ex;
            scaleY = 1 - 0.03 * ex;
            translateY = -8 * ex;
            opacity = 1 - 0.55 * ex;
          }
        } else {
          // Cubic ease-out so cards land with soft, velvety momentum
          const inv = 1 - enter;
          const en = 1 - inv * inv * inv;
          if (g.isSearch) {
            scaleX = 0.925 + 0.075 * en;
            scaleY = 0.925 + 0.075 * en;
            translateY = 22 * (1 - en);
            opacity = 0.16 + 0.84 * en;
          } else {
            scaleX = 0.97 + 0.03 * en;
            scaleY = 0.97 + 0.03 * en;
            translateY = 12 * (1 - en);
            opacity = 0.5 + 0.5 * en;
          }
        }

        const settled = enter >= 0.999 && exit <= 0.001;
        const state = settled
          ? "in"
          : exit >= 0.95
            ? "top"
            : enter <= 0.05
              ? "bottom"
              : "mid";
        if (g.state !== state) {
          g.state = state;
          el.classList.toggle("is-in", state === "in");
          el.classList.toggle("is-out-top", state === "top");
          el.classList.toggle("is-out-bottom", state === "bottom");
        }
        const transform = settled
          ? ""
          : `translate3d(0,${translateY.toFixed(2)}px,0) scale3d(${scaleX.toFixed(4)},${scaleY.toFixed(4)},1)`;
        if (el.style.transform !== transform) el.style.transform = transform;
        const op = settled ? "" : opacity.toFixed(3);
        if (el.style.opacity !== op) el.style.opacity = op;
      }
    };

    const onResize = () => {
      measure();
      schedule();
    };

    apply();
    window.addEventListener("scroll", schedule, { passive: true, capture: true });
    window.addEventListener("resize", onResize, { passive: true });
    return () => {
      io.disconnect();
      ro?.disconnect();
      if (measureRaf) window.cancelAnimationFrame(measureRaf);
      window.removeEventListener("scroll", schedule, { capture: true });
      window.removeEventListener("resize", onResize);
      if (raf) window.cancelAnimationFrame(raf);
      for (const el of cards) {
        el.style.transform = "";
        el.style.opacity = "";
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
}
