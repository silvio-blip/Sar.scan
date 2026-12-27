import React, { useEffect, useRef, useState, type ReactNode } from "react";
import { motion, useMotionValue, useTransform, useVelocity, animate, type MotionValue } from "motion/react";
import { useQueryClient } from "@tanstack/react-query";
import { RoutePageSkeleton } from "./page-skeleton";
import { getPerfTier } from "@/lib/perf-tier";

// Efeito elástico reutilizável (Zerox, 2026-12-25), adaptado do AuthElastic:
// envolve o conteúdo scrollável das páginas internas (shell _app).
// - Puxar para baixo já no topo: estica com resistência (rubber-band);
//   além do limiar, ao largar, atualiza SÓ os dados do servidor
//   (invalidate/refetch das queries ativas + perfil), sem refresh do
//   navegador: a barra de navegação e o shell nunca recarregam.
// - Puxar para cima já no fundo: estica e volta com spring, sem atualizar.
//   Também em página curta (topo e fundo ao mesmo tempo) e no chat
//   (scroll interno): a direção fica bloqueada ao engatar e empurrar de
//   volta para lá da origem cancela o gesto, por isso nunca fica preso
//   a reengatar na outra extremidade nem bloqueia taps/scroll normais.
// - No meio da página o scroll é o normal da janela: o elástico só entra
//   nas extremidades, incluindo quando se chega à extremidade a meio do
//   mesmo gesto (acumula só o excesso, sem salto).
// - Acontece em TODAS as páginas (inicial/scanner e chat incluídos),
//   puxando por cima de cards/botões/links/vídeo ou fora deles: só
//   engata com arrasto vertical claro já na extremidade sem scroll, por
//   isso taps continuam a funcionar e o clique após arrastar é suprimido.
//   Só não começa em inputs/sliders/contenteditable, em diálogos abertos
//   ou [data-no-elastic]. Áreas com scroll vertical próprio (lista do
//   chat) mantêm o scroll interno: o elástico só entra quando essa área
//   também está na extremidade na direção puxada, incluindo o excesso ao
//   chegar lá a meio do gesto. Scroll horizontal não bloqueia o vertical.
//   Gestos mais horizontais que verticais são ignorados (swipe de tabs).
// - Sem overflow escondido a cortar: é só translateY do conteúdo, que
//   regressa sempre a 0 (spring); nunca fica preso.
// - Ao atualizar (regra skeleton vs spin): skeleton com a forma da página
//   enquanto os dados não chegam (depois da mão largar, para não tapar a
//   gravidade dos elementos), barra intacta, sem spin nem reload.
// Quem usa pode desligar com a prop `disabled`; no shell está ativo em
// todas as rotas, scanner e chat incluídos.
export const ELASTIC_RELOAD_THRESHOLD = 56; // topo: limiar/agressividade originais (refresh+mão)
// Intenção clara (Zerox): toquezinho rápido/quase sem puxar NUNCA dispara
// mão/refresh. Exige distância bruta real além da extremidade E tempo
// mínimo engatado (ou distância muito grande, puxão rápido intencional).
export const PULL_INTENT_MIN_RAW_PX = 118;
export const PULL_INTENT_FAST_RAW_PX = 165;
export const PULL_INTENT_MIN_MS = 110;
// Divisão (Zerox): TOPO (puxar p/ baixo, refresh) = agressividade/timing
// originais sincronizados com o vídeo; FUNDO (puxar p/ cima no fim) =
// pesado/subtil. Só o fundo ficou suave.
const MAX_STRETCH_TOP = 175;
const DAMPING_TOP = 0.8; // Zerox: pagina reage mais rapido/visivel ao puxar
const MAX_STRETCH_BOTTOM = 72;
const DAMPING_BOTTOM = 0.42;
const DIRECTION_LOCK_PX = 6;

export function rubberBand(delta: number) {
  const sign = Math.sign(delta);
  const damping = delta >= 0 ? DAMPING_TOP : DAMPING_BOTTOM;
  const max = delta >= 0 ? MAX_STRETCH_TOP : MAX_STRETCH_BOTTOM;
  const abs = Math.abs(delta) * damping;
  return sign * (abs > max ? max + (abs - max) * 0.06 : abs);
}

// Deformação de tecido (referência em vídeo do Zerox, 2026-12-25): puxar
// não desloca só a página — o topo estica como pano/elástico, enruga e
// volta com mola. Só transform (GPU, sem layout/paint): a partir do mesmo
// `y` do gesto deriva-se translate reduzido + scaleY ancorado na borda
// puxada (topo ao puxar para baixo, fundo ao puxar para cima) + scaleX a
// estreitar como tecido esticado + rotateX leve em perspetiva (a borda
// "descola") + skewX pela velocidade do gesto/mola (a ruga). O limiar de
// refresh continua a ler o `y` cru; scroll e gesto não mudam.
export function useClothTransform(y: MotionValue<number>) {
  const velocity = useVelocity(y);
  const reduced =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const stretch = (v: number) => Math.min(Math.abs(v), v >= 0 ? MAX_STRETCH_TOP : MAX_STRETCH_BOTTOM);
  const translateY = useTransform(y, (v) => (reduced ? v : v * (v >= 0 ? 0.86 : 0.55)));
  const scaleY = useTransform(y, (v) => (reduced ? 1 : 1 + stretch(v) * (v >= 0 ? 0.00008 : 0.00003)));
  const scaleX = useTransform(y, (v) => (reduced ? 1 : 1 - stretch(v) * (v >= 0 ? 0.0001 : 0.00005)));
  const rotateX = useTransform(y, (v) =>
    reduced ? 0 : Math.max(v>=0?-1:-0.5, Math.min(v>=0?1:0.5, -v * (v>=0?0.007:0.003))),
  );
  const skewX = useTransform(velocity, (v) =>
    reduced ? 0 : Math.max(-0.35, Math.min(0.35, v * -0.00025)),
  );
  const transformOrigin = useTransform(y, (v) => (v >= 0 ? "50% 0%" : "50% 100%"));
  return {
    y: translateY,
    scaleX,
    scaleY,
    rotateX,
    skewX,
    transformOrigin,
    transformPerspective: 900,
  };
}

