import Stripe from "stripe";
import { supabaseAdmin } from "../integrations/supabase/client.server.js";
import { authenticateToken } from "./auth.server.js";
import { getPrivateAiSecret } from "./server-secrets.server.js";
import { PACKS, packById, type PackId } from "./packs.js";
import {
  assertCanBuyPack,
  createPendingPackPurchase,
  getAllCatalogPackPrices,
  getCatalogPackPrice,
  getRecordedPackPurchase,
  grantPackPurchase,
  type CatalogPackPrice,
} from "./packs.server.js";

// Stripe só no navegador, packs únicos incorporados no site.
// Chaves SÓ da BD privada Supabase (regra Zerox: nada na Vercel).
// A publishable key é pública por desenho e é entregue ao browser
// pelo servidor; nunca está no bundle nem em variáveis Vercel.

let _cached: {
  stripe: Stripe;
  secret: string;
  webhookSecret: string;
  publishableKey: string;
} | null = null;

// Conta Stripe Sar Scan (dashboard área restrita). As chaves na BD
// têm de pertencer a ESTA conta; chaves de outra conta fazem as
// tentativas desaparecer deste dashboard (causa provada 2026-12-28:
// BD tinha pk/sk_test_51ObLb7… ≠ Sar Scan acct_1RXl7gHPfjs0HNOo).
const SAR_SCAN_STRIPE_KEY_FRAGMENT = "51RXl7gHPfjs0HNOo";

async function loadKeys() {
  const [secret, webhookSecret, publishableKey] = await Promise.all([
    getPrivateAiSecret("stripe_secret_key"),
    getPrivateAiSecret("stripe_webhook_secret"),
    getPrivateAiSecret("stripe_publishable_key"),
  ]).then((v) => v.map((x) => x ?? ""));
  if (!secret) {
    throw new Error(
      "Stripe não configurada: falta stripe_secret_key na BD privada Supabase (private.ai_provider_keys).",
    );
  }
  // Linha placeholder na BD (TROCAR_PELA_CHAVE_PUBLICA_STRIPE) NÃO é
  // chave: só pk_live_/pk_test_ conta. Placeholder = falta, e o
  // checkout mostra o erro claro em vez de tentar arrancar inválido.
  const validPublishableKey = /^pk_(live|test)_/.test(publishableKey.trim())
    ? publishableKey.trim()
    : "";
  // Modo teste/live tem de coincidir nas duas chaves, senão a Stripe
  // rejeita a confirmação no browser.
  const secretMode = /^(sk|rk)_live_/.test(secret) ? "live" : /^(sk|rk)_test_/.test(secret) ? "test" : "";
  const pubMode = validPublishableKey.startsWith("pk_live_") ? "live" : validPublishableKey.startsWith("pk_test_") ? "test" : "";
  if (!secret.includes(SAR_SCAN_STRIPE_KEY_FRAGMENT) ||
      (validPublishableKey && !validPublishableKey.includes(SAR_SCAN_STRIPE_KEY_FRAGMENT))) {
    throw new Error(
      "Chaves Stripe da BD privada são de outra conta, não da Sar Scan. Atualiza stripe_secret_key e stripe_publishable_key em private.ai_provider_keys com as chaves da conta Sar Scan (mesmo modo teste/live).",
    );
  }
  if (secretMode && pubMode && secretMode !== pubMode) {
    throw new Error("Chaves Stripe em modos diferentes (teste/live) na BD privada. Corrige para as duas no mesmo modo.");
  }
  return { secret, webhookSecret, publishableKey: validPublishableKey };
}

export async function getStripe(forceRefresh = false) {
  const keys = await loadKeys();
  if (
    _cached &&
    _cached.secret === keys.secret &&
    _cached.webhookSecret === keys.webhookSecret &&
    _cached.publishableKey === keys.publishableKey &&
    !forceRefresh
  ) {
    return _cached;
  }
  const stripe = new Stripe(keys.secret, { apiVersion: "2024-12-18.acacia" as any });
  _cached = { stripe, ...keys };
  return _cached;
}

