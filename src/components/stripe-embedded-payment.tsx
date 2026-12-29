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
  listStripeCountryMethods,
  listStripePaymentMethods,
  setDefaultStripePaymentMethod,
  verifyStripePaymentIntent,
  type StripeSavedMethod,
} from "@/lib/stripe.functions";

// Checkout 100% design Sar Scan. A Stripe trabalha só por baixo:
// campos de cartão/IBAN tokenizados (nunca vemos o número completo),
// sem Payment Element nem qualquer visual da Stripe no ecrã.

type MethodId = string;

const METHOD_LABEL: Record<string, { label: string; hint: string; Icon: any }> = {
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
  wallet: { label: "Google Pay", hint: "Carteira", Icon: Wallet },
  paypal: { label: "PayPal", hint: "Conta PayPal", Icon: Wallet },
  klarna: { label: "Klarna", hint: "Paga depois", Icon: Wallet },
  revolut_pay: { label: "Revolut Pay", hint: "Revolut", Icon: Wallet },
  twint: { label: "TWINT", hint: "Suíça", Icon: Smartphone },
  swish: { label: "Swish", hint: "Suécia", Icon: Smartphone },
  vipps: { label: "Vipps", hint: "Noruega", Icon: Smartphone },
  mobilepay: { label: "MobilePay", hint: "Telemóvel", Icon: Smartphone },
  alipay: { label: "Alipay", hint: "Carteira", Icon: Wallet },
  wechat_pay: { label: "WeChat Pay", hint: "Carteira", Icon: Wallet },
  cashapp: { label: "Cash App", hint: "Carteira", Icon: Wallet },
  affirm: { label: "Affirm", hint: "Prestações", Icon: Wallet },
  afterpay_clearpay: { label: "Afterpay", hint: "Prestações", Icon: Wallet },
  zip: { label: "Zip", hint: "Prestações", Icon: Wallet },
  amazon_pay: { label: "Amazon Pay", hint: "Amazon", Icon: Wallet },
  link: { label: "Link", hint: "1 clique", Icon: Wallet },

};

// Métodos relevantes por país do utilizador, país primeiro.
const METHODS_BY_COUNTRY: Record<string, string[]> = {
  PT: ["mb_way", "card", "multibanco", "wallet"],
  ES: ["card", "sepa_debit", "wallet"],
  FR: ["card", "sepa_debit", "wallet"],
  DE: ["card", "sepa_debit", "wallet"],
  IT: ["card", "sepa_debit", "wallet"],
  IE: ["card", "sepa_debit", "wallet"],
  FI: ["card", "sepa_debit", "wallet"],
  NL: ["ideal", "card", "sepa_debit", "wallet"],
  BE: ["bancontact", "card", "sepa_debit", "wallet"],
  AT: ["eps", "card", "sepa_debit", "wallet"],
  PL: ["blik", "p24", "card", "wallet"],
  BR: ["card", "boleto", "wallet"],
};
const COUNTRY_CODES = ["PT","ES","FR","DE","IT","NL","BE","AT","PL","IE","FI","GB","US","BR","CH","SE","DK","NO","LU","GR","EE","LV","LT","SK","SI","MT","CY","HR","CZ","HU","RO","BG","CA","MX","AU","NZ","JP","SG","HK","AE","ZA","AR","CL","CO","PE","UY","IS","LI","MC","AD","SM","VA","GI","JE","GG","IM","FO","GL"];
const regionNames = (() => { try { return new Intl.DisplayNames(["pt"], { type: "region" }); } catch { return null; } })();
const COUNTRIES = COUNTRY_CODES.map((code) => [code, regionNames?.of(code) || code] as const)
  .sort((a, b) => a[1].localeCompare(b[1], "pt"));
function countryName(code: string) { return COUNTRIES.find(([c]) => c === code)?.[1] || regionNames?.of(code) || code; }


