import { createFileRoute, Link } from "@tanstack/react-router";
import { sweepSuccess } from "@/lib/sweep-success";
import React, { useEffect, useRef, useState } from "react";

import { CountUp } from "@/components/count-up";
import { MultiFoodModal } from "@/components/multi-food-modal";
import { SearchFoodGlassDetail } from "@/components/search-food-glass-detail";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { motion, useReducedMotion } from "motion/react";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { isInstalledApp, getApiUrl } from "@/lib/utils";
import { stopSpeech } from "@/lib/tts";
import { FoodIcon } from "@/components/food-icon";
import { useCamera } from "@/lib/CameraContext";
import { detectFoodStatus, type FoodDetectionStatus } from "@/lib/local-food-detector";
import { getSavedHandCalibration, type HandCalibrationData } from "@/lib/hand-calibration";
import { optimizeImageForUpload } from "@/lib/image-optimizer";
import { safeFetchJson } from "@/lib/safe-fetch";
import { apiAuthHeaders } from "@/lib/api-auth";
import { Button } from "@/components/ui/button";
import {
  Camera,
  Upload,
  Search,
  History,
  Crown,
  X,
  Flame,
  Wheat,
  Beef,
  Droplet,
  Loader2,
  Settings,
  Trash2,
  ChevronDown,
  ChevronUp,
  Info,
  Ruler,
  Sparkles,
} from "lucide-react";
import { toast } from "@/lib/toast";
import type { ScannedFood } from "@/components/multi-food-modal";
import { SarLogo } from "@/components/sar-logo";
import { FoodImage } from "@/components/food-image";
import type { NutritionFood } from "@/components/nutrition-modal";
import { useSubscriptionRealtime, useRewardsRealtime } from "@/hooks/use-realtime-invalidate";
import { Gauge } from "@/components/gauge";
import { WaterTracker } from "@/components/water-tracker";
import { useTranslation } from "@/lib/strings";

import { flushSync } from "react-dom";
import { CreditDisplay } from "@/components/credit-display";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { useScrollCardLife } from "@/components/scroll-card-life";
import { sweepPage } from "@/components/liquid-glass/glass-sweep";
import { DotMatrixLoader } from "@/components/dot-matrix-loader";

export const Route = createFileRoute("/_app/scanner")({ component: ScannerPage });

const today = () => new Date().toISOString().slice(0, 10);

function cleanApiKey(val: string | undefined | null): string | null {
  if (!val) return null;
  let cleaned = val.trim();
  if (
    (cleaned.startsWith('"') && cleaned.endsWith('"')) ||
    (cleaned.startsWith("'") && cleaned.endsWith("'"))
  ) {
    cleaned = cleaned.slice(1, -1);
  }
  cleaned = cleaned.trim();
  if (
    !cleaned ||
    cleaned === "undefined" ||
    cleaned === "null" ||
    cleaned === '""' ||
    cleaned === "''"
  ) {
    return null;
  }
  return cleaned;
}

