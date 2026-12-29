import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import React, { useState, useEffect, useRef, type FormEvent } from "react";
import { supabase } from "@/integrations/supabase/client";
import { Loader2, Mail, Lock, KeyRound, Eye, EyeOff, CheckCircle } from "lucide-react";
import { toast } from "@/lib/toast";
import { motion, AnimatePresence } from "motion/react";
import { AuthElastic } from "@/components/auth-elastic";
import { PlanetBackground } from "@/components/planet-background";

export const Route = createFileRoute("/reset-password")({ component: ResetPage });

// Mesma família visual da página inicial/login (Zerox, 2026-12-25):
// fundo preto, planeta na metade superior a desvanecer para preto,
// "Sar Scan" escrito letra a letra slow, elementos a encaixar um a um,
// campos escuros translúcidos e botão principal pill. Só apresentação:
// os 2 passos, o código de 15 caracteres e as chamadas à Edge Function
// ficam exatamente como estavam.
const EASE: [number, number, number, number] = [0.22, 1, 0.36, 1];

function ResetPage() {
  const nav = useNavigate();
  const [email, setEmail] = useState("");
  const [isEmailLocked, setIsEmailLocked] = useState(false);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState<1 | 2>(1);
  const codeRefs = useRef<Array<HTMLInputElement | null>>([]);
  const autoTried = useRef("");

  // O código novo usa só letras maiúsculas e números sem ambiguidades.
  // Normalizar aqui também aceita códigos antigos colados com espaços,
  // hífens ou minúsculas, sem alterar os símbolos que eles possam ter.
  const normalizeCode = (value: string) =>
    value.replace(/[\s-]/g, "").toUpperCase();

  const applyCodeAt = (start: number, rawValue: string) => {
    let incoming = normalizeCode(rawValue);
    if (!incoming) return;
    // Se colarem texto à volta do código, fica só o código de 15.
    if (incoming.length === 15) start = 0;
    if (incoming.length > 15) {
      incoming = incoming.match(/[A-Z0-9!@#$%^&*]{15}/)?.[0] ?? incoming.slice(0, 15);
      start = 0;
    }
    const chars = normalizeCode(code).padEnd(15, " ").split("");
    for (let offset = 0; offset < incoming.length && start + offset < 15; offset += 1) {
      chars[start + offset] = incoming[offset];
    }
    const nextCode = chars.join("").replace(/\s+$/, "");
    setCode(nextCode);
    codeRefs.current[Math.min(start + incoming.length, 14)]?.focus();
  };

  useEffect(() => {
    const savedEmail = sessionStorage.getItem("reset_email");
    if (savedEmail) {
      setEmail(savedEmail);
      setIsEmailLocked(true);
    }
  }, []);

  const onVerifyCode = async (e?: FormEvent) => {
    e?.preventDefault();
    if (normalizeCode(code).length !== 15) {
      toast.error("O código de segurança precisa ter exatamente 15 caracteres.");
      return;
    }

    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("password-reset", {
        body: {
          action: "verify",
          email: email.trim(),
          code: normalizeCode(code),
        },
      });

      if (error || (data && !data.success)) {
        toast.error(error?.message || data?.error || "Código inválido ou expirado.");
        setLoading(false);
        return;
      }

      toast.success("Código de segurança validado com sucesso!");
      setStep(2);
    } catch (err: any) {
      toast.error(err.message || "Erro ao conectar com o servidor.");
    } finally {
      setLoading(false);
    }
  };

  // Código completo (digitado ou colado): valida sozinho, uma vez por código.
  useEffect(() => {
    if (step === 1 && normalizeCode(code).length === 15 && email && !loading && autoTried.current !== normalizeCode(code)) {
      autoTried.current = normalizeCode(code);
      void onVerifyCode();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [code, email, step]);

  const onResetPassword = async (e: FormEvent) => {
    e.preventDefault();
    if (password !== confirm) {
      toast.error("As senhas não coincidem!");
      return;
    }
    if (password.length < 6) {
      toast.error("A nova senha precisa ter pelo menos 6 caracteres.");
      return;
    }

    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("password-reset", {
        body: {
          action: "confirm",
          email: email.trim(),
          code: normalizeCode(code),
          password: password,
        },
      });

      if (error || (data && !data.success)) {
        toast.error(error?.message || data?.error || "Erro ao redefinir a senha.");
        setLoading(false);
        return;
      }

      toast.success("Senha atualizada com sucesso!");
      sessionStorage.removeItem("reset_email");
      sessionStorage.removeItem("reset_code");

      setTimeout(() => {
        nav({ to: "/login" });
      }, 1200);
    } catch (err: any) {
      toast.error(err.message || "Erro ao conectar com o servidor.");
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
        transition={{ duration: 0.228, ease: EASE }}
        className="pointer-events-none absolute inset-x-0 top-0 h-[64dvh]"
      >
        <PlanetBackground />
      </motion.div>

      <main className="relative z-10 mx-auto flex min-h-full w-full max-w-md flex-col items-center px-6 pt-[max(1.25rem,env(safe-area-inset-top))] pb-[max(1.25rem,env(safe-area-inset-bottom))]">
        {/* Planeta e meio livres */}
        <div className="min-h-[22dvh] flex-1" />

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
                initial={{ opacity: 0, y: 12, rotate: -3 }}
                animate={{ opacity: 1, y: 0, rotate: 0 }}
                transition={{ duration: 0.22, delay: 0.03 + i * 0.04, ease: EASE }}
              >
                {ch === " " ? "\u00A0" : ch}
              </motion.span>
            ))}
          </h1>
          <motion.div
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.224, delay: 0.34, ease: EASE }}
          >
            <h2 className="mt-4 text-lg font-bold tracking-tight">
              {step === 1 ? "Inserir Código" : "Nova Senha"}
            </h2>
            <p className="mt-1 text-sm font-medium text-white/55">
              {step === 1
                ? "Digite o código de recuperação enviado ao seu e-mail."
                : "Selecione uma senha segura de acesso."}
            </p>
            <p className="mt-3 text-[10px] font-bold uppercase tracking-[0.2em] text-white/35">
              Verificação de Identidade
            </p>
          </motion.div>
        </header>

        <div className="w-full max-w-sm">
          <AnimatePresence mode="wait">
            {step === 1 ? (
              <motion.form
                key="step-code"
                initial={{ opacity: 0, y: 24 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -12 }}
                transition={{ duration: 0.222, delay: 0.4, ease: EASE }}
                onSubmit={onVerifyCode}
                className="space-y-3"
              >
                <label
                  className={`flex items-center gap-3 rounded-2xl border px-4 py-3.5 ${
                    isEmailLocked
                      ? "cursor-not-allowed border-white/10 bg-white/5 opacity-70"
                      : "border-white/15 bg-white/10 focus-within:border-white/40"
                  }`}
                >
                  <Mail className="size-4.5 shrink-0 text-white/50" />
                  <input
                    type="email"
                    required
                    readOnly={isEmailLocked}
                    autoComplete="email"
                    value={email}
                    onChange={(e) => !isEmailLocked && setEmail(e.target.value)}
                    placeholder="Ex: joao@gmail.com"
                    aria-label="E-mail do Utilizador"
                    className={`w-full min-w-0 bg-transparent text-sm font-medium text-white outline-none placeholder:text-white/40 ${
                      isEmailLocked ? "cursor-not-allowed text-white/60" : ""
                    }`}
                  />
                </label>

                {/* Código 15 dígitos: UMA só linha responsiva, blocos
                    achatados, 5 grupos de 3 — nunca fileiras. Avança
                    sozinho, backspace volta, colar distribui. */}
                <div className="flex flex-nowrap items-center gap-2" role="group" aria-label="Código de recuperação">
                  {[0, 1, 2, 3, 4].map((group) => (
                    <div key={group} className="flex min-w-0 flex-1 gap-1">
                      {[0, 1, 2].map((j) => {
                        const i = group * 3 + j;
                        return (
                          <input
                            key={i}
                            ref={(el) => { codeRefs.current[i] = el; }}
                            type="text"
                            inputMode="text"
                            autoCapitalize="characters"
                            autoComplete={i === 0 ? "one-time-code" : "off"}
                            value={code[i] ?? ""}
                            aria-label={`Código de recuperação, posição ${i + 1} de 15`}
                            onFocus={(e) => e.currentTarget.select()}
                            onChange={(e) => {
                              const raw = e.target.value;
                              if (!raw) {
                                const chars = normalizeCode(code).padEnd(15, " ").split("");
                                chars[i] = " ";
                                setCode(chars.join("").replace(/\s+$/, ""));
                                return;
                              }
                              // Digitar, colar ou preenchimento automático:
                              // distribui todos os caracteres pelas caixas.
                              applyCodeAt(i, raw);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Backspace" && !code[i] && i > 0) {
                                e.preventDefault();
                                const chars = code.padEnd(15, " ").split("");
                                chars[i - 1] = " ";
                                setCode(chars.join("").replace(/\s+$/, ""));
                                codeRefs.current[i - 1]?.focus();
                              }
                              if (e.key === "ArrowLeft" && i > 0) codeRefs.current[i - 1]?.focus();
                              if (e.key === "ArrowRight" && i < 14) codeRefs.current[i + 1]?.focus();
                            }}
                            onPaste={(e) => {
                              e.preventDefault();
                              applyCodeAt(i, e.clipboardData.getData("text"));
                            }}
                            className={`h-9 min-w-0 flex-1 rounded-md border px-0 text-center font-mono text-sm font-bold uppercase text-white outline-none transition focus:border-white/60 ${code[i] ? "border-white/35 bg-white/15" : "border-white/15 bg-white/10"}`}
                          />
                        );
                      })}
                    </div>
                  ))}
                </div>

                <button
                  type="submit"
                  disabled={loading}
                  className="flex h-[52px] w-full items-center justify-center gap-2.5 rounded-full bg-white text-[15px] font-semibold text-black transition active:scale-[0.98] disabled:opacity-60"
                >
                  {loading ? (
                    <Loader2 className="size-5 animate-spin" />
                  ) : (
                    <>
                      <KeyRound className="size-4.5" />
                      Validar Código
                    </>
                  )}
                </button>
              </motion.form>
            ) : (
              <motion.form
                key="step-password"
                initial={{ opacity: 0, y: 24 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -12 }}
                transition={{ duration: 0.222, ease: EASE }}
                onSubmit={onResetPassword}
                className="space-y-3"
              >
                <label className="flex items-center gap-3 rounded-2xl border border-white/15 bg-white/10 px-4 py-3.5 focus-within:border-white/40">
                  <Lock className="size-4.5 shrink-0 text-white/50" />
                  <input
                    type={show ? "text" : "password"}
                    required
                    autoComplete="new-password"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Mínimo 6 caracteres"
                    aria-label="Nova Senha"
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

                <label className="flex items-center gap-3 rounded-2xl border border-white/15 bg-white/10 px-4 py-3.5 focus-within:border-white/40">
                  <Lock className="size-4.5 shrink-0 text-white/50" />
                  <input
                    type={show ? "text" : "password"}
                    required
                    autoComplete="new-password"
                    value={confirm}
                    onChange={(e) => setConfirm(e.target.value)}
                    placeholder="Repita a nova senha"
                    aria-label="Confirmar Nova Senha"
                    className="w-full min-w-0 bg-transparent text-sm font-medium text-white outline-none placeholder:text-white/40"
                  />
                </label>

                <button
                  type="submit"
                  disabled={loading}
                  className="flex h-[52px] w-full items-center justify-center gap-2.5 rounded-full bg-white text-[15px] font-semibold text-black transition active:scale-[0.98] disabled:opacity-60"
                >
                  {loading ? (
                    <Loader2 className="size-5 animate-spin" />
                  ) : (
                    <>
                      <CheckCircle className="size-4.5" />
                      Salvar Nova Senha
                    </>
                  )}
                </button>
              </motion.form>
            )}
          </AnimatePresence>

          {/* Reenvio do código, discreto, no fundo */}
          {step === 1 && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              transition={{ duration: 0.224, delay: 0.48, ease: "easeOut" }}
              className="mt-7 flex flex-col items-center gap-1.5 text-center"
            >
              <p className="text-[11px] font-medium text-white/45">
                Não recebeu o código? Verifique sua caixa de spam ou tente reenviar.
              </p>
              <Link
                to="/forgot-password"
                className="text-sm font-semibold text-white/70 underline-offset-4 transition hover:text-white hover:underline"
              >
                Pedir novo código
              </Link>
            </motion.div>
          )}
        </div>
      </main>
    </AuthElastic>
  );
}