// Mola do tecido: RÍGIDA mas criticamente amortecida (Zerox): ao largar
// desacelera progressivamente, equilibrada (nem agressiva nem lenta) e
// NUNCA passa do sítio — sem overshoot, os elementos do topo jamais sobem
// acima do limite superior da tela para depois descerem.
// TOP: damping 39 ≈ 2·√(420·0,9)=38,9 (crítico). CLOTH: 34 > 2·√(220·1,1)=31,1.
export const CLOTH_SPRING = { type: "spring", stiffness: 360, damping: 25, mass: 1.0 } as const; // fundo: mola visivel, vai e volta e encaixa
export const TOP_SPRING = { type: "spring", stiffness: 680, damping: 29, mass: 0.9 } as const; // topo: mola esticada e solta (subamortecida, vai-e-volta visivel); clamp y>=0 impede passar do topo

// Mãozinha da criatura — animação APROVADA na prévia (Zerox, 2026-12-25,
// workspace/sar-scan/preview-hand/index.html), aplicada tal e qual em
// TODAS as páginas do site, página inicial (scanner) incluída (Zerox
// pediu explicitamente a mão também na inicial, 2026-12-25). Só as
// páginas de autenticação ficam sem mão (AuthElastic, elástico simples).
// Vídeo atual: dobra pequena localizada só à volta da mão, sem dobras
// compridas topo→fundo (aprovado pelo Zerox, 2026-12-25).
// Calibração frame a frame do vídeo (96 frames, 24fps, 4,000s, medido
// por píxeis verdes da mão): 0,125s mão entra pelo topo · 0,833s apalpa ·
//   1,042s pinch começa · 1,250s agarre fechado · 1,583s PRIMEIRO
//   movimento claro para cima (puxão) · 3,250s mão larga/sai pelo topo,
//   tecido assenta. Timeline praticamente idêntica à versão anterior.
// A página ESPERA onde foi solta até 1,583s; só sobe a partir daí, pegada
// 1:1 ao deslocamento medido da mão (mesma velocidade, nunca ultrapassa),
// subtil. Ao largar (3,250s) assenta calmo (950ms, sem tremida) e no fim
// dispara a confirmação Liquid Glass da biblioteca (sweepSuccess).
// NUNCA scrub por currentTime (tentado em ee8fe3c e rejeitado pelo Zerox
// no ecrã: seeks a cada frame = vídeo pausado/travado, frames a saltar/
// piscar, mão congelada). O vídeo TOCA fluido (play) ao largar além do
// limiar; durante o pull fica invisível e só pré-carrega. currentTime só
// é lido (correção da timeline) e reposto a 0 uma vez no início/fim.
// Vídeo: WebM VP9 com alfa real (RGB/iluminação originais da mão, sem
// multiply/levels), MP4 de fundo branco como fallback Safari, máscara
// feather em todas as bordas — funde-se com o branco, quase impercetível
// que há um vídeo no fundo. Assets em base64 em módulos de texto
// (conector Git só envia texto), importados dinamicamente só ao puxar.
export const HAND_T_PULL = 1.583;
export const HAND_T_RELEASE = 3.25;
// Mão mais alta no ecrã (Zerox: estava demasiado baixa): deslocamento
// uniforme para cima aplicado SÓ no transform do vídeo (GPU, sem layout).
// É constante em todo o gesto, por isso não altera timing, pegada 1:1
// (HAND_Y), gravidade nem colisões — só sobe onde a mão aparece.
export const HAND_TOP_OFFSET_PX = 101; // Zerox: 136 ainda alto — baixar mais um pouco p/ pulso/mão 100% visíveis (112 orig. < 121 < 136)
export const HAND_RATE = 1.55; // um pouco mais rápida (Zerox); sync lê o tempo do vídeo, calibração proporcional
const HAND_Y: ReadonlyArray<readonly [number, number]> = [
  [1.583, 134], [1.667, 133], [1.75, 130], [1.833, 126], [1.917, 122],
  [2.0, 117], [2.167, 104], [2.333, 91], [2.5, 77], [2.667, 63],
  [2.833, 48], [3.0, 33], [3.083, 25], [3.167, 13], [3.25, 0],
];
export function handYAt(t: number) {
  if (t <= HAND_Y[0][0]) return HAND_Y[0][1];
  for (let i = 1; i < HAND_Y.length; i++) {
    if (t <= HAND_Y[i][0]) {
      const [a, ya] = HAND_Y[i - 1];
      const [b, yb] = HAND_Y[i];
      return ya + ((yb - ya) * (t - a)) / (b - a);
    }
  }
  return 0;
}

let handVideoPromise: Promise<string> | null = null;
/** Pré-carrega (chunk separado) o vídeo certo para este browser. */
export function preloadPullHandVideo(): Promise<string> {
  if (!handVideoPromise) {
    const canWebm =
      typeof document !== "undefined" &&
      !!document.createElement("video").canPlayType('video/webm; codecs="vp9"');
    handVideoPromise = (
      canWebm ? import("../lib/pull-hand-webm") : import("../lib/pull-hand-mp4")
    )
      .then((m) => m.default)
      .catch(() => "");
  }
  return handVideoPromise;
}

const HAND_MASK =
  "linear-gradient(to right, transparent, #000 18%, #000 82%, transparent), " +
  "linear-gradient(to bottom, transparent, #000 10%, #000 78%, transparent)";

export function PullHandVideo({
  videoRef,
  visible,
}: {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  visible: boolean;
}) {
  return (
    <video
      ref={videoRef}
      aria-hidden="true"
      data-elastic-hand="1"
      muted
      playsInline
      preload="metadata"
      disablePictureInPicture
      className="pointer-events-none absolute left-1/2 top-0 z-30 aspect-[9/16] w-[min(56vw,280px)] select-none object-cover transition-opacity duration-[180ms]"
      style={{
        // z-30: acima do fundo/conteúdo (nunca -z). Offset inicial igual
        // ao que setY escreve, para o 1.º frame já nascer mais alto.
        transform: `translate3d(-50%, ${-HAND_TOP_OFFSET_PX}px, 0)`,
        opacity: visible ? 1 : 0,
        filter: "none",
        WebkitMaskImage: HAND_MASK,
        WebkitMaskComposite: "source-in",
        maskImage: HAND_MASK,
        maskComposite: "intersect",
      } as React.CSSProperties}
    />
  );
}

