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
  public static final String CH_CALL = "sar_call_incoming";
  public static final String CH_ONGOING = "sar_call_ongoing";
  public static final String CH_MSG = "sar_messages";

  public static void channels(Context c) {
    if (Build.VERSION.SDK_INT < 26) return;
    NotificationManager nm = c.getSystemService(NotificationManager.class);
    NotificationChannel call = new NotificationChannel(CH_CALL, "Chamadas Sar Scan", NotificationManager.IMPORTANCE_HIGH);
    call.setDescription("Chamada a entrar: toca, vibra e aparece no ecrã");
    call.setSound(null, null); // som = ringtone do sistema em loop no serviço
    call.enableVibration(true);
    call.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
    nm.createNotificationChannel(call);
    NotificationChannel on = new NotificationChannel(CH_ONGOING, "Chamada em curso", NotificationManager.IMPORTANCE_LOW);
    on.setSound(null, null);
    nm.createNotificationChannel(on);
    NotificationChannel msg = new NotificationChannel(CH_MSG, "Mensagens Sar Scan", NotificationManager.IMPORTANCE_HIGH);
    msg.enableVibration(true);
    nm.createNotificationChannel(msg);
  }
  private static PendingIntent activity(Context c, int code, Intent i) {
    i.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_NEW_TASK);
    return PendingIntent.getActivity(c, code, i,
      PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }
  private static PendingIntent broadcast(Context c, int code, String action, String k1, String v1, String k2, String v2) {
    Intent i = new Intent(c, CallActionReceiver.class);
    i.setAction(action);
    if (k1 != null) i.putExtra(k1, v1);
    if (k2 != null) i.putExtra(k2, v2);
    return PendingIntent.getBroadcast(c, code, i,
      PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
  }
  /** Foto de perfil exata de quem liga/envia (large icon + Person).
   * FCM/service correm fora da main thread; timeout curto p/ a
   * notificação nunca ficar presa à espera da rede. */
  static Bitmap loadAvatar(String url) {
    if (url == null || url.isEmpty()) return null;
    HttpURLConnection conn = null;
    try {
      conn = (HttpURLConnection) new URL(url).openConnection();
      conn.setConnectTimeout(2500); conn.setReadTimeout(2500);
      conn.setInstanceFollowRedirects(true);
      try (InputStream in = conn.getInputStream()) {
        Bitmap bmp = BitmapFactory.decodeStream(in);
        if (bmp == null) return null;
        int size = Math.min(bmp.getWidth(), bmp.getHeight());
        Bitmap sq = Bitmap.createBitmap(bmp, (bmp.getWidth()-size)/2, (bmp.getHeight()-size)/2, size, size);
        return Bitmap.createScaledBitmap(sq, 256, 256, true);
      }
    } catch (Throwable e) { return null; }
    finally { if (conn != null) conn.disconnect(); }
  }
  private static androidx.core.app.Person person(String name, Bitmap avatar) {
    androidx.core.app.Person.Builder pb = new androidx.core.app.Person.Builder().setName(name).setImportant(true);
    if (avatar != null) pb.setIcon(androidx.core.graphics.drawable.IconCompat.createWithBitmap(avatar));
    return pb.build();
  }
  public static Notification buildIncoming(Context c, String caller, String fromId, boolean video, String avatarUrl) {
    channels(c);
    Intent open = new Intent(c, MainActivity.class);
    open.putExtra("sar_action", "open_url");
    open.putExtra("url", "/comunidade?seccao=mensagens&pessoa=" + fromId);
    Intent answer = new Intent(c, MainActivity.class);
    answer.putExtra("sar_action", "answer"); answer.putExtra("fromId", fromId);
    PendingIntent answerPi = activity(c, 11, answer);
    PendingIntent declinePi = broadcast(c, 12, "com.sarscan.app.DECLINE", "fromId", fromId, null, null);
    String title = caller + " está a ligar-te";
    NotificationCompat.Builder b = new NotificationCompat.Builder(c, CH_CALL)
      .setSmallIcon(android.R.drawable.sym_call_incoming)
      .setContentTitle(title)
      .setContentText(video ? "Chamada de vídeo Sar Scan" : "Chamada de voz Sar Scan")
      .setCategory(NotificationCompat.CATEGORY_CALL)
      .setPriority(NotificationCompat.PRIORITY_MAX)
      .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
      .setOngoing(true).setAutoCancel(false)
      .setContentIntent(activity(c, 10, open))
      .setFullScreenIntent(activity(c, 13, open), true);
    // SÓ 2 botões (Zerox): o CallStyle já traz Recusar+Atender; as
    // addAction duplicadas faziam aparecer Recusar/Recusar/Atender.
    Bitmap avatar = loadAvatar(avatarUrl);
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
    channels(c);
    NotificationManagerCompat.from(c).notify(ID_INCOMING, buildIncoming(c, caller, fromId, video, avatarUrl));
  }
  public static Notification buildOngoing(Context c, String title, boolean muted, String otherId, String avatarUrl) {
    channels(c);
    Intent open = new Intent(c, MainActivity.class);
    open.putExtra("sar_action", "open_call");
    open.putExtra("fromId", otherId);
    Bitmap avatar = loadAvatar(avatarUrl);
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
        broadcast(c, 22, "com.sarscan.app.END", "otherId", otherId, null, null));
    if (avatar != null) b.setLargeIcon(avatar);
    return b.build();
  }
  public static int messageId(String conversationId) {
    return 5000 + Math.abs((conversationId == null ? "" : conversationId).hashCode() % 10000);
  }
  public static void showMessage(Context c, String sender, String text, String conversationId, String seq, String senderId, String avatarUrl) {
    channels(c);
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
    Bitmap avatar = loadAvatar(avatarUrl);
    NotificationCompat.Builder mb = new NotificationCompat.Builder(c, CH_MSG)
      .setSmallIcon(android.R.drawable.sym_action_chat)
      .setContentTitle(sender)
      .setContentText(text)
      .setStyle(new NotificationCompat.BigTextStyle().bigText(text))
      .setCategory(NotificationCompat.CATEGORY_MESSAGE)
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
      .setContentIntent(activity(c, messageId(conversationId), open))
      .addAction(android.R.drawable.ic_menu_view, "Marcar como visto",
        broadcast(c, messageId(conversationId) + 2, "com.sarscan.app.MARK_SEEN",
          "conversationId", conversationId, "seq", seq))
      .addAction(replyAction);
    if (avatar != null) mb.setLargeIcon(avatar);
    NotificationManagerCompat.from(c).notify(messageId(conversationId), mb.build());
  }
  public static void showEnded(Context c, String caller, String fromId, String avatarUrl) {
    channels(c);
    Intent open = new Intent(c, MainActivity.class);
    open.putExtra("sar_action", "open_url");
    open.putExtra("url", "/comunidade?seccao=mensagens&pessoa=" + fromId);
    Bitmap avatar = loadAvatar(avatarUrl);
    NotificationCompat.Builder eb = new NotificationCompat.Builder(c, CH_MSG)
      .setSmallIcon(android.R.drawable.sym_call_missed)
      .setContentTitle("Chamada terminada")
      .setContentText(caller != null ? caller + " cancelou a chamada." : "A chamada foi cancelada.")
      .setPriority(NotificationCompat.PRIORITY_HIGH)
      .setAutoCancel(true)
      .setContentIntent(activity(c, 30, open));
    if (avatar != null) eb.setLargeIcon(avatar);
    NotificationManagerCompat.from(c).notify(ID_ENDED, eb.build());
  }
  public static void cancelIncoming(Context c) { NotificationManagerCompat.from(c).cancel(ID_INCOMING); }
  public static void cancelMessage(Context c, String conversationId) {
    NotificationManagerCompat.from(c).cancel(messageId(conversationId));
  }
}
