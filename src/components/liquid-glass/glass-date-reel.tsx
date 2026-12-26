'use client'

// GlassDateReel — a date/time picker of wheels turning through one band
// across them. Own reels + a small spring: no WebGL, no backdrop blur, no
// UI SDK. Flick a reel and it glides and lands on an entry; drag past the
// first/last entry and it stretches and comes back; tap above/below the
// band to turn that entry in; the wheel and the keyboard (arrows, typing,
// Home/End) work too. Month/day/hour/minute go round; year and AM/PM end.
//
// The value is an ISO string ("2026-12-10T09:00", "2026-12-10" or "09:00");
// `onValueChange` runs once a reel has come to rest, and on keyboard changes.

import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'

export type GlassDateReelMode = 'datetime' | 'date' | 'time'

export type GlassDateReelProps = {
  mode?: GlassDateReelMode
  value?: string | null
  defaultValue?: string | null
  onValueChange?: (value: string | null) => void
  min?: string
  max?: string
  hourCycle?: 12 | 24
  locale?: string
  /** Dates that can't be chosen: ISO dates, or a predicate. Date modes only. */
  unavailable?: readonly string[] | ((date: string) => boolean)
  minuteStep?: 1 | 5 | 10 | 15 | 30
  intro?: boolean
  disabled?: boolean
  readOnly?: boolean
  required?: boolean
  name?: string
  form?: string
  controller?: { setValue: (value: string | null) => boolean; getValue: () => string | null }
  'aria-label'?: string
  'aria-labelledby'?: string
  className?: string
}

export const DATE_REEL = {
  row: 36,
  angle: (20 * Math.PI) / 180,
  radius: 3.36,
  depth: 4,
  fade: 1.5,
  drag: 42,
  friction: 3,
  spring: { omega: 17.5, zeta: 1.04 },
  set: { omega: 12.75, zeta: 1.04 },
  stretch: { limit: 3, resistance: 0.5 },
  wheel: 60,
  wheelSpring: { omega: 52.5, zeta: 1.18 },
  stagger: 0.07,
  intro: 6,
  reveal: { duration: 0.36, ease: 'cubic-bezier(.22,1,.36,1)', turn: 0.12 },
}

const SIDE = 5
const pad2 = (v: number) => String(v).padStart(2, '0')
const mod = (a: number, n: number) => ((a % n) + n) % n
const daysIn = (year: number, month: number) => new Date(Date.UTC(year, month, 0)).getUTCDate()
const rubberBand = (offset: number, limit: number, resistance: number) =>
  (offset * limit * resistance) / (limit + resistance * Math.abs(offset))

type Parts = { year: number; month: number; day: number; hour: number; minute: number }
type SegmentType = 'day' | 'month' | 'year' | 'hour' | 'minute' | 'dayPeriod'

function parseValue(value: string | null | undefined, mode: GlassDateReelMode): Parts | null {
  if (!value) return null
  const date = /^(\d{4})-(\d{2})-(\d{2})/.exec(value)
  const time = /(\d{1,2}):(\d{2})/.exec(value)
  const now = new Date()
  const parts: Parts = {
    year: date ? Number(date[1]) : now.getFullYear(),
    month: date ? Number(date[2]) : now.getMonth() + 1,
    day: date ? Number(date[3]) : now.getDate(),
    hour: time ? Number(time[1]) : 0,
    minute: time ? Number(time[2]) : 0,
  }
  if (mode !== 'time' && !date) return null
  if (mode !== 'date' && !time) return null
  return clampParts(parts)
}
function clampParts(parts: Parts): Parts {
  const month = Math.max(1, Math.min(12, parts.month))
  return {
    year: parts.year,
    month,
    day: Math.max(1, Math.min(daysIn(parts.year, month), parts.day)),
    hour: mod(parts.hour, 24),
    minute: Math.max(0, Math.min(59, parts.minute)),
  }
}
function formatValue(parts: Parts, mode: GlassDateReelMode): string {
  const date = `${parts.year}-${pad2(parts.month)}-${pad2(parts.day)}`
  const time = `${pad2(parts.hour)}:${pad2(parts.minute)}`
  return mode === 'date' ? date : mode === 'time' ? time : `${date}T${time}`
}
function nowParts(): Parts {
  const now = new Date()
  return {
    year: now.getFullYear(),
    month: now.getMonth() + 1,
    day: now.getDate(),
    hour: now.getHours(),
    minute: now.getMinutes(),
  }
}

