package com.sarscan.app;
import android.Manifest;
import android.content.*;
import com.getcapacitor.*;
import com.getcapacitor.annotation.*;
import org.json.JSONObject;
/** Ponte JS <-> nativo: serviço de chamada, notificação de mensagem com
 * texto já desencriptado NO dispositivo, sessão p/ ações sem abrir app,
 * e fila de ações das notificações. */
@CapacitorPlugin(name = "CallService", permissions = {
  @Permission(strings = {Manifest.permission.RECORD_AUDIO}, alias = "mic"),
  @Permission(strings = {Manifest.permission.CAMERA}, alias = "camera"),
  @Permission(strings = {Manifest.permission.POST_NOTIFICATIONS}, alias = "notif"),
  @Permission(strings = {Manifest.permission.BLUETOOTH_CONNECT}, alias = "bt"),
  @Permission(strings = {Manifest.permission.ACCESS_FINE_LOCATION,
    Manifest.permission.ACCESS_COARSE_LOCATION}, alias = "loc")})
public class CallServicePlugin extends Plugin {
  private BroadcastReceiver receiver;
  @Override public void load() {
    receiver = new BroadcastReceiver() {
      @Override public void onReceive(Context c, Intent i) {
        try {
          JSObject data = new JSObject();
          data.put("action", new JSONObject(i.getStringExtra("action")));
          notifyListeners("nativeAction", data);
        } catch (Exception ignored) {}
      }
    };
    IntentFilter f = new IntentFilter("com.sarscan.app.NATIVE_ACTION");
    if (android.os.Build.VERSION.SDK_INT >= 33)
      getContext().registerReceiver(receiver, f, Context.RECEIVER_NOT_EXPORTED);
    else getContext().registerReceiver(receiver, f);
  }
  /** Pedir SÓ microfone (+câmara se vídeo) ANTES do getUserMedia:
   * no WebView do Capacitor ele falha de imediato sem a permissão
   * nativa já concedida ("microfone sem acesso"). */
  @PluginMethod public void requestCallPermissions(PluginCall call) {
    boolean video = Boolean.TRUE.equals(call.getBoolean("video", false));
    String[] aliases = video ? new String[]{"mic", "camera"} : new String[]{"mic"};
    boolean missing = false;
    for (String a : aliases) if (getPermissionState(a) != PermissionState.GRANTED) missing = true;
    if (!missing) { resolvePerms(call); return; }
    requestPermissionForAliases(aliases, call, "callPerms");
  }
  @PermissionCallback private void callPerms(PluginCall call) { resolvePerms(call); }
  private void resolvePerms(PluginCall call) {
    JSObject ret = new JSObject();
    ret.put("mic", getPermissionState("mic") == PermissionState.GRANTED);
    ret.put("camera", getPermissionState("camera") == PermissionState.GRANTED);
    call.resolve(ret);
  }
  @PluginMethod public void start(PluginCall call) {
    boolean ringing = Boolean.TRUE.equals(call.getBoolean("ringing", false));
    if (!ringing) CallNotifications.cancelIncoming(getContext());
    CallForegroundService.start(getContext(),
      call.getString("title", "Chamada Sar Scan"), call.getString("fromId"),
      ringing, Boolean.TRUE.equals(call.getBoolean("video", false)),
      Boolean.TRUE.equals(call.getBoolean("muted", false)));
    call.resolve();
  }
  @PluginMethod public void stop(PluginCall call) {
    CallForegroundService.stop(getContext());
    CallNotifications.cancelIncoming(getContext());
    call.resolve();
  }
  /** Texto já desencriptado neste dispositivo substitui a notificação
   * genérica do push (mesmo ID por conversa). Nunca passa no servidor. */
  @PluginMethod public void showMessage(PluginCall call) {
    CallNotifications.showMessage(getContext(),
      call.getString("sender", "Nova mensagem"), call.getString("text", ""),
      call.getString("conversationId"), call.getString("seq"), call.getString("senderId"));
    call.resolve();
  }
  @PluginMethod public void cancelMessage(PluginCall call) {
    CallNotifications.cancelMessage(getContext(), call.getString("conversationId"));
    call.resolve();
  }
  @PluginMethod public void setSession(PluginCall call) {
    NativeActionQueue.putSession(getContext(), call.getString("url"),
      call.getString("anonKey"), call.getString("accessToken"), call.getString("userId"));
    call.resolve();
  }
  @PluginMethod public void consumePendingActions(PluginCall call) {
    JSObject ret = new JSObject();
    ret.put("actions", NativeActionQueue.consume(getContext()));
    call.resolve(ret);
  }
}
