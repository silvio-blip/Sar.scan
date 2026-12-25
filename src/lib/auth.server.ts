import { supabaseAdmin } from "../integrations/supabase/client.server.js";

// Autenticação do servidor: o utilizador vem SEMPRE do token validado
// pelo Supabase Auth (auth.getUser verifica a assinatura do JWT).
// Nunca confiar em user_id vindo no body, nem descodificar o JWT à mão.

export type AuthenticatedUser = { id: string; email?: string };

export async function authenticateToken(
  token: string | undefined | null,
): Promise<AuthenticatedUser> {
  if (!token || typeof token !== "string" || !token.trim()) {
    throw new Error("Unauthorized: Missing JWT token.");
  }
  const cleanToken = token.trim().startsWith("Bearer ")
    ? token.trim().substring(7).trim()
    : token.trim();

  const { data, error } = await (supabaseAdmin as any).auth.getUser(cleanToken);
  if (error || !data?.user?.id) {
    throw new Error("Unauthorized: Invalid session.");
  }
  return { id: data.user.id, email: data.user.email };
}

/** Lê o header Authorization de um pedido Express e devolve o utilizador. */
export async function requireUser(req: {
  headers: Record<string, string | string[] | undefined>;
}): Promise<AuthenticatedUser> {
  const header = req.headers.authorization;
  return authenticateToken(Array.isArray(header) ? header[0] : header);
}

export async function isAdminUser(userId: string): Promise<boolean> {
  const { data } = await (supabaseAdmin as any)
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  return !!data?.some((r: { role: string }) => r.role === "admin");
}
