package com.sarscan.app;
import android.app.KeyguardManager;
import android.content.Context;
import android.os.PowerManager;
import androidx.annotation.NonNull;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;
/** FCM data-only de chamada/mensagem/convites tratado nativamente (app fechada
 * acorda a tocar/vibrar com botões e avatar do remetente). */
public class SarMessagingService extends MessagingService {
  @Override public void onMessageReceived(@NonNull RemoteMessage msg) {
    PowerManager.WakeLock wl = null;
    try {
      PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
      if (pm != null) {
        wl = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sarscan:fcm_delivery");
        wl.setReferenceCounted(false);
        wl.acquire(8_000L);
      }
    } catch (Throwable ignored) {}
    try {
      handleMessage(msg);
    } finally {
      if (wl != null) {
        try { if (wl.isHeld()) wl.release(); } catch (Throwable ignored) {}
      }
    }
  }
  private void handleMessage(@NonNull RemoteMessage msg) {
    Map<String, String> d = msg.getData();
    String kind = d.get("kind");
    android.content.SharedPreferences dedupe = getSharedPreferences("sar_push_dedupe", Context.MODE_PRIVATE);
    if ("call".equals(kind)) {
      String ck = "call:" + d.getOrDefault("fromUserId", "");
      long now = System.currentTimeMillis();
      if (now - dedupe.getLong(ck, 0) < 4000) return; // FCM duplicado
      dedupe.edit().putLong(ck, now).apply();
      if (isForeground()) { super.onMessageReceived(msg); return; }
      String caller = d.getOrDefault("callerName", "Sar Scan");
      try {
        CallForegroundService.start(this, caller, d.get("fromUserId"), true,
          "1".equals(d.get("video")), false, d.get("callerAvatar"));
      } catch (Throwable ignored) {
        CallNotifications.showIncoming(this, caller, d.get("fromUserId"),
          "1".equals(d.get("video")), d.get("callerAvatar"));
      }
      return;
    }
    if ("call-ended".equals(kind)) {
      dedupe.edit().remove("call:" + d.getOrDefault("fromUserId", "")).apply();
      CallForegroundService.stop(this);
      CallNotifications.cancelIncoming(this);
      if (!isForeground()) CallNotifications.showEnded(this, d.get("callerName"), d.get("fromUserId"), d.get("callerAvatar"));
      try {
        org.json.JSONObject a = new org.json.JSONObject();
        a.put("type", "callEnded"); a.put("fromId", d.get("fromUserId"));
        NativeActionQueue.add(this, a);
      } catch (Exception ignored) {}
      return;
    }
    if ("message".equals(kind)) {
      String mk = "msg:" + d.getOrDefault("conversationId", "") + ":" + d.getOrDefault("seq", "");
      if (dedupe.getBoolean(mk, false)) return; // replay push: uma vez só
      dedupe.edit().putBoolean(mk, true).apply();
      if (isForeground()) { super.onMessageReceived(msg); return; }
      String sender = d.getOrDefault("callerName", "Nova mensagem");
      String text = d.get("body");
      String groupTitle = d.get("groupTitle");
      boolean isGroup = groupTitle != null && !groupTitle.isEmpty();
      String title = isGroup ? groupTitle : sender;
      String body = (text != null && !text.isEmpty()) ? text : "Enviou-te uma mensagem na Comunidade.";
      if (isGroup) body = sender + ": " + body;
      CallNotifications.showMessage(this, title, body,
        d.get("conversationId"), d.get("seq"), d.get("fromUserId"), d.get("callerAvatar"));
      return;
    }
    if ("friend_request".equals(kind) || "run".equals(kind) || "group_invite".equals(kind)) {
      String sender = d.getOrDefault("callerName", "Sar Scan");
      String title = d.get("title");
      if (title == null || title.isEmpty()) {
        title = "friend_request".equals(kind)
          ? ("Pedido de amizade de " + sender)
          : "group_invite".equals(kind)
            ? ("Convite para grupo de " + sender)
            : ("Convite de corrida de " + sender);
      }
      String text = d.get("body");
      String uniqueKey = kind + ":" + d.getOrDefault("fromUserId", "") + ":" + d.getOrDefault("conversationId", "");
      CallNotifications.showInvite(this, title, text, d.get("url"), d.get("callerAvatar"), uniqueKey);
      return;
    }
    if ("water".equals(kind)) {
      // Lembrete local agendado dispara sozinho (aberta/fechada):
      // FCM é só rede de segurança, nunca duplicar.
      boolean local = getSharedPreferences("sar_water", Context.MODE_PRIVATE)
        .getBoolean("local_scheduled", false);
      if (!local) {
        // Modo Alarme sem alarme local (ex.: reinstalou): FCM desperta
        // como alarme em vez de push simples. Com local, nunca duplica.
        if (WaterAlarms.alarmMode(this)) WaterAlarms.fire(this, null);
        else CallNotifications.showWater(this, d.get("title"), d.get("body"));
      }
      return;
    }
    super.onMessageReceived(msg);
  }
  private boolean isForeground() {
    if (!AppForeground.isVisible()) return false;
    try {
      PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
      if (pm != null && !pm.isInteractive()) return false;
      KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
      if (km != null && km.isKeyguardLocked()) return false;
    } catch (Throwable ignored) {}
    return true;
  }
}
