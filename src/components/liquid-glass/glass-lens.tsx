'use client'

// GlassLens — indicador deslizante leve (sem Liquid Glass/WebGL) para segmented
// controls / radiogroups. Contrato igual ao de antes: põe a lens primeiro no
// contentor e marca o highlight da opção selecionada:
//
//   <div role="radiogroup" data-glass-host className="relative isolate …">
//     <GlassLens value={value} />
//     {options.map(o => (
//       <button role="radio" aria-checked={o === value} className="relative …">
//         {o === value && <span data-glass-highlight className="absolute inset-0 rounded-full bg-white [[data-glass-moving]_&]:opacity-0" />}
//         <span className="relative z-20">{o}</span>
//       </button>
//     ))}
//   </div>
//
// Em repouso quem se vê é o highlight plano. Ao mudar a seleção, um indicador
// sólido com a cor/cantos do highlight salta da opção antiga para a nova com
// spring (incha um pouco a meio); pressionar incha-o no sítio, arrastar segue o
// dedo e soltar seleciona a opção mais perto (clique nela). Teclado/reduced
// motion: salta direto, sem indicador. Enquanto viaja, o contentor leva
// `data-glass-moving` (esconde o highlight plano) e `data-glass-traveling`.
// `surface` é aceite por compatibilidade, sem efeito.

import { useEffect, useLayoutEffect, useRef } from 'react'

type GlassSurface = 'liquid' | 'frosted' | 'hybrid'

const svgCache = new WeakMap<Element, Map<string, HTMLImageElement>>()

