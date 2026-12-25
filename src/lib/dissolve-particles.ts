// Dissolve an element into particles that spread and disappear.
// One fixed canvas, capped particle count, transform/opacity only on the
// element itself. Reduced motion (or no element) resolves immediately.
export function dissolveElement(el: HTMLElement | null, duration = 680): Promise<void> {
  if (!el || typeof window === "undefined") return Promise.resolve();
  if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return Promise.resolve();
  const rect = el.getBoundingClientRect();
  if (rect.width < 4 || rect.height < 4) return Promise.resolve();

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(window.innerWidth * dpr);
  canvas.height = Math.ceil(window.innerHeight * dpr);
  Object.assign(canvas.style, {
    position: "fixed", inset: "0", width: "100vw", height: "100dvh",
    pointerEvents: "none", zIndex: "9999",
  } as CSSStyleDeclaration);
  document.body.appendChild(canvas);
  const ctx = canvas.getContext("2d");
  if (!ctx) { canvas.remove(); return Promise.resolve(); }
  ctx.scale(dpr, dpr);

  const style = getComputedStyle(el);
  const palette = [style.color, style.backgroundColor, "#2e4a3b", "#111111", "#ffffff"]
    .filter((c) => c && c !== "transparent" && !c.endsWith(", 0)"));
  const count = Math.min(110, Math.max(36, Math.round((rect.width * rect.height) / 900)));
  const parts = Array.from({ length: count }, () => {
    const x = rect.left + Math.random() * rect.width;
    const y = rect.top + Math.random() * rect.height;
    const angle = Math.random() * Math.PI * 2;
    const speed = 18 + Math.random() * 95;
    return {
      x, y,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 34,
      r: 1 + Math.random() * 2.6,
      color: palette[Math.floor(Math.random() * palette.length)] || "#2e4a3b",
      delay: Math.random() * 0.22,
    };
  });

  const prev = { opacity: el.style.opacity, transform: el.style.transform, filter: el.style.filter, transition: el.style.transition };
  el.style.transition = `opacity ${duration}ms ease-out, transform ${duration}ms ease-out, filter ${duration}ms ease-out`;
  requestAnimationFrame(() => {
    el.style.opacity = "0";
    el.style.transform = `${prev.transform} scale(0.985) translateY(-4px)`;
    el.style.filter = "blur(3px)";
  });

  return new Promise((resolve) => {
    const start = performance.now();
    const tick = (now: number) => {
      const t = Math.min(1, (now - start) / duration);
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      for (const p of parts) {
        const lt = Math.max(0, (t - p.delay) / (1 - p.delay));
        if (lt <= 0) continue;
        const ease = 1 - Math.pow(1 - lt, 3);
        ctx.globalAlpha = (1 - lt) * 0.95;
        ctx.fillStyle = p.color;
        ctx.beginPath();
        ctx.arc(p.x + p.vx * ease, p.y + p.vy * ease + 26 * lt * lt, p.r * (1 - lt * 0.55), 0, Math.PI * 2);
        ctx.fill();
      }
      if (t < 1) requestAnimationFrame(tick);
      else {
        canvas.remove();
        Object.assign(el.style, prev);
        resolve();
      }
    };
    requestAnimationFrame(tick);
  });
}
