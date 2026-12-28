package com.sarscan.app;
import android.app.*;
import android.content.*;
import android.os.Build;
import java.util.*;
/** Alarme de água (Zerox): modo Alarme desperta o telemóvel à hora de
 * beber água — AlarmManager.setAlarmClock (exato, acorda de Doze,
 * mostra ícone de alarme no sistema), ecrã inteiro por cima do
 * bloqueio, som de alarme + vibração até Parar/Adiar. Preferência e
 * horários guardados em SharedPreferences p/ reagendar no boot sem
 * abrir a app. Sem duplicar: neste modo não há notificação local nem
 * push FCM (local_scheduled=true suprime o FCM). */
public class WaterAlarms {
  static final String PREFS = "sar_water";
  static final int REQ_BASE = 99800;
  static final int REQ_SNOOZE = 99850;
  static final int MAX = 30;

  public static boolean alarmMode(Context c) {
    return "alarm".equals(c.getSharedPreferences(PREFS, Context.MODE_PRIVATE)
      .getString("mode", "notification"));
  }

  public static void saveAndSchedule(Context c, boolean active, String timesCsv, String mode) {
    c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .putBoolean("alarm_active", active)
      .putString("times", timesCsv == null ? "" : timesCsv)
      .putString("mode", mode == null ? "notification" : mode)
      .putBoolean("local_scheduled", active)
      .apply();
    scheduleAll(c);
  }

  public static void scheduleAll(Context c) {
    scheduleAll(c, false);
  }

  public static void scheduleAll(Context c, boolean fromFire) {
    SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    boolean active = p.getBoolean("alarm_active", false);
    String mode = p.getString("mode", "notification");
    String csv = p.getString("times", "");
    AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
    if (am == null) return;
    for (int i = 0; i < MAX; i++) {
      try { am.cancel(pending(c, REQ_BASE + i, null)); } catch (Throwable ignored) {}
    }
    if (!active || !"alarm".equals(mode) || csv == null || csv.isEmpty()) return;
    String[] times = csv.split(",");
    int idx = 0;
    long minAheadMs = fromFire ? 60_000L : 0L;
    for (String t : times) {
      if (idx >= MAX) break;
      long at = nextOccurrence(t.trim(), minAheadMs);
      if (at <= 0) continue;
      scheduleOne(c, am, REQ_BASE + idx, at, t.trim());
      idx++;
    }
  }

  static long nextOccurrence(String hhmm) {
    return nextOccurrence(hhmm, 0L);
  }

  static long nextOccurrence(String hhmm, long minAheadMs) {
    try {
      String[] parts = hhmm.split(":");
      Calendar cal = Calendar.getInstance();
      cal.set(Calendar.HOUR_OF_DAY, Integer.parseInt(parts[0]));
      cal.set(Calendar.MINUTE, Integer.parseInt(parts[1]));
      cal.set(Calendar.SECOND, 0);
      cal.set(Calendar.MILLISECOND, 0);
      if (cal.getTimeInMillis() <= System.currentTimeMillis() + minAheadMs) {
        cal.add(Calendar.DAY_OF_YEAR, 1);
      }
      return cal.getTimeInMillis();
    } catch (Throwable e) { return -1; }
  }

  static PendingIntent pending(Context c, int req, String slot) {
    Intent i = new Intent(c, WaterAlarmReceiver.class);
    i.setAction("com.sarscan.app.WATER_ALARM");
    if (slot != null) i.putExtra("slot", slot);
    return PendingIntent.getBroadcast(c, req, i,
      PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }

  static void scheduleOne(Context c, AlarmManager am, int req, long at, String slot) {
    try {
      Intent show = new Intent(c, MainActivity.class);
      show.putExtra("sar_action", "open_url"); show.putExtra("url", "/perfil");
      PendingIntent showPi = PendingIntent.getActivity(c, req + 100, show,
        PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
      // setAlarmClock: exato mesmo sem SCHEDULE_EXACT_ALARM em muitos
      // OEM e acorda o aparelho; fallback exato/inexato se recusar.
      am.setAlarmClock(new AlarmManager.AlarmClockInfo(at, showPi), pending(c, req, slot));
    } catch (Throwable e) {
      try {
        if (Build.VERSION.SDK_INT >= 23)
          am.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending(c, req, slot));
        else am.setExact(AlarmManager.RTC_WAKEUP, at, pending(c, req, slot));
      } catch (Throwable e2) {
        try { am.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, pending(c, req, slot)); }
        catch (Throwable ignored) {}
      }
    }
  }

  public static void snooze(Context c, int minutes) {
    AlarmManager am = (AlarmManager) c.getSystemService(Context.ALARM_SERVICE);
    if (am == null) return;
    scheduleOne(c, am, REQ_SNOOZE, System.currentTimeMillis() + minutes * 60_000L, "snooze");
  }

  /** Dispara já (hora chegou ou FCM sem local): começa som+vibração via
   * WaterAlarmPlayer imediatamente + notificação full-screen + Activity. */
  public static void fire(Context c, String slot) {
    WaterAlarmPlayer.start(c);
    CallNotifications.showWaterAlarm(c, slot);
    try {
      Intent i = new Intent(c, WaterAlarmActivity.class);
      i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP
        | Intent.FLAG_ACTIVITY_SINGLE_TOP);
      if (slot != null) i.putExtra("slot", slot);
      c.startActivity(i);
    } catch (Throwable ignored) { /* WaterAlarmPlayer + full-screen intent cobrem */ }
  }
}
