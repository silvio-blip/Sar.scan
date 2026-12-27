// Folha "Sincronizar" (só atalho 4 dedos/NFC, sem botão): transferir conversas locais
// para outro dispositivo da mesma conta, direto e encriptado, sem BD.
// Emparelhar por QR, código, ou NFC quando o sistema permite.
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion, useDragControls } from "motion/react";
import { sweepSuccess } from "@/lib/sweep-success";
import { Check, Nfc, QrCode, RefreshCw, ShieldCheck } from "lucide-react";
import {
  DeviceSync,
  confirmWithDeviceCredential,
  isNativeApp,
  nfcArmNative,
  nfcAvailable,
  isNfcArmed,
  nfcListenNative,
  nfcRead,
  nfcStopNative,
  type SyncState,
} from "@/lib/device-sync";

/** Encostar NFC: ondinhas Liquid Glass na tela toda (confirmação
 * existente da app, reutilizada) + vibração — nos DOIS dispositivos:
 * quem lê ao detetar, quem mostra o QR ao outro ligar. */
export function nfcTouchFeedback() {
  try { navigator.vibrate?.([60, 40, 60]); } catch { /* sem vibração */ }
  sweepSuccess();
}

function SyncSheet({
  myId,
  onClose,
  onDone,
  initialPayload,
}: {
  myId: string;
  onClose: () => void;
  onDone?: () => void;
  initialPayload?: string;
}) {
  const [mode, setMode] = useState<"choose" | "send" | "receive">("choose");
  const [state, setState] = useState<SyncState | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState("");
  const [nfcMsg, setNfcMsg] = useState<string | null>(null);
  const dragControls = useDragControls();
  const syncRef = useRef<DeviceSync | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const scanStopRef = useRef<(() => void) | null>(null);

  const cleanup = () => {
    void nfcStopNative();
    syncRef.current?.destroy();
    syncRef.current = null;
    scanStopRef.current?.();
    scanStopRef.current = null;
  };
  useEffect(() => cleanup, []);
  const startedRef = useRef(false);
  const modeRef = useRef(mode);
  modeRef.current = mode;
  useEffect(() => {
    // Payload NFC que chega com a folha já aberta também liga — mas nunca
    // rouba uma sessão em que ESTE dispositivo está a mostrar o QR.
    if (initialPayload && !startedRef.current && modeRef.current !== "send") {
      startedRef.current = true;
      start("receive", initialPayload);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialPayload]);

  const credentialAskedRef = useRef(false);
  const askCredentialAndConfirm = async () => {
    if (credentialAskedRef.current) return;
    credentialAskedRef.current = true;
    // Permissão automática ao encostar/ligar: digital ou palavra-passe
    // do sistema aparece sozinha (APK). No navegador não há digital:
    // fica o botão com o código igual nos dois ecrãs.
    if (isNativeApp()) setNfcMsg("A pedir a tua digital ou palavra-passe…");
    const ok = await confirmWithDeviceCredential();
    if (ok === true) {
      setNfcMsg(null);
      await syncRef.current?.confirm();
    } else if (ok === false) {
      credentialAskedRef.current = false;
      setNfcMsg("Digital/palavra-passe não confirmada — toca no botão para tentar outra vez.");
    }
  };

  const start = (m: "send" | "receive", code?: string) => {
    cleanup();
    credentialAskedRef.current = false;
    setMode(m);
    setState(null);
    setQr(null);
    const sync = new DeviceSync(myId, m, (s) => {
      setState(s);
      if (s.phase === "confirm") {
        // Os dois lados chegam aqui: ondinhas + vibração + permissão
        // automática, sem o utilizador ter de procurar botão nenhum.
        nfcTouchFeedback();
        void askCredentialAndConfirm();
      }
      if (s.phase === "waiting") {
        void nfcArmNative(s.payload); // aproximar o outro (em qualquer aba da Comunidade) liga sozinho
        void import("qrcode")
          .then((q) => q.toDataURL(s.payload, { width: 260, margin: 1 }))
          .then(setQr)
          .catch(() => setQr(null));
      }
      if (s.phase === "done") onDone?.();
    });
    syncRef.current = sync;
    if (m === "send") void sync.startSend();
    else if (code) void sync.startReceive(code);
  };

  // Câmara QR em tempo real (Zerox): ao entrar em Escanear abre sozinha
  // (permissão nativa primeiro no APK), deteta o QR automaticamente e o
  // quadrado verde mapeia exatamente onde o QR está na imagem.
  const [camLive, setCamLive] = useState(false);
  const [qrBox, setQrBox] = useState<{ x: number; y: number; w: number; h: number; ok: boolean } | null>(null);
  const scanStartingRef = useRef(false);

  const stopScan = () => {
    scanStopRef.current?.();
    scanStopRef.current = null;
    setCamLive(false);
    setQrBox(null);
  };

  const scanQr = async () => {
    if (scanStartingRef.current || scanStopRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setNfcMsg("Este dispositivo não lê QR aqui — escreve o código de 6 letras/números.");
      return;
    }
    scanStartingRef.current = true;
    try {
      // APK: permissão nativa ANTES do getUserMedia (senão o WebView
      // recusa com "sem acesso" mesmo com permissão dada).
      if (isNativeApp()) {
        const { Camera } = await import("@capacitor/camera");
        let check = await Camera.checkPermissions();
        if (check?.camera !== "granted") {
          check = await Camera.requestPermissions({ permissions: ["camera"] });
        }
        if (check?.camera !== "granted") {
          setNfcMsg("Sem permissão de câmara — ativa-a nas definições da app ou escreve o código de 6 letras/números.");
          return;
        }
      }
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 1280 } },
      });
      const video = videoRef.current;
      if (!video) { stream.getTracks().forEach((t) => t.stop()); return; }
      video.srcObject = stream;
      await video.play();
      setCamLive(true);
      setNfcMsg(null);

      const Detector = (window as unknown as {
        BarcodeDetector?: new (o: { formats: string[] }) => {
          detect: (v: HTMLVideoElement) => Promise<{
            rawValue: string;
            boundingBox?: { x: number; y: number; width: number; height: number };
          }[]>;
        };
      }).BarcodeDetector;
      const detector = Detector ? new Detector({ formats: ["qr_code"] }) : null;
      // Sem BarcodeDetector (WebView do APK): jsQR sobre frames do vídeo.
      const jsQR = detector ? null : (await import("jsqr")).default;
      const canvas = document.createElement("canvas");

      let alive = true;
      let accepted = false;
      scanStopRef.current = () => {
        alive = false;
        stream.getTracks().forEach((t) => t.stop());
        if (video.srcObject === stream) video.srcObject = null;
      };

      // Coordenadas do frame -> % do vídeo mostrado (object-cover corta).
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
        } catch { ok = false; }
        setQrBox({ ...box, ok });
        if (!ok || accepted) {
          if (!ok) setNfcMsg("Esse QR não é de sincronização Sar Scan — aponta ao QR do outro dispositivo.");
          return;
        }
        accepted = true;
        try { navigator.vibrate?.(80); } catch { /* sem vibração */ }
        // Mostra o quadrado mapeado um instante e liga sozinho.
        setTimeout(() => {
          if (!alive) return;
          stopScan();
          start("receive", raw);
        }, 450);
      };

      const tick = async () => {
        if (!alive || accepted) return;
        try {
          if (video.readyState >= 2 && video.videoWidth > 0) {
            if (detector) {
              const found = await detector.detect(video).catch(() => []);
              const f = found[0];
              if (f?.rawValue) {
                const bb = f.boundingBox;
                onFound(f.rawValue, bb ? toBox(bb.x, bb.y, bb.width, bb.height) : { x: 25, y: 25, w: 50, h: 50 });
              } else setQrBox(null);
            } else if (jsQR) {
              const scale = Math.min(1, 640 / video.videoWidth);
              canvas.width = Math.round(video.videoWidth * scale);
              canvas.height = Math.round(video.videoHeight * scale);
              const ctx = canvas.getContext("2d", { willReadFrequently: true });
              if (ctx) {
                ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
                const img = ctx.getImageData(0, 0, canvas.width, canvas.height);
                const res = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
                if (res?.data) {
                  const l = res.location;
                  const xs = [l.topLeftCorner.x, l.topRightCorner.x, l.bottomLeftCorner.x, l.bottomRightCorner.x];
                  const ys = [l.topLeftCorner.y, l.topRightCorner.y, l.bottomLeftCorner.y, l.bottomRightCorner.y];
                  const minX = Math.min(...xs) / scale;
                  const minY = Math.min(...ys) / scale;
                  onFound(res.data, toBox(minX, minY, (Math.max(...xs) - Math.min(...xs)) / scale, (Math.max(...ys) - Math.min(...ys)) / scale));
                } else setQrBox(null);
              }
            }
          }
        } catch { /* frame seguinte */ }
        if (alive && !accepted) setTimeout(tick, 140);
      };
      void tick();
    } catch {
      setCamLive(false);
      setNfcMsg("Sem acesso à câmara — permite a câmara ou escreve o código de 6 letras/números.");
    } finally {
      scanStartingRef.current = false;
    }
  };

  // Entrar em Escanear = câmara aberta em tempo real, sem tocar em nada.
  useEffect(() => {
    if (mode === "receive" && !state) void scanQr();
    if (mode !== "receive") stopScan();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, state]);

  const tryNfc = async () => {
    // App instalada: NFC nativo já está armado/à escuta sozinho.
    if (isNativeApp()) {
      setNfcMsg(
        mode === "send"
          ? "NFC ativo neste telemóvel: aproxima o outro (com a app instalada, em qualquer aba da Comunidade) e ele liga sozinho. Se o outro estiver no navegador, lê este QR ou escreve o código."
          : "Aproxima este telemóvel do que está a mostrar o QR (app instalada) — liga sozinho, sem tocar em mais nada.",
      );
      return;
    }
    // Navegador a mostrar o QR: o browser NÃO emite NFC para outro
    // telemóvel (só escreve em etiquetas). Não fingir envio.
    if (mode === "send") {
      setNfcMsg(
        "No navegador o NFC não envia para outro telemóvel — só a app instalada emite. No outro dispositivo lê este QR ou escreve o código; ou abre a app instalada nos dois e aproxima.",
      );
      return;
    }
    // Navegador a receber: lê o NFC da app instalada a mostrar o QR.
    if (!nfcAvailable()) {
      setNfcMsg(
        "Este navegador não lê NFC. Lê o QR com a câmara ou escreve o código — a transferência é a mesma, direta e encriptada.",
      );
      return;
    }
    try {
      setNfcMsg("Aproxima este telemóvel do que está a mostrar o QR na app instalada…");
      await nfcRead((payload) => start("receive", payload));
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      setNfcMsg(
        name === "NotAllowedError"
          ? "NFC desligado ou sem permissão: ativa o NFC nas definições do telemóvel e tenta outra vez — ou lê o QR/escreve o código."
          : name === "NotSupportedError"
            ? "Este telemóvel/navegador não tem NFC utilizável aqui. Lê o QR ou escreve o código."
            : "Não consegui ler por NFC. Aproxima bem os dois telemóveis e tenta outra vez — ou lê o QR/escreve o código.",
      );
    }
  };

  // Portal em document.body: a camada de fundo ocupa a tela INTEIRA em
  // qualquer tamanho, sem corte — dentro da página, transform/elastic
  // dos contentores prendia o fixed e cortava a camada.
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
      className="fixed inset-0 z-[90] flex h-[100dvh] w-[100dvw] items-end justify-center sm:items-center"
      style={{ top: 0, left: 0, right: 0, bottom: 0 }}
      onClick={() => { if (state?.phase === "transferring") return; cleanup(); onClose(); }}
    >
      <div aria-hidden className="absolute inset-0 h-full w-full" />
      <motion.div
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: "100%", opacity: 0 }}
        drag="y"
        dragListener={false}
        dragControls={dragControls}
        dragConstraints={{ top: 0, bottom: 0 }} // teto: nunca sobe mais que a altura máxima atual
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
          aria-label="Arrastar para fechar"
          onPointerDown={(e) => { e.stopPropagation(); dragControls.start(e); }}
          className="mx-auto mb-2 flex h-6 w-full cursor-grab touch-none items-center justify-center active:cursor-grabbing"
        >
          <span className="h-1.5 w-12 rounded-full bg-black/20" />
        </div>
        <p className="mb-1 text-lg font-bold tracking-tight">Sincronizar dispositivos</p>
        <p className="mb-4 flex items-start gap-2 text-sm leading-snug text-black/55">
          <ShieldCheck className="mt-0.5 size-4 shrink-0 text-[#16a34a]" strokeWidth={1.8} />
          Direto entre os teus dois dispositivos, encriptado, sem guardar
          mensagens em nenhuma base de dados. Mesma conta nos dois e
          confirmação nos dois ecrãs.
        </p>

        {mode === "choose" && (
          <div className="space-y-2">
            <button
              onClick={() => start("send")}
              className="pressable w-full rounded-3xl bg-black px-5 py-4 text-left font-bold text-white"
            >
              Mostrar QR deste dispositivo
              <span className="block text-sm font-medium text-white/60">
                Mostra o QR para o outro escanear (ou aproxima por NFC)
              </span>
            </button>
            <button
              onClick={() => setMode("receive")}
              className="pressable w-full rounded-3xl bg-black/[0.05] px-5 py-4 text-left font-bold text-black"
            >
              Escanear QR neste dispositivo
              <span className="block text-sm font-medium text-black/50">
                Abre a câmara da app e lê o QR do outro
              </span>
            </button>
          </div>
        )}

        {mode === "send" && state?.phase === "waiting" && (
          <div className="text-center">
            {qr ? (
              <img src={qr} alt="Código QR de sincronização" className="mx-auto size-[240px] rounded-3xl" />
            ) : (
              <div className="mx-auto flex size-[240px] items-center justify-center rounded-3xl bg-black/[0.05]">
                <QrCode className="size-10 text-black/30" strokeWidth={1.4} />
              </div>
            )}
            <p className="mt-3 text-sm text-black/55">
              No outro dispositivo: pressiona 4 dedos na Comunidade → Escanear QR, e lê
              este QR ou escreve o código:
            </p>
            <p className="mt-1 text-3xl font-black tracking-[0.3em]">{state.code}</p>
            <button
              onClick={() => void tryNfc()}
              className="pressable mx-auto mt-4 flex items-center gap-2 rounded-full bg-black/[0.05] px-5 py-2.5 font-bold"
            >
              <Nfc className="size-5" strokeWidth={1.7} /> Aproximar (NFC)
            </button>
          </div>
        )}

        {mode === "receive" && !state && (
          <div className="space-y-3">
            <div className="relative overflow-hidden rounded-3xl bg-black">
              <video ref={videoRef} playsInline muted autoPlay className="aspect-square max-h-[42dvh] w-full object-cover" />
              {/* Quadrado guia; quando deteta, mapeia o QR exato */}
              {qrBox ? (
                <span
                  aria-hidden
                  className={`pointer-events-none absolute rounded-xl border-4 transition-all duration-150 ${qrBox.ok ? "border-[#22c55e] bg-[#22c55e]/15" : "border-amber-400 bg-amber-400/10"}`}
                  style={{ left: `${qrBox.x}%`, top: `${qrBox.y}%`, width: `${qrBox.w}%`, height: `${qrBox.h}%` }}
                />
              ) : (
                <span aria-hidden className="pointer-events-none absolute left-1/2 top-1/2 aspect-square w-[58%] -translate-x-1/2 -translate-y-1/2">
                  <span className="absolute left-0 top-0 size-8 rounded-tl-2xl border-l-4 border-t-4 border-white/90" />
                  <span className="absolute right-0 top-0 size-8 rounded-tr-2xl border-r-4 border-t-4 border-white/90" />
                  <span className="absolute bottom-0 left-0 size-8 rounded-bl-2xl border-b-4 border-l-4 border-white/90" />
                  <span className="absolute bottom-0 right-0 size-8 rounded-br-2xl border-b-4 border-r-4 border-white/90" />
                </span>
              )}
              <span className="absolute bottom-3 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-black/60 px-3 py-1 text-xs font-bold text-white">
                {qrBox?.ok ? "QR detetado — a ligar…" : camLive ? "Aponta ao QR do outro dispositivo" : "A abrir a câmara…"}
              </span>
            </div>
            {!camLive && (
              <button
                onClick={() => void scanQr()}
                className="pressable flex w-full items-center justify-center gap-2 rounded-full bg-black px-5 py-3 font-bold text-white"
              >
                <QrCode className="size-5 text-[#4ade80]" strokeWidth={1.7} /> Ler QR com a câmara
              </button>
            )}
            <button
              onClick={() => void tryNfc()}
              className="pressable flex w-full items-center justify-center gap-2 rounded-full bg-black/[0.05] px-5 py-3 font-bold"
            >
              <Nfc className="size-5" strokeWidth={1.7} /> Aproximar (NFC)
            </button>
            <div className="flex gap-2">
              <input
                value={codeInput}
                onChange={(e) => setCodeInput(e.target.value.toUpperCase())}
                placeholder="CÓDIGO"
                maxLength={6}
                className="min-w-0 flex-1 rounded-full bg-black/[0.05] px-5 py-3 text-center text-lg font-black tracking-[0.3em] outline-none placeholder:text-black/30"
              />
              <button
                onClick={() => start("receive", codeInput)}
                className="pressable shrink-0 rounded-full bg-black px-5 py-3 font-bold text-white"
              >
                Ligar
              </button>
            </div>
          </div>
        )}

        {state?.phase === "connecting" && (
          <p className="py-8 text-center font-semibold text-black/60">A ligar ao outro dispositivo…</p>
        )}

        {state?.phase === "confirm" && (
          <div className="text-center">
            <p className="text-sm text-black/55">
              Mesma conta verificada. Confirma com a tua digital ou
              palavra-passe — e que este código é igual nos dois:
            </p>
            <p className="my-3 text-4xl font-black tracking-[0.25em]">
              {state.sas.slice(0, 3)} {state.sas.slice(3)}
            </p>
            <button
              onClick={() => void (async () => {
                if (isNativeApp()) setNfcMsg("A pedir a tua digital ou palavra-passe…");
    const ok = await confirmWithDeviceCredential();
                if (ok === false) { setNfcMsg("Digital/palavra-passe não confirmada — sincronização não permitida."); return; }
                await syncRef.current?.confirm();
              })()}
              className="pressable mx-auto flex items-center gap-2 rounded-full bg-[#22c55e] px-6 py-3 font-bold text-white"
            >
              <Check className="size-5" strokeWidth={2} /> É igual — confirmar com digital
            </button>
            <p className="mt-2 text-xs text-black/45">
              Tem de confirmar nos dois dispositivos. Se o código diferir, fecha.
            </p>
          </div>
        )}

        {state?.phase === "transferring" && (
          <div className="py-8 text-center" aria-live="polite">
            <span className="mx-auto mb-4 flex size-16 animate-pulse items-center justify-center rounded-full bg-[#dcfce7]">
              <RefreshCw className="size-8 animate-spin text-[#166534]" strokeWidth={1.8} />
            </span>
            <p className="font-bold">A sincronizar os dois dispositivos…</p>
            <p className="mt-1 text-sm font-semibold text-black/60">
              {state.total ? Math.round((state.sent / state.total) * 100) : 0}% — não saias desta tela até terminar.
            </p>
            <div className="mx-auto mt-4 h-2 w-full max-w-[280px] overflow-hidden rounded-full bg-black/[0.07]">
              <div className="h-full rounded-full bg-[#22c55e] transition-all" style={{ width: `${state.total ? Math.round((state.sent / state.total) * 100) : 0}%` }} />
            </div>
          </div>
        )}

        {state?.phase === "done" && (
          <div className="py-4 text-center">
            <span className="mx-auto mb-3 flex size-14 items-center justify-center rounded-full bg-[#dcfce7]">
              <Check className="size-7 text-[#166534]" strokeWidth={2} />
            </span>
            <p className="font-bold">Sincronizado</p>
            <p className="text-sm text-black/55">
              {state.messages} mensagens · {state.conversations} conversas
            </p>
            <button
              onClick={() => { cleanup(); onClose(); }}
              className="pressable mt-4 rounded-full bg-black px-6 py-2.5 font-bold text-white"
            >
              Fechar
            </button>
          </div>
        )}

        {state?.phase === "error" && (
          <div className="py-4 text-center">
            <p className="font-semibold text-red-600">{state.message}</p>
            <button
              onClick={() => { cleanup(); setMode("choose"); setState(null); }}
              className="pressable mt-4 rounded-full bg-black px-6 py-2.5 font-bold text-white"
            >
              Tentar outra vez
            </button>
          </div>
        )}

        {nfcMsg && (
          <p className="mt-4 rounded-2xl bg-black/[0.05] px-4 py-3 text-sm leading-snug text-black/65">
            {nfcMsg}
          </p>
        )}
      </motion.div>
    </motion.div>,
    document.body,
  );
}

