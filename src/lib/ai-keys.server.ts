import { supabaseAdmin, hasServiceRoleKey } from "../integrations/supabase/client.server.js";
import { loadEnv } from "./env-loader.server.js";

loadEnv();

/**
 * Chaves de IA guardadas na base de dados (só servidor).
 * Fonte principal: tabela privada private.ai_provider_keys, lida via RPC
 * get_ai_provider_keys() apenas com service-role (RLS fechada, sem grants
 * a anon/authenticated).
 * Fallback seguro: variáveis de ambiente do servidor (process.env, nunca VITE_*),
 * usado quando a service-role não está configurada no ambiente de execução ou
 * quando uma chave específica não está presente na BD.
 */
export type AiKeyName =
  | "MISTRAL_API_KEY"
  | "CLOUDFLARE_API_TOKEN"
  | "CLOUDFLARE_ACCOUNT_ID"
  | "OPENROUTER_API_KEY"
  | "GEMINI_API_KEY"
  | "GROQ_API_KEY"
  | "MISTRAL_VISION_MODEL"
  | "CLOUDFLARE_VISION_MODEL"
  | "OPENROUTER_VISION_MODEL";

function clean(val: string | undefined | null): string | null {
  if (!val) return null;
  let v = String(val).trim();
  if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
    v = v.slice(1, -1).trim();
  }
  return v && v !== "undefined" && v !== "null" ? v : null;
}

let cache: { keys: Record<string, string>; at: number } | null = null;
let inflight: Promise<Record<string, string>> | null = null;
const TTL_MS = 60 * 1000;

async function loadDbKeys(): Promise<Record<string, string>> {
  if (!hasServiceRoleKey()) {
    // Sem service-role a RPC privada nunca pode ler as chaves: erro
    // visível nos logs, nunca silêncio a fingir "sem IA".
    console.error("[AI Keys] SUPABASE_SERVICE_ROLE_KEY ausente no servidor: chaves da BD inacessíveis.");
    return {};
  }
  if (cache && Date.now() - cache.at < TTL_MS) return cache.keys;
  if (inflight) return inflight;

  inflight = (async () => {
    try {
      const { data, error } = await (supabaseAdmin as any).rpc("get_ai_provider_keys");
      if (error) throw error;
      const keys: Record<string, string> = {};
      for (const row of (data ?? []) as Array<{ key: string; value: string }>) {
        const v = clean(row.value);
        if (row.key && v) keys[row.key] = v;
      }
      cache = { keys, at: Date.now() };
      console.log("[AI Keys] chaves na BD:", Object.keys(keys).sort().join(",") || "(nenhuma)");
      return keys;
    } catch (err: any) {
      console.error("[AI Keys] RPC get_ai_provider_keys falhou:", err?.message || err);
      cache = { keys: {}, at: Date.now() - TTL_MS + 5000 };
      return {};
    } finally {
      inflight = null;
    }
  })();

  return inflight;
}

export async function getAiKey(name: AiKeyName): Promise<string | null> {
  const db = await loadDbKeys();
  // Regra Zerox: chaves de IA só na BD privada, nunca env/Vercel.
  return clean(db[name]);
}