// Logo oficial de cada provedor a ocupar o card inteiro: o utilizador
// identifica só a olhar, sem nome/hint por baixo.
function MbMark({ color, word, wordSize }: { color: string; word: string; wordSize: number }) {
  // MB a negrito entre os dois brackets (vermelho MB WAY / azul Multibanco)
  return (
    <svg viewBox="0 0 120 64" className="h-full w-full" role="img" aria-hidden="true">
      <path d="M14 6 h34 M14 6 v7 M48 6 v7" stroke={color} strokeWidth="6" strokeLinecap="round" fill="none" />
      <path d="M14 58 h34 M14 58 v-7 M48 58 v-7" stroke={color} strokeWidth="6" strokeLinecap="round" fill="none" />
      <text x="31" y="43" textAnchor="middle" fontSize="27" fontWeight="900" fill="#111" fontFamily="Arial, sans-serif" letterSpacing="-1">MB</text>
      <text x="56" y="40" fontSize={wordSize} fontWeight="700" fill="#111" fontFamily="Arial, sans-serif">{word}</text>
    </svg>
  );
}

function GoogleG() {
  return (
    <svg viewBox="0 0 48 48" className="h-8 w-8 shrink-0" aria-hidden="true">
      <path fill="#FFC107" d="M43.6 20.1H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 13 4 4 13 4 24s9 20 20 20 20-9 20-20c0-1.3-.1-2.6-.4-3.9z"/>
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 8 3l5.7-5.7C34.3 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z"/>
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2C29.2 35.1 26.7 36 24 36c-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z"/>
      <path fill="#1976D2" d="M43.6 20.1H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C36.9 39.2 44 34 44 24c0-1.3-.1-2.6-.4-3.9z"/>
    </svg>
  );
}

function Wordmark({ text, color, bg, italic, size = 19 }: { text: string; color: string; bg?: string; italic?: boolean; size?: number }) {
  return (
    <span className="flex h-full w-full items-center justify-center rounded-[10px] px-1 font-extrabold leading-none tracking-tight"
      style={{ color, background: bg || "transparent", fontStyle: italic ? "italic" : "normal", fontSize: size, fontFamily: "Arial, Helvetica, sans-serif" }}>
      {text}
    </span>
  );
}

function MethodLogo({ m }: { m: MethodId }) {
  switch (m) {
    case "mb_way": return <MbMark color="#e2001a" word="WAY" wordSize={19} />;
    case "multibanco": return <MbMark color="#0090d4" word="MULTIBANCO" wordSize={10.5} />;
    case "card": return (
      <span className="flex h-full w-full items-center justify-center gap-2">
        <span className="text-[21px] font-black italic tracking-tight text-[#1a1f71]" style={{ fontFamily: "Arial, sans-serif" }}>VISA</span>
        <span className="relative flex" aria-hidden="true">
          <span className="size-7 rounded-full bg-[#eb001b]" />
          <span className="-ml-3 size-7 rounded-full bg-[#f79e1b]/85" />
        </span>
      </span>
    );
    case "wallet": return (
      <span className="flex h-full w-full items-center justify-center gap-1.5">
        <GoogleG />
        <span className="text-[21px] font-medium text-[#3c4043]" style={{ fontFamily: "Arial, sans-serif" }}>Pay</span>
      </span>
    );
    case "paypal": return <Wordmark text="PayPal" color="#003087" italic size={20} />;
    case "klarna": return <Wordmark text="Klarna." color="#17120f" bg="#ffb3c7" size={19} />;
    case "ideal": return <Wordmark text="iDEAL" color="#fff" bg="#cc0066" size={20} />;
    case "blik": return <Wordmark text="BLIK" color="#fff" bg="#000" size={21} />;
    case "bancontact": return <Wordmark text="Bancontact" color="#005498" size={14} />;
    case "eps": return <Wordmark text="eps" color="#e2001a" size={24} />;
    case "p24": return <Wordmark text="Przelewy24" color="#d13239" size={13} />;
    case "sepa_debit": return <Wordmark text="SEPA" color="#fff" bg="#003399" size={20} />;
    case "boleto": return <Wordmark text="boleto" color="#00a651" size={19} />;
    case "revolut_pay": return <Wordmark text="Revolut" color="#fff" bg="#000" size={17} />;
    case "twint": return <Wordmark text="TWINT" color="#fff" bg="#e2001a" size={19} />;
    case "swish": return <Wordmark text="swish" color="#fff" bg="#e6007e" size={20} />;
    case "vipps": return <Wordmark text="vipps" color="#fff" bg="#ff5b24" size={20} />;
    case "mobilepay": return <Wordmark text="MobilePay" color="#fff" bg="#5a78ff" size={14} />;
    case "alipay": return <Wordmark text="Alipay" color="#fff" bg="#1677ff" size={19} />;
    case "wechat_pay": return <Wordmark text="WeChat Pay" color="#fff" bg="#07c160" size={14} />;
    case "cashapp": return <Wordmark text="$" color="#fff" bg="#00d632" size={26} />;
    case "affirm": return <Wordmark text="affirm" color="#4a4af4" size={20} />;
    case "afterpay_clearpay": return <Wordmark text="Afterpay" color="#000" bg="#b2fce4" size={16} />;
    case "zip": return <Wordmark text="zip" color="#fff" bg="#aa8fff" size={22} />;
    case "amazon_pay": return <Wordmark text="amazon pay" color="#ff9900" size={15} />;
    case "link": return <Wordmark text="Link" color="#fff" bg="#00d66f" size={20} />;
    default: return <Wordmark text={METHOD_LABEL[m]?.label || m} color="#171717" size={15} />;
  }
}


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