/**
 * Em QUALQUER aba da Comunidade (Zerox):
 * - 4 dedos pressionados: círculos a vibrar EXATAMENTE debaixo de cada
 *   dedo; após espera curta vibra e abre Mostrar/Escanear QR.
 * - NFC: aproximar de um dispositivo a mostrar QR liga sozinho
 *   (leitor nativo no APK; Web NFC onde existe).
 */
export function CommunitySyncGesture({ myId }: { myId: string }) {
  const [points, setPoints] = useState<{ x: number; y: number }[]>([]);
  const [open, setOpen] = useState(false);
  const [payload, setPayload] = useState<string | undefined>(undefined);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const openRef = useRef(false);
  openRef.current = open;

  useEffect(() => {
    if (!myId) return;
    let alive = true;
    // NFC automático mesmo SEM modal aberto: encostar deteta sozinho,
    // ondinhas+vibração, abre direto na permissão (digital/senha).
    const onNfcPayload = (pl: string) => {
      if (!alive) return;
      nfcTouchFeedback();
      setPayload(pl);
      setOpen(true);
    };
    // NFC nativo: fica à escuta enquanto estiver na Comunidade.
    void (async () => {
      while (alive) {
        // A mostrar o próprio QR (HCE armado): NÃO entrar em reader
        // mode, isso desligava a emulação e ninguém lia este telemóvel.
        if (isNfcArmed()) { await new Promise((r) => setTimeout(r, 1000)); continue; }
        const got = await nfcListenNative();
        if (!alive) break;
        if (!got) { await new Promise((r) => setTimeout(r, 2000)); continue; }
        onNfcPayload(got);
      }
    })();
    if (nfcAvailable()) {
      void nfcRead(onNfcPayload).catch(() => undefined);
    }
    const clear = () => {
      if (timer.current) clearTimeout(timer.current);
      timer.current = null;
      setPoints([]);
    };
    const onTouch = (e: TouchEvent) => {
      if (openRef.current) return;
      // 4 dedos SÓ nas páginas iniciais da Comunidade (Zerox): dentro de
      // conversa, seleção/perfil de utilizador ou detalhe, nunca abre.
      if (document.body.dataset.syncGestureOff === "1") { clear(); return; }
      const target = e.target as Element | null;
      if (target?.closest?.("[data-no-sync-gesture]")) { clear(); return; }
      if (e.touches.length === 4) {
        setPoints(Array.from(e.touches).map((t) => ({ x: t.clientX, y: t.clientY })));
        if (!timer.current) {
          timer.current = setTimeout(() => {
            timer.current = null;
            setPoints([]);
            try { navigator.vibrate?.(120); } catch { /* sem vibração */ }
            setPayload(undefined);
            setOpen(true);
          }, 900);
        }
      } else clear();
    };
    window.addEventListener("touchstart", onTouch, { passive: true });
    window.addEventListener("touchmove", onTouch, { passive: true });
    window.addEventListener("touchend", onTouch, { passive: true });
    window.addEventListener("touchcancel", clear, { passive: true });
    return () => {
      alive = false;
      void nfcStopNative();
      clear();
      window.removeEventListener("touchstart", onTouch);
      window.removeEventListener("touchmove", onTouch);
      window.removeEventListener("touchend", onTouch);
      window.removeEventListener("touchcancel", clear);
    };
  }, [myId]);

  return (
    <>
      {points.map((pt, i) => (
        <span
          key={i}
          aria-hidden
          className="pointer-events-none fixed z-[95] size-16 -translate-x-1/2 -translate-y-1/2 animate-ping rounded-full border-4 border-[#22c55e] bg-[#22c55e]/20"
          style={{ left: pt.x, top: pt.y }}
        />
      ))}
      <AnimatePresence>
        {open && (
          <SyncSheet myId={myId} initialPayload={payload} onClose={() => setOpen(false)} />
        )}
      </AnimatePresence>
    </>
  );
}
