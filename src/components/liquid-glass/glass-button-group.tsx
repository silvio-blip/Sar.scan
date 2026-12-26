'use client'

// GlassButtonGroup — related actions in one light solid pill. The group is a
// toolbar: one tab stop, arrow keys (Home/End too) move between items, and a
// nested group is a `group` of the same toolbar (the outer group only spaces
// them). An icon item can reveal its word (`reveal`) under pointer/focus; the
// word slides in and the body grows with it. Presses scale the item a touch.
// No WebGL, no backdrop blur; `surface`/`tint`/`tempo` are accepted and
// ignored (tempo only paces the reveal).

import {
  Children,
  cloneElement,
  createContext,
  isValidElement,
  useContext,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type FocusEvent,
  type HTMLAttributes,
  type KeyboardEvent,
  type PointerEvent,
  type ReactElement,
  type ReactNode,
} from 'react'

import { GlassPopupAnchor, GlassPopupContext, type GlassMaterial, type GlassSurface, type GlassTempo } from './glass-popup'

export type GlassButtonGroupSize = 'sm' | 'md' | 'lg'
export type GlassButtonGroupOrientation = 'horizontal' | 'vertical'

export type GlassButtonGroupProps = {
  children?: ReactNode
  orientation?: GlassButtonGroupOrientation
  size?: GlassButtonGroupSize
  material?: GlassMaterial
  surface?: GlassSurface
  tint?: number
  disabled?: boolean
  loop?: boolean
  tempo?: GlassTempo
  className?: string
} & Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'className'>

export type GlassButtonGroupItemProps = {
  children?: ReactNode
  asChild?: boolean
  reveal?: string
  className?: string
} & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children' | 'className'>

type Group = { size: GlassButtonGroupSize; vertical: boolean; disabled?: boolean; tempo?: GlassTempo }
const GroupContext = createContext<Group>({ size: 'md', vertical: false })
const Bar = createContext(false)

const bodies: Record<GlassButtonGroupSize, { pad: string; stacked: string }> = {
  sm: { pad: 'p-0.5', stacked: 'rounded-[16px]' },
  md: { pad: 'p-1', stacked: 'rounded-[20px]' },
  lg: { pad: 'p-1', stacked: 'rounded-[24px]' },
}
const rules: Record<GlassButtonGroupSize, string> = { sm: 'h-3.5', md: 'h-4', lg: 'h-5' }
const items: Record<GlassButtonGroupSize, string> = {
  sm: 'h-7 min-w-7 gap-1.5 px-3 text-[13px] [&_svg]:size-3.5',
  md: 'h-8 min-w-8 gap-2 px-3.5 text-sm [&_svg]:size-4',
  lg: 'h-10 min-w-10 gap-2 px-4.5 text-[15px] [&_svg]:size-[18px]',
}
const pads: Record<GlassButtonGroupSize, number> = { sm: 12, md: 14, lg: 18 }
const gaps: Record<GlassButtonGroupSize, number> = { sm: 6, md: 8, lg: 8 }
const TOUCH_HOLD = 1200

const toolbarItems = (root: HTMLElement) =>
  [...root.querySelectorAll<HTMLElement>('[data-glass-toolbar-item]:not([disabled])')].filter(
    (el) => el.offsetParent !== null || el === document.activeElement,
  )

function onToolbarKeyDown(event: KeyboardEvent<HTMLDivElement>, vertical: boolean, loop: boolean) {
  const keys = vertical ? ['ArrowDown', 'ArrowUp'] : ['ArrowRight', 'ArrowLeft']
  if (![...keys, 'Home', 'End'].includes(event.key)) return
  const root = event.currentTarget
  const list = toolbarItems(root)
  if (!list.length) return
  const current = list.indexOf(document.activeElement as HTMLElement)
  let next: number
  if (event.key === 'Home') next = 0
  else if (event.key === 'End') next = list.length - 1
  else {
    const dir = event.key === keys[0] ? 1 : -1
    next = current < 0 ? 0 : current + dir
    if (loop) next = (next + list.length) % list.length
    else next = Math.max(0, Math.min(list.length - 1, next))
  }
  event.preventDefault()
  list[next]?.focus()
}

