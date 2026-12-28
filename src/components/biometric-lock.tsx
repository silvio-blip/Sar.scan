// Primeira entrada na app instalada: bloquinho a perguntar se quer
// desbloquear com biometria. Se aceitar, cada abertura pede a
// confirmação nativa (digital ou PIN/palavra-passe do dispositivo)
// por cima da sessão — login/conta intactos. Recusar não bloqueia
// nada; dá para ligar/desligar depois em Editar Perfil.
// Web nunca pede (só app nativa instalada).
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Fingerprint, ShieldCheck } from "lucide-react";
import {
  biometricReasonMessage,
  biometricUnlockAsked,
  biometricUnlockEnabled,
  setBiometricUnlock,
} from "@/lib/biometric-unlock";

export function BiometricLock() {
  const [ask, setAsk] = useState(false);
  const [locked, setLocked] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const startedRef = useRef(false);
  const promptingRef = useRef(false);

  const askDetailed = async () => {
    promptingRef.current = true;
    try {
      const { confirmWithDeviceCredentialDetailed } = await import("@/lib/device-sync");
      return await confirmWithDeviceCredentialDetailed("Desbloquear Sar Scan");
    } finally {
      setTimeout(() => { promptingRef.current = false; }, 500);
    }
  };

  const unlock = async () => {
    if (busy) return;
    setBusy(true);
    const r = await askDetailed();
    setBusy(false);
    if (r.ok === true) { setLocked(false); setMsg(null); }
    else setMsg(biometricReasonMessage(r.reason));
  };

  useEffect(() => {
    if (startedRef.current) return;
    startedRef.current = true;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = async () => {
      const { isNativeApp, getNativeDeviceCapabilities } = await import("@/lib/device-sync");
      if (!isNativeApp() || !alive) return;
      let caps = null;
      for (let attempt = 0; attempt < 3 && alive; attempt++) {
        caps = await getNativeDeviceCapabilities();
        if (caps !== null) break;
        await new Promise((r) => setTimeout(r, 800));
      }
      if (!alive || !caps?.biometricAvailable) return;
      if (biometricUnlockEnabled()) {
        setLocked(true);
        setBusy(true);
        const r = await askDetailed();
        if (!alive) return;
        setBusy(false);
        if (r.ok === true) setLocked(false);
        else setMsg(biometricReasonMessage(r.reason));
      } else if (!biometricUnlockAsked()) {
        timer = setTimeout(() => { if (alive) setAsk(true); }, 700);
      }
    };
    void run();
    return () => {
      alive = false;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const accept = async () => {
    if (busy) return;
    setBusy(true);
    const r = await askDetailed();
    setBusy(false);
    if (r.ok === true) {
      setBiometricUnlock(true);
      setAsk(false);
    } else {
      setMsg(biometricReasonMessage(r.reason));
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
                  Editar Perfil.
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
