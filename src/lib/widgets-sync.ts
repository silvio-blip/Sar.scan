import { supabase } from "@/integrations/supabase/client";
import { isNativeApp } from "./native-app";
import { nativeCallPlugin } from "./native-call";
import { localWaterConfig } from "./water-reminders";

export type WidgetKind = "water" | "calories" | "summary" | "actions" | "community";

export interface WidgetsSnapshot {
  waterDrunkMl: number;
  waterGoalMl: number;
  waterNextTime: string;
  calConsumed: number;
  calGoal: number;
  protG: number;
  carbsG: number;
  gordG: number;
  mealsCount: number;
  unreadMsgs: number;
  lastMsgSender: string;
  lastMsgPreview: string;
  updatedAt: number;
}

const STORAGE_KEY = "sar_widgets_snapshot_v1";

const DEFAULT_SNAPSHOT: WidgetsSnapshot = {
  waterDrunkMl: 0,
  waterGoalMl: 2000,
  waterNextTime: "",
  calConsumed: 0,
  calGoal: 2000,
  protG: 0,
  carbsG: 0,
  gordG: 0,
  mealsCount: 0,
  unreadMsgs: 0,
  lastMsgSender: "",
  lastMsgPreview: "",
  updatedAt: 0,
};

export function readWidgetsSnapshot(): WidgetsSnapshot {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return { ...DEFAULT_SNAPSHOT };
    const parsed = JSON.parse(raw) as Partial<WidgetsSnapshot>;
    return {
      waterDrunkMl: Math.max(0, Math.round(Number(parsed.waterDrunkMl ?? 0))),
      waterGoalMl: Math.max(250, Math.round(Number(parsed.waterGoalMl ?? 2000))),
      waterNextTime: typeof parsed.waterNextTime === "string" ? parsed.waterNextTime : "",
      calConsumed: Math.max(0, Math.round(Number(parsed.calConsumed ?? 0))),
      calGoal: Math.max(500, Math.round(Number(parsed.calGoal ?? 2000))),
      protG: Math.max(0, Math.round(Number(parsed.protG ?? 0))),
      carbsG: Math.max(0, Math.round(Number(parsed.carbsG ?? 0))),
      gordG: Math.max(0, Math.round(Number(parsed.gordG ?? 0))),
      mealsCount: Math.max(0, Math.round(Number(parsed.mealsCount ?? 0))),
      unreadMsgs: Math.max(0, Math.round(Number(parsed.unreadMsgs ?? 0))),
      lastMsgSender: typeof parsed.lastMsgSender === "string" ? parsed.lastMsgSender : "",
      lastMsgPreview: typeof parsed.lastMsgPreview === "string" ? parsed.lastMsgPreview : "",
      updatedAt: Number(parsed.updatedAt ?? 0),
    };
  } catch {
    return { ...DEFAULT_SNAPSHOT };
  }
}

export async function writeWidgetsSnapshot(patch: Partial<WidgetsSnapshot>): Promise<WidgetsSnapshot> {
  const prev = readWidgetsSnapshot();
  const next: WidgetsSnapshot = {
    ...prev,
    ...patch,
    updatedAt: Date.now(),
  };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
    const remainingMl = Math.max(0, next.waterGoalMl - next.waterDrunkMl);
    localStorage.setItem("sar_water_widget", JSON.stringify({ remainingMl, goalMl: next.waterGoalMl }));
  } catch { /* ignore */ }

  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("sar:widgets-updated", { detail: next }));
  }

  if (isNativeApp()) {
    try {
      await nativeCallPlugin()?.setWidgetsData?.({
        waterDrunkMl: next.waterDrunkMl,
        waterGoalMl: next.waterGoalMl,
        waterNextTime: next.waterNextTime,
        calConsumed: next.calConsumed,
        calGoal: next.calGoal,
        protG: next.protG,
        carbsG: next.carbsG,
        gordG: next.gordG,
        mealsCount: next.mealsCount,
        unreadMsgs: next.unreadMsgs,
        lastMsgSender: next.lastMsgSender,
        lastMsgPreview: next.lastMsgPreview,
      });
    } catch { /* APK antigo sem método: sem crash */ }
  }
  return next;
}

