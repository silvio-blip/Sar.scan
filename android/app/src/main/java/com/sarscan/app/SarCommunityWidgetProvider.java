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

/** Widget responsivo da Comunidade: mensagens por ler + última conversa. */
public class SarCommunityWidgetProvider extends AppWidgetProvider {
    public static void refreshAll(Context ctx) {
        try {
            AppWidgetManager mgr = AppWidgetManager.getInstance(ctx);
            int[] ids = mgr.getAppWidgetIds(new ComponentName(ctx, SarCommunityWidgetProvider.class));
            for (int id : ids) update(ctx, mgr, id, null);
        } catch (Throwable ignored) {}
    }

    private static void update(Context ctx, AppWidgetManager mgr, int id, Bundle opts) {
        SharedPreferences p = ctx.getSharedPreferences("sar_widget", Context.MODE_PRIVATE);
        int unread = Math.max(0, p.getInt("unread_msgs", 0));
        String sender = p.getString("last_msg_sender", "");
        String preview = p.getString("last_msg_preview", "");

        int wDp = SarWidgetHelper.getWidthDp(mgr, id, opts);
        int hDp = SarWidgetHelper.getHeightDp(mgr, id, opts);
        boolean isTinyW = wDp < 120;
        boolean isShort = hDp < 92;

        RemoteViews v = new RemoteViews(ctx.getPackageName(), R.layout.widget_community);
        SarWidgetHelper.applyRootPadding(ctx, v, R.id.widget_root, isTinyW || isShort ? 9 : 14);

        v.setTextViewText(R.id.widget_comm_title, isTinyW ? "Chat" : "Comunidade");
        v.setTextViewText(R.id.widget_comm_badge,
            isTinyW ? String.valueOf(unread) : (unread == 1 ? "1 nova" : unread + " novas"));

        String main = (sender != null && !sender.isEmpty())
            ? sender
            : (unread > 0 ? unread + " mensagens por ler" : "Mensagens em dia");
        v.setTextViewText(R.id.widget_comm_sender, main);
        v.setTextViewTextSize(R.id.widget_comm_sender, TypedValue.COMPLEX_UNIT_SP, isTinyW ? 13f : 15f);

        boolean showPreview = !isShort && !isTinyW;
        v.setViewVisibility(R.id.widget_comm_preview, showPreview ? View.VISIBLE : View.GONE);
        if (showPreview) {
            v.setTextViewText(R.id.widget_comm_preview,
                (preview != null && !preview.isEmpty()) ? preview : "Toque para abrir as conversas");
        }

        v.setOnClickPendingIntent(R.id.widget_root,
            SarWidgetHelper.openRoute(ctx, 7741, "/comunidade?seccao=mensagens"));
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
