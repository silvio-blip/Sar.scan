package com.sarscan.app;
import android.content.*;
import org.json.*;
/** Fila de ações vindas de notificações nativas (atender/recusar/responder/
 * visto/mutar/desligar) para o JS processar quando a app abre/acorda.
 * Guardado só neste dispositivo. */
public class NativeActionQueue {
  private static final String PREFS = "sar_native_actions";
  public static synchronized void add(Context c, JSONObject a) {
    try {
      SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      if (!a.has("id")) a.put("id", java.util.UUID.randomUUID().toString());
      JSONArray arr = new JSONArray(p.getString("queue", "[]"));
      arr.put(a);
      p.edit().putString("queue", arr.toString()).apply();
      // Acorda o JS já se o processo estiver vivo (plugin ouve este broadcast).
      Intent i = new Intent("com.sarscan.app.NATIVE_ACTION");
      i.setPackage(c.getPackageName());
      i.putExtra("action", a.toString());
      c.sendBroadcast(i);
    } catch (Exception ignored) {}
  }
  public static synchronized String consume(Context c) {
    SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    String q = p.getString("queue", "[]");
    p.edit().remove("queue").apply();
    return q;
  }
  public static void putSession(Context c, String url, String anon, String token, String userId) {
    c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).edit()
      .putString("sb_url", url).putString("sb_anon", anon)
      .putString("sb_token", token).putString("sb_user", userId).apply();
  }
  public static String get(Context c, String k) {
    return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(k, null);
  }
  /** Avisar JÁ o outro telemóvel para parar de tocar/vibrar via
   * servidor (push call-ended), mesmo com realtime/JS mortos. */
  public static void notifyCallEnded(Context c, String targetId) {
    String token = get(c, "sb_token");
    if (token == null || targetId == null) return;
    new Thread(() -> {
      try {
        java.net.HttpURLConnection conn = (java.net.HttpURLConnection)
          new java.net.URL("https://sar-scan.vercel.app/api/community/notify").openConnection();
        conn.setRequestMethod("POST");
        conn.setRequestProperty("Authorization", "Bearer " + token);
        conn.setRequestProperty("Content-Type", "application/json");
        conn.setDoOutput(true);
        JSONObject payload = new JSONObject();
        payload.put("targetUserId", targetId);
        payload.put("kind", "call-ended");
        conn.getOutputStream().write(payload.toString().getBytes("UTF-8"));
        conn.getResponseCode();
        conn.disconnect();
      } catch (Exception ignored) {}
    }).start();
  }
  /** PATCH REST Supabase com a sessão guardada (recusar/desligar/visto sem
   * abrir a app). Best-effort em thread própria. */
  public static void supabasePatch(Context c, String path, String jsonBody) {
    String url = get(c, "sb_url"), anon = get(c, "sb_anon"), token = get(c, "sb_token");
    if (url == null || anon == null || token == null) return;
    new Thread(() -> {
      try {
        java.net.HttpURLConnection conn = (java.net.HttpURLConnection)
          new java.net.URL(url + "/rest/v1/" + path).openConnection();
        conn.setRequestMethod("PATCH");
        conn.setRequestProperty("apikey", anon);
        conn.setRequestProperty("Authorization", "Bearer " + token);
        conn.setRequestProperty("Content-Type", "application/json");
        conn.setDoOutput(true);
        conn.getOutputStream().write(jsonBody.getBytes("UTF-8"));
        conn.getResponseCode();
        conn.disconnect();
      } catch (Exception ignored) {}
    }).start();
  }
}
