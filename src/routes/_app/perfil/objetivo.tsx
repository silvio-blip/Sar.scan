import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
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
        <Link
          to="/perfil"
          className="glass-pill pressable size-11 flex items-center justify-center text-neutral-900"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="ios-large-title flex items-center gap-2.5 text-neutral-900">{t("subpages.objective.title")}</h1>
      </header>

      <Card className="glass-card divide-y divide-black/[0.06] overflow-hidden text-neutral-900">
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
      </Card>

      <Button
        className="pressable w-full h-[54px] rounded-full bg-primary text-primary-foreground hover:bg-primary/90 text-[15px] font-semibold shadow-[0_14px_30px_-12px_oklch(0.36_0.05_135/0.55)]"
        onClick={save}
        disabled={saving}
      >
        {saving ? <Loader2 className="size-4 animate-spin mr-2" /> : t("subpages.objective.save")}
      </Button>
    </div>
  );
}
