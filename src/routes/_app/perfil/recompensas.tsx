import { createFileRoute, Link } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth-context";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { GlassBadge } from "@/components/liquid-glass/glass-badge";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { ArrowLeft, Gift, Check, Loader2 } from "lucide-react";
import { toast } from "@/lib/toast";
import { useEffect, useState } from "react";
import { useRewardsRealtime } from "@/hooks/use-realtime-invalidate";
import { useTranslation } from "@/lib/strings";

export const Route = createFileRoute("/_app/perfil/recompensas")({ component: RecompensasPage });

function RecompensasPage() {
  const { user, refresh } = useAuth();
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [busyId, setBusyId] = useState<string | null>(null);
  useRewardsRealtime(user?.id);

  const { data: rewards, isLoading } = useQuery({
    queryKey: ["rewards", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase
        .from("rewards")
        .select("*")
        .eq("user_id", user!.id)
        .order("created_at", { ascending: false });
      return data ?? [];
    },
  });

  // Registos já creditados (plano, boas-vindas, diários, campanha):
  // ao abrir Recompensas ficam lidos, sem badge NOVA para sempre.
  useEffect(() => {
    if (!user || !rewards?.some((r) => !r.lida && (r as { bonus_aplicado?: boolean }).bonus_aplicado)) return;
    void supabase
      .from("rewards")
      .update({ lida: true })
      .eq("user_id", user.id)
      .eq("bonus_aplicado", true)
      .eq("lida", false)
      .then(() => qc.invalidateQueries({ queryKey: ["rewards", user.id] }));
  }, [user, rewards, qc]);

  const claim = async (id: string, bonus: number) => {
    setBusyId(id);
    try {
      const { data, error } = await supabase.rpc("claim_reward", { _reward_id: id });
      if (error) throw error;
      const added = Array.isArray(data)
        ? ((data[0] as { scans_added?: number })?.scans_added ?? bonus)
        : bonus;
      toast.success(added > 0 ? `🎉 +${added} scans` : "Recompensa reivindicada!");
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["rewards", user?.id] }),
        qc.invalidateQueries({ queryKey: ["scan_usage"] }),
        refresh(),
      ]);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Erro ao reivindicar";
      toast.error(msg);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-7 pb-4 animate-in fade-in duration-[260ms]">
      <header className="space-y-4 pt-1">
        <GlassButton asChild aria-label={t("common.back")} className="text-neutral-900" style={{ width: 44, height: 44, padding: 0 }}>
          <Link to="/perfil">
            <ArrowLeft className="size-5" />
          </Link>
        </GlassButton>
        <h1 className="ios-large-title text-neutral-900">{t("subpages.rewards.title")}</h1>
      </header>

      {isLoading && <Loader2 className="mx-auto my-10 block size-6 animate-spin text-primary" />}
      {!isLoading && (!rewards || rewards.length === 0) && (
        <div className="glass-card p-10 text-center text-sm text-black/55">
          <div className="space-y-3">
            <Gift className="mx-auto size-8 text-black/40" />
            <p>{t("subpages.rewards.empty")}</p>
          </div>
        </div>
      )}
      <div className="glass-card overflow-hidden">
        <div className="divide-y divide-black/[0.07]">
        {rewards?.map((r) => {
          const claimed = !!(r as { bonus_aplicado?: boolean }).bonus_aplicado;
          return (
            <div
              key={r.id}
              className={`p-5 text-neutral-900 transition-opacity ${claimed ? "opacity-55" : ""}`}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-[15px] font-semibold text-neutral-900">
                    {r.titulo}
                    {!r.lida && (
                      <GlassBadge className="!w-14 bg-neutral-900 text-[10px] uppercase text-white">
                        NOVA
                      </GlassBadge>
                    )}
                  </div>
                  {r.descricao && (
                    <div className="mt-1 text-[13px] leading-relaxed text-black/55">
                      {r.descricao}
                    </div>
                  )}
                  {r.bonus_scans > 0 && (
                    <div className="mt-1.5 flex items-center gap-1.5 text-[13px] font-semibold text-primary">
                      <Gift className="size-4" />+{r.bonus_scans} scans
                    </div>
                  )}
                </div>
                {claimed ? (
                  <div className="glass-pill flex shrink-0 items-center gap-1.5 px-3.5 py-2 text-[13px] font-medium text-black/55">
                    <Check className="size-4 text-primary" strokeWidth={3} /> {t("subpages.rewards.claimed")}
                  </div>
                ) : (
                  <GlassButton
                    material="tinted"
                    disabled={busyId === r.id}
                    onClick={() => claim(r.id, r.bonus_scans)}
                    className="shrink-0 bg-primary text-sm text-primary-foreground"
                  >
                    {busyId === r.id && <Loader2 className="size-3.5 animate-spin" />}
                    {t("subpages.rewards.claim")}
                  </GlassButton>
                )}
              </div>
            </div>
          );
        })}
        </div>
      </div>
    </div>
  );
}
