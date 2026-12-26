'use client'

// GlassSlideToConfirm — slide-to-confirm leve (sem Liquid Glass/WebGL): track
// sólido, fill que o thumb puxa atrás de si, thumb branco que incha ao
// pressionar e volta com spring se soltar cedo. API estável: mesmos
// exports/props e comportamento — chegar ao fim confirma ainda com o dedo
// posto, flick também confirma, setas movem em décimos, End confirma, Home
// volta, segurar Space/Enter desliza até ao fim, `hint` acena de vez em
// quando, `shimmer` faz uma banda de luz atravessar o label. `mirror` é
// aceite por compatibilidade, sem efeito. O progresso vai em
// `data-glass-value` (0–100) e o estado em `data-state`, como antes.

import { motion } from 'motion/react'
import {
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'

export type GlassSlideState = 'idle' | 'pending' | 'success'
export type GlassSlideSize = 'sm' | 'md' | 'lg' | 'xl'

export type GlassSlideToConfirmProps = {
  /** The instruction, written in the track and used as the slider's name: "Slide to send $240". */
  children: string
  /** Runs once the thumb reaches the end. Return a promise to stay pending until it settles. */
  onConfirm: () => unknown
  /** Called when `onConfirm` throws or rejects; the thumb springs back to the start. */
  onConfirmError?: (error: unknown) => void
  /** Written beside the spinner while `onConfirm` runs. */
  pendingLabel?: string
  /** Written beside the check once it succeeds. */
  successLabel?: string
  /** Replaces the instruction after a failure, until the next slide. */
  errorLabel?: string
  /** Share of the track the thumb must pass before letting go confirms. The end itself confirms without letting go. */
  threshold?: number
  /** Milliseconds after a success before the track opens again. `0` stays confirmed. */
  resetAfter?: number
  /** Nudge the thumb every few seconds until it has been touched, to show that it moves. */
  hint?: boolean
  /** The label is dim and a band of light crosses it again and again. `false` leaves the label plain. */
  shimmer?: boolean
  /** The thumb's idle icon (default: a chevron). */
  icon?: ReactNode
  size?: GlassSlideSize
  /** Classes of the fill the thumb pulls behind it: its `bg-*` and the `text-*` written on it. */
  fillClassName?: string
  /** `false` leaves the track bare: the thumb pulls no fill behind it, and `fillClassName` colours the success alone. */
  fill?: boolean
  /** Aceite por compatibilidade; sem efeito (já não há vidro). */
  mirror?: boolean
  disabled?: boolean
  className?: string
}

/** Flick: soltar a mover-se para a frente a ≥ speed px/ms (últimos window ms) e já past `from` confirma. */
const FLICK = { speed: 0.6, from: 0.5, window: 80 }
const HOLD_SECONDS = 0.9
const HINT_EVERY = 4200
const SHIMMER = { seconds: 2, spread: 2, reach: 75 }
const bandOf = (letters: number): CSSProperties => {
  const mask = `linear-gradient(90deg,#0000,#000,#0000) center / ${2 * SHIMMER.spread * letters}px 100% no-repeat`
  return { mask, WebkitMask: mask }
}

const sizes: Record<GlassSlideSize, { host: string; thumb: number; labelLeft: number }> = {
  sm: { host: 'h-10 text-[13px] [&_svg]:size-4', thumb: 32, labelLeft: 40 },
  md: { host: 'h-12 text-sm [&_svg]:size-[18px]', thumb: 40, labelLeft: 48 },
  lg: { host: 'h-14 text-[15px] [&_svg]:size-5', thumb: 48, labelLeft: 56 },
  xl: { host: 'h-24 text-[20px] [&_svg]:size-8', thumb: 88, labelLeft: 96 },
}

const svg = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeLinecap: 'round', strokeLinejoin: 'round' } as const
const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches
const clamp01 = (v: number) => Math.max(0, Math.min(1, v))

