package com.sarscan.app;
import android.content.*;
import org.json.JSONObject;
/** Botões das notificações nativas sem abrir a app: Recusar/Desligar
 * sinalizam já o outro telemóvel (PATCH active_calls com a sessão),
 * Mutar/Visto enfileiram para o JS + broadcast imediato se vivo. */
public class CallActionReceiver extends BroadcastReceiver {
  private static boolean isUuid(String s) {
    return s != null && s.matches("^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$");
  }
  public void onReceive(Context c, Intent i) {
    String action = i.getAction() == null ? "" : i.getAction();
    String fromId = i.getStringExtra("fromId");
    String otherId = i.getStringExtra("otherId");
    String conversationId = i.getStringExtra("conversationId");
    String seq = i.getStringExtra("seq");
    if (action.endsWith("WATER_STOP") || action.endsWith("WATER_SNOOZE")) {
      if (action.endsWith("WATER_SNOOZE")) WaterAlarms.snooze(c, 10);
      CallNotifications.cancelWaterAlarm(c);
      Intent stop = new Intent("com.sarscan.app.WATER_ALARM_STOP");
      stop.setPackage(c.getPackageName());
      c.sendBroadcast(stop);
      return;
    }
    String myId = NativeActionQueue.get(c, "sb_user");
    try {
      JSONObject a = new JSONObject();
      if (action.endsWith("DECLINE")) {
        CallForegroundService.stop(c);
        CallNotifications.cancelIncoming(c);
        if (isUuid(myId) && isUuid(fromId))
          NativeActionQueue.supabasePatch(c,
            "active_calls?caller_id=eq." + fromId + "&receiver_id=eq." + myId,
            "{\"status\":\"rejected\",\"end_reason\":\"rejected\"}");
        if (isUuid(fromId)) NativeActionQueue.notifyCallEnded(c, fromId);
        a.put("type", "decline"); a.put("fromId", fromId);
      } else if (action.endsWith("END")) {
        CallForegroundService.stop(c);
        CallNotifications.cancelIncoming(c);
        if (isUuid(myId) && isUuid(otherId))
          NativeActionQueue.supabasePatch(c,
            "active_calls?or=(and(caller_id.eq." + myId + ",receiver_id.eq." + otherId
              + "),and(caller_id.eq." + otherId + ",receiver_id.eq." + myId + "))",
            "{\"status\":\"ended\",\"end_reason\":\"ended\"}");
        if (isUuid(otherId)) NativeActionQueue.notifyCallEnded(c, otherId);
        a.put("type", "end"); a.put("fromId", otherId);
      } else if (action.endsWith("MUTE")) {
        a.put("type", "mute"); a.put("fromId", otherId);
      } else if (action.endsWith("MARK_SEEN")) {
        CallNotifications.cancelMessage(c, conversationId);
        if (isUuid(myId) && isUuid(conversationId) && seq != null && seq.matches("^\\d+$"))
          NativeActionQueue.supabasePatch(c,
            "conversation_members?conversation_id=eq." + conversationId + "&user_id=eq." + myId + "&last_read_seq=lt." + Long.parseLong(seq),
            "{\"last_read_seq\":" + Long.parseLong(seq) + "}");
        a.put("type", "markSeen"); a.put("conversationId", conversationId); a.put("seq", seq);
      } else return;
      NativeActionQueue.add(c, a);
    } catch (Exception ignored) {}
  }
}
