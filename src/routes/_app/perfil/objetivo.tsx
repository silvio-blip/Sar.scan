import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { GlassButton, GlassCard } from "@/components/liquid-glass";
import { ArrowLeft, TrendingDown, Minus, TrendingUp, Loader2, Check } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "@/lib/strings";

export const Route = createFileRoute("/_app/perfil/objetivo")({ component: ObjetivoPage });

type Objetivo = "perder" | "manter" | "ganhar";

function ObjetivoPage() {
  const { user, profile, refresh } = useAuth();
  const { t } = useTranslation();
  const nav = useNavigate();
  const [objetivo, setObjetivo] = useState<Objetivo>((profile?.objetivo as Objetivo) ?? "manter");
  const [saving, setSaving] = useState(false);

  const objs: { id: Objetivo; label: string; sub: string; Icon: typeof TrendingDown }[] = [
    {
      id: "perder",
      label: t("subpages.objective.lose"),
      sub: t("subpages.objective.loseDesc"),
      Icon: TrendingDown,
    },
    {
      id: "manter",
      label: t("subpages.objective.maintain"),
      sub: t("subpages.objective.maintainDesc"),
      Icon: Minus,
    },
    {
      id: "ganhar",
      label: t("subpages.objective.gain"),
      sub: t("subpages.objective.gainDesc"),
      Icon: TrendingUp,
    },
  ];

  const save = async () => {
    if (!user) return;
    setSaving(true);
    const { error } = await supabase.from("profiles").update({ objetivo }).eq("id", user.id);
    setSaving(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    await refresh();
    toast.success(t("subpages.objective.success"));
    nav({ to: "/perfil" });
  };

  return (
    <div className="space-y-7 pb-4 animate-in fade-in duration-500">
      <header className="space-y-4 pt-1">
        <GlassButton asChild aria-label={t("common.back")} className="text-neutral-900" style={{ width: 44, height: 44, padding: 0 }}>
          <Link to="/perfil">
            <ArrowLeft className="size-5" />
          </Link>
        </GlassButton>
        <h1 className="ios-large-title flex items-center gap-2.5 text-neutral-900">{t("subpages.objective.title")}</h1>
      </header>

      <GlassCard className="overflow-hidden text-neutral-900">
        <div className="divide-y divide-black/[0.06]">
        {objs.map(({ id, label, sub, Icon }) => {
          const active = objetivo === id;
          return (
            <button
              key={id}
              onClick={() => setObjetivo(id)}
              className={`pressable flex w-full items-center gap-4 p-4 text-left transition-colors duration-200 ${
                active ? "bg-primary/[0.07]" : "hover:bg-white/50"
              }`}
            >
              <div
                className={`flex size-11 shrink-0 items-center justify-center rounded-[14px] transition-colors ${
                  active
                    ? "bg-primary text-primary-foreground"
                    : "bg-neutral-100 text-black/55"
                }`}
              >
                <Icon className="size-5" />
              </div>
              <div className="flex-1">
                <div className="text-[15px] font-semibold text-neutral-900">{label}</div>
                <div className="mt-0.5 text-[13px] text-black/55">{sub}</div>
              </div>
              <div
                className={`flex size-6 shrink-0 items-center justify-center rounded-full transition-colors ${
                  active
                    ? "bg-primary text-primary-foreground"
                    : "border-2 border-black/15 text-transparent"
                }`}
              >
                <Check className="size-3.5" strokeWidth={3} />
              </div>
            </button>
          );
        })}
        </div>
      </GlassCard>

      <GlassButton
        material="tinted"
        size="lg"
        className="w-full bg-primary text-[15px] text-primary-foreground"
        style={{ height: 54 }}
        onClick={save}
        disabled={saving}
      >
        {saving ? <Loader2 className="size-4 animate-spin" /> : t("subpages.objective.save")}
      </GlassButton>
    </div>
  );
}
