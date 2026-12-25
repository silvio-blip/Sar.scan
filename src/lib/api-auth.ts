import { supabase } from "@/integrations/supabase/client";

// Headers de autenticação para chamar a API do servidor (/api/*).
// O servidor deriva o utilizador deste token; user_id no body é ignorado.
export async function apiAuthHeaders(): Promise<Record<string, string>> {
  const { data } = await supabase.auth.getSession();
  const token = data.session?.access_token;
  return token ? { Authorization: `Bearer ${token}` } : {};
}
