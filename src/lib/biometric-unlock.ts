// Desbloqueio biométrico local (só app instalada): camada por cima da
// sessão existente — não mexe no login nem na conta. O prompt é o
// BiometricPrompt nativo do Android (digital ou PIN/palavra-passe do
// dispositivo); a app nunca vê nem guarda dados biométricos.
export const BIOMETRIC_ASKED_KEY = "sar_biometric_unlock_asked";
export const BIOMETRIC_ENABLED_KEY = "sar_biometric_unlock_enabled";

export function biometricUnlockAsked(): boolean {
  try { return localStorage.getItem(BIOMETRIC_ASKED_KEY) === "1"; } catch { return true; }
}
export function biometricUnlockEnabled(): boolean {
  try { return localStorage.getItem(BIOMETRIC_ENABLED_KEY) === "1"; } catch { return false; }
}
export function setBiometricUnlock(enabled: boolean) {
  try {
    localStorage.setItem(BIOMETRIC_ASKED_KEY, "1");
    localStorage.setItem(BIOMETRIC_ENABLED_KEY, enabled ? "1" : "0");
  } catch { /* sem storage: não bloqueia a app */ }
}

/** Prompt nativo de desbloqueio. true = confirmado. */
export async function confirmBiometricUnlock(): Promise<boolean> {
  const { confirmWithDeviceCredential } = await import("./device-sync");
  return (await confirmWithDeviceCredential("Desbloquear Sar Scan")) === true;
}

// Interruptor único de desbloqueio biométrico, reutilizado em Editar
// Perfil e em Perfil → Segurança (mesma fonte de estado, sem duplicar).
// Ligar E desligar confirmam com o prompt nativo na hora: ninguém
// desliga a proteção de outra pessoa sem a digital/PIN dela.
import { useCallback, useEffect, useState } from "react";

export function useBiometricUnlockToggle() {
  const [native, setNative] = useState<boolean | null>(null);
  const [available, setAvailable] = useState<boolean | null>(null);
  const [on, setOn] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      const { isNativeApp, getNativeDeviceCapabilities } = await import("./device-sync");
      if (!isNativeApp()) { setNative(false); setAvailable(false); return; }
      setNative(true);
      setOn(biometricUnlockEnabled());
      const caps = await getNativeDeviceCapabilities();
      setAvailable(caps?.biometricAvailable === true);
    })();
  }, []);

  const toggle = useCallback(async () => {
    if (busy || !native || !available) return;
    setBusy(true);
    setMsg(null);
    const ok = await confirmBiometricUnlock();
    setBusy(false);
    if (!ok) {
      setMsg("Não confirmado — o interruptor ficou como estava. Tenta outra vez.");
      return;
    }
    const next = !biometricUnlockEnabled();
    setBiometricUnlock(next);
    setOn(next);
  }, [busy, native, available]);

  return { native, available, on, busy, msg, toggle };
}
