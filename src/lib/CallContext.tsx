import React, { createContext, useContext, useState, useEffect, useRef, useCallback } from "react";
import { motion } from "motion/react";
import { useAuth } from "./auth-context";
import { supabase } from "@/integrations/supabase/client";
import { useQueryClient } from "@tanstack/react-query";
import { getApiUrl, isInstalledApp } from "@/lib/utils";
import { apiAuthHeaders } from "@/lib/api-auth";
import type Peer from "peerjs";
import type { MediaConnection } from "peerjs";
import { toast } from "@/lib/toast";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { ChevronDown, MessageSquare, Mic, MicOff, Phone, PhoneOff, Video, VideoOff, Volume2, VolumeX, X } from "lucide-react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { nativeCallPlugin, onNativeAction, consumeNativeActions, ensureNativeCallPermissions, type NativeAction } from "@/lib/native-call";

interface CallStatus {
  type: "idle" | "calling" | "ringing" | "connected" | "ended" | "missed" | "rejected" | "busy";
  startTime?: number;
}

interface UserProfile {
  id: string;
  nome: string | null;
  avatar_url: string | null;
  email?: string;
}

interface CallContextType {
  peer: Peer | null;
  activeCall: MediaConnection | null;
  incomingCall: MediaConnection | null;
  isCalling: boolean;
  status: CallStatus;
  callDuration: number;
  startCall: (targetId: string, opts?: { video?: boolean; name?: string | null; avatarUrl?: string | null }) => Promise<void>;
  answerCall: () => Promise<void>;
  rejectCall: () => void;
  endCall: () => void;
  remoteAudioRef: React.RefObject<HTMLAudioElement>;
  triggerVoicePermissionDialog?: () => void;
  triggerBrowserCallBlockDialog?: () => void;
}

const CallContext = createContext<CallContextType | undefined>(undefined);

const RINGING_SOUND_URL = "https://assets.mixkit.co/active_storage/sfx/1359/1359-preview.mp3";
// Som de espera de quem liga: tom suave gerado (WebAudio), calmo,
// sem ficheiro externo áspero. Quem atende mantém o toque nativo.

