// Nível de performance do dispositivo: "weak" (fraco) ou "strong" (bom).
// Qualidade do vidro NUNCA baixa: DPR, blur, refração e tint são os da
// biblioteca (100%) nos dois níveis. No nível fraco otimiza-se só por
// outras vias: menos instâncias WebGL simultâneas (elementos repetidos/
// inativos usam gémeo CSS de qualidade máxima), sono fora do ecrã
// (IntersectionObserver da biblioteca) e code-splitting de rotas.
import { useSyncExternalStore } from "react";

export type PerfTier = "weak" | "strong";

declare global {
  interface Window {
    __sarDprCap?: number;
  }
}

let tier: PerfTier = "strong";
let decided = false;
const listeners = new Set<() => void>();

function apply(next: PerfTier) {
  if (decided && next === tier) return;
  tier = next;
  decided = true;
  if (typeof window !== "undefined") {
    // Qualidade do vidro NUNCA baixa (Zerox): DPR 2 nos dois níveis.
    // A fluidez vem de menos instâncias WebGL (gémeos CSS/SVG nos
    // repetidos), cache DOM por frame e física cancelável — nunca de
    // cortar resolução, blur ou refração.
    const nextCap = 2;
    const prevCap = window.__sarDprCap;
    window.__sarDprCap = nextCap;
    document.documentElement.dataset.perfTier = next;
    try {
      localStorage.setItem("sar-perf-tier", next);
    } catch {
      /* sem storage: fica só nesta sessão */
    }
    if (prevCap !== undefined && prevCap !== nextCap) {
      window.dispatchEvent(new Event("resize"));
    }
  }
  listeners.forEach((fn) => fn());
}

function initialGuess(): PerfTier {
  if (typeof navigator === "undefined") return "strong";
  const nav = navigator as Navigator & {
    deviceMemory?: number;
    connection?: { saveData?: boolean; effectiveType?: string };
  };
  if (nav.connection?.saveData) return "weak";
  const cores = nav.hardwareConcurrency ?? 8;
  const memory = nav.deviceMemory ?? 8;
  if (cores <= 4 || memory <= 2) return "weak";
  if (cores <= 6 && memory <= 4) return "weak";
  return "strong";
}

/** Chamar uma vez no arranque (main.tsx), antes de montar a app. */
export function initPerfTier() {
  if (typeof window === "undefined") return;
  let saved: string | null = null;
  try {
    saved = localStorage.getItem("sar-perf-tier");
  } catch {
    /* ignore */
  }
  apply(saved === "weak" || saved === "strong" ? saved : initialGuess());
  const schedule = () => {
    window.setTimeout(() => measureFps(), 1500);
  };
  if (document.readyState === "complete") schedule();
  else window.addEventListener("load", schedule, { once: true });
}

// Mede FPS real durante ~1,2s de frames; se o aparelho não aguenta,
// desce para "weak" (nunca sobe a meio da sessão, para não trocar o
// render debaixo do utilizador). Ignora o arranque (primeiros 300ms).
function measureFps() {
  if (typeof requestAnimationFrame === "undefined") return;
  let frames = 0;
  let start = 0;
  let last = 0;
  let slowFrames = 0;
  const tick = (now: number) => {
    if (!start) {
      start = now;
      last = now;
      requestAnimationFrame(tick);
      return;
    }
    const dt = now - last;
    last = now;
    if (now - start > 300) {
      frames += 1;
      if (dt > 34) slowFrames += 1; // abaixo de ~30fps nesse frame
    }
    if (now - start < 1500) {
      requestAnimationFrame(tick);
      return;
    }
    const fps = frames / ((now - start - 300) / 1000);
    if (fps < 45 || (frames > 0 && slowFrames / frames > 0.35)) apply("weak");
    else if (tier === "weak" && fps >= 55) apply("strong");
  };
  requestAnimationFrame(tick);
}

export function getPerfTier(): PerfTier {
  return tier;
}

export function usePerfTier(): PerfTier {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => tier,
    () => "strong" as PerfTier,
  );
}
