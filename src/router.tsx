import { QueryClient } from "@tanstack/react-query";
import { createRouter } from "@tanstack/react-router";
import { routeTree } from "./routeTree.gen";

export const getRouter = () => {
  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 60_000, // 60s: navegar entre abas não refaz pedidos nem re-renders
        gcTime: 1000 * 60 * 15, // 15 minutes garbage collection
        refetchOnWindowFocus: false, // voltar à app não dispara refetch/re-render em massa; pull-refresh e realtime atualizam
        refetchOnMount: true,
        refetchOnReconnect: true,
        retry: 1,
      },
    },
  });

  const router = createRouter({
    routeTree,
    context: { queryClient },
    scrollRestoration: true,
    defaultPreload: "intent",
    defaultPreloadStaleTime: 30_000, // preload de intenção não reexecuta loaders a cada toque
    defaultPendingMs: 0, // clique mostra skeleton da rota já, sem esperar 1s na página antiga
    defaultPendingMinMs: 0,
  });

  return router;
};