// Compatibilidade com imports antigos; tudo one-time agora.
// Sem amount: preço web só existe em pack_catalog.web_amount_cents.
export const PLANS_DEF = PACKS.map((p) => ({
  id: p.id,
  label: `sar.scan ${p.label}`,
  interval: "one_time" as const,
  scans: p.scans,
  trial_days: 0,
}));
export type PlanId = PackId;
export const getPlanScans = (planId: string): number => packById(planId)?.scans ?? 0;

async function authUser(token: string) {
  return authenticateToken(token);
}

async function ensureCustomer(
  stripe: Stripe,
  user: { id: string; email?: string },
): Promise<string> {
  const { data: sub } = await (supabaseAdmin as any)
    .from("subscriptions")
    .select("stripe_customer_id")
    .eq("user_id", user.id)
    .maybeSingle();
  const existing = sub?.stripe_customer_id as string | undefined;
  if (existing) {
    try {
      const customer = await stripe.customers.retrieve(existing);
      if (customer && !(customer as any).deleted) return existing;
    } catch {
      /* cria novo abaixo */
    }
  }
  const created = await stripe.customers.create({
    email: user.email,
    metadata: { user_id: user.id },
  });
  await (supabaseAdmin as any)
    .from("subscriptions")
    .upsert(
      { user_id: user.id, stripe_customer_id: created.id, updated_at: new Date().toISOString() },
      { onConflict: "user_id" },
    );
  return created.id;
}

async function ensureOneTimePrice(stripe: Stripe, pack: CatalogPackPrice): Promise<string> {
  const { data: existing } = await (supabaseAdmin as any)
    .from("stripe_products")
    .select("*")
    .eq("plan", pack.id)
    .maybeSingle();
  if (existing?.price_id) {
    try {
      const price = await stripe.prices.retrieve(existing.price_id);
      if (
        price.active &&
        !(price as any).deleted &&
        price.unit_amount === pack.amountCents &&
        price.currency === "eur" &&
        !price.recurring
      ) {
        return price.id;
      }
    } catch {
      /* recria abaixo */
    }
  }
  let productId: string | null = null;
  const products = await stripe.products.list({ limit: 100, active: true });
  const found = products.data.find(
    (p) => p.metadata?.pack === pack.id || p.metadata?.plan === pack.id,
  );
  if (found) productId = found.id;
  if (!productId) {
    const product = await stripe.products.create({
      name: `sar.scan ${pack.label}`,
      metadata: { pack: pack.id, plan: pack.id, scans: String(pack.scans), lifetime: "true" },
    });
    productId = product.id;
  }
  const prices = await stripe.prices.list({ product: productId, active: true, limit: 20 });
  let price = prices.data.find(
    (p) => p.unit_amount === pack.amountCents && p.currency === "eur" && !p.recurring,
  );
  if (!price) {
    price = await stripe.prices.create({
      product: productId,
      unit_amount: pack.amountCents,
      currency: "eur",
      metadata: { pack: pack.id, plan: pack.id },
    });
  }
  await (supabaseAdmin as any).from("stripe_products").upsert({
    plan: pack.id,
    product_id: productId,
    price_id: price.id,
    amount: pack.amountCents,
    currency: pack.currency,
    interval: "one_time",
    updated_at: new Date().toISOString(),
  });
  return price.id;
}

export async function syncStripePlansInternal(data: { token: string }) {
  const user = await authUser(data.token);
  const { data: roles } = await (supabaseAdmin as any)
    .from("user_roles")
    .select("role")
    .eq("user_id", user.id);
  if (!(roles ?? []).some((r: any) => r.role === "admin")) {
    throw new Error("Apenas admin pode sincronizar packs");
  }
  const { stripe } = await getStripe(true);
  const catalogPrices = await getAllCatalogPackPrices();
  const results = [];
  for (const pack of catalogPrices) {
    results.push({ plan: pack.id, priceId: await ensureOneTimePrice(stripe, pack) });
  }
  return { ok: true, results };
}

