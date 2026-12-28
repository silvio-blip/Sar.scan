package com.sarscan.app;
import android.app.*;
import android.content.*;
import android.media.*;
import android.os.*;
/** Serviço foreground da chamada: a tocar (ringtone do SISTEMA em loop +
 * vibração) com notificação heads-up/full-screen, e em curso com
 * notificação ongoing Mutar/Desligar fora da app. */
public class CallForegroundService extends Service {
  private Vibrator vibrator;
  private PowerManager.WakeLock wakeLock;
  public IBinder onBind(Intent i) { return null; }
  public int onStartCommand(Intent i, int flags, int id) {
    String title = i != null ? i.getStringExtra("title") : null;
    String fromId = i != null ? i.getStringExtra("fromId") : null;
    boolean ringing = i != null && i.getBooleanExtra("ringing", false);
    boolean video = i != null && i.getBooleanExtra("video", false);
    boolean muted = i != null && i.getBooleanExtra("muted", false);
    String avatar = i != null ? i.getStringExtra("avatar") : null;
    // A tocar com a app já aberta E ecrã ligado/desbloqueado: sem serviço.
    if (ringing && AppForeground.isVisible() && isScreenInteractiveAndUnlocked()) {
      try {
        CallNotifications.channels(this);
        startForeground(CallNotifications.ID_INCOMING,
          CallNotifications.buildIncoming(this, title != null ? title : "Sar Scan", fromId, video, avatar));
        stopForeground(true);
      } catch (Throwable ignored) {}
      stopRinging(); stopSelf(); return START_NOT_STICKY;
    }
    CallNotifications.channels(this);
    Notification n = ringing
      ? CallNotifications.buildIncoming(this, title != null ? title : "Sar Scan", fromId, video, avatar)
      : CallNotifications.buildOngoing(this, title != null ? title : "Chamada Sar Scan", muted, fromId, avatar);
    int notifId = ringing ? CallNotifications.ID_INCOMING : CallNotifications.ID_ONGOING;
    try {
      if (Build.VERSION.SDK_INT >= 34 && ringing) {
        startForeground(notifId, n, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_SHORT_SERVICE);
      } else if (Build.VERSION.SDK_INT >= 29) {
        startForeground(notifId, n, android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_MICROPHONE);
      } else {
        startForeground(notifId, n);
      }
    } catch (Throwable e) {
      androidx.core.app.NotificationManagerCompat.from(this).notify(notifId, n);
    }
    if (ringing) {
      wakeScreen();
      startRinging();
      CallNotifications.refreshIncomingAvatarAsync(this, title != null ? title : "Sar Scan", fromId, video, avatar);
      if (!isScreenInteractiveAndUnlocked()) {
        try {
          Intent callUi = new Intent(this, MainActivity.class);
          callUi.setFlags(
            Intent.FLAG_ACTIVITY_NEW_TASK
              | Intent.FLAG_ACTIVITY_SINGLE_TOP
              | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
              | Intent.FLAG_ACTIVITY_CLEAR_TOP
          );
          callUi.putExtra("sar_action", "incoming_call");
          callUi.putExtra("fromId", fromId);
          callUi.putExtra("callerName", title);
          callUi.putExtra("callerAvatar", avatar);
          callUi.putExtra("video", video);
          startActivity(callUi);
        } catch (Throwable ignored) {}
      }
    } else {
      stopRinging();
    }
    return START_STICKY;
  }
  private boolean isScreenInteractiveAndUnlocked() {
    try {
      PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
      if (pm != null && !pm.isInteractive()) return false;
      KeyguardManager km = (KeyguardManager) getSystemService(KEYGUARD_SERVICE);
      if (km != null && km.isKeyguardLocked()) return false;
      return true;
    } catch (Throwable ignored) {
      return true;
    }
  }
  @SuppressWarnings("deprecation")
  private void wakeScreen() {
    try {
      if (wakeLock != null && wakeLock.isHeld()) return;
      PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
      if (pm == null) return;
      int level = PowerManager.SCREEN_BRIGHT_WAKE_LOCK
        | PowerManager.ACQUIRE_CAUSES_WAKEUP
        | PowerManager.ON_AFTER_RELEASE;
      wakeLock = pm.newWakeLock(level, "sarscan:incoming_call");
      wakeLock.setReferenceCounted(false);
      wakeLock.acquire(30_000L);
    } catch (Throwable ignored) {}
  }
  private void startRinging() {
    SystemRingtonePlayer.play(this);
    if (vibrator == null) {
      vibrator = (Vibrator) getSystemService(VIBRATOR_SERVICE);
      if (vibrator != null) {
        long[] pattern = {0, 700, 500, 700, 1200};
        if (Build.VERSION.SDK_INT >= 26)
          vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
        else vibrator.vibrate(pattern, 0);
      }
    }
  }
  private void stopRinging() {
    SystemRingtonePlayer.stop();
    if (vibrator != null) { vibrator.cancel(); vibrator = null; }
    if (wakeLock != null) {
      try { if (wakeLock.isHeld()) wakeLock.release(); } catch (Throwable ignored) {}
      wakeLock = null;
    }
  }
  public void onDestroy() { stopRinging(); super.onDestroy(); }
  public static void start(Context c, String title, String fromId, boolean ringing, boolean video, boolean muted, String avatar) {
    if (ringing && AppForeground.isVisible()) {
      try {
        PowerManager pm = (PowerManager) c.getSystemService(Context.POWER_SERVICE);
        KeyguardManager km = (KeyguardManager) c.getSystemService(Context.KEYGUARD_SERVICE);
        boolean interactive = pm == null || pm.isInteractive();
        boolean unlocked = km == null || !km.isKeyguardLocked();
        if (interactive && unlocked) return;
      } catch (Throwable ignored) { return; }
    }
    Intent i = new Intent(c, CallForegroundService.class);
    i.putExtra("title", title); i.putExtra("fromId", fromId);
    i.putExtra("ringing", ringing); i.putExtra("video", video); i.putExtra("muted", muted); i.putExtra("avatar", avatar);
    try {
      if (Build.VERSION.SDK_INT >= 26) c.startForegroundService(i); else c.startService(i);
    } catch (Throwable e) {
      if (ringing) CallNotifications.showIncoming(c, title, fromId, video, avatar);
    }
  }
  public static void stop(Context c) {
    try { c.stopService(new Intent(c, CallForegroundService.class)); } catch (Throwable ignored) {}
  }
}
