import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import {
  ArrowLeft,
  Check,
  Crown,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Zap,
} from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { isNativeApp } from "@/lib/native-app";
import { currentPackTier, PACKS } from "@/lib/packs";
import {
  restoreGooglePlayPurchases,
  syncSubscriptionStatusOnBackend,
} from "@/lib/google-play.functions";
import { supabase } from "@/integrations/supabase/client";
import { GlassBadge } from "@/components/liquid-glass/glass-badge";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { toast } from "@/lib/toast";
import { useTranslation } from "@/lib/strings";

export const Route = createFileRoute("/_app/perfil/assinatura")({
  component: AssinaturaPage,
});

export function AssinaturaPage() {
  const { user, session, subscription, refresh } = useAuth();
  const { t } = useTranslation();
  const native = isNativeApp();
  const [syncing, setSyncing] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const tier = currentPackTier(subscription as any);
  const pack = PACKS.find((p) => p.tier === tier && p.id !== "credits") ?? null;

  const { data: todayUsage } = useQuery({
    queryKey: ["scan_usage", user?.id],
    enabled: !!user,
    staleTime: 15_000,
    queryFn: async () => {
      const today = new Date().toISOString().split("T")[0];
      const { data } = await supabase
        .from("scan_usage")
        .select("count, bonus")
        .eq("user_id", user!.id)
        .eq("data", today)
        .maybeSingle();
      return data ?? { count: 0, bonus: 0 };
    },
  });
  const totalScans = (subscription?.scans_credits ?? 0) + (todayUsage?.bonus ?? 0);

  useEffect(() => {
    if (!session?.access_token) return;
    syncSubscriptionStatusOnBackend(session.access_token)
      .then(() => refresh())
      .catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.access_token]);

  const sync = async () => {
    if (!session?.access_token || syncing) return;
    setSyncing(true);
    try {
      await syncSubscriptionStatusOnBackend(session.access_token);
      await refresh();
      toast.success(t("common.success"));
    } finally {
      setSyncing(false);
    }
  };

  const perks =
    pack?.id === "yearly"
      ? [t("shop.pYearly1"), t("shop.pYearly2"), t("shop.pYearly3"), t("shop.pYearly4"), t("shop.pYearly5")]
      : pack?.id === "monthly"
        ? [t("shop.pMonthly1"), t("shop.pMonthly2"), t("shop.pMonthly3"), t("shop.pMonthly4"), t("shop.pMonthly5")]
        : pack?.id === "weekly"
          ? [t("shop.pWeekly1"), t("shop.pWeekly2"), t("shop.pWeekly3"), t("shop.pWeekly4")]
          : ["3 scans todos os dias", "Compra um pack para benefícios vitalícios"];

  return (
    <div className="space-y-7 pb-4 animate-in fade-in duration-[260ms]">
      <header className="space-y-4 pt-1">
        <div className="flex items-center justify-between gap-4">
          <GlassButton asChild aria-label={t("common.back")} className="text-neutral-900" style={{ width: 44, height: 44, padding: 0 }}>
            <Link to="/perfil">
              <ArrowLeft className="size-5" />
            </Link>
          </GlassButton>
          <GlassButton size="sm" onClick={sync} disabled={syncing} className="text-neutral-900" style={{ height: 40 }}>
            {syncing ? <Loader2 className="size-3.5 animate-spin text-primary" /> : <RefreshCw className="size-3.5 text-primary" />}
          </GlassButton>
        </div>
        <div className="space-y-1.5">
          <h1 className="ios-large-title text-neutral-900">O meu pack</h1>
          <p className="text-sm text-black/55">Benefícios vitalícios, sem assinatura nem renovação.</p>
        </div>
      </header>

      <div className="glass-card overflow-hidden p-6 text-neutral-900">
        <div className="space-y-6">
          <div className="flex items-start justify-between gap-4">
            <div className="space-y-1">
              {pack && (
                <GlassBadge className="!w-[104px] bg-primary text-[11px] uppercase text-[#0e1600]">
                  Vitalício
                </GlassBadge>
              )}
              <h2 className="pt-1 text-[22px] font-bold tracking-tight">
                {pack ? pack.label : "Sem pack de nível"}
              </h2>
              <p className="text-sm text-black/55">
                {pack
                  ? tier >= 3
                    ? "Pack máximo ativo. Os packs abaixo estão desativados."
                    : "Só podes subir para um pack maior."
                  : "Mínimo de 3 scans todos os dias."}
              </p>
            </div>
            <div className="flex size-14 shrink-0 items-center justify-center rounded-[18px] bg-primary/10 text-primary">
              <Crown className="size-7" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 border-t border-black/[0.06] pt-5">
            <div className="space-y-1 rounded-[20px] bg-black/[0.04] p-4">
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">Estado</div>
              <div className="flex items-center gap-1.5 text-[15px] font-semibold">
                {pack ? (
                  <span className="flex items-center gap-1 text-primary">
                    <ShieldCheck className="size-4" /> Ativo para sempre
                  </span>
                ) : (
                  <span className="text-black/55">Gratuito</span>
                )}
              </div>
            </div>
            <div className="space-y-1 rounded-[20px] bg-black/[0.04] p-4">
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                {t("home.remainingScans")}
              </div>
              <div className="text-[15px] font-semibold">{totalScans} scans</div>
            </div>
            <div className="space-y-1 rounded-[20px] bg-black/[0.04] p-4">
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">Renovação</div>
              <div className="text-[15px] font-semibold">Nenhuma</div>
            </div>
            <div className="space-y-1 rounded-[20px] bg-black/[0.04] p-4">
              <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">Validade</div>
              <div className="text-[15px] font-semibold">{pack ? "Vitalícia" : "—"}</div>
            </div>
          </div>
        </div>
      </div>

      <div className="glass-card p-6 text-neutral-900">
        <h3 className="mb-5 flex items-center gap-2 text-[13px] font-semibold uppercase tracking-[0.02em] text-black/55">
          <Sparkles className="size-4 text-primary" /> {t("shop.planPerksTitle")}
        </h3>
        <div className="space-y-4">
          {perks.map((perk) => (
            <div key={perk} className="flex items-center gap-3">
              <div className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                <Check className="size-3.5" strokeWidth={3} />
              </div>
              <div className="text-sm font-medium">{perk}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="space-y-3">
        <GlassButton asChild material="tinted" size="lg" className="w-full bg-primary text-[15px] text-primary-foreground" style={{ height: 54 }}>
          <Link to="/premium">
            <Zap className="size-[18px]" />
            {tier >= 3 ? "Comprar Pack Avulso de Scans" : pack ? t("shop.upgradePlan") : t("shop.subscribeNow")}
          </Link>
        </GlassButton>
        {native && (
          <GlassButton
            size="lg"
            disabled={restoring}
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
            className="w-full text-[15px] text-neutral-900"
            style={{ height: 54 }}
          >
            {restoring ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
            Restaurar compras Google Play
          </GlassButton>
        )}
        <p className="px-2 text-center text-xs leading-relaxed text-black/45">
          Não há assinatura para cancelar nem cobrança automática. Quando os scans acabarem,
          compra o Pack Avulso quantas vezes quiseres.
        </p>
      </div>
    </div>
  );
}
