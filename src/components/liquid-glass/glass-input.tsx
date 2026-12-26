'use client'

// GlassInput — campo de texto leve (sem Liquid Glass/WebGL): superfície sólida/
// translúcida, botão de limpar que entra com spring quando há texto, shake
// quando o valor falha a validação. API estável: mesmos exports/props; todas
// as props nativas do <input> passam para o input, mais `value`/`defaultValue`/
// `onValueChange(value, details)`/`controller` como antes. `material="tinted"`
// toma a cor do `bg-*` do className. `surface`/`tint`/`blur`/`optics` são
// aceites por compatibilidade, sem efeito.
//
// GlassInputError — pill de erro sob o campo: entra com spring quando o campo
// falha (submit inválido ou `aria-invalid`), fica `hideAfter` ms e sai para
// cima. Põe-na logo depois do GlassInput (dentro de um `[data-slot="field"]`
// se existir, senão junto ao campo).

import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type InputHTMLAttributes,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
} from 'react'

export type GlassInputSize = 'sm' | 'md' | 'lg'

type GlassMaterial = 'clear' | 'tinted'
type GlassSurface = 'liquid' | 'frosted' | 'hybrid'
/** Aceite por compatibilidade; os valores já não têm efeito. */
type GlassOptics = Record<string, unknown>

export type GlassInputValueChangeReason = 'input-change' | 'clear-press' | 'reset' | 'imperative'

export type GlassInputController = {
  getValue: () => string
  setValue: (value: string, options?: { reason?: GlassInputValueChangeReason; event?: Event }) => boolean
  clear: (options?: { reason?: GlassInputValueChangeReason; event?: Event }) => boolean
  focus: () => void
}

export type GlassInputProps = {
  /** 32, 40 or 48 px tall. Default `md`. */
  size?: GlassInputSize
  /** Inside the field, before the text: an icon, or text such as `https://`. Not part of the value. */
  start?: ReactNode
  /** Inside the field, after the text (before the clear button): an icon, or text such as `.com`. */
  end?: ReactNode
  /** A clear button that appears while there is text. Default `true`. */
  clearable?: boolean
  /** The clear button's accessible name. Write it in the page's language. Default `'Clear'`. */
  clearLabel?: string
  /** Shake from side to side when the value fails its check (a submit, or `aria-invalid`); inside a `[data-slot="field"]` the whole field shakes. Default `true`. */
  shake?: boolean
  /** Look da superfície. Default `clear`; `tinted` toma o `bg-*` do className. */
  material?: GlassMaterial
  /** Aceite por compatibilidade; sem efeito (já não há vidro). */
  surface?: GlassSurface
  /** Aceite por compatibilidade; sem efeito. */
  tint?: number
  /** Aceite por compatibilidade; sem efeito. */
  blur?: number
  /** Aceite por compatibilidade; sem efeito. */
  optics?: GlassOptics
  /** On the field: its width (`w-80`, `w-full`; 18rem by default) and, for tinted, its `bg-*`. */
  className?: string
  /** On the native input inside. */
  inputClassName?: string
  value?: string
  defaultValue?: string
  /** Called when the user changes the value; `details.cancel()` keeps the value as it was. */
  onValueChange?: (
    value: string,
    details: { reason: GlassInputValueChangeReason; event?: Event; cancel: () => void },
  ) => void
  controller?: GlassInputController
} & Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'size' | 'value' | 'defaultValue'>

// Text is 16 px on a phone at every size, or iOS zooms the page in on focus.
const sizes: Record<GlassInputSize, { h: number; pad: number; text: string; icon: string }> = {
  sm: { h: 32, pad: 12, text: 'text-[16px] sm:text-[13px]', icon: '[&_svg]:size-3.5' },
  md: { h: 40, pad: 16, text: 'text-[16px] sm:text-sm', icon: '[&_svg]:size-4' },
  lg: { h: 48, pad: 18, text: 'text-[16px]', icon: '[&_svg]:size-[18px]' },
}

