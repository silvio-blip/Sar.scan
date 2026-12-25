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

const base = (message: string, opts?: ToastOptions) =>
  (glassToast as (m: string, o?: unknown) => unknown)(message, convert(opts));

export const toast = Object.assign(base, {
  success: (m: string, o?: ToastOptions) => glassToast.success(m, convert(o) as never),
  error: (m: string, o?: ToastOptions) => glassToast.error(m, convert(o) as never),
  info: (m: string, o?: ToastOptions) => glassToast.info(m, convert(o) as never),
  warning: (m: string, o?: ToastOptions) =>
    (glassToast as { warning?: typeof glassToast.info }).warning?.(m, convert(o) as never) ??
    glassToast.info(m, convert(o) as never),
  message: base,
  promise: <T,>(
    p: Promise<T>,
    opts: { loading: string; success: string; error: string },
  ) => glassToast.promise(p, opts as never),
});
