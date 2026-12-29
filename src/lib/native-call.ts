// Ponte para o plugin nativo CallService (APK): notificações nativas de
// chamada/mensagem e ações dos botões (Atender/Recusar/Mutar/Desligar/
// Visto/Responder). Na web não existe — tudo no-op.
//
// CAUSA RAIZ (2026-12-27): o plugin NUNCA era registado no JS.
// window.Capacitor.Plugins.CallService só existe depois de
// registerPlugin("CallService") — sem isso nativeCallPlugin() devolvia
// sempre null no APK: atender da notificação não consumia a ação,
// setSession nunca guardava a sessão (recusar/desligar não sinalizava
// o outro telemóvel), requestCallPermissions nunca pedia o microfone
// nativo (modal de permissão esquisito em vez do pedido do sistema) e
// stop() nunca parava o serviço a tocar/vibrar.
import { Capacitor, registerPlugin } from "@capacitor/core";
import { isNativeApp } from "./native-app";

export type NativeAction = {
  type: "incoming" | "answer" | "decline" | "end" | "mute" | "callEnded" | "reply" | "markSeen" | "openUrl" | "nfcSync";
  fromId?: string;
  callId?: string;
  ts?: number;
  callerName?: string;
  callerAvatar?: string;
  video?: boolean;
  conversationId?: string;
  seq?: string;
  text?: string;
  url?: string;
  payload?: string;
  id?: string;
};

type Plugin = {
  start?: (o: object) => Promise<unknown>;
  stop?: () => Promise<unknown>;
  playRingtone?: () => Promise<unknown>;
  stopRingtone?: () => Promise<unknown>;
  showMessage?: (o: object) => Promise<unknown>;
  cancelMessage?: (o: object) => Promise<unknown>;
  setSession?: (o: object) => Promise<unknown>;
  setWaterLocalScheduled?: (o: object) => Promise<unknown>;
  scheduleWaterAlarms?: (o: object) => Promise<{ scheduled?: boolean }>;
  testWaterAlarm?: () => Promise<unknown>;
  ensureWaterAlarmPermissions?: (o: object) => Promise<{ exactAlarm?: boolean; fullScreen?: boolean }>;
  setWaterWidget?: (o: object) => Promise<unknown>;
  setWidgetsData?: (o: {
    waterDrunkMl?: number;
    waterGoalMl?: number;
    waterNextTime?: string;
    calConsumed?: number;
    calGoal?: number;
    protG?: number;
    carbsG?: number;
    gordG?: number;
    mealsCount?: number;
    unreadMsgs?: number;
    lastMsgSender?: string;
    lastMsgPreview?: string;
  }) => Promise<unknown>;
  consumePendingWidgetWater?: () => Promise<{ pendingMl?: number }>;
  requestPinWidget?: (o: { kind: string }) => Promise<{ supported?: boolean; requested?: boolean }>;
  ensureFullScreenIntent?: () => Promise<{ granted?: boolean }>;
  requestCallPermissions?: (o: object) => Promise<{ mic?: boolean; camera?: boolean }>;
  isFirebaseReady?: () => Promise<{ ready?: boolean }>;
  hasCameraPermission?: () => Promise<{ granted?: boolean }>;
  requestCameraOnly?: () => Promise<{ granted?: boolean }>;
  requestStartupPermissions?: () => Promise<{ done?: boolean; camera?: boolean; mic?: boolean }>;
  consumePendingActions?: (o?: { keepCallActions?: boolean }) => Promise<{ actions?: string }>;
  setCallLockScreen?: (o: { active: boolean; hideIfLocked?: boolean }) => Promise<{ active?: boolean }>;
  isDeviceLocked?: () => Promise<{ locked?: boolean }>;
  getNfcStatus?: () => Promise<{ available?: boolean; enabled?: boolean }>;
  setNfcPayload?: (o: { payload: string | null }) => Promise<{ active?: boolean }>;
  setNfcReader?: (o: { active: boolean }) => Promise<{ active?: boolean }>;
  openNfcSettings?: () => Promise<unknown>;
  checkBiometricAvailable?: () => Promise<{ available?: boolean; hasDeviceCredential?: boolean; reason?: string }>;
  getBiometricLockState?: () => Promise<{ enabled?: boolean; userId?: string }>;
  setBiometricLockEnabled?: (o: { enabled: boolean; userId?: string }) => Promise<{ enabled?: boolean }>;
  authenticateBiometric?: (o?: { title?: string; subtitle?: string; allowDeviceCredential?: boolean }) => Promise<{ success?: boolean; cancelled?: boolean; error?: string }>;
  hasGalleryPermission?: () => Promise<{ granted?: boolean }>;
  requestGalleryPermission?: () => Promise<{ granted?: boolean }>;
  listGalleryPhotos?: (o?: { limit?: number; offset?: number }) => Promise<{
    granted?: boolean;
    hasMore?: boolean;
    photos?: Array<{ id: string; name?: string; dateAdded?: number; thumbDataUrl: string }>;
  }>;
  readGalleryPhoto?: (o: { id: string }) => Promise<{ id?: string; name?: string; dataUrl?: string }>;
  setSecureScreen?: (o: { secure: boolean }) => Promise<{ secure?: boolean }>;
  addListener?: (event: string, cb: (d: { action?: NativeAction }) => void) => Promise<unknown>;
};

