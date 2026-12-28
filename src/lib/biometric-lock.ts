import { nativeCallPlugin } from "./native-call";
import { isNativeApp } from "./native-app";

export const BIOMETRIC_LOCK_EVENT = "sar:biometric-lock-changed";

export type BiometricAvailability = {
  available: boolean;
  hasDeviceCredential: boolean;
  reason: string;
};

export async function checkBiometricAvailable(): Promise<BiometricAvailability> {
  if (!isNativeApp()) {
    return { available: false, hasDeviceCredential: false, reason: "web" };
  }
  const plugin = nativeCallPlugin();
  if (!plugin?.checkBiometricAvailable) {
    return { available: false, hasDeviceCredential: false, reason: "unsupported" };
  }
  try {
    const r = await plugin.checkBiometricAvailable();
    return {
      available: !!r?.available,
      hasDeviceCredential: !!r?.hasDeviceCredential,
      reason: r?.reason || "unavailable",
    };
  } catch {
    return { available: false, hasDeviceCredential: false, reason: "error" };
  }
}

export async function getBiometricLockState(): Promise<{ enabled: boolean; userId: string }> {
  if (!isNativeApp()) return { enabled: false, userId: "" };
  const plugin = nativeCallPlugin();
  if (!plugin?.getBiometricLockState) return { enabled: false, userId: "" };
  try {
    const r = await plugin.getBiometricLockState();
    return { enabled: !!r?.enabled, userId: r?.userId || "" };
  } catch {
    return { enabled: false, userId: "" };
  }
}

export async function setBiometricLockEnabled(enabled: boolean, userId: string): Promise<boolean> {
  if (!isNativeApp()) return false;
  const plugin = nativeCallPlugin();
  if (!plugin?.setBiometricLockEnabled) return false;
  try {
    await plugin.setBiometricLockEnabled({ enabled, userId: enabled ? userId : "" });
    window.dispatchEvent(
      new CustomEvent(BIOMETRIC_LOCK_EVENT, { detail: { enabled, userId: enabled ? userId : "" } }),
    );
    return true;
  } catch {
    return false;
  }
}

export async function authenticateBiometric(opts?: {
  title?: string;
  subtitle?: string;
  allowDeviceCredential?: boolean;
}): Promise<{ success: boolean; cancelled?: boolean; error?: string }> {
  if (!isNativeApp()) return { success: false, error: "Disponível apenas na aplicação Android." };
  const plugin = nativeCallPlugin();
  if (!plugin?.authenticateBiometric) {
    return { success: false, error: "Atualiza o APK para ativar o desbloqueio por impressão digital." };
  }
  try {
    const r = await plugin.authenticateBiometric({
      title: opts?.title ?? "Desbloquear Sar Scan",
      subtitle: opts?.subtitle ?? "Confirma a tua impressão digital para continuar",
      allowDeviceCredential: opts?.allowDeviceCredential ?? true,
    });
    return {
      success: !!r?.success,
      cancelled: !!r?.cancelled,
      error: r?.error,
    };
  } catch {
    return { success: false, error: "Falha ao autenticar impressão digital." };
  }
}
