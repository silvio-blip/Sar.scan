// Primeira entrada na app instalada: bloquinho a perguntar se quer
// desbloquear com biometria. Se aceitar, cada abertura pede a
// confirmação nativa (digital ou PIN/palavra-passe do dispositivo)
// por cima da sessão — login/conta intactos. Recusar não bloqueia
// nada; dá para ligar/desligar depois em Perfil → Segurança.
// Web nunca pede (só app nativa instalada).
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Fingerprint, ShieldCheck } from "lucide-react";
import {
  biometricUnlockAsked,
  biometricUnlockEnabled,
  confirmBiometricUnlock,
  setBiometricUnlock,
} from "@/lib/biometric-unlock";

export function BiometricLock() {
  const [ask, setAsk] = useState(false);
  const [locked, setLocked] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const startedRef = useRef(false);

  const unlock = async () => {
    if (busy) return;
    setBusy(true);
    const ok = await confirmBiometricUnlock();
    setBusy(false);
    if (ok) { setLocked(false); setMsg(null); }
    else setMsg("Não confirmado — toca para tentar outra vez.");
  };

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    void (async () => {
      const { isNativeApp, getNativeDeviceCapabilities } = await import("@/lib/device-sync");
      if (!isNativeApp()) return;
      const caps = await getNativeDeviceCapabilities();
      // Sem biometria/PIN utilizável: não perguntar nem bloquear.
      // Não marca como perguntado — se um dia ativar, pergunta então.
      if (!caps?.biometricAvailable) return;
      if (biometricUnlockEnabled()) {
        setLocked(true);
        // Prompt nativo logo ao abrir.
        setBusy(true);
        const ok = await confirmBiometricUnlock();
        setBusy(false);
        if (ok) setLocked(false);
        else setMsg("Confirma com a tua digital ou PIN para entrar.");
      } else if (!biometricUnlockAsked()) {
        setTimeout(() => setAsk(true), 700);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const accept = async () => {
    if (busy) return;
    setBusy(true);
    // Confirmar já uma vez: só liga se o prompt funcionar neste telemóvel.
    const ok = await confirmBiometricUnlock();
    setBusy(false);
    if (ok) {
      setBiometricUnlock(true);
      setAsk(false);
    } else {
      setMsg("Não confirmado — tenta outra vez ou toca em Agora não.");
    }
  };
  const decline = () => {
    setBiometricUnlock(false);
    setAsk(false);
  };

  return (
    <AnimatePresence>
      {(ask || locked) && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          role="dialog"
          aria-modal="true"
          data-no-elastic
          className="fixed inset-0 z-[96] flex h-[100dvh] w-[100dvw] items-end justify-center bg-black/40 sm:items-center"
        >
          <motion.div
            initial={{ y: 40, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            exit={{ y: "100%", opacity: 0 }}
            className="w-full max-w-[440px] rounded-t-[28px] bg-white px-5 pb-[calc(var(--safe-bottom,0px)+20px)] pt-5 text-center text-black sm:rounded-[28px]"
          >
            <span className="mx-auto mb-3 flex size-16 items-center justify-center rounded-full bg-[#dcfce7]">
              <Fingerprint className="size-9 text-[#166534]" strokeWidth={1.6} />
            </span>
            {locked ? (
              <>
                <p className="text-lg font-bold tracking-tight">Sar Scan bloqueado</p>
                <p className="mt-1 flex items-start justify-center gap-2 text-sm leading-snug text-black/55">
                  <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[#16a34a]" strokeWidth={1.8} />
                  Confirma com a tua digital ou o PIN/palavra-passe do telemóvel para entrar.
                </p>
                <button
                  onClick={() => void unlock()}
                  disabled={busy}
                  className="pressable mx-auto mt-5 flex items-center gap-2 rounded-full bg-[#22c55e] px-6 py-3 font-bold text-white disabled:opacity-60"
                >
                  <Fingerprint className="size-5" strokeWidth={1.8} />
                  {busy ? "A pedir a tua digital…" : "Desbloquear"}
                </button>
              </>
            ) : (
              <>
                <p className="text-lg font-bold tracking-tight">Desbloquear com biometria?</p>
                <p className="mt-1 text-sm leading-snug text-black/55">
                  Sempre que abrires a aplicação, pedimos a tua digital (ou o
                  PIN do telemóvel) antes de entrar. Podes desligar depois em
                  Perfil → Segurança.
                </p>
                <button
                  onClick={() => void accept()}
                  disabled={busy}
                  className="pressable mx-auto mt-5 flex items-center gap-2 rounded-full bg-[#22c55e] px-6 py-3 font-bold text-white disabled:opacity-60"
                >
                  <Fingerprint className="size-5" strokeWidth={1.8} />
                  {busy ? "A pedir a tua digital…" : "Usar biometria"}
                </button>
                <button
                  onClick={decline}
                  className="pressable mx-auto mt-2 block rounded-full bg-black/[0.05] px-6 py-2.5 font-bold text-black"
                >
                  Agora não
                </button>
              </>
            )}
            {msg && (
              <p className="mt-4 rounded-2xl bg-black/[0.05] px-4 py-3 text-sm leading-snug text-black/65">
                {msg}
              </p>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
