import React, { useEffect, useRef, useState, type ReactNode } from "react";
import { motion, useMotionValue, useTransform, useVelocity, animate, type MotionValue } from "motion/react";
import { useQueryClient } from "@tanstack/react-query";
import { RoutePageSkeleton } from "./page-skeleton";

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
export const ELASTIC_RELOAD_THRESHOLD = 42;
export const PULL_INTENT_MIN_RAW_PX = 96;
export const PULL_INTENT_FAST_RAW_PX = 140;
export const PULL_INTENT_MIN_MS = 110;
// Física calma e controlada: sem puxões exagerados nem saltos repetidos.
const MAX_STRETCH_TOP = 105;
const DAMPING_TOP = 0.52;
const MAX_STRETCH_BOTTOM = 48;
const DAMPING_BOTTOM = 0.34;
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
export const CLOTH_SPRING = { type: "spring", stiffness: 360, damping: 38, mass: 1.0 } as const; // criticamente amortecido: volta firme sem oscilar
export const TOP_SPRING = { type: "spring", stiffness: 420, damping: 40, mass: 0.9 } as const; // criticamente amortecido: assenta calmo sem piscar nem pular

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
  const [handMounted, setHandMounted] = useState(false);
  const [skeletonVisible, setSkeletonVisible] = useState(false);
  const videoRef = useRef<HTMLVideoElement>(null);
  // Clamp de topo: durante gesto/refresh de topo, y nunca fica negativo
  // (página nunca sobe acima do limite superior da tela).
  const topClampRef = useRef(false);
  const settlingRef = useRef(false);
  const scrollLockPrevRef = useRef<{ html: string; body: string } | null>(null);
  const setScrollLock = (lock: boolean) => {
    const html = document.documentElement;
    const body = document.body;
    if (lock) {
      if (!scrollLockPrevRef.current) {
        scrollLockPrevRef.current = { html: html.style.overflow, body: body.style.overflow };
      }
      html.style.overflow = "hidden";
      body.style.overflow = "hidden";
    } else if (scrollLockPrevRef.current) {
      html.style.overflow = scrollLockPrevRef.current.html;
      body.style.overflow = scrollLockPrevRef.current.body;
      scrollLockPrevRef.current = null;
    }
  };

  // Transform direto no DOM do wrapper (sem hooks useTransform não usados).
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

  // Movimento único e determinístico: só o contentor principal desliza;
  // todos os cards e textos mantêm-se 100% rígidos e estáveis entre si.
  void isInitialPage; void isChatPage;

  // Nova rota: nunca herdar esticão/gesto/loop da página anterior.
  useEffect(() => {
    gesture.current = null;
    controls.current?.stop();
    refreshGen.current++;
    setY(0);
    refreshingRef.current = false;
    settlingRef.current = false;
    setScrollLock(false);
    setRefreshing(false);
    topClampRef.current = false;
    hideHand();
    setSkeletonVisible(false);
  }, [resetKey, y]);

  useEffect(
    () => () => {
      refreshGen.current++;
      setScrollLock(false);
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
      // Bloqueia novo scroll/refresh enquanto a animação de refresh/assentamento decorre.
      if (refreshingRef.current || settlingRef.current) {
        gesture.current = null;
        return;
      }
      const scrollers =
        e.touches.length === 1
          ? collectGesture(e.target)
          : null;
      if (!scrollers) {
        gesture.current = null;
        return;
      }
      controls.current?.stop();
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
      if (refreshingRef.current || settlingRef.current) {
        e.preventDefault();
        return;
      }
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
          const target = e.target instanceof Element ? e.target : null;
          if (target?.closest("[data-category-bar]")) {
            g.cancelled = true;
            return;
          }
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
        if (pull > 0 && handEnabled) {
          setHandMounted(true);
          void preloadPullHandVideo();
        }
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
          topClampRef.current = false;
          hideHand();
          return;
        }
      }

      e.preventDefault(); // sem scroll/pull-refresh nativo enquanto estica
      g.moveCount++;
      if (g.dir > 0) g.maxRawPull = Math.max(g.maxRawPull, g.overscroll);
      setY(rubberBand(g.overscroll));
    };

    const endGesture = (allowRefresh: boolean) => {
      const g = gesture.current;
      gesture.current = null;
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
        settlingRef.current = true;
        setScrollLock(true);
        setRefreshing(true);
        const gen = ++refreshGen.current;
        const releasedY = y.get();
        window.dispatchEvent(new Event("auth:refresh"));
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
          setSkeletonVisible(false);
          window.dispatchEvent(new Event("sar:refresh-done"));
          setY(0);
          topClampRef.current = false;
          hideHand();
          requestAnimationFrame(() => {
            if (refreshGen.current !== gen) return;
            refreshingRef.current = false;
            settlingRef.current = false;
            setScrollLock(false);
            setRefreshing(false);
            if (handEnabled) {
              void sweepReady.then((m) => {
                if (refreshGen.current === gen) m?.sweepSuccess();
              });
            }
          });
        };
        const waitDataThenFinish = () => {
          if (dataReady) { finishRefresh(); return; }
          const showTimer = window.setTimeout(() => {
            if (refreshGen.current === gen && !dataReady) setSkeletonVisible(true);
          }, 180);
          void dataDone.then(() => {
            window.clearTimeout(showTimer);
            finishRefresh();
          });
        };

        if (!handEnabled) {
          controls.current = animate(y, 0, { ...TOP_SPRING, onUpdate: (v) => setY(v) });
          void dataDone.then(() => window.setTimeout(finishRefresh, 120));
          return;
        }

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
          const from = y.get();
          const t0 = performance.now();
          const stepSettle = (now: number) => {
            if (refreshGen.current !== gen) return;
            const u = Math.min((now - t0) / 320, 1);
            // Curva monotónica suave (ease-out cúbica): desce e encaixa sem pular.
            const e = 1 - Math.pow(1 - u, 3);
            setY(Math.max(0, from * (1 - e)));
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
      // Release sem refresh: mola única criticamente amortecida, zero tremor.
      if (g.dir > 0) { topClampRef.current = true; settlingRef.current = true; }
      controls.current = animate(y, 0, {
        ...(g.dir > 0 ? TOP_SPRING : CLOTH_SPRING),
        onUpdate: (v) => setY(g.dir > 0 ? Math.max(v, 0) : Math.min(v, 0)),
        onComplete: () => {
          setY(0);
          topClampRef.current = false;
          settlingRef.current = false;
          hideHand();
        },
      });
    };
    const onTouchEnd = () => endGesture(true);
    const onTouchCancel = () => endGesture(false);
    const onWheel = (e: WheelEvent) => {
      if (refreshingRef.current || settlingRef.current) e.preventDefault();
    };

    window.addEventListener("click", onClickCapture, true);
    window.addEventListener("touchstart", onTouchStart, { passive: true });
    window.addEventListener("touchmove", onTouchMove, { passive: false });
    window.addEventListener("touchend", onTouchEnd, { passive: true });
    window.addEventListener("touchcancel", onTouchCancel, { passive: true });
    window.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      window.removeEventListener("click", onClickCapture, true);
      window.removeEventListener("touchstart", onTouchStart);
      window.removeEventListener("touchmove", onTouchMove);
      window.removeEventListener("touchend", onTouchEnd);
      window.removeEventListener("touchcancel", onTouchCancel);
      window.removeEventListener("wheel", onWheel);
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
        {handEnabled && handMounted && <PullHandVideo videoRef={videoRef} visible={handVisible} />}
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
            className="pointer-events-none absolute inset-x-0 top-0 z-20 h-[min(100%,100dvh)] overflow-hidden bg-background/[0.96]"
          >
            <RoutePageSkeleton pathname={resetKey} className="h-full" />
          </motion.div>
        )}
      </div>
    </>
  );
}
