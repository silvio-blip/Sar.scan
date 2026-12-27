// Sincronização de mensagens locais entre dispositivos SEM base de dados.
//
// Como funciona (honesto): os dois dispositivos ligam-se diretamente
// (WebRTC/PeerJS, o mesmo transporte das chamadas — o servidor PeerJS
// só apresenta os dois, NÃO guarda mensagens). Antes de transferir:
//  1. cada lado gera uma chave efémera ECDH P-256;
//  2. os dois mostram o mesmo código de confirmação de 6 dígitos
//     (derivado do segredo partilhado) e AMBOS têm de confirmar;
//  3. só a mesma conta nos dois dispositivos pode sincronizar;
//  4. o pacote (conversas + mensagens + utilizadores) vai encriptado
//     AES-GCM com o segredo efémero, direto aparelho→aparelho.
// Emparelhar: QR, código escrito, ou NFC quando o sistema permite
// (Web NFC: Chrome Android; na app instalada o WebView não expõe NFC,
// por isso aí o caminho é QR/código — dito na interface, sem fingir).
import type Peer from "peerjs";
import type { DataConnection } from "peerjs";
import {
  listLocalConversations,
  listLocalMessages,
  saveLocalMessage,
  upsertLocalConversation,
  type LocalConversationMeta,
  type LocalMessage,
} from "./community-local";

export type SyncBundle = {
  v: 1;
  userId: string;
  conversations: LocalConversationMeta[];
  messages: LocalMessage[];
};

export type SyncState =
  | { phase: "waiting"; code: string; payload: string }
  | { phase: "connecting" }
  | { phase: "confirm"; sas: string; otherUserId: string }
  | { phase: "transferring"; sent: number; total: number }
  | { phase: "done"; messages: number; conversations: number }
  | { phase: "error"; message: string };

const b64 = (bytes: Uint8Array) => {
  let s = "";
  bytes.forEach((b) => (s += String.fromCharCode(b)));
  return btoa(s);
};
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function ephemeral() {
  const pair = await crypto.subtle.generateKey(
    { name: "ECDH", namedCurve: "P-256" },
    false,
    ["deriveKey", "deriveBits"],
  );
  const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
  return { pair, pub };
}

async function sharedKey(
  mine: CryptoKeyPair,
  otherPubJwk: JsonWebKey,
): Promise<{ key: CryptoKey; sas: string }> {
  const otherPub = await crypto.subtle.importKey(
    "jwk",
    otherPubJwk,
    { name: "ECDH", namedCurve: "P-256" },
    false,
    [],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "ECDH", public: otherPub },
    mine.privateKey,
    256,
  );
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bits));
  const key = await crypto.subtle.importKey("raw", digest, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
  const n =
    ((digest[0] << 16) | (digest[1] << 8) | digest[2]) % 1_000_000;
  return { key, sas: String(n).padStart(6, "0") };
}

export async function buildBundle(userId: string): Promise<SyncBundle> {
  const conversations = await listLocalConversations();
  const messages: LocalMessage[] = [];
  for (const c of conversations) {
    messages.push(...(await listLocalMessages(c.conversationId)));
  }
  return { v: 1, userId, conversations, messages };
}

/** Funde o pacote recebido: dedupe por conversa+seq, apagadas ganham. */
export async function mergeBundle(
  bundle: SyncBundle,
): Promise<{ messages: number; conversations: number }> {
  for (const c of bundle.conversations) {
    await upsertLocalConversation({ ...c, unread: 0 });
  }
  let count = 0;
  for (const m of bundle.messages) {
    await saveLocalMessage(m);
    count++;
  }
  return { messages: count, conversations: bundle.conversations.length };
}

type Msg =
  | { t: "hello"; userId: string; pub: JsonWebKey }
  | { t: "confirm" }
  | { t: "chunk"; i: number; total: number; iv: string; data: string }
  | { t: "done" }
  | { t: "error"; message: string };

const CHUNK = 24_000;

export class DeviceSync {
  private peer: Peer | null = null;
  private conn: DataConnection | null = null;
  private key: CryptoKey | null = null;
  private confirmedMine = false;
  private confirmedOther = false;
  private chunks: string[] = [];
  private iv = "";
  private bundle: SyncBundle | null = null;
  private sentMine = false;
  private receivedOther = false;
  private mergedCounts = { messages: 0, conversations: 0 };
  private destroyed = false;

