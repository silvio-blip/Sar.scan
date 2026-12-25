// Logo Sar Scan vetorizada (SVG limpo, sem fundo) a partir da imagem
// original: duas barras diagonais paralelas azuis, cada uma com um ramo
// perpendicular — a de cima para a direita, a de baixo para a esquerda.
export function SarLogoMark({ className = "size-10" }: { className?: string }) {
  return (
    <svg viewBox="0 0 100 100" className={className} role="img" aria-label="Sar Scan">
      <defs>
        <linearGradient id="sar-logo-blue" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0%" stopColor="#6FBCEB" />
          <stop offset="55%" stopColor="#63B3E6" />
          <stop offset="100%" stopColor="#4E9BDD" />
        </linearGradient>
      </defs>
      <g fill="none" stroke="url(#sar-logo-blue)" strokeWidth="20" strokeLinecap="butt">
        {/* Peça superior: barra diagonal + ramo para cima/direita */}
        <path d="M27 6 L55 34 L81 8" />
        <path d="M55 34 L83 62" />
        {/* Peça inferior: a mesma rodada 180° */}
        <path d="M73 94 L45 66 L19 92" />
        <path d="M45 66 L17 38" />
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
    sm: "text-2xl",
    md: "text-4xl",
    lg: "text-5xl",
  };
  const markSizes = {
    sm: "size-9",
    md: "size-12",
    lg: "size-16",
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