/**
 * The shake of a value that fails its check: these steps of `translateX` (px) in this long (ms),
 * each step on this curve (motion's easeIn). Lué Studio's numbers: do not tune them casually.
 */
export const INPUT_SHAKE = { x: [0, -2, 2, -2, 2, 0], ms: 170, ease: 'cubic-bezier(.42,0,1,1)' }

/**
 * GlassInputError's pill. It comes in from `from` on a spring (motion's `bounce` and
 * `visualDuration`), stays `hideAfter` ms, and goes to `leave` in `leave.ms` on `leave.ease`
 * (motion's easeOut). Lué Studio's numbers: do not tune them casually.
 */
export const INPUT_ERROR = {
  from: { y: 20, scale: 0.9, blur: 4 },
  spring: { bounce: 0.2, visualDuration: 0.17 },
  hideAfter: 2000,
  leave: { y: -20, scale: 1.4, blur: 12, ms: 240, ease: 'cubic-bezier(0,0,.58,1)' },
}

/** motion's spring for `bounce` and `visualDuration`, as a Web Animations `linear()` curve. */
function springCurve({ bounce, visualDuration }: { bounce: number; visualDuration: number }) {
  const omega = (2 * Math.PI) / (visualDuration * 1.2)
  const zeta = Math.min(1, Math.max(0.05, 1 - bounce))
  const damped = omega * Math.sqrt(Math.max(1e-6, 1 - zeta * zeta))
  const left = (t: number) => Math.exp(-zeta * omega * t) * (Math.cos(damped * t) + ((zeta * omega) / damped) * Math.sin(damped * t))
  const seconds = Math.log(1000 * Math.hypot(1, (zeta * omega) / damped)) / (zeta * omega)
  const steps = 48
  const points = Array.from({ length: steps + 1 }, (_, i) => (i === steps ? 1 : 1 - left((seconds * i) / steps)).toFixed(4))
  return { ms: Math.round(seconds * 1000), easing: `linear(${points.join(', ')})` }
}

const reduced = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

const Cross = () => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.25} strokeLinecap="round" aria-hidden className="size-[45%]">
    <path d="M7 7l10 10M17 7 7 17" />
  </svg>
)