export function ScannerPage() {
  const reduceMotion = useReducedMotion();
  // Entrada escalonada (só transform/opacity); sem movimento se o sistema pedir.
  const rise = (delay: number) => ({
    initial: reduceMotion ? false : { opacity: 0, y: 18 },
    animate: { opacity: 1, y: 0 },
    transition: { delay, type: "spring" as const, stiffness: 380, damping: 36, mass: 0.9 },
  });
  const { user, isPremium, isUnlimited, subscription, refresh, profile } = useAuth();
  const { t, translateFoodName, formatNumber } = useTranslation();
  const qc = useQueryClient();
  const { stream, streamOn, startCamera, stopCamera, facingMode, toggleCamera, isSwitching, cameraError } =
    useCamera();
  useSubscriptionRealtime(user?.id);
  useRewardsRealtime(user?.id);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const cameraBoxRef = useRef<HTMLDivElement | null>(null);
  const pageRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const [isCameraVisible, setIsCameraVisible] = useState(true);
  const [cameraLive, setCameraLive] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [flipBounce, setFlipBounce] = useState(false);
  const lastCamTapRef = useRef(0);
  const lastFlipAtRef = useRef(0);
  const [detected, setDetected] = useState<ScannedFood[] | null>(null);
  const [scanPhoto, setScanPhoto] = useState<string | null>(null);
  const [feedbackMeta, setFeedbackMeta] = useState<string | null>(null);
  const [picked, setPicked] = useState<NutritionFood | null>(null);
  const [pickedOrigin, setPickedOrigin] = useState<{left:number;top:number;width:number;height:number}|null>(null);
  const [foodStatus, setFoodStatus] = useState<FoodDetectionStatus | null>(null);
  const [calibratedByHand, setCalibratedByHand] = useState(false);
  const [handCalibration, setHandCalibration] = useState<HandCalibrationData | null>(() =>
    getSavedHandCalibration(),
  );

  // Recarrega calibração caso o usuário tenha acabado de calibrar
  useEffect(() => {
    setHandCalibration(getSavedHandCalibration());
  }, []);

  // Observa se a câmara está visível no ecrã (pausa deteção e linha de scan ao fazer scroll para baixo)
  useEffect(() => {
    const el = cameraBoxRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const io = new IntersectionObserver(
      ([entry]) => setIsCameraVisible(entry.isIntersecting),
      { threshold: 0.05 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // Detecção inteligente e leve de alimentos na câmera (só corre com câmara ativa, visível e sem scroll ativo)
  useEffect(() => {
    if (!streamOn || !isCameraVisible || scanning || detected || picked) return;
    let active = true;
    let busy = false;
    let lastScrollAt = 0;

    const onScroll = () => {
      lastScrollAt = performance.now();
    };
    window.addEventListener("scroll", onScroll, { passive: true, capture: true });

    const tick = async () => {
      if (!active || busy || document.hidden || !videoRef.current) return;
      if (performance.now() - lastScrollAt < 220) return;
      busy = true;
      try {
        const status = await detectFoodStatus(videoRef.current);
        if (active) {
          setFoodStatus((prev) => (prev?.hasFood === status.hasFood ? prev : status));
        }
      } catch {
        // Silencioso em caso de frame transitório
      } finally {
        busy = false;
      }
    };

    const timer = window.setInterval(tick, 1100);
    void tick();

    return () => {
      active = false;
      window.clearInterval(timer);
      window.removeEventListener("scroll", onScroll, { capture: true });
    };
  }, [streamOn, isCameraVisible, scanning, detected, picked]);

  // Câmara abre automaticamente ao entrar (parte de cima do scanner)
  // e reabre sozinha ao voltar à app/foco — ex. depois de dar a
  // permissão nas Definições, sem precisar tocar em nada.
  useEffect(() => {
    const startTimer = window.setTimeout(() => {
      if (window.location.pathname.startsWith("/scanner")) {
        startCamera("environment", { silent: true });
      }
    }, 140);
    const retry = () => {
      if (document.visibilityState === "visible" && window.location.pathname.startsWith("/scanner"))
        startCamera("environment", { silent: true });
    };
    document.addEventListener("visibilitychange", retry);
    window.addEventListener("focus", retry);
    window.addEventListener("pageshow", retry);
    return () => {
      window.clearTimeout(startTimer);
      document.removeEventListener("visibilitychange", retry);
      window.removeEventListener("focus", retry);
      window.removeEventListener("pageshow", retry);
      // Sair do scanner liberta a câmara após a transição da aba terminar
      // (evita travar a animação no WebView/Android ao desligar o sensor).
      window.setTimeout(() => {
        if (!window.location.pathname.startsWith("/scanner")) {
          stopCamera();
        }
      }, 180);
    };
  }, [startCamera, stopCamera]);

  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    if (!stream || isSwitching) {
      if (!stream) video.srcObject = null;
      setCameraLive(false);
      return;
    }

    // Apenas atribui se for um stream diferente para evitar cintilação, reinicializações e congelamentos
    if (video.srcObject !== stream) {
      console.log("[ScannerPage] Associando stream ao elemento de vídeo de forma otimizada...");
      setCameraLive(false);
      video.srcObject = stream;
    }

    video.setAttribute("playsinline", "true");
    video.setAttribute("autoplay", "true");
    video.muted = true;

    let disposed = false;
    let readyPoll: number | null = null;

    const markReady = () => {
      if (disposed) return;
      if (video.readyState >= 2 || video.videoWidth > 0) {
        setCameraLive(true);
        if (readyPoll !== null) {
          window.clearInterval(readyPoll);
          readyPoll = null;
        }
      }
    };

    // Um só play(), e só se estiver pausado: evita AbortError transitório em cascata.
    const playVideo = () => {
      if (disposed) return;
      if (!video.paused) {
        markReady();
        return;
      }
      video
        .play()
        .then(() => {
          markReady();
        })
        .catch((err) => {
          if ((err as Error)?.name !== "AbortError")
            console.warn("[ScannerPage] Falha ao iniciar vídeo:", err);
        });
    };

    video.addEventListener("loadedmetadata", playVideo);
    video.addEventListener("loadeddata", markReady);
    video.addEventListener("canplay", markReady);
    video.addEventListener("playing", markReady);
    video.addEventListener("resize", markReady);

    // Salvaguarda para WebViews que não disparam eventos de media de forma fiável após stream pronto.
    readyPoll = window.setInterval(() => {
      if (video.readyState >= 2 || video.videoWidth > 0) {
        markReady();
      } else if (video.paused && stream.active) {
        playVideo();
      }
    }, 120);

    playVideo();
    markReady();

    return () => {
      disposed = true;
      if (readyPoll !== null) window.clearInterval(readyPoll);
      video.removeEventListener("loadedmetadata", playVideo);
      video.removeEventListener("loadeddata", markReady);
      video.removeEventListener("canplay", markReady);
      video.removeEventListener("playing", markReady);
      video.removeEventListener("resize", markReady);
    };
  }, [stream, isSwitching]);

  const triggerCameraFlip = () => {
    if (scanning || detected || isSwitching || !streamOn) return;
    const now = performance.now();
    if (now - lastFlipAtRef.current < 450) return;
    lastFlipAtRef.current = now;
    lastCamTapRef.current = 0;
    setFlipBounce(true);
    window.setTimeout(() => setFlipBounce(false), 260);
    setCameraLive(false);
    void toggleCamera();
  };

  const handleCameraPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (scanning || detected || !streamOn) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    const now = performance.now();
    const delta = now - lastCamTapRef.current;
    if (delta > 30 && delta < 330) {
      triggerCameraFlip();
    } else {
      lastCamTapRef.current = now;
    }
  };

  const { data: usage, isLoading: usageLoading } = useQuery({
    queryKey: ["scan_usage", user?.id],
    enabled: !!user,
    staleTime: 30_000,
    queryFn: async () => {
      const { data } = await supabase
        .from("scan_usage")
        .select("count, bonus")
        .eq("user_id", user!.id)
        .eq("data", today())
        .maybeSingle();
      return data ?? { count: 0, bonus: 0 };
    },
  });

  const { data: water, isLoading: waterLoading } = useQuery({
    queryKey: ["water", user?.id, today()],
    enabled: !!user,
    staleTime: 30_000,
    queryFn: async () => {
      const { data } = await supabase
        .from("water_intake")
        .select("ml")
        .eq("user_id", user!.id)
        .eq("data", today());
      return (data ?? []).reduce((s, r) => s + r.ml, 0);
    },
  });

  // Widget Android de água: falta beber + próxima hora, sempre fresco.
  useEffect(() => {
    if (water === undefined) return;
    void import("@/lib/water-reminders").then((m) =>
      m.updateWaterWidget(water, profile?.meta_agua ?? 2000)).catch(() => {});
  }, [water, profile?.meta_agua]);

  const { data: consumption, isLoading: consumptionLoading } = useQuery({
    queryKey: ["consumption", user?.id, today()],
    enabled: !!user,
    staleTime: 30_000,
    queryFn: async () => {
      const { data } = await supabase
        .from("food_entries")
        .select("calorias")
        .eq("user_id", user!.id)
        .gte("created_at", today());
      return (data ?? []).reduce((s, r) => s + r.calorias, 0);
    },
  });

  useEffect(() => {
    if (!user?.id || consumption === undefined) return;
    void import("@/lib/widgets-sync").then((m) => m.syncWidgetsFromSupabase(user.id)).catch(() => {});
  }, [user?.id, consumption]);

  const { data: sugestoes, isLoading: sugestoesLoading } = useQuery({
    queryKey: ["foods_sugestoes"],
    staleTime: 1000 * 60 * 60,
    queryFn: async () => {
      const { data } = await supabase
        .from("foods_basic")
        .select("nome, cal, carb, prot, gord, foto_url")
        .order("nome")
        .limit(2);
      return (data ?? []) as NutritionFood[];
    },
  });

  useScrollCardLife(pageRef, [sugestoesLoading, sugestoes?.length ?? 0]);
  const remaining = isUnlimited
    ? Infinity
    : (subscription?.scans_credits ?? 0) + (usage?.bonus ?? 0);

  useEffect(() => {
    // Midnight reset notification logic
    const lastVisit = localStorage.getItem("last_visit");
    const now = today();
    if (lastVisit && lastVisit !== now) {
      toast("Novo dia iniciado!", {
        description: "Suas metas e consumo de água foram reinicializados para hoje.",
      });
    }
    localStorage.setItem("last_visit", now);

    // Goal Deadline Check
    if (profile?.meta_prazo && new Date(profile.meta_prazo) <= new Date()) {
      const alerted = localStorage.getItem(`goal_alert_${profile.meta_prazo}`);
      if (!alerted) {
        toast.success("🎯 Meta Atingida!", {
          description: "O prazo da sua meta chegou! Confira seu progresso no perfil.",
          duration: 10000,
        });
        localStorage.setItem(`goal_alert_${profile.meta_prazo}`, "true");
      }
    }
  }, [profile?.meta_prazo]);

  useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`realtime-scanner-sync-${user.id}-${Math.random().toString(36).slice(2, 7)}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "food_entries",
          filter: `user_id=eq.${user.id}`,
        },
        () => {
          qc.invalidateQueries({ queryKey: ["consumption"] });
          qc.invalidateQueries({ queryKey: ["entries"] });
          qc.invalidateQueries({ queryKey: ["weekly"] });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "water_intake",
          filter: `user_id=eq.${user.id}`,
        },
        () => {
          qc.invalidateQueries({ queryKey: ["water"] });
          qc.invalidateQueries({ queryKey: ["water_history"] });
          qc.invalidateQueries({ queryKey: ["weekly_water"] });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "scan_usage",
          filter: `user_id=eq.${user.id}`,
        },
        () => {
          qc.invalidateQueries({ queryKey: ["scan_usage"] });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user, qc]);

  const addWater = async (ml: number) => {
    if (!user) return;
    if (ml < 0) {
      const { data: rows } = await supabase
        .from("water_intake")
        .select("id")
        .eq("user_id", user.id)
        .eq("data", today())
        .order("created_at", { ascending: false })
        .limit(1);
      if (rows?.[0]) await supabase.from("water_intake").delete().eq("id", rows[0].id);
    } else {
      await supabase.from("water_intake").insert({ user_id: user.id, ml, data: today() });
    }
    qc.invalidateQueries({ queryKey: ["water"] });
  };

  const resizeAndCompressImage = (url: string, maxDim = 1024, quality = 0.75): Promise<string> => {
    return new Promise((resolve) => {
      const img = new Image();
      img.src = url;
      img.onload = () => {
        let w = img.width;
        let h = img.height;
        if (w <= maxDim && h <= maxDim) {
          resolve(url);
          return;
        }
        if (w > h) {
          if (w > maxDim) {
            h = Math.round((h * maxDim) / w);
            w = maxDim;
          }
        } else {
          if (h > maxDim) {
            w = Math.round((w * maxDim) / h);
            h = maxDim;
          }
        }
        const canvas = document.createElement("canvas");
        canvas.width = w;
        canvas.height = h;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(url);
          return;
        }
        ctx.drawImage(img, 0, 0, w, h);
        resolve(canvas.toDataURL("image/jpeg", quality));
      };
      img.onerror = () => {
        resolve(url);
      };
    });
  };

  const runScan = async (rawUrl: string) => {
    if (!user) return;
    if (remaining <= 0) {
      toast.error(t("scannerExtras.noCredits"));
      return;
    }
    setScanning(true);
    try {
      const dataUrl = await optimizeImageForUpload(rawUrl, {
        maxWidth: 768,
        maxHeight: 768,
        quality: 0.68,
      });
      setScanPhoto(dataUrl);

      // --- DIAGNÓSTICO / HEALTH CHECK COORDENADO ---
      const supabaseUrl = (supabase as any).supabaseUrl || "";
      const supabaseKey = (supabase as any).supabaseKey || "";
      const maskedKey = supabaseKey
        ? supabaseKey.slice(0, 12) + "..." + supabaseKey.slice(-6)
        : "ausente";

      console.log("=== [Sar.scan Diagnóstico de Rede] ===");
      console.log("📍 Supabase URL:", supabaseUrl);
      console.log("🔑 Supabase Key (Mascarada):", maskedKey);

      if (!supabaseUrl) {
        throw new Error(
          "A URL do Supabase é indefinida no frontend. Verifique suas variáveis de ambiente.",
        );
      }

      let textoFinal = "";

      const failedCount = Number(localStorage.getItem("failed_scans_count") || "0");
      const shouldDeductOnFail = failedCount >= 3;

      const hasValidCalibration =
        !!handCalibration && Number(handCalibration.comprimento_cm || 0) > 0;

      const callServerProxy = async (imageStr: string) => {
        console.log("🔌 Escaneando alimento diretamente...");
        const result = await safeFetchJson<{ result: string }>(getApiUrl("/api/gemini-scan"), {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(await apiAuthHeaders()) },
          body: JSON.stringify({
            base64Data: imageStr,
            user_id: user?.id,
            deduct_on_fail: shouldDeductOnFail,
            hand_calibration: hasValidCalibration ? handCalibration : null,
          }),
        });

        if (!result.ok || !result.data?.result) {
          throw new Error(result.error || `Erro HTTP ${result.status}`);
        }

        return result.data.result;
      };

      textoFinal = await callServerProxy(dataUrl);

      console.log("✅ RAW DATA RECEIVED:", textoFinal);

      // Parse o JSON retornado pela IA
      let parsedResult;
      try {
        // Limpeza básica se a IA retornar markdown code blocks
        const jsonStr = textoFinal.replace(/```json\n?|\n?```/g, "").trim();
        parsedResult = JSON.parse(jsonStr);
      } catch (e) {
        console.error("Erro ao fazer parse do resultado:", e);
        throw new Error(
          "Não foi possível processar a resposta da IA. O formato de resposta retornado pela IA está incorreto ou incompleto.",
        );
      }

      const rawItens = parsedResult.itens || parsedResult.items || [];
      const metaFeedback = parsedResult.feedback_meta || null;
      const isCalibratedByHand = hasValidCalibration && !!parsedResult.calibrado_por_mao;
      setCalibratedByHand(isCalibratedByHand);

      if (isCalibratedByHand) {
        toast.success(t("scannerExtras.scaleActiveTitle"), {
          description: t("scannerExtras.scaleActiveDesc"),
        });
      }

      // Filtrar itens de ausência, genéricos ou inválidos (espelhado do servidor)
      const invalidPattern =
        /^(nenhum|nada|vazio|desconhecido|alimento|comida|refei[çc][ãa]o|item|n\/a|none|unknown|food|meal)$|não detectad|nao detectad|no food|not detected|sem alimento|invis[íi]vel|aus[êe]ncia|ausencia|aucun aliment|introuvable|indefinido|ileg[íi]vel|placeholder/i;
      const itens = rawItens
        .filter((item: any) => {
          if (!item || typeof item.nome !== "string") return false;
          const name = item.nome.trim();
          if (name.length < 2 || invalidPattern.test(name)) return false;
          const cal = Number(item.cal);
          return Number.isFinite(cal) && cal >= 0 && cal <= 6000;
        })
        .map((item: any) => ({
          ...item,
          nome: String(item.nome).trim(),
          cal: Math.max(0, Math.round(Number(item.cal))),
          carb: Math.max(0, Math.round(Number(item.carb || 0) * 10) / 10),
          prot: Math.max(0, Math.round(Number(item.prot || 0) * 10) / 10),
          gord: Math.max(0, Math.round(Number(item.gord || 0) * 10) / 10),
        }));

      if (itens.length === 0) {
        const newFailedCount = failedCount + 1;
        if (newFailedCount >= 4) {
          localStorage.setItem("failed_scans_count", "0");
          toast.error(t("scannerExtras.noFoodLimit"), {
            description: t("scannerExtras.noFoodLimitDesc"),
          });
        } else {
          localStorage.setItem("failed_scans_count", String(newFailedCount));
          toast.error(t("scannerExtras.noFoodAttempt", { n: newFailedCount }), {
            description: t("scannerExtras.noFoodAttemptDesc"),
          });
        }
        setDetected(null);
        setScanPhoto(null);
        setFeedbackMeta(null);
        setScanning(false);
        await refresh();
        qc.invalidateQueries({ queryKey: ["scan_usage"] });
        return;
      }

      // Sucesso! Zerar contador de falhas consecutivas
      localStorage.setItem("failed_scans_count", "0");
      setDetected(itens as ScannedFood[]);
      // Nunca contradizer os itens: se a IA detectou alimentos mas o
      // feedback diz "nenhum detectado", o feedback é substituído.
      const negative =
        !!metaFeedback &&
        /nenhum alimento|não foi detectado|nao foi detectado|no food|not detected|aucun aliment|não há comida|sem alimento/i.test(
          metaFeedback,
        );
      setFeedbackMeta(
        negative
          ? t("scannerExtras.detectedSummary", {
              items: itens.map((i: any) => translateFoodName(i.nome)).join(", "),
            })
          : metaFeedback,
      );

      // Seguir com a lógica de sucesso (refresh etc)
      await refresh();
      qc.invalidateQueries({ queryKey: ["scan_usage"] });
      return;
    } catch (e: any) {
      console.error("Detalhes do erro:", e);
      toast.error(
        e instanceof Error
          ? t("scannerExtras.scanError", { msg: e.message })
          : t("scannerExtras.scanErrorGeneric"),
      );
      setScanPhoto(null);
    } finally {
      setScanning(false);
    }
  };

  const captureAndScan = async () => {
    const v = videoRef.current;
    if (!v || !streamOn || !stream) {
      toast.error(t("scannerExtras.cameraUnavailable"));
      return;
    }
    const width = v.videoWidth || 1280;
    const height = v.videoHeight || 720;
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    canvas.getContext("2d")!.drawImage(v, 0, 0);
    runScan(canvas.toDataURL("image/jpeg", 0.7));
  };

  const onPickGallery = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const name = file.name ? file.name.toLowerCase() : "";
    const mimeType = file.type ? file.type.toLowerCase() : "";
    const extMatch = name.match(/\.([a-z0-9]+)$/);
    const ext = extMatch ? extMatch[1] : "";

    const allowedExtensions = ["jpg", "jpeg", "png", "webp", "heic", "heif"];
    const allowedMimeTypes = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"];

    const hasValidExtension = allowedExtensions.includes(ext);
    const hasValidMime =
      allowedMimeTypes.includes(mimeType) ||
      (mimeType.startsWith("image/") &&
        !mimeType.includes("svg") &&
        !mimeType.includes("html") &&
        !mimeType.includes("xml"));

    if (!hasValidExtension || !hasValidMime) {
      toast.error(t("scannerExtras.invalidImage"));
      e.target.value = "";
      return;
    }

    const reader = new FileReader();
    reader.onload = () => runScan(String(reader.result));
    reader.readAsDataURL(file);
    e.target.value = "";
  };

  const handleGalleryUpload = async () => {
    if (isInstalledApp()) {
      try {
        const { Camera, CameraResultType, CameraSource } = await import("@capacitor/camera");
        try {
          const check = await Camera.checkPermissions();
          if (check.photos !== "granted") {
            await Camera.requestPermissions({ permissions: ["photos"] });
          }
        } catch (permErr) {
          console.warn("[Capacitor Permissions Error]", permErr);
        }

        const photo = await Camera.getPhoto({
          quality: 85,
          allowEditing: false,
          resultType: CameraResultType.DataUrl,
          source: CameraSource.Photos,
        });

        if (photo.dataUrl) {
          runScan(photo.dataUrl);
        }
      } catch (err: any) {
        console.error("Capacitor gallery pick error:", err);
        if (
          err?.message !== "User cancelled photos app" &&
          err?.message?.indexOf("cancelled") === -1
        ) {
          fileRef.current?.click();
        }
      }
    } else {
      fileRef.current?.click();
    }
  };

  // Uma confirmação de cada vez: o fecho do resultado espera pela onda Liquid
  // Glass (abaixo), e nesse intervalo um segundo toque não pode registar outra vez.
  const aConfirmarRef = useRef(false);

  const confirmarScan = async (items: (ScannedFood & { porcoes: number })[]) => {
    if (!user || items.length === 0) return;
    let uploadedPhotoUrl: string | null = null;
    if (scanPhoto?.startsWith("data:")) {
      try {
        const blob = await (await fetch(scanPhoto)).blob();
        const path = `${user.id}/${Date.now()}.jpg`;
        const { error: upErr } = await supabase.storage
          .from("scan-photos")
          .upload(path, blob, { contentType: "image/jpeg", upsert: false });
        if (!upErr) {
          const { data: pub } = supabase.storage.from("scan-photos").getPublicUrl(path);
          uploadedPhotoUrl = pub.publicUrl;
        }
      } catch {
        /* ignore */
      }
    }
    const todayStr = today();
    const nowIso = new Date().toISOString();
    const rows = items.map((it) => ({
      user_id: user.id,
      nome: it.nome,
      porcoes: it.porcoes,
      calorias: it.cal * it.porcoes,
      carbs: it.carb * it.porcoes,
      prot: it.prot * it.porcoes,
      gord: it.gord * it.porcoes,
      foto_url: uploadedPhotoUrl,
      data: todayStr,
      created_at: nowIso,
    }));
    const { data: insertedData, error: insertErr } = await supabase
      .from("food_entries")
      .insert(rows)
      .select("id");
    if (insertErr) {
      console.error("Erro ao salvar alimento no diário:", insertErr);
      toast.error(t("scannerExtras.addHistoryError"));
      aConfirmarRef.current = false;
      return;
    }
    if (insertedData && feedbackMeta) {
      try {
        const storedFeedbacks = JSON.parse(localStorage.getItem("sar_entry_feedbacks") || "{}");
        for (const row of insertedData) {
          storedFeedbacks[row.id] = feedbackMeta;
        }
        localStorage.setItem("sar_entry_feedbacks", JSON.stringify(storedFeedbacks));
      } catch (e) {
        console.error("Error saving feedback to localStorage", e);
      }
    }
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["entries"] }),
      qc.invalidateQueries({ queryKey: ["consumption"] }),
      qc.invalidateQueries({ queryKey: ["weekly"] }),
      qc.invalidateQueries({ queryKey: ["scan_usage"] }),
    ]);
    toast.success(t("scannerExtras.addedCount", { count: formatNumber(items.length) }));
    // Scan confirmado e adicionado: a onda Liquid Glass (sweepPage) atravessa e
    // faz vibrar a página inteira uma única vez, a partir do centro do ecrã,
    // revelando o scanner por trás do modal — o fecho vai no `change`, flushed
    // já, para a página nova existir quando a onda passa. Sem loop: é o disparo
    // único da biblioteca, que por si só não toca com prefers-reduced-motion,
    // sem WebGL ou sem View Transitions; nesses casos fecha-se direto, como antes.
    // Erro/cancelar nunca chegam aqui (insertErr e onClose não disparam nada).
    const fecharResultado = () => {
      aConfirmarRef.current = false;
      flushSync(() => {
        setDetected(null);
        setScanPhoto(null);
      });
    };
    let varreu = false;
    try {
      varreu = sweepPage({
        at: { x: window.innerWidth / 2, y: window.innerHeight / 2 },
        from: "center",
        work: Promise.resolve(),
        change: fecharResultado,
      });
    } catch {
      varreu = false;
    }
    if (!varreu) fecharResultado();
  };

  const confirmar = async (items: (ScannedFood & { porcoes: number })[]) => {
    if (!user || items.length === 0 || aConfirmarRef.current) return;
    aConfirmarRef.current = true;
    try {
      await confirmarScan(items);
    } catch (e) {
      // Falha inesperada: liberta a trava para poder tentar outra vez.
      aConfirmarRef.current = false;
      throw e;
    }
  };

  const adicionarSugestao = async (food: NutritionFood, p: number, fotoUrl: string | null) => {
    if (!user) return;
    const todayStr = today();
    const nowIso = new Date().toISOString();
    const { error: insertErr } = await supabase.from("food_entries").insert({
      user_id: user.id,
      nome: food.nome,
      porcoes: p,
      calorias: Number(food.cal) * p,
      carbs: Number(food.carb) * p,
      prot: Number(food.prot) * p,
      gord: Number(food.gord) * p,
      foto_url: fotoUrl,
      data: todayStr,
      created_at: nowIso,
    });
    if (insertErr) {
      console.error("Erro ao salvar sugestão:", insertErr);
      toast.error(t("scannerExtras.addSuggestionError"));
      return;
    }
    await Promise.all([
      qc.invalidateQueries({ queryKey: ["entries"] }),
      qc.invalidateQueries({ queryKey: ["consumption"] }),
      qc.invalidateQueries({ queryKey: ["weekly"] }),
    ]);
    toast.success(t("scannerExtras.addedToDiary")); sweepSuccess();
    setPicked(null);
  };

  return (
    <div ref={pageRef} className="flex w-full max-w-full flex-col gap-5 select-none">
      {/* Top Header */}
      <motion.header {...rise(0)} className="relative z-10 flex items-center justify-between px-1 pt-1">
        <SarLogo size="sm" align="left" />
        <div className="flex items-center gap-2.5 rounded-full bg-card py-2 pr-4 pl-4">
          <span className="size-2 shrink-0 rounded-full bg-primary" aria-hidden />
          <div className="flex flex-col">
            <span className="text-[9px] leading-none font-semibold tracking-[0.14em] text-black/45 uppercase">
              {t("home.remainingScans")}
            </span>
            {usageLoading ? (
              <span className="mt-1.5 h-3.5 w-10 skeleton-pulse rounded-full bg-black/10" aria-hidden />
            ) : (
              <span className="mt-0.5 text-sm leading-none font-bold tracking-tight text-black">
                <CreditDisplay value={remaining} />
              </span>
            )}
          </div>
        </div>
      </motion.header>

      <section className="relative flex flex-col items-center gap-5 pb-2 overflow-visible">
        {/* Resumo do dia — superfície plana sobre o fundo, sem sombra nem máscara */}
        <motion.div {...rise(0.06)} className="home-surface-card relative z-10 w-full px-5 pt-5 pb-4" aria-busy={consumptionLoading || waterLoading}>
          <div className="flex items-baseline justify-between">
            <h2 className="text-[15px] font-semibold tracking-tight text-black">{t("home.caloriesToday")}</h2>
            <span className="text-sm font-semibold text-primary">
              <CountUp value={Math.min(100, Math.round(((consumption ?? 0) / (profile?.meta_calorias ?? 2000)) * 100))} />%
            </span>
          </div>
          {consumptionLoading || waterLoading ? (
            /* Skeleton com a mesma estrutura do resumo (gauge + água), sem spin */
            <div className="flex flex-col items-center" aria-hidden>
              <div className="flex h-[136px] w-full flex-col items-center justify-end">
                <div className="relative h-28 w-56 max-w-full animate-pulse rounded-t-full border-[14px] border-b-0 border-black/[0.07]" />
                <div className="-mt-12 h-7 w-24 skeleton-pulse rounded-full bg-black/[0.12]" />
                <div className="mt-2 h-2.5 w-32 skeleton-pulse rounded-full bg-black/[0.12]" />
              </div>
              <div className="mt-5 flex w-full items-center justify-center gap-3">
                <div className="h-7 w-28 skeleton-pulse rounded-full bg-black/[0.12]" />
              </div>
              <div className="mt-4 flex w-full items-center justify-center gap-1.5 px-4">
                {Array.from({ length: 10 }).map((_, i) => (
                  <div key={i} className="h-3 w-2 skeleton-pulse rounded-full bg-black/[0.12]" />
                ))}
              </div>
              <div className="mt-3 h-3 w-20 skeleton-pulse rounded-full bg-black/[0.12]" />
            </div>
          ) : (
            <>
              <div className="flex w-full flex-col items-center">
                <Gauge current={Math.round(consumption ?? 0)} target={profile?.meta_calorias ?? 2000} label="" />
              </div>
              <div className="-mt-8 w-full border-t border-black/[0.06] pt-1">
                <WaterTracker
                  currentMl={water ?? 0}
                  targetMl={profile?.meta_agua ?? 2000}
                  onAdd={addWater}
                />
              </div>
            </>
          )}
        </motion.div>

        {/* Banner de Calibração Biométrica da Mão */}
        <motion.div {...rise(0.16)} className="relative z-10 w-full">
          {handCalibration ? (
            <div className="home-surface-card flex items-center justify-between gap-3 rounded-[26px]! p-3.5">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-primary/10 text-primary">
                  <Ruler className="size-[18px]" />
                </div>
                <div className="min-w-0">
                  <span className="block truncate text-sm font-semibold tracking-tight text-black">
                    {t("scanner.handCalibratedBadge")} ({handCalibration.comprimento_cm} cm)
                  </span>
                  <span className="block truncate text-xs text-black/50">
                    {t("scanner.handCalibratedDesc")}
                  </span>
                </div>
              </div>
              <GlassButton asChild size="sm" className="shrink-0 text-[12px]">
                <Link to="/perfil/calibracao-mao">{t("scanner.adjust")}</Link>
              </GlassButton>
            </div>
          ) : (
            <div className="home-surface-card flex items-center justify-between gap-3 rounded-[26px]! p-3.5">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-black text-white">
                  <Sparkles className="size-[18px]" />
                </div>
                <div className="min-w-0">
                  <span className="block truncate text-sm font-semibold tracking-tight text-black">
                    {t("scanner.calibrateHandPrompt")}
                  </span>
                  <span className="block truncate text-xs text-black/50">
                    {t("scanner.calibrateHandDesc")}
                  </span>
                </div>
              </div>
              <GlassButton asChild material="tinted" size="sm" className="shrink-0 bg-primary text-[12px] text-[#0e1600]">
                <Link to="/perfil/calibracao-mao">{t("scanner.calibrate")}</Link>
              </GlassButton>
            </div>
          )}
        </motion.div>

        {/* Camera/Results View Area */}
        <motion.div
          {...rise(0.2)}
          ref={cameraBoxRef}
          animate={{ opacity: 1, y: 0, scale: flipBounce ? 0.975 : 1 }}
          transition={{ type: "spring", stiffness: 420, damping: 28, mass: 0.75 }}
          className="relative z-0 mx-auto w-full max-w-[min(100%,54dvh)] overflow-visible"
        >
          {/* Aura suave de luz multicolorida ao redor da câmara — sem recorte nas laterais */}
          <div
            aria-hidden="true"
            className={`pointer-events-none absolute inset-0 z-0 overflow-visible transition-all duration-500 ease-out ${
              streamOn && cameraLive && !scanning && !detected && foodStatus?.hasFood
                ? "opacity-95 scale-100"
                : "opacity-0 scale-95"
            }`}
          >
            <div className="sar-camera-aura" />
            <div className="sar-camera-aura-rim" />
          </div>

          <div
            onPointerUp={handleCameraPointerUp}
            onDoubleClick={triggerCameraFlip}
            className="group relative z-10 aspect-square w-full overflow-hidden rounded-[38px] bg-[#0b0c0d] touch-manipulation"
          >
            {/* Camera View */}
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-300 ${
                facingMode === "user" ? "scale-x-[-1]" : ""
              } ${
                (scanning && scanPhoto) || (detected && scanPhoto) || !streamOn || !cameraLive
                  ? "opacity-0 pointer-events-none"
                  : "opacity-100"
              }`}
            />

            {/* Static Result Image */}
            {(scanning || detected) && scanPhoto && (
              <motion.img
                initial={{ opacity: 0, scale: 1.04 }}
                animate={{ opacity: 1, scale: scanning ? 1.02 : 1 }}
                transition={{ duration: 0.45, ease: [0.22, 1, 0.36, 1] }}
                src={scanPhoto}
                className={`absolute inset-0 h-full w-full object-cover transition-[filter] duration-500 ${
                  scanning ? "brightness-[0.72] contrast-[1.08]" : ""
                }`}
              />
            )}

            <div className="pointer-events-none absolute inset-0 bg-gradient-to-b from-primary/[0.04] via-transparent to-black/20" />

            {/* Nova animação de scan de alimento: onda cromática de pontos sobre a foto + vinheta óptica */}
            {scanning && (
              <>
                <motion.div
                  initial={{ opacity: 0 }}
                  animate={{ opacity: 1 }}
                  transition={{ duration: 0.28 }}
                  className="pointer-events-none absolute inset-0 z-20 mix-blend-screen"
                >
                  <DotMatrixLoader overlay speed={1.45} cols={46} />
                </motion.div>
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0 z-20"
                  style={{
                    background:
                      "radial-gradient(circle at 50% 50%, transparent 40%, rgba(0,0,0,0.58) 100%)",
                  }}
                />
                <motion.div
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  className="pointer-events-none absolute inset-x-0 bottom-5 z-30 flex items-center justify-center gap-2"
                >
                  <span className="flex items-center gap-2 rounded-full border border-white/15 bg-black/55 px-3.5 py-1.5 backdrop-blur-md">
                    <span className="flex items-center gap-1" aria-hidden>
                      {[0, 1, 2].map((i) => (
                        <motion.span
                          key={i}
                          className="size-1.5 rounded-full bg-white"
                          animate={{ opacity: [0.25, 1, 0.25], scale: [0.85, 1.25, 0.85] }}
                          transition={{
                            duration: 1.15,
                            repeat: Infinity,
                            delay: i * 0.16,
                            ease: "easeInOut",
                          }}
                        />
                      ))}
                    </span>
                    <span className="text-[10px] font-bold tracking-[0.2em] text-white uppercase">
                      {t("scanner.analyzing")}
                    </span>
                  </span>
                </motion.div>
              </>
            )}

            {/* Brackets (só quando câmara ativa ou a analisar; nunca por cima do loader de câmara) */}
            {((streamOn && cameraLive) || scanning || detected) && (
              <motion.div
                animate={
                  scanning
                    ? { scale: [1, 0.975, 1], opacity: [0.7, 1, 0.7] }
                    : { scale: 1, opacity: 1 }
                }
                transition={
                  scanning
                    ? { duration: 1.8, repeat: Infinity, ease: "easeInOut" }
                    : { duration: 0.25 }
                }
                className="pointer-events-none absolute inset-5 z-30"
              >
                <div className="absolute top-0 left-0 h-8 w-8 rounded-tl-[20px] border-t-2 border-l-2 border-white/90" />
                <div className="absolute top-0 right-0 h-8 w-8 rounded-tr-[20px] border-t-2 border-r-2 border-white/90" />
                <div className="absolute bottom-0 left-0 h-8 w-8 rounded-bl-[20px] border-b-2 border-l-2 border-white/90" />
                <div className="absolute bottom-0 right-0 h-8 w-8 rounded-br-[20px] border-b-2 border-r-2 border-white/90" />
              </motion.div>
            )}

            {/* Loader de câmara: sai automaticamente assim que o vídeo fica pronto */}
            {(!streamOn || !cameraLive) && !scanning && !detected && (
              <div
                onClick={() => {
                  if (cameraError === "denied" || cameraError === "unavailable") {
                    void startCamera(facingMode, { force: true });
                  }
                }}
                className="absolute inset-0 z-10 overflow-hidden bg-[#0b0c0d]"
                title={
                  cameraError ? t("scannerTips.cameraReconnect") : undefined
                }
              >
                <DotMatrixLoader cols={50} />
                {(cameraError === "denied" || cameraError === "unavailable") && (
                  <div className="pointer-events-none absolute inset-x-0 bottom-5 flex justify-center px-5">
                    <span className="rounded-full border border-white/15 bg-black/70 px-4 py-1.5 text-center text-[11px] font-semibold text-white/85 backdrop-blur-md">
                      {cameraError === "denied"
                        ? t("scannerTips.cameraDeniedShort")
                        : t("scannerTips.cameraUnavailableShort")}
                    </span>
                  </div>
                )}
              </div>
            )}
          </div>
        </motion.div>

        {/* Capture Buttons — laterais Liquid Glass reais (pequenos), obturador CSS */}
        {!detected && (
          <motion.div {...rise(0.26)} className="relative z-10 mt-1 flex items-center justify-center gap-9">
            <GlassButton
              size="md"
              onClick={handleGalleryUpload}
              disabled={scanning}
              icon={<Upload className="size-5 text-black/70" />}
              className="size-13! shrink-0 rounded-[20px]! px-0!"
              title={t("scannerExtras.uploadGallery")}
              aria-label={t("scannerExtras.uploadGallery")}
            />
            <button
              type="button"
              onClick={captureAndScan}
              disabled={scanning || !streamOn}
              aria-label={t("nav.scanner")}
              className="group relative flex size-20 shrink-0 items-center justify-center rounded-full transition-transform duration-200 active:scale-95 disabled:opacity-30"
            >
              <span className="absolute inset-0 rounded-full bg-primary/15 blur-xl transition-transform duration-200 group-hover:scale-110" aria-hidden />
              <span className="z-10 flex size-[72px] items-center justify-center rounded-full bg-black transition-transform duration-200 group-hover:scale-[1.03]">
                <span className="size-14 rounded-full border-[3px] border-white/90" aria-hidden />
              </span>
              <span className="absolute right-1 bottom-1 z-20 size-3.5 rounded-full border-2 border-white bg-primary" aria-hidden />
            </button>
            <GlassButton
              asChild
              size="md"
              icon={<History className="size-5 text-black/70" />}
              className="size-13! shrink-0 rounded-[20px]! px-0!"
              title={t("scannerExtras.recentRecords")}
              aria-label={t("scannerExtras.recentRecords")}
            >
              <Link to="/diario" aria-label={t("scannerExtras.recentRecords")} />
            </GlassButton>
          </motion.div>
        )}
      </section>

      {/* Modals for Results */}
      {detected && (
          <MultiFoodModal
        items={detected}
        photo={scanPhoto}
        feedbackMeta={feedbackMeta}
        calibratedByHand={calibratedByHand}
        onClose={() => {
          stopSpeech();
          setDetected(null);
          setScanPhoto(null);
          setFeedbackMeta(null);
          setCalibratedByHand(false);
        }}
            onConfirm={confirmar}
          />
      )}

      {/* Mesmo card da Busca, idêntico — sem card diferente nas sugestões */}
      <SearchFoodGlassDetail
        food={picked}
        onClose={() => {
          stopSpeech();
          setPicked(null);
        }}
            onAdd={adicionarSugestao}
            origin={pickedOrigin}
      />

      <input
        ref={fileRef}
        type="file"
        accept=".png,.jpg,.jpeg,.webp,.heic,.heif"
        className="sr-only absolute pointer-events-none w-0 h-0"
        onChange={onPickGallery}
      />

      <input
        ref={cameraRef}
        type="file"
        accept=".png,.jpg,.jpeg,.webp,.heic,.heif"
        capture="environment"
        className="sr-only absolute pointer-events-none w-0 h-0"
        onChange={onPickGallery}
      />

      {/* Motivação + desconto Premium + feedback */}
      <section className="scroll-card-in home-surface-card relative z-10 w-full p-5">
        <p className="text-[11px] font-bold tracking-[0.14em] text-[#3d6100] uppercase">{t("scannerExtras.keepGoing")}</p>
        <h2 className="mt-1.5 text-lg leading-snug font-semibold tracking-tight text-black">
          {(consumption ?? 0) >= (profile?.meta_calorias ?? 2000)
            ? t("scannerExtras.goalHitMsg")
            : t("scannerExtras.kcalRemainingMsg", {
                kcal: formatNumber(
                  Math.max(0, Math.round((profile?.meta_calorias ?? 2000) - (consumption ?? 0))),
                ),
              })}
        </h2>
        <p className="mt-1 text-sm text-black/55">{t("scannerExtras.premiumPromoDesc")}</p>
        <div className="mt-4 flex gap-2.5">
          <GlassButton asChild material="tinted" size="md" className="flex-1 bg-primary text-[#0e1600]">
            <Link to="/premium">{t("scannerExtras.viewDiscount")}</Link>
          </GlassButton>
          <GlassButton asChild size="md" className="flex-1">
            <Link to="/chat">{t("scannerExtras.giveFeedback")}</Link>
          </GlassButton>
        </div>
      </section>

      {/* Sugestões — só 2 cards (Zerox 2026-12-26, organização/otimização) */}
      <section className="w-full space-y-4 pt-2" aria-busy={sugestoesLoading}>
        <motion.div {...rise(0.3)} className="flex items-end justify-between px-1">
          <h2 className="ios-title text-black">{t("home.suggestions")}</h2>
          <GlassButton asChild size="sm" className="shrink-0 text-[12px]">
            <Link to="/buscar">{t("home.viewAll")}</Link>
          </GlassButton>
        </motion.div>
        <div className="grid grid-cols-2 gap-3">
          {sugestoesLoading
            ? /* Skeleton: mesma estrutura dos cards (ícone, nome, badge, macros) */
              Array.from({ length: 2 }).map((_, i) => (
                <div
                  key={i}
                  aria-hidden
                  className="home-surface-card flex w-full flex-col gap-3 rounded-[26px]! p-3"
                  style={{ opacity: 1 - i * 0.13 }}
                >
                  <div className="size-13 shrink-0 skeleton-pulse rounded-[18px] bg-black/[0.12]" />
                  <div className="min-w-0 flex-1">
                    <div className="h-4 w-2/3 max-w-44 skeleton-pulse rounded-full bg-black/[0.12]" />
                    <div className="mt-2.5 h-6 w-[74px] skeleton-pulse rounded-full bg-primary/15" />
                  </div>
                </div>
              ))
            : sugestoes?.slice(0, 2).map((f, i) => {
                const displayName = translateFoodName(f.nome);
                return (
                  <button
                    key={`${f.nome}-${i}`}
                    type="button"
                    style={{ ["--card-delay" as string]: `${Math.min(i, 6) * 12}ms` }}
                    onClick={(e) => { const r = e.currentTarget.getBoundingClientRect(); setPickedOrigin({ left: r.left, top: r.top, width: r.width, height: r.height }); setPicked(f); }}
                    data-glass-skip className="scroll-card-in home-surface-card group relative flex w-full flex-col overflow-hidden rounded-[26px]! p-3 text-left active:scale-[.97]"
                  >
                    {/* brilho a atravessar continuamente enquanto não clica */}
                    <span
                      aria-hidden
                      className="suggestion-shine pointer-events-none absolute inset-y-0 -left-1/3 z-10 w-1/3 -skew-x-12 bg-gradient-to-r from-transparent via-white/50 to-transparent"
                      style={{ animationDelay: `${i * 0.9}s` }}
                    />
                    {/* Área de imagem pronta para fotos reais: foto_url quando
                        utilizável, senão placeholder com ícone do alimento. */}
                    <span className="relative block aspect-[16/10] w-full shrink-0 overflow-hidden rounded-[18px] bg-gradient-to-br from-primary/[0.14] to-black/[0.05] shadow-[inset_0_0_0_1px_rgba(255,255,255,0.35)]">
                      <FoodImage src={f.foto_url} alt={displayName} foodName={f.nome} className="absolute inset-0 h-full w-full" textSizeClass="text-4xl" />
                    </span>
                    <span className="mt-2.5 min-w-0">
                      <span className="block truncate text-[15px] leading-tight font-semibold tracking-tight text-black">
                        {displayName}
                      </span>
                      {/* Única tag do card: vidro CSS/SVG (.liquid-tag +
                          .glass-refract) com kcal/macros a passar —
                          mesmo aspeto/animação do GlassBadge, sem instâncias
                          WebGL na grelha. */}
                      <span className="liquid-tag glass-refract mt-2 flex h-6 w-full max-w-full items-center overflow-hidden rounded-full text-[11px] font-semibold whitespace-nowrap text-white">
                        <span className="sr-only">
                          {`${Math.round(f.cal)} kcal · P ${Math.round(f.prot)}g · C ${Math.round(f.carb)}g · G ${Math.round(f.gord)}g`}
                        </span>
                        <span aria-hidden className="suggestion-marquee">
                          {[0, 1].map((copy) => (
                            <span key={copy} className="flex items-center">
                              {`${Math.round(f.cal)} kcal · P ${Math.round(f.prot)}g · C ${Math.round(f.carb)}g · G ${Math.round(f.gord)}g`}
                              <span className="mx-1.5 size-1 shrink-0 rounded-full bg-white/80" />
                            </span>
                          ))}
                        </span>
                      </span>
                    </span>
                  </button>
                );
              })}
        </div>
      </section>

      {/* Abaixo das sugestões: dica do dia + atalhos rápidos */}
      <section className="scroll-card-in home-surface-card relative z-10 w-full p-5">
        <p className="text-[11px] font-bold tracking-[0.14em] text-[#3d6100] uppercase">{t("scannerTips.tipTitle")}</p>
        <h2 className="mt-1.5 text-lg leading-snug font-semibold tracking-tight text-black">
          {t("scannerTips.tipBody")}
        </h2>
        <p className="mt-1 text-sm text-black/55">
          {t("scannerTips.tipProgress", {
            consumed: formatNumber(Math.round(consumption ?? 0)),
            target: formatNumber(profile?.meta_calorias ?? 2000),
          })}
        </p>
        <div className="mt-4 grid grid-cols-2 gap-2.5">
          <Link to="/diario" className="pressable flex items-center gap-2.5 rounded-[20px] bg-secondary/75 px-4 py-3.5">
            <History className="size-5 shrink-0 text-[#3d6100]" />
            <span className="text-sm font-semibold text-black">{t("scannerTips.myDiary")}</span>
          </Link>
          <Link to="/chat" className="pressable flex items-center gap-2.5 rounded-[20px] bg-[#aeff00] px-4 py-3.5 shadow-[0_8px_22px_rgba(174,255,0,0.32)]">
            <Sparkles className="size-5 shrink-0 text-[#0e1600]" />
            <span className="text-sm font-semibold text-[#0e1600]">{t("scannerTips.askAi")}</span>
          </Link>
        </div>
      </section>
    </div>
  );
}
