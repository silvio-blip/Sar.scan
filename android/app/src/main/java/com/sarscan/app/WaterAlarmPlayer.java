package com.sarscan.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.media.ToneGenerator;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.provider.Settings;

/** Reprodutor central do alarme de água (som USAGE_ALARM + vibração + wakelock).
 * Corre mesmo quando o Android bloqueia a abertura automática da WaterAlarmActivity
 * em segundo plano (ex.: ecrã desbloqueado ou sem full-screen intent), garantindo
 * que o utilizador ouve sempre o alarme até tocar em Parar ou Adiar. */
public final class WaterAlarmPlayer {
  private static MediaPlayer player;
  private static Ringtone fallbackRingtone;
  private static ToneGenerator toneGenerator;
  private static Vibrator vibrator;
  private static PowerManager.WakeLock wakeLock;
  private static AudioManager audioManager;
  private static AudioFocusRequest focusRequest;
  private static Handler mainHandler;
  private static Runnable autoStopTask;
  private static Runnable toneLoopTask;
  private static boolean playing = false;

  private WaterAlarmPlayer() {}

  public static synchronized void start(Context context) {
    if (context == null) return;
    Context appCtx = context.getApplicationContext();
    if (playing) return;
    playing = true;

    try {
      PowerManager pm = (PowerManager) appCtx.getSystemService(Context.POWER_SERVICE);
      if (pm != null) {
        wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sarscan:water_alarm_player");
        wakeLock.setReferenceCounted(false);
        wakeLock.acquire(5 * 60_000L + 5_000L);
      }
    } catch (Throwable ignored) {}

    boolean audioStarted = startAlarmAudio(appCtx);
    if (!audioStarted) {
      startToneFallback();
    }

    try {
      vibrator = (Vibrator) appCtx.getSystemService(Context.VIBRATOR_SERVICE);
      if (vibrator != null) {
        long[] pattern = {0, 600, 400, 600, 400};
        if (Build.VERSION.SDK_INT >= 26) {
          vibrator.vibrate(VibrationEffect.createWaveform(pattern, 0));
        } else {
          vibrator.vibrate(pattern, 0);
        }
      }
    } catch (Throwable ignored) {}

    if (mainHandler == null) mainHandler = new Handler(Looper.getMainLooper());
    if (autoStopTask != null) mainHandler.removeCallbacks(autoStopTask);
    autoStopTask = () -> {
      CallNotifications.cancelWaterAlarm(appCtx);
      stop();
    };
    mainHandler.postDelayed(autoStopTask, 5 * 60_000L);
  }

  private static boolean startAlarmAudio(Context appCtx) {
    AudioManager am = (AudioManager) appCtx.getSystemService(Context.AUDIO_SERVICE);
    audioManager = am;
    requestAlarmFocus(am);

    AudioAttributes attrs = new AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_ALARM)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build();

    Uri[] candidates = new Uri[] {
      resolveAlarmUri(appCtx),
      RingtoneManager.getDefaultUri(RingtoneManager.TYPE_ALARM),
      RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE),
      RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
    };

    for (Uri uri : candidates) {
      if (uri == null) continue;
      try {
        MediaPlayer mp = new MediaPlayer();
        mp.setAudioAttributes(attrs);
        mp.setDataSource(appCtx, uri);
        mp.setLooping(true);
        mp.prepare();
        mp.start();
        player = mp;
        return true;
      } catch (Throwable ignored) {}
    }

    for (Uri uri : candidates) {
      if (uri == null) continue;
      try {
        Ringtone r = RingtoneManager.getRingtone(appCtx, uri);
        if (r != null) {
          if (Build.VERSION.SDK_INT >= 21) r.setAudioAttributes(attrs);
          if (Build.VERSION.SDK_INT >= 28) r.setLooping(true);
          r.play();
          fallbackRingtone = r;
          return true;
        }
      } catch (Throwable ignored) {}
    }
    return false;
  }

  private static void startToneFallback() {
    try {
      toneGenerator = new ToneGenerator(AudioManager.STREAM_ALARM, 90);
      if (mainHandler == null) mainHandler = new Handler(Looper.getMainLooper());
      toneLoopTask = new Runnable() {
        @Override public void run() {
          if (!playing || toneGenerator == null) return;
          try {
            toneGenerator.startTone(ToneGenerator.TONE_CDMA_ALERT_CALL_GUARD, 600);
          } catch (Throwable ignored) {}
          mainHandler.postDelayed(this, 1000L);
        }
      };
      mainHandler.post(toneLoopTask);
    } catch (Throwable ignored) {}
  }

  private static Uri resolveAlarmUri(Context appCtx) {
    try {
      Uri actual = RingtoneManager.getActualDefaultRingtoneUri(appCtx, RingtoneManager.TYPE_ALARM);
      if (actual != null && !actual.toString().isEmpty()) return actual;
    } catch (Throwable ignored) {}
    try {
      String raw = Settings.System.getString(appCtx.getContentResolver(), Settings.System.ALARM_ALERT);
      if (raw != null && !raw.isEmpty()) return Uri.parse(raw);
    } catch (Throwable ignored) {}
    return null;
  }

  private static void requestAlarmFocus(AudioManager am) {
    if (am == null) return;
    try {
      if (Build.VERSION.SDK_INT >= 26) {
        AudioAttributes attrs = new AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_ALARM)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build();
        focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
          .setAudioAttributes(attrs)
          .setAcceptsDelayedFocusGain(false)
          .setOnAudioFocusChangeListener(change -> {})
          .build();
        am.requestAudioFocus(focusRequest);
      } else {
        am.requestAudioFocus(null, AudioManager.STREAM_ALARM, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT);
      }
    } catch (Throwable ignored) {}
  }

  public static synchronized void stop() {
    playing = false;
    if (mainHandler != null) {
      if (autoStopTask != null) {
        mainHandler.removeCallbacks(autoStopTask);
        autoStopTask = null;
      }
      if (toneLoopTask != null) {
        mainHandler.removeCallbacks(toneLoopTask);
        toneLoopTask = null;
      }
    }
    if (player != null) {
      try { if (player.isPlaying()) player.stop(); } catch (Throwable ignored) {}
      try { player.reset(); } catch (Throwable ignored) {}
      try { player.release(); } catch (Throwable ignored) {}
      player = null;
    }
    if (fallbackRingtone != null) {
      try { fallbackRingtone.stop(); } catch (Throwable ignored) {}
      fallbackRingtone = null;
    }
    if (toneGenerator != null) {
      try { toneGenerator.stopTone(); } catch (Throwable ignored) {}
      try { toneGenerator.release(); } catch (Throwable ignored) {}
      toneGenerator = null;
    }
    if (vibrator != null) {
      try { vibrator.cancel(); } catch (Throwable ignored) {}
      vibrator = null;
    }
    if (audioManager != null) {
      try {
        if (Build.VERSION.SDK_INT >= 26 && focusRequest != null) {
          audioManager.abandonAudioFocusRequest(focusRequest);
          focusRequest = null;
        } else {
          audioManager.abandonAudioFocus(null);
        }
      } catch (Throwable ignored) {}
    }
    if (wakeLock != null) {
      try { if (wakeLock.isHeld()) wakeLock.release(); } catch (Throwable ignored) {}
      wakeLock = null;
    }
  }
}
