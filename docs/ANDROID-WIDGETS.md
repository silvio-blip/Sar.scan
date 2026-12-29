# Widgets Android Nativos (Sarscan)

Este repositório guarda os ficheiros overlay nativos em `android/app/src/main/`. Durante a geração final do projeto Capacitor (`npx cap add android`), o script de compilação deve incluir estes 5 `<receiver>` no `AndroidManifest.xml` dentro de `<application>`:

```xml
<receiver
    android:name="com.sarscan.app.SarWaterWidgetProvider"
    android:exported="true"
    android:label="@string/widget_water_label">
    <intent-filter>
        <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
        <action android:name="com.sarscan.app.ACTION_ADD_WATER_250" />
    </intent-filter>
    <meta-data
        android:name="android.appwidget.provider"
        android:resource="@xml/widget_water_info" />
</receiver>

<receiver
    android:name="com.sarscan.app.SarCaloriesWidgetProvider"
    android:exported="true"
    android:label="@string/widget_calories_label">
    <intent-filter>
        <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
    </intent-filter>
    <meta-data
        android:name="android.appwidget.provider"
        android:resource="@xml/widget_calories_info" />
</receiver>

<receiver
    android:name="com.sarscan.app.SarSummaryWidgetProvider"
    android:exported="true"
    android:label="@string/widget_summary_label">
    <intent-filter>
        <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
    </intent-filter>
    <meta-data
        android:name="android.appwidget.provider"
        android:resource="@xml/widget_summary_info" />
</receiver>

<receiver
    android:name="com.sarscan.app.SarQuickActionsWidgetProvider"
    android:exported="true"
    android:label="@string/widget_quick_actions_label">
    <intent-filter>
        <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
    </intent-filter>
    <meta-data
        android:name="android.appwidget.provider"
        android:resource="@xml/widget_quick_actions_info" />
</receiver>

<receiver
    android:name="com.sarscan.app.SarCommunityWidgetProvider"
    android:exported="true"
    android:label="@string/widget_community_label">
    <intent-filter>
        <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
    </intent-filter>
    <meta-data
        android:name="android.appwidget.provider"
        android:resource="@xml/widget_community_info" />
</receiver>
```
