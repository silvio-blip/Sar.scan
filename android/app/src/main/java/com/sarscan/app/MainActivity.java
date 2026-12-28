package com.sarscan.app;

import android.Manifest;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.nfc.NdefMessage;
import android.nfc.NdefRecord;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.tech.IsoDep;
import android.nfc.tech.Ndef;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.view.View;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import androidx.core.app.ActivityCompat;
import androidx.core.app.RemoteInput;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.io.ByteArrayOutputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    private static final byte[] SELECT_SARSYNC_APDU = new byte[] {
        0x00, (byte) 0xA4, 0x04, 0x00, 0x08,
        (byte) 0xF0, 0x53, 0x41, 0x52, 0x53, 0x59, 0x4E, 0x43,
        0x00
    };

    private volatile boolean callLockScreenActive = false;
    private volatile boolean nfcReaderRequested = false;
    private volatile String activeNfcPayload = null;
    private volatile boolean isActivityResumed = false;
    private NfcAdapter nfcAdapter = null;
    private long lastNfcEmitAt = 0L;
    private String lastNfcPayload = "";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(CallServicePlugin.class);
        super.onCreate(savedInstanceState);

        // Segurança: NUNCA mostrar a app por cima do bloqueio por defeito.
        // Só ativar temporariamente quando o intent for de chamada a entrar/atender.
        boolean isCallIntent = isIncomingOrAnswerIntent(getIntent());
        applyCallLockScreenMode(isCallIntent);

        // Sem overscroll nativo do WebView: o elástico é só o nosso.
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().setOverScrollMode(View.OVER_SCROLL_NEVER);
            // Garante que getUserMedia() no WebView (Samsung/Android) recebe
            // permissão imediata quando CAMERA/RECORD_AUDIO já estão concedidas no SO.
            try {
                getBridge().getWebView().setWebChromeClient(new BridgeWebChromeClient(getBridge()) {
                    @Override
                    public void onPermissionRequest(final PermissionRequest request) {
                        if (request == null) return;
                        try {
                            String[] resources = request.getResources();
                            if (resources != null) {
                                List<String> granted = new ArrayList<>();
                                for (String res : resources) {
                                    if (PermissionRequest.RESOURCE_VIDEO_CAPTURE.equals(res)) {
                                        if (ContextCompat.checkSelfPermission(
                                                MainActivity.this, Manifest.permission.CAMERA)
                                                == PackageManager.PERMISSION_GRANTED) {
                                            granted.add(res);
                                        }
                                    } else if (PermissionRequest.RESOURCE_AUDIO_CAPTURE.equals(res)) {
                                        if (ContextCompat.checkSelfPermission(
                                                MainActivity.this, Manifest.permission.RECORD_AUDIO)
                                                == PackageManager.PERMISSION_GRANTED) {
                                            granted.add(res);
                                        }
                                    } else {
                                        granted.add(res);
                                    }
                                }
                                if (!granted.isEmpty()) {
                                    final String[] toGrant = granted.toArray(new String[0]);
                                    runOnUiThread(() -> {
                                        try { request.grant(toGrant); } catch (Throwable ignored) {}
                                    });
                                    return;
                                }
                            }
                        } catch (Throwable ignored) {}
                        super.onPermissionRequest(request);
                    }
                });
            } catch (Throwable ignored) {}
        }
        try { nfcAdapter = NfcAdapter.getDefaultAdapter(this); } catch (Throwable ignored) {}
        handleNativeIntent(getIntent());
        maybeRequestStartupPermissions();
    }

    private boolean isIncomingOrAnswerIntent(Intent intent) {
        if (intent == null) return false;
        String action = intent.getStringExtra("sar_action");
        return "incoming_call".equals(action) || "answer".equals(action);
    }

    public boolean isDeviceLocked() {
        try {
            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            return km != null && km.isKeyguardLocked();
        } catch (Throwable ignored) {
            return false;
        }
    }

    /** Ativa ou desativa a exibição sobre o ecrã de bloqueio.
     * Quando desativada com o dispositivo ainda bloqueado, devolve a app
     * para trás do bloqueio para impedir navegação sem desbloquear o telemóvel. */
    public void setCallLockScreenMode(boolean active, boolean hideIfLocked) {
        runOnUiThread(() -> {
            applyCallLockScreenMode(active);
            if (!active && hideIfLocked && isDeviceLocked()) {
                try {
                    moveTaskToBack(true);
                } catch (Throwable ignored) {}
            }
        });
    }

    private void applyCallLockScreenMode(boolean active) {
        callLockScreenActive = active;
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(active);
            setTurnScreenOn(active);
        }
        try {
            if (active) {
                if (Build.VERSION.SDK_INT < 27) {
                    getWindow().addFlags(
                        WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                            | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                    );
                }
                getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
            } else {
                getWindow().clearFlags(
                    WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                        | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                        | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
                );
            }
        } catch (Throwable ignored) {}
    }

    /** Ativa/desativa o leitor NFC nativo (APK para APK via HCE AID F053415253594E43
     * ou NDEF Type 4). Só fica ativo em foreground quando pedido pela Comunidade. */
    public void setNfcReaderActive(boolean active) {
        nfcReaderRequested = active;
        runOnUiThread(() -> {
            if (active && isActivityResumed) {
                enableNfcReaderIfPossible();
                SarNfcService.payload = activeNfcPayload;
            } else {
                disableNfcReader();
                if (!active) SarNfcService.payload = null;
            }
        });
    }

    public void setActiveNfcPayload(String payload) {
        String clean = (payload != null && !payload.isEmpty()) ? payload : null;
        activeNfcPayload = clean;
        SarNfcService.payload = isActivityResumed ? clean : null;
    }

    private void enableNfcReaderIfPossible() {
        try {
            if (nfcAdapter == null) nfcAdapter = NfcAdapter.getDefaultAdapter(this);
            if (nfcAdapter == null || !nfcAdapter.isEnabled() || !nfcReaderRequested) return;
            int flags = NfcAdapter.FLAG_READER_NFC_A
                | NfcAdapter.FLAG_READER_NFC_B
                | NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK;
            nfcAdapter.enableReaderMode(this, this::onNfcTagDiscovered, flags, null);
        } catch (Throwable ignored) {}
    }

    private void disableNfcReader() {
        try {
            if (nfcAdapter != null) nfcAdapter.disableReaderMode(this);
        } catch (Throwable ignored) {}
    }

    private void onNfcTagDiscovered(Tag tag) {
        if (tag == null) return;
        String detected = readSarSyncFromIsoDep(tag);
        if (detected == null || detected.isEmpty()) {
            detected = readSarSyncFromNdef(tag);
        }
        if (detected == null || detected.isEmpty()) return;
        long now = System.currentTimeMillis();
        if (detected.equals(lastNfcPayload) && now - lastNfcEmitAt < 2500L) return;
        lastNfcPayload = detected;
        lastNfcEmitAt = now;
        vibrateShort();
        try {
            JSONObject a = new JSONObject();
            a.put("type", "nfcSync");
            a.put("payload", detected);
            // Emite já em foreground via broadcast (sem gravar ação atrasada de sessão antiga).
            Intent b = new Intent("com.sarscan.app.NATIVE_ACTION");
            b.setPackage(getPackageName());
            b.putExtra("action", a.toString());
            sendBroadcast(b);
        } catch (Throwable ignored) {}
    }

    private String readSarSyncFromIsoDep(Tag tag) {
        IsoDep iso = null;
        try {
            iso = IsoDep.get(tag);
            if (iso == null) return null;
            iso.setTimeout(1500);
            iso.connect();
            byte[] resp = iso.transceive(SELECT_SARSYNC_APDU);
            if (resp == null || resp.length < 2) return null;
            int sw1 = resp[resp.length - 2] & 0xFF;
            int sw2 = resp[resp.length - 1] & 0xFF;
            if (sw1 != 0x90 || sw2 != 0x00) return null;
            byte[] body = Arrays.copyOf(resp, resp.length - 2);
            String txt = new String(body, StandardCharsets.UTF_8).trim();
            if (isValidSarSyncPayload(txt)) return txt;
        } catch (Throwable ignored) {
        } finally {
            try { if (iso != null) iso.close(); } catch (Throwable ignored) {}
        }
        return null;
    }

    private String readSarSyncFromNdef(Tag tag) {
        Ndef ndef = null;
        try {
            ndef = Ndef.get(tag);
            if (ndef == null) return null;
            ndef.connect();
            NdefMessage msg = ndef.getNdefMessage();
            if (msg == null) return null;
            for (NdefRecord rec : msg.getRecords()) {
                if (rec == null) continue;
                byte[] payload = rec.getPayload();
                if (payload == null || payload.length < 4) continue;
                int langLen = payload[0] & 0x3F;
                if (1 + langLen >= payload.length) continue;
                ByteArrayOutputStream out = new ByteArrayOutputStream();
                out.write(payload, 1 + langLen, payload.length - 1 - langLen);
                String txt = out.toString(StandardCharsets.UTF_8.name()).trim();
                if (isValidSarSyncPayload(txt)) return txt;
            }
        } catch (Throwable ignored) {
        } finally {
            try { if (ndef != null) ndef.close(); } catch (Throwable ignored) {}
        }
        return null;
    }

    private boolean isValidSarSyncPayload(String raw) {
        if (raw == null || raw.isEmpty()) return false;
        if (raw.matches("^[A-Za-z0-9]{6}$")) return true;
        try {
            JSONObject obj = new JSONObject(raw);
            return obj.optInt("sarSync", 0) == 1 && !obj.optString("code", "").isEmpty();
        } catch (Throwable ignored) {
            return false;
        }
    }

    private void vibrateShort() {
        try {
            Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            if (Build.VERSION.SDK_INT >= 26) {
                v.vibrate(VibrationEffect.createOneShot(70, VibrationEffect.DEFAULT_AMPLITUDE));
            } else {
                v.vibrate(70);
            }
        } catch (Throwable ignored) {}
    }

    /** No arranque pede APENAS câmara e notificações.
     * Localização só ao entrar no mapa; microfone só ao fazer/atender chamada. */
    private void maybeRequestStartupPermissions() {
        try {
            SharedPreferences prefs = getSharedPreferences("sar_perms", MODE_PRIVATE);
            if (prefs.getBoolean("startup_cam_notif_v2", false)) return;
            List<String> missing = new ArrayList<>();
            if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA)
                    != PackageManager.PERMISSION_GRANTED) {
                missing.add(Manifest.permission.CAMERA);
            }
            if (Build.VERSION.SDK_INT >= 33 && ContextCompat.checkSelfPermission(
                    this, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED) {
                missing.add(Manifest.permission.POST_NOTIFICATIONS);
            }
            prefs.edit().putBoolean("startup_cam_notif_v2", true).apply();
            if (!missing.isEmpty()) {
                new Handler(Looper.getMainLooper()).postDelayed(() -> {
                    try {
                        if (!isFinishing() && !isDestroyed()) {
                            ActivityCompat.requestPermissions(
                                MainActivity.this, missing.toArray(new String[0]), 9001);
                        }
                    } catch (Throwable ignored) {}
                }, 400);
            }
        } catch (Throwable ignored) {}
    }

    @Override
    public void onResume() {
        super.onResume();
        isActivityResumed = true;
        AppForeground.setVisible(true);
        // Se não há chamada ativa nem intent de chamada, garantir que não fica por cima do bloqueio.
        if (!callLockScreenActive && !isIncomingOrAnswerIntent(getIntent())) {
            applyCallLockScreenMode(false);
        }
        if (nfcReaderRequested) {
            enableNfcReaderIfPossible();
            SarNfcService.payload = activeNfcPayload;
        } else {
            SarNfcService.payload = null;
        }
    }

    @Override
    public void onPause() {
        // Foreground = resumed. onStop chegava tarde (ecrã apagado/home
        // com activity ainda "visível" suprimia push de mensagem/chamada).
        isActivityResumed = false;
        AppForeground.setVisible(false);
        disableNfcReader();
        SarNfcService.payload = null;
        super.onPause();
    }

    @Override
    public void onStop() {
        isActivityResumed = false;
        AppForeground.setVisible(false);
        disableNfcReader();
        SarNfcService.payload = null;
        super.onStop();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handleNativeIntent(intent);
    }

    /** Ações das notificações nativas: Atender, Responder agora (texto
     * inline), abrir chamada/conversa. Enfileira p/ o JS processar. */
    private void handleNativeIntent(Intent intent) {
        if (intent == null) return;
        String action = intent.getStringExtra("sar_action");
        if (action == null) return;
        // Limpa para não repetir a mesma ação em rotação/resume.
        intent.removeExtra("sar_action");
        try {
            JSONObject a = new JSONObject();
            if ("incoming_call".equals(action)) {
                applyCallLockScreenMode(true);
                // Ecrã de chamada direto (JS), sem navegar/recarregar.
                a.put("type", "incoming");
                a.put("fromId", intent.getStringExtra("fromId"));
                a.put("callerName", intent.getStringExtra("callerName"));
                a.put("callerAvatar", intent.getStringExtra("callerAvatar"));
                a.put("video", intent.getBooleanExtra("video", false));
                String callId = intent.getStringExtra("callId");
                if (callId != null && !callId.isEmpty()) a.put("callId", callId);
            } else if ("answer".equals(action)) {
                // Atender por cima do bloqueio: mostra SÓ a chamada.
                // Não pede desbloqueio total aqui para manter o telemóvel protegido;
                // ao desligar com ecrã bloqueado a app recolhe atrás do bloqueio.
                applyCallLockScreenMode(true);
                // NÃO parar o toque aqui: se o JS ainda não arrancou,
                // parar matava a chamada antes de atender. O JS pára
                // ao processar "answer" (ack real).
                a.put("type", "answer");
                a.put("fromId", intent.getStringExtra("fromId"));
                a.put("callerName", intent.getStringExtra("callerName"));
                a.put("callerAvatar", intent.getStringExtra("callerAvatar"));
                a.put("video", intent.getBooleanExtra("video", false));
                String callId = intent.getStringExtra("callId");
                if (callId != null && !callId.isEmpty()) a.put("callId", callId);
            } else if ("reply".equals(action)) {
                Bundle results = RemoteInput.getResultsFromIntent(intent);
                CharSequence text = results != null ? results.getCharSequence("reply_text") : null;
                if (text == null || text.toString().trim().isEmpty()) return;
                String conversationId = intent.getStringExtra("conversationId");
                String replyText = text.toString().trim();
                CallNotifications.appendSelfReply(this, conversationId, replyText);
                a.put("type", "reply");
                a.put("conversationId", conversationId);
                a.put("text", replyText);
            } else if ("open_call".equals(action)) {
                String fromId = intent.getStringExtra("fromId");
                a.put("type", "openUrl");
                a.put("url", fromId != null
                    ? "/comunidade?seccao=mensagens&pessoa=" + fromId : "/comunidade");
            } else if ("open_url".equals(action)) {
                a.put("type", "openUrl");
                a.put("url", intent.getStringExtra("url"));
            } else return;
            NativeActionQueue.add(this, a);
        } catch (Exception ignored) {}
    }
}
