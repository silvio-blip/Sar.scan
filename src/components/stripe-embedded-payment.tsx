import { useEffect, useMemo, useRef, useState } from "react";
import { loadStripe } from "@stripe/stripe-js";
import {
  Building2,
  CreditCard,
  Landmark,
  Loader2,
  Lock,
  Plus,
  ShieldCheck,
  Smartphone,
  Star,
  Trash2,
  Wallet,
} from "lucide-react";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { toast } from "@/lib/toast";
import type { PackId } from "@/lib/packs";
import {
  createStripePaymentIntent,
  createStripeSetupIntent,
  deleteStripePaymentMethod,
  listStripePaymentMethods,
  setDefaultStripePaymentMethod,
  verifyStripePaymentIntent,
  type StripeSavedMethod,
} from "@/lib/stripe.functions";

// Checkout 100% design Sar Scan. A Stripe trabalha só por baixo:
// campos de cartão/IBAN tokenizados (nunca vemos o número completo),
// sem Payment Element nem qualquer visual da Stripe no ecrã.

type MethodId =
  | "card"
  | "mb_way"
  | "multibanco"
  | "sepa_debit"
  | "ideal"
  | "bancontact"
  | "eps"
  | "p24"
  | "blik"
  | "boleto";

const METHOD_LABEL: Record<MethodId, { label: string; hint: string; Icon: any }> = {
  card: { label: "Cartão", hint: "Visa · Mastercard", Icon: CreditCard },
  mb_way: { label: "MB WAY", hint: "Telemóvel", Icon: Smartphone },
  multibanco: { label: "Multibanco", hint: "Referência", Icon: Building2 },
  sepa_debit: { label: "Débito SEPA", hint: "IBAN", Icon: Landmark },
  ideal: { label: "iDEAL", hint: "Banco NL", Icon: Landmark },
  bancontact: { label: "Bancontact", hint: "Banco BE", Icon: CreditCard },
  eps: { label: "EPS", hint: "Banco AT", Icon: Landmark },
  p24: { label: "Przelewy24", hint: "Banco PL", Icon: Landmark },
  blik: { label: "BLIK", hint: "Código app", Icon: Smartphone },
  boleto: { label: "Boleto", hint: "Referência BR", Icon: Wallet },
};

// Métodos relevantes por país do utilizador, país primeiro.
const METHODS_BY_COUNTRY: Record<string, MethodId[]> = {
  PT: ["mb_way", "card", "multibanco"],
  ES: ["card", "sepa_debit"],
  FR: ["card", "sepa_debit"],
  DE: ["card", "sepa_debit"],
  IT: ["card", "sepa_debit"],
  IE: ["card", "sepa_debit"],
  FI: ["card", "sepa_debit"],
  NL: ["ideal", "card", "sepa_debit"],
  BE: ["bancontact", "card", "sepa_debit"],
  AT: ["eps", "card", "sepa_debit"],
  PL: ["blik", "p24", "card"],
  BR: ["card", "boleto"],
};
const COUNTRIES = [
  ["PT", "Portugal"], ["ES", "Espanha"], ["FR", "França"], ["DE", "Alemanha"],
  ["IT", "Itália"], ["NL", "Países Baixos"], ["BE", "Bélgica"], ["AT", "Áustria"],
  ["PL", "Polónia"], ["IE", "Irlanda"], ["FI", "Finlândia"], ["GB", "Reino Unido"],
  ["US", "Estados Unidos"], ["BR", "Brasil"], ["CH", "Suíça"], ["SE", "Suécia"],
  ["DK", "Dinamarca"], ["NO", "Noruega"], ["LU", "Luxemburgo"], ["GR", "Grécia"],
] as const;

function detectCountry(): string {
  try {
    const saved = localStorage.getItem("sar-pay-country");
    if (saved) return saved;
    const region = new Intl.Locale(navigator.language).region;
    if (region) return region.toUpperCase();
  } catch { /* ignore */ }
  return "PT";
}

const fieldCls =
  "flex h-[52px] items-center rounded-[16px] border border-black/10 bg-white px-4 text-[15px] text-neutral-900 outline-none transition focus-within:border-lime-600 focus-within:ring-2 focus-within:ring-lime-600/25";
const inputCls = "w-full bg-transparent outline-none placeholder:text-black/35";

