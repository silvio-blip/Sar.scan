'use client'

// Fachada leve do glass-sweep original da biblioteca Liquid Glass
// (glass-sweep-lib.ts, cópia verbatim de bilalgursen/liquid-glass).
// Zerox 2026-12-26: a biblioteca volta só para efeitos momentâneos
// (confirmação/sweep com a tela a vibrar/mexer, toast, mãozinha pull);
// vidro contínuo em cards/barra/modais continua fora. Para não pesar o
// arranque, a biblioteca (engine WebGL + wave) carrega em chunk separado,
// pré-carregado em idle quando esta fachada é importada; sweepPage é
// síncrono como antes — se a biblioteca ainda não chegou, devolve false
// e quem chama faz o caminho direto (scanner/action-button já tratam).

import type { SweepFrom, SweepLook, SweepOptions, SweepWave } from './glass-sweep-lib'

export type { SweepFrom, SweepLook, SweepOptions, SweepWave }

/** Cópia dos valores de SWEEP do original (a biblioteca usa os seus). */
export const SWEEP = {
  look: 'wave' as SweepLook,
  wave: {} as SweepWave,
  letGo: 240,
  from: 'top' as SweepFrom,
  colors: null as readonly string[] | null,
  edge: 0,
  tones: 1,
  soft: 0,
  dusk: 0,
  wake: 600,
  line: 30,
  dots: 0.5,
  linger: 0.5,
  drag: 0.2,
  dragCurve: 3,
  dragHaze: 1,
  warm: 3000,
  gather: 1500,
  hold: 1.35,
  strike: 1.8,
  sink: 0,
  beat: 0,
  snap: 700,
  ripple: 1,
  rippleRun: 900,
  release: 1200,
  run: 1700,
  ramp: 140,
  peek: 0.08,
  tight: 15,
  curve: 0.4,
  alpha: 1.1,
  brightness: 1.8,
  dim: 1.8,
  swell: 0.3,
  palette: {
    a: [0.3868, 0.4775, 0.9051],
    b: [0.3987, 0.2431, 0.0931],
    c: [0.5, 0.5, 0.5],
    d: [0.4333, 0.0268, 0.7671],
  },
}

/** O original injeta o seu CSS sozinho ao tocar; nada a colocar à mão. */
export const SWEEP_CSS = ''

type SweepLib = typeof import('./glass-sweep-lib')

let lib: SweepLib | null = null
let loading: Promise<SweepLib | null> | null = null

function load(): Promise<SweepLib | null> {
  if (lib) return Promise.resolve(lib)
  loading ??= import('./glass-sweep-lib')
    .then((m) => {
      lib = m
      return m
    })
    .catch(() => {
      loading = null
      return null
    })
  return loading
}

// Pré-carrega em idle: o primeiro sweep já encontra a biblioteca pronta,
// sem ela entrar no bundle/parse inicial.
if (typeof window !== 'undefined') {
  const idle = () => void load()
  if ('requestIdleCallback' in window) window.requestIdleCallback(idle, { timeout: 4000 })
  else globalThis.setTimeout(idle, 1500)
}

export function sweepPage(options: SweepOptions): boolean {
  if (lib) return lib.sweepPage(options)
  void load()
  return false
}

export function sweepFrom(
  pressed: Element,
  from: SweepFrom = SWEEP.from,
): Pick<SweepOptions, 'at' | 'keep' | 'under' | 'span' | 'above' | 'from'> {
  if (lib) return lib.sweepFrom(pressed, from)
  void load()
  // Mesma geometria do original (sem o slideOf, que só refina sliders):
  // usado apenas nos primeiros instantes, antes do chunk chegar — e aí
  // sweepPage devolve false de qualquer forma.
  const box = pressed.getBoundingClientRect()
  const ended = from === 'center' && pressed.matches('[data-glass-value], [role="slider"]')
  const middle = {
    x: ended ? box.right - box.height / 2 : box.left + box.width / 2,
    y: box.top + box.height / 2,
  }
  let above = 0
  for (const marked of document.querySelectorAll('[data-sweep-above]'))
    above = Math.max(above, marked.getBoundingClientRect().bottom)
  const over = above < middle.y ? above : 0
  const at =
    from === 'top'
      ? { x: middle.x, y: over }
      : from === 'bottom'
        ? { x: middle.x, y: innerHeight }
        : from === 'left'
          ? { x: 0, y: middle.y }
          : from === 'right'
            ? { x: innerWidth, y: middle.y }
            : middle
  const reach = from === 'center' && above < middle.y ? (middle.y - above) / 1.15 : Infinity
  const under = (ended && pressed.querySelector('[data-glass-slide="disc"]')) || pressed
  return {
    at,
    keep: pressed.closest('[data-sweep-keep]') ?? pressed,
    under,
    span: Math.min(innerWidth, innerHeight, reach),
    above: over,
    from,
  }
}

export function warmSweep(control?: Element, from: SweepFrom = SWEEP.from): () => void {
  if (lib) return lib.warmSweep(control, from)
  let stop: (() => void) | null = null
  let stopped = false
  void load().then((m) => {
    if (m && !stopped) stop = m.warmSweep(control, from)
  })
  return () => {
    stopped = true
    stop?.()
  }
}

export function pullPage(slide: Element, from: SweepFrom = SWEEP.from): () => void {
  if (lib) return lib.pullPage(slide, from)
  let release: (() => void) | null = null
  let released = false
  void load().then((m) => {
    if (!m) return
    const undo = m.pullPage(slide, from)
    if (released) undo()
    else release = undo
  })
  return () => {
    released = true
    release?.()
  }
}
