// Folha "Sincronizar" (atalho 4 dedos ou aproximação NFC): transferir conversas
// locais para outro dispositivo da mesma conta, direto e encriptado, sem BD.
// Emparelhar por NFC, QR Code ou código de 6 letras/números, sempre com
// confirmação mútua do código de segurança de 6 dígitos.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useDragControls } from "motion/react";
import { sweepSuccess } from "@/lib/sweep-success";
import { Check, Nfc, QrCode, RefreshCw, ShieldCheck } from "lucide-react";
import {
  DeviceSync,
  isNativeApp,
  type SyncState,
} from "@/lib/device-sync";
import { nativeCallPlugin, onNativeAction } from "@/lib/native-call";
import { supabase } from "@/integrations/supabase/client";
import { DotMatrixLoader } from "@/components/dot-matrix-loader";
import { useTranslation } from "@/lib/strings";

function makeSyncCode(): string {
  return Math.random()
    .toString(36)
    .replace(/[^a-z0-9]/g, "")
    .slice(0, 6)
    .toUpperCase()
    .padEnd(6, "X");
}

function SyncSheet({
  myId,
  initialReceiveCode,
  presetSendCode,
  onModeChange,
  onClose,
  onDone,
}: {
  myId: string;
  initialReceiveCode?: string | null;
  presetSendCode?: string | null;
  onModeChange?: (mode: "choose" | "send" | "receive") => void;
  onClose: () => void;
  onDone?: () => void;
}) {
  const { t } = useTranslation();
  const [mode, setMode] = useState<"choose" | "send" | "receive">(
    initialReceiveCode ? "receive" : presetSendCode ? "send" : "choose",
  );
  const [state, setState] = useState<SyncState | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState("");
  const [camMsg, setCamMsg] = useState<string | null>(null);
  const [camLive, setCamLive] = useState(false);
  const [qrBox, setQrBox] = useState<{ x: number; y: number; w: number; h: number; ok: boolean } | null>(null);
  const [nfcStatus, setNfcStatus] = useState<{ available: boolean; enabled: boolean } | null>(null);
  const [webNfcReading, setWebNfcReading] = useState(false);
  const [webNfcSupported] = useState(
    () => typeof window !== "undefined" && !isNativeApp() && "NDEFReader" in window,
  );
  const dragControls = useDragControls();
  const syncRef = useRef<DeviceSync | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const scanStopRef = useRef<(() => void) | null>(null);
  const scanStartingRef = useRef(false);
  const initialUsedRef = useRef(false);
  const webNfcAbortRef = useRef<AbortController | null>(null);

  const clearNfcPayload = () => {
    if (!isNativeApp()) return;
    void nativeCallPlugin()?.setNfcPayload?.({ payload: null }).catch(() => {});
  };

  const stopWebNfc = () => {
    try { webNfcAbortRef.current?.abort(); } catch { /* noop */ }
    webNfcAbortRef.current = null;
    setWebNfcReading(false);
  };

  const stopScan = () => {
    scanStopRef.current?.();
    scanStopRef.current = null;
    setCamLive(false);
    setQrBox(null);
  };

  const cleanup = () => {
    syncRef.current?.destroy();
    syncRef.current = null;
    stopScan();
    stopWebNfc();
    clearNfcPayload();
  };
  useEffect(() => cleanup, []);

  useEffect(() => {
    onModeChange?.(mode);
  }, [mode, onModeChange]);

  useEffect(() => {
    if (!isNativeApp()) return;
    const check = () => {
      void nativeCallPlugin()
        ?.getNfcStatus?.()
        .then((r) => setNfcStatus({ available: !!r?.available, enabled: !!r?.enabled }))
        .catch(() => setNfcStatus(null));
    };
    check();
    window.addEventListener("focus", check);
    document.addEventListener("visibilitychange", check);
    return () => {
      window.removeEventListener("focus", check);
      document.removeEventListener("visibilitychange", check);
    };
  }, []);

  const start = (m: "send" | "receive", code?: string, presetCode?: string) => {
    cleanup();
    setMode(m);
    setState(null);
    setQr(null);
    setCamMsg(null);
    const sync = new DeviceSync(myId, m, (s) => {
      setState(s);
      if (s.phase === "confirm") {
        clearNfcPayload();
        try { navigator.vibrate?.([50, 35, 50]); } catch { /* sem vibração */ }
        sweepSuccess();
      }
      if (s.phase === "waiting") {
        if (isNativeApp()) {
          void nativeCallPlugin()?.setNfcPayload?.({ payload: s.payload }).catch(() => {});
        }
        void import("qrcode")
          .then((q) => q.toDataURL(s.payload, { width: 260, margin: 1 }))
          .then(setQr)
          .catch(() => setQr(null));
      } else {
        clearNfcPayload();
      }
      if (s.phase === "done") onDone?.();
    });
    syncRef.current = sync;
    if (m === "send") void sync.startSend(presetCode);
    else if (code) void sync.startReceive(code);
  };

  useEffect(() => {
    if (initialReceiveCode && !initialUsedRef.current) {
      initialUsedRef.current = true;
      start("receive", initialReceiveCode);
    } else if (presetSendCode && !initialUsedRef.current) {
      initialUsedRef.current = true;
      start("send", undefined, presetSendCode);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialReceiveCode, presetSendCode]);

  const startWebNfcRead = async () => {
    if (webNfcReading) {
      stopWebNfc();
      return;
    }
    try {
      const NDEFReaderCtor = (
        window as unknown as {
          NDEFReader?: new () => {
            scan: (o?: { signal?: AbortSignal }) => Promise<void>;
            onreading: ((ev: { message: { records: { recordType: string; data: DataView }[] } }) => void) | null;
          };
        }
      ).NDEFReader;
      if (!NDEFReaderCtor) return;
      const ac = new AbortController();
      webNfcAbortRef.current = ac;
      const reader = new NDEFReaderCtor();
      setCamMsg(null);
      setWebNfcReading(true);
      await reader.scan({ signal: ac.signal });
      reader.onreading = (ev) => {
        for (const rec of ev.message.records) {
          if (rec.recordType === "text") {
            const bytes = new Uint8Array(rec.data.buffer, rec.data.byteOffset, rec.data.byteLength);
            const txt = new TextDecoder().decode(bytes);
            try {
              const p = JSON.parse(txt) as { sarSync?: number; code?: string };
              if (p.sarSync === 1 && p.code) {
                try { navigator.vibrate?.(60); } catch { /* noop */ }
                stopWebNfc();
                stopScan();
                start("receive", txt);
                return;
              }
            } catch { /* outro registo */ }
          }
        }
      };
    } catch {
      stopWebNfc();
      setCamMsg("Não foi possível iniciar o leitor NFC neste navegador.");
    }
  };

  const scanQr = async () => {
    if (scanStartingRef.current || scanStopRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setCamMsg(t("syncExtra.qrUnsupported"));
      return;
    }
    scanStartingRef.current = true;
    setCamMsg(null);
    try {
      let osCamGranted = false;
      if (isNativeApp()) {
        const { nativeCallPlugin } = await import("@/lib/native-call");
        const nativePlugin = nativeCallPlugin();
        const directCheck = await nativePlugin?.hasCameraPermission?.().catch(() => null);
        if (directCheck?.granted) {
          osCamGranted = true;
        } else if (nativePlugin?.requestCameraOnly) {
          const req = await nativePlugin.requestCameraOnly().catch(() => null);
          if (typeof req?.granted === "boolean") {
            osCamGranted = req.granted;
            if (!req.granted) {
              setCamMsg(t("syncExtra.noCamPerm"));
              return;
            }
          }
        }
        if (!osCamGranted) {
          const { Camera } = await import("@capacitor/camera");
          let check = await Camera.checkPermissions();
          if (check?.camera !== "granted") {
            check = await Camera.requestPermissions({ permissions: ["camera"] });
          }
          if (check?.camera !== "granted") {
            setCamMsg(t("syncExtra.noCamPerm"));
            return;
          }
          osCamGranted = true;
        }
      }

      try {
        (window as unknown as { __sarStopCamera?: () => void }).__sarStopCamera?.();
        document.querySelectorAll("video").forEach((v) => {
          if (v !== videoRef.current && v.srcObject instanceof MediaStream) {
            v.srcObject.getTracks().forEach((t) => t.stop());
            v.srcObject = null;
          }
        });
      } catch { /* segue para abrir */ }
      await new Promise((r) => setTimeout(r, 200));

      const openCam = (constraints: MediaStreamConstraints) =>
        Promise.race([
          navigator.mediaDevices.getUserMedia(constraints),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(Object.assign(new Error("timeout"), { name: "TimeoutError" })), 8000)),
        ]);
      const labelSide = (label: string): "environment" | "user" | null => {
        const l = label.toLowerCase();
        if (/back|rear|environment|traseira|facing back/.test(l)) return "environment";
        if (/front|user|frontal|selfie|facing front/.test(l)) return "user";
        return null;
      };
      const videoDevices = await navigator.mediaDevices
        .enumerateDevices?.()
        .then((list) => list.filter((d) => d.kind === "videoinput"))
        .catch(() => [] as MediaDeviceInfo[]) ?? [];
      const rearDevices = videoDevices.filter((d) => d.deviceId && labelSide(d.label) === "environment");
      const candidates: MediaStreamConstraints[] = [
        { video: { facingMode: { exact: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } } },
        ...rearDevices.map((d) => ({
          video: { deviceId: { exact: d.deviceId }, width: { ideal: 1280 }, height: { ideal: 720 } },
        })),
        { video: { facingMode: { exact: "environment" } } },
        { video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } } },
        { video: { facingMode: { ideal: "environment" } } },
        { video: true },
      ];
      let stream: MediaStream | null = null;
      let lastErr: unknown = null;
      let notAllowedRetries = 0;
      for (let i = 0; i < candidates.length; i++) {
        try {
          const candidate = await openCam(candidates[i]);
          const track = candidate.getVideoTracks()[0];
          const s = track?.getSettings?.() ?? {};
          const actual =
            s.facingMode === "environment" || s.facingMode === "user"
              ? s.facingMode
              : labelSide(track?.label ?? "");
          if (actual === "user" && i < candidates.length - 1) {
            candidate.getTracks().forEach((t) => t.stop());
            await new Promise((r) => setTimeout(r, 150));
            continue;
          }
          stream = candidate;
          break;
        } catch (err) {
          lastErr = err;
          const name = (err as Error)?.name;
          if (name === "NotAllowedError" || name === "SecurityError") {
            if (osCamGranted && notAllowedRetries < 2) {
              notAllowedRetries += 1;
              await new Promise((r) => setTimeout(r, 250 * notAllowedRetries));
              i -= 1;
              continue;
            }
            throw err;
          }
          await new Promise((r) => setTimeout(r, 150));
        }
      }
      if (!stream) throw lastErr || new Error("camera-unavailable");

      const video = videoRef.current;
      if (!video) { stream.getTracks().forEach((t) => t.stop()); return; }
      video.srcObject = stream;
      await video.play();
      setCamLive(true);
      setCamMsg(null);

      const Detector = (window as unknown as {
        BarcodeDetector?: new (o: { formats: string[] }) => {
          detect: (v: HTMLVideoElement) => Promise<{
            rawValue: string;
            boundingBox?: { x: number; y: number; width: number; height: number };
          }[]>;
        };
      }).BarcodeDetector;
      const detector = Detector ? new Detector({ formats: ["qr_code"] }) : null;
      const jsQR = detector ? null : (await import("jsqr")).default;
      const canvas = document.createElement("canvas");

      let alive = true;
      let accepted = false;
      scanStopRef.current = () => {
        alive = false;
        stream!.getTracks().forEach((t) => t.stop());
        if (video.srcObject === stream) video.srcObject = null;
      };

      const toBox = (x: number, y: number, w: number, h: number) => {
        const vw = video.videoWidth || 1;
        const vh = video.videoHeight || 1;
        const dw = video.clientWidth || 1;
        const dh = video.clientHeight || 1;
        const scale = Math.max(dw / vw, dh / vh);
        const ox = (dw - vw * scale) / 2;
        const oy = (dh - vh * scale) / 2;
        return {
          x: ((x * scale + ox) / dw) * 100,
          y: ((y * scale + oy) / dh) * 100,
          w: ((w * scale) / dw) * 100,
          h: ((h * scale) / dh) * 100,
        };
      };

      const onFound = (raw: string, box: { x: number; y: number; w: number; h: number }) => {
        let ok = false;
        try {
          const p = JSON.parse(raw) as { sarSync?: number; code?: string };
          ok = p.sarSync === 1 && !!p.code;
        } catch {
          ok = /^[A-Za-z0-9]{6}$/.test(raw.trim());
        }
        setQrBox({ ...box, ok });
        if (ok && !accepted) {
          accepted = true;
          try { navigator.vibrate?.(60); } catch { /* sem vibração */ }
          setTimeout(() => { stopScan(); start("receive", raw); }, 250);
        }
      };

      const tick = async () => {
        if (!alive || accepted) return;
        try {
          if (video.readyState >= 2 && video.videoWidth > 0) {
            if (detector) {
              const found = await detector.detect(video);
              if (found.length > 0) {
                const f = found[0];
                const b = f.boundingBox;
                onFound(
                  f.rawValue,
                  b ? toBox(b.x, b.y, b.width, b.height) : { x: 25, y: 25, w: 50, h: 50 },
                );
              } else setQrBox(null);
            } else if (jsQR) {
              const w = Math.min(480, video.videoWidth);
              const h = Math.round((video.videoHeight / video.videoWidth) * w);
              canvas.width = w;
              canvas.height = h;
              const ctx = canvas.getContext("2d");
              if (ctx) {
                ctx.drawImage(video, 0, 0, w, h);
                const img = ctx.getImageData(0, 0, w, h);
                const hit = jsQR(img.data, w, h, { inversionAttempts: "dontInvert" });
                if (hit?.data) {
                  const loc = hit.location;
                  const xs = [loc.topLeftCorner.x, loc.topRightCorner.x, loc.bottomLeftCorner.x, loc.bottomRightCorner.x];
                  const ys = [loc.topLeftCorner.y, loc.topRightCorner.y, loc.bottomLeftCorner.y, loc.bottomRightCorner.y];
                  const sx = video.videoWidth / w;
                  const sy = video.videoHeight / h;
                  const minX = Math.min(...xs) * sx;
                  const minY = Math.min(...ys) * sy;
                  onFound(
                    hit.data,
                    toBox(minX, minY, (Math.max(...xs) - Math.min(...xs)) * sx, (Math.max(...ys) - Math.min(...ys)) * sy),
                  );
                } else setQrBox(null);
              }
            }
          }
        } catch { /* frame ignorado */ }
        if (alive && !accepted) setTimeout(() => void tick(), 180);
      };
      void tick();
    } catch (e) {
      const name = (e as Error)?.name;
      setCamMsg(
        name === "NotAllowedError" || name === "SecurityError"
          ? t("syncExtra.noCamPerm")
          : t("syncExtra.rearCamErr"),
      );
    } finally {
      scanStartingRef.current = false;
    }
  };

  useEffect(() => {
    if (mode === "receive" && !state && !initialUsedRef.current) {
      void scanQr();
    } else {
      stopScan();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, state]);

  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      role="dialog"
      aria-modal="true"
      data-no-elastic
      onTouchStart={(e) => e.stopPropagation()}
      onTouchMove={(e) => e.stopPropagation()}
      onTouchEnd={(e) => e.stopPropagation()}
      onPointerDown={(e) => e.stopPropagation()}
      className="fixed inset-0 z-[38] flex h-[100dvh] w-[100dvw] items-end justify-center bg-black/35 sm:items-center"
      style={{ top: 0, left: 0, right: 0, bottom: 0 }}
      onClick={() => { if (state?.phase === "transferring") return; cleanup(); onClose(); }}
    >
      <motion.div
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: "100%", opacity: 0 }}
        drag="y"
        dragListener={false}
        dragControls={dragControls}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.6 }}
        dragMomentum={false}
        dragSnapToOrigin
        onDragEnd={(_, info) => {
          if (state?.phase === "transferring") return;
          if (info.offset.y > 24 || info.velocity.y > 200) { cleanup(); onClose(); }
        }}
        onClick={(e) => e.stopPropagation()}
        style={{
          maxHeight: "calc(100dvh - max(12px, env(safe-area-inset-top, 12px)))",
          paddingBottom: "calc(var(--main-padding-bottom, 92px) + var(--safe-bottom, 0px) + 14px)",
        }}
        className="relative z-10 w-full max-w-[440px] overflow-y-auto overscroll-contain rounded-t-[28px] bg-white px-5 pt-2 text-black sm:rounded-[28px]"
      >
        <div
          aria-label={t("community.dragToClose")}
          onPointerDown={(e) => { e.stopPropagation(); dragControls.start(e); }}
          className="mx-auto mb-2 flex h-6 w-full cursor-grab touch-none items-center justify-center active:cursor-grabbing"
        >
          <span className="h-1.5 w-12 rounded-full bg-black/20" />
        </div>
        <p className="mb-1 text-lg font-bold tracking-tight">{t("community.syncTitle")}</p>
        <p className="mb-4 flex items-start gap-2 text-sm leading-snug text-black/55">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[#aeff00]" strokeWidth={1.8} />
          {t("community.syncDesc")}
        </p>

        {nfcStatus?.available && (mode === "choose" || (mode === "send" && state?.phase === "waiting") || (mode === "receive" && !state)) && (
          <div className="mb-3 flex items-center justify-between gap-3 rounded-2xl bg-black/[0.04] px-4 py-3 text-xs font-medium text-black/70">
            <div className="flex min-w-0 items-center gap-2.5">
              <Nfc
                className={`size-4 shrink-0 ${nfcStatus.enabled ? "text-[#2f4a00]" : "text-amber-600"}`}
                strokeWidth={1.9}
              />
              <span className="leading-snug">
                {nfcStatus.enabled
                  ? mode === "send"
                    ? "NFC ativo — aproxima o outro telemóvel para enviar o emparelhamento."
                    : "NFC ativo — aproxima os dois telemóveis na Comunidade para sincronizar."
                  : "O NFC está desligado neste telemóvel."}
              </span>
            </div>
            {!nfcStatus.enabled && (
              <button
                type="button"
                onClick={() => void nativeCallPlugin()?.openNfcSettings?.().catch(() => {})}
                className="pressable shrink-0 rounded-full bg-black px-3 py-1.5 text-[11px] font-bold text-white"
              >
                Ativar
              </button>
            )}
          </div>
        )}

        {mode === "choose" && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => start("send")}
              className="pressable w-full rounded-3xl bg-black px-5 py-4 text-left font-bold text-white"
            >
              {t("community.syncShowQr")}
              <span className="block text-sm font-medium text-white/60">
                {t("community.syncShowQrHint")}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                initialUsedRef.current = false;
                setMode("receive");
              }}
              className="pressable w-full rounded-3xl bg-black/[0.05] px-5 py-4 text-left font-bold text-black"
            >
              {t("community.syncScanQr")}
              <span className="block text-sm font-medium text-black/50">
                {t("community.syncScanQrHint")}
              </span>
            </button>
          </div>
        )}

        {mode === "send" && state?.phase === "waiting" && (
          <div className="text-center">
            {qr ? (
              <img src={qr} alt={t("syncExtra.qrAlt")} className="mx-auto size-[240px] rounded-3xl" />
            ) : (
              <div className="mx-auto flex size-[240px] items-center justify-center rounded-3xl bg-black/[0.05]">
                <QrCode className="size-10 text-black/30" strokeWidth={1.4} />
              </div>
            )}
            <p className="mt-3 text-sm text-black/55">
              {t("syncExtra.otherDeviceHint")}
            </p>
            <p className="mt-2 select-all text-3xl font-black tracking-[0.3em]">{state.code}</p>
          </div>
        )}

        {mode === "receive" && !state && (
          <div className="space-y-3">
            <div className="relative aspect-square max-h-[42dvh] w-full overflow-hidden rounded-3xl bg-[#0b0c0d]">
              <video
                ref={videoRef}
                playsInline
                muted
                autoPlay
                className={`h-full w-full object-cover transition-opacity duration-300 ${camLive ? "opacity-100" : "opacity-0"}`}
              />
              {!camLive && (
                <div className="absolute inset-0 z-10">
                  <DotMatrixLoader cols={48} />
                </div>
              )}
              {camLive &&
                (qrBox ? (
                  <span
                    aria-hidden
                    className={`pointer-events-none absolute rounded-xl border-4 transition-all duration-150 ${qrBox.ok ? "border-[#aeff00] bg-[#aeff00]/15" : "border-amber-400 bg-amber-400/10"}`}
                    style={{ left: `${qrBox.x}%`, top: `${qrBox.y}%`, width: `${qrBox.w}%`, height: `${qrBox.h}%` }}
                  />
                ) : (
                  <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 aspect-square w-[58%] -translate-x-1/2 -translate-y-1/2">
                    <span className="absolute left-0 top-0 size-8 rounded-tl-2xl border-l-4 border-t-4 border-white/90" />
                    <span className="absolute right-0 top-0 size-8 rounded-tr-2xl border-r-4 border-t-4 border-white/90" />
                    <span className="absolute bottom-0 left-0 size-8 rounded-bl-2xl border-b-4 border-l-4 border-white/90" />
                    <span className="absolute bottom-0 right-0 size-8 rounded-br-2xl border-b-4 border-r-4 border-white/90" />
                  </span>
                ))}
              {(camLive || qrBox?.ok) && (
                <span className="absolute bottom-3 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/60 px-3 py-1 text-xs font-bold text-white">
                  {qrBox?.ok ? t("syncExtra.qrDetected") : t("syncExtra.pointAtQr")}
                </span>
              )}
            </div>
            {!camLive && (
              <button
                type="button"
                onClick={() => void scanQr()}
                className="pressable flex w-full items-center justify-center gap-2 rounded-full bg-black px-5 py-3 font-bold text-white"
              >
                <QrCode className="size-5 text-[#aeff00]" strokeWidth={1.7} /> {t("syncExtra.tryOpenRearCam")}
              </button>
            )}
            {webNfcSupported && (
              <button
                type="button"
                onClick={() => void startWebNfcRead()}
                className={`pressable flex w-full items-center justify-center gap-2 rounded-full px-5 py-3 font-bold ${
                  webNfcReading ? "bg-[#aeff00] text-[#0e1600]" : "bg-black/[0.06] text-black"
                }`}
              >
                <Nfc className="size-5" strokeWidth={1.8} />
                {webNfcReading ? "A aguardar aproximação NFC…" : "Ler código por NFC"}
              </button>
            )}
            <div className="flex gap-2">
              <input
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ""))}
                placeholder={t("community.syncCodePlaceholder")}
                maxLength={6}
                className="min-w-0 flex-1 rounded-full bg-black/[0.05] px-5 py-3 text-center text-lg font-black tracking-[0.3em] outline-none placeholder:text-black/30"
              />
              <button
                type="button"
                disabled={codeInput.length < 6}
                onClick={() => start("receive", codeInput)}
                className="pressable shrink-0 rounded-full bg-black px-5 py-3 font-bold text-white disabled:opacity-40"
              >
                {t("community.syncConnect")}
              </button>
            </div>
          </div>
        )}

        {state?.phase === "connecting" && (
          <p className="py-8 text-center font-semibold text-black/60">{t("community.syncConnecting")}</p>
        )}

        {state?.phase === "confirm" && (
          <div className="text-center">
            <p className="text-sm text-black/55">
              {t("syncExtra.sameAccountConfirm")}
            </p>
            <p className="my-3 text-4xl font-black tracking-[0.25em]">
              {state.sas.slice(0, 3)} {state.sas.slice(3)}
            </p>
            <button
              type="button"
              onClick={() => void syncRef.current?.confirm()}
              className="pressable mx-auto flex items-center gap-2 rounded-full bg-[#aeff00] px-6 py-3 font-bold text-[#0e1600]"
            >
              <Check className="size-5" strokeWidth={2} /> {t("syncExtra.confirmMatch")}
            </button>
            <p className="mt-2 text-xs text-black/45">
              {t("syncExtra.waitBothConfirm")}
            </p>
          </div>
        )}

        {state?.phase === "transferring" && (
          <div className="py-8 text-center" aria-live="polite">
            <span className="mx-auto mb-4 flex size-16 animate-pulse items-center justify-center rounded-full bg-[#ecffbf]">
              <RefreshCw className="size-8 animate-spin text-[#2f4a00]" strokeWidth={1.8} />
            </span>
            <p className="font-bold">{t("community.syncTransferring")}</p>
            <p className="mt-1 text-sm font-semibold text-black/60">
              {t("syncExtra.progressText", { pct: state.total ? Math.round((state.sent / state.total) * 100) : 0 })}
            </p>
            <div className="mx-auto mt-4 h-2 w-full max-w-[280px] overflow-hidden rounded-full bg-black/[0.07]">
              <div className="h-full rounded-full bg-[#aeff00] transition-all" style={{ width: `${state.total ? Math.round((state.sent / state.total) * 100) : 0}%` }} />
            </div>
          </div>
        )}

        {state?.phase === "done" && (
          <div className="py-4 text-center">
            <span className="mx-auto mb-3 flex size-14 items-center justify-center rounded-full bg-[#ecffbf]">
              <Check className="size-7 text-[#2f4a00]" strokeWidth={2} />
            </span>
            <p className="font-bold">{t("community.syncDone")}</p>
            <p className="text-sm text-black/55">
              {t("syncExtra.doneCounts", { msgs: state.messages, convs: state.conversations })}
            </p>
            <button
              type="button"
              onClick={() => { cleanup(); onClose(); }}
              className="pressable mt-4 rounded-full bg-black px-6 py-2.5 font-bold text-white"
            >
              {t("community.close")}
            </button>
          </div>
        )}

        {state?.phase === "error" && (
          <div className="py-4 text-center">
            <p className="font-semibold text-red-600">{state.message}</p>
            <button
              type="button"
              onClick={() => { cleanup(); setMode("choose"); setState(null); }}
              className="pressable mt-4 rounded-full bg-black px-6 py-2.5 font-bold text-white"
            >
              {t("community.syncRetry")}
            </button>
          </div>
        )}

        {camMsg && (
          <p role="alert" className="mt-4 rounded-2xl bg-amber-50 px-4 py-3 text-sm leading-snug text-amber-900 ring-1 ring-amber-200">
            {camMsg}
          </p>
        )}
      </motion.div>
    </motion.div>,
    document.body,
  );
}

