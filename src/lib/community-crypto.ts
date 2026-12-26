// Encriptação ponta-a-ponta das mensagens da Comunidade (WebCrypto).
//
// Modelo: cada dispositivo tem um par ECDH P-256. A chave privada é
// NÃO-extraível e nunca sai do IndexedDB (community-local); a pública (JWK)
// é publicada em `device_keys`. Para cada destinatário deriva-se uma chave
// AES-GCM 256 (ECDH minha privada × pública dele) e encripta-se o texto —
// direct e grupo usam o mesmo esquema, uma linha de relay por destinatário.
// O servidor só vê ciphertext temporário; sem a chave privada do
// dispositivo destinatário ninguém lê a mensagem, nem nós.

import {
  getOrCreateDeviceId,
  loadDeviceKeyPair,
  saveDeviceKeyPair,
  type StoredDeviceKey,
} from "./community-local";

export type EncryptedText = {
  ciphertext: string; // base64
  iv: string; // base64 (12 bytes, único por mensagem)
};

export type DeviceKeys = {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
};

const ECDH_PARAMS: EcKeyGenParams = { name: "ECDH", namedCurve: "P-256" };

function subtle(): SubtleCrypto {
  if (typeof crypto === "undefined" || !crypto.subtle) {
    throw new Error(
      "Mensagens seguras não disponíveis neste dispositivo (contexto não seguro).",
    );
  }
  return crypto.subtle;
}

// ---------- base64 ----------

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64);
  const bytes = new Uint8Array(new ArrayBuffer(binary.length));
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

// ---------- chaves do dispositivo ----------

let ensurePromise: Promise<StoredDeviceKey> | null = null;

/**
 * Garante o par de chaves deste dispositivo (cria na primeira vez).
 * A chave privada nasce não-extraível: nem o nosso código a consegue ler,
 * só usá-la para derivar chaves de conversa.
 */
export function ensureDeviceKeys(): Promise<DeviceKeys> {
  if (!ensurePromise) {
    ensurePromise = (async () => {
      const existing = await loadDeviceKeyPair();
      if (existing) return existing;

      const pair = await subtle().generateKey(ECDH_PARAMS, false, [
        "deriveKey",
        "deriveBits",
      ]);
      // extractable=false só tranca a privada; a pública exporta sempre.
      const publicKeyJwk = await subtle().exportKey("jwk", pair.publicKey);
      const record: StoredDeviceKey = {
        id: "device",
        deviceId: await getOrCreateDeviceId(),
        privateKey: pair.privateKey,
        publicKeyJwk,
        createdAt: new Date().toISOString(),
      };
      await saveDeviceKeyPair(record);
      return record;
    })();
    ensurePromise.catch(() => {
      ensurePromise = null;
    });
  }
  return ensurePromise.then(({ deviceId, publicKeyJwk }) => ({
    deviceId,
    publicKeyJwk,
  }));
}

export async function getMyPublicKeyJwk(): Promise<JsonWebKey> {
  return (await ensureDeviceKeys()).publicKeyJwk;
}

async function myPrivateKey(): Promise<CryptoKey> {
  await ensureDeviceKeys();
  const record = await loadDeviceKeyPair();
  if (!record) {
    throw new Error("Chave segura deste dispositivo não encontrada.");
  }
  return record.privateKey;
}

// ---------- derivação + AES-GCM ----------

const derivedKeyCache = new Map<string, Promise<CryptoKey>>();

function peerFingerprint(jwk: JsonWebKey): string {
  return `${jwk.x ?? ""}.${jwk.y ?? ""}`;
}

async function deriveConversationKey(peerPublicJwk: JsonWebKey): Promise<CryptoKey> {
  const fingerprint = peerFingerprint(peerPublicJwk);
  if (!peerPublicJwk.x || !peerPublicJwk.y) {
    throw new Error("Chave pública do destinatário inválida.");
  }
  let cached = derivedKeyCache.get(fingerprint);
  if (!cached) {
    cached = (async () => {
      const peerPublicKey = await subtle().importKey(
        "jwk",
        { kty: "EC", crv: "P-256", x: peerPublicJwk.x, y: peerPublicJwk.y },
        ECDH_PARAMS,
        false,
        [],
      );
      return subtle().deriveKey(
        { name: "ECDH", public: peerPublicKey },
        await myPrivateKey(),
        { name: "AES-GCM", length: 256 },
        false,
        ["encrypt", "decrypt"],
      );
    })();
    cached.catch(() => derivedKeyCache.delete(fingerprint));
    derivedKeyCache.set(fingerprint, cached);
  }
  return cached;
}

