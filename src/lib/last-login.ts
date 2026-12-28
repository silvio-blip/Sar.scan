// Último método de login usado neste dispositivo (Zerox): só o
// método (google/email), nunca nome/email/foto. Atualiza a cada
// login com sucesso; o indicador aparece junto da opção certa.
export type LastLoginMethod = "google" | "email";
const KEY = "sar-last-login-method";
export function getLastLoginMethod(): LastLoginMethod | null {
  try {
    const v = localStorage.getItem(KEY);
    return v === "google" || v === "email" ? v : null;
  } catch { return null; }
}
export function saveLastLoginMethod(m: LastLoginMethod) {
  try { localStorage.setItem(KEY, m); } catch {}
}
