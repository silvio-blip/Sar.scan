import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { sweepSuccess } from "@/lib/sweep-success";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { Slider } from "@/components/ui/slider";
import { ArrowLeft, Cake, Flame, Loader2, Ruler, Weight } from "lucide-react";
import { toast } from "@/lib/toast";
import { useTranslation } from "@/lib/strings";
import { MASCOTE_CALIBRACAO } from "@/lib/mascote-poses";

export const Route = createFileRoute("/_app/perfil/dados-fisicos")({ component: DadosPage });

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));
const round1 = (v: number) => Math.round(v * 10) / 10;

function parseLocaleDecimal(raw: string): number {
  const cleaned = raw.replace(",", ".").replace(/[^0-9.]/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : 0;
}

/**
 * Dados físicos editados no sítio. `embedded` = expansão dentro do hub do
 * perfil (sem navegar ao guardar, sem card dentro de card); sem ele, é o
 * corpo da página /perfil/dados-fisicos com grade estrutural de 8 colunas.
 */
export function DadosFisicosEditor({
  embedded = false,
  onSaved,
}: {
  embedded?: boolean;
  onSaved?: () => void;
}) {
  const { user, profile, refresh } = useAuth();
  const { t, formatDecimal, formatNumber } = useTranslation();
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
      .update({
        idade: clamp(Math.round(idade || 28), 10, 120),
        peso: round1(clamp(peso || 70, 20, 350)),
        altura: clamp(Math.round(altura || 170), 50, 250),
      })
      .eq("id", user.id);
    setSaving(false);
    if (error) {
      toast.error(error.message);
      return;
    }
    await refresh();
    toast.success(t("subpages.physicalData.success"));
    sweepSuccess();
    if (embedded) onSaved?.();
    else nav({ to: "/perfil" });
  };

  // Pré-visualização ao vivo (só leitura — não guarda nada).
  const valid = idade > 0 && peso > 0 && altura > 0;
  const imc = valid ? peso / (altura / 100) ** 2 : null;
  const tmb = valid ? Math.round(10 * peso + 6.25 * altura - 5 * idade + 5) : null;
  const adj = profile?.objetivo === "perder" ? -500 : profile?.objetivo === "ganhar" ? 300 : 0;
  const metaCal = tmb !== null ? Math.round(tmb * 1.4 + adj) : null;
  const imcInfo =
    imc === null
      ? null
      : imc < 18.5
        ? { label: t("dadosFisicos.baixo"), cls: "bg-sky-500/15 text-sky-700" }
        : imc < 25
          ? { label: t("dadosFisicos.normal"), cls: "bg-[#aeff00]/25 text-[#2f4a00]" }
          : imc < 30
            ? { label: t("dadosFisicos.excesso"), cls: "bg-amber-500/20 text-amber-700" }
            : { label: t("dadosFisicos.obesidade"), cls: "bg-red-500/15 text-red-700" };
  const imcPos = imc === null ? 0 : clamp(((imc - 14) / 26) * 100, 0, 100);

  const fields = [
    {
      key: "idade",
      Icon: Cake,
      label: t("subpages.physicalData.age"),
      unit: t("dadosFisicos.anos"),
      value: idade,
      set: setIdade,
      min: 10,
      max: 120,
      step: 1,
      decimals: 0,
    },
    {
      key: "peso",
      Icon: Weight,
      label: t("subpages.physicalData.weight"),
      unit: t("common.kg"),
      value: peso,
      set: setPeso,
      min: 20,
      max: 350,
      step: 0.5,
      decimals: 1,
    },
    {
      key: "altura",
      Icon: Ruler,
      label: t("subpages.physicalData.height"),
      unit: t("common.cm"),
      value: altura,
      set: setAltura,
      min: 50,
      max: 250,
      step: 1,
      decimals: 0,
    },
  ];

  const [editingKey, setEditingKey] = useState<string | null>(null);
  const [draftText, setDraftText] = useState<string>("");

  return (
    <div className="space-y-4">
      <div className={embedded ? "space-y-4" : "glass-card space-y-5 p-5 sm:p-6"}>
        {/* Mascote + pré-visualização ao vivo */}
        <div className="grid grid-cols-8 items-stretch gap-3">
          <div className="relative col-span-3 sm:col-span-2 overflow-hidden rounded-[26px] bg-gradient-to-b from-emerald-100 via-lime-50 to-secondary/60">
            <span aria-hidden className="absolute -right-4 -top-4 size-14 rounded-full bg-primary/10" />
            <span aria-hidden className="absolute -left-3 bottom-6 size-8 rounded-full bg-accent/20" />
            <img
              src={MASCOTE_CALIBRACAO}
              alt=""
              draggable={false}
              className="relative h-full min-h-[132px] w-full select-none object-contain object-bottom drop-shadow-[0_10px_16px_rgba(22,101,52,0.16)]"
            />
          </div>

          <div className="col-span-5 sm:col-span-6 flex min-w-0 flex-col justify-between gap-2.5">
            <div className="flex items-end justify-between gap-2">
              <div>
                <p className="text-[10px] font-black uppercase tracking-[0.14em] text-primary/70">
                  {t("dadosFisicos.imc")}
                </p>
                <p className="font-display text-[34px] font-black leading-none text-foreground">
                  {imc === null ? "—" : formatDecimal(imc, 1)}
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
                <p className="text-[9px] font-black uppercase tracking-[0.14em] text-muted-foreground">
                  {t("dadosFisicos.tmb")}
                </p>
                <p className="font-display text-base font-black leading-tight">
                  {tmb === null ? "—" : formatNumber(tmb)}{" "}
                  <span className="text-[10px] font-bold text-muted-foreground">{t("common.kcal")}</span>
                </p>
              </div>
              <div className="rounded-2xl bg-primary/[0.08] px-3 py-2">
                <p className="flex items-center gap-1 text-[9px] font-black uppercase tracking-[0.14em] text-primary/80">
                  <Flame className="size-3" /> {t("dadosFisicos.meta")}
                </p>
                <p className="font-display text-base font-black leading-tight text-primary">
                  {metaCal === null ? "—" : formatNumber(metaCal)}{" "}
                  <span className="text-[10px] font-bold opacity-70">{t("common.kcal")}</span>
                </p>
              </div>
            </div>
          </div>
        </div>

        <p className="px-1 text-xs font-medium text-muted-foreground">
          {t("dadosFisicos.hint")}
        </p>

        {/* Controles otimizados: leitura/edição direta + slider tátil proporcional (sem +/- redundantes) */}
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {fields.map((f) => {
            const isEditing = editingKey === f.key;
            const displayVal =
              f.decimals > 0 ? formatDecimal(f.value, f.decimals) : formatNumber(Math.round(f.value));
            return (
              <div
                key={f.key}
                className="rounded-[24px] border border-border/50 bg-card/80 px-4 py-4 transition-colors"
              >
                <div className="flex items-center gap-3">
                  <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-primary/[0.08] text-primary">
                    <f.Icon className="size-[18px]" strokeWidth={1.8} />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-[11px] font-black uppercase tracking-[0.1em] text-black/55">
                    {f.label}
                  </span>
                  <label className="flex min-w-[92px] shrink-0 items-baseline justify-center gap-1 rounded-2xl bg-secondary/70 px-3 py-1.5 focus-within:ring-2 focus-within:ring-primary/30">
                    <input
                      type="text"
                      inputMode="decimal"
                      aria-label={f.label}
                      value={isEditing ? draftText : displayVal}
                      onFocus={() => {
                        setEditingKey(f.key);
                        setDraftText(displayVal);
                      }}
                      onChange={(e) => {
                        const raw = e.target.value;
                        setDraftText(raw);
                        const parsed = parseLocaleDecimal(raw);
                        if (parsed > 0) f.set(round1(parsed));
                      }}
                      onBlur={() => {
                        const parsed = parseLocaleDecimal(draftText);
                        f.set(round1(clamp(parsed || f.min, f.min, f.max)));
                        setEditingKey(null);
                      }}
                      className="w-14 bg-transparent text-center font-display text-lg font-black text-foreground outline-none tabular-nums"
                    />
                    <span className="shrink-0 text-[10px] font-bold text-muted-foreground">
                      {f.unit}
                    </span>
                  </label>
                </div>
                <Slider
                  aria-label={f.label}
                  className="mt-4 [&_[data-slot=slider-thumb]]:size-5"
                  min={f.min}
                  max={f.max}
                  step={f.step}
                  value={[clamp(f.value || f.min, f.min, f.max)]}
                  onValueChange={([v]) => {
                    setEditingKey(null);
                    f.set(round1(v));
                  }}
                />
                <div className="mt-1.5 flex justify-between text-[10px] font-bold text-muted-foreground/70 tabular-nums">
                  <span>{formatNumber(f.min)}</span>
                  <span>{formatNumber(Math.round((f.min + f.max) / 2))}</span>
                  <span>{formatNumber(f.max)}</span>
                </div>
              </div>
            );
          })}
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
    <div className="sar-grid-8 -mx-5 sm:-mx-6 lg:-mx-8 space-y-6 pb-4 animate-in fade-in duration-[260ms]">
      <header className="col-span-8 space-y-4 pt-1">
        <GlassButton
          asChild
          aria-label={t("common.back")}
          className="text-neutral-900"
          style={{ width: 44, height: 44, padding: 0 }}
        >
          <Link to="/perfil">
            <ArrowLeft className="size-5" />
          </Link>
        </GlassButton>
        <div>
          <h1 className="ios-large-title flex items-center gap-2.5 text-neutral-900">
            {t("subpages.physicalData.title")}
          </h1>
          <p className="mt-1 text-[13px] font-medium text-muted-foreground">
            {t("subpages.physicalData.subtitle")}
          </p>
        </div>
      </header>

      <div className="col-span-8">
        <DadosFisicosEditor />
      </div>
    </div>
  );
}
