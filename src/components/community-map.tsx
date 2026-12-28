// Mapa 3D real da Comunidade Sar Scan — MapLibre GL (open source) + tiles
// vetoriais OpenStreetMap gratuitos da OpenFreeMap (sem chave, sem custo).
// Edifícios 3D verdadeiros (fill-extrusion com render_height do OSM),
// pitch ~60°, câmara a rodar com o rumo de quem anda, cores próprias Sar
// Scan (branco/preto/verde menta) aplicadas sobre o estilo base.
//
// Gestos (regra do Zerox): o dedo no mapa é SÓ do mapa. touch-action:none,
// overscroll contido, touchmove não-passivo com preventDefault e propagação
// cortada — nunca muda de aba, nunca faz scroll/pull-refresh da página.
// Pinch = zoom/rotação do mapa; botões +/- e tela cheia também.
//
// Privacidade (regra do Zerox): o GPS NUNCA é pedido antes do consentimento
// explícito (settings.trackingConsent). Sem consentimento/sem permissão, o
// mapa mostra Lisboa aproximada e uma explicação clara. Dentro de uma zona
// segura, a presença nunca é publicada. Parar a atividade sai do mapa na hora.
// Rastro: linha própria conforme anda; dos outros, só de amigos autorizados
// com posição exata (estranhos aproximados nunca ganham rastro preciso).
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useDragControls } from "motion/react";
import {
  Crosshair,
  EyeOff,
  LocateFixed,
  MapPin,
  Maximize,
  Minimize,
  Minus,
  Navigation,
  Pause,
  Play,
  Plus,
  ShieldCheck,
  Square,
  UserPlus,
  MessageCircle,
  Phone,
  Footprints,
  Flag,
  Route as RouteIcon,
  X,
} from "lucide-react";
import type { GeoJSONSource, Map as MLMap, Marker as MLMarker } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { toast } from "@/lib/toast";
import { useTranslation } from "@/lib/strings";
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
  /** Precisão para quem me vê: exata (amigos autorizados) ou aproximada
   *  (deslocada 60–100 m). Estranhos: aproximada sempre. */
  locationMode: "exact" | "approx";
  safeZones: SafeZone[];
}

export const DEFAULT_PRIVACY: PrivacySettings = {
  trackingConsent: false,
  publicProfile: false,
  visibility: "friends",
  locationMode: "approx",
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
  /** false = aba escondida mas mapa MANTIDO VIVO (pré-carregado, sem recarregar). */
  active?: boolean;
  /** Localização partilhada no chat: abrir aqui dentro + rota a pé. */
  routeRequest?: { lat: number; lng: number; label: string; nonce: number } | null;
  /** Admin isento da pausa por velocidade anormal. */
  speedExempt?: boolean;
}

const LISBON = { lat: 38.7223, lng: -9.1393 };
const MINT = "#aeff00";
const PITCH = 60;
/** Estilo vetorial gratuito, sem chave (OpenFreeMap / OpenStreetMap). */
const STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";

// ---------- geo helpers ----------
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
function fmtDistance(m: number | null, decimalSep = ".") {
  if (m == null || !Number.isFinite(m)) return "";
  if (m < 950) return `${Math.round(m / 10) * 10} m`;
  const val = (m / 1000).toFixed(1);
  return `${decimalSep === "," ? val.replace(".", ",") : val} km`;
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
  return (
    name
      .split(/\s+/)
      .filter(Boolean)
      .slice(0, 2)
      .map((w) => w[0]!.toUpperCase())
      .join("") || "?"
  );
}

