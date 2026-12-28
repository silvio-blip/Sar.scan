package com.sarscan.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.widget.RemoteViews;

/** Widget rápido de água: quanto falta beber + próxima hora.
 *  Dados escritos pelo JS (setWaterWidget) em SharedPreferences;
 *  toque abre a app no Scanner (cartão de água). Atualiza a cada
 *  30 min pelo sistema e sempre que a app grava dados novos. */
public class SarWaterWidgetProvider extends AppWidgetProvider {
    public static void refreshAll(Context ctx) {
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, SarWaterWidgetProvider.class));
            for (int id : ids) update(ctx, mgr, id);
        } catch (Throwable ignored) {}
    }

    private static void update(Context ctx, AppWidgetManager mgr, int id) {
        SharedPreferences p = ctx.getSharedPreferences("sar_widget", Context.MODE_PRIVATE);
        int remaining = p.getInt("remaining_ml", -1);
        int goal = p.getInt("goal_ml", 0);
        String next = p.getString("next_time", "");
        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_water);
        v.setTextViewText(R.id.widget_remaining,
            remaining < 0 ? "Abre a app para atualizar"
            : remaining == 0 ? "Meta de água cumprida"
            : "Faltam " + remaining + " ml" + (goal > 0 ? " de " + goal + " ml" : ""));
        v.setTextViewText(R.id.widget_next,
            next == null || next.isEmpty() ? "" : "Próximo lembrete às " + next);
        Intent open = new Intent(ctx, MainActivity.class);
        open.setAction(Intent.ACTION_VIEW);
        open.putExtra("sar_action", "open_url");
        open.putExtra("url", "/scanner");
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        PendingIntent pi = PendingIntent.getActivity(ctx, 7701, open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        v.setOnClickPendingIntent(R.id.widget_root, pi);
        mgr.updateAppWidget(id, v);
    }

    @Override public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) update(ctx, mgr, id);
    }
}
