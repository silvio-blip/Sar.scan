import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { Label } from "@/components/ui/label";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { GlassInput } from "@/components/liquid-glass/glass-input";
import { ArrowLeft, Loader2 } from "lucide-react";
import { toast } from "@/lib/toast";
import { useTranslation } from "@/lib/strings";

export const Route = createFileRoute("/_app/perfil/alterar-senha")({ component: AlterarSenha });

function AlterarSenha() {
  const { profile } = useAuth();
  const { t } = useTranslation();
  const nav = useNavigate();
  const [atual, setAtual] = useState("");
  const [nova, setNova] = useState("");
  const [conf, setConf] = useState("");
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (nova.length < 6) return toast.error("A nova senha deve ter ao menos 6 caracteres");
    if (nova !== conf) return toast.error("As senhas não coincidem");
    if (!profile?.email) return toast.error("Sessão inválida");
    setSaving(true);
    const { error: signErr } = await supabase.auth.signInWithPassword({
      email: profile.email,
      password: atual,
    });
    if (signErr) {
      setSaving(false);
      return toast.error("Senha atual incorreta");
    }
    const { error } = await supabase.auth.updateUser({ password: nova });
    setSaving(false);
    if (error) return toast.error(error.message);
    toast.success("Senha alterada com sucesso");
    nav({ to: "/perfil" });
  };

  return (
    <div className="space-y-7 pb-4 animate-in fade-in duration-[400ms]">
      <header className="space-y-4 pt-1">
        <GlassButton asChild aria-label={t("common.back")} className="text-neutral-900" style={{ width: 44, height: 44, padding: 0 }}>
          <Link to="/perfil">
            <ArrowLeft className="size-5" />
          </Link>
        </GlassButton>
        <h1 className="ios-large-title flex items-center gap-2.5 text-neutral-900">{t("subpages.changePassword.title")}</h1>
      </header>
      <div className="glass-card p-5">
        <div className="space-y-5">
        <div className="space-y-2">
          <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
            {t("subpages.changePassword.current")}
          </Label>
          <GlassInput
            type="password"
            size="lg"
            clearable={false}
            value={atual}
            onValueChange={(value) => setAtual(value)}
            className="w-full"
            inputClassName="font-medium"
          />
        </div>
        <div className="space-y-2">
          <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
            {t("subpages.changePassword.new")}
          </Label>
          <GlassInput
            type="password"
            size="lg"
            clearable={false}
            value={nova}
            onValueChange={(value) => setNova(value)}
            className="w-full"
            inputClassName="font-medium"
          />
        </div>
        <div className="space-y-2">
          <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
            {t("subpages.changePassword.confirm")}
          </Label>
          <GlassInput
            type="password"
            size="lg"
            clearable={false}
            value={conf}
            onValueChange={(value) => setConf(value)}
            className="w-full"
            inputClassName="font-medium"
          />
        </div>
        </div>
      </div>
      <GlassButton
        material="tinted"
        size="lg"
        className="w-full bg-primary text-[15px] text-primary-foreground"
        style={{ height: 54 }}
        onClick={submit}
        disabled={saving}
      >
        {saving && <Loader2 className="size-4 animate-spin" />}
        {t("subpages.changePassword.button")}
      </GlassButton>
    </div>
  );
}
