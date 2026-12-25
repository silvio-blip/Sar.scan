import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useState, useRef, useEffect } from "react";
import { useAuth } from "@/lib/auth-context";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { toast } from "sonner";
import {
  REFERENCE_OBJECTS,
  ReferenceObjectType,
  HandCalibrationData,
  getSavedHandCalibration,
  saveHandCalibration,
  clearHandCalibration,
} from "@/lib/hand-calibration";
import {
  Camera,
  CheckCircle2,
  AlertCircle,
  HelpCircle,
  Sparkles,
  ArrowLeft,
  RotateCcw,
  Ruler,
  Info,
  ChevronRight,
  ShieldCheck,
  Check,
  RefreshCw,
  Upload,
  AlertTriangle,
  Lightbulb,
  XCircle,
  Coins,
  CreditCard,
  Grid,
} from "lucide-react";
import { motion, AnimatePresence } from "framer-motion";
import { QueueStatusCard, type QueueState } from "@/components/queue-status-card";
import { submitToScanQueue } from "@/lib/scan-queue-client";
import { getApiUrl } from "@/lib/utils";
import { optimizeImageForUpload } from "@/lib/image-optimizer";
import { safeFetchJson } from "@/lib/safe-fetch";
import { apiAuthHeaders } from "@/lib/api-auth";
import { useTranslation } from "@/lib/strings";

export interface CalibrationErrorInfo {
  titulo: string;
  motivo?: string;
  mensagem: string;
  dica?: string;
  imagemUrl?: string | null;
}

export const Route = createFileRoute("/_app/perfil/calibracao-mao")({
  component: CalibracaoMaoPage,
});

