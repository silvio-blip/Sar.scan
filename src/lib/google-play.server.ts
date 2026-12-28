import { google } from "googleapis";
import { createHash } from "crypto";
import { supabaseAdmin } from "../integrations/supabase/client.server.js";
import { authenticateToken } from "./auth.server.js";
import { getServerSecret } from "./server-secrets.server.js";
import { PACKS, packById, type PackId } from "./packs.js";
import { grantPackPurchase, revokePackPurchase } from "./packs.server.js";
import { cancelLegacyStripeSubscriptions } from "./stripe.server.js";

// Google Play Billing: só produtos únicos (packs), nunca assinaturas.
// Verificação fail-closed: sem credenciais na BD privada, sem confirmação
// da Google ou conta Sar diferente = sem scans. Chaves só BD privada.

const PLAY_PRODUCT_TO_PACK: Record<string, PackId> = Object.fromEntries(
  PACKS.map((p) => [p.playProductId, p.id]),
);

export const playTokenHash = (token: string) =>
  createHash("sha256").update(String(token)).digest("hex");

export const obfuscatedAccountIdFor = (userId: string) =>
  createHash("sha256").update(userId).digest("hex").slice(0, 64);

async function playClient() {
  const [serviceAccountJson, clientEmail, privateKeyRaw, packageName] = await Promise.all([
    getServerSecret("GOOGLE_PLAY_SERVICE_ACCOUNT_JSON"),
    getServerSecret("GOOGLE_PLAY_CLIENT_EMAIL"),
    getServerSecret("GOOGLE_PLAY_PRIVATE_KEY"),
    getServerSecret("GOOGLE_PLAY_PACKAGE_NAME"),
  ]);
  let email = clientEmail ?? "";
  let key = privateKeyRaw ? privateKeyRaw.replace(/\\n/g, "\n") : "";
  if (serviceAccountJson) {
    try {
      const parsed = JSON.parse(serviceAccountJson);
      email = parsed.client_email ?? email;
      key = parsed.private_key ?? key;
    } catch {
      throw new Error("GOOGLE_PLAY_SERVICE_ACCOUNT_JSON inválido na BD privada.");
    }
  }
  if (!email || !key) {
    throw new Error(
      "Google Play bloqueada: faltam credenciais do servidor na BD privada Supabase (GOOGLE_PLAY_SERVICE_ACCOUNT_JSON ou GOOGLE_PLAY_CLIENT_EMAIL + GOOGLE_PLAY_PRIVATE_KEY). Sem verificação da Google, nenhum pack é concedido.",
    );
  }
  const auth = new google.auth.JWT({
    email,
    key,
    scopes: ["https://www.googleapis.com/auth/androidpublisher"],
  });
  return {
    play: google.androidpublisher({ version: "v3", auth }),
    packageName: packageName || "com.sarscan.new",
  };
}

