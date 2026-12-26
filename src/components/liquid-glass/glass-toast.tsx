'use client'

// GlassToast — news that arrives on the page, on a light solid surface.
// Toasts pile up behind the newest one; press the pile (or focus into it)
// and it opens into a list under a header (show less / clear). Each toast
// is swiped away, closed from its corner, or leaves by itself. Own queue +
// CSS/WAAPI animation only: no WebGL, no backdrop blur, no page lean.
// `gather`/`tint`/`blur`/`optics` are accepted and ignored.
//
//   <GlassToaster />                                   // once, near the root
//   toast('Event created')                             // from anywhere
//   toast.success('Changes saved', { description: 'Friday at 10:00' })
//   toast('Message archived', { action: { label: 'Undo', onAction: restore } })
//   toast.promise(save(), { loading: 'Saving…', success: 'Saved', error: 'Could not save' })

import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'

import type { GlassOptics } from './glass-popup'

export type GlassToastType = 'default' | 'success' | 'error' | 'info' | 'warning' | 'loading'
export type GlassToastDismissReason = 'timeout' | 'close-press' | 'swipe' | 'escape-key' | 'action' | 'imperative'

export type GlassToastAction<Content = ReactNode> = {
  label: Content
  onAction?: (event: Event | undefined, details: { source: string }) => unknown
  href?: string
  dismiss?: boolean
}
export type GlassToastCancel<Content = ReactNode> = {
  label: Content
  onCancel?: (event: Event | undefined, details: { source: string }) => void
  /** Alias some callers use for `onCancel`. */
  onAction?: (event: Event | undefined, details: { source: string }) => void
}

export type GlassToastOptions<Content = ReactNode> = {
  id?: string
  title?: Content
  description?: Content
  type?: GlassToastType
  duration?: number
  priority?: 'polite' | 'assertive'
  action?: GlassToastAction<Content>
  cancel?: GlassToastCancel<Content>
  dismissible?: boolean
  data?: unknown
  onDismiss?: (details: { reason: GlassToastDismissReason; cancel: () => void }) => void
}

export type GlassToastData<Content = ReactNode> = Omit<
  GlassToastOptions<Content>,
  'id' | 'type' | 'duration' | 'priority'
> & {
  id: string
  type: GlassToastType
  duration: number
  priority: 'polite' | 'assertive'
  version: number
  order: number
}

type Entry = { data: GlassToastData; leaving: boolean; reason?: GlassToastDismissReason }

export type GlassToaster = {
  (message: ReactNode | GlassToastOptions, options?: GlassToastOptions): string
  success: (message: ReactNode | GlassToastOptions, options?: GlassToastOptions) => string
  error: (message: ReactNode | GlassToastOptions, options?: GlassToastOptions) => string
  info: (message: ReactNode | GlassToastOptions, options?: GlassToastOptions) => string
  warning: (message: ReactNode | GlassToastOptions, options?: GlassToastOptions) => string
  loading: (message: ReactNode | GlassToastOptions, options?: GlassToastOptions) => string
  promise: <Value>(
    promise: Promise<Value> | (() => Promise<Value>),
    messages: {
      loading: ReactNode | GlassToastOptions
      success?: ReactNode | GlassToastOptions | ((value: Value) => ReactNode | GlassToastOptions)
      error?: ReactNode | GlassToastOptions | ((error: unknown) => ReactNode | GlassToastOptions)
    },
    options?: GlassToastOptions,
  ) => string
  update: (id: string, options: ReactNode | GlassToastOptions) => boolean
  dismiss: (id?: string) => void
  toasts: () => readonly GlassToastData[]
  subscribe: (listener: () => void) => () => void
}

const LEAVE_MS = 240
let sequence = 0

