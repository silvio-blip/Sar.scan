import { useEffect, useRef, useState } from "react";

/** Número a subir (count-up) ao entrar, ao mudar e após pull-refresh
 *  (evento "sar:refresh-done" disparado pelo PageElastic no fim).
 *  Escreve diretamente no nó DOM (ref) para evitar 60-120 re-renders/s do React. */
export function CountUp({
  value,
  decimals = 0,
  duration = 900,
  suffix = "",
}: {
  value: number;
  decimals?: number;
  duration?: number;
  suffix?: string;
}) {
  const spanRef = useRef<HTMLSpanElement>(null);
  const [replay, setReplay] = useState(0);
  const fromRef = useRef(0);

  useEffect(() => {
    const on = () => {
      fromRef.current = 0;
      setReplay((r) => r + 1);
    };
    window.addEventListener("sar:refresh-done", on);
    return () => window.removeEventListener("sar:refresh-done", on);
  }, []);

  useEffect(() => {
    const el = spanRef.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      fromRef.current = value;
      el.textContent = `${value.toFixed(decimals)}${suffix}`;
      return;
    }
    const from = fromRef.current;
    const t0 = performance.now();
    let raf = 0;
    let lastText = "";
    const step = (now: number) => {
      if (document.hidden) {
        fromRef.current = value;
        el.textContent = `${value.toFixed(decimals)}${suffix}`;
        return;
      }
      const u = Math.min((now - t0) / duration, 1);
      const e = 1 - Math.pow(1 - u, 3);
      const nextText = `${(from + (value - from) * e).toFixed(decimals)}${suffix}`;
      if (nextText !== lastText) {
        lastText = nextText;
        el.textContent = nextText;
      }
      if (u < 1) raf = requestAnimationFrame(step);
      else fromRef.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, decimals, duration, suffix, replay]);

  return <span ref={spanRef}>{(0).toFixed(decimals)}{suffix}</span>;
}