/**
 * Em QUALQUER secção da aba Comunidade (Mensagens, Amigos, Mapa, Corridas):
 * - 4 dedos pressionados: círculos debaixo de cada dedo; após 0.7s vibra
 *   e abre Mostrar/Escanear QR, código ou NFC.
 * - NFC sempre ativo enquanto o utilizador está na aba Comunidade:
 *   emite um código temporário HCE e mantém o leitor ligado. Quando dois
 *   telemóveis na aba Comunidade (mesma conta) se aproximam, o lado leitor
 *   avisa o outro via canal efémero Realtime e AMBOS abrem automaticamente
 *   o ecrã de confirmação mútua de 6 dígitos (sem botões prévios).
 * - Ao sair da aba Comunidade (ou ir para segundo plano), o leitor e a
 *   emissão NFC são desligados imediatamente.
 */
export function CommunitySyncGesture({ myId }: { myId: string }) {
  const [points, setPoints] = useState<{ x: number; y: number }[]>([]);
  const [open, setOpen] = useState(false);
  const [nfcReceiveCode, setNfcReceiveCode] = useState<string | null>(null);
  const [nfcSendCode, setNfcSendCode] = useState<string | null>(null);
  const [sheetMode, setSheetMode] = useState<"choose" | "send" | "receive">("choose");
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openRef = useRef(false);
  const sheetModeRef = useRef<"choose" | "send" | "receive">("choose");
  const autoCodeRef = useRef<string>(makeSyncCode());
  const deviceNonceRef = useRef<string>(Math.random().toString(36).slice(2, 10));
  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  openRef.current = open;
  sheetModeRef.current = sheetMode;
  const multiActiveRef = useRef(false);

  // Canal efémero Supabase Realtime para acordar o telemóvel emissor quando
  // ambos estão apenas com a aba Comunidade aberta e se aproximam via NFC.
  useEffect(() => {
    if (!myId || !isNativeApp()) return;
    const ch = supabase
      .channel(`sar-nfc-auto:${myId}`, {
        config: { broadcast: { self: false } },
      })
      .on("broadcast", { event: "nfc_tap" }, ({ payload }) => {
        const p = payload as { code?: string; from?: string } | undefined;
        if (!p?.code || p.from === deviceNonceRef.current) return;
        if (p.code !== autoCodeRef.current) return;
        if (openRef.current) return;
        try { navigator.vibrate?.([80, 40, 80]); } catch { /* sem vibração */ }
        setNfcReceiveCode(null);
        setNfcSendCode(p.code);
        setSheetMode("send");
        setOpen(true);
      })
      .subscribe();
    channelRef.current = ch;
    return () => {
      channelRef.current = null;
      void supabase.removeChannel(ch);
    };
  }, [myId]);

  // Sensor NFC (leitor + emissão HCE) sempre ativo dentro da aba Comunidade
  // e desligado imediatamente ao sair dela.
  useEffect(() => {
    if (!myId || !isNativeApp()) return;
    const plugin = nativeCallPlugin();
    if (!open) {
      void plugin?.setNfcReader?.({ active: true }).catch(() => {});
      void plugin
        ?.setNfcPayload?.({
          payload: JSON.stringify({ sarSync: 1, code: autoCodeRef.current, auto: 1 }),
        })
        .catch(() => {});
    } else if (sheetMode === "send") {
      // No modo enviar, pausa o leitor para não ler outro HCE ao mostrar o QR.
      void plugin?.setNfcReader?.({ active: false }).catch(() => {});
    } else {
      // No modo escolher/receber, mantém leitor ativo mas limpa beacon auto.
      void plugin?.setNfcReader?.({ active: true }).catch(() => {});
      void plugin?.setNfcPayload?.({ payload: null }).catch(() => {});
    }
    return () => {
      void plugin?.setNfcReader?.({ active: false }).catch(() => {});
      void plugin?.setNfcPayload?.({ payload: null }).catch(() => {});
    };
  }, [myId, open, sheetMode]);

  // Receber payload NFC lido pelo MainActivity.java em qualquer secção da Comunidade.
  useEffect(() => {
    if (!myId || !isNativeApp()) return;
    return onNativeAction((a) => {
      if (a.type !== "nfcSync" || !a.payload) return;
      if (openRef.current && sheetModeRef.current === "send") return;
      if (openRef.current) return;
      let parsed: { sarSync?: number; code?: string; auto?: number } | null = null;
      try {
        parsed = JSON.parse(a.payload) as { sarSync?: number; code?: string; auto?: number };
      } catch {
        parsed = null;
      }
      const code = parsed?.code ? String(parsed.code).toUpperCase().replace(/[^A-Z0-9]/g, "") : "";
      if (code && code === autoCodeRef.current) return;
      if (parsed?.auto === 1 && code.length === 6 && channelRef.current) {
        void channelRef.current.send({
          type: "broadcast",
          event: "nfc_tap",
          payload: { code, from: deviceNonceRef.current },
        });
      }
      try { navigator.vibrate?.([80, 40, 80]); } catch { /* sem vibração */ }
      setNfcSendCode(null);
      setNfcReceiveCode(a.payload);
      setSheetMode("receive");
      setOpen(true);
    });
  }, [myId]);

  useEffect(() => {
    if (!myId) return;
    const win = window as unknown as { __sarMultiTouchAt?: number; __sarSyncGestureAt?: number };
    const markMultiTouch = (isFourOrMore: boolean) => {
      win.__sarMultiTouchAt = Date.now();
      if (isFourOrMore) {
        multiActiveRef.current = true;
        win.__sarSyncGestureAt = Date.now();
      }
      window.dispatchEvent(new Event("sar:multitouch-cancel"));
    };
    const clear = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      multiActiveRef.current = false;
      setPoints([]);
    };
    const onTouch = (e: TouchEvent) => {
      if (openRef.current) return;
      if (e.touches.length >= 2) {
        markMultiTouch(e.touches.length >= 4);
      }
      if (document.body.dataset.syncGestureOff === "1") {
        clear();
        return;
      }
      const target = e.target as Element | null;
      if (target?.closest?.("[data-no-sync-gesture]")) {
        clear();
        return;
      }
      if (e.touches.length >= 4) {
        setPoints(
          Array.from(e.touches)
            .slice(0, 5)
            .map((t) => ({ x: t.clientX, y: t.clientY })),
        );
        if (!timer.current) {
          timer.current = setTimeout(() => {
            timer.current = null;
            multiActiveRef.current = false;
            win.__sarSyncGestureAt = Date.now();
            setPoints([]);
            try {
              navigator.vibrate?.(120);
            } catch {
              /* sem vibração */
            }
            setNfcReceiveCode(null);
            setOpen(true);
          }, 700);
        }
      } else {
        clear();
      }
    };
    const onContextMenu = (e: MouseEvent) => {
      const recentMulti = Date.now() - (win.__sarMultiTouchAt ?? 0) < 900;
      if (multiActiveRef.current || recentMulti) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("touchstart", onTouch, { capture: true, passive: true });
    window.addEventListener("touchmove", onTouch, { capture: true, passive: true });
    window.addEventListener("touchend", onTouch, { capture: true, passive: true });
    window.addEventListener("touchcancel", clear, { capture: true, passive: true });
    window.addEventListener("contextmenu", onContextMenu, { capture: true });
    return () => {
      clear();
      window.removeEventListener("touchstart", onTouch, { capture: true });
      window.removeEventListener("touchmove", onTouch, { capture: true });
      window.removeEventListener("touchend", onTouch, { capture: true });
      window.removeEventListener("touchcancel", clear, { capture: true });
      window.removeEventListener("contextmenu", onContextMenu, { capture: true });
    };
  }, [myId]);

  return (
    <>
      {points.map((pt, i) => (
        <span
          key={i}
          aria-hidden
          className="pointer-events-none fixed z-[39] size-16 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full border-4 border-[#aeff00] bg-[#aeff00]/20"
          style={{ left: pt.x, top: pt.y }}
        />
      ))}
      <AnimatePresence>
        {open && (
          <SyncSheet
            myId={myId}
            initialReceiveCode={nfcReceiveCode}
            presetSendCode={nfcSendCode}
            onModeChange={setSheetMode}
            onClose={() => {
              setOpen(false);
              setNfcReceiveCode(null);
              setNfcSendCode(null);
              setSheetMode("choose");
              autoCodeRef.current = makeSyncCode();
            }}
          />
        )}
      </AnimatePresence>
    </>
  );
}
