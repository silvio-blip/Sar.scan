// Pessoa da Comunidade (leve, sem UI): permite lazy-load dos painéis
// sem arrastar community-panels inteiro para o arranque do mapa.
export interface Person {
  id: string;
  name: string;
  avatarUrl: string | null;
  username: string | null;
}
type Rec = Record<string, unknown>;
const rec = (v: unknown): Rec => (v && typeof v === "object" ? (v as Rec) : {});
const str = (v: unknown): string => (v == null ? "" : String(v));
export function toPerson(raw: unknown): Person | null {
  const r = rec(raw);
  const inner = rec(r.profile ?? r.friend ?? r.peer ?? r.user ?? r.other);
  const src = Object.keys(inner).length ? { ...r, ...inner } : r;
  const id = str(src.userId ?? src.user_id ?? src.friend_id ?? src.peer_id ?? src.id);
  if (!id) return null;
  return {
    id,
    name: [src.displayName, src.nome, src.name, src.username].map(str).find((v) => v.trim()) ?? "Utilizador Sar Scan",
    avatarUrl: (src.avatarUrl ?? src.avatar_url ?? null) as string | null,
    username: (src.username ?? src.handle ?? null) as string | null,
  };
}
