'use client'

// GlassTabBar — a floating solid tab bar: a white capsule (dark grey on a
// dark page), an icon over a word per tab, and a selection lens/indicator
// that springs to the chosen tab, follows the finger while dragging (a
// little longer/thinner the faster it moves, lifting as it goes), and stays
// centred on its tab at rest. Plain DOM + a small spring: no WebGL, no
// backdrop blur, no page snapshot. `surface`/`lens`/`tint`/`blur`/`optics`/
// `live`/`solid` are accepted for compatibility; the bar is always solid.
// Colours: `--tab-bar-accent` is the chosen tab's.
//
// DOM contract kept for the app: each tab is `[role=tab]` whose first child
// is the icon box and second the label (the scroll scrub writes transform/
// opacity on exactly those), the bar is 56px tall, and tabs share the width
// evenly inside 5px side padding.

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'

import type { GlassOptics, GlassSurface } from './glass-popup'

export type GlassTabBarItem<T extends string> = {
  value: T
  label: string
  icon: ReactNode
  disabled?: boolean
}

export type GlassTabBarLens = 'frosted' | 'liquid'

export type GlassTabBarProps<T extends string> = {
  items: readonly GlassTabBarItem<T>[]
  value?: NoInfer<T>
  defaultValue?: NoInfer<T>
  onValueChange?: (value: NoInfer<T>) => void
  'aria-label': string
  surface?: GlassSurface
  lens?: GlassTabBarLens
  tint?: number
  blur?: number
  optics?: GlassOptics
  live?: boolean
  solid?: boolean
  className?: string
  style?: CSSProperties
  children?: ReactNode
}

const ROW_IN = 5
const PILL_OVER = 3

type LensState = { x: number; v: number; lift: number; target: number; raf: number; last: number }

