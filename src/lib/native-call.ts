// Ponte para o plugin nativo CallService (APK): notificações nativas de
// chamada/mensagem e ações dos botões (Atender/Recusar/Mutar/Desligar/
// Visto/Responder). Na web não existe — tudo no-op.
export type NativeAction = {
  type: "answer" | "decline" | "end" | "mute" | "callEnded" | "reply" | "markSeen" | "openUrl";
  fromId?: string;
  conversationId?: string;
  seq?: string;
  text?: string;
  url?: string;
};

type Plugin = {
  start?: (o: object) => Promise<unknown>;
  stop?: () => Promise<unknown>;
  showMessage?: (o: object) => Promise<unknown>;
  cancelMessage?: (o: object) => Promise<unknown>;
  setSession?: (o: object) => Promise<unknown>;
  consumePendingActions?: () => Promise<{ actions?: string }>;
  addListener?: (event: string, cb: (d: { action?: NativeAction }) => void) => Promise<unknown>;
};

export function nativeCallPlugin(): Plugin | null {
  if (typeof window === "undefined") return null;
  return (
    (window as unknown as { Capacitor?: { Plugins?: Record<string, Plugin> } })
      .Capacitor?.Plugins?.CallService ?? null
  );
}

let listenerReady = false;
const handlers = new Set<(a: NativeAction) => void>();

export function onNativeAction(handler: (a: NativeAction) => void): () => void {
  handlers.add(handler);
  const plugin = nativeCallPlugin();
  if (plugin?.addListener && !listenerReady) {
    listenerReady = true;
    void plugin
      .addListener("nativeAction", (d) => {
        if (d?.action) handlers.forEach((h) => h(d.action as NativeAction));
      })
      .catch(() => undefined);
  }
  return () => handlers.delete(handler);
}

/** Ações enfileiradas com a app fechada (atender/responder/visto...). */
export async function consumeNativeActions(): Promise<NativeAction[]> {
  try {
    const r = await nativeCallPlugin()?.consumePendingActions?.();
    const arr = JSON.parse(r?.actions || "[]");
    return Array.isArray(arr) ? arr : [];
  } catch {
    return [];
  }
}
