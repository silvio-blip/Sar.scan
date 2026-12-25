import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import React, { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Loader2, Mail, Lock, UserPlus, User, Eye, EyeOff } from "lucide-react";
import { toast } from "sonner";
import { motion } from "motion/react";
import { useTranslation } from "@/lib/strings";
import { LanguageSelector } from "@/components/language-selector";

export const Route = createFileRoute("/signup")({ component: SignupPage });

// Mesma família visual da página inicial/login (Zerox, 2026-12-25):
// fundo preto, planeta na metade superior a desvanecer para preto,
// "Sar Scan" escrito letra a letra slow, elementos a encaixar um a um,
// campos escuros translúcidos e botão principal pill. Só apresentação:
// campos, validações e chamadas Supabase ficam exatamente como estavam.
const PLANET_IMAGE = "/assets/planet-login.svg";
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

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!acceptedTerms) {
      toast.error(t("auth.acceptTermsRequired"));
      return;
    }
    if (password.length < 6) {
      toast.error(t("auth.passwordTooShort"));
      return;
    }

    setLoading(true);
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: {
        data: { nome },
      },
    });

    if (error) {
      setLoading(false);
      toast.error(error.message);
      return;
    }

    if (data?.user) {
      try {
        await supabase.from("profiles").upsert({
          id: data.user.id,
          nome,
          email,
          updated_at: new Date().toISOString(),
        });
      } catch (err) {
        console.error("Erro ao sincronizar nome do perfil:", err);
      }
    }

    setLoading(false);
    toast.success(t("auth.accountCreated"));
    nav({ to: "/onboarding" });
  };

  useEffect(() => {
    if (!authLoading && user) nav({ to: "/" });
  }, [user, authLoading, nav]);

  return (
    <div className="relative flex min-h-dvh w-full flex-col overflow-x-hidden bg-black text-white">
      {/* Planeta na metade superior, a desvanecer para o preto do meio */}
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0, scale: 1.08 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 2.4, ease: EASE }}
        className="pointer-events-none absolute inset-x-0 top-0 h-[64dvh]"
      >
        <img
          src={PLANET_IMAGE}
          alt=""
          className="h-full w-full object-cover"
          style={{ objectPosition: "center top" }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-black" />
      </motion.div>

      <main className="relative z-10 mx-auto flex min-h-dvh w-full max-w-md flex-col items-center px-6 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 1, delay: 0.2, ease: EASE }}
          className="flex w-full justify-end"
        >
          <LanguageSelector variant="compact" />
        </motion.div>

        {/* Planeta e meio livres */}
        <div className="min-h-[16dvh] flex-1" />

        {/* Título escrito à mão, letra a letra, slow */}
        <header className="mb-7 text-center">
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
                transition={{ duration: 0.9, delay: 0.5 + i * 0.22, ease: EASE }}
              >
                {ch === " " ? "\u00A0" : ch}
              </motion.span>
            ))}
          </h1>
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 1.1, delay: 2.4, ease: EASE }}
          >
            <h2 className="mt-4 text-lg font-bold tracking-tight">{t("auth.signUpTitle")}</h2>
            <p className="mt-1 text-sm font-medium text-white/55">{t("auth.signUpSubtitle")}</p>
          </motion.div>
        </header>

        <div className="flex w-full max-w-sm flex-col items-center">
          {/* Alternar entrar / criar conta */}
          <motion.div
            initial={{ opacity: 0, y: 22 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 1.1, delay: 2.65, ease: EASE }}
            className="mb-5 flex w-full max-w-xs gap-1 rounded-full border border-white/10 bg-white/10 p-1 backdrop-blur-md"
          >
            <Link
              to="/login"
              className="flex flex-1 items-center justify-center rounded-full py-2.5 text-center text-[11px] font-bold uppercase tracking-[0.1em] text-white/55 transition hover:text-white"
            >
              {t("auth.tabLogin")}
            </Link>
            <button
              type="button"
              className="flex-1 rounded-full bg-white py-2.5 text-[11px] font-bold uppercase tracking-[0.1em] text-black"
            >
              {t("auth.tabSignup")}
            </button>
          </motion.div>

          <form onSubmit={onSubmit} className="w-full space-y-3">
            <motion.label
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 1.1, delay: 2.9, ease: EASE }}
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
              transition={{ duration: 1.1, delay: 3.1, ease: EASE }}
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
              transition={{ duration: 1.1, delay: 3.3, ease: EASE }}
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
              transition={{ duration: 1.1, delay: 3.5, ease: EASE }}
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

            <motion.button
              type="submit"
              disabled={loading}
              initial={{ opacity: 0, y: 24 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 1.2, delay: 3.7, ease: EASE }}
              className="flex h-[52px] w-full items-center justify-center gap-2.5 rounded-full bg-white text-[15px] font-semibold text-black transition active:scale-[0.98] disabled:opacity-60"
            >
              {loading ? (
                <Loader2 className="size-5 animate-spin" />
              ) : (
                <>
                  <UserPlus className="size-4.5" />
                  {t("auth.signupButton")}
                </>
              )}
            </motion.button>
          </form>

          {/* Termos e privacidade em texto minúsculo, no fundo */}
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 1.2, delay: 4, ease: "easeOut" }}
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
    </div>
  );
}
