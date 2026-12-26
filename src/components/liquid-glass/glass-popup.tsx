'use client'

// GlassPopup — a popup that grows out of the element that opened it and
// shrinks back into it, with plain CSS transforms (FLIP): the panel is
// measured where it will rest, then animated from the anchor's rectangle
// (translate + scale, transform-origin at the anchor's centre) to rest, and
// back on close. No WebGL, no backdrop blur, no page snapshot; the panel is
// a light solid surface.
//
// Contract (unchanged): the anchor is the first child of the control that
// opens the popup; the surface is the first child of the popup's content,
// which carries `data-glass-popup` and `data-open` while open /
// `data-ending-style` while closing and stays mounted until the close
// animation ends (the `[data-glass-hold]` span's animation is that clock).
// The list inside is `[data-glass-list]` (or role listbox/menu); its items
// fade/slide in one after another (`--glass-i` sets each one's place).

import { Children, createContext, useEffect, useMemo, useRef, type CSSProperties, type ReactNode } from 'react'

/** Which look a component was asked for. Kept as a type; surfaces are solid now. */
export type GlassSurface = 'liquid' | 'frosted' | 'hybrid'
export type GlassMaterial = 'clear' | 'tinted'
export type GlassTempo = 'default' | 'quick'
/** Fine-tuning of the old glass. Accepted and ignored, so callers don't change. */
export type GlassOptics = {
  tintColor?: string
  borderColor?: string
  borderAlpha?: number
  borderWidth?: number
  outlineColor?: string
  outlineAlpha?: number
  outlineWidth?: number
  frostMix?: number
  frostEdge?: number
  saturation?: number
  clearBlur?: number
  clearBlurEdge?: number
  refraction?: number
  bendMode?: 'edge' | 'radial' | 'bezel'
  bendDepth?: number
  bendCurve?: number
  dispersion?: number
  magnify?: number
  zoom?: number
  frame?: boolean
  rimShine?: number
  light?: number
  rim?: number
  rimWidth?: number
  bevel?: number
  fresnel?: number
  inner?: number
  reflection?: number
  caustic?: number
  pointerLight?: boolean
  cursorLight?: boolean
  shadow?: number
  shadowSoftness?: number
  shadowOffset?: number
  shadowFlush?: boolean
  dark?: { tint?: number; tintColor?: string; borderColor?: string; borderAlpha?: number; outlineColor?: string; outlineAlpha?: number }
}

/**
 * The same surface as a GlassCard's props, for a card that belongs to a
 * surface and lies beside it (a menu's submenu): `<GlassCard {...SURFACE_CARD} />`.
 */
export const SURFACE_CARD: { surface: GlassSurface; tint: number; blur: number; optics: GlassOptics } = {
  surface: 'liquid',
  tint: 0.85,
  blur: 3,
  optics: { frame: true, borderAlpha: 0 },
}

export type GlassPopupOpening = 'stretch' | 'morph' | 'grow'
export type GlassPopupFrom = 'top' | 'bottom'

/** Classes that centre a popup over its control (see the original kit). */
export const OVER_CENTER =
  '[position-try-fallbacks:none]! data-[side=bottom]:-translate-y-1/2 data-[side=top]:translate-y-1/2 data-[side=bottom]:[transform:translateY(calc(var(--anchor-height)*-0.5))] data-[side=top]:[transform:translateY(calc(var(--anchor-height)*0.5))]'

/** Classes that lay a popup edge on edge with its control, growing away from it. */
export const OVER_EDGE = 'data-[side=bottom]:[transform:translateY(calc(var(--anchor-height)*-1))] data-[side=top]:[transform:translateY(var(--anchor-height))]'

const OPEN_MS = 270
const CLOSE_MS = 210
const EASE = 'cubic-bezier(.22,1,.36,1)'
const EASE_IN = 'cubic-bezier(.32,.72,0,1)'

const CSS = `
[data-glass-popup]{isolation:isolate}
[data-glass-popup]>[data-glass-card-shadow]{position:absolute;inset:0;z-index:-1;border-radius:inherit;pointer-events:none;box-shadow:0 22px 55px rgb(0 0 0/.16),0 4px 16px rgb(0 0 0/.08)}
[data-glass-popup] :is([role=option],[role=menuitem],[data-glass-item]){animation:glass-popup-item .22s ${EASE} both;animation-delay:calc(min(var(--glass-i,0),8)*18ms)}
[data-glass-popup][data-ending-style] :is([role=option],[role=menuitem],[data-glass-item]){animation:none}
@keyframes glass-popup-item{from{opacity:0;translate:0 6px;scale:.96 1.05}}
[data-glass-char]{display:inline-block;animation:glass-popup-char .3s ${EASE} both;animation-delay:calc(var(--glass-at,0s) + var(--glass-c,0)*.012s)}
@keyframes glass-popup-char{from{opacity:0;translate:0 4px}}
@media (prefers-reduced-motion:reduce){[data-glass-popup] :is([role=option],[role=menuitem],[data-glass-item]),[data-glass-char]{animation:none}}
`

