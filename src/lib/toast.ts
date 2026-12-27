// Notificação interna: bolha Liquid Glass da biblioteca (GlassToaster no
// __root, faixa superior) em vez do card do sonner. API compatível com o
// sonner usado no app (toast.success/error/info/warning/message/promise).
import { toast as glassToast } from "@/components/liquid-glass/glass-toast";

type ToastOptions = {
  description?: string;
  duration?: number;
  action?: { label: string; onClick?: () => void; onAction?: () => void };
  cancel?: { label: string; onClick?: () => void };
};

function convert(opts?: ToastOptions) {
  if (!opts) return undefined;
  const { action, cancel, ...rest } = opts;
  return {
    ...rest,
    ...(action
      ? { action: { label: action.label, onAction: action.onAction ?? action.onClick } }
      : {}),
    ...(cancel ? { cancel: { label: cancel.label, onAction: cancel.onClick } } : {}),
  };
}

// Bolha Liquid Glass da biblioteca + tela inteira a tremer/vibrar
// (Zerox, global): o gather da biblioteca pintava um círculo branco
// (snapshot DOM falha com vídeo/canvas/transforms) em vez da vibração.
// gather={false} no GlassToaster mata o círculo; o tremor é transform
// da página inteira + vibração real, sincronizado com a bolha.
function shakeScreen(kind: string) {
  try { navigator.vibrate?.(kind === "error" ? [60, 40, 60] : [35, 45, 35]); } catch { /* sem vibração */ }
  const el = document.querySelector("main") ?? document.body;
  el.animate(
    [{ transform: "translate3d(0,0,0) scale(1)" },
     { transform: "translate3d(-5px,2px,0) scale(.995)", offset: 0.18 },
     { transform: "translate3d(5px,-2px,0) scale(1.004)", offset: 0.38 },
     { transform: "translate3d(-4px,1px,0)", offset: 0.58 },
     { transform: "translate3d(3px,-1px,0)", offset: 0.76 },
     { transform: "translate3d(0,0,0) scale(1)" }],
    { duration: 560, easing: "cubic-bezier(.2,1.3,.3,1)" },
  );
}
const base = (message: string, opts?: ToastOptions) => {
  shakeScreen("info");
  return (glassToast as (m: string, o?: unknown) => unknown)(message, convert(opts));
};

export const toast = Object.assign(base, {
  success: (m: string, o?: ToastOptions) => { shakeScreen("success"); return glassToast.success(m, convert(o) as never); },
  error: (m: string, o?: ToastOptions) => { shakeScreen("error"); return glassToast.error(m, convert(o) as never); },
  info: (m: string, o?: ToastOptions) => { shakeScreen("info"); return glassToast.info(m, convert(o) as never); },
  warning: (m: string, o?: ToastOptions) =>
    (glassToast as { warning?: typeof glassToast.info }).warning?.(m, convert(o) as never) ??
    glassToast.info(m, convert(o) as never),
  message: base,
  promise: <T,>(
    p: Promise<T>,
    opts: { loading: string; success: string; error: string },
  ) => glassToast.promise(p, opts as never),
});
