package com.sarscan.app;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.os.Bundle;
import android.util.TypedValue;
import android.view.View;
import android.widget.RemoteViews;

/** Widget de Ações Rápidas: adapta entre 1, 2 ou 4 atalhos conforme largura/altura. */
public class SarQuickActionsWidgetProvider extends AppWidgetProvider {
    public static void refreshAll(Context ctx) {
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, SarQuickActionsWidgetProvider.class));
            for (int id : ids) update(ctx, mgr, id, null);
        } catch (Throwable ignored) {}
    }

    private static void update(Context ctx, AppWidgetManager mgr, int id, Bundle opts) {
        int wDp = SarWidgetHelper.getWidthDp(mgr, id, opts);
        int hDp = SarWidgetHelper.getHeightDp(mgr, id, opts);
        boolean isTinyW = wDp < 120;
        boolean isCompactW = wDp < 190;
        boolean isShort = hDp < 88;

        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_quick_actions);
        SarWidgetHelper.applyRootPadding(ctx, v, R.id.widget_root, isShort || isTinyW ? 7 : 11);

        v.setViewVisibility(R.id.widget_qa_header, isShort || isTinyW ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.widget_qa_scan, View.VISIBLE);
        v.setViewVisibility(R.id.widget_qa_search, isTinyW ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.widget_qa_ai, isCompactW ? View.GONE : View.VISIBLE);
        v.setViewVisibility(R.id.widget_qa_diary, wDp < 245 ? View.GONE : View.VISIBLE);

        float textSize = isTinyW ? 11f : 12f;
        v.setTextViewTextSize(R.id.widget_qa_scan, TypedValue.COMPLEX_UNIT_SP, textSize);
        v.setTextViewTextSize(R.id.widget_qa_search, TypedValue.COMPLEX_UNIT_SP, textSize);
        v.setTextViewTextSize(R.id.widget_qa_ai, TypedValue.COMPLEX_UNIT_SP, textSize);
        v.setTextViewTextSize(R.id.widget_qa_diary, TypedValue.COMPLEX_UNIT_SP, textSize);

        v.setOnClickPendingIntent(R.id.widget_qa_scan, SarWidgetHelper.openRoute(ctx, 7731, "/scanner"));
        v.setOnClickPendingIntent(R.id.widget_qa_search, SarWidgetHelper.openRoute(ctx, 7732, "/buscar"));
        v.setOnClickPendingIntent(R.id.widget_qa_ai, SarWidgetHelper.openRoute(ctx, 7733, "/chat"));
        v.setOnClickPendingIntent(R.id.widget_qa_diary, SarWidgetHelper.openRoute(ctx, 7734, "/diario"));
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
