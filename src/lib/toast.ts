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

// Mantém apenas a vibração física do telemóvel, sem tremer horizontalmente os elementos.
function vibratePhone(kind: string) {
  try {
    navigator.vibrate?.(kind === "error" ? [60, 40, 60] : [35, 45, 35]);
  } catch {
    /* sem vibração */
  }
}

let molengaTimer: number | null = null;
let veilTimer: number | null = null;

/**
 * Dispara uma onda líquida suave ("molenga") + pulso de blur no topo do ecrã,
 * dando a impressão física de que a notificação empurrou a superfície ao entrar.
 * Sem vibração horizontal brusca.
 */
export function triggerTopWave() {
  if (typeof document === "undefined") return;
  try {
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;

    const veil = document.getElementById("sar-top-wave-veil");
    if (veil) {
      veil.classList.remove("is-pulsing");
      void veil.offsetWidth;
      veil.classList.add("is-pulsing");
      if (veilTimer) window.clearTimeout(veilTimer);
      veilTimer = window.setTimeout(() => {
        veil.classList.remove("is-pulsing");
        veilTimer = null;
      }, 680);
    }

    const target = document.querySelector<HTMLElement>("[data-sar-wave-target]");
    if (target) {
      target.classList.remove("sar-page-molenga");
      void target.offsetWidth;
      target.classList.add("sar-page-molenga");
      if (molengaTimer) window.clearTimeout(molengaTimer);
      molengaTimer = window.setTimeout(() => {
        target.classList.remove("sar-page-molenga");
        molengaTimer = null;
      }, 600);
    }
  } catch {
    /* ignora se DOM ainda não pronto */
  }
}

const base = (message: string, opts?: ToastOptions) => {
  vibratePhone("info");
  triggerTopWave();
  return (glassToast as (m: string, o?: unknown) => unknown)(message, convert(opts));
};

export const toast = Object.assign(base, {
  success: (m: string, o?: ToastOptions) => {
    vibratePhone("success");
    triggerTopWave();
    return glassToast.success(m, convert(o) as never);
  },
  error: (m: string, o?: ToastOptions) => {
    vibratePhone("error");
    triggerTopWave();
    return glassToast.error(m, convert(o) as never);
  },
  info: (m: string, o?: ToastOptions) => {
    vibratePhone("info");
    triggerTopWave();
    return glassToast.info(m, convert(o) as never);
  },
  warning: (m: string, o?: ToastOptions) => {
    vibratePhone("info");
    triggerTopWave();
    return (
      (glassToast as { warning?: typeof glassToast.info }).warning?.(m, convert(o) as never) ??
      glassToast.info(m, convert(o) as never)
    );
  },
  message: base,
  promise: <T,>(
    p: Promise<T>,
    opts: { loading: string; success: string; error: string },
  ) => {
    triggerTopWave();
    return glassToast.promise(p, opts as never);
  },
});