function createStore(defaultDuration: number) {
  let entries: Entry[] = []
  const listeners = new Set<() => void>()
  const emit = () => listeners.forEach((listener) => listener())

  const remove = (id: string) => {
    entries = entries.filter((entry) => entry.data.id !== id)
    emit()
  }
  const dismiss = (id?: string, reason: GlassToastDismissReason = 'imperative') => {
    let changed = false
    for (const entry of entries) {
      if (id !== undefined && entry.data.id !== id) continue
      if (entry.leaving) continue
      let cancelled = false
      entry.data.onDismiss?.({ reason, cancel: () => (cancelled = true) })
      if (cancelled) continue
      entry.leaving = true
      entry.reason = reason
      changed = true
      setTimeout(() => remove(entry.data.id), LEAVE_MS)
    }
    if (changed) emit()
  }
  const upsert = (options: GlassToastOptions): string => {
    const id = options.id ?? `toast-${++sequence}`
    const type = options.type ?? 'default'
    const existing = entries.find((entry) => entry.data.id === id)
    const data: GlassToastData = {
      ...existing?.data,
      ...options,
      id,
      type,
      duration: options.duration ?? (type === 'loading' ? Infinity : defaultDuration),
      priority: options.priority ?? (type === 'error' ? 'assertive' : 'polite'),
      version: (existing?.data.version ?? 0) + 1,
      order: existing?.data.order ?? ++sequence,
    }
    if (existing) {
      existing.data = data
      existing.leaving = false
    } else {
      entries = [{ data, leaving: false }, ...entries]
    }
    emit()
    return id
  }
  const show = (type: GlassToastType | undefined) =>
    (message: ReactNode | GlassToastOptions, options?: GlassToastOptions): string => {
      const base: GlassToastOptions =
        message !== null && typeof message === 'object' && !('$$typeof' in (message as object)) && !Array.isArray(message)
          ? (message as GlassToastOptions)
          : { title: message as ReactNode }
      return upsert({ ...base, ...options, type: options?.type ?? base.type ?? type })
    }

  const toaster = Object.assign(show(undefined), {
    success: show('success'),
    error: show('error'),
    info: show('info'),
    warning: show('warning'),
    loading: show('loading'),
    promise<Value>(
      promise: Promise<Value> | (() => Promise<Value>),
      messages: Parameters<GlassToaster['promise']>[1],
      options?: GlassToastOptions,
    ): string {
      const id = show('loading')(messages.loading as ReactNode, options)
      const settle = (kind: 'success' | 'error', value: unknown) => {
        if (!entries.some((entry) => entry.data.id === id && !entry.leaving)) return
        const message = messages[kind]
        if (message === undefined) return dismiss(id, 'imperative')
        const resolved = typeof message === 'function' ? (message as (v: unknown) => ReactNode | GlassToastOptions)(value) : message
        show(kind)(resolved as ReactNode, { ...options, id })
      }
      const run = typeof promise === 'function' ? (promise as () => Promise<Value>)() : promise
      Promise.resolve(run).then(
        (value) => settle('success', value),
        (error) => settle('error', error),
      )
      return id
    },
    update(id: string, options: ReactNode | GlassToastOptions): boolean {
      if (!entries.some((entry) => entry.data.id === id)) return false
      show(undefined)(options as ReactNode, { id })
      return true
    },
    dismiss: (id?: string) => dismiss(id),
    toasts: () => entries.filter((entry) => !entry.leaving).map((entry) => entry.data),
    subscribe(listener: () => void) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    // Internal: the region reads entries (leaving ones included) and closes with a reason.
    _entries: () => entries,
    _dismiss: dismiss,
  })
  return toaster as GlassToaster & { _entries: () => Entry[]; _dismiss: typeof dismiss }
}

export function createToaster(options?: { duration?: number }): GlassToaster {
  return createStore(options?.duration ?? 5000)
}

/** The shared toaster: `toast('Saved')`, `toast.success(...)`, `toast.promise(...)`. */
export const toast: GlassToaster = createStore(5000)