const CallService = registerPlugin<Plugin>("CallService");

export function nativeCallPlugin(): Plugin | null {
  if (typeof window === "undefined" || !isNativeApp()) return null;
  return CallService;
}

let listenerReady = false;
const handlers = new Set<(a: NativeAction) => void>();
const seenActionIds = new Set<string>();
function dispatch(a: NativeAction) {
  // Broadcast imediato + fila persistida trazem a MESMA ação (mesmo id):
  // processar uma vez só — duplicar Atender/Recusar matava a chamada.
  if (a.id) {
    if (seenActionIds.has(a.id)) return;
    seenActionIds.add(a.id);
    if (seenActionIds.size > 200) seenActionIds.clear();
  }
  handlers.forEach((h) => h(a));
}

export function onNativeAction(handler: (a: NativeAction) => void): () => void {
  handlers.add(handler);
  const plugin = nativeCallPlugin();
  if (plugin?.addListener && !listenerReady) {
    listenerReady = true;
    void plugin
      .addListener("nativeAction", (d) => {
        if (d?.action) dispatch(d.action as NativeAction);
      })
      .catch(() => undefined);
  }
  return () => handlers.delete(handler);
}

/** Ações enfileiradas com a app fechada (atender/responder/visto...).
 * Chamadas ficam preservadas no nativo até o CallContext ter user.id
 * pronto (evita consumir e deitar fora "answer" durante o arranque). */
let consumePromise: Promise<NativeAction[]> | null = null;
let consumeSettled = true;
let consumeNonCallPromise: Promise<NativeAction[]> | null = null;
let consumeNonCallSettled = true;

export function consumeNativeActions(force = false): Promise<NativeAction[]> {
  if (force && consumeSettled) consumePromise = null;
  if (!consumePromise) {
    consumeSettled = false;
    consumePromise = (async () => {
      try {
        const r = await nativeCallPlugin()?.consumePendingActions?.({ keepCallActions: false });
        const arr = JSON.parse(r?.actions || "[]");
        return Array.isArray(arr) ? arr : [];
      } catch {
        return [];
      } finally {
        consumeSettled = true;
      }
    })();
  }
  return consumePromise;
}

export function consumeNonCallNativeActions(force = false): Promise<NativeAction[]> {
  if (force && consumeNonCallSettled) consumeNonCallPromise = null;
  if (!consumeNonCallPromise) {
    consumeNonCallSettled = false;
    consumeNonCallPromise = (async () => {
      try {
        const r = await nativeCallPlugin()?.consumePendingActions?.({ keepCallActions: true });
        const arr = JSON.parse(r?.actions || "[]");
        return Array.isArray(arr) ? arr : [];
      } catch {
        return [];
      } finally {
        consumeNonCallSettled = true;
      }
    })();
  }
  return consumeNonCallPromise;
}

/** APK: pedir permissão NATIVA (microfone + câmara se vídeo) ANTES do
 * getUserMedia — sem isto o WebView recusa de imediato. Web: null
 * (o próprio getUserMedia pede). */
export async function ensureNativeCallPermissions(video: boolean): Promise<{ mic: boolean; camera: boolean } | null> {
  const plugin = nativeCallPlugin();
  if (!plugin?.requestCallPermissions) return null;
  try {
    const r = await Promise.race([
      plugin.requestCallPermissions({ video }),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 8_000)),
    ]);
    if (!r) return null;
    return { mic: !!r.mic, camera: !!r.camera };
  } catch {
    // Plugin indisponível/rejeitou (APK antigo): NÃO dizer "microfone
    // bloqueado" — a permissão pode estar ativa nas definições.
    // Devolver null faz o getUserMedia tentar a sério.
    return null;
  }
}
