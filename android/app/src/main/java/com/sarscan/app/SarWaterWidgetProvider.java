package com.sarscan.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

/** Widget responsivo de Água e Hidratação:
 *  - Adapta fonte, padding e visibilidade em qualquer tamanho (1×1 até 5×2).
 *  - Botão +250 ml regista água diretamente sem abrir a app e enfileira delta p/ Supabase. */
public class SarWaterWidgetProvider extends AppWidgetProvider {
    public static final String ACTION_ADD_WATER_250 = "com.sarscan.app.ACTION_ADD_WATER_250";

    public static void refreshAll(Context ctx) {
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, SarWaterWidgetProvider.class));
            for (int id : ids) update(ctx, mgr, id, null);
        } catch (Throwable ignored) {}
    }

    private static void update(Context ctx, AppWidgetManager mgr, int id, Bundle opts) {
        SharedPreferences p = ctx.getSharedPreferences("sar_widget", Context.MODE_PRIVATE);
        int goal = p.getInt("goal_ml", 2000);
        if (goal <= 0) goal = 2000;
        int remaining = p.getInt("remaining_ml", -1);
        int drunk = p.getInt("water_drunk_ml", -1);
        if (drunk < 0) {
            drunk = (remaining >= 0 && goal >= remaining) ? (goal - remaining) : 0;
        }
        if (remaining < 0) {
            remaining = Math.max(0, goal - drunk);
        }
        String next = p.getString("next_time", "");
        boolean synced = p.getBoolean("synced_once", false) || drunk > 0 || p.contains("remaining_ml");

        int wDp = SarWidgetHelper.getWidthDp(mgr, id, opts);
        int hDp = SarWidgetHelper.getHeightDp(mgr, id, opts);
        boolean isTinyW = wDp < 120;
        boolean isCompactW = wDp < 190;
        boolean isTinyH = hDp < 92;

        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_water);
        SarWidgetHelper.applyRootPadding(ctx, v, R.id.widget_root, isTinyW || isTinyH ? 9 : 14);

        v.setTextViewText(R.id.widget_title, isTinyW ? "Água" : "Sarscan · Água");
        v.setTextViewTextSize(R.id.widget_title, TypedValue.COMPLEX_UNIT_SP, isTinyW ? 11f : 12f);

        String mainText;
        if (!synced && remaining == goal && drunk == 0) {
            mainText = isTinyW ? goal + " ml" : "0 / " + goal + " ml";
        } else if (remaining == 0) {
            mainText = isTinyW ? "100%" : "Meta cumprida!";
        } else if (isTinyW) {
            mainText = remaining + " ml";
        } else if (isCompactW) {
            mainText = "Faltam " + remaining + " ml";
        } else {
            mainText = "Faltam " + remaining + " de " + goal + " ml";
        }
        v.setTextViewText(R.id.widget_remaining, mainText);
        v.setTextViewTextSize(R.id.widget_remaining, TypedValue.COMPLEX_UNIT_SP,
            isTinyW ? 14f : isCompactW || isTinyH ? 15f : 17f);

        int pct = Math.max(0, Math.min(100, Math.round((drunk * 100f) / goal)));
        v.setProgressBar(R.id.widget_water_progress, 100, pct, false);
        v.setViewVisibility(R.id.widget_water_progress, isTinyH && isTinyW ? View.GONE : View.VISIBLE);

        boolean showBtn = !isTinyW;
        v.setViewVisibility(R.id.widget_btn_add_water, showBtn ? View.VISIBLE : View.GONE);
        if (showBtn) {
            v.setTextViewText(R.id.widget_btn_add_water, isCompactW ? "+250" : "+250 ml");
            v.setTextViewTextSize(R.id.widget_btn_add_water, TypedValue.COMPLEX_UNIT_SP, isCompactW ? 10f : 11f);
        }

        boolean showNext = !isTinyH && !isTinyW;
        v.setViewVisibility(R.id.widget_next, showNext ? View.VISIBLE : View.GONE);
        if (showNext) {
            String nextLabel = (next != null && !next.isEmpty())
                ? "Próximo lembrete às " + next
                : (drunk > 0 ? drunk + " ml registados hoje" : "Toque +250 ml para registar");
            v.setTextViewText(R.id.widget_next, nextLabel);
        }

        v.setOnClickPendingIntent(R.id.widget_root, SarWidgetHelper.openRoute(ctx, 7701, "/scanner"));

        Intent add = new Intent(ctx, SarWaterWidgetProvider.class);
        add.setAction(ACTION_ADD_WATER_250);
        add.setPackage(ctx.getPackageName());
        add.putExtra(AppWidgetManager.EXTRA_APPWIDGET_ID, id);
        PendingIntent addPi = PendingIntent.getBroadcast(ctx, 7702, add,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        v.setOnClickPendingIntent(R.id.widget_btn_add_water, addPi);

        mgr.updateAppWidget(id, v);
    }

    @Override public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) update(ctx, mgr, id, null);
    }

    @Override public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle newOptions) {
        super.onAppWidgetOptionsChanged(ctx, mgr, id, newOptions);
        update(ctx, mgr, id, newOptions);
    }

    @Override public void onReceive(Context ctx, Intent intent) {
        super.onReceive(ctx, intent);
        if (ACTION_ADD_WATER_250.equals(intent != null ? intent.getAction() : null)) {
            SharedPreferences p = ctx.getSharedPreferences("sar_widget", Context.MODE_PRIVATE);
            int goal = p.getInt("goal_ml", 2000);
            if (goal <= 0) goal = 2000;
            int drunk = p.getInt("water_drunk_ml", -1);
            int rem = p.getInt("remaining_ml", -1);
            if (drunk < 0) {
                drunk = (rem >= 0 && goal >= rem) ? (goal - rem) : 0;
            }
            drunk += 250;
            int newRem = Math.max(0, goal - drunk);
            int pending = p.getInt("pending_water_add_ml", 0) + 250;
            p.edit()
                .putInt("goal_ml", goal)
                .putInt("water_drunk_ml", drunk)
                .putInt("remaining_ml", newRem)
                .putInt("pending_water_add_ml", pending)
                .putBoolean("synced_once", true)
                .apply();
            SarWidgetHelper.refreshEveryWidget(ctx);
        }
    }
}
