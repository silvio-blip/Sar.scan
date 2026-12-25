import { createFileRoute, Link } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth-context";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import {
  ArrowLeft,
  Crown,
  Check,
  AlertTriangle,
  RefreshCw,
  Sparkles,
  ShieldCheck,
  Zap,
  Loader2,
  XCircle,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { toast } from "sonner";
import { useState, useEffect, useMemo } from "react";
import {
  isCapacitor,
  useGooglePlayPrices,
  cancelSubscriptionOnBackend,
  reactivateSubscriptionOnBackend,
  syncSubscriptionStatusOnBackend,
  PLAY_PRODUCT_IDS,
} from "@/lib/google-play.functions";
import { useTranslation } from "@/lib/strings";

export const Route = createFileRoute("/_app/perfil/assinatura")({
  component: AssinaturaPage,
});

export function AssinaturaPage() {
  const { session, subscription, refresh } = useAuth();
  const { t, lang } = useTranslation();
  const [cancelling, setCancelling] = useState(false);
  const [reactivating, setReactivating] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [remoteCancelled, setRemoteCancelled] = useState(false);
  const [showCancelDialog, setShowCancelDialog] = useState(false);
  const { prices: playPrices } = useGooglePlayPrices();

  // Sincroniza o status mais recente junto à Play Store / Stripe ao carregar a página
  useEffect(() => {
    if (session?.access_token) {
      setSyncing(true);
      syncSubscriptionStatusOnBackend(session.access_token)
        .then((res) => {
          if (res?.data?.isCancelled) {
            setRemoteCancelled(true);
          }
          return refresh();
        })
        .catch((err) => {
          console.debug("[Assinatura] Falha silenciosa ao sincronizar:", err);
        })
        .finally(() => setSyncing(false));
    }
  }, [session?.access_token, refresh]);

  const hasActiveSub = useMemo(() => {
    if (!subscription) return false;
    const now = new Date();
    if (subscription.status === "trialing") {
      return Boolean(subscription.trial_end && new Date(subscription.trial_end) > now);
    }
    if (subscription.status === "active") {
      if (subscription.current_period_end) {
        return new Date(subscription.current_period_end) > now;
      }
      return true;
    }
    return false;
  }, [subscription]);

  const isTrial = subscription?.status === "trialing";
  const rawPlan = subscription?.plan || null;
  const planType = rawPlan ? rawPlan.replace("_cancelled", "") : null;
  const isCancelled = Boolean(
    remoteCancelled ||
    (subscription as any)?.cancel_at_period_end ||
    rawPlan?.includes("cancelled"),
  );

  // Uma assinatura ativa só é Stripe se tiver um ID recorrente real na Stripe (sub_...)
  const hasActiveStripeSub = Boolean(
    hasActiveSub &&
    subscription?.stripe_subscription_id &&
    typeof subscription.stripe_subscription_id === "string" &&
    subscription.stripe_subscription_id.trim().startsWith("sub_"),
  );

  const isStripeSub = hasActiveStripeSub;

  // Se tem plano ativo e NÃO é uma assinatura recorrente Stripe, trata-se de um Pacote Google Play (sem botão de cancelamento)
  const isGooglePlaySub = Boolean(hasActiveSub && !hasActiveStripeSub);

  // Informações amigáveis do plano
  const planDetails = useMemo(() => {
    if (!planType || subscription?.status === "free") {
      return {
        title: lang === "pt" ? "Plano Gratuito" : lang === "fr" ? "Forfait Gratuit" : "Free Plan",
        description:
          lang === "pt"
            ? "Acesso diário a 3 scans nutricionais."
            : lang === "fr"
              ? "Accès quotidien à 3 scans nutritionnels."
              : "Daily access to 3 nutrition scans.",
        priceText: lang === "pt" ? "Grátis" : lang === "fr" ? "Gratuit" : "Free",
        period: lang === "pt" ? "Sem custo" : lang === "fr" ? "Sans frais" : "No cost",
        badge: lang === "pt" ? "Básico" : lang === "fr" ? "Basique" : "Basic",
        color: "text-black/55",
      };
    }

    const weeklyPrice =
      (isCapacitor() &&
        (playPrices["weekly"]?.formattedPrice ||
          playPrices["semanal"]?.formattedPrice ||
          playPrices[PLAY_PRODUCT_IDS.weekly]?.formattedPrice)) ||
      "€4,99";

    const yearlyPrice =
      (isCapacitor() &&
        (playPrices["yearly"]?.formattedPrice ||
          playPrices["anual"]?.formattedPrice ||
          playPrices[PLAY_PRODUCT_IDS.yearly]?.formattedPrice)) ||
      "€99,99";

    const monthlyPrice =
      (isCapacitor() &&
        (playPrices["monthly"]?.formattedPrice ||
          playPrices["mensal"]?.formattedPrice ||
          playPrices[PLAY_PRODUCT_IDS.monthly]?.formattedPrice ||
          playPrices["sar_scan_assinatura"]?.formattedPrice)) ||
      "€19,99";

    if (planType === "weekly") {
      return {
        title: "Sar scan " + t("shop.weekly"),
        description: t("shop.pWeekly1") + " + " + t("shop.pWeekly2"),
        priceText: `${weeklyPrice}${t("shop.cycleWeekly")}`,
        period: t("shop.weekly"),
        badge: t("shop.weekly"),
        color: "text-primary",
      };
    }

    if (planType === "yearly") {
      return {
        title: "Sar scan " + t("shop.yearly"),
        description: t("shop.pYearly1") + " + " + t("shop.pYearly2"),
        priceText: `${yearlyPrice}${t("shop.cycleYearly")}`,
        period: t("shop.yearly"),
        badge: t("shop.popularBadge"),
        color: "text-primary",
      };
    }

    // Mensal padrão
    return {
      title: "Sar scan " + t("shop.monthly"),
      description: t("shop.pMonthly1") + " + " + t("shop.pMonthly2"),
      priceText: `${monthlyPrice}${t("shop.cycleMonthly")}`,
      period: t("shop.monthly"),
      badge: t("shop.monthly"),
      color: "text-primary",
    };
  }, [planType, subscription?.status, playPrices, t, lang]);

  // Formatação de datas
  const periodEndFormatted = useMemo(() => {
    const end = subscription?.current_period_end || subscription?.trial_end;
    if (!end) return null;
    try {
      const locale = lang === "fr" ? "fr-FR" : lang === "en" ? "en-US" : "pt-BR";
      return new Date(end).toLocaleDateString(locale, {
        day: "2-digit",
        month: "long",
        year: "numeric",
      });
    } catch {
      return null;
    }
  }, [subscription?.current_period_end, subscription?.trial_end, lang]);

  // Função para cancelar assinatura
  const handleCancelSubscription = async (immediate: boolean = false) => {
    if (!session?.access_token) {
      toast.error(t("common.error"));
      return;
    }

    setCancelling(true);
    try {
      const res = await cancelSubscriptionOnBackend(session.access_token, immediate);
      if (res.success) {
        toast.success(res.message || t("common.success"));
        setShowCancelDialog(false);
        setRemoteCancelled(true);
        await refresh();
      } else {
        toast.error(res.message || t("common.error"));
      }
    } catch (err: any) {
      toast.error(err.message || t("common.error"));
    } finally {
      setCancelling(false);
    }
  };

  // Função para reativar assinatura
  const handleReactivateSubscription = async () => {
    if (!session?.access_token) {
      toast.error(t("common.error"));
      return;
    }

    setReactivating(true);
    try {
      const res = await reactivateSubscriptionOnBackend(session.access_token);
      if (res.success) {
        toast.success(res.message || t("common.success"));
        setRemoteCancelled(false);
        await refresh();
      } else {
        toast.error(res.message || t("common.error"));
      }
    } catch (err: any) {
      toast.error(err.message || t("common.error"));
    } finally {
      setReactivating(false);
    }
  };

  // Função de ressincronização manual
  const handleManualSync = async () => {
    if (syncing || !session?.access_token) return;
    setSyncing(true);
    try {
      const res = await syncSubscriptionStatusOnBackend(session.access_token);
      await refresh();
      if (res.success) {
        toast.success(t("common.success"));
      } else {
        toast.info(t("common.active"));
      }
    } catch (err: any) {
      toast.error(err.message || t("common.error"));
    } finally {
      setSyncing(false);
    }
  };

  return (
    <div className="space-y-7 pb-4 animate-in fade-in duration-500">
      {/* Header */}
      <header className="space-y-4 pt-1">
        <div className="flex items-center justify-between gap-4">
          <Link
            to="/perfil"
            className="glass-pill pressable size-11 flex items-center justify-center text-neutral-900"
          >
            <ArrowLeft className="size-5" />
          </Link>
          <Button
            variant="outline"
            size="sm"
            onClick={handleManualSync}
            disabled={syncing}
            className="glass-pill pressable h-10 gap-1.5 px-4 text-[13px] font-semibold text-neutral-900 hover:bg-white/90 hover:text-neutral-900"
          >
            {syncing ? (
              <Loader2 className="size-3.5 animate-spin text-primary" />
            ) : (
              <RefreshCw className="size-3.5 text-primary" />
            )}
            <span className="hidden sm:inline">{t("common.active")}</span>
          </Button>
        </div>
        <div className="space-y-1.5">
          <h1 className="ios-large-title text-neutral-900">{t("subpages.subscriptions.title")}</h1>
          <p className="text-sm text-black/55">{t("subpages.subscriptions.subtitle")}</p>
        </div>
      </header>

      {/* Card Principal de Assinatura */}
      <Card className="glass-card relative space-y-6 overflow-hidden p-6 text-neutral-900">
        <div className="flex items-start justify-between gap-4 relative z-10">
          <div className="space-y-1">
            <div className="flex items-center gap-2 flex-wrap">
              <span className="rounded-full bg-primary/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-primary">
                {planDetails.badge}
              </span>
              {isTrial && (
                <span className="rounded-full bg-primary/10 px-3 py-1 text-[11px] font-bold uppercase tracking-wide text-primary">
                  {t("shop.freeTrialBadge")}
                </span>
              )}
            </div>
            <h2 className="pt-1 text-[22px] font-bold tracking-tight text-neutral-900">{planDetails.title}</h2>
            <p className="text-sm leading-relaxed text-black/55">{planDetails.description}</p>
          </div>

          <div className="flex size-14 shrink-0 items-center justify-center rounded-[18px] border border-primary/20 bg-primary/10 text-primary">
            <Crown className="size-7" />
          </div>
        </div>

        {/* Detalhes de Preço e Vigência */}
        <div className="grid grid-cols-2 gap-3 border-t border-black/[0.06] pt-5">
          <div className="space-y-1 rounded-[20px] border border-black/[0.05] bg-black/[0.04] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
              {t("shop.totalToday")}
            </div>
            <div className="text-[15px] font-semibold text-neutral-900">{planDetails.priceText}</div>
          </div>

          <div className="space-y-1 rounded-[20px] border border-black/[0.05] bg-black/[0.04] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
              {t("shop.subStatus")}
            </div>
            <div className="flex items-center gap-1.5 text-[15px] font-semibold">
              {hasActiveSub ? (
                isCancelled ? (
                  <span className="flex items-center gap-1 text-primary">
                    <AlertTriangle className="size-4" /> {t("common.cancel")}
                  </span>
                ) : (
                  <span className="flex items-center gap-1 text-primary">
                    <ShieldCheck className="size-4" /> {t("shop.statusActive")}
                  </span>
                )
              ) : (
                <span className="text-black/55">{planDetails.badge}</span>
              )}
            </div>
          </div>

          <div className="space-y-1 rounded-[20px] border border-black/[0.05] bg-black/[0.04] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
              {t("home.remainingScans")}
            </div>
            <div className="text-[15px] font-semibold text-neutral-900">
              {subscription?.scans_credits ?? 0} scans
            </div>
          </div>

          <div className="space-y-1 rounded-[20px] border border-black/[0.05] bg-black/[0.04] p-4">
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
              {isTrial ? t("shop.freeTrialBadge") : t("shop.validUntil")}
            </div>
            <div className="text-[15px] font-semibold text-neutral-900">
              {periodEndFormatted || t("shop.noExpiryCredits")}
            </div>
          </div>
        </div>

        {/* Provedor de Pagamento e Plataforma de Origem */}
        <div className="flex items-center justify-between rounded-[20px] border border-black/[0.05] bg-black/[0.03] px-4 py-3.5 text-[13px]">
          <span className="font-medium text-black/55">{t("shop.accountDetails")}</span>
          <span className="flex items-center gap-1 font-semibold text-neutral-900">
            {isGooglePlaySub
              ? "Google Play Billing"
              : isStripeSub
                ? "Stripe / Card"
                : isTrial
                  ? t("shop.freeTrialBadge")
                  : planDetails.badge}
          </span>
        </div>
      </Card>

      {/* Benefícios Inclusos */}
      <Card className="glass-card space-y-5 p-6 text-neutral-900">
        <h3 className="text-[13px] font-semibold uppercase tracking-[0.02em] text-black/55 flex items-center gap-2">
          <Sparkles className="size-4 text-primary" /> {t("shop.planPerksTitle")}
        </h3>

        <div className="space-y-4">
          <div className="flex items-center gap-3">
            <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Check className="size-3.5" strokeWidth={3} />
            </div>
            <div className="text-sm font-medium text-neutral-900">{t("shop.why1Desc")}</div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Check className="size-3.5" strokeWidth={3} />
            </div>
            <div className="text-sm font-medium text-neutral-900">
              {subscription?.plan === "yearly" || subscription?.plan === "annual"
                ? t("shop.pYearly2")
                : subscription?.plan === "monthly"
                  ? t("shop.pMonthly2")
                  : t("shop.pWeekly2")}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Check className="size-3.5" strokeWidth={3} />
            </div>
            <div className="text-sm font-medium text-neutral-900">
              {t("shop.pMonthly3")} · {t("shop.pMonthly4")}
            </div>
          </div>

          <div className="flex items-center gap-3">
            <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
              <Check className="size-3.5" strokeWidth={3} />
            </div>
            <div className="text-sm font-medium text-neutral-900">{t("shop.why4Desc")}</div>
          </div>
        </div>
      </Card>

      {/* Ações de Gestão */}
      <div className="space-y-3">
        <Button
          className="pressable w-full h-[54px] rounded-full bg-primary text-primary-foreground hover:bg-primary/90 text-[15px] font-semibold shadow-[0_14px_30px_-12px_oklch(0.36_0.05_135/0.55)]"
          asChild
        >
          <Link to="/premium">
            <Zap className="size-[18px]" />
            {hasActiveSub ? t("shop.upgradePlan") : t("shop.subscribeNow")}
          </Link>
        </Button>

        {/* Informação para usuários com pacote da Google Play */}
        {isGooglePlaySub && hasActiveSub && (
          <div className="glass-card space-y-2 p-5 text-center">
            <div className="flex items-center justify-center gap-1.5 text-sm font-semibold text-neutral-900">
              <ShieldCheck className="size-4 text-primary" /> Google Play
            </div>
            <p className="text-[13px] leading-relaxed text-black/55">
              {t("shop.activePerksNote")} ({periodEndFormatted || ""})
            </p>
          </div>
        )}

        {/* Botão de Cancelamento ou Reativação apenas para assinaturas Stripe recorrentes */}
        {isStripeSub &&
          hasActiveSub &&
          (isCancelled ? (
            <Button
              variant="outline"
              onClick={handleReactivateSubscription}
              disabled={reactivating}
              className="pressable h-[54px] w-full gap-2 rounded-full border-primary/30 bg-primary/[0.07] text-[15px] font-semibold text-primary hover:bg-primary/10 hover:text-primary"
            >
              {reactivating ? (
                <Loader2 className="size-4 animate-spin text-primary" />
              ) : (
                <RefreshCw className="size-4 text-primary" />
              )}
              {t("shop.subscribeNow")}
            </Button>
          ) : (
            <Button
              variant="outline"
              onClick={() => setShowCancelDialog(true)}
              className="pressable h-[54px] w-full rounded-full border-destructive/30 bg-transparent text-[15px] font-semibold text-destructive hover:bg-destructive/[0.07] hover:text-destructive"
            >
              <XCircle className="size-[18px]" /> {t("common.cancel")}
            </Button>
          ))}
      </div>

      {/* Diálogo de Confirmação de Cancelamento */}
      <Dialog open={showCancelDialog} onOpenChange={setShowCancelDialog}>
        <DialogContent className="glass-strong w-[calc(100vw-2.5rem)] max-w-[400px] rounded-[28px] p-6 text-neutral-900 shadow-2xl sm:rounded-[28px]">
          <DialogHeader className="space-y-3">
            <div className="mx-auto flex size-14 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <AlertTriangle className="size-7" />
            </div>
            <DialogTitle className="text-center text-[20px] font-bold tracking-tight text-neutral-900">
              {t("common.cancel")}
            </DialogTitle>
            <DialogDescription className="text-center text-sm leading-relaxed text-black/55">
              {t("shop.trialCancelNote")} ({periodEndFormatted || ""}).
            </DialogDescription>
          </DialogHeader>

          <DialogFooter className="flex flex-col gap-2.5 pt-2 sm:flex-col sm:space-x-0">
            <Button
              variant="destructive"
              disabled={cancelling}
              className="pressable h-[52px] w-full rounded-full text-[15px] font-semibold"
              onClick={() => handleCancelSubscription(false)}
            >
              {cancelling ? (
                <Loader2 className="size-4 animate-spin mr-2" />
              ) : (
                <Check className="size-[18px]" />
              )}
              {t("common.confirm")}
            </Button>

            <Button
              variant="outline"
              disabled={cancelling}
              className="pressable h-[52px] w-full rounded-full border-black/10 bg-white/60 text-[15px] font-semibold text-neutral-900 hover:bg-white/90 hover:text-neutral-900"
              onClick={() => setShowCancelDialog(false)}
            >
              {t("shop.maybeLater")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
