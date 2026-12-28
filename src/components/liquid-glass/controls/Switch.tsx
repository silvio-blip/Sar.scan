'use client'

// Switch leve (sem Liquid Glass/WebGL): track sólido, knob branco que desliza
// com spring, incha ao pressionar, arrastar segue o dedo e um flick decide.
// Mesma geometria/props de antes. `refraction` é aceite sem efeito;
// `lensScale` controla o inchaço ao pressionar (amortecido) e `knobBounce`
// o bounce da spring.

import { animate, motion, useMotionValue, useReducedMotion, useTransform } from 'motion/react'
import { useEffect, useId, useRef, useState, type PointerEvent } from 'react'

type Theme = 'light' | 'dark'

export type SwitchProps = {
  checked?: boolean
  onChange?: (checked: boolean) => void
  label?: string
  description?: string
  theme?: Theme
  /** Colour of the track while on: a hex, rgb() or named colour, not a CSS variable. Defaults to the kit's blue. */
  color?: string
  size?: 'sm' | 'md' | 'lg'
  labelSide?: 'left' | 'right'
  disabled?: boolean
  /** Submits with the form around it under this name while on. */
  name?: string
  /** Pressed knob size relative to the resting knob (damped: the knob stays in the track). */
  lensScale?: number
  /** Aceite por compatibilidade; sem efeito (já não há vidro). */
  refraction?: number
  knobBounce?: number
}

// Design units: a 60-unit-tall track with a 51-unit knob (iOS proportions).
const TRACK = { w: 137, h: 60 }
const KNOB = { w: 81, h: 51 }
const PAD = (TRACK.h - KNOB.h) / 2
const heights = { sm: 22, md: 28, lg: 36 }
/** A flick: let go while the knob still moves at least `speed` px per ms (over the last `window` ms), and it goes the way it was flicked. */
const FLICK = { speed: 0.11, window: 80 }
const ACCENT = '#3291FF'