export function GlassInput({
  size = 'md',
  start,
  end,
  clearable = true,
  clearLabel = 'Clear',
  shake = true,
  material = 'clear',
  surface: _surface,
  tint: _tint,
  blur: _blur,
  optics: _optics,
  className = '',
  inputClassName = '',
  controller,
  value,
  defaultValue,
  onValueChange,
  onChange,
  disabled,
  readOnly,
  ...rest
}: GlassInputProps) {
  const s = sizes[size]
  const hostRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const [typed, setTyped] = useState(() => (defaultValue ?? '') !== '')
  const filled = value !== undefined ? value !== '' : typed
  const out = clearable && filled && !disabled && !readOnly
  const prevValue = useRef(value ?? defaultValue ?? '')
  if (value !== undefined) prevValue.current = value

  const notify = (next: string, reason: GlassInputValueChangeReason, event?: Event) => {
    let canceled = false
    onValueChange?.(next, { reason, event, cancel: () => { canceled = true } })
    return !canceled
  }
  const notifyRef = useRef(notify)
  notifyRef.current = notify

  const applyValue = (next: string, reason: GlassInputValueChangeReason, event?: Event) => {
    const input = inputRef.current
    if (!input || input.value === next) return false
    const before = input.value
    input.value = next
    if (!notifyRef.current(next, reason, event)) {
      input.value = before
      return false
    }
    prevValue.current = next
    setTyped(next !== '')
    return true
  }
  const applyRef = useRef(applyValue)
  applyRef.current = applyValue

  // Liga o controller externo (criado fora) a este input.
  useEffect(() => {
    if (!controller) return
    controller.getValue = () => inputRef.current?.value ?? ''
    controller.setValue = (next, options) => applyRef.current(next, options?.reason ?? 'imperative', options?.event)
    controller.clear = (options) => applyRef.current('', options?.reason ?? 'clear-press', options?.event)
    controller.focus = () => inputRef.current?.focus()
  }, [controller])

  const handleChange = (event: ChangeEvent<HTMLInputElement>) => {
    const next = event.target.value
    if (!notify(next, 'input-change', event.nativeEvent)) {
      event.target.value = prevValue.current
      return
    }
    prevValue.current = next
    setTyped(next !== '')
    onChange?.(event)
  }

  const clear = (event: MouseEvent<HTMLButtonElement>) => {
    applyValue('', 'clear-press', event.nativeEvent)
    inputRef.current?.focus()
  }

  // Form reset volta ao defaultValue e avisa.
  useEffect(() => {
    const form = inputRef.current?.form
    if (!form) return
    const onReset = () =>
      setTimeout(() => {
        const next = inputRef.current?.value ?? ''
        prevValue.current = next
        setTyped(next !== '')
        notifyRef.current(next, 'reset')
      }, 0)
    form.addEventListener('reset', onReset)
    return () => form.removeEventListener('reset', onReset)
  }, [])

  // Shake quando o valor falha: submit inválido ou aria-invalid a ligar.
  useEffect(() => {
    const host = hostRef.current
    const input = inputRef.current
    const el = host?.closest<HTMLElement>('[data-slot="field"]') ?? host
    if (!el || !input || !shake) return
    let running: Animation | undefined
    const play = () => {
      if (reduced()) return
      if (running?.playState === 'running' && Number(running.currentTime ?? 0) < 60) return
      running?.cancel()
      running = el.animate(
        INPUT_SHAKE.x.map((x) => ({ transform: `translateX(${x}px)`, easing: INPUT_SHAKE.ease })),
        { duration: INPUT_SHAKE.ms },
      )
    }
    let was = input.getAttribute('aria-invalid') === 'true'
    const watch = new MutationObserver(() => {
      const now = input.getAttribute('aria-invalid') === 'true'
      if (now && !was) play()
      was = now
    })
    watch.observe(input, { attributes: true, attributeFilter: ['aria-invalid'] })
    input.addEventListener('invalid', play)
    return () => {
      watch.disconnect()
      input.removeEventListener('invalid', play)
      running?.cancel()
    }
  }, [shake])

  const onHostPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    // Pressionar ícones/texto dentro do campo foca o input.
    if (disabled) return
    const target = event.target as HTMLElement
    if (target === inputRef.current || target.closest('button')) return
    event.preventDefault()
    inputRef.current?.focus()
  }

  const width = /(^|\s)!?(w-|max-w-full)/.test(className) ? '' : 'w-72 max-w-full'
  const hasBg = /(^|\s)!?bg-/.test(className)
  const surfaceClasses =
    material === 'tinted' || hasBg
      ? 'shadow-[inset_0_1px_0_rgb(255_255_255/0.22),0_1px_2px_rgb(0_0_0/0.08)]'
      : 'border border-black/[0.06] bg-white/90 text-neutral-900 shadow-[0_1px_2px_rgb(0_0_0/0.05),0_6px_16px_rgb(0_0_0/0.05)] dark:border-white/10 dark:bg-neutral-900/90 dark:text-white'
  const clearSize = s.h - 12

  return (
    <div
      ref={hostRef}
      data-glass-host=""
      onPointerDown={onHostPointerDown}
      style={{ height: s.h, paddingLeft: s.pad, paddingRight: s.pad }}
      className={`group/glass relative inline-flex shrink-0 cursor-text items-center gap-2 rounded-full transition-[box-shadow,border-color] duration-200 focus-within:border-[#3291FF]/60 focus-within:ring-2 focus-within:ring-[#3291FF]/25 has-[input:disabled]:cursor-not-allowed has-[input:disabled]:opacity-40 has-[input[aria-invalid='true']]:border-red-400/70 ${s.text} ${s.icon} ${width} ${surfaceClasses} ${className}`}
    >
      {start && <span className="flex shrink-0 items-center whitespace-nowrap opacity-60 select-none">{start}</span>}
      <input
        ref={inputRef}
        value={value}
        defaultValue={defaultValue}
        disabled={disabled}
        readOnly={readOnly}
        onChange={handleChange}
        className={`h-full min-w-0 flex-1 bg-transparent font-medium outline-none placeholder:font-normal placeholder:text-current/50 disabled:cursor-not-allowed ${inputClassName}`}
        {...rest}
      />
      {end && <span className="flex shrink-0 items-center whitespace-nowrap opacity-60 select-none">{end}</span>}
      {clearable && (
        <>
          {/* Espaço do botão de limpar, a abrir/fechar com spring-ish. */}
          <span
            aria-hidden
            className="-ml-2 shrink-0 transition-[width] duration-200 ease-[cubic-bezier(.2,.8,.2,1)] motion-reduce:transition-none"
            style={{ width: out ? Math.max(0, clearSize + 6 - s.pad) : 0 }}
          />
          <button
            type="button"
            aria-label={clearLabel}
            aria-hidden={!out || undefined}
            tabIndex={out ? 0 : -1}
            onClick={clear}
            style={{ width: clearSize, height: clearSize, right: 6 }}
            className={`absolute top-1/2 grid -translate-y-1/2 cursor-pointer place-items-center rounded-full bg-black/[0.05] text-neutral-600 transition-[opacity,scale,background-color] duration-200 ease-[cubic-bezier(.2,1.3,.3,1)] outline-none hover:bg-black/[0.09] focus-visible:ring-2 focus-visible:ring-[#3291FF] dark:bg-white/10 dark:text-neutral-300 dark:hover:bg-white/[0.16] ${
              out ? 'scale-100 opacity-100' : 'pointer-events-none scale-50 opacity-0 motion-reduce:scale-100'
            }`}
          >
            <Cross />
          </button>
        </>
      )}
    </div>
  )
}

