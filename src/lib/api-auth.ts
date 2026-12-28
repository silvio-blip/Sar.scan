import { supabase } from "@/integrations/supabase/client";

// Headers de autenticação para chamar a API do servidor (/api/*).
// O servidor deriva o utilizador deste token; user_id no body é ignorado.
// Como autoRefreshToken está desligado no cliente, renova preventivamente
// se o token estiver expirado ou perto de expirar (< 30s).
let refreshInflight: Promise<string | null> | null = null;

async function refreshAccessToken(): Promise<string | null> {
  if (refreshInflight) return refreshInflight;
  refreshInflight = (async () => {
    try {
      const { data, error } = await supabase.auth.refreshSession();
      if (error || !data.session?.access_token) return null;
      return data.session.access_token;
    } catch {
      return null;
    } finally {
      refreshInflight = null;
    }
  })();
  return refreshInflight;
}

export async function apiAuthHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const session = data.session;
  if (!session) return {};
  const expiresAtMs = (session.expires_at ?? 0) * 1000;
  const nearExpiry = expiresAtMs > 0 && expiresAtMs - Date.now() < 30_000;
  if (!session.access_token || nearExpiry) {
    const refreshed = await refreshAccessToken();
    if (refreshed) return { Authorization: `Bearer ${refreshed}` };
  }
  return session.access_token ? { Authorization: `Bearer ${session.access_token}` } : {};
}
