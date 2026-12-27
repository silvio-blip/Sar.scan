// Fundo planeta das páginas de autenticação: só imagem estática
// (otimização pedida pelo Zerox — sem vídeo a rodar, sem download
// pesado, sem CPU/GPU de reprodução). Imagem certinha como antes.
const PLANET_IMAGE = "/assets/planet-login.svg";

export function PlanetBackground() {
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
      <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-black" />
    </>
  );
}
