package com.sarscan.app;
/** App visível no ecrã (MainActivity onResume/onStop). Fonte de verdade
 * para NÃO despertar push/ring com a app já aberta: a chamada acontece
 * direto dentro da app. Processo criado pelo FCM com app fechada nasce
 * false, logo o push acorda normalmente. */
public class AppForeground {
  private static volatile boolean visible = false;
  public static void setVisible(boolean v) { visible = v; }
  public static boolean isVisible() { return visible; }
}
