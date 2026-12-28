// Banner de push com a app aberta: ícone SVG personalizado animado,
// entra a deslizar/vibrar como chamada e abre o destino ao tocar.
import { useEffect, useRef, useState } from "react";
import { playSoftMessageSound, pushIcon, type PushPayload } from "@/lib/push";

export function PushBanner() {
  const [item, setItem] = useState<PushPayload | null>(null);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    const onPush = (e: Event) => {
      const detail = (e as CustomEvent<PushPayload>).detail;
      if (!detail?.title) return;
      // Mensagem com app aberta: só som soft, sem banner nem vibração.
      if (detail.type === "message") { playSoftMessageSound(); return; }
      setItem(detail);
      try {
        navigator.vibrate?.([180, 80, 180]);
      } catch {
        /* sem vibração */
      }
      if (timer.current) window.clearTimeout(timer.current);
      timer.current = window.setTimeout(() => setItem(null), 8000);
    };
    window.addEventListener("sar:push", onPush);
    return () => {
      window.removeEventListener("sar:push", onPush);
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, []);

  if (!item) return null;
  return (
    <button
      type="button"
      onClick={() => {
        setItem(null);
        if (item.url?.startsWith("/")) window.location.href = item.url;
      }}
      className="sar-push-banner fixed inset-x-3 top-[calc(env(safe-area-inset-top,0px)+10px)] z-[9999] flex items-center gap-3 rounded-[24px] bg-black/85 p-3 text-left text-white shadow-2xl backdrop-blur-xl"
    >
      <img src={pushIcon(item.type)} alt="" className="sar-push-icon size-12 shrink-0 rounded-2xl" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[15px] font-bold">{item.title}</span>
        <span className="block text-[13px] leading-snug text-white/75">{item.body}</span>
      </span>
      <style>{`
        @keyframes sar-push-in { 0% { transform: translateY(-120%); opacity: 0; } 100% { transform: translateY(0); opacity: 1; } }
        .sar-push-banner { animation: sar-push-in .28s cubic-bezier(.22,1,.36,1) both; }
      `}</style>
    </button>
  );
}