export type GlassInputErrorProps = {
  /** The message. Write it in the page's language. */
  children: ReactNode
  /** When it shows: a validity flag (`'valueMissing'`, `'typeMismatch'`…), `true` for an error of your own (with `aria-invalid` on the input), or left out for any problem. */
  match?: boolean | 'valueMissing' | 'typeMismatch' | 'patternMismatch' | 'tooLong' | 'tooShort' | 'rangeUnderflow' | 'rangeOverflow' | 'stepMismatch' | 'badInput' | 'customError'
  /** How long the pill stays before it goes up and out, in ms; `0` keeps it while the value is wrong. Default 2000. */
  hideAfter?: number
  /** Called with `true` as a pill comes in and `false` as the last one starts to go. */
  onShownChange?: (shown: boolean) => void
  /** On the pill: its colours, say. */
  className?: string
}

type Pill = { key: number; content: ReactNode; leaving: boolean }

export function GlassInputError({ children, match, hideAfter = INPUT_ERROR.hideAfter, onShownChange, className = '' }: GlassInputErrorProps) {
  const anchor = useRef<HTMLDivElement>(null)
  const [pills, setPills] = useState<Pill[]>([])
  const count = useRef(0)
  const born = useRef(-Infinity)
  const content = useRef(children)
  content.current = children
  const matchRef = useRef(match)
  matchRef.current = match

  const replace = (next?: ReactNode) => {
    if (next !== undefined) born.current = performance.now()
    setPills((before) => [
      ...before.map((p) => (p.leaving ? p : { ...p, leaving: true })),
      ...(next !== undefined ? [{ key: ++count.current, content: next, leaving: false }] : []),
    ])
  }
  const replaceRef = useRef(replace)
  replaceRef.current = replace

  useEffect(() => {
    const field = anchor.current?.closest('[data-slot="field"]')
    const control =
      field?.querySelector<HTMLInputElement>('input, textarea, select') ??
      anchor.current?.parentElement?.querySelector<HTMLInputElement>('input, textarea, select')
    if (!control) return
    const mine = () => {
      const m = matchRef.current
      if (m === undefined) return !control.validity.valid || control.getAttribute('aria-invalid') === 'true'
      if (typeof m === 'string') return control.validity[m]
      return control.getAttribute('aria-invalid') === 'true'
    }
    const failed = () => {
      if (mine() && performance.now() - born.current > 100) replaceRef.current(content.current)
    }
    let was = control.getAttribute('aria-invalid') === 'true'
    const watch = new MutationObserver(() => {
      const now = control.getAttribute('aria-invalid') === 'true'
      if (now && !was) failed()
      if (!now && was) replaceRef.current()
      was = now
    })
    watch.observe(control, { attributes: true, attributeFilter: ['aria-invalid'] })
    control.addEventListener('invalid', failed)
    return () => {
      watch.disconnect()
      control.removeEventListener('invalid', failed)
    }
  }, [])

  const newest = [...pills].reverse().find((p) => !p.leaving)
  useEffect(() => {
    if (!newest || !hideAfter) return
    const id = setTimeout(
      () => setPills((before) => before.map((p) => (p.key === newest.key ? { ...p, leaving: true } : p))),
      hideAfter,
    )
    return () => clearTimeout(id)
  }, [newest, hideAfter])

  const shown = pills.some((p) => !p.leaving)
  const tell = useRef(onShownChange)
  tell.current = onShownChange
  const told = useRef(false)
  useLayoutEffect(() => {
    if (shown === told.current) return
    told.current = shown
    tell.current?.(shown)
  }, [shown])

  return (
    <div ref={anchor} className="relative h-0">
      <span role="alert" className="sr-only">
        {shown ? children : ''}
      </span>
      <div aria-hidden className="pointer-events-none absolute inset-x-0 top-1 z-10 grid justify-items-center">
        {pills.map((p) => (
          <ErrorPill
            key={p.key}
            content={p.content}
            leaving={p.leaving}
            className={className}
            onGone={() => setPills((before) => before.filter((q) => q.key !== p.key))}
          />
        ))}
      </div>
    </div>
  )
}

