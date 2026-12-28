import { useId } from "react";

// Logo Sar Scan vetorizada (SVG limpo, sem fundo).
// Geometria exacta: um único X centrado em (50, 50) — as duas diagonais
// são rectas únicas (NW–SE: y = x; NE–SW: x + y = 100), cortado ao meio
// na horizontal (corte superior em y = 44, inferior em y = 56). As duas
// peças são simétricas (espelho horizontal e vertical), encaixam alinhadas
// a 100% e nenhuma está deslocada. Ao entrar, a peça de cima vem de cima
// e a de baixo vem de baixo e encaixam — animação só da logo, rápida.
export function SarLogoMark({ className = "size-10" }: { className?: string }) {
  const uid = useId().replace(/[^a-zA-Z0-9]/g, "");
  const gradientId = `sar-logo-lime-${uid}`;
  const topClipId = `sar-logo-top-${uid}`;
  const bottomClipId = `sar-logo-bottom-${uid}`;

  const diagonals = (
    <g fill="none" stroke={`url(#${gradientId})`} strokeWidth="20" strokeLinecap="butt">
      <path d="M19 19 L81 81" />
      <path d="M81 19 L19 81" />
    </g>
  );

  return (
    <svg viewBox="0 0 100 100" className={className} role="img" aria-label="Sar Scan">
      <style>{`
        .sar-logo-piece-top { animation: sar-logo-from-top 0.55s cubic-bezier(0.32, 0.72, 0, 1) both; will-change: transform, opacity; }
        .sar-logo-piece-bottom { animation: sar-logo-from-bottom 0.55s cubic-bezier(0.32, 0.72, 0, 1) both; will-change: transform, opacity; }
        @keyframes sar-logo-from-top {
          0% { transform: translateY(-16px); opacity: 0; }
          70% { transform: translateY(1.5px); opacity: 1; }
          100% { transform: translateY(0); opacity: 1; }
        }
        @keyframes sar-logo-from-bottom {
          0% { transform: translateY(16px); opacity: 0; }
          70% { transform: translateY(-1.5px); opacity: 1; }
          100% { transform: translateY(0); opacity: 1; }
        }
        @media (prefers-reduced-motion: reduce) {
          .sar-logo-piece-top, .sar-logo-piece-bottom { animation: none; }
        }
      `}</style>
      <defs>
        <linearGradient id={gradientId} x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stopColor="#C8FF45" />
          <stop offset="55%" stopColor="#AEFF00" />
          <stop offset="100%" stopColor="#8BE000" />
        </linearGradient>
        <clipPath id={topClipId}>
          <rect x="0" y="0" width="100" height="44" />
        </clipPath>
        <clipPath id={bottomClipId}>
          <rect x="0" y="56" width="100" height="44" />
        </clipPath>
      </defs>
      <g className="sar-logo-piece-top">
        <g clipPath={`url(#${topClipId})`}>{diagonals}</g>
      </g>
      <g className="sar-logo-piece-bottom">
        <g clipPath={`url(#${bottomClipId})`}>{diagonals}</g>
      </g>
    </svg>
  );
}

export function SarLogo({
  size = "lg",
  align = "center",
  className = "",
}: {
  size?: "sm" | "md" | "lg";
  align?: "left" | "center";
  className?: string;
}) {
  const sizes = {
    sm: "text-[clamp(1.25rem,6vw,1.5rem)]",
    md: "text-[clamp(1.75rem,8vw,2.25rem)]",
    lg: "text-[clamp(2.25rem,10vw,3rem)]",
  };
  const markSizes = {
    sm: "size-[clamp(1.75rem,8vw,2.25rem)]",
    md: "size-[clamp(2.25rem,10vw,3rem)]",
    lg: "size-[clamp(2.75rem,13vw,4rem)]",
  };

  return (
    <div
      className={`flex items-center gap-3 ${align === "center" ? "flex-col" : "flex-row"} ${className}`}
    >
      <SarLogoMark className={`${markSizes[size]} shrink-0`} />

      <div className={`flex flex-col ${align === "center" ? "items-center" : "items-start"}`}>
        <h1
          className={`font-black tracking-tight text-foreground ${sizes[size]} leading-none`}
          style={{ fontFamily: "'Plus Jakarta Sans', 'Montserrat', sans-serif" }}
        >
          Sar Scan
        </h1>
        {size !== "sm" && (
          <span className="text-[10px] tracking-[0.4em] uppercase text-muted-foreground/60 font-black">
            Architecture of Nutri
          </span>
        )}
      </div>
    </div>
  );
}
