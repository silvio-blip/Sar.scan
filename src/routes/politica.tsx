import { createFileRoute, Navigate } from "@tanstack/react-router";

// /politica é só um atalho: abre Direitos e Privacidade já no separador
// da privacidade, sem recarregar a página.
export const Route = createFileRoute("/politica")({
  component: () => (
    <Navigate to="/direitos-privacidade" search={{ tab: "privacidade" }} replace />
  ),
});
