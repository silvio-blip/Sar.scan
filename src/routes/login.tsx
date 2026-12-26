import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import React, { useEffect, useState, type FormEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { signInWithProvider, type SocialProvider } from "@/lib/oauth";
import { GoogleSignInButton } from "@/components/google-sign-in-button";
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

function MicrosoftIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5" aria-hidden="true">
      <rect x="2" y="2" width="9.5" height="9.5" fill="#F25022" />
      <rect x="12.5" y="2" width="9.5" height="9.5" fill="#7FBA00" />
      <rect x="2" y="12.5" width="9.5" height="9.5" fill="#00A4EF" />
      <rect x="12.5" y="12.5" width="9.5" height="9.5" fill="#FFB900" />
    </svg>
  );
}

// Página inicial/login (Zerox, 2026-12-25; adaptada da referência de
// boas-vindas que ele enviou, sem copiar texto nem gráfico):
// fundo preto com o planeta na metade superior e o meio livre; título
// grande + subtítulo pequeno centrados no terço inferior; botões pill
// de largura total empilhados (branco e-mail, escuros Google/Microsoft);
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
  const [socialLoading, setSocialLoading] = useState<SocialProvider | null>(null);

  useEffect(() => {
    if (!authLoading && user) nav({ to: "/" });
  }, [user, authLoading, nav]);

  // Vídeos do mascote em chunks separados (base primeiro, reações
  // depois), só se o overlay de loading existir (entrada sem login).
  useEffect(() => {
    if (!document.getElementById("sar-loading")) return;
    let alive = true;
    const setVideos = (videos: Record<string, string>) => {
      const w = window as unknown as { __sarSetMascotVideos?: (v: Record<string, string>) => void };
      w.__sarSetMascotVideos?.(videos);
    };
    import("@/lib/mascote-loading-mp4")
      .then((m) => { if (alive) setVideos({ base: m.default }); })
      .catch(() => { /* água/label continuam */ });
    import("@/lib/mascote-reactions-mp4")
      .then((m) => { if (alive) setVideos(m.default); })
      .catch(() => { /* sem reações, loop base continua */ });
    return () => { alive = false; };
  }, []);

  // Loading do mascote/água (index.html, só entrada sem login): só sai
  // quando há certeza de que está tudo pronto — auth resolvida sem
  // utilizador, fontes prontas e vídeo do planeta já a poder tocar.
  // A água então sobe até ao topo e mistura para esta tela.
  useEffect(() => {
    if (authLoading || user) return;
    let alive = true;
    const started = Date.now();
    const check = async () => {
      try { await document.fonts?.ready; } catch { /* segue */ }
      const tick = () => {
        if (!alive) return;
        const planet = document.querySelector<HTMLVideoElement>("[data-planet-video]");
        const planetReady = !planet || planet.readyState >= 3;
        if (planetReady || Date.now() - started > 7000) {
          window.dispatchEvent(new Event("sar-login-ready"));
          return;
        }
        setTimeout(tick, 120);
      };
      tick();
    };
    check();
    return () => { alive = false; };
  }, [authLoading, user]);

  // Entrar é pressionar e arrastar (mesmo GlassSlideToConfirm partilhado
  // do criar conta). Falha de validação/login lança erro: o thumb volta.
  const signIn = async () => {
    if (!email.trim() || !password) {
      toast.error(t("common.error"));
      throw new Error("missing-fields");
    }
    setLoading(true);
    try {
      const { error } = await supabase.auth.signInWithPassword({ email: email.trim(), password });
      if (error) {
        toast.error(error.message);
        throw error;
      }
      toast.success(t("auth.welcomeBack"));
      nav({ to: "/" });
    } finally {
      setLoading(false);
    }
  };

  // Enter nos campos continua a entrar, como antes.
  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    await signIn().catch(() => {});
  };

  const onSocial = async (provider: SocialProvider) => {
    setSocialLoading(provider);
    try {
      const result = await signInWithProvider(provider);
      // Google web direto (GIS): sessão sem redirect, o efeito acima
      // navega. Cancelado: fica na página. Redirect: a página sai.
      if (result !== "redirect") setSocialLoading(null);
    } catch (err: any) {
      toast.error(err?.message || t("common.error"));
      setSocialLoading(null);
    }
  };

  return (
    <AuthElastic pullRefresh={false}>
      {/* Planeta na metade superior, a desvanecer para o preto do meio */}
      <motion.div
        aria-hidden="true"
        initial={{ opacity: 0, scale: 1.08 }}
        animate={{ opacity: 1, scale: 1 }}
        transition={{ duration: 0.228, ease: [0.22, 1, 0.36, 1] }}
        className="pointer-events-none absolute inset-x-0 top-0 h-[64dvh]"
      >
        <PlanetBackground />
      </motion.div>

      <motion.main
        initial="hidden"
        animate="show"
        variants={{ hidden: {}, show: { transition: { staggerChildren: 0.05, delayChildren: 0.05 } } }}
        className={`relative z-10 mx-auto flex min-h-full w-full max-w-md flex-col items-center px-6 pt-[max(1.25rem,env(safe-area-inset-top))] ${ACTIONS_BOTTOM}`}
      >
        {/* Planeta e meio livres: nada aqui */}
        <div className="min-h-[34dvh] flex-1" />

        {/* Título grande + subtítulo pequeno, no terço inferior */}
        <header className="mb-9 text-center">
          <motion.div
            initial={{ opacity: 0, y: 12, scale: 0.9 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            transition={{ duration: 0.222, ease: [0.22, 1, 0.36, 1] }}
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
                transition={{ duration: 0.22, delay: 0.03 + i * 0.04, ease: [0.22, 1, 0.36, 1] }}
              >
                {ch === " " ? "\u00A0" : ch}
              </motion.span>
            ))}
          </h1>
          <motion.p
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.224, delay: 0.34, ease: [0.22, 1, 0.36, 1] }}
            className="mt-3 text-sm font-medium text-white/55"
          >
            {t("auth.loginTitle")}
          </motion.p>
        </header>

        {/* Só dois botões principais: Google e Microsoft.
            "Continuar com e-mail" é apenas texto clicável, abaixo deles. */}
        <div className="flex w-full max-w-sm flex-col items-center">
          <motion.div initial={{ opacity: 0, y: 26 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.224, delay: 0.4, ease: [0.22, 1, 0.36, 1] }} className="w-full">
            <GoogleSignInButton label={t("auth.continueWithGoogle")} onError={(m) => toast.error(m)} />
          </motion.div>

          <motion.button
            type="button"
            initial={{ opacity: 0, y: 26 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.224, delay: 0.44, ease: [0.22, 1, 0.36, 1] }}
            onClick={() => onSocial("azure")}
            disabled={socialLoading !== null}
            className="mt-3 flex h-[52px] w-full items-center justify-center gap-2.5 rounded-full bg-[#1c1c1e] text-[15px] font-semibold text-white transition active:scale-[0.98] disabled:opacity-60"
          >
            {socialLoading === "azure" ? (
              <Loader2 className="size-5 animate-spin" />
            ) : (
              <MicrosoftIcon />
            )}
            {t("auth.continueWithMicrosoft")}
          </motion.button>

          <motion.button
            type="button"
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.224, delay: 0.48, ease: [0.22, 1, 0.36, 1] }}
            onClick={() => setEmailOpen((v) => !v)}
            aria-expanded={emailOpen}
            className="mt-5 text-sm font-semibold text-white/70 underline-offset-4 transition hover:text-white hover:underline"
          >
            {t("auth.continueWithEmail")}
          </motion.button>

          <AnimatePresence initial={false}>
            {emailOpen && (
              <motion.form
                key="email-form"
                initial={{ height: 0, opacity: 0 }}
                animate={{ height: "auto", opacity: 1 }}
                exit={{ height: 0, opacity: 0 }}
                transition={{ duration: 0.22, ease: "easeOut" }}
                onSubmit={onSubmit}
                className="w-full overflow-hidden"
              >
                <div className="space-y-3 pt-4">
                  <label className="flex items-center gap-3 rounded-2xl border border-white/15 bg-white/10 px-4 py-3.5 focus-within:border-white/40">
                    <Mail className="size-4.5 shrink-0 text-white/50" />
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder={t("auth.emailPlaceholder")}
                      className="w-full min-w-0 bg-transparent text-sm font-medium text-white outline-none placeholder:text-white/40"
                    />
                  </label>
                  <label className="flex items-center gap-3 rounded-2xl border border-white/15 bg-white/10 px-4 py-3.5 focus-within:border-white/40">
                    <Lock className="size-4.5 shrink-0 text-white/50" />
                    <input
                      type={show ? "text" : "password"}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={t("auth.passwordPlaceholder")}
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
                  </label>
                  <div className="flex items-center justify-between px-1 text-xs">
                    <Link to="/forgot-password" className="font-semibold text-white/60 hover:text-white">
                      {t("auth.forgotPasswordLink")}
                    </Link>
                    <Link to="/signup" className="font-semibold text-white/60 hover:text-white">
                      {t("auth.createAccount")}
                    </Link>
                  </div>
                  <GlassSlideToConfirm
                    size="lg"
                    disabled={loading || socialLoading !== null}
                    onConfirm={signIn}
                    pendingLabel={t("common.loading")}
                    successLabel={t("auth.welcomeBack")}
                    fillClassName="bg-emerald-500 text-white"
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
            transition={{ duration: 0.224, delay: 0.52, ease: "easeOut" }}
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
      </motion.main>
    </AuthElastic>
  );
}