export const CallProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { user } = useAuth();
  const qc = useQueryClient();
  const [peer, setPeer] = useState<Peer | null>(null);
  const [activeCall, setActiveCall] = useState<MediaConnection | null>(null);
  const [incomingCall, setIncomingCall] = useState<MediaConnection | null>(null);
  const [localStream, setLocalStream] = useState<MediaStream | null>(null);
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null);
  const [status, setStatus] = useState<CallStatus>({ type: "idle" });
  const [callDuration, setCallDuration] = useState(0);
  const [otherUser, setOtherUser] = useState<UserProfile | null>(null);

  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement>(null);
  const ringingAudioRef = useRef<HTMLAudioElement | null>(null);
  const dialingAudioRef = useRef<HTMLAudioElement | null>(null);
  const stopDialingToneRef = useRef<(() => void) | null>(null);

  const statusRef = useRef(status);
  const durationRef = useRef(callDuration);
  const vibeIntervalRef = useRef<NodeJS.Timeout | null>(null);
  const activeCallRef = useRef<MediaConnection | null>(null);
  const incomingCallRef = useRef<MediaConnection | null>(null);
  const peerRef = useRef<Peer | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const otherUserRef = useRef<UserProfile | null>(null);
  const callerIdRef = useRef<string | null>(null);
  const activeTargetIdRef = useRef<string | null>(null);
  const activeCallIdRef = useRef<string | null>(null);
  const cleanupTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const endBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingNativeActionsRef = useRef<NativeAction[]>([]);
  const sendChannelsRef = useRef<Map<string, { channel: ReturnType<typeof supabase.channel>; ready: boolean; timer: ReturnType<typeof setTimeout> | null }>>(new Map());
  const pendingAnswerRef = useRef(false);
  const [pendingAnswer, setPendingAnswer] = useState(false);
  const peerReadyRef = useRef(false);
  const [showVoicePermissionDialog, setShowVoicePermissionDialog] = useState(false);
  const [muted, setMuted] = useState(false);
  const [callVideo, setCallVideo] = useState(false);
  const [cameraOn, setCameraOn] = useState(true);
  const callVideoRef = useRef(false);
  const remoteVideoRef = useRef<HTMLVideoElement>(null);
  const localVideoRef = useRef<HTMLVideoElement>(null);
  const [speaker, setSpeaker] = useState(true);
  const [minimized, setMinimized] = useState(false);
  const [incomingHidden, setIncomingHidden] = useState(false);
  const incomingHiddenRef = useRef(false);
  const [deviceLocked, setDeviceLocked] = useState(false);
  const deviceLockedRef = useRef(false);
  const [showBrowserCallBlockDialog, setShowBrowserCallBlockDialog] = useState(false);
  const activeNotificationRef = useRef<Notification | null>(null);
  const [showDeclineMessageModal, setShowDeclineMessageModal] = useState(false);
  const [customDeclineMsg, setCustomDeclineMsg] = useState("");

  const handleDeclineWithMessage = async (msgText: string) => {
    const otherId = otherUser?.id || callerIdRef.current || incomingCallRef.current?.peer || "";
    if (user?.id && otherId) {
      try {
        const { getOrCreateDirectConversation } = await import("@/lib/community");
        const { sendMessage } = await import("@/lib/community");
        const cid = await getOrCreateDirectConversation(user.id, otherId);
        if (cid) {
          await sendMessage(user.id, String(cid), [user.id, otherId], msgText);
        }
      } catch (e) {
        console.error("Error sending decline message:", e);
      }
    }
    setShowDeclineMessageModal(false);
    rejectCall();
  };


  const syncDeviceLocked = useCallback(async () => {
    try {
      const r = await nativeCallPlugin()?.isDeviceLocked?.();
      const locked = !!r?.locked;
      deviceLockedRef.current = locked;
      setDeviceLocked(locked);
      return locked;
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    statusRef.current = status;
  }, [status]);
  useEffect(() => {
    durationRef.current = callDuration;
  }, [callDuration]);
  useEffect(() => {
    activeCallRef.current = activeCall;
  }, [activeCall]);
  useEffect(() => {
    incomingCallRef.current = incomingCall;
  }, [incomingCall]);
  useEffect(() => {
    localStreamRef.current = localStream;
  }, [localStream]);
  useEffect(() => {
    otherUserRef.current = otherUser;
  }, [otherUser]);

  const stopVibration = useCallback(() => {
    if (vibeIntervalRef.current) {
      clearInterval(vibeIntervalRef.current);
      vibeIntervalRef.current = null;
    }
    if ("vibrate" in navigator) navigator.vibrate(0);
  }, []);

  const startVibration = useCallback(() => {
    stopVibration();
    if ("vibrate" in navigator) {
      const pattern = [500, 500];
      navigator.vibrate(pattern);
      vibeIntervalRef.current = setInterval(() => {
        navigator.vibrate(pattern);
      }, 1000);
    }
  }, [stopVibration]);

  // Cleanup sounds on unmount (created lazily only when a call rings on web).
  useEffect(() => {
    return () => {
      ringingAudioRef.current?.pause();
      dialingAudioRef.current?.pause();
    };
  }, []);

  const resetCall = useCallback(async (opts?: { skipDbDelete?: boolean }) => {
    console.log("resetCall executed");
    if (cleanupTimerRef.current) {
      clearTimeout(cleanupTimerRef.current);
      cleanupTimerRef.current = null;
    }
    if (endBannerTimerRef.current) {
      clearTimeout(endBannerTimerRef.current);
      endBannerTimerRef.current = null;
    }
    // Stop all media and close connections
    activeCallRef.current?.close();
    incomingCallRef.current?.close();
    activeCallRef.current = null;
    incomingCallRef.current = null;

    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }

    ringingAudioRef.current?.pause();
    void nativeCallPlugin()?.stopRingtone?.().catch(() => undefined);
    dialingAudioRef.current?.pause();
    stopDialingToneRef.current?.();
    stopVibration();
    setMinimized(false);
    setCallVideo(false);
    callVideoRef.current = false;
    setMuted(false);

    if (activeNotificationRef.current) {
      activeNotificationRef.current.close();
      activeNotificationRef.current = null;
    }

    if (!opts?.skipDbDelete && user?.id) {
      const targetId = activeTargetIdRef.current || otherUserRef.current?.id;
      const q = supabase.from("active_calls").delete();
      const filtered = targetId
        ? q.or(`and(caller_id.eq.${user.id},receiver_id.eq.${targetId}),and(caller_id.eq.${targetId},receiver_id.eq.${user.id})`)
        : q.or(`caller_id.eq.${user.id},receiver_id.eq.${user.id}`);
      void filtered.then(() => undefined, () => undefined);
    }
    pendingAnswerRef.current = false;
    setPendingAnswer(false);
    activeTargetIdRef.current = null;
    activeCallIdRef.current = null;
    callerIdRef.current = null;
    statusRef.current = { type: "idle" };
    incomingHiddenRef.current = false;
    setIncomingHidden(false);
    setActiveCall(null);
    setIncomingCall(null);
    setLocalStream(null);
    setRemoteStream(null);
    setStatus({ type: "idle" });
    setCallDuration(0);
    setOtherUser(null);
    setMuted(false);
    setSpeaker(true);
    setMinimized(false);
    deviceLockedRef.current = false;
    setDeviceLocked(false);
    void nativeCallPlugin()?.setCallLockScreen?.({ active: false, hideIfLocked: true }).catch(() => undefined);
  }, [stopVibration, user?.id]);

  const [peerId, setPeerId] = useState<string | null>(null);
  const peerIdRef = useRef<string | null>(null);

  const sendCallSignal = useCallback(
    async (
      targetId: string,
      type: "REJECTED" | "ENDED" | "BUSY" | "CALL_REQUEST" | "CALL_RESPONSE",
      additionalPayload: Record<string, unknown> = {},
    ) => {
      if (!user?.id || !targetId) return;
      // Evita que o removeChannel() de um sinal anterior destrua o canal
      // enquanto outro sinal (ex.: retry após recusa) está a ser enviado.
      const topic = `call_signals_${targetId}`;
      const payload = { type, from: user.id, ...additionalPayload };
      console.log(`Sending signal ${type} to ${targetId}`, payload);
      const map = sendChannelsRef.current;
      let entry = map.get(topic);
      if (entry?.timer) {
        clearTimeout(entry.timer);
        entry.timer = null;
      }
      const scheduleCleanup = (e: NonNullable<typeof entry>) => {
        if (e.timer) clearTimeout(e.timer);
        e.timer = setTimeout(() => {
          if (map.get(topic) === e) {
            map.delete(topic);
            void supabase.removeChannel(e.channel);
          }
        }, 5000);
      };
      try {
        if (!entry) {
          const channel = supabase.channel(topic);
          entry = { channel, ready: false, timer: null };
          map.set(topic, entry);
          const created = entry;
          await new Promise<void>((resolve) => {
            let done = false;
            const finish = () => { if (!done) { done = true; resolve(); } };
            const t = setTimeout(finish, 3000);
            created.channel.subscribe((st) => {
              if (st === "SUBSCRIBED") {
                created.ready = true;
                clearTimeout(t);
                finish();
              } else if (st === "CHANNEL_ERROR" || st === "TIMED_OUT" || st === "CLOSED") {
                created.ready = false;
                clearTimeout(t);
                finish();
              }
            });
          });
        }
        if (entry.ready) {
          await entry.channel.send({
            type: "broadcast",
            event: "call-signal",
            payload,
          });
        }
        scheduleCleanup(entry);
      } catch (err) {
        console.error("Error sending call signal:", err);
        if (entry) scheduleCleanup(entry);
      }
    },
    [user?.id],
  );

  // Fim/recusa tempo real para o OUTRO telemóvel: broadcast + UPDATE em
  // active_calls (status ended/rejected). O DELETE realtime só traz a PK
  // (replica identity), por isso o outro lado nunca identificava o fim.
  const signalCallEnd = useCallback(
    (targetId: string, reason: "ENDED" | "REJECTED", callId?: string | null) => {
      if (!user?.id || !targetId) return;
      const cid = callId ?? activeCallIdRef.current ?? "";
      void sendCallSignal(targetId, reason, cid ? { callId: cid } : {});
      // Push data-only pára o toque/vibração no outro telemóvel (app fechada).
      void apiAuthHeaders().then((headers) =>
        fetch(getApiUrl("/api/community/notify"), {
          method: "POST",
          headers: { "Content-Type": "application/json", ...headers },
          body: JSON.stringify({
            targetUserId: targetId,
            kind: "call-ended",
            ...(cid ? { callId: cid } : {}),
            url: `/comunidade?seccao=mensagens&pessoa=${user.id}`,
          }),
        }),
      ).catch(() => undefined);
      const status = reason === "REJECTED" ? "rejected" : "ended";
      const matchPair = `and(caller_id.eq.${user.id},receiver_id.eq.${targetId}),and(caller_id.eq.${targetId},receiver_id.eq.${user.id})`;
      void (supabase as any)
        .from("active_calls")
        .update({ status, end_reason: status, ended_at: new Date().toISOString() })
        .or(matchPair)
        .then(() => {
          // Cancelado automaticamente se uma nova chamada começar entretanto.
          if (cleanupTimerRef.current) clearTimeout(cleanupTimerRef.current);
          const endedCid = cid;
          cleanupTimerRef.current = setTimeout(() => {
            cleanupTimerRef.current = null;
            if (activeCallIdRef.current && endedCid && activeCallIdRef.current !== endedCid) return;
            if (["calling", "ringing", "connected"].includes(statusRef.current.type)) return;
            void supabase
              .from("active_calls")
              .delete()
              .or(matchPair)
              .in("status", ["ended", "rejected"])
              .then(() => undefined, () => undefined);
          }, 1500);
        }, () => undefined);
    },
    [user?.id, sendCallSignal],
  );
  const signalCallEndRef = useRef(signalCallEnd);
  useEffect(() => { signalCallEndRef.current = signalCallEnd; }, [signalCallEnd]);

  // Tocar só se a notificação não foi escondida pelo recetor.
  const startRinging = useCallback(() => {
    // Permissão do microfone pedida JÁ ao tocar (dentro da app), para
    // ao atender entrar direto sem prompt a meio nem desligar.
    void ensureNativeCallPermissions(false).catch(() => undefined);
    if (incomingHiddenRef.current) return;
    const plugin = nativeCallPlugin();
    if (plugin?.playRingtone || isInstalledApp()) {
      void plugin?.playRingtone?.().catch(() => undefined);
    } else {
      if (!ringingAudioRef.current) {
        const audio = new Audio(RINGING_SOUND_URL);
        audio.loop = true;
        audio.volume = 0.6;
        ringingAudioRef.current = audio;
      }
      ringingAudioRef.current.play().catch(() => undefined);
    }
    startVibration();
  }, [startVibration]);
  const startRingingRef = useRef(startRinging);
  useEffect(() => { startRingingRef.current = startRinging; }, [startRinging]);

  // Tom de espera suave (quem liga): dois tons sine baixinhos em
  // pulsos calmos, gerado no dispositivo. Sem som áspero externo.
  const dialCtxRef = useRef<AudioContext | null>(null);
  const dialTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const stopDialingTone = useCallback(() => {
    if (dialTimerRef.current) { clearInterval(dialTimerRef.current); dialTimerRef.current = null; }
    void dialCtxRef.current?.close().catch(() => undefined);
    dialCtxRef.current = null;
  }, []);
  const startDialingTone = useCallback(() => {
    stopDialingTone();
    try {
      const Ctx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      const ctx = new Ctx(); dialCtxRef.current = ctx;
      const pulse = () => {
        if (dialCtxRef.current !== ctx) return;
        const t = ctx.currentTime;
        [392, 523.25].forEach((freq, i) => {
          const osc = ctx.createOscillator(); const gain = ctx.createGain();
          osc.type = "sine"; osc.frequency.value = freq;
          gain.gain.setValueAtTime(0, t + i * 0.35);
          gain.gain.linearRampToValueAtTime(0.045, t + i * 0.35 + 0.08);
          gain.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.35 + 0.9);
          osc.connect(gain).connect(ctx.destination);
          osc.start(t + i * 0.35); osc.stop(t + i * 0.35 + 1);
        });
      };
      pulse();
      dialTimerRef.current = setInterval(pulse, 2400);
    } catch { /* sem WebAudio: silêncio calmo */ }
  }, [stopDialingTone]);
  stopDialingToneRef.current = stopDialingTone;
  const startDialingToneRef = useRef(startDialingTone);
  useEffect(() => { startDialingToneRef.current = startDialingTone; }, [startDialingTone]);

  // Registo da chamada DENTRO da conversa (cartão bonito nas mensagens):
  // quem ligou, atendida/perdida/recusada, duração e hora. Guardado
  // local neste dispositivo (cada lado guarda o seu ao terminar).
  const saveCallLog = useCallback(
    async (
      receiverId: string,
      duration: number,
      type: "missed" | "rejected" | "ended",
      overrideCallerId?: string,
    ) => {
      if (!user || !receiverId) return;
      try {
        const [{ getOrCreateDirectConversation }, { saveLocalMessage }] = await Promise.all([
          import("@/lib/community"),
          import("@/lib/community-local"),
        ]);
        const conversationId = String(await getOrCreateDirectConversation(user.id, receiverId));
        if (!conversationId) return;
        const callerId = overrideCallerId || callerIdRef.current || user.id;
        const outcome = duration > 0 ? "atendida" : type === "rejected" ? "recusada" : "perdida";
        const log = {
          callerId,
          callerName: callerId === user.id ? "Tu" : otherUserRef.current?.nome || "Sar Scan",
          video: callVideoRef.current,
          outcome,
          durationSec: duration,
          at: new Date().toISOString(),
        };
        await saveLocalMessage({
          conversationId,
          seq: -Date.now(),
          senderId: callerId,
          text: `__SAR_CALL_LOG__${JSON.stringify(log)}`,
          createdAt: log.at,
          mine: callerId === user.id,
          deleted: false,
        });
        window.dispatchEvent(
          new CustomEvent("sar:call-log-saved", { detail: { conversationId } }),
        );
      } catch { /* registo é best-effort, nunca bloqueia o fim da chamada */ }
    },
    [user],
  );

  const handleCallEnd = useCallback(
    (otherId: string, skipSignal = false, signalType?: "REJECTED" | "ENDED" | "BUSY", incomingCallId?: string | null) => {
      // Normalize otherId in case it's a PeerJS ID with random suffix
      const rawNormalized = otherId.includes("_") ? otherId.split("_")[0] : otherId;
      const normalizedId =
        rawNormalized || activeTargetIdRef.current || otherUserRef.current?.id || callerIdRef.current || "";
      const savedCallerId = callerIdRef.current || undefined;

      // Ignora sinal atrasado de uma chamada anterior se já há uma nova chamada ativa.
      if (incomingCallId && activeCallIdRef.current && incomingCallId !== activeCallIdRef.current) {
        return;
      }

      const currentStatus = statusRef.current;
      if (["ended", "rejected", "missed", "busy"].includes(currentStatus.type)) return;
      if (currentStatus.type === "idle") {
        if (!skipSignal && normalizedId) {
          signalCallEndRef.current(normalizedId, signalType === "REJECTED" ? "REJECTED" : "ENDED", incomingCallId ?? activeCallIdRef.current);
        }
        return;
      }

      const finalDuration = durationRef.current;

      // Determine the log type
      let finalType: "missed" | "rejected" | "ended" = "ended";
      if (finalDuration > 0) {
        finalType = "ended";
      } else if (signalType === "REJECTED" || currentStatus.type === "rejected") {
        finalType = "rejected";
      } else if (currentStatus.type === "calling" || currentStatus.type === "ringing") {
        finalType = "missed";
      }

      console.log(
        "handleCallEnd called for:",
        normalizedId,
        "finalType:",
        finalType,
        "skipSignal:",
        skipSignal,
      );

      // Close PeerJS connections immediately
      activeCallRef.current?.close();
      incomingCallRef.current?.close();
      activeCallRef.current = null;
      incomingCallRef.current = null;

      ringingAudioRef.current?.pause();
      void nativeCallPlugin()?.stopRingtone?.().catch(() => undefined);
      dialingAudioRef.current?.pause();
      stopDialingToneRef.current?.();
      stopVibration();

      // Sinalizar o outro telemóvel SEMPRE (broadcast + UPDATE BD):
      // desligar/recusar/cancelar identifica-se em tempo real nos 2 lados.
      if (!skipSignal && normalizedId) {
        signalCallEndRef.current(
          normalizedId,
          currentStatus.type === "ringing" || (finalDuration === 0 && currentStatus.type !== "calling")
            ? "REJECTED"
            : "ENDED",
          activeCallIdRef.current,
        );
      }
      ringingAudioRef.current?.pause();
      void nativeCallPlugin()?.stopRingtone?.().catch(() => undefined);
      dialingAudioRef.current?.pause();
      stopVibration();
      // Estado final visível e auto-fecha (efeito abaixo): quem ligou e
      // foi recusado vê "recusada"; quem tocava e o outro cancelou vê
      // "não atendida"; em chamada vê "terminada". Tentar outra vez fica.
      pendingAnswerRef.current = false;
      setPendingAnswer(false);
      void nativeCallPlugin()?.stop?.().catch(() => undefined);
      // Segurança: ao desligar/recusar, desativa showWhenLocked e devolve a app
      // para trás do bloqueio se o telemóvel ainda estiver bloqueado.
      void nativeCallPlugin()?.setCallLockScreen?.({ active: false, hideIfLocked: true }).catch(() => undefined);
      if (deviceLockedRef.current) {
        statusRef.current = { type: "idle" };
        setStatus({ type: "idle" });
        setMinimized(false);
        incomingHiddenRef.current = false;
        setIncomingHidden(false);
        deviceLockedRef.current = false;
        setDeviceLocked(false);
        activeTargetIdRef.current = null;
        activeCallIdRef.current = null;
        callerIdRef.current = null;
        setOtherUser(null);
        setLocalStream(null);
        setRemoteStream(null);
        setCallDuration(0);
        if (user?.id && normalizedId) {
          saveCallLog(normalizedId, finalDuration, finalType, savedCallerId);
        }
        return;
      }
      const finalStatus =
        signalType === "BUSY"
          ? "busy"
          : signalType === "REJECTED" || finalType === "rejected"
          ? "rejected"
          : skipSignal && currentStatus.type === "ringing"
            ? "missed"
            : finalDuration > 0 || signalType === "ENDED" || currentStatus.type === "connected"
              ? "ended"
              : currentStatus.type === "calling"
                ? "ended"
                : "missed";
      statusRef.current = { type: finalStatus };
      setStatus({ type: finalStatus });

      if (user?.id && normalizedId) {
        saveCallLog(normalizedId, finalDuration, finalType, savedCallerId);
      }
    },
    [resetCall, saveCallLog, stopVibration, user?.id, sendCallSignal],
  );

  const fetchOtherUserProfile = useCallback(async (id: string | undefined) => {
    if (!id) return;
    // Nome/foto reais: perfil da comunidade primeiro (é o que a pessoa
    // mostra na Comunidade), depois public_profiles/profiles. Nunca
    // apagar uma identidade já conhecida com um resultado vazio.
    const apply = (nome: string | null, avatar: string | null) => {
      if (!nome && !avatar) return;
      setOtherUser((cur) => ({
        id,
        nome: nome || cur?.nome || null,
        avatar_url: avatar || cur?.avatar_url || null,
      }));
    };
    try {
      const { data } = await (supabase as any)
        .from("community_profiles")
        .select("user_id, display_name, avatar_url")
        .eq("user_id", id)
        .maybeSingle();
      if (data) apply(data.display_name ?? null, data.avatar_url ?? null);
      if (data?.display_name) return;
    } catch { /* tenta a fonte seguinte */ }
    try {
      const { data } = await (supabase as any)
        .from("public_profiles")
        .select("id, nome, avatar_url")
        .eq("id", id)
        .maybeSingle();
      if (data) apply(data.nome ?? null, data.avatar_url ?? null);
    } catch { /* mantém o que já se sabe */ }
  }, []);

  const formatTime = (seconds: number) => {
    const mins = Math.floor(seconds / 60);
    const secs = seconds % 60;
    return `${mins}:${secs.toString().padStart(2, "0")}`;
  };


  // Stream da chamada: permissão nativa primeiro (APK), depois
  // getUserMedia. Vídeo negado/sem câmara => fallback só voz, nunca
  // dizer "microfone sem acesso" quando o problema é a câmara.
  const acquireCallStream = useCallback(async (wantVideo: boolean) => {
    let native = await ensureNativeCallPermissions(wantVideo);
    if (native && !native.mic) {
      // Acabado de aceitar no prompt: confirmar outra vez antes de
      // declarar bloqueado (propagação da permissão no WebView).
      await new Promise((r) => setTimeout(r, 600));
      native = await ensureNativeCallPermissions(wantVideo);
    }
    if (native && !native.mic) throw new Error("mic-denied");
    const videoOk = wantVideo && (!native || native.camera);
    if (videoOk) {
      try {
        const s = await navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true },
          video: { facingMode: "user" },
        });
        setCallVideo(true); callVideoRef.current = true; setCameraOn(true);
        return s;
      } catch (e) {
        // Câmara falhou: tentar só voz antes de desistir.
        try {
          const s = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
          setCallVideo(false); callVideoRef.current = false; setCameraOn(false);
          toast.info("Câmara sem acesso — chamada só com voz.");
          return s;
        } catch { throw new Error("mic-denied"); }
      }
    }
    if (wantVideo) { setCallVideo(false); callVideoRef.current = false; setCameraOn(false); toast.info("Câmara sem acesso — chamada só com voz."); }
    // Voz: tentar com processamento, depois áudio simples, depois uma
    // repetição curta (hardware a libertar da câmara do scanner).
    // Só é "mic-denied" se o sistema recusar mesmo (NotAllowed).
    let lastErr: unknown = null;
    // 1ª chamada: logo após aceitar a permissão, o WebView pode dar
    // NotAllowed transitório enquanto propaga — repetir com espera
    // crescente em vez de desligar a chamada.
    for (let attempt = 0; attempt < 4; attempt++) {
      const constraints = attempt === 0
        ? { audio: { echoCancellation: true, noiseSuppression: true } }
        : { audio: true };
      try {
        return await Promise.race([
          navigator.mediaDevices.getUserMedia(constraints as MediaStreamConstraints),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(Object.assign(new Error("timeout"), { name: "TimeoutError" })), 7_000)),
        ]);
      } catch (e) {
        lastErr = e;
        const denied = (e as Error)?.name === "NotAllowedError" || (e as Error)?.name === "SecurityError";
        if (denied && attempt >= 2) break;
        await new Promise((r) => setTimeout(r, 300 * (attempt + 1)));
      }
    }
    throw new Error((lastErr as Error)?.name === "NotAllowedError" ? "mic-denied" : "mic-unavailable");
  }, []);

  // Ligar/desligar câmara DURANTE a chamada (também em chamada de voz:
  // adquire a track e junta-a à ligação; desligar só a silencia).
  const toggleCamera = useCallback(async () => {
    const stream = localStreamRef.current;
    const track = stream?.getVideoTracks()[0];
    if (track && cameraOn) {
      track.enabled = false; setCameraOn(false); return;
    }
    if (track && !cameraOn) {
      track.enabled = true; setCameraOn(true); setCallVideo(true); callVideoRef.current = true; return;
    }
    try {
      const native = await ensureNativeCallPermissions(true);
      if (native && !native.camera) { toast.info("Câmara sem acesso."); return; }
      const vs = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user" } });
      const vt = vs.getVideoTracks()[0];
      if (!vt || !stream) return;
      stream.addTrack(vt);
      const pc = (activeCallRef.current as unknown as { peerConnection?: RTCPeerConnection } | null)?.peerConnection;
      if (pc) {
        const sender = pc.getSenders().find((s) => s.track?.kind === "video");
        if (sender) await sender.replaceTrack(vt); else pc.addTrack(vt, stream);
      }
      setLocalStream(new MediaStream(stream.getTracks()));
      setCameraOn(true); setCallVideo(true); callVideoRef.current = true;
      if (localVideoRef.current) localVideoRef.current.srcObject = stream;
    } catch { toast.info("Câmara sem acesso."); }
  }, [cameraOn]);

  const startCall = useCallback(
    async (targetId: string, opts?: { video?: boolean; name?: string | null; avatarUrl?: string | null }) => {
      if (!user?.id) {
        toast.error("Inicia sessão novamente para fazer chamadas.");
        return;
      }
      if (targetId === user.id) return;
      if (["calling", "ringing", "connected"].includes(statusRef.current.type)) {
        toast.info("Já estás numa chamada.");
        return;
      }
      // Limpa qualquer temporizador/ligação antiga antes de iniciar a nova
      // (evita que um delete atrasado apague a nova linha de active_calls).
      if (cleanupTimerRef.current) {
        clearTimeout(cleanupTimerRef.current);
        cleanupTimerRef.current = null;
      }
      if (endBannerTimerRef.current) {
        clearTimeout(endBannerTimerRef.current);
        endBannerTimerRef.current = null;
      }
      activeCallRef.current?.close();
      incomingCallRef.current?.close();
      activeCallRef.current = null;
      incomingCallRef.current = null;
      pendingAnswerRef.current = false;
      setPendingAnswer(false);
      setActiveCall(null);
      setIncomingCall(null);
      setRemoteStream(null);
      setCallDuration(0);

      // Estado terminal (ended/rejected/busy/missed) NUNCA atrasa a
      // próxima chamada: sem cooldown nenhum, dispara já.
      if (statusRef.current.type !== "idle") {
        statusRef.current = { type: "idle" };
        setStatus({ type: "idle" });
      }
      const newCallId = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      activeCallIdRef.current = newCallId;
      activeTargetIdRef.current = targetId;
      // Identidade real já no clique (foto+nome de quem se está a ligar),
      // sem esperar pela query — nunca "? / Atleta Sar Scan" genérico.
      if (opts?.name || opts?.avatarUrl) {
        setOtherUser({ id: targetId, nome: opts.name ?? null, avatar_url: opts.avatarUrl ?? null });
      } else {
        setOtherUser((cur) => (cur?.id === targetId ? cur : { id: targetId, nome: null, avatar_url: null }));
      }
      callerIdRef.current = user.id;
      try {
        const wantVideo = false; // vídeo removido (Zerox): chamada só voz
        setCallVideo(wantVideo);
        callVideoRef.current = wantVideo;
        setCameraOn(true);
        const stream = await acquireCallStream(wantVideo);
        setLocalStream(stream);
        localStreamRef.current = stream;
        void fetchOtherUserProfile(targetId);
        statusRef.current = { type: "calling" };
        setStatus({ type: "calling" });
        startDialingTone();
        // Remove registos antigos entre este par antes de inserir a nova
        // chamada (evita múltiplas linhas que quebram .maybeSingle() no restore).
        void supabase
          .from("active_calls")
          .delete()
          .or(`and(caller_id.eq.${user.id},receiver_id.eq.${targetId}),and(caller_id.eq.${targetId},receiver_id.eq.${user.id})`)
          .then(
            () => (supabase as any).from("active_calls").insert({ caller_id: user.id, receiver_id: targetId, status: "ringing" }),
            () => (supabase as any).from("active_calls").insert({ caller_id: user.id, receiver_id: targetId, status: "ringing" }),
          );
        void sendCallSignal(targetId, "CALL_REQUEST", { video: false, callId: newCallId });
        // Push FCM prioridade alta: acorda o telemóvel com a app fechada
        // (credencial Firebase só na BD privada, lida no servidor).
        const notifyRes = await fetch(getApiUrl("/api/community/notify"), {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(await apiAuthHeaders()) },
          body: JSON.stringify({
            targetUserId: targetId,
            kind: "call",
            callId: newCallId,
            video: false,
            url: `/comunidade?seccao=mensagens&pessoa=${user.id}`,
          }),
        }).catch(() => null);
        const notifyBody = await notifyRes?.json().catch(() => null) as { busy?: boolean } | null;
        if (notifyBody?.busy && statusRef.current.type === "calling" && activeCallIdRef.current === newCallId) {
          // Destinatário já em chamada: notificação apareceu na mesma
          // (servidor enviou), aqui vê-se logo "em outra chamada".
          handleCallEndRef.current(targetId, false, "BUSY", newCallId);
        }
      } catch (e) {
        activeTargetIdRef.current = null;
        activeCallIdRef.current = null;
        if ((e as Error)?.message === "mic-denied") {
          toast.error("Sem acesso ao microfone. Permite o microfone para ligar.");
          setShowVoicePermissionDialog(true);
        } else {
          toast.error("Não consegui abrir o microfone agora. Tenta ligar outra vez.");
        }
        statusRef.current = { type: "idle" };
        setStatus({ type: "idle" });
      }
    },
    [user?.id, fetchOtherUserProfile, sendCallSignal, acquireCallStream, startDialingTone],
  );

  // Re-handshake: app fechada perdeu o CALL_REQUEST (broadcast), logo
  // quem liga nunca recebeu o nosso PeerId e não há incomingCall.
  // Responder CALL_RESPONSE com o PeerId faz quem liga iniciar o
  // PeerJS; se o utilizador já tocou Atender, atende-se ao chegar.
  const respondPeerId = useCallback((targetId: string) => {
    let tries = 0;
    const go = () => {
      if (peerReadyRef.current && peerIdRef.current) {
        sendCallSignal(targetId, "CALL_RESPONSE", { peerId: peerIdRef.current });
      } else if (tries++ < 40) {
        setTimeout(go, 400);
      }
    };
    go();
  }, [sendCallSignal]);
  const respondPeerIdRef = useRef(respondPeerId);
  useEffect(() => { respondPeerIdRef.current = respondPeerId; }, [respondPeerId]);

  const answerCall = useCallback(async () => {
    const otherId = activeTargetIdRef.current || otherUserRef.current?.id || callerIdRef.current || "";
    if (!incomingCallRef.current) {
      // Atender sem PeerJS ainda (notificação com app fechada): NÃO
      // enviar CALL_REQUEST (quem liga lia isso como "ocupado" e
      // recusava = chamada terminava como não atendida). Pedir o
      // PeerJS via CALL_RESPONSE e atender automaticamente ao chegar.
      if (statusRef.current.type === "ringing" && otherId) {
        pendingAnswerRef.current = true;
        setPendingAnswer(true);
        respondPeerId(otherId);
      }
      return;
    }
    try {
      pendingAnswerRef.current = false;
      setPendingAnswer(false);
      ringingAudioRef.current?.pause();
      void nativeCallPlugin()?.stopRingtone?.().catch(() => undefined);
      stopVibration();
      void nativeCallPlugin()?.stop?.().catch(() => undefined);
      // Permissão NATIVA primeiro (plugin registado): pedido do
      // sistema Android, não modal esquisito nem getUserMedia cego.
      const stream = await acquireCallStream(callVideoRef.current);
      setLocalStream(stream);
      localStreamRef.current = stream;
      stopDialingTone();
      statusRef.current = { type: "connected" };
      setStatus({ type: "connected" });
      if (user?.id && otherId) {
        void supabase.from("active_calls").update({ status: "connected" })
          .match({ caller_id: otherId, receiver_id: user.id }).then(() => {}, () => {});
      }
      const currentIncoming = incomingCallRef.current;
      setIncomingCall(null);
      incomingCallRef.current = null;
      setActiveCall(currentIncoming);
      activeCallRef.current = currentIncoming;
      currentIncoming.answer(stream);
      currentIncoming.on("stream", (remote) => {
        setRemoteStream(remote);
        if (remoteAudioRef.current) remoteAudioRef.current.srcObject = remote;
        if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remote;
      });
      currentIncoming.on("close", () => handleCallEnd(currentIncoming.peer, true));
      currentIncoming.on("error", () => handleCallEnd(currentIncoming.peer, true));
    } catch (err) {
      console.error("Error in answerCall:", err);
      // 1ª chamada: aceitar a permissão do microfone NÃO desliga a
      // chamada. Mantém a tocar, mostra ajuda e dá para tocar
      // Atender outra vez já com a permissão dada.
      toast.error("Permite o microfone e toca Atender outra vez — a chamada continua a tocar.");
      setShowVoicePermissionDialog(true);
      pendingAnswerRef.current = false;
      setPendingAnswer(false);
      statusRef.current = { type: "ringing" };
      setStatus({ type: "ringing" });
    }
  }, [user?.id, stopVibration, resetCall, handleCallEnd, acquireCallStream, respondPeerId]);

  const rejectCall = useCallback(() => {
    const otherId = otherUserRef.current?.id || callerIdRef.current || incomingCallRef.current?.peer || "";
    if (otherId) handleCallEnd(otherId, false, "REJECTED");
    else resetCall();
  }, [handleCallEnd, resetCall]);

  const endCall = useCallback(() => {
    if (["ended", "rejected", "missed"].includes(statusRef.current.type)) {
      resetCall();
      return;
    }
    handleCallEnd(otherUserRef.current?.id || activeTargetIdRef.current || callerIdRef.current || "");
  }, [handleCallEnd, resetCall]);

  const showNotification = useCallback(async (callerId: string) => {
    // Se o aplicativo estiver aberto e visível (foreground), NÃO mostre a Notificação Web superior
    // para evitar de exibir dois modais ao mesmo tempo. O modal interativo do React já cuida disso!
    if (document.visibilityState === "visible") {
      console.log(
        "[Notification] App visível em primeiro plano. Omitindo notificação web de som duplicada.",
      );
      return;
    }

    if (!("Notification" in window) || Notification.permission !== "granted") return;
    try {
      const { data: profile } = await supabase
        .from("public_profiles" as any)
        .select("nome, avatar_url")
        .eq("id", callerId)
        .maybeSingle();
      const name = profile?.nome || "Utilizador";
      const icon = profile?.avatar_url || "/assets/apple-touch-icon-lima-v3.png";
      const n = new Notification(`Chamada de ${name}`, {
        body: "Está a receber uma chamada de voz! Toque para atender.",
        icon,
        requireInteraction: true,
        tag: "incoming-voice-call",
        vibrate: [200, 100, 200, 100, 200],
      });
      n.onclick = () => {
        window.focus();
        if (answerCallRef.current) {
          answerCallRef.current();
        }
        n.close();
      };
      activeNotificationRef.current = n;
    } catch (e) {
      console.error("[Notification] Error creating notification:", e);
    }
  }, []);

  const fetchOtherUserProfileRef = useRef(fetchOtherUserProfile);
  const startVibrationRef = useRef(startVibration);
  const handleCallEndRef = useRef(handleCallEnd);
  const startCallRef = useRef(startCall);
  const showNotificationRef = useRef(showNotification);
  const answerCallRef = useRef(answerCall);
  const rejectCallRef = useRef(rejectCall);
  const endCallRef = useRef(endCall);

  useEffect(() => {
    fetchOtherUserProfileRef.current = fetchOtherUserProfile;
    startVibrationRef.current = startVibration;
    handleCallEndRef.current = handleCallEnd;
    startCallRef.current = startCall;
    showNotificationRef.current = showNotification;
    answerCallRef.current = answerCall;
    rejectCallRef.current = rejectCall;
    endCallRef.current = endCall;
  }, [
    fetchOtherUserProfile,
    startVibration,
    handleCallEnd,
    startCall,
    showNotification,
    answerCall,
    rejectCall,
    endCall,
  ]);

  // Restore active calls on mount or when user changes
  useEffect(() => {
    if (!user?.id) return;

    const restoreCall = async () => {
      const { data: rows } = await supabase
        .from("active_calls")
        .select("*")
        .or(`caller_id.eq.${user.id},receiver_id.eq.${user.id}`)
        .order("created_at", { ascending: false })
        .limit(5);

      if (!rows || rows.length === 0) return;
      const [data, ...olderRows] = rows;
      // Limpar linhas antigas duplicadas para nunca bloquear novas chamadas.
      for (const old of olderRows) {
        void supabase.from("active_calls").delete().eq("id", old.id).then(() => undefined, () => undefined);
      }

      if (data) {
        const isCaller = data.caller_id === user.id;
        const otherId = isCaller ? data.receiver_id : data.caller_id;
        const ageMs = Date.now() - new Date(data.created_at || 0).getTime();
        if (data.status === "ringing" && ageMs > 90_000) {
          await supabase.from("active_calls").delete().eq("id", data.id);
        } else if (data.status === "ringing") {
          activeTargetIdRef.current = otherId;
          fetchOtherUserProfileRef.current(otherId);
          setOtherUser((cur) => cur ?? { id: otherId, nome: null, avatar_url: null });
          if (isCaller) {
            statusRef.current = { type: "calling" };
            setStatus({ type: "calling" });
            startDialingToneRef.current();
          } else {
            callerIdRef.current = otherId;
            statusRef.current = { type: "ringing" };
            setStatus({ type: "ringing" });
            startRingingRef.current();
            // App estava fechada: o CALL_REQUEST perdeu-se. Responder
            // já com o PeerId p/ quem liga criar o PeerJS (atender
            // da notificação ou do ecrã funciona logo a seguir).
            respondPeerIdRef.current(otherId);
          }
        } else if (data.status === "ended" || data.status === "rejected") {
          await supabase.from("active_calls").delete().eq("id", data.id);
        } else if (data.status === "connected") {
          statusRef.current = { type: "idle" };
          setStatus({ type: "idle" });
          await supabase.from("active_calls").delete().eq("id", data.id);
        }
      }
    };

    void restoreCall();
  }, [user?.id]);

  // Listen for active_calls database changes to synchronize call statuses in real-time across devices
  useEffect(() => {
    if (!user?.id) return;

    const activeCallsChannel = supabase
      .channel(`active_calls_sync_${user.id}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "active_calls",
        },
        async (payload) => {
          const currentStatus = statusRef.current;

          if (payload.eventType === "INSERT") {
            const newRow = payload.new;
            if (newRow.receiver_id === user.id && !["calling","ringing","connected"].includes(currentStatus.type)) {
              callerIdRef.current = newRow.caller_id;
              activeTargetIdRef.current = newRow.caller_id;
              fetchOtherUserProfileRef.current(newRow.caller_id);
              setOtherUser((cur) => cur ?? { id: newRow.caller_id, nome: null, avatar_url: null });
              statusRef.current = { type: "ringing" };
              setStatus({ type: "ringing" });
              startRingingRef.current();
              showNotificationRef.current(newRow.caller_id);
            }
          } else if (payload.eventType === "UPDATE") {
            const nextRow = payload.new;
            // Outro lado desligou/recusou: UPDATE traz a linha inteira.
            if (
              (nextRow.status === "ended" || nextRow.status === "rejected") &&
              (nextRow.caller_id === user.id || nextRow.receiver_id === user.id) &&
              !["idle", "ended", "rejected", "missed", "busy"].includes(statusRef.current.type)
            ) {
              const otherId = nextRow.caller_id === user.id ? nextRow.receiver_id : nextRow.caller_id;
              handleCallEndRef.current(otherId, true, nextRow.status === "rejected" ? "REJECTED" : "ENDED");
              return;
            }
            if (
              nextRow.receiver_id === user.id &&
              nextRow.status === "connected" &&
              currentStatus.type === "ringing" &&
              !pendingAnswerRef.current
            ) {
              ringingAudioRef.current?.pause();
              void nativeCallPlugin()?.stopRingtone?.().catch(() => undefined);
              stopVibration();
              if (activeNotificationRef.current) {
                activeNotificationRef.current.close();
                activeNotificationRef.current = null;
              }
              statusRef.current = { type: "idle" };
              setStatus({ type: "idle" });
              setIncomingCall(null);
            }
          } else if (payload.eventType === "DELETE") {
            const oldRow = payload.old;
            const targetId = activeTargetIdRef.current || otherUserRef.current?.id;
            if (
              targetId &&
              ((oldRow.caller_id === user.id && oldRow.receiver_id === targetId) ||
                (oldRow.caller_id === targetId && oldRow.receiver_id === user.id))
            ) {
              handleCallEndRef.current(targetId, true);
            }
          }
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(activeCallsChannel);
    };
  }, [user?.id]);

  // Listen for Supabase Signals
  useEffect(() => {
    if (!user?.id) return;

    const channel = supabase.channel(`call_signals_${user.id}`);
    console.log(`Subscribed to signal channel: call_signals_${user.id}`);

    channel
      .on("broadcast", { event: "call-signal" }, ({ payload }) => {
        console.log("Received call signal:", payload);
        const { type, from, peerId: senderPeerId, video: signalVideo, callId: signalCallId } = payload;
        if (type === "CALL_REQUEST") {
          if (["calling","connected"].includes(statusRef.current.type)) {
            sendCallSignal(from, "BUSY", signalCallId ? { callId: signalCallId } : {});
            return;
          }
          if (cleanupTimerRef.current) {
            clearTimeout(cleanupTimerRef.current);
            cleanupTimerRef.current = null;
          }
          if (endBannerTimerRef.current) {
            clearTimeout(endBannerTimerRef.current);
            endBannerTimerRef.current = null;
          }
          callerIdRef.current = from;
          activeTargetIdRef.current = from;
          if (signalCallId) activeCallIdRef.current = String(signalCallId);
          setCallVideo(!!signalVideo);
          callVideoRef.current = !!signalVideo;
          fetchOtherUserProfileRef.current(from);
          setOtherUser((cur) => (cur?.id === from ? cur : { id: from, nome: cur?.nome ?? null, avatar_url: cur?.avatar_url ?? null }));
          statusRef.current = { type: "ringing" };
          setStatus({ type: "ringing" });
          startRingingRef.current();
          // Responder com o nosso PeerId assim que o PeerJS estiver aberto.
          const respond = (tries = 0) => {
            if (peerReadyRef.current && peerIdRef.current) {
              void sendCallSignal(from, "CALL_RESPONSE", {
                peerId: peerIdRef.current,
                ...(signalCallId ? { callId: String(signalCallId) } : {}),
              });
            } else if (tries < 30) {
              setTimeout(() => respond(tries + 1), 400);
            }
          };
          respond();
        } else if (type === "REJECTED" || type === "ENDED" || type === "BUSY") {
          handleCallEndRef.current(from, true, type, signalCallId ? String(signalCallId) : null);
        } else if (type === "CALL_RESPONSE") {
          // Caller receives target's Peer ID and initiates the call.
          // Usa activeTargetIdRef (imediato) para não descartar resposta
          // enquanto o perfil do outro utilizador ainda carrega.
          const expectedTarget = activeTargetIdRef.current || otherUserRef.current?.id;
          if (
            statusRef.current.type === "calling" &&
            from === expectedTarget &&
            senderPeerId
          ) {
            console.log("Received CALL_RESPONSE with peerId:", senderPeerId);
            const currentPeer = peerRef.current;
            const stream = localStreamRef.current;

            if (currentPeer && stream && !activeCallRef.current) {
              const call = currentPeer.call(senderPeerId, stream);
              setActiveCall(call);
              activeCallRef.current = call;

              call.on("stream", (remote) => {
                dialingAudioRef.current?.pause();
                stopDialingToneRef.current?.();
                statusRef.current = { type: "connected" };
                setStatus({ type: "connected" });
                setRemoteStream(remote);
                if (remoteAudioRef.current) remoteAudioRef.current.srcObject = remote;
                if (remoteVideoRef.current) remoteVideoRef.current.srcObject = remote;
              });

              call.on("close", () => {
                console.log("Call connection closed in active call (caller side)");
                handleCallEndRef.current(from, true);
              });

              call.on("error", (err) => {
                console.warn("Call error in active call (caller side):", err);
                handleCallEndRef.current(from, true);
              });
            }
          }
        }
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user?.id, sendCallSignal]);

  // Initialize Peer - Strictly dependent on user.id to prevent recreation during calls
  useEffect(() => {
    if (!user?.id) return;

    // PeerJS na web e na app instalada: chamadas da Comunidade nos dois.

    let isDestroyed = false;
    let peerInstance: Peer | null = null;
    let retryTimeout: NodeJS.Timeout | null = null;

    const initPeer = async (id: string, attempt = 0) => {
      if (isDestroyed) return;

      // Always randomize the PeerJS ID to avoid collisions on refresh
      // The handshake via CALL_REQUEST/CALL_RESPONSE will handle finding this ID
      const finalId = `${id}_${Math.random().toString(36).substring(2, 6)}`;

      console.log(
        `[PeerJS] Initializing for user ${id} with random PeerId: ${finalId} (attempt ${attempt + 1})`,
      );

      const { default: PeerCtor } = await import("peerjs");
      if (isDestroyed) return;
      const newPeer = new PeerCtor(finalId, {
        debug: 0, // Disable internal logging to prevent PeerJS console.error from triggering UI overlays
      });

      peerInstance = newPeer;
      setPeer(newPeer);
      peerRef.current = newPeer;
      peerReadyRef.current = false;
      setPeerId(finalId);
      peerIdRef.current = finalId;

      newPeer.on("open", (pId) => {
        console.log("Peer successfully open with ID:", pId);
        peerReadyRef.current = true;
        setPeerId(pId);
        peerIdRef.current = pId;
        // Se estava a aguardar atendimento fora da app, reenvia já o PeerId aberto.
        const waitId = callerIdRef.current || otherUserRef.current?.id;
        if (pendingAnswerRef.current && waitId) {
          sendCallSignal(waitId, "CALL_RESPONSE", { peerId: pId });
        }
        // Se cair e voltar, forçamos um status idle se não estiver em chamada real
        if (statusRef.current.type === "ended") {
          resetCall();
        }
      });

      newPeer.on("call", (incoming) => {
        console.log("Incoming PeerJS call from:", incoming.peer);

        if (["connected"].includes(statusRef.current.type)) {
          const busyId = incoming.peer.includes("_") ? incoming.peer.split("_")[0] : incoming.peer;
          sendCallSignal(busyId, "BUSY");
          incoming.close();
          return;
        }

        setIncomingCall(incoming);
        incomingCallRef.current = incoming;
        setStatus({ type: "ringing" });
        // The sender's ID in PeerJS might be randomized, so we rely on the Supabase signal
        // to have already fetched the profile. Or we can try to parse the peer ID if it follows our pattern.
        const otherSupabaseId = incoming.peer.includes("_")
          ? incoming.peer.split("_")[0]
          : incoming.peer;
        fetchOtherUserProfileRef.current(otherSupabaseId);
        showNotificationRef.current(otherSupabaseId);

        incoming.on("stream", (remote) => {
          // This is useful if the caller already established the stream
          console.log("Stream received on incoming call listener");
        });

        incoming.on("close", () => {
          console.log("Incoming call connection closed automatically");
          handleCallEndRef.current(otherSupabaseId, true);
        });

        incoming.on("error", (err) => {
          console.warn("Incoming call error:", err);
          handleCallEndRef.current(otherSupabaseId, true);
        });

        startRingingRef.current();
        // Tocou Atender na notificação antes do PeerJS existir:
        // atender agora automaticamente.
        if (pendingAnswerRef.current) void answerCallRef.current();
      });

      newPeer.on("error", (err) => {
        const errorType = (err as { type: string }).type;
        console.warn("Peer root error:", errorType, err?.message || err);

        if (errorType === "unavailable-id") {
          console.warn("Peer ID already taken, trying with randomized suffix...");
          if (attempt < 5 && !isDestroyed) {
            newPeer.destroy();
            const delay = 500 + attempt * 500; // shorter wait if we are randomizing anyway
            retryTimeout = setTimeout(() => {
              if (!isDestroyed) initPeer(id, attempt + 1);
            }, delay);
          } else {
            toast.error("Erro de conexão persistente. Tente recarregar a página.");
          }
        } else if (errorType === "peer-unavailable") {
          // Liberta activeCallRef para um próximo CALL_RESPONSE poder religar.
          if (statusRef.current.type === "calling") {
            activeCallRef.current = null;
            setActiveCall(null);
          }
          console.log("Target peer unavailable");
        } else if (errorType === "disconnected" || errorType === "network") {
          peerReadyRef.current = false;
          console.log("Peer disconnected, attempting to reconnect...");
          if (!newPeer.destroyed) {
            try {
              if (newPeer.disconnected) {
                newPeer.reconnect();
              } else {
                // Se recebemos erro de rede mas o PeerJS ainda acha que está conectado,
                // forçamos uma desconexão controlada antes de tentar reconectar
                // para evitar o erro "cannot reconnect because it is not disconnected".
                newPeer.disconnect();
                setTimeout(() => {
                  if (!newPeer.destroyed) newPeer.reconnect();
                }, 100);
              }
            } catch (reconnectErr) {
              console.warn("Reconnection failed:", reconnectErr);
            }
          }
        }
      });
    };

    initPeer(user.id);

    return () => {
      isDestroyed = true;
      if (retryTimeout) clearTimeout(retryTimeout);
      console.log("Cleaning up Peer instance");
      if (peerInstance) {
        try {
          peerInstance.destroy();
        } catch (e) {
          console.warn("Error destroying PeerJS instance:", e);
        }
      }
      peerRef.current = null;
    };
  }, [user?.id]);

  // Banner final (terminada/recusada/não atendida) auto-fecha sempre.
  useEffect(() => {
    if (!["ended", "rejected", "missed", "busy"].includes(status.type)) return;
    const id = setTimeout(() => void resetCall(), 3000);
    endBannerTimerRef.current = id;
    return () => {
      clearTimeout(id);
      if (endBannerTimerRef.current === id) endBannerTimerRef.current = null;
    };
  }, [status.type, resetCall]);

  // Calling timeout
  useEffect(() => {
    if (status.type === "calling") {
      const timeout = setTimeout(() => {
        handleCallEnd(otherUser?.id || activeTargetIdRef.current || "");
        toast.info("O utilizador não atendeu");
      }, 45000);
      return () => clearTimeout(timeout);
    }
  }, [status.type, otherUser?.id, handleCallEnd]);

  // Timer logic
  useEffect(() => {
    if (status.type === "connected") {
      timerRef.current = setInterval(() => {
        setCallDuration((prev) => prev + 1);
      }, 1000);
    } else {
      if (timerRef.current) clearInterval(timerRef.current);
    }
    return () => {
      if (timerRef.current) clearInterval(timerRef.current);
    };
  }, [status.type]);

  // Chamada em segundo plano: wake lock (web) + foreground service nativo
  // (APK, plugin CallService injetado pelo compilar-sar-scan.py) com
  // notificação persistente. Fechar o separador do navegador mata a
  // chamada — limite honesto do browser; no APK o serviço mantém-na.
  useEffect(() => {
    const inCall = status.type === "calling" || status.type === "ringing" || status.type === "connected";
    const plugin = nativeCallPlugin();
    let wake: { release: () => Promise<void> } | null = null;
    // App aberta no ecrã: chamada direto dentro da app, SEM notificação/
    // ring do sistema. O serviço nativo só entra com a app em segundo
    // plano/fechada (a tocar ou em curso fora da app).
    const syncNative = () => {
      // A tocar/ligar com app aberta: sem serviço. Em curso: notificação
      // ongoing com controlos (transforma-se ao atender, mesmo na app).
      if (inCall && (document.visibilityState !== "visible" || status.type === "connected" || (status.type === "ringing" && !incomingCallRef.current))) {
        void plugin?.start?.({ title: otherUser?.nome || "Chamada Sar Scan", fromId: otherUser?.id, ringing: status.type === "ringing", video: false, muted, avatar: otherUser?.avatar_url || "" }).catch(() => undefined);
      } else {
        void plugin?.stop?.().catch(() => undefined);
      }
    };
    // NUNCA parar o serviço nativo no arranque em idle: com app fechada/
    // ecrã bloqueado quem toca é o nativo e o JS ainda nem sabe da
    // chamada (status idle) — parar aqui matava toque/notificação ao
    // desbloquear/abrir, e o outro lado continuava a chamar.
    if (inCall) syncNative();
    document.addEventListener("visibilitychange", syncNative);
    if (inCall) {
      void (navigator as Navigator & { wakeLock?: { request: (t: string) => Promise<{ release: () => Promise<void> }> } })
        .wakeLock?.request("screen").then((w) => { wake = w; }).catch(() => undefined);
    }
    return () => {
      document.removeEventListener("visibilitychange", syncNative);
      void wake?.release().catch(() => undefined);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status.type, muted]);

  useEffect(() => {
    if (localVideoRef.current && localStream) localVideoRef.current.srcObject = localStream;
    if (remoteVideoRef.current && remoteStream) remoteVideoRef.current.srcObject = remoteStream;
  }, [localStream, remoteStream, minimized, status.type]);

  // Botões da notificação nativa Android (Atender/Recusar/Mutar/Desligar)
  // + ações enfileiradas com a app fechada ao abrir.
  useEffect(() => {
    const CALL_ACTION_TTL_MS = 90_000;
    const processAction = (a: NativeAction) => {
      if (a.ts && ["incoming", "answer", "decline", "end", "callEnded"].includes(a.type)) {
        if (Date.now() - a.ts > CALL_ACTION_TTL_MS) return;
      }
      if (a.type === "incoming") {
        // Full-screen/ecrã bloqueado: mostrar ecrã de chamada já, sem
        // navegar/recarregar. Cai na página de atendimento inteira.
        const targetId = a.fromId || callerIdRef.current || "";
        if (targetId && !["calling","connected"].includes(statusRef.current.type)) {
          if (cleanupTimerRef.current) { clearTimeout(cleanupTimerRef.current); cleanupTimerRef.current = null; }
          callerIdRef.current = targetId;
          activeTargetIdRef.current = targetId;
          if (a.callId) activeCallIdRef.current = a.callId;
          void fetchOtherUserProfileRef.current(targetId);
          setOtherUser((cur) => (cur?.id === targetId && cur.nome ? cur : { id: targetId, nome: a.callerName || cur?.nome || null, avatar_url: a.callerAvatar || cur?.avatar_url || null }));
          if (typeof a.video === "boolean") { setCallVideo(a.video); callVideoRef.current = a.video; }
          statusRef.current = { type: "ringing" };
          setStatus({ type: "ringing" });
          setMinimized(false);
          incomingHiddenRef.current = false;
          setIncomingHidden(false);
          void nativeCallPlugin()?.setCallLockScreen?.({ active: true }).catch(() => undefined);
          void syncDeviceLocked();
          respondPeerIdRef.current(targetId);
        }
      } else if (a.type === "answer") {
        // Atender na notificação: parar toque nativo, trazer ecrã da
        // chamada para a frente e ligar sem desligar nem spammar sinais.
        void nativeCallPlugin()?.stop?.().catch(() => undefined);
        ringingAudioRef.current?.pause();
        void nativeCallPlugin()?.stopRingtone?.().catch(() => undefined);
        stopVibration();
        setMinimized(false);
        incomingHiddenRef.current = false;
        setIncomingHidden(false);
        const targetId = a.fromId || callerIdRef.current || activeTargetIdRef.current || otherUserRef.current?.id || "";
        if (targetId && !["calling","connected"].includes(statusRef.current.type)) {
          if (cleanupTimerRef.current) { clearTimeout(cleanupTimerRef.current); cleanupTimerRef.current = null; }
          callerIdRef.current = targetId;
          activeTargetIdRef.current = targetId;
          if (a.callId) activeCallIdRef.current = a.callId;
          void fetchOtherUserProfileRef.current(targetId);
          setOtherUser((cur) => (cur?.id === targetId && cur.nome ? cur : { id: targetId, nome: a.callerName || cur?.nome || null, avatar_url: a.callerAvatar || cur?.avatar_url || null }));
          if (typeof a.video === "boolean") { setCallVideo(a.video); callVideoRef.current = a.video; }
          statusRef.current = { type: "ringing" };
          setStatus({ type: "ringing" });
          pendingAnswerRef.current = true;
          setPendingAnswer(true);
          void nativeCallPlugin()?.setCallLockScreen?.({ active: true }).catch(() => undefined);
          void syncDeviceLocked();
          if (incomingCallRef.current) {
            void answerCallRef.current();
          } else {
            respondPeerIdRef.current(targetId);
            let retries = 0;
            const retryHandshake = () => {
              if (!pendingAnswerRef.current || statusRef.current.type !== "ringing") return;
              if (incomingCallRef.current) {
                void answerCallRef.current();
                return;
              }
              if (retries++ < 12) {
                respondPeerIdRef.current(targetId);
                setTimeout(retryHandshake, 2500);
              }
            };
            setTimeout(retryHandshake, 2000);
          }
        }
      } else if (a.type === "decline" || a.type === "end") {
        if (a.callId && activeCallIdRef.current && a.callId !== activeCallIdRef.current) return;
        void nativeCallPlugin()?.stop?.().catch(() => undefined);
        void nativeCallPlugin()?.setCallLockScreen?.({ active: false, hideIfLocked: true }).catch(() => undefined);
        if (["ringing", "calling", "connected"].includes(statusRef.current.type)) {
          if (a.type === "decline") rejectCallRef.current(); else endCallRef.current();
        } else if (a.fromId) {
          signalCallEndRef.current(a.fromId, a.type === "decline" ? "REJECTED" : "ENDED", a.callId ?? null);
        }
      } else if (a.type === "mute") {
        setMuted((cur) => {
          const next = !cur;
          localStreamRef.current?.getAudioTracks().forEach((t) => { t.enabled = !next; });
          return next;
        });
      } else if (a.type === "callEnded") {
        if (a.callId && activeCallIdRef.current && a.callId !== activeCallIdRef.current) return;
        void nativeCallPlugin()?.stop?.().catch(() => undefined);
        void nativeCallPlugin()?.setCallLockScreen?.({ active: false, hideIfLocked: true }).catch(() => undefined);
        if (["ringing", "calling", "connected"].includes(statusRef.current.type) && a.fromId) {
          handleCallEndRef.current(a.fromId, true, "ENDED", a.callId ?? null);
        }
      }
    };
    const handle = (a: NativeAction) => {
      if (!["incoming", "answer", "decline", "end", "mute", "callEnded"].includes(a.type)) return;
      // Arranque a frio: esperar por user?.id antes de enviar CALL_RESPONSE,
      // senão sendCallSignal descartava o atendimento em silêncio.
      if (!user?.id) {
        pendingNativeActionsRef.current.push(a);
        return;
      }
      processAction(a);
    };
    const off = onNativeAction(handle);
    if (user?.id) {
      if (pendingNativeActionsRef.current.length > 0) {
        const buffered = pendingNativeActionsRef.current.splice(0);
        buffered.forEach(processAction);
      }
      const consume = (force = false) => void consumeNativeActions(force).then((actions) =>
        actions.filter((a) => ["incoming", "answer", "decline", "end", "mute", "callEnded"].includes(a.type)).forEach(processAction));
      consume(true);
      const onVisible = () => { if (document.visibilityState === "visible") consume(true); };
      document.addEventListener("visibilitychange", onVisible);
      return () => { off(); document.removeEventListener("visibilitychange", onVisible); };
    }
    return () => { off(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const isCalling = status.type !== "idle";

  const value: CallContextType = {
    peer,
    activeCall,
    incomingCall,
    isCalling,
    status,
    callDuration,
    startCall,
    answerCall,
    rejectCall,
    endCall,
    remoteAudioRef,
    triggerVoicePermissionDialog: () => setShowVoicePermissionDialog(true),
    triggerBrowserCallBlockDialog: () => setShowBrowserCallBlockDialog(true),
  };

  return (
    <CallContext.Provider value={value}>
      {children}
      <audio ref={remoteAudioRef} autoPlay />


      {/* Banner/ecrã de chamada (Zerox): app aberta no navegador = banner
          no topo em tempo real atender/recusar; app fechada = push FCM
          acorda o telemóvel e ao abrir cai aqui. Em chamada: desligar,
          mutar voz, alto-falante e infos (quem, estado, duração). */}
      {status.type === "ringing" && incomingHidden ? (
        /* Escondida pelo recetor (arrastou): faixa no topo, SEM som nem
           vibração; quem liga continua a chamar. Tocar na faixa atende. */
        <button
          onClick={() => {
            // Tocar na faixa NÃO atende: abre o ecrã da chamada com
            // Atender/Recusar padrão (som/vibração voltam ao abrir).
            incomingHiddenRef.current = false;
            setIncomingHidden(false);
            const plugin = nativeCallPlugin();
            if (plugin?.playRingtone || isInstalledApp()) {
              void plugin?.playRingtone?.().catch(() => undefined);
            } else {
              ringingAudioRef.current?.play().catch(() => undefined);
            }
            startVibration();
          }}
          aria-label={`Abrir chamada de ${otherUser?.nome || "utilizador"}`}
          className="fixed inset-x-0 top-0 z-[120] flex items-center justify-center gap-2 bg-[#2b4500] px-4 py-2.5 text-sm font-bold text-white shadow-lg"
          style={{ paddingTop: "max(10px, var(--safe-top, 10px))" }}
        >
          <Phone className="size-4" strokeWidth={1.8} />
          {otherUser?.nome || "Chamada"} está a ligar-te — toca para abrir
        </button>
      ) : status.type !== "idle" && minimized && status.type !== "ringing" ? (
        <button
          onClick={() => setMinimized(false)}
          aria-label="Reabrir chamada"
          className="fixed inset-x-0 top-0 z-[120] flex items-center justify-center gap-2 bg-[#2b4500] px-4 py-2.5 text-sm font-bold text-white shadow-lg"
          style={{ paddingTop: "max(10px, var(--safe-top, 10px))" }}
        >
          <Phone className="size-4" strokeWidth={1.8} />
          {otherUser?.nome || "Chamada"} · {status.type === "connected" ? formatTime(callDuration) : "a chamar…"}
          {muted ? " · mutado" : ""} — toca para voltar
        </button>
      ) : status.type === "ringing" ? (
        /* Página de atendimento (Zerox): chamada a entrar é PÁGINA
           INTEIRA — foto de perfil grande, nome, Recusar/Atender —
           nunca só notificação nem cartão no topo. Com ecrã
           apagado/bloqueado o full-screen intent nativo acorda o
           telemóvel e cai aqui (showWhenLocked/turnScreenOn).
           Atender transforma-se na página de chamada em curso;
           Recusar termina sem matar o listener da próxima. */
        <motion.div
          initial={{ opacity: 0, scale: 1.04 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-[120] mx-auto flex w-full max-w-[500px] flex-col overflow-hidden bg-[#0a1f14] text-white"
          role="alertdialog"
          aria-label={`Chamada de ${otherUser?.nome || "utilizador"}`}
        >
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/60" />
          <div
            className="relative z-10 flex items-center justify-between px-4"
            style={{ paddingTop: "max(14px, var(--safe-top, 14px))" }}
          >
            <span className="flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1.5 text-xs font-bold">
              {callVideo ? <Video className="size-3.5" strokeWidth={1.8} /> : <Phone className="size-3.5" strokeWidth={1.8} />}
              {callVideo ? "Vídeo" : "Voz"} · encriptada
            </span>
            {!deviceLocked && (
              <button
                aria-label="Esconder chamada"
                title="Esconder (quem liga continua a chamar)"
                onClick={() => {
                  incomingHiddenRef.current = true;
                  setIncomingHidden(true);
                  ringingAudioRef.current?.pause();
                  void nativeCallPlugin()?.stopRingtone?.().catch(() => undefined);
                  stopVibration();
                  activeNotificationRef.current?.close();
                  activeNotificationRef.current = null;
                }}
                className="pressable flex size-10 items-center justify-center rounded-full bg-white/12 text-white"
              >
                <ChevronDown className="size-5" strokeWidth={1.7} />
              </button>
            )}
          </div>
          <div className="relative z-10 flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            <span className="relative">
              <span className="absolute inset-0 animate-ping rounded-[36px] bg-[#aeff00]/30" />
              {otherUser?.avatar_url ? (
                <img
                  src={otherUser.avatar_url}
                  alt=""
                  className="relative size-36 rounded-[36px] object-cover ring-4 ring-white/20"
                />
              ) : (
                <span className="relative flex size-36 items-center justify-center rounded-[36px] bg-white/15 text-6xl font-bold ring-4 ring-white/20">
                  {(otherUser?.nome || "?").slice(0, 1).toUpperCase()}
                </span>
              )}
            </span>
            <p className="mt-2 text-3xl font-bold tracking-tight">{otherUser?.nome || "Atleta Sar Scan"}</p>
            <p className="rounded-full bg-black/35 px-4 py-1.5 text-sm font-semibold text-white/90">
              {pendingAnswer ? "A conectar à chamada…" : "Está a ligar-te…"}
            </p>
          </div>
          <div
            className="relative z-10 flex flex-col items-center gap-4 px-6 pb-8"
            style={{ paddingBottom: "max(36px, var(--safe-bottom, 36px))" }}
          >
            {/* Slide to answer bar */}
            <div className="relative mx-auto flex h-16 w-full max-w-[340px] items-center rounded-full bg-white/10 p-1.5 backdrop-blur-md overflow-hidden shadow-xl">
              <span className="absolute inset-0 flex items-center justify-center text-xs font-bold text-white/70 pointer-events-none">
                Desliza para atender ➔
              </span>
              <motion.div
                drag="x"
                dragConstraints={{ left: 0, right: 220 }}
                dragElastic={0.1}
                dragMomentum={false}
                onDragEnd={(_, info) => {
                  if (info.offset.x > 140) {
                    void answerCall();
                  }
                }}
                className="pressable relative z-10 flex size-13 items-center justify-center rounded-full bg-[#aeff00] text-black shadow-lg cursor-grab active:cursor-grabbing"
              >
                <Phone className="size-6" strokeWidth={2} />
              </motion.div>
            </div>

            {/* Decline & Quick Message */}
            <div className="flex items-center justify-between w-full max-w-[340px] px-2">
              <button
                onClick={() => setShowDeclineMessageModal(true)}
                className="pressable text-xs font-bold text-white/80 hover:text-white flex items-center gap-1.5 bg-white/10 px-4 py-2.5 rounded-full transition-colors"
              >
                <MessageSquare className="size-4" /> Mensagem rápida
              </button>
              <button
                onClick={rejectCall}
                aria-label="Recusar"
                className="pressable text-xs font-bold text-red-400 hover:text-red-300 flex items-center gap-1.5 bg-red-500/10 px-4 py-2.5 rounded-full transition-colors"
              >
                <PhoneOff className="size-4" /> Recusar
              </button>
            </div>
          </div>

          {/* Quick-reply modal for declining */}
          <Dialog open={showDeclineMessageModal} onOpenChange={setShowDeclineMessageModal}>
            <DialogContent className="bg-zinc-950 border-transparent text-white max-w-[340px] rounded-[32px] p-6 flex flex-col gap-4 shadow-2xl">
              <DialogHeader>
                <DialogTitle className="text-center font-black uppercase tracking-wider text-xs text-zinc-400">
                  Enviar mensagem ao recusar
                </DialogTitle>
              </DialogHeader>
              <div className="space-y-2">
                <button
                  onClick={() => handleDeclineWithMessage("Daqui a nada te ligo.")}
                  className="w-full text-left p-3 rounded-2xl bg-white/5 hover:bg-white/10 text-xs font-semibold transition-colors"
                >
                  Daqui a nada te ligo.
                </button>
                <button
                  onClick={() => handleDeclineWithMessage("Estou ocupado agora.")}
                  className="w-full text-left p-3 rounded-2xl bg-white/5 hover:bg-white/10 text-xs font-semibold transition-colors"
                >
                  Estou ocupado agora.
                </button>
              </div>
              <div className="space-y-2 pt-2">
                <input
                  type="text"
                  placeholder="Mensagem personalizada..."
                  value={customDeclineMsg}
                  onChange={(e) => setCustomDeclineMsg(e.target.value)}
                  className="w-full h-11 px-4 rounded-2xl bg-white/10 text-white text-xs placeholder:text-zinc-500 focus:outline-none focus:ring-2 focus:ring-[#aeff00]"
                />
                <Button
                  onClick={() => handleDeclineWithMessage(customDeclineMsg || "Não posso atender agora.")}
                  className="w-full h-11 rounded-2xl bg-[#aeff00] text-black font-black hover:bg-[#9ee000] text-xs uppercase tracking-wider"
                >
                  Enviar e Recusar
                </Button>
              </div>
            </DialogContent>
          </Dialog>
        </motion.div>
      ) : (status.type === "calling" || status.type === "connected") ? (
        /* Quem liga / em chamada: página inteira com avatar do utilizador
           (Zerox). Fechar/minimizar mantém a chamada (barra verde no topo). */
        <motion.div
          initial={{ opacity: 0, scale: 1.04 }}
          animate={{ opacity: 1, scale: 1 }}
          transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}
          className="fixed inset-0 z-[120] mx-auto flex w-full max-w-[500px] flex-col overflow-hidden bg-[#0a1f14] text-white"
          role="alertdialog"
          aria-label="Chamada Sar Scan"
        >
          {callVideo && status.type === "connected" && (
            <video ref={remoteVideoRef} autoPlay playsInline className="absolute inset-0 h-full w-full object-cover" />
          )}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-black/45 via-transparent to-black/60" />
          <div
            className="relative z-10 flex items-center justify-between px-4"
            style={{ paddingTop: "max(14px, var(--safe-top, 14px))" }}
          >
            <span className="flex items-center gap-1.5 rounded-full bg-white/12 px-3 py-1.5 text-xs font-bold">
              {callVideo ? <Video className="size-3.5" strokeWidth={1.8} /> : <Phone className="size-3.5" strokeWidth={1.8} />}
              {callVideo ? "Vídeo" : "Voz"} · encriptada
            </span>
            {!deviceLocked && (
              <button
                aria-label="Minimizar chamada"
                title="Minimizar (a chamada continua)"
                onClick={() => setMinimized(true)}
                className="pressable flex size-10 items-center justify-center rounded-full bg-white/12 text-white"
              >
                <ChevronDown className="size-5" strokeWidth={1.7} />
              </button>
            )}
          </div>
          <div className="relative z-10 flex flex-1 flex-col items-center justify-center gap-3 px-6 text-center">
            {!(callVideo && status.type === "connected") && (
              <>
                <span className="relative">
                  <span className={`absolute inset-0 rounded-full bg-[#aeff00]/30 ${status.type === "calling" ? "animate-ping" : ""}`} />
                  <Avatar className="relative size-28 ring-4 ring-white/20">
                    <AvatarImage src={otherUser?.avatar_url ?? undefined} alt="" />
                    <AvatarFallback className="bg-white/15 text-4xl font-bold text-white">
                      {(otherUser?.nome || "?").slice(0, 1).toUpperCase()}
                    </AvatarFallback>
                  </Avatar>
                </span>
                <p className="mt-2 text-2xl font-bold tracking-tight">{otherUser?.nome || "Atleta Sar Scan"}</p>
              </>
            )}
            <p className="rounded-full bg-black/35 px-4 py-1.5 text-sm font-semibold text-white/90">
              {status.type === "calling"
                ? "A chamar… a notificar o outro telemóvel"
                : `Em chamada · ${formatTime(callDuration)}${muted ? " · microfone mutado" : ""}`}
            </p>
            {callVideo && (
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className="absolute bottom-2 right-4 h-36 w-24 rounded-3xl object-cover ring-2 ring-white/40"
              />
            )}
          </div>
          <div
            className="relative z-10 flex items-center justify-center gap-3 px-6"
            style={{ paddingBottom: "max(28px, var(--safe-bottom, 28px))" }}
          >
            <button
              aria-label={muted ? "Desmutar voz" : "Mutar voz"}
              aria-pressed={muted}
              onClick={() => {
                const next = !muted;
                setMuted(next);
                localStreamRef.current?.getAudioTracks().forEach((t) => { t.enabled = !next; });
              }}
              className={`pressable flex size-14 items-center justify-center rounded-full ${muted ? "bg-red-500 text-white" : "bg-white/15 text-white"}`}
            >
              {muted ? <MicOff className="size-6" strokeWidth={1.7} /> : <Mic className="size-6" strokeWidth={1.7} />}
            </button>
            <button
              aria-label={speaker ? "Alto-falante ligado" : "Alto-falante desligado"}
              aria-pressed={speaker}
              onClick={() => {
                const next = !speaker;
                setSpeaker(next);
                const el = remoteAudioRef.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
                if (el) {
                  el.volume = next ? 1 : 0.35;
                  void el.setSinkId?.("").catch(() => undefined);
                }
              }}
              className={`pressable flex size-14 items-center justify-center rounded-full ${speaker ? "bg-white text-black" : "bg-white/15 text-white"}`}
            >
              {speaker ? <Volume2 className="size-6" strokeWidth={1.7} /> : <VolumeX className="size-6" strokeWidth={1.7} />}
            </button>
            <button
              onClick={endCall}
              aria-label="Desligar"
              className="pressable flex size-14 items-center justify-center rounded-full bg-red-500 text-white"
            >
              <PhoneOff className="size-6" strokeWidth={1.8} />
            </button>
          </div>
        </motion.div>
      ) : status.type !== "idle" && (
        <motion.div
          initial={{ y: -90, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          transition={{ type: "spring", stiffness: 380, damping: 30 }}
          drag={status.type === "ringing"}
          dragConstraints={{ left: 0, right: 0, top: 0, bottom: 0 }}
          dragElastic={0.7}
          dragMomentum={false}
          onDragEnd={(_, info) => {
            // Arrastar para o lado/cima esconde (minimiza faixa topo):
            // sem som/vibração, quem liga continua a chamar.
            if (Math.abs(info.offset.x) > 80 || info.offset.y < -55) {
              incomingHiddenRef.current = true;
              setIncomingHidden(true);
              ringingAudioRef.current?.pause();
              void nativeCallPlugin()?.stopRingtone?.().catch(() => undefined);
              stopVibration();
              activeNotificationRef.current?.close();
              activeNotificationRef.current = null;
            }
          }}
          className="fixed inset-x-3 top-[max(12px,var(--safe-top,12px))] z-[120] mx-auto max-w-[470px] touch-none rounded-[26px] bg-black p-4 text-white shadow-[0_24px_60px_rgba(0,0,0,0.45)]"
          role="alertdialog"
          aria-label="Chamada Sar Scan"
        >
          <div className="flex items-center gap-3">
            <Avatar className="size-12 shrink-0">
              <AvatarImage src={otherUser?.avatar_url ?? undefined} alt="" />
              <AvatarFallback className="bg-white/15 font-bold text-white">
                {(otherUser?.nome || "?").slice(0, 1).toUpperCase()}
              </AvatarFallback>
            </Avatar>
            <div className="min-w-0 flex-1">
              <p className="truncate font-bold">{otherUser?.nome || "Atleta Sar Scan"}</p>
              <p className="text-sm text-white/60">
                {status.type === "ringing" && (pendingAnswer ? "A conectar à chamada…" : "A ligar-te… chamada de voz encriptada")}
                {status.type === "calling" && "A chamar… a notificar o outro telemóvel"}
                {status.type === "connected" && `Em chamada · ${formatTime(callDuration)}${muted ? " · microfone mutado" : ""}`}
                {status.type === "ended" && "Chamada terminada"}
                {status.type === "rejected" && "Chamada recusada"}
                {status.type === "missed" && "Chamada não atendida"}
                {status.type === "busy" && "Em outra chamada"}
              </p>
            </div>
            <span className={`size-2.5 shrink-0 rounded-full ${status.type === "connected" ? "bg-[#aeff00]" : "animate-pulse bg-[#aeff00]"}`} />
            {status.type !== "ringing" && !deviceLocked && (
              <button
                aria-label="Minimizar chamada"
                onClick={() => setMinimized(true)}
                className="pressable flex size-9 shrink-0 items-center justify-center rounded-full bg-white/12 text-white"
              >
                <ChevronDown className="size-5" strokeWidth={1.7} />
              </button>
            )}
          </div>
          <div className="mt-3 flex items-center justify-center gap-3">
            {status.type === "ringing" ? (
              <>
                <button
                  onClick={() => void answerCall()}
                  aria-label="Atender"
                  className="pressable flex items-center gap-2 rounded-full bg-[#aeff00] px-6 py-3 font-bold text-black"
                >
                  <Phone className="size-5" strokeWidth={1.8} /> Atender
                </button>
                <button
                  onClick={rejectCall}
                  aria-label="Recusar"
                  className="pressable flex items-center gap-2 rounded-full bg-red-500 px-6 py-3 font-bold text-white"
                >
                  <PhoneOff className="size-5" strokeWidth={1.8} /> Recusar
                </button>
              </>
            ) : (
              <>
                {(status.type === "connected" || status.type === "calling") && (
                  <>
                    <button
                      aria-label={muted ? "Desmutar voz" : "Mutar voz"}
                      aria-pressed={muted}
                      onClick={() => {
                        const next = !muted;
                        setMuted(next);
                        localStreamRef.current?.getAudioTracks().forEach((t) => { t.enabled = !next; });
                      }}
                      className={`pressable flex size-12 items-center justify-center rounded-full ${muted ? "bg-red-500 text-white" : "bg-white/12 text-white"}`}
                    >
                      {muted ? <MicOff className="size-5" strokeWidth={1.7} /> : <Mic className="size-5" strokeWidth={1.7} />}
                    </button>
                    <button
                      aria-label={speaker ? "Alto-falante ligado" : "Alto-falante desligado"}
                      aria-pressed={speaker}
                      onClick={() => {
                        const next = !speaker;
                        setSpeaker(next);
                        const el = remoteAudioRef.current as (HTMLAudioElement & { setSinkId?: (id: string) => Promise<void> }) | null;
                        if (el) {
                          el.volume = next ? 1 : 0.35;
                          // Alto-falante onde o navegador permite escolher saída.
                          void el.setSinkId?.(next ? "" : "").catch(() => undefined);
                        }
                      }}
                      className={`pressable flex size-12 items-center justify-center rounded-full ${speaker ? "bg-white text-black" : "bg-white/12 text-white"}`}
                    >
                      {speaker ? <Volume2 className="size-5" strokeWidth={1.7} /> : <VolumeX className="size-5" strokeWidth={1.7} />}
                    </button>
                  </>
                )}
                {["ended", "rejected", "missed", "busy"].includes(status.type) ? (
                  <>
                    {otherUser?.id && (
                      <button
                        onClick={() => {
                          const target = otherUser;
                          const video = callVideo;
                          void resetCall({ skipDbDelete: true });
                          void startCall(target.id, { video, name: target.nome, avatarUrl: target.avatar_url });
                        }}
                        className="pressable flex items-center gap-2 rounded-full bg-[#aeff00] px-5 py-3 font-bold text-black"
                      >
                        <Phone className="size-5" strokeWidth={1.8} /> Tentar outra vez
                      </button>
                    )}
                    <button
                      onClick={() => resetCall()}
                      className="pressable rounded-full bg-white/12 px-5 py-3 font-bold text-white"
                    >
                      Fechar
                    </button>
                  </>
                ) : (
                  <button
                    onClick={endCall}
                    aria-label="Desligar"
                    className="pressable flex items-center gap-2 rounded-full bg-red-500 px-6 py-3 font-bold text-white"
                  >
                    <PhoneOff className="size-5" strokeWidth={1.8} /> Desligar
                  </button>
                )}
              </>
            )}
          </div>
        </motion.div>
      )}

      {/* Microphone Permission Help Dialog */}
      <Dialog open={showVoicePermissionDialog} onOpenChange={setShowVoicePermissionDialog}>
        <DialogContent className="bg-zinc-950 border-transparent text-white max-w-[340px] rounded-[32px] p-6 flex flex-col items-center gap-4">
          <DialogHeader>
            <DialogTitle className="text-center font-black uppercase tracking-widest text-[10px] text-zinc-400">
              Permissão do Microfone
            </DialogTitle>
          </DialogHeader>
          <div className="text-center space-y-4">
            <div className="mx-auto size-12 rounded-full bg-red-500/10 flex items-center justify-center border border-red-500/20 text-red-400 font-bold text-lg">
              🎙️
            </div>
            <h3 className="text-base font-black">Acesso Bloqueado</h3>
            {isInstalledApp() ? (
              <>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  O aplicativo não conseguiu acessar o microfone. Ative a permissão nas Definições
                  do seu dispositivo móvel:
                </p>
                <div className="text-left text-xs text-zinc-300 space-y-2 bg-white/5 p-4 rounded-2xl font-medium leading-relaxed">
                  <p>
                    🟢 <b>1.</b> Vá às <b>Definições / Ajustes</b> do seu dispositivo móvel.
                  </p>
                  <p>
                    🟢 <b>2.</b> Aceda a <b>Aplicações / Gestor de Apps</b>.
                  </p>
                  <p>
                    🟢 <b>3.</b> Selecione este aplicativo na lista.
                  </p>
                  <p>
                    🟢 <b>4.</b> Clique em <b>Permissões</b> e ative o acesso ao <b>Microfone</b>.
                  </p>
                </div>
              </>
            ) : (
              <>
                <p className="text-xs text-zinc-400 leading-relaxed">
                  O seu navegador bloqueou o microfone. Para fazer ou receber chamadas, siga estes
                  passos no Android/iOS:
                </p>
                <div className="text-left text-xs text-zinc-300 space-y-2 bg-white/5 p-4 rounded-2xl font-medium leading-relaxed">
                  <p>
                    🟢 <b>1.</b> No topo esquerdo (junto ao link do site), clique no símbolo de{" "}
                    <b>Definições de Site / Cadeado / Info</b>.
                  </p>
                  <p>
                    🟢 <b>2.</b> Localize a opção <b>Microfone</b>.
                  </p>
                  <p>
                    🟢 <b>3.</b> Altere a definição para <b>Permitir</b>.
                  </p>
                  <p>
                    🟢 <b>4.</b> Se estiver na app, autorize o microfone quando solicitado pelo
                    telemóvel.
                  </p>
                </div>
              </>
            )}
          </div>
          <Button
            onClick={() => {
              setShowVoicePermissionDialog(false);
              void ensureNativeCallPermissions(false).then(() => navigator.mediaDevices.getUserMedia({ audio: true })).catch(() => {});
            }}
            className="w-full h-11 rounded-2xl bg-white text-black font-black hover:bg-zinc-200"
          >
            Entendido
          </Button>
        </DialogContent>
      </Dialog>

      {/* Browser Call Block Dialog */}
      <Dialog open={showBrowserCallBlockDialog} onOpenChange={setShowBrowserCallBlockDialog}>
        <DialogContent className="bg-zinc-950 border-transparent text-white max-w-[340px] rounded-[32px] p-6 flex flex-col items-center gap-4 text-center shadow-2xl">
          <DialogHeader className="sr-only">
            <DialogTitle>Funcionalidade de Chamada Bloqueada</DialogTitle>
          </DialogHeader>
          <div className="size-16 rounded-3xl bg-amber-500/10 border border-amber-500/10 flex items-center justify-center text-amber-500">
            <PhoneOff className="size-8" />
          </div>
          <div className="space-y-2">
            <h3 className="text-lg font-black tracking-tight text-white">
              Ligar só na App Instalada
            </h3>
            <p className="text-sm font-semibold text-rose-400">
              A única forma de utilizador conseguir utilizar o aplicativo é só instalando.
            </p>
            <p className="text-xs text-zinc-400 leading-relaxed">
              O seu navegador não suporta a receção e transmissão de chamadas fiáveis em standby de
              forma nativa. Por favor, instale a aplicação oficial em formato APK para usufruir de
              todas as funcionalidades de voz e chat nativos em segundo plano.
            </p>
          </div>
          <Button
            onClick={() => setShowBrowserCallBlockDialog(false)}
            className="w-full h-11 rounded-2xl bg-white text-black font-black hover:bg-zinc-200 transition-colors uppercase tracking-wider text-xs"
          >
            Entendido
          </Button>
        </DialogContent>
      </Dialog>
    </CallContext.Provider>
  );
};

export const useCall = () => {
  const context = useContext(CallContext);
  if (context === undefined) {
    throw new Error("useCall must be used within a CallProvider");
  }
  return context;
};
