// Botão + folha "Sincronizar" (Mensagens): transferir conversas locais
// para outro dispositivo da mesma conta, direto e encriptado, sem BD.
// Emparelhar por QR, código, ou NFC quando o sistema permite.
import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, Nfc, QrCode, RefreshCw, ShieldCheck, X } from "lucide-react";
import {
  DeviceSync,
  nfcAvailable,
  nfcRead,
  nfcWrite,
  type SyncState,
} from "@/lib/device-sync";

export function SyncButton({ myId, onDone }: { myId: string; onDone?: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        onClick={() => setOpen(true)}
        className="pressable flex shrink-0 items-center gap-1.5 rounded-full bg-black px-3.5 py-2 text-[13px] font-bold text-white"
      >
        <RefreshCw className="size-4 text-[#4ade80]" strokeWidth={1.8} />
        Sincronizar
      </button>
      <AnimatePresence>
        {open && (
          <SyncSheet myId={myId} onClose={() => setOpen(false)} onDone={onDone} />
        )}
      </AnimatePresence>
    </>
  );
}

function SyncSheet({
  myId,
  onClose,
  onDone,
}: {
  myId: string;
  onClose: () => void;
  onDone?: () => void;
}) {
  const [mode, setMode] = useState<"choose" | "send" | "receive">("choose");
  const [state, setState] = useState<SyncState | null>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [codeInput, setCodeInput] = useState("");
  const [nfcMsg, setNfcMsg] = useState<string | null>(null);
  const syncRef = useRef<DeviceSync | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const scanStopRef = useRef<(() => void) | null>(null);

  const cleanup = () => {
    syncRef.current?.destroy();
    syncRef.current = null;
    scanStopRef.current?.();
    scanStopRef.current = null;
  };
  useEffect(() => cleanup, []);

  const start = (m: "send" | "receive", code?: string) => {
    cleanup();
    setMode(m);
    setState(null);
    setQr(null);
    const sync = new DeviceSync(myId, m, (s) => {
      setState(s);
      if (s.phase === "waiting") {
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

  const scanQr = async () => {
    const Detector = (window as unknown as {
      BarcodeDetector?: new (o: { formats: string[] }) => {
        detect: (v: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
      };
    }).BarcodeDetector;
    if (!Detector || !navigator.mediaDevices?.getUserMedia) {
      setNfcMsg("Este dispositivo não lê QR aqui — escreve o código de 6 letras/números.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment" },
      });
      const video = videoRef.current;
      if (!video) return;
      video.srcObject = stream;
      await video.play();
      const detector = new Detector({ formats: ["qr_code"] });
      let alive = true;
      scanStopRef.current = () => {
        alive = false;
        stream.getTracks().forEach((t) => t.stop());
      };
      const tick = async () => {
        if (!alive) return;
        const found = await detector.detect(video).catch(() => []);
        if (found[0]?.rawValue) {
          scanStopRef.current?.();
          start("receive", found[0].rawValue);
          return;
        }
        setTimeout(tick, 300);
      };
      void tick();
    } catch {
      setNfcMsg("Sem acesso à câmara — escreve o código de 6 letras/números.");
    }
  };

  const tryNfc = async () => {
    if (!nfcAvailable()) {
      setNfcMsg(
        "NFC não está disponível aqui (a app instalada não expõe NFC ao ecrã). Usa o QR ou o código — a transferência é a mesma, direta e encriptada.",
      );
      return;
    }
    try {
      if (mode === "send" && state?.phase === "waiting") {
        setNfcMsg("Aproxima os dois telemóveis…");
        await nfcWrite(state.payload);
        setNfcMsg("Enviado por NFC. Confirma no outro dispositivo.");
      } else {
        setNfcMsg("Aproxima os dois telemóveis…");
        await nfcRead((payload) => start("receive", payload));
      }
    } catch {
      setNfcMsg("NFC falhou — usa o QR ou o código.");
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      className="fixed inset-0 z-[90] flex items-end justify-center bg-black/50 sm:items-center"
      onClick={() => { cleanup(); onClose(); }}
    >
      <motion.div
        initial={{ y: 40, opacity: 0 }}
        animate={{ y: 0, opacity: 1 }}
        exit={{ y: 40, opacity: 0 }}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[88dvh] w-full max-w-[440px] overflow-y-auto rounded-t-[28px] bg-white p-5 text-black sm:rounded-[28px]"
      >
        <div className="mb-1 flex items-center justify-between">
          <p className="text-lg font-bold tracking-tight">Sincronizar dispositivos</p>
          <button
            aria-label="Fechar"
            onClick={() => { cleanup(); onClose(); }}
            className="pressable flex size-9 items-center justify-center rounded-full bg-black/[0.05]"
          >
            <X className="size-5" strokeWidth={1.7} />
          </button>
        </div>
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
              Enviar deste dispositivo
              <span className="block text-sm font-medium text-white/60">
                Este tem as mensagens; mostra QR/código
              </span>
            </button>
            <button
              onClick={() => setMode("receive")}
              className="pressable w-full rounded-3xl bg-black/[0.05] px-5 py-4 text-left font-bold text-black"
            >
              Receber neste dispositivo
              <span className="block text-sm font-medium text-black/50">
                Lê o QR, aproxima (NFC) ou escreve o código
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
              No outro dispositivo: Mensagens → Sincronizar → Receber, e lê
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
            <video ref={videoRef} playsInline muted className="w-full rounded-3xl bg-black/[0.05]" />
            <button
              onClick={() => void scanQr()}
              className="pressable flex w-full items-center justify-center gap-2 rounded-full bg-black px-5 py-3 font-bold text-white"
            >
              <QrCode className="size-5 text-[#4ade80]" strokeWidth={1.7} /> Ler QR com a câmara
            </button>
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
              Confirma que este código é igual nos dois dispositivos:
            </p>
            <p className="my-3 text-4xl font-black tracking-[0.25em]">
              {state.sas.slice(0, 3)} {state.sas.slice(3)}
            </p>
            <button
              onClick={() => void syncRef.current?.confirm()}
              className="pressable mx-auto flex items-center gap-2 rounded-full bg-[#22c55e] px-6 py-3 font-bold text-white"
            >
              <Check className="size-5" strokeWidth={2} /> É igual — permitir
            </button>
            <p className="mt-2 text-xs text-black/45">
              Tem de confirmar nos dois dispositivos. Se o código diferir, fecha.
            </p>
          </div>
        )}

        {state?.phase === "transferring" && (
          <p className="py-8 text-center font-semibold text-black/60">
            A transferir… {state.total ? Math.round((state.sent / state.total) * 100) : 0}%
          </p>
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
    </motion.div>
  );
}
