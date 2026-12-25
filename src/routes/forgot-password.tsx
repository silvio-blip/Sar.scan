import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import React, { useState, type FormEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Loader2, Mail, ArrowLeft, Send } from "lucide-react";
import { toast } from "@/lib/toast";
import { motion } from "motion/react";
import { useTranslation } from "@/lib/strings";
import { AuthElastic } from "@/components/auth-elastic";
import { LanguageSelector } from "@/components/language-selector";

export const Route = createFileRoute("/forgot-password")({ component: ForgotPage });

// Mesma família visual da página inicial/login (Zerox, 2026-12-25):
// fundo preto, planeta na metade superior a desvanecer para preto,
// "Sar Scan" escrito letra a letra slow, elementos a encaixar um a um,
// campo escuro translúcido e botão principal pill. Só apresentação:
// a chamada à Edge Function e a navegação ficam exatamente como estavam.
const PLANET_IMAGE = "/assets/planet-login.svg";
const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

function ForgotPage() {
  const nav = useNavigate();
  const { t } = useTranslation();
  const [email, setEmail] = useState("");
  const [loading, setLoading] = useState(false);

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setLoading(true);

    try {
      // Invoke custom Supabase Edge Function
      const { data, error } = await supabase.functions.invoke("password-reset", {
        body: { action: "request", email: email.trim() },
      });

      if (error || (data && !data.success)) {
        toast.error(error?.message || data?.error || t("common.error"));
        setLoading(false);
        return;
      }

      // Save email locally to auto-fill the confirm page
      sessionStorage.setItem("reset_email", email.trim());

      // O código só chega por e-mail; nunca é devolvido na resposta.
      sessionStorage.removeItem("reset_code");
      toast.success(t("auth.sendResetEmail"));

      // Delay navigation slightly for a polished feel
      setTimeout(() => {
        nav({ to: "/reset-password" });
      }, 1500);
    } catch (err: any) {
      toast.error(err.message || t("common.error"));
    } finally {
      setLoading(false);
    }
  };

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
        <img
          src={PLANET_IMAGE}
          fetchPriority="high"
          decoding="async"
          alt=""
          className="h-full w-full object-cover"
          style={{ objectPosition: "center top" }}
        />
        <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-black" />
      </motion.div>

      <main className="relative z-10 mx-auto flex min-h-full w-full max-w-md flex-col items-center px-6 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        <motion.div
          initial={{ opacity: 0, y: -8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.55, delay: 0.05, ease: EASE }}
          className="flex w-full items-center justify-between"
        >
          <Link
            to="/login"
            className="inline-flex items-center gap-2 text-sm font-semibold text-white/70 transition hover:text-white"
          >
            <ArrowLeft className="size-4" />
            {t("auth.backToLogin")}
          </Link>
          <LanguageSelector variant="compact" />
        </motion.div>

        {/* Planeta e meio livres */}
        <div className="min-h-[28dvh] flex-1" />

        {/* Título escrito à mão, letra a letra, slow */}
        <header className="mb-8 text-center">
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
            <h2 className="mt-4 text-lg font-bold tracking-tight">
              {t("auth.resetPasswordTitle")}
            </h2>
            <p className="mx-auto mt-1 max-w-xs text-sm font-medium text-white/55">
              {t("auth.resetPasswordSubtitle")}
            </p>
          </motion.div>
        </header>

        <form onSubmit={onSubmit} className="flex w-full max-w-sm flex-col items-center">
          <motion.label
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.85, ease: EASE }}
            className="flex w-full items-center gap-3 rounded-2xl border border-white/15 bg-white/10 px-4 py-3.5 backdrop-blur-md focus-within:border-white/40"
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

          <motion.button
            type="submit"
            disabled={loading}
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.55, delay: 0.95, ease: EASE }}
            className="mt-3 flex h-[52px] w-full items-center justify-center gap-2.5 rounded-full bg-white text-[15px] font-semibold text-black transition active:scale-[0.98] disabled:opacity-60"
          >
            {loading ? (
              <Loader2 className="size-5 animate-spin" />
            ) : (
              <>
                <Send className="size-4" />
                {t("auth.sendResetEmail")}
              </>
            )}
          </motion.button>

          {/* Termos e privacidade em texto minúsculo, no fundo */}
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.55, delay: 1.0, ease: "easeOut" }}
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
        </form>
      </main>
    </AuthElastic>
  );
}
