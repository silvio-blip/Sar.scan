import { useEffect, useRef, useState } from "react";

// Fundo planeta das páginas de autenticação: imagem atual como poster
// (sem flash nem layout shift) e, por cima, o vídeo em loop a entrar
// suavemente quando estiver pronto. Reduced-motion ou data-saver:
// fica só a imagem estática, o vídeo nem é descarregado.
const PLANET_IMAGE = "/assets/planet-login.svg";

export function PlanetBackground() {
  const [src, setSrc] = useState<string | null>(null);
  const [ready, setReady] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);

  useEffect(() => {
    let alive = true;
    // Sem espera idle: o planeta começa a carregar já, por baixo do
    // loading do mascote/água, para estar pronto quando a água subir.
    import("@/lib/planet-loop-mp4")
      .then((m) => { if (alive) setSrc(m.default); })
      .catch(() => { /* fica a imagem */ });
    return () => { alive = false; };
  }, []);


  useEffect(() => {
    const v = videoRef.current;
    if (!v || !ready) return;
    const sync = () => {
      if (document.hidden) v.pause();
      else v.play().catch(() => { /* autoplay bloqueado: poster fica */ });
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    const io = new IntersectionObserver(
      ([e]) => { if (e.isIntersecting && !document.hidden) sync(); else v.pause(); },
      { threshold: 0.05 },
    );
    io.observe(v);
    return () => { document.removeEventListener("visibilitychange", sync); io.disconnect(); };
  }, [ready, src]);

  return (
    <>
      <img
        src={PLANET_IMAGE}
        fetchPriority="high"
        decoding="async"
        alt=""
        className="h-full w-full object-cover"
        style={{ objectPosition: "center top" }}
      />
      {src && (
        <video
          data-planet-video="true"
          ref={videoRef}
          src={src}
          poster={PLANET_IMAGE}
          autoPlay
          muted
          loop
          playsInline
          preload="auto"
          aria-hidden="true"
          onCanPlay={() => setReady(true)}
          className="absolute inset-0 h-full w-full object-cover transition-opacity duration-700"
          style={{ objectPosition: "center top", opacity: ready ? 1 : 0 }}
        />
      )}
      <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-black" />
    </>
  );
}