function drawSvg(ctx: CanvasRenderingContext2D, el: SVGSVGElement, color: string, x: number, y: number, w: number, h: number, redraw: () => void) {
  let byColor = svgCache.get(el)
  if (!byColor) svgCache.set(el, (byColor = new Map()))
  let img = byColor.get(color)
  if (!img) {
    const clone = el.cloneNode(true) as SVGSVGElement
    clone.removeAttribute('class')
    clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
    clone.setAttribute('width', String(w))
    clone.setAttribute('height', String(h))
    clone.style.color = color
    img = new Image()
    img.onload = redraw
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`
    byColor.set(color, img)
  }
  if (img.complete && img.naturalWidth) ctx.drawImage(img, x, y, w, h)
}

const visible = (c: string) => !!c && c !== 'transparent' && !/rgba\(.*,\s*0\)$/.test(c) && !/\/\s*0\)$/.test(c)

/**
 * Paints the container into `back` (everything beneath the lens) and the labels into `front` in
 * the selected colour. `through` is the colour a label has beneath the lens. A layer that is
 * not shown is null. (GlassTabBar paints its tabs with it too.) Canvas 2D simples, sem WebGL.
 */
export function paintOptions(
  back: CanvasRenderingContext2D | null,
  front: CanvasRenderingContext2D | null,
  root: HTMLElement,
  selectedColor: string,
  through: (own: string) => string,
  redraw: () => void,
) {
  const o = root.getBoundingClientRect()
  const range = document.createRange()
  /** The text as the page shows it (`uppercase` tabs). */
  const cased = (raw: string, how: string) => {
    if (how !== 'uppercase' && how !== 'lowercase') return raw
    let lang: string | undefined
    try {
      lang = Intl.getCanonicalLocales(document.documentElement.lang)[0]
    } catch {
      // Not a language tag: the default locale's rules apply.
    }
    return how === 'uppercase' ? raw.toLocaleUpperCase(lang) : raw.toLocaleLowerCase(lang)
  }
  const walk = (el: Element) => {
    if (el instanceof HTMLCanvasElement || el.hasAttribute('data-glass-highlight')) return
    const st = getComputedStyle(el)
    if (st.display === 'none' || st.visibility === 'hidden') return
    const r = el.getBoundingClientRect()
    const x = r.left - o.left
    const y = r.top - o.top
    if (el instanceof SVGSVGElement) {
      if (r.width < 1 || r.height < 1) return
      if (back) drawSvg(back, el, through(st.color), x, y, r.width, r.height, redraw)
      if (front) drawSvg(front, el, selectedColor, x, y, r.width, r.height, redraw)
      return
    }
    if (back && st.display !== 'contents' && r.width > 1 && r.height > 1) {
      const fill = st.backgroundColor
      const bw = st.borderTopStyle === 'none' ? 0 : parseFloat(st.borderTopWidth) || 0
      const line = bw > 0 ? st.borderTopColor : ''
      const radius = visible(fill) || visible(line) ? Math.min(parseFloat(st.borderTopLeftRadius) || 0, r.width / 2, r.height / 2) : 0
      if (visible(fill)) {
        back.beginPath()
        back.roundRect(x, y, r.width, r.height, radius)
        back.fillStyle = fill
        back.fill()
      }
      if (visible(line)) {
        back.beginPath()
        back.roundRect(x + bw / 2, y + bw / 2, r.width - bw, r.height - bw, Math.max(0, radius - bw / 2))
        back.lineWidth = bw
        back.strokeStyle = line
        back.stroke()
      }
    }
    for (const n of el.childNodes) {
      if (n instanceof Element) walk(n)
      else if (n.nodeType === Node.TEXT_NODE && n.textContent?.trim()) {
        range.selectNodeContents(n)
        const m = range.getBoundingClientRect()
        if (m.width < 1) continue
        const text = cased(n.textContent.trim(), st.textTransform)
        for (const ctx of [back, front]) {
          if (!ctx) continue
          ctx.font = `${st.fontStyle} ${st.fontWeight} ${st.fontSize} ${st.fontFamily}`
          ctx.letterSpacing = st.letterSpacing === 'normal' ? '0px' : st.letterSpacing
          ctx.textAlign = 'left'
          ctx.textBaseline = 'alphabetic'
          const mt = ctx.measureText(text)
          ctx.fillStyle = ctx === back ? through(st.color) : selectedColor
          ctx.fillText(text, m.left - o.left, m.top - o.top + (m.height - mt.fontBoundingBoxAscent - mt.fontBoundingBoxDescent) / 2 + mt.fontBoundingBoxAscent)
        }
      }
    }
  }
  walk(root)
}

export type GlassLensProps = {
  /** The selected value (any change slides the indicator). `null` = nothing selected. */
  value: string | number | null
  /** Drag axis. Omit to follow `aria-orientation` / `data-orientation` on the container, or the options' layout. */
  orientation?: 'horizontal' | 'vertical'
  disabled?: boolean
  /** Aceite por compatibilidade; sem efeito (já não há vidro). */
  surface?: GlassSurface
}

type Box = { x: number; y: number; w: number; h: number }
type Spring = { x: number; v: number }

const HOLD = 100 // ms de press noutra opção até o indicador aparecer sob o dedo
const GRACE = 140 // ms à espera do clique que seleciona, depois de soltar

export function GlassLens({ value, orientation, disabled = false, surface = 'frosted' }: GlassLensProps) {
  const ref = useRef<HTMLSpanElement>(null)
  const liquid = surface === 'liquid' || surface === 'hybrid'
  const api = useRef<{ sync: (slide: boolean) => void } | null>(null)

  useEffect(() => {
    const el = ref.current
    const root = el?.parentElement
    if (!el || !root || disabled) return
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)')

    let vertical = orientation === 'vertical'
    let target: Box | null = null // caixa da opção selecionada
    let shown = false
    let pressed = false
    let dragging = false
    let finger = -1
    let byKey = false
    let awaitingClick = 0
    let holdTimer = 0
    let raf = 0
    let last = 0
    // Posição/tamanho/escala do indicador, cada um com a sua spring.
    const px: Spring = { x: 0, v: 0 }
    const py: Spring = { x: 0, v: 0 }
    const pw: Spring = { x: 0, v: 0 }
    const ph: Spring = { x: 0, v: 0 }
    const ps: Spring = { x: 1, v: 0 } // inchaço (1 = repouso)
    let goal: Box | null = null
    let goalScale = 1

    const options = () =>
      [...root.querySelectorAll<HTMLElement>('[role="radio"], [role="tab"]')].map((opt) => {
        const a = root.getBoundingClientRect()
        const b = opt.getBoundingClientRect()
        return {
          el: opt,
          x: b.left - a.left - root.clientLeft,
          y: b.top - a.top - root.clientTop,
          w: b.width,
          h: b.height,
        }
      })

    const syncOrientation = () => {
      if (orientation === 'vertical' || orientation === 'horizontal') vertical = orientation === 'vertical'
      else {
        const attr = root.getAttribute('aria-orientation') ?? root.getAttribute('data-orientation')
        if (attr === 'vertical' || attr === 'horizontal') vertical = attr === 'vertical'
        else {
          const list = options()
          vertical =
            list.length >= 2 &&
            Math.min(...list.map((o) => o.x + o.w)) > Math.max(...list.map((o) => o.x)) &&
            Math.max(...list.map((o) => o.y)) - Math.min(...list.map((o) => o.y)) > 0.5
        }
      }
      root.style.touchAction = vertical ? 'pan-x' : 'pan-y'
    }

    /** Caixa + cor/cantos do highlight selecionado; null se nada selecionado. */
    const measure = (): Box | null => {
      const hl = root.querySelector<HTMLElement>('[data-glass-highlight]')
      const opt = hl?.parentElement
      if (!hl || !opt) return null
      const a = root.getBoundingClientRect()
      const b = opt.getBoundingClientRect()
      if (b.width < 2 || b.height < 2) return null
      const st = getComputedStyle(hl)
      el.style.backgroundColor = visible(st.backgroundColor) ? st.backgroundColor : 'rgb(0 0 0 / 0.06)'
      el.style.borderRadius = st.borderTopLeftRadius
      return { x: b.left - a.left - root.clientLeft, y: b.top - a.top - root.clientTop, w: b.width, h: b.height }
    }

    const paint = () => {
      const swellX = vertical ? 1 + (ps.x - 1) * 0.25 : 1 + (ps.x - 1) * 0.45
      const swellY = vertical ? 1 + (ps.x - 1) * 0.5 : ps.x
      el.style.width = `${pw.x}px`
      el.style.height = `${ph.x}px`
      el.style.transform = `translate(${px.x}px, ${py.x}px) scale(${swellX}, ${swellY})`
      el.style.opacity = shown ? '1' : '0'
    }

    const place = (box: Box) => {
      px.x = box.x; py.x = box.y; pw.x = box.w; ph.x = box.h
      px.v = py.v = pw.v = ph.v = 0
    }

    const hide = () => {
      shown = false
      goal = target
      goalScale = 1
      delete root.dataset.glassMoving
      delete root.dataset.glassTraveling
      paint()
    }

    const step = (s: Spring, to: number, stiffness: number, damping: number, dt: number) => {
      const force = -stiffness * (s.x - to) - damping * s.v
      s.v += force * dt
      s.x += s.v * dt
      return Math.abs(s.x - to) > 0.4 || Math.abs(s.v) > 4
    }

    const loop = (now: number) => {
      raf = 0
      if (!shown || !goal) return
      const dt = Math.min(0.032, Math.max(0.001, (now - last) / 1000 || 0.016))
      last = now
      // A arrastar segue o dedo de perto; a viajar salta com um toque de overshoot.
      const stiffness = dragging ? 1250 : 500
      const damping = dragging ? 65 : 33
      let moving = false
      moving = step(px, goal.x, stiffness, damping, dt) || moving
      moving = step(py, goal.y, stiffness, damping, dt) || moving
      moving = step(pw, goal.w, stiffness, damping, dt) || moving
      moving = step(ph, goal.h, stiffness, damping, dt) || moving
      moving = step(ps, goalScale, 600, 36, dt) || moving
      paint()
      if (moving || pressed || dragging) {
        raf = requestAnimationFrame(loop)
      } else if (target && Math.abs(px.x - target.x) < 1 && Math.abs(py.x - target.y) < 1) {
        place(target)
        ps.x = 1; ps.v = 0
        hide()
      } else {
        raf = requestAnimationFrame(loop)
      }
    }
    const wake = () => {
      if (!raf && shown) {
        last = performance.now()
        raf = requestAnimationFrame(loop)
      }
    }

    const show = (from: Box, to: Box, scale = 1) => {
      if (!shown) place(from)
      shown = true
      goal = to
      goalScale = scale
      root.dataset.glassMoving = ''
      root.dataset.glassTraveling = ''
      paint()
      wake()
    }

    const sync = (slide: boolean) => {
      window.clearTimeout(awaitingClick)
      awaitingClick = 0
      const old = target
      const next = measure()
      target = next
      if (!next) {
        if (shown) hide()
        return
      }
      const same =
        old && Math.abs(next.x - old.x) < 0.5 && Math.abs(next.y - old.y) < 0.5 &&
        Math.abs(next.w - old.w) < 0.5 && Math.abs(next.h - old.h) < 0.5
      if (!slide || byKey || reduced.matches || !old) {
        if (shown && !pressed) hide()
        else if (shown) { goal = next; wake() }
        return
      }
      if (same && !shown) return
      // Salta da caixa antiga (ou de onde o dedo o deixou) para a nova, inchado a meio.
      show(shown ? { x: px.x, y: py.x, w: pw.x, h: ph.x } : old, next, pressed ? 1.14 : 1.1)
      if (!pressed) {
        // O inchaço é só da viagem: assenta no tamanho normal ao chegar.
        window.setTimeout(() => {
          if (!pressed && !dragging) { goalScale = 1; wake() }
        }, 105)
      }
    }
    api.current = { sync }
    syncOrientation()
    target = measure()
    if (target) { place(target); paint() }

    // Press / drag / release. Sem pointer capture: um toque continua a clicar na opção.
    let downX = 0
    let downY = 0
    let moved = false
    const local = (e: PointerEvent) => {
      const a = root.getBoundingClientRect()
      return { x: e.clientX - a.left - root.clientLeft, y: e.clientY - a.top - root.clientTop }
    }
    const nearest = (x: number, y: number) => {
      let best: ReturnType<typeof options>[number] | null = null
      let d = Infinity
      for (const o of options()) {
        const dd = vertical
          ? Math.abs(o.y + o.h / 2 - y)
          : Math.abs(o.x + o.w / 2 - x) + Math.abs(o.y + o.h / 2 - y) * 2
        if (dd < d) { d = dd; best = o }
      }
      return best
    }
    const dragGoal = (x: number, y: number): Box | null => {
      const all = options()
      const near = nearest(x, y)
      if (!near || !all.length) return null
      if (vertical) {
        const ys = all.map((o) => o.y)
        return { x: near.x, y: Math.max(Math.min(...ys), Math.min(Math.max(...ys), y - near.h / 2)), w: near.w, h: near.h }
      }
      const xs = all.map((o) => o.x)
      return { x: Math.max(Math.min(...xs), Math.min(Math.max(...xs), x - near.w / 2)), y: near.y, w: near.w, h: near.h }
    }
    const appear = () => {
      holdTimer = 0
      if (!pressed || !target) return
      const box = dragGoal(downX, downY)
      if (box) show(box, box, 1.14)
    }
    const onMove = (e: PointerEvent) => {
      if (e.pointerId !== finger) return
      const { x, y } = local(e)
      if (!moved && Math.abs(vertical ? y - downY : x - downX) < 4) return
      moved = true
      dragging = true
      if (holdTimer) {
        window.clearTimeout(holdTimer)
        appear()
      }
      const box = dragGoal(x, y)
      if (box) {
        if (!shown) show(box, box, 1.14)
        goal = box
        goalScale = 1.14
        wake()
      }
    }
    const onUp = (e: PointerEvent) => {
      if (e.pointerId !== finger) return
      finger = -1
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.clearTimeout(holdTimer)
      holdTimer = 0
      pressed = false
      const wasDragging = dragging
      dragging = false
      if (!shown) return
      goalScale = 1
      if (wasDragging && e.type === 'pointerup') {
        const { x, y } = local(e)
        const near = nearest(x, y)
        if (near && !near.el.querySelector('[data-glass-highlight]')) {
          // Soltar sobre outra opção seleciona-a; a mudança de value faz o resto.
          near.el.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true, button: 0 }))
          near.el.click()
          awaitingClick = window.setTimeout(() => { if (target) { goal = target; wake() } }, GRACE)
          wake()
          return
        }
      }
      if (e.type === 'pointercancel') {
        if (target) goal = target
        wake()
        return
      }
      // Press sem arrastar: o clique que vem a seguir seleciona (sync trata);
      // se não vier, o indicador volta à opção selecionada.
      awaitingClick = window.setTimeout(() => {
        if (!pressed && target) { goal = target; goalScale = 1; wake() }
      }, GRACE)
      wake()
    }
    const onDown = (e: PointerEvent) => {
      byKey = false
      if (e.button !== 0 || finger !== -1 || reduced.matches || !target) return
      const option = e.target instanceof Element ? e.target.closest('[role="radio"], [role="tab"]') : null
      if (!option || !root.contains(option)) return
      if (option.matches(':disabled, [aria-disabled="true"], [data-disabled]')) return
      window.clearTimeout(awaitingClick)
      syncOrientation()
      target = measure() ?? target
      pressed = true
      finger = e.pointerId
      moved = false
      const { x, y } = local(e)
      downX = x; downY = y
      if (option.querySelector('[data-glass-highlight]')) {
        // Na selecionada: incha no sítio, já.
        show(target, target, 1.14)
      } else if (!shown) {
        // Noutra: clique rápido viaja como sempre; segurar/arrastar faz aparecer.
        holdTimer = window.setTimeout(appear, HOLD)
      } else {
        goalScale = 1.14
        wake()
      }
      window.addEventListener('pointermove', onMove)
      window.addEventListener('pointerup', onUp)
      window.addEventListener('pointercancel', onUp)
    }
    const onKey = () => { byKey = true }
    const onDragStart = (e: DragEvent) => { if (finger !== -1) e.preventDefault() }
    root.addEventListener('pointerdown', onDown)
    root.addEventListener('keydown', onKey, { capture: true })
    root.addEventListener('dragstart', onDragStart)
    const touchAction = root.style.touchAction
    const ro = new ResizeObserver(() => {
      syncOrientation()
      const next = measure()
      if (next) {
        target = next
        if (shown && !dragging && !pressed) { goal = next; wake() }
        else if (!shown) { place(next); paint() }
      }
    })
    ro.observe(root)

    return () => {
      api.current = null
      cancelAnimationFrame(raf)
      window.clearTimeout(holdTimer)
      window.clearTimeout(awaitingClick)
      ro.disconnect()
      root.removeEventListener('pointerdown', onDown)
      root.removeEventListener('keydown', onKey, { capture: true })
      root.removeEventListener('dragstart', onDragStart)
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      root.style.touchAction = touchAction
      delete root.dataset.glassMoving
      delete root.dataset.glassTraveling
    }
  }, [disabled, orientation])

  useLayoutEffect(() => {
    api.current?.sync(true)
  }, [value])

  return (
    <span
      ref={ref}
      aria-hidden
      className={`pointer-events-none absolute top-0 left-0 z-10 opacity-0 will-change-transform ${
        liquid
          ? 'backdrop-blur-md backdrop-saturate-150 shadow-[inset_0_1px_0_rgb(255_255_255/0.92),inset_0_-6px_14px_-8px_rgb(0_0_0/0.18),0_6px_20px_rgb(0_0_0/0.14)]'
          : 'backdrop-blur-sm shadow-[inset_0_1px_0_rgb(255_255_255/0.75),inset_0_0_0_1px_rgb(0_0_0/0.05),0_2px_10px_rgb(0_0_0/0.10)]'
      }`}
      style={{ transformOrigin: 'center' }}
    />
  )
}

export default GlassLens
