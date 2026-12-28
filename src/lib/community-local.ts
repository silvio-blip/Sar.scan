// Store local da Comunidade (IndexedDB).
//
// As mensagens vivem SÓ no dispositivo: o servidor guarda apenas ciphertext
// temporário em `message_relay` até o destinatário confirmar (ack), depois
// apaga. Por isso o histórico tem de estar aqui — mensagens, meta das
// conversas e o par de chaves E2E do dispositivo (chave privada
// não-extraível, guardada como CryptoKey via structured clone).
//
// Sem IndexedDB (SSR/testes) cai para memória volátil da sessão, para os
// imports nunca rebentarem fora do browser.

export type LocalMessage = {
  conversationId: string;
  seq: number;
  senderId: string;
  text: string;
  createdAt: string; // ISO
  mine: boolean;
  deleted: boolean;
  deletedForEveryone?: boolean;
  /** Catch-up/sincronização: nunca notificar nem contar não-lida outra vez. */
  replay?: boolean;
};

export type LocalConversationMeta = {
  conversationId: string;
  kind?: "direct" | "group" | "run";
  title?: string | null;
  peerId?: string | null;
  memberIds?: string[];
  runId?: string | null;
  lastSeq?: number;
  lastMessageAt?: string | null;
  lastMessagePreview?: string | null;
  unread?: number;
  updatedAt: string; // ISO
};

export type StoredDeviceKey = {
  id: string; // sempre "device"
  deviceId: string;
  privateKey: CryptoKey;
  publicKeyJwk: JsonWebKey;
  createdAt: string; // ISO
};

const DB_NAME = "sar-community";
const DB_VERSION = 1;
const STORE_MESSAGES = "messages";
const STORE_CONVERSATIONS = "conversations";
const STORE_KEYS = "keys";
const STORE_META = "meta";
const DEVICE_ID_STORAGE_KEY = "sar_community_device_id";

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}

// ---------- fallback em memória (sem IndexedDB) ----------

const memMessages = new Map<string, LocalMessage>();
const memConversations = new Map<string, LocalConversationMeta>();
const memKeys = new Map<string, StoredDeviceKey>();
const memMeta = new Map<string, string>();

function memMessageKey(conversationId: string, seq: number): string {
  return `${conversationId}:${seq}`;
}

// ---------- IndexedDB: wrapper mínimo em promises ----------

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_MESSAGES)) {
          const store = db.createObjectStore(STORE_MESSAGES, {
            keyPath: ["conversationId", "seq"],
          });
          store.createIndex("byConversation", "conversationId", { unique: false });
        }
        if (!db.objectStoreNames.contains(STORE_CONVERSATIONS)) {
          db.createObjectStore(STORE_CONVERSATIONS, { keyPath: "conversationId" });
        }
        if (!db.objectStoreNames.contains(STORE_KEYS)) {
          db.createObjectStore(STORE_KEYS, { keyPath: "id" });
        }
        if (!db.objectStoreNames.contains(STORE_META)) {
          db.createObjectStore(STORE_META, { keyPath: "key" });
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error ?? new Error("IndexedDB indisponível"));
    });
    // Se a abertura falhar, não prender a promise rejeitada para sempre.
    dbPromise.catch(() => {
      dbPromise = null;
    });
  }
  return dbPromise;
}

function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("Erro no armazenamento local"));
  });
}

async function idbStore(
  storeName: string,
  mode: IDBTransactionMode,
): Promise<IDBObjectStore> {
  const db = await openDb();
  return db.transaction(storeName, mode).objectStore(storeName);
}

// ---------- mensagens ----------

export async function getLocalMessage(
  conversationId: string,
  seq: number,
): Promise<LocalMessage | null> {
  if (!hasIndexedDb()) {
    return memMessages.get(memMessageKey(conversationId, seq)) ?? null;
  }
  const store = await idbStore(STORE_MESSAGES, "readonly");
  const found = await idbRequest<LocalMessage | undefined>(
    store.get([conversationId, seq]),
  );
  return found ?? null;
}

