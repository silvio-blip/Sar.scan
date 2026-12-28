import React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { Outlet, Link, createRootRouteWithContext, useRouter } from "@tanstack/react-router";

import { AuthProvider } from "@/lib/auth-context";
import { CallProvider } from "@/lib/CallContext";
import { GlassToaster } from "@/components/liquid-glass/glass-toast";
import { PwaInstall } from "@/components/pwa-install";
import { PushBanner } from "@/components/push-banner";
import { BiometricLockGate } from "@/components/biometric-lock-gate";

function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-7xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-xl font-semibold text-foreground">Página não encontrada</h2>
        <p className="mt-2 text-sm text-muted-foreground">A página que você procura não existe.</p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
          >
            Voltar
          </Link>
        </div>
      </div>
    </div>
  );
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  // Chunk de rota obsoleto apos deploy: recarregar uma vez busca o novo.
  React.useEffect(() => {
    // Chunk stale após deploy: limpar caches do SW e recarregar 1x
    // (trava de 60s em localStorage: sem loop entre aberturas).
    if (!/chunk|dynamically imported|Importing a module|Failed to fetch/i.test(error.message)) return;
    try {
      const last = Number(localStorage.getItem("sar-chunk-reload-at") || 0);
      if (Date.now() - last < 60_000) return;
      localStorage.setItem("sar-chunk-reload-at", String(Date.now()));
    } catch { /* sem storage: reload na mesma */ }
    (async () => {
      try {
        if ("caches" in window) {
          const ks = await caches.keys();
          await Promise.all(ks.filter((k) => k.startsWith("sar-scan-")).map((k) => caches.delete(k)));
        }
      } catch { /* segue para reload */ }
      window.location.reload();
    })();
  }, [error]);
  const router = useRouter();
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-xl font-semibold">Algo deu errado</h1>
        <p className="mt-2 text-sm text-muted-foreground">{error.message}</p>
        <button
          onClick={() => {
            router.invalidate();
            reset();
          }}
          className="mt-6 inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground hover:bg-primary/90"
        >
          Tentar novamente
        </button>
      </div>
    </div>
  );
}

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ErrorComponent,
});

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  // Pausa animações infinitas (marquee/shine/skeleton) com a app oculta:
  // zero frames gastos em background, efeito intacto ao voltar.
  React.useEffect(() => {
    const sync = () =>
      document.documentElement.toggleAttribute("data-doc-hidden", document.hidden);
    sync();
    document.addEventListener("visibilitychange", sync);
    return () => document.removeEventListener("visibilitychange", sync);
  }, []);
  return (
    <QueryClientProvider client={queryClient}>
      <AuthProvider>
        <CallProvider>
          <Outlet />
          {/* Notificação interna: bolha Liquid Glass a sair do topo, só faixa superior. */}
          <PwaInstall />
          <PushBanner />
          <BiometricLockGate />
          <div id="sar-top-wave-veil" aria-hidden="true" className="sar-top-wave-veil" />
          <GlassToaster gather={false} side="top" align="center" offset={10} labels={{ less: "Mostrar menos", clear: "Limpar" }} className="sar-toast-veil z-[99999] w-[min(26rem,calc(100vw-1.25rem))]" />
        </CallProvider>
      </AuthProvider>
    </QueryClientProvider>
  );
}