const PAY_METHODS = ["card","mb_way","multibanco","sepa_debit","ideal","bancontact","eps","p24","blik","boleto","paypal","klarna","revolut_pay","twint","swish","vipps","mobilepay","alipay","wechat_pay","cashapp","affirm","afterpay_clearpay","zip","amazon_pay","link"] as const;


// Métodos ATIVOS na conta Stripe (via chave da BD privada), filtrados
// pelos países onde cada método pode ser usado pelo comprador.
const METHOD_COUNTRIES: Record<string, string[] | "ALL"> = {
  card: "ALL", link: "ALL", paypal: "ALL", klarna: "ALL", revolut_pay: "ALL",
  amazon_pay: "ALL", alipay: "ALL", wechat_pay: "ALL",
  mb_way: ["PT"], multibanco: ["PT"],
  sepa_debit: ["PT","ES","FR","DE","IT","IE","FI","NL","BE","AT","LU","GR","EE","LV","LT","SK","SI","MT","CY","HR"],
  ideal: ["NL"], bancontact: ["BE"], eps: ["AT"], p24: ["PL"], blik: ["PL"],
  boleto: ["BR"], twint: ["CH"], swish: ["SE"], vipps: ["NO"], mobilepay: ["DK","FI"],
  cashapp: ["US"], affirm: ["US","CA"], afterpay_clearpay: ["US","GB","AU","NZ","CA"], zip: ["US"],
};
export async function listStripeCountryMethodsInternal(data: { token: string; country?: string }) {
  await authUser(data.token);
  const country = (data.country || "PT").toUpperCase().slice(0, 2);
  const { stripe } = await getStripe(true);
  let enabled: string[] = [];
  try {
    const configs: any = await (stripe as any).paymentMethodConfigurations.list({ limit: 10 });
    const cfg = configs.data.find((c: any) => c.is_default) ?? configs.data.find((c: any) => c.active) ?? configs.data[0];
    if (cfg) {
      for (const [type, pref] of Object.entries<any>(cfg)) {
        if (pref && typeof pref === "object" && "available" in pref && pref.available &&
            pref.display_preference?.value !== "off") enabled.push(type);
      }
    }
  } catch { /* fallback abaixo */ }
  if (!enabled.length) enabled = [...PAY_METHODS];
  const methods = enabled.filter((t) => {
    const c = METHOD_COUNTRIES[t];
    return c === "ALL" || (Array.isArray(c) && c.includes(country));
  });
  // Google/Apple Pay são carteiras sobre cartão: mostrar se cartão ativo.
  if (enabled.includes("card") && !methods.includes("wallet")) methods.push("wallet");
  const order = ["mb_way","multibanco","card","wallet","sepa_debit","ideal","bancontact","eps","blik","p24","twint","swish","vipps","mobilepay","boleto","paypal","klarna","revolut_pay","amazon_pay","link","alipay","wechat_pay","cashapp","affirm","afterpay_clearpay","zip"];
  methods.sort((a, b) => order.indexOf(a) - order.indexOf(b));
  return { country, methods, source: enabled.length ? "stripe" : "fallback" };
}

