// Catálogo único de packs Sar Scan (regra Zerox 2026-12-28):
// - packs de nível são VITALÍCIOS nos benefícios, sem validade nem
//   renovação; só se compra um nível MAIOR que o atual. O máximo
//   desativa todos os abaixo (não compráveis), no servidor e na UI.
// - pack avulso de scans compra-se infinitas vezes, mesmo no máximo.
// IDs internos weekly/monthly/yearly mantêm compatibilidade com a BD
// e com os produtos já criados; os nomes visíveis são packs, não prazos.
// PREÇO WEB NUNCA NO CÓDIGO (regra Zerox 2026-12-29): a fonte única é
// public.pack_catalog.web_amount_cents. UI lê a BD; servidor relê a BD
// em cada chamada Stripe. Cliente nunca envia amount.
export const PACKS = [
  {
    id: "weekly",
    tier: 1,
    label: "Pack Básico",
    scans: 30,
    playProductId: "semanal",
  },
  {
    id: "monthly",
    tier: 2,
    label: "Pack Premium",
    scans: 150,
    playProductId: "mensal",
  },
  {
    id: "yearly",
    tier: 3,
    label: "Pack Máximo",
    scans: 1200,
    playProductId: "anual",
  },
  {
    id: "credits",
    tier: 0,
    label: "Pack Avulso 50 Scans",
    scans: 50,
    playProductId: "creditos",
  },
] as const;

export type PackId = (typeof PACKS)[number]["id"];
export type LevelPackId = Exclude<PackId, "credits">;

export const packById = (id: string | null | undefined) =>
  PACKS.find((p) => p.id === id) ?? null;

export const packTier = (id: string | null | undefined): number =>
  packById(id)?.tier ?? 0;

/** Nível atual a partir da linha subscriptions (pack_tier novo ou plan legado). */
export function currentPackTier(sub: {
  pack_tier?: number | null;
  plan?: string | null;
  status?: string | null;
} | null | undefined): number {
  if (!sub) return 0;
  if (typeof sub.pack_tier === "number" && sub.pack_tier > 0) return sub.pack_tier;
  // Legado migrado: quem tinha plano registado fica com esse nível
  // vitalício, mesmo que o período antigo já tenha passado.
  return packTier(sub.plan);
}

export function canBuyPack(currentTier: number, packId: string): boolean {
  const pack = packById(packId);
  if (!pack) return false;
  if (pack.id === "credits") return true; // avulso: infinito, sempre
  return pack.tier > currentTier; // só maior; igual/inferior desativados
}
