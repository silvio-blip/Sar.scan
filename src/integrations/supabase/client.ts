import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";

// Cliente PÚBLICO do Supabase (browser e app Capacitor).
// Só pode usar a chave publishable/anon: a segurança vem das policies RLS.
// A service role key NUNCA entra aqui nem em qualquer variável VITE_* —
// ela ignora a RLS e vive apenas no servidor (client.server.ts).

function cleanEnvValue(val: string | undefined): string | undefined {
  if (!val) return val;
  let cleaned = val.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1);
  }
  return cleaned.trim();
}

function createSupabaseClient() {
  const SUPABASE_URL = cleanEnvValue(import.meta.env.VITE_SUPABASE_URL);
  const SUPABASE_PUBLISHABLE_KEY = cleanEnvValue(
    import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
      import.meta.env.VITE_SUPABASE_ANON_KEY,
  );

  if (!SUPABASE_URL || !SUPABASE_PUBLISHABLE_KEY) {
    const missing = [
      ...(!SUPABASE_URL ? ["VITE_SUPABASE_URL"] : []),
      ...(!SUPABASE_PUBLISHABLE_KEY ? ["VITE_SUPABASE_PUBLISHABLE_KEY"] : []),
    ];
    const message = `Variáveis públicas do Supabase ausentes: ${missing.join(", ")}. Configure-as nas variáveis de ambiente (ver .env.example).`;
    console.error(`[Supabase] ${message}`);

    if (import.meta.env.PROD) {
      // Placeholder para a app abrir e mostrar erro em vez de crashar no arranque.
      return createClient<Database>("https://placeholder-url.supabase.co", "placeholder-key", {
        auth: { persistSession: false },
      });
    }
    throw new Error(message);
  }

  return createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      storage: typeof window !== "undefined" ? localStorage : undefined,
      persistSession: true,
      autoRefreshToken: true,
      // PKCE: necessário para o retorno OAuth por deep link no Capacitor
      // (exchangeCodeForSession) e seguro também na web.
      flowType: "pkce",
      detectSessionInUrl: true,
    },
  });
}

let _supabase: ReturnType<typeof createSupabaseClient> | undefined;

export const supabase = new Proxy({} as ReturnType<typeof createSupabaseClient>, {
  get(_, prop, receiver) {
    if (!_supabase) _supabase = createSupabaseClient();
    return Reflect.get(_supabase, prop, receiver);
  },
});
