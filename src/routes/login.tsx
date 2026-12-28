import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import React, { useEffect, useRef, useState, type FormEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { GoogleSignInButton } from "@/components/google-sign-in-button";
import { getLastLoginMethod, saveLastLoginMethod } from "@/lib/last-login";
import { Loader2, Mail, Lock, Eye, EyeOff } from "lucide-react";
import { toast } from "@/lib/toast";
import { motion, AnimatePresence } from "motion/react";
import { useTranslation } from "@/lib/strings";
import { AuthElastic } from "@/components/auth-elastic";
import { PlanetBackground } from "@/components/planet-background";
import { SarLogoMark } from "@/components/sar-logo";
import { GlassSlideToConfirm } from "@/components/liquid-glass/glass-slide-to-confirm";

export const Route = createFileRoute("/login")({ component: LoginPage });

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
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

// Página inicial/login (Zerox, 2026-12-25; adaptada da referência de
// boas-vindas que ele enviou, sem copiar texto nem gráfico):
// fundo preto com o planeta na metade superior e o meio livre; título
// grande + subtítulo pequeno centrados no terço inferior; botões pill
// de largura total empilhados (branco e-mail, Google);
// termos/privacidade em texto minúsculo no fundo. Página bem limpa.
const ACTIONS_BOTTOM = "pb-[max(1.25rem,env(safe-area-inset-bottom))]";
function LoginPage() {
  const nav = useNavigate();
  const { user, loading: authLoading } = useAuth();
  const { t } = useTranslation();
  const [emailOpen, setEmailOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [lastMethod] = useState(getLastLoginMethod);
  const submittingRef = useRef(false);
  const navigatedForRef = useRef<string | null>(null);

  useEffect(() => {
    if (authLoading || !user) return;
    // Uma navegação por utilizador: o efeito re-corria a cada evento de
    // auth e empurrava /scanner outra vez (loop com os guards).
    if (navigatedForRef.current === user.id) return;
    navigatedForRef.current = user.id;
    nav({ to: "/scanner", replace: true });
  }, [user, authLoading, nav]);

  // Entrar é pressionar e arrastar (mesmo GlassSlideToConfirm partilhado
  // do criar conta). Falha de validação/login lança erro: o thumb volta.
  const signIn = async () => {
    if (!email.trim() || !password) {
      toast.error(t("common.error"));
      throw new Error("missing-fields");
    }
    if (submittingRef.current) throw new Error("in-flight");
    submittingRef.current = true;
    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) {
        toast.error(error.message);
        throw error;
      }
      saveLastLoginMethod("email");
      toast.success(t("auth.welcomeBack"));
      // Sem nav imediato: o efeito acima manda direto para o scanner.
    } finally {
      submittingRef.current = false;
      setLoading(false);
    }
  };

  // Enter nos campos continua a entrar, como antes.
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await signIn().catch(() => {});
  };


  // Sessão ainda a resolver: só planeta/preto, sem botões/título a
  // piscar e depois saltar para o scanner (parecia crash no login).
  if (authLoading) {
    return (
      <div className="relative h-dvh w-full overflow-hidden bg-black" aria-hidden="true">
        <div className="pointer-events-none absolute inset-x-0 top-0 h-[64dvh]">
          <PlanetBackground />
        </div>
      </div>
    );
  }

  return (
    <AuthElastic pullRefresh={false}>
      {/* Planeta na metade superior, a desvanecer para o preto do meio */}
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0, scale: 1.03 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }}
        style={{ willChange: "transform, opacity" }}
        className="pointer-events-none absolute inset-x-0 top-0 h-[64dvh]"
      >
        <PlanetBackground />
        {/* Brilho subtil verde-limão no horizonte do planeta */}
        <div className="pointer-events-none absolute inset-x-0 bottom-[14%] mx-auto h-px w-[72%] max-w-md bg-gradient-to-r from-transparent via-[#aeff00]/35 to-transparent blur-[1px]" />
      </motion.div>

      <motion.main
        initial="hidden"
        animate="show"
        variants={{ hidden: {}, show: { transition: { staggerChildren: 0.05, delayChildren: 0.05 } } }}
        className={`relative z-10 mx-auto flex min-h-full w-full max-w-md flex-col items-center px-6 pt-[max(1.25rem,env(safe-area-inset-top))] ${ACTIONS_BOTTOM}`}
      >
        {/* Planeta e meio livres: nada aqui */}
        <div className="min-h-[34dvh] flex-1" />

        {/* Logo com aura verde-limão + título grande + subtítulo, no terço inferior */}
        <header className="relative mb-9 flex flex-col items-center text-center">
          <div className="relative mb-4 flex items-center justify-center">
            <motion.div
              aria-hidden="true"
              initial={{ opacity: 0, scale: 0.7 }}
              animate={{ opacity: [0.45, 0.75, 0.45], scale: [0.95, 1.08, 0.95] }}
              transition={{ duration: 3.4, repeat: Infinity, ease: "easeInOut" }}
              className="pointer-events-none absolute size-36 rounded-full bg-[radial-gradient(circle,rgba(174,255,0,0.28)_0%,rgba(174,255,0,0.1)_42%,transparent_72%)]"
            />
            <motion.div
              initial={{ opacity: 0, y: 12, scale: 0.88 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              transition={{ duration: 0.28, ease: [0.22, 1, 0.36, 1] }}
              className="relative drop-shadow-[0_0_22px_rgba(174,255,0,0.45)]"
            >
              <SarLogoMark className="size-[clamp(2.9rem,13vw,3.85rem)]" />
            </motion.div>
          </div>

          <h1
            aria-label="Sar Scan"
            className="text-5xl font-extrabold leading-none tracking-tight text-white sm:text-6xl"
            style={{ fontFamily: "'Plus Jakarta Sans', 'Montserrat', sans-serif" }}
          >
            {"Sar Scan".split("").map((ch, i) => (
              <motion.span
                key={i}
                aria-hidden="true"
                className="inline-block"
                initial={{ opacity: 0, y: 12, rotate: -3 }}
                animate={{ opacity: 1, y: 0, rotate: 0 }}
                transition={{ duration: 0.24, delay: 0.03 + i * 0.032, ease: [0.22, 1, 0.36, 1] }}
              >
                {ch === " " ? "\u00A0" : ch}
              </motion.span>
            ))}
          </h1>

          <motion.div
            aria-hidden="true"
            initial={{ scaleX: 0, opacity: 0 }}
            animate={{ scaleX: 1, opacity: 1 }}
            transition={{ duration: 0.35, delay: 0.28, ease: [0.22, 1, 0.36, 1] }}
            className="mt-3.5 h-[2px] w-10 rounded-full bg-[#aeff00] shadow-[0_0_12px_rgba(174,255,0,0.7)]"
          />

          <motion.p
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, delay: 0.32, ease: [0.22, 1, 0.36, 1] }}
            className="mt-3 max-w-[260px] text-sm font-medium leading-relaxed text-white/62"
          >
            {t("auth.loginTitle")}
          </motion.p>
        </header>

        {/* Botão principal: Google + opção discreta para e-mail */}
        <div className="flex w-full max-w-sm flex-col items-center">
          <motion.div
            initial={{ opacity: 0, y: 22 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.26, delay: 0.38, ease: [0.22, 1, 0.36, 1] }}
            className="w-full"
          >
            <GoogleSignInButton label={t("auth.continueWithGoogle")} onError={(m) => toast.error(m)} lastUsedLabel={lastMethod === "google" ? t("auth.lastLogin") : undefined} />
          </motion.div>

          <motion.button
            type="button"
            initial={{ opacity: 0, y: 14 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.24, delay: 0.45, ease: [0.22, 1, 0.36, 1] }}
            onClick={() => setEmailOpen((v) => !v)}
            aria-expanded={emailOpen}
            className="relative mt-4 inline-flex items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-5 py-2 text-sm font-semibold text-white/75 transition hover:border-[#aeff00]/45 hover:bg-white/[0.08] hover:text-white active:scale-[0.98]"
          >
            {lastMethod === "email" && (
              <span className="pointer-events-none absolute -top-2.5 right-2 rounded-full bg-[#aeff00] px-2 py-0.5 text-[10px] font-bold text-[#0e1600] shadow">{t("auth.lastLogin")}</span>
            )}
            <Mail className="size-3.5 text-[#aeff00]" />
            <span>{t("auth.continueWithEmail")}</span>
          </motion.button>

          <AnimatePresence initial={false}>
            {emailOpen && (
              <motion.form
                key="email-form"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                onSubmit={onSubmit}
                className="w-full overflow-hidden"
              >
                <div className="mt-4 space-y-3 rounded-[28px] border border-white/12 bg-black/55 p-4 backdrop-blur-xl shadow-[0_24px_60px_rgba(0,0,0,0.48)]">
                  <label className="flex items-center gap-3 rounded-2xl border border-white/14 bg-white/[0.07] px-4 py-3.5 transition focus-within:border-[#aeff00]/70 focus-within:bg-white/[0.1] focus-within:ring-2 focus-within:ring-[#aeff00]/20">
                    <Mail className="size-4.5 shrink-0 text-white/45" />
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t("auth.emailPlaceholder")}
                      className="w-full min-w-0 bg-transparent text-sm font-medium text-white outline-none placeholder:text-white/38"
                    />
                  </label>
                  <label className="flex items-center gap-3 rounded-2xl border border-white/14 bg-white/[0.07] px-4 py-3.5 transition focus-within:border-[#aeff00]/70 focus-within:bg-white/[0.1] focus-within:ring-2 focus-within:ring-[#aeff00]/20">
                    <Lock className="size-4.5 shrink-0 text-white/45" />
                    <input
                      type={show ? "text" : "password"}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t("auth.passwordPlaceholder")}
                      className="w-full min-w-0 bg-transparent text-sm font-medium text-white outline-none placeholder:text-white/38"
                    />
                    <button
                      type="button"
                      onClick={() => setShow(!show)}
                      aria-label={show ? "Ocultar senha" : "Mostrar senha"}
                      className="shrink-0 text-white/50 transition hover:text-[#aeff00]"
                    >
                      {show ? <EyeOff className="size-4.5" /> : <Eye className="size-4.5" />}
                    </button>
                  </label>
                  <div className="flex items-center justify-between px-1 pt-0.5 text-xs">
                    <Link
                      to="/forgot-password"
                      className="font-semibold text-white/60 transition hover:text-white"
                    >
                      {t("auth.forgotPasswordLink")}
                    </Link>
                    <Link
                      to="/signup"
                      className="font-bold text-[#aeff00] transition hover:text-[#c8ff45]"
                    >
                      {t("auth.createAccount")}
                    </Link>
                  </div>
                  <GlassSlideToConfirm
                    size="lg"
                    disabled={loading}
                    onConfirm={signIn}
                    pendingLabel={t("common.loading")}
                    successLabel={t("auth.welcomeBack")}
                    fillClassName="bg-[#aeff00] text-[#0e1600]"
                    className="w-full"
                  >
                    {t("auth.slideLogin")}
                  </GlassSlideToConfirm>
                </div>
              </motion.form>
            )}
          </AnimatePresence>

          {/* Termos e privacidade em texto minúsculo, no fundo */}
          <motion.p
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ duration: 0.24, delay: 0.5, ease: "easeOut" }}
            className="mt-7 max-w-[280px] text-center text-[10px] leading-relaxed text-white/38"
          >
            {t("auth.termsAgreement")}{" "}
            <Link to="/termos" className="underline underline-offset-2 hover:text-[#aeff00]/90">
              {t("auth.termsOnly")}
            </Link>{" "}
            ·{" "}
            <Link to="/politica" className="underline underline-offset-2 hover:text-[#aeff00]/90">
              {t("auth.privacyOnly")}
            </Link>
          </motion.p>
        </div>
      </motion.main>
    </AuthElastic>
  );
}