type Spec = {
  type: SegmentType
  min: number
  count: number
  step: number
  cyclic: boolean
  width: number
  label: (value: number) => string
  ariaLabel: string
}

export function GlassDateReel({
  mode = 'datetime',
  value,
  defaultValue,
  onValueChange,
  min,
  max,
  hourCycle,
  locale,
  unavailable,
  minuteStep = 1,
  intro = true,
  disabled,
  readOnly,
  required,
  name,
  form,
  controller,
  'aria-label': ariaLabel,
  'aria-labelledby': ariaLabelledBy,
  className = '',
}: GlassDateReelProps) {
  const controlled = value !== undefined
  const [own, setOwn] = useState<Parts>(() => parseValue(defaultValue, mode) ?? nowParts())
  const parts = (controlled ? parseValue(value, mode) : null) ?? own
  const partsRef = useRef(parts)
  partsRef.current = parts
  const emitRef = useRef(onValueChange)
  emitRef.current = onValueChange

  const lang = locale ?? (typeof document !== 'undefined' ? document.documentElement.lang || undefined : undefined)
  const cycle12 = hourCycle ? hourCycle === 12 : (() => {
    try {
      return new Intl.DateTimeFormat(lang, { hour: 'numeric' }).resolvedOptions().hourCycle?.startsWith('h1') ?? false
    } catch {
      return false
    }
  })()

  const minParts = parseValue(min, mode === 'time' ? 'time' : 'date')
  const maxParts = parseValue(max, mode === 'time' ? 'time' : 'date')
  const minYear = minParts?.year ?? parts.year - 100
  const maxYear = maxParts?.year ?? parts.year + 20

  const specs = useMemo<Spec[]>(() => {
    const monthName = (month: number) => {
      try {
        return new Intl.DateTimeFormat(lang, { month: 'short', timeZone: 'UTC' }).format(Date.UTC(2024, month - 1, 1))
      } catch {
        return pad2(month)
      }
    }
    const periodName = (pm: number) => {
      try {
        const parts = new Intl.DateTimeFormat(lang, { hour: 'numeric', hour12: true, timeZone: 'UTC' }).formatToParts(
          new Date(Date.UTC(2024, 0, 1, pm ? 13 : 1)),
        )
        return parts.find((part) => part.type === 'dayPeriod')?.value ?? (pm ? 'PM' : 'AM')
      } catch {
        return pm ? 'PM' : 'AM'
      }
    }
    const all: Record<SegmentType, Spec> = {
      day: { type: 'day', min: 1, count: 31, step: 1, cyclic: true, width: 52, label: (v) => String(v), ariaLabel: 'Day' },
      month: { type: 'month', min: 1, count: 12, step: 1, cyclic: true, width: 76, label: monthName, ariaLabel: 'Month' },
      year: {
        type: 'year',
        min: minYear,
        count: Math.max(1, maxYear - minYear + 1),
        step: 1,
        cyclic: false,
        width: 68,
        label: (v) => String(v),
        ariaLabel: 'Year',
      },
      hour: cycle12
        ? { type: 'hour', min: 1, count: 12, step: 1, cyclic: true, width: 52, label: (v) => String(v), ariaLabel: 'Hour' }
        : { type: 'hour', min: 0, count: 24, step: 1, cyclic: true, width: 52, label: pad2, ariaLabel: 'Hour' },
      minute: {
        type: 'minute',
        min: 0,
        count: Math.floor(60 / minuteStep),
        step: minuteStep,
        cyclic: true,
        width: 52,
        label: pad2,
        ariaLabel: 'Minute',
      },
      dayPeriod: { type: 'dayPeriod', min: 0, count: 2, step: 1, cyclic: false, width: 56, label: periodName, ariaLabel: 'AM/PM' },
    }
    // Segment order follows the locale's date/time order.
    let order: SegmentType[] = ['day', 'month', 'year', 'hour', 'minute']
    try {
      const dateOrder = new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric' })
        .formatToParts(new Date(Date.UTC(2024, 0, 2)))
        .map((part) => part.type)
        .filter((type): type is 'day' | 'month' | 'year' => type === 'day' || type === 'month' || type === 'year')
      if (dateOrder.length === 3) order = [...dateOrder, 'hour', 'minute']
    } catch {
      /* keep the default order */
    }
    if (cycle12) order = [...order, 'dayPeriod']
    return order.filter((type) => {
      if (mode === 'date') return type === 'day' || type === 'month' || type === 'year'
      if (mode === 'time') return type === 'hour' || type === 'minute' || type === 'dayPeriod'
      return true
    }).map((type) => all[type])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, lang, cycle12, minuteStep, minYear, maxYear])

  const indexOf = useCallback(
    (spec: Spec, from: Parts): number => {
      switch (spec.type) {
        case 'day':
          return from.day - 1
        case 'month':
          return from.month - 1
        case 'year':
          return Math.max(0, Math.min(spec.count - 1, from.year - spec.min))
        case 'hour':
          return cycle12 ? mod(from.hour + 11, 12) : from.hour
        case 'minute':
          return Math.round(from.minute / minuteStep) % spec.count
        case 'dayPeriod':
          return from.hour >= 12 ? 1 : 0
      }
    },
    [cycle12, minuteStep],
  )

  const applyIndex = useCallback(
    (spec: Spec, index: number, from: Parts): Parts => {
      const wrapped = spec.cyclic ? mod(Math.round(index), spec.count) : Math.max(0, Math.min(spec.count - 1, Math.round(index)))
      const next = { ...from }
      switch (spec.type) {
        case 'day':
          next.day = wrapped + 1
          break
        case 'month':
          next.month = wrapped + 1
          break
        case 'year':
          next.year = spec.min + wrapped
          break
        case 'hour':
          next.hour = cycle12 ? (wrapped % 12) + (from.hour >= 12 ? 12 : 0) : wrapped
          break
        case 'minute':
          next.minute = wrapped * minuteStep
          break
        case 'dayPeriod':
          next.hour = (from.hour % 12) + wrapped * 12
          break
      }
      let clamped = clampParts(next)
      // Respect min/max and unavailable dates by stepping to the nearest allowed day.
      const iso = formatValue(clamped, mode)
      if (min && iso < min) clamped = parseValue(min, mode) ?? clamped
      if (max && iso > max) clamped = parseValue(max, mode) ?? clamped
      if (unavailable && mode !== 'time') {
        const isOff = (date: string) =>
          typeof unavailable === 'function' ? unavailable(date) : unavailable.includes(date)
        let guard = 0
        while (isOff(formatValue(clamped, 'date')) && guard++ < 366) {
          const date = new Date(Date.UTC(clamped.year, clamped.month - 1, clamped.day + 1))
          clamped = { ...clamped, year: date.getUTCFullYear(), month: date.getUTCMonth() + 1, day: date.getUTCDate() }
        }
      }
      return clamped
    },
    [cycle12, minuteStep, mode, min, max, unavailable],
  )

  const commit = useCallback(
    (next: Parts) => {
      if (!controlled) setOwn(next)
      emitRef.current?.(formatValue(next, mode))
    },
    [controlled, mode],
  )

  // The controller sets the value from elsewhere; the reels turn to it.
  useEffect(() => {
    if (!controller) return
    const original = controller.setValue
    controller.setValue = (next: string | null) => {
      const parsed = parseValue(next, mode)
      if (!parsed) return false
      commit(parsed)
      return true
    }
    const get = controller.getValue
    controller.getValue = () => formatValue(partsRef.current, mode)
    return () => {
      controller.setValue = original
      controller.getValue = get
    }
  }, [controller, mode, commit])

  return (
    <div
      role="group"
      aria-label={ariaLabel}
      aria-labelledby={ariaLabelledBy}
      aria-disabled={disabled || undefined}
      className={`relative inline-flex items-stretch select-none ${disabled ? 'opacity-40' : ''} ${className}`}
      style={{ height: DATE_REEL.row * 5 }}
    >
      {/* The band: one quiet solid fill across every reel. */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 rounded-2xl bg-black/[0.06] dark:bg-white/[0.1]"
        style={{ height: DATE_REEL.row }}
      />
      {specs.map((spec, order) => (
        <Reel
          key={spec.type}
          spec={spec}
          order={order}
          index={indexOf(spec, parts)}
          intro={intro}
          disabled={disabled}
          readOnly={readOnly}
          onCommit={(index) => commit(applyIndex(spec, index, partsRef.current))}
        />
      ))}
      {name ? <input type="hidden" name={name} form={form} value={formatValue(parts, mode)} required={required} /> : null}
    </div>
  )
}

function Reel({
  spec,
  order,
  index,
  intro,
  disabled,
  readOnly,
  onCommit,
}: {
  spec: Spec
  order: number
  index: number
  intro: boolean
  disabled?: boolean
  readOnly?: boolean
  onCommit: (index: number) => void
}) {
  const rowRef = useRef<HTMLDivElement>(null)
  const state = useRef({
    pos: index,
    target: index,
    velocity: 0,
    raf: 0,
    last: 0,
    dragging: false,
    committed: index,
  })
  const [, setTick] = useState(0)
  const commitRef = useRef(onCommit)
  commitRef.current = onCommit
  const indexRef = useRef(index)
  indexRef.current = index

  const paint = useCallback(() => {
    const host = rowRef.current
    if (!host) return
    const { pos } = state.current
    const rows = host.children
    for (let i = 0; i < rows.length; i++) {
      const offset = i - SIDE
      const entry = Math.round(pos) + offset
      const delta = entry - pos
      const el = rows[i] as HTMLElement
      const shown = spec.cyclic
        ? spec.min + mod(entry, spec.count) * spec.step
        : entry >= 0 && entry < spec.count
          ? spec.min + entry * spec.step
          : null
      el.textContent = shown === null ? '' : spec.label(shown)
      const angle = delta * DATE_REEL.angle
      const y = Math.sin(angle) * DATE_REEL.radius * DATE_REEL.row
      const scale = 1 - Math.min(0.22, Math.abs(delta) * 0.055)
      el.style.transform = `translate3d(0,${y.toFixed(1)}px,0) scale(${scale.toFixed(3)})`
      el.style.opacity = String(Math.max(0, Math.cos(angle)) ** DATE_REEL.fade)
      el.style.fontWeight = Math.abs(delta) < 0.5 ? '650' : '500'
    }
  }, [spec])

  const settle = useCallback(
    (target: number, omega: number = DATE_REEL.spring.omega, zeta: number = DATE_REEL.spring.zeta) => {
      const s = state.current
      s.target = target
      cancelAnimationFrame(s.raf)
      if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
        s.pos = target
        s.velocity = 0
        paint()
        if (Math.round(target) !== s.committed) {
          s.committed = Math.round(target)
          commitRef.current(Math.round(target))
        }
        return
      }
      s.last = performance.now()
      const tick = (now: number) => {
        const dt = Math.min(0.032, Math.max(0.001, (now - s.last) / 1000))
        s.last = now
        const accel = omega * omega * (s.target - s.pos) - 2 * zeta * omega * s.velocity
        s.velocity += accel * dt
        s.pos += s.velocity * dt
        const done = Math.abs(s.target - s.pos) < 0.002 && Math.abs(s.velocity) < 0.02
        if (done) {
          s.pos = s.target
          s.velocity = 0
        }
        paint()
        if (done) {
          s.raf = 0
          const landed = Math.round(s.target)
          if (landed !== s.committed) {
            s.committed = landed
            commitRef.current(landed)
          }
        } else {
          s.raf = requestAnimationFrame(tick)
        }
      }
      s.raf = requestAnimationFrame(tick)
    },
    [paint],
  )

  // Intro: each reel turns in, one after another.
  const introduced = useRef(false)
  useEffect(() => {
    paint()
    if (introduced.current) return
    introduced.current = true
    if (!intro || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const s = state.current
    s.pos = indexRef.current - (DATE_REEL.intro + order)
    paint()
    const id = window.setTimeout(() => settle(indexRef.current, DATE_REEL.set.omega, DATE_REEL.set.zeta), order * DATE_REEL.stagger * 1000 + DATE_REEL.reveal.turn * 1000)
    return () => window.clearTimeout(id)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // A value set from outside turns the reel to it (nearest way round).
  useEffect(() => {
    const s = state.current
    if (s.dragging || index === s.committed) {
      if (index !== s.committed && !s.dragging) s.committed = index
      return
    }
    let target = index
    if (spec.cyclic) {
      const turns = Math.round((s.pos - index) / spec.count)
      target = index + turns * spec.count
    }
    s.committed = index
    settle(target, DATE_REEL.set.omega, DATE_REEL.set.zeta)
  }, [index, spec, settle])

  useEffect(() => () => cancelAnimationFrame(state.current.raf), [])

  const drag = useRef<{ id: number; startY: number; startPos: number; lastY: number; lastT: number; velocity: number; moved: boolean } | null>(null)

  const onPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (disabled || readOnly) return
    const s = state.current
    cancelAnimationFrame(s.raf)
    s.raf = 0
    s.dragging = true
    drag.current = {
      id: event.pointerId,
      startY: event.clientY,
      startPos: s.pos,
      lastY: event.clientY,
      lastT: performance.now(),
      velocity: 0,
      moved: false,
    }
    event.currentTarget.setPointerCapture?.(event.pointerId)
    event.currentTarget.focus()
  }
  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.id !== event.pointerId) return
    const dy = event.clientY - d.startY
    if (Math.abs(dy) > 3) d.moved = true
    const now = performance.now()
    const dt = Math.max(1, now - d.lastT) / 1000
    d.velocity = (-(event.clientY - d.lastY) / DATE_REEL.drag) / dt
    d.lastY = event.clientY
    d.lastT = now
    const raw = d.startPos - dy / DATE_REEL.drag
    const s = state.current
    if (spec.cyclic) {
      s.pos = raw
    } else {
      const last = spec.count - 1
      const { limit, resistance } = DATE_REEL.stretch
      s.pos = raw < 0 ? -rubberBand(-raw, limit, resistance) : raw > last ? last + rubberBand(raw - last, limit, resistance) : raw
    }
    paint()
  }
  const endDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || d.id !== event.pointerId) return
    drag.current = null
    const s = state.current
    s.dragging = false
    if (!d.moved) {
      // A tap above/below the band turns that entry in.
      const rect = event.currentTarget.getBoundingClientRect()
      const offset = Math.round((event.clientY - (rect.top + rect.height / 2)) / DATE_REEL.row)
      if (offset !== 0) {
        const target = Math.round(s.pos) + offset
        settle(spec.cyclic ? target : Math.max(0, Math.min(spec.count - 1, target)))
        return
      }
      settle(Math.round(s.pos))
      return
    }
    // Flick: glide with friction, land on the entry it reaches.
    const glide = s.pos + d.velocity / DATE_REEL.friction
    const target = spec.cyclic ? Math.round(glide) : Math.max(0, Math.min(spec.count - 1, Math.round(glide)))
    s.velocity = d.velocity
    settle(target)
  }

  const onWheel = (event: React.WheelEvent<HTMLDivElement>) => {
    if (disabled || readOnly) return
    event.preventDefault()
    const s = state.current
    const step = Math.sign(event.deltaY) * Math.max(1, Math.round(Math.abs(event.deltaY) / DATE_REEL.wheel))
    const base = s.raf ? s.target : Math.round(s.pos)
    const target = spec.cyclic ? base + step : Math.max(0, Math.min(spec.count - 1, base + step))
    settle(target, DATE_REEL.wheelSpring.omega, DATE_REEL.wheelSpring.zeta)
  }

  const typed = useRef('')
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (disabled || readOnly) return
    const s = state.current
    const base = Math.round(s.pos)
    const go = (target: number) => {
      event.preventDefault()
      settle(spec.cyclic ? target : Math.max(0, Math.min(spec.count - 1, target)))
    }
    if (event.key === 'ArrowDown') return go(base + 1)
    if (event.key === 'ArrowUp') return go(base - 1)
    if (event.key === 'PageDown') return go(base + 5)
    if (event.key === 'PageUp') return go(base - 5)
    if (event.key === 'Home') return go(spec.cyclic ? base - mod(base, spec.count) : 0)
    if (event.key === 'End') return go(spec.cyclic ? base - mod(base, spec.count) + spec.count - 1 : spec.count - 1)
    if (/^\d$/.test(event.key)) {
      typed.current = (typed.current + event.key).slice(-4)
      const wanted = Number(typed.current)
      const found = Array.from({ length: spec.count }, (_, i) => spec.min + i * spec.step).findIndex(
        (entry) => entry === wanted || String(entry).startsWith(typed.current),
      )
      if (found >= 0) go(spec.cyclic ? base - mod(base, spec.count) + found : found)
      window.setTimeout(() => (typed.current = ''), 900)
    }
  }

  const currentValue = spec.min + mod(index, spec.count) * spec.step
  const style: CSSProperties = {
    width: spec.width,
    touchAction: 'none',
    animation: intro ? `glass-date-reel-in ${DATE_REEL.reveal.duration}s ${DATE_REEL.reveal.ease} ${order * DATE_REEL.stagger}s both` : undefined,
  }
  return (
    <div
      role="spinbutton"
      aria-label={spec.ariaLabel}
      aria-valuemin={spec.min}
      aria-valuemax={spec.min + (spec.count - 1) * spec.step}
      aria-valuenow={currentValue}
      aria-valuetext={spec.label(currentValue)}
      aria-disabled={disabled || undefined}
      aria-readonly={readOnly || undefined}
      tabIndex={disabled ? -1 : 0}
      data-glass-reel={spec.type}
      className="relative h-full shrink-0 cursor-grab overflow-hidden outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-[#3291FF] active:cursor-grabbing"
      style={style}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onWheel={onWheel}
      onKeyDown={onKeyDown}
      onFocus={() => setTick((t) => t + 1)}
    >
      <style href="glass-date-reel" precedence="default">
        {`@keyframes glass-date-reel-in{from{opacity:0}}@media (prefers-reduced-motion:reduce){[data-glass-reel]{animation:none!important}}`}
      </style>
      <div ref={rowRef} aria-hidden className="absolute inset-0">
        {Array.from({ length: SIDE * 2 + 1 }, (_, i) => (
          <div
            key={i}
            className="absolute inset-x-0 top-1/2 flex items-center justify-center text-[17px] tabular-nums whitespace-nowrap"
            style={{ height: DATE_REEL.row, marginTop: -DATE_REEL.row / 2, willChange: 'transform, opacity' }}
          />
        ))}
      </div>
    </div>
  )
}

export default GlassDateReel
