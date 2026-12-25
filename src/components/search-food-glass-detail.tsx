import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Plus,
  Minus,
  Flame,
  Wheat,
  Beef,
  Droplet,
  Camera,
  Image as ImageIcon,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { GlassButton } from "@/components/liquid-glass";
import { FoodImage } from "@/components/food-image";
import type { NutritionFood } from "@/components/nutrition-modal";
import { uploadFoodPhoto } from "@/lib/upload-food-photo";
import { useAuth } from "@/lib/auth-context";
import { isInstalledApp, dataURLtoFile } from "@/lib/utils";
import { getFoodEmoji } from "@/lib/food-emoji";
import { stopSpeech } from "@/lib/tts";
import { useTranslation } from "@/lib/strings";

export type GlassDetailOrigin = { x: number; y: number } | null;

type Props = {
  food: NutritionFood | null;
  /** Centro do card clicado (px no ecrã): o vidro cresce a partir daí. */
  origin?: GlassDetailOrigin;
  onClose: () => void;
  /** Devolver `false` mantém o detalhe aberto (ex.: erro ao guardar). */
  onAdd: (
    food: NutritionFood,
    porcoes: number,
    fotoUrl: string | null,
  ) => Promise<boolean | void> | boolean | void;
};

/**
 * Detalhe de um alimento da Busca em Liquid Glass.
 * O painel grande é vidro CSS forte (.glass-card reforçado) para não travar
 * em Android médio; só os elementos pequenos (fechar, foto, porções,
 * cancelar/adicionar) usam Liquid Glass real (WebGL).
 * Conteúdo e lógica iguais aos do NutritionModal.
 */
