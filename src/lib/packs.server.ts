import { supabaseAdmin } from "../integrations/supabase/client.server.js";
import { currentPackTier, packById, type PackId } from "./packs.js";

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
