import { useEffect, useRef, useState } from "react";
import { loadStripe } from "@stripe/stripe-js";
import { CreditCard, Loader2, Plus, ShieldCheck, Star, Trash2 } from "lucide-react";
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

// Checkout Stripe 100% dentro do site (Payment Element). Só é montado
// no navegador; na app nativa este componente nunca aparece.

async function mountPaymentElement(opts: {
  publishableKey: string;
  clientSecret: string;
  customerSessionClientSecret?: string | null;
  container: HTMLElement;
}) {
  const stripe = await loadStripe(opts.publishableKey);
  if (!stripe) throw new Error("Stripe não carregou no navegador.");
  const elements = (stripe as any).elements({
    clientSecret: opts.clientSecret,
    ...(opts.customerSessionClientSecret
      ? { customerSessionClientSecret: opts.customerSessionClientSecret }
      : {}),
    appearance: {
      theme: "stripe",
      variables: { colorPrimary: "#65a30d", borderRadius: "14px" },
    },
    locale: "pt",
  });
  const paymentElement = elements.create("payment", {
    layout: "tabs",
    paymentMethodOrder: ["card", "link", "mb_way", "multibanco"],
  });
  paymentElement.mount(opts.container);
  return { stripe, elements, paymentElement };
}

export function StripeEmbeddedPayment({
  token,
  packId,
  packLabel,
  priceLabel,
  onSuccess,
  onCancel,
}: {
  token: string;
  packId: PackId;
  packLabel: string;
  priceLabel: string;
  onSuccess: (result: any) => void;
  onCancel: () => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef<{ stripe: any; elements: any; paymentElement: any } | null>(null);
  const intentRef = useRef<string>("");
  const [saveMethod, setSaveMethod] = useState(false);
  const [stage, setStage] = useState<"choose" | "pay" | "processing">("choose");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(
    () => () => {
      try {
        mountedRef.current?.paymentElement?.unmount();
      } catch {
        /* já desmontado */
      }
    },
    [],
  );

  const start = async () => {
    setBusy(true);
    setError(null);
    try {
      const intent = await createStripePaymentIntent({
        token,
        plan: packId,
        savePaymentMethod: saveMethod,
      });
      intentRef.current = intent.paymentIntentId;
      setStage("pay");
      // Espera o container existir no DOM.
      await new Promise((r) => setTimeout(r, 30));
      if (!containerRef.current) throw new Error("Área de pagamento indisponível.");
      mountedRef.current = await mountPaymentElement({
        publishableKey: intent.publishableKey,
        clientSecret: intent.clientSecret,
        customerSessionClientSecret: intent.customerSessionClientSecret,
        container: containerRef.current,
      });
    } catch (e: any) {
      setError(e?.message || "Não foi possível abrir o pagamento Stripe.");
      setStage("choose");
    } finally {
      setBusy(false);
    }
  };

  const pay = async () => {
    if (!mountedRef.current) return;
    setBusy(true);
    setError(null);
    try {
      const { stripe, elements } = mountedRef.current;
      const submit = await elements.submit();
      if (submit?.error) throw new Error(submit.error.message);
      const result = await stripe.confirmPayment({
        elements,
        confirmParams: {
          return_url: `${window.location.origin}/premium?stripe_return=1`,
        },
        redirect: "if_required",
      });
      if (result?.error) throw new Error(result.error.message);
      setStage("processing");
      // Webhook é a verdade; verificação aqui só acelera a UI e é
      // idempotente na BD (nunca credita 2 vezes).
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const verified = await verifyStripePaymentIntent({
          token,
          paymentIntentId: intentRef.current,
        });
        if (verified.success) {
          onSuccess(verified);
          return;
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
      toast.info("Pagamento a confirmar. O pack ativa assim que a Stripe confirmar.");
      onSuccess({ success: false, pending: true });
    } catch (e: any) {
      setError(e?.message || "Pagamento não concluído.");
      setStage("pay");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4 text-left">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="font-bold text-neutral-900">{packLabel}</p>
          <p className="text-sm text-black/55">
            Pagamento único dentro do Sar Scan · sem renovação
          </p>
        </div>
        <span className="text-xl font-extrabold text-neutral-900">{priceLabel}</span>
      </div>

      {stage === "choose" && (
        <>
          <label className="flex cursor-pointer items-start gap-3 rounded-[18px] bg-black/[0.04] p-4 text-sm text-neutral-900">
            <input
              type="checkbox"
              checked={saveMethod}
              onChange={(e) => setSaveMethod(e.target.checked)}
              className="mt-0.5 size-4 accent-lime-600"
            />
            <span>
              Guardar este método de pagamento na Stripe para compras futuras.
              <span className="block text-black/55">
                O Sar Scan nunca vê nem guarda o número completo do cartão.
              </span>
            </span>
          </label>
          <GlassButton
            material="tinted"
            size="lg"
            onClick={start}
            disabled={busy}
            className="w-full bg-primary text-[15px] text-primary-foreground"
            style={{ height: 54 }}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <CreditCard className="size-4" />}
            Continuar para pagamento
          </GlassButton>
        </>
      )}

      {stage !== "choose" && <div ref={containerRef} className="min-h-[220px]" />}

      {error && (
        <p className="rounded-[16px] bg-red-50 p-3 text-sm font-medium text-red-700">{error}</p>
      )}

      {stage === "pay" && (
        <GlassButton
          material="tinted"
          size="lg"
          onClick={pay}
          disabled={busy}
          className="w-full bg-primary text-[15px] text-primary-foreground"
          style={{ height: 54 }}
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
          Pagar {priceLabel}
        </GlassButton>
      )}
      {stage === "processing" && (
        <p className="flex items-center justify-center gap-2 text-sm font-medium text-black/60">
          <Loader2 className="size-4 animate-spin" /> A confirmar pagamento…
        </p>
      )}
      <button
        type="button"
        onClick={onCancel}
        disabled={busy}
        className="w-full py-1 text-sm font-medium text-black/55 disabled:opacity-40"
      >
        Cancelar
      </button>
    </div>
  );
}

export function StripePaymentMethods({ token }: { token: string }) {
  const [methods, setMethods] = useState<StripeSavedMethod[]>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const mountedRef = useRef<{ stripe: any; elements: any; paymentElement: any } | null>(null);

  const reload = async () => {
    const data = await listStripePaymentMethods(token);
    setMethods(data.methods);
    if (!data.publishableKey) {
      setError(
        "Métodos Stripe bloqueados: falta stripe_publishable_key na BD privada Supabase.",
      );
    }
  };

  useEffect(() => {
    reload()
      .catch((e: any) => setError(e?.message || "Não foi possível carregar métodos."))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const startAdd = async () => {
    setBusy(true);
    setError(null);
    try {
      const setup = await createStripeSetupIntent(token);
      setAdding(true);
      await new Promise((r) => setTimeout(r, 30));
      if (!containerRef.current) throw new Error("Área indisponível.");
      mountedRef.current = await mountPaymentElement({
        publishableKey: setup.publishableKey,
        clientSecret: setup.clientSecret,
        customerSessionClientSecret: setup.customerSessionClientSecret,
        container: containerRef.current,
      });
    } catch (e: any) {
      setError(e?.message || "Não foi possível adicionar método.");
      setAdding(false);
    } finally {
      setBusy(false);
    }
  };

  const confirmAdd = async () => {
    if (!mountedRef.current) return;
    setBusy(true);
    setError(null);
    try {
      const { stripe, elements } = mountedRef.current;
      const submit = await elements.submit();
      if (submit?.error) throw new Error(submit.error.message);
      const result = await stripe.confirmSetup({
        elements,
        confirmParams: { return_url: `${window.location.origin}/premium?stripe_return=1` },
        redirect: "if_required",
      });
      if (result?.error) throw new Error(result.error.message);
      mountedRef.current.paymentElement.unmount();
      mountedRef.current = null;
      setAdding(false);
      await reload();
      toast.success("Método de pagamento guardado na Stripe.");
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
      <p className="mb-4 text-sm text-black/55">
        Guardados com segurança na Stripe. Só aparecem no navegador.
      </p>
      {loading ? (
        <p className="flex items-center gap-2 text-sm text-black/55">
          <Loader2 className="size-4 animate-spin" /> A carregar…
        </p>
      ) : methods.length === 0 ? (
        <p className="text-sm text-black/55">Ainda não tens métodos guardados.</p>
      ) : (
        <div className="space-y-2">
          {methods.map((m) => (
            <div
              key={m.id}
              className="flex items-center justify-between gap-3 rounded-[16px] bg-black/[0.04] p-3.5"
            >
              <span className="text-sm font-semibold capitalize text-neutral-900">
                {m.brand || m.type} {m.last4 ? `•••• ${m.last4}` : ""}
                {m.expMonth && m.expYear
                  ? ` · ${String(m.expMonth).padStart(2, "0")}/${String(m.expYear).slice(-2)}`
                  : ""}
                {m.isDefault && <span className="ml-2 text-xs text-primary">Principal</span>}
              </span>
              <span className="flex gap-1">
                {!m.isDefault && (
                  <button
                    type="button"
                    aria-label="Definir como principal"
                    disabled={busy}
                    onClick={async () => {
                      setBusy(true);
                      try {
                        const data = await setDefaultStripePaymentMethod(token, m.id);
                        setMethods(data.methods);
                      } catch (e: any) {
                        toast.error(e?.message || "Erro.");
                      } finally {
                        setBusy(false);
                      }
                    }}
                    className="rounded-full p-2 text-black/55 hover:bg-black/[0.06]"
                  >
                    <Star className="size-4" />
                  </button>
                )}
                <button
                  type="button"
                  aria-label="Remover método"
                  disabled={busy}
                  onClick={async () => {
                    setBusy(true);
                    try {
                      const data = await deleteStripePaymentMethod(token, m.id);
                      setMethods(data.methods);
                    } catch (e: any) {
                      toast.error(e?.message || "Erro.");
                    } finally {
                      setBusy(false);
                    }
                  }}
                  className="rounded-full p-2 text-red-600 hover:bg-red-50"
                >
                  <Trash2 className="size-4" />
                </button>
              </span>
            </div>
          ))}
        </div>
      )}
      {error && (
        <p className="mt-3 rounded-[16px] bg-red-50 p-3 text-sm font-medium text-red-700">{error}</p>
      )}
      {adding ? (
        <div className="mt-4 space-y-3">
          <div ref={containerRef} className="min-h-[200px]" />
          <GlassButton
            material="tinted"
            size="lg"
            onClick={confirmAdd}
            disabled={busy}
            className="w-full bg-primary text-[15px] text-primary-foreground"
            style={{ height: 50 }}
          >
            {busy ? <Loader2 className="size-4 animate-spin" /> : <ShieldCheck className="size-4" />}
            Guardar método
          </GlassButton>
          <button
            type="button"
            onClick={() => {
              try {
                mountedRef.current?.paymentElement?.unmount();
              } catch {
                /* noop */
              }
              setAdding(false);
            }}
            className="w-full py-1 text-sm font-medium text-black/55"
          >
            Cancelar
          </button>
        </div>
      ) : (
        <GlassButton
          onClick={startAdd}
          disabled={busy || loading}
          className="mt-4 w-full text-sm text-neutral-900"
          style={{ height: 46 }}
        >
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />}
          Adicionar novo método de pagamento
        </GlassButton>
      )}
    </div>
  );
}
