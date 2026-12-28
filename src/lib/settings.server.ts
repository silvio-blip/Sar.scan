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

const SETTINGS_TTL_MS = 60 * 1000;
const SETTINGS_ERROR_TTL_MS = 5 * 1000;
let settingsCache: { data: AppSettings; expiresAt: number } | null = null;
let settingsInflight: Promise<AppSettings> | null = null;

export async function getAppSettings(): Promise<AppSettings> {
  const now = Date.now();
  if (settingsCache && now < settingsCache.expiresAt) {
    return settingsCache.data;
  }
  if (settingsInflight) {
    return settingsInflight;
  }

  settingsInflight = (async () => {
    try {
      const { data, error } = await (supabaseAdmin as any)
        .from("app_settings")
        .select("key, value")
        .in("key", [...PUBLIC_SETTING_KEYS]);

      if (error) {
        console.error("[Settings] Erro ao consultar app_settings:", error);
        const fallback = settingsCache?.data ?? {};
        settingsCache = { data: fallback, expiresAt: Date.now() + SETTINGS_ERROR_TTL_MS };
        return fallback;
      }

      const settings: AppSettings = {};
      if (data && Array.isArray(data)) {
        for (const row of data) {
          if (row.key && (PUBLIC_SETTING_KEYS as readonly string[]).includes(row.key)) {
            settings[row.key] = row.value ? String(row.value).trim() : "";
          }
        }
      }
      settingsCache = { data: settings, expiresAt: Date.now() + SETTINGS_TTL_MS };
      return settings;
    } catch (err) {
      console.error("[Settings] Exceção ao consultar app_settings:", err);
      const fallback = settingsCache?.data ?? {};
      settingsCache = { data: fallback, expiresAt: Date.now() + SETTINGS_ERROR_TTL_MS };
      return fallback;
    } finally {
      settingsInflight = null;
    }
  })();

  return settingsInflight;
}

export function invalidateSettingsCache() {
  settingsCache = null;
  settingsInflight = null;
}

export async function getSetting(key: string, envName?: string): Promise<string | undefined> {
  const settings = await getAppSettings();
  if (settings[key]) return settings[key];
  if (envName && process.env[envName]) return process.env[envName];
  return undefined;
}
