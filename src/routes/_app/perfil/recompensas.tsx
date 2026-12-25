import { createFileRoute, Link } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth-context";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Gift, Check, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useState } from "react";
import { useRewardsRealtime } from "@/hooks/use-realtime-invalidate";
import { useTranslation } from "@/lib/strings";

export const Route = createFileRoute("/_app/perfil/recompensas")({ component: RecompensasPage });

function RecompensasPage() {
  const { user } = useAuth();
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

  const claim = async (id: string, bonus: number) => {
    setBusyId(id);
    try {
      const { data, error } = await supabase.rpc("claim_reward", { _reward_id: id });
      if (error) throw error;
      const added = Array.isArray(data)
        ? ((data[0] as { scans_added?: number })?.scans_added ?? bonus)
        : bonus;
      toast.success(added > 0 ? `🎉 +${added} scans` : "Recompensa reivindicada!");
      qc.invalidateQueries({ queryKey: ["rewards", user?.id] });
      qc.invalidateQueries({ queryKey: ["scan_usage"] });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Erro ao reivindicar";
      toast.error(msg);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="space-y-7 pb-4 animate-in fade-in duration-500">
      <header className="space-y-4 pt-1">
        <Link
          to="/perfil"
          className="glass-pill pressable size-11 flex items-center justify-center text-neutral-900"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="ios-large-title flex items-center gap-2.5 text-neutral-900">
          <Gift className="size-7 shrink-0 text-primary" /> {t("subpages.rewards.title")}
        </h1>
      </header>

      {isLoading && <Loader2 className="mx-auto my-10 block size-6 animate-spin text-primary" />}
      {!isLoading && (!rewards || rewards.length === 0) && (
        <Card className="glass-card space-y-3 p-10 text-center text-sm text-black/55">
          <Gift className="mx-auto size-8 text-black/40" />
          <p>{t("subpages.rewards.empty")}</p>
        </Card>
      )}
      <div className="space-y-3">
        {rewards?.map((r) => {
          const claimed = !!(r as { bonus_aplicado?: boolean }).bonus_aplicado;
          return (
            <Card
              key={r.id}
              className={`glass-card p-5 text-neutral-900 transition-opacity ${claimed ? "opacity-55" : ""}`}
            >
              <div className="flex items-start justify-between gap-4">
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 text-[15px] font-semibold text-neutral-900">
                    {r.titulo}
                    {!r.lida && (
                      <span className="rounded-full bg-neutral-900 px-2.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-white">
                        NOVA
                      </span>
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
                  <Button
                    size="sm"
                    disabled={busyId === r.id}
                    onClick={() => claim(r.id, r.bonus_scans)}
                    className="pressable h-10 shrink-0 rounded-full bg-primary px-5 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
                  >
                    {busyId === r.id && <Loader2 className="size-3.5 animate-spin mr-1.5" />}
                    {t("subpages.rewards.claim")}
                  </Button>
                )}
              </div>
              </Card>
            );
        })}
      </div>
    </div>
  );
}
