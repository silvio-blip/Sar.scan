import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";
import { ArrowLeft, Lock, Loader2 } from "lucide-react";
import { toast } from "sonner";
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
    <div className="space-y-7 pb-4 animate-in fade-in duration-500">
      <header className="space-y-4 pt-1">
        <Link
          to="/perfil"
          className="glass-pill pressable size-11 flex items-center justify-center text-neutral-900"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="ios-large-title flex items-center gap-2.5 text-neutral-900">{t("subpages.changePassword.title")}</h1>
      </header>
      <Card className="glass-card flex items-center gap-4 p-5 text-neutral-900">
        <div className="flex size-12 shrink-0 items-center justify-center rounded-full bg-primary/10">
          <Lock className="size-5 text-primary" strokeWidth={2.5} />
        </div>
        <div>
          <div className="text-[15px] font-semibold text-neutral-900">
            {t("subpages.changePassword.cardTitle")}
          </div>
          <div className="mt-0.5 text-[13px] text-black/55">
            {t("subpages.changePassword.cardSub")}
          </div>
        </div>
      </Card>
      <div className="space-y-5">
        <div className="space-y-2">
          <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
            {t("subpages.changePassword.current")}
          </Label>
          <Input
            type="password"
            value={atual}
            onChange={(e) => setAtual(e.target.value)}
            className="glass-pill h-[52px] px-5 text-[15px] md:text-[15px] font-medium text-neutral-900 shadow-none placeholder:text-black/35 focus-visible:ring-2 focus-visible:ring-primary/30"
          />
        </div>
        <div className="space-y-2">
          <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
            {t("subpages.changePassword.new")}
          </Label>
          <Input
            type="password"
            value={nova}
            onChange={(e) => setNova(e.target.value)}
            className="glass-pill h-[52px] px-5 text-[15px] md:text-[15px] font-medium text-neutral-900 shadow-none placeholder:text-black/35 focus-visible:ring-2 focus-visible:ring-primary/30"
          />
        </div>
        <div className="space-y-2">
          <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
            {t("subpages.changePassword.confirm")}
          </Label>
          <Input
            type="password"
            value={conf}
            onChange={(e) => setConf(e.target.value)}
            className="glass-pill h-[52px] px-5 text-[15px] md:text-[15px] font-medium text-neutral-900 shadow-none placeholder:text-black/35 focus-visible:ring-2 focus-visible:ring-primary/30"
          />
        </div>
      </div>
      <Button
        className="pressable w-full h-[54px] rounded-full bg-primary text-primary-foreground hover:bg-primary/90 text-[15px] font-semibold shadow-[0_14px_30px_-12px_oklch(0.36_0.05_135/0.55)]"
        onClick={submit}
        disabled={saving}
      >
        {saving && <Loader2 className="size-4 animate-spin mr-2" />}
        {t("subpages.changePassword.button")}
      </Button>
    </div>
  );
}
