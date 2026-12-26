import { useState } from "react";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { Label } from "@/components/ui/label";
import { AlertCircle, Eye, EyeOff, ArrowLeft } from "lucide-react";
import { createFileRoute, useNavigate, Link } from "@tanstack/react-router";
import { toast } from "@/lib/toast";
import { useTranslation } from "@/lib/strings";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { GlassSlideToConfirm } from "@/components/liquid-glass/glass-slide-to-confirm";
import { GlassInput } from "@/components/liquid-glass/glass-input";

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
    <div className="space-y-7 pb-4 animate-in fade-in duration-[400ms]">
      <header className="space-y-4 pt-1">
        <GlassButton asChild aria-label={t("common.back")} className="text-neutral-900" style={{ width: 44, height: 44, padding: 0 }}>
          <Link to="/perfil">
            <ArrowLeft className="size-5" />
          </Link>
        </GlassButton>
        <h1 className="ios-large-title flex items-center gap-2.5 text-neutral-900">{t("subpages.deleteAccount.title")}</h1>
      </header>

      {isPendingDeletion ? (
        <div className="glass-card p-6 [outline:1px_solid_rgb(0_0_0/0.12)]">
          <div className="space-y-4">
          <div className="flex size-11 items-center justify-center rounded-full bg-neutral-100 text-neutral-900">
            <AlertCircle className="size-5" />
          </div>
          <p className="text-sm leading-relaxed text-black/55">
            {t("subpages.deleteAccount.warning")}
          </p>
          <GlassButton
            size="lg"
            onClick={handleCancelDeletion}
            disabled={loading}
            className="w-full text-[15px] text-neutral-900"
            style={{ height: 50 }}
          >
            {t("common.cancel")}
          </GlassButton>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="glass-card p-6 [outline:1px_solid_oklch(0.58_0.15_25/0.3)]">
            <div className="space-y-3">
            <div className="flex size-11 items-center justify-center rounded-full bg-destructive/10 text-destructive">
              <AlertCircle className="size-5" />
            </div>
            <p className="text-sm leading-relaxed text-black/55">
              {t("subpages.deleteAccount.warning")}
            </p>
            </div>
          </div>

          <div className="space-y-5">
            <div>
              <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                {t("auth.password")}
              </Label>
              <GlassInput
                type={showPassword ? "text" : "password"}
                size="lg"
                clearable={false}
                value={password}
                onValueChange={(value) => setPassword(value)}
                placeholder={t("auth.passwordPlaceholder")}
                className="mt-2 w-full"
                inputClassName="font-medium"
                end={
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="text-black/55 transition-colors hover:text-neutral-900"
                  >
                    {showPassword ? <EyeOff className="size-5" /> : <Eye className="size-5" />}
                  </button>
                }
              />
            </div>

            <div>
              <Label className="ml-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                {t("auth.confirmPassword")}
              </Label>
              <GlassInput
                type="password"
                size="lg"
                clearable={false}
                value={confirmPassword}
                onValueChange={(value) => setConfirmPassword(value)}
                placeholder={t("auth.confirmPasswordPlaceholder")}
                className="mt-2 w-full"
                inputClassName="font-medium"
              />
            </div>

            <GlassSlideToConfirm
              size="lg"
              disabled={loading || !password || !confirmPassword}
              onConfirm={handleRequestDeletion}
              pendingLabel={t("common.loading")}
              successLabel={t("common.success")}
              resetAfter={1600}
              fillClassName="bg-destructive text-white"
              className="mt-2 w-full"
            >
              {t("subpages.deleteAccount.confirmButton")}
            </GlassSlideToConfirm>
          </div>
        </div>
      )}
    </div>
  );
}
