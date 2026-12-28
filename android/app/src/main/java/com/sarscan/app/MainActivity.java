package com.sarscan.app;

import android.Manifest;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.view.View;
import android.webkit.PermissionRequest;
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
                                    request.grant(granted.toArray(new String[0]));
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
    }

    @Override public void onResume() {
        super.onResume();
        AppForeground.setVisible(true);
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
        try {
            JSONObject a = new JSONObject();
            if ("answer".equals(action)) {
                CallForegroundService.stop(this);
                CallNotifications.cancelIncoming(this);
                a.put("type", "answer");
                a.put("fromId", intent.getStringExtra("fromId"));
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
                a.put("type", "openUrl"); a.put("url", intent.getStringExtra("url"));
            } else return;
            NativeActionQueue.add(this, a);
        } catch (Exception ignored) {}
    }
}
