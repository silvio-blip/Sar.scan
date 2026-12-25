import { createFileRoute, useNavigate, Navigate } from "@tanstack/react-router";
import React, { useState, type FormEvent, useEffect } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import {
  Loader2,
  TrendingDown,
  Minus,
  TrendingUp,
  Sparkles,
  ArrowRight,
  Gift,
  Crown,
} from "lucide-react";
import { toast } from "@/lib/toast";
import { SarLogo } from "@/components/sar-logo";
import { motion, AnimatePresence } from "motion/react";
import { useTranslation } from "@/lib/strings";
import { LanguageSelector } from "@/components/language-selector";
import { GlassLens } from "@/components/liquid-glass/glass-lens";

export const Route = createFileRoute("/onboarding")({ component: OnboardingPage });

function OnboardingPage() {
  const { user, profile, refresh, loading: authLoading, campaignSettings } = useAuth();
  const { t } = useTranslation();
  const nav = useNavigate();
  const [idade, setIdade] = useState("");
  const [peso, setPeso] = useState("");
  const [altura, setAltura] = useState("");
  const [objetivo, setObjetivo] = useState<"perder" | "manter" | "ganhar">("manter");
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3>(1); // mini quiz: objetivo -> medidas -> metas

  const objetivos = [
    {
      id: "perder" as const,
      label: t("onboarding.loseWeight"),
      desc: t("onboarding.loseWeightDesc"),
      Icon: TrendingDown,
    },
    {
      id: "manter" as const,
      label: t("onboarding.maintainWeight"),
      desc: t("onboarding.maintainWeightDesc"),
      Icon: Minus,
    },
    {
      id: "ganhar" as const,
      label: t("onboarding.gainMuscle"),
      desc: t("onboarding.gainMuscleDesc"),
      Icon: TrendingUp,
    },
  ];

  // Inicialização instantânea a partir do cache local para resposta imediata
  const getInitialCampaignState = () => {
    if (typeof window === "undefined") return { active: false, bonus: 10, aiDays: 7 };
    try {
      const cached = localStorage.getItem("sar_scan_campaign_cache");
      if (cached) {
        const parsed = JSON.parse(cached);
        if (parsed?.enabled) {
          return {
            active: true,
            bonus: parsed.bonusScans || 10,
            aiDays: parsed.freeAiDays || 7,
          };
        }
      }
    } catch (e) {
      console.debug("[Onboarding] Erro ao carregar cache de campanha:", e);
    }
    return { active: false, bonus: 10, aiDays: 7 };
  };

  const initialSettings = getInitialCampaignState();
  const [isCampaignActive, setIsCampaignActive] = useState(initialSettings.active);
  const [bonusScansCount, setBonusScansCount] = useState(initialSettings.bonus);
  const [freeAiDaysCount, setFreeAiDaysCount] = useState(initialSettings.aiDays);
  const [showCelebration, setShowCelebration] = useState(false);

  // Sincroniza e reage instantaneamente ao campaignSettings do AuthContext
  useEffect(() => {
    if (campaignSettings?.enabled && campaignSettings.bonusScans > 0) {
      setIsCampaignActive(true);
      setBonusScansCount(campaignSettings.bonusScans);
      setFreeAiDaysCount(campaignSettings.freeAiDays || 7);
    }
  }, [campaignSettings?.enabled, campaignSettings?.bonusScans, campaignSettings?.freeAiDays]);

  // Busca em background apenas se não houver configurações ativas
  useEffect(() => {
    if (campaignSettings?.enabled) return;

    let isMounted = true;
    const fetchCampaign = async () => {
      try {
        const { data: settings } = await supabase
          .from("app_settings")
          .select("key, value")
          .in("key", ["campaign_enabled", "campaign_bonus_scans", "campaign_free_ai_days"]);
        if (settings && isMounted) {
          let enabled = false;
          let bonus = 10;
          let aiDays = 7;
          settings.forEach((r) => {
            if (r.key === "campaign_enabled") enabled = r.value === "true";
            if (r.key === "campaign_bonus_scans") bonus = parseInt(r.value) || 0;
            if (r.key === "campaign_free_ai_days") aiDays = parseInt(r.value) || 0;
          });
          setIsCampaignActive(enabled);
          setBonusScansCount(bonus);
          setFreeAiDaysCount(aiDays);

          // Celebração só depois do quiz concluído, nunca a bloquear o início.
        }
      } catch (e) {
        console.warn("Failed to fetch campaign settings directly in onboarding:", e);
      }
    };
    fetchCampaign();
    return () => {
      isMounted = false;
    };
  }, [campaignSettings?.enabled]);

  useEffect(() => {
    if (!profile) return;
    if (profile.idade) setIdade((v) => v || String(profile.idade));
    if (profile.peso) setPeso((v) => v || String(profile.peso));
    if (profile.altura) setAltura((v) => v || String(profile.altura));
    if (profile.objetivo) setObjetivo(profile.objetivo);
  }, [profile]);

  if (authLoading)
    return (
      <div className="min-h-screen bg-background grid place-items-center">
        <Loader2 className="size-10 animate-spin text-primary" />
      </div>
    );
  if (!user) return <Navigate to="/login" />;
  if (profile?.onboarding_done) return <Navigate to="/scanner" />;

  const validMeasures = () => {
    const i = parseInt(idade), p = parseFloat(peso), a = parseFloat(altura);
    if (!i || !p || !a) { toast.error(t("onboarding.fillAllFields")); return null; }
    if (i < 10 || i > 120) { toast.error(t("onboarding.validAge")); return null; }
    if (p < 20 || p > 350) { toast.error(t("onboarding.validWeight")); return null; }
    if (a < 50 || a > 250) { toast.error(t("onboarding.validHeight")); return null; }
    return { i, p, a };
  };
  const previewCal = (() => {
    const i = parseInt(idade), p = parseFloat(peso), a = parseFloat(altura);
    if (!i || !p || !a) return null;
    const base = Math.round((10 * p + 6.25 * a - 5 * i) * 1.4);
    return objetivo === "perder" ? base - 500 : objetivo === "ganhar" ? base + 300 : base;
  })();

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (step < 3) {
      if (step === 2 && !validMeasures()) return;
      setStep((step + 1) as 2 | 3);
      return;
    }
    const m = validMeasures();
    if (!m) { setStep(2); return; }
    const { i, p, a } = m;
    setLoading(true);
    const tmb = 10 * p + 6.25 * a - 5 * i;
    const base = Math.round(tmb * 1.4);
    const cal = objetivo === "perder" ? base - 500 : objetivo === "ganhar" ? base + 300 : base;
    const [{ error: e1 }, { error: e2 }] = await Promise.all([
      // Upsert: utilizador novo (Google/Microsoft/email) pode ainda não
      // ter linha em profiles; update sozinho deixava-o preso no quiz.
      supabase.from("profiles").upsert({
        id: user.id,
        email: user.email ?? profile?.email ?? null,
        nome: profile?.nome ?? (user.user_metadata?.nome as string | undefined) ?? null,
        idade: i, peso: p, altura: a, objetivo, onboarding_done: true,
        updated_at: new Date().toISOString(),
      }),
      supabase.from("daily_goals").upsert({
        user_id: user.id,
        calorias: cal,
        proteina_g: Math.round(p * 2),
        carbs_g: Math.round((cal * 0.45) / 4),
        gordura_g: Math.round((cal * 0.25) / 9),
      }),
    ]);
    setLoading(false);
    if (e1 || e2) {
      toast.error(t("common.error"));
      return;
    }
    await refresh();
    toast.success(t("onboarding.goalsCalculated"));
    if (isCampaignActive && bonusScansCount > 0) setShowCelebration(true);
    else nav({ to: "/scanner" });
  };

  return (
    <div className="min-h-screen bg-background text-foreground flex flex-col items-center justify-center px-4 py-8 relative overflow-hidden">
      {/* Organic fluid decorative ambient background */}
      <div className="absolute top-[-10%] left-[-20%] w-[80vw] h-[80vw] sm:w-[50vw] sm:h-[50vw] rounded-full bg-primary/5 blur-[80px] pointer-events-none" />
      <div className="absolute bottom-[-10%] right-[-20%] w-[80vw] h-[80vw] sm:w-[50vw] sm:h-[50vw] rounded-full bg-accent/5 blur-[80px] pointer-events-none" />

      {/* Language Selector in Top Right Bar */}
      <div className="w-full max-w-md flex justify-end mb-2 z-20">
        <LanguageSelector variant="pills" />
      </div>

      <motion.div
        initial={{ opacity: 0, y: 15 }}
        animate={{ opacity: 1, y: 0 }}
        transition={{ duration: 0.6, ease: "easeOut" }}
        className="w-full max-w-md space-y-6 z-10"
      >
        {/* Logo and Header */}
        <div className="flex flex-col items-center gap-4 text-center">
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            transition={{ delay: 0.15, duration: 0.5 }}
            className="p-1"
          >
            <SarLogo size="lg" align="center" />
          </motion.div>
          <div className="space-y-1.5">
            <h1 className="text-2xl sm:text-3xl font-display font-black tracking-tight text-primary">
              {t("onboarding.title")}
            </h1>
            <p className="text-xs text-muted-foreground font-medium max-w-xs mx-auto">
              {t("onboarding.subtitle")}
            </p>
          </div>
        </div>

        {/* Form Container */}
        <div className="bg-card border border-border/40 rounded-[32px] p-6 sm:p-7 shadow-xl glow-soft">
          <form onSubmit={onSubmit} className="space-y-5">
            {/* Progresso do mini quiz */}
            <div className="flex items-center gap-2" aria-label={`Passo ${step} de 3`}>
              {[1, 2, 3].map((n) => (
                <span key={n} className={`h-1.5 flex-1 rounded-full transition-all duration-500 ${n <= step ? "bg-primary" : "bg-black/10"}`} />
              ))}
              <span className="text-[11px] font-bold text-muted-foreground">{step}/3</span>
            </div>
            {step === 2 && (
            <div className="space-y-2">
              <label className="text-[10px] font-black uppercase tracking-widest text-primary/70 ml-1 block">
                {t("onboarding.measuresTitle")}
              </label>
              <div className="grid grid-cols-3 gap-2.5">
                {[
                  {
                    id: "idade",
                    val: idade,
                    set: setIdade,
                    ph: "28",
                    lbl: t("onboarding.age"),
                    unit: t("onboarding.ageUnit"),
                  },
                  {
                    id: "peso",
                    val: peso,
                    set: setPeso,
                    ph: "75",
                    lbl: t("onboarding.weight"),
                    unit: t("onboarding.weightUnit"),
                  },
                  {
                    id: "altura",
                    val: altura,
                    set: setAltura,
                    ph: "175",
                    lbl: t("onboarding.height"),
                    unit: t("onboarding.heightUnit"),
                  },
                ].map((f) => (
                  <div
                    key={f.id}
                    className="bg-secondary/40 border border-border/60 rounded-[20px] p-3 text-center focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/10 transition-all hover:bg-secondary/60"
                  >
                    <label className="text-[10px] font-black uppercase tracking-wider text-muted-foreground/80 block truncate">
                      {f.lbl}
                    </label>
                    <div className="flex items-baseline justify-center gap-0.5 mt-1">
                      <input
                        type="number"
                        inputMode="numeric"
                        required
                        value={f.val}
                        onChange={(e) => f.set(e.target.value)}
                        placeholder={f.ph}
                        className="w-full bg-transparent outline-none text-xl font-display font-black text-foreground text-center placeholder:text-muted-foreground/30"
                      />
                    </div>
                    <span className="text-[9px] font-bold text-muted-foreground/60 uppercase tracking-tight block">
                      {f.unit}
                    </span>
                  </div>
                ))}
              </div>
            </div>

            )}
            {step === 1 && (
            <div className="space-y-2 pt-1">
              <label className="text-[10px] font-black uppercase tracking-widest text-primary/70 ml-1 block">
                {t("onboarding.objectiveTitle")}
              </label>
              {/* Bolha Liquid Glass sobre os cards: pressionar levanta,
                  arrastar muda de objetivo, soltar encaixa */}
              <div
                className="relative isolate space-y-2"
                role="radiogroup"
                aria-label={t("onboarding.objectiveTitle")}
                data-glass-host=""
              >
                <GlassLens value={objetivo} orientation="vertical" />
                {objetivos.map(({ id, label, desc, Icon }) => {
                  const active = objetivo === id;
                  return (
                    <button
                      type="button"
                      key={id}
                      role="radio"
                      aria-checked={active}
                      onClick={() => setObjetivo(id)}
                      className={`relative w-full flex items-center gap-3.5 rounded-[22px] p-3.5 text-left transition-colors duration-300 border [[data-glass-moving]_&]:transition-none ${
                        active
                          ? "border-primary ring-2 ring-primary/20 shadow-sm"
                          : "border-border/50 bg-secondary/30 hover:bg-secondary/60 hover:border-border"
                      }`}
                    >
                      {active && (
                        <span
                          aria-hidden
                          data-glass-highlight=""
                          className="absolute inset-0 rounded-[22px] bg-primary/10 [[data-glass-moving]_&]:opacity-0"
                        />
                      )}
                      <div
                        className={`relative z-20 size-11 rounded-2xl flex items-center justify-center transition-colors shrink-0 ${
                          active
                            ? "bg-primary text-primary-foreground shadow-sm"
                            : "bg-card text-muted-foreground border border-border/40"
                        }`}
                      >
                        <Icon className="size-5" />
                      </div>
                      <div className="relative z-20 flex-1 min-w-0">
                        <div
                          className={`font-display font-black text-sm tracking-tight ${
                            active ? "text-primary" : "text-foreground"
                          }`}
                        >
                          {label}
                        </div>
                        <div className="text-[11px] font-medium text-muted-foreground truncate">
                          {desc}
                        </div>
                      </div>
                      <div
                        className={`relative z-20 size-5 rounded-full border flex items-center justify-center transition-colors ${
                          active
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border/80 bg-card"
                        }`}
                      >
                        {active && <div className="size-2 rounded-full bg-white" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>

            )}
            {step === 3 && (
              <div className="rounded-[22px] bg-secondary/40 p-5 text-center">
                <p className="text-[10px] font-black uppercase tracking-widest text-primary/70">{t("onboarding.objectiveTitle")}</p>
                <p className="mt-1 font-display text-lg font-black">{objetivos.find((o) => o.id === objetivo)?.label}</p>
                <p className="mt-3 font-display text-4xl font-black text-primary">{previewCal ?? "—"} <span className="text-sm">kcal</span></p>
                <p className="mt-1 text-[11px] font-medium text-muted-foreground">{idade} {t("onboarding.ageUnit")} · {peso} kg · {altura} cm</p>
              </div>
            )}
            {/* Navegação do quiz */}
            <div className="flex gap-2.5 pt-2">
              {step > 1 && (
                <Button type="button" variant="outline" onClick={() => setStep((step - 1) as 1 | 2)} className="h-14 rounded-full px-6 font-black">
                  {t("common.back")}
                </Button>
              )}
              <Button
                type="submit"
                disabled={loading}
                className="h-14 flex-1 rounded-full bg-primary text-primary-foreground hover:bg-primary/95 font-black tracking-[0.15em] text-xs uppercase shadow-lg shadow-primary/10 transition-all active:scale-[0.98] group flex items-center justify-center gap-2"
              >
                {loading ? (
                  <Loader2 className="size-5 animate-spin" />
                ) : (
                  <>
                    <span>{step < 3 ? t("common.continue") : t("onboarding.submitButton")}</span>
                    <ArrowRight className="size-4 group-hover:translate-x-1 transition-transform" />
                  </>
                )}
              </Button>
            </div>
          </form>
        </div>
      </motion.div>

      {/* Celebration Modal */}
      <AnimatePresence>
        {showCelebration && (
          <div className="fixed inset-0 bg-background/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.92, opacity: 0, y: 15 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 10 }}
              transition={{ type: "spring", duration: 0.5 }}
              className="relative w-full max-w-md bg-card border border-border/60 rounded-[32px] p-8 shadow-2xl overflow-hidden flex flex-col items-center text-center z-50"
            >
              <div className="absolute top-0 left-0 w-full h-1.5 bg-gradient-to-r from-primary via-emerald-400 to-accent" />

              <motion.div
                initial={{ scale: 0, rotate: -20 }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{ type: "spring", stiffness: 260, damping: 20, delay: 0.15 }}
                className="size-20 rounded-[24px] bg-primary/15 text-primary flex items-center justify-center mb-6 shadow-inner"
              >
                <Gift className="size-10 text-primary" />
              </motion.div>

              <h2 className="text-2xl sm:text-3xl font-display font-black tracking-tight text-foreground uppercase mb-2">
                {t("onboarding.celebrationTitle")}
              </h2>
              <p className="text-xs text-muted-foreground font-semibold leading-relaxed max-w-sm mb-6">
                {t("onboarding.celebrationSub")}
              </p>

              {/* Bonus highlights container */}
              <div className="w-full space-y-3.5 mb-8 text-left">
                {/* Extra Scans */}
                <div className="bg-secondary/40 border border-border/40 rounded-2xl p-4 flex items-center gap-4">
                  <div className="size-10 rounded-xl bg-primary/10 flex items-center justify-center text-primary shrink-0">
                    <Sparkles className="size-5" />
                  </div>
                  <div>
                    <div className="text-xs font-black text-foreground">
                      {t("onboarding.bonusScansTitle")}
                    </div>
                    <p className="text-[11px] text-muted-foreground font-medium mt-0.5">
                      {t("onboarding.bonusScansDescPrefix")}{" "}
                      <strong className="text-foreground font-bold">
                        +{bonusScansCount} {t("onboarding.bonusScansDescMid")}
                      </strong>{" "}
                      <strong className="text-primary font-extrabold">
                        {3 + bonusScansCount} {t("onboarding.bonusScansDescSuffix")}
                      </strong>
                    </p>
                  </div>
                </div>

                {/* Free AI chat agent */}
                <div className="bg-secondary/40 border border-border/40 rounded-2xl p-4 flex items-center gap-4">
                  <div className="size-10 rounded-xl bg-accent/10 flex items-center justify-center text-accent shrink-0">
                    <Crown className="size-5" />
                  </div>
                  <div>
                    <div className="text-xs font-black text-foreground">
                      {t("onboarding.bonusChatTitle")}
                    </div>
                    <p className="text-[11px] text-muted-foreground font-medium mt-0.5">
                      {t("onboarding.bonusChatDescPrefix")}{" "}
                      <strong className="text-foreground font-bold">
                        {freeAiDaysCount} {t("onboarding.bonusChatDescSuffix")}
                      </strong>
                    </p>
                  </div>
                </div>
              </div>

              <Button
                onClick={() => { setShowCelebration(false); nav({ to: "/scanner" }); }}
                className="w-full h-14 rounded-full bg-primary text-primary-foreground hover:bg-primary/95 font-black uppercase tracking-[0.15em] text-xs shadow-lg shadow-primary/10 transition-all active:scale-[0.98]"
              >
                {t("onboarding.claimCelebration")}
              </Button>
            </motion.div>
          </div>
        )}
      </AnimatePresence>
    </div>
  );
}
