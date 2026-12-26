// Sweep — a light success animation: a soft ring (from `center`) or band
// (from a side) crosses the screen once while the page changes under it.
// Plain DOM + CSS transitions only: no WebGL, no backdrop blur, no page
// snapshot. Same contract as before: `false` means nothing played and
// `change` was NOT called (the caller runs its own fallback); `true` means
// the sweep owns the turn and calls `change` exactly once.

export type SweepFrom = 'top' | 'bottom' | 'left' | 'right' | 'center'
export type SweepLook = 'wave' | 'band'
/** Kept for API compatibility; the wave's numbers no longer tune anything. */
export type SweepWave = Record<string, unknown>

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

/** Kept for API compatibility; nothing needs view-transition rules any more. */
export const SWEEP_CSS = ''

export type SweepOptions = {
  /** Where the ring opens / the band is aimed: a point of the viewport, CSS px. */
  at: { x: number; y: number }
  /** The element that was pressed. Kept for compatibility; nothing is hidden. */
  keep?: Element
  /** Kept for compatibility; the ring crosses everything lightly. */
  under?: Element | null
  span?: number
  above?: number
  /** Where the band comes from: a side, or `center`, a ring opening from `at`. Default: `SWEEP.from`. */
  from?: SweepFrom
  /** Colours of your own (hex); the first paints the ring/band. `null` is the kit's green. */
  colors?: readonly string[] | null
  tune?: Partial<typeof SWEEP>
  /** What the page waits on: the animation's tail waits for it to settle. */
  work: Promise<unknown>
  /** Turns the page, under the sweep. Not called when `sweepPage` returns `false`. */
  change: () => unknown
}

const DURATION = 620
let playing = false

const reducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches

export function sweepPage({ at, from, colors, tune, work, change }: SweepOptions): boolean {
  let turned = false
  const turnOnce = () => {
    if (turned) return
    turned = true
    try {
      const out = change()
      if (out && typeof (out as Promise<unknown>).catch === 'function') {
        ;(out as Promise<unknown>).catch(() => {})
      }
    } catch {
      /* a failing change must not break the sweep */
    }
  }
  if (typeof document === 'undefined' || playing || reducedMotion() || document.hidden) {
    return false
  }
  const side = from ?? tune?.from ?? SWEEP.from
  const color = colors?.[0] ?? tune?.colors?.[0] ?? SWEEP.colors?.[0] ?? '#2e7d4f'
  playing = true

  const layer = document.createElement('div')
  layer.setAttribute('aria-hidden', 'true')
  layer.dataset.sweepBand = ''
  const base = 'position:fixed;pointer-events:none;z-index:2147483000;will-change:transform,opacity;'
  if (side === 'center') {
    const size = Math.hypot(window.innerWidth, window.innerHeight) * 2
    layer.style.cssText =
      base +
      `left:${at.x}px;top:${at.y}px;width:${size}px;height:${size}px;border-radius:50%;` +
      `transform:translate(-50%,-50%) scale(0.02);opacity:0.55;` +
      `background:radial-gradient(circle, transparent 58%, ${color}33 72%, ${color}66 82%, transparent 92%);`
  } else {
    const horizontal = side === 'left' || side === 'right'
    const start =
      side === 'top' ? 'translateY(-100%)' : side === 'bottom' ? 'translateY(100%)' : side === 'left' ? 'translateX(-100%)' : 'translateX(100%)'
    const gradient = horizontal
      ? `linear-gradient(to ${side === 'left' ? 'right' : 'left'}, transparent, ${color}55 55%, transparent)`
      : `linear-gradient(to ${side === 'top' ? 'bottom' : 'top'}, transparent, ${color}55 55%, transparent)`
    layer.style.cssText =
      base +
      (horizontal ? 'top:0;bottom:0;width:45vw;left:0;' : 'left:0;right:0;height:45vh;top:0;') +
      `transform:${start};opacity:0.9;background:${gradient};`
  }
  document.body.appendChild(layer)

  const started = performance.now()
  requestAnimationFrame(() => {
    layer.style.transition = `transform ${DURATION}ms cubic-bezier(.22,1,.36,1), opacity ${DURATION}ms ease-out`
    if (side === 'center') {
      layer.style.transform = 'translate(-50%,-50%) scale(1)'
    } else {
      layer.style.transform =
        side === 'top' ? 'translateY(240%)' : side === 'bottom' ? 'translateY(-240%)' : side === 'left' ? 'translateX(240%)' : 'translateX(-240%)'
    }
    layer.style.opacity = '0'
    // The page turns as the sweep gets going: the new page is what it reveals.
    window.setTimeout(turnOnce, 90)
  })
  let done = false
  const finish = () => {
    if (done) return
    done = true
    const wait = Math.max(0, DURATION - (performance.now() - started))
    window.setTimeout(() => {
      turnOnce()
      layer.remove()
      playing = false
    }, wait)
  }
  Promise.resolve(work).then(finish, finish)
  window.setTimeout(finish, DURATION + 4000)
  return true
}

/** Where a sweep from `pressed` starts, as `sweepPage` takes it. */
export function sweepFrom(
  pressed: Element,
  from: SweepFrom = SWEEP.from,
): Pick<SweepOptions, 'at' | 'keep' | 'under' | 'span' | 'above' | 'from'> {
  const box = pressed.getBoundingClientRect()
  const middle = { x: box.left + box.width / 2, y: box.top + box.height / 2 }
  let above = 0
  for (const marked of document.querySelectorAll('[data-sweep-above]')) {
    above = Math.max(above, marked.getBoundingClientRect().bottom)
  }
  const over = above < middle.y ? above : 0
  const at =
    from === 'top'
      ? { x: middle.x, y: over }
      : from === 'bottom'
        ? { x: middle.x, y: window.innerHeight }
        : from === 'left'
          ? { x: 0, y: middle.y }
          : from === 'right'
            ? { x: window.innerWidth, y: middle.y }
            : middle
  return {
    at,
    keep: pressed.closest('[data-sweep-keep]') ?? pressed,
    under: pressed,
    span: Math.min(window.innerWidth, window.innerHeight),
    above: over,
    from,
  }
}

/** Nothing to warm up any more; kept so callers don't change. */
export function warmSweep(_control?: Element, _from: SweepFrom = SWEEP.from): () => void {
  return () => {}
}

/** The page no longer leans while a slide is pulled; kept so callers don't change. */
export function pullPage(_slide: Element, _from: SweepFrom = SWEEP.from): () => void {
  return () => {}
}