type Rect = { left: number; top: number; width: number; height: number }

function createPopup(opening: GlassPopupOpening, from: GlassPopupFrom) {
  let anchorEl: HTMLElement | null = null
  let panelEl: HTMLElement | null = null
  let holdEl: HTMLElement | null = null
  let observer: MutationObserver | null = null
  let animation: Animation | null = null
  let state: 'closed' | 'open' | 'closing' = 'closed'
  let tempo: GlassTempo | undefined
  let surface: GlassSurface | undefined

  const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches
  const pace = () => (tempo === 'quick' ? 0.72 : 1)

  /** The anchor's rectangle: its parent (the control / seed box), if it has size. */
  const anchorRect = (): Rect | null => {
    const host = anchorEl?.parentElement
    if (!host) return null
    const r = host.getBoundingClientRect()
    return r.width > 0 && r.height > 0 ? { left: r.left, top: r.top, width: r.width, height: r.height } : null
  }

  const flip = (panel: HTMLElement, fromRect: Rect | null, closing: boolean) => {
    animation?.cancel()
    animation = null
    if (reduced()) return
    // Measure the panel at rest: clear any transform of ours first, but keep
    // the caller's own (e.g. a centring translate) out of the measurement by
    // reading the layout box through offset sizes + the current rect ratio.
    const rest = panel.getBoundingClientRect()
    if (rest.width === 0 || rest.height === 0) return
    const own = panel.style.transform
    // The caller's own transform (e.g. OVER_CENTER's centring translate)
    // stays under ours, so the panel never jumps out of place mid-flight.
    const computed = getComputedStyle(panel).transform
    const base = computed && computed !== 'none' ? `${computed} ` : ''
    const list = panel.querySelector<HTMLElement>(':is([role=listbox],[role=menu],[data-glass-list])')

    let start: Keyframe
    let end: Keyframe
    let frames: Keyframe[] | null = null
    if (fromRect) {
      // FLIP: place the panel's centre on the anchor's centre, scaled to the
      // anchor's size (never below a readable floor), then let it grow home.
      const dx = fromRect.left + fromRect.width / 2 - (rest.left + rest.width / 2)
      const dy = fromRect.top + fromRect.height / 2 - (rest.top + rest.height / 2)
      const sx = Math.max(0.12, Math.min(1, fromRect.width / rest.width))
      const sy = Math.max(0.12, Math.min(1, fromRect.height / rest.height))
      // Gota molinha: no card vem estreita/esticada com raio de gota,
      // passa um toque achatada e assenta firme (só transform/raio).
      const atAnchor = `${base}translate3d(${dx.toFixed(1)}px,${dy.toFixed(1)}px,0) scale(${(sx * 0.86).toFixed(3)},${(sy * 1.14).toFixed(3)}) skewX(-1.2deg)`
      const atRest = `${base}translate3d(0,0,0) scale(1,1) skewX(0deg)`
      const blob = '48% 48% 52% 52% / 62% 62% 38% 38%'
      const restRadius = getComputedStyle(panel).borderRadius || '24px'
      const mid = {
        transform: `${base}translate3d(0,0,0) scale(1.014,.99) skewX(.3deg)`,
        opacity: 1,
        borderRadius: restRadius,
        offset: 0.62,
      }
      start = closing
        ? { transform: atRest, opacity: 1, borderRadius: restRadius }
        : { transform: atAnchor, opacity: 0.35, borderRadius: blob }
      end = closing
        ? { transform: atAnchor, opacity: 0, borderRadius: blob }
        : { transform: atRest, opacity: 1, borderRadius: restRadius }
      frames = closing ? [start, end] : [start, mid, end]
    } else {
      const lift = opening === 'morph' ? (from === 'bottom' ? -14 : 14) : 10
      start = closing
        ? { transform: `${base}translate3d(0,0,0) scale(1)`, opacity: 1 }
        : { transform: `${base}translate3d(0,${lift}px,0) scale(.94,1.05)`, opacity: 0 }
      end = closing
        ? { transform: `${base}translate3d(0,${lift}px,0) scale(.94,1.05)`, opacity: 0 }
        : { transform: `${base}translate3d(0,0,0) scale(1)`, opacity: 1 }
    }
    const duration = Math.round((closing ? CLOSE_MS : OPEN_MS) * pace())
    panel.style.willChange = 'transform, opacity'
    const anim = panel.animate(frames ?? [start, end], {
      duration,
      easing: closing ? EASE_IN : EASE,
      fill: closing ? 'forwards' : 'none',
    })
    animation = anim
    // The hold span is the close clock callers wait on.
    if (closing && holdEl) {
      holdEl.getAnimations().forEach((a) => a.cancel())
      holdEl.animate([{ opacity: 1 }, { opacity: 1 }], { duration, easing: 'linear', fill: 'forwards' })
    }
    if (list && !closing) {
      list.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: Math.round(duration * 0.8), easing: EASE })
    }
    anim.finished
      .catch(() => undefined)
      .then(() => {
        if (animation !== anim) return
        animation = null
        panel.style.willChange = ''
        if (own) panel.style.transform = own
      })
  }

  const sync = () => {
    const panel = panelEl
    if (!panel) return
    const ending = panel.hasAttribute('data-ending-style')
    const open = panel.hasAttribute('data-open') && !ending
    if (open && state !== 'open') {
      state = 'open'
      flip(panel, anchorRect(), false)
    } else if (ending && state !== 'closing') {
      state = 'closing'
      flip(panel, anchorRect(), true)
    } else if (!open && !ending) {
      state = 'closed'
    }
  }

  return {
    /** The anchor's share: called with the anchor span (its parent is the control). */
    setTrigger(el: HTMLElement | null) {
      anchorEl = el
      return () => {
        if (anchorEl === el) anchorEl = null
      }
    },
    /** The surface's share: the hold span; its parent is the panel. */
    setPanel(hold: HTMLElement | null) {
      holdEl = hold
      panelEl = hold?.parentElement ?? null
      observer?.disconnect()
      observer = null
      if (panelEl) {
        // Solid light surface, unless the caller paints its own background
        // (the grow modal's content does, through its own classes).
        if (!panelEl.style.background && !panelEl.className.includes('bg-')) {
          const dark = document.documentElement.classList.contains('dark')
          panelEl.style.background = dark ? 'rgb(23 23 23 / .97)' : 'rgb(255 255 255 / .97)'
        }
        observer = new MutationObserver(sync)
        observer.observe(panelEl, { attributes: true, attributeFilter: ['data-open', 'data-ending-style'] })
        sync()
      }
      return () => {
        observer?.disconnect()
        observer = null
        animation?.cancel()
        animation = null
        if (panelEl) panelEl.style.willChange = ''
        panelEl = null
        holdEl = null
        state = 'closed'
      }
    },
    setTempo(next: GlassTempo | undefined) {
      tempo = next
    },
    setSurface(next: GlassSurface | undefined) {
      surface = next
      void surface
    },
  }
}

