import React, { useEffect, useRef, useState } from "react";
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
import { toast } from "@/lib/toast";
import { type GlassButtonProps } from "@/components/liquid-glass/glass-button";
import { GlassGrowModal, type GlassGrowOrigin } from "@/components/glass-grow-modal";
import { FoodImage } from "@/components/food-image";
import type { NutritionFood } from "@/components/nutrition-modal";
import { uploadFoodPhoto } from "@/lib/upload-food-photo";
import { useAuth } from "@/lib/auth-context";
import { isInstalledApp, dataURLtoFile } from "@/lib/utils";
import { getFoodEmoji } from "@/lib/food-emoji";
import { stopSpeech } from "@/lib/tts";
import { useTranslation } from "@/lib/strings";

/** Retângulo do card clicado: o detalhe nasce dele em vidro líquido. */
export type GlassDetailOrigin = GlassGrowOrigin;

const MODAL_BTN_SIZES: Record<NonNullable<GlassButtonProps["size"]>, string> = {
  sm: "h-8 gap-1.5 px-4 text-[13px] [&_svg]:size-3.5",
  md: "h-10 gap-2 px-5 text-sm [&_svg]:size-4",
  lg: "h-12 gap-2 px-6 text-[15px] [&_svg]:size-[18px]",
  xl: "h-16 gap-2.5 px-8 text-lg [&_svg]:size-5",
};

/**
 * Renders an identical CSS frosted twin during the ~270ms opening grow spring so
 * zero extra WebGL layers / DOM walks compete with the modal's opening frame,
 * then upgrades seamlessly to full live WebGL Liquid Glass once settled.
 */
function DeferredGlassButton(props: GlassButtonProps) {
  // Sempre gémeo CSS: trocar para WebGL depois de assentar fotografava o
  // modal (texto fantasma) e o clique ficava sem efeito. Pressão líquida
  // via .modal-glass-btn, aparência igual.
  const {
    children,
    material = "clear",
    size = "md",
    icon,
    iconPosition = "end",
    className = "",
    type = "button",
    style,
    disabled,
    onClick,
    title,
    "aria-label": ariaLabel,
  } = props;
  const corners = /(^|\s)!?rounded-/.test(className) ? "" : "rounded-full";
  // Gémeo CSS/SVG idêntico (.glass-pill/.glass-pill-tinted + refração
  // partilhada), sem borda branca nem blur cortado durante a abertura.
  const surfaceCls =
    material === "tinted"
      ? "glass-pill-tinted glass-refract text-white"
      : "glass-pill glass-refract text-neutral-900";
  return (
    <button
      type={type}
      disabled={disabled}
      onClick={onClick as React.MouseEventHandler<HTMLButtonElement>}
      title={title}
      aria-label={ariaLabel}
      style={style}
      className={`modal-glass-btn inline-flex shrink-0 cursor-pointer items-center justify-center ${corners} font-semibold whitespace-nowrap select-none outline-none disabled:cursor-not-allowed disabled:opacity-40 [&_svg]:shrink-0 ${MODAL_BTN_SIZES[size]} ${surfaceCls} ${className}`}
    >
      {icon && iconPosition === "start" && icon}
      {children}
      {icon && iconPosition === "end" && icon}
    </button>
  );
}

