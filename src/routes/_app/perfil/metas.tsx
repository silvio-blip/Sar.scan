import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { Label } from "@/components/ui/label";
import { GlassBadge, GlassButton } from "@/components/liquid-glass";
import { GlassInput } from "@/components/liquid-glass/glass-input";
import { GlassDateField } from "@/components/glass-date-time-picker";
import { ArrowLeft, Loader2, Lock, Sparkles } from "lucide-react";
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

const fieldLabel =
  "ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55";

/** Skeleton com a mesma estrutura do editor — carregar não é spin. */
function MetasSkeleton() {
  const bar = "animate-pulse rounded-full bg-black/[0.07]";
  const box = "animate-pulse rounded-2xl bg-black/[0.06]";
  return (
    <div className="space-y-4" aria-busy="true" aria-hidden="true">
      <div className="space-y-2">
        <div className={`${bar} h-3 w-20`} />
        <div className="grid grid-cols-3 gap-2">
          <div className={`${box} h-12`} />
          <div className={`${box} h-12`} />
          <div className={`${box} h-12`} />
        </div>
      </div>
      {[0, 1, 2].map((i) => (
        <div key={i} className="space-y-2">
          <div className={`${bar} h-3 w-28`} />
          <div className={`${box} h-14`} />
        </div>
      ))}
      <div className="grid grid-cols-3 gap-2">
        <div className={`${box} h-16`} />
        <div className={`${box} h-16`} />
        <div className={`${box} h-16`} />
      </div>
      <div className="animate-pulse rounded-full bg-black/[0.08]" style={{ height: 54 }} />
    </div>
  );
}

/**
 * Metas diárias numa só coisa: objetivo, calorias, água, prazo e macros,
 * editados no sítio. `embedded` = expansão dentro do hub do perfil (sem
 * navegar ao guardar); sem ele, é o corpo da página /perfil/metas.
 */
export function MetasEditor({
  embedded = false,
  onSaved,
}: {
  embedded?: boolean;
  onSaved?: () => void;
}) {
  const { user, profile, isPremium, loading, refresh } = useAuth();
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
  const prot = Math.round(peso * 1.8);
  const gord = Math.round((meta * 0.25) / 9);
  const carb = Math.round((meta - prot * 4 - gord * 9) / 4);

  const save = async () => {
    if (!user) return;
    if (!isPremium) {
      toast.error(t("shop.subtitle"));
      nav({ to: "/premium" });
      return;
    }
    setSaving(true);
    try {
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
      if (embedded) onSaved?.();
      else nav({ to: "/perfil" });
    } catch (e) {
      toast.error(t("common.error"));
      console.error(e);
    } finally {
      setSaving(false);
    }
  };

  if (loading && !profile) return <MetasSkeleton />;

  if (!isPremium) {
    return (
      <div className={embedded ? "py-2 text-center text-neutral-900" : "glass-card p-8 text-center text-neutral-900"}>
        <div className="space-y-5">
          <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-neutral-100 text-black/55">
            <Lock className="size-7" />
          </div>
          <div className="space-y-1">
            <h3 className="ios-title text-neutral-900">{t("shop.featuresTitle")}</h3>
            <p className="px-2 text-sm leading-relaxed text-black/55">{t("shop.subtitle")}</p>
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
      </div>
    );
  }

  const objetivos: { value: Objetivo; label: string }[] = [
    { value: "perder", label: t("subpages.objective.lose") },
    { value: "manter", label: t("subpages.objective.maintain") },
    { value: "ganhar", label: t("subpages.objective.gain") },
  ];

  const macros = [
    { label: t("subpages.goals.protein"), value: prot },
    { label: t("subpages.goals.carbs"), value: carb },
    { label: t("subpages.goals.fats"), value: gord },
  ];

  return (
    <div className="space-y-4 text-neutral-900">
      <div className={embedded ? "space-y-4" : "glass-card space-y-4 p-6"}>
        {/* Objetivo — muda a meta sugerida sem sair daqui */}
        <div className="space-y-2">
          <Label className={fieldLabel}>{t("profile.objective")}</Label>
          <div className="grid grid-cols-3 gap-2" role="radiogroup" aria-label={t("profile.objective")}>
            {objetivos.map((item) => {
              const selected = objetivo === item.value;
              return (
                <button
                  key={item.value}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setObjetivo(item.value)}
                  className={`pressable flex min-h-12 items-center justify-center rounded-2xl px-2 py-2 text-center text-[13px] font-semibold leading-tight transition-colors ${
                    selected
                      ? "bg-primary text-white"
                      : "bg-black/[0.04] text-black/70 hover:bg-black/[0.07]"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>

        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <Label className={fieldLabel}>{t("subpages.goals.calories")}</Label>
            {manualMeta !== null && manualMeta !== calculatedMeta && (
              <button
                type="button"
                onClick={() => setManualMeta(null)}
                aria-label={`${calculatedMeta} kcal`}
                className="pressable flex shrink-0 items-center gap-1 rounded-full bg-primary/10 px-2.5 py-1 text-[12px] font-semibold text-primary"
              >
                <Sparkles className="size-3.5" />
                {calculatedMeta} kcal
              </button>
            )}
          </div>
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
          <Label className={fieldLabel}>{t("home.water")} (ml)</Label>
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
          <Label className={fieldLabel}>{t("common.optional")}</Label>
          <GlassDateField
            value={metaPrazo}
            onValueChange={setMetaPrazo}
            label={t("common.optional")}
            placeholder={t("common.optional")}
            clearable
          />
        </div>

        {/* Macros que vão ser guardados em daily_goals, à vista antes de guardar */}
        <div className="grid grid-cols-3 gap-2">
          {macros.map((macro) => (
            <div key={macro.label} className="rounded-2xl bg-black/[0.04] px-3 py-2.5 text-center">
              <div className="text-lg font-bold leading-tight tabular-nums">
                {macro.value}
                <span className="text-[12px] font-semibold text-black/45"> g</span>
              </div>
              <div className="truncate text-[11px] font-medium text-black/50">{macro.label}</div>
            </div>
          ))}
        </div>
      </div>

      <GlassButton
        material="tinted"
        size="lg"
        className="w-full bg-primary text-[15px] text-primary-foreground"
        style={{ height: 54 }}
        onClick={save}
        disabled={saving}
      >
        {/* Spin só aqui: guardar é a ação cujo fim não se conhece */}
        {saving ? <Loader2 className="size-4 animate-spin" /> : t("subpages.goals.save")}
      </GlassButton>
    </div>
  );
}

function MetasPage() {
  const { t } = useTranslation();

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

      <MetasEditor />
    </div>
  );
}
