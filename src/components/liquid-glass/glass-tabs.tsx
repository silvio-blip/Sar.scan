'use client'

// GlassTabs — segmented control leve (sem Liquid Glass/WebGL): track sólido e a
// seleção desliza como indicador com spring (GlassLens). Radiogroup com um só
// tab stop, setas movem a seleção, `name` submete o valor com o formulário.
// API estável: mesmos exports/props. `surface` é aceite, sem efeito;
// `highlightClassName` recolore o indicador.

import { useRef, type KeyboardEvent, type ReactNode } from 'react'

import { GlassLens } from './glass-lens'

type GlassSurface = 'liquid' | 'frosted' | 'hybrid'

export type GlassTabOption<T extends string> = { value: T; label: ReactNode; icon?: ReactNode; 'aria-label'?: string }

export type GlassTabsProps<T extends string> = {
  options: readonly GlassTabOption<T>[]
  value: T | null
  onValueChange: (value: T) => void
  'aria-label': string
  /** Side by side (default) or stacked. */
  orientation?: 'horizontal' | 'vertical'
  /** Submits the selected value under this name with the form around it. */
  name?: string
  /** Aceite por compatibilidade; sem efeito (já não há vidro). */
  surface?: GlassSurface
  size?: 'sm' | 'md' | 'lg'
  /** Classes of the selected (resting) pill; its background colour is the indicator colour. */
  highlightClassName?: string
  className?: string
}

const sizes = {
  sm: 'h-7 px-3 text-xs gap-1.5 [&_svg]:size-3.5',
  md: 'h-8 px-3.5 text-[13px] gap-1.5 [&_svg]:size-4',
  lg: 'h-10 px-2.5 text-[13px] gap-1.5 [&_svg]:size-4',
}

// Outer corners concentric with the pill items (`item half-height + p-1`).
const stacked = {
  sm: 'rounded-[18px]',
  md: 'rounded-[20px]',
  lg: 'rounded-[24px]',
}

export function GlassTabs<T extends string>({
  options,
  value,
  onValueChange,
  orientation = 'horizontal',
  name,
  size = 'md',
  surface = 'frosted',
  highlightClassName,
  className = '',
  ...aria
}: GlassTabsProps<T>) {
  const rootRef = useRef<HTMLDivElement>(null)
  const vertical = orientation === 'vertical'
  const liquid = surface === 'liquid' || surface === 'hybrid'
  const highlight =
    highlightClassName ??
    (liquid
      ? 'bg-white/88 backdrop-blur-lg shadow-[inset_0_1px_0_rgb(255_255_255/0.95),inset_0_-6px_12px_-8px_rgb(0_0_0/0.14),0_2px_10px_rgb(0_0_0/0.10)] dark:bg-white/22'
      : 'bg-white/95 shadow-[inset_0_1px_0_rgb(255_255_255/0.9),0_1px_4px_rgb(0_0_0/0.12)] dark:bg-neutral-700')
  const corners = /(^|\s)!?rounded-/.test(className) ? '' : vertical ? stacked[size] : 'rounded-full'
  const track = /(^|\s)!?bg-/.test(className)
    ? ''
    : liquid
      ? 'bg-white/58 backdrop-blur-md shadow-[inset_0_1px_0_rgb(255_255_255/0.8),inset_0_1px_4px_rgb(0_0_0/0.06)] dark:bg-white/[0.10]'
      : 'bg-black/[0.05] backdrop-blur-sm dark:bg-white/[0.08]'
  const selectedIndex = options.findIndex((o) => o.value === value)

  const select = (index: number, focus = false) => {
    const option = options[(index + options.length) % options.length]
    if (!option) return
    if (option.value !== value) onValueChange(option.value)
    if (focus) {
      rootRef.current
        ?.querySelectorAll<HTMLElement>('[role="radio"]')
        [(index + options.length) % options.length]?.focus()
    }
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const current = selectedIndex >= 0 ? selectedIndex : 0
    const forward = vertical ? 'ArrowDown' : 'ArrowRight'
    const back = vertical ? 'ArrowUp' : 'ArrowLeft'
    if (event.key === forward || event.key === (vertical ? 'ArrowRight' : 'ArrowDown')) {
      event.preventDefault()
      select(current + 1, true)
    } else if (event.key === back || event.key === (vertical ? 'ArrowLeft' : 'ArrowUp')) {
      event.preventDefault()
      select(current - 1, true)
    } else if (event.key === 'Home') {
      event.preventDefault()
      select(0, true)
    } else if (event.key === 'End') {
      event.preventDefault()
      select(options.length - 1, true)
    }
  }

  return (
    <div
      ref={rootRef}
      role="radiogroup"
      aria-label={aria['aria-label']}
      aria-orientation={orientation}
      data-orientation={orientation}
      data-glass-host=""
      onKeyDown={onKeyDown}
      className={`relative isolate inline-flex ${vertical ? 'flex-col items-stretch' : 'items-center'} gap-1 ${corners} ${track} p-1 ${className}`}
    >
      <GlassLens value={value} orientation={orientation} surface={surface} />
      {name && <input type="hidden" name={name} value={value ?? ''} />}
      {options.map((o, i) => {
        const selected = o.value === value
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={selected}
            aria-label={o['aria-label']}
            tabIndex={selected || (selectedIndex < 0 && i === 0) ? 0 : -1}
            onClick={() => select(i)}
            className={`relative inline-flex min-w-0 cursor-pointer items-center justify-center rounded-full font-semibold whitespace-nowrap transition-[color,transform] duration-200 ease-[cubic-bezier(.22,1.32,.36,1)] motion-safe:active:scale-[0.95] outline-none select-none focus-visible:ring-2 focus-visible:ring-[#3291FF] [&_svg]:shrink-0 ${sizes[size]} ${
              selected
                ? 'text-neutral-900 dark:text-white'
                : 'text-neutral-500 hover:text-neutral-900 dark:text-neutral-400 dark:hover:text-white'
            }`}
          >
            {selected && (
              <span
                aria-hidden
                data-glass-highlight=""
                className={`absolute inset-0 rounded-full [[data-glass-moving]_&]:opacity-0 ${highlight}`}
              />
            )}
            {o.icon && <span className="relative z-20 flex">{o.icon}</span>}
            {o.label !== undefined && o.label !== null && o.label !== '' && (
              <span className="relative z-20 min-w-0 max-w-full truncate">{o.label}</span>
            )}
          </button>
        )
      })}
    </div>
  )
}

export default GlassTabs