export async function verifyGooglePlayPurchaseInternal(data: {
  token: string;
  productId: string;
  purchaseToken: string;
}) {
  const user = await authenticateToken(data.token);
  const packId = PLAY_PRODUCT_TO_PACK[data.productId];
  if (!packId) {
    throw new Error(
      `Produto Play inválido (${data.productId}). Só packs únicos semanal/mensal/anual/creditos são aceites; assinaturas não.`,
    );
  }
  if (!data.purchaseToken) throw new Error("Token de compra Play em falta.");
  const pack = packById(packId)!;
  const { play, packageName } = await playClient();

  let purchase: any;
  try {
    const response = await play.purchases.products.get({
      packageName,
      productId: data.productId,
      token: data.purchaseToken,
    });
    purchase = response.data;
  } catch (err: any) {
    throw new Error(
      `Google não confirmou a compra (${err?.message || "erro Play API"}). Nenhum scan foi concedido.`,
    );
  }
  // purchaseState: 0 comprado, 1 cancelado, 2 pendente.
  if (purchase.purchaseState !== 0) {
    throw new Error("Compra Play não está paga/concluída. Nenhum scan foi concedido.");
  }
  const obfuscated =
    purchase.externalAccountIdentifiers?.obfuscatedExternalAccountId ??
    purchase.obfuscatedExternalAccountId ??
    null;
  const expectedHash = obfuscatedAccountIdFor(user.id);
  const legacyRaw = user.id.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 64);
  if (obfuscated && obfuscated !== expectedHash && obfuscated !== legacyRaw) {
    throw new Error(
      "Esta compra Play pertence a outra conta Sar Scan. Não foi transferida nem creditada nesta conta.",
    );
  }
  if (!obfuscated) {
    // Restore de compra antiga sem identificador: só aceita se o token
    // já estiver registado para esta mesma conta.
    const { data: existing } = await (supabaseAdmin as any)
      .from("pack_purchases")
      .select("user_id")
      .eq("gateway", "google_play")
      .eq("external_ref", playTokenHash(data.purchaseToken))
      .maybeSingle();
    if (!existing || existing.user_id !== user.id) {
      throw new Error(
        "Compra Play sem ligação à conta Sar Scan. Nenhum scan foi concedido.",
      );
    }
  }

  let grant;
  try {
    grant = await grantPackPurchase({
      userId: user.id,
      gateway: "google_play",
      packId,
      externalRef: playTokenHash(data.purchaseToken),
      externalOrderId: purchase.orderId ?? null,
      metadata: {
        play_product_id: data.productId,
        acknowledgement_state: purchase.acknowledgementState ?? null,
        consumption_state: purchase.consumptionState ?? null,
      },
    });
  } catch (err: any) {
    if (String(err?.message).includes("pack_not_higher")) {
      // Já tem igual/maior: tenta reembolsar a ordem em vez de ficar
      // com o pagamento sem entregar.
      let refunded = false;
      if (purchase.orderId) {
        try {
          await (play as any).orders.refund({ packageName, orderId: purchase.orderId });
          refunded = true;
        } catch {
          /* sem permissão de reembolso na conta de serviço */
        }
      }
      throw new Error(
        refunded
          ? "Já tinhas um pack igual ou maior ativo para sempre. A compra Play foi reembolsada."
          : "Já tinhas um pack igual ou maior ativo para sempre. Pede reembolso desta compra na Google Play; nenhum scan duplicado foi concedido.",
      );
    }
    throw err;
  }

  // Só depois de concedido: nível confirma (acknowledge, nunca consome,
  // para restore continuar a ver a compra); avulso consome para poder
  // comprar infinitas vezes.
  let finalizeWarning: string | null = null;
  try {
    if (packId === "credits") {
      if (purchase.consumptionState !== 1) {
        await play.purchases.products.consume({
          packageName,
          productId: data.productId,
          token: data.purchaseToken,
        });
      }
    } else if (purchase.acknowledgementState !== 1) {
      await play.purchases.products.acknowledge({
        packageName,
        productId: data.productId,
        token: data.purchaseToken,
      });
    }
  } catch (err: any) {
    finalizeWarning = err?.message || "finalização Play pendente";
    console.warn("[Play] Acknowledge/consume pendente:", finalizeWarning);
  }

  await (supabaseAdmin as any)
    .from("subscriptions")
    .update({
      play_product_id: data.productId,
      play_order_id: purchase.orderId ?? null,
      play_purchase_token_hash: playTokenHash(data.purchaseToken),
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", user.id);

  return {
    success: true,
    productId: data.productId,
    plan: packId,
    pack: packId,
    creditsGranted: grant.duplicate ? 0 : pack.scans,
    totalCredits: grant.balance,
    tier: grant.tier,
    duplicate: grant.duplicate,
    finalizeWarning,
  };
}

/** Sincroniza resumo vitalício e cancela recorrências legadas.
 * Nunca expira pack, nunca ressuscita assinatura. */
export async function syncSubscriptionStatusInternal(data: { token: string }) {
  const user = await authenticateToken(data.token);
  await cancelLegacyStripeSubscriptions(user.id);
  let { data: sub } = await (supabaseAdmin as any)
    .from("subscriptions")
    .select("*")
    .eq("user_id", user.id)
    .maybeSingle();
  if (!sub) {
    const initial = {
      user_id: user.id,
      status: "free",
      plan: null,
      pack_id: null,
      pack_tier: 0,
      pack_lifetime: false,
      ai_agent_enabled: false,
      scans_credits: 3,
      trial_end: null,
      current_period_end: null,
      updated_at: new Date().toISOString(),
    };
    await (supabaseAdmin as any).from("subscriptions").upsert(initial, { onConflict: "user_id" });
    sub = initial;
  } else if (sub.plan && (!sub.pack_tier || sub.pack_tier === 0)) {
    // Rede de segurança da migração para linhas legadas tardias.
    const tier = sub.plan === "weekly" ? 1 : sub.plan === "monthly" ? 2 : 3;
    const { data: updated } = await (supabaseAdmin as any)
      .from("subscriptions")
      .update({
        pack_id: sub.plan,
        pack_tier: tier,
        pack_lifetime: true,
        status: "active",
        ai_agent_enabled: true,
        trial_end: null,
        current_period_end: null,
        stripe_subscription_id: null,
        updated_at: new Date().toISOString(),
      })
      .eq("user_id", user.id)
      .select()
      .maybeSingle();
    if (updated) sub = updated;
  }
  return {
    subscription: sub,
    isCancelled: false,
    isExpired: false,
    status: sub.status,
    plan: sub.plan,
    pack: sub.pack_id ?? sub.plan,
    tier: sub.pack_tier ?? 0,
    lifetime: Boolean(sub.pack_lifetime || sub.plan),
    current_period_end: null,
    trial_end: null,
  };
}

/** Endpoint legado: packs vitalícios não se cancelam nem reativam. */
export async function cancelSubscriptionInternal(data: { token: string; immediate?: boolean }) {
  await authenticateToken(data.token);
  return {
    success: true,
    message:
      "Não há assinatura para cancelar. Os benefícios do teu pack são vitalícios e não há renovação nem cobrança automática.",
    isCancelled: false,
  };
}

export async function reactivateSubscriptionInternal(data: { token: string }) {
  await authenticateToken(data.token);
  return {
    success: true,
    message: "Não há assinatura para reativar. O pack continua ativo para sempre.",
    isCancelled: false,
  };
}

/** RTDN (Pub/Sub) quando configurado na Play Console: reembolso/anulação
 * revoga; compra única só concede se já houver intenção registada. */
export async function handlePlayRtdnInternal(body: any) {
  const encoded = body?.message?.data;
  if (!encoded) throw new Error("RTDN sem dados.");
  const notification = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
  const voided = notification.voidedPurchaseNotification;
  if (voided?.purchaseToken) {
    await revokePackPurchase("google_play", playTokenHash(voided.purchaseToken));
    return { received: true, voided: true };
  }
  return { received: true, ignored: true };
}
