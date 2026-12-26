// Mapa 3D da Comunidade Sar Scan — 100% personalizado, sem dependência nova.
// Tiles raster OSM com estilo próprio (duotone verde/preto/branco + grelha +
// gradiente), plano inclinado com perspective/rotateX(52deg) e rotateZ
// suave em tempo real a seguir o rumo. Marcadores e rota são projetados
// lat/lng -> ecrã com a mesma matemática do plano (rotação + foreshortening
// + perspetiva), por isso ficam colados ao chão do mapa.
//
// Privacidade (regra do Zerox): o GPS NUNCA é pedido antes do consentimento
// explícito (settings.trackingConsent). Sem consentimento/sem permissão, o
// mapa mostra Lisboa aproximada e uma explicação clara. Dentro de uma zona
// segura, a presença nunca é publicada. Parar a atividade sai do mapa na hora.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Crosshair,
  EyeOff,
  LocateFixed,
  MapPin,
  Minus,
  Navigation,
  Play,
  Plus,
  ShieldCheck,
  Square,
  UserPlus,
  MessageCircle,
  Phone,
  Footprints,
  X,
} from "lucide-react";
import { toast } from "@/lib/toast";
import {
  publishPresence,
  stopPresence,
  fetchNearby,
  subscribePresence,
  type NearbyPerson,
} from "@/lib/community";

export type VisibilityMode = "invisible" | "friends" | "nearby" | "running";

export interface SafeZone {
  id: string;
  label: string;
  lat: number;
  lng: number;
  radiusM: number;
}

export interface PrivacySettings {
  /** Consentimento explícito para usar o GPS durante a atividade. Default: desligado. */
  trackingConsent: boolean;
  /** Perfil público (só durante a atividade) ou privado (só autorizados). Default: privado. */
  publicProfile: boolean;
  visibility: VisibilityMode;
  safeZones: SafeZone[];
}

export const DEFAULT_PRIVACY: PrivacySettings = {
  trackingConsent: false,
  publicProfile: false,
  visibility: "friends",
  safeZones: [],
};

export interface MapPerson {
  id: string;
  name: string;
  avatarUrl: string | null;
  lat: number;
  lng: number;
  heading: number | null;
  speedMps: number | null;
  status: string | null;
  distanceM: number | null;
  isFriend: boolean;
  approx: boolean;
}

interface CommunityMapProps {
  myId: string;
  myName: string;
  myAvatarUrl: string | null;
  friendIds: Set<string>;
  privacy: PrivacySettings;
  onPrivacyChange: (next: PrivacySettings) => void;
  onOpenPrivacy: () => void;
  onAdd: (p: MapPerson) => void;
  onMessage: (p: MapPerson) => void;
  onCall: (p: MapPerson) => void;
  onInviteRun: (p: MapPerson) => void;
  /** Expõe a posição atual (para "adicionar zona segura aqui"). */
  onPosition?: (pos: { lat: number; lng: number } | null) => void;
}

const LISBON = { lat: 38.7223, lng: -9.1393 };
const TILT_DEG = 52;
const COS_TILT = Math.cos((TILT_DEG * Math.PI) / 180);
const SIN_TILT = Math.sin((TILT_DEG * Math.PI) / 180);
const PERSPECTIVE = 950;
const PLANE = 1700; // lado do plano inclinado (px, espaço do mapa)
const MINT = "#4ade80";

