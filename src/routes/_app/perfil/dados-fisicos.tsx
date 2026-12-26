import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { sweepSuccess } from "@/lib/sweep-success";
import { useEffect, useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { Label } from "@/components/ui/label";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { GlassInput } from "@/components/liquid-glass/glass-input";
import { ArrowLeft, Loader2 } from "lucide-react";
import { toast } from "@/lib/toast";
import { useTranslation } from "@/lib/strings";

export const Route = createFileRoute("/_app/perfil/dados-fisicos")({ component: DadosPage });

const fieldLabel =
  "ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55";

/**
 * Dados físicos editados no sítio. `embedded` = expansão dentro do hub do
 * perfil (sem navegar ao guardar, sem card dentro de card); sem ele, é o
 * corpo da página /perfil/dados-fisicos.
 */
export function DadosFisicosEditor({
  embedded = false,
  onSaved,
}: {
  embedded?: boolean;
  onSaved?: () => void;
}) {
  const { user, profile, refresh } = useAuth();
  const { t } = useTranslation();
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

  const fields = [
    {
      label: t("subpages.physicalData.age"),
      value: idade,
      onValueChange: (value: string) => setIdade(+value),
    },
    {
      label: t("subpages.physicalData.weight"),
      value: peso,
      onValueChange: (value: string) => setPeso(+value),
    },
    {
      label: t("subpages.physicalData.height"),
      value: altura,
      onValueChange: (value: string) => setAltura(+value),
    },
  ];

  return (
    <div className="space-y-4">
      <div className={embedded ? "space-y-4" : "glass-card space-y-4 p-5"}>
        {fields.map((field) => (
          <div key={field.label} className="min-w-0 space-y-2">
            <Label className={fieldLabel}>{field.label}</Label>
            <GlassInput
              type="number"
              inputMode="decimal"
              size="lg"
              clearable={false}
              value={String(field.value)}
              onValueChange={field.onValueChange}
              className="w-full max-w-full"
              inputClassName="font-medium"
            />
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
    <div className="space-y-7 pb-4 animate-in fade-in duration-[400ms]">
      <header className="space-y-4 pt-1">
        <GlassButton asChild aria-label={t("common.back")} className="text-neutral-900" style={{ width: 44, height: 44, padding: 0 }}>
          <Link to="/perfil">
            <ArrowLeft className="size-5" />
          </Link>
        </GlassButton>
        <h1 className="ios-large-title flex items-center gap-2.5 text-neutral-900">{t("subpages.physicalData.title")}</h1>
      </header>

      <DadosFisicosEditor />
    </div>
  );
}
