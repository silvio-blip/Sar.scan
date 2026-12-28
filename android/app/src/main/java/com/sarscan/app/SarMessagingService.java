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
      String fromId = d.getOrDefault("fromUserId", "");
      String callId = d.getOrDefault("callId", "");
      String ck = "call:" + fromId + (callId.isEmpty() ? "" : ":" + callId);
      long now = System.currentTimeMillis();
      // Se veio um callId distinto, nunca bloquear retry logo após recusar.
      long lastTs = dedupe.getLong(ck, 0);
      long window = callId.isEmpty() ? 1500L : 60_000L;
      if (lastTs > 0 && now - lastTs < window) return; // FCM duplicado
      dedupe.edit()
        .putLong(ck, now)
        .putString("active_call_id:" + fromId, callId)
        .putLong("active_call_ts:" + fromId, now)
        .apply();
      // Nova chamada limpa ações antigas de recusa/fim que poderiam matar esta chamada.
      NativeActionQueue.clearStaleCallActions(this, fromId);
      if (isForeground()) { super.onMessageReceived(msg); return; }
      String caller = d.getOrDefault("callerName", "Sar Scan");
      boolean video = "1".equals(d.get("video"));
      String avatar = d.get("callerAvatar");
      try {
        CallForegroundService.start(this, caller, fromId, true, video, false, avatar, callId);
      } catch (Throwable ignored) {
        SystemRingtonePlayer.play(this);
        CallNotifications.showIncoming(this, caller, fromId, video, avatar, callId);
      }
      return;
    }
    if ("call-ended".equals(kind)) {
      String fromId = d.getOrDefault("fromUserId", "");
      String callId = d.getOrDefault("callId", "");
      String activeCallId = dedupe.getString("active_call_id:" + fromId, "");
      long activeCallTs = dedupe.getLong("active_call_ts:" + fromId, 0);
      long now = System.currentTimeMillis();
      // Ignorar call-ended atrasado de uma chamada anterior quando já entrou uma nova.
      if (!callId.isEmpty() && !activeCallId.isEmpty() && !callId.equals(activeCallId) && (now - activeCallTs) < 90_000L) {
        return;
      }
      android.content.SharedPreferences.Editor ed = dedupe.edit();
      ed.remove("call:" + fromId);
      if (!callId.isEmpty()) ed.remove("call:" + fromId + ":" + callId);
      ed.remove("active_call_id:" + fromId);
      ed.remove("active_call_ts:" + fromId);
      ed.apply();
      CallForegroundService.stop(this);
      CallNotifications.cancelIncoming(this);
      if (!isForeground()) CallNotifications.showEnded(this, d.get("callerName"), fromId, d.get("callerAvatar"));
      try {
        org.json.JSONObject a = new org.json.JSONObject();
        a.put("type", "callEnded");
        a.put("fromId", fromId);
        if (!callId.isEmpty()) a.put("callId", callId);
        NativeActionQueue.add(this, a);
      } catch (Exception ignored) {}
      return;
    }
    if ("message".equals(kind)) {
      String convId = d.getOrDefault("conversationId", "");
      String seq = d.getOrDefault("seq", "");
      String text = d.get("body");
      long now = System.currentTimeMillis();
      // Dedupe com expiração: nunca bloquear para sempre uma conversa se seq vier vazio/repetido.
      String mk = !seq.isEmpty()
        ? ("msg:" + convId + ":" + seq)
        : ("msg:" + convId + ":h:" + String.valueOf((text == null ? "" : text).hashCode()));
      long prevTs = dedupe.getLong(mk, 0L);
      long ttlMs = !seq.isEmpty() ? 10 * 60_000L : 8_000L;
      if (prevTs > 0 && (now - prevTs) < ttlMs) return;
      pruneOldMessageKeys(dedupe, now);
      dedupe.edit().putLong(mk, now).apply();
      if (convId != null && !convId.isEmpty() && seq != null && seq.matches("^\\d+$")) {
        String myId = NativeActionQueue.get(this, "sb_user");
        if (myId != null && myId.matches("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
            && convId.matches("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")) {
          long s = Long.parseLong(seq);
          NativeActionQueue.supabasePatch(this,
            "conversation_members?conversation_id=eq." + convId + "&user_id=eq." + myId + "&or=(last_delivered_seq.is.null,last_delivered_seq.lt." + s + ")",
            "{\"last_delivered_seq\":" + s + "}");
        }
      }
      if (isForeground()) { super.onMessageReceived(msg); return; }
      String sender = d.getOrDefault("callerName", "Nova mensagem");
      String groupTitle = d.get("groupTitle");
      boolean isGroup = groupTitle != null && !groupTitle.isEmpty();
      String title = isGroup ? groupTitle : sender;
      String body = (text != null && !text.isEmpty()) ? text : "Enviou-te uma mensagem na Comunidade.";
      CallNotifications.showMessage(this, title, sender, body,
        convId, seq, d.get("fromUserId"), d.get("callerAvatar"), isGroup);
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
        // Modo Alarme (no servidor ou local) sem alarme local: FCM desperta
        // como alarme completo com som + vibração em vez de push simples.
        boolean alarmMode = "alarm".equals(d.get("mode")) || WaterAlarms.alarmMode(this);
        if (alarmMode) WaterAlarms.fire(this, d.get("slot"));
        else CallNotifications.showWater(this, d.get("title"), d.get("body"));
      }
      return;
    }
    super.onMessageReceived(msg);
  }
  private void pruneOldMessageKeys(android.content.SharedPreferences dedupe, long now) {
    try {
      Map<String, ?> all = dedupe.getAll();
      if (all.size() < 250) return;
      android.content.SharedPreferences.Editor ed = dedupe.edit();
      for (Map.Entry<String, ?> entry : all.entrySet()) {
        String key = entry.getKey();
        if (key != null && key.startsWith("msg:")) {
          Object val = entry.getValue();
          if (val instanceof Boolean || (val instanceof Long && (now - (Long) val) > 15 * 60_000L)) {
            ed.remove(key);
          }
        }
      }
      ed.apply();
    } catch (Throwable ignored) {}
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
