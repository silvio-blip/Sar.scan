package com.sarscan.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

/** Widget compacto 1×1 até 4×2 com resumo rápido de calorias restantes + água. */
public class SarSummaryWidgetProvider extends AppWidgetProvider {
    public static void refreshAll(Context ctx) {
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, SarSummaryWidgetProvider.class));
            for (int id : ids) update(ctx, mgr, id, null);
        } catch (Throwable ignored) {}
    }

    private static void update(Context ctx, AppWidgetManager mgr, int id, Bundle opts) {
        SharedPreferences p = ctx.getSharedPreferences("sar_widget", Context.MODE_PRIVATE);
        int consumed = Math.max(0, p.getInt("cal_consumed", 0));
        int calGoal = p.getInt("cal_goal", 2000);
        if (calGoal <= 0) calGoal = 2000;
        int calRem = Math.max(0, calGoal - consumed);

        int waterGoal = p.getInt("goal_ml", 2000);
        if (waterGoal <= 0) waterGoal = 2000;
        int waterRem = p.getInt("remaining_ml", -1);
        int waterDrunk = p.getInt("water_drunk_ml", -1);
        if (waterDrunk < 0) {
            waterDrunk = (waterRem >= 0 && waterGoal >= waterRem) ? (waterGoal - waterRem) : 0;
        }
        int meals = Math.max(0, p.getInt("meals_count", 0));

        int wDp = SarWidgetHelper.getWidthDp(mgr, id, opts);
        int hDp = SarWidgetHelper.getHeightDp(mgr, id, opts);
        boolean isTiny = wDp < 120;
        boolean isShort = hDp < 92;

        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_summary);
        SarWidgetHelper.applyRootPadding(ctx, v, R.id.widget_root, isTiny || isShort ? 8 : 13);

        v.setViewVisibility(R.id.widget_sum_title, isShort && isTiny ? View.GONE : View.VISIBLE);
        v.setTextViewText(R.id.widget_sum_title, isTiny ? "Sarscan" : "Resumo hoje");

        v.setTextViewText(R.id.widget_sum_cal, isTiny ? calRem + " kcal" : "Faltam " + calRem + " kcal");
        v.setTextViewTextSize(R.id.widget_sum_cal, TypedValue.COMPLEX_UNIT_SP, isTiny ? 13f : 16f);

        v.setTextViewText(R.id.widget_sum_water,
            isTiny ? waterDrunk + " ml" : "Água " + waterDrunk + " / " + waterGoal + " ml");
        v.setTextViewTextSize(R.id.widget_sum_water, TypedValue.COMPLEX_UNIT_SP, isTiny ? 10.5f : 12f);

        v.setViewVisibility(R.id.widget_sum_sub, !isTiny && !isShort ? View.VISIBLE : View.GONE);
        v.setTextViewText(R.id.widget_sum_sub, meals == 1 ? "1 refeição registada" : meals + " refeições registadas");

        v.setOnClickPendingIntent(R.id.widget_root, SarWidgetHelper.openRoute(ctx, 7721, "/scanner"));
        mgr.updateAppWidget(id, v);
    }

    @Override public void onUpdate(Context ctx, AppWidgetManager mgr, int[] ids) {
        for (int id : ids) update(ctx, mgr, id, null);
    }

    @Override public void onAppWidgetOptionsChanged(Context ctx, AppWidgetManager mgr, int id, Bundle newOptions) {
        super.onAppWidgetOptionsChanged(ctx, mgr, id, newOptions);
        update(ctx, mgr, id, newOptions);
    }
}