const elementStyle = {
  base: {
    fontFamily: "inherit",
    fontSize: "15px",
    color: "#171717",
    "::placeholder": { color: "rgba(0,0,0,0.35)" },
  },
  invalid: { color: "#dc2626" },
};

async function stripeFor(publishableKey: string) {
  const stripe: any = await loadStripe(publishableKey);
  if (!stripe) throw new Error("Pagamento indisponível neste navegador.");
  return stripe;
}

function MethodGrid({
  country, setCountry, method, setMethod, methods,
}: {
  country: string; setCountry: (c: string) => void;
  method: MethodId; setMethod: (m: MethodId) => void; methods: MethodId[];
}) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[13px] font-semibold uppercase tracking-wide text-black/50">Pagar com</p>
        <select
          aria-label="País de pagamento"
          value={country}
          onChange={(e) => { setCountry(e.target.value); localStorage.setItem("sar-pay-country", e.target.value); }}
          className="max-w-[150px] rounded-full bg-black/[0.05] px-3 py-1.5 text-[13px] font-medium text-neutral-900 outline-none"
        >
          {COUNTRIES.map(([code, name]) => (
            <option key={code} value={code}>{name}</option>
          ))}
          {!COUNTRIES.some(([c]) => c === country) && <option value={country}>{country}</option>}
        </select>
      </div>
      <div className="grid grid-cols-3 gap-2">
        {methods.map((m) => {
          const { label, hint, Icon } = METHOD_LABEL[m];
          const active = method === m;
          return (
            <button
              key={m}
              type="button"
              onClick={() => setMethod(m)}
              aria-pressed={active}
              className={`flex min-w-0 flex-col items-start gap-1 rounded-[16px] border p-3 text-left transition ${
                active
                  ? "border-lime-600 bg-lime-600/[0.08] ring-1 ring-lime-600/40"
                  : "border-black/10 bg-white hover:border-black/25"
              }`}
            >
              <Icon className={`size-5 ${active ? "text-lime-700" : "text-neutral-900"}`} />
              <span className="w-full truncate text-[13px] font-bold text-neutral-900">{label}</span>
              <span className="w-full truncate text-[11px] text-black/50">{hint}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function StripeEmbeddedPayment({
  token, packId, packLabel, priceLabel, onSuccess, onCancel,
}: {
  token: string; packId: PackId; packLabel: string; priceLabel: string;
  onSuccess: (result: any) => void; onCancel: () => void;
}) {
  const [country, setCountry] = useState(detectCountry);
  const methods = useMemo(() => METHODS_BY_COUNTRY[country] ?? ["card"], [country]);
  const [method, setMethod] = useState<MethodId>(methods[0]);
  const [saved, setSaved] = useState<StripeSavedMethod[]>([]);
  const [useSaved, setUseSaved] = useState<string | null>(null);
  const [saveMethod, setSaveMethod] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [phone, setPhone] = useState("");
  const [blikCode, setBlikCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [voucher, setVoucher] = useState<any>(null);
  const [waiting, setWaiting] = useState(false);
  const numRef = useRef<HTMLDivElement>(null);
  const expRef = useRef<HTMLDivElement>(null);
  const cvcRef = useRef<HTMLDivElement>(null);
  const ibanRef = useRef<HTMLDivElement>(null);
  const elsRef = useRef<any>(null);
  const stripeRef = useRef<any>(null);
  const keyRef = useRef<string>("");

  useEffect(() => { if (!methods.includes(method)) setMethod(methods[0]); }, [methods, method]);

  useEffect(() => {
    listStripePaymentMethods(token)
      .then((d) => {
        setSaved(d.methods);
        if (d.publishableKey) keyRef.current = d.publishableKey;
        const def = d.methods.find((m) => m.isDefault) ?? d.methods[0];
        if (def) setUseSaved(def.id);
      })
      .catch(() => {});
  }, [token]);

  // Monta os campos tokenizados nos nossos contentores, só quando
  // o método escolhido precisa deles.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (useSaved) return;
      if (method !== "card" && method !== "sepa_debit") return;
      if (!keyRef.current) {
        const d = await listStripePaymentMethods(token).catch(() => null);
        if (d?.publishableKey) keyRef.current = d.publishableKey;
      }
      if (!keyRef.current || cancelled) return;
      const stripe = await stripeFor(keyRef.current);
      if (cancelled) return;
      stripeRef.current = stripe;
      const elements = stripe.elements({ locale: "pt" });
      elsRef.current = elements;
      if (method === "card") {
        elements.create("cardNumber", { style: elementStyle, placeholder: "1234 1234 1234 1234" }).mount(numRef.current);
        elements.create("cardExpiry", { style: elementStyle }).mount(expRef.current);
        elements.create("cardCvc", { style: elementStyle }).mount(cvcRef.current);
      } else {
        elements.create("iban", { style: elementStyle, supportedCountries: ["SEPA"] }).mount(ibanRef.current);
      }
    })().catch((e) => setError(e?.message || "Pagamento indisponível."));
    return () => { cancelled = true; };
  }, [method, useSaved, token]);

  const pollVerify = async (intentId: string) => {
    for (let i = 0; i < 10; i += 1) {
      const v = await verifyStripePaymentIntent({ token, paymentIntentId: intentId });
      if (v.success) return v;
      await new Promise((r) => setTimeout(r, 1500));
    }
    return null;
  };

  const pay = async () => {
    setBusy(true);
    setError(null);
    try {
      const chosen: MethodId = useSaved ? "card" : method;
      const intent = await createStripePaymentIntent({
        token, plan: packId, savePaymentMethod: saveMethod && !useSaved, method: chosen,
      });
      keyRef.current = intent.publishableKey;
      const stripe = stripeRef.current ?? (await stripeFor(intent.publishableKey));
      stripeRef.current = stripe;
      const returnUrl = `${window.location.origin}/premium?stripe_return=1`;
      let result: any;
      if (useSaved) {
        result = await stripe.confirmCardPayment(intent.clientSecret, { payment_method: useSaved });
      } else if (chosen === "card") {
        const card = elsRef.current?.getElement("cardNumber");
        if (!card) throw new Error("Preenche os dados do cartão.");
        result = await stripe.confirmCardPayment(intent.clientSecret, {
          payment_method: { card, billing_details: { name: name || undefined } },
          ...(saveMethod ? { setup_future_usage: "off_session" } : {}),
        });
      } else if (chosen === "mb_way") {
        const digits = phone.replace(/\D/g, "");
        if (digits.length < 9) throw new Error("Escreve o número MB WAY (9 dígitos).");
        result = await stripe.confirmMbWayPayment(intent.clientSecret, {
          payment_method: { billing_details: { phone: `+351${digits.slice(-9)}` } },
        });
        if (!result.error) setWaiting(true);
      } else if (chosen === "multibanco") {
        if (!name || !email) throw new Error("Nome e e-mail para a referência Multibanco.");
        result = await stripe.confirmMultibancoPayment(intent.clientSecret, {
          payment_method: { billing_details: { name, email } },
        });
        const details = result?.paymentIntent?.next_action?.multibanco_display_details;
        if (details) { setVoucher(details); setBusy(false); return; }
      } else if (chosen === "sepa_debit") {
        const iban = elsRef.current?.getElement("iban");
        if (!iban || !name || !email) throw new Error("Nome, e-mail e IBAN são essenciais.");
        result = await stripe.confirmSepaDebitPayment(intent.clientSecret, {
          payment_method: { sepa_debit: iban, billing_details: { name, email } },
          ...(saveMethod ? { setup_future_usage: "off_session" } : {}),
        });
      } else {
        result = await stripe.confirmPayment({
          clientSecret: intent.clientSecret,
          confirmParams: {
            return_url: returnUrl,
            payment_method_data: {
              type: chosen,
              billing_details: { name: name || undefined, email: email || undefined },
              ...(chosen === "blik" ? { blik: { code: blikCode } } : {}),
            },
          },
          redirect: "if_required",
        });
      }
      if (result?.error) throw new Error(result.error.message);
      const verified = await pollVerify(intent.paymentIntentId);
      if (verified) { onSuccess(verified); return; }
      toast.info("Pagamento a confirmar. O pack ativa assim que for confirmado.");
      onSuccess({ success: false, pending: true });
    } catch (e: any) {
      setError(e?.message || "Pagamento não concluído.");
      setWaiting(false);
    } finally {
      setBusy(false);
    }
  };

  if (voucher) {
    return (
      <div className="space-y-4 text-left">
        <p className="font-bold text-neutral-900">Paga no Multibanco</p>
        <div className="space-y-2 rounded-[18px] bg-black/[0.04] p-4 text-[15px] text-neutral-900">
          <p>Entidade <b className="float-right tabular-nums">{voucher.entity}</b></p>
          <p>Referência <b className="float-right tabular-nums">{voucher.reference}</b></p>
          <p>Valor <b className="float-right">{priceLabel}</b></p>
        </div>
        <p className="text-sm text-black/55">O pack ativa automaticamente depois do pagamento.</p>
        <GlassButton material="tinted" size="lg" onClick={() => onSuccess({ success: false, pending: true })}
          className="w-full bg-primary text-[15px] text-primary-foreground" style={{ height: 52 }}>
          Entendido
        </GlassButton>
      </div>
    );
  }

  return (
    <div className="space-y-4 text-left">
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-bold text-neutral-900">{packLabel}</p>
          <p className="text-sm text-black/55">Pagamento único · sem renovação</p>
        </div>
        <span className="text-xl font-extrabold text-neutral-900">{priceLabel}</span>
      </div>

      {saved.length > 0 && (
        <div className="space-y-2">
          {saved.map((m) => (
            <button key={m.id} type="button" onClick={() => setUseSaved(m.id)}
              className={`flex w-full items-center gap-3 rounded-[16px] border p-3.5 text-left ${
                useSaved === m.id ? "border-lime-600 bg-lime-600/[0.08]" : "border-black/10 bg-white"}`}>
              <CreditCard className="size-5 shrink-0 text-neutral-900" />
              <span className="min-w-0 flex-1 truncate text-sm font-semibold capitalize text-neutral-900">
                {m.brand || m.type} •••• {m.last4}
                {m.isDefault && <span className="ml-2 text-xs text-lime-700">Principal</span>}
              </span>
              {useSaved === m.id && <ShieldCheck className="size-4 shrink-0 text-lime-700" />}
            </button>
          ))}
          <button type="button" onClick={() => setUseSaved(null)}
            className={`flex w-full items-center gap-3 rounded-[16px] border p-3.5 text-left ${
              !useSaved ? "border-lime-600 bg-lime-600/[0.08]" : "border-black/10 bg-white"}`}>
            <Plus className="size-5 shrink-0 text-neutral-900" />
            <span className="text-sm font-semibold text-neutral-900">Outro método</span>
          </button>
        </div>
      )}

      {!useSaved && (
        <>
          <MethodGrid country={country} setCountry={setCountry} method={method} setMethod={setMethod} methods={methods} />
          {method === "card" && (
            <div className="space-y-2">
              <div className={fieldCls}><div ref={numRef} className="w-full" /></div>
              <div className="grid grid-cols-2 gap-2">
                <div className={fieldCls}><div ref={expRef} className="w-full" /></div>
                <div className={fieldCls}><div ref={cvcRef} className="w-full" /></div>
              </div>
            </div>
          )}
          {method === "mb_way" && (
            <div className={fieldCls}>
              <span className="mr-2 font-semibold text-black/50">+351</span>
              <input className={inputCls} inputMode="tel" autoComplete="tel" placeholder="912 345 678"
                value={phone} onChange={(e) => setPhone(e.target.value)} />
            </div>
          )}
          {method === "sepa_debit" && (
            <div className="space-y-2">
              <div className={fieldCls}><input className={inputCls} placeholder="Nome completo" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></div>
              <div className={fieldCls}><input className={inputCls} placeholder="E-mail" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
              <div className={fieldCls}><div ref={ibanRef} className="w-full" /></div>
            </div>
          )}
          {(method === "multibanco" || method === "boleto") && (
            <div className="space-y-2">
              <div className={fieldCls}><input className={inputCls} placeholder="Nome completo" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} /></div>
              <div className={fieldCls}><input className={inputCls} placeholder="E-mail" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
            </div>
          )}
          {method === "blik" && (
            <div className={fieldCls}><input className={inputCls} inputMode="numeric" placeholder="Código BLIK (6 dígitos)" value={blikCode} onChange={(e) => setBlikCode(e.target.value)} /></div>
          )}
          {(method === "card" || method === "sepa_debit") && (
            <label className="flex cursor-pointer items-center gap-3 rounded-[16px] bg-black/[0.04] p-3.5 text-sm text-neutral-900">
              <input type="checkbox" checked={saveMethod} onChange={(e) => setSaveMethod(e.target.checked)}
                className="size-4 accent-lime-600" />
              Guardar para compras futuras
            </label>
          )}
        </>
      )}

      {waiting && (
        <p className="flex items-center justify-center gap-2 text-sm font-medium text-black/60">
          <Loader2 className="size-4 animate-spin" /> Confirma no MB WAY…
        </p>
      )}
      {error && <p className="rounded-[16px] bg-red-50 p-3 text-sm font-medium text-red-700">{error}</p>}

      <GlassButton material="tinted" size="lg" onClick={pay} disabled={busy}
        className="w-full bg-primary text-[15px] text-primary-foreground" style={{ height: 54 }}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Lock className="size-4" />}
        Pagar {priceLabel}
      </GlassButton>
      <button type="button" onClick={onCancel} disabled={busy}
        className="w-full py-1 text-sm font-medium text-black/55 disabled:opacity-40">
        Cancelar
      </button>
    </div>
  );
}

