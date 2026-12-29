import { getStripe } from "./stripe.server.js";
import { packById } from "./packs.js";
import {
  getCatalogPackPrice,
  getRecordedPackPurchase,
  grantPackPurchase,
  revokePackPurchase,
} from "./packs.server.js";

// Webhook é a verdade do pagamento Stripe (packs únicos).
// Assinatura inválida/sem segredo = rejeitado, sem fallback.
export async function handleStripeWebhook(payload: string | Buffer, signature: string | null) {
  const { stripe, webhookSecret } = await getStripe();
  if (!webhookSecret) {
    throw new Error("Webhook rejeitado: stripe_webhook_secret em falta na BD privada.");
  }
  if (!signature) throw new Error("Webhook rejeitado: assinatura Stripe em falta.");
  let event: any;
  try {
    event = await stripe.webhooks.constructEventAsync(payload, signature, webhookSecret);
  } catch (e: any) {
    throw new Error(`Webhook rejeitado: assinatura inválida (${e.message})`);
  }

  switch (event.type) {
    case "payment_intent.succeeded": {
      const intent = event.data.object;
      const userId = intent.metadata?.user_id;
      const pack = packById(intent.metadata?.pack || intent.metadata?.plan);
      if (!userId || !pack) break;
      const recorded = await getRecordedPackPurchase("stripe", intent.id);
      const expected = recorded?.amount_cents != null
        ? { amountCents: recorded.amount_cents, currency: recorded.currency || "eur" }
        : await getCatalogPackPrice(pack.id);
      if (
        (recorded && (recorded.user_id !== userId || recorded.pack_id !== pack.id)) ||
        intent.amount !== expected.amountCents ||
        intent.currency !== expected.currency
      ) {
        console.error("[Webhook] Valor não corresponde ao preço registado na BD; não concede.");
        break;
      }
      try {
        await grantPackPurchase({
          userId,
          gateway: "stripe",
          packId: pack.id,
          externalRef: intent.id,
          amountCents: intent.amount,
          currency: intent.currency,
          metadata: { source: "webhook", event_id: event.id },
        });
      } catch (err: any) {
        if (String(err?.message).includes("pack_not_higher")) {
          // Corrida entre gateways: já tem igual/maior, reembolsa.
          await stripe.refunds.create({ payment_intent: intent.id }).catch(() => {});
        } else {
          throw err; // Stripe repete o webhook
        }
      }
      break;
    }
    case "checkout.session.completed": {
      // Checkout antigo de pagamento único (créditos): concede pelo PI.
      const session = event.data.object;
      if (session.mode !== "payment" || session.payment_status !== "paid") break;
      const piId =
        typeof session.payment_intent === "string"
          ? session.payment_intent
          : session.payment_intent?.id;
      const userId = session.metadata?.user_id || session.client_reference_id;
      const pack = packById(session.metadata?.plan || "credits");
      if (!piId || !userId || !pack) break;
      const recorded = await getRecordedPackPurchase("stripe", piId);
      const expected = recorded?.amount_cents != null
        ? { amountCents: recorded.amount_cents, currency: recorded.currency || "eur" }
        : await getCatalogPackPrice(pack.id);
      if (
        (recorded && (recorded.user_id !== userId || recorded.pack_id !== pack.id)) ||
        session.amount_total !== expected.amountCents ||
        (session.currency || "eur") !== expected.currency
      ) {
        console.error("[Webhook] Valor checkout legado não corresponde ao preço registado na BD; não concede.");
        break;
      }
      await grantPackPurchase({
        userId,
        gateway: "stripe",
        packId: pack.id,
        externalRef: piId,
        amountCents: expected.amountCents,
        currency: expected.currency,
        metadata: { source: "legacy_checkout_webhook", event_id: event.id },
      }).catch((err: any) => {
        if (!String(err?.message).includes("pack_not_higher")) throw err;
      });
      break;
    }
    case "charge.refunded":
    case "charge.dispute.created": {
      const charge = event.data.object;
      const piId =
        typeof charge.payment_intent === "string"
          ? charge.payment_intent
          : charge.payment_intent?.id;
      if (piId) await revokePackPurchase("stripe", piId);
      break;
    }
    case "customer.subscription.deleted":
    case "customer.subscription.updated":
    case "invoice.payment_succeeded":
      // Legado: recorrências foram migradas para packs vitalícios.
      // Cancelar/renovar na Stripe nunca tira benefícios nem credita scans.
      break;
    default:
      break;
  }
  return { received: true };
}