/** Checkout design Sar Scan: PaymentIntent só com o método escolhido. */
export async function createStripePaymentIntentInternal(data: {
  token: string;
  plan: PackId;
  savePaymentMethod?: boolean;
  method?: string;
  country?: string;
}) {
  const user = await authUser(data.token);
  const pack = packById(data.plan);
  if (!pack) throw new Error("Pack inválido.");
  await assertCanBuyPack(user.id, pack.id);
  // Fonte única e leitura neste momento: cliente só manda packId.
  const catalogPrices = await getAllCatalogPackPrices();
  const pricedPack = catalogPrices.find((p) => p.id === pack.id);
  if (!pricedPack) {
    throw new Error("Preço do pack indisponível na base de dados. Tenta novamente dentro de momentos.");
  }
  const { stripe, publishableKey } = await getStripe(true);
  if (!publishableKey) {
    throw new Error(
      "Pagamento bloqueado: falta stripe_publishable_key na BD privada Supabase.",
    );
  }
  const customerId = await ensureCustomer(stripe, user);
  // Billing completo (nome/e-mail/país) em todos os métodos: sem isto
  // o Radar bloqueava MB WAY/Multibanco/outros como highest_risk_level
  // mesmo em teste (charges blocked), só o cartão passava.
  const { data: profile } = await (supabaseAdmin as any)
    .from("profiles").select("nome,email").eq("id", user.id).maybeSingle();
  const billing = {
    name: String(profile?.nome || "").trim() || undefined,
    email: String(profile?.email || user.email || "").trim() || undefined,
    country: /^[A-Z]{2}$/.test(String(data.country || "").toUpperCase())
      ? String(data.country).toUpperCase() : "PT",
  };
  await stripe.customers.update(customerId, {
    ...(billing.name ? { name: billing.name } : {}),
    ...(billing.email ? { email: billing.email } : {}),
    address: { country: billing.country },
  }).catch(() => {});
  // Garante preços ÚNICOS (one-time) de TODOS os packs na Stripe:
  // recorrentes antigos (week/month/year) ficam inativos para compra;
  // PaymentIntent é pagamento único, nunca subscription/SetupIntent.
  for (const p of catalogPrices) await ensureOneTimePrice(stripe, p);
  const method = (PAY_METHODS as readonly string[]).includes(data.method || "")
    ? (data.method as string) : "card";
  const savable = method === "card" || method === "sepa_debit";
  const intent = await stripe.paymentIntents.create({
    amount: pricedPack.amountCents,
    currency: pricedPack.currency,
    customer: customerId,
    receipt_email: billing.email,
    payment_method_types: [method],
    ...(data.savePaymentMethod && savable ? { setup_future_usage: "off_session" as const } : {}),
    metadata: {
      user_id: user.id,
      pack: pack.id,
      plan: pack.id,
      scans: String(pricedPack.scans),
      lifetime: pack.id === "credits" ? "false" : "true",
    },
    description: `sar.scan ${pricedPack.label}`,
  });
  await createPendingPackPurchase({
    userId: user.id,
    gateway: "stripe",
    packId: pack.id,
    externalRef: intent.id,
    amountCents: pricedPack.amountCents,
    currency: pricedPack.currency,
  });
  return {
    clientSecret: intent.client_secret,
    paymentIntentId: intent.id,
    publishableKey,
    customerSessionClientSecret: null,
    pack: pack.id,
    method,
    billing,
    amount: pricedPack.amountCents,
    currency: pricedPack.currency,
    scans: pricedPack.scans,
  };
}