export function StripePaymentMethods({ token }: { token: string }) {
  const [methods, setMethods] = useState<StripeSavedMethod[]>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [country, setCountry] = useState(detectCountry);
  const savable = useMemo<MethodId[]>(
    () => (METHODS_BY_COUNTRY[country] ?? ["card"]).filter((m) => m === "card" || m === "sepa_debit"),
    [country],
  );
  const [method, setMethod] = useState<MethodId>("card");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const numRef = useRef<HTMLDivElement>(null);
  const expRef = useRef<HTMLDivElement>(null);
  const cvcRef = useRef<HTMLDivElement>(null);
  const ibanRef = useRef<HTMLDivElement>(null);
  const elsRef = useRef<any>(null);
  const stripeRef = useRef<any>(null);
  const keyRef = useRef<string>("");

  const reload = async () => {
    const data = await listStripePaymentMethods(token);
    setMethods(data.methods);
    if (data.publishableKey) keyRef.current = data.publishableKey;
    else setError("Falta a chave pública de pagamento na base de dados privada.");
  };

  useEffect(() => {
    reload().catch((e: any) => setError(e?.message || "Não foi possível carregar métodos."))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  useEffect(() => { if (!savable.includes(method)) setMethod(savable[0] ?? "card"); }, [savable, method]);

  useEffect(() => {
    if (!adding) return;
    let cancelled = false;
    (async () => {
      if (!keyRef.current) await reload();
      if (!keyRef.current || cancelled) return;
      const stripe = await stripeFor(keyRef.current);
      if (cancelled) return;
      stripeRef.current = stripe;
      const elements = stripe.elements({ locale: "pt" });
      elsRef.current = elements;
      if (method === "card") {
        elements.create("cardNumber", { style: elementStyle, placeholder: "1234 1234 1234 1234" }).mount(numRef.current);
        elements.create("cardExpiry", { style: elementStyle }).mount(expRef.current);
        elements.create("cardCvc", { style: elementStyle }).mount(cvcRef.current);
      } else {
        elements.create("iban", { style: elementStyle, supportedCountries: ["SEPA"] }).mount(ibanRef.current);
      }
    })().catch((e) => setError(e?.message || "Indisponível."));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adding, method]);

  const confirmAdd = async () => {
    setBusy(true);
    setError(null);
    try {
      const setup = await createStripeSetupIntent(token, method);
      const stripe = stripeRef.current ?? (await stripeFor(setup.publishableKey));
      let result: any;
      if (method === "card") {
        const card = elsRef.current?.getElement("cardNumber");
        if (!card) throw new Error("Preenche os dados do cartão.");
        result = await stripe.confirmCardSetup(setup.clientSecret, {
          payment_method: { card, billing_details: { name: name || undefined } },
        });
      } else {
        const iban = elsRef.current?.getElement("iban");
        if (!iban || !name || !email) throw new Error("Nome, e-mail e IBAN são essenciais.");
        result = await stripe.confirmSepaDebitSetup(setup.clientSecret, {
          payment_method: { sepa_debit: iban, billing_details: { name, email } },
        });
      }
      if (result?.error) throw new Error(result.error.message);
      setAdding(false);
      await reload();
      toast.success("Método guardado.");
    } catch (e: any) {
      setError(e?.message || "Não foi possível guardar o método.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="glass-card p-5 text-left">
      <div className="mb-1 flex items-center gap-2">
        <CreditCard className="size-5 text-neutral-900" />
        <h2 className="font-bold text-neutral-900">Métodos de pagamento</h2>
      </div>
      <p className="mb-4 text-sm text-black/55">Guardados em segurança. Só no navegador.</p>
      {loading ? (
        <p className="flex items-center gap-2 text-sm text-black/55">
          <Loader2 className="size-4 animate-spin" /> A carregar…
        </p>
      ) : methods.length === 0 ? (
        <p className="text-sm text-black/55">Ainda não tens métodos guardados.</p>
      ) : (
        <div className="space-y-2">
          {methods.map((m) => (
            <div key={m.id} className="flex items-center justify-between gap-3 rounded-[16px] bg-black/[0.04] p-3.5">
              <span className="flex min-w-0 items-center gap-3">
                <span className="flex size-10 shrink-0 items-center justify-center rounded-[12px] bg-neutral-900 text-white">
                  <CreditCard className="size-5" />
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-bold capitalize text-neutral-900">
                    {m.brand || m.type} •••• {m.last4}
                  </span>
                  <span className="block text-xs text-black/50">
                    {m.expMonth && m.expYear
                      ? `Validade ${String(m.expMonth).padStart(2, "0")}/${String(m.expYear).slice(-2)}`
                      : "Guardado"}
                    {m.isDefault && " · Principal"}
                  </span>
                </span>
              </span>
              <span className="flex shrink-0 gap-1">
                {!m.isDefault && (
                  <button type="button" aria-label="Definir como principal" disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try { setMethods((await setDefaultStripePaymentMethod(token, m.id)).methods); }
                      catch (e: any) { toast.error(e?.message || "Erro."); }
                      finally { setBusy(false); }
                    }}
                    className="rounded-full p-2 text-black/55 hover:bg-black/[0.06]">
                    <Star className="size-4" />
                  </button>
                )}
                <button type="button" aria-label="Remover método" disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try { setMethods((await deleteStripePaymentMethod(token, m.id)).methods); }
                    catch (e: any) { toast.error(e?.message || "Erro."); }
                    finally { setBusy(false); }
                  }}
                  className="rounded-full p-2 text-red-600 hover:bg-red-50">
                  <Trash2 className="size-4" />
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
      {error && <p className="mt-3 rounded-[16px] bg-red-50 p-3 text-sm font-medium text-red-700">{error}</p>}
      {adding ? (
        <div className="mt-4 space-y-3">
          <MethodGrid country={country} setCountry={setCountry} method={method} setMethod={setMethod}
            methods={savable.length ? savable : ["card"]} />
          {method === "card" ? (
            <div className="space-y-2">
              <div className={fieldCls}><div ref={numRef} className="w-full" /></div>
              <div className="grid grid-cols-2 gap-2">
                <div className={fieldCls}><div ref={expRef} className="w-full" /></div>
                <div className={fieldCls}><div ref={cvcRef} className="w-full" /></div>
              </div>
            </div>
          ) : (
            <div className="space-y-2">
              <div className={fieldCls}><input className={inputCls} placeholder="Nome completo" value={name} onChange={(e) => setName(e.target.value)} /></div>
              <div className={fieldCls}><input className={inputCls} placeholder="E-mail" type="email" value={email} onChange={(e) => setEmail(e.target.value)} /></div>
              <div className={fieldCls}><div ref={ibanRef} className="w-full" /></div>
            </div>
          )}
          <GlassButton material="tinted" size="lg" onClick={confirmAdd} disabled={busy}
            className="w-full bg-primary text-[15px] text-primary-foreground" style={{ height: 50 }}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
            Guardar método
          </GlassButton>
          <button type="button" onClick={() => setAdding(false)}
            className="w-full py-1 text-sm font-medium text-black/55">Cancelar</button>
        </div>
      ) : (
        <GlassButton onClick={() => setAdding(true)} disabled={busy || loading}
          className="mt-4 w-full text-sm text-neutral-900" style={{ height: 46 }}>
          <Plus className="size-4" /> Adicionar método
        </GlassButton>
      )}
    </div>
  );
}