export function GlassButtonGroup({
  children,
  orientation = 'horizontal',
  size = 'md',
  material: ownMaterial,
  surface: _surface,
  tint: _tint,
  disabled,
  loop = true,
  tempo,
  className = '',
  onKeyDown,
  ...rest
}: GlassButtonGroupProps) {
  const vertical = orientation === 'vertical'
  const nested = useContext(Bar)
  const popup = useContext(GlassPopupContext)
  const coloured = /(^|\s)!?bg-/.test(className)
  const material = ownMaterial ?? (coloured ? 'tinted' : 'clear')
  const groupOfGroups = Children.toArray(children).some(
    (child) => isValidElement(child) && child.type === GlassButtonGroup,
  )
  const corners = /(^|\s)!?rounded-/.test(className) ? '' : vertical ? bodies[size].stacked : 'rounded-full'
  const face = groupOfGroups
    ? ''
    : material === 'tinted'
      ? coloured
        ? ''
        : 'bg-white text-neutral-900'
      : 'bg-white text-neutral-900 shadow-[0_8px_28px_rgba(0,0,0,0.12)] ring-1 ring-inset ring-black/[0.06] dark:bg-neutral-900 dark:text-white dark:ring-white/10'
  const body = groupOfGroups
    ? `inline-flex shrink-0 gap-2 ${vertical ? 'flex-col items-stretch' : 'items-center'} ${className}`
    : `relative inline-flex shrink-0 ${vertical ? 'flex-col items-stretch' : 'items-center'} ${corners} ${bodies[size].pad} font-semibold whitespace-nowrap select-none ${face} ${className}`

  // Roving tabindex: one tab stop for the whole toolbar.
  const rootRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = rootRef.current
    if (!root || nested) return
    const list = toolbarItems(root)
    list.forEach((el, i) => (el.tabIndex = i === 0 ? 0 : -1))
  }, [children, nested])
  const onFocusCapture = (event: FocusEvent<HTMLDivElement>) => {
    const root = rootRef.current
    if (!root || nested) return
    for (const el of toolbarItems(root)) el.tabIndex = el === event.target ? 0 : -1
  }
  const inner = (
    <GroupContext.Provider value={{ size, vertical, disabled, tempo }}>{children}</GroupContext.Provider>
  )
  if (nested) {
    return (
      <div role="group" aria-disabled={disabled || undefined} className={body} onKeyDown={onKeyDown} {...rest}>
        {popup && !groupOfGroups ? <GlassPopupAnchor popup={popup} /> : null}
        {inner}
      </div>
    )
  }
  return (
    <div
      ref={rootRef}
      onFocusCapture={onFocusCapture}
      role="toolbar"
      aria-orientation={orientation}
      aria-disabled={disabled || undefined}
      data-glass-host=""
      data-glass-tempo={tempo}
      className={body}
      onKeyDown={(event) => {
        onKeyDown?.(event)
        if (!event.defaultPrevented) onToolbarKeyDown(event, vertical, loop)
      }}
      {...rest}
    >
      {popup && !groupOfGroups ? <GlassPopupAnchor popup={popup} /> : null}
      <Bar.Provider value>{inner}</Bar.Provider>
    </div>
  )
}