function erroPT(e: any): string {
  const msg = String(e?.message || e || "");
  if (/mount\(\)|valid DOM element/i.test(msg)) return "Os campos do cartão ainda estão a carregar. Tenta outra vez.";
  if (/payment_intent_payment_attempt_failed|highest_risk|blocked.*risk|too risky/i.test(msg)) return "A Stripe bloqueou esta tentativa por risco. Confirma nome/e-mail e tenta outra vez, ou paga com cartão.";
  if (/payment_method_not_available/i.test(msg)) return "Este método não está disponível para este pagamento.";
  if (/payment_method_provider_decline|customer_decline/i.test(msg)) return "Pagamento recusado na app MB WAY.";
  if (/payment_intent_payment_attempt_expired|expired/i.test(msg)) return "O pedido expirou. Tenta outra vez.";
  if (/card.*declin|declined/i.test(msg)) return "Cartão recusado. Verifica os dados ou usa outro cartão.";
  if (/incomplete|invalid.*card|incorrect/i.test(msg)) return "Dados do cartão incompletos ou inválidos.";
  if (/[à-ÿ]|Pagamento|Cartão|método|número|Preenche|Escreve|Falta|indisponível|cancelado|Chaves Stripe|BD privada/i.test(msg)) return msg;
  return "Falha na tentativa de pagamento. Tenta outra vez.";
}

async function stripeFor(publishableKey: string) {
  const stripe: any = await loadStripe(publishableKey);
  if (!stripe) throw new Error("Pagamento indisponível neste navegador.");
  return stripe;
}


