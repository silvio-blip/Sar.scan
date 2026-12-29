// Push real (Firebase/FCM) no app instalado: pede permissão, regista no
// FCM, guarda o token em profiles.fcm_token (BD) e ouve receção/toque.
// Canal Android de importância máxima + prioridade alta no servidor =
// acorda o dispositivo com a app fechada, como uma chamada. Na web/PWA
// quem mostra é o service worker (public/sw.js, evento push).
import { isNativeApp } from "./native-app";
import { PushNotifications } from "@capacitor/push-notifications";
import { supabase } from "@/integrations/supabase/client";
import { apiAuthHeaders } from "./api-auth";
import { getApiUrl } from "./utils";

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
  message: "/assets/push/message.svg",
  photo: "/assets/push/photo.svg",
  sticker: "/assets/push/sticker.svg",
  location: "/assets/push/location.svg",
  friend: "/assets/push/friend.svg",
  group: "/assets/push/group.svg",
};

export function pushIcon(type?: string): string {
  return PUSH_ICONS[type ?? ""] ?? PUSH_ICONS.bell;
}

let registeredFor: string | null = null;
let listenersReady = false;
let resumeListenerReady = false;
let authListenerReady = false;

async function saveToken(userId: string, token: string) {
  // Conta acabada de criar: a linha em profiles pode ainda não existir
  // quando o FCM entrega o token — update afetaria 0 linhas sem erro e o
  // token perdia-se. Verifica linhas afetadas e tenta de novo com espera
  // crescente até o perfil existir (contas antigas/novas/futuras igual).
  for (let attempt = 0; attempt < 6; attempt++) {
    const { data, error } = await supabase
      .from("profiles")
      .update({ fcm_token: token })
      .eq("id", userId)
      .select("id");
    if (!error && data && data.length > 0) return;
    if (error) console.warn("[Push] Não consegui guardar o token FCM:", error.message);
    await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
    if (registeredFor !== userId) return; // trocou de conta entretanto
  }
  console.warn("[Push] Token FCM não guardado: perfil ainda não existe.");
}

/** Som soft de mensagem com a app aberta (dois tons curtos, volume baixo). */
export function playSoftMessageSound() {
  try {
    const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    const ctx = new Ctx();
    [880, 1174.66].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.frequency.value = freq;
      osc.type = "sine";
      const t = ctx.currentTime + i * 0.12;
      gain.gain.setValueAtTime(0, t);
      gain.gain.linearRampToValueAtTime(0.08, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
      osc.connect(gain).connect(ctx.destination);
      osc.start(t);
      osc.stop(t + 0.3);
    });
  } catch { /* sem áudio */ }
}

let webListenersReady = false;
async function registerWebPush(): Promise<boolean> {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) return false;
    if (Notification.permission === "default") await Notification.requestPermission();
    if (Notification.permission !== "granted") return false;
    const reg = await navigator.serviceWorker.ready;
    const headers = await apiAuthHeaders();
    const res = await fetch(getApiUrl("/api/push/vapid-public"), { headers });
    if (!res.ok) return false;
    const { key } = (await res.json()) as { key: string };
    const appServerKey = Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/")), (c) => c.charCodeAt(0));
    const sub = (await reg.pushManager.getSubscription()) ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: appServerKey }));
    const saved = await fetch(getApiUrl("/api/push/subscribe"), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...headers },
      body: JSON.stringify({ subscription: sub.toJSON() }),
    });
    if (!webListenersReady) {
      webListenersReady = true;
      navigator.serviceWorker.addEventListener("message", (e) => {
        if (e.data?.type === "sar:push-foreground") playSoftMessageSound();
      });
    }
    return saved.ok;
  } catch (e) {
    console.warn("[Push] Web Push falhou:", e);
    return false;
  }
}

