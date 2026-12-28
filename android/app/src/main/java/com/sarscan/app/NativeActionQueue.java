package com.sarscan.app;
import android.content.*;
import org.json.*;
/** Fila de ações vindas de notificações nativas (atender/recusar/responder/
 * visto/mutar/desligar) para o JS processar quando a app abre/acorda.
 * Guardado só neste dispositivo. */
public class NativeActionQueue {
  private static final String PREFS = "sar_native_actions";
  private static final String DEFAULT_API_BASE = "https://sar-scan.vercel.app";
  private static final long CALL_ACTION_TTL_MS = 90_000L;

  private static boolean isCallActionType(String type) {
    return "incoming".equals(type) || "answer".equals(type)
      || "decline".equals(type) || "end".equals(type) || "callEnded".equals(type);
  }

  public static synchronized void add(Context c, JSONObject a) {
    try {
      SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      long now = System.currentTimeMillis();
      if (!a.has("id")) a.put("id", java.util.UUID.randomUUID().toString());
      if (!a.has("ts")) a.put("ts", now);
      String newType = a.optString("type", "");
      String newFrom = a.optString("fromId", "");
      JSONArray oldArr = new JSONArray(p.getString("queue", "[]"));
      JSONArray arr = new JSONArray();
      for (int i = 0; i < oldArr.length(); i++) {
        JSONObject item = oldArr.optJSONObject(i);
        if (item == null) continue;
        String t = item.optString("type", "");
        long ts = item.optLong("ts", now);
        if (isCallActionType(t) && (now - ts) > CALL_ACTION_TTL_MS) continue;
        // Nova chamada/resposta do mesmo utilizador limpa ações antigas de recusa/fim.
        if (("incoming".equals(newType) || "answer".equals(newType))
            && isCallActionType(t)
            && (newFrom.isEmpty() || newFrom.equals(item.optString("fromId", "")))
            && ("decline".equals(t) || "end".equals(t) || "callEnded".equals(t))) {
          continue;
        }
        // Nova recusa/fim remove incoming/answer anteriores do mesmo utilizador.
        if (("decline".equals(newType) || "end".equals(newType) || "callEnded".equals(newType))
            && ("incoming".equals(t) || "answer".equals(t))
            && (newFrom.isEmpty() || newFrom.equals(item.optString("fromId", "")))) {
          continue;
        }
        arr.put(item);
      }
      arr.put(a);
      p.edit().putString("queue", arr.toString()).apply();
      // Acorda o JS já se o processo estiver vivo (plugin ouve este broadcast).
      Intent i = new Intent("com.sarscan.app.NATIVE_ACTION");
      i.setPackage(c.getPackageName());
      i.putExtra("action", a.toString());
      c.sendBroadcast(i);
    } catch (Exception ignored) {}
  }

  /** Remove ações antigas de fim/recusa/incoming para um utilizador antes de tocar nova chamada. */
  public static synchronized void clearStaleCallActions(Context c, String fromId) {
    try {
      SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
      long now = System.currentTimeMillis();
      JSONArray oldArr = new JSONArray(p.getString("queue", "[]"));
      JSONArray arr = new JSONArray();
      for (int i = 0; i < oldArr.length(); i++) {
        JSONObject item = oldArr.optJSONObject(i);
        if (item == null) continue;
        String t = item.optString("type", "");
        long ts = item.optLong("ts", now);
        if (isCallActionType(t) && (now - ts) > CALL_ACTION_TTL_MS) continue;
        if (("decline".equals(t) || "end".equals(t) || "callEnded".equals(t))
            && (fromId == null || fromId.isEmpty() || fromId.equals(item.optString("fromId", "")))) {
          continue;
        }
        arr.put(item);
      }
      p.edit().putString("queue", arr.toString()).apply();
    } catch (Exception ignored) {}
  }

