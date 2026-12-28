'use client'

// GlassButton — botão leve (sem Liquid Glass/WebGL): superfície sólida/translúcida,
// escala ao pressionar, ligeiro "pull" ao arrastar e troca de label animada.
// API estável: mesmos exports/props de antes. `material="tinted"` toma a cor das
// classes `bg-*`/`text-*` do className; `clear` é branco translúcido (escuro em
// dark). `surface`/`tint`/`tempo` são aceites por compatibilidade — `tempo` só
// muda a duração da troca de label; `surface`/`tint` já não têm efeito visual.
// Devolver uma Promise de `onClick` mantém o botão pendente (aria-busy,
// aria-disabled, sem segundo clique) até ela assentar, como antes.

import {
  Children,
  cloneElement,
  isValidElement,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type MouseEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
  type Ref,
} from 'react'

export type GlassButtonSize = 'sm' | 'md' | 'lg' | 'xl'

type GlassMaterial = 'clear' | 'tinted'
type GlassSurface = 'liquid' | 'frosted' | 'hybrid'
type GlassTempo = 'default' | 'quick'

export type GlassButtonProps = {
  children?: ReactNode
  /** Look da superfície. Default `clear`. */
  material?: GlassMaterial
  /** Aceite por compatibilidade; sem efeito (já não há vidro). */
  surface?: GlassSurface
  size?: GlassButtonSize
  /** Um ícone (ex.: um ícone lucide). */
  icon?: ReactNode
  iconPosition?: 'start' | 'end'
  /** Aceite por compatibilidade; sem efeito (já não há vidro). */
  tint?: number
  /** Pressionar e arrastar: o botão segue um pouco o ponteiro e volta com spring. Default `true`. */
  pull?: boolean
  /** Põe o estilo/comportamento no único filho (ex.: um `<Link>`) em vez de um `<button>`. */
  asChild?: boolean
  /** `quick`: a troca de label/ícone dura 250 ms em vez de ~400. */
  tempo?: GlassTempo
  className?: string
  disabled?: boolean
  /** Desativado mas focável (aria-disabled em vez do atributo nativo); cliques não fazem nada. */
  focusableWhenDisabled?: boolean
  type?: 'button' | 'submit' | 'reset'
  /** O que leitores de ecrã ouvem se o clique ficar pendente mais de 1 s. Default `'Loading'`. */
  pendingAnnouncement?: string
  onClick?: (event: MouseEvent<HTMLElement>, details: { source: string }) => unknown
  ref?: Ref<HTMLButtonElement>
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className' | 'onClick' | 'type' | 'disabled'>

const sizes: Record<GlassButtonSize, string> = {
  sm: 'h-8 gap-1.5 px-4 text-[13px] [&_svg]:size-3.5',
  md: 'h-10 gap-2 px-5 text-sm [&_svg]:size-4',
  lg: 'h-12 gap-2 px-6 text-[15px] [&_svg]:size-[18px]',
  xl: 'h-16 gap-2.5 px-8 text-lg [&_svg]:size-5',
}

const reducedMotion = () =>
  typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches

/** Chave estável do conteúdo, para animar só quando o label/ícone muda mesmo. */
function swapKey(node: ReactNode): string {
  if (node === null || node === undefined || typeof node === 'boolean') return 'empty'
  if (typeof node === 'string' || typeof node === 'number') return `text:${node}`
  if (Array.isArray(node)) return node.map(swapKey).join('|')
  if (isValidElement(node)) {
    const props = node.props as { children?: ReactNode; className?: string }
    const type =
      typeof node.type === 'string'
        ? node.type
        : ((node.type as { displayName?: string; name?: string })?.displayName ??
          (node.type as { name?: string })?.name ??
          'el')
    return `${type}:${props.className ?? ''}:${swapKey(props.children)}`
  }
  return 'node'
}

/** Label/ícone que muda entra com fade + subida curta (antes: GlassSwap). */
function Swap({ children, tempo }: { children: ReactNode; tempo?: GlassTempo }) {
  const ref = useRef<HTMLSpanElement>(null)
  const first = useRef(true)
  const key = swapKey(children)
  useEffect(() => {
    if (first.current) {
      first.current = false
      return
    }
    const el = ref.current
    if (!el || reducedMotion()) return
    el.animate(
      [
        { opacity: 0, transform: 'translateY(4px) scale(0.96)' },
        { opacity: 1, transform: 'translateY(0) scale(1)' },
      ],
      { duration: tempo === 'quick' ? 200 : 320, easing: 'cubic-bezier(.2,.8,.2,1)' },
    )
  }, [key, tempo])
  if (children === null || children === undefined || children === '') return null
  return (
    <span ref={ref} className="inline-flex min-w-0 items-center gap-[inherit]">
      {children}
    </span>
  )
}

export function GlassButton({
  children,
  material = 'clear',
  surface = 'frosted',
  size = 'md',
  icon,
  iconPosition = 'end',
  tint: _tint,
  pull = true,
  asChild = false,
  tempo,
  className = '',
  type = 'button',
  disabled = false,
  focusableWhenDisabled = false,
  pendingAnnouncement = 'Loading',
  onClick,
  ref,
  onPointerDown,
  onPointerMove,
  onPointerUp,
  onPointerCancel,
  style,
  ...rest
}: GlassButtonProps) {
  const [pending, setPending] = useState(false)
  const [announce, setAnnounce] = useState(false)
  const pendingRef = useRef(false)
  const pressAnimRef = useRef<Animation | null>(null)
  const drag = useRef<{ id: number; x: number; y: number; el: HTMLElement } | null>(null)

  useEffect(() => {
    if (!pending) {
      setAnnounce(false)
      return
    }
    const id = setTimeout(() => setAnnounce(true), 1000)
    return () => clearTimeout(id)
  }, [pending])

  const inert = disabled || pending

  const handleClick = (event: MouseEvent<HTMLElement>) => {
    if (inert) {
      event.preventDefault()
      event.stopPropagation()
      return
    }
    const source = event.detail === 0 ? 'keyboard' : 'mouse'
    let result: unknown
    try {
      // asChild: o onClick do próprio filho (ex.: Link) também corre.
      if (asChild) {
        const childOnClick = (Children.only(children) as ReactElement<{ onClick?: (e: MouseEvent<HTMLElement>) => unknown }>).props.onClick
        result = childOnClick?.(event)
      }
      if (onClick) result = onClick(event, { source })
    } catch (err) {
      console.error('[GlassButton] onClick error:', err)
      return
    }
    if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
      pendingRef.current = true
      setPending(true)
      const done = () => {
        pendingRef.current = false
        setPending(false)
      }
      ;(result as PromiseLike<unknown>).then(done, done)
    }
  }

  // Pull leve: segue o ponteiro a 35% (máx. 10px) e volta com overshoot.
  const handlePointerDown = (event: PointerEvent<HTMLElement>) => {
    onPointerDown?.(event as PointerEvent<HTMLButtonElement>)
    if (inert || event.button !== 0 || reducedMotion()) return
    if (pull) {
      drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY, el: event.currentTarget }
    }
    const el = event.currentTarget
    pressAnimRef.current?.cancel()
    pressAnimRef.current = el.animate(
      [
        { transform: 'scale3d(1, 1, 1)' },
        { transform: 'scale3d(1.032, 0.94, 1)', offset: 0.42 },
        { transform: 'scale3d(0.985, 1.018, 1)', offset: 0.78 },
        { transform: 'scale3d(1, 1, 1)' },
      ],
      { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    )
  }
  const handlePointerMove = (event: PointerEvent<HTMLElement>) => {
    onPointerMove?.(event as PointerEvent<HTMLButtonElement>)
    const d = drag.current
    if (!d || event.pointerId !== d.id) return
    const clamp = (v: number) => Math.max(-10, Math.min(10, v))
    const dx = clamp((event.clientX - d.x) * 0.35)
    const dy = clamp((event.clientY - d.y) * 0.35)
    if (dx || dy) {
      d.el.style.transition = 'none'
      d.el.style.transform = `translate(${dx}px, ${dy}px)`
    }
  }
  const endPull = (event: PointerEvent<HTMLElement>) => {
    const d = drag.current
    if (d && event.pointerId === d.id) {
      drag.current = null
      d.el.style.transition = 'transform 360ms cubic-bezier(.2,1.4,.3,1)'
      d.el.style.transform = ''
    }
  }
  const handlePointerUp = (event: PointerEvent<HTMLElement>) => {
    onPointerUp?.(event as PointerEvent<HTMLButtonElement>)
    endPull(event)
  }
  const handlePointerCancel = (event: PointerEvent<HTMLElement>) => {
    onPointerCancel?.(event as PointerEvent<HTMLButtonElement>)
    endPull(event)
  }

  // Pill, salvo se trouxer os seus cantos; cor própria (bg-*/text-*) manda na superfície.
  const own = asChild
    ? `${(Children.only(children) as ReactElement<{ className?: string }>).props.className ?? ''} ${className}`
    : className
  const corners = /(^|\s)!?rounded-/.test(own) ? '' : 'rounded-full'
  const hasBg = /(^|\s)!?bg-/.test(own)
  const ownNoTextSize = own.replace(/text-\[[\d.]+(px|rem|em)\]/g, '')
  const hasTextColor =
    /(^|\s)!?text-(white|black|transparent|current|neutral|primary|secondary|accent|destructive|muted|foreground|background|emerald|red|green|blue|amber|rose|orange|yellow|lime|teal|cyan|sky|indigo|violet|purple|pink|gray|zinc|stone|slate|\[)/.test(
      ownNoTextSize,
    )
  const liquid = surface === 'liquid' || surface === 'hybrid'
  const surfaceClasses =
    material === 'tinted' || hasBg
      ? `${liquid ? 'backdrop-blur-sm ' : ''}shadow-[inset_0_1px_0_rgb(255_255_255/0.30),inset_0_-8px_14px_-10px_rgb(0_0_0/0.24),0_6px_18px_rgb(0_0_0/0.12)] hover:brightness-[1.04] active:brightness-95`
      : `border border-white/60 ${liquid ? 'bg-white/86 backdrop-blur-sm' : 'bg-white/90'} shadow-[inset_0_1px_0_rgb(255_255_255/0.92),inset_0_-8px_14px_-10px_rgb(0_0_0/0.14),0_6px_18px_rgb(0_0_0/0.08)] hover:bg-white/95 dark:border-white/15 dark:bg-white/12 dark:hover:bg-white/[0.18]`
  const textClasses = hasTextColor ? '' : 'text-neutral-900 dark:text-white'
  const classes = `inline-flex shrink-0 cursor-pointer touch-manipulation items-center justify-center ${corners} font-semibold whitespace-nowrap select-none outline-none transition-[transform,scale,filter,background-color,opacity] duration-200 ease-[cubic-bezier(.22,1.32,.36,1)] motion-safe:hover:scale-[1.02] motion-safe:active:scale-[0.955] focus-visible:ring-2 focus-visible:ring-[#3291FF] focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:scale-100 aria-disabled:cursor-not-allowed aria-disabled:opacity-40 aria-disabled:hover:scale-100 [&_svg]:shrink-0 ${sizes[size]} ${surfaceClasses} ${textClasses}`

  const content = (label: ReactNode) => (
    <>
      {icon && iconPosition === 'start' && <Swap tempo={tempo}>{icon}</Swap>}
      <Swap tempo={tempo}>{label}</Swap>
      {icon && iconPosition === 'end' && <Swap tempo={tempo}>{icon}</Swap>}
      {announce && pendingAnnouncement && (
        <span role="status" className="sr-only">
          {pendingAnnouncement}
        </span>
      )}
    </>
  )

  const shared = {
    'data-glass-host': '',
    'aria-busy': pending || undefined,
    'aria-disabled': inert && (focusableWhenDisabled || asChild || pending) ? true : undefined,
    'data-pending': pending || undefined,
    'data-disabled': disabled || undefined,
    onClick: handleClick,
    onPointerDown: handlePointerDown,
    onPointerMove: handlePointerMove,
    onPointerUp: handlePointerUp,
    onPointerCancel: handlePointerCancel,
    style,
  }

  if (asChild) {
    const child = Children.only(children) as ReactElement<{ className?: string; children?: ReactNode }>
    return cloneElement(
      child,
      {
        ...rest,
        ...shared,
        ...(ref ? { ref } : {}),
        className: `${classes} ${child.props.className ?? ''} ${className}`,
      } as Record<string, unknown>,
      content(child.props.children),
    )
  }
  return (
    <button
      ref={ref}
      type={type}
      disabled={disabled && !focusableWhenDisabled ? true : undefined}
      className={`${classes} ${className}`}
      {...rest}
      {...shared}
    >
      {content(children)}
    </button>
  )
}

export default GlassButton
