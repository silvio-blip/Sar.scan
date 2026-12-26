import { createFileRoute, useNavigate, Navigate } from "@tanstack/react-router";
import { GlassLens } from "@/components/liquid-glass/glass-lens";
import React, { useState, type FormEvent, useEffect, useRef } from "react";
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
  const { user, profile, refresh, loading: authLoading, profileLoading, needsOnboarding, campaignSettings } = useAuth();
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

  if (authLoading || (user && (profileLoading || needsOnboarding === null)))
    return (
      <div className="min-h-screen bg-background grid place-items-center">
        <Loader2 className="size-10 animate-spin text-primary" />
      </div>
    );
  if (!user) return <Navigate to="/login" />;
  if (!needsOnboarding) return <Navigate to="/scanner" replace />;

  const validMeasures = () => {
    const i = parseInt(idade), p = parseFloat(peso.replace(",", ".")), a = parseFloat(altura.replace(",", "."));
    if (!i || !p || !a) { toast.error(t("onboarding.fillAllFields")); return null; }
    if (i < 10 || i > 120) { toast.error(t("onboarding.validAge")); return null; }
    if (p < 20 || p > 350) { toast.error(t("onboarding.validWeight")); return null; }
    if (a < 50 || a > 250) { toast.error(t("onboarding.validHeight")); return null; }
    return { i, p, a };
  };
  const previewCal = (() => {
    const i = parseInt(idade), p = parseFloat(peso.replace(",", ".")), a = parseFloat(altura.replace(",", "."));
    if (!i || !p || !a) return null;
    const base = Math.round((10 * p + 6.25 * a - 5 * i) * 1.4);
    return objetivo === "perder" ? base - 500 : objetivo === "ganhar" ? base + 300 : base;
  })();
  // Macros da pré-visualização — mesmas fórmulas do upsert em daily_goals.
  const previewMacros = previewCal === null ? null : {
    proteina: Math.round(parseFloat(peso.replace(",", ".")) * 2),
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
    { id: "idade", Icon: Cake, val: idade, set: setIdade, ph: "28", lbl: t("onboarding.age"), unit: t("onboarding.ageUnit"), stepBy: 1, fallback: 28, min: 10, max: 120 },
    { id: "peso", Icon: Weight, val: peso, set: setPeso, ph: "75", lbl: t("onboarding.weight"), unit: t("onboarding.weightUnit"), stepBy: 0.5, fallback: 70, min: 20, max: 350 },
    { id: "altura", Icon: Ruler, val: altura, set: setAltura, ph: "175", lbl: t("onboarding.height"), unit: t("onboarding.heightUnit"), stepBy: 1, fallback: 170, min: 50, max: 250 },
  ];
  const bump = (f: (typeof medidas)[number], delta: number) => {
    const cur = parseFloat(f.val.replace(",", "."));
    const base = Number.isFinite(cur) ? cur : f.fallback;
    const next = Math.min(f.max, Math.max(f.min, base + delta));
    f.set(String(Math.round(next * 10) / 10).replace(".", ","));
  };
  // Botões laterais +/-: toque repete ao segurar (press-and-hold),
  // alvo grande e sem disparar duas vezes (pointer + click).
  const holdTimers = useRef<{ t?: number; i?: number }>({});
  const stopHold = () => {
    if (holdTimers.current.t) window.clearTimeout(holdTimers.current.t);
    if (holdTimers.current.i) window.clearInterval(holdTimers.current.i);
    holdTimers.current = {};
  };
  const startHold = (f: (typeof medidas)[number], delta: number) => {
    stopHold();
    bump(f, delta);
    holdTimers.current.t = window.setTimeout(() => {
      holdTimers.current.i = window.setInterval(() => bump(f, delta), 75);
    }, 380);
  };
  useEffect(() => stopHold, []);

  // Tela inteira desmonta/monta a cada passo: cada peça entra/sai em
  // cascata suave (stagger), na direção da navegação.
  const piece = {
    initial: (i: number) => ({ opacity: 0, y: 26, x: 18 * dir, scale: 0.96, rotate: 1.2 * dir }),
    animate: (i: number) => ({
      opacity: 1, y: 0, x: 0, scale: 1, rotate: 0,
      transition: { delay: i * 0.055, duration: 0.34, ease: [0.22, 1, 0.36, 1] as const },
    }),
    exit: (i: number) => ({
      opacity: 0, y: -20, x: -18 * dir, scale: 0.96, rotate: -1.2 * dir,
      transition: { delay: i * 0.03, duration: 0.2, ease: "easeIn" as const },
    }),
  };

  return (
    <div className="relative flex min-h-dvh flex-col items-center overflow-hidden bg-background px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] text-foreground">
      <div aria-hidden className="pointer-events-none absolute -left-32 -top-32 size-[70vw] rounded-full bg-primary/[0.07] blur-[90px]" />
      <div aria-hidden className="pointer-events-none absolute -bottom-32 -right-32 size-[70vw] rounded-full bg-accent/[0.07] blur-[90px]" />

      <AnimatePresence mode="wait" initial={false} custom={dir}>
        <motion.form
          key={step}
          onSubmit={onSubmit}
          className="relative z-10 flex w-full max-w-md flex-1 flex-col items-center"
        >
          {/* Idiomas EN/PT/FR: card centralizado, só na primeira página */}
          {step === 1 && (
            <motion.div variants={piece} custom={0} initial="initial" animate="animate" exit="exit" className="flex justify-center">
              <LanguageSelector variant="pills" />
            </motion.div>
          )}

          {/* Mascote grande, sem fundo, pertinho da tela; expressão por passo.
              Sem texto/balão por cima dele. */}
          <motion.div variants={piece} custom={1} initial="initial" animate="animate" exit="exit" className="relative mt-1 flex justify-center">
            <span aria-hidden className="absolute bottom-1 left-1/2 h-5 w-44 -translate-x-1/2 rounded-[100%] bg-primary/15 blur-md" />
            <motion.img
              src={POSES[step]}
              alt=""
              draggable={false}
              animate={{ y: [0, -7, 0], rotate: [0, dir * 0.6, 0] }}
              transition={{ duration: 3.2, repeat: Infinity, ease: "easeInOut" }}
              className="relative h-[clamp(215px,34dvh,330px)] w-auto select-none object-contain drop-shadow-[0_18px_24px_rgba(22,101,52,0.18)]"
            />
          </motion.div>

          <motion.div variants={piece} custom={2} initial="initial" animate="animate" exit="exit" className="mt-1 text-center">
            <h1 className="font-display text-[28px] font-black leading-tight tracking-tight text-primary sm:text-3xl">
              {stepCaption}
            </h1>
            {step === 1 && (
              <p className="mx-auto mt-1 max-w-xs text-xs font-medium text-muted-foreground">
                {t("onboarding.subtitle")}
              </p>
            )}
          </motion.div>

          {/* Progresso flutuante, sem card principal */}
          <motion.div variants={piece} custom={3} initial="initial" animate="animate" exit="exit" className="mt-4 flex w-full max-w-[240px] items-center gap-2" aria-label={`Passo ${step} de 3`}>
            {[1, 2, 3].map((n) => (
              <span key={n} className={`h-1.5 flex-1 rounded-full transition-all duration-500 ${n <= step ? "bg-gradient-to-r from-primary to-emerald-500" : "bg-black/10"}`} />
            ))}
          </motion.div>

          <motion.div variants={piece} custom={4} initial="initial" animate="animate" exit="exit" className="mt-5 w-full">
            {step === 1 && (
              <div className="relative isolate space-y-3" data-glass-host="" role="radiogroup" aria-label={t("onboarding.objectiveTitle")}>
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
                      className={`relative flex w-full items-center gap-3.5 rounded-[26px] p-4 text-left shadow-[0_10px_30px_rgba(15,60,35,0.08)] transition-transform duration-150 active:scale-[0.985] ${
                        active
                          ? "selector-selected-stable glass-refract border border-primary ring-2 ring-primary/20"
                          : "border border-border/50 bg-card/95 hover:border-border"
                      }`}
                    >
                      {active && (
                        <span aria-hidden data-glass-highlight="" className="absolute inset-0 rounded-[26px] bg-primary/10 [[data-glass-moving]_&]:opacity-0" />
                      )}
                      <span className={`relative z-20 grid size-12 shrink-0 place-items-center rounded-2xl ${active ? "bg-primary text-primary-foreground shadow-sm" : "border border-border/40 bg-secondary/50 text-muted-foreground"}`}>
                        <Icon className="size-5" />
                      </span>
                      <span className="relative z-20 min-w-0 flex-1">
                        <span className={`block font-display text-[15px] font-black tracking-tight ${active ? "text-primary" : "text-foreground"}`}>{label}</span>
                        <span className="block truncate text-[11px] font-medium text-muted-foreground">{desc}</span>
                      </span>
                      <span className={`relative z-20 grid size-6 shrink-0 place-items-center rounded-full border ${active ? "border-primary bg-primary text-primary-foreground" : "border-border/80 bg-card"}`}>
                        {active && <Check className="size-3.5" strokeWidth={3} />}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {step === 2 && (
              <div className="space-y-3">
                {medidas.map((f) => (
                  <div key={f.id} className="flex items-center gap-3 rounded-[26px] border border-border/50 bg-card/95 px-4 py-3 shadow-[0_10px_30px_rgba(15,60,35,0.08)] transition focus-within:border-primary/50 focus-within:ring-2 focus-within:ring-primary/10">
                    <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-secondary/60 text-primary ring-1 ring-border/40">
                      <f.Icon className="size-5" strokeWidth={1.8} />
                    </span>
                    <label className="min-w-0 flex-1">
                      <span className="block truncate text-[10px] font-black uppercase tracking-widest text-muted-foreground">{f.lbl}</span>
                      <span className="flex items-baseline gap-1">
                        <input
                          type="text"
                          inputMode="decimal"
                          required
                          aria-label={f.lbl}
                          value={f.val}
                          onChange={(e) => f.set(e.target.value.replace(/[^0-9.,]/g, ""))}
                          placeholder={f.ph}
                          className="w-20 bg-transparent font-display text-[26px] font-black leading-tight text-foreground outline-none placeholder:text-muted-foreground/30"
                        />
                        <span className="text-[11px] font-bold text-muted-foreground">{f.unit}</span>
                      </span>
                    </label>
                    <span className="flex shrink-0 gap-2">
                      <button
                        type="button"
                        aria-label={`${f.lbl} -`}
                        onPointerDown={(e) => { e.preventDefault(); startHold(f, -f.stepBy); }}
                        onPointerUp={stopHold}
                        onPointerLeave={stopHold}
                        onPointerCancel={stopHold}
                        onContextMenu={(e) => e.preventDefault()}
                        className="grid size-12 touch-none select-none place-items-center rounded-full border border-border/60 bg-secondary/50 text-foreground shadow-sm transition active:scale-90"
                      >
                        <Minus className="size-5" />
                      </button>
                      <button
                        type="button"
                        aria-label={`${f.lbl} +`}
                        onPointerDown={(e) => { e.preventDefault(); startHold(f, f.stepBy); }}
                        onPointerUp={stopHold}
                        onPointerLeave={stopHold}
                        onPointerCancel={stopHold}
                        onContextMenu={(e) => e.preventDefault()}
                        className="grid size-12 touch-none select-none place-items-center rounded-full bg-primary text-primary-foreground shadow-md shadow-primary/20 transition active:scale-90"
                      >
                        <Plus className="size-5" />
                      </button>
                    </span>
                  </div>
                ))}
              </div>
            )}

            {step === 3 && (
              <div className="text-center">
                <p className="text-[11px] font-black uppercase tracking-[0.18em] text-primary/70">
                  {objetivos.find((o) => o.id === objetivo)?.label}
                </p>
                <p className="mt-2 font-display text-6xl font-black leading-none text-primary">
                  {previewCal ?? "—"}
                  <span className="ml-1 text-lg font-bold">kcal</span>
                </p>
                <p className="mt-2 text-[11px] font-medium text-muted-foreground">
                  {idade} {t("onboarding.ageUnit")} · {peso} kg · {altura} cm
                </p>
                {previewMacros && (
                  <div className="mt-5 flex justify-center gap-2.5">
                    {[
                      { lbl: t("home.protein"), v: previewMacros.proteina, dot: "bg-emerald-500" },
                      { lbl: t("home.carbs"), v: previewMacros.carbs, dot: "bg-amber-500" },
                      { lbl: t("home.fats"), v: previewMacros.gordura, dot: "bg-accent" },
                    ].map((m) => (
                      <div key={m.lbl} className="min-w-[92px] rounded-full border border-border/50 bg-card/95 px-4 py-2.5 shadow-[0_10px_30px_rgba(15,60,35,0.08)]">
                        <p className="flex items-center justify-center gap-1.5 text-[9px] font-black uppercase tracking-wider text-muted-foreground">
                          <span className={`size-1.5 shrink-0 rounded-full ${m.dot}`} />{m.lbl}
                        </p>
                        <p className="mt-0.5 font-display text-lg font-black leading-none">
                          {m.v}<span className="text-[10px] font-bold text-muted-foreground"> g</span>
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </motion.div>

          <div className="flex-1" />

          {/* Navegação flutuante. Última página: só o botão Continuar. */}
          <motion.div variants={piece} custom={5} initial="initial" animate="animate" exit="exit" className="mt-6 flex w-full gap-2.5">
            {step === 2 && (
              <Button type="button" variant="outline" onClick={() => { setDir(-1); setStep(1); }} className="h-14 rounded-full bg-card/95 px-6 font-black shadow-[0_10px_30px_rgba(15,60,35,0.08)]">
                {t("common.back")}
              </Button>
            )}
            <Button
              type="submit"
              disabled={loading}
              className="group flex h-14 flex-1 items-center justify-center gap-2 rounded-full bg-primary text-xs font-black uppercase tracking-[0.15em] text-primary-foreground shadow-lg shadow-primary/20 transition-all hover:bg-primary/95 active:scale-[0.98]"
            >
              {loading ? (
                <Loader2 className="size-5 animate-spin" />
              ) : (
                <>
                  <span>{t("common.continue")}</span>
                  <ArrowRight className="size-4 transition-transform group-hover:translate-x-1" />
                </>
              )}
            </Button>
          </motion.div>
        </motion.form>
      </AnimatePresence>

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
                <span aria-hidden className="absolute bottom-1 left-1/2 h-4 w-36 -translate-x-1/2 rounded-[100%] bg-primary/15 blur-md" />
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
                  className="relative h-[210px] w-auto select-none object-contain drop-shadow-[0_16px_22px_rgba(22,101,52,0.18)]"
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