  public static synchronized String consume(Context c) {
    SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    String raw = p.getString("queue", "[]");
    p.edit().remove("queue").apply();
    try {
      long now = System.currentTimeMillis();
      JSONArray oldArr = new JSONArray(raw);
      JSONArray filtered = new JSONArray();
      for (int i = 0; i < oldArr.length(); i++) {
        JSONObject item = oldArr.optJSONObject(i);
        if (item == null) continue;
        String t = item.optString("type", "");
        long ts = item.optLong("ts", now);
        if (isCallActionType(t) && (now - ts) > CALL_ACTION_TTL_MS) continue;
        filtered.put(item);
      }
      return filtered.toString();
    } catch (Exception ignored) {
      return raw;
    }
  }

  /** Mantém ações de chamada na fila enquanto o JS ainda não tem user.id carregado. */
  public static synchronized String consumeNonCallActions(Context c) {
    SharedPreferences p = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    String raw = p.getString("queue", "[]");
    try {
      long now = System.currentTimeMillis();
      JSONArray oldArr = new JSONArray(raw);
      JSONArray keep = new JSONArray();
      JSONArray out = new JSONArray();
      for (int i = 0; i < oldArr.length(); i++) {
        JSONObject item = oldArr.optJSONObject(i);
        if (item == null) continue;
        String t = item.optString("type", "");
        long ts = item.optLong("ts", now);
        if (isCallActionType(t) && (now - ts) > CALL_ACTION_TTL_MS) continue;
        if (isCallActionType(t) || "mute".equals(t)) {
          keep.put(item);
        } else {
          out.put(item);
        }
      }
      p.edit().putString("queue", keep.toString()).apply();
      return out.toString();
    } catch (Exception ignored) {
      return "[]";
    }
  }

  public static void putSession(Context c, String url, String anon, String token, String userId) {
    putSession(c, url, anon, token, userId, null, null);
  }

  public static void putSession(Context c, String url, String anon, String token, String userId, String refreshToken, String apiBase) {
    putSession(c, url, anon, token, userId, refreshToken, apiBase, null);
  }

  public static void putSession(Context c, String url, String anon, String token, String userId, String refreshToken, String apiBase, String userName) {
    SharedPreferences sp = c.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    String prevUser = sp.getString("sb_user", null);
    boolean userChanged = userId != null && !userId.isEmpty() && prevUser != null && !prevUser.isEmpty() && !userId.equals(prevUser);
    SharedPreferences.Editor ed = sp.edit();
    if (url != null && !url.isEmpty()) ed.putString("sb_url", url);
    if (anon != null && !anon.isEmpty()) ed.putString("sb_anon", anon);
    if (token != null && !token.isEmpty()) ed.putString("sb_token", token);
    if (userId != null && !userId.isEmpty()) ed.putString("sb_user", userId);
    if (refreshToken != null && !refreshToken.isEmpty()) ed.putString("sb_refresh", refreshToken);
    if (apiBase != null && !apiBase.isEmpty()) ed.putString("api_base", apiBase.replaceAll("/+$", ""));
    if (userChanged && (userName == null || userName.isEmpty())) ed.remove("sb_user_name");
    if (userName != null && !userName.isEmpty()) ed.putString("sb_user_name", userName.trim());
    ed.apply();
    if (userChanged) {
      CallNotifications.clearAllMessageHistory(c);
    }
  }

  public static String get(Context c, String k) {
    return c.getSharedPreferences(PREFS, Context.MODE_PRIVATE).getString(k, null);
  }

  private static String getApiBase(Context c) {
    String custom = get(c, "api_base");
    return (custom != null && custom.startsWith("https://")) ? custom : DEFAULT_API_BASE;
  }