export async function saveLocalMessage(message: LocalMessage): Promise<LocalMessage> {
  const existing = await getLocalMessage(message.conversationId, message.seq);
  // Uma tombstone que chegou antes da mensagem ganha sempre: o texto
  // apagado para todos nunca volta a aparecer.
  const toSave: LocalMessage =
    existing?.deleted && !message.deleted
      ? { ...message, text: "", deleted: true, deletedForEveryone: existing.deletedForEveryone }
      : message;

  if (!hasIndexedDb()) {
    memMessages.set(memMessageKey(toSave.conversationId, toSave.seq), toSave);
  } else {
    const store = await idbStore(STORE_MESSAGES, "readwrite");
    await idbRequest(store.put(toSave));
  }

  // Meta da conversa para a lista de conversas (prévia/ordenação).
  const meta = await getLocalConversation(toSave.conversationId);
  if (!meta || (meta.lastSeq ?? -1) <= toSave.seq) {
    await upsertLocalConversation({
      conversationId: toSave.conversationId,
      lastSeq: toSave.seq,
      lastMessageAt: toSave.createdAt,
      lastMessagePreview: toSave.deleted ? null
        : toSave.text.startsWith("SARLOC:")
          ? "📍 Localização partilhada"
          : toSave.text.startsWith("__SAR_CALL_LOG__")
          ? (() => { try { const l = JSON.parse(toSave.text.slice(16));
              return `📞 Chamada ${l.outcome}${l.durationSec ? ` · ${Math.floor(l.durationSec/60)}:${String(l.durationSec%60).padStart(2,"0")}` : ""}`;
            } catch { return "📞 Chamada"; } })()
          : toSave.text.slice(0, 120),
    });
  }
  return toSave;
}

export async function listLocalMessages(
  conversationId: string,
): Promise<LocalMessage[]> {
  let messages: LocalMessage[];
  if (!hasIndexedDb()) {
    messages = [...memMessages.values()].filter(
      (m) => m.conversationId === conversationId,
    );
  } else {
    const store = await idbStore(STORE_MESSAGES, "readonly");
    messages = await idbRequest<LocalMessage[]>(
      store.index("byConversation").getAll(conversationId),
    );
  }
  return messages.sort((a, b) => a.seq - b.seq);
}

export async function markLocalDeleted(
  conversationId: string,
  seq: number,
  opts?: { forEveryone?: boolean },
): Promise<void> {
  const existing = await getLocalMessage(conversationId, seq);
  const tombstone: LocalMessage = existing
    ? {
        ...existing,
        text: "",
        deleted: true,
        deletedForEveryone: opts?.forEveryone ?? existing.deletedForEveryone,
      }
    : {
        // Tombstone antes da mensagem: placeholder para o texto, se ainda
        // vier pelo relay, nascer já apagado (ver saveLocalMessage).
        conversationId,
        seq,
        senderId: "",
        text: "",
        createdAt: new Date().toISOString(),
        mine: false,
        deleted: true,
        deletedForEveryone: opts?.forEveryone,
      };

  if (!hasIndexedDb()) {
    memMessages.set(memMessageKey(conversationId, seq), tombstone);
  } else {
    const store = await idbStore(STORE_MESSAGES, "readwrite");
    await idbRequest(store.put(tombstone));
  }

  const meta = await getLocalConversation(conversationId);
  if (meta && meta.lastSeq === seq) {
    await upsertLocalConversation({
      conversationId,
      lastMessagePreview: null,
    });
  }
}

// ---------- conversas (meta) ----------

export async function getLocalConversation(
  conversationId: string,
): Promise<LocalConversationMeta | null> {
  if (!hasIndexedDb()) return memConversations.get(conversationId) ?? null;
  const store = await idbStore(STORE_CONVERSATIONS, "readonly");
  const found = await idbRequest<LocalConversationMeta | undefined>(
    store.get(conversationId),
  );
  return found ?? null;
}

export async function upsertLocalConversation(
  patch: Partial<LocalConversationMeta> & { conversationId: string },
): Promise<LocalConversationMeta> {
  const existing = await getLocalConversation(patch.conversationId);
  const merged: LocalConversationMeta = {
    ...existing,
    ...patch,
    conversationId: patch.conversationId,
    updatedAt: new Date().toISOString(),
  };
  if (!hasIndexedDb()) {
    memConversations.set(merged.conversationId, merged);
  } else {
    const store = await idbStore(STORE_CONVERSATIONS, "readwrite");
    await idbRequest(store.put(merged));
  }
  return merged;
}

export async function listLocalConversations(): Promise<LocalConversationMeta[]> {
  let conversations: LocalConversationMeta[];
  if (!hasIndexedDb()) {
    conversations = [...memConversations.values()];
  } else {
    const store = await idbStore(STORE_CONVERSATIONS, "readonly");
    conversations = await idbRequest<LocalConversationMeta[]>(store.getAll());
  }
  return conversations.sort((a, b) =>
    (b.lastMessageAt ?? b.updatedAt).localeCompare(a.lastMessageAt ?? a.updatedAt),
  );
}

export async function setLocalUnread(
  conversationId: string,
  unread: number,
): Promise<void> {
  await upsertLocalConversation({ conversationId, unread: Math.max(0, unread) });
}

// ---------- chaves do dispositivo + device id ----------

