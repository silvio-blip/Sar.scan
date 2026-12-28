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
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("sar-biometric-changed", { detail: enabled }));
    }
  } catch { /* sem storage: não bloqueia a app */ }
}

/** Prompt nativo de desbloqueio. true = confirmado. */
export async function confirmBiometricUnlock(): Promise<boolean> {
  const { confirmWithDeviceCredential } = await import("./device-sync");
  return (await confirmWithDeviceCredential("Desbloquear Sar Scan")) === true;
}

/** Razão exata (código nativo) -> mensagem visível com o que fazer. */
export function biometricReasonMessage(reason: string): string {
  if (reason === "web") return "Só na aplicação instalada: abre a app do telemóvel para ativar.";
  if (reason === "plugin-nao-implementado")
    return "Esta versão instalada da app não tem o módulo nativo da digital. Atualiza a app (recompila com o código mais recente) e tenta outra vez.";
  if (reason.startsWith("plugin-"))
    return "A parte nativa da digital não está registada nesta instalação. Recompila e instala a app outra vez com o script atual.";
  if (reason === "timeout" || reason === "timeout-nativo")
    return "O pedido da digital não respondeu a tempo. Toca outra vez; se repetir, recompila e instala a app.";
  if (reason.startsWith("canAuthenticate=")) {
    const code = reason.split("=")[1];
    // 11 = sem digital/rosto registado; 12 = sem hardware; 1 = indisponível
    if (code === "11" || code === "12")
      return "Este telemóvel não tem digital/rosto registado nem PIN ativo. Ativa o bloqueio de ecrã (PIN/palavra-passe) e a digital nas definições do telemóvel, depois toca outra vez.";
    return `A biometria está indisponível neste telemóvel (código ${code}). Verifica o bloqueio de ecrã nas definições e toca outra vez.`;
  }
  if (reason.startsWith("prompt-erro=")) {
    const rest = reason.slice("prompt-erro=".length);
    const code = rest.split(":")[0];
    if (code === "10" || code === "13") return "Cancelaste o pedido da digital — o interruptor ficou como estava.";
    if (code === "7" || code === "9")
      return "Demasiadas tentativas da digital. Espera um pouco ou usa o PIN/palavra-passe do telemóvel.";
    return `O sistema recusou o pedido da digital (${rest}). Toca outra vez.`;
  }
  if (reason === "sem-atividade") return "A janela da app não estava pronta. Toca outra vez.";
  if (reason === "sem-bloqueio-ecra")
    return "Este telemóvel não tem bloqueio de ecrã ativo. Ativa um PIN/palavra-passe nas definições e toca outra vez.";
  if (reason.startsWith("excecao:"))
    return `Erro ao pedir a digital: ${reason.slice("excecao:".length)}. Toca outra vez; se repetir, recompila e instala a app.`;
  return "Não confirmado — o interruptor ficou como estava. Tenta outra vez.";
}

// Interruptor único de desbloqueio biométrico, reutilizado em Editar
// Perfil e em Perfil → Segurança (mesma fonte de estado, sem duplicar).
// Ligar E desligar confirmam com o prompt nativo na hora: ninguém
// desliga a proteção de outra pessoa sem a digital/PIN dela.
import { useCallback, useEffect, useRef, useState } from "react";
import { isNativeApp as isNativeAppSync } from "./native-app";
import { toast } from "./toast";

export function useBiometricUnlockToggle() {
  // Deteção nativa SÍNCRONA e direta (native-app.ts): antes vinha de um
  // import dinâmico de device-sync.ts e o estado ficava preso em
  // "a verificar" (null) — interruptor desativado, sem erro, sem nada
  // acontecer ao tocar (captura do Zerox, 2026-12-28).
  const [native] = useState<boolean>(() => {
    try { return isNativeAppSync(); } catch { return false; }
  });
  const [available, setAvailable] = useState<boolean | null>(null);
  const [on, setOn] = useState(() => biometricUnlockEnabled());
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const lastBusyToastRef = useRef(0);

  useEffect(() => {
    if (!native) { setAvailable(false); return; }
    let alive = true;
    const refreshCaps = async () => {
      try {
        const { getNativeDeviceCapabilities } = await import("./device-sync");
        const caps = await getNativeDeviceCapabilities();
        if (!alive) return;
        // null = não deu para confirmar: NÃO bloqueia o interruptor,
        // tocar tenta o prompt na mesma e mostra a razão exata.
        setAvailable(caps ? caps.biometricAvailable === true : null);
      } catch {
        if (alive) setAvailable(null);
      }
    };
    const onChanged = (e: Event) => {
      const next = (e as CustomEvent<boolean>).detail;
      setOn(typeof next === "boolean" ? next : biometricUnlockEnabled());
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void refreshCaps();
    };
    void refreshCaps();
    window.addEventListener("sar-biometric-changed", onChanged);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onVisible);
    return () => {
      alive = false;
      window.removeEventListener("sar-biometric-changed", onChanged);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onVisible);
    };
  }, [native]);

  const toggle = useCallback(async () => {
    if (busy) {
      const now = Date.now();
      if (now - lastBusyToastRef.current > 2500) {
        lastBusyToastRef.current = now;
        toast.info("Já estamos a aguardar a confirmação da digital ou palavra-passe.");
      }
      return;
    }
    if (!native) {
      const text = biometricReasonMessage("web");
      setMsg(text);
      toast.info(text);
      return;
    }
    setBusy(true);
    setMsg(null);
    try {
      const { confirmWithDeviceCredentialDetailed } = await import("./device-sync");
      const r = await confirmWithDeviceCredentialDetailed("Desbloquear Sar Scan");
      if (r.ok !== true) {
        const text = biometricReasonMessage(r.reason);
        setMsg(text);
        if (r.reason.startsWith("prompt-erro=10:") || r.reason.startsWith("prompt-erro=13:")) {
          toast.info(text);
        } else {
          toast.error(text);
        }
        return;
      }
      const next = !biometricUnlockEnabled();
      setBiometricUnlock(next);
      setOn(next);
      setAvailable(true);
      toast.success(next ? "Desbloqueio com biometria ativado." : "Desbloqueio com biometria desativado.");
    } catch (e) {
      const text = biometricReasonMessage(`excecao:${e instanceof Error ? e.message : String(e)}`);
      setMsg(text);
      toast.error(text);
    } finally {
      setBusy(false);
    }
  }, [busy, native]);

  return { native, available, on, busy, msg, toggle };
}