export async function verifyStripePaymentIntentInternal(
  token: string,
  paymentIntentId: string,
) {
  const user = await authUser(token);
  const { stripe } = await getStripe(true);
  const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
  if (intent.metadata?.user_id !== user.id) {
    throw new Error("Unauthorized: pagamento não pertence a este utilizador.");
  }
  const pack = packById(intent.metadata?.pack || intent.metadata?.plan);
  if (!pack) throw new Error("Pack do pagamento inválido.");
  // Valor aceite: registado pelo servidor na criação a partir da BD;
  // sem registo (legado), relê pack_catalog agora. Nunca cliente/código.
  const recorded = await getRecordedPackPurchase("stripe", intent.id);
  const expected = recorded?.amount_cents != null
    ? { amountCents: recorded.amount_cents, currency: recorded.currency || "eur" }
    : await getCatalogPackPrice(pack.id);
  if (
    (recorded && (recorded.user_id !== user.id || recorded.pack_id !== pack.id)) ||
    intent.amount !== expected.amountCents ||
    intent.currency !== expected.currency
  ) {
    throw new Error("Valor do pagamento não corresponde ao preço registado na base de dados.");
  }
  if (intent.status !== "succeeded") {
    return { success: false, status: intent.status, pack: pack.id };
  }
  try {
    const grant = await grantPackPurchase({
      userId: user.id,
      gateway: "stripe",
      packId: pack.id,
      externalRef: intent.id,
      amountCents: intent.amount,
      currency: intent.currency,
      metadata: { source: "verify_payment_intent" },
    });
    return { success: true, status: intent.status, ...grant };
  } catch (err: any) {
    if (String(err?.message).includes("pack_not_higher")) {
      // Pagou um nível que já não é maior (corrida entre gateways):
      // reembolsa em vez de ficar com o dinheiro sem entregar.
      await stripe.refunds.create({ payment_intent: intent.id }).catch(() => {});
      throw new Error(
        "Já tinhas um pack igual ou maior ativo. O pagamento foi reembolsado automaticamente.",
      );
    }
    throw err;
  }
}

/** Sessões Checkout antigas: só pagamento único concede; assinatura
 * legada não credita scans novos (migração vitalícia já tratou o nível). */
export async function verifyStripeSessionInternal(token: string, sessionId: string) {
  const user = await authUser(token);
  const { stripe } = await getStripe(true);
  const session = await stripe.checkout.sessions.retrieve(sessionId);
  const owner = session.metadata?.user_id || session.client_reference_id;
  if (owner && owner !== user.id) throw new Error("Unauthorized: sessão de outro utilizador.");
  const paymentIntentId =
    typeof session.payment_intent === "string"
      ? session.payment_intent
      : (session.payment_intent as any)?.id;
  if (session.mode === "payment" && paymentIntentId && session.payment_status === "paid") {
    // Garante metadata de utilizador para a verificação do PaymentIntent.
    const intent = await stripe.paymentIntents.retrieve(paymentIntentId);
    if (!intent.metadata?.user_id) {
      await stripe.paymentIntents.update(paymentIntentId, {
        metadata: {
          ...intent.metadata,
          user_id: user.id,
          pack: session.metadata?.plan || "credits",
          plan: session.metadata?.plan || "credits",
        },
      });
    }
    return verifyStripePaymentIntentInternal(token, paymentIntentId);
  }
  const { data: sub } = await (supabaseAdmin as any)
    .from("subscriptions")
    .select("plan, pack_tier, scans_credits, status")
    .eq("user_id", user.id)
    .maybeSingle();
  return {
    success: true,
    legacy: true,
    plan: sub?.plan ?? null,
    tier: sub?.pack_tier ?? 0,
    credits: sub?.scans_credits ?? 0,
    status: sub?.status ?? "free",
  };
}

function publicPaymentMethod(pm: Stripe.PaymentMethod, defaultId: string | null) {
  return {
    id: pm.id,
    type: pm.type,
    brand: pm.card?.brand ?? null,
    last4: pm.card?.last4 ?? null,
    expMonth: pm.card?.exp_month ?? null,
    expYear: pm.card?.exp_year ?? null,
    isDefault: pm.id === defaultId,
  };
}

export async function listStripePaymentMethodsInternal(data: { token: string }) {
  const user = await authUser(data.token);
  const { stripe, publishableKey } = await getStripe(true);
  const customerId = await ensureCustomer(stripe, user);
  const customer = (await stripe.customers.retrieve(customerId)) as Stripe.Customer;
  const defaultId =
    typeof customer.invoice_settings?.default_payment_method === "string"
      ? customer.invoice_settings.default_payment_method
      : (customer.invoice_settings?.default_payment_method as any)?.id ?? null;
  const methods = await stripe.customers.listPaymentMethods(customerId, { limit: 20 });
  return {
    publishableKey: publishableKey || null,
    methods: methods.data.map((pm) => publicPaymentMethod(pm, defaultId)),
  };
}

