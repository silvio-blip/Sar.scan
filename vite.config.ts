import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { TanStackRouterVite } from "@tanstack/router-vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import tsConfigPaths from "vite-tsconfig-paths";

// SEGURANÇA: só variáveis VITE_* (públicas) chegam ao bundle.
// Nunca expor prefixos como SUPABASE_ nem injetar segredos via `define`
// (a service role key já esteve aqui e tem de ser tratada como comprometida
// se algum build publicado a incluiu).
export default defineConfig({
  plugins: [TanStackRouterVite(), react(), tsConfigPaths(), tailwindcss()],
  envPrefix: ["VITE_"],
  server: {
    host: "0.0.0.0",
    port: 3000,
    strictPort: true,
  },
});
