// Envio push Firebase (FCM HTTP v1) — a API legacy fcm/send foi
// desligada pela Google. Credencial: FIREBASE_SERVICE_ACCOUNT_JSON guardada
// SÓ na BD Supabase privada (private.ai_provider_keys), lida no servidor via
// RPC service-role. NENHUMA chave no projeto Vercel (regra Zerox), nunca
// no cliente. Prioridade alta + canal urgente = acorda o telemóvel com a
// app fechada, como uma chamada.
import { JWT } from "google-auth-library";
import { getServerSecret } from "./server-secrets.server.js";

export type PushType =
  | "water"
  | "call"
  | "scan"
  | "flame"
  | "bell"
  | "message"
  | "photo"
  | "sticker"
  | "location"
  | "friend"
  | "group";

const ICONS: Record<PushType, string> = {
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

let cached: { client: JWT; projectId: string } | null = null;

async function serviceAccount(): Promise<{ client: JWT; projectId: string } | null> {
  if (cached) return cached;
  const raw = await getServerSecret("FIREBASE_SERVICE_ACCOUNT_JSON");
  if (!raw) return null;
  try {
    const sa = JSON.parse(raw);
    if (!sa.client_email || !sa.private_key || !sa.project_id) return null;
    cached = {
      projectId: sa.project_id,
      client: new JWT({
        email: sa.client_email,
        key: String(sa.private_key).replace(/\\n/g, "\n"),
        scopes: ["https://www.googleapis.com/auth/firebase.messaging"],
      }),
    };
    return cached;
  } catch {
    console.warn("[Push] FIREBASE_SERVICE_ACCOUNT_JSON inválido na BD privada.");
    return null;
  }
}

export async function sendFcmPush(opts: {
  token: string;
  title: string;
  body: string;
  type?: PushType;
  url?: string;
  data?: Record<string, string>;
  /** Chamada/mensagem: só dados, sem notification payload — quem mostra
   * é o serviço nativo Android (botões Atender/Recusar, Responder...).
   * Com notification payload o sistema mostrava genérico sem ações. */
  dataOnly?: boolean;
}): Promise<{ success: boolean; configured: boolean; error?: string }> {
  const sa = await serviceAccount();
  if (!sa) return { success: false, configured: false, error: "FIREBASE_SERVICE_ACCOUNT_JSON em falta na BD privada (private.ai_provider_keys)" };
  const type = opts.type ?? "bell";
  const origin = process.env.PUBLIC_APP_URL || "https://sar-scan.vercel.app";
  const icon = `${origin}${ICONS[type]}`;
  try {
    const { token: accessToken } = await sa.client.getAccessToken();
    const res = await fetch(
      `https://fcm.googleapis.com/v1/projects/${sa.projectId}/messages:send`,
      {
        method: "POST",
        headers: {
          Authorization: `Bearer ${accessToken}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          message: {
            token: opts.token,
            ...(opts.dataOnly ? {} : { notification: { title: opts.title, body: opts.body, image: icon } }),
            data: {
              ...(opts.data ?? {}),
              type,
              url: opts.url ?? "/",
              title: opts.title,
              body: opts.body,
            },
            android: {
              priority: "HIGH",
              direct_boot_ok: true,
              ttl:
                opts.data?.kind === "call"
                  ? "45s"
                  : opts.data?.kind === "call-ended"
                    ? "60s"
                    : "3600s",
              ...(opts.dataOnly
                ? {}
                : {
                    notification: {
                      channel_id: "sar_push",
                      icon: "ic_stat_sarscan",
                      color: "#5c8a00",
                      sound: "default",
                      visibility: "PUBLIC",
                      notification_priority: "PRIORITY_MAX",
                      default_vibrate_timings: true,
                      image: icon,
                    },
                  }),
            },
            apns: {
              headers: { "apns-priority": "10", "apns-push-type": "alert" },
              payload: { aps: { sound: "default", badge: 1, "mutable-content": 1 } },
            },
            webpush: {
              headers: { Urgency: "high", TTL: "3600" },
              notification: {
                title: opts.title,
                body: opts.body,
                icon,
                badge: icon,
                image: icon,
                requireInteraction: type === "call" || type === "water",
                vibrate: [220, 100, 220, 100, 320],
              },
              fcm_options: { link: `${origin}${opts.url ?? "/"}` },
            },
          },
        }),
      },
    );
    if (!res.ok) {
      const text = await res.text();
      console.error("[Push] FCM v1 recusou:", res.status, text.slice(0, 300));
      return { success: false, configured: true, error: `FCM ${res.status}` };
    }
    return { success: true, configured: true };
  } catch (e) {
    console.error("[Push] Erro FCM v1:", e);
    return { success: false, configured: true, error: String(e) };
  }
}
