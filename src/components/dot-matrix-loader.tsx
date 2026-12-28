import { useEffect, useRef } from "react";

interface DotMatrixLoaderProps {
  className?: string;
  /**
   * Modo overlay transparente para sobrepor diretamente a foto do alimento
   * durante a análise (sem fundo preto sólido).
   */
  overlay?: boolean;
  /** Ativa a vinheta preta suave nos cantos (por defeito true no modo normal). */
  vignette?: boolean;
  /** Velocidade relativa da onda diagonal (1 = igual ao vídeo de referência). */
  speed?: number;
  /** Densidade da grelha de pontos (por defeito ~58x58). */
  cols?: number;
}

/**
 * Reproduz em Canvas2D leve a animação de matriz de pontos RGB/halftone
 * atravessada por uma onda diagonal luminosa com dispersão cromática suave
 * e vinheta escura arredondada nos bordos.
 * Sem texto, 60fps suaves, pausa automaticamente em background ou fora do ecrã.
 */
export function DotMatrixLoader({
  className = "",
  overlay = false,
  vignette,
  speed = 1,
  cols = 56,
}: DotMatrixLoaderProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const useVignette = vignette ?? !overlay;

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d", { alpha: true });
    if (!ctx) return;

    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    let rafId = 0;
    let running = true;
    let visible = true;
    let width = 0;
    let height = 0;
    let rows = cols;
    let dotSpacing = 4;
    let dotRadius = 1.4;
    let vignetteGrad: CanvasGradient | null = null;

    const resize = () => {
      const rect = canvas.getBoundingClientRect();
      // Mantém resolução interna compacta (~240-360px) para 60fps em qualquer telemóvel
      const cssW = Math.max(120, Math.min(380, Math.round(rect.width || 280)));
      const cssH = Math.max(120, Math.min(380, Math.round(rect.height || 280)));
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      width = Math.round(cssW * dpr);
      height = Math.round(cssH * dpr);
      canvas.width = width;
      canvas.height = height;

      const baseCols = Math.max(36, Math.min(72, cols));
      dotSpacing = width / baseCols;
      rows = Math.ceil(height / dotSpacing) + 1;
      dotRadius = Math.max(1, dotSpacing * 0.34);

      if (useVignette) {
        const cx = width * 0.5;
        const cy = height * 0.5;
        const inner = Math.min(width, height) * 0.36;
        const outer = Math.max(width, height) * 0.62;
        vignetteGrad = ctx.createRadialGradient(cx, cy, inner, cx, cy, outer);
        vignetteGrad.addColorStop(0, "rgba(0,0,0,0)");
        vignetteGrad.addColorStop(0.7, "rgba(0,0,0,0.32)");
        vignetteGrad.addColorStop(1, "rgba(0,0,0,0.96)");
      } else {
        vignetteGrad = null;
      }
    };

    resize();

    const drawFrame = (timeMs: number) => {
      const t = (timeMs * 0.001) * speed;

      if (overlay) {
        ctx.clearRect(0, 0, width, height);
      } else {
        ctx.fillStyle = "#0b0c0d";
        ctx.fillRect(0, 0, width, height);
      }

      // Ciclo suave da onda diagonal com ligeira curvatura orgânica
      // Desloca-se de baixo-esquerda para cima-direita e volta sem cortes
      const sweepPhase = (t * 0.62) % 1;
      const sweepPos = -0.55 + sweepPhase * 2.1; // -0.55 .. 1.55 em coordenadas diagonais

      const countX = Math.ceil(width / dotSpacing) + 1;
      const rOff = 0.075; // dispersão cromática vermelha
      const gOff = 0.0; // centro verde/prateado
      const bOff = -0.075; // dispersão cromática azul/ciano

      const bandSigma = 0.28; // largura da crista luminosa
      const invTwoSigmaSq = 1 / (2 * bandSigma * bandSigma);

      for (let iy = 0; iy < rows; iy++) {
        const ny = (iy + 0.5) / rows;
        const py = (iy + 0.5) * dotSpacing;
        // Pequeno deslocamento alternado em halftone para textura CRT/LCD mais fina
        const stagger = (iy & 1) * (dotSpacing * 0.25);

        for (let ix = 0; ix < countX; ix++) {
          const px = ix * dotSpacing + stagger;
          if (px > width + dotSpacing) continue;
          const nx = px / width;

          // Curvatura orgânica tipo lente/onda líquida ao longo da diagonal
          const warp =
            Math.sin((nx * 3.1 + ny * 2.4 - t * 1.15) * Math.PI * 0.65) * 0.065 +
            Math.cos((nx * 2.2 - ny * 3.0 + t * 0.8) * Math.PI * 0.5) * 0.04;

          // Coordenada diagonal principal (0 no topo-esquerda, 1 em baixo-direita)
          // Inverter ny faz a onda subir elegantemente pela diagonal
          const diag = nx * 0.68 + ny * 0.62 + warp;

          // Pulso de onda secundário para brilho sedoso tipo vídeo
          const dR = diag - (sweepPos + rOff);
          const dG = diag - (sweepPos + gOff);
          const dB = diag - (sweepPos + bOff);

          // Usa duas ondas espaçadas (wrap-around) para loop perfeitamente contínuo
          const wR =
            Math.exp(-(dR * dR) * invTwoSigmaSq) +
            Math.exp(-((dR + 2.1) * (dR + 2.1)) * invTwoSigmaSq) +
            Math.exp(-((dR - 2.1) * (dR - 2.1)) * invTwoSigmaSq);
          const wG =
            Math.exp(-(dG * dG) * invTwoSigmaSq) +
            Math.exp(-((dG + 2.1) * (dG + 2.1)) * invTwoSigmaSq) +
            Math.exp(-((dG - 2.1) * (dG - 2.1)) * invTwoSigmaSq);
          const wB =
            Math.exp(-(dB * dB) * invTwoSigmaSq) +
            Math.exp(-((dB + 2.1) * (dB + 2.1)) * invTwoSigmaSq) +
            Math.exp(-((dB - 2.1) * (dB - 2.1)) * invTwoSigmaSq);

          // Realce sutil de cor prismática RGB consoante a posição do ponto na matriz
          const subIdx = (ix + iy) % 3;
          const tintR = subIdx === 0 ? 1.18 : 0.88;
          const tintG = subIdx === 1 ? 1.16 : 0.92;
          const tintB = subIdx === 2 ? 1.22 : 0.9;

          const base = overlay ? 0 : 0.095;
          const eR = Math.min(1, base + Math.pow(Math.min(1, wR), 1.35) * 0.92);
          const eG = Math.min(1, base + Math.pow(Math.min(1, wG), 1.28) * 0.94);
          const eB = Math.min(1, base + Math.pow(Math.min(1, wB), 1.22) * 0.98);

          // Modulação cromática fina para o brilho prateado com orlas ciano/verde/magenta
          const energy = Math.max(eR, eG, eB);
          if (overlay && energy < 0.06) continue;

          // Mistura prateado no núcleo + dispersão cromática nos bordos da onda
          const core = Math.pow(Math.min(wG, Math.min(wR, wB)), 1.6);
          const cr = Math.min(
            255,
            Math.round(
              24 +
                (eR * tintR * (1 - core * 0.35) + core * 0.95) * 212 +
                Math.sin(nx * 9 + t * 2.1) * 14 * (eR - core * 0.8),
            ),
          );
          const cg = Math.min(
            255,
            Math.round(
              25 +
                (eG * tintG * (1 - core * 0.35) + core * 0.96) * 215 +
                Math.cos(ny * 8 - t * 1.8) * 12 * (eG - core * 0.8),
            ),
          );
          const cb = Math.min(
            255,
            Math.round(
              28 +
                (eB * tintB * (1 - core * 0.35) + core * 0.98) * 222 +
                Math.sin((nx - ny) * 7 + t * 1.6) * 18 * (eB - core * 0.8),
            ),
          );

          const alpha = overlay
            ? Math.min(0.86, Math.max(0, (energy - 0.04) * 0.9))
            : Math.min(1, 0.45 + energy * 0.55);

          // Os pontos aumentam ligeiramente na crista da onda (efeito lente CRT/halftone)
          const rad = dotRadius * (0.76 + energy * 0.34);

          ctx.fillStyle = `rgba(${cr},${cg},${cb},${alpha.toFixed(2)})`;
          ctx.beginPath();
          ctx.arc(px, py, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      }

      if (useVignette && vignetteGrad) {
        ctx.fillStyle = vignetteGrad;
        ctx.fillRect(0, 0, width, height);
        // Borda interior escura extra-suave para efeito de ecrã arredondado embutido
        ctx.save();
        ctx.strokeStyle = "rgba(0,0,0,0.88)";
        ctx.lineWidth = Math.max(10, Math.min(width, height) * 0.08);
        const r = Math.min(width, height) * 0.14;
        ctx.beginPath();
        if (typeof ctx.roundRect === "function") {
          ctx.roundRect(0, 0, width, height, r);
        } else {
          ctx.rect(0, 0, width, height);
        }
        ctx.stroke();
        ctx.restore();
      }
    };

    if (reduceMotion) {
      drawFrame(1400);
      return;
    }

    const startTs = performance.now();
    const tick = (now: number) => {
      if (!running) return;
      if (!visible || document.hidden) {
        rafId = 0;
        return;
      }
      drawFrame(now - startTs);
      rafId = requestAnimationFrame(tick);
    };

    const ensureLoop = () => {
      if (!running || !visible || document.hidden || rafId) return;
      rafId = requestAnimationFrame(tick);
    };

    const onVisibility = () => {
      if (!document.hidden) ensureLoop();
    };

    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            resize();
            drawFrame(performance.now() - startTs);
          })
        : null;
    ro?.observe(canvas);

    const io =
      typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            ([entry]) => {
              visible = entry.isIntersecting;
              if (visible) ensureLoop();
            },
            { threshold: 0.02 },
          )
        : null;
    io?.observe(canvas);

    document.addEventListener("visibilitychange", onVisibility);
    ensureLoop();

    return () => {
      running = false;
      if (rafId) cancelAnimationFrame(rafId);
      ro?.disconnect();
      io?.disconnect();
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [overlay, useVignette, speed, cols]);

  return (
    <canvas
      ref={canvasRef}
      aria-hidden="true"
      className={`block h-full w-full pointer-events-none select-none ${
        overlay ? "" : "bg-[#0b0c0d]"
      } ${className}`}
    />
  );
}