function nextWaterReminderTime(): string {
  const cfg = localWaterConfig();
  if (!cfg.active || !cfg.times.length) return "";
  const now = new Date();
  const hm = `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  return cfg.times.find((t) => t > hm) ?? cfg.times[0] ?? "";
}

export async function flushPendingWidgetWater(userId: string): Promise<number> {
  if (!isNativeApp() || !userId) return 0;
  try {
    const res = await nativeCallPlugin()?.consumePendingWidgetWater?.();
    const pendingMl = Math.max(0, Math.round(Number(res?.pendingMl ?? 0)));
    if (pendingMl <= 0) return 0;
    const todayStr = new Date().toISOString().slice(0, 10);
    await supabase.from("water_intake").insert({
      user_id: userId,
      data: todayStr,
      ml: pendingMl,
    });
    return pendingMl;
  } catch {
    return 0;
  }
}

export async function syncWidgetsFromSupabase(
  userId: string,
  extra?: { unreadMsgs?: number; lastMsgSender?: string; lastMsgPreview?: string },
): Promise<WidgetsSnapshot> {
  const todayStr = new Date().toISOString().slice(0, 10);
  try {
    const [profileRes, waterRes, foodRes] = await Promise.all([
      supabase
        .from("profiles")
        .select("meta_agua, meta_calorias")
        .eq("id", userId)
        .maybeSingle(),
      supabase
        .from("water_intake")
        .select("ml")
        .eq("user_id", userId)
        .eq("data", todayStr),
      supabase
        .from("food_entries")
        .select("calorias, prot, carbs, gord")
        .eq("user_id", userId)
        .or(`data.eq.${todayStr},created_at.gte.${todayStr}T00:00:00.000Z`),
    ]);

    const waterDrunkMl = (waterRes.data ?? []).reduce((s, r) => s + Number(r.ml || 0), 0);
    const waterGoalMl = Math.max(250, Math.round(Number(profileRes.data?.meta_agua ?? 2000)));
    const calGoal = Math.max(500, Math.round(Number(profileRes.data?.meta_calorias ?? 2000)));
    const entries = foodRes.data ?? [];
    const calConsumed = Math.round(entries.reduce((s, r) => s + Number(r.calorias || 0), 0));
    const protG = Math.round(entries.reduce((s, r) => s + Number(r.prot || 0), 0));
    const carbsG = Math.round(entries.reduce((s, r) => s + Number(r.carbs || 0), 0));
    const gordG = Math.round(entries.reduce((s, r) => s + Number(r.gord || 0), 0));

    return await writeWidgetsSnapshot({
      waterDrunkMl: Math.round(waterDrunkMl),
      waterGoalMl,
      waterNextTime: nextWaterReminderTime(),
      calConsumed,
      calGoal,
      protG,
      carbsG,
      gordG,
      mealsCount: entries.length,
      ...(extra?.unreadMsgs !== undefined ? { unreadMsgs: extra.unreadMsgs } : {}),
      ...(extra?.lastMsgSender !== undefined ? { lastMsgSender: extra.lastMsgSender } : {}),
      ...(extra?.lastMsgPreview !== undefined ? { lastMsgPreview: extra.lastMsgPreview } : {}),
    });
  } catch {
    return readWidgetsSnapshot();
  }
}

export async function pinNativeWidget(
  kind: WidgetKind,
): Promise<{ supported: boolean; requested: boolean }> {
  if (!isNativeApp()) return { supported: false, requested: false };
  try {
    const r = await nativeCallPlugin()?.requestPinWidget?.({ kind });
    return {
      supported: Boolean(r?.supported),
      requested: Boolean(r?.requested),
    };
  } catch {
    return { supported: false, requested: false };
  }
}
