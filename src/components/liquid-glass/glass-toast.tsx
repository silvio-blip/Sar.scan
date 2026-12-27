'use client'

// Fachada leve do glass-toast original da biblioteca Liquid Glass
// (glass-toast-lib.tsx, cópia verbatim de bilalgursen/liquid-glass, só com
// o import do botão apontado para glass-button-lib — o glass-button leve
// do site fica como está). Zerox 2026-12-26: a biblioteca volta só para
// efeitos momentâneos (bolha de notificação com a página a inclinar/
// vibrar via glass-gather, sweep, mãozinha pull); vidro contínuo em
// cards/barra/modais continua fora. A biblioteca (engine WebGL + gather +
// layer + @ui-sdk) carrega em chunk separado, fora do bundle inicial:
// GlassToaster monta quando o chunk chega e toast() chamado antes disso
// fica em fila, pela ordem, e dispara assim que a biblioteca está pronta.

import { Suspense, lazy, useEffect, useState, type ComponentType } from 'react'

import type { GlassToastData, GlassToastProps, GlassToasterProps } from './glass-toast-lib'

export type { GlassToastData, GlassToastProps, GlassToasterProps }

export const HAZE = { x: 40, top: 50, bottom: 40, rampX: 143, rampTop: 120, rampBottom: 0, layers: 4, peak: 2 }
export const ARRIVE = { wait: 0.5, from: 0.8, mass: 1, stiffness: 256, damping: 19.2, haze: 40 }
export const LEAVE = { time: 0.15, blur: 10, scale: 1.03 }

type ToastLib = typeof import('./glass-toast-lib')
type LibToast = ToastLib['toast']

let lib: ToastLib | null = null
let loading: Promise<ToastLib | null> | null = null
let queue: Promise<unknown> = Promise.resolve()

