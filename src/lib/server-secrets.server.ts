// Chaves de fornecedores: SÓ na BD Supabase privada (regra Zerox — nenhuma
// chave no projeto Vercel). Lidas no servidor via RPCs service-role:
// private.server_secrets (get_server_secrets) e, por compatibilidade,
// private.ai_provider_keys (get_ai_provider_keys). Nunca env, nunca cliente.
import { supabaseAdmin } from "../integrations/supabase/client.server.js";

let cache: { secrets: Record<string, string>; at: number } | null = null;
const TTL_MS = 60 * 1000;

async function loadSecrets(): Promise<Record<string, string>> {
  if (cache && Date.now() - cache.at < TTL_MS) return cache.secrets;
  const secrets: Record<string, string> = {};
  for (const rpc of ["get_server_secrets", "get_ai_provider_keys"]) {
    try {
      const { data, error } = await (supabaseAdmin as any).rpc(rpc);
      if (error) throw error;
      for (const row of (data ?? []) as Array<{ key: string; value: string }>) {
        if (row.key && row.value && !(row.key in secrets)) secrets[row.key] = row.value;
      }
    } catch (err: any) {
      console.error(`[Server Secrets] RPC ${rpc} falhou:`, err?.message || err);
    }
  }
  cache = { secrets, at: Date.now() };
  return secrets;
}

export async function getServerSecret(name: string): Promise<string | null> {
  const secrets = await loadSecrets();
  const v = secrets[name]?.trim();
  return v && v !== "undefined" && v !== "null" ? v : null;
}