export type GlassToasterProps = {
  children?: (toast: GlassToastData, item: { toast: GlassToastData; index: number; leaving: boolean }) => ReactNode
  gather?: boolean
  offset?: number
  title?: ReactNode
  labels?: { less?: string; clear?: string }
  tint?: number
  blur?: number
  optics?: GlassOptics
  className?: string
  toaster?: GlassToaster
  side?: 'top' | 'bottom'
  align?: 'start' | 'center' | 'end'
  maxVisible?: number
  expanded?: boolean
  shortcut?: string | null
  pendingAnnouncement?: string
  container?: HTMLElement | null
  'aria-label'?: string
}

export type GlassToastProps = {
  children?: ReactNode
  icon?: ReactNode
  className?: string
} & Omit<HTMLAttributes<HTMLLIElement>, 'children' | 'className'>

/** Kept for compatibility with the old tuning constants. */
export const HAZE = { x: 40, top: 50, bottom: 40, rampX: 143, rampTop: 120, rampBottom: 0, layers: 4, peak: 2 }
export const ARRIVE = { wait: 0.5, from: 0.8, mass: 1, stiffness: 256, damping: 19.2, haze: 40 }
export const LEAVE = { time: 0.15, blur: 10, scale: 1.03 }

const GAP = 10
const HEAD = 54

type ToastContextValue = {
  entry: Entry
  close: (reason: GlassToastDismissReason) => void
}
const ToastContext = createContext<ToastContextValue | null>(null)

const ICONS: Record<GlassToastType, ReactNode> = {
  default: null,
  success: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="size-5 text-emerald-600" aria-hidden>
      <path d="M20 6 9 17l-5-5" />
    </svg>
  ),
  error: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="size-5 text-red-600" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 8v5M12 16.5v.5" />
    </svg>
  ),
  info: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="size-5 text-sky-600" aria-hidden>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 7.5V8" />
    </svg>
  ),
  warning: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="size-5 text-amber-600" aria-hidden>
      <path d="M12 4 2.5 20h19L12 4Z" />
      <path d="M12 10v4M12 17v.5" />
    </svg>
  ),
  loading: (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="size-5 animate-spin text-neutral-500" aria-hidden>
      <path d="M21 12a9 9 0 1 1-6.22-8.56" />
    </svg>
  ),
}

const TOAST_CSS = `
@keyframes glass-toast-in{from{opacity:0;transform:translateY(-14px) scale(.92)}60%{opacity:1;transform:translateY(2px) scale(1.015)}to{opacity:1;transform:translateY(0) scale(1)}}
[data-glass-toast]{animation:glass-toast-in .42s cubic-bezier(.22,1,.36,1) both;transition:transform .38s cubic-bezier(.22,1,.36,1),opacity .24s ease}
[data-glass-toast][data-ending-style]{opacity:0;transform:translateY(-8px) scale(.96)}
@media (prefers-reduced-motion:reduce){[data-glass-toast]{animation:none;transition:opacity .15s ease}}
`