export function Switch({
  checked = false,
  onChange,
  label = 'Notifications',
  description,
  theme,
  color,
  size = 'md',
  labelSide = 'right',
  disabled = false,
  name,
  lensScale = 1.55,
  refraction: _refraction,
  knobBounce = 0.3,
}: SwitchProps) {
  const id = useId()
  // Espelha a prop mas continua interativo sem handler, como antes.
  const [on, setOnState] = useState(checked)
  useEffect(() => setOnState(checked), [checked])
  const setOn = (next: boolean) => {
    if (onChange) {
      onChange(next)
      // Se o pai recusar a mudança (ex.: digital cancelada), o knob volta
      // suavemente para `checked` em vez de ficar visualmente preso em ON.
      setOnState(checked)
    } else {
      setOnState(next)
    }
  }

  const unit = heights[size] / TRACK.h
  const w = TRACK.w * unit
  const h = TRACK.h * unit
  const travel = (TRACK.w - KNOB.w - PAD * 2) * unit
  const reduced = useReducedMotion()

  const pos = useMotionValue(on ? 1 : 0)
  const knobX = useTransform(pos, (v) => v * travel)
  const fillOpacity = useTransform(pos, (v) => Math.max(0, Math.min(1, v)))
  const [pressed, setPressed] = useState(false)
  const dragging = useRef(false)
  const drag = useRef<{ id: number; startX: number; startPos: number; moved: boolean; trail: { x: number; t: number }[] } | null>(null)
  const pointerToggled = useRef(false)

  // Spring para o destino sempre que o estado muda (não a meio de um drag).
  useEffect(() => {
    if (dragging.current) return
    if (reduced) {
      pos.set(on ? 1 : 0)
      return
    }
    const controls = animate(pos, on ? 1 : 0, {
      type: 'spring',
      stiffness: 600,
      damping: 36 - Math.max(0, Math.min(0.6, knobBounce)) * 16,
      mass: 0.9,
    })
    return () => controls.stop()
  }, [on, pos, reduced, knobBounce])

  const localX = (e: PointerEvent<HTMLButtonElement>) => e.clientX - e.currentTarget.getBoundingClientRect().left
  const onPointerDown = (e: PointerEvent<HTMLButtonElement>) => {
    if (disabled || e.button !== 0 || drag.current) return
    e.currentTarget.setPointerCapture(e.pointerId)
    setPressed(true)
    dragging.current = true
    drag.current = { id: e.pointerId, startX: localX(e), startPos: pos.get(), moved: false, trail: [{ x: localX(e), t: e.timeStamp }] }
  }
  const onPointerMove = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (!d || e.pointerId !== d.id) return
    d.trail.push({ x: localX(e), t: e.timeStamp })
    while (d.trail.length > 2 && e.timeStamp - d.trail[0].t > FLICK.window) d.trail.shift()
    const dx = localX(e) - d.startX
    if (!d.moved && Math.abs(dx) < 3) return
    d.moved = true
    pos.set(Math.max(0, Math.min(1, d.startPos + dx / travel)))
  }
  const onPointerUp = (e: PointerEvent<HTMLButtonElement>) => {
    const d = drag.current
    if (d && e.pointerId !== d.id) return
    drag.current = null
    dragging.current = false
    setPressed(false)
    if (!d || disabled || e.type === 'pointercancel') {
      // Volta ao estado atual.
      if (!reduced) animate(pos, on ? 1 : 0, { type: 'spring', stiffness: 600, damping: 34 })
      else pos.set(on ? 1 : 0)
      return
    }
    const first = d.trail[0]
    const span = e.timeStamp - first.t
    const speed = span > 0 && span <= FLICK.window * 2 ? (localX(e) - first.x) / span : 0
    const next = !d.moved ? !on : Math.abs(speed) >= FLICK.speed ? speed > 0 : pos.get() > 0.5
    pointerToggled.current = true
    if (next === on) {
      // Arrastou mas voltou ao mesmo estado: spring de volta.
      if (!reduced) animate(pos, on ? 1 : 0, { type: 'spring', stiffness: 600, damping: 29 })
      else pos.set(on ? 1 : 0)
    }
    setOn(next)
  }

  const pressScale = 1 + Math.max(0, Math.min(0.55, lensScale - 1)) * 0.3
  const control = (
    <>
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={() => {
        // Pointer presses toggle on pointerup; keyboard and label clicks only arrive here.
        if (pointerToggled.current) {
          pointerToggled.current = false
          return
        }
        if (!disabled) setOn(!on)
      }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={onPointerUp}
      className="relative shrink-0 cursor-pointer touch-none rounded-full outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#3291FF] disabled:cursor-not-allowed disabled:opacity-40"
      style={{ width: w, height: h }}
    >
      <span aria-hidden className="absolute inset-0 overflow-hidden rounded-full bg-[#c6c5c9] shadow-[inset_0_1px_3px_rgb(0_0_0/0.15)] dark:bg-[#34353b]">
        <motion.span
          className="absolute inset-0 rounded-full"
          style={{ background: color ?? ACCENT, opacity: fillOpacity }}
        />
      </span>
      <motion.span
        aria-hidden
        className="absolute rounded-full border border-black/[0.04] bg-white shadow-[0_1px_2px_rgb(0_0_0/0.18),0_3px_8px_rgb(0_0_0/0.14)]"
        style={{
          left: PAD * unit,
          top: PAD * unit,
          width: KNOB.w * unit,
          height: KNOB.h * unit,
          x: knobX,
        }}
        animate={{ scale: pressed && !reduced ? pressScale : 1 }}
        transition={{ type: 'spring', stiffness: 700, damping: 31 }}
      />
    </button>
    {name && <input type="checkbox" name={name} checked={on} readOnly className="hidden" tabIndex={-1} aria-hidden />}
    </>
  )

  if (!label) return <span data-theme={theme} className="inline-flex">{control}</span>

  return (
    <div data-theme={theme} className={`inline-flex items-center gap-3 ${labelSide === 'left' ? 'flex-row-reverse' : ''}`}>
      {control}
      <label htmlFor={id} className="relative flex cursor-pointer flex-col select-none">
        <span className="text-[13px] font-medium text-neutral-900 dark:text-white">{label}</span>
        {description && <span className="text-[12px] text-neutral-500">{description}</span>}
      </label>
    </div>
  )
}

export default Switch
