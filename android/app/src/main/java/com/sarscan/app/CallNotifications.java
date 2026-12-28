package com.sarscan.app;
import android.app.*;
import android.content.*;
import android.os.Build;
import android.graphics.*;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import androidx.core.app.*;
/** Notificações nativas Android (Zerox): chamada a entrar heads-up/
 * full-screen "X está a ligar-te" Atender/Recusar; chamada em curso
 * ongoing Mutar/Desligar fora da app; mensagem nome+texto com
 * Marcar como visto / Responder agora (inline). */
public class CallNotifications {
  public static final int ID_ONGOING = 4711;
  public static final int ID_INCOMING = 4712;
  public static final int ID_ENDED = 4713;
  public static final String CH_CALL = "sar_call_incoming_v2";
  public static final String CH_ONGOING = "sar_call_ongoing";
  public static final String CH_MSG = "sar_messages";
  public static final String CH_WATER = "sar_water";

  public static void channels(Context c) {
    if (Build.VERSION.SDK_INT < 26) return;
    NotificationManager nm = c.getSystemService(NotificationManager.class);
    // Remove canal antigo que possa ter guardado um som diferente em cache no Android.
    try { nm.deleteNotificationChannel("sar_call_incoming"); } catch (Throwable ignored) {}
    NotificationChannel call = new NotificationChannel(CH_CALL, "Chamadas Sar Scan", NotificationManager.IMPORTANCE_HIGH);
    call.setDescription("Chamada a entrar: toca com o toque do sistema, vibra e aparece no ecrã");
    call.setSound(null, null); // som = SystemRingtonePlayer (toque exato do utilizador)
    call.enableVibration(true);
    call.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
    nm.createNotificationChannel(call);
    NotificationChannel on = new NotificationChannel(CH_ONGOING, "Chamada em curso", NotificationManager.IMPORTANCE_LOW);
    on.setSound(null, null);
    nm.createNotificationChannel(on);
    NotificationChannel msg = new NotificationChannel(CH_MSG, "Mensagens Sar Scan", NotificationManager.IMPORTANCE_HIGH);
    msg.enableVibration(true);
    nm.createNotificationChannel(msg);
    NotificationChannel water = new NotificationChannel(CH_WATER, "Lembretes de água", NotificationManager.IMPORTANCE_HIGH);
    water.setDescription("Hora de beber água");
    water.enableVibration(true);
    water.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
    nm.createNotificationChannel(water);
  }
  private static PendingIntent activity(Context c, int code, Intent i) {
    i.setFlags(
      Intent.FLAG_ACTIVITY_SINGLE_TOP
        | Intent.FLAG_ACTIVITY_NEW_TASK
        | Intent.FLAG_ACTIVITY_CLEAR_TOP
        | Intent.FLAG_ACTIVITY_REORDER_TO_FRONT
    );
    return PendingIntent.getActivity(c, code, i,
      PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }
  private static PendingIntent broadcast(Context c, int code, String action, String k1, String v1, String k2, String v2) {
    return broadcast(c, code, action, k1, v1, k2, v2, null, null);
  }
  private static PendingIntent broadcast(Context c, int code, String action, String k1, String v1, String k2, String v2, String k3, String v3) {
    Intent i = new Intent(c, CallActionReceiver.class);
    i.setAction(action);
    if (k1 != null) i.putExtra(k1, v1);
    if (k2 != null) i.putExtra(k2, v2);
    if (k3 != null && v3 != null) i.putExtra(k3, v3);
    return PendingIntent.getBroadcast(c, code, i,
      PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }
  private static final android.util.LruCache<String, Bitmap> AVATAR_CACHE =
    new android.util.LruCache<>(24);
  private static final java.util.concurrent.atomic.AtomicInteger CALL_GEN =
    new java.util.concurrent.atomic.AtomicInteger(0);

  static Bitmap getCachedAvatar(String url) {
    if (url == null || url.isEmpty()) return null;
    try { return AVATAR_CACHE.get(url); } catch (Throwable ignored) { return null; }
  }

  /** Descarrega a foto de perfil com timeout curto e guarda em cache em memória. */
  static Bitmap loadAvatar(String url) {
    if (url == null || url.isEmpty()) return null;
    Bitmap cached = getCachedAvatar(url);
    if (cached != null) return cached;
    HttpURLConnection conn = null;
    try {
      conn = (HttpURLConnection) new URL(url).openConnection();
      conn.setConnectTimeout(1800); conn.setReadTimeout(2000);
      conn.setInstanceFollowRedirects(true);
      try (InputStream in = conn.getInputStream()) {
        Bitmap bmp = BitmapFactory.decodeStream(in);
        if (bmp == null) return null;
        int size = Math.min(bmp.getWidth(), bmp.getHeight());
        Bitmap sq = Bitmap.createBitmap(bmp, (bmp.getWidth()-size)/2, (bmp.getHeight()-size)/2, size, size);
        Bitmap scaled = Bitmap.createScaledBitmap(sq, 256, 256, true);
        // Bordas um pouco arredondadas (Zerox): foto de perfil nunca
        // quadrada na chamada/mensagem/push — raio ~18% consistente.
        Bitmap rounded = roundedCorners(scaled, 46f);
        AVATAR_CACHE.put(url, rounded);
        return rounded;
      }
    } catch (Throwable e) { return null; }
    finally { if (conn != null) conn.disconnect(); }
  }

  static Bitmap roundedCorners(Bitmap src, float radius) {
    try {
      Bitmap out = Bitmap.createBitmap(src.getWidth(), src.getHeight(), Bitmap.Config.ARGB_8888);
      Canvas canvas = new Canvas(out);
      Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
      RectF rect = new RectF(0, 0, src.getWidth(), src.getHeight());
      Path path = new Path();
      path.addRoundRect(rect, radius, radius, Path.Direction.CW);
      canvas.clipPath(path);
      canvas.drawBitmap(src, 0, 0, paint);
      return out;
    } catch (Throwable e) { return src; }
  }

  private static void fetchAvatarAsync(String url, Runnable onReady) {
    if (url == null || url.isEmpty() || getCachedAvatar(url) != null) return;
    new Thread(() -> {
      Bitmap bmp = loadAvatar(url);
      if (bmp != null) {
        try { onReady.run(); } catch (Throwable ignored) {}
      }
    }, "sar-avatar-fetch").start();
  }

  private static androidx.core.app.Person person(String name, Bitmap avatar) {
    androidx.core.app.Person.Builder pb = new androidx.core.app.Person.Builder().setName(name).setImportant(true);
    if (avatar != null) pb.setIcon(androidx.core.graphics.drawable.IconCompat.createWithBitmap(avatar));
    return pb.build();
  }
  public static Notification buildIncoming(Context c, String caller, String fromId, boolean video, String avatarUrl) {
    return buildIncoming(c, caller, fromId, video, getCachedAvatar(avatarUrl), false, avatarUrl, null);
  }
  public static Notification buildIncoming(Context c, String caller, String fromId, boolean video, String avatarUrl, String callId) {
    return buildIncoming(c, caller, fromId, video, getCachedAvatar(avatarUrl), false, avatarUrl, callId);
  }
  private static Notification buildIncoming(Context c, String caller, String fromId, boolean video, Bitmap avatar, boolean onlyAlertOnce, String avatarUrl, String callId) {
    channels(c);
    // Página de atendimento (Zerox): o full-screen intent abre a
    // página inteira já com foto+nome, sem esperar pelo perfil JS.
    Intent open = new Intent(c, MainActivity.class);
    open.putExtra("sar_action", "incoming_call");
    open.putExtra("fromId", fromId);
    open.putExtra("callerName", caller);
    open.putExtra("video", video);
    open.putExtra("callerAvatar", avatarUrl);
    if (callId != null && !callId.isEmpty()) open.putExtra("callId", callId);
    Intent answer = new Intent(c, MainActivity.class);
    answer.putExtra("sar_action", "answer"); answer.putExtra("fromId", fromId);
    answer.putExtra("callerName", caller); answer.putExtra("video", video);
    answer.putExtra("callerAvatar", avatarUrl);
    if (callId != null && !callId.isEmpty()) answer.putExtra("callId", callId);
    PendingIntent answerPi = activity(c, 11, answer);
    PendingIntent declinePi = broadcast(c, 12, "com.sarscan.app.DECLINE", "fromId", fromId, "callId", callId);
    String title = caller + " está a ligar-te";
    NotificationCompat.Builder b = new NotificationCompat.Builder(c, CH_CALL)
      .setSmallIcon(android.R.drawable.sym_call_incoming)
      .setContentTitle(title)
      .setContentText(video ? "Chamada de vídeo Sar Scan" : "Chamada de voz Sar Scan")
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true).setAutoCancel(false).setOnlyAlertOnce(onlyAlertOnce)
      .setContentIntent(activity(c, 10, open))
      .setFullScreenIntent(activity(c, 13, open), true);
    if (avatar != null) b.setLargeIcon(avatar);
    try {
      b.setStyle(NotificationCompat.CallStyle.forIncomingCall(person(caller, avatar), declinePi, answerPi));
    } catch (Throwable e) {
      b.addAction(android.R.drawable.sym_call_missed, "Recusar", declinePi)
       .addAction(android.R.drawable.sym_call_outgoing, "Atender", answerPi);
    }
    return b.build();
  }
  public static void showIncoming(Context c, String caller, String fromId, boolean video, String avatarUrl) {
    showIncoming(c, caller, fromId, video, avatarUrl, null);
  }
  public static void showIncoming(Context c, String caller, String fromId, boolean video, String avatarUrl, String callId) {
    channels(c);
    Context appCtx = c.getApplicationContext();
    int gen = CALL_GEN.incrementAndGet();
    NotificationManagerCompat.from(appCtx).notify(ID_INCOMING, buildIncoming(appCtx, caller, fromId, video, getCachedAvatar(avatarUrl), false, avatarUrl, callId));
    fetchAvatarAsync(avatarUrl, () -> {
      if (CALL_GEN.get() != gen) return;
      Bitmap bmp = getCachedAvatar(avatarUrl);
      if (bmp != null) {
        NotificationManagerCompat.from(appCtx).notify(ID_INCOMING, buildIncoming(appCtx, caller, fromId, video, bmp, true, avatarUrl, callId));
      }
    });
  }
  public static Notification buildOngoing(Context c, String title, boolean muted, String otherId, String avatarUrl) {
    return buildOngoing(c, title, muted, otherId, getCachedAvatar(avatarUrl), null);
  }
  public static Notification buildOngoing(Context c, String title, boolean muted, String otherId, String avatarUrl, String callId) {
    return buildOngoing(c, title, muted, otherId, getCachedAvatar(avatarUrl), callId);
  }
  private static Notification buildOngoing(Context c, String title, boolean muted, String otherId, Bitmap avatar, String callId) {
    channels(c);
    Intent open = new Intent(c, MainActivity.class);
    open.putExtra("sar_action", "open_call");
    open.putExtra("fromId", otherId);
    NotificationCompat.Builder b = new NotificationCompat.Builder(c, CH_ONGOING)
      .setSmallIcon(android.R.drawable.sym_call_outgoing)
      .setContentTitle(title)
      .setContentText(muted ? "Chamada em curso · microfone mutado" : "Chamada em curso")
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_LOW)
      .setOngoing(true).setOnlyAlertOnce(true)
      .setUsesChronometer(true).setWhen(System.currentTimeMillis())
      .setContentIntent(activity(c, 20, open))
      .addAction(0, muted ? "Desmutar" : "Mutar",
        broadcast(c, 21, "com.sarscan.app.MUTE", "otherId", otherId, null, null))
      .addAction(0, "Desligar",
        broadcast(c, 22, "com.sarscan.app.END", "otherId", otherId, "callId", callId));
    if (avatar != null) b.setLargeIcon(avatar);
    return b.build();
  }
  public static void refreshIncomingAvatarAsync(Context c, String caller, String fromId, boolean video, String avatarUrl) {
    refreshIncomingAvatarAsync(c, caller, fromId, video, avatarUrl, null);
  }
  public static void refreshIncomingAvatarAsync(Context c, String caller, String fromId, boolean video, String avatarUrl, String callId) {
    Context appCtx = c.getApplicationContext();
    int gen = CALL_GEN.incrementAndGet();
    fetchAvatarAsync(avatarUrl, () -> {
      if (CALL_GEN.get() != gen) return;
      Bitmap bmp = getCachedAvatar(avatarUrl);
      if (bmp != null) {
        NotificationManagerCompat.from(appCtx).notify(ID_INCOMING, buildIncoming(appCtx, caller, fromId, video, bmp, true, avatarUrl, callId));
      }
    });
  }
  public static int messageId(String conversationId) {
    return 5000 + Math.abs((conversationId == null ? "" : conversationId).hashCode() % 10000);
  }
  public static void showMessage(Context c, String sender, String text, String conversationId, String seq, String senderId, String avatarUrl) {
    channels(c);
    Context appCtx = c.getApplicationContext();
    int id = messageId(conversationId);
    NotificationManagerCompat.from(appCtx).notify(id, buildMessage(appCtx, sender, text, conversationId, seq, senderId, getCachedAvatar(avatarUrl), false));
    fetchAvatarAsync(avatarUrl, () -> {
      Bitmap bmp = getCachedAvatar(avatarUrl);
      if (bmp != null) {
        NotificationManagerCompat.from(appCtx).notify(id, buildMessage(appCtx, sender, text, conversationId, seq, senderId, bmp, true));
      }
    });
  }
  private static Notification buildMessage(Context c, String sender, String text, String conversationId, String seq, String senderId, Bitmap avatar, boolean onlyAlertOnce) {
    Intent open = new Intent(c, MainActivity.class);
    open.putExtra("sar_action", "open_url"); open.putExtra("url", "/comunidade?seccao=mensagens&conversa=" + conversationId + "&pessoa=" + senderId);
    androidx.core.app.RemoteInput remoteInput = new androidx.core.app.RemoteInput.Builder("reply_text").setLabel("Responder agora").build();
    Intent reply = new Intent(c, MainActivity.class);
    reply.putExtra("sar_action", "reply"); reply.putExtra("conversationId", conversationId);
    PendingIntent replyPi = PendingIntent.getActivity(c, messageId(conversationId) + 1, reply,
      PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_MUTABLE);
    NotificationCompat.Action replyAction = new NotificationCompat.Action.Builder(
      android.R.drawable.ic_menu_send, "Responder agora", replyPi)
      .addRemoteInput(remoteInput).setAllowGeneratedReplies(false).build();
    NotificationCompat.Builder mb = new NotificationCompat.Builder(c, CH_MSG)
      .setSmallIcon(android.R.drawable.sym_action_chat)
      .setContentTitle(sender)
      .setContentText(text)
      .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true).setOnlyAlertOnce(onlyAlertOnce)
      .setContentIntent(activity(c, messageId(conversationId), open))
      .addAction(android.R.drawable.ic_menu_view, "Marcar como visto",
        broadcast(c, messageId(conversationId) + 2, "com.sarscan.app.MARK_SEEN",
          "conversationId", conversationId, "seq", seq))
      .addAction(replyAction);
    if (avatar != null) mb.setLargeIcon(avatar);
    return mb.build();
  }
  public static void showEnded(Context c, String caller, String fromId, String avatarUrl) {
    channels(c);
    Context appCtx = c.getApplicationContext();
    NotificationManagerCompat.from(appCtx).notify(ID_ENDED, buildEnded(appCtx, caller, fromId, getCachedAvatar(avatarUrl), false));
    fetchAvatarAsync(avatarUrl, () -> {
      Bitmap bmp = getCachedAvatar(avatarUrl);
      if (bmp != null) {
        NotificationManagerCompat.from(appCtx).notify(ID_ENDED, buildEnded(appCtx, caller, fromId, bmp, true));
      }
    });
  }
  private static Notification buildEnded(Context c, String caller, String fromId, Bitmap avatar, boolean onlyAlertOnce) {
    Intent open = new Intent(c, MainActivity.class);
    open.putExtra("sar_action", "open_url");
    open.putExtra("url", "/comunidade?seccao=mensagens&pessoa=" + fromId);
    NotificationCompat.Builder eb = new NotificationCompat.Builder(c, CH_MSG)
      .setSmallIcon(android.R.drawable.sym_call_missed)
      .setContentTitle("Chamada terminada")
      .setContentText(caller != null ? caller + " cancelou a chamada." : "A chamada foi cancelada.")
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true).setOnlyAlertOnce(onlyAlertOnce)
      .setContentIntent(activity(c, 30, open));
    if (avatar != null) eb.setLargeIcon(avatar);
    return eb.build();
  }
  public static void showInvite(Context c, String title, String text, String url, String avatarUrl, String uniqueKey) {
    channels(c);
    Context appCtx = c.getApplicationContext();
    int id = 6000 + Math.abs((uniqueKey == null ? title : uniqueKey).hashCode() % 10000);
    NotificationManagerCompat.from(appCtx).notify(id, buildInvite(appCtx, id, title, text, url, getCachedAvatar(avatarUrl), false));
    fetchAvatarAsync(avatarUrl, () -> {
      Bitmap bmp = getCachedAvatar(avatarUrl);
      if (bmp != null) {
        NotificationManagerCompat.from(appCtx).notify(id, buildInvite(appCtx, id, title, text, url, bmp, true));
      }
    });
  }
  private static Notification buildInvite(Context c, int id, String title, String text, String url, Bitmap avatar, boolean onlyAlertOnce) {
    Intent open = new Intent(c, MainActivity.class);
    open.putExtra("sar_action", "open_url");
    open.putExtra("url", (url != null && !url.isEmpty()) ? url : "/comunidade");
    NotificationCompat.Builder nb = new NotificationCompat.Builder(c, CH_MSG)
      .setSmallIcon(android.R.drawable.ic_dialog_info)
      .setContentTitle(title != null && !title.isEmpty() ? title : "Sar Scan Comunidade")
      .setContentText(text != null && !text.isEmpty() ? text : "Toca para abrir na Comunidade.")
      .setStyle(new NotificationCompat.BigTextStyle().bigText(text != null ? text : ""))
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true).setOnlyAlertOnce(onlyAlertOnce)
      .setContentIntent(activity(c, id, open));
    if (avatar != null) nb.setLargeIcon(avatar);
    return nb.build();
  }
  /** Água via FCM (rede de segurança): só é chamada quando o lembrete
   * local NÃO está agendado, para nunca duplicar. */
  public static void showWater(Context c, String title, String body) {
    channels(c);
    Intent open = new Intent(c, MainActivity.class);
    open.putExtra("sar_action", "open_url");
    open.putExtra("url", "/perfil");
    int icon = c.getResources().getIdentifier("ic_stat_droplet", "drawable", c.getPackageName());
    if (icon == 0) icon = android.R.drawable.ic_dialog_info;
    Notification n = new NotificationCompat.Builder(c, CH_WATER)
      .setSmallIcon(icon)
      .setColor(0xFFAEFF00)
      .setContentTitle(title != null && !title.isEmpty() ? title : "Hora de beber água!")
      .setContentText(body != null && !body.isEmpty() ? body : "Mantenha o corpo hidratado.")
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setCategory(NotificationCompat.CATEGORY_REMINDER)
      .setDefaults(NotificationCompat.DEFAULT_ALL)
      .setAutoCancel(true)
      .setContentIntent(activity(c, 99980, open))
      .build();
    NotificationManagerCompat.from(c).notify(99980, n);
  }
  public static final int ID_WATER_ALARM = 99981;
  public static final String CH_WATER_ALARM = "sar_water_alarm";
  /** Alarme de água: full-screen intent acorda o ecrã bloqueado;
   * som/vibração são da WaterAlarmActivity (loop até Parar/Adiar). */
  public static void showWaterAlarm(Context c, String slot) {
    if (Build.VERSION.SDK_INT >= 26) {
      NotificationManager nm = c.getSystemService(NotificationManager.class);
      NotificationChannel ch = new NotificationChannel(CH_WATER_ALARM,
        "Alarme de água", NotificationManager.IMPORTANCE_HIGH);
      ch.setDescription("Desperta o telemóvel à hora de beber água");
      ch.setSound(null, null);
      ch.enableVibration(false);
      ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
      ch.setBypassDnd(true);
      nm.createNotificationChannel(ch);
    }
    Intent open = new Intent(c, WaterAlarmActivity.class);
    if (slot != null) open.putExtra("slot", slot);
    int icon = c.getResources().getIdentifier("ic_stat_droplet", "drawable", c.getPackageName());
    if (icon == 0) icon = android.R.drawable.ic_dialog_info;
    Notification n = new NotificationCompat.Builder(c, CH_WATER_ALARM)
      .setSmallIcon(icon)
      .setColor(0xFFAEFF00)
      .setContentTitle("Hora de beber água! 💧")
      .setContentText("Toca para parar ou adiar o alarme.")
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setCategory(NotificationCompat.CATEGORY_ALARM)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true).setAutoCancel(false)
      .setContentIntent(activity(c, ID_WATER_ALARM, open))
      .setFullScreenIntent(activity(c, ID_WATER_ALARM + 1, open), true)
      .addAction(0, "Parar", broadcast(c, ID_WATER_ALARM + 2,
        "com.sarscan.app.WATER_STOP", null, null, null, null))
      .addAction(0, "Adiar 10 min", broadcast(c, ID_WATER_ALARM + 3,
        "com.sarscan.app.WATER_SNOOZE", null, null, null, null))
      .build();
    NotificationManagerCompat.from(c).notify(ID_WATER_ALARM, n);
  }
  public static void cancelWaterAlarm(Context c) {
    NotificationManagerCompat.from(c).cancel(ID_WATER_ALARM);
  }
  public static void cancelIncoming(Context c) {
    CALL_GEN.incrementAndGet();
    NotificationManagerCompat.from(c).cancel(ID_INCOMING);
  }
  public static void cancelMessage(Context c, String conversationId) {
    NotificationManagerCompat.from(c).cancel(messageId(conversationId));
  }
}