  constructor(
    private myUserId: string,
    private mode: "send" | "receive",
    private onState: (s: SyncState) => void,
  ) {}

  private fail(message: string) {
    if (!this.destroyed) this.onState({ phase: "error", message });
  }

  /** Enviar: cria código/QR e espera o outro dispositivo. */
  async startSend() {
    const { default: PeerCtor } = await import("peerjs");
    const code = Math.random().toString(36).slice(2, 8).toUpperCase();
    const peerId = `sar-sync-${code.toLowerCase()}`;
    this.peer = new PeerCtor(peerId, { debug: 0 });
    this.peer.on("open", () => {
      this.onState({
        phase: "waiting",
        code,
        payload: JSON.stringify({ sarSync: 1, code }),
      });
    });
    this.peer.on("connection", (conn) => void this.bind(conn));
    this.peer.on("error", () =>
      this.fail("Não consegui abrir a ligação. Tenta outra vez."),
    );
  }

  /** Receber: liga ao código/QR do outro dispositivo. */
  async startReceive(codeRaw: string) {
    let code = codeRaw.trim().toUpperCase();
    try {
      const parsed = JSON.parse(codeRaw) as { code?: string };
      if (parsed.code) code = String(parsed.code).toUpperCase();
    } catch {
      /* código escrito à mão */
    }
    code = code.replace(/[^A-Z0-9]/g, "").slice(-6);
    if (code.length < 6) {
      this.fail("Código incompleto: são 6 letras/números.");
      return;
    }
    this.onState({ phase: "connecting" });
    const { default: PeerCtor } = await import("peerjs");
    this.peer = new PeerCtor({ debug: 0 });
    this.peer.on("open", () => {
      const conn = this.peer!.connect(`sar-sync-${code.toLowerCase()}`, {
        reliable: true,
      });
      void this.bind(conn);
    });
    this.peer.on("error", () =>
      this.fail("Não encontrei o outro dispositivo. Confirma o código e se ele está a mostrar o QR."),
    );
  }

  private async bind(conn: DataConnection) {
    this.conn = conn;
    const { pair, pub } = await ephemeral();
    conn.on("open", () => {
      conn.send({ t: "hello", userId: this.myUserId, pub } satisfies Msg);
    });
    conn.on("data", (raw) => void this.onData(raw as Msg, pair));
    conn.on("close", () => {
      if (!this.destroyed) this.fail("Ligação fechada antes de terminar.");
    });
    conn.on("error", () => this.fail("Erro na ligação direta entre dispositivos."));
  }

  private async onData(msg: Msg, pair: CryptoKeyPair) {
    try {
      if (msg.t === "hello") {
        if (msg.userId !== this.myUserId) {
          this.conn?.send({ t: "error", message: "conta diferente" } satisfies Msg);
          this.fail("O outro dispositivo está noutra conta. Entra com a mesma conta nos dois.");
          return;
        }
        const { key, sas } = await sharedKey(pair, msg.pub);
        this.key = key;
        this.onState({ phase: "confirm", sas, otherUserId: msg.userId });
      } else if (msg.t === "confirm") {
        this.confirmedOther = true;
        await this.maybeTransfer();
      } else if (msg.t === "chunk") {
        this.iv = msg.iv;
        this.chunks[msg.i] = msg.data;
        this.onState({
          phase: "transferring",
          sent: this.chunks.filter(Boolean).length,
          total: msg.total,
        });
        if (this.chunks.filter(Boolean).length === msg.total) {
          await this.finishReceive();
        }
      } else if (msg.t === "error") {
        this.fail("O outro dispositivo recusou: conta diferente.");
      }
    } catch {
      this.fail("Algo falhou na sincronização. Tenta outra vez.");
    }
  }

  /** Permissão deste lado (o outro também tem de confirmar). */
  async confirm() {
    this.confirmedMine = true;
    this.conn?.send({ t: "confirm" } satisfies Msg);
    await this.maybeTransfer();
  }

