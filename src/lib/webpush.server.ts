// Web Push (RFC 8291/8292) sem dependências: VAPID + aes128gcm com
// node:crypto. Chaves VAPID SÓ na BD Supabase privada
// (private.ai_provider_keys: VAPID_PUBLIC_KEY/VAPID_PRIVATE_KEY) —
// nenhuma chave no Vercel nem no cliente (a pública é, por desenho,
// entregue ao browser para subscrever).
import crypto from "node:crypto";
import { getServerSecret } from "./server-secrets.server.js";

export interface WebPushSubscription {
  endpoint: string;
  keys: { p256dh: string; auth: string };
}

const b64u = (b: Buffer) => b.toString("base64url");
const fromB64u = (s: string) => Buffer.from(s, "base64url");

export async function vapidPublicKey(): Promise<string | null> {
  return getServerSecret("VAPID_PUBLIC_KEY");
}

function hkdf(ikm: Buffer, salt: Buffer, info: Buffer, len: number): Buffer {
  return Buffer.from(crypto.hkdfSync("sha256", ikm, salt, info, len));
}

export async function sendWebPush(
  sub: WebPushSubscription,
  payload: Record<string, unknown>,
): Promise<{ success: boolean; gone?: boolean; error?: string }> {
  try {
    const endpointUrl = new URL(sub.endpoint);
    const host = endpointUrl.hostname.toLowerCase();
    const allowedHost =
      host === "fcm.googleapis.com" ||
      host.endsWith(".googleapis.com") ||
      host.endsWith(".push.services.mozilla.com") ||
      host.endsWith(".push.apple.com") ||
      host.endsWith(".notify.windows.com");
    if (endpointUrl.protocol !== "https:" || !allowedHost) {
      return { success: false, gone: true, error: "Endpoint push não permitido" };
    }
    const [pub, priv, subject] = await Promise.all([
      getServerSecret("VAPID_PUBLIC_KEY"),
      getServerSecret("VAPID_PRIVATE_KEY"),
      getServerSecret("VAPID_SUBJECT"),
    ]);
    if (!pub || !priv) return { success: false, error: "VAPID em falta na BD privada" };
    const uaPublic = fromB64u(sub.keys.p256dh);
    const authSecret = fromB64u(sub.keys.auth);

    // ECDH efémero + encriptação aes128gcm (RFC 8291)
    const ecdh = crypto.createECDH("prime256v1");
    const asPublic = ecdh.generateKeys();
    const shared = ecdh.computeSecret(uaPublic);
    const keyInfo = Buffer.concat([Buffer.from("WebPush: info\0"), uaPublic, asPublic]);
    const ikm = hkdf(shared, authSecret, keyInfo, 32);
    const salt = crypto.randomBytes(16);
    const cek = hkdf(ikm, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16);
    const nonce = hkdf(ikm, salt, Buffer.from("Content-Encoding: nonce\0"), 12);
    const cipher = crypto.createCipheriv("aes-128-gcm", cek, nonce);
    const plaintext = Buffer.concat([Buffer.from(JSON.stringify(payload)), Buffer.from([2])]);
    const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final(), cipher.getAuthTag()]);
    const header = Buffer.concat([
      salt,
      Buffer.from([0, 0, 0x10, 0]), // record size 4096
      Buffer.from([asPublic.length]),
      asPublic,
    ]);
    const body = Buffer.concat([header, ciphertext]);

    // JWT VAPID ES256
    const aud = endpointUrl.origin;
    const jwtHeader = b64u(Buffer.from(JSON.stringify({ typ: "JWT", alg: "ES256" })));
    const jwtClaims = b64u(
      Buffer.from(
        JSON.stringify({
          aud,
          exp: Math.floor(Date.now() / 1000) + 12 * 3600,
          sub: subject || process.env.VAPID_SUBJECT || "mailto:no-reply@sar-scan.vercel.app",
        }),
      ),
    );
    const pubBytes = fromB64u(pub);
    const signKey = crypto.createPrivateKey({
      key: {
        kty: "EC",
        crv: "P-256",
        x: b64u(pubBytes.subarray(1, 33)),
        y: b64u(pubBytes.subarray(33, 65)),
        d: priv,
      },
      format: "jwk",
    });
    const signature = crypto.sign("sha256", Buffer.from(`${jwtHeader}.${jwtClaims}`), {
      key: signKey,
      dsaEncoding: "ieee-p1363",
    });
    const jwt = `${jwtHeader}.${jwtClaims}.${b64u(signature)}`;

    const res = await fetch(sub.endpoint, {
      method: "POST",
      headers: {
        Authorization: `vapid t=${jwt}, k=${pub}`,
        "Content-Type": "application/octet-stream",
        "Content-Encoding": "aes128gcm",
        TTL: "3600",
        Urgency: "high",
      },
      body,
    });
    if (res.status === 404 || res.status === 410) return { success: false, gone: true };
    if (!res.ok) return { success: false, error: `WebPush ${res.status}` };
    return { success: true };
  } catch (e) {
    return { success: false, error: String(e) };
  }
}