type Props = {
  food: NutritionFood | null;
  /** Retângulo do card clicado (px no ecrã): o vidro cresce a partir daí. */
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
 * Abre com o "grow" da biblioteca (GlassPopup via GlassGrowModal): o vidro
 * incha do card clicado até ao painel e encolhe de volta ao fechar. O WebGL
 * fica como o próprio modal aberto (contínuo, sem troca para CSS), e os
 * elementos pequenos (fechar,
 * foto, porções, cancelar/adicionar) mantêm Liquid Glass real.
 * Conteúdo e lógica iguais aos do NutritionModal.
 */
export function SearchFoodGlassDetail({ food, origin, onClose, onAdd }: Props) {
  const { user } = useAuth();
  const { t, lang, translateFoodName } = useTranslation();
  const [porcoes, setPorcoes] = useState(1);
  const [busy, setBusy] = useState(false);
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const lastFoodRef = useRef<NutritionFood | null>(null);
  if (food) lastFoodRef.current = food;
  const galleryInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);

  const BLOCKS = [
    { key: "cal", label: t("home.caloriesToday"), unit: " kcal", Icon: Flame, color: "text-accent" },
    { key: "carb", label: t("home.carbs"), unit: "g", Icon: Wheat, color: "text-amber-600" },
    { key: "prot", label: t("home.protein"), unit: "g", Icon: Beef, color: "text-primary" },
    { key: "gord", label: t("home.fats"), unit: "g", Icon: Droplet, color: "text-sky-500" },
  ] as const;

  // Abrir um alimento novo: porções/foto/busy recomeçam. A animação de
  // abertura/fecho (e Escape/fora/X) é do GlassGrowModal.
  useEffect(() => {
    if (!food) return;
    setPorcoes(1);
    setPhotoUrl(null);
    setBusy(false);
  }, [food]);

  const shownFood = food ?? lastFoodRef.current;
  if (!shownFood) return null;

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

  const foodEmoji = getFoodEmoji(shownFood.nome);
  const displayedFoodName = translateFoodName(shownFood.nome, lang);

  return (
    <GlassGrowModal
      open={!!food}
      onClose={onClose}
      onRequestClose={stopSpeech}
      origin={origin}
      ariaLabel={displayedFoodName}
      closeLabel={t("common.close")}
      closeOutside
      panelClassName="max-w-sm rounded-[32px]"
      contentClassName="max-h-[88dvh] overflow-x-hidden overflow-y-auto no-scrollbar rounded-[32px] text-black [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
    >
      {(requestClose) => {
        const handleAdd = async () => {
          if (busy) return;
          setBusy(true);
          try {
            const result = await onAdd(shownFood, porcoes, photoUrl);
            if (result !== false) requestClose();
          } finally {
            setBusy(false);
          }
        };
        return (
        <div className="relative">
          <div className="relative flex h-48 w-full items-center justify-center overflow-hidden [mask-image:linear-gradient(to_bottom,black_82%,transparent)] sm:h-60">
            <FoodImage
              src={photoUrl ?? shownFood.foto_url}
              alt={displayedFoodName}
              foodName={shownFood.nome}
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


            <div className="absolute inset-x-3 bottom-3 z-20 flex items-center justify-end gap-2">
              {photoUrl && (
                <DeferredGlassButton
                  pull={false}
                  aria-label={t("common.remove")}
                  title={t("common.remove")}
                  onClick={() => setPhotoUrl(null)}
                  disabled={uploading}
                  className="shrink-0 text-black"
                  style={{ width: 36, height: 36, padding: 0 }}
                >
                  <X className="size-4" />
                </DeferredGlassButton>
              )}
              <DeferredGlassButton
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
              </DeferredGlassButton>
              <DeferredGlassButton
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
              </DeferredGlassButton>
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

            <div className="flex items-center justify-between border-y border-black/[0.08] py-3">
              <DeferredGlassButton
                pull={false}
                aria-label="-"
                onClick={() => setPorcoes(Math.max(0.5, porcoes - 0.5))}
                className="text-black"
                style={{ width: 48, height: 48, padding: 0 }}
              >
                <Minus className="size-5" />
              </DeferredGlassButton>
              <div className="px-4 text-center">
                <div className="text-2xl font-black tabular-nums tracking-tighter text-black">
                  {porcoes}×
                </div>
                <div className="text-[9px] font-black uppercase tracking-[0.25em] text-black/45">
                  {t("scanner.portion")}
                </div>
              </div>
              <DeferredGlassButton
                pull={false}
                aria-label="+"
                onClick={() => setPorcoes(porcoes + 0.5)}
                className="text-black"
                style={{ width: 48, height: 48, padding: 0 }}
              >
                <Plus className="size-5" />
              </DeferredGlassButton>
            </div>

            <div className="grid grid-cols-4 divide-x divide-black/[0.08]">
              {BLOCKS.map(({ key, label, unit, Icon, color }) => {
                const v = (shownFood as Record<string, unknown>)[key] as number;
                return (
                  <div key={key} className="min-w-0 px-2 text-center first:pl-0 last:pr-0">
                    <Icon className={`mx-auto size-4 ${color}`} strokeWidth={2.5} />
                    <div className="mt-1.5 truncate text-base font-black tabular-nums tracking-tight text-black">
                      {Math.round(v * porcoes)}
                      <span className="text-[10px] font-bold text-black/45">{unit}</span>
                    </div>
                    <div className="truncate text-[9px] font-bold uppercase tracking-widest text-black/45">
                      {label}
                    </div>
                  </div>
                );
              })}
            </div>

            <div className="grid grid-cols-2 gap-3 pt-1">
              <DeferredGlassButton
                pull={false}
                size="lg"
                onClick={requestClose}
                disabled={busy}
                className="w-full text-black"
              >
                {t("common.cancel")}
              </DeferredGlassButton>
              <DeferredGlassButton
                pull={false}
                material="tinted"
                size="lg"
                onClick={handleAdd}
                disabled={busy}
                className="w-full bg-primary text-white"
              >
                {busy ? t("common.loading") : t("scanner.adjust")}
              </DeferredGlassButton>
            </div>
          </div>
        </div>
        );
      }}
    </GlassGrowModal>
  );
}
