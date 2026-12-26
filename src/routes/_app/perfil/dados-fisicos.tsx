import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { sweepSuccess } from "@/lib/sweep-success";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { Slider } from "@/components/ui/slider";
import { ArrowLeft, Cake, Flame, Loader2, Minus, Plus, Ruler, Weight } from "lucide-react";
import { toast } from "@/lib/toast";
import { useTranslation } from "@/lib/strings";
import { MASCOTE_CALIBRACAO } from "@/lib/mascote-poses";

export const Route = createFileRoute("/_app/perfil/dados-fisicos")({ component: DadosPage });

/** Rótulos só desta pré-visualização (sem mexer no strings.ts global). */
const L = {
  pt: { imc: "IMC", tmb: "TMB", meta: "Meta/dia", baixo: "Abaixo", normal: "Saudável", excesso: "Excesso", obesidade: "Obesidade", anos: "anos" },
  en: { imc: "BMI", tmb: "BMR", meta: "Goal/day", baixo: "Under", normal: "Healthy", excesso: "Over", obesidade: "Obese", anos: "yrs" },
  fr: { imc: "IMC", tmb: "MB", meta: "Objectif/j", baixo: "Insuffisant", normal: "Sain", excesso: "Surpoids", obesidade: "Obésité", anos: "ans" },
} as const;

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const round1 = (v: number) => Math.round(v * 10) / 10;

/**
 * Dados físicos editados no sítio. `embedded` = expansão dentro do hub do
 * perfil (sem navegar ao guardar, sem card dentro de card); sem ele, é o
 * corpo da página /perfil/dados-fisicos.
 * Guardar/API iguais: update de idade/peso/altura em profiles.
 */
