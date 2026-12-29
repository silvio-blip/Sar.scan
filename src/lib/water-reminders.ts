// Lembretes de água: estado real na BD (profiles) + agendamento local
// nativo em qualquer abertura da app (antes só agendava ao abrir o
// Perfil — quem não lá ia nunca tinha lembretes). Canal de importância
// máxima: dispara com a app aberta, em segundo plano ou fechada.
// O servidor (cron pg_cron -> /api/notifications/water-cron) é a rede
// de segurança FCM/Web Push; o nativo sabe se o local está agendado
// (setWaterLocalScheduled) e não duplica.
import { isNativeApp } from "./native-app";

export type WaterMode = "notification" | "alarm";
export interface WaterConfig {
  active: boolean;
  times: string[];
  timezone: string;
  /** notification = push; alarm = desperta o telemóvel (nativo). */
  mode: WaterMode;
}

const DEFAULT_TIMES = ["08:00", "11:00", "14:00", "17:00", "20:00"];
export const WATER_ID_BASE = 99990;
export const WATER_ID_MAX = 100019;

export function validTimes(v: unknown): string[] {
  if (!Array.isArray(v)) return [];
  return [...new Set(v.filter((t): t is string => typeof t === "string" && /^\d{1,2}:\d{2}$/.test(t))
    .map((t) => { const [h, m] = t.split(":").map(Number); return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`; }))]
    .sort();
}

export function localWaterConfig(): WaterConfig {
  let times = DEFAULT_TIMES;
  try {
    const saved = JSON.parse(localStorage.getItem("water_reminder_times") || "null");
    const v = validTimes(saved);
    if (v.length) times = v;
  } catch { /* fica o padrão */ }
  return {
    active: localStorage.getItem("water_reminder_active") === "true",
    mode: localStorage.getItem("water_reminder_mode") === "alarm" ? "alarm" : "notification",
    times,
    timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Lisbon",
  };
}

export function saveLocalWaterConfig(c: WaterConfig) {
  localStorage.setItem("water_reminder_active", c.active ? "true" : "false");
  localStorage.setItem("water_reminder_times", JSON.stringify(c.times));
  localStorage.setItem("water_reminder_mode", c.mode);
}

/** Estado real: BD primeiro (interruptor/horários Europe/Lisbon do
 * perfil), localStorage só como fallback offline. */
export async function loadWaterConfig(userId: string): Promise<WaterConfig> {
  const local = localWaterConfig();
  try {
    const { supabase } = await import("@/integrations/supabase/client");
    let { data, error } = await supabase
      .from("profiles")
      .select("water_reminder_active, water_reminder_times, water_reminder_timezone, water_reminder_mode")
      .eq("id", userId)
      .maybeSingle();
    if (error) { // BD ainda sem a coluna do modo: lê o resto, modo local
      ({ data, error } = await supabase
        .from("profiles")
        .select("water_reminder_active, water_reminder_times, water_reminder_timezone")
        .eq("id", userId)
        .maybeSingle());
    }
    if (error || !data) return local;
    const row = data as { water_reminder_active?: boolean; water_reminder_times?: unknown; water_reminder_timezone?: string; water_reminder_mode?: string };
    const cfg: WaterConfig = {
      active: row.water_reminder_active === true,
      mode: row.water_reminder_mode === "alarm" ? "alarm" : row.water_reminder_mode === "notification" ? "notification" : local.mode,
      times: validTimes(row.water_reminder_times).length ? validTimes(row.water_reminder_times) : local.times,
      timezone: row.water_reminder_timezone || local.timezone,
    };
    saveLocalWaterConfig(cfg);
    return cfg;
  } catch {
    return local;
  }
}

export async function saveWaterConfig(userId: string | null | undefined, c: WaterConfig) {
  saveLocalWaterConfig(c);
  if (!userId) return;
  try {
    const { supabase } = await import("@/integrations/supabase/client");
    const { error } = await supabase.from("profiles").update({
      water_reminder_active: c.active,
      water_reminder_times: c.times,
      water_reminder_timezone: c.timezone,
      water_reminder_mode: c.mode,
    } as never).eq("id", userId);
    if (error) await supabase.from("profiles").update({
      water_reminder_active: c.active,
      water_reminder_times: c.times,
      water_reminder_timezone: c.timezone,
    } as never).eq("id", userId);
  } catch { /* offline: local fica, BD sincroniza na próxima abertura */ }
}

async function setNativeFlag(scheduled: boolean, times: string[]) {
  try {
    const { nativeCallPlugin } = await import("./native-call");
    await nativeCallPlugin()?.setWaterLocalScheduled?.({ scheduled, times: times.join(",") });
    // Widget: próxima hora de lembrete (hoje ou amanhã 1ª).
    const now = new Date();
    const hm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
    const next = scheduled ? (times.find((t) => t > hm) ?? times[0] ?? "") : "";
    let remainingMl = -1; let goalMl = 0;
    try {
      const saved = JSON.parse(localStorage.getItem("sar_water_widget") || "null");
      if (saved) { remainingMl = saved.remainingMl ?? -1; goalMl = saved.goalMl ?? 0; }
    } catch { /* sem dados ainda */ }
    await nativeCallPlugin()?.setWaterWidget?.({ remainingMl, goalMl, nextTime: next });
  } catch { /* APK antigo sem o método: FCM pode duplicar 1x, sem crash */ }
}

/** Widget Android: quanto falta beber hoje (Scanner grava ao atualizar). */
export async function updateWaterWidget(drunkMl: number, goalMl: number) {
  const remainingMl = Math.max(0, goalMl - drunkMl);
  try { localStorage.setItem("sar_water_widget", JSON.stringify({ remainingMl, goalMl })); } catch { /* ignore */ }
  const cfg = localWaterConfig();
  const now = new Date();
  const hm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  const next = cfg.active ? (cfg.times.find((t) => t > hm) ?? cfg.times[0] ?? "") : "";
  try {
    const { writeWidgetsSnapshot } = await import("./widgets-sync");
    await writeWidgetsSnapshot({ waterDrunkMl: Math.round(drunkMl), waterGoalMl: Math.round(goalMl), waterNextTime: next });
  } catch { /* ignore */ }
  if (!isNativeApp()) return;
  try {
    const { nativeCallPlugin } = await import("./native-call");
    await nativeCallPlugin()?.setWaterWidget?.({ remainingMl, goalMl, nextTime: next });
  } catch { /* widget é extra, nunca derruba a app */ }
}

/** Agenda (ou cancela) os lembretes locais diários no telemóvel.
 * Devolve true se ficaram agendados. */
export async function syncWaterReminders(c: WaterConfig, opts?: { requestExact?: boolean }): Promise<boolean> {
  if (!isNativeApp()) return false;
  try {
    const { LocalNotifications } = await import("@capacitor/local-notifications");
    await LocalNotifications.createChannel({
      id: "sar_water",
      name: "Lembretes de água",
      description: "Hora de beber água",
      importance: 5,
      visibility: 1,
      vibration: true,
      sound: "default",
    }).catch(() => {});
    const pending = await LocalNotifications.getPending().catch(() => null);
    const ours = (pending?.notifications ?? []).filter((n) => n.id >= WATER_ID_BASE && n.id <= WATER_ID_MAX);
    if (ours.length) await LocalNotifications.cancel({ notifications: ours.map((n) => ({ id: n.id })) }).catch(() => {});
    // Modo Alarme: alarmes nativos despertam o telemóvel; sem
    // notificação local e FCM suprimido (local_scheduled) — nunca duplica.
    try {
      const { nativeCallPlugin } = await import("./native-call");
      const plugin = nativeCallPlugin();
      if (c.mode === "alarm" && c.active && c.times.length > 0) {
        if (opts?.requestExact) {
          // Abre uma permissão de cada vez (exact alarm OU full-screen),
          // evitando empilhar duas janelas de Definições em cima uma da outra.
          const perms = await plugin?.ensureWaterAlarmPermissions?.({ request: true }).catch(() => null);
          if (perms?.exactAlarm !== false && perms?.fullScreen === false) {
            await plugin?.ensureFullScreenIntent?.().catch(() => undefined);
          }
        }
        const r = await plugin?.scheduleWaterAlarms?.({ active: true, times: c.times.join(","), mode: "alarm" });
        if (r?.scheduled) {
          // Em modo Alarme, não cancelar o alarme nem cair para notificação
          // local só porque a permissão de LocalNotifications ainda não deu granted.
          void LocalNotifications.checkPermissions().then((perm) => {
            if (perm.display !== "granted") void LocalNotifications.requestPermissions().catch(() => undefined);
          }).catch(() => undefined);
          await setNativeFlag(true, c.times);
          return true;
        }
        // Só se o plugin nativo não conseguir agendar é que cai para notificação.
        await setNativeFlag(false, []);
      }
      await plugin?.scheduleWaterAlarms?.({ active: false, times: c.times.join(","), mode: c.mode }).catch(() => undefined);
    } catch { /* APK antigo sem alarme: cai para notificação abaixo */ }
    if (!c.active || c.times.length === 0) {
      await setNativeFlag(false, []);
      return false;
    }
    let perm = await LocalNotifications.checkPermissions();
    if (perm.display !== "granted") perm = await LocalNotifications.requestPermissions();
    if (perm.display !== "granted") {
      await setNativeFlag(false, []);
      return false;
    }
    // À hora certa mesmo em Doze: alarme exato. Só abre definições
    // quando o utilizador liga o interruptor (requestExact), nunca
    // sozinho ao abrir a app.
    try {
      const exact = await LocalNotifications.checkExactNotificationSetting();
      if (exact.exact_alarm !== "granted" && opts?.requestExact) {
        await LocalNotifications.changeExactNotificationSetting();
      }
    } catch { /* plugin antigo */ }
    const now = new Date();
    const list = c.times.slice(0, WATER_ID_MAX - WATER_ID_BASE + 1).map((time, idx) => {
      const [hour, minute] = time.split(":").map(Number);
      const at = new Date();
      at.setHours(hour, minute, 0, 0);
      if (at.getTime() <= now.getTime()) at.setDate(at.getDate() + 1);
      return {
        id: WATER_ID_BASE + idx,
        title: "Hora de beber água! 💧",
        body: "Mantenha o seu corpo hidratado para acelerar o seu metabolismo e queimar mais gordura.",
        channelId: "sar_water",
        schedule: { at, repeats: true, every: "day" as const, allowWhileIdle: true },
        sound: "default",
        smallIcon: "ic_stat_sarscan",
        iconColor: "#5c8a00",
        extra: { type: "water", slot: time },
      };
    });
    await LocalNotifications.schedule({ notifications: list });
    await setNativeFlag(true, c.times);
    return true;
  } catch (err) {
    console.warn("[Água] Falha ao agendar lembretes locais:", err);
    await setNativeFlag(false, []);
    return false;
  }
}

/** Arranque global (qualquer página): lê estado real e agenda. */
export async function initWaterReminders(userId: string) {
  const cfg = await loadWaterConfig(userId);
  await syncWaterReminders(cfg);
  return cfg;
}