export async function loadDeviceKeyPair(): Promise<StoredDeviceKey | null> {
  if (!hasIndexedDb()) return memKeys.get("device") ?? null;
  const store = await idbStore(STORE_KEYS, "readonly");
  const found = await idbRequest<StoredDeviceKey | undefined>(store.get("device"));
  return found ?? null;
}

export async function saveDeviceKeyPair(record: StoredDeviceKey): Promise<void> {
  if (!hasIndexedDb()) {
    memKeys.set("device", record);
    return;
  }
  const store = await idbStore(STORE_KEYS, "readwrite");
  await idbRequest(store.put(record));
}

function randomId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `dev-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** ID estável deste dispositivo/instalação (para `device_keys.device_id`). */
export async function getOrCreateDeviceId(): Promise<string> {
  const existingKey = await loadDeviceKeyPair().catch(() => null);
  if (existingKey?.deviceId) return existingKey.deviceId;

  try {
    const fromStorage =
      typeof localStorage !== "undefined"
        ? localStorage.getItem(DEVICE_ID_STORAGE_KEY)
        : null;
    if (fromStorage) return fromStorage;
  } catch {
    // localStorage bloqueado: segue para IndexedDB/memória.
  }

  if (hasIndexedDb()) {
    const store = await idbStore(STORE_META, "readonly");
    const row = await idbRequest<{ key: string; value: string } | undefined>(
      store.get("deviceId"),
    );
    if (row?.value) return row.value;
  } else if (memMeta.get("deviceId")) {
    return memMeta.get("deviceId") as string;
  }

  const deviceId = randomId();
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.setItem(DEVICE_ID_STORAGE_KEY, deviceId);
    }
  } catch {
    // ignora
  }
  if (hasIndexedDb()) {
    const store = await idbStore(STORE_META, "readwrite");
    await idbRequest(store.put({ key: "deviceId", value: deviceId }));
  } else {
    memMeta.set("deviceId", deviceId);
  }
  return deviceId;
}

// ---------- zonas seguras (casa/trabalho) ----------
//
// Guardadas SÓ neste dispositivo, nunca no servidor: a localização exata de
// casa/trabalho não tem de sair do telemóvel. Dentro de uma zona, a
// presença simplesmente não é publicada (ver publishPresence).

export type SafeZone = {
  id: string;
  label: string;
  lat: number;
  lng: number;
  radiusM: number;
};

const SAFE_ZONES_META_KEY = "safeZones";
let safeZonesCache: SafeZone[] | null = null;

export async function listLocalSafeZones(): Promise<SafeZone[]> {
  if (safeZonesCache) return safeZonesCache;
  let zones: SafeZone[] = [];
  if (!hasIndexedDb()) {
    const raw = memMeta.get(SAFE_ZONES_META_KEY);
    if (raw) {
      try {
        zones = JSON.parse(raw) as SafeZone[];
      } catch {
        zones = [];
      }
    }
  } else {
    const store = await idbStore(STORE_META, "readonly");
    const row = await idbRequest<{ key: string; value: string } | undefined>(
      store.get(SAFE_ZONES_META_KEY),
    );
    if (row?.value) {
      try {
        zones = JSON.parse(row.value) as SafeZone[];
      } catch {
        zones = [];
      }
    }
  }
  safeZonesCache = Array.isArray(zones) ? zones : [];
  return safeZonesCache;
}

export async function saveLocalSafeZones(zones: SafeZone[]): Promise<SafeZone[]> {
  safeZonesCache = zones;
  const raw = JSON.stringify(zones);
  if (!hasIndexedDb()) {
    memMeta.set(SAFE_ZONES_META_KEY, raw);
  } else {
    const store = await idbStore(STORE_META, "readwrite");
    await idbRequest(store.put({ key: SAFE_ZONES_META_KEY, value: raw }));
  }
  return zones;
}

/** Apaga todo o estado local da Comunidade (ex.: logout / trocar de conta). */
export async function clearCommunityLocal(): Promise<void> {
  memMessages.clear();
  memConversations.clear();
  memKeys.clear();
  memMeta.clear();
  safeZonesCache = null;
  try {
    if (typeof localStorage !== "undefined") {
      localStorage.removeItem(DEVICE_ID_STORAGE_KEY);
    }
  } catch {
    // ignora
  }
  if (!hasIndexedDb()) return;
  const db = await openDb();
  const storeNames = [STORE_MESSAGES, STORE_CONVERSATIONS, STORE_KEYS, STORE_META];
  await Promise.all(
    storeNames.map(async (name) => {
      const store = db.transaction(name, "readwrite").objectStore(name);
      await idbRequest(store.clear());
    }),
  );
}
