import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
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
        <Link
          to="/perfil"
          className="glass-pill pressable size-11 flex items-center justify-center text-neutral-900"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="ios-large-title flex items-center gap-2.5 text-neutral-900">{t("subpages.physicalData.title")}</h1>
      </header>

      <div className="space-y-5">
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

      <Button
        className="pressable w-full h-[54px] rounded-full bg-primary text-primary-foreground hover:bg-primary/90 text-[15px] font-semibold shadow-[0_14px_30px_-12px_oklch(0.36_0.05_135/0.55)]"
        onClick={save}
        disabled={saving}
      >
        {saving ? (
          <Loader2 className="size-4 animate-spin mr-2" />
        ) : (
          t("subpages.physicalData.save")
        )}
      </Button>
    </div>
  );
}
