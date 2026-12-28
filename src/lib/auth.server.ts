import { createHash } from "node:crypto";
import { supabaseAdmin } from "../integrations/supabase/client.server.js";

// Autenticação do servidor: o utilizador vem SEMPRE do token validado
// pelo Supabase Auth (auth.getUser verifica a assinatura do JWT).
// Nunca confiar em user_id vindo no body, nem descodificar o JWT à mão.

export type AuthenticatedUser = { id: string; email?: string };

const AUTH_CACHE_TTL_MS = 30 * 1000;
const ADMIN_CACHE_TTL_MS = 60 * 1000;
const MAX_CACHE_ENTRIES = 500;

const tokenCache = new Map<string, { user: AuthenticatedUser; expiresAt: number }>();
const tokenInflight = new Map<string, Promise<AuthenticatedUser>>();
const adminCache = new Map<string, { isAdmin: boolean; expiresAt: number }>();
const adminInflight = new Map<string, Promise<boolean>>();

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

function pruneMap<V extends { expiresAt: number }>(map: Map<string, V>, now: number) {
  if (map.size < MAX_CACHE_ENTRIES) return;
  for (const [k, v] of map) {
    if (v.expiresAt <= now) map.delete(k);
  }
  while (map.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    map.delete(oldestKey);
  }
}

export async function authenticateToken(
  token: string | undefined | null,
): Promise<AuthenticatedUser> {
  if (!token || typeof token !== "string" || !token.trim()) {
    throw new Error("Unauthorized: Missing JWT token.");
  }
  const cleanToken = token.trim().startsWith("Bearer ")
    ? token.trim().substring(7).trim()
    : token.trim();
  if (!cleanToken) {
    throw new Error("Unauthorized: Missing JWT token.");
  }

  const key = hashToken(cleanToken);
  const now = Date.now();
  const cached = tokenCache.get(key);
  if (cached && cached.expiresAt > now) {
    return cached.user;
  }

  const pending = tokenInflight.get(key);
  if (pending) return pending;

  const promise = (async () => {
    try {
      const { data, error } = await (supabaseAdmin as any).auth.getUser(cleanToken);
      if (error || !data?.user?.id) {
        throw new Error("Unauthorized: Invalid session.");
      }
      const user: AuthenticatedUser = { id: data.user.id, email: data.user.email };
      pruneMap(tokenCache, Date.now());
      tokenCache.set(key, { user, expiresAt: Date.now() + AUTH_CACHE_TTL_MS });
      return user;
    } finally {
      tokenInflight.delete(key);
    }
  })();

  tokenInflight.set(key, promise);
  return promise;
}

/** Lê o header Authorization de um pedido Express e devolve o utilizador. */
export async function requireUser(req: {
  headers: Record<string, string | string[] | undefined>;
}): Promise<AuthenticatedUser> {
  const header = req.headers.authorization;
  return authenticateToken(Array.isArray(header) ? header[0] : header);
}

export async function isAdminUser(userId: string): Promise<boolean> {
  const now = Date.now();
  const cached = adminCache.get(userId);
  if (cached && cached.expiresAt > now) {
    return cached.isAdmin;
  }

  const pending = adminInflight.get(userId);
  if (pending) return pending;

  const promise = (async () => {
    try {
      const { data } = await (supabaseAdmin as any)
        .from("user_roles")
        .select("role")
        .eq("user_id", userId);
      const isAdmin = !!data?.some((r: { role: string }) => r.role === "admin");
      pruneMap(adminCache, Date.now());
      adminCache.set(userId, { isAdmin, expiresAt: Date.now() + ADMIN_CACHE_TTL_MS });
      return isAdmin;
    } finally {
      adminInflight.delete(userId);
    }
  })();

  adminInflight.set(userId, promise);
  return promise;
}
