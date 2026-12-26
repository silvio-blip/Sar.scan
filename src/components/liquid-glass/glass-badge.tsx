'use client'

// GlassBadge — badge leve (sem Liquid Glass/WebGL): pílula sólida com o texto a
// fluir em marquee ("New ▪ New ▪ …"). A cor vem das classes `bg-*`/`text-*` do
// className (default azul/branco). Passar o rato sobre o pai posicionado acelera
// o fluxo; reduced motion: texto parado e centrado. API estável: mesmos
// exports/props. `tint` é aceite por compatibilidade, sem efeito.

import { useEffect, useRef } from 'react'

export type GlassBadgeProps = {
  children: string
  /** Separator colour (CSS). Default: the text colour. */
  dotColor?: string
  /** Loops per second at rest. */
  speed?: number
  /** Aceite por compatibilidade; sem efeito (já não há vidro). */
  tint?: number
  className?: string
}

const HOVER_SPEED = 3.5

export function GlassBadge({ children, dotColor, speed = 0.4, tint: _tint, className = '' }: GlassBadgeProps) {
  const trackRef = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    const track = trackRef.current
    const host = track?.closest<HTMLElement>('[data-glass-host]')
    const segment = track?.firstElementChild as HTMLElement | null
    if (!track || !host || !segment) return
    if (window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    let animation: Animation | null = null
    let rate = 1
    let targetRate = 1
    let raf = 0

    const start = () => {
      const width = segment.offsetWidth
      if (width < 2 || speed <= 0) return
      animation?.cancel()
      // Um loop = uma repetição do texto a passar.
      animation = track.animate(
        [{ transform: 'translateX(0)' }, { transform: `translateX(${-width}px)` }],
        { duration: 1000 / speed, iterations: Infinity, easing: 'linear' },
      )
      animation.playbackRate = rate
    }
    start()

    // Acelera/desacelera gradualmente ao passar o rato sobre o pai posicionado.
    const ramp = () => {
      raf = 0
      rate += (targetRate - rate) * 0.12
      if (Math.abs(targetRate - rate) < 0.02) rate = targetRate
      if (animation) animation.playbackRate = rate
      if (rate !== targetRate) raf = requestAnimationFrame(ramp)
    }
    const setRate = (next: number) => {
      targetRate = next
      if (!raf) raf = requestAnimationFrame(ramp)
    }
    const parent = host.offsetParent as HTMLElement | null
    const enter = (e: Event) => {
      if ((e as PointerEvent).pointerType === 'mouse') setRate(HOVER_SPEED)
    }
    const leave = () => setRate(1)
    parent?.addEventListener('pointerenter', enter)
    parent?.addEventListener('pointerleave', leave)

    const ro = new ResizeObserver(start)
    ro.observe(segment)
    return () => {
      animation?.cancel()
      cancelAnimationFrame(raf)
      ro.disconnect()
      parent?.removeEventListener('pointerenter', enter)
      parent?.removeEventListener('pointerleave', leave)
    }
  }, [children, speed])

  return (
    <span
      data-glass-host=""
      className={`pointer-events-none relative inline-flex h-[22px] w-16 items-center overflow-hidden rounded-full bg-[#3291FF] text-xs leading-none font-semibold tracking-[-0.01em] shadow-[inset_0_1px_0_rgb(255_255_255/0.25),0_1px_3px_rgb(0_0_0/0.15)] [:where(&)]:text-white ${className}`}
    >
      <span className="sr-only">{children}</span>
      <span
        aria-hidden
        className="flex w-full overflow-hidden [mask-image:linear-gradient(to_right,transparent,#000_18%,#000_82%,transparent)] motion-reduce:hidden"
      >
        <span ref={trackRef} className="flex w-max shrink-0 items-center will-change-transform">
          {Array.from({ length: 6 }, (_, i) => (
            <span key={i} className="flex shrink-0 items-center">
              <span className="px-1 whitespace-nowrap">{children}</span>
              <span className="size-1 shrink-0" style={{ background: dotColor ?? 'currentColor' }} />
            </span>
          ))}
        </span>
      </span>
      <span aria-hidden className="hidden w-full truncate px-1 text-center motion-reduce:block">
        {children}
      </span>
    </span>
  )
}

export default GlassBadge
