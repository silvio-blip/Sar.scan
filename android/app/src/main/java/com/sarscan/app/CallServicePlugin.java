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
    try {
      IntentFilter f = new IntentFilter("com.sarscan.app.NATIVE_ACTION");
      if (android.os.Build.VERSION.SDK_INT >= 33)
        getContext().registerReceiver(receiver, f, Context.RECEIVER_NOT_EXPORTED);
      else getContext().registerReceiver(receiver, f);
    } catch (Throwable ignored) {}
  }
  /** Verifica por reflexão se o FirebaseApp foi inicializado neste APK
   * (evita crash nativo ao chamar PushNotifications.register() quando
   * android/app/google-services.json não esteve presente no build). */
  @PluginMethod public void isFirebaseReady(PluginCall call) {
    boolean ready = false;
    try {
      Class<?> cls = Class.forName("com.google.firebase.FirebaseApp");
      Object apps = cls.getMethod("getApps", Context.class).invoke(null, getContext());
      if (apps instanceof java.util.List) {
        ready = !((java.util.List<?>) apps).isEmpty();
      }
    } catch (Throwable ignored) {
      ready = false;
    }
    JSObject ret = new JSObject();
    ret.put("ready", ready);
    call.resolve(ret);
  }
  /** Verifica diretamente no SO se Manifest.permission.CAMERA está concedida,
   * sem depender do estado combinado do @capacitor/camera. */
  @PluginMethod public void hasCameraPermission(PluginCall call) {
    boolean granted = androidx.core.content.ContextCompat.checkSelfPermission(
      getContext(), Manifest.permission.CAMERA) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    JSObject ret = new JSObject();
    ret.put("granted", granted);
    call.resolve(ret);
  }
  /** Pede APENAS a permissão nativa de câmara (sem pedir microfone). */
  @PluginMethod public void requestCameraOnly(PluginCall call) {
    boolean granted = androidx.core.content.ContextCompat.checkSelfPermission(
      getContext(), Manifest.permission.CAMERA) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    if (granted) {
      JSObject ret = new JSObject();
      ret.put("granted", true);
      call.resolve(ret);
      return;
    }
    requestPermissionForAliases(new String[]{"camera"}, call, "cameraOnlyPerms");
  }
  @PermissionCallback private void cameraOnlyPerms(PluginCall call) {
    boolean granted = androidx.core.content.ContextCompat.checkSelfPermission(
      getContext(), Manifest.permission.CAMERA) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    JSObject ret = new JSObject();
    ret.put("granted", granted);
    call.resolve(ret);
  }
  /** Pedir SÓ microfone (+câmara se vídeo) ANTES do getUserMedia:
   * no WebView do Capacitor ele falha de imediato sem a permissão
   * nativa já concedida ("microfone sem acesso"). */
  @PluginMethod public void requestCallPermissions(PluginCall call) {
    boolean video = Boolean.TRUE.equals(call.getBoolean("video", false));
    boolean micGranted = androidx.core.content.ContextCompat.checkSelfPermission(
      getContext(), Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    boolean camGranted = androidx.core.content.ContextCompat.checkSelfPermission(
      getContext(), Manifest.permission.CAMERA) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    if (micGranted && (!video || camGranted)) {
      resolvePerms(call);
      return;
    }
    java.util.List<String> list = new java.util.ArrayList<>();
    if (!micGranted) list.add("mic");
    if (video && !camGranted) list.add("camera");
    requestPermissionForAliases(list.toArray(new String[0]), call, "callPerms");
  }
  @PermissionCallback private void callPerms(PluginCall call) { resolvePerms(call); }
  private void resolvePerms(PluginCall call) {
    boolean micGranted = androidx.core.content.ContextCompat.checkSelfPermission(
      getContext(), Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    boolean camGranted = androidx.core.content.ContextCompat.checkSelfPermission(
      getContext(), Manifest.permission.CAMERA) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    JSObject ret = new JSObject();
    ret.put("mic", micGranted);
    ret.put("camera", camGranted);
    call.resolve(ret);
  }
  /** Pede permissões essenciais no arranque (câmara, microfone, notificações, localização). */
  @PluginMethod public void requestStartupPermissions(PluginCall call) {
    java.util.List<String> list = new java.util.ArrayList<>();
    if (androidx.core.content.ContextCompat.checkSelfPermission(
        getContext(), Manifest.permission.CAMERA) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
      list.add("camera");
    }
    if (androidx.core.content.ContextCompat.checkSelfPermission(
        getContext(), Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
      list.add("mic");
    }
    if (android.os.Build.VERSION.SDK_INT >= 33 && androidx.core.content.ContextCompat.checkSelfPermission(
        getContext(), Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
      list.add("notif");
    }
    if (androidx.core.content.ContextCompat.checkSelfPermission(
        getContext(), Manifest.permission.ACCESS_FINE_LOCATION) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
      list.add("loc");
    }
    if (list.isEmpty()) {
      JSObject ret = new JSObject();
      ret.put("done", true);
      call.resolve(ret);
      return;
    }
    requestPermissionForAliases(list.toArray(new String[0]), call, "startupPerms");
  }
  @PermissionCallback private void startupPerms(PluginCall call) {
    JSObject ret = new JSObject();
    ret.put("done", true);
    ret.put("camera", androidx.core.content.ContextCompat.checkSelfPermission(
      getContext(), Manifest.permission.CAMERA) == android.content.pm.PackageManager.PERMISSION_GRANTED);
    ret.put("mic", androidx.core.content.ContextCompat.checkSelfPermission(
      getContext(), Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED);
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
  private java.util.concurrent.atomic.AtomicBoolean authDone;
  /** Confirmação do sistema: BiometricPrompt nativo (digital ou
   * palavra-passe/PIN do telemóvel). Em Android < 11 (API < 30), a
   * combinação BIOMETRIC_WEAK | DEVICE_CREDENTIAL falha no biometric:1.1.0,
   * por isso usa fallback automático para o ecrã de bloqueio do sistema. */
  private androidx.biometric.BiometricPrompt activePrompt;
  private int checkBiometricCanAuthenticate(Context ctx) {
    androidx.biometric.BiometricManager bm = androidx.biometric.BiometricManager.from(ctx);
    if (android.os.Build.VERSION.SDK_INT >= 30) {
      int strong = bm.canAuthenticate(
        androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
        | androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL);
      if (strong == androidx.biometric.BiometricManager.BIOMETRIC_SUCCESS) return strong;
      return bm.canAuthenticate(
        androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK
        | androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL);
    }
    return bm.canAuthenticate(
      androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK);
  }
  private void launchKeyguardFallback(
      PluginCall call,
      java.util.function.BiConsumer<Boolean, String> finish,
      String title) {
    try {
      android.app.KeyguardManager km = (android.app.KeyguardManager)
        getContext().getSystemService(Context.KEYGUARD_SERVICE);
      Intent i = km != null && km.isDeviceSecure()
        ? km.createConfirmDeviceCredentialIntent(
            title,
            "Confirma com a tua impressão digital ou palavra-passe") : null;
      if (i == null) { finish.accept(false, "sem-bloqueio-ecra"); return; }
      authCall = call;
      startActivityForResult(call, i, "keyguardResult");
    } catch (Throwable e2) {
      finish.accept(false, "excecao:" + e2);
    }
  }
  @ActivityCallback private void keyguardResult(PluginCall call, androidx.activity.result.ActivityResult result) {
    authCall = null;
    if (authDone != null && !authDone.compareAndSet(false, true)) return;
    boolean ok = result != null && result.getResultCode() == android.app.Activity.RESULT_OK;
    JSObject r = new JSObject();
    r.put("ok", ok);
    r.put("reason", ok ? "ok" : "prompt-erro=10: cancelado");
    if (call != null) call.resolve(r);
  }
  @PluginMethod public void authenticate(PluginCall call) {
    android.app.Activity activity = getActivity();
    if (activity == null || activity.isFinishing() || activity.isDestroyed()) {
      JSObject r = new JSObject(); r.put("ok", false); r.put("reason", "sem-atividade"); call.resolve(r); return;
    }
    String title = call.getString("title", "Desbloquear Sar Scan");
    String subtitle = call.getString("subtitle", "Confirma com a tua impressão digital ou palavra-passe");
    // Resolve EXATAMENTE uma vez, sempre: sucesso, erro, exceção ou
    // timeout nativo de 30s. Nunca preso em "A abrir pedido...".
    java.util.concurrent.atomic.AtomicBoolean done = new java.util.concurrent.atomic.AtomicBoolean(false);
    authDone = done;
    java.util.function.BiConsumer<Boolean, String> finish = (ok, reason) -> {
      if (done.compareAndSet(false, true)) {
        if (authCall == call) authCall = null;
        activePrompt = null;
        JSObject r = new JSObject(); r.put("ok", ok); r.put("reason", reason); call.resolve(r);
      }
    };
    activity.runOnUiThread(() -> {
      new android.os.Handler(android.os.Looper.getMainLooper()).postDelayed(() -> {
        if (!done.get()) {
          if (activePrompt != null) {
            try { activePrompt.cancelAuthentication(); } catch (Throwable ignored) {}
            activePrompt = null;
          }
          finish.accept(false, "timeout-nativo");
        }
      }, 30000);
      try {
        if (activity.isFinishing() || activity.isDestroyed()) {
          finish.accept(false, "sem-atividade"); return;
        }
        android.app.KeyguardManager km = (android.app.KeyguardManager)
          getContext().getSystemService(Context.KEYGUARD_SERVICE);
        boolean deviceSecure = km != null && km.isDeviceSecure();
        androidx.biometric.BiometricManager bm = androidx.biometric.BiometricManager.from(activity);
        int strongCan = -1;
        int weakCan = -1;
        if (android.os.Build.VERSION.SDK_INT >= 30) {
          strongCan = bm.canAuthenticate(
            androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
            | androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL);
          weakCan = bm.canAuthenticate(
            androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK
            | androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL);
        } else {
          weakCan = bm.canAuthenticate(androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK);
        }
        boolean canStrong = android.os.Build.VERSION.SDK_INT >= 30
          && strongCan == androidx.biometric.BiometricManager.BIOMETRIC_SUCCESS;
        boolean canWeak = weakCan == androidx.biometric.BiometricManager.BIOMETRIC_SUCCESS;
        if (!canStrong && !canWeak) {
          android.util.Log.w("SarScan", "canAuthenticate strong=" + strongCan + " weak=" + weakCan + " secure=" + deviceSecure);
          if (deviceSecure) {
            launchKeyguardFallback(call, finish, title);
            return;
          }
          finish.accept(false, "canAuthenticate=" + weakCan);
          return;
        }
        if (!(activity instanceof androidx.fragment.app.FragmentActivity)
            || ((androidx.fragment.app.FragmentActivity) activity).getSupportFragmentManager().isStateSaved()) {
          if (deviceSecure) {
            launchKeyguardFallback(call, finish, title);
            return;
          }
          finish.accept(false, "sem-atividade");
          return;
        }
        if (activePrompt != null) {
          try { activePrompt.cancelAuthentication(); } catch (Throwable ignored) {}
          activePrompt = null;
        }
        androidx.biometric.BiometricPrompt prompt = new androidx.biometric.BiometricPrompt(
          (androidx.fragment.app.FragmentActivity) activity,
          androidx.core.content.ContextCompat.getMainExecutor(activity),
          new androidx.biometric.BiometricPrompt.AuthenticationCallback() {
            @Override public void onAuthenticationSucceeded(
                @androidx.annotation.NonNull androidx.biometric.BiometricPrompt.AuthenticationResult result) {
              finish.accept(true, "ok");
            }
            @Override public void onAuthenticationError(int code, @androidx.annotation.NonNull CharSequence msg) {
              String text = msg == null ? "" : msg.toString();
              android.util.Log.w("SarScan", "BiometricPrompt erro " + code + ": " + text);
              finish.accept(false, "prompt-erro=" + code + ": " + text);
            }
          });
        androidx.biometric.BiometricPrompt.PromptInfo.Builder builder =
          new androidx.biometric.BiometricPrompt.PromptInfo.Builder()
            .setTitle(title)
            .setSubtitle(subtitle);
        if (android.os.Build.VERSION.SDK_INT >= 30) {
          int allowed = canStrong
            ? (androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_STRONG
              | androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL)
            : (androidx.biometric.BiometricManager.Authenticators.BIOMETRIC_WEAK
              | androidx.biometric.BiometricManager.Authenticators.DEVICE_CREDENTIAL);
          builder.setAllowedAuthenticators(allowed);
        } else {
          builder.setDeviceCredentialAllowed(true);
        }
        androidx.biometric.BiometricPrompt.PromptInfo info = builder.build();
        activePrompt = prompt;
        try {
          prompt.authenticate(info);
        } catch (Throwable e) {
          activePrompt = null;
          android.util.Log.w("SarScan", "BiometricPrompt falhou: " + e);
          if (deviceSecure) launchKeyguardFallback(call, finish, title);
          else finish.accept(false, "excecao:" + e);
        }
      } catch (Throwable e) {
        android.util.Log.w("SarScan", "authenticate fallback: " + e);
        launchKeyguardFallback(call, finish, title);
      }
    });
  }
  @Override protected void handleOnActivityResult(int requestCode, int resultCode, Intent data) {
    super.handleOnActivityResult(requestCode, resultCode, data);
    if (requestCode == 7711 && authCall != null) {
      PluginCall c = authCall;
      authCall = null;
      if (authDone != null && !authDone.compareAndSet(false, true)) return;
      JSObject r = new JSObject();
      r.put("ok", resultCode == android.app.Activity.RESULT_OK);
      r.put("reason", resultCode == android.app.Activity.RESULT_OK ? "ok" : "prompt-erro=10: cancelado");
      c.resolve(r);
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
    String biometricError = null;
    try {
      biometricStatus = checkBiometricCanAuthenticate(getContext());
      biometric = biometricStatus == androidx.biometric.BiometricManager.BIOMETRIC_SUCCESS;
    } catch (Throwable e) {
      biometricError = e.toString();
      android.util.Log.w("SarScan", "deviceCapabilities biometric erro: " + e);
    }
    if (!biometric) {
      try {
        android.app.KeyguardManager km = (android.app.KeyguardManager)
          getContext().getSystemService(Context.KEYGUARD_SERVICE);
        if (km != null && km.isDeviceSecure()) biometric = true;
      } catch (Throwable ignored) {}
    }
    r.put("biometricAvailable", biometric);
    r.put("biometricStatus", biometricStatus);
    if (biometricError != null) r.put("biometricError", biometricError);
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
    android.app.Activity activity = getActivity();
    if (activity == null) { readerEnabled = false; return; }
    activity.runOnUiThread(() -> {
      if (!readerEnabled) return;
      readerEnabled = false;
      try {
        android.nfc.NfcAdapter adapter = android.nfc.NfcAdapter.getDefaultAdapter(getContext());
        if (adapter != null) adapter.disableReaderMode(activity);
      } catch (Exception e) {
        android.util.Log.w("SarScan", "disableReaderMode falhou: " + e);
      }
    });
  }
  /** Leitor NFC ativo (qualquer aba da Comunidade): resolve com o código
   * do outro dispositivo ao aproximar. */
  @PluginMethod public void nfcListen(PluginCall call) {
    android.nfc.NfcAdapter adapter = android.nfc.NfcAdapter.getDefaultAdapter(getContext());
    android.app.Activity activity = getActivity();
    if (adapter == null || !adapter.isEnabled() || activity == null) { call.reject("NFC indisponível"); return; }
    if (nfcCall != null) { try { nfcCall.reject("substituido"); } catch (Exception ignored) {} }
    nfcCall = call;
    readerWanted = true;
    setPreferredNfc(false);
    enableReader(adapter, activity);
  }
  /** Liga/desliga SÓ o leitor (sem apagar o payload HCE): permite
   * alternar emitir/ler na Comunidade para dois telemóveis se
   * reconhecerem ao aproximar, sem ninguém abrir modal nenhum. */
  @PluginMethod public void nfcReader(PluginCall call) {
    boolean on = Boolean.TRUE.equals(call.getBoolean("on", false));
    if (!on) {
      readerWanted = false;
      disableReaderSafe();
      if (SarNfcService.payload != null) setPreferredNfc(true);
      call.resolve();
      return;
    }
    android.nfc.NfcAdapter adapter = android.nfc.NfcAdapter.getDefaultAdapter(getContext());
    android.app.Activity activity = getActivity();
    if (adapter == null || !adapter.isEnabled() || activity == null) { call.reject("NFC indisponível"); return; }
    readerWanted = true;
    setPreferredNfc(false);
    enableReader(adapter, activity);
    call.resolve();
  }
  private void enableReader(android.nfc.NfcAdapter adapter, android.app.Activity activity) {
    activity.runOnUiThread(() -> {
      if (!readerWanted || activity.isFinishing() || activity.isDestroyed()) return;
      try {
        readerEnabled = true;
        adapter.enableReaderMode(activity, tag -> {
          android.nfc.tech.IsoDep iso = null;
          try {
            iso = android.nfc.tech.IsoDep.get(tag);
            if (iso == null) return;
            iso.connect();
            iso.setTimeout(1500);
            byte[] aid = {(byte)0xF0,0x53,0x41,0x52,0x53,0x59,0x4E,0x43};
            byte[] select = new byte[6 + aid.length];
            select[1] = (byte)0xA4; select[2] = 0x04; select[4] = (byte)aid.length;
            System.arraycopy(aid, 0, select, 5, aid.length);
            byte[] resp = iso.transceive(select);
            if (resp != null && resp.length > 2
                && (resp[resp.length - 2] & 0xFF) == 0x90
                && (resp[resp.length - 1] & 0xFF) == 0x00) {
              String payload = new String(resp, 0, resp.length - 2, java.nio.charset.StandardCharsets.UTF_8);
              JSObject data = new JSObject(); data.put("payload", payload);
              notifyListeners("nfcPayload", data);
              if (nfcCall != null) {
                JSObject r = new JSObject(); r.put("payload", payload);
                PluginCall c = nfcCall; nfcCall = null; c.resolve(r);
              }
            }
          } catch (Exception e) {
            android.util.Log.w("SarScan", "NFC IsoDep erro: " + e);
          } finally {
            if (iso != null) { try { iso.close(); } catch (Exception ignored) {} }
          }
        }, android.nfc.NfcAdapter.FLAG_READER_NFC_A | android.nfc.NfcAdapter.FLAG_READER_NFC_B
            | android.nfc.NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK
            | android.nfc.NfcAdapter.FLAG_READER_NO_PLATFORM_SOUNDS, null);
      } catch (Exception e) {
        readerEnabled = false;
        android.util.Log.w("SarScan", "enableReaderMode falhou: " + e);
      }
    });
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
