// Push real (Firebase/FCM) no app instalado: pede permissão, regista no
// FCM, guarda o token em profiles.fcm_token (BD) e ouve receção/toque.
// Canal Android de importância máxima + prioridade alta no servidor =
// acorda o dispositivo com a app fechada, como uma chamada. Na web/PWA
// quem mostra é o service worker (public/sw.js, evento push).
import { Capacitor } from "@capacitor/core";
import { PushNotifications } from "@capacitor/push-notifications";
import { supabase } from "@/integrations/supabase/client";

export type PushPayload = {
  title: string;
  body: string;
  type?: string;
  url?: string;
};

export const PUSH_ICONS: Record<string, string> = {
  water: "/assets/push/water.svg",
  call: "/assets/push/call.svg",
  scan: "/assets/push/scan.svg",
  flame: "/assets/push/flame.svg",
  bell: "/assets/push/bell.svg",
};

export function pushIcon(type?: string): string {
  return PUSH_ICONS[type ?? ""] ?? PUSH_ICONS.bell;
}

let registeredFor: string | null = null;
let listenersReady = false;

async function saveToken(userId: string, token: string) {
  const { error } = await supabase
    .from("profiles")
    .update({ fcm_token: token })
    .eq("id", userId);
  if (error) console.warn("[Push] Não consegui guardar o token FCM:", error.message);
}

export async function registerPush(userId: string): Promise<boolean> {
  if (!Capacitor.isNativePlatform()) return false;
  try {
    let perm = await PushNotifications.checkPermissions();
    if (perm.receive !== "granted") perm = await PushNotifications.requestPermissions();
    if (perm.receive !== "granted") return false;

    // Canal urgente: som/vibração/ecrã de bloqueio, como chamada.
    await PushNotifications.createChannel({
      id: "sar_push",
      name: "Sar Scan",
      description: "Lembretes e avisos importantes do Sar Scan",
      importance: 5,
      visibility: 1,
      vibration: true,
      sound: "default",
    }).catch(() => {});

    if (!listenersReady) {
      listenersReady = true;
      await PushNotifications.addListener("registration", (t) => {
        if (registeredFor && t.value) void saveToken(registeredFor, t.value);
      });
      await PushNotifications.addListener("registrationError", (e) =>
        console.warn("[Push] Erro de registo FCM:", e),
      );
      await PushNotifications.addListener("pushNotificationReceived", (n) => {
        // App aberta: banner próprio animado (PushBanner), não o do sistema.
        window.dispatchEvent(
          new CustomEvent<PushPayload>("sar:push", {
            detail: {
              title: n.title ?? "Sar Scan",
              body: n.body ?? "",
              type: n.data?.type,
              url: n.data?.url,
            },
          }),
        );
      });
      await PushNotifications.addListener("pushNotificationActionPerformed", (a) => {
        const url = a.notification.data?.url;
        if (typeof url === "string" && url.startsWith("/")) window.location.href = url;
      });
    }
    registeredFor = userId;
    await PushNotifications.register();
    return true;
  } catch (e) {
    console.warn("[Push] Registo FCM falhou:", e);
    return false;
  }
}

export async function unregisterPush(userId: string) {
  registeredFor = null;
  await supabase.from("profiles").update({ fcm_token: null }).eq("id", userId);
}