function load(): Promise<ToastLib | null> {
  if (lib) return Promise.resolve(lib)
  loading ??= import('./glass-toast-lib')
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

// Uma mensagem vazia/undefined não é um toast: a biblioteca assume título
// presente e rebentava a ler `.length` de undefined. Sem título nem
// descrição nas opções, descarta em silêncio (dismiss/promise não passam aqui).
function hasContent(args: unknown[]): boolean {
  const [message, options] = args
  if (message !== null && message !== undefined && message !== '') return true
  const opts = (typeof message === 'object' ? message : options) as
    | { title?: unknown; description?: unknown }
    | null
    | undefined
  return opts?.title != null && opts.title !== '' ? true : opts?.description != null && opts.description !== ''
}

function call(method: string | null, args: unknown[]): unknown {
  if (method !== 'dismiss' && method !== 'promise' && method !== 'update' && !hasContent(args)) {
    return undefined
  }
  const invoke = (m: ToastLib): unknown => {
    const fn = method ? (m.toast as unknown as Record<string, unknown>)[method] : m.toast
    // Um toast que rebenta nunca pode rebentar quem o chamou nem envenenar
    // a fila (uma rejeição aqui matava todos os toasts seguintes).
    try {
      return typeof fn === 'function' ? (fn as (...a: unknown[]) => unknown)(...args) : undefined
    } catch {
      return undefined
    }
  }
  if (lib) return invoke(lib)
  queue = queue
    .then(async () => {
      const m = await load()
      if (m) invoke(m)
    })
    .catch(() => {})
  return undefined
}

const base = (...args: unknown[]) => call(null, args)

export const toast: LibToast = Object.assign(base, {
  success: (...args: unknown[]) => call('success', args),
  error: (...args: unknown[]) => call('error', args),
  info: (...args: unknown[]) => call('info', args),
  warning: (...args: unknown[]) => call('warning', args),
  loading: (...args: unknown[]) => call('loading', args),
  promise: (...args: unknown[]) => call('promise', args),
  update: (...args: unknown[]) => call('update', args),
  dismiss: (...args: unknown[]) => call('dismiss', args),
  // A fachada tem de ter a forma completa de um Toaster: quem lê
  // `toast.toasts().length`/`subscribe()` antes do chunk chegar recebia
  // undefined e rebentava. Antes de carregar: lista vazia, e a subscrição
  // liga-se assim que a biblioteca chega (cancelável entretanto).
  toasts: () => {
    try {
      return lib?.toast.toasts() ?? []
    } catch {
      return []
    }
  },
  subscribe: (listener: () => void) => {
    if (lib) {
      try {
        return lib.toast.subscribe(listener)
      } catch {
        return () => {}
      }
    }
    let stop: (() => void) | null = null
    let cancelled = false
    void load().then((m) => {
      if (!m) return
      if (cancelled) return
      try {
        stop = m.toast.subscribe(listener)
      } catch {
        stop = null
      }
    })
    return () => {
      cancelled = true
      try {
        stop?.()
      } catch {
        /* já desligado */
      }
    }
  },
}) as unknown as LibToast

export function GlassToaster(props: GlassToasterProps) {
  // O handler de atalhos da biblioteca (document keydown) lê event.key.length
  // sem guarda: um keydown sintético/sem key (extensões, câmaras virtuais,
  // IME) rebentava com "Cannot read properties of undefined (reading
  // 'length')" a cada tecla. Evento sem key não é tecla: não chega lá.
  useEffect(() => {
    const guard = (e: KeyboardEvent) => {
      if (typeof e.key !== 'string') e.stopImmediatePropagation()
    }
    window.addEventListener('keydown', guard, true)
    return () => window.removeEventListener('keydown', guard, true)
  }, [])
  const [Lib, setLib] = useState<ComponentType<GlassToasterProps> | null>(
    () => lib?.GlassToaster ?? null,
  )
  useEffect(() => {
    if (Lib) return
    let alive = true
    let timerId = 0
    let idleId = 0
    const start = () => {
      if (!alive) return
      void load().then((m) => {
        if (alive && m) setLib(() => m.GlassToaster)
      })
    }
    const w = window as Window & {
      requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number
      cancelIdleCallback?: (id: number) => void
    }
    if (typeof w.requestIdleCallback === 'function') {
      idleId = w.requestIdleCallback(start, { timeout: 2200 })
    } else {
      timerId = window.setTimeout(start, 900)
    }
    return () => {
      alive = false
      if (idleId && typeof w.cancelIdleCallback === 'function') w.cancelIdleCallback(idleId)
      if (timerId) window.clearTimeout(timerId)
    }
  }, [Lib])
  if (!Lib) return null
  // Um `toaster` sem a forma completa (ex.: esta fachada passada por engano,
  // ou um objeto parcial) fazia a biblioteca ler `.length` de undefined em
  // `toaster.toasts()`. Sem toasts()/subscribe() válidos, usa o da página.
  const candidate = props.toaster as { toasts?: unknown; subscribe?: unknown } | undefined
  const toaster =
    candidate && typeof candidate.toasts === 'function' && typeof candidate.subscribe === 'function'
      ? props.toaster
      : undefined
  return <Lib {...props} toaster={toaster} />
}

const LazyGlassToast = lazy(() =>
  import('./glass-toast-lib').then((m) => ({ default: m.GlassToast })),
)
const LazyGlassToastTitle = lazy(() =>
  import('./glass-toast-lib').then((m) => ({ default: m.GlassToastTitle })),
)
const LazyGlassToastDescription = lazy(() =>
  import('./glass-toast-lib').then((m) => ({ default: m.GlassToastDescription })),
)
const LazyGlassToastAction = lazy(() =>
  import('./glass-toast-lib').then((m) => ({ default: m.GlassToastAction })),
)
const LazyGlassToastClose = lazy(() =>
  import('./glass-toast-lib').then((m) => ({ default: m.GlassToastClose })),
)

export function GlassToast(props: GlassToastProps) {
  return (
    <Suspense fallback={null}>
      <LazyGlassToast {...props} />
    </Suspense>
  )
}

export function GlassToastTitle(props: Record<string, unknown>) {
  return (
    <Suspense fallback={null}>
      {(() => { const C = LazyGlassToastTitle as ComponentType<Record<string, unknown>>; return <C {...props} />; })()}
    </Suspense>
  )
}

export function GlassToastDescription(props: Record<string, unknown>) {
  return (
    <Suspense fallback={null}>
      {(() => { const C = LazyGlassToastDescription as ComponentType<Record<string, unknown>>; return <C {...props} />; })()}
    </Suspense>
  )
}

export function GlassToastAction(props: Record<string, unknown>) {
  return (
    <Suspense fallback={null}>
      {(() => { const C = LazyGlassToastAction as ComponentType<Record<string, unknown>>; return <C {...props} />; })()}
    </Suspense>
  )
}

export function GlassToastClose(props: Record<string, unknown>) {
  return (
    <Suspense fallback={null}>
      {(() => { const C = LazyGlassToastClose as ComponentType<Record<string, unknown>>; return <C {...props} />; })()}
    </Suspense>
  )
}

export default GlassToaster