export function DadosFisicosEditor({
  embedded = false,
  onSaved,
}: {
  embedded?: boolean;
  onSaved?: () => void;
}) {
  const { user, profile, refresh } = useAuth();
  const { t, lang } = useTranslation();
  const l = L[lang] ?? L.pt;
  const nav = useNavigate();
  const [idade, setIdade] = useState<number>(profile?.idade ?? 28);
  const [peso, setPeso] = useState<number>(Number(profile?.peso ?? 70));
  const [altura, setAltura] = useState<number>(Number(profile?.altura ?? 170));
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (profile) {
      setIdade(profile.idade ?? 28);
      setPeso(Number(profile.peso ?? 70));
      setAltura(Number(profile.altura ?? 170));
    }
  }, [profile]);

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
    toast.success(t("subpages.physicalData.success")); sweepSuccess();
    if (embedded) onSaved?.();
    else nav({ to: "/perfil" });
  };

  // Pré-visualização ao vivo (só leitura — não guarda nada).
  // Mesma fórmula da página de metas: TMB Mifflin (+5) × 1,4 ± objetivo.
  const valid = idade > 0 && peso > 0 && altura > 0;
  const imc = valid ? peso / (altura / 100) ** 2 : null;
  const tmb = valid ? Math.round(10 * peso + 6.25 * altura - 5 * idade + 5) : null;
  const adj = profile?.objetivo === "perder" ? -500 : profile?.objetivo === "ganhar" ? 300 : 0;
  const metaCal = tmb !== null ? Math.round(tmb * 1.4 + adj) : null;
  const imcInfo =
    imc === null
      ? null
      : imc < 18.5
        ? { label: l.baixo, cls: "bg-sky-500/15 text-sky-700" }
        : imc < 25
          ? { label: l.normal, cls: "bg-emerald-500/15 text-emerald-700" }
          : imc < 30
            ? { label: l.excesso, cls: "bg-amber-500/20 text-amber-700" }
            : { label: l.obesidade, cls: "bg-red-500/15 text-red-700" };
  // Posição do marcador na escala IMC 14–40.
  const imcPos = imc === null ? 0 : clamp(((imc - 14) / 26) * 100, 0, 100);

  const fields = [
    {
      key: "idade", Icon: Cake, label: t("subpages.physicalData.age"), unit: l.anos,
      value: idade, set: setIdade, min: 10, max: 120, step: 1,
    },
    {
      key: "peso", Icon: Weight, label: t("subpages.physicalData.weight"), unit: "kg",
      value: peso, set: setPeso, min: 20, max: 350, step: 0.5,
    },
    {
      key: "altura", Icon: Ruler, label: t("subpages.physicalData.height"), unit: "cm",
      value: altura, set: setAltura, min: 50, max: 250, step: 1,
    },
  ];

  return (
    <div className="space-y-4">
      <div className={embedded ? "space-y-4" : "glass-card space-y-4 p-5"}>
        {/* Mascote + pré-visualização ao vivo */}
        <div className="flex items-stretch gap-3">
          <div className="relative w-[104px] shrink-0 overflow-hidden rounded-[26px] bg-gradient-to-b from-emerald-100 via-lime-50 to-secondary/60">
            <span aria-hidden className="absolute -right-4 -top-4 size-14 rounded-full bg-primary/10" />
            <span aria-hidden className="absolute -left-3 bottom-6 size-8 rounded-full bg-accent/20" />
            <img
              src={MASCOTE_CALIBRACAO}
              alt=""
              draggable={false}
              className="relative h-full min-h-[132px] w-full select-none object-contain object-bottom drop-shadow-[0_10px_16px_rgba(22,101,52,0.16)]"
            />
          </div>

          <div className="min-w-0 flex-1 space-y-2.5">
            <div className="flex items-end justify-between gap-2">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.14em] text-primary/70">{l.imc}</p>
                <p className="font-display text-[34px] font-black leading-none text-foreground">
                  {imc === null ? "—" : imc.toFixed(1).replace(".", ",")}
                </p>
              </div>
              {imcInfo && (
                <span className={`rounded-full px-2.5 py-1 text-[10px] font-black uppercase tracking-wide ${imcInfo.cls}`}>
                  {imcInfo.label}
                </span>
              )}
            </div>
            {/* Escala IMC */}
            <div className="relative pt-1" aria-hidden>
              <div className="h-2 rounded-full bg-gradient-to-r from-sky-300 via-emerald-400 via-45% to-amber-400 to-75% to-red-400" />
              <span
                className="absolute top-0 size-4 -translate-x-1/2 rounded-full border-[3px] border-white bg-primary shadow transition-[left] duration-200"
                style={{ left: `${imcPos}%` }}
              />
            </div>
            <div className="grid grid-cols-2 gap-2 pt-0.5">
              <div className="rounded-2xl bg-secondary/50 px-3 py-2">
                <p className="text-[9px] font-black uppercase tracking-[0.14em] text-muted-foreground">{l.tmb}</p>
                <p className="font-display text-base font-black leading-tight">
                  {tmb ?? "—"} <span className="text-[10px] font-bold text-muted-foreground">kcal</span>
                </p>
              </div>
              <div className="rounded-2xl bg-primary/[0.08] px-3 py-2">
                <p className="flex items-center gap-1 text-[9px] font-black uppercase tracking-[0.14em] text-primary/80">
                  <Flame className="size-3" /> {l.meta}
                </p>
                <p className="font-display text-base font-black leading-tight text-primary">
                  {metaCal ?? "—"} <span className="text-[10px] font-bold opacity-70">kcal</span>
                </p>
              </div>
            </div>
          </div>
        </div>

        {/* Steppers + sliders */}
        {fields.map((f) => (
          <div key={f.key} className="rounded-[24px] border border-border/50 bg-card/70 px-4 py-3.5">
            <div className="flex items-center gap-3">
              <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-primary/[0.08] text-primary">
                <f.Icon className="size-[18px]" strokeWidth={1.8} />
              </span>
              <span className="min-w-0 flex-1 truncate text-[11px] font-black uppercase tracking-[0.1em] text-black/55">
                {f.label}
              </span>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  aria-label="-"
                  onClick={() => f.set(round1(clamp(f.value - f.step, f.min, f.max)))}
                  className="grid size-9 place-items-center rounded-full border border-border/60 bg-secondary/50 text-foreground transition active:scale-90"
                >
                  <Minus className="size-4" />
                </button>
                <label className="flex w-[86px] items-baseline justify-center gap-1 rounded-full bg-secondary/60 px-2 py-1.5 focus-within:ring-2 focus-within:ring-primary/25">
                  <input
                    type="number"
                    inputMode="decimal"
                    aria-label={f.label}
                    value={f.value || ""}
                    onChange={(e) => f.set(+e.target.value)}
                    onBlur={() => f.set(round1(clamp(f.value || f.min, f.min, f.max)))}
                    className="w-full min-w-0 bg-transparent text-center font-display text-lg font-black outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
                  />
                  <span className="shrink-0 text-[10px] font-bold text-muted-foreground">{f.unit}</span>
                </label>
                <button
                  type="button"
                  aria-label="+"
                  onClick={() => f.set(round1(clamp(f.value + f.step, f.min, f.max)))}
                  className="grid size-9 place-items-center rounded-full bg-primary text-primary-foreground shadow-sm transition active:scale-90"
                >
                  <Plus className="size-4" />
                </button>
              </div>
            </div>
            <Slider
              aria-label={f.label}
              className="mt-3 [&_[data-slot=slider-thumb]]:size-5"
              min={f.min}
              max={f.max}
              step={f.step}
              value={[clamp(f.value || f.min, f.min, f.max)]}
              onValueChange={([v]) => f.set(round1(v))}
            />
            <div className="mt-1 flex justify-between text-[9px] font-bold text-muted-foreground/70">
              <span>{f.min}</span>
              <span>{f.max}</span>
            </div>
          </div>
        ))}
      </div>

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

function DadosPage() {
  const { t } = useTranslation();

  return (
    <div className="space-y-7 pb-4 animate-in fade-in duration-[260ms]">
      <header className="space-y-4 pt-1">
        <GlassButton asChild aria-label={t("common.back")} className="text-neutral-900" style={{ width: 44, height: 44, padding: 0 }}>
          <Link to="/perfil">
            <ArrowLeft className="size-5" />
          </Link>
        </GlassButton>
        <div>
          <h1 className="ios-large-title flex items-center gap-2.5 text-neutral-900">{t("subpages.physicalData.title")}</h1>
          <p className="mt-1 text-[13px] font-medium text-muted-foreground">{t("subpages.physicalData.subtitle")}</p>
        </div>
      </header>

      <DadosFisicosEditor />
    </div>
  );
}
