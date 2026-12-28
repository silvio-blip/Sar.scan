// Chaves de fornecedores: SÓ na BD Supabase privada (regra Zerox — nenhuma
// chave no projeto Vercel). Lidas no servidor via RPCs service-role:
// private.ai_provider_keys (get_ai_provider_keys, tabela existente live —
// é onde FIREBASE_SERVICE_ACCOUNT_JSON/CRON_SECRET são guardados) e,
// como fallback, private.server_secrets (get_server_secrets).
// Nunca env/Vercel, nunca cliente.
import { supabaseAdmin, hasServiceRoleKey } from "../integrations/supabase/client.server.js";

let cache: { secrets: Record<string, string>; at: number } | null = null;
const TTL_MS = 60 * 1000;

async function loadSecrets(): Promise<Record<string, string>> {
  if (!hasServiceRoleKey()) return {};
  if (cache && Date.now() - cache.at < TTL_MS) return cache.secrets;
  const secrets: Record<string, string> = {};
  for (const rpc of ["get_ai_provider_keys", "get_server_secrets"]) {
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
  const v = (secrets[name] ?? process.env[name])?.trim();
  return v && v !== "undefined" && v !== "null" ? v : null;
}

/** Stripe: lê EXCLUSIVAMENTE private.ai_provider_keys, sem fallback
 * para private.server_secrets/env/Vercel/código. */
export async function getPrivateAiSecret(name: string): Promise<string | null> {
  const { data, error } = await (supabaseAdmin as any).rpc("get_ai_provider_keys");
  if (error) throw new Error(`Falha a ler ${name} da BD privada: ${error.message || error}`);
  const row = ((data ?? []) as Array<{ key: string; value: string }>).find((r) => r.key === name);
  const v = row?.value?.trim();
  return v && v !== "undefined" && v !== "null" ? v : null;
}
