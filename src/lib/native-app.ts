// Deteção ÚNICA de app nativa instalada (APK/iOS), reutilizada em todo
// o lado — NFC, biometria, chamadas, push, câmara, login, pagamentos.
// Regra do Zerox: nada de deteções duplicadas por secção.
//
// Oficial: Capacitor.isNativePlatform() do @capacitor/core importado.
// Fallback seguro: o global window.Capacitor injetado pela ponte nativa
// (mesmas verificações), para o caso de o bundle arrancar antes de o
// módulo registar a plataforma. PWA standalone/display-mode e userAgent
// NÃO contam: PWA é browser, sem NFC/biometria/chamadas nativas.
import { Capacitor } from "@capacitor/core";

export function isNativeApp(): boolean {
  try {
    if (Capacitor.isNativePlatform()) return true;
    const platform = Capacitor.getPlatform();
    if (platform === "android" || platform === "ios") return true;
  } catch {
    /* cai para o global */
  }
  try {
    const cap = (
      window as unknown as {
        Capacitor?: {
          isNativePlatform?: () => boolean;
          getPlatform?: () => string;
          platform?: string;
        };
      }
    ).Capacitor;
    if (cap?.isNativePlatform?.()) return true;
    const p = cap?.getPlatform?.() ?? cap?.platform;
    if (p === "android" || p === "ios") return true;
  } catch {
    /* web */
  }
  return false;
}
