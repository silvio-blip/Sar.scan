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
    String callId = i.getStringExtra("callId");
    String conversationId = i.getStringExtra("conversationId");
    String seq = i.getStringExtra("seq");
    if (action.endsWith("WATER_STOP") || action.endsWith("WATER_SNOOZE")) {
      WaterAlarmPlayer.stop();
      if (action.endsWith("WATER_SNOOZE")) WaterAlarms.snooze(c, 10);
      CallNotifications.cancelWaterAlarm(c);
      Intent stop = new Intent("com.sarscan.app.WATER_ALARM_STOP");
      stop.setPackage(c.getPackageName());
      c.sendBroadcast(stop);
      return;
    }
    String myId = NativeActionQueue.get(c, "sb_user");
    android.content.SharedPreferences dedupe = c.getSharedPreferences("sar_push_dedupe", Context.MODE_PRIVATE);
    try {
      JSONObject a = new JSONObject();
      if (action.endsWith("DECLINE")) {
        CallForegroundService.stop(c);
        CallNotifications.cancelIncoming(c);
        if (fromId != null && !fromId.isEmpty()) {
          android.content.SharedPreferences.Editor ed = dedupe.edit();
          ed.remove("call:" + fromId);
          if (callId != null && !callId.isEmpty()) ed.remove("call:" + fromId + ":" + callId);
          ed.remove("active_call_id:" + fromId);
          ed.remove("active_call_ts:" + fromId);
          ed.apply();
        }
        if (isUuid(myId) && isUuid(fromId))
          NativeActionQueue.supabasePatch(c,
            "active_calls?caller_id=eq." + fromId + "&receiver_id=eq." + myId + "&status=in.(ringing,connected)",
            "{\"status\":\"rejected\",\"end_reason\":\"rejected\"}");
        if (isUuid(fromId)) NativeActionQueue.notifyCallEnded(c, fromId, callId);
        a.put("type", "decline"); a.put("fromId", fromId);
        if (callId != null && !callId.isEmpty()) a.put("callId", callId);
      } else if (action.endsWith("END")) {
        CallForegroundService.stop(c);
        CallNotifications.cancelIncoming(c);
        if (otherId != null && !otherId.isEmpty()) {
          android.content.SharedPreferences.Editor ed = dedupe.edit();
          ed.remove("call:" + otherId);
          if (callId != null && !callId.isEmpty()) ed.remove("call:" + otherId + ":" + callId);
          ed.remove("active_call_id:" + otherId);
          ed.remove("active_call_ts:" + otherId);
          ed.apply();
        }
        if (isUuid(myId) && isUuid(otherId))
          NativeActionQueue.supabasePatch(c,
            "active_calls?or=(and(caller_id.eq." + myId + ",receiver_id.eq." + otherId
              + "),and(caller_id.eq." + otherId + ",receiver_id.eq." + myId + "))&status=in.(ringing,connected)",
            "{\"status\":\"ended\",\"end_reason\":\"ended\"}");
        if (isUuid(otherId)) NativeActionQueue.notifyCallEnded(c, otherId, callId);
        a.put("type", "end"); a.put("fromId", otherId);
        if (callId != null && !callId.isEmpty()) a.put("callId", callId);
      } else if (action.endsWith("MUTE")) {
        a.put("type", "mute"); a.put("fromId", otherId);
      } else if (action.endsWith("MARK_SEEN")) {
        CallNotifications.cancelMessage(c, conversationId);
        if (isUuid(myId) && isUuid(conversationId) && seq != null && seq.matches("^\\d+$")) {
          long s = Long.parseLong(seq);
          NativeActionQueue.supabasePatch(c,
            "conversation_members?conversation_id=eq." + conversationId + "&user_id=eq." + myId + "&or=(last_read_seq.is.null,last_read_seq.lt." + s + ")",
            "{\"last_read_seq\":" + s + "}");
        }
        a.put("type", "markSeen"); a.put("conversationId", conversationId); a.put("seq", seq);
      } else if (action.endsWith("REPLY")) {
        android.os.Bundle results = androidx.core.app.RemoteInput.getResultsFromIntent(i);
        CharSequence text = results != null ? results.getCharSequence("reply_text") : null;
        if (text == null || text.toString().trim().isEmpty()) return;
        String replyText = text.toString().trim();
        CallNotifications.appendSelfReply(c, conversationId, replyText);
        if (isUuid(myId) && isUuid(conversationId) && seq != null && seq.matches("^\\d+$")) {
          long s = Long.parseLong(seq);
          NativeActionQueue.supabasePatch(c,
            "conversation_members?conversation_id=eq." + conversationId + "&user_id=eq." + myId + "&or=(last_read_seq.is.null,last_read_seq.lt." + s + ")",
            "{\"last_read_seq\":" + s + "}");
        }
        a.put("type", "reply"); a.put("conversationId", conversationId); a.put("text", replyText);
        if (seq != null && !seq.isEmpty()) a.put("seq", seq);
      } else return;
      NativeActionQueue.add(c, a);
    } catch (Exception ignored) {}
  }
}