export async function createStripeSetupIntentInternal(data: { token: string; method?: string }) {
  const user = await authUser(data.token);
  const { stripe, publishableKey } = await getStripe(true);
  if (!publishableKey) {
    throw new Error(
      "Adicionar método bloqueado: falta stripe_publishable_key na BD privada Supabase.",
    );
  }
  const customerId = await ensureCustomer(stripe, user);
  const method = data.method === "sepa_debit" ? "sepa_debit" : "card";
  const intent = await stripe.setupIntents.create({
    customer: customerId,
    payment_method_types: [method],
    usage: "off_session",
    metadata: { user_id: user.id },
  });
  return {
    clientSecret: intent.client_secret,
    publishableKey,
    customerSessionClientSecret: null,
  };
}

async function ownedPaymentMethod(stripe: Stripe, customerId: string, pmId: string) {
  const pm = await stripe.paymentMethods.retrieve(pmId);
  const owner = typeof pm.customer === "string" ? pm.customer : (pm.customer as any)?.id;
  if (owner !== customerId) throw new Error("Método de pagamento de outra conta.");
  return pm;
}

export async function setDefaultStripePaymentMethodInternal(data: {
  token: string;
  paymentMethodId: string;
}) {
  const user = await authUser(data.token);
  const { stripe } = await getStripe(true);
  const customerId = await ensureCustomer(stripe, user);
  await ownedPaymentMethod(stripe, customerId, data.paymentMethodId);
  await stripe.customers.update(customerId, {
    invoice_settings: { default_payment_method: data.paymentMethodId },
  });
  return listStripePaymentMethodsInternal(data);
}

export async function deleteStripePaymentMethodInternal(data: {
  token: string;
  paymentMethodId: string;
}) {
  const user = await authUser(data.token);
  const { stripe } = await getStripe(true);
  const customerId = await ensureCustomer(stripe, user);
  await ownedPaymentMethod(stripe, customerId, data.paymentMethodId);
  await stripe.paymentMethods.detach(data.paymentMethodId);
  return listStripePaymentMethodsInternal(data);
}

/** Migração: cancela recorrências Stripe legadas sem tirar benefícios
 * (o nível já ficou vitalício na BD). Nunca cobra outra vez. */
export async function cancelLegacyStripeSubscriptions(userId: string): Promise<number> {
  try {
    const { stripe } = await getStripe(true);
    const { data: sub } = await (supabaseAdmin as any)
      .from("subscriptions")
      .select("stripe_customer_id, stripe_subscription_id")
      .eq("user_id", userId)
      .maybeSingle();
    const ids = new Set<string>();
    if (sub?.stripe_subscription_id) ids.add(sub.stripe_subscription_id);
    if (sub?.stripe_customer_id) {
      const list = await stripe.subscriptions.list({
        customer: sub.stripe_customer_id,
        status: "all",
        limit: 20,
      });
      for (const s of list.data) {
        if (["active", "trialing", "past_due", "unpaid"].includes(s.status)) ids.add(s.id);
      }
    }
    let cancelled = 0;
    for (const id of ids) {
      try {
        await stripe.subscriptions.cancel(id);
        cancelled += 1;
      } catch {
        /* já cancelada/inexistente nesta conta */
      }
    }
    if (ids.size > 0) {
      await (supabaseAdmin as any)
        .from("subscriptions")
        .update({ stripe_subscription_id: null, updated_at: new Date().toISOString() })
        .eq("user_id", userId);
    }
    return cancelled;
  } catch (err: any) {
    console.warn("[Stripe] Cancelar recorrências legadas falhou:", err?.message);
    return 0;
  }
}