export type GlassPopup = ReturnType<typeof createPopup>

export const GlassPopupContext = createContext<GlassPopup | null>(null)

const hiddenStyle = { position: 'absolute', width: 0, height: 0, pointerEvents: 'none' } as const

/** The surface's share: the first child of the popup's content. */
export function GlassPopupSurface({ popup }: { popup: GlassPopup }) {
  const holdRef = useRef<HTMLSpanElement>(null)
  useEffect(() => popup.setPanel(holdRef.current), [popup])
  return (
    <>
      <span ref={holdRef} aria-hidden data-glass-hold="" style={hiddenStyle} />
      <span aria-hidden data-glass-card-shadow="" />
    </>
  )
}

/** The anchor's share: the first child of the control that opens the popup. */
export function GlassPopupAnchor({ popup }: { popup: GlassPopup }) {
  const anchorRef = useRef<HTMLSpanElement>(null)
  useEffect(() => popup.setTrigger(anchorRef.current), [popup])
  return (
    <>
      <style href="glass-popup" precedence="default">
        {CSS}
      </style>
      <span ref={anchorRef} aria-hidden data-glass-anchor="" style={hiddenStyle} />
    </>
  )
}

/** A label coming back letter by letter. `delay` (seconds) starts it later. */
export function GlassPopupText({ children, delay = 0, className }: { children: string; delay?: number; className?: string }) {
  return (
    <span className={className}>
      <span className="sr-only">{children}</span>
      <span aria-hidden style={{ '--glass-at': `${delay}s` } as CSSProperties}>
        {Array.from(children, (char, i) => (
          <span key={i} data-glass-char="" style={{ '--glass-c': i } as CSSProperties}>
            {char === ' ' ? ' ' : char}
          </span>
        ))}
      </span>
    </span>
  )
}

/** A control's children, each plain text among them in GlassPopupText. */
export const spellLabel = (children: ReactNode) =>
  Children.map(children, (child) => (typeof child === 'string' && child.trim() ? <GlassPopupText>{child}</GlassPopupText> : child))

/**
 * One popup: hand the result to its GlassPopupAnchor and GlassPopupSurface.
 * `matchWidth` is accepted for compatibility (the caller's layout already
 * sizes the panel); `opening`/`from` pick the motion's flavour.
 */
export function useGlassPopup({
  matchWidth: _matchWidth = false,
  opening = 'stretch',
  from = 'top',
  tempo,
  surface,
}: {
  matchWidth?: boolean
  opening?: GlassPopupOpening
  from?: GlassPopupFrom
  tempo?: GlassTempo
  surface?: GlassSurface
} = {}): GlassPopup {
  const popup = useMemo(() => createPopup(opening, from), [opening, from])
  popup.setTempo(tempo)
  popup.setSurface(surface)
  return popup
}
