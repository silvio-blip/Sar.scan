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

// Comunidade (Zerox): a bolha Liquid Glass sobre o mapa WebGL desenhava
// objetos brancos (snapshot do fundo falha) e sem tremor. Aqui: pill
// sólida + tremor da tela (transform) + vibração real do telemóvel.
function communityToast(message: string, kind: string) {
  try { navigator.vibrate?.(kind === "error" ? [60, 40, 60] : [35, 45, 35]); } catch { /* sem vibração */ }
  const el = document.createElement("div");
  el.textContent = message;
  el.setAttribute("role", "status");
  el.style.cssText = "position:fixed;left:50%;top:calc(max(12px,env(safe-area-inset-top,12px)) + 8px);transform:translateX(-50%);z-index:120;max-width:min(92vw,460px);background:#000;color:#fff;border:1px solid rgba(74,222,128,.55);border-radius:9999px;padding:11px 18px;font:600 14px system-ui;text-align:center;box-shadow:0 16px 40px rgba(0,0,0,.4)";
  document.body.appendChild(el);
  el.animate(
    [{ transform: "translateX(-50%) translateY(-14px) scale(.94)", opacity: 0 },
     { transform: "translateX(calc(-50% - 5px)) translateY(2px) scale(1.02)", opacity: 1, offset: 0.35 },
     { transform: "translateX(calc(-50% + 5px)) translateY(0)", offset: 0.55 },
     { transform: "translateX(calc(-50% - 3px))", offset: 0.72 },
     { transform: "translateX(-50%)", opacity: 1 }],
    { duration: 520, easing: "cubic-bezier(.2,1.4,.3,1)" },
  );
  document.body.animate(
    [{ transform: "translateX(0)" }, { transform: "translateX(-4px)" }, { transform: "translateX(4px)" }, { transform: "translateX(-2px)" }, { transform: "translateX(0)" }],
    { duration: 320, easing: "ease-out" },
  );
  setTimeout(() => { el.animate([{ opacity: 1 }, { opacity: 0, transform: "translateX(-50%) translateY(-8px)" }], { duration: 240 }).onfinish = () => el.remove(); }, 3400);
}
const inCommunity = () => typeof location !== "undefined" && location.pathname.startsWith("/comunidade");
const base = (message: string, opts?: ToastOptions) =>
  inCommunity() ? communityToast(message, "info") : (glassToast as (m: string, o?: unknown) => unknown)(message, convert(opts));

export const toast = Object.assign(base, {
  success: (m: string, o?: ToastOptions) => inCommunity() ? communityToast(m, "success") : glassToast.success(m, convert(o) as never),
  error: (m: string, o?: ToastOptions) => inCommunity() ? communityToast(m, "error") : glassToast.error(m, convert(o) as never),
  info: (m: string, o?: ToastOptions) => inCommunity() ? communityToast(m, "info") : glassToast.info(m, convert(o) as never),
  warning: (m: string, o?: ToastOptions) =>
    (glassToast as { warning?: typeof glassToast.info }).warning?.(m, convert(o) as never) ??
    glassToast.info(m, convert(o) as never),
  message: base,
  promise: <T,>(
    p: Promise<T>,
    opts: { loading: string; success: string; error: string },
  ) => glassToast.promise(p, opts as never),
});
