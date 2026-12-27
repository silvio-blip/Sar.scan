package com.sarscan.app;
import android.app.ActivityManager;
import android.content.Context;
import androidx.annotation.NonNull;
import com.capacitorjs.plugins.pushnotifications.MessagingService;
import com.google.firebase.messaging.RemoteMessage;
import java.util.Map;
/** FCM data-only de chamada/mensagem tratado nativamente (app fechada
 * acorda a tocar/vibrar com botões). Outros pushes: comportamento
 * normal do plugin Capacitor (super). Conteúdo de mensagem NUNCA vem
 * no push (E2E): aqui só nome do remetente; o texto desencriptado no
 * dispositivo substitui a notificação via plugin quando o JS acorda. */
public class SarMessagingService extends MessagingService {
  @Override public void onMessageReceived(@NonNull RemoteMessage msg) {
    Map<String, String> d = msg.getData();
    String kind = d.get("kind");
    if ("call".equals(kind)) {
      if (isForeground()) { super.onMessageReceived(msg); return; }
      String caller = d.getOrDefault("callerName", "Sar Scan");
      CallForegroundService.start(this, caller, d.get("fromUserId"), true,
        "1".equals(d.get("video")), false, d.get("callerAvatar"));
      return;
    }
    if ("call-ended".equals(kind)) {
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
      if (isForeground()) { super.onMessageReceived(msg); return; }
      String sender = d.getOrDefault("callerName", "Nova mensagem");
      String text = d.get("body");
      CallNotifications.showMessage(this, sender,
        (text != null && !text.isEmpty()) ? text : "Enviou-te uma mensagem na Comunidade.",
        d.get("conversationId"), d.get("seq"), d.get("fromUserId"), d.get("callerAvatar"));
      return;
    }
    super.onMessageReceived(msg);
  }
  private boolean isForeground() {
    // App aberta no ecrã: nada de push/ring do sistema, a chamada e a
    // mensagem acontecem direto dentro da app (realtime/banner interno).
    if (AppForeground.isVisible()) return true;
    try {
      ActivityManager am = (ActivityManager) getSystemService(Context.ACTIVITY_SERVICE);
      for (ActivityManager.RunningAppProcessInfo p : am.getRunningAppProcesses()) {
        if (p.processName.equals(getPackageName()))
          return p.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_FOREGROUND
            || p.importance == ActivityManager.RunningAppProcessInfo.IMPORTANCE_VISIBLE;
      }
    } catch (Throwable ignored) {}
    return false;
  }
}
