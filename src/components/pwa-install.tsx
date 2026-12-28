import React from "react";
import { Download, X } from "lucide-react";
import { SarLogoMark } from "@/components/sar-logo";
import { useTranslation } from "@/lib/strings";

// PWA: regista o service worker e oferece instalar no navegador
// (prompt nativo quando disponível; iOS recebe instrução curta).
type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
export function PwaInstall() {
  const { t } = useTranslation();
  const [deferred, setDeferred] = React.useState<BIPEvent | null>(null);
  const [iosHint, setIosHint] = React.useState(false);
  const [hidden, setHidden] = React.useState(() => {
    try { return Date.now() - Number(localStorage.getItem("sar-pwa-dismissed") || 0) < 14 * 864e5; } catch { return false; }
  });
  React.useEffect(() => {
    // SW regista SEMPRE (também standalone/APK): é ele que tira o
    // telemóvel de bundle/estado velho. Update + reload único quando
    // um SW novo assume o controlo (nunca em loop, nunca 1ª instalação).
    if ("serviceWorker" in navigator && import.meta.env.PROD) {
      const hadController = !!navigator.serviceWorker.controller;
      navigator.serviceWorker.register("/sw.js").then((reg) => {
        void reg.update().catch(() => {});
        const check = () => { if (!document.hidden) void reg.update().catch(() => {}); };
        document.addEventListener("visibilitychange", check);
      }).catch(() => {});
      navigator.serviceWorker.addEventListener("controllerchange", () => {
        if (!hadController) return;
        try {
          if (sessionStorage.getItem("sar-sw-reloaded")) return;
          sessionStorage.setItem("sar-sw-reloaded", "1");
        } catch { /* sem storage: reload na mesma, uma vez por troca */ }
        window.location.reload();
      });
    }
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone;
    const capacitor = !!(window as unknown as { Capacitor?: unknown }).Capacitor;
    if (standalone || capacitor) { setHidden(true); return; }
    const onPrompt = (e: Event) => { e.preventDefault(); setDeferred(e as BIPEvent); };
    window.addEventListener("beforeinstallprompt", onPrompt);
    const isIos = /iphone|ipad|ipod/i.test(navigator.userAgent);
    if (isIos) setIosHint(true);
    return () => window.removeEventListener("beforeinstallprompt", onPrompt);
  }, []);
  if (hidden || (!deferred && !iosHint)) return null;
  const dismiss = () => { try { localStorage.setItem("sar-pwa-dismissed", String(Date.now())); } catch { /* ignore storage errors */ } setHidden(true); };
  const install = async () => { if (!deferred) return; await deferred.prompt(); const c = await deferred.userChoice; if (c.outcome === "accepted") setHidden(true); setDeferred(null); };
  return (
    <div className="fixed inset-x-3 bottom-[calc(var(--main-padding-bottom,92px)+var(--safe-bottom,0px)+8px)] z-[35] mx-auto flex max-w-md items-center gap-3 rounded-2xl bg-black/85 p-3 text-white shadow-xl ring-1 ring-white/15 backdrop-blur-md">
      <SarLogoMark className="size-10 shrink-0" />
      <div className="min-w-0 flex-1 text-sm leading-tight">
        <p className="font-semibold">{t("pwa.title")}</p>
        <p className="text-white/70">{deferred ? t("pwa.descNative") : t("pwa.descIos")}</p>
      </div>
      {deferred && <button onClick={install} className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#aeff00] px-3.5 py-2 text-sm font-semibold text-[#0e1600]"><Download className="size-4" />{t("pwa.install")}</button>}
      <button onClick={dismiss} aria-label={t("pwa.close")} className="shrink-0 rounded-full p-1.5 text-white/70"><X className="size-4" /></button>
    </div>
  );
}
