// Server-side Supabase client helper.
// Uses service role key when configured (bypasses RLS for trusted server operations).
// When SUPABASE_SERVICE_ROLE_KEY is absent (e.g. local/preview runtime), callers can
// use createSupabaseUserClient(accessToken) to validate sessions and query under full
// user-scoped RLS with the public publishable key.
import { createClient } from "@supabase/supabase-js";
import type { Database } from "./types";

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

export function getSupabaseServerUrl(): string {
  return (
    cleanEnvValue(process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL) ||
    DEFAULT_SUPABASE_URL
  );
}

export function getSupabaseServerPublishableKey(): string {
  return (
    cleanEnvValue(
      process.env.SUPABASE_PUBLISHABLE_KEY ||
        process.env.SUPABASE_ANON_KEY ||
        process.env.VITE_SUPABASE_PUBLISHABLE_KEY ||
        process.env.VITE_SUPABASE_ANON_KEY,
    ) || DEFAULT_SUPABASE_PUBLISHABLE_KEY
  );
}

export function hasServiceRoleKey(): boolean {
  return Boolean(cleanEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY));
}

export function createSupabaseUserClient(accessToken?: string) {
  const url = getSupabaseServerUrl();
  const key = getSupabaseServerPublishableKey();
  return createClient<Database>(url, key, {
    auth: {
      storage: undefined,
      persistSession: false,
      autoRefreshToken: false,
    },
    global: accessToken
      ? {
          headers: {
            Authorization: `Bearer ${accessToken}`,
          },
        }
      : undefined,
  });
}

function createSupabaseAdminClient() {
  const SUPABASE_URL = getSupabaseServerUrl();
  const SUPABASE_SERVICE_ROLE_KEY = cleanEnvValue(process.env.SUPABASE_SERVICE_ROLE_KEY);

  if (!SUPABASE_URL || !SUPABASE_SERVICE_ROLE_KEY) {
    const missing = [
      ...(!SUPABASE_URL ? ["SUPABASE_URL"] : []),
      ...(!SUPABASE_SERVICE_ROLE_KEY ? ["SUPABASE_SERVICE_ROLE_KEY"] : []),
    ];
    const message = `Erro no Servidor: Variáveis de conexão ausentes (${missing.join(", ")}). Usando verificação JWT via chave pública + RLS quando aplicável.`;
    console.warn(`[Supabase Admin] ${message}`);
    return createClient<Database>("https://placeholder-url.supabase.co", "placeholder-key", {
      auth: { persistSession: false },
    });
  }

  return createClient<Database>(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, {
    auth: {
      storage: undefined,
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

let _supabaseAdmin: ReturnType<typeof createSupabaseAdminClient> | undefined;

// Server-side Supabase client with service role - bypasses RLS
// SECURITY: Only use this for trusted server-side operations, never expose to client code
export const supabaseAdmin = new Proxy({} as ReturnType<typeof createSupabaseAdminClient>, {
  get(_, prop, receiver) {
    if (!_supabaseAdmin) _supabaseAdmin = createSupabaseAdminClient();
    return Reflect.get(_supabaseAdmin, prop, receiver);
  },
});
