'use client'

// GlassActionButton — a button for one async action. Its arrow sits apart in
// its own solid droplet; press it and the droplet slides in and merges with
// the body while the action runs (spinner) and after it succeeds (a check
// that draws itself, the button swelling once). Failure splits it off again
// with `errorLabel`; `resetAfter`/`resetKey` split it off after a success.
// Plain text labels change letter by letter. `sweep` turns the page on
// success through glass-sweep's light ring/band. No WebGL, no backdrop blur;
// `surface`/`tint` are accepted and ignored.

import { useEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type MouseEvent, type ReactNode } from 'react'
import { flushSync } from 'react-dom'

import type { GlassMaterial, GlassSurface } from './glass-popup'
import { sweepFrom, sweepPage, type SWEEP, type SweepFrom } from './glass-sweep'

export type GlassActionState = 'idle' | 'pending' | 'success'

export type GlassActionSweep = {
  change?: () => unknown
  from?: SweepFrom
  colors?: readonly string[] | null
  tune?: Partial<typeof SWEEP>
}

export type GlassActionButtonProps = {
  children: ReactNode
  onAction: () => unknown
  onActionError?: (error: unknown) => void
  pendingLabel?: ReactNode
  successLabel?: ReactNode
  errorLabel?: ReactNode
  resetAfter?: number
  resetKey?: unknown
  icon?: ReactNode
  sweep?: boolean | GlassActionSweep
  material?: GlassMaterial
  surface?: GlassSurface
  size?: 'sm' | 'md' | 'lg'
  tint?: number
  className?: string
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className' | 'onClick'>

const sizes = {
  sm: { host: 'h-8 pl-4 text-[13px]', drop: 'size-8 [&_svg]:size-3.5', apart: 52, merged: 30, cap: 32 },
  md: { host: 'h-10 pl-5 text-sm', drop: 'size-10 [&_svg]:size-4', apart: 65, merged: 36, cap: 40 },
  lg: { host: 'h-12 pl-6 text-[15px]', drop: 'size-12 [&_svg]:size-[18px]', apart: 78, merged: 42, cap: 48 },
}
const MERGED_SHIFT = 3

const LETTERS_CSS = `
@keyframes glass-action-letter{from{opacity:0;translate:0 4px}}
[data-glass-letter]{display:inline-block;animation:glass-action-letter .25s cubic-bezier(.22,1,.36,1) both;animation-delay:calc(var(--glass-c,0)*.01s)}
@keyframes glass-action-rise{from{opacity:0;translate:0 5px}}
[data-glass-in]{animation:glass-action-rise .25s cubic-bezier(.22,1,.36,1) both}
@keyframes glass-action-spin{to{rotate:360deg}}
[data-glass-spin]{animation:glass-action-spin .8s linear infinite}
[data-glass-draw]{stroke-dasharray:24;stroke-dashoffset:24;animation:glass-action-draw .45s .09s cubic-bezier(.22,1,.36,1) forwards}
@keyframes glass-action-draw{to{stroke-dashoffset:0}}
@keyframes glass-action-swell{0%{scale:1}35%{scale:1.045}100%{scale:1}}
[data-glass-swell]{animation:glass-action-swell .6s cubic-bezier(.22,1,.36,1)}
@media (prefers-reduced-motion:reduce){[data-glass-letter],[data-glass-in],[data-glass-swell]{animation:none}[data-glass-draw]{animation:none;stroke-dashoffset:0}}
`

const ease = 'duration-200 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none'
const svg = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const
const Arrow = () => (
  <svg {...svg} strokeWidth="2">
    <path d="M4 12h14" />
    <path d="m11 5 7 7-7 7" />
  </svg>
)
const Spinner = () => (
  <svg {...svg} strokeWidth="2.5" data-glass-spin="">
    <path d="M21 12a9 9 0 1 1-6.22-8.56" />
  </svg>
)
const Check = () => (
  <svg {...svg} strokeWidth="2.5">
    <path data-glass-draw="" d="M4.5 12.75l6 6 9-13.5" />
  </svg>
)

export function GlassActionButton({
  children,
  onAction,
  onActionError,
  pendingLabel,
  successLabel,
  errorLabel,
  resetAfter = 0,
  resetKey,
  icon,
  sweep = false,
  material = 'clear',
  surface: _surface,
  size = 'md',
  tint: _tint,
  className = '',
  type = 'button',
  disabled,
  ...rest
}: GlassActionButtonProps) {
  const s = sizes[size]
  const [state, setState] = useState<GlassActionState>('idle')
  const [failed, setFailed] = useState(false)
  const [touched, setTouched] = useState(false)
  const [labelWidth, setLabelWidth] = useState<number>()
  const [landed, setLanded] = useState(0)
  const sizer = useRef<HTMLSpanElement>(null)
  const alive = useRef(true)
  const runId = useRef(0)

  const label =
    state === 'pending'
      ? (pendingLabel ?? children)
      : state === 'success'
        ? (successLabel ?? children)
        : failed
          ? (errorLabel ?? children)
          : children

  useEffect(() => {
    const el = sizer.current
    if (!el) return
    const ro = new ResizeObserver(() => setLabelWidth(el.offsetWidth))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  useEffect(() => {
    if (state !== 'success' || !resetAfter) return
    const id = window.setTimeout(() => setState('idle'), resetAfter)
    return () => window.clearTimeout(id)
  }, [state, resetAfter])

  const lastKey = useRef(resetKey)
  useEffect(() => {
    if (Object.is(lastKey.current, resetKey)) return
    lastKey.current = resetKey
    runId.current++
    setState('idle')
    setFailed(false)
  }, [resetKey])

  const press = (event: MouseEvent<HTMLButtonElement>) => {
    if (state !== 'idle' || disabled) return event.preventDefault()
    const host = event.currentTarget
    const id = ++runId.current
    const current = () => alive.current && id === runId.current
    setTouched(true)
    setFailed(false)
    setState('pending')
    const work = new Promise<unknown>((done) => done(onAction()))
    const land = () => {
      if (!current()) return
      setState('success')
      setLanded((n) => n + 1)
    }
    const fail = (error: unknown) => {
      if (current()) {
        setState('idle')
        setFailed(true)
      }
      onActionError?.(error)
    }
    const turn = sweep === true ? {} : sweep || null
    if (!turn) return void work.then(land, fail)
    const change = () => {
      if (!current()) return
      let turned: unknown
      flushSync(() => {
        land()
        turned = turn.change?.()
      })
      return turned
    }
    const from = sweepFrom(host, turn.from)
    if (material === 'clear') from.under = null
    if (sweepPage({ ...from, colors: turn.colors, tune: turn.tune, work, change })) work.catch(fail)
    else work.then(change, fail)
  }

  const spelled = typeof label === 'string'
  const coloured = /(^|\s)!?bg-/.test(className)
  const face =
    material === 'tinted' || coloured
      ? ''
      : 'bg-white text-neutral-900 shadow-[0_8px_28px_rgba(0,0,0,0.12)] ring-1 ring-inset ring-black/[0.06] dark:bg-neutral-900 dark:text-white dark:ring-white/10'
  return (
    <button
      type={type}
      data-glass-host=""
      data-state={state}
      disabled={disabled}
      aria-disabled={state !== 'idle' || undefined}
      aria-busy={state === 'pending' || undefined}
      onClick={press}
      style={{ paddingRight: s.merged }}
      className={`relative inline-flex shrink-0 cursor-pointer items-center rounded-full font-semibold whitespace-nowrap outline-none select-none transition-transform active:scale-[0.98] focus-visible:ring-2 focus-visible:ring-[#3291FF] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40 aria-disabled:cursor-default ${s.host} ${face} ${className}`}
      {...rest}
    >
      <style href="glass-action-letters" precedence="default">
        {LETTERS_CSS}
      </style>
      <span
        key={landed}
        {...(landed ? { 'data-glass-swell': '' } : {})}
        className="inline-flex items-center"
      >
        <span
          aria-hidden
          className={`relative inline-flex overflow-hidden transition-[width] ${ease}`}
          style={{ width: labelWidth }}
        >
          <span ref={sizer} className="invisible absolute">
            {label}
          </span>
          {spelled ? (
            <span key={state}>
              {Array.from(label, (char, i) => (
                <span
                  key={i}
                  {...(touched ? { 'data-glass-letter': '' } : {})}
                  style={{ '--glass-c': i } as CSSProperties}
                >
                  {char === ' ' ? ' ' : char}
                </span>
              ))}
            </span>
          ) : (
            <span key={state} {...(touched ? { 'data-glass-in': '' } : {})}>
              {label}
            </span>
          )}
        </span>
        <span
          aria-hidden
          className={`shrink-0 transition-[width] ${ease}`}
          style={{ width: state === 'idle' ? s.apart - s.merged : 0 }}
        />
      </span>
      {state === 'idle' && (
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-2 w-px bg-current opacity-20"
          style={{ right: s.cap }}
        />
      )}
      <span
        aria-hidden
        data-glass-drop=""
        className={`pointer-events-none absolute top-0 right-0 flex items-center justify-center transition-[translate] [&_svg]:shrink-0 ${ease} ${s.drop}`}
        style={{ translate: state === 'idle' ? undefined : `${-MERGED_SHIFT}px` }}
      >
        <span key={state} className="flex" {...(touched ? { 'data-glass-in': '' } : {})}>
          {state === 'pending' ? <Spinner /> : state === 'success' ? <Check /> : (icon ?? <Arrow />)}
        </span>
      </span>
      <span className="sr-only">{children}</span>
      <span role="status" className="sr-only">
        {state === 'pending' ? (pendingLabel ?? '') : state === 'success' ? (successLabel ?? '') : failed ? (errorLabel ?? '') : ''}
      </span>
    </button>
  )
}

export default GlassActionButton
