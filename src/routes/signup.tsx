import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import React, { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { signInWithProvider, type SocialProvider } from "@/lib/oauth";
import { Loader2, Mail, Lock, User, Eye, EyeOff } from "lucide-react";
import { toast } from "@/lib/toast";
import { motion } from "motion/react";
import { useTranslation } from "@/lib/strings";
import { AuthElastic } from "@/components/auth-elastic";
import { PlanetBackground } from "@/components/planet-background";
import { SarLogoMark } from "@/components/sar-logo";
import { GlassSlideToConfirm } from "@/components/liquid-glass/glass-slide-to-confirm";

export const Route = createFileRoute("/signup")({ component: SignupPage });

// Mesma família visual da página inicial/login (Zerox, 2026-12-25):
// fundo preto, planeta na metade superior a desvanecer para preto,
// "Sar Scan" escrito letra a letra rápida, elementos a encaixar um a um,
// campos escuros translúcidos e botão principal pill. Só apresentação:
// campos, validações e chamadas Supabase ficam exatamente como estavam.
function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-6" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.9c2.3-2.1 3.7-5.2 3.7-8.8z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.4 1.2-4.2 1.2-3.2 0-5.9-2.1-6.8-5l-3.9 3C3.3 21.3 7.3 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.2 14.4c-.2-.7-.4-1.5-.4-2.4s.1-1.7.4-2.4l-3.9-3C.5 8.2 0 10 0 12s.5 3.8 1.3 5.4l3.9-3z"
      />
      <path
        fill="#EA4335"
        d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.3 0 3.3 2.7 1.3 6.6l3.9 3c.9-2.8 3.6-4.9 6.8-4.9z"
      />
    </svg>
  );
}

function MicrosoftIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-6" aria-hidden="true">
      <rect x="2" y="2" width="9.5" height="9.5" fill="#F25022" />
      <rect x="12.5" y="2" width="9.5" height="9.5" fill="#7FBA00" />
      <rect x="2" y="12.5" width="9.5" height="9.5" fill="#00A4EF" />
      <rect x="12.5" y="12.5" width="9.5" height="9.5" fill="#FFB900" />
    </svg>
  );
}

const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

