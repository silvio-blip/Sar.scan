import { useCallback, useEffect, useRef, useState } from "react";
import { App as CapacitorApp } from "@capacitor/app";
import { Fingerprint, Loader2, LogOut } from "lucide-react";
import { useAuth } from "@/lib/auth-context";
import { useCall } from "@/lib/CallContext";
import { isNativeApp } from "@/lib/native-app";
import {
  BIOMETRIC_LOCK_EVENT,
  authenticateBiometric,
  getBiometricLockState,
  setBiometricLockEnabled,
} from "@/lib/biometric-lock";
import { GlassButton } from "@/components/liquid-glass/glass-button";

const RELOCK_AFTER_MS = 3_000;
const PROMPT_COOLDOWN_MS = 1_200;

/**
 * Ecrã global de bloqueio biométrico (impressão digital / credencial do sistema).
 * - Fica abaixo do overlay de chamadas (z-[110] < z-[120]) para nunca bloquear
 *   chamadas recebidas ou ativas com o ecrã bloqueado.
 * - Ignora pausas causadas pelo próprio diálogo nativo de biometria para evitar
 *   loops de re-bloqueio.
 */
export function BiometricLockGate() {
  const { user, loading, signOut } = useAuth();
  const { status: callStatus } = useCall();
  const [enabled, setEnabled] = useState(false);
  const [locked, setLocked] = useState(false);
  const [unlocking, setUnlocking] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [signingOut, setSigningOut] = useState(false);

  const initializedUidRef = useRef<string | null>(null);
  const bgAtRef = useRef<number | null>(null);
  const promptInFlightRef = useRef(false);
  const promptCooldownUntilRef = useRef(0);
  const enabledRef = useRef(false);
  const lockedRef = useRef(false);
  const callActiveRef = useRef(false);

  const callActive =
    callStatus.type === "ringing" ||
    callStatus.type === "calling" ||
    callStatus.type === "connected";

  enabledRef.current = enabled;
  lockedRef.current = locked;
  callActiveRef.current = callActive;

  const tryUnlock = useCallback(async () => {
    if (promptInFlightRef.current || !lockedRef.current || callActiveRef.current) return;
    promptInFlightRef.current = true;
    setUnlocking(true);
    setErrorMsg(null);
    try {
      const res = await authenticateBiometric({
        title: "Desbloquear Sar Scan",
        subtitle: "Confirma a tua impressão digital para entrar na app",
      });
      if (res.success) {
        setLocked(false);
        setErrorMsg(null);
      } else if (!res.cancelled && res.error) {
        setErrorMsg(res.error);
      }
    } finally {
      promptInFlightRef.current = false;
      promptCooldownUntilRef.current = Date.now() + PROMPT_COOLDOWN_MS;
      bgAtRef.current = null;
      setUnlocking(false);
    }
  }, []);

  // Carregar preferência nativa quando a sessão fica pronta ou muda de conta.
  useEffect(() => {
    if (!isNativeApp() || loading) return;
    if (!user?.id) {
      setEnabled(false);
      setLocked(false);
      setErrorMsg(null);
      initializedUidRef.current = null;
      return;
    }

    let cancelled = false;
    void getBiometricLockState().then((st) => {
      if (cancelled) return;
      const isActive = st.enabled && st.userId === user.id;
      setEnabled(isActive);
      if (initializedUidRef.current !== user.id) {
        initializedUidRef.current = user.id;
        setLocked(isActive);
        setErrorMsg(null);
      } else if (!isActive) {
        setLocked(false);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [user?.id, loading]);

  // Sincronizar alterações feitas no Perfil.
  useEffect(() => {
    if (!user?.id) return;
    const onChanged = (e: Event) => {
      const detail = (e as CustomEvent<{ enabled?: boolean; userId?: string }>).detail;
      const isActive = !!detail?.enabled && detail?.userId === user.id;
      setEnabled(isActive);
      if (!isActive) {
        setLocked(false);
        setErrorMsg(null);
      }
    };
    window.addEventListener(BIOMETRIC_LOCK_EVENT, onChanged);
    return () => window.removeEventListener(BIOMETRIC_LOCK_EVENT, onChanged);
  }, [user?.id]);

  // Re-bloquear quando a app volta do fundo após mais de 3 segundos.
  useEffect(() => {
    if (!isNativeApp() || !user?.id) return;

    const markBackground = () => {
      if (!enabledRef.current || promptInFlightRef.current) return;
      if (Date.now() < promptCooldownUntilRef.current) return;
      if (bgAtRef.current == null) bgAtRef.current = Date.now();
    };

    const markForeground = () => {
      if (!enabledRef.current || promptInFlightRef.current) return;
      if (Date.now() < promptCooldownUntilRef.current) {
        bgAtRef.current = null;
        return;
      }
      const awaySince = bgAtRef.current;
      bgAtRef.current = null;
      if (awaySince && Date.now() - awaySince >= RELOCK_AFTER_MS) {
        setLocked(true);
        setErrorMsg(null);
      }
    };

    const sub = CapacitorApp.addListener("appStateChange", ({ isActive }) => {
      if (isActive) markForeground();
      else markBackground();
    });

    const onVisibility = () => {
      if (document.visibilityState === "hidden") markBackground();
      else if (document.visibilityState === "visible") markForeground();
    };
    document.addEventListener("visibilitychange", onVisibility);

    return () => {
      void sub.then((l) => l.remove());
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [user?.id]);

  // Disparar o pedido biométrico automaticamente ao bloquear (exceto em chamadas).
  useEffect(() => {
    if (!locked || !enabled || callActive || !user?.id) return;
    const t = window.setTimeout(() => {
      void tryUnlock();
    }, 260);
    return () => window.clearTimeout(t);
  }, [locked, enabled, callActive, user?.id, tryUnlock]);

  if (!isNativeApp() || !user || !enabled || !locked) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Sar Scan bloqueado"
      data-no-elastic
      className="fixed inset-0 z-[110] flex flex-col items-center justify-between bg-background px-6 pb-[max(28px,env(safe-area-inset-bottom,28px))] pt-[max(56px,env(safe-area-inset-top,56px))] text-center select-none"
    >
      <div className="flex flex-col items-center">
        <div className="mb-5 flex size-20 items-center justify-center rounded-[28px] bg-black text-[#aeff00] shadow-[0_18px_40px_rgba(0,0,0,0.16)]">
          <Fingerprint className="size-10" strokeWidth={1.7} />
        </div>
        <h1 className="text-2xl font-bold tracking-tight text-black">App bloqueada</h1>
        <p className="mt-2 max-w-[280px] text-sm leading-relaxed text-black/55">
          Confirma a tua impressão digital para aceder às tuas conversas e dados no Sar Scan.
        </p>
        {errorMsg && (
          <p role="alert" className="mt-4 max-w-[290px] rounded-2xl bg-destructive/10 px-4 py-2.5 text-xs font-medium text-destructive">
            {errorMsg}
          </p>
        )}
      </div>

      <div className="w-full max-w-[340px] space-y-3">
        <GlassButton
          size="lg"
          disabled={unlocking || signingOut}
          icon={
            unlocking ? (
              <Loader2 className="size-5 animate-spin" />
            ) : (
              <Fingerprint className="size-5" />
            )
          }
          iconPosition="start"
          className="w-full bg-black text-base font-semibold text-white"
          style={{ height: 54 }}
          onClick={() => void tryUnlock()}
        >
          Desbloquear com impressão digital
        </GlassButton>

        <GlassButton
          size="lg"
          disabled={signingOut || unlocking}
          icon={
            signingOut ? (
              <Loader2 className="size-4 animate-spin" />
            ) : (
              <LogOut className="size-4" />
            )
          }
          iconPosition="start"
          className="w-full text-sm font-medium text-black/65"
          style={{ height: 48 }}
          onClick={async () => {
            setSigningOut(true);
            await setBiometricLockEnabled(false, "");
            await signOut();
          }}
        >
          Sair da conta
        </GlassButton>
      </div>
    </div>
  );
}
