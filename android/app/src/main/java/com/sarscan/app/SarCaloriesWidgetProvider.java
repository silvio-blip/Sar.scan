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

/** Widget responsivo de Calorias e Macros: mostra kcal consumidas, meta e P/C/G. */
public class SarCaloriesWidgetProvider extends AppWidgetProvider {
    public static void refreshAll(Context ctx) {
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, SarCaloriesWidgetProvider.class));
            for (int id : ids) update(ctx, mgr, id, null);
        } catch (Throwable ignored) {}
    }

    private static void update(Context ctx, AppWidgetManager mgr, int id, Bundle opts) {
        SharedPreferences p = ctx.getSharedPreferences("sar_widget", Context.MODE_PRIVATE);
        int consumed = Math.max(0, p.getInt("cal_consumed", 0));
        int goal = p.getInt("cal_goal", 2000);
        if (goal <= 0) goal = 2000;
        int prot = Math.max(0, p.getInt("prot_g", 0));
        int carbs = Math.max(0, p.getInt("carbs_g", 0));
        int gord = Math.max(0, p.getInt("gord_g", 0));

        int wDp = SarWidgetHelper.getWidthDp(mgr, id, opts);
        int hDp = SarWidgetHelper.getHeightDp(mgr, id, opts);
        boolean isTinyW = wDp < 120;
        boolean isCompactW = wDp < 190;
        boolean isTinyH = hDp < 92;

        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_calories);
        SarWidgetHelper.applyRootPadding(ctx, v, R.id.widget_root, isTinyW || isTinyH ? 9 : 14);

        v.setTextViewText(R.id.widget_cal_title, isTinyW ? "Kcal" : "Calorias hoje");
        v.setViewVisibility(R.id.widget_cal_badge, !isTinyW && !isCompactW ? View.VISIBLE : View.GONE);
        v.setTextViewText(R.id.widget_cal_badge, "Meta " + goal);

        String calText = isTinyW
            ? consumed + " kcal"
            : isCompactW
                ? consumed + " / " + goal
                : consumed + " / " + goal + " kcal";
        v.setTextViewText(R.id.widget_cal_value, calText);
        v.setTextViewTextSize(R.id.widget_cal_value, TypedValue.COMPLEX_UNIT_SP,
            isTinyW ? 14f : isCompactW || isTinyH ? 16f : 18f);

        int pct = Math.max(0, Math.min(100, Math.round((consumed * 100f) / goal)));
        v.setProgressBar(R.id.widget_cal_progress, 100, pct, false);
        v.setViewVisibility(R.id.widget_cal_progress, isTinyH && isTinyW ? View.GONE : View.VISIBLE);

        boolean showMacros = !isTinyH && !isTinyW;
        v.setViewVisibility(R.id.widget_cal_macros, showMacros ? View.VISIBLE : View.GONE);
        if (showMacros) {
            v.setTextViewText(R.id.widget_cal_macros,
                "P " + prot + "g · C " + carbs + "g · G " + gord + "g");
        }

        v.setOnClickPendingIntent(R.id.widget_root, SarWidgetHelper.openRoute(ctx, 7711, "/diario"));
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
