package com.sarscan.app;
import android.Manifest;
import android.content.*;
import com.getcapacitor.*;
import com.getcapacitor.annotation.*;
import org.json.JSONObject;
/** Ponte JS <-> nativo: serviço de chamada, notificação de mensagem com
 * texto já desencriptado NO dispositivo, sessão p/ ações sem abrir app,
 * e fila de ações das notificações. */
@CapacitorPlugin(name = "CallService", requestCodes = {7711}, permissions = {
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

  // ---- Sincronizar dispositivos: digital/palavra-passe + NFC ----
  private PluginCall authCall;
  /** Confirmação do sistema (impressão digital ou palavra-passe/PIN). */
  @PluginMethod public void authenticate(PluginCall call) {
    android.app.KeyguardManager km = (android.app.KeyguardManager)
      getContext().getSystemService(Context.KEYGUARD_SERVICE);
    android.app.Activity activity = getActivity();
    if (km == null || !km.isDeviceSecure() || activity == null) {
      JSObject r = new JSObject(); r.put("ok", false); call.resolve(r); return;
    }
    Intent i = km.createConfirmDeviceCredentialIntent(
      call.getString("title", "Sincronizar dispositivos"),
      "Confirma com a tua impressão digital ou palavra-passe");
    if (i == null) { JSObject r = new JSObject(); r.put("ok", false); call.resolve(r); return; }
    authCall = call;
    activity.startActivityForResult(i, 7711);
  }
  @Override protected void handleOnActivityResult(int requestCode, int resultCode, Intent data) {
    super.handleOnActivityResult(requestCode, resultCode, data);
    if (requestCode == 7711 && authCall != null) {
      JSObject r = new JSObject();
      r.put("ok", resultCode == android.app.Activity.RESULT_OK);
      authCall.resolve(r); authCall = null;
    }
  }
  /** Este dispositivo passa a emitir o código de sync por NFC (HCE). */
  @PluginMethod public void nfcArm(PluginCall call) {
    // Reader mode desliga a emulacao HCE: quem mostra o QR tem de SAIR
    // de reader mode para o outro telemovel o conseguir ler por NFC.
    disableReaderSafe();
    if (nfcCall != null) { nfcCall.reject("armado"); nfcCall = null; }
    SarNfcService.payload = call.getString("payload");
    call.resolve();
  }
  private PluginCall nfcCall;
  private void disableReaderSafe() {
    try {
      android.nfc.NfcAdapter adapter = android.nfc.NfcAdapter.getDefaultAdapter(getContext());
      android.app.Activity activity = getActivity();
      if (adapter != null && activity != null) adapter.disableReaderMode(activity);
    } catch (Exception ignored) {}
  }
  /** Leitor NFC ativo (qualquer aba da Comunidade): resolve com o código
   * do outro dispositivo ao aproximar. */
  @PluginMethod public void nfcListen(PluginCall call) {
    android.nfc.NfcAdapter adapter = android.nfc.NfcAdapter.getDefaultAdapter(getContext());
    android.app.Activity activity = getActivity();
    if (adapter == null || !adapter.isEnabled() || activity == null) { call.reject("NFC indisponível"); return; }
    nfcCall = call;
    adapter.enableReaderMode(activity, tag -> {
      try {
        android.nfc.tech.IsoDep iso = android.nfc.tech.IsoDep.get(tag);
        if (iso == null) return;
        iso.connect();
        byte[] aid = {(byte)0xF0,0x53,0x41,0x52,0x53,0x59,0x4E,0x43};
        byte[] select = new byte[6 + aid.length];
        select[1] = (byte)0xA4; select[2] = 0x04; select[4] = (byte)aid.length;
        System.arraycopy(aid, 0, select, 5, aid.length);
        byte[] resp = iso.transceive(select);
        iso.close();
        if (resp != null && resp.length > 2 && nfcCall != null) {
          String payload = new String(resp, 0, resp.length - 2, java.nio.charset.StandardCharsets.UTF_8);
          JSObject r = new JSObject(); r.put("payload", payload);
          PluginCall c = nfcCall; nfcCall = null; c.resolve(r);
        }
      } catch (Exception ignored) {}
    }, android.nfc.NfcAdapter.FLAG_READER_NFC_A | android.nfc.NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK, null);
  }
  @PluginMethod public void nfcStop(PluginCall call) {
    SarNfcService.payload = null;
    disableReaderSafe();
    if (nfcCall != null) { nfcCall.reject("parado"); nfcCall = null; }
    call.resolve();
  }
  @Override protected void handleOnPause() {
    disableReaderSafe();
    super.handleOnPause();
  }
  @Override protected void handleOnResume() {
    super.handleOnResume();
    // Escuta NFC pendente sobrevive a pausa: reativar reader mode ao
    // voltar (sem isto a escuta morria na primeira pausa da app).
    if (nfcCall != null) {
      PluginCall pending = nfcCall; nfcCall = null;
      nfcListen(pending);
    }
  }
  @Override protected void handleOnDestroy() {
    disableReaderSafe();
    if (receiver != null) {
      try { getContext().unregisterReceiver(receiver); } catch (Exception ignored) {}
      receiver = null;
    }
    super.handleOnDestroy();
  }
}
