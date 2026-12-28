package com.sarscan.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.media.MediaPlayer;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;

/** Reprodutor único do toque de chamada REAL definido pelo utilizador
 * no sistema (inclui toques personalizados escolhidos nas Definições).
 * Partilhado entre CallServicePlugin (app aberta) e CallForegroundService
 * (ecrã desligado / segundo plano) para nunca duplicar nem sobrepor sons. */
public final class SystemRingtonePlayer {
  private static Ringtone activeRingtone;
  private static MediaPlayer activePlayer;
  private static AudioManager audioManager;
  private static AudioFocusRequest focusRequest;

  private SystemRingtonePlayer() {}

  public static synchronized void play(Context context) {
    if (context == null) return;
    Context appCtx = context.getApplicationContext();

    // Se já estiver a tocar, não reinicia nem sobrepõe.
    if (isPlayingInternal()) return;

    AudioManager am = (AudioManager) appCtx.getSystemService(Context.AUDIO_SERVICE);
    audioManager = am;
    if (am != null) {
      int mode = am.getRingerMode();
      // Respeita o modo Silencioso / Vibração definido pelo utilizador.
      if (mode == AudioManager.RINGER_MODE_SILENT || mode == AudioManager.RINGER_MODE_VIBRATE) {
        return;
      }
    }

    Uri uri = resolveUserRingtoneUri(appCtx);
    if (uri == null) return;

    requestFocus(am);

    AudioAttributes attrs = new AudioAttributes.Builder()
      .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
      .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
      .build();

    // 1) RingtoneManager com o URI REAL do utilizador (suporta customizados do SO).
    try {
      Ringtone r = RingtoneManager.getRingtone(appCtx, uri);
      if (r != null) {
        if (Build.VERSION.SDK_INT >= 21) r.setAudioAttributes(attrs);
        if (Build.VERSION.SDK_INT >= 28) r.setLooping(true);
        r.play();
        if (r.isPlaying() || Build.VERSION.SDK_INT < 28) {
          activeRingtone = r;
          return;
        }
        try { r.stop(); } catch (Throwable ignored) {}
      }
    } catch (Throwable ignored) {}

    // 2) Fallback direto via MediaPlayer com o MESMO URI do utilizador
    //    (útil em ROMs Samsung/Xiaomi quando Ringtone falha com MP3 customizado).
    try {
      MediaPlayer mp = new MediaPlayer();
      mp.setAudioAttributes(attrs);
      mp.setDataSource(appCtx, uri);
      mp.setLooping(true);
      mp.prepare();
      mp.start();
      activePlayer = mp;
      return;
    } catch (Throwable ignored) {}

    // 3) Último recurso: URI simbólico padrão de chamada do sistema (nunca som da app).
    try {
      Uri fallback = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
      if (fallback != null && !fallback.equals(uri)) {
        Ringtone r = RingtoneManager.getRingtone(appCtx, fallback);
        if (r != null) {
          if (Build.VERSION.SDK_INT >= 21) r.setAudioAttributes(attrs);
          if (Build.VERSION.SDK_INT >= 28) r.setLooping(true);
          r.play();
          activeRingtone = r;
        }
      }
    } catch (Throwable ignored) {}
  }

  public static synchronized void stop() {
    if (activeRingtone != null) {
      try { activeRingtone.stop(); } catch (Throwable ignored) {}
      activeRingtone = null;
    }
    if (activePlayer != null) {
      try {
        if (activePlayer.isPlaying()) activePlayer.stop();
      } catch (Throwable ignored) {}
      try { activePlayer.reset(); } catch (Throwable ignored) {}
      try { activePlayer.release(); } catch (Throwable ignored) {}
      activePlayer = null;
    }
    abandonFocus();
  }

  private static boolean isPlayingInternal() {
    try {
      if (activeRingtone != null && activeRingtone.isPlaying()) return true;
    } catch (Throwable ignored) {}
    try {
      if (activePlayer != null && activePlayer.isPlaying()) return true;
    } catch (Throwable ignored) {}
    return false;
  }

  private static Uri resolveUserRingtoneUri(Context appCtx) {
    // 1) API oficial que devolve o URI exato (incluindo ficheiro customizado)
    //    predefinido pelo utilizador para chamadas.
    try {
      Uri actual = RingtoneManager.getActualDefaultRingtoneUri(appCtx, RingtoneManager.TYPE_RINGTONE);
      if (actual != null && !actual.toString().isEmpty()) return actual;
    } catch (Throwable ignored) {}

    // 2) Leitura direta de Settings.System.RINGTONE (para OEMs que devolvem null acima).
    try {
      String raw = Settings.System.getString(appCtx.getContentResolver(), Settings.System.RINGTONE);
      if (raw != null && !raw.isEmpty()) return Uri.parse(raw);
    } catch (Throwable ignored) {}

    // 3) URI simbólico padrão de chamada do sistema.
    try {
      return RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
    } catch (Throwable ignored) {
      return null;
    }
  }

  private static void requestFocus(AudioManager am) {
    if (am == null) return;
    try {
      if (Build.VERSION.SDK_INT >= 26) {
        AudioAttributes attrs = new AudioAttributes.Builder()
          .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
          .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
          .build();
        focusRequest = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT)
          .setAudioAttributes(attrs)
          .setAcceptsDelayedFocusGain(false)
          .setOnAudioFocusChangeListener(change -> {})
          .build();
        am.requestAudioFocus(focusRequest);
      } else {
        am.requestAudioFocus(null, AudioManager.STREAM_RING, AudioManager.AUDIOFOCUS_GAIN_TRANSIENT);
      }
    } catch (Throwable ignored) {}
  }

  private static void abandonFocus() {
    if (audioManager == null) return;
    try {
      if (Build.VERSION.SDK_INT >= 26 && focusRequest != null) {
        audioManager.abandonAudioFocusRequest(focusRequest);
        focusRequest = null;
      } else {
        audioManager.abandonAudioFocus(null);
      }
    } catch (Throwable ignored) {}
  }
}