export function GlassButtonGroupItem({
  children,
  asChild = false,
  reveal,
  className = '',
  type = 'button',
  disabled,
  ...rest
}: GlassButtonGroupItemProps) {
  const { size, disabled: groupDisabled, tempo } = useContext(GroupContext)
  const [open, setOpen] = useState(false)
  const closing = useRef(0)
  useEffect(() => () => window.clearTimeout(closing.current), [])
  const opening = reveal !== undefined && !asChild
  const turn = (next: boolean, after = 0) => {
    window.clearTimeout(closing.current)
    if (after) closing.current = window.setTimeout(() => setOpen(next), after)
    else setOpen(next)
  }
  const { onPointerEnter, onPointerLeave, onFocus, onBlur, style, ...plain } = rest
  const reach = opening
    ? {
        'aria-label': plain['aria-label'] ?? reveal,
        ...plain,
        style: {
          '--glass-gap': `${gaps[size]}px`,
          ...style,
          paddingInline: `calc(${pads[size]}px * max(var(--glass-open, 0), ${open ? 1 : 0}))`,
        } as React.CSSProperties,
        onPointerEnter: (event: PointerEvent<HTMLButtonElement>) => (onPointerEnter?.(event), turn(true)),
        onPointerLeave: (event: PointerEvent<HTMLButtonElement>) =>
          (onPointerLeave?.(event), turn(false, event.pointerType === 'touch' ? TOUCH_HOLD : 0)),
        onFocus: (event: FocusEvent<HTMLButtonElement>) =>
          (onFocus?.(event), event.currentTarget.matches(':focus-visible') && turn(true)),
        onBlur: (event: FocusEvent<HTMLButtonElement>) => (onBlur?.(event), turn(false)),
      }
    : rest
  const classes = `inline-flex shrink-0 cursor-pointer items-center justify-center rounded-full ${items[size]} outline-none transition-[transform,background-color,padding] ${tempo === 'quick' ? 'duration-160' : 'duration-220'} ease-[cubic-bezier(.22,1,.36,1)] hover:bg-black/[0.05] active:scale-[0.96] dark:hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-[#3291FF] disabled:pointer-events-none disabled:opacity-40 aria-disabled:pointer-events-none aria-disabled:opacity-40 [&_svg]:shrink-0 motion-reduce:transition-none`
  const face = opening ? (
    <>
      {children}
      <span
        aria-hidden
        className="overflow-hidden whitespace-nowrap transition-[max-width,opacity,margin] duration-220 ease-[cubic-bezier(.22,1,.36,1)] motion-reduce:transition-none"
        style={{
          maxWidth: open ? '12em' : 'calc(var(--glass-open, 0) * 12em)',
          opacity: open ? 1 : 'var(--glass-open, 0)',
          marginInlineStart: open ? 'var(--glass-gap)' : 'calc(var(--glass-open, 0) * var(--glass-gap))',
        }}
      >
        {reveal}
      </span>
    </>
  ) : (
    children
  )
  if (asChild) {
    const child = Children.only(children) as ReactElement<{ className?: string }>
    return cloneElement(child, {
      ...rest,
      'data-glass-toolbar-item': '',
      'aria-disabled': disabled || groupDisabled || undefined,
      className: `${classes} ${child.props.className ?? ''} ${className}`,
    } as Record<string, unknown>)
  }
  return (
    <button
      type={type}
      data-glass-toolbar-item=""
      disabled={disabled}
      aria-disabled={groupDisabled && !disabled ? true : undefined}
      className={`${classes} ${className}`}
      {...reach}
    >
      {face}
    </button>
  )
}

export function GlassButtonGroupSeparator({ className = '' }: { className?: string }) {
  const { size, vertical } = useContext(GroupContext)
  return (
    <span
      role="separator"
      aria-orientation={vertical ? 'horizontal' : 'vertical'}
      className={`shrink-0 bg-current opacity-20 ${vertical ? 'mx-2.5 my-0.5 h-px' : `mx-0.5 ${rules[size]} w-px`} ${className}`}
    />
  )
}

export function GlassButtonGroupText({
  children,
  className = '',
  ...rest
}: { children?: ReactNode; className?: string } & Omit<HTMLAttributes<HTMLSpanElement>, 'children' | 'className'>) {
  const { size } = useContext(GroupContext)
  return (
    <span className={`inline-flex shrink-0 items-center justify-center ${items[size]} font-medium opacity-70 ${className}`} {...rest}>
      {children}
    </span>
  )
}

export default GlassButtonGroup
