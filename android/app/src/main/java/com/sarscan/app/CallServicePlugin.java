package com.sarscan.app;
import android.content.Context;
import android.Manifest;
import android.content.*;
import com.getcapacitor.*;
import com.getcapacitor.annotation.*;
import org.json.JSONObject;
/** Ponte JS <-> nativo: serviço de chamada, notificação de mensagem com
 * nome/avatar reais, sessão p/ ações sem abrir app, permissões nativas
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
  /** Verifica diretamente no SO se Manifest.permission.CAMERA está concedida. */
  @PluginMethod public void hasCameraPermission(PluginCall call) {
    boolean granted = androidx.core.content.ContextCompat.checkSelfPermission(
      getContext(), Manifest.permission.CAMERA) == android.content.pm.PackageManager.PERMISSION_GRANTED;
    JSObject ret = new JSObject();
    ret.put("granted", granted);
    call.resolve(ret);
  }
  /** Pede APENAS a permissão nativa de câmara. */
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
  /** Pedir SÓ microfone (+câmara se vídeo) ANTES do getUserMedia. */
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
  /** Arranque: pede SÓ câmara e notificações. Localização só ao entrar no
   * mapa; microfone só ao fazer/atender chamada. */
  @PluginMethod public void requestStartupPermissions(PluginCall call) {
    java.util.List<String> list = new java.util.ArrayList<>();
    if (androidx.core.content.ContextCompat.checkSelfPermission(
        getContext(), Manifest.permission.CAMERA) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
      list.add("camera");
    }
    if (android.os.Build.VERSION.SDK_INT >= 33 && androidx.core.content.ContextCompat.checkSelfPermission(
        getContext(), Manifest.permission.POST_NOTIFICATIONS) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
      list.add("notif");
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
    call.resolve(ret);
  }
  /** Android 14+: USE_FULL_SCREEN_INTENT deixou de ser automático.
   * Sem concessão, chamada com ecrã bloqueado não abre Atender. */
  @PluginMethod public void ensureFullScreenIntent(PluginCall call) {
    boolean granted = true;
    try {
      if (android.os.Build.VERSION.SDK_INT >= 34) {
        android.app.NotificationManager nm =
          (android.app.NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        granted = nm != null && nm.canUseFullScreenIntent();
        if (!granted && getActivity() != null) {
          Intent i = new Intent(android.provider.Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
          i.setData(android.net.Uri.parse("package:" + getContext().getPackageName()));
          getActivity().startActivity(i);
        }
      }
    } catch (Throwable ignored) {}
    JSObject ret = new JSObject(); ret.put("granted", granted); call.resolve(ret);
  }
  @PluginMethod public void start(PluginCall call) {
    boolean ringing = Boolean.TRUE.equals(call.getBoolean("ringing", false));
    if (!ringing) CallNotifications.cancelIncoming(getContext());
    CallForegroundService.start(getContext(),
      call.getString("title", "Chamada Sar Scan"), call.getString("fromId"),
      ringing, Boolean.TRUE.equals(call.getBoolean("video", false)),
      Boolean.TRUE.equals(call.getBoolean("muted", false)), call.getString("avatar"),
      call.getString("callId"));
    call.resolve();
  }
  @PluginMethod public void playRingtone(PluginCall call) {
    SystemRingtonePlayer.play(getContext());
    call.resolve();
  }
  @PluginMethod public void stopRingtone(PluginCall call) {
    SystemRingtonePlayer.stop();
    call.resolve();
  }
  private void stopForegroundRingtone() {
    SystemRingtonePlayer.stop();
  }
  @PluginMethod public void stop(PluginCall call) {
    stopForegroundRingtone();
    CallForegroundService.stop(getContext());
    CallNotifications.cancelIncoming(getContext());
    call.resolve();
  }
  @PluginMethod public void showMessage(PluginCall call) {
    String sender = call.getString("sender", "Nova mensagem");
    String groupTitle = call.getString("groupTitle", "");
    boolean isGroup = groupTitle != null && !groupTitle.isEmpty();
    String title = isGroup ? groupTitle : sender;
    String author = call.getString("authorName", sender);
    CallNotifications.showMessage(getContext(),
      title, author, call.getString("text", ""),
      call.getString("conversationId"), call.getString("seq"), call.getString("senderId"), call.getString("avatar"), isGroup);
    call.resolve();
  }
  @PluginMethod public void cancelMessage(PluginCall call) {
    CallNotifications.cancelMessage(getContext(), call.getString("conversationId"));
    call.resolve();
  }
  @PluginMethod public void setSession(PluginCall call) {
    NativeActionQueue.putSession(getContext(), call.getString("url"),
      call.getString("anonKey"), call.getString("accessToken"), call.getString("userId"),
      call.getString("refreshToken"), call.getString("apiBase"), call.getString("userName"));
    call.resolve();
  }
  @PluginMethod public void setWaterLocalScheduled(PluginCall call) {
    Boolean scheduled = call.getBoolean("scheduled", false);
    getContext().getSharedPreferences("sar_water", Context.MODE_PRIVATE).edit()
      .putBoolean("local_scheduled", scheduled != null && scheduled)
      .putString("times", call.getString("times", ""))
      .apply();
    call.resolve();
  }
  /** Modo água: "notification" (push local) ou "alarm" (desperta).
   * Agenda/cancela alarmes nativos e guarda preferência p/ boot/FCM. */
  @PluginMethod public void scheduleWaterAlarms(PluginCall call) {
    Boolean active = call.getBoolean("active", false);
    String mode = call.getString("mode", "notification");
    WaterAlarms.saveAndSchedule(getContext(), active != null && active,
      call.getString("times", ""), mode);
    JSObject ret = new JSObject();
    ret.put("scheduled", active != null && active && "alarm".equals(mode));
    call.resolve(ret);
  }
  @PluginMethod public void testWaterAlarm(PluginCall call) {
    WaterAlarms.fire(getContext(), "teste");
    call.resolve();
  }
  /** Permissões do alarme: exact alarm (Android 12+) + full-screen
   * (Android 14+). Abre definições só quando o utilizador escolhe
   * Alarme (request=true); sem request só devolve estado. */
  @PluginMethod public void ensureWaterAlarmPermissions(PluginCall call) {
    boolean request = Boolean.TRUE.equals(call.getBoolean("request", false));
    boolean exact = true, full = true;
    try {
      android.app.AlarmManager am = (android.app.AlarmManager)
        getContext().getSystemService(Context.ALARM_SERVICE);
      if (android.os.Build.VERSION.SDK_INT >= 31 && am != null)
        exact = am.canScheduleExactAlarms();
      if (!exact && request && getActivity() != null) {
        Intent i = new Intent(android.provider.Settings.ACTION_REQUEST_SCHEDULE_EXACT_ALARM);
        i.setData(android.net.Uri.parse("package:" + getContext().getPackageName()));
        getActivity().startActivity(i);
      }
    } catch (Throwable ignored) {}
    try {
      if (android.os.Build.VERSION.SDK_INT >= 34) {
        android.app.NotificationManager nm = (android.app.NotificationManager)
          getContext().getSystemService(Context.NOTIFICATION_SERVICE);
        full = nm != null && nm.canUseFullScreenIntent();
        if (!full && exact && request && getActivity() != null) {
          Intent i = new Intent(android.provider.Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
          i.setData(android.net.Uri.parse("package:" + getContext().getPackageName()));
          getActivity().startActivity(i);
        }
      }
    } catch (Throwable ignored) {}
    JSObject ret = new JSObject();
    ret.put("exactAlarm", exact); ret.put("fullScreen", full);
    call.resolve(ret);
  }
  @PluginMethod public void setWaterWidget(PluginCall call) {
    Integer remaining = call.getInt("remainingMl", -1);
    Integer goal = call.getInt("goalMl", 0);
    getContext().getSharedPreferences("sar_widget", Context.MODE_PRIVATE).edit()
      .putInt("remaining_ml", remaining == null ? -1 : remaining)
      .putInt("goal_ml", goal == null ? 0 : goal)
      .putString("next_time", call.getString("nextTime", ""))
      .apply();
    SarWaterWidgetProvider.refreshAll(getContext());
    call.resolve();
  }
  @PluginMethod public void consumePendingActions(PluginCall call) {
    boolean keepCallActions = Boolean.TRUE.equals(call.getBoolean("keepCallActions", false));
    JSObject ret = new JSObject();
    ret.put("actions", keepCallActions
      ? NativeActionQueue.consumeNonCallActions(getContext())
      : NativeActionQueue.consume(getContext()));
    call.resolve(ret);
  }
  @PluginMethod public void setCallLockScreen(PluginCall call) {
    boolean active = Boolean.TRUE.equals(call.getBoolean("active", false));
    boolean hideIfLocked = !Boolean.FALSE.equals(call.getBoolean("hideIfLocked", true));
    if (getActivity() instanceof MainActivity) {
      ((MainActivity) getActivity()).setCallLockScreenMode(active, hideIfLocked);
    }
    JSObject ret = new JSObject();
    ret.put("active", active);
    call.resolve(ret);
  }
  @PluginMethod public void isDeviceLocked(PluginCall call) {
    boolean locked = false;
    try {
      android.app.KeyguardManager km = (android.app.KeyguardManager)
        getContext().getSystemService(Context.KEYGUARD_SERVICE);
      locked = km != null && km.isKeyguardLocked();
    } catch (Throwable ignored) {}
    JSObject ret = new JSObject();
    ret.put("locked", locked);
    call.resolve(ret);
  }
  @PluginMethod public void getNfcStatus(PluginCall call) {
    boolean available = false;
    boolean enabled = false;
    try {
      android.nfc.NfcAdapter adapter = android.nfc.NfcAdapter.getDefaultAdapter(getContext());
      available = adapter != null;
      enabled = adapter != null && adapter.isEnabled();
    } catch (Throwable ignored) {}
    JSObject ret = new JSObject();
    ret.put("available", available);
    ret.put("enabled", enabled);
    call.resolve(ret);
  }
  @PluginMethod public void setNfcPayload(PluginCall call) {
    String payload = call.getString("payload", null);
    String clean = (payload != null && !payload.isEmpty()) ? payload : null;
    if (getActivity() instanceof MainActivity) {
      ((MainActivity) getActivity()).setActiveNfcPayload(clean);
    } else {
      SarNfcService.payload = clean;
    }
    JSObject ret = new JSObject();
    ret.put("active", clean != null);
    call.resolve(ret);
  }
  @PluginMethod public void setNfcReader(PluginCall call) {
    boolean active = Boolean.TRUE.equals(call.getBoolean("active", false));
    if (getActivity() instanceof MainActivity) {
      ((MainActivity) getActivity()).setNfcReaderActive(active);
    }
    JSObject ret = new JSObject();
    ret.put("active", active);
    call.resolve(ret);
  }
  @PluginMethod public void openNfcSettings(PluginCall call) {
    try {
      Intent i = new Intent(android.provider.Settings.ACTION_NFC_SETTINGS);
      if (getActivity() != null) getActivity().startActivity(i);
      else { i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK); getContext().startActivity(i); }
    } catch (Throwable ignored) {}
    call.resolve();
  }
  @PluginMethod public void checkBiometricAvailable(PluginCall call) {
    boolean available = false;
    boolean hasDeviceCredential = false;
    String reason = "unsupported";
    try {
      android.app.KeyguardManager km = (android.app.KeyguardManager)
        getContext().getSystemService(Context.KEYGUARD_SERVICE);
      hasDeviceCredential = km != null && km.isDeviceSecure();
      if (android.os.Build.VERSION.SDK_INT >= 30) {
        android.hardware.biometrics.BiometricManager bm =
          getContext().getSystemService(android.hardware.biometrics.BiometricManager.class);
        if (bm != null) {
          int res = bm.canAuthenticate(
            android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_STRONG
              | android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK
          );
          if (res == android.hardware.biometrics.BiometricManager.BIOMETRIC_SUCCESS) {
            available = true;
            reason = "ok";
          } else if (res == android.hardware.biometrics.BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) {
            reason = "none_enrolled";
          } else if (res == android.hardware.biometrics.BiometricManager.BIOMETRIC_ERROR_NO_HARDWARE) {
            reason = "no_hardware";
          } else {
            reason = "unavailable";
          }
        }
      } else if (android.os.Build.VERSION.SDK_INT >= 29) {
        android.hardware.biometrics.BiometricManager bm =
          getContext().getSystemService(android.hardware.biometrics.BiometricManager.class);
        if (bm != null) {
          int res = bm.canAuthenticate();
          if (res == android.hardware.biometrics.BiometricManager.BIOMETRIC_SUCCESS) {
            available = true;
            reason = "ok";
          } else if (res == android.hardware.biometrics.BiometricManager.BIOMETRIC_ERROR_NONE_ENROLLED) {
            reason = "none_enrolled";
          } else {
            reason = "unavailable";
          }
        }
      } else if (android.os.Build.VERSION.SDK_INT == 28 && hasDeviceCredential) {
        available = true;
        reason = "ok";
      }
    } catch (Throwable ignored) {}
    JSObject ret = new JSObject();
    ret.put("available", available);
    ret.put("hasDeviceCredential", hasDeviceCredential);
    ret.put("reason", reason);
    call.resolve(ret);
  }
  @PluginMethod public void getBiometricLockState(PluginCall call) {
    SharedPreferences sp = getContext().getSharedPreferences("sar_security", Context.MODE_PRIVATE);
    JSObject ret = new JSObject();
    ret.put("enabled", sp.getBoolean("bio_lock_enabled", false));
    ret.put("userId", sp.getString("bio_lock_uid", ""));
    call.resolve(ret);
  }
  @PluginMethod public void setBiometricLockEnabled(PluginCall call) {
    boolean enabled = Boolean.TRUE.equals(call.getBoolean("enabled", false));
    String userId = call.getString("userId", "");
    SharedPreferences sp = getContext().getSharedPreferences("sar_security", Context.MODE_PRIVATE);
    if (enabled && userId != null && !userId.isEmpty()) {
      sp.edit().putBoolean("bio_lock_enabled", true).putString("bio_lock_uid", userId).apply();
    } else {
      sp.edit().putBoolean("bio_lock_enabled", false).putString("bio_lock_uid", "").apply();
    }
    JSObject ret = new JSObject();
    ret.put("enabled", enabled);
    call.resolve(ret);
  }
  @PluginMethod public void authenticateBiometric(PluginCall call) {
    if (android.os.Build.VERSION.SDK_INT < 28 || getActivity() == null) {
      JSObject ret = new JSObject();
      ret.put("success", false);
      ret.put("cancelled", false);
      ret.put("error", "Biometria não suportada neste dispositivo.");
      call.resolve(ret);
      return;
    }
    final String title = call.getString("title", "Desbloquear Sar Scan");
    final String subtitle = call.getString("subtitle", "Confirma a tua impressão digital");
    final boolean allowCredential = !Boolean.FALSE.equals(call.getBoolean("allowDeviceCredential", true));
    final java.util.concurrent.atomic.AtomicBoolean settled = new java.util.concurrent.atomic.AtomicBoolean(false);
    final java.util.concurrent.Executor executor = androidx.core.content.ContextCompat.getMainExecutor(getContext());
    getActivity().runOnUiThread(() -> {
      try {
        android.hardware.biometrics.BiometricPrompt.Builder builder =
          new android.hardware.biometrics.BiometricPrompt.Builder(getActivity())
            .setTitle(title)
            .setSubtitle(subtitle);
        if (android.os.Build.VERSION.SDK_INT >= 30 && allowCredential) {
          builder.setAllowedAuthenticators(
            android.hardware.biometrics.BiometricManager.Authenticators.BIOMETRIC_WEAK
              | android.hardware.biometrics.BiometricManager.Authenticators.DEVICE_CREDENTIAL
          );
        } else {
          builder.setNegativeButton("Cancelar", executor, (dialog, which) -> {
            if (settled.compareAndSet(false, true)) {
              JSObject ret = new JSObject();
              ret.put("success", false);
              ret.put("cancelled", true);
              call.resolve(ret);
            }
          });
        }
        android.os.CancellationSignal cancelSignal = new android.os.CancellationSignal();
        android.hardware.biometrics.BiometricPrompt prompt = builder.build();
        prompt.authenticate(cancelSignal, executor, new android.hardware.biometrics.BiometricPrompt.AuthenticationCallback() {
          @Override public void onAuthenticationSucceeded(android.hardware.biometrics.BiometricPrompt.AuthenticationResult result) {
            if (settled.compareAndSet(false, true)) {
              JSObject ret = new JSObject();
              ret.put("success", true);
              call.resolve(ret);
            }
          }
          @Override public void onAuthenticationError(int errorCode, CharSequence errString) {
            if (settled.compareAndSet(false, true)) {
              boolean cancelled = errorCode == android.hardware.biometrics.BiometricPrompt.BIOMETRIC_ERROR_USER_CANCELED
                || errorCode == android.hardware.biometrics.BiometricPrompt.BIOMETRIC_ERROR_CANCELED
                || errorCode == 13; // ERROR_NEGATIVE_BUTTON
              JSObject ret = new JSObject();
              ret.put("success", false);
              ret.put("cancelled", cancelled);
              ret.put("error", errString != null ? errString.toString() : "Falha na autenticação.");
              call.resolve(ret);
            }
          }
          @Override public void onAuthenticationFailed() {
            // O próprio diálogo do Android deixa tentar novamente.
          }
        });
      } catch (Throwable e) {
        if (settled.compareAndSet(false, true)) {
          JSObject ret = new JSObject();
          ret.put("success", false);
          ret.put("cancelled", false);
          ret.put("error", e.getMessage() != null ? e.getMessage() : "Erro biométrico.");
          call.resolve(ret);
        }
      }
    });
  }
  @Override protected void handleOnDestroy() {
    stopForegroundRingtone();
    SarNfcService.payload = null;
    if (receiver != null) {
      try { getContext().unregisterReceiver(receiver); } catch (Exception ignored) {}
      receiver = null;
    }
    super.handleOnDestroy();
  }
}
