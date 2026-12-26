'use client'

// GlassCard — a light solid card: white (dark grey on a dark page), a soft
// shadow and rounded corners. No WebGL, no backdrop blur. The old glass
// props (`surface`, `tint`, `blur`, `optics`, …) are accepted and ignored,
// except `tintColor`, which still colours the card, and `material="tinted"`,
// which leaves the background to your own `bg-*` class.

import type { CSSProperties, HTMLAttributes, ReactNode } from 'react'

import type { GlassMaterial, GlassOptics, GlassSurface } from './glass-popup'

export type GlassCardProps = {
  children?: ReactNode
  material?: GlassMaterial
  surface?: GlassSurface | 'clear'
  tintAmount?: 'clear' | 'default' | 'tinted' | number
  /** Colours the card (any CSS colour). */
  tintColor?: string
  adaptive?: boolean
  tint?: number
  blur?: number
  live?: boolean
  optics?: GlassOptics
  className?: string
} & Omit<HTMLAttributes<HTMLDivElement>, 'children' | 'className'>

const SHADOW = '0 16.5px 36px rgba(0, 0, 0, 0.08), 0 26.4px 55.9px rgba(0, 0, 0, 0.08)'

export function GlassCard({
  children,
  material = 'clear',
  surface: _surface,
  tintAmount: _tintAmount = 'default',
  tintColor,
  adaptive: _adaptive = true,
  tint: _tint,
  blur: _blur,
  live: _live = false,
  optics: _optics,
  className = '',
  style,
  ...rest
}: GlassCardProps) {
  const corners = /(^|\s)!?rounded-/.test(className) ? '' : 'rounded-[28px]'
  const coloured = /(^|\s)!?bg-/.test(className)
  const face =
    material === 'tinted' || coloured
      ? ''
      : 'bg-white text-neutral-900 dark:bg-neutral-900 dark:text-white'
  const cardStyle: CSSProperties = {
    boxShadow: SHADOW,
    ...(tintColor && material !== 'tinted' && !coloured ? { background: tintColor } : null),
    ...style,
  }
  return (
    <div data-glass-host="" className={`relative ${corners} ${face} ${className}`} style={cardStyle} {...rest}>
      {children}
    </div>
  )
}

export default GlassCard