function CountryPicker({ country, setCountry }: { country: string; setCountry: (c: string) => void }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const norm = (t: string) => t.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const list = COUNTRIES.filter(([code, name]) => !query || norm(name).includes(norm(query)) || code.toLowerCase() === query.toLowerCase());
  return (
    <div className="relative">
      <button type="button" aria-label="País de pagamento" aria-expanded={open}
        onClick={() => { setOpen(!open); setQuery(""); }}
        className="flex items-center gap-1.5 rounded-full bg-black/[0.05] px-3 py-1.5 text-[13px] font-medium text-neutral-900">
        {countryName(country)}
        <span className={`text-[10px] transition-transform ${open ? "rotate-180" : ""}`}>▾</span>
      </button>
      {open && (
        <div className="absolute right-0 z-30 mt-2 w-60 overflow-hidden rounded-[18px] border border-black/10 bg-white shadow-xl">
          <div className="p-2">
            <input autoFocus value={query} onChange={(e) => setQuery(e.target.value)}
              placeholder="Pesquisar país…" aria-label="Pesquisar país"
              className="h-10 w-full rounded-[12px] bg-black/[0.05] px-3 text-sm text-neutral-900 outline-none placeholder:text-black/35" />
          </div>
          <div className="max-h-56 overflow-y-auto pb-2">
            {list.map(([code, name]) => (
              <button key={code} type="button"
                onClick={() => { setCountry(code); localStorage.setItem("sar-pay-country", code); setOpen(false); }}
                className={`flex w-full items-center justify-between px-4 py-2.5 text-left text-sm ${code === country ? "bg-lime-600/[0.10] font-bold text-neutral-900" : "text-neutral-900 hover:bg-black/[0.04]"}`}>
                {name}
                {code === country && <ShieldCheck className="size-4 text-lime-700" />}
              </button>
            ))}
            {list.length === 0 && <p className="px-4 py-3 text-sm text-black/50">Sem resultados.</p>}
          </div>
        </div>
      )}
    </div>
  );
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
        <CountryPicker country={country} setCountry={setCountry} />
      </div>
      <div className="grid grid-cols-3 gap-2">
        {methods.map((m) => {
          const { label } = METHOD_LABEL[m] ?? { label: m, hint: "" };
          const active = method === m;
          return (
            <button
              key={m}
              type="button"
              onClick={() => setMethod(m)}
              aria-pressed={active}
              aria-label={label}
              title={label}
              className={`flex h-[62px] min-w-0 items-center justify-center overflow-hidden rounded-[16px] border bg-white p-1.5 transition ${
                active
                  ? "border-lime-600 ring-2 ring-lime-600/50"
                  : "border-black/10 hover:border-black/25"
              }`}
            >
              <MethodLogo m={m} />
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function StripeEmbeddedPayment({
  token, packId, packLabel, amountCents, priceLabel, onSuccess, onCancel,
}: {
  token: string; packId: PackId; packLabel: string; amountCents: number; priceLabel: string;
  onSuccess: (result: any) => void; onCancel: () => void;
}) {
  const [serverAmountCents, setServerAmountCents] = useState<number | null>(null);
  const displayedAmountCents = serverAmountCents ?? amountCents;
  const displayedPriceLabel = displayedAmountCents > 0
    ? `€${(displayedAmountCents / 100).toFixed(2).replace(".", ",")}`
    : priceLabel;
  const [country, setCountry] = useState(detectCountry);
  const [stripeMethods, setStripeMethods] = useState<string[] | null>(null);
  const methods = useMemo(() => stripeMethods ?? METHODS_BY_COUNTRY[country] ?? ["card", "wallet"], [stripeMethods, country]);
  const [method, setMethod] = useState<MethodId>(methods[0]);
  useEffect(() => {
    let alive = true;
    listStripeCountryMethods(token, country)
      .then((d) => { if (alive && d.methods?.length) setStripeMethods(d.methods); })
      .catch(() => {});
    return () => { alive = false; };
  }, [token, country]);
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
      if (cancelled) return;
      if (method === "card") {
        if (!numRef.current || !expRef.current || !cvcRef.current) return;
        elements.create("cardNumber", { style: elementStyle, placeholder: "1234 1234 1234 1234", disableLink: true, showIcon: true, iconStyle: "default" }).mount(numRef.current);
        elements.create("cardExpiry", { style: elementStyle }).mount(expRef.current);
        elements.create("cardCvc", { style: elementStyle }).mount(cvcRef.current);
      } else {
        if (!ibanRef.current) return;
        elements.create("iban", { style: elementStyle, supportedCountries: ["SEPA"] }).mount(ibanRef.current);
      }
    })().catch((e) => setError(erroPT(e)));
    return () => {
      cancelled = true;
      try { elsRef.current?.getElement("cardNumber")?.destroy(); } catch { /* ignore */ }
      try { elsRef.current?.getElement("cardExpiry")?.destroy(); } catch { /* ignore */ }
      try { elsRef.current?.getElement("cardCvc")?.destroy(); } catch { /* ignore */ }
      try { elsRef.current?.getElement("iban")?.destroy(); } catch { /* ignore */ }
    };
  }, [method, useSaved, token]);

  const pollVerify = async (intentId: string, tries = 45) => {
    // MB WAY: aprovação na app demora; em teste ~30s. Esperar até ~90s.
    for (let i = 0; i < tries; i += 1) {
      const v = await verifyStripePaymentIntent({ token, paymentIntentId: intentId });
      if (v.success) return v;
      if (v.status === "requires_payment_method" || v.status === "canceled") return null;
      await new Promise((r) => setTimeout(r, 2000));
    }
    return null;
  };

  const pay = async () => {
    setBusy(true);
    setError(null);
    try {
      const chosen: MethodId = useSaved || method === "wallet" ? "card" : method;

      if (!useSaved && method === "wallet") {
        // Servidor cria primeiro e devolve amount lido da BD; cliente nunca o envia.
        const intentW = await createStripePaymentIntent({ token, plan: packId, savePaymentMethod: false, method: "card", country });
        if (!Number.isInteger(intentW.amount) || intentW.amount <= 0) throw new Error("Preço indisponível na base de dados.");
        setServerAmountCents(intentW.amount);
        const key = intentW.publishableKey || keyRef.current;
        if (!key) throw new Error("Google Pay indisponível.");
        const stripeW = await stripeFor(key);
        const pr = stripeW.paymentRequest({ country, currency: intentW.currency || "eur", total: { label: packLabel, amount: intentW.amount }, requestPayerName: true, requestPayerEmail: true });
        const can = await pr.canMakePayment();
        if (!can) throw new Error("Google Pay / Apple Pay não está disponível neste dispositivo. Escolhe outro método.");
        await new Promise<void>((resolve, reject) => {
          pr.on("paymentmethod", async (ev: any) => {
            const r = await stripeW.confirmCardPayment(intentW.clientSecret, { payment_method: ev.paymentMethod.id }, { handleActions: false });
            if (r.error) { ev.complete("fail"); reject(new Error(r.error.message)); return; }
            ev.complete("success");
            const v = await pollVerify(intentW.paymentIntentId);
            if (v) onSuccess(v); else onSuccess({ success: false, pending: true });
            resolve();
          });
          pr.on("cancel", () => reject(new Error("Pagamento cancelado.")));
          pr.show();
        });
        return;
      }
      const intent = await createStripePaymentIntent({
        token, plan: packId, savePaymentMethod: saveMethod && !useSaved, method: chosen, country,
      });
      if (!Number.isInteger(intent.amount) || intent.amount <= 0) throw new Error("Preço indisponível na base de dados.");
      setServerAmountCents(intent.amount);
      if (intent.amount !== displayedAmountCents) {
        throw new Error("O preço foi atualizado na base de dados. Confirma o novo valor e toca outra vez para pagar.");
      }
      const billingName = name || intent.billing?.name || undefined;
      const billingEmail = email || intent.billing?.email || undefined;
      const billingDetails = {
        name: billingName, email: billingEmail,
        address: { country: intent.billing?.country || country },
      };
      if (intent.method && intent.method !== chosen) throw new Error("Método não confirmado pelo servidor. Tenta outra vez.");
      keyRef.current = intent.publishableKey;
      const stripe = stripeRef.current ?? (await stripeFor(intent.publishableKey));
      stripeRef.current = stripe;
      const returnUrl = `${window.location.origin}/premium?stripe_return=1`;
      let result: any;
      if (useSaved) {
        result = await stripe.confirmCardPayment(intent.clientSecret, { payment_method: useSaved, return_url: returnUrl });
      } else if (chosen === "card") {
        const card = elsRef.current?.getElement("cardNumber");
        if (!card) throw new Error("Preenche os dados do cartão.");
        result = await stripe.confirmCardPayment(intent.clientSecret, {
          payment_method: { card, billing_details: billingDetails },
          ...(saveMethod ? { setup_future_usage: "off_session" } : {}),
        });
      } else if (chosen === "mb_way" || chosen === "multibanco") {
        const digits = phone.replace(/\D/g, "");
        if (chosen === "mb_way" && digits.length < 9) throw new Error("Escreve o número MB WAY (9 dígitos).");
        if (chosen === "multibanco" && (!billingName || !billingEmail)) throw new Error("Nome e e-mail para a referência Multibanco.");
        result = await stripe.confirmPayment({
          clientSecret: intent.clientSecret,
          confirmParams: {
            return_url: returnUrl,
            payment_method_data: {
              type: chosen,
              billing_details: {
                ...billingDetails,
                ...(chosen === "mb_way" ? { phone: `+351${digits.slice(-9)}` } : {}),
              },
            },
          },
          redirect: "if_required",
        });
        if (chosen === "mb_way" && !result.error) setWaiting(true);
        const details = result?.paymentIntent?.next_action?.multibanco_display_details;
        if (details) { setVoucher(details); setBusy(false); return; }
      } else if (chosen === "sepa_debit") {
        const iban = elsRef.current?.getElement("iban");
        if (!iban || !name || !email) throw new Error("Nome, e-mail e IBAN são essenciais.");
        result = await stripe.confirmSepaDebitPayment(intent.clientSecret, {
          payment_method: { sepa_debit: iban, billing_details: billingDetails },
          ...(saveMethod ? { setup_future_usage: "off_session" } : {}),
        });
      } else {
        result = await stripe.confirmPayment({
          clientSecret: intent.clientSecret,
          confirmParams: {
            return_url: returnUrl,
            payment_method_data: {
              type: chosen,
              billing_details: billingDetails,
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
      setError(erroPT(e));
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
          <p>Valor <b className="float-right">{displayedPriceLabel}</b></p>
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
        <span className="text-xl font-extrabold text-neutral-900">{displayedPriceLabel}</span>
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

      <GlassButton material="tinted" size="lg" onClick={pay} disabled={busy || displayedAmountCents <= 0}
        className="w-full bg-primary text-[15px] text-primary-foreground" style={{ height: 54 }}>
        {busy ? <Loader2 className="size-4 animate-spin" /> : <Lock className="size-4" />}
        Pagar {displayedPriceLabel}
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
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const numRef = useRef<HTMLDivElement>(null);
  const expRef = useRef<HTMLDivElement>(null);
  const cvcRef = useRef<HTMLDivElement>(null);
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
      if (cancelled || !numRef.current || !expRef.current || !cvcRef.current) return;
      elements.create("cardNumber", { style: elementStyle, placeholder: "1234 1234 1234 1234", disableLink: true, showIcon: true, iconStyle: "default" }).mount(numRef.current);
      elements.create("cardExpiry", { style: elementStyle }).mount(expRef.current);
      elements.create("cardCvc", { style: elementStyle }).mount(cvcRef.current);
    })().catch((e) => setError(erroPT(e)));
    return () => {
      cancelled = true;
      try { elsRef.current?.getElement("cardNumber")?.destroy(); } catch { /* ignore */ }
      try { elsRef.current?.getElement("cardExpiry")?.destroy(); } catch { /* ignore */ }
      try { elsRef.current?.getElement("cardCvc")?.destroy(); } catch { /* ignore */ }
      try { elsRef.current?.getElement("iban")?.destroy(); } catch { /* ignore */ }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [adding]);

  const confirmAdd = async () => {
    setBusy(true);
    setError(null);
    try {
      const setup = await createStripeSetupIntent(token, "card");
      const stripe = stripeRef.current ?? (await stripeFor(setup.publishableKey));
      const card = elsRef.current?.getElement("cardNumber");
      if (!card) throw new Error("Preenche os dados do cartão.");
      const result: any = await stripe.confirmCardSetup(setup.clientSecret, {
        payment_method: { card, billing_details: { name: name || undefined } },
      });
      if (result?.error) throw new Error(result.error.message);
      setAdding(false);
      await reload();
      toast.success("Cartão guardado.");
    } catch (e: any) {
      setError(erroPT(e));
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
      <p className="mb-4 text-sm text-black/55">Cartão guardado em segurança na Stripe, ligado à tua conta. Esta secção só aparece no navegador.</p>
      {loading ? (
        <p className="flex items-center gap-2 text-sm text-black/55">
          <Loader2 className="size-4 animate-spin" /> A carregar…
        </p>
      ) : methods.length === 0 ? (
        <p className="text-sm text-black/55">Ainda não tens cartão guardado.</p>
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
          <div className="space-y-2">
            <div className={fieldCls}><div ref={numRef} className="w-full" /></div>
            <div className="grid grid-cols-2 gap-2">
              <div className={fieldCls}><div ref={expRef} className="w-full" /></div>
              <div className={fieldCls}><div ref={cvcRef} className="w-full" /></div>
            </div>
          </div>
          <GlassButton material="tinted" size="lg" onClick={confirmAdd} disabled={busy}
            className="w-full bg-primary text-[15px] text-primary-foreground" style={{ height: 50 }}>
            {busy ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
            Guardar cartão
          </GlassButton>
          <button type="button" onClick={() => setAdding(false)}
            className="w-full py-1 text-sm font-medium text-black/55">Cancelar</button>
        </div>
      ) : (
        <GlassButton onClick={() => setAdding(true)} disabled={busy || loading}
          className="mt-4 w-full text-sm text-neutral-900" style={{ height: 46 }}>
          <Plus className="size-4" /> Adicionar cartão
        </GlassButton>
      )}
    </div>
  );
}