/** NearbyPerson da lib -> marcador. Estranhos: aproximada sempre. */
function toMapPerson(raw: NearbyPerson, friendIds: Set<string>): MapPerson | null {
  if (!raw.userId || !Number.isFinite(raw.lat) || !Number.isFinite(raw.lng)) return null;
  const isFriend = friendIds.has(raw.userId);
  // Servidor decide: aproximada = desvio real de 60–100 m (perto, não
  // exata, não longe); exata só corrida aceite em comum / modo exacto.
  const approx = raw.approx;
  const shown = { lat: raw.lat, lng: raw.lng };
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

function RunTimerReadout({
  startedAt,
  totalPausedRef,
  pausedSinceRef,
  routeM,
  showPace = false,
}: {
  startedAt: number | null;
  totalPausedRef: React.MutableRefObject<number>;
  pausedSinceRef: React.MutableRefObject<number | null>;
  routeM: number;
  showPace?: boolean;
}) {
  const [, setClock] = useState(0);
  useEffect(() => {
    if (!startedAt) return;
    const id = window.setInterval(() => {
      if (!document.hidden) setClock((c) => c + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [startedAt]);

  const now = Date.now();
  const elapsed = startedAt
    ? Math.max(
        0,
        Math.floor(
          (now - startedAt - totalPausedRef.current -
            (pausedSinceRef.current ? now - pausedSinceRef.current : 0)) /
            1000,
        ),
      )
    : 0;
  const avgPace = showPace && routeM > 50 && elapsed > 0 ? fmtPace(routeM / elapsed) : null;
  return (
    <>
      {fmtDistance(routeM) || "0 m"} · {String(Math.floor(elapsed / 60)).padStart(2, "0")}:
      {String(elapsed % 60).padStart(2, "0")}
      {avgPace ? ` · ${avgPace}` : ""}
    </>
  );
}

// ---------- estilo Sar Scan sobre o OpenFreeMap ----------
/**
 * Recolore o estilo base para a paleta Sar Scan (branco/preto/verde),
 * troca os edifícios planos/extrudidos do tema pelos nossos edifícios 3D
 * e cria as fontes/camadas de rastro (minha linha + autorizados).
 * Idempotente: pode correr outra vez após um setStyle de recuperação.
 */
function applySarStyle(map: MLMap) {
  // Estilo OFICIAL OpenFreeMap liberty SEM modificações (regra Zerox
  // 2026-12-27): a recoloração própria anterior pintava fundo/fills de
  // verde-pálido e estradas de branco — ruas invisíveis, só fundo verde
  // no telemóvel. Aqui NÃO se toca em cores/camadas do tema; só se
  // acrescentam edifícios 3D (se o tema não os trouxer) e o rastro.
  const style = map.getStyle();
  if (!style?.layers) return;
  let buildingSource = "openmaptiles";
  let firstSymbolId: string | undefined;
  let has3d = false;
  for (const layer of style.layers) {
    if (layer.type === "symbol" && !firstSymbolId) firstSymbolId = layer.id;
    if (layer.type === "fill-extrusion") has3d = true;
    const sourceLayer = "source-layer" in layer ? layer["source-layer"] : undefined;
    if (sourceLayer === "building" && "source" in layer && typeof layer.source === "string") {
      buildingSource = layer.source;
    }
  }
  if (has3d) {
    // Liberty traz building-3d oficial (minzoom 14, opacity 0.8): garantir
    // visível e legível — sem isto, a zoom/pitch normais os cubos somem.
    for (const layer of style.layers) {
      if (layer.type === "fill-extrusion") {
        map.setLayoutProperty(layer.id, "visibility", "visible");
        map.setLayerZoomRange(layer.id, 13, 24);
        map.setPaintProperty(layer.id, "fill-extrusion-opacity", 0.95);
      }
      if (layer.type === "symbol" && layer.layout && "text-field" in layer.layout) {
        try {
          map.setPaintProperty(layer.id, "text-halo-color", "rgba(255,255,255,0.9)");
          map.setPaintProperty(layer.id, "text-halo-width", 1.4);
          map.setPaintProperty(layer.id, "text-halo-blur", 0.4);
        } catch { /* camada sem texto */ }
      }
    }
  } else
  // Edifícios 3D verdadeiros: altura real do OSM (render_height).
  if (!map.getLayer("sar-buildings-3d") && map.getSource(buildingSource)) {
    map.addLayer(
      {
        id: "sar-buildings-3d",
        type: "fill-extrusion",
        source: buildingSource,
        "source-layer": "building",
        minzoom: 14.5,
        filter: ["!=", ["get", "hide_3d"], true],
        paint: {
          "fill-extrusion-color": [
            "interpolate",
            ["linear"],
            ["coalesce", ["get", "render_height"], 8],
            0,
            "#e8e0d8",
            15,
            "#ddd2c4",
            40,
            "#cbbba6",
            90,
            "#a08b74",
          ],
          "fill-extrusion-height": [
            "interpolate",
            ["linear"],
            ["zoom"],
            14.5,
            0,
            15.5,
            ["coalesce", ["get", "render_height"], 8],
          ],
          "fill-extrusion-base": ["coalesce", ["get", "render_min_height"], 0],
          "fill-extrusion-opacity": 0.96,
          "fill-extrusion-vertical-gradient": true,
        },
      },
      firstSymbolId,
    );
  }

  // Rastro: outros autorizados (tracejado escuro) por baixo da minha linha.
  const emptyLine = lineCollection([]);
  if (!map.getSource("sar-trails-other")) {
    map.addSource("sar-trails-other", { type: "geojson", data: emptyLine });
  }
  if (!map.getSource("sar-route-me")) {
    map.addSource("sar-route-me", { type: "geojson", data: emptyLine });
  }
  // Rota planeada a pé (destino marcado): tracejado preto por baixo do rastro.
  if (!map.getSource("sar-planned")) {
    map.addSource("sar-planned", { type: "geojson", data: emptyLine });
  }
  const lineLayers: Parameters<MLMap["addLayer"]>[0][] = [
    {
      id: "sar-trails-other-casing",
      type: "line",
      source: "sar-trails-other",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#ffffff", "line-width": 5, "line-opacity": 0.85 },
    },
    {
      id: "sar-trails-other",
      type: "line",
      source: "sar-trails-other",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: {
        "line-color": "#2b4500",
        "line-width": 3,
        "line-dasharray": [2, 1.4],
        "line-opacity": 0.9,
      },
    },
    {
      id: "sar-planned-casing",
      type: "line",
      source: "sar-planned",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#ffffff", "line-width": 7, "line-opacity": 0.9 },
    },
    {
      id: "sar-planned",
      type: "line",
      source: "sar-planned",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#111111", "line-width": 4, "line-dasharray": [1.6, 1.2] },
    },
    {
      id: "sar-route-me-casing",
      type: "line",
      source: "sar-route-me",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": "#052e16", "line-width": 8, "line-opacity": 0.55 },
    },
    {
      id: "sar-route-me",
      type: "line",
      source: "sar-route-me",
      layout: { "line-cap": "round", "line-join": "round" },
      paint: { "line-color": MINT, "line-width": 5 },
    },
  ];
  for (const layer of lineLayers) {
    if (!map.getLayer(layer.id)) map.addLayer(layer, firstSymbolId);
  }
}

function lineCollection(lines: { lat: number; lng: number }[][]) {
  return {
    type: "FeatureCollection" as const,
    features: lines
      .filter((l) => l.length > 1)
      .map((l) => ({
        type: "Feature" as const,
        properties: {},
        geometry: {
          type: "LineString" as const,
          coordinates: l.map((p) => [p.lng, p.lat]),
        },
      })),
  };
}

// ---------- marcadores DOM (avatar + nome, sem innerHTML) ----------
interface MarkerEntry {
  marker: MLMarker;
  chip: HTMLSpanElement;
  ring: HTMLSpanElement;
  cone?: SVGSVGElement;
}

function avatarSpan(size: number, border: string): HTMLSpanElement {
  const ring = document.createElement("span");
  ring.style.cssText = [
    "display:flex",
    "align-items:center",
    "justify-content:center",
    `width:${size}px`,
    `height:${size}px`,
    "border-radius:9999px",
    `border:3px solid ${border}`,
    "background:#fff",
    "color:#000",
    "font-weight:800",
    `font-size:${Math.round(size * 0.34)}px`,
    "overflow:hidden",
    "box-shadow:0 10px 24px rgba(0,0,0,0.35)",
    "flex:none",
  ].join(";");
  return ring;
}

function setAvatar(ring: HTMLSpanElement, avatarUrl: string | null, name: string) {
  const current = ring.dataset.avatar ?? "";
  const next = avatarUrl ?? "";
  if (current === next && ring.dataset.name === name) return;
  ring.dataset.avatar = next;
  ring.dataset.name = name;
  ring.replaceChildren();
  if (avatarUrl) {
    const img = document.createElement("img");
    img.src = avatarUrl;
    img.alt = "";
    img.draggable = false;
    img.style.cssText = "width:100%;height:100%;object-fit:cover;pointer-events:none";
    ring.appendChild(img);
  } else {
    ring.textContent = initials(name);
  }
}

function createPersonMarkerEl(person: MapPerson, onClick: () => void): Omit<MarkerEntry, "marker"> & { el: HTMLButtonElement } {
  const el = document.createElement("button");
  el.type = "button";
  el.style.cssText =
    "display:flex;flex-direction:column;align-items:center;background:none;border:0;padding:0;cursor:pointer;touch-action:none";
  el.setAttribute("aria-label", person.name);
  const chip = document.createElement("span");
  chip.style.cssText =
    "margin-bottom:4px;max-width:120px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;border-radius:9999px;background:rgba(0,0,0,0.88);color:#fff;padding:4px 10px;font-size:11px;font-weight:600;pointer-events:none";
  const ring = avatarSpan(44, person.status === "running" ? MINT : "#ffffff");
  const tip = document.createElement("span");
  tip.style.cssText =
    "width:10px;height:10px;background:#fff;transform:translateY(-5px) rotate(45deg);pointer-events:none";
  const shadow = document.createElement("span");
  shadow.style.cssText =
    "width:20px;height:6px;border-radius:9999px;background:rgba(0,0,0,0.35);filter:blur(2px);pointer-events:none";
  el.append(chip, ring, tip, shadow);
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    onClick();
  });
  return { el, chip, ring };
}

function updatePersonMarker(entry: MarkerEntry, person: MapPerson) {
  const pace = fmtPace(person.speedMps);
  entry.chip.textContent = `${person.name.split(" ")[0]}${pace ? ` · ${pace}` : ""} · ${fmtDistance(person.distanceM)}`;
  entry.ring.style.borderColor = person.status === "running" ? MINT : "#ffffff";
  setAvatar(entry.ring, person.avatarUrl, person.name);
}

export function CommunityMap(props: CommunityMapProps) {
  const { t, lang } = useTranslation();
  const decSep = lang === "en" ? "." : ",";
  const fmtDist = useCallback((m: number | null) => fmtDistance(m, decSep), [decSep]);
  const { myId, privacy, onPrivacyChange } = props;
  const wrapRef = useRef<HTMLDivElement>(null);
  const mapContainerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const mlRef = useRef<typeof import("maplibre-gl") | null>(null);
  const [mapReady, setMapReady] = useState(false);
  const [rendering, setRendering] = useState(true); // "A carregar mapa…" até idle
  const active = props.active !== false;
  const [mapSlow, setMapSlow] = useState(false);
  const [controlsOpen, setControlsOpen] = useState(false);
  const [runSheetPhase, setRunSheetPhase] = useState<
    "closed" | "wide" | "open" | "closing-down" | "closing-narrow"
  >("closed");
  const runCardDrag = useDragControls();
  const runCardContentRef = useRef<HTMLDivElement>(null);
  const runPillMeasureRef = useRef<HTMLDivElement>(null);
  const runBodyMeasureRef = useRef<HTMLDivElement>(null);
  const runPhaseTimerRef = useRef<number | null>(null);
  const [pillWidth, setPillWidth] = useState(176);
  const [bodyHeight, setBodyHeight] = useState(320);

  // Medição e transição em duas fases declaradas abaixo dos estados de atividade/rota.

  useEffect(() => {
    if (runPhaseTimerRef.current) {
      window.clearTimeout(runPhaseTimerRef.current);
      runPhaseTimerRef.current = null;
    }
    if (controlsOpen) {
      // Fase 1: estica na horizontal até à largura total.
      setRunSheetPhase((prev) => (prev === "open" ? "open" : "wide"));
      runPhaseTimerRef.current = window.setTimeout(() => {
        // Fase 2: depois de esticar, sobe na vertical com o conteúdo junto.
        setRunSheetPhase("open");
      }, 210);
    } else {
      setRunSheetPhase((prev) => {
        if (prev === "closed") return "closed";
        // Fase 1 (fechar): desce na vertical com o conteúdo junto.
        runPhaseTimerRef.current = window.setTimeout(() => {
          // Fase 2 (fechar): recolhe na horizontal de volta ao tamanho da pílula.
          setRunSheetPhase("closing-narrow");
          runPhaseTimerRef.current = window.setTimeout(() => {
            setRunSheetPhase("closed");
          }, 210);
        }, 230);
        return "closing-down";
      });
    }
    return () => {
      if (runPhaseTimerRef.current) {
        window.clearTimeout(runPhaseTimerRef.current);
        runPhaseTimerRef.current = null;
      }
    };
  }, [controlsOpen]);
  const [locatePrompt, setLocatePrompt] = useState(false);
  const [confirmStop, setConfirmStop] = useState(false);
  const [speedPaused, setSpeedPaused] = useState(false);
  const speedPausedRef = useRef(false);
  const pausedSinceRef = useRef<number | null>(null);
  const totalPausedRef = useRef(0);
  const [locateDismissed, setLocateDismissed] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [cssFullscreen, setCssFullscreen] = useState(false);
  const [bearing, setBearing] = useState(0);
  // Perspetiva da câmara (Zerox): oblíqua 3D (60°) ou de cima para baixo
  // (0°). O utilizador muda no botão 3D/2D ou com dois dedos (touchPitch);
  // o seguir-me respeita a perspetiva escolhida, nunca a força.
  const [pitchMode, setPitchMode] = useState<"oblique" | "top">("oblique");
  const pitchRef = useRef(PITCH);
  const zoomTargetRef = useRef<number | null>(null);
  const interactingRef = useRef(0); // gestos do dedo em curso: bússola cede

  const [pos, setPos] = useState<{ lat: number; lng: number; speed: number | null } | null>(null);
  // Sem posição ao fim de 5 s: prompt claro para permitir localização.
  // (Depois de `pos`: nas dependências antes da declaração = TDZ, crash
  // "Cannot access 'R' before initialization" ao abrir a Comunidade.)
  useEffect(() => {
    if (pos) { setLocatePrompt(false); return; }
    const id = setTimeout(() => setLocatePrompt(true), 5000);
    return () => clearTimeout(id);
  }, [pos]);
  const [geoError, setGeoError] = useState<string | null>(null);
  const [activity, setActivity] = useState(false); // atividade a decorrer = visível
  const [running, setRunning] = useState(true); // estado a correr / parado
  const [follow, setFollow] = useState(true);
  // Bússola tempo real (Zerox): ícone ativo = mapa/cone rodam continuamente
  // com a frente do telemóvel; desativado = não recalcula, liberdade total.
  const [compassOn, setCompassOn] = useState(true);
  const compassRef = useRef(true);
  compassRef.current = compassOn;
  const [people, setPeople] = useState<MapPerson[]>([]);
  const [selected, setSelected] = useState<MapPerson | null>(null);
  const [route, setRoute] = useState<{ lat: number; lng: number }[]>([]);
  const [routeM, setRouteM] = useState(0);
  // Rota a pé até destino marcado no mapa (OSRM foot, grátis).
  const [planned, setPlanned] = useState<{ coords: { lat: number; lng: number }[]; distanceM: number; durationS: number; dest: { lat: number; lng: number }; label?: string } | null>(null);

  // Mede a largura exata da pílula fechada e a altura real do corpo expandido
  // para animar em duas fases líquidas sem distorcer o texto.
  useEffect(() => {
    const pill = runPillMeasureRef.current;
    if (pill && runSheetPhase === "closed") {
      const w = Math.ceil(pill.scrollWidth);
      if (w > 60) setPillWidth(w);
    }
  }, [activity, running, routeM, runSheetPhase, privacy.trackingConsent]);

  useEffect(() => {
    const body = runBodyMeasureRef.current;
    if (!body) return;
    const update = () => {
      const h = Math.ceil(body.scrollHeight);
      if (h > 40) setBodyHeight(Math.min(h, Math.round(window.innerHeight * 0.56)));
    };
    update();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(update);
    ro.observe(body);
    return () => ro.disconnect();
  }, [activity, people.length, planned, runSheetPhase]);

  const [navigating, setNavigating] = useState(false);
  const navigatingRef = useRef(false);
  navigatingRef.current = navigating;
  const plannedRef = useRef(planned);
  plannedRef.current = planned;
  // Trocar rota/atividade ativa NUNCA cancela do nada: confirma primeiro.
  const [pendingDest, setPendingDest] = useState<{ lat: number; lng: number; label?: string } | null>(null);
  const lastRecalcRef = useRef(0);
  const [pickingDest, setPickingDest] = useState(false);
  const pickingDestRef = useRef(false);
  pickingDestRef.current = pickingDest;
  const [routeBusy, setRouteBusy] = useState(false);
  const destMarkerRef = useRef<MLMarker | null>(null);
  const [startedAt, setStartedAt] = useState<number | null>(null);

  const headingRef = useRef(0);
  const targetHeadingRef = useRef(0);
  const [heading, setHeading] = useState(0);
  const posRef = useRef(pos);
  posRef.current = pos;
  const stateRef = useRef({ privacy, activity, running });
  stateRef.current = { privacy, activity, running };
  const publishedVisibleRef = useRef(false);
  const followRef = useRef(follow);
  followRef.current = follow;
  const peopleRef = useRef<MapPerson[]>([]);
  const personMarkersRef = useRef(new Map<string, MarkerEntry>());
  const meMarkerRef = useRef<MarkerEntry | null>(null);
  const trailsRef = useRef(new Map<string, { lat: number; lng: number }[]>());

  const inSafeZone = useMemo(() => {
    if (!pos) return null;
    return privacy.safeZones.find((z) => haversineM(pos, z) <= z.radiusM) ?? null;
  }, [pos, privacy.safeZones]);
  const visibleNow =
    privacy.trackingConsent && activity && privacy.visibility !== "invisible" && !inSafeZone && !!pos;

  // ---------- mapa MapLibre (carregado só quando o mapa monta) ----------
  useEffect(() => {
    let cancelled = false;
    let map: MLMap | null = null;
    const slowTimer = setTimeout(() => {
      if (!cancelled) setMapSlow(true);
    }, 6000);

    void (async () => {
      const ml = await import("maplibre-gl");
      // CAUSA RAIZ do loading infinito (2026-12-26): sem isto, o MapLibre
      // procura o worker em ./maplibre-gl-worker.mjs ao lado do chunk
      // bundlado; esse ficheiro não existe nos assets e a Vercel devolve
      // index.html — o worker morre, os tiles nunca processam e o evento
      // "load" nunca dispara. Importar o worker pelo Vite (?worker&url)
      // emite-o como asset real e setWorkerUrl aponta para ele.
      const workerMod = await import("maplibre-gl/dist/maplibre-gl-csp-worker.js?worker&url");
      ml.setWorkerUrl(workerMod.default);
      // Nascer só visível e com tamanho real (nunca escondido/zero):
      // contentor sem tamanho = canvas sem tiles (fundo bege do Liberty).
      for (let i = 0; i < 60 && !cancelled; i++) {
        const el = mapContainerRef.current;
        if (el && el.clientWidth > 0 && el.clientHeight > 0) break;
        await new Promise((r) => requestAnimationFrame(r));
      }
      if (cancelled || !mapContainerRef.current) return;
      mlRef.current = ml;
      const start = posRef.current ?? LISBON;
      map = new ml.Map({
        container: mapContainerRef.current,
        style: STYLE_URL,
        center: [start.lng, start.lat],
        zoom: 16.3,
        pitch: PITCH,
        minPitch: 0,
        maxPitch: 70,
        bearing: headingRef.current,
        minZoom: 2,
        maxZoom: 19,
        // Um dedo arrasta o mapa (nunca a página); pinch faz zoom/roda.
        cooperativeGestures: false,
        dragPan: true,
        dragRotate: true,
        touchZoomRotate: true,
        touchPitch: true,
        scrollZoom: true,
        doubleClickZoom: true,
        keyboard: false,
        attributionControl: false,
        fadeDuration: 0,
        // Vetores nítidos em qualquer zoom: render à densidade real do
        // ecrã, sem teto, e re-render vetorial a cada zoom.
        pixelRatio: window.devicePixelRatio || 1,
        renderWorldCopies: false,
      });
      mapRef.current = map;
      map.addControl(new ml.AttributionControl({ compact: true }), "bottom-left");

      // SEM prova de pixels: readPixels num canvas WebGL sem
      // preserveDrawingBuffer lê o buffer já limpo = "vazio" sempre, e
      // isso forçava outro mapa no telemóvel do Zerox. Regra dele:
      // SÓ OpenFreeMap Liberty, nenhum outro mapa/estilo carrega, nunca.
      map.once("style.load", () => {
        if (cancelled || !map) return;
        applySarStyle(map);
        clearTimeout(slowTimer);
        setMapSlow(false);
        setMapReady(true); // gestos/marcadores já
        map.resize();
      });
      // Canvas acompanha o contentor (barra do browser, rotação, fullscreen):
      // tamanho errado = tiles cortados nas bordas/centro vazio.
      const ro = new ResizeObserver(() => { map?.resize(); });
      if (mapContainerRef.current) ro.observe(mapContainerRef.current);
      (map as unknown as { __sarRo?: ResizeObserver }).__sarRo = ro;
      map.on("error", (e) => {
        // Erro de estilo/tiles/worker: mostrar retry em vez de loading eterno.
        if (!cancelled && !map?.loaded()) {
          console.warn("[mapa] erro MapLibre:", e.error?.message ?? e);
          setMapSlow(true);
        }
      });
      // Arrastar/rodar à mão desliga o seguir; pinch-zoom mantém o seguir.
      // CAUSA da bússola morta (2026-12-27): setBearing/easeTo programáticos
      // também disparam rotatestart/dragstart/pitchstart — sem distinguir,
      // a primeira rotação da bússola desligava a própria bússola
      // (setCompassOn(false)) e o cone/mapa nunca rodavam ao virar o
      // telemóvel. Só gesto REAL do utilizador traz originalEvent.
      const stopFollow = () => {
        if (followRef.current) setFollow(false);
      };
      const isUserGesture = (e: unknown) =>
        !!(e as { originalEvent?: Event } | undefined)?.originalEvent;
      // Bússola ativa NUNCA bloqueia o dedo (Zerox): durante zoom/
      // arrastar/rodar câmara/pitch o tick cede por completo; ao largar,
      // a sincronização retoma (centra em ti e gira ao teu redor).
      // Sem bússola, arrastar/rodar desliga o seguir como antes.
      const gestureStart = (e: unknown) => {
        if (!isUserGesture(e)) return;
        interactingRef.current += 1;
        zoomTargetRef.current = null;
        if (!compassRef.current) stopFollow();
      };
      const gestureEnd = () => {
        interactingRef.current = Math.max(0, interactingRef.current - 1);
      };
      map.on("dragstart", gestureStart); map.on("dragend", gestureEnd);
      map.on("rotatestart", gestureStart); map.on("rotateend", gestureEnd);
      map.on("pitchstart", gestureStart); map.on("pitchend", gestureEnd);
      map.on("zoomstart", gestureStart); map.on("zoomend", gestureEnd);
      map.on("pitchend", () => {
        if (!map) return;
        pitchRef.current = map.getPitch();
        setPitchMode(map.getPitch() < 15 ? "top" : "oblique");
      });
      let bearingRaf = 0;
      let lastBearingState = 0;
      map.on("rotate", () => {
        if (!map) return;
        // Cone direto no DOM a cada rotação (sem re-render): frente real
        // = rumo da bússola menos bearing atual do mapa.
        const cone = meMarkerRef.current?.cone;
        if (cone) {
          cone.style.transform = `translate(-50%,-50%) rotate(${headingRef.current - map.getBearing()}deg)`;
        }
        // Estado só para o ícone da bússola: ~10 fps chega e evita
        // re-render do componente inteiro a 60 fps durante a rotação.
        const now = performance.now();
        if (bearingRaf || now - lastBearingState < 100) return;
        lastBearingState = now;
        bearingRaf = requestAnimationFrame(() => {
          bearingRaf = 0;
          if (map) setBearing(map.getBearing());
        });
      });
    })().catch((err) => {
      console.warn("[mapa] falha a iniciar MapLibre:", err);
      if (!cancelled) setMapSlow(true); });

    return () => {
      cancelled = true;
      clearTimeout(slowTimer);
      for (const entry of personMarkersRef.current.values()) entry.marker.remove();
      personMarkersRef.current.clear();
      meMarkerRef.current?.marker.remove();
      meMarkerRef.current = null;
      (map as unknown as { __sarRo?: ResizeObserver } | null)?.__sarRo?.disconnect();
      map?.remove();
      mapRef.current = null;
      setMapReady(false);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const retryStyle = useCallback(() => {
    const map = mapRef.current;
    if (!map) {
      window.location.reload(); // import do MapLibre falhou: recomeçar limpo
      return;
    }
    setMapSlow(false);
    // Retry recarrega SÓ o Liberty (nenhum outro estilo, regra Zerox).
    map.setStyle(STYLE_URL);
    map.once("style.load", () => {
      applySarStyle(map);
      map.resize();
    });
    setTimeout(() => {
      if (!map.loaded()) setMapSlow(true);
    }, 8000);
  }, []);

  // Ao voltar à aba Mapa: mapa já vivo, só resize + carregando até renderizar.
  useEffect(() => {
    if (!active) return;
    const map = mapRef.current;
    if (!map || !mapReady) return;
    setRendering(true);
    map.resize();
    const done = () => setRendering(false);
    map.once("idle", done);
    const t = setTimeout(done, 2500);
    return () => { clearTimeout(t); map.off("idle", done); };
  }, [active, mapReady]);

  // Trava total dos gestos: nada sai do mapa para a aba/scroll da página.
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const prevent = (e: Event) => e.preventDefault();
    el.addEventListener("touchmove", prevent, { passive: false });
    el.addEventListener("gesturestart", prevent, { passive: false });
    el.addEventListener("gesturechange", prevent, { passive: false });
    return () => {
      el.removeEventListener("touchmove", prevent);
      el.removeEventListener("gesturestart", prevent);
      el.removeEventListener("gesturechange", prevent);
    };
  }, []);

  // Bússola em tempo real: deviceorientation contínuo (não só com GPS),
  // suavização por frame e bearing direto — rodar o telemóvel roda o mapa
  // e o cone no mesmo instante. Ícone desativado = nada recalcula.
  useEffect(() => {
    if (!compassOn || !active) return; // escondido: zero rAF/bateria
    // Só rumo ABSOLUTO (norte real): deviceorientationabsolute no
    // Android/Chrome, webkitCompassHeading no iOS. O deviceorientation
    // relativo tem alpha arbitrário/estável e sobrescrevia o absoluto
    // com rumo errado — ignorado assim que existe fonte absoluta.
    // Sem depender de GPS/velocidade: parado ou a andar, virar o
    // telemóvel roda cone+mapa em tempo real.
    let gotAbsolute = false;
    const onOrient = (e: DeviceOrientationEvent) => {
      const webkit = (e as unknown as { webkitCompassHeading?: number }).webkitCompassHeading;
      const isAbsolute = e.type === "deviceorientationabsolute" || e.absolute === true || webkit != null;
      if (!isAbsolute && gotAbsolute) return;
      let h = webkit ?? (e.alpha != null ? 360 - e.alpha : null);
      if (h == null || !Number.isFinite(h)) return;
      if (isAbsolute) gotAbsolute = true;
      const screenAngle = window.screen?.orientation?.angle ?? 0;
      h = (h + screenAngle + 360) % 360;
      targetHeadingRef.current = h;
    };
    window.addEventListener("deviceorientationabsolute", onOrient as EventListener);
    window.addEventListener("deviceorientation", onOrient);
    let raf = 0; let lastState = 0; let lastFrame = performance.now();
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      const dt = Math.min(100, Math.max(1, now - lastFrame));
      lastFrame = now;
      const target = targetHeadingRef.current;
      const diff = ((target - headingRef.current + 540) % 360) - 180;
      // Suavização independente do frame-rate (~constante de 90 ms):
      // segue a mão sem tremor nem atraso visível.
      const k = 1 - Math.exp(-dt / 90);
      headingRef.current = (headingRef.current + diff * k + 360) % 360;
      const map = mapRef.current;
      if (map && mapReady && interactingRef.current === 0) {
        // Bússola ativa fixa/centra EXATAMENTE no utilizador: centro =
        // posição dele a cada frame, mapa gira ao redor dele (não de
        // outro ponto). Pitch/zoom animados aqui dentro — easeTo era
        // cancelado pelo setBearing de cada frame e o botão 3D/2D
        // não funcionava com a bússola ativa.
        const me = posRef.current;
        if (me && followRef.current) map.setCenter([me.lng, me.lat]);
        if (Math.abs(map.getBearing() - headingRef.current) > 0.01)
          map.setBearing(headingRef.current); // programático: não desliga a bússola
        const dp = pitchRef.current - map.getPitch();
        if (Math.abs(dp) > 0.05) map.setPitch(map.getPitch() + dp * (1 - Math.exp(-dt / 160)));
        if (zoomTargetRef.current != null) {
          const dz = zoomTargetRef.current - map.getZoom();
          if (Math.abs(dz) > 0.005) map.setZoom(map.getZoom() + dz * (1 - Math.exp(-dt / 200)));
          else zoomTargetRef.current = null;
        }
      }
      const cone = meMarkerRef.current?.cone;
      if (cone) {
        const b = map && mapReady ? map.getBearing() : headingRef.current;
        cone.style.transform = `translate(-50%,-50%) rotate(${headingRef.current - b}deg)`;
      }
      if (now - lastState > 250) { lastState = now; setHeading(headingRef.current); }
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("deviceorientationabsolute", onOrient as EventListener);
      window.removeEventListener("deviceorientation", onOrient);
    };
  }, [compassOn, mapReady, active]);
  // Cone aponta sempre para a frente real: rumo menos bearing do mapa.
  // Com bússola ativa quem manda é o tick acima (DOM direto, tempo real);
  // este efeito cobre o modo manual/desativado.
  useEffect(() => {
    if (compassOn) return;
    const cone = meMarkerRef.current?.cone;
    if (cone) cone.style.transform = `translate(-50%,-50%) rotate(${heading - bearing}deg)`;
  }, [heading, bearing, pos, compassOn]);

  // Câmara a seguir-me: centro + rumo + pitch 60 (zoom do pinch fica).
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady || !follow) return;
    const c = map.getCenter();
    const target = pos ?? { lat: c.lat, lng: c.lng };
    const movedM = pos ? haversineM({ lat: c.lat, lng: c.lng }, pos) : 0;
    if (movedM < 4) return;
    map.easeTo({
      center: [target.lng, target.lat],
      pitch: pitchRef.current,
      duration: 600,
      essential: true,
    });
  }, [pos, follow, mapReady]);

  // Permissão de localização já dada no telemóvel/browser: ao abrir o
  // mapa, puxa a localização exata automaticamente (Zerox). A presença
  // continua a só ser publicada durante a atividade.
  const autoConsentDoneRef = useRef(false);
  useEffect(() => {
    if (autoConsentDoneRef.current || privacy.trackingConsent) return;
    autoConsentDoneRef.current = true;
    navigator.permissions
      ?.query({ name: "geolocation" as PermissionName })
      .then((st) => {
        if (st.state === "granted") onPrivacyChange({ ...privacy, trackingConsent: true });
      })
      .catch(() => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // GPS — só depois do consentimento explícito. Desligar = parar de imediato.
  useEffect(() => {
    if (!active && !activity) return; // mapa escondido sem atividade: sem GPS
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
    let stable: { lat: number; lng: number } | null = null;
    let lastTs = 0;
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setPos({ lat: p.coords.latitude, lng: p.coords.longitude, speed: p.coords.speed });
        props.onPosition?.({ lat: p.coords.latitude, lng: p.coords.longitude });
      },
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
    );
    const watchId = navigator.geolocation.watchPosition(
      (p) => {
        setGeoError(null);
        const next = { lat: p.coords.latitude, lng: p.coords.longitude, speed: p.coords.speed };
        // Rumo do GPS só sem bússola ativa: com bússola, quem manda é a
        // frente do telemóvel em tempo real (GPS não sobrescreve).
        if (!compassRef.current) {
          if (p.coords.heading != null && Number.isFinite(p.coords.heading) && (p.coords.speed ?? 0) > 0.6) {
            targetHeadingRef.current = p.coords.heading;
          } else if (last && haversineM(last, next) > 12) {
            targetHeadingRef.current = bearingDeg(last, next);
          }
        }
        // Velocidade anormal (>22 km/h): contagem da corrida/fragmentos
        // PAUSA; volta ao normal, retoma sozinha. Admin isento.
        const segD = last ? haversineM(last, next) : 0;
        const segDt = lastTs ? Math.max(0.5, (Date.now() - lastTs) / 1000) : 0;
        const speedMps = p.coords.speed != null && p.coords.speed >= 0
          ? p.coords.speed
          : segDt > 0 ? segD / segDt : 0;
        const abnormal = !props.speedExempt && speedMps > 22 / 3.6;
        if (abnormal !== speedPausedRef.current) {
          speedPausedRef.current = abnormal;
          setSpeedPaused(abnormal);
          if (abnormal) pausedSinceRef.current = Date.now();
          else if (pausedSinceRef.current) {
            totalPausedRef.current += Date.now() - pausedSinceRef.current;
            pausedSinceRef.current = null;
          }
        }
        // Posição própria EXATA e estável (Zerox): sem offset aproximado
        // no meu avatar. Parado, o GPS vagueia dentro da precisão — esses
        // saltos são ignorados (deadband) e o boneco fica onde estou.
        // A andar, suaviza em direção à leitura real sem vaguear.
        const accuracy = p.coords.accuracy ?? 20;
        if (!stable) {
          stable = { lat: next.lat, lng: next.lng };
        } else if (accuracy <= 60) {
          const moveM = haversineM(stable, next);
          const deadband = Math.max(4, Math.min(accuracy * 0.6, 15));
          const moving = speedMps >= 0.8;
          if (moveM >= deadband || (moving && moveM >= 3)) {
            const alpha = moveM > 30 ? 1 : accuracy <= 10 ? 0.65 : accuracy <= 25 ? 0.45 : 0.3;
            stable = {
              lat: stable.lat + (next.lat - stable.lat) * alpha,
              lng: stable.lng + (next.lng - stable.lng) * alpha,
            };
          }
        }
        const filtered = { lat: stable.lat, lng: stable.lng, speed: next.speed };
        // Rastro só a andar de verdade durante atividade/destino: parado
        // não soma metros nem desenha vagueio do GPS.
        if (last && stateRef.current.activity && accuracy <= 40 && !abnormal && speedMps >= 0.5) {
          const d = haversineM(last, filtered);
          if (d >= 5 && d < 120) {
            setRouteM((m) => m + d);
            setRoute((r) => [...r.slice(-800), { lat: filtered.lat, lng: filtered.lng }]);
            last = filtered;
          }
        } else if (!last) {
          last = filtered;
        }
        lastTs = Date.now();
        setPos((prev) =>
          prev && prev.lat === filtered.lat && prev.lng === filtered.lng ? prev : filtered,
        );
        props.onPosition?.({ lat: filtered.lat, lng: filtered.lng });
      },
      (err) => {
        setGeoError(
          err.code === err.PERMISSION_DENIED
            ? t("mapExtra.geoDenied")
            : t("mapExtra.geoRetry"),
        );
      },
      { enableHighAccuracy: true, maximumAge: 3000, timeout: 15000 },
    );
    return () => { navigator.geolocation.clearWatch(watchId); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [privacy.trackingConsent, active, activity]);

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
          locationMode: st.privacy.locationMode,
        } as Parameters<typeof publishPresence>[1]);
        publishedVisibleRef.current = !hide;
      } catch {
        /* servidor da comunidade ainda a ativar — o mapa continua a funcionar */
      }
    },
    [myId],
  );

  // Publicar presença a cada 15 s quando visível (expira aos 60 s no
  // servidor): 3x menos pedidos/bateria sem mudar o que se vê.
  useEffect(() => {
    if (!privacy.trackingConsent || !activity) return; // sem atividade nada a publicar
    void publish();
    const id = setInterval(() => { if (!document.hidden) void publish(); }, 15000);
    return () => clearInterval(id);
  }, [publish, privacy.trackingConsent, privacy.visibility, privacy.locationMode, activity, running, inSafeZone]);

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
    const id = setInterval(() => { if (!document.hidden) void refreshNearby(); }, 10000);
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

  // Relógio da atividade isolado em <RunTimerReadout /> para evitar re-render do mapa a cada 1s.

  // Marcadores tempo real das pessoas (criar/atualizar/remover sem recriar tudo)
  useEffect(() => {
    peopleRef.current = people;
    const map = mapRef.current;
    const ml = mlRef.current;
    if (!map || !ml || !mapReady) return;
    const seen = new Set<string>();
    for (const person of people) {
      seen.add(person.id);
      let entry = personMarkersRef.current.get(person.id);
      if (!entry) {
        const id = person.id;
        const built = createPersonMarkerEl(person, () => {
          const current = peopleRef.current.find((p) => p.id === id);
          if (current) setSelected(current);
        });
        const marker = new ml.Marker({ element: built.el, anchor: "bottom" })
          .setLngLat([person.lng, person.lat])
          .addTo(map);
        entry = { marker, chip: built.chip, ring: built.ring };
        personMarkersRef.current.set(person.id, entry);
      } else {
        entry.marker.setLngLat([person.lng, person.lat]);
      }
      updatePersonMarker(entry, person);
    }
    for (const [id, entry] of personMarkersRef.current) {
      if (!seen.has(id)) {
        entry.marker.remove();
        personMarkersRef.current.delete(id);
      }
    }
    // Cartão aberto acompanha a pessoa em tempo real.
    setSelected((cur) => (cur ? (people.find((p) => p.id === cur.id) ?? null) : cur));
  }, [people, mapReady]);

  // Rastro dos outros: só amigos autorizados com posição exata.
  useEffect(() => {
    const trails = trailsRef.current;
    const authorized = new Set<string>();
    for (const person of people) {
      // Rastro só durante corrida ativa: parou/saiu = rastro desaparece.
      if (!person.isFriend || person.approx || person.status !== "running") continue;
      authorized.add(person.id);
      const trail = trails.get(person.id) ?? [];
      const lastPoint = trail[trail.length - 1];
      if (!lastPoint || haversineM(lastPoint, person) >= 8) {
        trails.set(person.id, [...trail.slice(-400), { lat: person.lat, lng: person.lng }]);
      }
    }
    for (const id of trails.keys()) {
      if (!authorized.has(id)) trails.delete(id);
    }
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const source = map.getSource("sar-trails-other") as GeoJSONSource | undefined;
    source?.setData(lineCollection([...trails.values()]));
  }, [people, mapReady]);

  // Minha linha de percurso conforme ando.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const source = map.getSource("sar-route-me") as GeoJSONSource | undefined;
    source?.setData(lineCollection([route]));
  }, [route, mapReady]);

  // Linha da rota planeada a pé.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const source = map.getSource("sar-planned") as GeoJSONSource | undefined;
    source?.setData(lineCollection(planned ? [planned.coords] : []));
  }, [planned, mapReady]);

  const planRouteTo = useCallback(async (
    dest: { lat: number; lng: number },
    label?: string,
    opts?: { force?: boolean; from?: { lat: number; lng: number }; silent?: boolean },
  ) => {
    // Já há rota/atividade ativa e o destino muda: perguntar, nunca
    // cancelar do nada (Zerox).
    const cur = plannedRef.current;
    const sameDest = cur && haversineM(cur.dest, dest) < 25;
    if (!opts?.force && !sameDest && (cur || stateRef.current.activity)) {
      setPendingDest({ ...dest, label });
      setPickingDest(false);
      return;
    }
    const from = opts?.from ?? posRef.current;
    if (!from) { toast.error(t("community.safeZoneNeedLoc")); return; }
    setRouteBusy(true);
    const path = `${from.lng},${from.lat};${dest.lng},${dest.lat}?overview=full&geometries=geojson`;
    const urls = [
      `https://routing.openstreetmap.de/routed-foot/route/v1/driving/${path}`,
      `https://router.project-osrm.org/route/v1/foot/${path}`,
    ];
    try {
      let data: { routes?: { distance: number; duration: number; geometry: { coordinates: [number, number][] } }[] } | null = null;
      for (const url of urls) {
        try {
          const res = await fetch(url);
          if (!res.ok) continue;
          const json = await res.json();
          if (json?.routes?.[0]?.geometry?.coordinates?.length > 1) { data = json; break; }
        } catch { /* tenta o seguinte */ }
      }
      const r = data?.routes?.[0];
      if (!r) throw new Error("sem rota");
      const coords = r.geometry.coordinates.map(([lng, lat]) => ({ lat, lng }));
      setPlanned({ coords, distanceM: r.distance, durationS: r.duration, dest, label });
      setPickingDest(false);
      const map = mapRef.current; const ml = mlRef.current;
      if (map && ml) {
        destMarkerRef.current?.remove();
        const el = document.createElement("div");
        el.style.cssText = "width:26px;height:26px;border-radius:999px;background:#111;color:#aeff00;display:flex;align-items:center;justify-content:center;font-size:14px;font-weight:800;border:2px solid #fff;box-shadow:0 4px 14px rgba(0,0,0,.35)";
        el.textContent = "⚑";
        destMarkerRef.current = new ml.Marker({ element: el }).setLngLat([dest.lng, dest.lat]).addTo(map);
        const bounds = coords.reduce(
          (b, c) => b.extend([c.lng, c.lat] as [number, number]),
          new ml.LngLatBounds([from.lng, from.lat], [from.lng, from.lat]),
        );
        map.fitBounds(bounds, { padding: { top: 90, bottom: 190, left: 40, right: 40 }, duration: 700, maxZoom: 17 });
      }
      if (!opts?.silent) {
        toast.success(
          t("mapExtra.routeToast", {
            target: label ? ` ${t("mapExtra.toTarget", { name: label.split(" ")[0] })}` : "",
            dist: fmtDist(r.distance),
            min: Math.max(1, Math.round(r.duration / 60)),
          }),
        );
      }
    } catch {
      toast.error(t("community.tryAgainLater"));
    } finally {
      setRouteBusy(false);
    }
  }, [t, fmtDist]);

  // Localização partilhada no chat chega aqui: rota a pé dentro da app,
  // sem redirecionar para fora. Se já há rota/atividade, confirma antes.
  const routeNonceRef = useRef(0);
  useEffect(() => {
    const req = props.routeRequest;
    if (!req || req.nonce === routeNonceRef.current) return;
    routeNonceRef.current = req.nonce;
    void planRouteTo({ lat: req.lat, lng: req.lng }, req.label);
  }, [props.routeRequest, planRouteTo]);

  // Dinâmico: a navegar e a afastar-se da rota, recalcula sozinho
  // (no máximo de 20 em 20 s), sem confusão nem perguntas.
  useEffect(() => {
    if (!navigating || !pos || !planned) return;
    const nearest = Math.min(...planned.coords.map((c) => haversineM(pos, c)));
    if (nearest > 45 && Date.now() - lastRecalcRef.current > 20000) {
      lastRecalcRef.current = Date.now();
      void planRouteTo(planned.dest, planned.label, { force: true, silent: true });
    }
  }, [pos, navigating, planned, planRouteTo]);

  // Tocar no mapa com "escolher destino" ativo marca o destino.
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !mapReady) return;
    const onClick = (e: { lngLat: { lat: number; lng: number } }) => {
      if (!pickingDestRef.current) return;
      void planRouteTo({ lat: e.lngLat.lat, lng: e.lngLat.lng });
    };
    map.on("click", onClick);
    return () => { map.off("click", onClick); };
  }, [mapReady, planRouteTo]);

  const clearPlanned = () => {
    setPlanned(null);
    setNavigating(false);
    // Destino terminou/cancelado: rastro desaparece, mapa limpo.
    setRoute([]);
    setRouteM(0);
    trailsRef.current.clear();
    const map = mapRef.current;
    (map?.getSource("sar-route-me") as GeoJSONSource | undefined)?.setData(lineCollection([]));
    (map?.getSource("sar-trails-other") as GeoJSONSource | undefined)?.setData(lineCollection([]));
    setPickingDest(false);
    destMarkerRef.current?.remove();
    destMarkerRef.current = null;
  };

  // Iniciar: recalcula da posição EXATA agora, começa atividade/rastro
  // e segue com bússola — tudo dentro da app.
  const startNavigation = () => {
    if (!planned) return;
    const dest = planned.dest; const label = planned.label;
    const begin = (from?: { lat: number; lng: number }) => {
      if (!stateRef.current.activity) startActivity();
      setNavigating(true);
      setFollow(true);
      setCompassOn(true);
      lastRecalcRef.current = Date.now();
      void planRouteTo(dest, label, { force: true, from });
    };
    if ("geolocation" in navigator) {
      navigator.geolocation.getCurrentPosition(
        (p) => { setPos({ lat: p.coords.latitude, lng: p.coords.longitude, speed: p.coords.speed }); begin({ lat: p.coords.latitude, lng: p.coords.longitude }); },
        () => begin(),
        { enableHighAccuracy: true, maximumAge: 0, timeout: 10000 },
      );
    } else begin();
  };

  // Meu marcador (avatar + cone de direção; o mapa roda com o rumo).
  useEffect(() => {
    const map = mapRef.current;
    const ml = mlRef.current;
    if (!map || !ml || !mapReady) return;
    if (!pos) {
      meMarkerRef.current?.marker.remove();
      meMarkerRef.current = null;
      return;
    }
    if (!meMarkerRef.current) {
      const el = document.createElement("div");
      el.style.cssText =
        "display:flex;flex-direction:column;align-items:center;pointer-events:none;touch-action:none";
      const cone = document.createElementNS("http://www.w3.org/2000/svg", "svg");
      cone.setAttribute("width", "110");
      cone.setAttribute("height", "110");
      cone.setAttribute("viewBox", "0 0 120 120");
      // Cone fixo DENTRO do avatar: centro de rotação = centro exato da
      // foto (holder 56x56). Rodar o mapa/bússola só roda o triângulo em
      // volta desse centro — nunca orbita, distorce nem foge da posição.
      cone.style.cssText =
        "position:absolute;top:50%;left:50%;transform:translate(-50%,-50%);transform-origin:center;pointer-events:none";
      const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
      path.setAttribute("d", "M60 60 L24 10 A58 58 0 0 1 96 10 Z");
      path.setAttribute("fill", MINT);
      path.setAttribute("fill-opacity", "0.28");
      cone.appendChild(path);
      const ring = avatarSpan(56, "#000000");
      ring.style.borderWidth = "4px";
      ring.style.position = "relative";
      const holder = document.createElement("div");
      holder.style.cssText = "position:relative;width:56px;height:56px;flex:none";
      holder.append(cone, ring);
      const chip = document.createElement("span");
      chip.style.cssText =
        "margin-top:4px;border-radius:9999px;background:#000;color:#fff;padding:2px 10px;font-size:11px;font-weight:700";
      el.append(holder, chip);
      const marker = new ml.Marker({ element: el, anchor: "center" })
        .setLngLat([pos.lng, pos.lat])
        .addTo(map);
      meMarkerRef.current = { marker, chip, ring, cone };
    }
    meMarkerRef.current.marker.setLngLat([pos.lng, pos.lat]);
    meMarkerRef.current.chip.textContent = visibleNow ? "Visível" : activity ? "Invisível" : "Tu";
    setAvatar(meMarkerRef.current.ring, props.myAvatarUrl, props.myName);
  }, [pos, visibleNow, activity, mapReady, props.myAvatarUrl, props.myName]);

  // ---------- tela cheia (nativa; iPhone cai para cheia CSS) ----------
  const fullscreenActive = isFullscreen || cssFullscreen;
  useEffect(() => {
    const onChange = () => {
      setIsFullscreen(document.fullscreenElement === wrapRef.current);
      requestAnimationFrame(() => mapRef.current?.resize());
    };
    document.addEventListener("fullscreenchange", onChange);
    return () => document.removeEventListener("fullscreenchange", onChange);
  }, []);

  useEffect(() => {
    if (!cssFullscreen) return;
    const prevOverflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setCssFullscreen(false);
    };
    window.addEventListener("keydown", onKey);
    requestAnimationFrame(() => mapRef.current?.resize());
    return () => {
      document.documentElement.style.overflow = prevOverflow;
      window.removeEventListener("keydown", onKey);
      requestAnimationFrame(() => mapRef.current?.resize());
    };
  }, [cssFullscreen]);

  const toggleFullscreen = useCallback(async () => {
    const el = wrapRef.current;
    if (!el) return;
    if (cssFullscreen) {
      setCssFullscreen(false);
      return;
    }
    if (document.fullscreenElement) {
      await document.exitFullscreen().catch(() => undefined);
      return;
    }
    if (el.requestFullscreen) {
      try {
        await el.requestFullscreen();
        return;
      } catch {
        /* sem fullscreen nativo (ex.: iPhone) — cheia CSS abaixo */
      }
    }
    setCssFullscreen(true);
  }, [cssFullscreen]);

  const startActivity = () => {
    totalPausedRef.current = 0;
    pausedSinceRef.current = null;
    speedPausedRef.current = false;
    setSpeedPaused(false);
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
  };
  const stopActivity = () => {
    setActivity(false);
    setStartedAt(null);
    // Parou: TODOS os rastros desaparecem, mapa limpo. Nova corrida
    // começa rastro novo do zero, nunca o anterior.
    setRoute([]);
    setRouteM(0);
    trailsRef.current.clear();
    const map = mapRef.current;
    (map?.getSource("sar-route-me") as GeoJSONSource | undefined)?.setData(lineCollection([]));
    (map?.getSource("sar-trails-other") as GeoJSONSource | undefined)?.setData(lineCollection([]));
    void stopPresence(myId).catch(() => publish(true)); // sai do mapa na hora
    toast.success(t("community.mapStopConfirm"));
  };
  const consentAndStart = () => {
    onPrivacyChange({ ...privacy, trackingConsent: true });
    setActivity(true);
    setRunning(true);
    setStartedAt(Date.now());
    setRoute(pos ? [{ lat: pos.lat, lng: pos.lng }] : []);
    setRouteM(0);
    trailsRef.current.clear();
    setFollow(true);
  };
  const togglePitch = () => {
    const next = pitchMode === "oblique" ? "top" : "oblique";
    setPitchMode(next);
    pitchRef.current = next === "top" ? 0 : PITCH;
    const map = mapRef.current;
    if (!map) return;
    // 3D oficial building-3d só existe de zoom 14: aproximar o suficiente
    // para os cubos aparecerem, não só inclinar a folha. Com bússola
    // ativa quem anima pitch/zoom é o tick dela (easeTo era cancelado);
    // desativada, easeTo normal. Funciona nos dois modos.
    if (compassRef.current) {
      if (next === "oblique") zoomTargetRef.current = Math.max(map.getZoom(), 16.3);
    } else {
      map.easeTo({ pitch: pitchRef.current, zoom: next === "oblique" ? Math.max(map.getZoom(), 16.3) : map.getZoom(), duration: 600, essential: true });
    }
  };
  const centerOnMe = () => {
    setFollow(true);
    const doe = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
    if (typeof doe.requestPermission === "function") void doe.requestPermission().catch(() => undefined);
    const map = mapRef.current;
    if (!map) return;
    const target = posRef.current ?? LISBON;
    if (compassRef.current) {
      // Tick da bússola centra exatamente em ti e gira ao teu redor;
      // aqui só o zoom alvo (easeTo seria cancelado pelo tick).
      map.setCenter([target.lng, target.lat]);
      zoomTargetRef.current = Math.max(map.getZoom(), 16.5);
    } else {
      map.easeTo({
        center: [target.lng, target.lat],
        bearing: headingRef.current,
        pitch: pitchRef.current,
        zoom: Math.max(map.getZoom(), 16.5),
        duration: 700,
        essential: true,
      });
    }
  };

  // elapsed e avgPace são calculados dentro de <RunTimerReadout />.

  const visibilityOptions: { id: VisibilityMode; label: string }[] = [
    { id: "invisible", label: t("communityExtra.visInvisible") },
    { id: "friends", label: t("mapExtra.friends") },
    { id: "nearby", label: t("mapExtra.nearby") },
    { id: "running", label: t("community.mapRunning") },
  ];

  // Mapa ocupa a PÁGINA INTEIRA (Zerox): fundo fullscreen atrás da barra
  // inferior transformada; controlos flutuam por cima, acima da barra.
  // Tela cheia: a barra inferior some, mas o card Iniciar corrida e a
  // rota marcada ficam VISÍVEIS e geríveis encostados ao fundo (Zerox)
  // — antes ficavam à altura da barra e desapareciam da gestão.
  const navClear = fullscreenActive
    ? "calc(env(safe-area-inset-bottom, 0px) + 16px)"
    : "calc(var(--main-padding-bottom, 92px) + var(--safe-bottom, 0px) + 8px)";
  // Portal para o body (causa raiz mapa vazio no telemóvel): dentro do
  // PageElastic/page-slime (ancestral com transform) o fixed inset-0
  // ancorava ao ancestral, não ao ecrã, e o canvas WebGL nascia com
  // tamanho errado/zero. No body é fullscreen real, atrás da barra (z-40).
  if (typeof document === "undefined") return null;
  return createPortal(
    <div className="sar-community-map fixed inset-0 z-30 bg-[#d9e2cb]" style={{ display: active ? undefined : "none" }} aria-hidden={!active}>
      <div
        ref={wrapRef}
        data-no-swipe
        data-no-elastic="1"
        className={
          cssFullscreen
            ? "fixed inset-0 z-[35] h-[100dvh] w-full overflow-hidden bg-[#d9e2cb] select-none"
            : "absolute inset-0 w-full overflow-hidden bg-[#d9e2cb] select-none"
        }
        style={{ touchAction: "none", overscrollBehavior: "none" }}
        onTouchStart={(e) => e.stopPropagation()}
        onTouchMove={(e) => e.stopPropagation()}
        onTouchEnd={(e) => e.stopPropagation()}
        onWheel={(e) => e.stopPropagation()}
      >
        {/* Mapa 3D real (MapLibre + OpenFreeMap/OSM, sem chave) */}
        {/* CAUSA RAIZ mapa verde/sem gestos: o CSS do MapLibre
            (.maplibregl-map{position:relative}) anulava o absolute inset-0
            e o canvas nascia com 300px de altura — tiles/gestos só no topo,
            resto fundo verde. Altura/largura 100% explícitas no contentor. */}
        <div
          ref={mapContainerRef}
          className="absolute inset-0 h-full w-full"
          style={{ touchAction: "none", overscrollBehavior: "none", height: "100%", width: "100%" }}
          aria-label={t("mapExtra.ariaLabel")}
        />
        <style>{`
          .sar-community-map .maplibregl-ctrl-group,.sar-community-map .maplibregl-ctrl-zoom-in,.sar-community-map .maplibregl-ctrl-zoom-out,.sar-community-map .maplibregl-ctrl-compass,.sar-community-map .maplibregl-ctrl-geolocate{display:none!important}
          .sar-community-map .maplibregl-ctrl-attrib{font-size:9px;opacity:.75}
          @media (max-width: 380px), (max-height: 660px) {
            .sar-community-map button { min-height: 36px; }
            .sar-community-map .size-10 { width: 2.25rem; height: 2.25rem; }
            .sar-community-map .size-12 { width: 2.5rem; height: 2.5rem; }
            .sar-community-map .p-4 { padding: 0.75rem; }
            .sar-community-map .p-3 { padding: 0.625rem; }
            .sar-community-map .text-sm { font-size: 0.8125rem; }
            .sar-community-map .rounded-\\[24px\\] { border-radius: 20px; }
          }
          @media (max-height: 560px) {
            .sar-community-map .size-10 { width: 2rem; height: 2rem; }
          }
          @media (max-width: 320px) {
            .sar-community-map .size-10 { width: 2rem; height: 2rem; }
            .sar-community-map .gap-2 { gap: 0.375rem; }
            .sar-community-map .inset-x-3 { left: 0.5rem; right: 0.5rem; }
          }
        `}</style>
        {(!mapReady || rendering) && active && (
          <div className="pointer-events-none absolute inset-x-0 top-16 z-20 flex justify-center">
            <span className="flex items-center gap-2 rounded-full bg-black px-4 py-2 text-sm font-semibold text-white shadow-lg">
              <span className="size-2 animate-pulse rounded-full bg-[#aeff00]" />
              {t("community.mapLoading")}
            </span>
          </div>
        )}
        {mapSlow && !mapReady && (
          <div className="absolute inset-x-3 bottom-3 z-30 flex items-center gap-3 rounded-[24px] bg-white p-4 shadow-[0_18px_44px_rgba(0,0,0,0.35)]">
            <MapPin className="size-5 shrink-0 text-black" strokeWidth={1.6} />
            <p className="min-w-0 flex-1 text-sm leading-snug text-black/70">
              <strong className="text-black">{t("community.mapSlow")}</strong> {t("community.mapSlowHint")}
            </p>
            <button
              onClick={retryStyle}
              className="pressable shrink-0 rounded-full bg-black px-4 py-2.5 font-bold text-white"
            >
              {t("community.retry")}
            </button>
          </div>
        )}

        {/* Estado / privacidade no topo */}
        <div style={{ top: "calc(env(safe-area-inset-top, 0px) + 12px)" }} className="absolute left-3 z-30 flex max-w-[calc(100%-72px)] flex-col items-start gap-1.5">
          <span className="flex max-w-full items-center gap-1.5 overflow-hidden rounded-full bg-black/88 px-3 py-1.5 text-xs font-semibold text-white [&>*]:min-w-0">
            {visibleNow ? (
              <>
                <span className="size-2 animate-pulse rounded-full bg-[#aeff00]" />
                {running ? t("community.mapRunning") : t("community.mapStopped")} · {t("community.mapVisibleTo")}{" "}
                {privacy.visibility === "friends"
                  ? t("mapExtra.friends")
                  : privacy.visibility === "nearby"
                    ? t("mapExtra.nearby")
                    : t("mapExtra.runners")}
              </>
            ) : inSafeZone ? (
              <>
                <ShieldCheck className="size-3.5" strokeWidth={1.7} /> {t("community.mapSafeZone", { label: inSafeZone.label })}
              </>
            ) : (
              <>
                <EyeOff className="size-3.5" strokeWidth={1.7} /> {t("community.mapInvisible")}
              </>
            )}
          </span>
          {activity && (
            <span className="rounded-full bg-white px-3 py-1.5 text-xs font-bold text-black shadow tabular-nums">
              <RunTimerReadout
                startedAt={startedAt}
                totalPausedRef={totalPausedRef}
                pausedSinceRef={pausedSinceRef}
                routeM={routeM}
                showPace
              />
            </span>
          )}
          {people.length > 0 && (
            <span className="rounded-full bg-white/92 px-3 py-1 text-[11px] font-semibold text-black shadow">
              {people.length} {people.length === 1 ? t("mapExtra.personNear") : t("mapExtra.peopleNear")}
            </span>
          )}
        </div>

        {speedPaused && activity && (
          <div style={{ top: "calc(env(safe-area-inset-top, 0px) + 64px)" }} className="absolute inset-x-3 z-30 mx-auto flex w-fit max-w-full items-center gap-2 rounded-full bg-red-600 px-4 py-2 text-sm font-bold text-white shadow-lg">
            {t("mapExtra.abnormalSpeed")}
          </div>
        )}
        {pickingDest && (
          <div style={{ top: "calc(env(safe-area-inset-top, 0px) + 64px)" }} className="absolute inset-x-3 z-30 mx-auto flex w-fit max-w-full items-center gap-2 rounded-full bg-black py-2 pl-4 pr-2 text-sm font-bold text-white shadow-lg">
            <Flag className="size-4 shrink-0 text-[#aeff00]" />
            <span className="min-w-0 truncate">{routeBusy ? t("mapExtra.planningRoute") : t("mapExtra.tapDestination")}</span>
            <button onClick={() => setPickingDest(false)} className="pressable shrink-0 rounded-full bg-white/15 px-3 py-1.5 text-xs font-bold">{t("community.cancel")}</button>
          </div>
        )}
        {planned && !pickingDest && !controlsOpen && (
          <div style={{ bottom: `calc(${navClear} + 60px)` }} className="absolute inset-x-3 z-30 mx-auto flex w-fit max-w-full items-center gap-2 rounded-full bg-black py-2 pl-4 pr-2 text-sm font-bold text-white shadow-lg">
            <RouteIcon className="size-4 shrink-0 text-[#aeff00]" />
            <span className="min-w-0 truncate">{navigating ? t("mapExtra.onTheWay") : t("mapExtra.walkingRoute")}{planned.label ? ` ${t("mapExtra.toTarget", { name: planned.label.split(" ")[0] })}` : ""} · {fmtDist(planned.distanceM)} · {Math.max(1, Math.round(planned.durationS / 60))} min</span>
            {!navigating && (
              <button onClick={startNavigation} className="pressable shrink-0 rounded-full bg-[#aeff00] px-3.5 py-1.5 text-xs font-extrabold text-black">{t("mapExtra.start")}</button>
            )}
            <button onClick={clearPlanned} aria-label={t("mapExtra.clearRoute")} className="pressable flex size-7 shrink-0 items-center justify-center rounded-full bg-white/15"><X className="size-4" /></button>
          </div>
        )}
        {locatePrompt && !pos && !locateDismissed && (
          <div
            style={{ top: "calc(env(safe-area-inset-top, 0px) + 64px)" }}
            className="absolute left-3 right-16 z-30 mx-auto max-w-[380px] rounded-[22px] bg-white p-4 shadow-[0_18px_44px_rgba(0,0,0,0.35)]"
          >
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-black text-[#aeff00]">
                <MapPin className="size-5" strokeWidth={1.6} />
              </span>
              <div className="min-w-0 flex-1">
                <p className="font-bold leading-tight text-black">{t("mapExtra.couldNotLocate")}</p>
                <p className="mt-1 break-words text-sm leading-snug text-black/60">
                  {t("mapExtra.locateHint")}
                </p>
              </div>
              <button
                aria-label={t("community.close")}
                onClick={() => setLocateDismissed(true)}
                className="pressable flex size-8 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-black"
              >
                <X className="size-4" strokeWidth={1.7} />
              </button>
            </div>
            <button
              onClick={() => {
                if (!privacy.trackingConsent) { consentAndStart(); return; }
                navigator.geolocation?.getCurrentPosition(
                  (p) => { setPos({ lat: p.coords.latitude, lng: p.coords.longitude, speed: p.coords.speed }); setGeoError(null); setFollow(true); },
                  () => props.onOpenPrivacy(),
                  { enableHighAccuracy: true, timeout: 15000 },
                );
              }}
              className="pressable mt-3 w-full rounded-full bg-black px-4 py-2.5 text-sm font-bold text-white"
            >
              {t("mapExtra.allowLocation")}
            </button>
          </div>
        )}

        {/* Zoom / centrar / norte / tela cheia */}
        <div style={{ top: "calc(env(safe-area-inset-top, 0px) + 12px)" }} className="absolute right-3 z-30 flex max-h-[calc(100dvh-180px)] flex-col gap-2 overflow-y-auto pb-1 [scrollbar-width:none]">
          <button
            aria-label={t("mapExtra.zoomIn")}
            onClick={() => mapRef.current?.zoomIn({ duration: 300 })}
            className="pressable flex size-10 items-center justify-center rounded-full bg-white text-black shadow-lg"
          >
            <Plus className="size-5" strokeWidth={1.7} />
          </button>
          <button
            aria-label={t("mapExtra.zoomOut")}
            onClick={() => mapRef.current?.zoomOut({ duration: 300 })}
            className="pressable flex size-10 items-center justify-center rounded-full bg-white text-black shadow-lg"
          >
            <Minus className="size-5" strokeWidth={1.7} />
          </button>
          <button
            aria-label={t("mapExtra.centerMe")}
            onClick={centerOnMe}
            className={`pressable flex size-10 items-center justify-center rounded-full shadow-lg ${
              follow ? "bg-black text-[#aeff00]" : "bg-white text-black"
            }`}
          >
            {follow ? (
              <LocateFixed className="size-5" strokeWidth={1.7} />
            ) : (
              <Crosshair className="size-5" strokeWidth={1.7} />
            )}
          </button>
          <button
            aria-label={compassOn ? t("mapExtra.compassOff") : t("mapExtra.compassOn")}
            aria-pressed={compassOn}
            onClick={() => {
              const next = !compassOn;
              setCompassOn(next);
              if (next) {
                const doe = DeviceOrientationEvent as unknown as { requestPermission?: () => Promise<string> };
                if (typeof doe.requestPermission === "function") void doe.requestPermission().catch(() => undefined);
                setFollow(true);
                const me = posRef.current;
                if (me) mapRef.current?.setCenter([me.lng, me.lat]);
              }
            }}
            className={`pressable flex size-10 items-center justify-center rounded-full shadow-lg ${compassOn ? "bg-black text-[#aeff00]" : "bg-white text-black"}`}
          >
            <Navigation
              className="size-5"
              strokeWidth={1.7}
              style={{ transform: `rotate(${-bearing}deg)` }}
            />
          </button>
          <button
            aria-label={pitchMode === "oblique" ? t("mapExtra.view2D") : t("mapExtra.view3D")}
            onClick={togglePitch}
            className={`pressable flex size-10 items-center justify-center rounded-full text-xs font-extrabold shadow-lg ${
              pitchMode === "oblique" ? "bg-black text-[#aeff00]" : "bg-white text-black"
            }`}
          >
            {pitchMode === "oblique" ? "3D" : "2D"}
          </button>
          <button
            aria-label={fullscreenActive ? t("mapExtra.exitFullscreen") : t("mapExtra.fullscreen")}
            onClick={() => void toggleFullscreen()}
            className="pressable flex size-10 items-center justify-center rounded-full bg-white text-black shadow-lg"
          >
            {fullscreenActive ? (
              <Minimize className="size-5" strokeWidth={1.7} />
            ) : (
              <Maximize className="size-5" strokeWidth={1.7} />
            )}
          </button>
        </div>

        {!privacy.trackingConsent && !controlsOpen && (
          <button onClick={() => setControlsOpen(true)} style={{ bottom: navClear }}
            className="pressable absolute inset-x-3 z-30 mx-auto flex w-fit items-center gap-2 rounded-full bg-white px-5 py-3 text-sm font-bold text-black shadow-lg">
            <span className="h-1.5 w-10 rounded-full bg-black/25" /> {t("community.mapStartRun")} ▴
          </button>
        )}
        {/* Sem consentimento: explicação ANTES de pedir GPS */}
        {!privacy.trackingConsent && controlsOpen && (
          <div style={{ bottom: navClear }} className="liquid-stretch absolute inset-x-3 z-30 mx-auto max-w-[400px] rounded-[24px] bg-white p-4 shadow-[0_18px_44px_rgba(0,0,0,0.35)]">
            <div className="flex items-start gap-3">
              <span className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-black text-[#aeff00]">
                <ShieldCheck className="size-5" strokeWidth={1.6} />
              </span>
              <div className="min-w-0">
                <p className="font-bold leading-tight text-black">{t("mapExtra.consentTitle")}</p>
                <p className="mt-1 break-words text-sm leading-snug text-black/60">
                  {t("mapExtra.consentBefore")} <strong className="text-black">{t("mapExtra.consentStrong")}</strong>{" "}
                  {t("mapExtra.consentAfter")}
                </p>
              </div>
            </div>
            <div className="mt-3.5 flex gap-2">
              <button
                onClick={consentAndStart}
                className="pressable flex flex-1 items-center justify-center gap-2 rounded-full bg-black px-4 py-2.5 text-sm font-bold text-white"
              >
                <Navigation className="size-4 shrink-0" strokeWidth={1.7} /> {t("community.mapAllowAndStart")}
              </button>
              <button
                onClick={props.onOpenPrivacy}
                className="pressable shrink-0 rounded-full bg-black/[0.06] px-4 py-2.5 text-sm font-semibold text-black"
              >
                {t("community.mapPrivacy")}
              </button>
            </div>
          </div>
        )}

        {privacy.trackingConsent && geoError && !controlsOpen && (
          <div
            style={{ bottom: `calc(${navClear} + 58px)` }}
            className="absolute inset-x-3 z-20 mx-auto flex max-w-[400px] items-start gap-2.5 rounded-[22px] bg-white p-4 shadow-[0_18px_44px_rgba(0,0,0,0.22)]"
          >
            <MapPin className="mt-0.5 size-5 shrink-0 text-black" strokeWidth={1.6} />
            <p className="break-words text-sm leading-snug text-black/70">
              <strong className="text-black">{t("mapExtra.noLocationTitle")}</strong> {geoError} {t("mapExtra.noLocationSuffix")}
            </p>
          </div>
        )}

        {confirmStop && (
          <div className="absolute inset-0 z-[38] flex items-end justify-center bg-black/45 p-3" style={{ paddingBottom: navClear }}>
            <div className="w-full max-w-md rounded-[24px] bg-white p-4 shadow-[0_18px_44px_rgba(0,0,0,0.4)]">
              <p className="font-bold text-black">{t("community.mapStopTitle")}</p>
              <p className="mt-1 text-sm leading-snug text-black/60">
                {t("mapExtra.stopDesc", { extra: planned ? t("mapExtra.stopSavedRoute") : "" })}
              </p>
              <div className="mt-3 flex gap-2">
                <button onClick={() => setConfirmStop(false)} className="pressable min-w-0 flex-1 truncate rounded-full bg-black/[0.06] px-2 py-3 text-sm font-bold text-black">
                  {t("community.mapStopKeep")}
                </button>
                <button
                  onClick={() => { setConfirmStop(false); stopActivity(); }}
                  className="pressable min-w-0 flex-1 truncate rounded-full bg-black px-2 py-3 text-sm font-bold text-white"
                >
                  {t("community.mapStopConfirm")}
                </button>
              </div>
            </div>
          </div>
        )}

        {pendingDest && (
          <div className="absolute inset-0 z-[38] flex items-end justify-center bg-black/45 p-3" style={{ paddingBottom: navClear }}>
            <div className="w-full max-w-md rounded-[24px] bg-white p-4 shadow-[0_18px_44px_rgba(0,0,0,0.4)]">
              <p className="font-bold text-black">{planned ? t("mapExtra.newRouteTitleRoute") : t("mapExtra.newRouteTitleAct")}</p>
              <p className="mt-1 text-sm leading-snug text-black/60">
                {t("mapExtra.newRouteDesc", { target: pendingDest.label ? ` ${t("mapExtra.toTarget", { name: pendingDest.label.split(" ")[0] })}` : "" })}
              </p>
              <div className="mt-3 flex gap-2">
                <button onClick={() => setPendingDest(null)} className="pressable min-w-0 flex-1 truncate rounded-full bg-black/[0.06] px-2 py-3 text-sm font-bold text-black">
                  {t("community.mapKeepRoute")}
                </button>
                <button
                  onClick={() => {
                    const dest = pendingDest;
                    setPendingDest(null);
                    if (activity) stopActivity();
                    clearPlanned();
                    void planRouteTo({ lat: dest.lat, lng: dest.lng }, dest.label, { force: true });
                  }}
                  className="pressable min-w-0 flex-1 truncate rounded-full bg-black px-2 py-3 text-sm font-bold text-white"
                >
                  {t("community.mapCancelAndNew")}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Cartão da pessoa tocada */}
        <AnimatePresence>
          {selected && (
            <motion.div
              initial={{ y: 90, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              exit={{ y: 90, opacity: 0 }}
              transition={{ type: "spring", stiffness: 420, damping: 34 }}
              style={{ bottom: `calc(${navClear} + 64px)` }} className="absolute inset-x-3 z-[35] rounded-[24px] bg-white p-4 shadow-[0_18px_44px_rgba(0,0,0,0.4)]"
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
                    {selected.status === "running" ? t("community.mapRunning") : t("mapExtra.stoppedFem")} · {selected.approx ? "≈ " : ""}{fmtDist(selected.distanceM)}
                    {fmtPace(selected.speedMps) ? ` · ${fmtPace(selected.speedMps)}` : ""}
                    {selected.approx ? ` · ${t("mapExtra.approxPos")}` : ` · ${t("mapExtra.exactPos")}`}
                  </p>
                </div>
                <button
                  aria-label={t("community.close")}
                  onClick={() => setSelected(null)}
                  className="pressable flex size-8 items-center justify-center rounded-full bg-black/[0.06] text-black"
                >
                  <X className="size-4" strokeWidth={1.7} />
                </button>
              </div>
              <div className="mt-3 grid grid-cols-4 gap-2">
                {!selected.isFriend && (
                  <PersonAction icon={UserPlus} label={t("mapExtra.add")} onClick={() => props.onAdd(selected)} />
                )}
                <PersonAction icon={MessageCircle} label={t("mapExtra.message")} onClick={() => props.onMessage(selected)} />
                <PersonAction icon={Phone} label={t("mapExtra.call")} onClick={() => props.onCall(selected)} />
                <PersonAction icon={Footprints} label={selected.isFriend ? t("mapExtra.invite") : t("mapExtra.runTogether")} onClick={() => props.onInviteRun(selected)} />
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Controlos de atividade e visibilidade — animação líquida real em duas fases:
          Abrir: 1) estica na horizontal -> 2) sobe na vertical com os elementos juntos.
          Fechar: 1) desce na vertical com os elementos juntos -> 2) recolhe na horizontal. */}
      {privacy.trackingConsent && (
        <div
          style={{ bottom: navClear }}
          className="pointer-events-none fixed inset-x-0 z-30 flex justify-center px-3"
        >
          {(() => {
            const isWide =
              runSheetPhase === "wide" ||
              runSheetPhase === "open" ||
              runSheetPhase === "closing-down";
            const isExpanded = runSheetPhase === "open";
            const showBody = runSheetPhase !== "closed";
            const headerHeight = 48;
            const targetWidth = isWide ? "min(420px, calc(100vw - 24px))" : `${pillWidth}px`;
            const targetHeight = isExpanded ? `${headerHeight + bodyHeight}px` : `${headerHeight}px`;
            const targetRadius = isExpanded ? "24px" : "9999px";
            return (
              <motion.div
                drag={isExpanded ? "y" : false}
                dragListener={false}
                dragControls={runCardDrag}
                dragConstraints={{ top: 0, bottom: 0 }}
                dragElastic={{ top: 0, bottom: 0.45 }}
                onDragEnd={(_, info) => {
                  if (info.offset.y > 56 || info.velocity.y > 420) setControlsOpen(false);
                }}
                style={{
                  width: targetWidth,
                  height: targetHeight,
                  borderRadius: targetRadius,
                  transformOrigin: "50% 100%",
                  transition: [
                    "width 220ms cubic-bezier(0.22, 1.28, 0.36, 1)",
                    "height 260ms cubic-bezier(0.22, 1.22, 0.36, 1)",
                    "border-radius 220ms cubic-bezier(0.22, 1, 0.36, 1)",
                  ].join(", "),
                }}
                className="pointer-events-auto relative flex flex-col justify-end overflow-hidden bg-white/[0.98] shadow-[0_16px_40px_rgba(0,0,0,0.3)] will-change-[width,height]"
              >
                {/* Cabeçalho fixo em cima (sobe junto com o card quando ele cresce na vertical) */}
                <div
                  ref={runPillMeasureRef}
                  className={`flex h-12 shrink-0 items-center gap-1.5 px-2 ${
                    isWide ? "w-full justify-center" : "w-fit"
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => setControlsOpen((v) => !v)}
                    onPointerDown={isExpanded ? (e) => runCardDrag.start(e) : undefined}
                    aria-expanded={controlsOpen}
                    style={isExpanded ? { touchAction: "none" } : undefined}
                    className={`pressable flex min-w-0 items-center gap-2 rounded-full px-3 py-1.5 text-xs font-bold text-black transition-colors ${
                      isWide ? "bg-black/[0.06] px-4" : ""
                    }`}
                  >
                    <span className="h-1.5 w-6 shrink-0 rounded-full bg-black/25" />
                    <span className="min-w-0 truncate tabular-nums">
                      {activity ? (
                        <RunTimerReadout
                          startedAt={startedAt}
                          totalPausedRef={totalPausedRef}
                          pausedSinceRef={pausedSinceRef}
                          routeM={routeM}
                        />
                      ) : (
                        t("community.mapStartRun")
                      )}{" "}
                      {controlsOpen ? "▾" : "▴"}
                    </span>
                  </button>
                  {activity && !isWide && (
                    <div className="flex shrink-0 gap-1 pr-0.5">
                      <button
                        aria-label={running ? t("mapExtra.pause") : t("mapExtra.resume")}
                        onClick={(e) => {
                          e.stopPropagation();
                          setRunning((r) => !r);
                        }}
                        className="pressable flex size-8 items-center justify-center rounded-full bg-black text-white"
                      >
                        {running ? <Pause className="size-4" /> : <Play className="size-4" />}
                      </button>
                      <button
                        aria-label={t("mapExtra.changeState")}
                        onClick={(e) => {
                          e.stopPropagation();
                          setRunning((r) => !r);
                        }}
                        className="pressable flex size-8 items-center justify-center rounded-full bg-black/[0.07] text-black"
                      >
                        <Footprints className="size-4" />
                      </button>
                      <button
                        aria-label={t("community.mapStopConfirm")}
                        onClick={(e) => {
                          e.stopPropagation();
                          setConfirmStop(true);
                        }}
                        className="pressable flex size-8 items-center justify-center rounded-full bg-black/[0.07] text-black"
                      >
                        <Square className="size-3.5" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Corpo expansível: só aparece e sobe depois de esticar na horizontal;
                    ao fechar desce e desaparece junto com o card antes de encolher na horizontal. */}
                {showBody && (
                  <div
                    ref={runCardContentRef}
                    style={{
                      height: isExpanded ? `${bodyHeight}px` : "0px",
                      opacity: isExpanded ? 1 : 0,
                      transform: isExpanded ? "translate3d(0, 0, 0)" : "translate3d(0, 22px, 0)",
                      transition: [
                        "height 260ms cubic-bezier(0.22, 1.22, 0.36, 1)",
                        "opacity 200ms ease-out",
                        "transform 260ms cubic-bezier(0.22, 1.18, 0.36, 1)",
                      ].join(", "),
                      pointerEvents: isExpanded ? "auto" : "none",
                    }}
                    className="w-full overflow-y-auto [scrollbar-width:none]"
                  >
                    <div ref={runBodyMeasureRef} className="space-y-3 px-3.5 pb-3.5 pt-1">
                      <div className="flex gap-2">
                        {!activity ? (
                          <button
                            onClick={startActivity}
                            className="pressable flex min-w-0 flex-1 items-center justify-center gap-2 truncate rounded-full bg-black px-3 py-3 text-sm font-bold text-white"
                          >
                            <Play className="size-4" strokeWidth={1.8} /> {t("mapExtra.startActivity")}
                          </button>
                        ) : (
                          <>
                            <button
                              onClick={() => setRunning((r) => !r)}
                              className="pressable min-w-0 flex-1 truncate rounded-full bg-black/[0.06] px-2 py-3 text-sm font-bold text-black"
                            >
                              {running ? t("mapExtra.iAmStopped") : t("mapExtra.iAmRunning")}
                            </button>
                            <button
                              onClick={() => setConfirmStop(true)}
                              className="pressable flex min-w-0 flex-1 items-center justify-center gap-2 truncate rounded-full bg-black px-2 py-3 text-sm font-bold text-white"
                            >
                              <Square className="size-4" strokeWidth={1.8} /> {t("community.mapStopConfirm")}
                            </button>
                          </>
                        )}
                        <button
                          onClick={props.onOpenPrivacy}
                          aria-label={t("community.privacyTitle")}
                          className="pressable flex size-[46px] shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-black"
                        >
                          <ShieldCheck className="size-5" strokeWidth={1.6} />
                        </button>
                      </div>
                      <div>
                        <p className="section-label mb-2">{t("mapExtra.activeNearYou", { n: people.length })}</p>
                        {people.length === 0 ? (
                          <p className="text-sm text-black/45">{t("mapExtra.nobodyVisible")}</p>
                        ) : (
                          <ul className="max-h-36 space-y-1 overflow-y-auto">
                            {people.map((person) => (
                              <li key={person.id}>
                                <button
                                  onClick={() => setSelected(person)}
                                  className="pressable flex w-full items-center gap-2.5 rounded-2xl bg-black/[0.04] px-3 py-2 text-left"
                                >
                                  <span className="flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-full bg-black/[0.08] text-xs font-bold text-black">
                                    {person.avatarUrl ? (
                                      <img src={person.avatarUrl} alt="" className="h-full w-full object-cover" />
                                    ) : (
                                      initials(person.name)
                                    )}
                                  </span>
                                  <span className="min-w-0 flex-1 truncate text-sm font-semibold text-black">
                                    {person.name}
                                    {person.isFriend ? ` · ${t("mapExtra.friendTag")}` : ""}
                                  </span>
                                  <span className="shrink-0 text-xs font-semibold text-black/50">
                                    {person.status === "running" ? t("community.mapRunning") : t("community.mapStopped")} ·{" "}
                                    {person.approx ? "≈ " : ""}
                                    {fmtDist(person.distanceM)}
                                  </span>
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}
                      </div>
                      <div>
                        <p className="section-label mb-2">{t("mapExtra.walkingRoute")}</p>
                        {planned ? (
                          <div className="flex items-center gap-2 rounded-2xl bg-black/[0.04] px-3 py-2.5">
                            <RouteIcon className="size-5 shrink-0 text-black" strokeWidth={1.6} />
                            <span className="min-w-0 flex-1 truncate text-sm font-semibold text-black">
                              {t("mapExtra.aboutMinWalk", {
                                dist: fmtDist(planned.distanceM),
                                min: Math.max(1, Math.round(planned.durationS / 60)),
                              })}
                            </span>
                            <button
                              onClick={() => {
                                setControlsOpen(false);
                                setPickingDest(true);
                              }}
                              className="pressable shrink-0 rounded-full bg-black/[0.07] px-3 py-1.5 text-xs font-bold text-black"
                            >
                              {t("mapExtra.change")}
                            </button>
                            <button
                              onClick={clearPlanned}
                              className="pressable shrink-0 rounded-full bg-black px-3 py-1.5 text-xs font-bold text-white"
                            >
                              {t("mapExtra.clear")}
                            </button>
                          </div>
                        ) : (
                          <button
                            onClick={() => {
                              setControlsOpen(false);
                              setPickingDest(true);
                            }}
                            className="pressable flex w-full items-center justify-center gap-2 rounded-full bg-black/[0.06] py-3 text-sm font-bold text-black"
                          >
                            <Flag className="size-4" strokeWidth={1.7} /> {t("mapExtra.markDestination")}
                          </button>
                        )}
                        <p className="mt-2 px-1 text-xs leading-snug text-black/50">
                          {t("mapExtra.routeNote")}
                        </p>
                      </div>
                      <div>
                        <p className="section-label mb-2">{t("mapExtra.whoSeesMe")}</p>
                        <div className="grid grid-cols-4 gap-1 rounded-full bg-black/[0.05] p-1">
                          {visibilityOptions.map((o) => (
                            <button
                              key={o.id}
                              onClick={() => onPrivacyChange({ ...privacy, visibility: o.id })}
                              className={`pressable min-w-0 truncate rounded-full px-1 py-2 text-[13px] font-semibold transition-colors ${
                                privacy.visibility === o.id ? "bg-black text-white" : "text-black/55"
                              }`}
                            >
                              {o.label}
                            </button>
                          ))}
                        </div>
                        <p className="mt-2 px-1 text-xs leading-snug text-black/50">
                          {t("mapExtra.privacyNote")}
                        </p>
                      </div>
                    </div>
                  </div>
                )}
              </motion.div>
            );
          })()}
        </div>
      )}
    </div>,
    document.body,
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
