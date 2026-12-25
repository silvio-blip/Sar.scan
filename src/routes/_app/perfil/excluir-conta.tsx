import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlertCircle, Trash2, X, Eye, EyeOff, ArrowLeft } from "lucide-react";
import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { useTranslation } from "@/lib/strings";

export const Route = createFileRoute("/_app/perfil/excluir-conta")({
  component: ExcluirContaPage,
});

export default function ExcluirContaPage() {
  const { user, profile, refresh } = useAuth();
  const { t } = useTranslation();
  const [loading, setLoading] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const deletionRequestedAt = profile?.deletion_requested_at;
  const isPendingDeletion = !!deletionRequestedAt;

  const handleRequestDeletion = async () => {
    if (!profile || !user?.email) return;

    if (password !== confirmPassword) {
      toast.error(t("auth.passwordsDoNotMatch"));
      return;
    }

    setLoading(true);
    try {
      // Re-authenticate user to verify password
      const { error: verifyError } = await supabase.auth.signInWithPassword({
        email: user.email,
        password: password,
      });

      if (verifyError) {
        toast.error("Senha incorreta.");
        return;
      }

      const { error } = await supabase
        .from("profiles")
        .update({ deletion_requested_at: new Date().toISOString() })
        .eq("id", profile.id);
      if (error) throw error;
      toast.success(t("subpages.deleteAccount.warning"));
      await refresh();
    } catch (err) {
      toast.error(t("common.error"));
      console.error(err);
    } finally {
      setLoading(false);
    }
  };

  const handleCancelDeletion = async () => {
    if (!profile) return;
    setLoading(true);
    try {
      const { error } = await supabase
        .from("profiles")
        .update({ deletion_requested_at: null })
        .eq("id", profile.id);
      if (error) throw error;
      toast.success(t("common.success"));
      await refresh();
    } catch (err) {
      toast.error(t("common.error"));
      console.error(err);
    } finally {
      setLoading(false);
    }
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
        <h1 className="ios-large-title flex items-center gap-2.5 text-neutral-900">{t("subpages.deleteAccount.title")}</h1>
      </header>

      {isPendingDeletion ? (
        <div className="glass-card space-y-4 p-6 [outline:1px_solid_rgb(0_0_0/0.12)]">
          <div className="flex items-center gap-3">
            <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-neutral-100 text-neutral-900">
              <AlertCircle className="size-5" />
            </div>
            <h2 className="ios-title text-neutral-900">{t("subpages.deleteAccount.title")}</h2>
          </div>
          <p className="text-sm leading-relaxed text-black/55">
            {t("subpages.deleteAccount.warning")}
          </p>
          <Button
            onClick={handleCancelDeletion}
            disabled={loading}
            variant="outline"
            className="pressable h-[50px] w-full rounded-full border-black/10 bg-white/60 text-[15px] font-semibold text-neutral-900 hover:bg-white/90 hover:text-neutral-900"
          >
            {t("common.cancel")}
          </Button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="glass-card space-y-3 p-6 [outline:1px_solid_oklch(0.58_0.15_25/0.3)]">
            <div className="flex items-center gap-3">
              <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-destructive/10 text-destructive">
                <AlertCircle className="size-5" />
              </div>
              <h2 className="ios-title text-neutral-900">{t("common.error")}</h2>
            </div>
            <p className="text-sm leading-relaxed text-black/55">
              {t("subpages.deleteAccount.warning")}
            </p>
          </div>

          <div className="space-y-5">
            <div>
              <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                {t("auth.password")}
              </Label>
              <div className="relative mt-2">
                <Input
                  type={showPassword ? "text" : "password"}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={t("auth.passwordPlaceholder")}
                  className="glass-pill h-[52px] pl-5 pr-12 text-[15px] md:text-[15px] font-medium text-neutral-900 shadow-none placeholder:text-black/35 focus-visible:ring-2 focus-visible:ring-primary/30"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-4 top-1/2 -translate-y-1/2 text-black/55 transition-colors hover:text-neutral-900"
                >
                  {showPassword ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
                </button>
              </div>
            </div>

            <div>
              <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                {t("auth.confirmPassword")}
              </Label>
              <Input
                type="password"
                value={confirmPassword}
                onChange={(e) => setConfirmPassword(e.target.value)}
                placeholder={t("auth.confirmPasswordPlaceholder")}
                className="glass-pill h-[52px] px-5 text-[15px] md:text-[15px] font-medium text-neutral-900 shadow-none placeholder:text-black/35 focus-visible:ring-2 focus-visible:ring-primary/30 mt-2"
              />
            </div>

            <Button
              onClick={handleRequestDeletion}
              disabled={loading || !password || !confirmPassword}
              variant="destructive"
              className="pressable mt-2 h-[54px] w-full rounded-full text-[15px] font-semibold shadow-[0_14px_30px_-12px_oklch(0.58_0.15_25/0.5)]"
            >
              <Trash2 className="size-[18px]" />
              {t("subpages.deleteAccount.confirmButton")}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}
