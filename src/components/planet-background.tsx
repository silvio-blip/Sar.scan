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
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const saveData = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
    if (reduced || saveData) return;
    let alive = true;
    // Chunk separado, carregado em idle: não compete com o primeiro
    // render/login; poster cobre até o vídeo entrar.
    const load = () =>
      import("@/lib/planet-loop-mp4")
        .then((m) => { if (alive) setSrc(m.default); })
        .catch(() => { /* fica a imagem */ });
    const ric = (window as any).requestIdleCallback as
      | ((cb: () => void, o?: object) => number)
      | undefined;
    const idleId = ric ? ric(load, { timeout: 1200 }) : window.setTimeout(load, 350);
    return () => {
      alive = false;
      if (ric) (window as any).cancelIdleCallback?.(idleId);
      else window.clearTimeout(idleId);
    };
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
          ref={videoRef}
          src={src}
          poster={PLANET_IMAGE}
          autoPlay
          muted
          loop
          playsInline
          preload="metadata"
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