// Gravidade/profundidade dos elementos (prévia aprovada): cada elemento
// tem a sua mola — frente/topo (f=1) move mais rápido e para primeiro,
// baixo/atrás (f→0,62) move mais lento, atrasa (fase) e assenta depois com
// ligeiro bounce como se batesse no de cima. Posição limitada ao
// deslocamento da mão: nenhum elemento ultrapassa a mão/tecido.
type GravEl = {
  el: HTMLElement;
  f: number;
  depth: number; // 0 topo/frente .. 1 fundo/atrás
  delayMs: number; // atraso de fase: topo reage já, fundo depois
  pos: number;
  vel: number;
  origTransform: string;
  origWillChange: string;
  weight: number;
  top: number; // geometria original (sem transform de gravidade)
  height: number;
  left: number;
  width: number;
  lastOffset?: number;
  parent?: GravEl; // aninhado: movimento relativo pequeno, nunca sai do card
};

function collectGravityElements(wrap: HTMLElement): GravEl[] {
  // Desce por contentores de filho único até aos blocos da página.
  let level: Element[] = Array.from(wrap.children).filter(
    (c) => !(c as HTMLElement).dataset?.elasticSkeleton && !(c as HTMLElement).dataset?.elasticHand,
  );
  while (level.length === 1 && level[0].children.length > 1) {
    level = Array.from(level[0].children);
  }
  // Por componente (Zerox): além dos blocos, cada card/título/item e
  // elementos dentro dos cards movem soltos a velocidades diferentes.
  const seen = new Set<Element>(level);
  for (const el of wrap.querySelectorAll(
    "[data-elastic-sticky],.glass-card,.search-card-in,.scroll-card-in,[class*='card'],section,article,li,button,[data-elastic-item],h1,h2,h3,p",
  )) {
    if (!seen.has(el)) { seen.add(el); level.push(el); }
  }
  const rects = new Map<HTMLElement, DOMRect>();
  const els = level
    .filter((c): c is HTMLElement => {
      if (!(c instanceof HTMLElement)) return false;
      const r = c.getBoundingClientRect();
      if (r.height < 8 || r.width < 8) return false;
      const pos = window.getComputedStyle(c).position;
      const stickyUnit = c.hasAttribute("data-elastic-sticky");
      if (pos === "fixed" || pos === "absolute") return false;
      if (pos === "sticky" && !stickyUnit) return false;
      // Descendentes do bloco sticky (input/categorias Busca) não entram:
      // o bloco inteiro move como uma unidade própria, sem entrar nos cards.
      if (!stickyUnit && c.closest("[data-elastic-sticky]")) return false;
      if (c.closest("[data-no-elastic]")) return false;
      rects.set(c, r);
      return true;
    })
    .filter((c) => { const r = rects.get(c)!; return r.bottom > -160 && r.top < window.innerHeight + 320; })
    .sort((a, b) => rects.get(a)!.top - rects.get(b)!.top)
    .slice(0, getPerfTier() === "weak" ? 36 : 110); // fraco: menos corpos na física (ANR)
  const vh = window.innerHeight || 800;
  const scrollY = window.scrollY;
  const collected = els.map((el) => {
    const r = rects.get(el)!;
    // Profundidade pela posição real: topo/frente f=1, fundo/atrás f→0,74.
    const depth = Math.min(Math.max((r.top + r.height / 2) / vh, 0), 1.15) / 1.15;
    // Peso natural: blocos grandes/pesados respondem mais devagar.
    const weight = Math.min(Math.max((r.width * r.height) / (360 * 220), 0.55), 1.35); // cards grandes (Loja) não ficam duros
    return {
      el,
      // Diferença clara (referência): topo move quase tudo, fundo ~62%.
      f: 1.15 - 0.75 * depth,
      depth,
      // Fase: fundo começa ~45ms depois do topo — quando o topo já
      // desce/assenta, o fundo ainda está a subir (efeito dinâmico).
      delayMs: depth * 150,
      pos: 0,
      vel: 0,
      origTransform: el.style.transform,
      origWillChange: el.style.willChange,
      weight,
      top: r.top + scrollY,
      height: r.height,
      left: r.left,
      width: r.width,
    };
  });
  const sorted = collected.sort((a, b) => a.top - b.top || a.left - b.left);
  // Pai aninhado mais próximo: texto/ícones dentro de um card movem só
  // um diferencial pequeno face ao card — nunca somam o movimento inteiro
  // outra vez nem ficam por cima/fora do card (Perfil).
  for (const g of sorted) {
    let best: GravEl | undefined;
    for (const o of sorted) {
      if (o !== g && o.el.contains(g.el) && (!best || best.el.contains(o.el))) best = o;
    }
    g.parent = best;
  }
  return sorted;
}

// Colisões entre elementos da gravidade: nunca se sobrepõem nem se
// atravessam. Quando um toca no seguinte (mesma coluna, ordem vertical),
// empurram-se devagar: correção de posição em passagens
// alternadas e velocidades acopladas com perda (choque macio,
// sem ressaltos agressivos). O gap original é o mínimo quando já é
// pequeno; gaps grandes podem fechar só até 8px.
function resolveCollisions(els: GravEl[], iters = 6) {
  // Componentes aninhados (card + dentro do card) compõem transforms;
  // colisão só entre irmãos não aninhados, senão anulava a diferença.
  const n = els.length - 1;
  if (n <= 0) return;
  for (let iter = 0; iter < iters; iter++) {
    // Passagens alternadas (cima->baixo / baixo->cima) sem alocar arrays por frame.
    const forward = iter % 2 === 0;
    for (let k = 0; k < n; k++) {
      const i = forward ? k : n - 1 - k;
      const a = els[i];
      const b = els[i + 1];
      if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
      // Só colidem se partilham coluna (sobreposição horizontal real).
      const overlapX = Math.min(a.left + a.width, b.left + b.width) - Math.max(a.left, b.left);
      if (overlapX < Math.min(a.width, b.width) * 0.25) continue;
      const gap = b.top - (a.top + a.height);
      if (gap < -Math.min(a.height, b.height) * 0.5) continue; // já sobrepostos no layout
      const minGap = Math.min(gap, 8);
      const gapNow = gap + (b.pos - a.pos);
      const violation = minGap - gapNow;
      if (violation <= 0) continue;
      // Correção inteira no sentido da passagem: para a frente empurra
      // o seguinte, para trás recua o anterior — a cadeia converge sem
      // reabrir gaps nem atravessar.
      if (forward) b.pos += violation;
      else a.pos -= violation;
      // Empurrão lento/natural: velocidades encontram-se (média pesada
      // com perda), quem vinha rápido abranda e arrasta o outro.
      const common = ((a.vel * a.weight + b.vel * b.weight) / (a.weight + b.weight)) * 0.92;
      a.vel += (common - a.vel) * 0.55;
      b.vel += (common - b.vel) * 0.55;
    }
  }
}

