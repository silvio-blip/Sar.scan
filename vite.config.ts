import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { TanStackRouterVite } from "@tanstack/router-vite-plugin";
import tailwindcss from "@tailwindcss/vite";
import tsConfigPaths from "vite-tsconfig-paths";
import { BRAND_FILES } from "./src/lib/brand-assets";

// Emite og-image/icons (binários guardados em base64) como ficheiros reais.
const brandFilesPlugin = {
  name: "sar-brand-files",
  generateBundle(this: { emitFile: (f: object) => void }) {
    for (const [fileName, b64] of Object.entries(BRAND_FILES))
      this.emitFile({ type: "asset", fileName, source: Buffer.from(b64, "base64") });
  },
};

// SEGURANÇA: só variáveis VITE_* (públicas) chegam ao bundle.
// Nunca expor prefixos como SUPABASE_ nem injetar segredos via `define`
// (a service role key já esteve aqui e tem de ser tratada como comprometida
// se algum build publicado a incluiu).
export default defineConfig({
  // autoCodeSplitting: cada rota só carrega o seu código (recharts, markdown,
  // admin, premium... fora do bundle inicial — decisivo em telemóveis fracos).
  plugins: [TanStackRouterVite({ autoCodeSplitting: true }), react(), tsConfigPaths(), tailwindcss(), brandFilesPlugin],
  build: {
    target: "es2020",
    cssCodeSplit: true,
    modulePreload: { polyfill: false },
    assetsInlineLimit: 4096,
    chunkSizeWarningLimit: 600,
    sourcemap: false,
    reportCompressedSize: false, // build mais rápido, sem custo runtime
  },
  envPrefix: ["VITE_"],
  server: {
    host: "0.0.0.0",
    port: 3000,
    strictPort: true,
  },
});
