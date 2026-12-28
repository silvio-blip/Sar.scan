// Fundo planeta das páginas de autenticação: só imagem estática
// (otimização pedida pelo Zerox — sem vídeo a rodar, sem download
// pesado, sem CPU/GPU de reprodução). Imagem certinha como antes.
const PLANET_IMAGE = "/assets/planet-login.webp";

export function PlanetBackground() {
  return (
    <>
      <img
        src={PLANET_IMAGE}
        width={1080}
        height={1920}
        fetchPriority="high"
        decoding="async"
        alt=""
        className="h-full w-full object-cover"
        style={{ objectPosition: "center top", transform: "translateZ(0)" }}
      />
      <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-black" />
    </>
  );
}
