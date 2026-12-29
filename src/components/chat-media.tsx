import { useEffect, useRef, useState } from "react";
import { motion } from "motion/react";
import {
  ChevronLeft,
  ChevronRight,
  EyeOff,
  ImagePlus,
  Loader2,
  Lock,
  Send,
  ShieldAlert,
  Trash2,
  X,
} from "lucide-react";
import { createPortal } from "react-dom";
import { FormattedMessageText } from "@/components/message-formatting";
import { fetchAndAckTransientSticker, isSafeStorageMediaPath } from "@/lib/community";
import { getCachedLocalStickerSync, getLocalSticker } from "@/lib/community-local";
import { nativeCallPlugin } from "@/lib/native-call";

export const MEDIA_PREFIX = "__SAR_MEDIA__";

const MAX_PHOTO_DATA_LEN = 4_500_000;
const SAFE_MEDIA_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;

export type ChatMediaItem = {
  id: string;
  w?: number;
  h?: number;
  src?: string;
  sp?: string;
};

export type ChatMediaPayload = {
  kind: "photo" | "album";
  items: ChatMediaItem[];
  caption?: string;
  viewOnce?: boolean;
};

export type DraftPhotoItem = {
  key: string;
  file: File;
  previewUrl: string;
  isGif?: boolean;
};

export function isGifFile(file: Pick<File, "type" | "name">): boolean {
  return file.type === "image/gif" || /\.gif$/i.test(file.name || "");
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error ?? new Error("Não foi possível ler a imagem."));
    reader.readAsDataURL(blob);
  });
}

function isSafePhotoSrc(src: unknown): src is string {
  if (typeof src !== "string" || src.length === 0 || src.length > MAX_PHOTO_DATA_LEN) {
    return false;
  }
  return /^data:image\/(?:webp|png|jpeg|gif);base64,[A-Za-z0-9+/=]+$/.test(src);
}

export function parseChatMedia(text: string): ChatMediaPayload | null {
  if (!text || !text.startsWith(MEDIA_PREFIX)) return null;
  try {
    const raw = JSON.parse(text.slice(MEDIA_PREFIX.length)) as Partial<ChatMediaPayload>;
    if (!Array.isArray(raw.items) || raw.items.length === 0) return null;
    const items: ChatMediaItem[] = [];
    for (const entry of raw.items.slice(0, 12)) {
      if (!entry || typeof entry !== "object") continue;
      if (typeof entry.id !== "string" || !SAFE_MEDIA_ID_RE.test(entry.id)) continue;
      items.push({
        id: entry.id,
        w: typeof entry.w === "number" && Number.isFinite(entry.w) ? entry.w : undefined,
        h: typeof entry.h === "number" && Number.isFinite(entry.h) ? entry.h : undefined,
        src: isSafePhotoSrc(entry.src) ? entry.src : undefined,
        sp: isSafeStorageMediaPath(entry.sp) ? entry.sp : undefined,
      });
    }
    if (items.length === 0) return null;
    const caption =
      typeof raw.caption === "string" && raw.caption.trim()
        ? raw.caption.trim().slice(0, 600)
        : undefined;
    return {
      kind: items.length > 1 || raw.kind === "album" ? "album" : "photo",
      items,
      caption,
      viewOnce: Boolean(raw.viewOnce),
    };
  } catch {
    return null;
  }
}