// Só estes bloqueiam o início do gesto: sliders/rodas com arrasto
// vertical próprio. Cards/botões/links/vídeo/câmara/modais/ferramentas/
// inputs NÃO bloqueiam: puxar por cima de qualquer coisa na extremidade
// (topo ou fundo, qualquer página, scanner incluído) tem de esticar
// igual (Zerox, 2026-12-25). Taps continuam: só engata com arrasto
// vertical claro já na extremidade.
const HARD_BLOCK_SELECTOR = "[role='slider'], [data-no-elastic], [role='dialog']";

type Gesture = {
  startX: number;
  startY: number;
  lastY: number;
  overscroll: number; // excesso acumulado além da extremidade (sem damping)
  dir: 1 | -1; // 1 = puxar para baixo no topo, -1 = puxar para cima no fundo
  engaged: boolean;
  cancelled: boolean;
  startScrollTop: number;
  engagedAt: number; // performance.now() ao engatar (0 = não engatado)
  maxRawPull: number; // maior excesso bruto na direção do refresh
  moveCount: number;
  scrollers: HTMLElement[]; // ancestrais com scroll vertical próprio
};

export function PageElastic({
  children,
  disabled = false,
  resetKey,
  className = "w-full flex-1 flex flex-col min-h-0",
}: {
  children: ReactNode;
  disabled?: boolean;
  /** Muda a cada rota: repõe o esticão a 0 para nunca ficar preso. */
  resetKey?: string;
  className?: string;
}) {
  const y = useMotionValue(0);
  const wrapRef = useRef<HTMLDivElement>(null);
  const gesture = useRef<Gesture | null>(null);
  const controls = useRef<ReturnType<typeof animate> | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const refreshingRef = useRef(false);
  const queryClient = useQueryClient();
  // Geração do refresh: mudar de rota/desmontar invalida o refresh em
  // curso para ele nunca esconder o skeleton de outra página.
  const refreshGen = useRef(0);

  // Mão em todas as páginas do site, inicial incluída; só reduced-motion
  // a desliga. (Auth usa AuthElastic separado, sem mão.)
  const isInitialPage = !!resetKey && /^\/(scanner|scan)(\/|$)/.test(resetKey);
  const isChatPage = !!resetKey && /^\/chat(\/|$)/.test(resetKey);
  const reducedMotion =
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const handEnabled = !reducedMotion;
  const [handVisible, setHandVisible] = useState(false);
  const [skeletonVisible, setSkeletonVisible] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  const gravRef = useRef<GravEl[]>([]);
  // Clamp de topo: durante gesto/refresh de topo, y nunca fica negativo
  // (página/elementos nunca acima do limite superior da tela).
  const topClampRef = useRef(false);
  const physRef = useRef<{ on: boolean; raf: number; last: number; hist: { t: number; v: number }[] }>({ on: false, raf: 0, last: 0, hist: [] });
  const gestureActiveRef = useRef(false);
  // Gelatina ao largar o pano (Zerox): impulso por elemento, fase por
  // profundidade, decaimento rápido; clamp pos>=0 mantém topo no limite.
  const jellyRef = useRef<{ start: number; amp: number } | null>(null);
  const triggerJelly = (amp: number) => {
    if (reducedMotion || amp <= 0) return;
    ensureGravity();
    jellyRef.current = { start: performance.now(), amp: Math.min(amp, 36) };
    kickPhysics();
  };

  // Transform da página como na prévia: translateY(D*0,86) + scale de
  // tecido subtil, origem no topo ao puxar para baixo (fundo ao contrário).
  const pageY = useTransform(y, (v) => v * 0.58);
  const pageScaleY = useTransform(y, (v) => 1 + Math.min(Math.abs(v) / 2400, 0.018));
  const pageScaleX = useTransform(y, (v) => 1 - Math.min(Math.abs(v) / 2400, 0.018) * 0.4);
  const pageOrigin = useTransform(y, (v) => (v >= 0 ? "50% 0%" : "50% 100%"));
  // Transform DIRETO no DOM do wrapper (não só MotionValue->motion.div):
  // garante que o esticão aparece mesmo onde o binding do motion era
  // sobrescrito (scanner/chat). pageY/scale acima ficam como registo.
  void pageY; void pageScaleY; void pageScaleX; void pageOrigin;
  // Esconde a mão e pára o vídeo (sem seeks: o currentTime só é reposto
  // a 0 uma vez no início da sequência de refresh, como em 11f1396).
  const hideHand = () => {
    setHandVisible(false);
    videoRef.current?.pause();
  };
  const setY = (rawV: number) => {
    // CLAMP y>=0 no topo: a mola/refresh nunca leva a página (nem os
    // elementos do topo) acima do limite superior da tela.
    const v = topClampRef.current && rawV < 0 ? 0 : rawV;
    y.set(v);
    // Mão ancorada ao topo do documento: compensa só o translate
    // elástico do wrapper (sync frame a frame intacto), mas como é
    // absolute dentro da página, scroll para cima leva a mão junto.
    // Compensação com o offset: -HAND_TOP_OFFSET_PX (101px, mão bem
    // visível a descer/puxar) - v*0,86 (cancela o wrapper: líquido fica
    // sempre a -101px do topo do documento). A derivada em v é a mesma
    // de 11f1396, por isso a pegada 1:1 com HAND_Y não muda.
    if (videoRef.current)
      videoRef.current.style.transform = `translate3d(-50%, ${(-HAND_TOP_OFFSET_PX - Math.max(v, 0) * 0.86).toFixed(2)}px, 0)`;
    const el = wrapRef.current;
    if (!el) return;
    if (v === 0) {
      el.style.transform = "";
      el.style.willChange = "";
      return;
    }
    if (el.style.willChange !== "transform") el.style.willChange = "transform";
    // SEM scale na pagina inteira: escalar o wrapper esticava texto/
    // bordas/ecra todo no app nativo ("tela esticada", Zerox). So
    // translate; a profundidade vem da gravidade por elemento + mao.
    el.style.transform = `translate3d(0, ${(v * (v >= 0 ? 0.86 : 0.58)).toFixed(2)}px, 0)`;
  };

  // Física de gravidade: corre enquanto há gesto/refresh ou elementos a
  // assentar; no fim repõe os transforms originais e para.
  const kickPhysics = () => {
    if (physRef.current.on || reducedMotion) return;
    physRef.current.on = true;
    physRef.current.last = performance.now();
    const step = (now: number) => {
      const dt = Math.min((now - physRef.current.last) / 1000 || 0.016, 0.033);
      physRef.current.last = now;
      const targetD = y.get();
      // Histórico do alvo para o atraso de fase por profundidade.
      const hist = physRef.current.hist;
      hist.push({ t: now, v: targetD });
      while (hist.length > 2 && now - hist[0].t > 240) hist.shift();
      const delayedTarget = (delayMs: number) => {
        const at = now - delayMs;
        let v = hist[0]?.v ?? targetD;
        for (const h of hist) { if (h.t <= at) v = h.v; else break; }
        return v;
      };
      let moving = false;
      for (const g of gravRef.current) {
        // Gravidade/peso: frente rígida e quase criticamente amortecida
        // (chega e para primeiro); atrás mais macia/pesada e subamortecida
        // (atrasa, passa um pouco e assenta depois, como peso real).
        const topDir = targetD >= 0;
        const stiffness = (topDir ? 240 : 140) + (topDir ? 1150 : 560) * Math.max(g.f, 0.25); // gravidade: uns elementos bem mais rapidos que outros
        // Amortecimento ~crítico: desaceleração progressiva equilibrada,
        // sem passar do sítio (a profundidade vem do atraso de fase).
        const dampingRatio = topDir ? 0.42 + 0.3 * g.depth : 0.6 + 0.2 * g.depth; // subamortecido: elástico visível, clamp mantém limites
        let gTarget = (topDir ? (1.18 - 0.78 * g.depth) : (0.72 - 0.3 * g.depth)) * delayedTarget(topDir ? g.delayMs : g.delayMs * 0.55);
        if (g.parent) {
          // Dentro do card: segue o pai + diferencial elástico pequeno
          // (máx ~10px), contido no card em todas as páginas como no Início.
          const diff = Math.max(-0.1, Math.min(0.1, (g.depth - g.parent.depth) * -0.35));
          gTarget = g.parent.pos + diff * delayedTarget(g.delayMs);
        }
        const jelly = jellyRef.current;
        if (jelly && topDir && !g.parent) {
          const jt = (now - jelly.start) / 1000;
          if (jt < 0.95) {
            // Página sobe, elementos descem um bocadinho e tremem mole:
            // onda descendente por profundidade, só para baixo do sítio
            // (sin positivo primeiro; clamp pos>=0 corta o resto).
            gTarget += jelly.amp * (0.55 + 1.15 * g.depth) *
              Math.exp(-2.6 * jt) * Math.sin(2 * Math.PI * 3.1 * jt - g.depth * 1.9);
            moving = true;
          } else jellyRef.current = null;
        }
        const damping = 2 * Math.sqrt(stiffness * g.weight) * dampingRatio;
        // Subpassos: estável mesmo com frame lento, sem saltos.
        const steps = getPerfTier() === "weak" ? 1 : 2;
        const h = dt / steps;
        for (let i = 0; i < steps; i++) {
          const acc = (stiffness * (gTarget - g.pos) - damping * g.vel) / g.weight;
          const vmax = topDir ? 3600 : 1100; g.vel = Math.max(-vmax, Math.min(vmax, g.vel + acc * h));
          g.pos += g.vel * h;
          // CLAMP sem overshoot além da origem (Zerox): no topo pos>=0
          // SEMPRE — elemento do topo nunca sobe acima do limite
          // superior da tela ao largar; no fundo, simétrico pos<=0.
          // Só pode passar um toque além do alvo no sentido do pull.
          const over = topDir ? 2 + 2 * g.depth : 1 + 1 * g.depth;
          const capF = topDir ? 1 : 0.72;
          const hi = topDir ? Math.max(0, targetD * capF) + over + (jellyRef.current ? jellyRef.current.amp * 1.8 : 0) : 0;
          const lo = topDir ? 0 : Math.min(0, targetD * capF) - over;
          if (g.pos > hi) { g.pos = hi; g.vel = Math.min(g.vel, 0); }
          else if (g.pos < lo) { g.pos = lo; g.vel = Math.max(g.vel, 0); }
        }
        if (Math.abs(gTarget - g.pos) > 0.05 || Math.abs(g.vel) > 0.5)
          moving = true;
      }
      // Colisões antes de desenhar: ordem/gaps sempre mantidos.
      resolveCollisions(gravRef.current, getPerfTier() === "weak" ? 2 : 6);
      // A passagem para trás das colisões também respeita o clamp:
      // topo pos>=0, fundo pos<=0, sem velocidade para lá da origem.
      for (const g of gravRef.current) {
        if (targetD >= 0 && g.pos < 0) { g.pos = 0; g.vel = Math.max(g.vel, 0); }
        if (targetD < 0 && g.pos > 0) { g.pos = 0; g.vel = Math.min(g.vel, 0); }
      }
      for (const g of gravRef.current) {
        if (g.el.style.willChange !== "transform") g.el.style.willChange = "transform";
        const offset = g.pos - (g.parent ? g.parent.pos : targetD * (targetD >= 0 ? 0.86 : 0.58));
        // Sem escrita se o offset não mexeu (frame assentado): escrever
        // transform igual invalida a camada na mesma.
        if (Math.abs(offset - (g.lastOffset ?? Infinity)) < 0.01) continue;
        g.lastOffset = offset;
        // Compõe com transform original (motion/secções) em vez de apagar.
        g.el.style.transform = g.origTransform
          ? `${g.origTransform} translate3d(0, ${offset.toFixed(2)}px, 0)`
          : `translate3d(0, ${offset.toFixed(2)}px, 0)`;
      }
      if (moving || refreshingRef.current || gestureActiveRef.current) {
        physRef.current.raf = requestAnimationFrame(step);
      } else {
        physRef.current.on = false;
        physRef.current.raf = 0;
        for (const g of gravRef.current) {
          g.el.style.transform = g.origTransform;
          g.el.style.willChange = g.origWillChange;
          g.pos = 0;
          g.vel = 0;
        }
        gravRef.current = [];
      }
    };
    physRef.current.raf = requestAnimationFrame(step);
  };
  const stopPhysics = () => {
    if (physRef.current.raf) {
      cancelAnimationFrame(physRef.current.raf);
      physRef.current.raf = 0;
    }
    physRef.current.on = false;
    for (const g of gravRef.current) {
      g.el.style.transform = g.origTransform;
      g.el.style.willChange = g.origWillChange;
      g.pos = 0;
      g.vel = 0;
    }
    gravRef.current = [];
    physRef.current.hist.length = 0;
  };
  const ensureGravity = () => {
    // Todas as páginas, inicial e chat incluídos: a gravidade compõe com
    // o transform original de cada bloco (não o apaga), por isso secções
    // motion já não lutam com o elástico. Fixed/absolute/sticky ficam fora.
    void isInitialPage; void isChatPage;
    if (reducedMotion || gravRef.current.length || !wrapRef.current) return;
    gravRef.current = collectGravityElements(wrapRef.current);
    kickPhysics();
  };

  // Nova rota: nunca herdar esticão/gesto/loop da página anterior.
  useEffect(() => {
    gesture.current = null;
    controls.current?.stop();
    refreshGen.current++;
    stopPhysics();
    setY(0);
    refreshingRef.current = false;
    setRefreshing(false);
    topClampRef.current = false;
    hideHand();
    setSkeletonVisible(false);
    gestureActiveRef.current = false;
  }, [resetKey, y]);

  useEffect(
    () => () => {
      refreshGen.current++;
      stopPhysics();
    },
    [],
  );

  useEffect(() => {
    if (disabled) return;
    const el = wrapRef.current;
    if (!el) return;

    // Sem pull-to-refresh/overscroll nativo a competir com o elástico.
    const html = document.documentElement;
    const body = document.body;
    const prevHtml = html.style.overscrollBehaviorY;
    const prevBody = body.style.overscrollBehaviorY;
    html.style.overscrollBehaviorY = "none";
    body.style.overscrollBehaviorY = "none";

    // null = gesto proibido (diálogo aberto/input/slider/data-no-elastic).
    // Caso contrário devolve os ancestrais com scroll vertical próprio:
    // eles não bloqueiam, só adiam o engate até estarem na extremidade.
    // Cache por elemento-alvo: o walk de ancestrais com getComputedStyle
    // a cada touchstart (início de TODO o scroll) forçava recálculo de
    // estilos. Os ancestrais com scroll de um elemento não mudam entre
    // toques; elementos novos pagam o walk uma vez.
    const gestureCache = new WeakMap<Element, HTMLElement[] | null>();
    const collectGesture = (target: EventTarget | null): HTMLElement[] | null => {
      const start = target instanceof Element ? target : null;
      if (!start) return [];
      const cached = gestureCache.get(start);
      if (cached !== undefined) return cached;
      const result = collectGestureWalk(start);
      gestureCache.set(start, result);
      return result;
    };
    const collectGestureWalk = (start: Element): HTMLElement[] | null => {
      if (start.closest(HARD_BLOCK_SELECTOR)) return null;
      const scrollers: HTMLElement[] = [];
      let node: Element | null = start;
      while (node && node !== document.documentElement) {
        if (node instanceof HTMLElement) {
          const style = window.getComputedStyle(node);
          const scrollable = style.overflowY === "auto" || style.overflowY === "scroll";
          // Lista do chat marcada: conta mesmo com poucas mensagens
          // (scrollHeight ~= clientHeight), senão o gesto lia só a
          // página fixa atrás e nunca engatava dentro do chat.
          if (scrollable && (node.scrollHeight > node.clientHeight + 4 || node.dataset.elasticScroller))
            scrollers.push(node);
        }
        node = node.parentElement;
      }
      return scrollers;
    };

    // Extremidades robustas: scrollingElement (html/body conforme o
    // browser) + visualViewport; tolerância de 4px para sub-píxeis.
    // Era aqui que o scanner falhava no fundo: scrollHeight/innerHeight
    // nem sempre fechavam a conta e atBottom nunca era verdade.
    const scrollTop = () =>
      document.scrollingElement?.scrollTop ?? window.scrollY;
    const atTop = () => scrollTop() <= 4;
    const atBottom = () => {
      const doc = document.documentElement;
      const height = Math.max(doc.scrollHeight, document.body?.scrollHeight ?? 0);
      // Layout viewport (innerHeight/clientHeight), NÃO visualViewport:
      // com a barra do browser visível o visualViewport é mais baixo e
      // scrollTop+visualViewport nunca chegava ao fim — era por isso
      // que no fundo do scanner (página longa) o elástico não engatava.
      const view = Math.max(window.innerHeight, doc.clientHeight);
      return scrollTop() + view >= height - 24;
    };
    const scrollersAtTop = (g: Gesture) => g.scrollers.every((n) => n.scrollTop <= 4);
    const scrollersAtBottom = (g: Gesture) =>
      g.scrollers.every((n) => n.scrollTop + n.clientHeight >= n.scrollHeight - 24);
    // Clique fantasma depois de arrastar por cima de card/botão: suprimir
    // só o clique imediatamente a seguir a um esticão real.
    let suppressClickUntil = 0;
    const onClickCapture = (e: MouseEvent) => {
      if (Date.now() < suppressClickUntil) {
        e.preventDefault();
        e.stopPropagation();
      }
    };

    const onTouchStart = (e: TouchEvent) => {
      const scrollers =
        e.touches.length === 1 && !refreshingRef.current
          ? collectGesture(e.target)
          : null;
      if (!scrollers) {
        gesture.current = null;
        return;
      }
      controls.current?.stop();
      gestureActiveRef.current = true;
      gesture.current = {
        startX: e.touches[0].clientX,
        startY: e.touches[0].clientY,
        lastY: e.touches[0].clientY,
        overscroll: 0,
        dir: 1,
        engaged: false,
        cancelled: false,
        startScrollTop: document.scrollingElement?.scrollTop ?? window.scrollY,
        engagedAt: 0,
        maxRawPull: 0,
        moveCount: 0,
        scrollers,
      };
    };

    const onTouchMove = (e: TouchEvent) => {
      const g = gesture.current;
      if (!g || g.cancelled || e.touches.length !== 1) return;
      const touch = e.touches[0];
      const increment = touch.clientY - g.lastY;
      g.lastY = touch.clientY;

      if (!g.engaged) {
        const dx = touch.clientX - g.startX;
        const dy = touch.clientY - g.startY;
        if (Math.max(Math.abs(dx), Math.abs(dy)) < DIRECTION_LOCK_PX) return;
        if (Math.abs(dx) > Math.abs(dy) * 1.2) {
          // Horizontal por agora: NÃO cancela o gesto inteiro (era uma
          // das causas de "nunca engata") — repõe a origem aqui e volta
          // a avaliar; se virar vertical na extremidade, engata.
          g.startX = touch.clientX;
          g.startY = touch.clientY;
          return;
        }
        const pull = dy;
        if (
          !(
            (pull > 0 && atTop() && scrollersAtTop(g)) ||
            (pull < 0 && atBottom() && scrollersAtBottom(g))
          )
        ) {
          const nearTop = pull > 0 && scrollTop() < 48 && g.scrollers.every((n) => n.scrollTop < 48);
          const docH = Math.max(document.documentElement.scrollHeight, document.body?.scrollHeight ?? 0);
          const nearBottom = pull < 0 && scrollTop() + Math.max(window.innerHeight, document.documentElement.clientHeight) > docH - 72 && g.scrollers.every((n) => n.scrollTop + n.clientHeight > n.scrollHeight - 72);
          if (nearTop || nearBottom) e.preventDefault();
          return;
        }
        e.preventDefault();
        g.engaged = true;
        g.engagedAt = performance.now();
        g.moveCount = 0;
        g.dir = pull > 0 ? 1 : -1;
        topClampRef.current = pull > 0;
        // Mão invisível enquanto puxa/segura (11f1396): só pré-carrega o
        // vídeo para tocar fluido no instante em que largar p/ refresh.
        if (pull > 0 && handEnabled) void preloadPullHandVideo();
        ensureGravity();
        // Começou já na extremidade: excesso = dy inteiro. Chegou à
        // extremidade a meio do gesto (scroll mexeu): excesso só do
        // incremento atual — antes dy gigante prendia/cancelava tudo.
        const arrivedMidGesture = Math.abs(scrollTop() - g.startScrollTop) > 4;
        g.overscroll = arrivedMidGesture ? increment : pull;
      } else {
        g.overscroll += increment;
        if (g.overscroll * g.dir <= 0) {
          // Empurrou de volta para lá da origem: desengata e repõe a
          // origem aqui — pode reengatar na outra extremidade no mesmo
          // gesto, sem ficar preso nem morto até levantar o dedo.
          g.engaged = false;
          g.engagedAt = 0;
          g.maxRawPull = 0;
          g.overscroll = 0;
          g.startX = touch.clientX;
          g.startY = touch.clientY;
          g.startScrollTop = scrollTop();
          setY(0);
          jellyRef.current = null;
          for (const g of gravRef.current) { g.pos = 0; g.vel = 0; g.el.style.transform = g.origTransform; g.el.style.willChange = g.origWillChange; }
          gravRef.current = [];
          topClampRef.current = false;
          hideHand();
          return;
        }
      }

      e.preventDefault(); // sem scroll/pull-refresh nativo enquanto estica
      g.moveCount++;
      if (g.dir > 0) g.maxRawPull = Math.max(g.maxRawPull, g.overscroll);
      ensureGravity();
      setY(rubberBand(g.overscroll));
      kickPhysics();
    };

    const endGesture = (allowRefresh: boolean) => {
      const g = gesture.current;
      gesture.current = null;
      gestureActiveRef.current = false;
      if (!g?.engaged) return;
      if (Math.abs(g.overscroll) > 12) suppressClickUntil = Date.now() + 350;
      const engagedMs = g.engagedAt ? performance.now() - g.engagedAt : 0;
      const intentionalPull =
        y.get() >= ELASTIC_RELOAD_THRESHOLD &&
        g.maxRawPull >= PULL_INTENT_MIN_RAW_PX &&
        g.moveCount >= 3 &&
        (engagedMs >= PULL_INTENT_MIN_MS || g.maxRawPull >= PULL_INTENT_FAST_RAW_PX);
      if (allowRefresh && intentionalPull) {
        refreshingRef.current = true;
        setRefreshing(true);
        const gen = ++refreshGen.current;
        const releasedY = y.get();
        ensureGravity();
        // Dados já: perfil/assinatura + queries ativas, sem reload do
        // navegador; barra intacta. Teto de 8s: rede lenta nunca prende.
        window.dispatchEvent(new Event("auth:refresh"));
        // Pré-carrega já o chunk do sweep: no fim dispara sem esperar import.
        const sweepReady = handEnabled
          ? import("../lib/sweep-success").catch(() => null)
          : Promise.resolve(null);
        const dataDone = Promise.race([
          queryClient.invalidateQueries({ refetchType: "active" }),
          new Promise((resolve) => window.setTimeout(resolve, 8000)),
        ]).catch(() => {});

        let dataReady = false;
        void dataDone.then(() => { dataReady = true; });
        const finishRefresh = () => {
          if (refreshGen.current !== gen) return;
          // Dados chegaram: skeleton sai e confirma em Liquid Glass
          // real da biblioteca (sweepSuccess), sem flash de skeleton
          // se os dados já tinham chegado durante a mão.
          setSkeletonVisible(false);
          window.dispatchEvent(new Event("sar:refresh-done"));
          refreshingRef.current = false;
          setRefreshing(false);
          topClampRef.current = false;
          hideHand();
          // Página 100% assentada ANTES do sweep: em ee8fe3c o sweep
          // disparava com elementos ainda deslocados pela gravidade e a
          // fotografia da biblioteca saía desalinhada (texto duplicado/
          // ghosting + véu azul a piscar sobre texto em movimento).
          setY(0);
          // Sweep logo, sem atraso (Zerox): chunk já pré-carregado e
          // tune rápido em sweep-success. Gelatina continua por baixo
          // com offsets pequenos descendentes, sem duplicar texto:
          // snapshot com página em y=0 e elementos a assentar.
          if (handEnabled)
            void sweepReady.then((m) => {
              if (refreshGen.current === gen) m?.sweepSuccess();
            });
        };
        const waitDataThenFinish = () => {
          if (dataReady) { finishRefresh(); return; }
          setSkeletonVisible(true); // skeleton atrás da barra intacta
          void dataDone.then(() => {
            finishRefresh();
          });
        };

        if (!handEnabled) {
          // Reduced-motion: elástico simples, skeleton atrás.
          setSkeletonVisible(true);
          controls.current = animate(y, 0, { ...TOP_SPRING, onUpdate: (v) => setY(v) });
          void dataDone.then(() => window.setTimeout(finishRefresh, 120));
          return;
        }

        // Sequência da prévia: espera onde soltou até a mão agarrar
        // (1,583s), sobe pegada 1:1 à mão, larga aos 3,250s e assenta
        // calmo. Timeline por rAF+relógio com currentTime como correção
        // (nunca só requestVideoFrameCallback, que pode não disparar).
        const video = videoRef.current;
        let startedAt: number | null = null;
        let done = false;
        const safety = window.setTimeout(
          () => { if (!done) { done = true; settle(); } },
          (HAND_T_RELEASE / HAND_RATE + 1.2) * 1000,
        );
        const settle = () => {
          window.clearTimeout(safety);
          setHandVisible(false);
          video?.pause();
          if (video) { try { video.currentTime = 0; } catch { /* noop */ } }
          // Largou o pano: gelatina nos elementos + assentamento rápido
          // (430ms) para o sweep vir logo a seguir, sem espera.
          triggerJelly(16 + releasedY * 0.22);
          const from = y.get();
          const t0 = performance.now();
          const stepSettle = (now: number) => {
            if (refreshGen.current !== gen) return;
            const u = Math.min((now - t0) / 560, 1);
            // Mola esticada e solta: desce rapido, passa um toque,
            // volta e encaixa (clamp >=0: nunca acima do topo).
            const e = 1 - Math.exp(-5.2 * u) * Math.cos(9.5 * u);
            setY(Math.max(0, from * (1 - e)));
            kickPhysics();
            if (u < 1) requestAnimationFrame(stepSettle);
            else { setY(0); waitDataThenFinish(); }
          };
          requestAnimationFrame(stepSettle);
        };
        const loop = (now: number) => {
          if (done || refreshGen.current !== gen) return;
          if (startedAt === null) startedAt = now;
          const tClock = ((now - startedAt) / 1000) * HAND_RATE;
          const tVideo = video?.currentTime || 0;
          const t = tVideo > 0 && tClock - tVideo < 0.4 ? tVideo : tClock;
          if (t < HAND_T_PULL) {
            setY(releasedY); // espera: bicho a chegar/apalpar/agarrar
          } else if (t < HAND_T_RELEASE) {
            // 1:1 com a mão: deslocamento medido escalado ao vídeo
            // exibido (HAND_Y em frames de 320px => x4 em 1280).
            const handDeltaPx =
              (133 - handYAt(t)) * 4 * ((video?.clientHeight || 388) / 1280);
            setY(Math.max(0, releasedY - handDeltaPx)); // 1:1 com a mão, clamp y>=0: nunca acima do topo
          } else {
            done = true;
            settle();
            return;
          }
          kickPhysics();
          requestAnimationFrame(loop);
        };
        const begin = () => {
          setHandVisible(true);
          requestAnimationFrame(loop);
        };
        void preloadPullHandVideo().then(async (src) => {
          if (refreshGen.current !== gen) return;
          if (!video || !src) { begin(); return; }
          if (video.dataset.handSrc !== src.slice(0, 64)) { video.src = src; video.dataset.handSrc = src.slice(0, 64); }
          video.playbackRate = HAND_RATE;
          try {
            video.pause();
            if (video.readyState >= 1) video.currentTime = 0;
            await Promise.race([
              new Promise<void>((r) => {
                if (video.readyState >= 1 && Math.abs(video.currentTime) < 0.01) r();
                else {
                  video.addEventListener("seeked", () => r(), { once: true });
                  window.setTimeout(r, 180);
                }
              }),
            ]);
            await video.play();
          } catch { /* relógio conduz a sequência */ }
          begin();
        });
        return;
      }
      // Release sem refresh: mola rígida criticamente amortecida +
      // clamp y>=0 no topo (fundo simétrico y<=0), sem mão (11f1396).
      if (g.dir > 0) { topClampRef.current = true; triggerJelly(11 + Math.abs(y.get()) * 0.16); }
      controls.current = animate(y, 0, {
        ...(g.dir > 0 ? TOP_SPRING : CLOTH_SPRING),
        onUpdate: (v) => setY(g.dir > 0 ? Math.max(v, 0) : Math.min(v, 0)),
        onComplete: () => {
          setY(0);
          topClampRef.current = false;
          hideHand();
        },
      });
      kickPhysics();
    };
    const onTouchEnd = () => endGesture(true);
    const onTouchCancel = () => endGesture(false);

    // Listeners na JANELA, não só no conteúdo: dedo sobre barra inferior,
    // padding do shell, modal em portal ou ferramenta fixa também engata
    // (antes esses toques nunca chegavam ao wrapper — scanner incluído).
    window.addEventListener("click", onClickCapture, true);
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchCancel, { passive: true });
    return () => {
      window.removeEventListener("click", onClickCapture, true);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchCancel);
      html.style.overscrollBehaviorY = prevHtml;
      body.style.overscrollBehaviorY = prevBody;
    };
  }, [disabled, y, queryClient, handEnabled, resetKey]);

  // Desligado explicitamente: conteúdo exatamente como estava, sem wrapper.
  if (disabled) return <>{children}</>;

  return (
    <>
      {/* Mão só nas páginas internas, invisível enquanto puxa/segura;
          aparece ao soltar além do limiar, fundida com o branco. */}
      <div ref={wrapRef} className={`relative z-0 ${className}`}>
        {/* Mão ANCORADA ao topo do conteúdo (absolute, não fixed): faz
            parte da parte de cima da página — se o utilizador fizer
            scroll para cima durante o refresh, a mão vai junto com a
            página, nunca flutua fixa no ecrã. */}
        {handEnabled && <PullHandVideo videoRef={videoRef} visible={handVisible} />}
        {children}
        {/* Skeleton da atualização: por cima do conteúdo (que continua
            montado e com o estado intacto por baixo), só até à altura do
            ecrã, sem bloquear toques/scroll nem criar overflow — a página
            nunca fica presa nem salta de layout. */}
        {skeletonVisible && (
          <motion.div data-elastic-skeleton="1"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.14, ease: "easeOut" }}
            className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[min(100%,100dvh)] overflow-hidden bg-white/[0.92]"
          >
            <RoutePageSkeleton pathname={resetKey} className="h-full" />
          </motion.div>
        )}
      </div>
    </>
  );
}