function SignupPage() {
  const nav = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const { t } = useTranslation();
  const [nome, setNome] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [socialLoading, setSocialLoading] = useState<SocialProvider | null>(null);

  const onSocial = async (provider: SocialProvider) => {
    setSocialLoading(provider);
    try {
      const result = await signInWithProvider(provider);
      if (result !== "redirect") setSocialLoading(null);
    } catch (err: any) {
      toast.error(err?.message || t("common.error"));
      setSocialLoading(null);
    }
  };

  const createAccount = async () => {
    if (!nome.trim() || !email.trim()) {
      toast.error(t("common.error"));
      throw new Error("missing-fields");
    }
    if (!acceptedTerms) {
      toast.error(t("auth.acceptTermsRequired"));
      throw new Error("terms");
    }
    if (password.length < 6) {
      toast.error(t("auth.passwordTooShort"));
      throw new Error("password");
    }
    setLoading(true);
    try {
      const { data, error } = await supabase.auth.signUp({
        email: email.trim(),
        password,
        options: { data: { nome: nome.trim() } },
      });
      if (error) {
        toast.error(error.message);
        throw error;
      }
      if (data?.user) {
        try {
          await supabase.from("profiles").upsert({
            id: data.user.id,
            nome: nome.trim(),
            email: email.trim(),
            onboarding_done: false,
            updated_at: new Date().toISOString(),
          });
        } catch (err) {
          console.error("Erro ao sincronizar nome do perfil:", err);
        }
      }
      toast.success(t("auth.accountCreated"));
      // Sem sessão = confirmação por e-mail pendente: não manda para o
      // quiz, que devolveria ao login. Com sessão, quiz -> inicial.
      if (data?.session) nav({ to: "/onboarding" });
      else nav({ to: "/login" });
    } finally {
      setLoading(false);
    }
  };

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await createAccount().catch(() => {});
  };

  useEffect(() => {
    if (!authLoading && user) nav({ to: "/" });
  }, [user, authLoading, nav]);

  return (
    <AuthElastic>
      {/* Planeta na metade superior, a desvanecer para o preto do meio */}
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0, scale: 1.08 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 1.0, ease: EASE }}
        className="pointer-events-none absolute inset-x-0 top-0 h-[64dvh]"
      >
        <PlanetBackground />
      </motion.div>

      <main className="relative z-10 mx-auto flex min-h-full w-full max-w-md flex-col items-center px-6 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {/* Planeta e meio livres */}
        <div className="min-h-[16dvh] flex-1" />

        {/* Título escrito à mão, letra a letra, rápida */}
        <header className="mb-7 text-center">
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            className="mb-4 flex justify-center"
          >
            <SarLogoMark className="size-14" />
          </motion.div>
          <h1
            aria-label="Sar Scan"
            className="text-5xl font-extrabold leading-none tracking-tight sm:text-6xl"
            style={{ fontFamily: "'Plus Jakarta Sans', 'Montserrat', sans-serif" }}
          >
            {"Sar Scan".split("").map((ch, i) => (
              <motion.span
                key={i}
                aria-hidden="true"
                className="inline-block"
                initial={{ opacity: 0, y: 14, rotate: -4, clipPath: "inset(0 100% 0 0)" }}
                animate={{ opacity: 1, y: 0, rotate: 0, clipPath: "inset(0 0% 0 0)" }}
                transition={{ duration: 0.45, delay: 0.03 + i * 0.06, ease: EASE }}
              >
                {ch === " " ? "\u00A0" : ch}
              </motion.span>
            ))}
          </h1>
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.7, ease: EASE }}
          >
            <h2 className="mt-4 text-lg font-bold tracking-tight">{t("auth.signUpTitle")}</h2>
            <p className="mt-1 text-sm font-medium text-white/55">{t("auth.signUpSubtitle")}</p>
          </motion.div>
        </header>

        <div className="flex w-full max-w-sm flex-col items-center">
          <form onSubmit={onSubmit} className="w-full space-y-3">
            <motion.label
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.9, ease: EASE }}
              className="flex items-center gap-3 rounded-2xl border border-white/15 bg-white/10 px-4 py-3.5 backdrop-blur-md focus-within:border-white/40"
            >
              <User className="size-4.5 shrink-0 text-white/50" />
              <input
                type="text"
                required
                autoComplete="name"
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                placeholder={t("auth.namePlaceholder")}
                aria-label={t("auth.name")}
                className="w-full min-w-0 bg-transparent text-sm font-medium text-white outline-none placeholder:text-white/40"
              />
            </motion.label>

            <motion.label
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 0.95, ease: EASE }}
              className="flex items-center gap-3 rounded-2xl border border-white/15 bg-white/10 px-4 py-3.5 backdrop-blur-md focus-within:border-white/40"
            >
              <Mail className="size-4.5 shrink-0 text-white/50" />
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder={t("auth.emailPlaceholder")}
                aria-label={t("auth.email")}
                className="w-full min-w-0 bg-transparent text-sm font-medium text-white outline-none placeholder:text-white/40"
              />
            </motion.label>

            <motion.label
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 1.0, ease: EASE }}
              className="flex items-center gap-3 rounded-2xl border border-white/15 bg-white/10 px-4 py-3.5 backdrop-blur-md focus-within:border-white/40"
            >
              <Lock className="size-4.5 shrink-0 text-white/50" />
              <input
                type={show ? "text" : "password"}
                required
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={t("auth.passwordPlaceholder")}
                aria-label={t("auth.password")}
                className="w-full min-w-0 bg-transparent text-sm font-medium text-white outline-none placeholder:text-white/40"
              />
              <button
                type="button"
                onClick={() => setShow(!show)}
                aria-label={show ? "Ocultar senha" : "Mostrar senha"}
                className="shrink-0 text-white/50 transition hover:text-white"
              >
                {show ? <EyeOff className="size-4.5" /> : <Eye className="size-4.5" />}
              </button>
            </motion.label>

            {/* Aceitação dos termos */}
            <motion.div
              initial={{ opacity: 0, y: 16 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 1.05, ease: EASE }}
              className="px-1 pt-1"
            >
              <label className="flex cursor-pointer select-none items-start gap-3">
                <input
                  type="checkbox"
                  required
                  checked={acceptedTerms}
                  onChange={(e) => setAcceptedTerms(e.target.checked)}
                  className="mt-0.5 size-4 shrink-0 cursor-pointer rounded-md accent-emerald-400"
                />
                <span className="text-[11px] font-medium leading-relaxed text-white/55">
                  {t("auth.termsAgreement")}{" "}
                  <Link
                    to="/direitos-privacidade"
                    className="font-bold text-white/85 underline-offset-2 transition hover:text-white hover:underline"
                  >
                    {t("auth.termsLink")}
                  </Link>
                  .
                </span>
              </label>
            </motion.div>

            <motion.div
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.55, delay: 1.1, ease: EASE }}
            >
              <GlassSlideToConfirm
                size="lg"
                disabled={loading || socialLoading !== null}
                onConfirm={createAccount}
                pendingLabel={t("common.loading")}
                successLabel={t("auth.accountCreated")}
                fillClassName="bg-emerald-500 text-white"
                className="w-full"
              >
                {t("auth.slideSignup")}
              </GlassSlideToConfirm>
            </motion.div>
          </form>

          {/* Provedores por baixo de tudo, iguais aos da login */}
          <motion.p
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 1.15, ease: EASE }}
            className="mt-6 text-xs font-medium text-white/40"
          >
            {t("auth.continueWith")}
          </motion.p>
          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 1.2, ease: EASE }}
            className="mt-4 flex items-center justify-center gap-4"
          >
            <button
              type="button"
              aria-label={t("auth.continueWithGoogle")}
              onClick={() => onSocial("google")}
              disabled={socialLoading !== null}
              className="flex size-14 items-center justify-center rounded-full bg-white transition active:scale-95 disabled:opacity-60"
            >
              {socialLoading === "google" ? <Loader2 className="size-6 animate-spin text-black" /> : <GoogleIcon />}
            </button>
            <button
              type="button"
              aria-label={t("auth.continueWithMicrosoft")}
              onClick={() => onSocial("azure")}
              disabled={socialLoading !== null}
              className="flex size-14 items-center justify-center rounded-full bg-[#1c1c1e] transition active:scale-95 disabled:opacity-60"
            >
              {socialLoading === "azure" ? <Loader2 className="size-6 animate-spin text-white" /> : <MicrosoftIcon />}
            </button>
          </motion.div>

          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.55, delay: 1.3, ease: "easeOut" }}
            className="mt-5"
          >
            <Link
              to="/login"
              className="text-sm font-semibold text-white/70 underline-offset-4 transition hover:text-white hover:underline"
            >
              {t("auth.tabLogin")}
            </Link>
          </motion.div>

          {/* Termos e privacidade em texto minúsculo, no fundo */}
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.55, delay: 1.35, ease: "easeOut" }}
            className="mt-7 max-w-[280px] text-center text-[10px] leading-relaxed text-white/35"
          >
            {t("auth.termsAgreement")}{" "}
            <Link to="/termos" className="underline underline-offset-2 hover:text-white/70">
              {t("auth.termsOnly")}
            </Link>{" "}
            ·{" "}
            <Link to="/politica" className="underline underline-offset-2 hover:text-white/70">
              {t("auth.privacyOnly")}
            </Link>
          </motion.p>
        </div>
      </main>
    </AuthElastic>
  );
}