export async function registerPush(userId: string): Promise<boolean> {
  if (!isNativeApp()) return registerWebPush();
  try {
    // Evita crash nativo (IllegalStateException: Default FirebaseApp is not initialized)
    // se o APK foi compilado sem android/app/google-services.json.
    const { nativeCallPlugin } = await import("@/lib/native-call");
    const fbCheck = await nativeCallPlugin()?.isFirebaseReady?.().catch(() => null);
    if (fbCheck && fbCheck.ready === false) {
      console.warn("[Push] Firebase não inicializado neste APK (falta google-services.json). FCM ignorado para evitar fecho da app.");
      return false;
    }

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
        // App aberta: chamada/call-ended são tratados direto dentro da
        // app pelo CallContext (realtime) — sem banner/push duplicado.
        if (n.data?.kind === "call" || n.data?.kind === "call-ended") return;
        // Mensagem da conversa já aberta no ecrã: sem som nem banner.
        if (n.data?.kind === "message" && n.data?.conversationId &&
            new URLSearchParams(window.location.search).get("conversa") === n.data.conversationId) return;
        // App aberta: banner próprio animado (PushBanner), não o do sistema.
        window.dispatchEvent(
          new CustomEvent<PushPayload>("sar:push", {
            detail: {
              title: n.title ?? "Sar Scan",
              body: n.body ?? "",
              type: n.data?.type || (n.data?.kind === "message" ? "message" : undefined),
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
    if (!authListenerReady) {
      authListenerReady = true;
      supabase.auth.onAuthStateChange((_e, session) => {
        if (!registeredFor || !session) return;
        const apiBase = import.meta.env.VITE_API_BASE_URL || "https://sar-scan.vercel.app";
        void import("@/lib/native-call").then(({ nativeCallPlugin }) =>
          nativeCallPlugin()?.setSession?.({
            url: import.meta.env.VITE_SUPABASE_URL || "https://qqrynovbilducybxmlcj.supabase.co",
            anonKey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY || "sb_publishable_aGAq8EnRg0A4KXIl861x_A_bhmL2p4-",
            accessToken: session.access_token || "",
            refreshToken: session.refresh_token || "",
            apiBase,
            userId: registeredFor,
          }).catch(() => undefined));
      });
    }
    // Sessão guardada no nativo: Recusar/Desligar/Visto sinalizam o
    // outro telemóvel sem abrir a app (PATCH active_calls/membros).
    void (async () => {
      // Token fresco: recusar/desligar nativo usa esta sessão guardada;
      // expirada = PATCH 401 silencioso e o outro telemóvel a tocar.
      let { data } = await supabase.auth.getSession();
      const exp = data.session?.expires_at ?? 0;
      if (data.session && exp * 1000 < Date.now() + 5 * 60_000) {
        const r = await supabase.auth.refreshSession().catch(() => null);
        if (r?.data?.session) data = r.data;
      }
      const { nativeCallPlugin } = await import("@/lib/native-call");
      const apiBase = import.meta.env.VITE_API_BASE_URL || "https://sar-scan.vercel.app";
      await nativeCallPlugin()?.setSession?.({
        url: import.meta.env.VITE_SUPABASE_URL || "https://qqrynovbilducybxmlcj.supabase.co",
        anonKey: import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY || import.meta.env.VITE_SUPABASE_ANON_KEY || "sb_publishable_aGAq8EnRg0A4KXIl861x_A_bhmL2p4-",
        accessToken: data.session?.access_token || "",
        refreshToken: data.session?.refresh_token || "",
        apiBase,
        userId,
      }).catch(() => undefined);
    })();
    await PushNotifications.register();
    // Chamada por cima do bloqueio (Android 14+): sem esta concessão o
    // full-screen intent é ignorado e não aparece Atender sem desbloquear.
    void import("@/lib/native-call").then(({ nativeCallPlugin }) =>
      nativeCallPlugin()?.ensureFullScreenIntent?.().catch(() => undefined));
    // Ao voltar à app instalada, re-regista: apanha permissão concedida
    // nas definições e rotação de token sem precisar de novo login.
    if (!resumeListenerReady) {
      resumeListenerReady = true;
      document.addEventListener("visibilitychange", () => {
        if (document.visibilityState === "visible" && registeredFor)
          void registerPush(registeredFor).catch(() => {});
      });
    }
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