export function GlassSlideToConfirm({
  children,
  onConfirm,
  onConfirmError,
  pendingLabel,
  successLabel,
  errorLabel,
  threshold = 0.9,
  resetAfter = 0,
  hint = true,
  shimmer = true,
  icon,
  size = 'md',
  fillClassName = 'bg-[#3291FF] text-white',
  fill = true,
  mirror: _mirror,
  disabled = false,
  className = '',
}: GlassSlideToConfirmProps) {
  const s = sizes[size]
  const [state, setState] = useState<GlassSlideState>('idle')
  const [failed, setFailed] = useState(false)
  const [pos, setPos] = useState(0) // 0–1 ao longo da track
  const [dragging, setDragging] = useState(false)
  const [pressed, setPressed] = useState(false)
  const [rootW, setRootW] = useState(0)
  const rootRef = useRef<HTMLDivElement>(null)
  const alive = useRef(true)
  const touched = useRef(false)
  const drag = useRef<{ id: number; grab: number; trail: { x: number; t: number }[] } | null>(null)
  const holdRaf = useRef(0)
  const posRef = useRef(0)
  posRef.current = pos
  const stateRef = useRef(state)
  stateRef.current = state

  const travel = Math.max(1, rootW - s.thumb - 8)
  const usable = !disabled && state === 'idle'
  const text = failed ? (errorLabel ?? children) : children
  const shimmers = shimmer && !failed && !disabled && state === 'idle'
  const statusText = state === 'pending' ? (pendingLabel ?? '') : state === 'success' ? (successLabel ?? '') : ''

  useEffect(() => {
    alive.current = true
    return () => { alive.current = false }
  }, [])

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const measure = () => setRootW(root.offsetWidth)
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(root)
    return () => ro.disconnect()
  }, [])

  // data-glass-value / moving, como antes (quem lê de fora continua a funcionar).
  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    root.dataset.glassValue = String(Math.round(pos * 100))
    if (pos > 0.001 || dragging) {
      root.dataset.glassMoving = ''
      root.dataset.glassTraveling = ''
    } else {
      delete root.dataset.glassMoving
      delete root.dataset.glassTraveling
    }
  }, [pos, dragging])

  const run = async () => {
    touched.current = true
    setFailed(false)
    setPos(1)
    setState('pending')
    try {
      await onConfirm()
      if (alive.current) setState('success')
    } catch (error) {
      if (alive.current) {
        setState('idle')
        setFailed(true)
        setPos(0)
      }
      onConfirmError?.(error)
    }
  }
  const runRef = useRef(run)
  runRef.current = run
  const commit = () => {
    if (stateRef.current !== 'idle') return
    cancelAnimationFrame(holdRaf.current)
    setDragging(false)
    setPressed(false)
    drag.current = null
    void runRef.current()
  }

  useEffect(() => {
    if (state !== 'success' || !resetAfter) return
    const id = setTimeout(() => {
      setState('idle')
      setFailed(false)
      setPos(0)
    }, resetAfter)
    return () => clearTimeout(id)
  }, [state, resetAfter])

  // Hint: empurrãozinho periódico até ser tocado.
  useEffect(() => {
    if (!hint) return
    const id = setInterval(() => {
      const root = rootRef.current
      if (touched.current || !root || stateRef.current !== 'idle' || disabled || reduced() || document.hidden) return
      const r = root.getBoundingClientRect()
      if (r.bottom < 0 || r.top > innerHeight) return
      setPos(0.055)
      setTimeout(() => { if (stateRef.current === 'idle' && !drag.current) setPos(0) }, 170)
    }, HINT_EVERY)
    return () => clearInterval(id)
  }, [hint, disabled])

  // Shimmer do label (banda de luz em loop, transforms apenas).
  useEffect(() => {
    const root = rootRef.current
    const band = root?.querySelector<HTMLElement>('[data-slide-band]')
    const lit = band?.firstElementChild as HTMLElement | null
    if (!band || !lit || !shimmers || reduced()) return
    const timing = { duration: SHIMMER.seconds * 1000, iterations: Infinity }
    const a = band.animate({ transform: [`translateX(${-SHIMMER.reach}%)`, `translateX(${SHIMMER.reach}%)`] }, timing)
    const b = lit.animate({ transform: [`translateX(${SHIMMER.reach}%)`, `translateX(${-SHIMMER.reach}%)`] }, timing)
    return () => { a.cancel(); b.cancel() }
  }, [shimmers, text])

  const localX = (e: PointerEvent<HTMLDivElement>) => e.clientX - e.currentTarget.getBoundingClientRect().left

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!usable || e.button !== 0 || drag.current) return
    const at = localX(e)
    const left = 4 + posRef.current * travel
    // Só o thumb começa o slide (com 10px de folga), como antes.
    if (at < left - 10 || at > left + s.thumb + 10) return
    touched.current = true
    setFailed(false)
    e.preventDefault()
    e.currentTarget.focus({ preventScroll: true })
    try { e.currentTarget.setPointerCapture(e.pointerId) } catch { /* ponteiro sintético */ }
    drag.current = { id: e.pointerId, grab: at - posRef.current * travel, trail: [{ x: posRef.current * travel, t: e.timeStamp }] }
    setDragging(true)
    setPressed(true)
  }
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || e.pointerId !== d.id) return
    const x = localX(e) - d.grab
    d.trail.push({ x, t: e.timeStamp })
    while (d.trail.length > 2 && e.timeStamp - d.trail[0].t > FLICK.window) d.trail.shift()
    setPos(clamp01(x / travel))
    if (x >= travel) commit() // o fim confirma sem esperar que o dedo levante
  }
  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current
    if (!d || e.pointerId !== d.id) return
    drag.current = null
    setDragging(false)
    setPressed(false)
    if (stateRef.current !== 'idle') return
    const way = posRef.current
    const first = d.trail[0]
    const lastX = localX(e) - d.grab
    const speed = first && e.timeStamp - first.t > 0 && e.timeStamp - first.t <= FLICK.window * 2
      ? (lastX - first.x) / (e.timeStamp - first.t)
      : 0
    if (e.type === 'pointerup' && (way >= threshold || (way >= FLICK.from && speed >= FLICK.speed))) commit()
    else setPos(0)
  }

  const stopHold = (confirmIfPast: boolean) => {
    cancelAnimationFrame(holdRaf.current)
    holdRaf.current = 0
    setPressed(false)
    if (stateRef.current !== 'idle') return
    if (confirmIfPast && posRef.current >= threshold) commit()
    else if (posRef.current > 0) setPos(0)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.key === ' ' || e.key === 'Enter') {
      e.preventDefault()
      if (!usable || e.repeat || holdRaf.current) return
      touched.current = true
      setFailed(false)
      setPressed(true)
      const from = posRef.current
      const start = performance.now()
      const glide = (now: number) => {
        const k = Math.min(1, (now - start) / (HOLD_SECONDS * 1000))
        setPos(clamp01(from + (1 - from) * k))
        if (k >= 1) { holdRaf.current = 0; commit(); return }
        holdRaf.current = requestAnimationFrame(glide)
      }
      holdRaf.current = requestAnimationFrame(glide)
      return
    }
    if (!usable) return
    if (e.key === 'ArrowRight' || e.key === 'ArrowUp') {
      e.preventDefault()
      touched.current = true
      const next = clamp01(Math.round((posRef.current + 0.1) * 10) / 10)
      if (next >= 1) commit()
      else setPos(next)
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowDown') {
      e.preventDefault()
      setPos(clamp01(Math.round((posRef.current - 0.1) * 10) / 10))
    } else if (e.key === 'Home') {
      e.preventDefault()
      setPos(0)
    } else if (e.key === 'End' || e.key === 'PageUp') {
      e.preventDefault()
      touched.current = true
      commit()
    } else if (e.key === 'PageDown') {
      e.preventDefault()
      setPos(0)
    }
  }
  const onKeyUp = (e: KeyboardEvent<HTMLDivElement>) => {
    if ((e.key === ' ' || e.key === 'Enter') && holdRaf.current) stopHold(true)
  }

  const thumbX = pos * travel
  const transition = dragging || holdRaf.current
    ? 'none'
    : 'transform 410ms cubic-bezier(.2,1.35,.3,1), width 410ms cubic-bezier(.2,1.35,.3,1)'
  const labelBox: CSSProperties = { left: s.labelLeft, right: 0 }

  return (
    <div
      ref={rootRef}
      role="slider"
      aria-label={children}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(pos * 100)}
      aria-valuetext={statusText || undefined}
      aria-busy={state === 'pending'}
      aria-disabled={disabled || undefined}
      tabIndex={disabled ? -1 : 0}
      data-glass-host=""
      data-glass-value="0"
      data-state={state}
      data-disabled={disabled || undefined}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      onKeyDown={onKeyDown}
      onKeyUp={onKeyUp}
      onBlur={() => { if (holdRaf.current) stopHold(false) }}
      className={`relative isolate block w-full touch-pan-y rounded-full font-medium whitespace-nowrap text-neutral-600 select-none [-webkit-tap-highlight-color:transparent] outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3291FF] dark:text-neutral-300 ${usable ? 'cursor-grab active:cursor-grabbing' : ''} ${disabled ? 'cursor-not-allowed opacity-40' : ''} ${s.host} ${className}`}
    >
      {/* Track */}
      <span aria-hidden className="absolute inset-0 rounded-full bg-black/[0.06] shadow-[inset_0_1px_3px_rgb(0_0_0/0.08)] dark:bg-white/[0.1]" />
      {/* Label (instrução / erro), com shimmer opcional */}
      <span
        aria-hidden
        style={labelBox}
        className={`absolute inset-y-0 flex items-center justify-center overflow-hidden px-2 transition-opacity duration-200 ${failed ? 'text-red-600 dark:text-red-400' : ''} ${state !== 'idle' ? 'opacity-0' : ''}`}
      >
        {shimmers ? (
          <span className="relative">
            <span className="motion-safe:text-neutral-400 dark:motion-safe:text-neutral-500">{text}</span>
            <span
              data-slide-band=""
              className="absolute inset-0 text-black [transform:translateX(-75%)] motion-reduce:hidden dark:text-white"
              style={bandOf(text.length)}
            >
              <span className="absolute inset-0 [transform:translateX(75%)]">{text}</span>
            </span>
          </span>
        ) : (
          text
        )}
      </span>
      {/* Fill que o thumb puxa, com a cópia do label/status alinhada */}
      {fill && (
        <span
          aria-hidden
          className={`absolute top-1 left-1 overflow-hidden rounded-full ${fillClassName}`}
          style={{ height: s.thumb, width: s.thumb + thumbX, transition, opacity: pos > 0.001 || state !== 'idle' ? 1 : 0 }}
        >
          <span
            className="absolute top-0 flex h-full items-center justify-center overflow-hidden px-2"
            style={{ left: s.labelLeft - 4, width: Math.max(0, rootW - s.labelLeft) }}
          >
            {state === 'idle' ? text : statusText}
          </span>
        </span>
      )}
      {!fill && state !== 'idle' && statusText && (
        <span aria-hidden style={labelBox} className="absolute inset-y-0 flex items-center justify-center px-2 text-neutral-900 dark:text-white">
          {statusText}
        </span>
      )}
      {/* Thumb */}
      <span
        aria-hidden
        className="absolute top-1 left-1 z-10 flex items-center justify-center text-neutral-900 [&_svg]:shrink-0"
        style={{ width: s.thumb, height: s.thumb, transform: `translateX(${thumbX}px)`, transition }}
      >
        <motion.span
          className="absolute inset-0 grid place-items-center rounded-full bg-white shadow-[0_1px_2px_rgb(0_0_0/0.14),0_3px_8px_rgb(0_0_0/0.12)]"
          animate={{ scale: pressed && !reduced() ? 1.07 : 1 }}
          transition={{ type: 'spring', stiffness: 700, damping: 28 }}
        >
          {state === 'pending' ? (
            <svg {...svg} strokeWidth="2.5" className="animate-spin">
              <path d="M21 12a9 9 0 1 1-6.22-8.56" />
            </svg>
          ) : state === 'success' ? (
            <motion.span
              initial={reduced() ? false : { scale: 0.6, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              transition={{ type: 'spring', stiffness: 600, damping: 26 }}
              className={`absolute inset-0 grid place-items-center rounded-full ${fillClassName}`}
            >
              <svg {...svg} strokeWidth="2.5">
                <path d="M4.5 12.75L10.5 18.75L19.5 5.25" />
              </svg>
            </motion.span>
          ) : (
            (icon ?? (
              <svg {...svg} strokeWidth="2.25">
                <path d="M9.5 5.5L16 12L9.5 18.5" />
              </svg>
            ))
          )}
        </motion.span>
      </span>
      <span role="status" className="sr-only">
        {statusText || (failed ? (errorLabel ?? '') : '')}
      </span>
    </div>
  )
}

export default GlassSlideToConfirm
