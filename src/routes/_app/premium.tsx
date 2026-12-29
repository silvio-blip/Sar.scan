import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  Bot,
  Check,
  CircleCheckBig,
  Crown,
  Gift,
  Loader2,
  MessageSquare,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Target,
  Zap,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { isNativeApp } from "@/lib/native-app";
import { currentPackTier, PACKS, type PackId } from "@/lib/packs";
import {
  PLAY_PRODUCT_IDS,
  requestGooglePlayPurchase,
  restoreGooglePlayPurchases,
  syncSubscriptionStatusOnBackend,
  useGooglePlayPrices,
} from "@/lib/google-play.functions";
import { StripeEmbeddedPayment, StripePaymentMethods } from "@/components/stripe-embedded-payment";
import { supabase } from "@/integrations/supabase/client";
import { GlassBadge } from "@/components/liquid-glass/glass-badge";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { PageSkeleton, SkeletonBlock } from "@/components/page-skeleton";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "@/lib/toast";
import { useTranslation } from "@/lib/strings";

export const Route = createFileRoute("/_app/premium")({ component: PremiumPage });

type LevelPackId = Exclude<PackId, "credits">;

function PremiumPage() {
  const { user, session, subscription, refresh, loading: authLoading } = useAuth();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const native = isNativeApp();
  const { prices: playPrices, isScanning: scanningPlay } = useGooglePlayPrices();
  const [loadingPack, setLoadingPack] = useState<PackId | null>(null);
  const [checkoutPack, setCheckoutPack] = useState<PackId | null>(null);
  const [purchased, setPurchased] = useState<{ label: string; scans: number; balance?: number } | null>(null);
  const [restoring, setRestoring] = useState(false);
  const [fragments, setFragments] = useState(0);
  const [redeeming, setRedeeming] = useState(false);
  const [todayBonus, setTodayBonus] = useState(0);
  const [webPrices, setWebPrices] = useState<Partial<Record<PackId, number>>>({});
  const [webPricesLoading, setWebPricesLoading] = useState(!native);
  const [webPricesError, setWebPricesError] = useState<string | null>(null);

  // Preço web vem sempre de pack_catalog.web_amount_cents; sem fallback no código.
  useEffect(() => {
    if (native) return;
    let alive = true;
    setWebPricesLoading(true);
    void supabase
      .from("pack_catalog")
      .select("id,web_amount_cents,currency,active")
      .eq("active", true)
      .then(({ data, error }: any) => {
        if (!alive) return;
        const prices: Partial<Record<PackId, number>> = {};
        if (!error) {
          for (const row of data ?? []) {
            const cents = Number(row.web_amount_cents);
            if (PACKS.some((pack) => pack.id === row.id) && Number.isInteger(cents) && cents > 0 && row.currency === "eur") {
              prices[row.id as PackId] = cents;
            }
          }
        }
        setWebPrices(prices);
        setWebPricesError(
          error || PACKS.some((pack) => !prices[pack.id])
            ? "Preços indisponíveis na base de dados. Tenta novamente dentro de momentos."
            : null,
        );
        setWebPricesLoading(false);
      });
    return () => { alive = false; };
  }, [native]);

  const tier = currentPackTier(subscription as any);
  const activePack = PACKS.find((p) => p.tier === tier && p.id !== "credits") ?? null;

  useEffect(() => {
    if (!session?.access_token) return;
    syncSubscriptionStatusOnBackend(session.access_token)
      .then(() => refresh())
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.access_token]);

  useEffect(() => {
    if (!user) return;
    const today = new Date().toISOString().split("T")[0];
    void Promise.all([
      supabase.from("scan_wallets").select("fragments").eq("user_id", user.id).maybeSingle()
        .then(({ data }: any) => setFragments(Number(data?.fragments ?? 0))),
      supabase.from("scan_usage").select("bonus").eq("user_id", user.id).eq("data", today).maybeSingle()
        .then(({ data }: any) => setTodayBonus(Number(data?.bonus ?? 0))),
    ]);
  }, [user]);

  const perks: Record<LevelPackId, string[]> = useMemo(
    () => ({
      weekly: [t("shop.pWeekly1"), t("shop.pWeekly2"), t("shop.pWeekly3"), t("shop.pWeekly4")],
      monthly: [t("shop.pMonthly1"), t("shop.pMonthly2"), t("shop.pMonthly3"), t("shop.pMonthly4"), t("shop.pMonthly5")],
      yearly: [t("shop.pYearly1"), t("shop.pYearly2"), t("shop.pYearly3"), t("shop.pYearly4"), t("shop.pYearly5")],
    }),
    [t],
  );

  const priceFor = (packId: PackId): string | null => {
    const pack = PACKS.find((p) => p.id === packId)!;
    if (native) return playPrices[pack.playProductId]?.formattedPrice ?? null;
    const cents = webPrices[packId];
    return cents ? `€${(cents / 100).toFixed(2).replace(".", ",")}` : null;
  };

  const buy = async (packId: PackId) => {
    if (!user || !session?.access_token) {
      toast.error("Entra na tua conta antes de comprar.");
      return;
    }
    const pack = PACKS.find((p) => p.id === packId)!;
    if (packId !== "credits" && pack.tier <= tier) {
      toast.error(
        tier >= 3
          ? "Já tens o Pack Máximo vitalício. Os packs abaixo estão desativados."
          : "Só podes comprar um pack maior que o atual.",
      );
      return;
    }
    if (!native) {
      if (!webPrices[packId]) {
        toast.error(webPricesError || "Preço indisponível na base de dados. Tenta novamente dentro de momentos.");
        return;
      }
      setCheckoutPack(packId);
      return;
    }
    if (!priceFor(packId)) {
      toast.error("Este pack não está disponível na Google Play Console como produto único ativo.");
      return;
    }
    setLoadingPack(packId);
    try {
      const result = await requestGooglePlayPurchase(pack.playProductId, session.access_token, {
        userId: user.id,
      });
      if (result.success) {
        await refresh();
        setPurchased({
          label: pack.label,
          scans: pack.scans,
          balance: result.data?.totalCredits,
        });
      } else if (result.isCancelled) {
        toast.info("Compra cancelada.");
      } else {
        toast.error(result.error || "Não foi possível concluir na Google Play.");
      }
    } finally {
      setLoadingPack(null);
    }
  };

  const redeemFragments = async (amount: number) => {
    if (redeeming || amount <= 0) return;
    setRedeeming(true);
    try {
      const { data, error } = await supabase.rpc("redeem_fragments", { p_amount: amount });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      setFragments(Number((row as any)?.fragments_left ?? 0));
      setTodayBonus((v) => v + amount);
      toast.success(`+${amount} scans resgatados dos fragmentos.`);
      await refresh();
    } catch {
      toast.error("Não deu para resgatar agora.");
    } finally {
      setRedeeming(false);
    }
  };

  if (authLoading) {
    return (
      <PageSkeleton label="A carregar packs…">
        <div className="space-y-4 pt-6">
          <SkeletonBlock className="mx-auto size-[88px] rounded-[28px]" tone="light" />
          <SkeletonBlock className="mx-auto h-9 w-56 rounded-xl" />
          {[0, 1, 2].map((i) => (
            <SkeletonBlock key={i} className="h-48 w-full rounded-[28px]" tone="soft" />
          ))}
        </div>
      </PageSkeleton>
    );
  }

  const creditsPack = PACKS.find((p) => p.id === "credits")!;
  const creditsPrice = priceFor("credits");

  return (
    <div className="space-y-9 pb-4 pt-2">
      <div className="flex flex-col items-center gap-6 pt-6 text-center animate-in fade-in slide-in-from-top-2 duration-[260ms] [animation-fill-mode:backwards]">
        <div className="glass-card relative size-[88px] animate-in zoom-in-95 duration-[260ms] [animation-fill-mode:backwards]">
          <div className="flex h-full items-center justify-center">
            <Crown className="size-10 text-primary" />
          </div>
          <div className="absolute -right-1.5 -top-1.5 flex size-8 items-center justify-center rounded-full bg-[linear-gradient(160deg,#262626,#000000)] text-white shadow-[0_10px_24px_rgba(0,0,0,0.22)]">
            <Sparkles className="size-4" />
          </div>
        </div>
        <div className="space-y-2">
          <h1 className="ios-large-title text-neutral-900">Sar Scan Packs</h1>
          <p className="text-sm font-medium text-black/55">
            Benefícios vitalícios · pagamento único · sem renovação
          </p>
        </div>
      </div>

      {activePack && (
        <div className="glass-card p-5 animate-in fade-in slide-in-from-bottom-3 duration-[260ms] [animation-fill-mode:backwards]">
          <div className="flex items-center gap-4">
            <div className="flex size-14 shrink-0 items-center justify-center rounded-[18px] bg-[linear-gradient(160deg,#262626,#000000)] text-white shadow-[0_12px_28px_rgba(0,0,0,0.20)]">
              <Crown className="size-7" strokeWidth={2.5} />
            </div>
            <div className="min-w-0 flex-1">
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                {t("shop.subStatus")}
              </div>
              <div className="mt-0.5 flex items-center gap-2 text-[19px] font-bold tracking-tight text-neutral-900">
                {activePack.label}
                <span className="size-2 rounded-full bg-primary animate-pulse" />
              </div>
              <div className="mt-1 text-[13px] font-medium text-black/55">
                Vitalício · {(subscription?.scans_credits ?? 0) + todayBonus}{" "}
                {t("shop.totalScansAvailable")}
                {tier >= 3 && (
                  <span className="mt-0.5 block text-xs text-black/45">
                    Pack máximo ativo: os packs abaixo estão desativados.
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      <div className="glass-card p-5">
        <div className="flex items-center gap-4">
          <div className="flex size-14 shrink-0 items-center justify-center rounded-[18px] bg-[#ecffbf] text-[#2f4a00]">
            <Gift className="size-7" strokeWidth={2} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-bold text-neutral-900">
              {String(fragments).replace(".", ",")} fragmentos
            </p>
            <p className="text-[13px] font-medium text-black/55">
              Ganhados a correr (0,1/km, máx. 1 scan grátis/dia). 1 fragmento = 1 scan.
            </p>
          </div>
        </div>
        <div className="mt-3 flex gap-2">
          {[1, 5, 10].map((n) => (
            <button
              key={n}
              disabled={redeeming || fragments < n}
              onClick={() => void redeemFragments(n)}
              className="pressable flex-1 rounded-full bg-black py-2.5 text-sm font-bold text-white disabled:opacity-35"
            >
              Resgatar {n}
            </button>
          ))}
          <button
            disabled={redeeming || fragments < 1}
            onClick={() => void redeemFragments(Math.floor(fragments))}
            className="pressable flex-1 rounded-full bg-black/[0.06] py-2.5 text-sm font-bold text-black disabled:opacity-35"
          >
            Todos ({Math.floor(fragments)})
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-3.5">
        <h2 className="px-1 text-[13px] font-semibold uppercase tracking-[0.02em] text-black/55">
          Packs de nível · benefícios para sempre
        </h2>
        <div className="grid grid-cols-1 gap-3">
          {PACKS.filter((p) => p.id !== "credits").map((pack, idx) => {
            const isCurrent = pack.tier === tier;
            const disabledPack = pack.tier <= tier;
            const price = priceFor(pack.id);
            const pricePending = (native && scanningPlay && !price) || (!native && webPricesLoading && !price);
            const unavailable = (native && !scanningPlay && !price) || (!native && !webPricesLoading && !price);
            return (
              <div
                key={pack.id}
                style={{ animationDelay: `${120 + idx * 80}ms` }}
                className={`glass-card relative w-full overflow-hidden p-6 text-left animate-in fade-in slide-in-from-bottom-3 [animation-fill-mode:backwards] ${
                  isCurrent ? "shadow-[0_22px_48px_rgba(0,0,0,0.16)]" : ""
                } ${disabledPack && !isCurrent ? "opacity-55 saturate-50" : ""}`}
              >
                <div className="mb-5 flex items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className={`text-[13px] font-semibold uppercase tracking-wide ${isCurrent ? "text-primary" : "text-black/55"}`}>
                        {pack.label}
                      </span>
                      {isCurrent ? (
                        <GlassBadge className="!w-[92px] bg-neutral-900 text-[10px] uppercase text-white">
                          {t("shop.activePlan")}
                        </GlassBadge>
                      ) : pack.id === "monthly" ? (
                        <GlassBadge className="!w-[92px] bg-primary text-[10px] uppercase text-[#0e1600]">
                          {t("shop.popularBadge")}
                        </GlassBadge>
                      ) : pack.id === "yearly" ? (
                        <GlassBadge className="!w-[92px] bg-primary text-[10px] uppercase text-[#0e1600]">
                          {t("shop.bestValueBadge")}
                        </GlassBadge>
                      ) : null}
                    </div>
                    {pricePending ? (
                      <SkeletonBlock className="mt-2 h-8 w-24 rounded-lg" />
                    ) : (
                      <div className="mt-2 flex items-baseline gap-1.5">
                        <span className="text-[32px] font-extrabold leading-none tracking-tight text-neutral-900">
                          {price ?? "Indisponível"}
                        </span>
                        <span className="text-sm font-medium text-black/55">pagamento único</span>
                      </div>
                    )}
                  </div>
                  {isCurrent ? (
                    <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground">
                      <Check className="size-4" strokeWidth={3} />
                    </div>
                  ) : (
                    <div className="flex size-7 shrink-0 items-center justify-center rounded-full border-2 border-black/15 bg-white/60 text-[11px] font-extrabold text-black/45">
                      {pack.tier}
                    </div>
                  )}
                </div>
                <div className="mb-5 grid grid-cols-2 gap-x-4 gap-y-2.5">
                  {perks[pack.id as LevelPackId].slice(0, 4).map((perk) => (
                    <div key={perk} className="flex items-start gap-2 text-[13px] font-medium leading-snug text-neutral-900/85">
                      <span className={`mt-[7px] size-1.5 shrink-0 rounded-full ${isCurrent ? "bg-primary" : "bg-black/20"}`} />
                      <span>{perk}</span>
                    </div>
                  ))}
                </div>
                <div className="flex items-center justify-between gap-3 border-t border-black/[0.06] pt-4">
                  <span className="text-[13px] font-medium text-black/55">
                    {isCurrent
                      ? "Ativo para sempre"
                      : disabledPack
                        ? "Desativado pelo pack maior"
                        : unavailable
                          ? native ? "Indisponível na Play Console" : "Preço indisponível na base de dados"
                          : "Benefícios vitalícios · sem renovação"}
                  </span>
                  <GlassButton
                    material={disabledPack || unavailable ? undefined : "tinted"}
                    disabled={disabledPack || unavailable || loadingPack === pack.id}
                    onClick={() => void buy(pack.id)}
                    className={`shrink-0 text-sm ${
                      disabledPack || unavailable
                        ? "text-black/45"
                        : "bg-primary text-primary-foreground"
                    }`}
                    style={{ height: 44 }}
                  >
                    {loadingPack === pack.id ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : isCurrent ? (
                      t("shop.currentPlan")
                    ) : disabledPack ? (
                      "Desativado"
                    ) : tier > 0 ? (
                      t("shop.upgradePlan")
                    ) : (
                      t("shop.subscribeNow")
                    )}
                  </GlassButton>
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-3.5">
        <h2 className="px-1 text-[13px] font-semibold uppercase tracking-[0.02em] text-black/55">
          {t("shop.creditsPackTitle")}
        </h2>
        <div className="glass-card group relative overflow-hidden p-6 text-left">
          <div className="mb-5 flex items-start justify-between gap-4">
            <div>
              <div className="text-[13px] font-semibold uppercase tracking-wide text-black/55">
                {t("shop.credits50Title")}
              </div>
              {(native && scanningPlay && !creditsPrice) || (!native && webPricesLoading && !creditsPrice) ? (
                <SkeletonBlock className="mt-2 h-8 w-24 rounded-lg" />
              ) : (
                <div className="mt-2 flex items-baseline gap-1.5">
                  <span className="text-[32px] font-extrabold leading-none tracking-tight text-neutral-900">
                    {creditsPrice ?? "Indisponível"}
                  </span>
                  <span className="text-sm font-medium text-black/55">pagamento único</span>
                </div>
              )}
            </div>
            <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-white/65 text-neutral-900">
              <Zap className="size-5" />
            </div>
          </div>
          <p className="mb-5 text-sm leading-relaxed text-black/55">{t("shop.credits50Desc")}</p>
          <div className="flex justify-end border-t border-black/[0.06] pt-4">
            <GlassButton
              material="tinted"
              onClick={() => void buy("credits")}
              disabled={loadingPack === "credits" || !creditsPrice}
              className="bg-primary text-sm text-primary-foreground"
              style={{ height: 44 }}
            >
              {loadingPack === "credits" ? <Loader2 className="size-4 animate-spin" /> : t("shop.buy50Scans")}
            </GlassButton>
          </div>
        </div>
      </div>

      {native ? (
        <GlassButton
          onClick={async () => {
            if (!session?.access_token) return;
            setRestoring(true);
            try {
              const result = await restoreGooglePlayPurchases(session.access_token);
              await refresh();
              if (result.success) toast.success(result.message);
              else toast.error(result.message);
            } finally {
              setRestoring(false);
            }
          }}
          disabled={restoring}
          className="w-full text-sm text-neutral-900"
          style={{ height: 50 }}
        >
          {restoring ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
          Restaurar compras Google Play
        </GlassButton>
      ) : (
        session?.access_token && <StripePaymentMethods token={session.access_token} />
      )}

      <div className="space-y-3.5">
        <h2 className="px-1 text-[13px] font-semibold uppercase tracking-[0.02em] text-black/55">
          {t("shop.whyPremium")}
        </h2>
        <div className="glass-card overflow-hidden">
          <div className="divide-y divide-black/[0.06]">
            {[
              { Icon: Sparkles, title: t("shop.why1Title"), desc: t("shop.why1Desc") },
              { Icon: Bot, title: t("shop.why2Title"), desc: t("shop.why2Desc") },
              { Icon: MessageSquare, title: t("shop.why3Title"), desc: t("shop.why3Desc") },
              { Icon: ShieldCheck, title: "Sem assinatura", desc: "Pagas uma vez. Benefícios para sempre, sem cobrança automática." },
              { Icon: Target, title: t("shop.why4Title"), desc: t("shop.why4Desc") },
            ].map(({ Icon, title, desc }) => (
              <div key={title} className="flex items-center gap-4 p-4">
                <div className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-white/65 text-neutral-900">
                  <Icon className="size-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-[15px] font-semibold text-neutral-900">{title}</div>
                  <div className="mt-0.5 text-[13px] leading-relaxed text-black/55">{desc}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>

      <Dialog open={!!checkoutPack} onOpenChange={(open) => !open && setCheckoutPack(null)}>
        <DialogContent variant="info" className="max-h-[92dvh] w-[calc(100vw-2rem)] max-w-[440px] overflow-y-auto rounded-[28px] p-6 text-neutral-900 shadow-2xl sm:rounded-[28px]">
          <DialogHeader className="sr-only">
            <DialogTitle>Pagamento Stripe dentro do Sar Scan</DialogTitle>
            <DialogDescription>Checkout incorporado, sem sair do site.</DialogDescription>
          </DialogHeader>
          {checkoutPack && session?.access_token && (
            <StripeEmbeddedPayment
              token={session.access_token}
              packId={checkoutPack}
              packLabel={PACKS.find((p) => p.id === checkoutPack)!.label}
              amountCents={webPrices[checkoutPack] ?? 0}
              priceLabel={priceFor(checkoutPack) ?? ""}
              onCancel={() => setCheckoutPack(null)}
              onSuccess={async (result) => {
                const pack = PACKS.find((p) => p.id === checkoutPack)!;
                setCheckoutPack(null);
                await refresh();
                if (result?.success) {
                  setPurchased({ label: pack.label, scans: pack.scans, balance: result.balance });
                }
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={!!purchased} onOpenChange={(open) => !open && setPurchased(null)}>
        <DialogContent variant="info" className="w-[calc(100vw-2.5rem)] max-w-[400px] overflow-hidden rounded-[28px] p-0 text-neutral-900 shadow-2xl sm:rounded-[28px]">
          <DialogHeader className="sr-only">
            <DialogTitle>{t("shop.successTitle")}</DialogTitle>
            <DialogDescription>{t("shop.successDesc")}</DialogDescription>
          </DialogHeader>
          <div className="flex flex-col items-center p-7 text-center">
            <div className="mb-6 flex size-[72px] items-center justify-center rounded-[22px] bg-primary text-primary-foreground shadow-[0_14px_30px_-12px_oklch(0.36_0.05_135/0.55)]">
              <CircleCheckBig className="size-10" strokeWidth={2.5} />
            </div>
            <h2 className="mb-2 text-[22px] font-bold tracking-tight">{purchased?.label}</h2>
            <p className="mb-6 text-sm leading-relaxed text-black/55">
              +{purchased?.scans} scans creditados.
              {purchased?.label !== creditsPack.label && " Benefícios ativos para sempre."}
              {typeof purchased?.balance === "number" && ` Saldo: ${purchased.balance} scans.`}
            </p>
            <GlassButton
              material="tinted"
              size="lg"
              onClick={() => {
                setPurchased(null);
                navigate({ to: "/scanner" });
              }}
              className="w-full bg-primary text-[15px] text-primary-foreground"
              style={{ height: 54 }}
            >
              {t("shop.startScanningNow")}
            </GlassButton>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
