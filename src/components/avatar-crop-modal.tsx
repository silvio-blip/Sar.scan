import React, { useCallback, useEffect, useRef, useState } from "react";
import { Loader2, RotateCcw, RotateCw, ZoomIn, ZoomOut } from "lucide-react";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { GlassGrowModal } from "@/components/glass-grow-modal";
import { toast } from "@/lib/toast";

const CROP_VIEW_SIZE = 280;
const EXPORT_SIZE = 512;
const MIN_ZOOM = 1;
const MAX_ZOOM = 3;

type AvatarCropModalProps = {
  open: boolean;
  imageSrc: string | null;
  saving?: boolean;
  onCancel: () => void;
  onConfirm: (file: File) => void | Promise<void>;
};

function clamp(val: number, min: number, max: number) {
  return Math.max(min, Math.min(max, val));
}

function getTouchDist(touches: React.TouchList) {
  if (touches.length < 2) return 0;
  const dx = touches[0].clientX - touches[1].clientX;
  const dy = touches[0].clientY - touches[1].clientY;
  return Math.hypot(dx, dy);
}

/** Modal interativo para enquadrar, dar zoom e rodar a foto de perfil
 * antes do envio (funciona com toque, pinça e rato). */
export function AvatarCropModal({
  open,
  imageSrc,
  saving = false,
  onCancel,
  onConfirm,
}: AvatarCropModalProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null);
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0); // 0, 90, 180, 270
  const [offset, setOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [exporting, setExporting] = useState(false);
  const [imageReady, setImageReady] = useState(false);
  const [imageError, setImageError] = useState(false);

  const dragRef = useRef<{ x: number; y: number; startX: number; startY: number } | null>(null);
  const pinchRef = useRef<{ dist: number; startZoom: number } | null>(null);

  useEffect(() => {
    if (!open || !imageSrc) return;
    setNatural(null);
    setImageReady(false);
    setImageError(false);
    setZoom(1);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
    setExporting(false);

    // No WebView Android, uma Data URL da galeria pode terminar de
    // carregar antes de o onLoad do <img> ficar ligado. Sem as
    // dimensões reais, a pré-visualização ficava quadrada/achatada e
    // "Aplicar foto" permanecia desativado. Pré-carregar aqui resolve
    // os dois sintomas e também cobre imagens já em cache.
    let cancelled = false;
    const probe = new Image();
    probe.onload = () => {
      if (cancelled) return;
      setNatural({ w: probe.naturalWidth || 1, h: probe.naturalHeight || 1 });
      setImageReady(true);
    };
    probe.onerror = () => {
      if (!cancelled) setImageError(true);
    };
    probe.src = imageSrc;
    if (probe.complete && probe.naturalWidth > 0) probe.onload?.(new Event("load"));
    return () => {
      cancelled = true;
      probe.onload = null;
      probe.onerror = null;
    };
  }, [open, imageSrc]);

  const effectiveSize = useCallback(
    (z: number, rot: number) => {
      if (!natural) return { drawW: CROP_VIEW_SIZE, drawH: CROP_VIEW_SIZE, maxX: 0, maxY: 0 };
      const swapped = rot % 180 !== 0;
      const effW = swapped ? natural.h : natural.w;
      const effH = swapped ? natural.w : natural.h;
      const baseScale = Math.max(CROP_VIEW_SIZE / effW, CROP_VIEW_SIZE / effH);
      const drawW = effW * baseScale * z;
      const drawH = effH * baseScale * z;
      const maxX = Math.max(0, (drawW - CROP_VIEW_SIZE) / 2);
      const maxY = Math.max(0, (drawH - CROP_VIEW_SIZE) / 2);
      return { drawW, drawH, maxX, maxY };
    },
    [natural],
  );

  const clampOffset = useCallback(
    (next: { x: number; y: number }, z = zoom, rot = rotation) => {
      const { maxX, maxY } = effectiveSize(z, rot);
      return { x: clamp(next.x, -maxX, maxX), y: clamp(next.y, -maxY, maxY) };
    },
    [effectiveSize, zoom, rotation],
  );

  const applyZoom = useCallback(
    (nextZoom: number) => {
      const z = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
      setZoom(z);
      setOffset((prev) => clampOffset(prev, z, rotation));
    },
    [clampOffset, rotation],
  );

  const rotate90 = () => {
    const nextRot = (rotation + 90) % 360;
    setRotation(nextRot);
    setOffset((prev) => clampOffset(prev, zoom, nextRot));
  };

  const resetAdjust = () => {
    setZoom(1);
    setRotation(0);
    setOffset({ x: 0, y: 0 });
  };

  const handleConfirm = async () => {
    const img = imgRef.current;
    if (!img || !natural || exporting || saving) return;
    setExporting(true);
    try {
      const canvas = document.createElement("canvas");
      canvas.width = EXPORT_SIZE;
      canvas.height = EXPORT_SIZE;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas indisponível");

      ctx.fillStyle = "#111111";
      ctx.fillRect(0, 0, EXPORT_SIZE, EXPORT_SIZE);

      const ratio = EXPORT_SIZE / CROP_VIEW_SIZE;
      const swapped = rotation % 180 !== 0;
      const effW = swapped ? natural.h : natural.w;
      const effH = swapped ? natural.w : natural.h;
      const baseScale = Math.max(CROP_VIEW_SIZE / effW, CROP_VIEW_SIZE / effH);
      const totalScale = baseScale * zoom * ratio;

      ctx.save();
      ctx.translate(EXPORT_SIZE / 2 + offset.x * ratio, EXPORT_SIZE / 2 + offset.y * ratio);
      ctx.rotate((rotation * Math.PI) / 180);
      ctx.scale(totalScale, totalScale);
      ctx.drawImage(img, -natural.w / 2, -natural.h / 2, natural.w, natural.h);
      ctx.restore();

      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error("Falha ao processar imagem"))),
          "image/jpeg",
          0.9,
        );
      });
      const file = new File([blob], `avatar-${Date.now()}.jpg`, { type: "image/jpeg" });
      await onConfirm(file);
    } catch (error: any) {
      toast.error(error?.message || "Não foi possível aplicar a foto. Tenta novamente.");
    } finally {
      setExporting(false);
    }
  };

  const busy = exporting || saving;
  const swapped = rotation % 180 !== 0;
  const baseScale = natural
    ? Math.max(CROP_VIEW_SIZE / (swapped ? natural.h : natural.w), CROP_VIEW_SIZE / (swapped ? natural.w : natural.h))
    : 1;
  const renderW = natural ? natural.w * baseScale * zoom : CROP_VIEW_SIZE;
  const renderH = natural ? natural.h * baseScale * zoom : CROP_VIEW_SIZE;

  return (
    <GlassGrowModal
      variant="info"
      open={open && Boolean(imageSrc)}
      onClose={() => {
        if (!busy) onCancel();
      }}
      ariaLabel="Ajustar foto de perfil"
      closeLabel="Fechar"
      panelClassName="max-w-sm rounded-[28px]"
      contentClassName="rounded-[28px] p-5"
    >
      {() => (
        <div className="space-y-4">
          <div className="text-center">
            <h2 className="ios-title text-black">Ajustar foto</h2>
            <p className="mt-1 text-xs text-black/55">
              Arrasta e aproxima para escolher como os outros te vão ver.
            </p>
          </div>

          <div className="flex shrink-0 justify-center">
            <div
              data-no-swipe="1"
              style={{ width: CROP_VIEW_SIZE, height: CROP_VIEW_SIZE }}
              className="relative aspect-square shrink-0 overflow-hidden rounded-[22px] bg-neutral-950 touch-none select-none cursor-grab active:cursor-grabbing"
              onTouchStart={(e) => {
                if (busy) return;
                if (e.touches.length === 2) {
                  dragRef.current = null;
                  pinchRef.current = { dist: getTouchDist(e.touches), startZoom: zoom };
                } else if (e.touches.length === 1) {
                  pinchRef.current = null;
                  dragRef.current = {
                    x: e.touches[0].clientX,
                    y: e.touches[0].clientY,
                    startX: offset.x,
                    startY: offset.y,
                  };
                }
              }}
              onTouchMove={(e) => {
                if (e.touches.length === 2 && pinchRef.current) {
                  const dist = getTouchDist(e.touches);
                  if (pinchRef.current.dist > 0) {
                    applyZoom(pinchRef.current.startZoom * (dist / pinchRef.current.dist));
                  }
                } else if (e.touches.length === 1 && dragRef.current) {
                  const dx = e.touches[0].clientX - dragRef.current.x;
                  const dy = e.touches[0].clientY - dragRef.current.y;
                  setOffset(clampOffset({ x: dragRef.current.startX + dx, y: dragRef.current.startY + dy }));
                }
              }}
              onTouchEnd={() => {
                dragRef.current = null;
                pinchRef.current = null;
              }}
              onMouseDown={(e) => {
                if (busy || e.button !== 0) return;
                const startX = offset.x;
                const startY = offset.y;
                const sx = e.clientX;
                const sy = e.clientY;
                const onMove = (ev: MouseEvent) => {
                  setOffset(clampOffset({ x: startX + (ev.clientX - sx), y: startY + (ev.clientY - sy) }));
                };
                const onUp = () => {
                  window.removeEventListener("mousemove", onMove);
                  window.removeEventListener("mouseup", onUp);
                };
                window.addEventListener("mousemove", onMove);
                window.addEventListener("mouseup", onUp);
              }}
              onWheel={(e) => {
                e.preventDefault();
                applyZoom(zoom - e.deltaY * 0.0025);
              }}
            >
              {imageSrc && (
                <img
                  ref={imgRef}
                  src={imageSrc}
                  alt="Pré-visualização do avatar"
                  draggable={false}
                  onLoad={(e) => {
                    const el = e.currentTarget;
                    setNatural({ w: el.naturalWidth || 1, h: el.naturalHeight || 1 });
                    setImageReady(true);
                    setImageError(false);
                  }}
                  onError={() => setImageError(true)}
                  style={{
                    width: renderW,
                    height: renderH,
                    maxWidth: "none",
                    maxHeight: "none",
                    transform: `translate(-50%, -50%) translate3d(${offset.x}px, ${offset.y}px, 0) rotate(${rotation}deg)`,
                    // Nunca mostrar a foto achatada enquanto as dimensões
                    // reais ainda não chegaram.
                    visibility: imageReady && natural ? "visible" : "hidden",
                  }}
                  className="pointer-events-none absolute left-1/2 top-1/2 select-none"
                />
              )}

              {(!imageReady || imageError) && (
                <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-neutral-950 px-6 text-center text-sm font-medium text-white/75">
                  {imageError ? (
                    <span>Não foi possível ler esta foto. Escolhe outra imagem.</span>
                  ) : (
                    <>
                      <Loader2 className="size-6 animate-spin" />
                      <span>A preparar a foto…</span>
                    </>
                  )}
                </div>
              )}

              {/* Máscara circular exata mostrando o que os outros vão ver */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-0 rounded-full ring-2 ring-white/90"
                style={{
                  boxShadow: "0 0 0 999px rgba(0, 0, 0, 0.52)",
                }}
              />
            </div>
          </div>

          <div className="space-y-3">
            <div className="flex items-center gap-2.5 px-1">
              <button
                type="button"
                aria-label="Diminuir zoom"
                onClick={() => applyZoom(zoom - 0.15)}
                disabled={busy || zoom <= MIN_ZOOM}
                className="pressable flex size-8 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-black disabled:opacity-35"
              >
                <ZoomOut className="size-4" />
              </button>
              <input
                type="range"
                min={MIN_ZOOM}
                max={MAX_ZOOM}
                step={0.02}
                value={zoom}
                aria-label="Zoom da foto"
                onChange={(e) => applyZoom(Number(e.target.value))}
                className="h-1.5 flex-1 cursor-pointer appearance-none rounded-full bg-black/15 accent-black"
              />
              <button
                type="button"
                aria-label="Aumentar zoom"
                onClick={() => applyZoom(zoom + 0.15)}
                disabled={busy || zoom >= MAX_ZOOM}
                className="pressable flex size-8 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-black disabled:opacity-35"
              >
                <ZoomIn className="size-4" />
              </button>
            </div>

            <div className="flex justify-center gap-2">
              <button
                type="button"
                onClick={rotate90}
                disabled={busy}
                className="pressable inline-flex items-center gap-1.5 rounded-full bg-black/[0.06] px-3.5 py-1.5 text-xs font-semibold text-black disabled:opacity-40"
              >
                <RotateCw className="size-3.5" />
                Rodar
              </button>
              <button
                type="button"
                onClick={resetAdjust}
                disabled={busy}
                className="pressable inline-flex items-center gap-1.5 rounded-full bg-black/[0.06] px-3.5 py-1.5 text-xs font-semibold text-black disabled:opacity-40"
              >
                <RotateCcw className="size-3.5" />
                Repor
              </button>
            </div>
          </div>

          <div className="flex flex-row gap-3 pt-1">
            <GlassButton
              size="lg"
              disabled={busy}
              className="flex-1 text-[15px] text-black"
              onClick={onCancel}
            >
              Cancelar
            </GlassButton>
            <GlassButton
              material="tinted"
              size="lg"
              disabled={busy || !natural || !imageReady || imageError}
              className="flex-1 bg-black text-[15px] text-white"
              onClick={() => void handleConfirm()}
            >
              {busy ? <Loader2 className="size-4 animate-spin" /> : "Aplicar foto"}
            </GlassButton>
          </div>
        </div>
      )}
    </GlassGrowModal>
  );
}