export function SearchFoodGlassDetail({ food, origin, onClose, onAdd }: Props) {
  const { user } = useAuth();
  const { t, lang, translateFoodName } = useTranslation();
  const [porcoes, setPorcoes] = useState(1);
  const [busy, setBusy] = useState(false);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [entered, setEntered] = useState(false);
  const [closing, setClosing] = useState(false);
  const [originPx, setOriginPx] = useState<string>("50% 50%");
  const cardRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<number | null>(null);
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const BLOCKS = [
    { key: "cal", label: t("home.caloriesToday"), unit: " kcal", Icon: Flame, color: "text-accent" },
    { key: "carb", label: t("home.carbs"), unit: "g", Icon: Wheat, color: "text-amber-600" },
    { key: "prot", label: t("home.protein"), unit: "g", Icon: Beef, color: "text-primary" },
    { key: "gord", label: t("home.fats"), unit: "g", Icon: Droplet, color: "text-sky-500" },
  ] as const;

  // Abrir: nasce pequeno a partir do card clicado e assenta no centro.
  useEffect(() => {
    if (!food) return;
    setPorcoes(1);
    setPhotoUrl(null);
    setBusy(false);
    setClosing(false);
    setEntered(false);
    const raf = requestAnimationFrame(() => {
      const rect = cardRef.current?.getBoundingClientRect();
      if (rect && origin) {
        const ox = Math.min(Math.max(origin.x - rect.left, 0), rect.width);
        const oy = Math.min(Math.max(origin.y - rect.top, 0), rect.height);
        setOriginPx(`${ox}px ${oy}px`);
      } else {
        setOriginPx("50% 50%");
      }
      requestAnimationFrame(() => setEntered(true));
    });
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      cancelAnimationFrame(raf);
      document.body.style.overflow = prevOverflow;
      if (closeTimerRef.current) window.clearTimeout(closeTimerRef.current);
    };
    // origin só interessa no momento de abrir
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [food]);

  const requestClose = () => {
    if (closing) return;
    stopSpeech();
    setClosing(true);
    closeTimerRef.current = window.setTimeout(onClose, 210);
  };

  useEffect(() => {
    if (!food) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") requestClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [food, closing]);

  if (!food) return null;

  const handleFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !user) return;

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

    if (!hasValidExtension && !hasValidMime) {
      toast.error(t("common.error"));
      return;
    }

    setUploading(true);
    try {
      const url = await uploadFoodPhoto(file, user.id, "manual");
      setPhotoUrl(url);
      toast.success(t("common.success"));
    } catch {
      toast.error(t("common.error"));
    } finally {
      setUploading(false);
    }
  };

  const handleTakeLivePhoto = async () => {
    if (isInstalledApp()) {
      try {
        const { Camera: CapCamera, CameraResultType, CameraSource } =
          await import("@capacitor/camera");
        try {
          const check = await CapCamera.checkPermissions();
          if (check.camera !== "granted") {
            await CapCamera.requestPermissions({ permissions: ["camera"] });
          }
        } catch (permErr) {
          console.warn("[Capacitor Permissions Error]", permErr);
        }
        const photo = await CapCamera.getPhoto({
          quality: 85,
          allowEditing: false,
          resultType: CameraResultType.DataUrl,
          source: CameraSource.Camera,
        });
        if (photo.dataUrl && user) {
          setUploading(true);
          try {
            const file = await dataURLtoFile(photo.dataUrl, `camera-photo-${Date.now()}.jpg`);
            const url = await uploadFoodPhoto(file, user.id, "manual");
            setPhotoUrl(url);
            toast.success(t("common.success"));
          } catch (uploadErr) {
            console.error("Capacitor camera upload error in dialog:", uploadErr);
            toast.error(t("common.error"));
          } finally {
            setUploading(false);
          }
        }
      } catch (err: any) {
        console.error("Capacitor camera error in modal:", err);
        if (
          err?.message !== "User cancelled photos app" &&
          err?.message?.indexOf("cancelled") === -1
        ) {
          cameraInputRef.current?.click();
        }
      }
    } else {
      cameraInputRef.current?.click();
    }
  };

  const handleSelectGalleryPhoto = async () => {
    if (isInstalledApp()) {
      try {
        const { Camera: CapCamera, CameraResultType, CameraSource } =
          await import("@capacitor/camera");
        try {
          const check = await CapCamera.checkPermissions();
          if (check.photos !== "granted") {
            await CapCamera.requestPermissions({ permissions: ["photos"] });
          }
        } catch (permErr) {
          console.warn("[Capacitor Permissions Error]", permErr);
        }
        const photo = await CapCamera.getPhoto({
          quality: 85,
          allowEditing: false,
          resultType: CameraResultType.DataUrl,
          source: CameraSource.Photos,
        });
        if (photo.dataUrl && user) {
          setUploading(true);
          try {
            const file = await dataURLtoFile(photo.dataUrl, `gallery-photo-${Date.now()}.jpg`);
            const url = await uploadFoodPhoto(file, user.id, "manual");
            setPhotoUrl(url);
            toast.success(t("common.success"));
          } catch (uploadErr) {
            console.error("Capacitor gallery upload error in dialog:", uploadErr);
            toast.error(t("common.error"));
          } finally {
            setUploading(false);
          }
        }
      } catch (err: any) {
        console.error("Capacitor gallery picker error in modal:", err);
        if (
          err?.message !== "User cancelled photos app" &&
          err?.message?.indexOf("cancelled") === -1
        ) {
          galleryInputRef.current?.click();
        }
      }
    } else {
      galleryInputRef.current?.click();
    }
  };

  const handleAdd = async () => {
    if (busy) return;
    setBusy(true);
    try {
      const result = await onAdd(food, porcoes, photoUrl);
      if (result !== false) requestClose();
    } finally {
      setBusy(false);
    }
  };

  const foodEmoji = getFoodEmoji(food.nome);
  const displayedFoodName = translateFoodName(food.nome, lang);
  const shown = entered && !closing;

  // Portal: fora do PageElastic (transform prenderia o fixed ao contentor).
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={displayedFoodName}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      {/* Fundo: toque fora fecha. Blur leve, barato. */}
      <button
        type="button"
        aria-label={t("common.close")}
        onClick={requestClose}
        className={`absolute inset-0 bg-black/25 backdrop-blur-[2px] transition-opacity duration-200 motion-reduce:transition-none ${
          shown ? "opacity-100" : "opacity-0"
        }`}
      />

      <div
        ref={cardRef}
        style={{
          transformOrigin: originPx,
          transform: shown
            ? "translateY(0) scale(1)"
            : closing
              ? "translateY(10px) scale(0.94)"
              : "translateY(14px) scale(0.9)",
          opacity: shown ? 1 : 0,
          transition:
            "transform 340ms cubic-bezier(.32,.72,0,1), opacity 220ms ease-out",
        }}
        className="glass-card relative max-h-[88dvh] w-full max-w-sm overflow-x-hidden overflow-y-auto no-scrollbar rounded-[32px] border-white/70 text-black shadow-[0_28px_70px_rgba(0,0,0,0.18),inset_0_1px_0_rgba(255,255,255,0.9)] motion-reduce:transition-none"
      >
        <div className="relative">
          <div className="relative flex h-48 w-full items-center justify-center overflow-hidden border-b border-black/[0.06] bg-white/40 sm:h-60">
            <FoodImage
              src={photoUrl ?? food.foto_url}
              alt={displayedFoodName}
              foodName={food.nome}
              emoji={foodEmoji}
              textSizeClass="text-7xl sm:text-8xl drop-shadow-sm select-none"
              eager
              className="h-full w-full object-cover"
              roundedPlaceholder={false}
            />
            {uploading && (
              <div
                aria-hidden
                className="absolute inset-0 animate-pulse bg-white/50 motion-reduce:animate-none"
              />
            )}

            {photoUrl && (
              <div className="absolute left-4 top-4 z-20 flex items-center gap-1.5 rounded-full bg-primary/90 px-3 py-1 text-[10px] font-black uppercase tracking-wider text-white shadow-md backdrop-blur-sm">
                <span className="size-1.5 animate-pulse rounded-full bg-white" />
                {t("common.success")}
              </div>
            )}

            <GlassButton
              pull={false}
              aria-label={t("common.close")}
              onClick={requestClose}
              className="absolute right-3 top-3 z-20 text-black"
              style={{ width: 40, height: 40, padding: 0 }}
            >
              <X className="size-5" />
            </GlassButton>

            <div className="absolute inset-x-3 bottom-3 z-20 flex items-center justify-end gap-2">
              {photoUrl && (
                <GlassButton
                  pull={false}
                  aria-label={t("common.remove")}
                  title={t("common.remove")}
                  onClick={() => setPhotoUrl(null)}
                  disabled={uploading}
                  className="shrink-0 text-black"
                  style={{ width: 36, height: 36, padding: 0 }}
                >
                  <X className="size-4" />
                </GlassButton>
              )}
              <GlassButton
                pull={false}
                size="sm"
                onClick={handleTakeLivePhoto}
                disabled={uploading}
                title={t("scanner.takePhoto")}
                icon={<Camera className="size-3.5 text-primary" />}
                iconPosition="start"
                className="text-black"
              >
                {t("scanner.takePhoto")}
              </GlassButton>
              <GlassButton
                pull={false}
                size="sm"
                onClick={handleSelectGalleryPhoto}
                disabled={uploading}
                title={t("scanner.gallery")}
                icon={<ImageIcon className="size-3.5 text-black/60" />}
                iconPosition="start"
                className="text-black"
              >
                {t("scanner.gallery")}
              </GlassButton>
            </div>

            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              className="sr-only absolute h-0 w-0 pointer-events-none"
              onChange={handleFile}
            />
            <input
              ref={galleryInputRef}
              type="file"
              accept=".png,.jpg,.jpeg,.webp,.heic,.heif,image/*"
              className="sr-only absolute h-0 w-0 pointer-events-none"
              onChange={handleFile}
            />
          </div>

          <div className="relative z-10 space-y-5 p-5 sm:p-6">
            <div className="min-w-0 space-y-1">
              <p className="text-[10px] font-black uppercase tracking-[0.25em] text-black/45">
                {t("diario.mealDetails")}
              </p>
              <h3 className="flex items-start gap-2.5 text-xl font-black tracking-tight text-black sm:text-2xl">
                <span className="shrink-0 pt-0.5 text-2xl leading-none">{foodEmoji}</span>
                <span className="min-w-0 break-words leading-tight">{displayedFoodName}</span>
              </h3>
            </div>

            <div className="flex items-center justify-between rounded-[24px] border border-white/70 bg-white/55 p-2 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]">
              <GlassButton
                pull={false}
                aria-label="-"
                onClick={() => setPorcoes(Math.max(0.5, porcoes - 0.5))}
                className="text-black"
                style={{ width: 48, height: 48, padding: 0 }}
              >
                <Minus className="size-5" />
              </GlassButton>
              <div className="px-4 text-center">
                <div className="text-2xl font-black tabular-nums tracking-tighter text-black">
                  {porcoes}×
                </div>
                <div className="text-[9px] font-black uppercase tracking-[0.25em] text-black/45">
                  {t("scanner.portion")}
                </div>
              </div>
              <GlassButton
                pull={false}
                aria-label="+"
                onClick={() => setPorcoes(porcoes + 0.5)}
                className="text-black"
                style={{ width: 48, height: 48, padding: 0 }}
              >
                <Plus className="size-5" />
              </GlassButton>
            </div>

            <div className="grid grid-cols-2 gap-3">
              {BLOCKS.map(({ key, label, unit, Icon, color }) => {
                const v = (food as Record<string, unknown>)[key] as number;
                return (
                  <div
                    key={key}
                    className="min-w-0 rounded-[24px] border border-white/70 bg-white/55 p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)]"
                  >
                    <div className="flex items-center gap-3">
                      <div className="flex size-10 shrink-0 items-center justify-center rounded-2xl bg-white/70">
                        <Icon className={`size-5 ${color}`} strokeWidth={2.5} />
                      </div>
                      <div className="min-w-0">
                        <div className="truncate text-[9px] font-bold uppercase tracking-widest text-black/45">
                          {label}
                        </div>
                        <div className="truncate text-lg font-black tabular-nums tracking-tight text-black">
                          {Math.round(v * porcoes)}
                          {unit}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <GlassButton
                pull={false}
                size="lg"
                onClick={requestClose}
                disabled={busy}
                className="w-full text-black"
              >
                {t("common.cancel")}
              </GlassButton>
              <GlassButton
                pull={false}
                material="tinted"
                size="lg"
                onClick={handleAdd}
                disabled={busy}
                className="w-full bg-primary text-white"
              >
                {busy ? t("common.loading") : t("scanner.adjust")}
              </GlassButton>
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