  /** Renova o JWT Supabase se expirar com a app fechada (ex.: recusar chamada após >1h). */
  private static String refreshAccessToken(Context c) {
    String url = get(c, "sb_url");
    String anon = get(c, "sb_anon");
    String refresh = get(c, "sb_refresh");
    if (url == null || anon == null || refresh == null || refresh.isEmpty()) return null;
    java.net.HttpURLConnection conn = null;
    try {
      conn = (java.net.HttpURLConnection)
        new java.net.URL(url + "/auth/v1/token?grant_type=refresh_token").openConnection();
      conn.setConnectTimeout(6000);
      conn.setReadTimeout(6000);
      conn.setRequestMethod("POST");
      conn.setRequestProperty("apikey", anon);
      conn.setRequestProperty("Content-Type", "application/json");
      conn.setDoOutput(true);
      JSONObject body = new JSONObject();
      body.put("refresh_token", refresh);
      conn.getOutputStream().write(body.toString().getBytes("UTF-8"));
      if (conn.getResponseCode() >= 200 && conn.getResponseCode() < 300) {
        java.io.BufferedReader br = new java.io.BufferedReader(
          new java.io.InputStreamReader(conn.getInputStream(), "UTF-8"));
        StringBuilder sb = new StringBuilder();
        String line;
        while ((line = br.readLine()) != null) sb.append(line);
        br.close();
        JSONObject res = new JSONObject(sb.toString());
        String newAccess = res.optString("access_token", "");
        String newRefresh = res.optString("refresh_token", "");
        if (!newAccess.isEmpty()) {
          putSession(c, null, null, newAccess, null, newRefresh, null);
          return newAccess;
        }
      }
    } catch (Exception ignored) {
    } finally {
      if (conn != null) conn.disconnect();
    }
    return null;
  }

  /** Avisar JÁ o outro telemóvel para parar de tocar/vibrar via
   * servidor (push call-ended), mesmo com realtime/JS mortos. */
  public static void notifyCallEnded(Context c, String targetId) {
    notifyCallEnded(c, targetId, null);
  }

  public static void notifyCallEnded(Context c, String targetId, String callId) {
    String token = get(c, "sb_token");
    if (token == null || targetId == null) return;
    new Thread(() -> {
      try {
        int code = postCallEnded(c, token, targetId, callId);
        if (code == 401) {
          String fresh = refreshAccessToken(c);
          if (fresh != null) postCallEnded(c, fresh, targetId, callId);
        }
      } catch (Exception ignored) {}
    }).start();
  }

  private static int postCallEnded(Context c, String token, String targetId, String callId) throws Exception {
    java.net.HttpURLConnection conn = (java.net.HttpURLConnection)
      new java.net.URL(getApiBase(c) + "/api/community/notify").openConnection();
    try {
      conn.setConnectTimeout(6000);
      conn.setReadTimeout(6000);
      conn.setRequestMethod("POST");
      conn.setRequestProperty("Authorization", "Bearer " + token);
      conn.setRequestProperty("Content-Type", "application/json");
      conn.setDoOutput(true);
      JSONObject payload = new JSONObject();
      payload.put("targetUserId", targetId);
      payload.put("kind", "call-ended");
      if (callId != null && !callId.isEmpty()) payload.put("callId", callId);
      conn.getOutputStream().write(payload.toString().getBytes("UTF-8"));
      return conn.getResponseCode();
    } finally {
      conn.disconnect();
    }
  }

  /** PATCH REST Supabase com a sessão guardada (recusar/desligar/visto sem
   * abrir a app). Faz retry com refresh_token em caso de 401. */
  public static void supabasePatch(Context c, String path, String jsonBody) {
    String url = get(c, "sb_url"), anon = get(c, "sb_anon"), token = get(c, "sb_token");
    if (url == null || anon == null || token == null) return;
    new Thread(() -> {
      try {
        int code = doSupabasePatch(url, anon, token, path, jsonBody);
        if (code == 401) {
          String fresh = refreshAccessToken(c);
          if (fresh != null) doSupabasePatch(url, anon, fresh, path, jsonBody);
        }
      } catch (Exception ignored) {}
    }).start();
  }

  private static int doSupabasePatch(String url, String anon, String token, String path, String jsonBody) throws Exception {
    java.net.HttpURLConnection conn = (java.net.HttpURLConnection)
      new java.net.URL(url + "/rest/v1/" + path).openConnection();
    try {
      conn.setConnectTimeout(6000);
      conn.setReadTimeout(6000);
      conn.setRequestMethod("PATCH");
      conn.setRequestProperty("apikey", anon);
      conn.setRequestProperty("Authorization", "Bearer " + token);
      conn.setRequestProperty("Content-Type", "application/json");
      conn.setDoOutput(true);
      conn.getOutputStream().write(jsonBody.getBytes("UTF-8"));
      return conn.getResponseCode();
    } finally {
      conn.disconnect();
    }
  }
}