/** Encripta texto para o detentor da chave pública dada. */
export async function encryptText(
  peerPublicJwk: JsonWebKey,
  text: string,
): Promise<EncryptedText> {
  const key = await deriveConversationKey(peerPublicJwk);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuffer = await subtle().encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(text),
  );
  return {
    ciphertext: bytesToBase64(new Uint8Array(cipherBuffer)),
    iv: bytesToBase64(iv),
  };
}

/**
 * Desencripta texto recebido. `senderPublicJwk` é a chave pública de quem
 * enviou (vem na linha do relay); a derivação ECDH é simétrica, por isso a
 * mesma chave AES abre o que ele fechou para nós.
 */
export async function decryptText(
  senderPublicJwk: JsonWebKey,
  ciphertextBase64: string,
  ivBase64: string,
): Promise<string> {
  const key = await deriveConversationKey(senderPublicJwk);
  const plainBuffer = await subtle().decrypt(
    { name: "AES-GCM", iv: base64ToBytes(ivBase64) },
    key,
    base64ToBytes(ciphertextBase64),
  );
  return new TextDecoder().decode(plainBuffer);
}

// ---------- grupo: envelope com chave de mensagem embrulhada ----------
//
// O relay guarda UMA linha por mensagem de grupo (recipient_id null), por
// isso o texto é cifrado uma vez com uma chave AES aleatória e essa chave
// é embrulhada (ECDH+AES-GCM) para cada destinatário dentro do envelope.
// Só quem tem a chave privada correspondente desembrulha a sua cópia.

type GroupEnvelope = {
  v: 1;
  /** Ciphertext do texto (base64), cifrado com a chave de mensagem. */
  ct: string;
  keys: Record<string, { iv: string; wrapped: string }>;
};

export function isGroupEnvelope(ciphertextBase64: string): boolean {
  try {
    const parsed = JSON.parse(
      new TextDecoder().decode(base64ToBytes(ciphertextBase64)),
    ) as Partial<GroupEnvelope>;
    return parsed.v === 1 && typeof parsed.keys === "object" && parsed.keys !== null;
  } catch {
    return false;
  }
}

export async function encryptGroupText(
  recipients: { userId: string; publicKeyJwk: JsonWebKey }[],
  text: string,
): Promise<EncryptedText> {
  const messageKey = await subtle().generateKey(
    { name: "AES-GCM", length: 256 },
    true,
    ["encrypt", "decrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipherBuffer = await subtle().encrypt(
    { name: "AES-GCM", iv },
    messageKey,
    new TextEncoder().encode(text),
  );
  const rawKey = new Uint8Array(await subtle().exportKey("raw", messageKey));

  const envelope: GroupEnvelope = {
    v: 1,
    ct: bytesToBase64(new Uint8Array(cipherBuffer)),
    keys: {},
  };
  for (const recipient of recipients) {
    const kek = await deriveConversationKey(recipient.publicKeyJwk);
    const wrapIv = crypto.getRandomValues(new Uint8Array(12));
    const wrapped = await subtle().encrypt(
      { name: "AES-GCM", iv: wrapIv },
      kek,
      rawKey,
    );
    envelope.keys[recipient.userId] = {
      iv: bytesToBase64(wrapIv),
      wrapped: bytesToBase64(new Uint8Array(wrapped)),
    };
  }

  return {
    ciphertext: bytesToBase64(
      new TextEncoder().encode(JSON.stringify(envelope)),
    ),
    iv: bytesToBase64(iv),
  };
}

export async function decryptGroupText(
  myUserId: string,
  senderPublicJwk: JsonWebKey,
  envelopeBase64: string,
  ivBase64: string,
): Promise<string> {
  const envelope = JSON.parse(
    new TextDecoder().decode(base64ToBytes(envelopeBase64)),
  ) as GroupEnvelope;
  const mine = envelope.keys[myUserId];
  if (!mine) {
    throw new Error("Mensagem de grupo sem chave para este utilizador.");
  }
  const kek = await deriveConversationKey(senderPublicJwk);
  const rawKey = await subtle().decrypt(
    { name: "AES-GCM", iv: base64ToBytes(mine.iv) },
    kek,
    base64ToBytes(mine.wrapped),
  );
  const messageKey = await subtle().importKey(
    "raw",
    rawKey,
    { name: "AES-GCM", length: 256 },
    false,
    ["decrypt"],
  );
  const plainBuffer = await subtle().decrypt(
    { name: "AES-GCM", iv: base64ToBytes(ivBase64) },
    messageKey,
    base64ToBytes(envelope.ct),
  );
  return new TextDecoder().decode(plainBuffer);
}