export function CalibracaoMaoPage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t } = useTranslation();

  const [savedCalibration, setSavedCalibration] = useState<HandCalibrationData | null>(() =>
    getSavedHandCalibration(),
  );

  const [selectedReference, setSelectedReference] = useState<ReferenceObjectType>("card");
  const [activeTab, setActiveTab] = useState<"cards" | "coins" | "all">("cards");
  const [step, setStep] = useState<
    "intro" | "select_object" | "camera" | "analyzing" | "result" | "error"
  >(() => (savedCalibration ? "result" : "intro"));

  const [cameraStream, setCameraStream] = useState<MediaStream | null>(null);
  const [capturedImage, setCapturedImage] = useState<string | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [queueState, setQueueState] = useState<QueueState | null>(null);
  const [errorInfo, setErrorInfo] = useState<CalibrationErrorInfo | null>(null);
  const [calibrationResult, setCalibrationResult] = useState<{
    comprimento_cm: number;
    largura_palma_cm: number;
    largura_indicador_cm?: number;
    confianca_percentual?: number;
    objeto_detectado?: string;
    mensagem?: string;
    dicas?: string[];
  } | null>(null);

  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Stop camera when unmounting
  useEffect(() => {
    return () => {
      if (cameraStream) {
        cameraStream.getTracks().forEach((track) => track.stop());
      }
    };
  }, [cameraStream]);

  // Attach stream to video element
  useEffect(() => {
    if (step === "camera" && videoRef.current && cameraStream) {
      videoRef.current.srcObject = cameraStream;
      videoRef.current.play().catch(() => {});
    }
  }, [step, cameraStream]);

  const startCamera = async () => {
    try {
      if (cameraStream) {
        cameraStream.getTracks().forEach((track) => track.stop());
      }

      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: { ideal: "environment" },
          width: { ideal: 1280, max: 1920 },
          height: { ideal: 720, max: 1080 },
          frameRate: { ideal: 30, max: 30 },
        },
        audio: false,
      });

      setCameraStream(stream);
      setStep("camera");
    } catch (err: any) {
      console.warn("Erro ao acessar câmera frontal/traseira:", err);
      toast.info("Acesso à câmera não disponível diretamente. Pode carregar uma foto da galeria.");
      if (fileInputRef.current) {
        fileInputRef.current.click();
      }
    }
  };

  const stopCamera = () => {
    if (cameraStream) {
      cameraStream.getTracks().forEach((t) => t.stop());
      setCameraStream(null);
    }
  };

  const takePhoto = () => {
    if (!videoRef.current) return;
    const video = videoRef.current;
    const canvas = canvasRef.current || document.createElement("canvas");
    canvas.width = video.videoWidth || 1280;
    canvas.height = video.videoHeight || 720;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;

    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    const dataUrl = canvas.toDataURL("image/jpeg", 0.85);
    setCapturedImage(dataUrl);
    stopCamera();
    processCalibrationImage(dataUrl);
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const optimized = await optimizeImageForUpload(file, {
        maxWidth: 1280,
        maxHeight: 1280,
        quality: 0.82,
      });
      setCapturedImage(optimized);
      stopCamera();
      processCalibrationImage(optimized);
    } catch {
      toast.error("Erro ao carregar a imagem da galeria.");
    }
  };

  const processCalibrationImage = async (base64Image: string) => {
    setStep("analyzing");
    setAnalyzing(true);

    try {
      const optimizedImage = await optimizeImageForUpload(base64Image, {
        maxWidth: 1280,
        maxHeight: 1280,
        quality: 0.82,
      });

      let data: any = null;
      try {
        data = await submitToScanQueue({
          type: "calibrate_hand",
          payload: {
            base64Data: optimizedImage,
            reference_type: selectedReference,
          },
          userId: user?.id,
          onQueueUpdate: (qs) => setQueueState(qs),
        });
      } catch (queueErr: any) {
        console.warn("[Calibracao] Erro na fila, tentando requisição direta segura:", queueErr);
        const fallbackRes = await safeFetchJson<any>(getApiUrl("/api/calibrate-hand"), {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(await apiAuthHeaders()) },
          body: JSON.stringify({
            base64Data: optimizedImage,
            reference_type: selectedReference,
            user_id: user?.id,
          }),
        });

        if (fallbackRes.ok && fallbackRes.data) {
          data = fallbackRes.data;
        } else {
          throw new Error(fallbackRes.error || queueErr?.message || "Falha na análise da imagem.");
        }
      }

      if (!data || !data.sucesso) {
        const errorMsg = data?.erro || t("calibration.analysisReasonDesc");
        setErrorInfo({
          titulo: data?.titulo_erro || t("calibration.errorTitle"),
          motivo: data?.motivo_falha || "objeto_ou_mao_ausente",
          mensagem: errorMsg,
          dica: data?.dica_correcao || t("calibration.howToResolveDesc"),
          imagemUrl: optimizedImage || base64Image,
        });
        setStep("error");
        return;
      }

      const result = {
        comprimento_cm: Number(data.comprimento_cm || 18.5),
        largura_palma_cm: Number(data.largura_palma_cm || 8.2),
        largura_indicador_cm: data.largura_indicador_cm
          ? Number(data.largura_indicador_cm)
          : undefined,
        confianca_percentual: Number(data.confianca_percentual || 95),
        objeto_detectado: data.objeto_detectado,
        mensagem: data.mensagem,
        dicas: data.dicas,
      };

      setErrorInfo(null);
      setCalibrationResult(result);

      const newCalibration: HandCalibrationData = {
        userId: user?.id,
        comprimento_cm: result.comprimento_cm,
        largura_palma_cm: result.largura_palma_cm,
        largura_indicador_cm: result.largura_indicador_cm,
        objeto_referencia: selectedReference,
        calibrado_em: new Date().toISOString(),
        confianca_percentual: result.confianca_percentual,
      };

      await saveHandCalibration(newCalibration, user?.id);
      setSavedCalibration(newCalibration);
      setStep("result");
      toast.success(t("calibration.scaleCalibrated"));
    } catch (err: any) {
      console.error("Erro na calibração:", err);
      setErrorInfo({
        titulo: t("calibration.errorTitle"),
        motivo: "falha_processamento",
        mensagem: err.message || t("calibration.analysisReasonDesc"),
        dica: t("calibration.howToResolveDesc"),
        imagemUrl: base64Image,
      });
      setStep("error");
    } finally {
      setAnalyzing(false);
      setQueueState(null);
    }
  };

  const handleRetrySameObject = () => {
    setErrorInfo(null);
    startCamera();
  };

  const handleSelectDifferentObject = () => {
    setErrorInfo(null);
    setCapturedImage(null);
    setStep("select_object");
  };

  const handleRecalibrate = () => {
    setCalibrationResult(null);
    setCapturedImage(null);
    setStep("select_object");
  };

  const handleRemoveCalibration = () => {
    clearHandCalibration();
    setSavedCalibration(null);
    setCalibrationResult(null);
    toast.info("Calibração removida.");
    setStep("intro");
  };

  const getObjectInfo = (id: ReferenceObjectType) => {
    switch (id) {
      case "card":
        return {
          label: t("calibration.creditCard"),
          desc: t("calibration.creditCardDesc"),
        };
      case "coin_2eur":
        return {
          label: t("calibration.coin2eur"),
          desc: t("calibration.coin2eurDesc"),
        };
      case "coin_1real":
        return {
          label: t("calibration.coin1real"),
          desc: t("calibration.coin1realDesc"),
        };
      case "coin_1eur":
        return {
          label: t("calibration.coin1eur"),
          desc: t("calibration.coin1eurDesc"),
        };
      case "bottle_cap":
        return {
          label: t("calibration.bottleCap"),
          desc: t("calibration.bottleCapDesc"),
        };
      case "ruler":
        return {
          label: t("calibration.ruler"),
          desc: t("calibration.rulerDesc"),
        };
      default:
        return {
          label: t("calibration.creditCard"),
          desc: t("calibration.creditCardDesc"),
        };
    }
  };

  const currentObjInfo = getObjectInfo(selectedReference);
  const currentReferenceObj = REFERENCE_OBJECTS.find((o) => o.id === selectedReference);

  // Filter objects by active tab
  const filteredObjects = REFERENCE_OBJECTS.filter((obj) => {
    if (activeTab === "cards") {
      return obj.id === "card" || obj.id === "ruler";
    }
    if (activeTab === "coins") {
      return (
        obj.id === "coin_2eur" ||
        obj.id === "coin_1real" ||
        obj.id === "coin_1eur" ||
        obj.id === "bottle_cap"
      );
    }
    return true;
  });

  return (
    <div className="space-y-6 pb-4">
      {/* Header com Voltar */}
      <header className="space-y-4 pt-1">
        <button
          onClick={() => navigate({ to: "/perfil" })}
          className="glass-pill pressable flex size-11 items-center justify-center text-neutral-900"
        >
          <ArrowLeft className="size-5" />
        </button>
        <div className="space-y-1.5">
          <h1 className="ios-large-title flex items-center gap-2.5 text-neutral-900">
            {t("calibration.title")}
            <Sparkles className="size-6 shrink-0 text-primary" />
          </h1>
          <p className="text-sm leading-relaxed text-black/55">{t("calibration.subtitle")}</p>
        </div>
      </header>

      <input
        ref={fileInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        className="hidden"
        onChange={handleFileUpload}
      />

      {/* RENDERIZAÇÃO DOS PASSOS */}
      <AnimatePresence mode="wait">
        {/* PASSO 1: INTRODUÇÃO */}
        {step === "intro" && (
          <motion.div
            key="intro"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="space-y-4"
          >
            <Card className="glass-card space-y-6 p-6 text-neutral-900">
              <div className="mx-auto flex size-16 items-center justify-center rounded-[20px] bg-neutral-100 text-neutral-900">
                <Ruler className="size-8" />
              </div>

              <div className="space-y-2 text-center">
                <h2 className="ios-title text-neutral-900">
                  {t("calibration.howItWorks")}
                </h2>
                <p className="text-sm leading-relaxed text-black/55">
                  {t("calibration.howItWorksDesc")}
                </p>
              </div>

              <div className="divide-y divide-black/[0.06] rounded-[20px] border border-black/[0.05] bg-black/[0.02] px-4">
                <div className="flex items-start gap-3.5 py-4">
                  <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-[13px] font-bold text-white">
                    1
                  </div>
                  <div className="min-w-0">
                    <span className="block text-sm font-semibold text-neutral-900">
                      {t("calibration.step1Title")}
                    </span>
                    <p className="mt-0.5 text-[13px] leading-relaxed text-black/55">{t("calibration.step1Desc")}</p>
                  </div>
                </div>

                <div className="flex items-start gap-3.5 py-4">
                  <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-[13px] font-bold text-white">
                    2
                  </div>
                  <div className="min-w-0">
                    <span className="block text-sm font-semibold text-neutral-900">
                      {t("calibration.step2Title")}
                    </span>
                    <p className="mt-0.5 text-[13px] leading-relaxed text-black/55">{t("calibration.step2Desc")}</p>
                  </div>
                </div>

                <div className="flex items-start gap-3.5 py-4">
                  <div className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-full bg-neutral-900 text-[13px] font-bold text-white">
                    3
                  </div>
                  <div className="min-w-0">
                    <span className="block text-sm font-semibold text-neutral-900">
                      {t("calibration.step3Title")}
                    </span>
                    <p className="mt-0.5 text-[13px] leading-relaxed text-black/55">{t("calibration.step3Desc")}</p>
                  </div>
                </div>
              </div>

              <Button
                onClick={() => setStep("select_object")}
                className="pressable h-[54px] w-full rounded-full bg-primary text-[15px] font-semibold text-primary-foreground shadow-[0_14px_30px_-12px_oklch(0.36_0.05_135/0.55)] hover:bg-primary/90"
              >
                {t("calibration.startCalibration")} <ChevronRight className="size-4" />
              </Button>
            </Card>
          </motion.div>
        )}

        {/* PASSO 2: ESCOLHER OBJETO DE REFERÊNCIA */}
        {step === "select_object" && (
          <motion.div
            key="select_object"
            initial={{ opacity: 0, y: 10 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -10 }}
            className="space-y-4"
          >
            <div className="space-y-1.5">
              <h2 className="ios-title text-neutral-900">
                {t("calibration.selectObject")}
              </h2>
              <p className="text-sm leading-relaxed text-black/55">
                {t("calibration.selectObjectDesc")}
              </p>
            </div>

            {/* Responsive Category Tabs */}
            <div className="glass-pill grid grid-cols-3 gap-1 p-1">
              <button
                type="button"
                onClick={() => setActiveTab("cards")}
                className={`pressable flex h-10 items-center justify-center gap-1.5 rounded-full px-2 text-[13px] font-semibold transition-colors ${
                  activeTab === "cards"
                    ? "bg-white text-neutral-900 shadow-sm"
                    : "text-black/55 hover:text-neutral-900"
                }`}
              >
                <CreditCard className="size-3.5 shrink-0" />
                <span className="truncate">{t("calibration.tabCards")}</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("coins")}
                className={`pressable flex h-10 items-center justify-center gap-1.5 rounded-full px-2 text-[13px] font-semibold transition-colors ${
                  activeTab === "coins"
                    ? "bg-white text-neutral-900 shadow-sm"
                    : "text-black/55 hover:text-neutral-900"
                }`}
              >
                <Coins className="size-3.5 shrink-0" />
                <span className="truncate">{t("calibration.tabCoins")}</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveTab("all")}
                className={`pressable flex h-10 items-center justify-center gap-1.5 rounded-full px-2 text-[13px] font-semibold transition-colors ${
                  activeTab === "all"
                    ? "bg-white text-neutral-900 shadow-sm"
                    : "text-black/55 hover:text-neutral-900"
                }`}
              >
                <Grid className="size-3.5 shrink-0" />
                <span className="truncate">{t("calibration.tabAll")}</span>
              </button>
            </div>

            {/* List of Reference Objects */}
            <div className="glass-card divide-y divide-black/[0.06] overflow-hidden">
              {filteredObjects.map((obj) => {
                const isSelected = selectedReference === obj.id;
                const info = getObjectInfo(obj.id);

                return (
                  <div
                    key={obj.id}
                    onClick={() => setSelectedReference(obj.id)}
                    className={`flex cursor-pointer items-center gap-3.5 p-4 transition-colors ${
                      isSelected ? "bg-primary/[0.07]" : "hover:bg-white/60"
                    }`}
                  >
                    <div className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-neutral-100 text-[22px]">
                      {obj.emoji}
                    </div>

                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between gap-1">
                        <span className="truncate text-[15px] font-semibold text-neutral-900">
                          {info.label}
                        </span>
                        <div
                          className={`flex size-6 shrink-0 items-center justify-center rounded-full transition-colors ${
                            isSelected
                              ? "bg-primary text-primary-foreground"
                              : "border-2 border-black/15 text-transparent"
                          }`}
                        >
                          <Check className="size-3.5" strokeWidth={3} />
                        </div>
                      </div>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-black/55">
                        {info.desc}
                      </p>
                      <span className="mt-1.5 inline-block rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-semibold text-primary">
                        {obj.realSizeDescription}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="flex items-start gap-3 rounded-[20px] border border-black/[0.05] bg-black/[0.03] p-4 text-[13px] leading-relaxed text-neutral-900/85">
              <Info className="mt-0.5 size-4 shrink-0 text-primary" />
              <span>
                <strong>{t("calibration.photoTip")}</strong> {t("calibration.photoTipDesc")} (
                {currentObjInfo.label})
              </span>
            </div>

            <div className="flex gap-2.5 pt-1">
              <Button
                variant="outline"
                onClick={() => setStep(savedCalibration ? "result" : "intro")}
                className="pressable h-12 flex-1 rounded-full border-black/[0.08] bg-white/70 text-sm font-semibold text-neutral-900 hover:bg-white hover:text-neutral-900"
              >
                {t("common.back")}
              </Button>
              <Button
                onClick={startCamera}
                className="pressable h-12 flex-[2] rounded-full bg-primary text-sm font-semibold text-primary-foreground shadow-[0_14px_30px_-12px_oklch(0.36_0.05_135/0.55)] hover:bg-primary/90"
              >
                <Camera className="size-4" /> {t("calibration.openCamera")}
              </Button>
            </div>

            <div className="text-center pt-1">
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="text-sm font-medium text-primary transition-colors hover:text-primary/80"
              >
                {t("calibration.orUpload")}
              </button>
            </div>
          </motion.div>
        )}

        {/* PASSO 3: CÂMERA AO VIVO */}
        {step === "camera" && (
          <motion.div
            key="camera"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            className="space-y-4"
          >
            <div className="relative aspect-[3/4] w-full overflow-hidden rounded-[32px] border border-black/10 bg-black shadow-2xl">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="w-full h-full object-cover"
              />

              {/* Grid / Overlay Guia */}
              <div className="absolute inset-0 pointer-events-none flex flex-col justify-between p-4 sm:p-5">
                <div className="rounded-full border border-white/10 bg-black/55 px-4 py-2.5 text-center text-[13px] font-medium text-white backdrop-blur-xl">
                  {t("calibration.cameraGuide")}
                </div>

                {/* Linhas guias visuais */}
                <div className="my-3 flex flex-1 items-center justify-around rounded-[24px] border-2 border-dashed border-white/25 p-3">
                  <div className="flex h-full w-1/2 items-center justify-center rounded-[18px] border border-white/20 text-xs font-semibold text-white/70">
                    🖐️ {t("calibration.handGuide")}
                  </div>
                  <div className="flex h-1/2 w-1/3 items-center justify-center rounded-[18px] border border-white/40 bg-black/40 p-1 text-center text-[11px] font-semibold text-white">
                    {currentReferenceObj?.emoji} {currentObjInfo.label}
                  </div>
                </div>

                <div className="flex items-center justify-between gap-3">
                  <Button
                    variant="outline"
                    onClick={() => {
                      stopCamera();
                      setStep("select_object");
                    }}
                    className="pointer-events-auto h-11 rounded-full border-white/15 bg-black/55 px-4 text-[13px] font-semibold text-white backdrop-blur-xl hover:bg-black/70 hover:text-white"
                  >
                    {t("common.cancel")}
                  </Button>

                  <button
                    onClick={takePhoto}
                    className="pointer-events-auto flex size-[72px] items-center justify-center rounded-full border-4 border-white bg-black/20 shadow-xl backdrop-blur-sm transition-transform active:scale-90"
                  >
                    <div className="size-[54px] rounded-full bg-white" />
                  </button>

                  <Button
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                    className="pointer-events-auto h-11 rounded-full border-white/15 bg-black/55 px-4 text-[13px] font-semibold text-white backdrop-blur-xl hover:bg-black/70 hover:text-white"
                  >
                    <Upload className="size-4" />
                  </Button>
                </div>
              </div>
            </div>
          </motion.div>
        )}

        {/* PASSO 4: ANALISANDO COM VISÃO COMPUTACIONAL */}
        {step === "analyzing" && (
          <motion.div
            key="analyzing"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="mx-auto max-w-sm space-y-6 py-10 text-center"
          >
            {queueState ? (
              <QueueStatusCard
                queueState={queueState}
                title={t("calibration.calculating")}
                subtitle={t("calibration.subtitle")}
              />
            ) : (
              <div className="relative mx-auto flex size-24 items-center justify-center">
                <div className="absolute inset-0 rounded-full border-4 border-primary/20 border-t-primary animate-spin" />
                <Ruler className="size-10 animate-pulse text-primary" />
              </div>
            )}

            <div className="space-y-1.5">
              <h2 className="ios-title text-neutral-900">
                {t("calibration.calculating")}
              </h2>
              <p className="mx-auto max-w-xs text-sm leading-relaxed text-black/55">
                {t("calibration.calculatingDesc")}
              </p>
            </div>

            {capturedImage && (
              <div className="mx-auto size-32 overflow-hidden rounded-[24px] border border-black/10 shadow-lg">
                <img src={capturedImage} alt="Amostra" className="w-full h-full object-cover" />
              </div>
            )}
          </motion.div>
        )}

        {/* PASSO 5: RESULTADO DA CALIBRAÇÃO */}
        {step === "result" && (
          <motion.div
            key="result"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            className="space-y-4"
          >
            {/* Cartão de Identidade Biométrica */}
            <Card className="glass-card space-y-5 p-6 text-neutral-900">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-primary/10 text-primary">
                    <ShieldCheck className="size-6" />
                  </div>
                  <div className="min-w-0">
                    <span className="inline-block rounded-full bg-primary/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-primary">
                      {t("calibration.profileActive")}
                    </span>
                    <h3 className="mt-1 truncate text-[17px] font-bold tracking-tight text-neutral-900">
                      {t("calibration.scaleCalibrated")}
                    </h3>
                  </div>
                </div>

                <div className="text-right shrink-0">
                  <span className="block text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                    {t("calibration.accuracy")}
                  </span>
                  <div className="mt-0.5 text-sm font-bold text-primary">
                    {calibrationResult?.confianca_percentual ||
                      savedCalibration?.confianca_percentual ||
                      96}
                    %
                  </div>
                </div>
              </div>

              {/* Grid de Medidas */}
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1 rounded-[20px] border border-black/[0.05] bg-black/[0.03] p-4">
                  <span className="flex items-center gap-1 truncate text-xs font-medium text-black/55">
                    <Ruler className="size-3 text-primary shrink-0" /> {t("calibration.handLength")}
                  </span>
                  <div className="text-[26px] font-extrabold leading-tight tracking-tight text-neutral-900">
                    {calibrationResult?.comprimento_cm || savedCalibration?.comprimento_cm || 18.5}
                    <span className="ml-1 text-sm font-medium text-black/55">cm</span>
                  </div>
                  <span className="block text-[11px] leading-relaxed text-black/45">
                    {t("calibration.wristToMiddleFinger")}
                  </span>
                </div>

                <div className="space-y-1 rounded-[20px] border border-black/[0.05] bg-black/[0.03] p-4">
                  <span className="flex items-center gap-1 truncate text-xs font-medium text-black/55">
                    🖐️ {t("calibration.palmWidth")}
                  </span>
                  <div className="text-[26px] font-extrabold leading-tight tracking-tight text-neutral-900">
                    {calibrationResult?.largura_palma_cm ||
                      savedCalibration?.largura_palma_cm ||
                      8.2}
                    <span className="ml-1 text-sm font-medium text-black/55">cm</span>
                  </div>
                  <span className="block text-[11px] leading-relaxed text-black/45">
                    {t("calibration.palmTransversal")}
                  </span>
                </div>
              </div>

              {/* Mensagem e Dicas */}
              <div className="space-y-1.5 rounded-[20px] border border-primary/15 bg-primary/[0.06] p-4">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-primary">
                  <Sparkles className="size-3.5 shrink-0" /> {t("calibration.howToUseDaily")}
                </div>
                <p className="text-[13px] leading-relaxed text-black/55">
                  {t("calibration.howToUseDailyDesc", {
                    length: String(
                      calibrationResult?.comprimento_cm || savedCalibration?.comprimento_cm || 18.5,
                    ),
                  })}
                </p>
              </div>

              {/* Ações */}
              <div className="space-y-2 pt-1">
                <Button
                  onClick={() => navigate({ to: "/scanner" })}
                  className="pressable h-[54px] w-full rounded-full bg-primary text-[15px] font-semibold text-primary-foreground shadow-[0_14px_30px_-12px_oklch(0.36_0.05_135/0.55)] hover:bg-primary/90"
                >
                  <Camera className="size-4" /> {t("calibration.goToScanner")}
                </Button>

                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    onClick={handleRecalibrate}
                    className="pressable h-12 flex-1 rounded-full border-black/[0.08] bg-white/70 text-sm font-semibold text-neutral-900 hover:bg-white hover:text-neutral-900"
                  >
                    <RotateCcw className="size-3.5" /> {t("calibration.recalibrate")}
                  </Button>

                  <Button
                    variant="ghost"
                    onClick={handleRemoveCalibration}
                    className="pressable h-12 rounded-full px-5 text-sm font-semibold text-destructive hover:bg-destructive/[0.07] hover:text-destructive"
                  >
                    {t("common.delete")}
                  </Button>
                </div>
              </div>
            </Card>
          </motion.div>
        )}

        {/* PASSO 6: TRATAMENTO DE ERRO E DIAGNÓSTICO DETALHADO */}
        {step === "error" && (
          <motion.div
            key="error"
            initial={{ opacity: 0, scale: 0.98 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.98 }}
            className="space-y-4"
          >
            <Card className="glass-card space-y-5 p-6 text-neutral-900 [outline:1px_solid_oklch(0.58_0.15_25/0.3)]">
              {/* Cabeçalho do Erro */}
              <div className="flex items-start gap-3">
                <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-destructive/10 text-destructive">
                  <AlertTriangle className="size-5" />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="mb-1 inline-flex items-center gap-1 rounded-full bg-destructive/10 px-2.5 py-1 text-[11px] font-bold uppercase tracking-wide text-destructive">
                    <XCircle className="size-3" /> {t("calibration.errorTitle")}
                  </div>
                  <h3 className="truncate text-[17px] font-bold tracking-tight text-neutral-900">
                    {errorInfo?.titulo || t("calibration.errorTitle")}
                  </h3>
                </div>
              </div>

              {/* Foto enviada com Badge */}
              {errorInfo?.imagemUrl && (
                <div className="relative flex aspect-[16/9] max-h-40 items-center justify-center overflow-hidden rounded-[20px] border border-black/10 bg-black/40">
                  <img
                    src={errorInfo.imagemUrl}
                    alt="Foto enviada"
                    className="w-full h-full object-cover opacity-80"
                  />
                  <div className="absolute inset-x-0 bottom-0 flex items-end p-2.5">
                    <span className="text-[10px] sm:text-[11px] font-bold text-white flex items-center gap-1.5 bg-black/60 backdrop-blur-md px-2 py-0.5 rounded-lg border border-white/10">
                      <Camera className="size-3 text-destructive" />{" "}
                      {t("calibration.analyzedPhoto")}
                    </span>
                  </div>
                </div>
              )}

              {/* Explicação Clara do Motivo */}
              <div className="space-y-1.5 rounded-[20px] border border-destructive/15 bg-destructive/[0.05] p-4">
                <span className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.08em] text-destructive">
                  <AlertCircle className="size-3.5" /> {t("calibration.analysisReason")}
                </span>
                <p className="text-sm font-medium leading-relaxed text-neutral-900/90">
                  {errorInfo?.mensagem || t("calibration.analysisReasonDesc")}
                </p>
              </div>

              {/* Dicas e Ação Corretiva */}
              <div className="space-y-1.5 rounded-[20px] border border-black/[0.05] bg-black/[0.03] p-4">
                <div className="flex items-center gap-1.5 text-sm font-semibold text-neutral-900">
                  <Lightbulb className="size-4 shrink-0 text-primary" /> {t("calibration.howToResolve")}
                </div>

                <p className="text-[13px] leading-relaxed text-black/55">
                  {errorInfo?.dica || t("calibration.howToResolveDesc")}
                </p>
              </div>

              {/* Botões de Ação */}
              <div className="space-y-2 pt-1">
                <Button
                  onClick={handleRetrySameObject}
                  className="pressable h-[54px] w-full rounded-full bg-primary text-[15px] font-semibold text-primary-foreground shadow-[0_14px_30px_-12px_oklch(0.36_0.05_135/0.55)] hover:bg-primary/90"
                >
                  <Camera className="size-4" /> {t("calibration.takeNewPhoto")}
                </Button>

                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                    className="pressable h-12 flex-1 rounded-full border-black/[0.08] bg-white/70 text-sm font-semibold text-neutral-900 hover:bg-white hover:text-neutral-900"
                  >
                    <Upload className="size-3.5" /> {t("calibration.sendGallery")}
                  </Button>

                  <Button
                    variant="outline"
                    onClick={handleSelectDifferentObject}
                    className="pressable h-12 flex-1 rounded-full border-black/[0.08] bg-white/70 text-sm font-semibold text-neutral-900 hover:bg-white hover:text-neutral-900"
                  >
                    <RefreshCw className="size-3.5" /> {t("calibration.changeObject")}
                  </Button>
                </div>
              </div>
            </Card>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}
