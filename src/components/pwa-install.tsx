import React from "react";
import { Download, X } from "lucide-react";
import { SarLogoMark } from "@/components/sar-logo";

// PWA: regista o service worker e oferece instalar no navegador
// (prompt nativo quando disponível; iOS recebe instrução curta).
type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
export function PwaInstall() {
  const [deferred, setDeferred] = React.useState<BIPEvent | null>(null);
  const [iosHint, setIosHint] = React.useState(false);
  const [hidden, setHidden] = React.useState(() => {
    try { return Date.now() - Number(localStorage.getItem("sar-pwa-dismissed") || 0) < 14 * 864e5; } catch { return false; }
  });
  React.useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone;
    const capacitor = !!(window as unknown as { Capacitor?: unknown }).Capacitor;
    if (standalone || capacitor) { setHidden(true); return; }
    if ("serviceWorker" in navigator && import.meta.env.PROD) navigator.serviceWorker.register("/sw.js").catch(() => {});
    const onPrompt = (e: Event) => { e.preventDefault(); setDeferred(e as BIPEvent); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    if (isIos) setIosHint(true);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);
  if (hidden || (!deferred && !iosHint)) return null;
  const dismiss = () => { try { localStorage.setItem("sar-pwa-dismissed", String(Date.now())); } catch {} setHidden(true); };
  const install = async () => { if (!deferred) return; await deferred.prompt(); const c = await deferred.userChoice; if (c.outcome === "accepted") setHidden(true); setDeferred(null); };
  return (
    <div className="fixed inset-x-3 bottom-[calc(env(safe-area-inset-bottom)+5.5rem)] z-50 mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-black/85 p-3 text-white shadow-xl ring-1 ring-white/15 backdrop-blur-md">
      <SarLogoMark className="size-10 shrink-0" />
      <div className="min-w-0 flex-1 text-sm leading-tight">
        <p className="font-semibold">Instalar o Sar scan</p>
        <p className="text-white/70">{deferred ? "Abre como app, direto do ecrã inicial." : "Partilhar → Adicionar ao ecrã principal."}</p>
      </div>
      {deferred && <button onClick={install} className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-emerald-500 px-3.5 py-2 text-sm font-semibold text-white"><Download className="size-4" />Instalar</button>}
      <button onClick={dismiss} aria-label="Fechar" className="shrink-0 rounded-full p-1.5 text-white/70"><X className="size-4" /></button>
    </div>
  );
}
