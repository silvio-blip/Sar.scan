import React from "react";
import { Download, X } from "lucide-react";
import { SarLogoMark } from "@/components/sar-logo";
import { useTranslation } from "@/lib/strings";
import { isNativeApp } from "@/lib/native-app";

// PWA: regista o service worker e oferece instalar no navegador
// (prompt nativo quando disponível; iOS recebe instrução curta).
type BIPEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };
export function PwaInstall() {
  const { t } = useTranslation();
  const [deferred, setDeferred] = React.useState<BIPEvent | null>(null);
  const iosHint = false;
  const [hidden, setHidden] = React.useState(() => {
    try { return Date.now() - Number(localStorage.getItem("sar-pwa-dismissed") || 0) < 14 * 864e5; } catch { return false; }
  });
  React.useEffect(() => {
    // CAUSA DO "CRASH" NO ARRANQUE/LOGIN (provada em headless): o SW
    // novo assumia o controlo segundos depois de abrir e o
    // controllerchange fazia window.location.reload() — a página do
    // login aparecia, caía e voltava. Nunca recarregar por troca de
    // SW: a rede-primeiro do SW entrega a versão nova na próxima
    // abertura/navegação sem derrubar a atual.
    // No APK não há SW: push é FCM nativo e os assets são locais.
    // Um SW antigo registado no WebView só servia bundle velho e
    // forçava esse reload — desregistar e limpar caches uma vez.
    if (isNativeApp()) {
      if ("serviceWorker" in navigator) {
        navigator.serviceWorker.getRegistrations()
          .then((regs) => Promise.all(regs.map((r) => r.unregister())))
          .catch(() => {});
        if ("caches" in window) {
          caches.keys()
            .then((ks) => Promise.all(ks.filter((k) => k.startsWith("sar-scan-")).map((k) => caches.delete(k))))
            .catch(() => {});
        }
      }
      setHidden(true);
      return;
    }
    let cleanupSw: (() => void) | undefined;
    if ("serviceWorker" in navigator && import.meta.env.PROD) {
      navigator.serviceWorker.register("/sw.js").then((reg) => {
        // Update adiado para fora do arranque (não competir com o
        // login) e ao voltar a ficar visível; sem reload nenhum.
        const check = () => { if (!document.hidden) void reg.update().catch(() => {}); };
        const idle = window.setTimeout(check, 15_000);
        document.addEventListener("visibilitychange", check);
        cleanupSw = () => { window.clearTimeout(idle); document.removeEventListener("visibilitychange", check); };
      }).catch(() => {});
    }
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone;
    if (standalone) { setHidden(true); return () => cleanupSw?.(); }
    // Sugestão de instalar SÓ computador/desktop (Zerox): nunca
    // Android/mobile/iOS. O prompt nativo é suprimido no head
    // (index.html) p/ Chrome nunca mostrar "Instalar aplicação"
    // no telemóvel; desktop usa o evento guardado.
    const isDesktop = window.matchMedia("(pointer: fine)").matches
      && window.innerWidth >= 1024
      && !/android|iphone|ipad|ipod|mobile/i.test(navigator.userAgent);
    if (!isDesktop) { setHidden(true); return () => cleanupSw?.(); }
    const onPrompt = () => {
      const bip = (window as unknown as { __sarBip?: BIPEvent }).__sarBip;
      if (bip) setDeferred(bip);
    };
    onPrompt();
    window.addEventListener("sar:bip", onPrompt);
    return () => { cleanupSw?.(); window.removeEventListener("sar:bip", onPrompt); };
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
