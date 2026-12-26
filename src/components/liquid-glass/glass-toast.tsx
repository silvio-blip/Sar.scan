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

function call(method: string | null, args: unknown[]): unknown {
  if (lib) {
    const fn = method ? (lib.toast as unknown as Record<string, unknown>)[method] : lib.toast
    return typeof fn === 'function' ? (fn as (...a: unknown[]) => unknown)(...args) : undefined
  }
  queue = queue.then(async () => {
    const m = await load()
    if (!m) return
    const fn = method ? (m.toast as unknown as Record<string, unknown>)[method] : m.toast
    if (typeof fn === 'function') (fn as (...a: unknown[]) => unknown)(...args)
  })
  return undefined
}

const base = (...args: unknown[]) => call(null, args)

export const toast: LibToast = Object.assign(base, {
  success: (...args: unknown[]) => call('success', args),
  error: (...args: unknown[]) => call('error', args),
  info: (...args: unknown[]) => call('info', args),
  warning: (...args: unknown[]) => call('warning', args),
  promise: (...args: unknown[]) => call('promise', args),
  dismiss: (...args: unknown[]) => call('dismiss', args),
}) as unknown as LibToast

export function GlassToaster(props: GlassToasterProps) {
  const [Lib, setLib] = useState<ComponentType<GlassToasterProps> | null>(
    () => lib?.GlassToaster ?? null,
  )
  useEffect(() => {
    if (Lib) return
    let alive = true
    void load().then((m) => {
      if (alive && m) setLib(() => m.GlassToaster)
    })
    return () => {
      alive = false
    }
  }, [Lib])
  if (!Lib) return null
  return <Lib {...props} />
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