// ---------- geo helpers ----------
function worldPx(lat: number, lng: number, zoom: number) {
  const scale = 256 * 2 ** zoom;
  const x = ((lng + 180) / 360) * scale;
  const sin = Math.sin((lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale;
  return { x, y };
}
function haversineM(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const R = 6371000;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const s =
    Math.sin(dLat / 2) ** 2 +
    Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}
function bearingDeg(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const y = Math.sin(dLng) * Math.cos((b.lat * Math.PI) / 180);
  const x =
    Math.cos((a.lat * Math.PI) / 180) * Math.sin((b.lat * Math.PI) / 180) -
    Math.sin((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.cos(dLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}
function fmtDistance(m: number | null) {
  if (m == null || !Number.isFinite(m)) return "";
  if (m < 950) return `${Math.round(m / 10) * 10} m`;
  return `${(m / 1000).toFixed(1).replace(".", ",")} km`;
}
function fmtPace(speedMps: number | null) {
  if (!speedMps || speedMps < 0.4) return null;
  const secPerKm = 1000 / speedMps;
  if (secPerKm > 3600) return null;
  const min = Math.floor(secPerKm / 60);
  const sec = Math.round(secPerKm % 60);
  return `${min}:${String(sec).padStart(2, "0")} /km`;
}
function initials(name: string) {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("") || "?";
}

/** NearbyPerson da lib -> marcador. Estranhos: aproximada sempre. */
function toMapPerson(raw: NearbyPerson, friendIds: Set<string>): MapPerson | null {
  if (!raw.userId || !Number.isFinite(raw.lat) || !Number.isFinite(raw.lng)) return null;
  const isFriend = friendIds.has(raw.userId);
  const approx = raw.approx || !isFriend;
  // Mesmo que o servidor mande exata a um estranho, a UI aproxima (~150 m).
  const shown = approx && !raw.approx
    ? { lat: Math.round(raw.lat / 0.00135) * 0.00135, lng: Math.round(raw.lng / 0.0018) * 0.0018 }
    : { lat: raw.lat, lng: raw.lng };
  return {
    id: raw.userId,
    name: raw.displayName || "Atleta Sar Scan",
    avatarUrl: raw.avatarUrl,
    lat: shown.lat,
    lng: shown.lng,
    heading: raw.heading,
    speedMps: raw.speedMps,
    status: raw.status,
    distanceM: raw.distanceM,
    isFriend,
    approx,
  };
}

export function CommunityMap(props: CommunityMapProps) {
  const { myId, privacy, onPrivacyChange } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 380, h: 520 });
  const [zoom, setZoom] = useState(16);
  const [pos, setPos] = useState<{ lat: number; lng: number; speed: number | null } | null>(null);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [activity, setActivity] = useState(false); // atividade a decorrer = visível
  const [running, setRunning] = useState(true); // estado a correr / parado
  const [follow, setFollow] = useState(true);
  const [pan, setPan] = useState({ x: 0, y: 0 }); // deslocamento manual (px do mapa)
  const [people, setPeople] = useState<MapPerson[]>([]);
  const [selected, setSelected] = useState<MapPerson | null>(null);
  const [route, setRoute] = useState<{ lat: number; lng: number }[]>([]);
  const [routeM, setRouteM] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [, setTick] = useState(0);

  const headingRef = useRef(0);
  const targetHeadingRef = useRef(0);
  const [heading, setHeading] = useState(0);
  const posRef = useRef(pos);
  posRef.current = pos;
  const stateRef = useRef({ privacy, activity, running });
  stateRef.current = { privacy, activity, running };
  const publishedVisibleRef = useRef(false);

  const center = pos ?? LISBON;
  const inSafeZone = useMemo(() => {
    if (!pos) return null;
    return privacy.safeZones.find((z) => haversineM(pos, z) <= z.radiusM) ?? null;
  }, [pos, privacy.safeZones]);
  const visibleNow =
    privacy.trackingConsent && activity && privacy.visibility !== "invisible" && !inSafeZone && !!pos;

  // Tamanho do contentor
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      setSize({ w: Math.max(280, r.width), h: Math.max(320, r.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Rumo suave em tempo real (lerp angular no rAF)
  useEffect(() => {
    let raf = 0;
    const loop = () => {
      const cur = headingRef.current;
      let diff = ((targetHeadingRef.current - cur + 540) % 360) - 180;
      if (Math.abs(diff) > 0.05) {
        headingRef.current = (cur + diff * 0.08 + 360) % 360;
        setHeading(headingRef.current);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, []);

  // GPS — só depois do consentimento explícito. Desligar = parar de imediato.
  useEffect(() => {
    if (!privacy.trackingConsent) {
      void stopPresence(myId).catch(() => undefined); // apaga presença na hora
      setPos(null);
      props.onPosition?.(null);
      return;
    }
    if (!("geolocation" in navigator)) {
      setGeoError("Este dispositivo não tem GPS disponível.");
      return;
    }
    let last: { lat: number; lng: number } | null = null;
    const watchId = navigator.geolocation.watchPosition(
      (p) => {
        setGeoError(null);
        const next = { lat: p.coords.latitude, lng: p.coords.longitude, speed: p.coords.speed };
        if (p.coords.heading != null && Number.isFinite(p.coords.heading) && (p.coords.speed ?? 0) > 0.6) {
          targetHeadingRef.current = p.coords.heading;
        } else if (last && haversineM(last, next) > 6) {
          targetHeadingRef.current = bearingDeg(last, next);
        }
        if (last && stateRef.current.activity && stateRef.current.running) {
          const d = haversineM(last, next);
          if (d >= 5 && d < 120) {
            setRouteM((m) => m + d);
            setRoute((r) => [...r.slice(-600), { lat: next.lat, lng: next.lng }]);
          }
        }
        last = next;
        setPos(next);
        props.onPosition?.({ lat: next.lat, lng: next.lng });
      },
      (err) => {
        setGeoError(
          err.code === err.PERMISSION_DENIED
            ? "Permissão de localização recusada. Podes ativá-la nas definições do telemóvel — sem ela, ninguém te vê e tu não vês quem está perto."
            : "Não consegui obter a tua localização agora. A tentar outra vez…",
        );
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 },
    );
    // Bússola (quando o GPS está parado)
    const onOrient = (e: DeviceOrientationEvent) => {
      const webkit = (e as unknown as { webkitCompassHeading?: number }).webkitCompassHeading;
      const h = webkit ?? (e.alpha != null ? 360 - e.alpha : null);
      if (h != null && (posRef.current?.speed ?? 0) <= 0.6) targetHeadingRef.current = h;
    };
    window.addEventListener("deviceorientation", onOrient);
    return () => {
      navigator.geolocation.clearWatch(watchId);
      window.removeEventListener("deviceorientation", onOrient);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [privacy.trackingConsent]);

  const publish = useCallback(
    async (forceInvisible = false) => {
      const p = posRef.current;
      const st = stateRef.current;
      const hide =
        forceInvisible ||
        !st.privacy.trackingConsent ||
        !st.activity ||
        st.privacy.visibility === "invisible" ||
        st.privacy.safeZones.some((z) => p && haversineM(p, z) <= z.radiusM);
      if (!p && !hide) return;
      try {
        await publishPresence(myId, {
          lat: p?.lat ?? LISBON.lat,
          lng: p?.lng ?? LISBON.lng,
          heading: headingRef.current,
          speedMps: p?.speed ?? 0,
          status: st.running ? "running" : "idle",
          visibility: hide ? "invisible" : st.privacy.visibility,
        } as Parameters<typeof publishPresence>[1]);
        publishedVisibleRef.current = !hide;
      } catch {
        /* servidor da comunidade ainda a ativar — o mapa continua a funcionar */
      }
    },
    [myId],
  );

  // Publicar presença a cada 5 s quando visível; apagar na hora ao esconder.
  useEffect(() => {
    if (!privacy.trackingConsent) return;
    void publish();
    const id = setInterval(() => void publish(), 5000);
    return () => clearInterval(id);
  }, [publish, privacy.trackingConsent, privacy.visibility, activity, running, inSafeZone]);

  // Ao sair da página, sair do mapa.
  useEffect(() => {
    return () => {
      if (publishedVisibleRef.current) void stopPresence(myId).catch(() => undefined);
    };
  }, [publish]);

  // Pessoas próximas: refetch 10 s + realtime
  const refreshNearby = useCallback(async () => {
    const c = posRef.current ?? LISBON;
    try {
      const rows = await fetchNearby(myId, c.lat, c.lng, 4000);
      setPeople(
        (rows ?? [])
          .map((r) => toMapPerson(r, props.friendIds))
          .filter((p): p is MapPerson => !!p && p.id !== myId),
      );
    } catch {
      setPeople([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myId, props.friendIds]);

  useEffect(() => {
    void refreshNearby();
    const id = setInterval(() => void refreshNearby(), 10000);
    let unsub: (() => void) | undefined;
    try {
      unsub = subscribePresence(() => void refreshNearby());
    } catch {
      /* realtime indisponível: fica o refetch */
    }
    return () => {
      clearInterval(id);
      unsub?.();
    };
  }, [refreshNearby]);

  // Relógio da atividade
  useEffect(() => {
    if (!activity) return;
    const id = setInterval(() => setTick((t) => t + 1), 1000);
    return () => clearInterval(id);
  }, [activity]);

  const startActivity = () => {
    if (!privacy.trackingConsent) {
      props.onOpenPrivacy();
      return;
    }
    setActivity(true);
    setRunning(true);
    setStartedAt(Date.now());
    setRoute(pos ? [{ lat: pos.lat, lng: pos.lng }] : []);
    setRouteM(0);
    setFollow(true);
    setPan({ x: 0, y: 0 });
  };
  const stopActivity = () => {
    setActivity(false);
    setStartedAt(null);
    void stopPresence(myId).catch(() => publish(true)); // sai do mapa na hora
    toast.success("Atividade terminada — saíste do mapa.");
  };
  const consentAndStart = () => {
    onPrivacyChange({ ...privacy, trackingConsent: true });
    setActivity(true);
    setRunning(true);
    setStartedAt(Date.now());
  };

  // ---------- projeção ----------
  const centerWorld = worldPx(center.lat, center.lng, zoom);
  const camX = centerWorld.x + (follow ? 0 : pan.x);
  const camY = centerWorld.y + (follow ? 0 : pan.y);
  const originX = size.w / 2;
  const originY = size.h * 0.56;
  const project = useCallback(
    (lat: number, lng: number) => {
      const w = worldPx(lat, lng, zoom);
      const dx = w.x - camX;
      const dy = w.y - camY;
      const rad = (-heading * Math.PI) / 180;
      const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
      const ry = dx * Math.sin(rad) + dy * Math.cos(rad);
      const scale = PERSPECTIVE / (PERSPECTIVE - ry * SIN_TILT);
      return {
        x: originX + rx * scale,
        y: originY + ry * COS_TILT * scale,
        scale: Math.max(0.45, Math.min(1.25, scale)),
        depth: ry,
      };
    },
    [zoom, camX, camY, heading, originX, originY],
  );

  const tiles = useMemo(() => {
    const n = 2 ** zoom;
    const minTx = Math.floor((camX - PLANE / 2) / 256);
    const maxTx = Math.floor((camX + PLANE / 2) / 256);
    const minTy = Math.floor((camY - PLANE / 2) / 256);
    const maxTy = Math.floor((camY + PLANE / 2) / 256);
    const out: { key: string; url: string; left: number; top: number }[] = [];
    for (let tx = minTx; tx <= maxTx; tx++) {
      for (let ty = minTy; ty <= maxTy; ty++) {
        if (ty < 0 || ty >= n) continue;
        const wrapped = ((tx % n) + n) % n;
        out.push({
          key: `${zoom}/${tx}/${ty}`,
          url: `https://tile.openstreetmap.org/${zoom}/${wrapped}/${ty}.png`,
          left: tx * 256 - camX + PLANE / 2,
          top: ty * 256 - camY + PLANE / 2,
        });
      }
    }
    return out;
  }, [zoom, camX, camY]);

  const me = pos ? project(pos.lat, pos.lng) : { x: originX, y: originY, scale: 1, depth: 0 };
  const routePoints = route.map((p) => project(p.lat, p.lng));
  const elapsed = startedAt ? Math.floor((Date.now() - startedAt) / 1000) : 0;
  const avgPace = routeM > 50 && elapsed > 0 ? fmtPace(routeM / elapsed) : null;

  // Arrastar para explorar (desliga o seguir)
  const dragRef = useRef<{ x: number; y: number; panX: number; panY: number } | null>(null);
  const onPointerDown = (e: React.PointerEvent) => {
    dragRef.current = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
  };
  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d) return;
    const dx = e.clientX - d.x;
    const dy = (e.clientY - d.y) / COS_TILT;
    if (Math.abs(dx) + Math.abs(dy) > 6) setFollow(false);
    const rad = (heading * Math.PI) / 180;
    setPan({
      x: d.panX - (dx * Math.cos(rad) - dy * Math.sin(rad)),
      y: d.panY - (dx * Math.sin(rad) + dy * Math.cos(rad)),
    });
  };

  const visibilityOptions: { id: VisibilityMode; label: string }[] = [
    { id: "invisible", label: "Invisível" },
    { id: "friends", label: "Amigos" },
    { id: "nearby", label: "Perto" },
    { id: "running", label: "A correr" },
  ];

  return (
    <div className="space-y-3">
      <div
        ref={wrapRef}
        className="relative h-[54dvh] min-h-[420px] w-full overflow-hidden rounded-[28px] bg-[#0b1510] shadow-[0_18px_44px_rgba(0,0,0,0.18)] select-none touch-none"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={() => (dragRef.current = null)}
        onPointerCancel={() => (dragRef.current = null)}
      >
        {/* Céu / horizonte Sar Scan */}
        <div className="absolute inset-0 bg-[linear-gradient(180deg,#07130c_0%,#0e2417_34%,#123524_52%,#0b1510_100%)]" />
        <div className="absolute inset-x-0 top-0 h-40 bg-[radial-gradient(60%_100%_at_50%_0%,rgba(74,222,128,0.28),transparent_70%)]" />

        {/* Plano 3D inclinado */}
        <div className="absolute inset-0" style={{ perspective: `${PERSPECTIVE}px` }}>
          <div
            className="absolute"
            style={{
              width: PLANE,
              height: PLANE,
              left: originX - PLANE / 2,
              top: originY - PLANE / 2,
              transform: `rotateX(${TILT_DEG}deg) rotateZ(${-heading}deg)`,
              transformStyle: "preserve-3d",
              willChange: "transform",
            }}
          >
            {tiles.map((t) => (
              <img
                key={t.key}
                src={t.url}
                alt=""
                draggable={false}
                className="absolute h-64 w-64"
                style={{
                  left: t.left,
                  top: t.top,
                  // Duotone próprio: verde/preto/branco sobre o raster OSM
                  filter: "grayscale(1) contrast(1.12) brightness(1.08) sepia(0.55) hue-rotate(62deg) saturate(1.5)",
                }}
              />
            ))}
            {/* Grelha + véu verde sobre o plano */}
            <div
              className="absolute inset-0"
              style={{
                background:
                  "linear-gradient(rgba(21,128,61,0.10),rgba(21,128,61,0.10)), repeating-linear-gradient(0deg,transparent 0 63px,rgba(255,255,255,0.14) 63px 64px), repeating-linear-gradient(90deg,transparent 0 63px,rgba(255,255,255,0.14) 63px 64px)",
                mixBlendMode: "multiply",
              }}
            />
            <div className="absolute inset-0 bg-[radial-gradient(55%_55%_at_50%_50%,transparent_55%,rgba(4,20,11,0.55)_100%)]" />
          </div>
        </div>

        {/* Rota própria */}
        {routePoints.length > 1 && (
          <svg className="pointer-events-none absolute inset-0 h-full w-full">
            <polyline
              points={routePoints.map((p) => `${p.x},${p.y}`).join(" ")}
              fill="none"
              stroke="#052e16"
              strokeWidth={7}
              strokeLinecap="round"
              strokeLinejoin="round"
              opacity={0.45}
            />
            <polyline
              points={routePoints.map((p) => `${p.x},${p.y}`).join(" ")}
              fill="none"
              stroke={MINT}
              strokeWidth={4}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        )}

        {/* Marcadores de pessoas próximas */}
        {people
          .map((p) => ({ p, s: project(p.lat, p.lng) }))
          .filter(({ s }) => s.x > -60 && s.x < size.w + 60 && s.y > 30 && s.y < size.h + 40)
          .sort((a, b) => a.s.depth - b.s.depth)
          .map(({ p, s }) => {
            const pace = fmtPace(p.speedMps);
            return (
              <button
                key={p.id}
                onClick={() => setSelected(p)}
                className="absolute z-10 flex -translate-x-1/2 -translate-y-full flex-col items-center"
                style={{ left: s.x, top: s.y, transform: `translate(-50%,-100%) scale(${s.scale})` }}
                aria-label={`${p.name}, ${fmtDistance(p.distanceM)}`}
              >
                <span className="mb-1 max-w-[110px] truncate rounded-full bg-black/85 px-2.5 py-1 text-[11px] font-semibold text-white">
                  {p.name.split(" ")[0]}
                  {pace ? ` · ${pace}` : ""} · {fmtDistance(p.distanceM)}
                </span>
                <span
                  className={`flex size-11 items-center justify-center overflow-hidden rounded-full border-[3px] bg-white text-sm font-bold text-black shadow-[0_10px_24px_rgba(0,0,0,0.35)] ${
                    p.status === "running" ? "border-[#4ade80]" : "border-white"
                  }`}
                >
                  {p.avatarUrl ? (
                    <img src={p.avatarUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    initials(p.name)
                  )}
                </span>
                <span className="h-2.5 w-2.5 -translate-y-[5px] rotate-45 bg-white" />
                <span className="h-1.5 w-5 rounded-full bg-black/40 blur-[2px]" />
              </button>
            );
          })}

        {/* Eu, no centro, com cone de direção */}
        {pos && (
          <div
            className="pointer-events-none absolute z-20 flex -translate-x-1/2 -translate-y-1/2 flex-col items-center"
            style={{ left: me.x, top: me.y }}
          >
            <svg width="120" height="120" viewBox="0 0 120 120" className="absolute -top-[46px]">
              <defs>
                <radialGradient id="sar-cone" cx="50%" cy="100%" r="100%">
                  <stop offset="0%" stopColor={MINT} stopOpacity="0.55" />
                  <stop offset="100%" stopColor={MINT} stopOpacity="0" />
                </radialGradient>
              </defs>
              <path d="M60 112 L22 18 A62 62 0 0 1 98 18 Z" fill="url(#sar-cone)" />
            </svg>
            <span className="relative flex size-14 items-center justify-center overflow-hidden rounded-full border-4 border-black bg-white text-base font-extrabold text-black shadow-[0_14px_30px_rgba(0,0,0,0.45)]">
              {props.myAvatarUrl ? (
                <img src={props.myAvatarUrl} alt="" className="h-full w-full object-cover" />
              ) : (
                initials(props.myName)
              )}
            </span>
            <span className="mt-1 rounded-full bg-black px-2.5 py-0.5 text-[11px] font-bold text-white">
              {visibleNow ? "Visível" : activity ? "Invisível" : "Tu"}
            </span>
          </div>
        )}

        {/* Estado / privacidade no topo */}
        <div className="absolute left-3 top-3 z-30 flex max-w-[75%] flex-col items-start gap-1.5">
          <span className="flex items-center gap-1.5 rounded-full bg-black/85 px-3 py-1.5 text-xs font-semibold text-white">
            {visibleNow ? (
              <>
                <span className="size-2 animate-pulse rounded-full bg-[#4ade80]" />
                {running ? "A correr" : "Parado"} · visível para{" "}
                {privacy.visibility === "friends" ? "amigos" : privacy.visibility === "nearby" ? "quem está perto" : "quem corre"}
              </>
            ) : inSafeZone ? (
              <>
                <ShieldCheck className="size-3.5" strokeWidth={1.7} /> Zona segura ({inSafeZone.label}) — invisível
              </>
            ) : (
              <>
                <EyeOff className="size-3.5" strokeWidth={1.7} /> Invisível no mapa
              </>
            )}
          </span>
          {activity && (
            <span className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-black">
              {fmtDistance(routeM) || "0 m"} · {String(Math.floor(elapsed / 60)).padStart(2, "0")}:
              {String(elapsed % 60).padStart(2, "0")}
              {avgPace ? ` · ${avgPace}` : ""}
            </span>
          )}
          {people.length > 0 && (
            <span className="rounded-full bg-white/90 px-3 py-1 text-[11px] font-semibold text-black">
              {people.length} {people.length === 1 ? "pessoa" : "pessoas"} perto de ti
            </span>
          )}
        </div>

        {/* Zoom / centrar */}
        <div className="absolute right-3 top-3 z-30 flex flex-col gap-2">
          <button
            aria-label="Aproximar"
            onClick={() => setZoom((z) => Math.min(18, z + 1))}
            className="pressable flex size-10 items-center justify-center rounded-full bg-white text-black shadow-lg"
          >
            <Plus className="size-5" strokeWidth={1.7} />
          </button>
          <button
            aria-label="Afastar"
            onClick={() => setZoom((z) => Math.max(14, z - 1))}
            className="pressable flex size-10 items-center justify-center rounded-full bg-white text-black shadow-lg"
          >
            <Minus className="size-5" strokeWidth={1.7} />
          </button>
          <button
            aria-label="Centrar em mim"
            onClick={() => {
              setFollow(true);
              setPan({ x: 0, y: 0 });
            }}
            className={`pressable flex size-10 items-center justify-center rounded-full shadow-lg ${
              follow ? "bg-black text-[#4ade80]" : "bg-white text-black"
            }`}
          >
            {follow ? <LocateFixed className="size-5" strokeWidth={1.7} /> : <Crosshair className="size-5" strokeWidth={1.7} />}
          </button>
        </div>

        {/* Sem consentimento: explicação ANTES de pedir GPS */}
        {!privacy.trackingConsent && (
          <div className="absolute inset-x-3 bottom-3 z-30 rounded-[24px] bg-white p-4 shadow-[0_18px_44px_rgba(0,0,0,0.35)]">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-black text-[#4ade80]">
                <ShieldCheck className="size-5" strokeWidth={1.6} />
              </span>
              <div className="min-w-0">
                <p className="font-bold text-black">O mapa só te localiza com a tua permissão</p>
                <p className="mt-1 text-sm leading-snug text-black/60">
                  A app <strong className="text-black">não rastreia sempre</strong> — só durante a atividade, só para
                  quem tu escolheres, e a presença expira sozinha. Podes parar e sair do mapa a qualquer momento.
                  Sem permissão, mostramos Lisboa aproximada.
                </p>
              </div>
            </div>
            <div className="mt-3 flex gap-2">
              <button
                onClick={consentAndStart}
                className="pressable flex flex-1 items-center justify-center gap-2 rounded-full bg-black py-3 font-bold text-white"
              >
                <Navigation className="size-4" strokeWidth={1.7} /> Permitir e começar
              </button>
              <button
                onClick={props.onOpenPrivacy}
                className="pressable rounded-full bg-black/[0.06] px-4 py-3 font-semibold text-black"
              >
                Privacidade
              </button>
            </div>
          </div>
        )}

        {privacy.trackingConsent && geoError && (
          <div className="absolute inset-x-3 bottom-3 z-30 flex items-start gap-2.5 rounded-[24px] bg-white p-4 shadow-[0_18px_44px_rgba(0,0,0,0.35)]">
            <MapPin className="mt-0.5 size-5 shrink-0 text-black" strokeWidth={1.6} />
            <p className="text-sm leading-snug text-black/70">
              <strong className="text-black">Sem localização.</strong> {geoError} O mapa fica centrado em Lisboa
              aproximada.
            </p>
          </div>
        )}

        <span className="absolute bottom-1.5 right-2.5 z-20 text-[10px] font-medium text-white/70">
          © OpenStreetMap
        </span>

        {/* Cartão da pessoa tocada */}
        <AnimatePresence>
          {selected && (
            <motion.div
              initial={{ y: 90, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 90, opacity: 0 }}
              transition={{ type: "spring", stiffness: 420, damping: 34 }}
              className="absolute inset-x-3 bottom-3 z-40 rounded-[24px] bg-white p-4 shadow-[0_18px_44px_rgba(0,0,0,0.4)]"
            >
              <div className="flex items-center gap-3">
                <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-full bg-black/[0.08] font-bold text-black">
                  {selected.avatarUrl ? (
                    <img src={selected.avatarUrl} alt="" className="h-full w-full object-cover" />
                  ) : (
                    initials(selected.name)
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-bold text-black">{selected.name}</p>
                  <p className="text-sm text-black/55">
                    {selected.status === "running" ? "A correr" : "Parado(a)"} · {fmtDistance(selected.distanceM)}
                    {fmtPace(selected.speedMps) ? ` · ${fmtPace(selected.speedMps)}` : ""}
                    {selected.approx ? " · posição aproximada" : ""}
                  </p>
                </div>
                <button
                  aria-label="Fechar"
                  onClick={() => setSelected(null)}
                  className="pressable flex size-8 items-center justify-center rounded-full bg-black/[0.06] text-black"
                >
                  <X className="size-4" strokeWidth={1.7} />
                </button>
              </div>
              <div className="mt-3 grid grid-cols-4 gap-2">
                {!selected.isFriend && (
                  <PersonAction icon={UserPlus} label="Adicionar" onClick={() => props.onAdd(selected)} />
                )}
                <PersonAction icon={MessageCircle} label="Mensagem" onClick={() => props.onMessage(selected)} />
                <PersonAction icon={Phone} label="Ligar" onClick={() => props.onCall(selected)} />
                <PersonAction icon={Footprints} label="Convidar" onClick={() => props.onInviteRun(selected)} />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Controlos de atividade e visibilidade */}
      {privacy.trackingConsent && (
        <>
          <div className="flex gap-2">
            {!activity ? (
              <button
                onClick={startActivity}
                className="pressable flex flex-1 items-center justify-center gap-2 rounded-full bg-black py-3.5 font-bold text-white"
              >
                <Play className="size-4" strokeWidth={1.8} /> Iniciar atividade
              </button>
            ) : (
              <>
                <button
                  onClick={() => setRunning((r) => !r)}
                  className="pressable flex-1 rounded-full bg-black/[0.06] py-3.5 font-bold text-black"
                >
                  {running ? "Estou parado" : "Estou a correr"}
                </button>
                <button
                  onClick={stopActivity}
                  className="pressable flex flex-1 items-center justify-center gap-2 rounded-full bg-black py-3.5 font-bold text-white"
                >
                  <Square className="size-4" strokeWidth={1.8} /> Parar atividade
                </button>
              </>
            )}
            <button
              onClick={props.onOpenPrivacy}
              aria-label="Privacidade da localização"
              className="pressable flex size-[50px] shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-black"
            >
              <ShieldCheck className="size-5" strokeWidth={1.6} />
            </button>
          </div>
          <div>
            <p className="section-label mb-2">Quem me vê no mapa</p>
            <div className="grid grid-cols-4 gap-1 rounded-full bg-black/[0.05] p-1">
              {visibilityOptions.map((o) => (
                <button
                  key={o.id}
                  onClick={() => onPrivacyChange({ ...privacy, visibility: o.id })}
                  className={`pressable rounded-full py-2 text-[13px] font-semibold transition-colors ${
                    privacy.visibility === o.id ? "bg-black text-white" : "text-black/55"
                  }`}
                >
                  {o.label}
                </button>
              ))}
            </div>
            <p className="mt-2 px-1 text-xs leading-snug text-black/50">
              Estranhos veem só uma posição aproximada; a exata é só para amigos autorizados. Sem histórico público
              de localização — a presença expira quando paras.
            </p>
          </div>
        </>
      )}
    </div>
  );
}

function PersonAction({
  icon: Icon,
  label,
  onClick,
}: {
  icon: typeof UserPlus;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      onClick={onClick}
      className="pressable flex flex-col items-center gap-1 rounded-2xl bg-black/[0.05] py-2.5 text-xs font-semibold text-black"
    >
      <Icon className="size-5" strokeWidth={1.6} />
      {label}
    </button>
  );
}
