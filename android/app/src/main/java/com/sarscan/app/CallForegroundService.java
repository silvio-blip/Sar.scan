package com.sarscan.app;
import android.app.*;
import android.content.*;
import android.media.*;
import android.os.*;
/** Serviço foreground da chamada: a tocar (ringtone do SISTEMA em loop +
 * vibração) com notificação heads-up/full-screen, e em curso com
 * notificação ongoing Mutar/Desligar fora da app. */
public class CallForegroundService extends Service {
  private Ringtone ringtone;
  private Vibrator vibrator;
  public IBinder onBind(Intent i) { return null; }
  public int onStartCommand(Intent i, int flags, int id) {
    String title = i != null ? i.getStringExtra("title") : null;
    String fromId = i != null ? i.getStringExtra("fromId") : null;
    boolean ringing = i != null && i.getBooleanExtra("ringing", false);
    boolean video = i != null && i.getBooleanExtra("video", false);
    boolean muted = i != null && i.getBooleanExtra("muted", false);
    String avatar = i != null ? i.getStringExtra("avatar") : null;
    // A tocar com a app já aberta: sem notificação/ring do sistema,
    // o ecrã de chamada dentro da app trata de tudo.
    if (ringing && AppForeground.isVisible()) {
      // startForegroundService() obriga a startForeground() mesmo para
      // parar já — sem isto o Android mata o processo
      // (ForegroundServiceDidNotStartInTimeException, log 27/12 21:01).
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
      // Sem permissão FGS de microfone neste momento: notificação direta na mesma.
      androidx.core.app.NotificationManagerCompat.from(this).notify(notifId, n);
    }
    if (ringing) startRinging(); else stopRinging();
    return START_STICKY;
  }
  private void startRinging() {
    if (ringtone == null) {
      try {
        android.net.Uri uri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
        ringtone = RingtoneManager.getRingtone(this, uri);
        if (ringtone != null) {
          if (Build.VERSION.SDK_INT >= 28) ringtone.setLooping(true);
          ringtone.play();
        }
      } catch (Throwable ignored) {}
    }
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
    if (ringtone != null) { try { ringtone.stop(); } catch (Throwable ignored) {} ringtone = null; }
    if (vibrator != null) { vibrator.cancel(); vibrator = null; }
  }
  public void onDestroy() { stopRinging(); super.onDestroy(); }
  public static void start(Context c, String title, String fromId, boolean ringing, boolean video, boolean muted, String avatar) {
    if (ringing && AppForeground.isVisible()) return; // app aberta: chamada dentro da app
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