export function GlassTabBar<T extends string>({
  items,
  value,
  defaultValue,
  onValueChange,
  'aria-label': label,
  surface: _surface,
  lens: _lens,
  tint: _tint,
  blur: _blur,
  optics: _optics,
  live: _live = false,
  solid: _solid = false,
  className = '',
  style,
  children,
}: GlassTabBarProps<T>) {
  const [own, setOwn] = useState<T | null>(defaultValue ?? items[0]?.value ?? null)
  const chosen = value ?? own
  const index = Math.max(0, items.findIndex((item) => item.value === chosen))

  const hostRef = useRef<HTMLDivElement>(null)
  const pillRef = useRef<HTMLSpanElement>(null)
  const hostWidthRef = useRef(0)
  const dragRectRef = useRef<{ left: number; width: number } | null>(null)
  const pointerHandledAtRef = useRef(0)
  const lens = useRef<LensState>({ x: index, v: 0, lift: 0, target: index, raf: 0, last: 0 })
  const drag = useRef<{ id: number; startX: number; moved: boolean } | null>(null)
  const indexRef = useRef(index)
  indexRef.current = index
  const countRef = useRef(items.length)
  countRef.current = items.length

  const resyncTimer = useRef(0)
  const springToRef = useRef<(target: number, liftTarget?: number) => void>(() => undefined)
  const choose = useCallback(
    (next: T) => {
      if (value === undefined) setOwn(next)
      if (next !== chosen) onValueChange?.(next)
      // Controlado: se o pai não aceitar a troca (ex.: toque suprimido
      // ao entrar na Comunidade — Busca tocada mas secção fica Mapa),
      // a lente volta sozinha à secção REAL em vez de ficar na tocada.
      window.clearTimeout(resyncTimer.current)
      resyncTimer.current = window.setTimeout(() => springToRef.current(indexRef.current), 450)
    },
    [value, chosen, onValueChange],
  )
  const chooseRef = useRef(choose)
  chooseRef.current = choose
  const itemsRef = useRef(items)
  itemsRef.current = items

  const syncPillWidth = useCallback(() => {
    const host = hostRef.current
    const pill = pillRef.current
    if (!host || !pill) return
    const hostWidth = host.offsetWidth
    if (hostWidth <= 0) return
    hostWidthRef.current = hostWidth
    const count = Math.max(1, countRef.current)
    const column = (hostWidth - 2 * ROW_IN) / count
    const width = column + 2 * PILL_OVER
    pill.style.width = `${width.toFixed(1)}px`
  }, [])

  /** Paint the lens at fractional tab position `x` (0 = first tab's centre). GPU-only: never reads offsetWidth or writes width. */
  const paint = useCallback((x: number, velocity: number, lift: number) => {
    const pill = pillRef.current
    if (!pill) return
    const hostWidth = hostWidthRef.current
    if (hostWidth <= 0) return
    const count = countRef.current
    const column = (hostWidth - 2 * ROW_IN) / Math.max(1, count)
    const width = column + 2 * PILL_OVER
    const centre = ROW_IN + column * (x + 0.5)
    const stretch = Math.min(0.22, Math.abs(velocity) * 0.05)
    const sx = 1 + stretch + lift * 0.04
    const sy = 1 - stretch * 0.45 + lift * 0.1
    pill.style.transform =
      `translate3d(${(centre - width / 2).toFixed(2)}px,0,0) scale(${sx.toFixed(3)},${sy.toFixed(3)})`
    pill.style.opacity = count ? '1' : '0'
  }, [])

  const stop = useCallback(() => {
    cancelAnimationFrame(lens.current.raf)
    lens.current.raf = 0
  }, [])

  /** Spring the lens to `target` (fractional while dragging, whole at rest). */
  const springTo = useCallback(
    (target: number, liftTarget = 0) => {
      const s = lens.current
      s.target = target
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        s.x = target
        s.v = 0
        s.lift = liftTarget
        paint(s.x, 0, s.lift)
        return
      }
      if (s.raf) return
      s.last = performance.now()
      const tick = (now: number) => {
        const dt = Math.min(0.032, Math.max(0.001, (now - s.last) / 1000))
        s.last = now
        // Critically-damped-ish spring (omega ~ 20, zeta ~ 0.85): a small
        // overshoot, then centred exactly on the tab.
        const omega = 20
        const zeta = 0.85
        const accel = omega * omega * (s.target - s.x) - 2 * zeta * omega * s.v
        s.v += accel * dt
        s.x += s.v * dt
        s.lift += (liftTarget - s.lift) * Math.min(1, dt * 18)
        const settled = Math.abs(s.target - s.x) < 0.001 && Math.abs(s.v) < 0.01
        if (settled) {
          s.x = s.target
          s.v = 0
          s.lift = liftTarget
        }
        paint(s.x, s.v, s.lift)
        s.raf = settled && liftTarget === s.lift ? 0 : requestAnimationFrame(tick)
        if (!s.raf) paint(s.x, 0, s.lift)
      }
      s.raf = requestAnimationFrame(tick)
    },
    [paint],
  )

  springToRef.current = springTo
  // Follow the chosen tab (click, keyboard, route change) and resizes.
  useEffect(() => {
    springTo(index)
  }, [index, springTo])
  useLayoutEffect(() => {
    const host = hostRef.current
    if (!host) return
    syncPillWidth()
    paint(lens.current.x, 0, lens.current.lift)
    const ro = new ResizeObserver(() => {
      syncPillWidth()
      paint(lens.current.x, 0, lens.current.lift)
    })
    ro.observe(host)
    return () => {
      ro.disconnect()
      stop()
    }
  }, [syncPillWidth, paint, stop, items.length])

  const tabAt = (clientX: number) => {
    const host = hostRef.current
    if (!host) return indexRef.current
    const hostWidth = hostWidthRef.current || host.offsetWidth
    const rect = dragRectRef.current ?? host.getBoundingClientRect()
    // Undo any wrapper scale (the app's scroll scrub) via the rect ratio.
    const scale = rect.width / Math.max(1, hostWidth)
    const x = (clientX - rect.left) / (scale || 1)
    const column = (hostWidth - 2 * ROW_IN) / Math.max(1, countRef.current)
    return Math.max(0, Math.min(countRef.current - 1, (x - ROW_IN) / column - 0.5))
  }

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType === 'mouse' && event.button !== 0) return
    const tabEl = (event.target as HTMLElement).closest<HTMLElement>("[role='tab']")
    if (!tabEl || tabEl.getAttribute('aria-disabled') === 'true') return
    const host = hostRef.current
    if (host) {
      const r = host.getBoundingClientRect()
      dragRectRef.current = { left: r.left, width: r.width }
      if (!hostWidthRef.current) syncPillWidth()
    }
    drag.current = { id: event.pointerId, startX: event.clientX, moved: false }
    host?.setPointerCapture?.(event.pointerId)
    // The lens comes to the pressed tab at once and lifts under the finger.
    springTo(tabAt(event.clientX), 1)
  }
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.id !== event.pointerId) return
    if (Math.abs(event.clientX - d.startX) > 6) d.moved = true
    if (d.moved) springTo(tabAt(event.clientX), 1)
  }
  const endDrag = (event: ReactPointerEvent<HTMLDivElement>, cancelled: boolean) => {
    const d = drag.current
    if (!d || d.id !== event.pointerId) return
    drag.current = null
    const at = Math.round(tabAt(event.clientX))
    dragRectRef.current = null
    if (cancelled) {
      springTo(indexRef.current)
      return
    }
    const item = itemsRef.current[at]
    if (item && !item.disabled) {
      pointerHandledAtRef.current = Date.now()
      springTo(at)
      chooseRef.current(item.value)
    } else {
      springTo(indexRef.current)
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const keys = ['ArrowRight', 'ArrowLeft', 'Home', 'End']
    if (!keys.includes(event.key)) return
    const enabled = items.map((item, i) => (item.disabled ? -1 : i)).filter((i) => i >= 0)
    if (!enabled.length) return
    const pos = enabled.indexOf(index)
    const next =
      event.key === 'Home'
        ? enabled[0]
        : event.key === 'End'
          ? enabled[enabled.length - 1]
          : enabled[(pos + (event.key === 'ArrowRight' ? 1 : -1) + enabled.length) % enabled.length]
    event.preventDefault()
    choose(items[next].value)
    hostRef.current?.querySelectorAll<HTMLElement>("[role='tab']")[next]?.focus()
  }

  return (
    <>
      {children}
      <div className={`max-w-full ${className}`} style={{ width: items.length * 78 + 2 * ROW_IN, ...style }}>
        <div
          ref={hostRef}
          role="tablist"
          aria-label={label}
          data-glass-host=""
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={(event) => endDrag(event, false)}
          onPointerCancel={(event) => endDrag(event, true)}
          onKeyDown={onKeyDown}
          className="relative isolate flex h-[56px] w-full touch-pan-y rounded-full bg-white text-neutral-900 shadow-[0_8px_28px_rgba(0,0,0,0.14)] ring-1 ring-inset ring-black/[0.06] select-none [-webkit-tap-highlight-color:transparent] dark:bg-neutral-900 dark:text-white dark:ring-white/10"
          style={{ padding: `3px ${ROW_IN}px` }}
        >
          <span
            ref={pillRef}
            aria-hidden
            data-glass-highlight=""
            className="pointer-events-none absolute inset-y-1 left-0 rounded-full bg-black/[0.075] shadow-[inset_0_1px_0_rgba(255,255,255,0.65),0_2px_10px_rgba(0,0,0,0.08)] dark:bg-white/[0.12] dark:shadow-[inset_0_1px_0_rgba(255,255,255,0.18)]"
            style={{ willChange: 'transform' }}
          />
          {items.map((item, i) => {
            const selected = item.value === chosen
            return (
              <button
                key={item.value}
                type="button"
                role="tab"
                aria-selected={selected}
                aria-disabled={item.disabled || undefined}
                disabled={item.disabled}
                tabIndex={selected ? 0 : -1}
                onClick={() => {
                  if (Date.now() - pointerHandledAtRef.current < 300) return
                  springTo(i)
                  choose(item.value)
                }}
                className={`relative z-10 flex min-w-0 flex-1 cursor-pointer flex-col items-center justify-center gap-px rounded-full px-0.5 pt-px text-[10px] leading-3 font-semibold tracking-[.01em] outline-none focus-visible:ring-2 focus-visible:ring-[#3291FF] focus-visible:ring-inset disabled:cursor-default disabled:opacity-40 ${
                  selected ? 'text-[color:var(--tab-bar-accent,#0055b3)] dark:text-[color:var(--tab-bar-accent,#7ac0ff)]' : ''
                }`}
              >
                <span aria-hidden className="grid size-[22px] shrink-0 place-items-center">
                  {item.icon}
                </span>
                <span className="max-w-full truncate">{item.label}</span>
              </button>
            )
          })}
        </div>
      </div>
    </>
  )
}

/** What a tab shows; stays mounted while another is chosen unless told not to. */
export function GlassTabBarPanel({
  keepMounted = true,
  value,
  hidden,
  ...rest
}: {
  keepMounted?: boolean
  value?: string
  hidden?: boolean
} & React.HTMLAttributes<HTMLDivElement>) {
  if (!keepMounted && hidden) return null
  return <div role="tabpanel" data-value={value} hidden={hidden} {...rest} />
}

export default GlassTabBar
