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
    rollupOptions: {
      output: {
        // Vendors em chunks próprios: download/parse em paralelo e cache
        // longa (um deploy de código da app já não invalida react/supabase/
        // motion/etc.). SEM catch-all "vendor": deps só-lazy (peerjs via
        // import() dinâmico, vaul, cmdk, input-otp...) têm de continuar fora
        // do arranque — um chunk genérico partilhado com o entry arrastava-as
        // para o login. NÃO agrupar charts/markdown/date: forçar esses
        // chunks arrastou vendor-charts (381 KB) para o modulepreload do
        // index — confirmado em build. Rotas lazy tratam deles.
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          const p = id.replace(/\\/g, "/");
          if (/node_modules\/(react|react-dom|scheduler|use-sync-external-store)\//.test(p))
            return "vendor-react";
          if (p.includes("node_modules/@tanstack/")) return "vendor-tanstack";
          if (p.includes("node_modules/@supabase/")) return "vendor-supabase";
          if (/node_modules\/(motion|framer-motion|motion-dom|motion-utils)\//.test(p))
            return "vendor-motion";
          if (/node_modules\/(@capacitor|@capacitor-community|@capgo)\//.test(p))
            return "vendor-capacitor";
          if (/node_modules\/(@radix-ui|@floating-ui)\//.test(p)) return "vendor-radix";
          if (p.includes("node_modules/lucide-react/")) return "vendor-icons";
          return undefined;
        },
      },
    },
  },
  // Worker do MapLibre é ESM (importa o shared): bundlar como módulo.
  worker: { format: "es" },
  envPrefix: ["VITE_"],
  server: {
    host: "0.0.0.0",
    port: 3000,
    strictPort: true,
  },
});
