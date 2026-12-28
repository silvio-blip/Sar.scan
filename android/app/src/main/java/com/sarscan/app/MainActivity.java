package com.sarscan.app;

import android.Manifest;
import android.content.Intent;
import android.content.SharedPreferences;
import android.app.KeyguardManager;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.view.View;
import android.view.WindowManager;
import android.webkit.PermissionRequest;
import androidx.core.app.ActivityCompat;
import androidx.core.app.RemoteInput;
import androidx.core.content.ContextCompat;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.util.ArrayList;
import java.util.List;
import org.json.JSONObject;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(CallServicePlugin.class);
        super.onCreate(savedInstanceState);
        // Acordar ecrã bloqueado quando o utilizador abre/atende uma chamada.
        if (Build.VERSION.SDK_INT >= 27) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
        } else {
            getWindow().addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                    | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
            );
        }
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
        handleNativeIntent(getIntent());
        maybeRequestStartupPermissions();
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

    @Override public void onResume() {
        super.onResume();
        AppForeground.setVisible(true);
    }

    @Override public void onPause() {
        // Foreground = resumed. onStop chegava tarde (ecrã apagado/home
        // com activity ainda "visível" suprimia push de mensagem/chamada).
        AppForeground.setVisible(false);
        super.onPause();
    }

    @Override public void onStop() {
        AppForeground.setVisible(false);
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
                if (Build.VERSION.SDK_INT >= 27) {
                    setShowWhenLocked(true);
                    setTurnScreenOn(true);
                }
                getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                // Ecrã de chamada direto (JS), sem navegar/recarregar.
                a.put("type", "incoming");
                a.put("fromId", intent.getStringExtra("fromId"));
                a.put("callerName", intent.getStringExtra("callerName"));
                a.put("callerAvatar", intent.getStringExtra("callerAvatar"));
                a.put("video", intent.getBooleanExtra("video", false));
                String callId = intent.getStringExtra("callId");
                if (callId != null && !callId.isEmpty()) a.put("callId", callId);
            } else if ("answer".equals(action)) {
                // Atender por cima do bloqueio: mostrar já, pedir dispensa
                // do keyguard (sem PIN continua por cima; com PIN o SO pede).
                if (Build.VERSION.SDK_INT >= 27) {
                    setShowWhenLocked(true);
                    setTurnScreenOn(true);
                }
                try {
                    KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
                    if (km != null && Build.VERSION.SDK_INT >= 26) {
                        km.requestDismissKeyguard(this, null);
                    }
                } catch (Throwable ignored) {}
                // NÃO parar o toque aqui: se o JS ainda não arrancou,
                // parar matava a chamada antes de atender. O JS pára
                // ao processar "answer" (ack real).
                getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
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
                CallNotifications.cancelMessage(this, conversationId);
                a.put("type", "reply");
                a.put("conversationId", conversationId);
                a.put("text", text.toString().trim());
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
