import { createFileRoute, useNavigate, Navigate } from "@tanstack/react-router";
import { GlassLens } from "@/components/liquid-glass/glass-lens";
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
  Crown,
  Cake,
  Weight,
  Ruler,
  Plus,
  Check,
} from "lucide-react";
import { toast } from "@/lib/toast";
import { SarLogo } from "@/components/sar-logo";
import { motion, AnimatePresence } from "motion/react";
import { useTranslation } from "@/lib/strings";
import { LanguageSelector } from "@/components/language-selector";
import {
  MASCOTE_OBJETIVO,
  MASCOTE_MEDIDAS,
  MASCOTE_METAS,
  MASCOTE_CELEBRACAO,
} from "@/lib/mascote-poses";

export const Route = createFileRoute("/onboarding")({ component: OnboardingPage });

/** Pose oficial do mascote por passo do quiz. */
const POSES = { 1: MASCOTE_OBJETIVO, 2: MASCOTE_MEDIDAS, 3: MASCOTE_METAS } as const;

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
  const [dir, setDir] = useState(1); // só direção da animação entre passos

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
  // Macros da pré-visualização — mesmas fórmulas do upsert em daily_goals.
  const previewMacros = previewCal === null ? null : {
    proteina: Math.round(parseFloat(peso) * 2),
    carbs: Math.round((previewCal * 0.45) / 4),
    gordura: Math.round((previewCal * 0.25) / 9),
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (step < 3) {
      if (step === 2 && !validMeasures()) return;
      setDir(1);
      setStep((step + 1) as 2 | 3);
      return;
    }
    const m = validMeasures();
    if (!m) { setDir(-1); setStep(2); return; }
    const { i, p, a } = m;
    setLoading(true);
    const tmb = 10 * p + 6.25 * a - 5 * i;
    const base = Math.round(tmb * 1.4);
    const cal = objetivo === "perder" ? base - 500 : objetivo === "ganhar" ? base + 300 : base;
    const [{ error: e1 }, { error: e2 }] = await Promise.all([
      // Upsert: utilizador novo (Google/email) pode ainda não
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

  const stepCaption =
    step === 1 ? t("onboarding.objectiveTitle")
    : step === 2 ? t("onboarding.measuresTitle")
    : t("home.dailyGoal");

  const medidas = [
    { id: "idade", Icon: Cake, val: idade, set: setIdade, ph: "28", lbl: t("onboarding.age"), unit: t("onboarding.ageUnit"), stepBy: 1, fallback: 28 },
    { id: "peso", Icon: Weight, val: peso, set: setPeso, ph: "75", lbl: t("onboarding.weight"), unit: t("onboarding.weightUnit"), stepBy: 0.5, fallback: 70 },
    { id: "altura", Icon: Ruler, val: altura, set: setAltura, ph: "175", lbl: t("onboarding.height"), unit: t("onboarding.heightUnit"), stepBy: 1, fallback: 170 },
  ];
  const bump = (f: (typeof medidas)[number], delta: number) => {
    const cur = parseFloat(f.val);
    const next = (Number.isFinite(cur) ? cur : f.fallback) + delta;
    f.set(String(Math.round(next * 10) / 10));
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
        transition={{ duration: 0.228, ease: "easeOut" }}
        className="w-full max-w-md space-y-5 z-10"
      >
        {/* Logo + mascote do passo */}
        <div className="flex flex-col items-center text-center">
          <SarLogo size="md" align="center" />
          <div className="relative mt-3">
            {/* Arco suave atrás do mascote; multiply funde o fundo branco da pose */}
            <div aria-hidden className="absolute inset-x-2 bottom-0 top-6 rounded-t-[999px] rounded-b-[36px] bg-gradient-to-b from-emerald-100 via-lime-50 to-secondary/70" />
            <span aria-hidden className="absolute right-1 top-8 size-9 rounded-full bg-accent/25" />
            <span aria-hidden className="absolute left-0 top-20 size-5 rounded-full bg-primary/15" />
            <AnimatePresence mode="wait" initial={false}>
              <motion.img
                key={step}
                src={POSES[step]}
                alt=""
                draggable={false}
                initial={{ opacity: 0, x: 26 * dir, rotate: 2 * dir }}
                animate={{ opacity: 1, x: 0, rotate: 0 }}
                exit={{ opacity: 0, x: -26 * dir, rotate: -2 * dir }}
                transition={{ duration: 0.24, ease: "easeOut" }}
                className="relative h-[196px] w-auto select-none object-contain mix-blend-multiply drop-shadow-sm"
              />
            </AnimatePresence>
            {/* Balão com o título do passo */}
            <AnimatePresence mode="wait" initial={false}>
              <motion.span
                key={step}
                initial={{ opacity: 0, y: 6, scale: 0.92 }}
                animate={{ opacity: 1, y: 0, scale: 1 }}
                exit={{ opacity: 0, y: -4, scale: 0.95 }}
                transition={{ duration: 0.2 }}
                className="absolute -right-3 top-2 max-w-[150px] rounded-2xl rounded-bl-md bg-card px-3 py-2 text-left text-[11px] font-black leading-tight text-primary shadow-lg shadow-primary/10 ring-1 ring-border/50 sm:-right-10"
              >
                {stepCaption}
              </motion.span>
            </AnimatePresence>
          </div>
          <h1 className="mt-3 text-2xl sm:text-3xl font-display font-black tracking-tight text-primary">
            {t("onboarding.title")}
          </h1>
          <p className="mt-1 text-xs text-muted-foreground font-medium max-w-xs mx-auto">
            {t("onboarding.subtitle")}
          </p>
        </div>

        {/* Form Container */}
        <div className="bg-card border border-border/40 rounded-[32px] p-6 sm:p-7 shadow-xl glow-soft">
          <form onSubmit={onSubmit} className="space-y-5">
            {/* Progresso do mini quiz */}
            <div className="flex items-center gap-2" aria-label={`Passo ${step} de 3`}>
              {[1, 2, 3].map((n) => (
                <span key={n} className={`h-2 flex-1 rounded-full transition-all duration-300 ${n <= step ? "bg-gradient-to-r from-primary to-emerald-500" : "bg-black/10"}`} />
              ))}
              <span className="rounded-full bg-primary/[0.08] px-2 py-0.5 text-[11px] font-black text-primary">{step}/3</span>
            </div>

            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={step}
                initial={{ opacity: 0, x: 22 * dir }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -22 * dir }}
                transition={{ duration: 0.22, ease: "easeOut" }}
              >
            {step === 2 && (
            <div className="space-y-2.5">
              {medidas.map((f) => (
                <div
                  key={f.id}
                  className="flex items-center gap-3 rounded-[24px] border border-border/50 bg-secondary/30 px-4 py-3 transition-all focus-within:border-primary/50 focus-within:bg-secondary/50 focus-within:ring-2 focus-within:ring-primary/10"
                >
                  <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-card text-primary shadow-sm ring-1 ring-border/40">
                    <f.Icon className="size-5" strokeWidth={1.8} />
                  </span>
                  <label className="min-w-0 flex-1">
                    <span className="block truncate text-[10px] font-black uppercase tracking-widest text-muted-foreground">
                      {f.lbl}
                    </span>
                    <span className="flex items-baseline gap-1">
                      <input
                        type="number"
                        inputMode="decimal"
                        required
                        aria-label={f.lbl}
                        value={f.val}
                        onChange={(e) => f.set(e.target.value)}
                        placeholder={f.ph}
                        className="w-20 bg-transparent font-display text-[26px] font-black leading-tight text-foreground outline-none placeholder:text-muted-foreground/30 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                      />
                      <span className="text-[11px] font-bold text-muted-foreground">{f.unit}</span>
                    </span>
                  </label>
                  <span className="flex shrink-0 gap-1.5">
                    <button
                      type="button"
                      aria-label="-"
                      onClick={() => bump(f, -f.stepBy)}
                      className="grid size-10 place-items-center rounded-full border border-border/60 bg-card text-foreground transition active:scale-90"
                    >
                      <Minus className="size-4" />
                    </button>
                    <button
                      type="button"
                      aria-label="+"
                      onClick={() => bump(f, f.stepBy)}
                      className="grid size-10 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm transition active:scale-90"
                    >
                      <Plus className="size-4" />
                    </button>
                  </span>
                </div>
              ))}
            </div>
            )}
            {step === 1 && (
            <div className="space-y-2 pt-1">
              {/* Bolha Liquid Glass sobre os cards: pressionar levanta,
                  arrastar muda de objetivo, soltar encaixa */}
              <div
                className="relative isolate space-y-2.5"
                data-glass-host=""
                role="radiogroup"
                aria-label={t("onboarding.objectiveTitle")}
              >
                <GlassLens value={objetivo} />
                                {objetivos.map(({ id, label, desc, Icon }) => {
                  const active = objetivo === id;
                  return (
                    <button
                      type="button"
                      key={id}
                      role="radio"
                      aria-checked={active}
                      onClick={() => setObjetivo(id)}
                      className={`relative w-full flex items-center gap-3.5 rounded-[24px] p-4 text-left transition-transform duration-150 active:scale-[0.99] border ${
                        active
                          ? "selector-selected-stable glass-refract border-primary ring-2 ring-primary/20"
                          : "border-border/50 bg-secondary/30 hover:bg-secondary/60 hover:border-border"
                      }`}
                    >
                      {active && (
                        <span
                          aria-hidden
                          data-glass-highlight=""
                          className="absolute inset-0 rounded-[24px] bg-primary/10 [[data-glass-moving]_&]:opacity-0"
                        />
                      )}
                      <div
                        className={`relative z-20 size-12 rounded-2xl flex items-center justify-center  shrink-0 ${
                          active
                            ? "bg-primary text-primary-foreground shadow-sm"
                            : "bg-card text-muted-foreground border border-border/40"
                        }`}
                      >
                        <Icon className="size-5" />
                      </div>
                      <div className="relative z-20 flex-1 min-w-0">
                        <div
                          className={`font-display font-black text-[15px] tracking-tight ${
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
                        className={`relative z-20 size-6 rounded-full border flex items-center justify-center  ${
                          active
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-border/80 bg-card"
                        }`}
                      >
                        {active && <Check className="size-3.5" strokeWidth={3} />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
            )}
            {step === 3 && (
              <div className="space-y-3">
                <div className="rounded-[26px] bg-gradient-to-b from-primary/[0.09] to-secondary/40 p-5 text-center">
                  <p className="text-[10px] font-black uppercase tracking-widest text-primary/70">{t("onboarding.objectiveTitle")}</p>
                  <p className="mt-1 font-display text-lg font-black">{objetivos.find((o) => o.id === objetivo)?.label}</p>
                  <p className="mt-2 font-display text-5xl font-black leading-none text-primary">
                    {previewCal ?? "—"} <span className="text-base font-bold">kcal</span>
                  </p>
                  <p className="mt-2 text-[11px] font-medium text-muted-foreground">{idade} {t("onboarding.ageUnit")} · {peso} kg · {altura} cm</p>
                </div>
                {previewMacros && (
                  <div className="grid grid-cols-3 gap-2.5">
                    {[
                      { lbl: t("home.protein"), v: previewMacros.proteina, dot: "bg-emerald-500" },
                      { lbl: t("home.carbs"), v: previewMacros.carbs, dot: "bg-amber-500" },
                      { lbl: t("home.fats"), v: previewMacros.gordura, dot: "bg-accent" },
                    ].map((m) => (
                      <div key={m.lbl} className="rounded-[20px] border border-border/50 bg-secondary/30 px-2 py-3 text-center">
                        <p className="flex items-center justify-center gap-1.5 truncate text-[9px] font-black uppercase tracking-wider text-muted-foreground">
                          <span className={`size-1.5 shrink-0 rounded-full ${m.dot}`} />{m.lbl}
                        </p>
                        <p className="mt-1 font-display text-lg font-black leading-none">
                          {m.v}<span className="text-[10px] font-bold text-muted-foreground"> g</span>
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
              </motion.div>
            </AnimatePresence>
            {/* Navegação do quiz */}
            <div className="flex gap-2.5 pt-2">
              {step > 1 && (
                <Button type="button" variant="outline" onClick={() => { setDir(-1); setStep((step - 1) as 1 | 2); }} className="h-14 rounded-full px-6 font-black">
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
          <div className="fixed inset-0 bg-background/80 z-50 flex items-center justify-center p-4">
            <motion.div
              initial={{ scale: 0.92, opacity: 0, y: 15 }}
              animate={{ scale: 1, opacity: 1, y: 0 }}
              exit={{ scale: 0.95, opacity: 0, y: 10 }}
              transition={{ type: "spring", duration: 0.222 }}
              className="relative w-full max-w-md bg-card border border-border/60 rounded-[32px] p-8 pt-6 shadow-2xl overflow-hidden flex flex-col items-center text-center z-50"
            >
              <div className="absolute top-0 left-0 w-full h-1.5 bg-gradient-to-r from-primary via-emerald-400 to-accent" />

              {/* Mascote a correr + confete suave */}
              <div className="relative mb-2">
                <div aria-hidden className="absolute inset-x-3 bottom-0 top-5 rounded-t-[999px] rounded-b-[32px] bg-gradient-to-b from-emerald-100 via-lime-50 to-secondary/70" />
                {[
                  "left-0 top-6 bg-accent/70", "right-1 top-3 bg-emerald-400/70",
                  "left-3 top-16 bg-primary/40", "right-0 top-20 bg-amber-400/80",
                  "left-8 top-1 bg-sky-400/60", "right-9 top-12 bg-accent/50",
                ].map((cls, idx) => (
                  <motion.span
                    key={cls}
                    aria-hidden
                    initial={{ opacity: 0, y: -8, rotate: 0 }}
                    animate={{ opacity: 1, y: [0, 5, 0], rotate: [0, 40, 0] }}
                    transition={{ delay: 0.1 + idx * 0.06, duration: 1.6, repeat: Infinity, repeatDelay: 0.8 }}
                    className={`absolute z-10 size-2 rounded-[3px] ${cls}`}
                  />
                ))}
                <motion.img
                  src={MASCOTE_CELEBRACAO}
                  alt=""
                  draggable={false}
                  initial={{ scale: 0.6, opacity: 0, x: -30 }}
                  animate={{ scale: 1, opacity: 1, x: 0 }}
                  transition={{ type: "spring", stiffness: 260, damping: 20, delay: 0.05 }}
                  className="relative h-[168px] w-auto select-none object-contain mix-blend-multiply"
                />
              </div>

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
