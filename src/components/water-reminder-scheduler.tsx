import React, { useState, useEffect } from "react";
import { motion, AnimatePresence } from "motion/react";
import {
  Droplet,
  Clock,
  Plus,
  Trash2,
  Sparkles,
  Check,
  Loader2,
  BellRing,
  AlarmClock,
  Bell,
  Smartphone,
  Info,
} from "lucide-react";
import { isNativeApp } from "@/lib/native-app";
import { loadWaterConfig, saveWaterConfig, syncWaterReminders, localWaterConfig, type WaterMode } from "@/lib/water-reminders";
import { LocalNotifications } from "@capacitor/local-notifications";
import { getApiUrl } from "@/lib/utils";
import { apiAuthHeaders } from "@/lib/api-auth";
import { toast } from "@/lib/toast";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { GlassTimeField } from "@/components/glass-date-time-picker";
import { Switch } from "@/components/liquid-glass/controls/Switch";
import { useTranslation } from "@/lib/strings";

interface WaterReminderSchedulerProps {
  userId?: string | null;
}

export function WaterReminderScheduler({ userId }: WaterReminderSchedulerProps) {
  const { t } = useTranslation();
  const [active, setActive] = useState(() => localWaterConfig().active);
  const [mode, setMode] = useState<WaterMode>(() => localWaterConfig().mode);
  const [loadedReal, setLoadedReal] = useState(false);

  const [times, setTimes] = useState<string[]>(() => {
    const saved = localStorage.getItem("water_reminder_times");
    if (saved) {
      try {
        const parsed: unknown = JSON.parse(saved);
        // Valor guardado corrompido/antigo (não-array) rebentava em
        // times.length/.map; só aceita lista de horas "HH:MM".
        if (Array.isArray(parsed)) {
          return parsed.filter(
            (t): t is string => typeof t === "string" && /^\d{1,2}:\d{2}$/.test(t),
          );
        }
      } catch (e) {
        return ["08:00", "11:00", "14:00", "17:00", "20:00"];
      }
    }
    return ["08:00", "11:00", "14:00", "17:00", "20:00"];
  });

  const [newTime, setNewTime] = useState("10:00");
  const [isTesting, setIsTesting] = useState(false);

  // Estado real da BD ao montar (interruptor/horários guardados no
  // perfil, Europe/Lisbon) — localStorage é só o arranque instantâneo.
  useEffect(() => {
    if (!userId) { setLoadedReal(true); return; }
    let cancelled = false;
    void loadWaterConfig(userId).then((cfg) => {
      if (cancelled) return;
      setActive(cfg.active);
      setMode(cfg.mode);
      if (cfg.times.length) setTimes(cfg.times);
      setLoadedReal(true);
    });
    return () => { cancelled = true; };
  }, [userId]);

  // Grava BD + local e agenda nativo sempre que muda (depois de ler o
  // estado real, para não sobrescrever a BD com o arranque local).
  useEffect(() => {
    if (!loadedReal) return;
    const cfg = { active, times, mode, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || "Europe/Lisbon" };
    void saveWaterConfig(userId, cfg);
    void syncWaterReminders(cfg, { requestExact: active });
  }, [active, times, mode, userId, loadedReal]);

  const handleAddTime = () => {
    if (times.includes(newTime)) {
      toast.error("Este horário já está agendado.");
      return;
    }
    const updated = [...times].sort();
    updated.push(newTime);
    // Sort array of times logically
    updated.sort((a, b) => {
      const [ha, ma] = a.split(":").map(Number);
      const [hb, mb] = b.split(":").map(Number);
      return ha * 60 + ma - (hb * 60 + mb);
    });
    setTimes(updated);
    toast.success(`Lembrete das ${newTime} adicionado!`);
  };

  const handleRemoveTime = (timeToRemove: string) => {
    const updated = times.filter((t) => t !== timeToRemove);
    setTimes(updated);
    toast.success(`Lembrete das ${timeToRemove} removido.`);
  };

  const applyPreset = (presetType: "2h" | "3h" | "clear") => {
    if (presetType === "clear") {
      setTimes([]);
      toast.success("Todos os horários foram limpos.");
      return;
    }

    let presetTimes: string[] = [];
    if (presetType === "2h") {
      presetTimes = ["08:00", "10:00", "12:00", "14:00", "16:00", "18:00", "20:00", "22:00"];
    } else if (presetType === "3h") {
      presetTimes = ["08:00", "11:00", "14:00", "17:00", "20:00", "23:00"];
    }

    setTimes(presetTimes);
    toast.success(`Preset de ${presetType === "2h" ? "2 em 2 horas" : "3 em 3 horas"} aplicado!`);
  };

  const handleTestNotification = async () => {
    if (mode === "alarm" && isNativeApp()) {
      try {
        const { nativeCallPlugin } = await import("@/lib/native-call");
        await nativeCallPlugin()?.ensureWaterAlarmPermissions?.({ request: true });
        await nativeCallPlugin()?.testWaterAlarm?.();
        toast.success("Alarme de teste a tocar — Parar ou Adiar no ecrã.");
      } catch { toast.error("Alarme só na app instalada atualizada."); }
      return;
    }
    setIsTesting(true);
    toast.info("Enviando disparo de teste em 3 segundos...");

    // 1. Native Offline Local reminder test fallback (só nativo; na web
    // o plugin não existe e o teste segue só pelo push FCM abaixo)
    if (isNativeApp()) {
      try {
        await LocalNotifications.schedule({
          notifications: [
            {
              id: 99999,
              title: "Lembrete: Água! 💧",
              body: "Teste de notificação nativa offline bem sucedido!",
              channelId: "sar_water",
              schedule: { at: new Date(Date.now() + 3000) },
              sound: "default",
              smallIcon: "ic_stat_droplet",
              iconColor: "#aeff00",
            },
          ],
        });
      } catch (err) {
        console.warn("[LocalNotifications] Failed scheduling quick test:", err);
      }
    }

    // 2. Real Push notification test via FCM (Using the user account)
    if (userId) {
      try {
        const url = getApiUrl("/api/notifications/send");
        const response = await fetch(url, {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(await apiAuthHeaders()) },
          body: JSON.stringify({
            targetUserId: userId,
            title: "Lembrete de Hidratação 💧",
            body: "Este é um teste real de push disparado pelo seu agendador de perfil!",
            data: { type: "water-reminder-test" },
          }),
        });

        if (response.ok) {
          const data = await response.json();
          if (data.success) {
            console.log("[Push Test] FCM push notification delivered successfully!");
          } else {
            console.log(
              "[Push Test] FCM notification skipped (probably missing real token or token is mock):",
              data.message,
            );
          }
        } else {
          console.log(`[Push Test] Server returned non-ok status: ${response.status}`);
        }
      } catch (fetchErr) {
        console.log(
          "[Push Test Status] O envio do push FCM remoto foi ignorado (comum em ambiente web sem chaves ativas ou offline), mas os lembretes locais nativos foram agendados perfeitamente.",
        );
      }
    }

    setTimeout(() => {
      setIsTesting(false);
      toast.success(t("waterReminder.testSuccessToast"), {
        icon: "💧",
      });
    }, 3000);
  };

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <div className="size-10 rounded-xl bg-black/[0.05] flex items-center justify-center text-black shrink-0">
          <Droplet className="size-5" />
        </div>
        <div className="flex-1 min-w-0">
          <div className="font-medium text-base text-black">
            {t("waterReminder.title")}
          </div>
        </div>
        <Switch label="" color="#2f4a00" checked={active} onChange={setActive} />
      </div>

      <AnimatePresence>
        {active && (
          <motion.div
            initial={{ opacity: 0, height: 0 }}
            animate={{ opacity: 1, height: "auto" }}
            exit={{ opacity: 0, height: 0 }}
            transition={{ duration: 0.3 }}
            className="overflow-hidden space-y-5"
          >
            {/* Como avisar: push ou alarme que desperta (Zerox) */}
            <div className="space-y-2.5">
              <span className="section-label flex items-center gap-1.5">
                <BellRing className="size-3.5 text-black/55" /> Como queres ser avisado?
              </span>
              <div className="grid grid-cols-2 gap-2.5" role="radiogroup" aria-label="Modo do lembrete de água">
                {([
                  { value: "notification" as WaterMode, icon: Bell, label: "Notificação", hint: "Push normal" },
                  { value: "alarm" as WaterMode, icon: AlarmClock, label: "Alarme", hint: "Desperta o telemóvel" },
                ]).map((o) => (
                  <button key={o.value} type="button" role="radio" aria-checked={mode === o.value}
                    onClick={() => setMode(o.value)}
                    className={`pressable rounded-2xl border px-3 py-3 text-left transition-colors ${mode === o.value ? "border-[#7fb800] bg-[#aeff00]/25" : "border-black/[0.07] bg-black/[0.04]"}`}>
                    <o.icon className="size-5 text-black" />
                    <span className="mt-1.5 block text-sm font-semibold text-black">{o.label}</span>
                    <span className="block text-xs text-black/55">{o.hint}</span>
                  </button>
                ))}
              </div>
              {mode === "alarm" && (
                <p className="text-xs text-black/55">
                  À hora certa o telemóvel acorda com som e vibração, mesmo bloqueado,
                  até tocares Parar ou Adiar. Só na app instalada.
                </p>
              )}
            </div>

            {/* Quick Presets */}
            <div className="space-y-2.5">
              <span className="section-label flex items-center gap-1.5">
                <Sparkles className="size-3.5 text-black/55" /> {t("waterReminder.presetsTitle")}
              </span>
              <div className="flex items-center gap-2 flex-wrap">
                <GlassButton
                  size="sm"
                  onClick={() => applyPreset("2h")}
                  className="text-[13px] text-black"
                  style={{ height: 36 }}
                >
                  {t("waterReminder.preset2h")}
                </GlassButton>
                <GlassButton
                  size="sm"
                  onClick={() => applyPreset("3h")}
                  className="text-[13px] text-black"
                  style={{ height: 36 }}
                >
                  {t("waterReminder.preset3h")}
                </GlassButton>
                <GlassButton
                  size="sm"
                  onClick={() => applyPreset("clear")}
                  className="text-[13px] text-destructive"
                  style={{ height: 36 }}
                >
                  {t("waterReminder.clearAll")}
                </GlassButton>
              </div>
            </div>

            {/* Current Alarm Times List */}
            <div className="space-y-2.5">
              <span className="section-label flex items-center gap-1.5">
                <Clock className="size-3.5" /> {t("waterReminder.scheduledTimes")} ({times.length})
              </span>

              {times.length === 0 ? (
                <div className="bg-black/[0.04] rounded-2xl p-4 text-center border border-black/[0.07]">
                  <span className="text-sm text-black/55 flex items-center justify-center gap-1.5">
                    <Info className="size-4" /> {t("waterReminder.emptySchedule")}
                  </span>
                </div>
              ) : (
                <div className="grid grid-cols-3 sm:grid-cols-4 gap-2.5">
                  <AnimatePresence>
                    {times.map((time) => (
                      <motion.div
                        key={time}
                        layout
                        initial={{ scale: 0.82, opacity: 0 }}
                        animate={{ scale: 1, opacity: 1 }}
                        exit={{ scale: 0.82, opacity: 0 }}
                        className="bg-black/[0.04] border border-black/[0.07] rounded-2xl py-2.5 px-3 flex items-center justify-between gap-1"
                      >
                        <span className="text-sm font-semibold text-black tabular-nums">
                          {time}
                        </span>
                        <button
                          type="button"
                          onClick={() => handleRemoveTime(time)}
                          className="pressable p-1 rounded-full hover:bg-destructive/10 text-black/55 hover:text-destructive transition-colors"
                        >
                          <Trash2 className="size-3.5" />
                        </button>
                      </motion.div>
                    ))}
                  </AnimatePresence>
                </div>
              )}
            </div>

            {/* Custom Time Add Form */}
            <div className="glass-pill h-[52px] pl-5 pr-1.5 flex items-center justify-between gap-3">
              {/* Seletor de hora próprio em vidro — nunca o nativo do navegador */}
              <GlassTimeField value={newTime} onValueChange={setNewTime} />

              <GlassButton
                material="tinted"
                onClick={handleAddTime}
                className="shrink-0 bg-primary text-sm text-[#0e1600]"
              >
                <Plus className="size-4" /> {t("waterReminder.addTime")}
              </GlassButton>
            </div>

            {/* Test push tools */}
            <div>
              <GlassButton
                disabled={isTesting}
                onClick={handleTestNotification}
                className="w-full text-sm text-black"
                style={{ height: 44 }}
              >
                {isTesting ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    {t("waterReminder.testingNotification")}
                  </>
                ) : (
                  <>
                    <Smartphone className="size-4" />
                    {t("waterReminder.testButton")}
                  </>
                )}
              </GlassButton>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