function ErrorPill({ content, leaving, className, onGone }: { content: ReactNode; leaving: boolean; className: string; onGone: () => void }) {
  const el = useRef<HTMLSpanElement>(null)
  const arrival = useRef<Animation | null>(null)
  const gone = useRef(onGone)
  gone.current = onGone

  useLayoutEffect(() => {
    const node = el.current
    if (!node) return
    const { from, spring } = INPUT_ERROR
    const curve = springCurve(spring)
    arrival.current = reduced()
      ? node.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 150, easing: 'ease-out' })
      : node.animate(
          [
            { opacity: 0, transform: `translateY(${from.y}px) scale(${from.scale})`, filter: `blur(${from.blur}px)` },
            { opacity: 1, transform: 'translateY(0px) scale(1)', filter: 'blur(0px)' },
          ],
          { duration: curve.ms, easing: curve.easing },
        )
  }, [])

  useLayoutEffect(() => {
    const node = el.current
    if (!leaving || !node) return
    const { leave } = INPUT_ERROR
    const coming = arrival.current
    if (coming && coming.playState !== 'finished') coming.commitStyles()
    coming?.cancel()
    const out = reduced()
      ? node.animate([{ opacity: 0 }], { duration: 150, easing: 'ease-out', fill: 'forwards' })
      : node.animate(
          [{ opacity: 0, transform: `translateY(${leave.y}px) scale(${leave.scale})`, filter: `blur(${leave.blur}px)` }],
          { duration: leave.ms, easing: leave.ease, fill: 'forwards' },
        )
    out.onfinish = () => gone.current()
    return () => out.cancel()
  }, [leaving])

  return (
    <span
      ref={el}
      className={`[grid-area:1/1] rounded-full border border-red-500/10 bg-[#FDECEC] px-3.5 py-1.5 text-sm leading-5 tracking-[0.02em] whitespace-nowrap text-[#A12D39] shadow-sm dark:border-white/10 dark:bg-[#3A1D22] dark:text-[#FFA3AC] ${className}`}
    >
      {content}
    </span>
  )
}

export default GlassInput
