import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState, useEffect } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { useQuery } from "@tanstack/react-query";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import {
  ArrowLeft,
  Crown,
  TrendingDown,
  Minus,
  TrendingUp,
  Target,
  Loader2,
  Lock,
  Check,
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

  const { data: goals } = useQuery({
    queryKey: ["goals", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase
        .from("daily_goals")
        .select("*")
        .eq("user_id", user!.id)
        .maybeSingle();
      return data;
    },
  });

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

  const objs: {
    id: Objetivo;
    label: string;
    sub: string;
    Icon: typeof TrendingDown;
  }[] = [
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

  return (
    <div className="space-y-7 pb-4 animate-in fade-in duration-500">
      <header className="space-y-4 pt-1">
        <Link
          to="/perfil"
          className="glass-pill pressable size-11 flex items-center justify-center text-neutral-900"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="ios-large-title text-neutral-900">{t("subpages.goals.title")}</h1>
          <span className="glass-pill flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-primary">
            <Crown className="size-3.5" /> Premium
          </span>
        </div>
      </header>

      {!isPremium ? (
        <Card className="glass-card space-y-5 p-8 text-center text-neutral-900">
          <div className="mx-auto flex size-16 items-center justify-center rounded-full bg-neutral-100 text-black/55">
            <Lock className="size-7" />
          </div>
          <div className="space-y-1">
            <h3 className="ios-title text-neutral-900">{t("shop.featuresTitle")}</h3>
            <p className="px-2 text-sm leading-relaxed text-black/55">
              {t("shop.subtitle")}
            </p>
          </div>
          <Button
            asChild
            className="pressable h-[52px] w-full rounded-full bg-primary text-[15px] font-semibold text-primary-foreground shadow-[0_14px_30px_-12px_oklch(0.36_0.05_135/0.55)] hover:bg-primary/90"
          >
            <Link to="/premium">{t("shop.subscribeNow")}</Link>
          </Button>
        </Card>
      ) : (
        <Card className="glass-card space-y-5 p-6 text-neutral-900">
          <div className="flex items-center justify-between">
            <h2 className="text-[13px] font-semibold uppercase tracking-[0.02em] text-black/55">
              {t("subpages.goals.title")}
            </h2>
            <Crown className="size-5 text-primary" />
          </div>
          <div className="space-y-3">
            <div className="space-y-2">
              <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                {t("subpages.goals.calories")}
              </Label>
              <Input
                type="number"
                inputMode="decimal"
                value={manualMeta ?? calculatedMeta}
                onChange={(e) => setManualMeta(+e.target.value)}
                className="glass-pill h-16 px-6 text-2xl font-bold tracking-tight text-neutral-900 shadow-none focus-visible:ring-2 focus-visible:ring-primary/30 md:text-2xl"
                placeholder={calculatedMeta.toString()}
              />
            </div>
            <div className="space-y-2">
              <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                {t("home.water")} (ml)
              </Label>
              <Input
                type="number"
                inputMode="decimal"
                value={metaAgua}
                onChange={(e) => setMetaAgua(+e.target.value)}
                className="glass-pill h-16 px-6 text-2xl font-bold tracking-tight text-neutral-900 shadow-none focus-visible:ring-2 focus-visible:ring-primary/30 md:text-2xl"
              />
            </div>
            <div className="space-y-2">
              <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                {t("common.optional")}
              </Label>
              <Input
                type="date"
                value={metaPrazo}
                onChange={(e) => setMetaPrazo(e.target.value)}
                className="glass-pill h-[52px] px-5 text-[15px] font-medium text-neutral-900 shadow-none focus-visible:ring-2 focus-visible:ring-primary/30 md:text-[15px]"
              />
            </div>
          </div>
        </Card>
      )}

      <div className={isPremium ? "space-y-4" : "pointer-events-none space-y-4 opacity-40 saturate-[0.6]"}>
        <Card className="glass-card space-y-5 p-6 text-neutral-900">
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.02em] text-black/55">
            {t("profile.physicalData")}
          </h2>
          <div className="grid grid-cols-1 gap-4">
            <div className="space-y-2">
              <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                {t("subpages.physicalData.age")}
              </Label>
              <Input
                type="number"
                inputMode="decimal"
                value={idade}
                onChange={(e) => setIdade(+e.target.value)}
                className="glass-pill h-[52px] px-5 text-[15px] md:text-[15px] font-medium text-neutral-900 shadow-none placeholder:text-black/35 focus-visible:ring-2 focus-visible:ring-primary/30"
              />
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                  {t("subpages.physicalData.weight")}
                </Label>
                <Input
                  type="number"
                  inputMode="decimal"
                  value={peso}
                  onChange={(e) => setPeso(+e.target.value)}
                  className="glass-pill h-[52px] px-5 text-[15px] md:text-[15px] font-medium text-neutral-900 shadow-none placeholder:text-black/35 focus-visible:ring-2 focus-visible:ring-primary/30"
                />
              </div>
              <div className="space-y-2">
                <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                  {t("subpages.physicalData.height")}
                </Label>
                <Input
                  type="number"
                  inputMode="decimal"
                  value={altura}
                  onChange={(e) => setAltura(+e.target.value)}
                  className="glass-pill h-[52px] px-5 text-[15px] md:text-[15px] font-medium text-neutral-900 shadow-none placeholder:text-black/35 focus-visible:ring-2 focus-visible:ring-primary/30"
                />
              </div>
            </div>
          </div>
        </Card>

        <Card className="glass-card space-y-5 p-6 text-neutral-900">
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.02em] text-black/55">
            {t("profile.objective")}
          </h2>
          <div className="space-y-2.5">
            {objs.map(({ id, label, sub, Icon }) => {
              const active = objetivo === id;
              return (
                <button
                  key={id}
                  onClick={() => setObjetivo(id)}
                  className={`pressable flex w-full items-center gap-4 rounded-[20px] border p-4 text-left transition-colors duration-200 ${
                    active
                      ? "border-primary/40 bg-primary/[0.07]"
                      : "border-black/[0.06] bg-white/50 hover:bg-white/80"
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
        </Card>

        <Card className="glass-card flex items-center gap-5 p-6 text-neutral-900">
          <div className="flex size-16 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-900">
            <Target className="size-8 text-primary" strokeWidth={2.5} />
          </div>
          <div className="min-w-0">
            <div className="text-[13px] font-semibold uppercase tracking-[0.02em] text-black/55">
              {t("subpages.goals.title")}
            </div>
            <div className="mt-1 text-[40px] font-extrabold leading-none tracking-tight text-neutral-900">
              {meta}
            </div>
            <div className="mt-1.5 text-sm font-medium text-black/55">
              {t("common.kcal")}
            </div>
          </div>
        </Card>
      </div>

      <Button
        className="pressable w-full h-[54px] rounded-full bg-primary text-primary-foreground hover:bg-primary/90 text-[15px] font-semibold shadow-[0_14px_30px_-12px_oklch(0.36_0.05_135/0.55)]"
        onClick={save}
        disabled={saving}
      >
        {saving ? <Loader2 className="size-4 animate-spin mr-2" /> : t("subpages.goals.save")}
      </Button>
    </div>
  );
}
