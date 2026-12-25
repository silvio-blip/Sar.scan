import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { Label } from "@/components/ui/label";
import { GlassButton, GlassCard } from "@/components/liquid-glass";
import { GlassInput } from "@/components/liquid-glass/glass-input";
import { ArrowLeft, Loader2 } from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "@/lib/strings";

export const Route = createFileRoute("/_app/perfil/dados-fisicos")({ component: DadosPage });

function DadosPage() {
  const { user, profile, refresh } = useAuth();
  const { t } = useTranslation();
  const nav = useNavigate();
  const [idade, setIdade] = useState<number>(profile?.idade ?? 28);
  const [peso, setPeso] = useState<number>(Number(profile?.peso ?? 70));
  const [altura, setAltura] = useState<number>(Number(profile?.altura ?? 170));
  const [saving, setSaving] = useState(false);

  const save = async () => {
    if (!user) return;
    setSaving(true);
    const { error } = await supabase
      .from("profiles")
      .update({ idade, peso, altura })
      .eq("id", user.id);
    setSaving(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    await refresh();
    toast.success(t("subpages.physicalData.success"));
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
        <h1 className="ios-large-title flex items-center gap-2.5 text-neutral-900">{t("subpages.physicalData.title")}</h1>
      </header>

      <GlassCard className="p-5">
        <div className="space-y-5">
        <div className="space-y-2">
          <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
            {t("subpages.physicalData.age")}
          </Label>
          <GlassInput
            type="number"
            inputMode="decimal"
            size="lg"
            clearable={false}
            value={String(idade)}
            onValueChange={(value) => setIdade(+value)}
            className="w-full"
            inputClassName="font-medium"
          />
        </div>
        <div className="space-y-2">
          <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
            {t("subpages.physicalData.weight")}
          </Label>
          <GlassInput
            type="number"
            inputMode="decimal"
            size="lg"
            clearable={false}
            value={String(peso)}
            onValueChange={(value) => setPeso(+value)}
            className="w-full"
            inputClassName="font-medium"
          />
        </div>
        <div className="space-y-2">
          <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
            {t("subpages.physicalData.height")}
          </Label>
          <GlassInput
            type="number"
            inputMode="decimal"
            size="lg"
            clearable={false}
            value={String(altura)}
            onValueChange={(value) => setAltura(+value)}
            className="w-full"
            inputClassName="font-medium"
          />
        </div>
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
        {saving ? (
          <Loader2 className="size-4 animate-spin" />
        ) : (
          t("subpages.physicalData.save")
        )}
      </GlassButton>
    </div>
  );
}
