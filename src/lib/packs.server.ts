import { supabaseAdmin } from "../integrations/supabase/client.server.js";
import { currentPackTier, PACKS, packById, type PackId } from "./packs.js";

export type CatalogPackPrice = {
  id: PackId;
  tier: number;
  label: string;
  scans: number;
  amountCents: number;
  currency: string;
  playProductId: string;
  lifetime: boolean;
  repeatable: boolean;
};

function catalogPriceFromRow(row: any): CatalogPackPrice {
  const pack = packById(row?.id);
  const amountCents = Number(row?.web_amount_cents);
  const currency = String(row?.currency || "").toLowerCase();
  if (!pack || row?.active !== true || !Number.isInteger(amountCents) || amountCents <= 0 || currency !== "eur") {
    throw new Error(
      "Preço do pack indisponível na base de dados. Tenta novamente dentro de momentos.",
    );
  }
  return {
    id: pack.id,
    tier: Number(row.tier),
    label: String(row.label || pack.label),
    scans: Number(row.scans),
    amountCents,
    currency,
    playProductId: String(row.play_product_id || pack.playProductId),
    lifetime: row.lifetime === true,
    repeatable: row.repeatable === true,
  };
}

/** Preços web lidos da BD neste momento, sem cache e sem fallback no código. */
export async function getAllCatalogPackPrices(): Promise<CatalogPackPrice[]> {
  const { data, error } = await (supabaseAdmin as any)
    .from("pack_catalog")
    .select("id,tier,label,scans,web_amount_cents,currency,play_product_id,lifetime,repeatable,active")
    .eq("active", true);
  if (error) {
    throw new Error(`Preços dos packs indisponíveis na base de dados: ${error.message}`);
  }
  const byId = new Map((data ?? []).map((row: any) => [row.id, catalogPriceFromRow(row)]));
  return PACKS.map((pack) => {
    const price = byId.get(pack.id);
    if (!price) {
      throw new Error(
        "Preço do pack indisponível na base de dados. Tenta novamente dentro de momentos.",
      );
    }
    return price;
  });
}

export async function getCatalogPackPrice(packId: string): Promise<CatalogPackPrice> {
  const pack = packById(packId);
  if (!pack) throw new Error("Pack inválido.");
  const { data, error } = await (supabaseAdmin as any)
    .from("pack_catalog")
    .select("id,tier,label,scans,web_amount_cents,currency,play_product_id,lifetime,repeatable,active")
    .eq("id", pack.id)
    .maybeSingle();
  if (error) {
    throw new Error(`Preço do pack indisponível na base de dados: ${error.message}`);
  }
  return catalogPriceFromRow(data);
}

/** Valor registado pelo servidor quando o PaymentIntent foi criado a partir da BD. */
export async function getRecordedPackPurchase(gateway: string, externalRef: string) {
  const { data, error } = await (supabaseAdmin as any)
    .from("pack_purchases")
    .select("user_id,pack_id,amount_cents,currency,status")
    .eq("gateway", gateway)
    .eq("external_ref", externalRef)
    .maybeSingle();
  if (error) throw new Error(`Falha ao verificar compra registada: ${error.message}`);
  return data as {
    user_id: string;
    pack_id: PackId;
    amount_cents: number | null;
    currency: string | null;
    status: string;
  } | null;
}

export type GrantResult = {
  granted: boolean;
  duplicate: boolean;
  purchase_id: string;
  pack: PackId;
  tier: number;
  balance: number;
};

export async function getCurrentPackTier(userId: string): Promise<number> {
  const { data, error } = await (supabaseAdmin as any)
    .from("subscriptions")
    .select("plan, pack_tier, pack_id, status, scans_credits")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw new Error(`Falha ao ler pack atual: ${error.message}`);
  return currentPackTier(data);
}

export async function assertCanBuyPack(userId: string, packId: string): Promise<number> {
  const pack = packById(packId);
  if (!pack) throw new Error("Pack inválido.");
  const tier = await getCurrentPackTier(userId);
  if (pack.id !== "credits" && pack.tier <= tier) {
    throw new Error(
      tier >= 3
        ? "Já tens o Pack Máximo ativo para sempre. Os packs abaixo estão desativados; o Pack Avulso de scans continua disponível."
        : "Só podes comprar um pack maior que o teu pack atual. O igual e os abaixo estão desativados.",
    );
  }
  return tier;
}

export async function createPendingPackPurchase(opts: {
  userId: string;
  gateway: "stripe" | "google_play";
  packId: PackId;
  externalRef: string;
  amountCents: number;
  currency: string;
}): Promise<string> {
  const { data, error } = await (supabaseAdmin as any).rpc(
    "create_pack_purchase_pending",
    {
      p_user_id: opts.userId,
      p_gateway: opts.gateway,
      p_pack_id: opts.packId,
      p_external_ref: opts.externalRef,
      p_amount_cents: opts.amountCents,
      p_currency: opts.currency,
    },
  );
  if (error) {
    if (String(error.message).includes("pack_not_higher")) {
      throw new Error("Só podes comprar um pack maior que o teu pack atual.");
    }
    throw new Error(`Falha ao registar compra: ${error.message}`);
  }
  return data as string;
}

export async function grantPackPurchase(opts: {
  userId: string;
  gateway: "stripe" | "google_play" | "migration";
  packId: PackId;
  externalRef: string;
  amountCents?: number | null;
  currency?: string | null;
  externalOrderId?: string | null;
  metadata?: Record<string, unknown>;
}): Promise<GrantResult> {
  const { data, error } = await (supabaseAdmin as any).rpc("grant_pack_purchase", {
    p_user_id: opts.userId,
    p_gateway: opts.gateway,
    p_pack_id: opts.packId,
    p_external_ref: opts.externalRef,
    p_amount_cents: opts.amountCents ?? null,
    p_currency: opts.currency ?? null,
    p_external_order_id: opts.externalOrderId ?? null,
    p_metadata: opts.metadata ?? {},
  });
  if (error) {
    if (String(error.message).includes("pack_not_higher")) {
      throw new Error("pack_not_higher");
    }
    throw new Error(`Falha ao conceder pack: ${error.message}`);
  }
  return data as GrantResult;
}

export async function revokePackPurchase(
  gateway: "stripe" | "google_play",
  externalRef: string,
): Promise<void> {
  const { error } = await (supabaseAdmin as any).rpc("revoke_pack_purchase", {
    p_gateway: gateway,
    p_external_ref: externalRef,
  });
  if (error) console.error("[Packs] revoke falhou:", error.message);
}