export async function preparePhotoForUpload(file: File): Promise<{
  blob: Blob;
  contentType: string;
  ext: string;
  w: number;
  h: number;
  localSrc?: string;
  fallbackDataUrl: () => Promise<string>;
}> {
  const looksImage =
    file.type.startsWith("image/") ||
    /\.(jpe?g|png|webp|gif|heic|heif|bmp|avif)$/i.test(file.name || "");
  if (!looksImage) {
    throw new Error("Seleciona uma imagem válida da galeria.");
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Não foi possível carregar a imagem."));
      el.src = objectUrl;
    });
    const sw = img.naturalWidth || img.width;
    const sh = img.naturalHeight || img.height;
    if (!sw || !sh) throw new Error("Imagem inválida.");

    // GIF animado: envia o ficheiro original intacto para preservar animação e nitidez.
    if (isGifFile(file)) {
      if (file.size > 8_000_000) {
        throw new Error("O GIF é demasiado grande (máx. 8 MB).");
      }
      return {
        blob: file,
        contentType: "image/gif",
        ext: "gif",
        w: sw,
        h: sh,
        fallbackDataUrl: () => readBlobAsDataUrl(file),
      };
    }

    // Imagens já otimizadas (<= 1920px e <= 2.5MB): envia exatamente como veio sem perda.
    const directMime =
      file.type === "image/png" || file.type === "image/webp" || file.type === "image/jpeg"
        ? file.type
        : null;
    if (directMime && Math.max(sw, sh) <= 1920 && file.size <= 2_500_000) {
      const ext =
        directMime === "image/png" ? "png" : directMime === "image/webp" ? "webp" : "jpg";
      return {
        blob: file,
        contentType: directMime,
        ext,
        w: sw,
        h: sh,
        fallbackDataUrl: () => readBlobAsDataUrl(file),
      };
    }

    // Redimensiona apenas se for muito grande, mantendo qualidade alta (1920px @ 0.92).
    const maxSide = 1920;
    const scale = Math.min(1, maxSide / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale));
    const h = Math.max(1, Math.round(sh * scale));
    const canvas = document.createElement("canvas");
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Não foi possível processar a foto.");
    ctx.drawImage(img, 0, 0, w, h);

    const toBlobAsync = (mime: string, q: number) =>
      new Promise<Blob | null>((resolve) => canvas.toBlob((b) => resolve(b), mime, q));

    let blob = await toBlobAsync("image/webp", 0.92);
    let contentType = "image/webp";
    let ext = "webp";
    if (!blob || blob.type !== "image/webp") {
      blob = await toBlobAsync("image/jpeg", 0.92);
      contentType = "image/jpeg";
      ext = "jpg";
    }
    if (!blob) throw new Error("Não foi possível processar a foto.");

    return {
      blob,
      contentType,
      ext,
      w,
      h,
      fallbackDataUrl: () => readBlobAsDataUrl(blob!),
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function resizeImageToPhotoDataUrl(
  file: File,
  maxSide = 1920,
  quality = 0.92,
): Promise<{ src: string; w: number; h: number }> {
  const looksImage =
    file.type.startsWith("image/") ||
    /\.(jpe?g|png|webp|gif|heic|heif|bmp|avif)$/i.test(file.name || "");
  if (!looksImage) {
    throw new Error("Seleciona uma imagem válida da galeria.");
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Não foi possível carregar a imagem."));
      el.src = objectUrl;
    });
    const sw = img.naturalWidth || img.width;
    const sh = img.naturalHeight || img.height;
    if (!sw || !sh) throw new Error("Imagem inválida.");

    if (isGifFile(file)) {
      const rawGif = await readBlobAsDataUrl(file);
      if (isSafePhotoSrc(rawGif)) return { src: rawGif, w: sw, h: sh };
    }

    const render = (sideLimit: number, q: number) => {
      const scale = Math.min(1, sideLimit / Math.max(sw, sh));
      const w = Math.max(1, Math.round(sw * scale));
      const h = Math.max(1, Math.round(sh * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Não foi possível processar a foto.");
      ctx.drawImage(img, 0, 0, w, h);
      let dataUrl = canvas.toDataURL("image/webp", q);
      if (!dataUrl.startsWith("data:image/webp") || dataUrl.length > MAX_PHOTO_DATA_LEN) {
        dataUrl = canvas.toDataURL("image/jpeg", Math.min(q, 0.9));
      }
      return { dataUrl, w, h };
    };

    let attempt = render(maxSide, quality);
    if (attempt.dataUrl.length > MAX_PHOTO_DATA_LEN) {
      attempt = render(1440, 0.85);
    }
    if (attempt.dataUrl.length > MAX_PHOTO_DATA_LEN) {
      attempt = render(1080, 0.78);
    }
    if (!isSafePhotoSrc(attempt.dataUrl)) {
      throw new Error("A imagem é demasiado pesada para enviar.");
    }
    return { src: attempt.dataUrl, w: attempt.w, h: attempt.h };
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

/** Ícone estilo "Visualização única" com círculo tracejado + número 1 no centro. */
function ViewOnceBadgeIcon({ className = "size-5" }: { className?: string }) {
  return (
    <span className={`relative inline-flex items-center justify-center ${className}`}>
      <svg viewBox="0 0 24 24" className="h-full w-full" fill="none" aria-hidden="true">
        <circle
          cx="12"
          cy="12"
          r="9.2"
          stroke="currentColor"
          strokeWidth="2"
          strokeDasharray="3.2 2.4"
          strokeLinecap="round"
        />
      </svg>
      <span className="absolute text-[10px] font-extrabold leading-none">1</span>
    </span>
  );
}

/** Carrega e exibe uma foto do chat (cache local primeiro, depois Storage/relay efémero com ACK). */
export function ChatPhotoMedia({
  item,
  alt,
  viewOnce = false,
  conversationId,
  isGroup,
  className = "h-full w-full object-cover",
  protectedMode = false,
  onResolved,
}: {
  item: ChatMediaItem;
  alt?: string;
  viewOnce?: boolean;
  conversationId?: string;
  isGroup?: boolean;
  className?: string;
  protectedMode?: boolean;
  onResolved?: (src: string) => void;
}) {
  const syncSrc =
    (item.src && isSafePhotoSrc(item.src) ? item.src : null) ||
    (!viewOnce ? getCachedLocalStickerSync(item.id) : null);

  const [resolvedSrc, setResolvedSrc] = useState<string | null>(syncSrc);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (item.src && isSafePhotoSrc(item.src)) {
      setResolvedSrc(item.src);
      setFailed(false);
      onResolved?.(item.src);
      return;
    }
    if (!viewOnce) {
      const cached = getCachedLocalStickerSync(item.id);
      if (cached) {
        setResolvedSrc(cached);
        setFailed(false);
        onResolved?.(cached);
        return;
      }
    }
    let cancelled = false;
    setResolvedSrc(null);
    setFailed(false);
    void (async () => {
      try {
        if (!viewOnce) {
          const local = await getLocalSticker(item.id);
          if (cancelled) return;
          if (local?.src && isSafePhotoSrc(local.src)) {
            setResolvedSrc(local.src);
            onResolved?.(local.src);
            return;
          }
        }
        const fetched = await fetchAndAckTransientSticker(item.id, {
          skipLocalCache: viewOnce,
          ack: true,
          storagePath: item.sp,
          name: alt || "Foto",
          conversationId,
          isGroup,
        });
        if (cancelled) return;
        if (fetched && isSafePhotoSrc(fetched)) {
          setResolvedSrc(fetched);
          onResolved?.(fetched);
          return;
        }
        if (viewOnce) {
          const localFallback = await getLocalSticker(item.id);
          if (!cancelled && localFallback?.src && isSafePhotoSrc(localFallback.src)) {
            setResolvedSrc(localFallback.src);
            onResolved?.(localFallback.src);
            return;
          }
        }
        setFailed(true);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [item.id, item.src, item.sp, alt, conversationId, isGroup, viewOnce, onResolved]);

  if (resolvedSrc) {
    return (
      <img
        src={resolvedSrc}
        alt={alt || "Foto"}
        draggable={false}
        onContextMenu={protectedMode ? (e) => e.preventDefault() : undefined}
        onDragStart={protectedMode ? (e) => e.preventDefault() : undefined}
        className={`${className} ${protectedMode ? "pointer-events-none select-none" : ""}`}
      />
    );
  }
  if (failed) {
    return (
      <span className="flex h-full w-full min-h-[120px] items-center justify-center bg-black/[0.08] px-3 text-center text-[12px] font-semibold text-black/50">
        Foto indisponível
      </span>
    );
  }
  return (
    <span className="flex h-full w-full min-h-[140px] items-center justify-center bg-black/[0.08]">
      <Loader2 className="size-5 animate-spin text-black/45" />
    </span>
  );
}

/** Bolha de foto única, álbum agrupado ou foto de visualização única dentro do chat. */
export function ChatMediaBubble({
  payload,
  mine,
  openedViewOnce,
  conversationId,
  isGroup,
  onOpenViewer,
}: {
  payload: ChatMediaPayload;
  mine: boolean;
  openedViewOnce: boolean;
  conversationId?: string;
  isGroup?: boolean;
  onOpenViewer: (initialIndex: number) => void;
}) {
  const count = payload.items.length;

  if (payload.viewOnce) {
    if (mine) {
      return (
        <div className="flex items-center gap-2.5 px-1.5 py-1 text-white">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-white/15 text-[#aeff00]">
            <ViewOnceBadgeIcon className="size-4.5" />
          </span>
          <span className="min-w-0">
            <span className="block text-[14px] font-bold leading-tight">
              {count > 1 ? `${count} fotos · Visualização única` : "Foto · Visualização única"}
            </span>
            <span className="block text-[11.5px] text-white/60">
              Enviada com proteção contra capturas
            </span>
          </span>
        </div>
      );
    }

    if (openedViewOnce) {
      return (
        <div className="flex items-center gap-2.5 px-1.5 py-1 opacity-70">
          <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-black/[0.08] text-black/55">
            <EyeOff className="size-4" strokeWidth={2} />
          </span>
          <span className="min-w-0">
            <span className="block text-[14px] font-semibold italic leading-tight text-black/65">
              {count > 1 ? "Fotos abertas" : "Foto aberta"}
            </span>
            <span className="block text-[11px] text-black/45">Visualização única</span>
          </span>
        </div>
      );
    }

    return (
      <button
        type="button"
        data-msg-action="1"
        onClick={(e) => {
          e.stopPropagation();
          onOpenViewer(0);
        }}
        className="pressable flex w-full items-center gap-2.5 rounded-[14px] bg-black/[0.06] px-2.5 py-2 text-left transition-colors hover:bg-black/[0.1]"
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-black text-[#aeff00]">
          <ViewOnceBadgeIcon className="size-5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block text-[14px] font-bold leading-tight text-black">
            {count > 1 ? `${count} fotos` : "Foto"}
          </span>
          <span className="block text-[11.5px] font-medium text-[#2f4a00]">
            Toca para ver · Visualização única
          </span>
        </span>
      </button>
    );
  }

  // Foto única em tamanho grande
  if (count === 1) {
    const item = payload.items[0];
    return (
      <div className="w-[244px] max-w-full space-y-1.5">
        <button
          type="button"
          data-msg-action="1"
          onClick={(e) => {
            e.stopPropagation();
            onOpenViewer(0);
          }}
          className="pressable block w-full overflow-hidden rounded-[16px] bg-black/10 p-0 text-left"
        >
          <ChatPhotoMedia
            item={item}
            alt={payload.caption || "Foto"}
            conversationId={conversationId}
            isGroup={isGroup}
            className="max-h-[320px] min-h-[140px] w-full object-cover"
          />
        </button>
        {payload.caption && (
          <div className="px-1.5 pt-0.5">
            <FormattedMessageText text={payload.caption} mine={mine} />
          </div>
        )}
      </div>
    );
  }

  // Coleção de fotos agrupadas em grelha estilo WhatsApp
  const visible = payload.items.slice(0, 4);
  const extraCount = payload.items.length - 4;

  return (
    <div className="w-[254px] max-w-full space-y-1.5">
      <div className="grid grid-cols-2 gap-1 overflow-hidden rounded-[16px]">
        {visible.map((item, idx) => {
          const isTopWide = count === 3 && idx === 0;
          const isLastWithMore = idx === 3 && extraCount > 0;
          return (
            <button
              key={item.id}
              type="button"
              data-msg-action="1"
              onClick={(e) => {
                e.stopPropagation();
                onOpenViewer(idx);
              }}
              className={`pressable relative overflow-hidden bg-black/10 p-0 ${
                isTopWide ? "col-span-2 aspect-[16/10]" : "aspect-square"
              }`}
            >
              <ChatPhotoMedia
                item={item}
                alt={`Foto ${idx + 1}`}
                conversationId={conversationId}
                isGroup={isGroup}
                className="h-full w-full object-cover"
              />
              {isLastWithMore && (
                <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-[20px] font-extrabold text-white">
                  +{extraCount}
                </span>
              )}
            </button>
          );
        })}
      </div>
      {payload.caption && (
        <div className="px-1.5 pt-0.5">
          <FormattedMessageText text={payload.caption} mine={mine} />
        </div>
      )}
    </div>
  );
}

/** Ecrã de pré-visualização antes do envio: navegar entre fotos, legenda/descrição e botão Visualização única. */
export function PhotoSendPreviewModal({
  photos,
  sending,
  onAddMore,
  onRemoveAt,
  onSend,
  onClose,
}: {
  photos: DraftPhotoItem[];
  sending: boolean;
  onAddMore: (files: FileList) => void;
  onRemoveAt: (index: number) => void;
  onSend: (caption: string, viewOnce: boolean) => Promise<void>;
  onClose: () => void;
}) {
  const [activeIdx, setActiveIdx] = useState(0);
  const [caption, setCaption] = useState("");
  const [viewOnce, setViewOnce] = useState(false);
  const addMoreRef = useRef<HTMLInputElement>(null);
  const swipeStartXRef = useRef<number | null>(null);

  useEffect(() => {
    if (activeIdx >= photos.length && photos.length > 0) {
      setActiveIdx(photos.length - 1);
    }
  }, [photos.length, activeIdx]);

  if (photos.length === 0 || typeof document === "undefined") return null;
  const current = photos[activeIdx] || photos[0];

  const prevPhoto = () => setActiveIdx((i) => Math.max(0, i - 1));
  const nextPhoto = () => setActiveIdx((i) => Math.min(photos.length - 1, i + 1));

  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      data-no-swipe="1"
      className="fixed inset-0 z-[90] flex flex-col bg-black text-white select-none"
      style={{
        paddingTop: "var(--safe-top, 0px)",
        paddingBottom: "calc(var(--android-nav-bottom, 12px) + var(--safe-bottom, 0px))",
      }}
    >
      <input
        ref={addMoreRef}
        type="file"
        multiple
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          if (e.target.files && e.target.files.length > 0) {
            onAddMore(e.target.files);
          }
          e.target.value = "";
        }}
      />

      {/* Barra superior */}
      <div className="flex items-center justify-between gap-2 px-4 py-3">
        <button
          type="button"
          aria-label="Cancelar envio"
          disabled={sending}
          onClick={onClose}
          className="pressable flex size-10 items-center justify-center rounded-full bg-white/12 text-white"
        >
          <X className="size-5" strokeWidth={2.1} />
        </button>

        <div className="flex items-center gap-2">
          {photos.length > 1 && (
            <span className="rounded-full bg-white/12 px-3 py-1 text-[12px] font-bold tabular-nums text-white">
              {activeIdx + 1} / {photos.length}
            </span>
          )}
          {photos.length > 1 && (
            <button
              type="button"
              aria-label="Remover esta foto"
              disabled={sending}
              onClick={() => onRemoveAt(activeIdx)}
              className="pressable flex size-9 items-center justify-center rounded-full bg-white/12 text-white/85 hover:text-red-400"
            >
              <Trash2 className="size-4" strokeWidth={2} />
            </button>
          )}
        </div>
      </div>

      {viewOnce && (
        <div className="mx-auto mb-1.5 inline-flex items-center gap-1.5 rounded-full bg-[#aeff00]/15 px-3 py-1 text-[11.5px] font-bold text-[#aeff00] ring-1 ring-[#aeff00]/35">
          <Lock className="size-3.5" strokeWidth={2.2} />
          Visualização única ativada · capturas bloqueadas
        </div>
      )}

      {/* Área principal da foto com swipe */}
      <div
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-3"
        onTouchStart={(e) => {
          swipeStartXRef.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          if (swipeStartXRef.current == null) return;
          const dx = (e.changedTouches[0]?.clientX ?? swipeStartXRef.current) - swipeStartXRef.current;
          swipeStartXRef.current = null;
          if (dx > 45) prevPhoto();
          else if (dx < -45) nextPhoto();
        }}
      >
        <img
          src={current.previewUrl}
          alt={current.file.name || "Pré-visualização"}
          className="max-h-full max-w-full rounded-[16px] object-contain"
        />
        {current.isGif && (
          <span className="pointer-events-none absolute top-3 left-3 rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-extrabold tracking-wide text-[#aeff00] ring-1 ring-white/15">
            GIF
          </span>
        )}
        {photos.length > 1 && activeIdx > 0 && (
          <button
            type="button"
            aria-label="Foto anterior"
            onClick={prevPhoto}
            className="pressable absolute left-3 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm"
          >
            <ChevronLeft className="size-5" strokeWidth={2.2} />
          </button>
        )}
        {photos.length > 1 && activeIdx < photos.length - 1 && (
          <button
            type="button"
            aria-label="Próxima foto"
            onClick={nextPhoto}
            className="pressable absolute right-3 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm"
          >
            <ChevronRight className="size-5" strokeWidth={2.2} />
          </button>
        )}
      </div>

      {/* Miniaturas das fotos com card para adicionar mais fotos */}
      {photos.length > 0 && (
        <div className="flex items-center justify-center gap-1.5 overflow-x-auto px-4 py-2 no-scrollbar">
          {photos.map((p, idx) => (
            <button
              key={p.key}
              type="button"
              onClick={() => setActiveIdx(idx)}
              className={`relative size-12 shrink-0 overflow-hidden rounded-[10px] transition-all ${
                idx === activeIdx ? "ring-2 ring-[#aeff00] scale-105" : "opacity-55"
              }`}
            >
              <img
                src={p.previewUrl}
                alt=""
                className="h-full w-full object-cover"
              />
              {p.isGif && (
                <span className="pointer-events-none absolute right-0.5 bottom-0.5 rounded bg-black/75 px-1 text-[8px] font-extrabold text-[#aeff00]">
                  GIF
                </span>
              )}
            </button>
          ))}
          {photos.length < 12 && (
            <button
              type="button"
              aria-label="Adicionar mais fotos"
              disabled={sending}
              onClick={() => addMoreRef.current?.click()}
              className="pressable flex size-12 shrink-0 flex-col items-center justify-center rounded-[10px] border border-dashed border-white/35 bg-white/10 text-white/90 hover:border-[#aeff00] hover:text-[#aeff00] disabled:opacity-40"
            >
              <ImagePlus className="size-5" strokeWidth={2} />
            </button>
          )}
        </div>
      )}

      {/* Barra inferior: legenda/descrição + visualização única + enviar */}
      <div className="flex items-end gap-2 px-3 pt-2 pb-2">
        <div className="flex min-w-0 flex-1 items-end gap-2 rounded-[24px] bg-white/12 px-3.5 py-2 ring-1 ring-white/15">
          <textarea
            rows={1}
            value={caption}
            disabled={sending}
            onChange={(e) => {
              setCaption(e.target.value);
              e.target.style.height = "auto";
              e.target.style.height = `${Math.min(e.target.scrollHeight, 96)}px`;
            }}
            placeholder="Adicionar legenda ou descrição..."
            className="max-h-24 min-w-0 flex-1 resize-none bg-transparent py-0.5 text-[14.5px] leading-snug text-white outline-none placeholder:text-white/50"
          />
          <button
            type="button"
            aria-label="Ativar ou desativar visualização única"
            title="Visualização única"
            disabled={sending}
            onClick={() => setViewOnce((v) => !v)}
            className={`pressable mb-0.5 flex size-8 shrink-0 items-center justify-center rounded-full transition-colors ${
              viewOnce
                ? "bg-[#aeff00] text-black"
                : "bg-white/10 text-white/80 hover:bg-white/20"
            }`}
          >
            <ViewOnceBadgeIcon className="size-4.5" />
          </button>
        </div>

        <button
          type="button"
          aria-label="Enviar foto"
          disabled={sending}
          onClick={() => void onSend(caption.trim(), viewOnce)}
          className="pressable flex size-12 shrink-0 items-center justify-center rounded-full bg-[#aeff00] text-black disabled:opacity-50"
        >
          {sending ? (
            <Loader2 className="size-5 animate-spin" />
          ) : (
            <Send className="size-5" strokeWidth={2} />
          )}
        </button>
      </div>
    </motion.div>,
    document.body,
  );
}

/** Visualizador em ecrã inteiro estilo WhatsApp com swipe e bloqueio de capturas para Visualização única. */
export function FullscreenMediaViewer({
  payload,
  senderLabel,
  ts,
  initialIndex = 0,
  conversationId,
  isGroup,
  onClose,
  onViewOnceClosed,
}: {
  payload: ChatMediaPayload;
  senderLabel: string;
  ts: number;
  initialIndex?: number;
  conversationId?: string;
  isGroup?: boolean;
  onClose: () => void;
  onViewOnceClosed?: () => void;
}) {
  const [idx, setIdx] = useState(
    Math.max(0, Math.min(initialIndex, payload.items.length - 1)),
  );
  const [shieldActive, setShieldActive] = useState(false);
  const [loadedMap, setLoadedMap] = useState<Record<string, string>>({});
  const swipeStartXRef = useRef<number | null>(null);
  const closedOnceRef = useRef(false);

  const handleClose = () => {
    if (!closedOnceRef.current) {
      closedOnceRef.current = true;
      if (payload.viewOnce) {
        onViewOnceClosed?.();
      }
    }
    onClose();
  };

  useEffect(() => {
    if (!payload.viewOnce) return;
    document.body.classList.add("sar-view-once-lock");
    void nativeCallPlugin()?.setSecureScreen?.({ secure: true }).catch(() => undefined);

    const triggerShield = () => {
      setShieldActive(true);
      try {
        void navigator.clipboard?.writeText?.("").catch(() => undefined);
      } catch {
        /* ignore */
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      const k = (e.key || "").toLowerCase();
      const ctrlOrMeta = e.ctrlKey || e.metaKey;
      const isCaptureShortcut =
        k === "printscreen" ||
        k === "f12" ||
        (ctrlOrMeta && (k === "p" || k === "s" || k === "u")) ||
        (ctrlOrMeta && e.shiftKey && ["i", "c", "j", "s", "3", "4", "5"].includes(k));
      if (isCaptureShortcut) {
        e.preventDefault();
        e.stopPropagation();
        triggerShield();
      }
    };

    const onBeforePrint = (e: Event) => {
      e.preventDefault?.();
      triggerShield();
    };

    const onVisibility = () => {
      if (document.hidden) {
        setShieldActive(true);
      }
    };

    const onBlur = () => {
      setShieldActive(true);
    };

    window.addEventListener("keydown", onKeyDown, true);
    window.addEventListener("beforeprint", onBeforePrint);
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("blur", onBlur);

    return () => {
      document.body.classList.remove("sar-view-once-lock");
      void nativeCallPlugin()?.setSecureScreen?.({ secure: false }).catch(() => undefined);
      window.removeEventListener("keydown", onKeyDown, true);
      window.removeEventListener("beforeprint", onBeforePrint);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("blur", onBlur);
      if (!closedOnceRef.current) {
        closedOnceRef.current = true;
        onViewOnceClosed?.();
      }
    };
  }, [payload.viewOnce, onViewOnceClosed]);

  if (typeof document === "undefined") return null;

  const items = payload.items;
  const activeItem = items[idx] || items[0];
  const resolvedSrc = loadedMap[activeItem.id];
  const itemForDisplay = resolvedSrc ? { ...activeItem, src: resolvedSrc } : activeItem;

  return createPortal(
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.16 }}
      data-no-swipe="1"
      onContextMenu={payload.viewOnce ? (e) => e.preventDefault() : undefined}
      className="fixed inset-0 z-[95] flex flex-col bg-black text-white select-none"
      style={{
        paddingTop: "var(--safe-top, 0px)",
        paddingBottom: "calc(var(--android-nav-bottom, 12px) + var(--safe-bottom, 0px))",
        WebkitTouchCallout: payload.viewOnce ? "none" : undefined,
      }}
    >
      {/* Cabeçalho */}
      <div className="flex items-center justify-between gap-3 px-4 py-3">
        <div className="min-w-0">
          <p className="truncate text-[15px] font-bold text-white">{senderLabel}</p>
          <p className="text-[12px] text-white/55">
            {new Date(ts).toLocaleString(undefined, {
              day: "2-digit",
              month: "2-digit",
              hour: "2-digit",
              minute: "2-digit",
            })}
            {items.length > 1 ? ` · ${idx + 1} de ${items.length}` : ""}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {payload.viewOnce && (
            <span className="inline-flex items-center gap-1 rounded-full bg-[#aeff00]/15 px-2.5 py-1 text-[11px] font-bold text-[#aeff00]">
              <ViewOnceBadgeIcon className="size-3.5" />
              Única
            </span>
          )}
          <button
            type="button"
            aria-label="Fechar imagem"
            onClick={handleClose}
            className="pressable flex size-10 items-center justify-center rounded-full bg-white/12 text-white"
          >
            <X className="size-5" strokeWidth={2.2} />
          </button>
        </div>
      </div>

      {/* Área da foto ou escudo anti-captura */}
      <div
        className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden px-2"
        onTouchStart={(e) => {
          swipeStartXRef.current = e.touches[0]?.clientX ?? null;
        }}
        onTouchEnd={(e) => {
          if (swipeStartXRef.current == null) return;
          const dx = (e.changedTouches[0]?.clientX ?? swipeStartXRef.current) - swipeStartXRef.current;
          swipeStartXRef.current = null;
          if (dx > 45 && idx > 0) setIdx((i) => i - 1);
          else if (dx < -45 && idx < items.length - 1) setIdx((i) => i + 1);
        }}
      >
        {shieldActive && payload.viewOnce ? (
          <div className="flex max-w-[290px] flex-col items-center gap-3 rounded-[24px] bg-white/10 p-6 text-center backdrop-blur-md">
            <span className="flex size-12 items-center justify-center rounded-full bg-[#aeff00]/20 text-[#aeff00]">
              <ShieldAlert className="size-6" strokeWidth={2} />
            </span>
            <p className="text-[15px] font-bold text-white">Conteúdo protegido</p>
            <p className="text-[12.5px] leading-snug text-white/70">
              Capturas de ecrã, impressões e gravações estão bloqueadas nesta visualização única.
            </p>
            <button
              type="button"
              onClick={() => setShieldActive(false)}
              className="pressable rounded-2xl bg-[#aeff00] px-4 py-2 text-[13px] font-bold text-black"
            >
              Continuar a ver
            </button>
          </div>
        ) : (
          <ChatPhotoMedia
            key={activeItem.id}
            item={itemForDisplay}
            alt={payload.caption || "Foto"}
            viewOnce={Boolean(payload.viewOnce)}
            conversationId={conversationId}
            isGroup={isGroup}
            protectedMode={Boolean(payload.viewOnce)}
            onResolved={(src) => {
              setLoadedMap((prev) => (prev[activeItem.id] === src ? prev : { ...prev, [activeItem.id]: src }));
            }}
            className="max-h-full max-w-full rounded-[12px] object-contain"
          />
        )}

        {items.length > 1 && idx > 0 && !shieldActive && (
          <button
            type="button"
            aria-label="Foto anterior"
            onClick={() => setIdx((i) => Math.max(0, i - 1))}
            className="pressable absolute left-3 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm"
          >
            <ChevronLeft className="size-5" strokeWidth={2.2} />
          </button>
        )}
        {items.length > 1 && idx < items.length - 1 && !shieldActive && (
          <button
            type="button"
            aria-label="Próxima foto"
            onClick={() => setIdx((i) => Math.min(items.length - 1, i + 1))}
            className="pressable absolute right-3 top-1/2 flex size-10 -translate-y-1/2 items-center justify-center rounded-full bg-black/60 text-white backdrop-blur-sm"
          >
            <ChevronRight className="size-5" strokeWidth={2.2} />
          </button>
        )}
      </div>

      {/* Miniaturas de álbum + legenda */}
      <div className="space-y-2 px-4 pt-2 pb-2">
        {items.length > 1 && (
          <div className="flex items-center justify-center gap-1.5 overflow-x-auto no-scrollbar">
            {items.map((it, i) => (
              <button
                key={it.id}
                type="button"
                onClick={() => setIdx(i)}
                className={`h-2 rounded-full transition-all ${
                  i === idx ? "w-6 bg-[#aeff00]" : "w-2 bg-white/35"
                }`}
              />
            ))}
          </div>
        )}
        {payload.caption && (
          <div className="mx-auto max-w-[440px] rounded-[18px] bg-white/10 px-4 py-2.5 text-[14.5px] leading-snug text-white">
            <FormattedMessageText text={payload.caption} mine={true} />
          </div>
        )}
      </div>
    </motion.div>,
    document.body,
  );
}
