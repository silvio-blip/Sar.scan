import { sweepPage } from "@/components/liquid-glass/glass-sweep";

/** Confirmação líquida: onda sai do botão focado e consome a tela uma vez. Só sucesso. */
export function sweepSuccess() {
  try {
    const el = document.activeElement as HTMLElement | null;
    const r = el?.getBoundingClientRect();
    sweepPage({
      at: r ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : { x: window.innerWidth / 2, y: window.innerHeight / 2 },
      from: "center",
      work: Promise.resolve(),
      change: () => {},
      // Mais rápido (Zerox): gather/run/release encurtados, sem espera.
      tune: { gather: 350, run: 950, release: 650, snap: 380, rippleRun: 500, letGo: 130 },
    });
  } catch { /* sem WebGL/reduced-motion: nada */ }
}
