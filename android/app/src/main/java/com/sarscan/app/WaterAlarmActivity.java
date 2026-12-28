package com.sarscan.app;
import android.app.*;
import android.content.*;
import android.graphics.*;
import android.media.*;
import android.net.Uri;
import android.os.*;
import android.view.*;
import android.widget.*;
/** Ecrã do alarme de água: acorda por cima do bloqueio, som de alarme
 * + vibração em loop até Parar ou Adiar 10 min. Design Sar Scan:
 * fundo escuro esverdeado, lima #AEFF00. */
public class WaterAlarmActivity extends Activity {
  private boolean stopped;
  private BroadcastReceiver stopReceiver;

  @Override protected void onCreate(Bundle saved) {
    super.onCreate(saved);
    if (Build.VERSION.SDK_INT >= 27) {
      setShowWhenLocked(true);
      setTurnScreenOn(true);
    }
    getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
      | WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
      | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
      | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD);
    try {
      KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
      if (km != null && Build.VERSION.SDK_INT >= 26) km.requestDismissKeyguard(this, null);
    } catch (Throwable ignored) {}

    LinearLayout root = new LinearLayout(this);
    root.setOrientation(LinearLayout.VERTICAL);
    root.setGravity(Gravity.CENTER);
    root.setBackgroundColor(0xFF0E1600);
    int pad = dp(32);
    root.setPadding(pad, pad, pad, pad);

    TextView drop = new TextView(this);
    drop.setText("💧");
    drop.setTextSize(72);
    drop.setGravity(Gravity.CENTER);
    root.addView(drop);

    TextView title = new TextView(this);
    title.setText("Hora de beber água!");
    title.setTextColor(Color.WHITE);
    title.setTextSize(30);
    title.setTypeface(Typeface.DEFAULT_BOLD);
    title.setGravity(Gravity.CENTER);
    root.addView(title);

    TextView sub = new TextView(this);
    sub.setText("Bebe um copo de água para manteres o corpo hidratado.");
    sub.setTextColor(0xCCFFFFFF);
    sub.setTextSize(16);
    sub.setGravity(Gravity.CENTER);
    sub.setPadding(0, dp(12), 0, dp(36));
    root.addView(sub);

    Button stop = new Button(this);
    stop.setText("Parar");
    stop.setTextSize(18);
    stop.setTextColor(0xFF0E1600);
    stop.setTypeface(Typeface.DEFAULT_BOLD);
    stop.setBackground(rounded(0xFFAEFF00, dp(28)));
    stop.setOnClickListener(v -> finishAlarm(false));
    root.addView(stop, new LinearLayout.LayoutParams(
      LinearLayout.LayoutParams.MATCH_PARENT, dp(60)));

    Button snooze = new Button(this);
    snooze.setText("Adiar 10 minutos");
    snooze.setTextSize(16);
    snooze.setTextColor(Color.WHITE);
    snooze.setBackground(rounded(0x33FFFFFF, dp(28)));
    snooze.setOnClickListener(v -> finishAlarm(true));
    LinearLayout.LayoutParams lp = new LinearLayout.LayoutParams(
      LinearLayout.LayoutParams.MATCH_PARENT, dp(56));
    lp.topMargin = dp(14);
    root.addView(snooze, lp);

    setContentView(root);
    stopReceiver = new BroadcastReceiver() {
      @Override public void onReceive(Context c, Intent i) { finishAlarm(false); }
    };
    try {
      IntentFilter f = new IntentFilter("com.sarscan.app.WATER_ALARM_STOP");
      if (Build.VERSION.SDK_INT >= 33) registerReceiver(stopReceiver, f, Context.RECEIVER_NOT_EXPORTED);
      else registerReceiver(stopReceiver, f);
    } catch (Throwable ignored) {}
    WaterAlarmPlayer.start(this);
  }

  @Override protected void onNewIntent(Intent intent) {
    super.onNewIntent(intent);
    setIntent(intent);
    stopped = false;
    WaterAlarmPlayer.start(this);
  }

  private android.graphics.drawable.GradientDrawable rounded(int color, int radius) {
    android.graphics.drawable.GradientDrawable d = new android.graphics.drawable.GradientDrawable();
    d.setColor(color);
    d.setCornerRadius(radius);
    return d;
  }
  private int dp(int v) {
    return Math.round(v * getResources().getDisplayMetrics().density);
  }

  private void finishAlarm(boolean snooze) {
    if (stopped) return;
    stopped = true;
    if (snooze) WaterAlarms.snooze(this, 10);
    CallNotifications.cancelWaterAlarm(this);
    WaterAlarmPlayer.stop();
    finish();
  }
  @Override protected void onDestroy() {
    if (stopReceiver != null) { try { unregisterReceiver(stopReceiver); } catch (Throwable ignored) {} }
    // Só para o som ao destruir se o utilizador parou/adiou explicitamente;
    // rotação de ecrã ou lifecycle rápido não deve silenciar o alarme.
    if (stopped) WaterAlarmPlayer.stop();
    super.onDestroy();
  }
}
