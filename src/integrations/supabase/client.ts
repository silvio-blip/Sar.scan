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

const DEFAULT_SUPABASE_URL = "https://qqrynovbilducybxmlcj.supabase.co";
const DEFAULT_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_aGAq8EnRg0A4KXIl861x_A_bhmL2p4-";

function createSupabaseClient() {
  const SUPABASE_URL = cleanEnvValue(import.meta.env.VITE_SUPABASE_URL) || DEFAULT_SUPABASE_URL;
  const SUPABASE_PUBLISHABLE_KEY =
    cleanEnvValue(
      import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY,
    ) || DEFAULT_SUPABASE_PUBLISHABLE_KEY;

  return createClient<Database>(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY, {
    auth: {
      storage: typeof window !== "undefined" ? localStorage : undefined,
      persistSession: true,
      // Refresh gerido pelo AuthProvider (lock entre abas + backoff em
      // 429 sem deslogar): o autoRefreshToken do gotrue, a competir
      // entre abas/app/PWA com o mesmo refresh_token, gerava 429 e
      // SIGNED_OUT definitivo (sessão caía sozinha no navegador).
      autoRefreshToken: false,
      // PKCE: necessário para o retorno OAuth por deep link no Capacitor
      // (exchangeCodeForSession) e seguro também na web.
      flowType: "pkce",
      // false: a troca do ?code= é manual (auth-context). Com true, o
      // gotrue e a troca manual competiam pelo mesmo código/verifier
      // PKCE e a sessão acabada de criar era limpa (deslogava sozinho).
      detectSessionInUrl: false,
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
