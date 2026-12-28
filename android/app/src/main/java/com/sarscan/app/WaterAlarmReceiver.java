package com.sarscan.app;
import android.content.*;
import android.os.PowerManager;
/** Hora do alarme de água / boot: reagenda o próximo dia e desperta. */
public class WaterAlarmReceiver extends BroadcastReceiver {
  @Override public void onReceive(Context c, Intent i) {
    String action = i == null ? null : i.getAction();
    if ("com.sarscan.app.WATER_STOP".equals(action)
        || "com.sarscan.app.WATER_SNOOZE".equals(action)) {
      if (action.endsWith("SNOOZE")) WaterAlarms.snooze(c, 10);
      CallNotifications.cancelWaterAlarm(c);
      Intent stop = new Intent("com.sarscan.app.WATER_ALARM_STOP");
      stop.setPackage(c.getPackageName());
      c.sendBroadcast(stop);
      return;
    }
    if (Intent.ACTION_BOOT_COMPLETED.equals(action)
        || "android.intent.action.QUICKBOOT_POWERON".equals(action)
        || Intent.ACTION_TIME_CHANGED.equals(action)
        || Intent.ACTION_TIMEZONE_CHANGED.equals(action)) {
      WaterAlarms.scheduleAll(c);
      return;
    }
    PowerManager.WakeLock wl = null;
    try {
      PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
      if (pm != null) {
        wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sarscan:water_alarm");
        wl.setReferenceCounted(false);
        wl.acquire(10_000L);
      }
    } catch (Throwable ignored) {}
    try {
      WaterAlarms.scheduleAll(c); // próximo dia fica já marcado
      WaterAlarms.fire(c, i == null ? null : i.getStringExtra("slot"));
    } finally {
      if (wl != null) { try { if (wl.isHeld()) wl.release(); } catch (Throwable ignored) {} }
    }
  }
}