export function GlassToaster({
  children,
  gather: _gather = true,
  offset = 16,
  title,
  labels,
  tint: _tint,
  blur: _blur,
  optics: _optics,
  className = '',
  side = 'top',
  align = 'end',
  expanded = false,
  toaster,
  maxVisible = 3,
  shortcut = 'F6',
  pendingAnnouncement: _pendingAnnouncement,
  container,
  'aria-label': ariaLabel,
}: GlassToasterProps) {
  const store = (toaster ?? toast) as ReturnType<typeof createStore>
  const entries = useSyncExternalStore(store.subscribe, store._entries, store._entries)
  const [listed, setListed] = useState(false)
  const [hovered, setHovered] = useState(false)
  const regionRef = useRef<HTMLElement>(null)
  const timers = useRef(new Map<string, { id: number; left: number; started: number }>())
  const paused = hovered || listed || expanded

  const visible = entries.slice(0, Math.max(1, maxVisible))
  const staying = visible.filter((entry) => !entry.leaving).length
  const open = expanded || (listed && staying > 1)

  useEffect(() => {
    if (staying < 2) setListed(false)
  }, [staying])

  // Auto-dismiss timers, paused while the stack is hovered/open.
  useEffect(() => {
    const map = timers.current
    for (const entry of entries) {
      const { id, duration, version } = entry.data
      const key = `${id}:${version}`
      if (entry.leaving || !Number.isFinite(duration)) continue
      if (paused) {
        const timer = map.get(key)
        if (timer) {
          window.clearTimeout(timer.id)
          timer.left = Math.max(0, timer.left - (performance.now() - timer.started))
          timer.id = 0
        }
        continue
      }
      const existing = map.get(key)
      if (existing?.id) continue
      const left = existing?.left ?? duration
      const timerId = window.setTimeout(() => store._dismiss(id, 'timeout'), left)
      map.set(key, { id: timerId, left, started: performance.now() })
    }
    for (const [key, timer] of map) {
      const [id, version] = key.split(':')
      if (!entries.some((entry) => entry.data.id === id && String(entry.data.version) === version && !entry.leaving)) {
        window.clearTimeout(timer.id)
        map.delete(key)
      }
    }
  }, [entries, paused, store])

  useEffect(() => {
    if (!shortcut) return
    const onKey = (event: KeyboardEvent) => {
      const wanted = shortcut.toLowerCase()
      const pressed = `${event.altKey ? 'alt+' : ''}${event.key.toLowerCase()}`
      if (pressed !== wanted) return
      const region = regionRef.current
      if (!region) return
      event.preventDefault()
      if (region.contains(document.activeElement)) {
        ;(document.activeElement as HTMLElement)?.blur()
      } else {
        region.querySelector<HTMLElement>('button, a[href]')?.focus()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [shortcut])

  const edge = `${Math.max(0, offset)}px`
  const place: CSSProperties = {
    position: 'fixed',
    zIndex: 2147482000,
    [side]: side === 'top' ? `calc(env(safe-area-inset-top, 0px) + ${edge})` : `calc(var(--keyboard-inset, 0px) + env(safe-area-inset-bottom, 0px) + ${edge})`,
    ...(align === 'center'
      ? { left: '50%', translate: '-50% 0' }
      : align === 'start'
        ? { insetInlineStart: `calc(env(safe-area-inset-left, 0px) + ${edge})` }
        : { insetInlineEnd: `calc(env(safe-area-inset-right, 0px) + ${edge})` }),
  } as CSSProperties

  const down = useRef({ x: 0, y: 0 })
  const press = (event: React.MouseEvent<HTMLElement>) => {
    if (open || staying < 2) return
    if ((event.target as Element).closest('button, a, input, textarea, select')) return
    if (Math.hypot(event.clientX - down.current.x, event.clientY - down.current.y) > 6) return
    setListed(true)
  }

  const region = (
    <section
      ref={regionRef}
      aria-label={ariaLabel ?? 'Notifications'}
      data-glass-skip=""
      data-listed={open ? '' : undefined}
      style={place}
      onPointerDown={(event) => (down.current = { x: event.clientX, y: event.clientY })}
      onClick={press}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      onFocus={() => staying > 1 && setListed(true)}
      className={`m-0 w-[min(22.5rem,calc(100vw-2rem))] overflow-visible border-0 bg-transparent p-0 text-inherit [-webkit-tap-highlight-color:transparent] ${className}`}
    >
      <style href="glass-toast" precedence="default">
        {TOAST_CSS}
      </style>
      {open && staying > 1 && (
        <div
          className="mb-2.5 flex h-11 items-center gap-2 px-1"
          style={{ animation: 'glass-toast-in .3s cubic-bezier(.22,1,.36,1) both' }}
        >
          {title ? <div className="min-w-0 flex-1 truncate text-sm font-semibold">{title}</div> : <div className="flex-1" />}
          {!expanded && (
            <button
              type="button"
              onClick={() => setListed(false)}
              className="h-9 shrink-0 cursor-pointer rounded-full bg-white px-4 text-sm font-semibold text-neutral-900 shadow-[0_6px_20px_rgba(0,0,0,0.12)] ring-1 ring-inset ring-black/[0.06] transition-transform active:scale-[0.96] dark:bg-neutral-900 dark:text-white dark:ring-white/10"
            >
              {labels?.less ?? 'Show less'}
            </button>
          )}
          <button
            type="button"
            onClick={() => store.dismiss()}
            className="h-9 shrink-0 cursor-pointer rounded-full bg-white px-4 text-sm font-semibold text-neutral-900 shadow-[0_6px_20px_rgba(0,0,0,0.12)] ring-1 ring-inset ring-black/[0.06] transition-transform active:scale-[0.96] dark:bg-neutral-900 dark:text-white dark:ring-white/10"
          >
            {labels?.clear ?? 'Clear'}
          </button>
        </div>
      )}
      <ol className="relative m-0 list-none p-0" aria-live="polite">
        {visible.map((entry, index) => {
          const item = { toast: entry.data, index, leaving: entry.leaving }
          const behind = !open && index > 0
          return (
            <ToastContext.Provider
              key={entry.data.id}
              value={{ entry, close: (reason) => store._dismiss(entry.data.id, reason) }}
            >
              <div
                style={
                  open
                    ? { marginTop: index ? GAP : 0 }
                    : {
                        position: index ? 'absolute' : 'relative',
                        insetInline: 0,
                        top: side === 'top' ? index * 10 : undefined,
                        bottom: side === 'bottom' ? index * 10 : undefined,
                        transform: behind ? `scale(${1 - index * 0.05})` : undefined,
                        zIndex: visible.length - index,
                        pointerEvents: behind ? 'none' : undefined,
                      }
                }
              >
                {children ? (
                  children(entry.data, item)
                ) : (
                  <GlassToast>
                    <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-0.5">
                      <GlassToastTitle />
                      <GlassToastDescription />
                    </div>
                    {entry.data.cancel && (
                      <GlassToastClose action={entry.data.cancel.onCancel ?? entry.data.cancel.onAction}>{entry.data.cancel.label}</GlassToastClose>
                    )}
                    <GlassToastAction />
                  </GlassToast>
                )}
              </div>
            </ToastContext.Provider>
          )
        })}
      </ol>
    </section>
  )
  return container ? createPortal(region, container) : region
}

export function GlassToast({ children, icon, className = '', ...rest }: GlassToastProps) {
  const ctx = useContext(ToastContext)
  const entry = ctx?.entry
  const drag = useRef<{ id: number; x: number; y: number; moved: boolean } | null>(null)
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  if (!entry) return null
  const { data } = entry
  const shownIcon = icon === undefined ? ICONS[data.type] : icon

  const onPointerDown = (event: ReactPointerEvent<HTMLLIElement>) => {
    if (data.dismissible === false) return
    if ((event.target as Element).closest('button, a, input, textarea, select')) return
    drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, moved: false }
  }
  const onPointerMove = (event: ReactPointerEvent<HTMLLIElement>) => {
    const d = drag.current
    if (!d || d.id !== event.pointerId) return
    const dx = event.clientX - d.x
    const dy = event.clientY - d.y
    if (Math.hypot(dx, dy) > 4) d.moved = true
    if (d.moved) setOffset({ x: dx, y: Math.min(0, dy) })
  }
  const endDrag = () => {
    const d = drag.current
    drag.current = null
    if (d?.moved && (Math.abs(offset.x) > 72 || offset.y < -56)) ctx?.close('swipe')
    setOffset({ x: 0, y: 0 })
  }

  return (
    <li
      data-glass-toast=""
      data-type={data.type}
      data-ending-style={entry.leaving ? '' : undefined}
      role={data.priority === 'assertive' ? 'alert' : 'status'}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      style={
        offset.x || offset.y
          ? { transform: `translate3d(${offset.x}px,${offset.y}px,0)`, transition: 'none', touchAction: 'pan-y' }
          : { touchAction: 'pan-y' }
      }
      className={`relative flex items-center gap-3 rounded-[22px] bg-white px-4 py-3 text-neutral-900 shadow-[0_16px_44px_rgba(0,0,0,0.16)] ring-1 ring-inset ring-black/[0.06] select-none dark:bg-neutral-900 dark:text-white dark:ring-white/10 ${className}`}
      {...rest}
    >
      {shownIcon ? <span className="shrink-0">{shownIcon}</span> : null}
      {children ?? (
        <div className="flex min-w-0 flex-1 flex-col gap-0.5 py-0.5">
          <GlassToastTitle />
          <GlassToastDescription />
        </div>
      )}
      {data.dismissible !== false && (
        <button
          type="button"
          aria-label="Close"
          onClick={() => ctx?.close('close-press')}
          className="absolute top-1.5 right-1.5 flex size-6 shrink-0 cursor-pointer items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-black/[0.05] hover:text-neutral-700 dark:hover:bg-white/10 dark:hover:text-white"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" className="size-3.5" aria-hidden>
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      )}
    </li>
  )
}

export function GlassToastTitle({ className = '', children, ...rest }: { className?: string } & HTMLAttributes<HTMLDivElement>) {
  const ctx = useContext(ToastContext)
  const title = children ?? ctx?.entry.data.title
  if (title === undefined || title === null) return null
  return (
    <div className={`text-[15px] leading-snug font-semibold ${className}`} {...rest}>
      {title}
    </div>
  )
}

export function GlassToastDescription({ className = '', children, ...rest }: { className?: string } & HTMLAttributes<HTMLDivElement>) {
  const ctx = useContext(ToastContext)
  const description = children ?? ctx?.entry.data.description
  if (description === undefined || description === null) return null
  return (
    <div className={`text-sm leading-snug text-neutral-500 dark:text-neutral-400 ${className}`} {...rest}>
      {description}
    </div>
  )
}

export function GlassToastAction({
  className = '',
  children,
  onClick,
  ...rest
}: { className?: string } & ButtonHTMLAttributes<HTMLButtonElement>) {
  const ctx = useContext(ToastContext)
  const action = ctx?.entry.data.action
  if (!action && !children) return null
  const classes = `h-9 shrink-0 cursor-pointer rounded-full bg-neutral-900 px-4 text-sm font-semibold text-white transition-transform active:scale-[0.96] dark:bg-white dark:text-neutral-900 ${className}`
  if (action?.href) {
    return (
      <a href={action.href} className={`inline-flex items-center ${classes}`}>
        {children ?? action.label}
      </a>
    )
  }
  return (
    <button
      type="button"
      className={classes}
      onClick={(event) => {
        onClick?.(event)
        const out = action?.onAction?.(event.nativeEvent, { source: 'action' })
        const done = () => {
          if (action?.dismiss !== false) ctx?.close('action')
        }
        if (out && typeof (out as Promise<unknown>).then === 'function') {
          ;(out as Promise<unknown>).then(done, () => undefined)
        } else done()
      }}
      {...rest}
    >
      {children ?? action?.label}
    </button>
  )
}

export function GlassToastClose({
  className = '',
  children,
  action,
  onClick,
  ...rest
}: {
  className?: string
  action?: (event: Event | undefined, details: { source: string }) => void
} & ButtonHTMLAttributes<HTMLButtonElement>) {
  const ctx = useContext(ToastContext)
  return (
    <button
      type="button"
      className={`h-9 shrink-0 cursor-pointer rounded-full px-3 text-sm font-semibold text-neutral-500 transition-colors hover:bg-black/[0.05] hover:text-neutral-800 dark:text-neutral-400 dark:hover:bg-white/10 dark:hover:text-white ${className}`}
      onClick={(event) => {
        onClick?.(event)
        action?.(event.nativeEvent, { source: 'close' })
        ctx?.close('close-press')
      }}
      {...rest}
    >
      {children ?? 'Close'}
    </button>
  )
}

export default GlassToaster
