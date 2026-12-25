import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { GlassButton } from "@/components/liquid-glass";
import { ArrowLeft, TrendingDown, Minus, TrendingUp, Loader2, Check } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "@/lib/strings";

export const Route = createFileRoute("/_app/perfil/objetivo")({ component: ObjetivoPage });

type Objetivo = "perder" | "manter" | "ganhar";

/**
 * Objetivo editado no sítio: cada opção no seu próprio card.
 * `embedded` = expansão dentro do hub do perfil (sem navegar ao guardar);
 * sem ele, é o corpo da página /perfil/objetivo.
 */
export function ObjetivoEditor({
  embedded = false,
  onSaved,
}: {
  embedded?: boolean;
  onSaved?: () => void;
}) {
  const { user, profile, refresh } = useAuth();
  const { t } = useTranslation();
  const nav = useNavigate();
  const [objetivo, setObjetivo] = useState<Objetivo>((profile?.objetivo as Objetivo) ?? "manter");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (profile?.objetivo) setObjetivo(profile.objetivo as Objetivo);
  }, [profile?.objetivo]);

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
    if (embedded) onSaved?.();
    else nav({ to: "/perfil" });
  };

  return (
    <div className="space-y-2.5 text-neutral-900" role="radiogroup" aria-label={t("profile.objective")}>
      {objs.map(({ id, label, sub, Icon }) => {
        const active = objetivo === id;
        return (
          <button
            key={id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => setObjetivo(id)}
            className={`pressable flex w-full min-w-0 items-center gap-4 rounded-[22px] border p-4 text-left transition-colors duration-200 ${
              active
                ? "border-primary/25 bg-primary/[0.08]"
                : "border-black/[0.06] bg-black/[0.03] hover:bg-black/[0.05]"
            }`}
          >
            <div
              className={`flex size-11 shrink-0 items-center justify-center rounded-[14px] transition-colors ${
                active ? "bg-primary text-primary-foreground" : "bg-primary/[0.08] text-primary"
              }`}
            >
              <Icon className="size-5" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="truncate text-[15px] font-semibold text-neutral-900">{label}</div>
              <div className="mt-0.5 text-[13px] leading-snug text-black/55">{sub}</div>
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

function ObjetivoPage() {
  const { t } = useTranslation();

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

      <ObjetivoEditor />
    </div>
  );
}
