import { useEffect, useRef, useState } from "react";

/** Número a subir (count-up) ao entrar, ao mudar e após pull-refresh
 *  (evento "sar:refresh-done" disparado pelo PageElastic no fim). */
export function CountUp({ value, decimals = 0, duration = 900, suffix = "" }: {
  value: number; decimals?: number; duration?: number; suffix?: string;
}) {
  const [shown, setShown] = useState(0);
  const [replay, setReplay] = useState(0);
  const fromRef = useRef(0);
  useEffect(() => {
    const on = () => { fromRef.current = 0; setReplay((r) => r + 1); };
    window.addEventListener("sar:refresh-done", on);
    return () => window.removeEventListener("sar:refresh-done", on);
  }, []);
  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { setShown(value); return; }
    const from = fromRef.current; const t0 = performance.now(); let raf = 0;
    const step = (now: number) => {
      const u = Math.min((now - t0) / duration, 1);
      const e = 1 - Math.pow(1 - u, 3);
      setShown(from + (value - from) * e);
      if (u < 1) raf = requestAnimationFrame(step); else fromRef.current = value;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [value, duration, replay]);
  return <>{shown.toFixed(decimals)}{suffix}</>;
}
