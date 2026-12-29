package com.sarscan.app;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.content.Context;
import android.content.Intent;
import android.os.Bundle;
import android.widget.RemoteViews;

/** Utilitários partilhados para widgets Android responsivos e atualização global. */
public final class SarWidgetHelper {
    private SarWidgetHelper() {}

    public static int getWidthDp(AppWidgetManager mgr, int widgetId, Bundle opts) {
        try {
            Bundle b = opts != null ? opts : mgr.getAppWidgetOptions(widgetId);
            if (b != null) {
                int w = b.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH, 220);
                if (w > 0) return w;
            }
        } catch (Throwable ignored) {}
        return 220;
    }

    public static int getHeightDp(AppWidgetManager mgr, int widgetId, Bundle opts) {
        try {
            Bundle b = opts != null ? opts : mgr.getAppWidgetOptions(widgetId);
            if (b != null) {
                int h = b.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT, 110);
                if (h > 0) return h;
            }
        } catch (Throwable ignored) {}
        return 110;
    }

    public static void applyRootPadding(Context ctx, RemoteViews v, int rootId, int dp) {
        int px = Math.round(dp * ctx.getResources().getDisplayMetrics().density);
        v.setViewPadding(rootId, px, px, px, px);
    }

    public static PendingIntent openRoute(Context ctx, int reqCode, String url) {
        Intent open = new Intent(ctx, MainActivity.class);
        open.setAction(Intent.ACTION_VIEW);
        open.putExtra("sar_action", "open_url");
        open.putExtra("url", url);
        open.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        return PendingIntent.getActivity(ctx, reqCode, open,
            PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
    }

    public static void refreshEveryWidget(Context ctx) {
        try { SarWaterWidgetProvider.refreshAll(ctx); } catch (Throwable ignored) {}
        try { SarCaloriesWidgetProvider.refreshAll(ctx); } catch (Throwable ignored) {}
        try { SarSummaryWidgetProvider.refreshAll(ctx); } catch (Throwable ignored) {}
        try { SarQuickActionsWidgetProvider.refreshAll(ctx); } catch (Throwable ignored) {}
        try { SarCommunityWidgetProvider.refreshAll(ctx); } catch (Throwable ignored) {}
    }
}