  private async maybeTransfer() {
    // Bidirecional: os DOIS enviam o seu pacote e fundem o do outro
    // (união sem duplicar) — no fim os dois ficam iguais.
    if (!this.confirmedMine || !this.confirmedOther || this.sentMine) return;
    this.sentMine = true;
    if (!this.key || !this.conn) return;
    this.bundle = await buildBundle(this.myUserId);
    const plain = new TextEncoder().encode(JSON.stringify(this.bundle));
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const cipher = new Uint8Array(
      await crypto.subtle.encrypt({ name: "AES-GCM", iv }, this.key, plain),
    );
    const encoded = b64(cipher);
    const total = Math.ceil(encoded.length / CHUNK);
    for (let i = 0; i < total; i++) {
      this.conn.send({
        t: "chunk",
        i,
        total,
        iv: b64(iv),
        data: encoded.slice(i * CHUNK, (i + 1) * CHUNK),
      } satisfies Msg);
      this.onState({ phase: "transferring", sent: i + 1, total });
    }
    this.maybeDone();
  }
  private maybeDone() {
    if (this.sentMine && this.receivedOther && this.bundle) {
      this.onState({ phase: "done", ...this.mergedCounts });
    }
  }

  private async finishReceive() {
    if (!this.key) return;
    const cipher = unb64(this.chunks.join(""));
    const plain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: unb64(this.iv) },
      this.key,
      cipher,
    );
    const bundle = JSON.parse(new TextDecoder().decode(plain)) as SyncBundle;
    if (bundle.userId !== this.myUserId) {
      this.fail("Pacote de outra conta recusado.");
      return;
    }
    this.mergedCounts = await mergeBundle(bundle);
    this.receivedOther = true;
    this.maybeDone();
  }

  destroy() {
    this.destroyed = true;
    try {
      this.conn?.close();
    } catch { /* já fechado */ }
    try {
      this.peer?.destroy();
    } catch { /* já destruído */ }
  }
}

/** NFC (Web NFC): só onde o sistema expõe — Chrome Android. */
export function nfcAvailable(): boolean {
  return typeof window !== "undefined" && "NDEFReader" in window;
}

export async function nfcWrite(payload: string): Promise<void> {
  const Reader = (window as unknown as { NDEFReader: new () => {
    write: (m: { records: { recordType: string; data: string }[] }) => Promise<void>;
  } }).NDEFReader;
  await new Reader().write({
    records: [{ recordType: "text", data: payload }],
  });
}

export async function nfcRead(onPayload: (payload: string) => void): Promise<void> {
  const Reader = (window as unknown as { NDEFReader: new () => {
    scan: () => Promise<void>;
    onreading: ((e: { message: { records: { data?: DataView }[] } }) => void) | null;
  } }).NDEFReader;
  const reader = new Reader();
  await reader.scan();
  reader.onreading = (e) => {
    for (const r of e.message.records) {
      if (r.data) {
        onPayload(new TextDecoder().decode(r.data));
        return;
      }
    }
  };
}

/** Nativo (APK): digital/palavra-passe do sistema + NFC HCE/leitor. */
type NativeSync = {
  authenticate?: (o: object) => Promise<{ ok?: boolean }>;
  nfcArm?: (o: object) => Promise<unknown>;
  nfcListen?: () => Promise<{ payload?: string }>;
  nfcStop?: () => Promise<unknown>;
};
async function nativeSync(): Promise<NativeSync | null> {
  try {
    const { Capacitor, registerPlugin } = await import("@capacitor/core");
    if (!Capacitor.isNativePlatform()) return null;
    return registerPlugin<NativeSync>("CallService");
  } catch { return null; }
}
export async function confirmWithDeviceCredential(): Promise<boolean | null> {
  const n = await nativeSync();
  if (!n?.authenticate) return null; // web: confirmação pelo código igual
  try { return Boolean((await n.authenticate({ title: "Sincronizar dispositivos" })).ok); }
  catch { return false; }
}
export async function nfcArmNative(payload: string): Promise<boolean> {
  const n = await nativeSync();
  if (!n?.nfcArm) return false;
  try { await n.nfcArm({ payload }); return true; } catch { return false; }
}
export async function nfcListenNative(): Promise<string | null> {
  const n = await nativeSync();
  if (!n?.nfcListen) return null;
  try { return (await n.nfcListen()).payload ?? null; } catch { return null; }
}
export async function nfcStopNative(): Promise<void> {
  const n = await nativeSync();
  try { await n?.nfcStop?.(); } catch { /* já parado */ }
}
