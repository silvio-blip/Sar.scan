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
      Boolean.TRUE.equals(call.getBoolean("muted", false)), call.getString("avatar"));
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
      call.getString("conversationId"), call.getString("seq"), call.getString("senderId"), call.getString("avatar"));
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
  /** Confirmação do sistema: BiometricPrompt nativo (digital ou
   * palavra-passe/PIN do telemóvel). O intent do Keyguard não aparecia
   * em alguns Samsung (ficava "A pedir a tua digital..." para sempre);
   * o BiometricPrompt é o modal certo e devolve sempre resultado. */
  private androidx.biometric.BiometricPrompt activePrompt;
  @PluginMethod public void authenticate(PluginCall call) {
    android.app.Activity activity = getActivity();
    if (activity == null) { JSObject r = new JSObject(); r.put("ok", false); r.put("reason", "sem-atividade"); call.resolve(r); return; }
    // Resolve EXATAMENTE uma vez, sempre: sucesso, erro, exceção ou
    // timeout nativo de 45s. Nunca preso em "A pedir a tua digital...".
    java.util.concurrent.atomic.AtomicBoolean done = new java.util.concurrent.atomic.AtomicBoolean(false);
    // reason: razão EXATA devolvida ao JS — nunca falhar em silêncio.
    java.util.function.BiConsumer<Boolean, String> finish = (ok, reason) -> {
      if (done.compareAndSet(false, true)) {
        JSObject r = new JSObject(); r.put("ok", ok); r.put("reason", reason); call.resolve(r);
      }
    };
    activity.runOnUiThread(() -> {
      try {
        int can = androidx.biometric.BiometricManager.from(activity).canAuthenticate(
          androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK
          | androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL);
        if (can != androidx.biometric.BiometricManager.BIOMETRIC_SUCCESS) {
          android.util.Log.w("SarScan", "canAuthenticate=" + can);
          finish.accept(false, "canAuthenticate=" + can); return;
        }
        if (activePrompt != null) { try { activePrompt.cancelAuthentication(); } catch (Throwable ignored) {} }
        new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
          if (!done.get()) {
            if (activePrompt != null) { try { activePrompt.cancelAuthentication(); } catch (Throwable ignored) {} }
            finish.accept(false, "timeout-nativo");
          }
        }, 45000);
        androidx.biometric.BiometricPrompt prompt = new androidx.biometric.BiometricPrompt(
          (androidx.fragment.app.FragmentActivity) activity,
          androidx.core.content.ContextCompat.getMainExecutor(activity),
          new androidx.biometric.BiometricPrompt.AuthenticationCallback() {
            @Override public void onAuthenticationSucceeded(
                @androidx.annotation.NonNull androidx.biometric.BiometricPrompt.AuthenticationResult result) {
              finish.accept(true, "ok");
            }
            @Override public void onAuthenticationError(int code, @androidx.annotation.NonNull CharSequence msg) {
              android.util.Log.w("SarScan", "BiometricPrompt erro " + code + ": " + msg);
              finish.accept(false, "prompt-erro=" + code + ": " + msg);
            }
          });
        androidx.biometric.BiometricPrompt.PromptInfo info =
          new androidx.biometric.BiometricPrompt.PromptInfo.Builder()
            .setTitle(call.getString("title", "Sincronizar dispositivos"))
            .setSubtitle(call.getString("subtitle", "Confirma com a tua impressão digital ou palavra-passe"))
            .setAllowedAuthenticators(
              androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK
              | androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL)
            .build();
        activePrompt = prompt;
        // Só mostrar com a janela focada/resumed: authenticate() durante
        // a transição da folha ou com painel rápido por cima pode nunca
        // aparecer e a promise ficar pendurada. post() na decorView
        // corre quando a janela está pronta a desenhar.
        activity.getWindow().getDecorView().post(() -> {
          if (done.get()) return;
          try { prompt.authenticate(info); }
          catch (Throwable e) {
            android.util.Log.w("SarScan", "BiometricPrompt falhou: " + e);
            finish.accept(false, "excecao:" + e);
          }
        });
      } catch (Throwable e) {
        // Fallback: intent do Keyguard (dispositivo sem biometria).
        try {
          android.app.KeyguardManager km = (android.app.KeyguardManager)
            getContext().getSystemService(Context.KEYGUARD_SERVICE);
          Intent i = km != null && km.isDeviceSecure()
            ? km.createConfirmDeviceCredentialIntent(
                call.getString("title", "Sincronizar dispositivos"),
                "Confirma com a tua impressão digital ou palavra-passe") : null;
          if (i == null) { finish.accept(false, "sem-bloqueio-ecra"); return; }
          authCall = call;
          activity.startActivityForResult(i, 7711);
        } catch (Throwable e2) {
          finish.accept(false, "excecao:" + e2);
        }
      }
    });
  }
  @Override protected void handleOnActivityResult(int requestCode, int resultCode, Intent data) {
    super.handleOnActivityResult(requestCode, resultCode, data);
    if (requestCode == 7711 && authCall != null) {
      JSObject r = new JSObject();
      r.put("ok", resultCode == android.app.Activity.RESULT_OK);
      r.put("reason", resultCode == android.app.Activity.RESULT_OK ? "ok" : "prompt-erro=10: cancelado");
      authCall.resolve(r); authCall = null;
    }
  }
  /** Estado real NFC/biometria. São permissões NORMAIS no Android:
   * não há modal de permissão em tempo de execução (ao contrário de
   * câmara/microfone) — basta estarem no manifesto. O que a app tem
   * de fazer é verificar se o hardware existe e está ligado e avisar
   * visivelmente quando não está, senão o utilizador aproxima os
   * telemóveis e nada acontece sem explicação nenhuma. */
  @PluginMethod public void deviceCapabilities(PluginCall call) {
    JSObject r = new JSObject();
    try {
      android.nfc.NfcAdapter adapter = android.nfc.NfcAdapter.getDefaultAdapter(getContext());
      r.put("nfcPresent", adapter != null);
      r.put("nfcEnabled", adapter != null && adapter.isEnabled());
    } catch (Throwable e) {
      r.put("nfcPresent", false);
      r.put("nfcEnabled", false);
    }
    boolean biometric = false;
    int biometricStatus = -1;
    try {
      biometricStatus = androidx.biometric.BiometricManager.from(getContext()).canAuthenticate(
        androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK
        | androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL);
      biometric = biometricStatus == androidx.biometric.BiometricManager.BIOMETRIC_SUCCESS;
    } catch (Throwable ignored) {}
    r.put("biometricAvailable", biometric);
    r.put("biometricStatus", biometricStatus);
    call.resolve(r);
  }
  /** Abre as definições NFC do Android para o utilizador ligar. */
  @PluginMethod public void openNfcSettings(PluginCall call) {
    String[] actions = {
      android.provider.Settings.ACTION_NFC_SETTINGS,
      android.provider.Settings.ACTION_WIRELESS_SETTINGS,
      android.provider.Settings.ACTION_SETTINGS,
    };
    for (String action : actions) {
      try {
        Intent i = new Intent(action);
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
        return;
      } catch (Throwable ignored) {}
    }
    call.reject("sem definições NFC");
  }
  /** Este dispositivo passa a emitir o código de sync por NFC (HCE). */
  private volatile boolean readerWanted = false;
  private volatile boolean readerEnabled = false;
  /** Sem setPreferredService o Android pode entregar o toque NFC a
   * outra app/serviço (pagamentos) e o nosso HCE nunca é chamado —
   * era uma causa de aproximar e nada acontecer. Com a app em
   * primeiro plano, declarar o nosso serviço como preferido. */
  private void setPreferredNfc(boolean on) {
    try {
      android.nfc.NfcAdapter adapter = android.nfc.NfcAdapter.getDefaultAdapter(getContext());
      android.app.Activity activity = getActivity();
      if (adapter == null || activity == null) return;
      android.nfc.cardemulation.CardEmulation ce =
        android.nfc.cardemulation.CardEmulation.getInstance(adapter);
      activity.runOnUiThread(() -> {
        try {
          if (on) ce.setPreferredService(activity,
            new android.content.ComponentName(activity, SarNfcService.class));
          else ce.unsetPreferredService(activity);
        } catch (Throwable ignored) {}
      });
    } catch (Throwable ignored) {}
  }
  @PluginMethod public void nfcArm(PluginCall call) {
    // Reader mode desliga a emulacao HCE: quem mostra o QR tem de SAIR
    // de reader mode para o outro telemovel o conseguir ler por NFC.
    readerWanted = false;
    disableReaderSafe();
    setPreferredNfc(true);
    if (nfcCall != null) { nfcCall.reject("armado"); nfcCall = null; }
    SarNfcService.payload = call.getString("payload");
    call.resolve();
  }
  private PluginCall nfcCall;
  private void disableReaderSafe() {
    // Desligar sem ter ligado: "Reader mode Binder was never registered"
    // (log do dispositivo 27/12 22:59) — só desligar se estiver ligado.
    if (!readerEnabled) return;
    readerEnabled = false;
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
    readerWanted = true;
    enableReader(adapter, activity);
  }
  /** Liga/desliga SÓ o leitor (sem apagar o payload HCE): permite
   * alternar emitir/ler na Comunidade para dois telemóveis se
   * reconhecerem ao aproximar, sem ninguém abrir modal nenhum. */
  @PluginMethod public void nfcReader(PluginCall call) {
    boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
    if (!on) { readerWanted = false; disableReaderSafe(); setPreferredNfc(true); call.resolve(); return; }
    android.nfc.NfcAdapter adapter = android.nfc.NfcAdapter.getDefaultAdapter(getContext());
    android.app.Activity activity = getActivity();
    if (adapter == null || !adapter.isEnabled() || activity == null) { call.reject("NFC indisponível"); return; }
    readerWanted = true;
    enableReader(adapter, activity);
    call.resolve();
  }
  private void enableReader(android.nfc.NfcAdapter adapter, android.app.Activity activity) {
    activity.runOnUiThread(() -> { readerEnabled = true; adapter.enableReaderMode(activity, tag -> {
      try {
        android.nfc.tech.IsoDep iso = android.nfc.tech.IsoDep.get(tag);
        if (iso == null) return;
        iso.connect();
        iso.setTimeout(1500);
        byte[] aid = {(byte)0xF0,0x53,0x41,0x52,0x53,0x59,0x4E,0x43};
        byte[] select = new byte[6 + aid.length];
        select[1] = (byte)0xA4; select[2] = 0x04; select[4] = (byte)aid.length;
        System.arraycopy(aid, 0, select, 5, aid.length);
        byte[] resp = iso.transceive(select);
        iso.close();
        if (resp != null && resp.length > 2) {
          String payload = new String(resp, 0, resp.length - 2, java.nio.charset.StandardCharsets.UTF_8);
          JSObject data = new JSObject(); data.put("payload", payload);
          notifyListeners("nfcPayload", data);
          if (nfcCall != null) {
            JSObject r = new JSObject(); r.put("payload", payload);
            PluginCall c = nfcCall; nfcCall = null; c.resolve(r);
          }
        }
      } catch (Exception ignored) {}
    }, android.nfc.NfcAdapter.FLAG_READER_NFC_A | android.nfc.NfcAdapter.FLAG_READER_NFC_B
        | android.nfc.NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK
        | android.nfc.NfcAdapter.FLAG_READER_NO_PLATFORM_SOUNDS, null); });
  }
  @PluginMethod public void nfcStop(PluginCall call) {
    SarNfcService.payload = null;
    readerWanted = false;
    disableReaderSafe();
    setPreferredNfc(false);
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
    } else if (readerWanted) {
      // Ciclo Comunidade: leitor sobrevive a pausa/definições.
      android.nfc.NfcAdapter adapter = android.nfc.NfcAdapter.getDefaultAdapter(getContext());
      android.app.Activity activity = getActivity();
      if (adapter != null && adapter.isEnabled() && activity != null) enableReader(adapter, activity);
    }
    if (SarNfcService.payload != null) setPreferredNfc(true);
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
