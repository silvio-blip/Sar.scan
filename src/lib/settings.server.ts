import { supabaseAdmin } from "../integrations/supabase/client.server.js";

// Configurações NÃO secretas guardadas na tabela app_settings.
// Só chaves campaign_* são lidas da base de dados (são as únicas que o
// cliente/admin gerem). Segredos (Stripe, Gemini, Groq, SMTP, FCM,
// Google Play) vivem APENAS em variáveis de ambiente do servidor —
// nunca nesta tabela, para não ficarem legíveis via RLS/admin.
export type AppSettings = {
  campaign_enabled?: string;
  campaign_start_date?: string;
  campaign_end_date?: string;
  campaign_bonus_scans?: string;
  campaign_free_ai_days?: string;
  [key: string]: string | undefined;
};

const PUBLIC_SETTING_KEYS = [
  "campaign_enabled",
  "campaign_start_date",
  "campaign_end_date",
  "campaign_bonus_scans",
  "campaign_free_ai_days",
] as const;

export async function getAppSettings(): Promise<AppSettings> {
  try {
    const { data, error } = await (supabaseAdmin as any)
      .from("app_settings")
      .select("key, value")
      .in("key", [...PUBLIC_SETTING_KEYS]);

    if (error) {
      console.error("[Settings] Erro ao consultar app_settings:", error);
      return {};
    }

    const settings: AppSettings = {};
    if (data && Array.isArray(data)) {
      for (const row of data) {
        if (row.key && (PUBLIC_SETTING_KEYS as readonly string[]).includes(row.key)) {
          settings[row.key] = row.value ? String(row.value).trim() : "";
        }
      }
    }
    return settings;
  } catch (err) {
    console.error("[Settings] Exceção ao consultar app_settings:", err);
    return {};
  }
}

export function invalidateSettingsCache() {
  // Mantido para compatibilidade
}

export async function getSetting(key: string, envName?: string): Promise<string | undefined> {
  const settings = await getAppSettings();
  if (settings[key]) return settings[key];
  if (envName && process.env[envName]) return process.env[envName];
  return undefined;
}
