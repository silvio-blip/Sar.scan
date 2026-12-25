import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { Label } from "@/components/ui/label";
import { GlassBadge, GlassButton, GlassCard } from "@/components/liquid-glass";
import { GlassInput } from "@/components/liquid-glass/glass-input";
import {
  ArrowLeft,
  Loader2,
  Lock,
} from "lucide-react";
import { toast } from "sonner";
import { useTranslation } from "@/lib/strings";

export const Route = createFileRoute("/_app/perfil/metas")({
  component: MetasPage,
});

type Objetivo = "perder" | "manter" | "ganhar";

function calcMeta(peso: number, altura: number, idade: number, objetivo: Objetivo) {
  if (!peso || !altura || !idade) return 2000;
  const tmb = 10 * peso + 6.25 * altura - 5 * idade + 5;
  const total = tmb * 1.4;
  const adj = objetivo === "perder" ? -500 : objetivo === "ganhar" ? 300 : 0;
  return Math.round(total + adj);
}

function MetasPage() {
  const { user, profile, isPremium, refresh } = useAuth();
  const { t } = useTranslation();
  const nav = useNavigate();

  const [idade, setIdade] = useState<number>(profile?.idade ?? 28);
  const [peso, setPeso] = useState<number>(Number(profile?.peso ?? 70));
  const [altura, setAltura] = useState<number>(Number(profile?.altura ?? 170));
  const [objetivo, setObjetivo] = useState<Objetivo>((profile?.objetivo as Objetivo) ?? "manter");
  const [manualMeta, setManualMeta] = useState<number | null>(null);
  const [metaAgua, setMetaAgua] = useState<number>(profile?.meta_agua ?? 2000);
  const [metaPrazo, setMetaPrazo] = useState<string>(profile?.meta_prazo ?? "");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (profile) {
      setIdade(profile.idade ?? 28);
      setPeso(Number(profile.peso ?? 70));
      setAltura(Number(profile.altura ?? 170));
      setObjetivo((profile.objetivo as Objetivo) ?? "manter");
      if (profile.meta_calorias) setManualMeta(profile.meta_calorias);
      if (profile.meta_agua) setMetaAgua(profile.meta_agua);
      if (profile.meta_prazo) setMetaPrazo(profile.meta_prazo);
    }
  }, [profile]);

  const calculatedMeta = calcMeta(peso, altura, idade, objetivo);
  const meta = isPremium && manualMeta !== null ? manualMeta : calculatedMeta;

  const save = async () => {
    if (!user) return;
    if (!isPremium) {
      toast.error(t("shop.subtitle"));
      nav({ to: "/premium" });
      return;
    }
    setSaving(true);
    try {
      const prot = Math.round(peso * 1.8);
      const gord = Math.round((meta * 0.25) / 9);
      const carb = Math.round((meta - prot * 4 - gord * 9) / 4);
      await supabase
        .from("profiles")
        .update({
          idade,
          peso,
          altura,
          objetivo,
          meta_calorias: meta,
          meta_agua: metaAgua,
          meta_prazo: metaPrazo || null,
        })
        .eq("id", user.id);
      await supabase.from("daily_goals").upsert(
        {
          user_id: user.id,
          calorias: meta,
          proteina_g: prot,
          carbs_g: carb,
          gordura_g: gord,
        },
        { onConflict: "user_id" },
      );
      await refresh();
      toast.success(t("subpages.goals.success"));
      nav({ to: "/perfil" });
    } catch (e) {
      toast.error(t("common.error"));
      console.error(e);
    } finally {
      setSaving(false);
    }
  };


  return (
    <div className="space-y-7 pb-4 animate-in fade-in duration-500">
      <header className="space-y-4 pt-1">
        <GlassButton asChild aria-label={t("common.back")} className="text-neutral-900" style={{ width: 44, height: 44, padding: 0 }}>
          <Link to="/perfil">
            <ArrowLeft className="size-5" />
          </Link>
        </GlassButton>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="ios-large-title text-neutral-900">{t("subpages.goals.title")}</h1>
          <GlassBadge className="!w-[92px] bg-primary text-xs text-white">Premium</GlassBadge>
        </div>
      </header>

      {!isPremium ? (
        <GlassCard className="p-8 text-center text-neutral-900">
          <div className="space-y-5">
          <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-neutral-100 text-black/55">
            <Lock className="size-7" />
          </div>
          <div className="space-y-1">
            <h3 className="ios-title text-neutral-900">{t("shop.featuresTitle")}</h3>
            <p className="px-2 text-sm leading-relaxed text-black/55">
              {t("shop.subtitle")}
            </p>
          </div>
          <GlassButton
            asChild
            material="tinted"
            size="lg"
            className="w-full bg-primary text-[15px] text-primary-foreground"
            style={{ height: 52 }}
          >
            <Link to="/premium">{t("shop.subscribeNow")}</Link>
          </GlassButton>
          </div>
        </GlassCard>
      ) : (
        <GlassCard className="p-6 text-neutral-900">
          <div className="space-y-3">
            <div className="space-y-2">
              <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                {t("subpages.goals.calories")}
              </Label>
              <GlassInput
                type="number"
                inputMode="decimal"
                size="lg"
                clearable={false}
                value={String(manualMeta ?? calculatedMeta)}
                onValueChange={(value) => setManualMeta(+value)}
                className="w-full"
                inputClassName="text-2xl font-bold tracking-tight"
                placeholder={calculatedMeta.toString()}
              />
            </div>
            <div className="space-y-2">
              <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                {t("home.water")} (ml)
              </Label>
              <GlassInput
                type="number"
                inputMode="decimal"
                size="lg"
                clearable={false}
                value={String(metaAgua)}
                onValueChange={(value) => setMetaAgua(+value)}
                className="w-full"
                inputClassName="text-2xl font-bold tracking-tight"
              />
            </div>
            <div className="space-y-2">
              <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                {t("common.optional")}
              </Label>
              <GlassInput
                type="date"
                size="lg"
                clearable={false}
                value={metaPrazo}
                onValueChange={(value) => setMetaPrazo(value)}
                className="w-full"
                inputClassName="font-medium"
              />
            </div>
          </div>
        </GlassCard>
      )}

      <GlassButton
        material="tinted"
        size="lg"
        className="w-full bg-primary text-[15px] text-primary-foreground"
        style={{ height: 54 }}
        onClick={save}
        disabled={saving}
      >
        {saving ? <Loader2 className="size-4 animate-spin" /> : t("subpages.goals.save")}
      </GlassButton>
    </div>
  );
}
