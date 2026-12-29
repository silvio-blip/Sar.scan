import { useCallback, useEffect, useId, useRef, useState } from "react";
import { motion, useDragControls } from "motion/react";
import { createPortal } from "react-dom";
import {
  Camera,
  Check,
  Clock,
  CopyPlus,
  Delete,
  Flag,
  Hand,
  Heart,
  ImagePlus,
  LayoutGrid,
  Leaf,
  Loader2,
  MapPin,
  PawPrint,
  Pencil,
  Plane,
  Plus,
  RefreshCw,
  ShieldCheck,
  Smile,
  Sticker,
  Trash2,
  Trophy,
  Users,
  Utensils,
  X,
  Zap,
} from "lucide-react";
import {
  deleteLocalSticker,
  getCachedLocalStickerSync,
  getLocalSticker,
  saveLocalSticker,
} from "@/lib/community-local";
import { fetchAndAckTransientSticker, isSafeStorageMediaPath } from "@/lib/community";
import { toast } from "@/lib/toast";
import {
  EMOJI_CATEGORIES,
  EMOJI_CATEGORY_TABS,
  loadRecentEmojis,
  recordRecentEmoji,
  type EmojiCategoryId,
} from "@/data/emoji-catalog";
import {
  addWebGalleryFiles,
  canUseDirectoryPicker,
  checkGalleryPermission,
  isNativeGalleryAvailable,
  loadGalleryPhotos,
  requestGalleryAccess,
  resolveGalleryPhotoFile,
  type GalleryPermissionStatus,
  type GalleryPhotoItem,
} from "@/lib/gallery-bridge";

export const REACT_PREFIX = "__SAR_REACT__";
export const EMOJI_PREFIX = "__SAR_EMOJI__";

export const QUICK_REACTIONS = ["👍", "❤️", "😂", "😮", "😢", "🙏"];

export const COMMON_EMOJIS = [
  "😀", "😃", "😄", "😁", "😅", "😂", "🤣", "😊",
  "😇", "😉", "😍", "🥰", "😘", "😎", "🤩", "🥳",
  "🤗", "🤔", "🤫", "🫡", "😐", "🙄", "😮", "😱",
  "😢", "😭", "😤", "😡", "🤯", "😴", "🤒", "🫶",
  "👍", "👎", "👏", "🙌", "🙏", "💪", "🤝", "✌️",
  "🤞", "👌", "🤙", "👋", "❤️", "🧡", "💛", "💚",
  "💙", "🖤", "💔", "❤️‍🔥", "✨", "🔥", "💯", "🎉",
  "🎊", "⚡", "🌟", "☕", "🏃", "🚴", "🏋️", "💧",
  "🥗", "🍎", "🥑", "🍌", "🏆", "🥇", "📍", "👀",
];

export type CustomEmoji = {
  id: string;
  name: string;
  src: string;
  createdAt: number;
};

export type ReactionPayload = {
  seq: number;
  emoji: string;
  action: "add" | "remove";
  name?: string;
  src?: string;
  customId?: string;
};

export type CustomEmojiPayload = {
  id?: string;
  name: string;
  src?: string;
  sp?: string;
  v?: number;
};

export type AggregatedReaction = {
  key: string;
  emoji: string;
  src?: string;
  customId?: string;
  name?: string;
  count: number;
  mine: boolean;
  senders: string[];
};

const CUSTOM_EMOJIS_KEY = "sar_custom_emojis_v1";
const MAX_CUSTOM_EMOJIS = 48;
const MAX_STICKER_DATA_LEN = 3_000_000;
const MAX_INLINE_LS_LEN = 28_000;
const MAX_REACT_DATA_LEN = 42_000;
const SAFE_STICKER_ID_RE = /^[a-zA-Z0-9_-]{4,64}$/;

export function isSafeCustomEmojiSrc(src: unknown, maxLen = MAX_STICKER_DATA_LEN): src is string {
  if (typeof src !== "string" || src.length === 0 || src.length > maxLen) return false;
  return /^data:image\/(?:png|webp|jpeg|gif);base64,[A-Za-z0-9+/=]+$/.test(src);
}

export function isSafeStickerId(id: unknown): id is string {
  return typeof id === "string" && SAFE_STICKER_ID_RE.test(id);
}

export function parseReaction(text: string): ReactionPayload | null {
  if (!text || !text.startsWith(REACT_PREFIX)) return null;
  try {
    const raw = JSON.parse(text.slice(REACT_PREFIX.length)) as Partial<ReactionPayload>;
    if (typeof raw.seq !== "number" || !Number.isFinite(raw.seq)) return null;
    if (raw.action !== "add" && raw.action !== "remove") return null;
    const emoji = typeof raw.emoji === "string" ? raw.emoji.trim().slice(0, 32) : "";
    const hasSrc = isSafeCustomEmojiSrc(raw.src, MAX_REACT_DATA_LEN);
    const hasCustomId = isSafeStickerId(raw.customId);
    if (!emoji && !hasSrc && !hasCustomId) return null;
    return {
      seq: raw.seq,
      emoji: emoji || "emoji",
      action: raw.action,
      name: typeof raw.name === "string" ? raw.name.slice(0, 40) : undefined,
      src: hasSrc ? raw.src : undefined,
      customId: hasCustomId ? raw.customId : undefined,
    };
  } catch {
    return null;
  }
}

export function parseCustomEmoji(text: string): CustomEmojiPayload | null {
  if (!text || !text.startsWith(EMOJI_PREFIX)) return null;
  try {
    const raw = JSON.parse(text.slice(EMOJI_PREFIX.length)) as Partial<CustomEmojiPayload>;
    const name = typeof raw.name === "string" ? raw.name.trim().slice(0, 40) : "Figurinha";
    if (isSafeStickerId(raw.id)) {
      return {
        id: raw.id,
        name: name || "Figurinha",
        src: isSafeCustomEmojiSrc(raw.src, MAX_STICKER_DATA_LEN) ? raw.src : undefined,
        sp: isSafeStorageMediaPath(raw.sp) ? raw.sp : undefined,
        v: typeof raw.v === "number" ? raw.v : 2,
      };
    }
    if (!isSafeCustomEmojiSrc(raw.src, MAX_STICKER_DATA_LEN)) return null;
    return { name: name || "Figurinha", src: raw.src };
  } catch {
    return null;
  }
}

type StoredCustomEmojiMeta = {
  id: string;
  name: string;
  src?: string;
  createdAt: number;
};

function readRawCustomEmojiMetas(): StoredCustomEmojiMeta[] {
  try {
    const raw = localStorage.getItem(CUSTOM_EMOJIS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is StoredCustomEmojiMeta =>
          Boolean(item) &&
          typeof item === "object" &&
          typeof (item as StoredCustomEmojiMeta).id === "string" &&
          typeof (item as StoredCustomEmojiMeta).name === "string",
      )
      .slice(0, MAX_CUSTOM_EMOJIS);
  } catch {
    return [];
  }
}

export function loadCustomEmojis(): CustomEmoji[] {
  const metas = readRawCustomEmojiMetas();
  const out: CustomEmoji[] = [];
  for (const m of metas) {
    const cachedSrc = getCachedLocalStickerSync(m.id);
    const candidate =
      (cachedSrc && isSafeCustomEmojiSrc(cachedSrc, MAX_STICKER_DATA_LEN) ? cachedSrc : null) ||
      (isSafeCustomEmojiSrc(m.src, MAX_STICKER_DATA_LEN) ? m.src : null);
    if (candidate) {
      out.push({
        id: m.id,
        name: m.name,
        src: candidate,
        createdAt: Number(m.createdAt) || Date.now(),
      });
    }
  }
  return out;
}

export async function hydrateCustomEmojis(): Promise<CustomEmoji[]> {
  const metas = readRawCustomEmojiMetas();
  const out: CustomEmoji[] = [];
  for (const m of metas) {
    let resolved: string | null = null;
    const localRec = await getLocalSticker(m.id).catch(() => null);
    if (localRec?.src && isSafeCustomEmojiSrc(localRec.src, MAX_STICKER_DATA_LEN)) {
      resolved = localRec.src;
    } else if (isSafeCustomEmojiSrc(m.src, MAX_STICKER_DATA_LEN)) {
      resolved = m.src;
      void saveLocalSticker({ id: m.id, name: m.name, src: m.src }).catch(() => undefined);
    }
    if (resolved) {
      out.push({
        id: m.id,
        name: m.name,
        src: resolved,
        createdAt: Number(m.createdAt) || Date.now(),
      });
    }
  }
  return out;
}

function persistCustomEmojiMetas(list: CustomEmoji[]): void {
  const compact: StoredCustomEmojiMeta[] = list.slice(0, MAX_CUSTOM_EMOJIS).map((item) => ({
    id: item.id,
    name: item.name,
    // Figurinhas grandes/GIFs ficam em IndexedDB para nunca estourar a quota do localStorage.
    src: item.src.length <= MAX_INLINE_LS_LEN ? item.src : "",
    createdAt: item.createdAt,
  }));
  try {
    localStorage.setItem(CUSTOM_EMOJIS_KEY, JSON.stringify(compact));
  } catch {
    try {
      const noSrc = compact.map((m) => ({ id: m.id, name: m.name, src: "", createdAt: m.createdAt }));
      localStorage.setItem(CUSTOM_EMOJIS_KEY, JSON.stringify(noSrc));
    } catch {
      /* localStorage indisponível */
    }
  }
}

export function saveCustomEmoji(item: CustomEmoji): CustomEmoji[] {
  const cur = loadCustomEmojis().filter((e) => e.id !== item.id);
  const metasBefore = readRawCustomEmojiMetas().filter((m) => m.id !== item.id);
  // Atualiza cache síncrono e IndexedDB imediatamente para o loadCustomEmojis() encontrar o src.
  void saveLocalSticker({ id: item.id, name: item.name, src: item.src }).catch(() => undefined);
  const merged = [item, ...cur].slice(0, MAX_CUSTOM_EMOJIS);
  // Garante preservação dos metadados mesmo que algum outro item ainda não esteja no cache síncrono.
  const mergedMetas: CustomEmoji[] = [
    item,
    ...metasBefore.map((m) => {
      const found = cur.find((x) => x.id === m.id);
      return found ?? { id: m.id, name: m.name, src: m.src || "", createdAt: m.createdAt };
    }),
  ].slice(0, MAX_CUSTOM_EMOJIS);
  persistCustomEmojiMetas(mergedMetas);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("sar:stickers-updated"));
  }
  return merged;
}

export function removeCustomEmoji(id: string): CustomEmoji[] {
  const metas = readRawCustomEmojiMetas().filter((e) => e.id !== id);
  try {
    localStorage.setItem(CUSTOM_EMOJIS_KEY, JSON.stringify(metas));
  } catch {
    /* ignore */
  }
  void deleteLocalSticker(id).catch(() => undefined);
  const next = loadCustomEmojis().filter((e) => e.id !== id);
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("sar:stickers-updated"));
  }
  return next;
}

function readBlobAsDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error ?? new Error("Não foi possível ler a imagem."));
    reader.readAsDataURL(blob);
  });
}

export function dataUrlToUploadBlob(dataUrl: string): {
  blob: Blob;
  contentType: string;
  ext: string;
} {
  const comma = dataUrl.indexOf(",");
  const header = dataUrl.slice(0, comma);
  const b64 = dataUrl.slice(comma + 1);
  const mime = header.match(/^data:(image\/[a-z0-9+.-]+);base64$/i)?.[1] || "image/webp";
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  const ext =
    mime === "image/gif"
      ? "gif"
      : mime === "image/png"
        ? "png"
        : mime === "image/jpeg"
          ? "jpg"
          : "webp";
  return { blob: new Blob([bytes], { type: mime }), contentType: mime, ext };
}

export async function resizeImageToEmojiDataUrl(
  file: File,
  maxDim = 320,
  quality = 0.92,
): Promise<string> {
  const looksImage =
    file.type.startsWith("image/") ||
    /\.(jpe?g|png|webp|gif|heic|heif|bmp|avif)$/i.test(file.name || "");
  if (!looksImage) {
    throw new Error("Seleciona uma imagem válida da galeria.");
  }

  // Preserva GIF animado intacto sem passar por canvas!
  const isGif = file.type === "image/gif" || /\.gif$/i.test(file.name || "");
  if (isGif) {
    if (file.size > 2_200_000) {
      throw new Error("O GIF é demasiado grande para figurinha (máx. 2,2 MB).");
    }
    const rawGif = await readBlobAsDataUrl(file);
    if (!isSafeCustomEmojiSrc(rawGif, MAX_STICKER_DATA_LEN)) {
      throw new Error("GIF inválido para figurinha.");
    }
    return rawGif;
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Não foi possível carregar a imagem."));
      el.src = objectUrl;
    });
    const canvas = document.createElement("canvas");
    const size = Math.max(64, Math.min(maxDim, 360));
    canvas.width = size;
    canvas.height = size;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("Não foi possível processar a imagem.");

    // Crop quadrado centrado preservando proporção e nitidez.
    const sw = img.naturalWidth || img.width;
    const sh = img.naturalHeight || img.height;
    const side = Math.min(sw, sh);
    const sx = (sw - side) / 2;
    const sy = (sh - side) / 2;
    ctx.clearRect(0, 0, size, size);
    ctx.drawImage(img, sx, sy, side, side, 0, 0, size, size);

    let dataUrl = canvas.toDataURL("image/webp", quality);
    if (!dataUrl.startsWith("data:image/webp") || dataUrl.length > MAX_STICKER_DATA_LEN) {
      dataUrl = canvas.toDataURL("image/png");
    }
    if (dataUrl.length > MAX_STICKER_DATA_LEN) {
      dataUrl = canvas.toDataURL("image/jpeg", 0.88);
    }
    if (!isSafeCustomEmojiSrc(dataUrl, MAX_STICKER_DATA_LEN)) {
      throw new Error("A imagem é demasiado grande para usar como figurinha.");
    }
    return dataUrl;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function makeCompactStickerDataUrl(src: string, maxChars = 3100): Promise<string> {
  if (!isSafeCustomEmojiSrc(src, MAX_STICKER_DATA_LEN)) {
    throw new Error("Figurinha inválida.");
  }
  if (src.length <= maxChars) return src;
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Não foi possível processar a figurinha."));
    el.src = src;
  });
  for (const [dim, q] of [
    [96, 0.72],
    [80, 0.62],
    [64, 0.56],
    [52, 0.5],
  ] as const) {
    const canvas = document.createElement("canvas");
    canvas.width = dim;
    canvas.height = dim;
    const ctx = canvas.getContext("2d");
    if (!ctx) continue;
    ctx.drawImage(img, 0, 0, dim, dim);
    let out = canvas.toDataURL("image/webp", q);
    if (!out.startsWith("data:image/webp") || out.length > maxChars) {
      out = canvas.toDataURL("image/jpeg", q);
    }
    if (out.length <= maxChars) return out;
  }
  return src.slice(0, maxChars);
}

export async function makeReactionThumbDataUrl(src: string): Promise<string> {
  if (!isSafeCustomEmojiSrc(src, MAX_STICKER_DATA_LEN)) {
    throw new Error("Figurinha inválida.");
  }
  if (src.length <= MAX_REACT_DATA_LEN) return src;
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error("Não foi possível ler a figurinha."));
    el.src = src;
  });
  const canvas = document.createElement("canvas");
  canvas.width = 56;
  canvas.height = 56;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Falha ao reduzir a figurinha.");
  ctx.drawImage(img, 0, 0, 56, 56);
  let out = canvas.toDataURL("image/webp", 0.72);
  if (!out.startsWith("data:image/webp") || out.length > MAX_REACT_DATA_LEN) {
    out = canvas.toDataURL("image/jpeg", 0.65);
  }
  return out;
}

/** Resolve mídia da figurinha localmente (cache/IDB) ou via Storage/relay efémero com ACK. */
export function StickerMedia({
  id,
  src,
  sp,
  name,
  conversationId,
  isGroup,
  className = "size-28 rounded-none object-cover",
  onResolved,
}: {
  id?: string;
  src?: string;
  sp?: string;
  name?: string;
  conversationId?: string;
  isGroup?: boolean;
  className?: string;
  onResolved?: (src: string) => void;
}) {
  const initialSrc =
    (src && isSafeCustomEmojiSrc(src, MAX_STICKER_DATA_LEN) ? src : null) ||
    (id ? getCachedLocalStickerSync(id) : null);

  const [resolvedSrc, setResolvedSrc] = useState<string | null>(initialSrc);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (src && isSafeCustomEmojiSrc(src, MAX_STICKER_DATA_LEN)) {
      setResolvedSrc(src);
      setFailed(false);
      onResolved?.(src);
      return;
    }
    if (!id) {
      setResolvedSrc(null);
      setFailed(true);
      return;
    }
    const syncCached = getCachedLocalStickerSync(id);
    if (syncCached) {
      setResolvedSrc(syncCached);
      setFailed(false);
      onResolved?.(syncCached);
      return;
    }
    let cancelled = false;
    setResolvedSrc(null);
    setFailed(false);
    void (async () => {
      try {
        const localRec = await getLocalSticker(id);
        if (cancelled) return;
        if (localRec?.src && isSafeCustomEmojiSrc(localRec.src, MAX_STICKER_DATA_LEN)) {
          setResolvedSrc(localRec.src);
          onResolved?.(localRec.src);
          return;
        }
        const fetched = await fetchAndAckTransientSticker(id, {
          storagePath: sp,
          name,
          conversationId,
          isGroup,
          ack: true,
        });
        if (cancelled) return;
        if (fetched && isSafeCustomEmojiSrc(fetched, MAX_STICKER_DATA_LEN)) {
          setResolvedSrc(fetched);
          onResolved?.(fetched);
          return;
        }
        setFailed(true);
      } catch {
        if (!cancelled) setFailed(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [id, src, sp, name, conversationId, isGroup, onResolved]);

  if (resolvedSrc) {
    return <img src={resolvedSrc} alt={name || "Figurinha"} className={className} />;
  }
  if (failed) {
    return (
      <span
        className={`flex items-center justify-center bg-black/[0.06] text-[11px] font-bold text-black/50 ${className}`}
      >
        {name ? name.slice(0, 8) : "😊"}
      </span>
    );
  }
  return <span aria-hidden="true" className={`block animate-pulse bg-black/[0.08] ${className}`} />;
}

/** Menu deslizante inferior ao tocar numa figurinha / GIF animado no chat:
 *  - Criador/dono: vê a figurinha em grande, edita o nome ou substitui a imagem/GIF.
 *  - Outro utilizador sem a figurinha: vê e toca em "Roubar figurinha" para guardar nas suas. */
export function StickerInspectorSheet({
  payload,
  mine,
  senderName,
  conversationId,
  isGroup,
  customEmojis,
  onCustomEmojisChange,
  onClose,
}: {
  payload: CustomEmojiPayload;
  mine: boolean;
  senderName?: string;
  conversationId?: string;
  isGroup?: boolean;
  customEmojis: CustomEmoji[];
  onCustomEmojisChange: (next: CustomEmoji[]) => void;
  onClose: () => void;
}) {
  const dragControls = useDragControls();
  const editFileRef = useRef<HTMLInputElement>(null);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(
    (payload.src && isSafeCustomEmojiSrc(payload.src, MAX_STICKER_DATA_LEN) ? payload.src : null) ||
      (payload.id ? getCachedLocalStickerSync(payload.id) : null),
  );
  const ownedSticker =
    customEmojis.find((e) => (payload.id && e.id === payload.id) || (resolvedSrc && e.src === resolvedSrc)) ||
    null;

  const [nameDraft, setNameDraft] = useState(ownedSticker?.name || payload.name || "Figurinha");
  const [saving, setSaving] = useState(false);
  const [justStole, setJustStole] = useState(false);

  useEffect(() => {
    setNameDraft(ownedSticker?.name || payload.name || "Figurinha");
  }, [ownedSticker?.name, payload.name]);

  const isOwnerOrCreator = Boolean(ownedSticker || mine);
  const isAnimatedGif = Boolean(resolvedSrc?.startsWith("data:image/gif"));

  const ensureResolvedSrc = async (): Promise<string | null> => {
    if (resolvedSrc && isSafeCustomEmojiSrc(resolvedSrc, MAX_STICKER_DATA_LEN)) {
      return resolvedSrc;
    }
    if (payload.id) {
      const local = await getLocalSticker(payload.id).catch(() => null);
      if (local?.src && isSafeCustomEmojiSrc(local.src, MAX_STICKER_DATA_LEN)) {
        setResolvedSrc(local.src);
        return local.src;
      }
      const fetched = await fetchAndAckTransientSticker(payload.id, {
        storagePath: payload.sp,
        name: payload.name,
        conversationId,
        isGroup,
        ack: true,
      }).catch(() => null);
      if (fetched && isSafeCustomEmojiSrc(fetched, MAX_STICKER_DATA_LEN)) {
        setResolvedSrc(fetched);
        return fetched;
      }
    }
    return null;
  };

  const handleSaveName = async () => {
    const clean = nameDraft.trim().slice(0, 40) || "Figurinha";
    setSaving(true);
    try {
      const src = ownedSticker?.src || (await ensureResolvedSrc());
      if (!src) {
        toast.error("Ainda a carregar a figurinha...");
        return;
      }
      const targetId =
        ownedSticker?.id ||
        (isSafeStickerId(payload.id)
          ? payload.id
          : `ce_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
      const updated: CustomEmoji = {
        id: targetId,
        name: clean,
        src,
        createdAt: ownedSticker?.createdAt || Date.now(),
      };
      onCustomEmojisChange(saveCustomEmoji(updated));
      toast.success("Nome da figurinha atualizado");
    } finally {
      setSaving(false);
    }
  };

  const handleReplaceImage = async (file: File | null) => {
    if (!file) return;
    setSaving(true);
    try {
      const nextSrc = await resizeImageToEmojiDataUrl(file, 320, 0.92);
      const cleanName =
        nameDraft.trim().slice(0, 40) ||
        file.name.replace(/\.[^.]+$/, "").trim().slice(0, 24) ||
        "Figurinha";
      const targetId =
        ownedSticker?.id ||
        (isSafeStickerId(payload.id)
          ? payload.id
          : `ce_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`);
      const updated: CustomEmoji = {
        id: targetId,
        name: cleanName,
        src: nextSrc,
        createdAt: ownedSticker?.createdAt || Date.now(),
      };
      setResolvedSrc(nextSrc);
      onCustomEmojisChange(saveCustomEmoji(updated));
      toast.success("Figurinha editada e guardada");
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Erro ao editar a figurinha.");
    } finally {
      setSaving(false);
      if (editFileRef.current) editFileRef.current.value = "";
    }
  };

  const handleStealSticker = async () => {
    setSaving(true);
    try {
      const src = await ensureResolvedSrc();
      if (!src) {
        toast.error("Não foi possível descarregar a figurinha.");
        return;
      }
      const cleanName = (payload.name || "Figurinha").trim().slice(0, 40) || "Figurinha";
      const newId = `ce_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const stolen: CustomEmoji = {
        id: newId,
        name: cleanName,
        src,
        createdAt: Date.now(),
      };
      onCustomEmojisChange(saveCustomEmoji(stolen));
      setJustStole(true);
      toast.success("Figurinha roubada e guardada nas tuas figurinhas");
    } finally {
      setSaving(false);
    }
  };

  if (typeof document === "undefined") return null;

  return createPortal(
    <motion.div
      data-no-elastic="1"
      data-no-swipe="1"
      className="fixed inset-0 z-[75] flex items-end justify-center"
      initial={false}
    >
      <motion.button
        type="button"
        aria-label="Fechar"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        transition={{ duration: 0.18 }}
        onClick={onClose}
        className="absolute inset-0 bg-black/50 backdrop-blur-[2px]"
      />
      <motion.div
        initial={{ opacity: 0, y: 56, scaleX: 0.9, scaleY: 1.12 }}
        animate={{ opacity: 1, y: 0, scaleX: 1, scaleY: 1 }}
        exit={{ opacity: 0, y: 40, scaleX: 0.94, scaleY: 1.06 }}
        transition={{ type: "spring", stiffness: 380, damping: 25, mass: 0.8 }}
        drag="y"
        dragListener={false}
        dragControls={dragControls}
        dragConstraints={{ top: 0, bottom: 0 }}
        dragElastic={{ top: 0, bottom: 0.6 }}
        dragMomentum={false}
        dragSnapToOrigin
        onDragEnd={(_, info) => {
          if (info.offset.y > 90 || info.velocity.y > 550) onClose();
        }}
        style={{
          maxHeight: "calc(100dvh - max(12px, env(safe-area-inset-top, 12px)))",
          paddingBottom: "calc(var(--android-nav-bottom, 12px) + var(--safe-bottom, 0px) + 18px)",
        }}
        onClick={(e) => e.stopPropagation()}
        className="relative flex w-full max-w-[560px] flex-col overflow-hidden rounded-t-[28px] bg-white shadow-[0_-18px_50px_rgba(0,0,0,0.3)]"
      >
        <input
          ref={editFileRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => void handleReplaceImage(e.target.files?.[0] ?? null)}
        />

        <div
          aria-hidden="true"
          data-no-elastic="1"
          data-no-swipe="1"
          onPointerDown={(e) => {
            e.stopPropagation();
            dragControls.start(e);
          }}
          onTouchStart={(e) => e.stopPropagation()}
          onTouchMove={(e) => e.stopPropagation()}
          className="shrink-0 cursor-grab touch-none select-none px-5 pt-3 pb-2 active:cursor-grabbing"
        >
          <div className="mx-auto h-1.5 w-12 rounded-full bg-black/20" />
        </div>

        <div className="min-h-0 overflow-y-auto px-5 pt-1 pb-2">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate text-[17px] font-bold text-black">
                {ownedSticker?.name || payload.name || "Figurinha"}
              </p>
              <p className="text-[12px] font-medium text-black/50">
                {isAnimatedGif ? "GIF animado" : "Figurinha"}
                {" · "}
                {mine
                  ? "Enviada por ti"
                  : senderName
                    ? `Enviada por ${senderName}`
                    : "Recebida no chat"}
              </p>
            </div>
            <button
              type="button"
              aria-label="Fechar"
              onClick={onClose}
              className="pressable flex size-8 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-black/70"
            >
              <X className="size-4" strokeWidth={2.2} />
            </button>
          </div>

          {/* Pré-visualização nítida em tamanho grande */}
          <div className="mt-4 flex items-center justify-center rounded-[24px] bg-black/[0.035] p-5">
            <StickerMedia
              id={payload.id}
              src={resolvedSrc || payload.src}
              sp={payload.sp}
              name={payload.name}
              conversationId={conversationId}
              isGroup={isGroup}
              onResolved={setResolvedSrc}
              className="size-44 rounded-none object-contain"
            />
          </div>

          {isOwnerOrCreator ? (
            <div className="mt-4 space-y-2.5">
              <div className="space-y-1.5 rounded-3xl bg-black/[0.04] p-3.5">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-black/50">
                  Nome da figurinha
                </label>
                <div className="flex items-center gap-2">
                  <input
                    value={nameDraft}
                    onChange={(e) => setNameDraft(e.target.value)}
                    maxLength={40}
                    placeholder="Dar nome à figurinha..."
                    className="min-w-0 flex-1 rounded-2xl bg-white px-3.5 py-2.5 text-[14px] font-semibold text-black outline-none ring-1 ring-black/[0.08] placeholder:text-black/35 focus:ring-2 focus:ring-[#aeff00]"
                  />
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSaveName()}
                    className="pressable flex shrink-0 items-center gap-1.5 rounded-2xl bg-black px-4 py-2.5 text-[13px] font-bold text-[#aeff00] disabled:opacity-50"
                  >
                    {saving ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" strokeWidth={2.4} />}
                    Guardar
                  </button>
                </div>
              </div>

              <button
                type="button"
                disabled={saving}
                onClick={() => editFileRef.current?.click()}
                className="pressable flex w-full items-center justify-center gap-2 rounded-2xl bg-black/[0.06] px-4 py-3 text-[14px] font-bold text-black disabled:opacity-50"
              >
                <Pencil className="size-4" strokeWidth={2} />
                Editar figurinha (trocar imagem ou GIF)
              </button>

              {ownedSticker && (
                <button
                  type="button"
                  onClick={() => {
                    onCustomEmojisChange(removeCustomEmoji(ownedSticker.id));
                    toast.success("Figurinha removida da tua coleção");
                    onClose();
                  }}
                  className="pressable flex w-full items-center justify-center gap-2 rounded-2xl bg-red-50 px-4 py-2.5 text-[13.5px] font-bold text-red-600"
                >
                  <Trash2 className="size-4" strokeWidth={2} />
                  Remover das minhas figurinhas
                </button>
              )}
            </div>
          ) : (
            <div className="mt-4 space-y-2.5">
              {justStole ? (
                <div className="flex items-center justify-center gap-2 rounded-2xl bg-[#ecffbf] px-4 py-3.5 text-[14px] font-bold text-[#2f4a00]">
                  <Check className="size-4" strokeWidth={2.5} />
                  Figurinha guardada na tua coleção
                </div>
              ) : (
                <button
                  type="button"
                  disabled={saving || !resolvedSrc}
                  onClick={() => void handleStealSticker()}
                  className="pressable flex w-full items-center justify-center gap-2 rounded-2xl bg-black px-4 py-3.5 text-[15px] font-bold text-[#aeff00] disabled:opacity-50"
                >
                  {saving ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : (
                    <CopyPlus className="size-4.5" strokeWidth={2.1} />
                  )}
                  Roubar figurinha
                </button>
              )}
            </div>
          )}
        </div>
      </motion.div>
    </motion.div>,
    document.body,
  );
}

export function makeReactionKey(emoji: string, customIdOrName?: string, isCustom?: boolean): string {
  if (isCustom) return `c:${(customIdOrName || emoji).toLowerCase()}`;
  return `u:${emoji}`;
}

export function aggregateReactions(
  allMsgs: { seq: number; senderId: string; text: string; mine: boolean; deleted: boolean; ts: number }[],
  myId: string,
): Map<number, AggregatedReaction[]> {
  const byTarget = new Map<
    number,
    Map<string, { emoji: string; src?: string; customId?: string; name?: string; senders: Set<string> }>
  >();
  const ordered = [...allMsgs].sort((a, b) => a.ts - b.ts || a.seq - b.seq);

  for (const m of ordered) {
    if (m.deleted) continue;
    const r = parseReaction(m.text);
    if (!r) continue;
    const sender = m.mine ? myId : m.senderId;
    if (!sender) continue;
    const isCustom = Boolean(r.src || r.customId);
    const key = makeReactionKey(r.emoji, r.customId || r.name, isCustom);
    let targetMap = byTarget.get(r.seq);
    if (!targetMap) {
      targetMap = new Map();
      byTarget.set(r.seq, targetMap);
    }
    if (r.action === "remove") {
      const entry = targetMap.get(key);
      if (entry) {
        entry.senders.delete(sender);
        if (entry.senders.size === 0) targetMap.delete(key);
      }
      continue;
    }
    let entry = targetMap.get(key);
    if (!entry) {
      entry = { emoji: r.emoji, src: r.src, customId: r.customId, name: r.name, senders: new Set() };
      targetMap.set(key, entry);
    } else {
      if (r.src && !entry.src) entry.src = r.src;
      if (r.customId && !entry.customId) entry.customId = r.customId;
    }
    entry.senders.add(sender);
  }

  const out = new Map<number, AggregatedReaction[]>();
  for (const [targetSeq, map] of byTarget.entries()) {
    const items: AggregatedReaction[] = [];
    for (const [key, v] of map.entries()) {
      if (v.senders.size === 0) continue;
      items.push({
        key,
        emoji: v.emoji,
        src: v.src,
        customId: v.customId,
        name: v.name,
        count: v.senders.size,
        mine: v.senders.has(myId),
        senders: [...v.senders],
      });
    }
    if (items.length > 0) out.set(targetSeq, items);
  }
  return out;
}

/** Barra flutuante de reações rápidas ancorada à mensagem selecionada. */
export function MessageReactionBar({
  mine,
  placeBelow,
  onReact,
  onOpenMore,
}: {
  mine: boolean;
  placeBelow?: boolean;
  onReact: (emoji: string) => void;
  onOpenMore: () => void;
}) {
  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.88, y: placeBelow ? -6 : 6 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.88, y: placeBelow ? -4 : 4 }}
      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
      data-no-swipe="1"
      onClick={(e) => e.stopPropagation()}
      className={`absolute z-30 flex items-center gap-0.5 rounded-full bg-white px-2 py-1.5 shadow-[0_12px_32px_rgba(0,0,0,0.18)] ring-1 ring-black/[0.08] ${
        placeBelow ? "top-full mt-2" : "bottom-full mb-2"
      } ${mine ? "right-0" : "left-0"}`}
    >
      {QUICK_REACTIONS.map((emoji) => (
        <button
          key={emoji}
          type="button"
          aria-label={`Reagir com ${emoji}`}
          onClick={(e) => {
            e.stopPropagation();
            onReact(emoji);
          }}
          className="pressable flex size-9 items-center justify-center rounded-full text-[20px] leading-none hover:bg-black/[0.06]"
        >
          {emoji}
        </button>
      ))}
      <button
        type="button"
        aria-label="Mais emojis ou figurinhas"
        title="Mais emojis ou figurinhas"
        onClick={(e) => {
          e.stopPropagation();
          onOpenMore();
        }}
        className="pressable ml-0.5 flex size-8 items-center justify-center rounded-full bg-black/[0.06] text-black hover:bg-black hover:text-[#aeff00]"
      >
        <Plus className="size-4" strokeWidth={2.2} />
      </button>
    </motion.div>
  );
}

/** Chips de reações agregadas por baixo de uma bolha de mensagem (com contagem e detalhes ao tocar). */
export function MessageReactionsRow({
  reactions,
  mine,
  onInspect,
}: {
  reactions: AggregatedReaction[];
  mine: boolean;
  onInspect: (key: string) => void;
}) {
  if (reactions.length === 0) return null;
  const totalCount = reactions.reduce((sum, r) => sum + r.count, 0);
  return (
    <div
      data-no-swipe="1"
      className={`mt-1 flex flex-wrap items-center gap-1 ${mine ? "justify-end" : "justify-start"}`}
    >
      {reactions.map((r) => (
        <button
          key={r.key}
          type="button"
          data-msg-action="1"
          aria-label={`Ver quem reagiu com ${r.name || r.emoji} (${r.count})`}
          onClick={(e) => {
            e.stopPropagation();
            onInspect(r.key);
          }}
          className={`pressable inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-bold shadow-[0_2px_8px_rgba(0,0,0,0.06)] ring-1 transition-colors ${
            r.mine
              ? "bg-black text-[#aeff00] ring-black"
              : "bg-white text-black ring-black/[0.1]"
          }`}
        >
          {r.src || r.customId ? (
            <StickerMedia
              id={r.customId}
              src={r.src}
              name={r.name}
              className="size-4 rounded-none object-cover"
            />
          ) : (
            <span className="text-[13px] leading-none">{r.emoji}</span>
          )}
          <span className="tabular-nums">{r.count}</span>
        </button>
      ))}
      {reactions.length > 1 && (
        <button
          type="button"
          data-msg-action="1"
          aria-label={`Ver todas as ${totalCount} reações`}
          onClick={(e) => {
            e.stopPropagation();
            onInspect("all");
          }}
          className="pressable inline-flex items-center rounded-full bg-black/[0.06] px-2 py-0.5 text-[11px] font-bold text-black/65 hover:bg-black/[0.1]"
        >
          {totalCount}
        </button>
      )}
    </div>
  );
}

export type ReactionSenderInfo = {
  id: string;
  name: string;
  avatarUrl?: string | null;
  isMe: boolean;
};

/** Card inline flutuante que mostra quem reagiu e quantas pessoas usaram cada emoji. */
export function ReactionDetailsCard({
  reactions,
  initialKey,
  resolveSender,
  onRemoveMine,
  onClose,
}: {
  reactions: AggregatedReaction[];
  initialKey: string;
  resolveSender: (senderId: string) => ReactionSenderInfo;
  onRemoveMine: (r: AggregatedReaction) => void;
  onClose: () => void;
}) {
  const [filterKey, setFilterKey] = useState<string>(initialKey || "all");
  const totalReactions = reactions.reduce((sum, r) => sum + r.count, 0);
  const uniquePeople = new Set<string>();
  for (const r of reactions) {
    for (const s of r.senders) uniquePeople.add(s);
  }
  const activeKey =
    filterKey === "all" || reactions.some((r) => r.key === filterKey) ? filterKey : "all";

  const rows: { reaction: AggregatedReaction; sender: ReactionSenderInfo }[] = [];
  for (const r of reactions) {
    if (activeKey !== "all" && r.key !== activeKey) continue;
    for (const sid of r.senders) {
      rows.push({ reaction: r, sender: resolveSender(sid) });
    }
  }
  rows.sort((a, b) => Number(b.sender.isMe) - Number(a.sender.isMe));

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.94 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.94 }}
      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
      data-no-swipe="1"
      onClick={(e) => e.stopPropagation()}
      className="w-full max-w-[340px] overflow-hidden rounded-[26px] bg-white shadow-[0_24px_60px_rgba(0,0,0,0.26)] ring-1 ring-black/[0.08]"
    >
      <div className="flex items-center justify-between gap-2 px-4 pt-4 pb-2.5">
        <div className="min-w-0">
          <p className="text-[16px] font-bold text-black">Reações</p>
          <p className="text-[12px] font-medium text-black/50 tabular-nums">
            {totalReactions} {totalReactions === 1 ? "reação" : "reações"} ·{" "}
            {uniquePeople.size} {uniquePeople.size === 1 ? "pessoa" : "pessoas"}
          </p>
        </div>
        <button
          type="button"
          aria-label="Fechar reações"
          onClick={onClose}
          className="pressable flex size-8 shrink-0 items-center justify-center rounded-full bg-black/[0.06] text-black/70"
        >
          <X className="size-4" strokeWidth={2.2} />
        </button>
      </div>

      <div className="flex items-center gap-1.5 overflow-x-auto border-b border-black/[0.06] px-4 pb-2.5 no-scrollbar">
        <button
          type="button"
          onClick={() => setFilterKey("all")}
          className={`pressable inline-flex shrink-0 items-center gap-1 rounded-full px-3 py-1 text-[12px] font-bold transition-colors ${
            activeKey === "all"
              ? "bg-black text-[#aeff00]"
              : "bg-black/[0.05] text-black/65 hover:text-black"
          }`}
        >
          Todas <span className="tabular-nums opacity-80">{totalReactions}</span>
        </button>
        {reactions.map((r) => (
          <button
            key={r.key}
            type="button"
            onClick={() => setFilterKey(r.key)}
            className={`pressable inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-bold transition-colors ${
              activeKey === r.key
                ? "bg-black text-[#aeff00]"
                : "bg-black/[0.05] text-black/75 hover:bg-black/[0.09]"
            }`}
          >
            {r.src || r.customId ? (
              <StickerMedia
                id={r.customId}
                src={r.src}
                name={r.name}
                className="size-4 rounded-none object-cover"
              />
            ) : (
              <span className="text-[14px] leading-none">{r.emoji}</span>
            )}
            <span className="tabular-nums">{r.count}</span>
          </button>
        ))}
      </div>

      <div className="max-h-[250px] divide-y divide-black/[0.05] overflow-y-auto px-4 py-1.5">
        {rows.map(({ reaction, sender }) => {
          const initial = (sender.name.trim()[0] || "?").toUpperCase();
          return (
            <div
              key={`${reaction.key}:${sender.id}`}
              className="flex items-center gap-3 py-2.5"
            >
              <span className="flex size-9 shrink-0 items-center justify-center overflow-hidden rounded-full bg-black text-[13px] font-bold text-[#aeff00]">
                {sender.avatarUrl ? (
                  <img
                    src={sender.avatarUrl}
                    alt={sender.name}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  initial
                )}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-bold text-black">
                  {sender.isMe ? "Tu" : sender.name}
                </span>
                {sender.isMe && (
                  <button
                    type="button"
                    onClick={() => onRemoveMine(reaction)}
                    className="mt-0.5 text-[11.5px] font-semibold text-red-600 hover:underline"
                  >
                    Remover reação
                  </button>
                )}
              </span>
              {reaction.src || reaction.customId ? (
                <StickerMedia
                  id={reaction.customId}
                  src={reaction.src}
                  name={reaction.name}
                  className="size-7 shrink-0 rounded-none object-cover"
                />
              ) : (
                <span className="shrink-0 text-[22px] leading-none">{reaction.emoji}</span>
              )}
            </div>
          );
        })}
      </div>
    </motion.div>
  );
}

function EmojiCategorySvgIcon({
  id,
  className = "size-[18px]",
}: {
  id: EmojiCategoryId;
  className?: string;
}) {
  const sw = 1.9;
  switch (id) {
    case "todas":
      return <LayoutGrid className={className} strokeWidth={sw} />;
    case "recentes":
      return <Clock className={className} strokeWidth={sw} />;
    case "rostos":
      return <Smile className={className} strokeWidth={sw} />;
    case "gestos":
      return <Hand className={className} strokeWidth={sw} />;
    case "coracoes":
      return <Heart className={className} strokeWidth={sw} />;
    case "pessoas":
      return <Users className={className} strokeWidth={sw} />;
    case "animais":
      return <PawPrint className={className} strokeWidth={sw} />;
    case "natureza":
      return <Leaf className={className} strokeWidth={sw} />;
    case "comida":
      return <Utensils className={className} strokeWidth={sw} />;
    case "desporto":
      return <Trophy className={className} strokeWidth={sw} />;
    case "viagem":
      return <Plane className={className} strokeWidth={sw} />;
    case "objetos":
      return <Camera className={className} strokeWidth={sw} />;
    case "simbolos":
      return <Zap className={className} strokeWidth={sw} />;
    case "bandeiras":
      return <Flag className={className} strokeWidth={sw} />;
  }
}

/** Teclado nativo inferior de Emojis por categorias + Figurinhas + Galeria inline com permissão. */
export function BottomEmojiKeyboard({
  customEmojis,
  sendingStickerId,
  onPickUnicode,
  onBackspace,
  onSendSticker,
  onAddFromGallery,
  onOpenPhotoPreview,
  onDeleteCustom,
  onShareLocation,
  onSwitchToKeyboard,
}: {
  customEmojis: CustomEmoji[];
  sendingStickerId?: string | null;
  onPickUnicode: (emoji: string) => void;
  onBackspace: () => void;
  onSendSticker: (item: CustomEmoji) => void;
  onAddFromGallery: (file: File) => Promise<void>;
  onOpenPhotoPreview?: (files: File[]) => void;
  onDeleteCustom: (id: string) => void;
  onShareLocation?: () => void;
  onSwitchToKeyboard?: () => void;
}) {
  const [tab, setTab] = useState<"emojis" | "stickers" | "gallery">("emojis");
  const [emojiCategory, setEmojiCategory] = useState<EmojiCategoryId>("todas");
  const [recentEmojis, setRecentEmojis] = useState<string[]>(() => loadRecentEmojis());
  const [galleryPerm, setGalleryPerm] = useState<GalleryPermissionStatus>("prompt");
  const [galleryPhotos, setGalleryPhotos] = useState<GalleryPhotoItem[]>([]);
  const [galleryHasMore, setGalleryHasMore] = useState(false);
  const [galleryLoading, setGalleryLoading] = useState(false);
  const [selectedPhotoIds, setSelectedPhotoIds] = useState<string[]>([]);
  const [importingPhotoId, setImportingPhotoId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const stickerFileRef = useRef<HTMLInputElement>(null);
  const emojiScrollRef = useRef<HTMLDivElement>(null);
  const galleryInputId = useId();
  const stickerInputId = useId();
  const nativeGallery = isNativeGalleryAvailable();
  const supportsDirPicker = !nativeGallery && canUseDirectoryPicker();

  const pickUnicode = (emoji: string) => {
    setRecentEmojis(recordRecentEmoji(emoji));
    onPickUnicode(emoji);
  };

  const fetchGalleryBatch = useCallback(async (offset = 0, append = false) => {
    setGalleryLoading(true);
    try {
      const res = await loadGalleryPhotos(offset, 48);
      setGalleryPerm(res.granted ? "granted" : "prompt");
      setGalleryHasMore(res.hasMore);
      setGalleryPhotos((prev) => {
        if (!append) return res.photos;
        const seen = new Set(prev.map((p) => p.id));
        return [...prev, ...res.photos.filter((p) => !seen.has(p.id))];
      });
    } catch {
      /* ignore */
    } finally {
      setGalleryLoading(false);
    }
  }, []);

  useEffect(() => {
    if (tab !== "gallery") return;
    let cancelled = false;
    void (async () => {
      const status = await checkGalleryPermission();
      if (cancelled) return;
      setGalleryPerm(status);
      if (status === "granted") {
        await fetchGalleryBatch(0, false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tab, fetchGalleryBatch]);

  const handleRequestGalleryPermission = async () => {
    setUploadError(null);
    const res = await requestGalleryAccess();
    setGalleryPerm(res.status);
    if (res.status === "granted") {
      await fetchGalleryBatch(0, false);
    }
  };

  const handleCreateStickerFile = async (file: File | null) => {
    if (!file) return;
    setUploadError(null);
    setUploading(true);
    try {
      await onAddFromGallery(file);
      setTab("stickers");
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "Erro ao criar figurinha.");
    } finally {
      setUploading(false);
      if (stickerFileRef.current) stickerFileRef.current.value = "";
    }
  };

  const handleWebGalleryFilesSelected = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setUploadError(null);
    const pickedFiles = Array.from(files).filter(
      (f) =>
        f.type.startsWith("image/") ||
        /\.(jpe?g|png|webp|gif|heic|heif|bmp|avif)$/i.test(f.name || ""),
    );
    setGalleryLoading(true);
    try {
      const added = await addWebGalleryFiles(files);
      if (added.length > 0) {
        setGalleryPerm("granted");
        await fetchGalleryBatch(0, false);
      }
      if (pickedFiles.length > 0 && onOpenPhotoPreview) {
        onOpenPhotoPreview(pickedFiles.slice(0, 12));
      }
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "Erro ao carregar fotos.");
    } finally {
      setGalleryLoading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const toggleSelectPhotoId = (id: string) => {
    setSelectedPhotoIds((prev) => {
      if (prev.includes(id)) return prev.filter((x) => x !== id);
      if (prev.length >= 12) return prev;
      return [...prev, id];
    });
  };

  const handleTapGalleryPhoto = async (item: GalleryPhotoItem) => {
    if (uploading || importingPhotoId) return;
    if (selectedPhotoIds.length > 0) {
      toggleSelectPhotoId(item.id);
      return;
    }
    setUploadError(null);
    setImportingPhotoId(item.id);
    setUploading(true);
    try {
      const file = await resolveGalleryPhotoFile(item);
      if (onOpenPhotoPreview) {
        onOpenPhotoPreview([file]);
      } else {
        await onAddFromGallery(file);
        setTab("stickers");
      }
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "Erro ao abrir foto.");
    } finally {
      setImportingPhotoId(null);
      setUploading(false);
    }
  };

  const handleSendSelectedPhotos = async () => {
    if (selectedPhotoIds.length === 0 || uploading) return;
    setUploadError(null);
    setUploading(true);
    try {
      const chosenItems = selectedPhotoIds
        .map((id) => galleryPhotos.find((p) => p.id === id))
        .filter((p): p is GalleryPhotoItem => Boolean(p));
      const files: File[] = [];
      for (const item of chosenItems) {
        files.push(await resolveGalleryPhotoFile(item));
      }
      if (files.length > 0) {
        setSelectedPhotoIds([]);
        if (onOpenPhotoPreview) {
          onOpenPhotoPreview(files);
        } else {
          await onAddFromGallery(files[0]);
          setTab("stickers");
        }
      }
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "Erro ao preparar as fotos.");
    } finally {
      setUploading(false);
    }
  };

  const activeCategorySpec = EMOJI_CATEGORIES.find((c) => c.id === emojiCategory);

  return (
    <motion.div
      initial={{ opacity: 0, y: 28 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, y: 24 }}
      transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
      data-no-swipe="1"
      className="flex shrink-0 flex-col border-t border-black/[0.06] bg-[#f7f7f7] select-none"
      style={{ paddingBottom: "calc(var(--android-nav-bottom, 10px) + var(--safe-bottom, 0px))" }}
    >
      <input
        id={galleryInputId}
        ref={fileRef}
        type="file"
        multiple
        accept="image/*"
        className="hidden"
        onChange={(e) => void handleWebGalleryFilesSelected(e.target.files)}
      />
      <input
        id={stickerInputId}
        ref={stickerFileRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => void handleCreateStickerFile(e.target.files?.[0] ?? null)}
      />

      {uploadError && (
        <p className="mx-3.5 mt-2 rounded-xl bg-red-50 px-3 py-1.5 text-[12px] font-medium text-red-600">
          {uploadError}
        </p>
      )}

      {tab === "emojis" ? (
        <div className="flex h-[264px] flex-col">
          {/* Barra superior apenas com ícones SVG para cada categoria */}
          <div className="flex items-center justify-between gap-1 overflow-x-auto border-b border-black/[0.06] px-2 py-1.5 no-scrollbar">
            {EMOJI_CATEGORY_TABS.map((cat) => {
              const active = emojiCategory === cat.id;
              return (
                <button
                  key={cat.id}
                  type="button"
                  title={cat.label}
                  aria-label={cat.label}
                  onClick={() => {
                    setEmojiCategory(cat.id);
                    emojiScrollRef.current?.scrollTo({ top: 0 });
                  }}
                  className={`pressable flex size-9 shrink-0 items-center justify-center rounded-full transition-colors ${
                    active
                      ? "bg-black text-[#aeff00]"
                      : "bg-transparent text-black/60 hover:bg-black/[0.06] hover:text-black"
                  }`}
                >
                  <EmojiCategorySvgIcon id={cat.id} className="size-[18px]" />
                </button>
              );
            })}
          </div>

          <div
            ref={emojiScrollRef}
            className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2"
          >
            {emojiCategory === "todas" && (
              <div className="space-y-2.5">
                {recentEmojis.length > 0 && (
                  <div className="grid grid-cols-8 gap-1">
                    {recentEmojis.map((emoji) => (
                      <button
                        key={`recent-${emoji}`}
                        type="button"
                        onClick={() => pickUnicode(emoji)}
                        className="pressable flex aspect-square items-center justify-center rounded-xl text-[23px] leading-none active:bg-black/[0.08]"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}
                {EMOJI_CATEGORIES.map((cat, catIdx) => (
                  <div
                    key={cat.id}
                    className={
                      catIdx > 0 || recentEmojis.length > 0
                        ? "border-t border-black/[0.05] pt-2.5"
                        : undefined
                    }
                  >
                    <div className="grid grid-cols-8 gap-1">
                      {cat.emojis.map((emoji, idx) => (
                        <button
                          key={`${cat.id}-${idx}`}
                          type="button"
                          onClick={() => pickUnicode(emoji)}
                          className="pressable flex aspect-square items-center justify-center rounded-xl text-[23px] leading-none active:bg-black/[0.08]"
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {emojiCategory === "recentes" &&
              (recentEmojis.length === 0 ? (
                <div className="flex h-full flex-col items-center justify-center py-8 text-center">
                  <p className="text-[13px] font-medium text-black/45">
                    Os emojis que usares recentemente aparecem aqui.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-8 gap-1">
                  {recentEmojis.map((emoji) => (
                    <button
                      key={`only-recent-${emoji}`}
                      type="button"
                      onClick={() => pickUnicode(emoji)}
                      className="pressable flex aspect-square items-center justify-center rounded-xl text-[23px] leading-none active:bg-black/[0.08]"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              ))}

            {activeCategorySpec && (
              <div className="grid grid-cols-8 gap-1">
                {activeCategorySpec.emojis.map((emoji, idx) => (
                  <button
                    key={`${activeCategorySpec.id}-only-${idx}`}
                    type="button"
                    onClick={() => pickUnicode(emoji)}
                    className="pressable flex aspect-square items-center justify-center rounded-xl text-[23px] leading-none active:bg-black/[0.08]"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : tab === "stickers" ? (
        <div className="flex h-[264px] flex-col">
          <div className="flex items-center justify-between border-b border-black/[0.06] px-3 py-2">
            <p className="text-[12px] font-bold text-black/70">
              As tuas figurinhas{" "}
              {customEmojis.length > 0 && (
                <span className="text-black/40">({customEmojis.length})</span>
              )}
            </p>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-2.5">
            {customEmojis.length === 0 ? (
              <div className="grid grid-cols-4 gap-2">
                <label
                  htmlFor={stickerInputId}
                  aria-label="Criar figurinha"
                  className="pressable flex aspect-square w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-[12px] border border-dashed border-black/25 bg-black/[0.04] text-black/75 hover:border-black/50"
                >
                  <Plus className="size-6" strokeWidth={2.2} />
                  <span className="text-[10px] font-bold">
                    {uploading ? "A criar..." : "Nova"}
                  </span>
                </label>
              </div>
            ) : (
              <div className="grid grid-cols-4 gap-2">
                <label
                  htmlFor={stickerInputId}
                  aria-label="Nova figurinha"
                  className="pressable flex aspect-square w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-[12px] border border-dashed border-black/25 bg-black/[0.04] text-black/75 hover:border-black/50"
                >
                  <Plus className="size-6" strokeWidth={2.2} />
                  <span className="text-[10px] font-bold">
                    {uploading ? "A criar..." : "Nova"}
                  </span>
                </label>
                {customEmojis.map((item) => {
                  const isBusy = sendingStickerId === item.id;
                  return (
                    <div key={item.id} className="relative">
                      <button
                        type="button"
                        title={item.name}
                        disabled={Boolean(sendingStickerId)}
                        onClick={() => onSendSticker(item)}
                        className="pressable relative flex aspect-square w-full items-center justify-center overflow-hidden rounded-none border-0 bg-transparent p-0 ring-0 shadow-none disabled:opacity-60"
                      >
                        <img
                          src={item.src}
                          alt={item.name}
                          className="h-full w-full rounded-none object-cover"
                        />
                        {isBusy && (
                          <span className="absolute inset-0 flex items-center justify-center bg-black/50 text-[#aeff00]">
                            <Loader2 className="size-5 animate-spin" />
                          </span>
                        )}
                      </button>
                      <button
                        type="button"
                        aria-label={`Remover ${item.name}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          onDeleteCustom(item.id);
                        }}
                        className="absolute right-1 top-1 flex size-5 items-center justify-center rounded-full bg-black/80 text-white"
                      >
                        <Trash2 className="size-2.5" strokeWidth={2.2} />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="flex h-[264px] flex-col">
          {galleryPerm !== "granted" ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 px-5 text-center">
              <span className="flex size-11 items-center justify-center rounded-2xl bg-black text-[#aeff00]">
                <ShieldCheck className="size-5" strokeWidth={1.9} />
              </span>
              <div>
                <p className="text-[14px] font-bold text-black">
                  Permitir acesso à galeria
                </p>
                <p className="mt-1 max-w-[270px] text-[12px] leading-snug text-black/55">
                  Autoriza o acesso às fotos do teu dispositivo para enviar fotos ou álbuns diretamente no chat.
                </p>
              </div>
              {nativeGallery || supportsDirPicker ? (
                <div className="flex flex-col items-center gap-2">
                  <button
                    type="button"
                    disabled={galleryLoading}
                    onClick={() => void handleRequestGalleryPermission()}
                    className="pressable flex items-center justify-center gap-2 rounded-2xl bg-black px-4 py-2.5 text-[13px] font-bold text-[#aeff00] disabled:opacity-50"
                  >
                    <ImagePlus className="size-4" strokeWidth={2} />
                    {galleryLoading ? "A carregar fotos..." : "Permitir e ver fotos"}
                  </button>
                  {supportsDirPicker && (
                    <label
                      htmlFor={galleryInputId}
                      className="cursor-pointer text-[11.5px] font-semibold text-black/60 underline"
                    >
                      Ou escolher fotos manualmente
                    </label>
                  )}
                </div>
              ) : (
                <label
                  htmlFor={galleryInputId}
                  className="pressable flex cursor-pointer items-center justify-center gap-2 rounded-2xl bg-black px-4 py-2.5 text-[13px] font-bold text-[#aeff00]"
                >
                  <ImagePlus className="size-4" strokeWidth={2} />
                  {galleryLoading ? "A carregar fotos..." : "Permitir e carregar fotos"}
                </label>
              )}
            </div>
          ) : (
            <>
              <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] px-3 py-2">
                {selectedPhotoIds.length > 0 ? (
                  <>
                    <div className="flex items-center gap-2">
                      <span className="text-[12px] font-bold text-black">
                        {selectedPhotoIds.length} selecionada{selectedPhotoIds.length > 1 ? "s" : ""}
                      </span>
                      <button
                        type="button"
                        onClick={() => setSelectedPhotoIds([])}
                        className="text-[11.5px] font-semibold text-black/55 underline"
                      >
                        Limpar
                      </button>
                    </div>
                    <button
                      type="button"
                      disabled={uploading}
                      onClick={() => void handleSendSelectedPhotos()}
                      className="pressable inline-flex items-center gap-1.5 rounded-xl bg-black px-3 py-1 text-[11.5px] font-bold text-[#aeff00] disabled:opacity-50"
                    >
                      {uploading ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <ImagePlus className="size-3.5" strokeWidth={2.2} />
                      )}
                      Pré-visualizar ({selectedPhotoIds.length})
                    </button>
                  </>
                ) : (
                  <>
                    <p className="text-[12px] font-bold text-black/70">
                      Galeria do dispositivo{" "}
                      {galleryPhotos.length > 0 && (
                        <span className="text-black/40">({galleryPhotos.length})</span>
                      )}
                    </p>
                    <button
                      type="button"
                      aria-label="Atualizar galeria"
                      disabled={galleryLoading}
                      onClick={() => void fetchGalleryBatch(0, false)}
                      className="pressable flex size-7 items-center justify-center rounded-xl bg-white text-black/70 ring-1 ring-black/[0.08] disabled:opacity-40"
                    >
                      <RefreshCw
                        className={`size-3.5 ${galleryLoading ? "animate-spin" : ""}`}
                        strokeWidth={2}
                      />
                    </button>
                  </>
                )}
              </div>

              <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
                {galleryLoading && galleryPhotos.length === 0 ? (
                  <div className="flex h-full items-center justify-center gap-2 text-[12.5px] font-medium text-black/50">
                    <Loader2 className="size-4 animate-spin" />
                    A carregar fotos da galeria...
                  </div>
                ) : galleryPhotos.length === 0 ? (
                  <div className="flex h-full flex-col items-center justify-center gap-2.5 px-4 text-center">
                    <p className="text-[12.5px] font-medium text-black/50">
                      Nenhuma foto carregada ainda neste dispositivo.
                    </p>
                    {nativeGallery ? (
                      <button
                        type="button"
                        onClick={() => void fetchGalleryBatch(0, false)}
                        className="pressable rounded-2xl bg-black px-4 py-2 text-[12.5px] font-bold text-[#aeff00]"
                      >
                        Recarregar galeria
                      </button>
                    ) : (
                      <label
                        htmlFor={galleryInputId}
                        className="pressable cursor-pointer rounded-2xl bg-black px-4 py-2 text-[12.5px] font-bold text-[#aeff00]"
                      >
                        Selecionar fotos do dispositivo
                      </label>
                    )}
                  </div>
                ) : (
                  <>
                    <div className="grid grid-cols-4 gap-1">
                      {!nativeGallery && (
                        <label
                          htmlFor={galleryInputId}
                          aria-label="Adicionar fotos"
                          className="pressable flex aspect-square w-full cursor-pointer flex-col items-center justify-center gap-1 border border-dashed border-black/25 bg-black/[0.04] text-black/75 hover:border-black/50"
                        >
                          <ImagePlus className="size-5" strokeWidth={2} />
                          <span className="text-[10px] font-bold">Adicionar</span>
                        </label>
                      )}
                      {galleryPhotos.map((photo) => {
                        const busy = importingPhotoId === photo.id;
                        const selIndex = selectedPhotoIds.indexOf(photo.id);
                        const isSelected = selIndex !== -1;
                        return (
                          <div key={photo.id} className="relative aspect-square w-full">
                            <button
                              type="button"
                              disabled={uploading}
                              onClick={() => void handleTapGalleryPhoto(photo)}
                              className={`pressable relative h-full w-full overflow-hidden rounded-none border-0 bg-black/[0.05] p-0 ring-0 shadow-none ${
                                isSelected ? "ring-2 ring-inset ring-[#aeff00]" : ""
                              }`}
                            >
                              <img
                                src={photo.thumbSrc}
                                alt={photo.name}
                                loading="lazy"
                                className={`h-full w-full rounded-none object-cover transition-opacity ${
                                  isSelected ? "opacity-80" : ""
                                }`}
                              />
                              {busy && (
                                <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-[#aeff00]">
                                  <Loader2 className="size-5 animate-spin" />
                                </span>
                              )}
                            </button>
                            <button
                              type="button"
                              aria-label={
                                isSelected
                                  ? `Desmarcar ${photo.name}`
                                  : `Selecionar ${photo.name}`
                              }
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleSelectPhotoId(photo.id);
                              }}
                              className={`pressable absolute right-1 top-1 flex size-5.5 items-center justify-center rounded-full text-[10px] font-extrabold shadow-sm ${
                                isSelected
                                  ? "bg-[#aeff00] text-black"
                                  : "bg-black/55 text-white ring-1 ring-white/75"
                              }`}
                            >
                              {isSelected ? (
                                selIndex + 1
                              ) : (
                                <Check className="size-3 opacity-80" strokeWidth={2.4} />
                              )}
                            </button>
                          </div>
                        );
                      })}
                    </div>
                    {galleryHasMore && (
                      <div className="mt-2 flex justify-center">
                        <button
                          type="button"
                          disabled={galleryLoading}
                          onClick={() => void fetchGalleryBatch(galleryPhotos.length, true)}
                          className="pressable rounded-xl bg-white px-3.5 py-1.5 text-[11.5px] font-bold text-black ring-1 ring-black/[0.08] disabled:opacity-50"
                        >
                          {galleryLoading ? "A carregar..." : "Carregar mais fotos"}
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* Barra de navegação transformada (substitui a barra inferior ao abrir emojis) */}
      <div className="mx-auto mt-1 flex w-full max-w-[520px] items-center justify-between gap-1.5 px-3 pt-1">
        <div className="flex flex-1 items-center gap-1 rounded-full bg-white p-1 shadow-[0_8px_24px_rgba(0,0,0,0.09)] ring-1 ring-black/[0.08]">
          <button
            type="button"
            aria-label="Partilhar localização"
            onClick={() => (onShareLocation ? onShareLocation() : onSwitchToKeyboard?.())}
            className="pressable flex flex-1 flex-col items-center justify-center gap-0.5 rounded-full py-1.5 text-black/70 hover:bg-black/[0.05] hover:text-black"
          >
            <MapPin className="size-[18px]" strokeWidth={1.8} />
            <span className="text-[10px] font-bold leading-none">Localização</span>
          </button>

          <button
            type="button"
            aria-label="Emojis"
            onClick={() => setTab("emojis")}
            className={`pressable flex flex-1 flex-col items-center justify-center gap-0.5 rounded-full py-1.5 transition-colors ${
              tab === "emojis"
                ? "bg-black text-[#aeff00]"
                : "text-black/70 hover:bg-black/[0.05] hover:text-black"
            }`}
          >
            <Smile className="size-[18px]" strokeWidth={1.8} />
            <span className="text-[10px] font-bold leading-none">Emojis</span>
          </button>

          <button
            type="button"
            aria-label="Figurinhas"
            onClick={() => setTab("stickers")}
            className={`pressable flex flex-1 flex-col items-center justify-center gap-0.5 rounded-full py-1.5 transition-colors ${
              tab === "stickers"
                ? "bg-black text-[#aeff00]"
                : "text-black/70 hover:bg-black/[0.05] hover:text-black"
            }`}
          >
            <Sticker className="size-[18px]" strokeWidth={1.8} />
            <span className="text-[10px] font-bold leading-none">Figurinhas</span>
          </button>

          <button
            type="button"
            aria-label="Galeria"
            onClick={() => setTab("gallery")}
            className={`pressable flex flex-1 flex-col items-center justify-center gap-0.5 rounded-full py-1.5 transition-colors ${
              tab === "gallery"
                ? "bg-black text-[#aeff00]"
                : "text-black/70 hover:bg-black/[0.05] hover:text-black"
            }`}
          >
            <ImagePlus className="size-[18px]" strokeWidth={1.8} />
            <span className="text-[10px] font-bold leading-none">Galeria</span>
          </button>

          <button
            type="button"
            aria-label="Apagar"
            onClick={onBackspace}
            className="pressable flex flex-1 flex-col items-center justify-center gap-0.5 rounded-full py-1.5 text-black/70 hover:bg-black/[0.05] hover:text-black"
          >
            <Delete className="size-[18px]" strokeWidth={1.8} />
            <span className="text-[10px] font-bold leading-none">Apagar</span>
          </button>
        </div>
      </div>
    </motion.div>
  );
}

/** Seletor inline flutuante de emojis por categoria e figurinhas para reagir a uma mensagem. */
export function InlineEmojiPicker({
  mode,
  customEmojis,
  onPickUnicode,
  onPickCustom,
  onAddFromGallery,
  onDeleteCustom,
  onClose,
}: {
  mode: "composer" | "react";
  customEmojis: CustomEmoji[];
  onPickUnicode: (emoji: string) => void;
  onPickCustom: (item: CustomEmoji) => void;
  onAddFromGallery: (file: File) => Promise<void>;
  onDeleteCustom: (id: string) => void;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<"emojis" | "gallery">("emojis");
  const [emojiCategory, setEmojiCategory] = useState<EmojiCategoryId>("todas");
  const [recentEmojis, setRecentEmojis] = useState<string[]>(() => loadRecentEmojis());
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const pickUnicode = (emoji: string) => {
    setRecentEmojis(recordRecentEmoji(emoji));
    onPickUnicode(emoji);
  };

  const handleFile = async (file: File | null) => {
    if (!file) return;
    setUploadError(null);
    setUploading(true);
    try {
      await onAddFromGallery(file);
    } catch (e) {
      setUploadError(e instanceof Error ? e.message : "Erro ao adicionar imagem.");
    } finally {
      setUploading(false);
      if (fileRef.current) fileRef.current.value = "";
    }
  };

  const activeCategorySpec = EMOJI_CATEGORIES.find((c) => c.id === emojiCategory);

  return (
    <motion.div
      initial={{ opacity: 0, scale: 0.94, y: 10 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      exit={{ opacity: 0, scale: 0.94, y: 8 }}
      transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
      data-no-swipe="1"
      onClick={(e) => e.stopPropagation()}
      className="w-full max-w-[340px] overflow-hidden rounded-[22px] bg-white shadow-[0_18px_48px_rgba(0,0,0,0.22)] ring-1 ring-black/[0.08]"
    >
      <div className="flex items-center justify-between gap-2 border-b border-black/[0.06] px-2.5 py-2">
        <div className="flex items-center gap-1 rounded-full bg-black/[0.05] p-0.5">
          <button
            type="button"
            onClick={() => setTab("emojis")}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-bold transition-colors ${
              tab === "emojis" ? "bg-black text-[#aeff00]" : "text-black/60 hover:text-black"
            }`}
          >
            <Smile className="size-3.5" strokeWidth={2} />
            Emojis
          </button>
          <button
            type="button"
            onClick={() => setTab("gallery")}
            className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[12px] font-bold transition-colors ${
              tab === "gallery" ? "bg-black text-[#aeff00]" : "text-black/60 hover:text-black"
            }`}
          >
            <Sticker className="size-3.5" strokeWidth={2} />
            Figurinhas
            {customEmojis.length > 0 && (
              <span className="opacity-70">{customEmojis.length}</span>
            )}
          </button>
        </div>
        <button
          type="button"
          aria-label="Fechar emojis"
          onClick={onClose}
          className="pressable flex size-7 items-center justify-center rounded-full bg-black/[0.05] text-black/70"
        >
          <X className="size-4" strokeWidth={2} />
        </button>
      </div>

      {tab === "emojis" ? (
        <div className="flex flex-col">
          <div className="flex items-center justify-between gap-0.5 overflow-x-auto border-b border-black/[0.06] px-2 py-1.5 no-scrollbar">
            {EMOJI_CATEGORY_TABS.map((cat) => (
              <button
                key={cat.id}
                type="button"
                title={cat.label}
                aria-label={cat.label}
                onClick={() => setEmojiCategory(cat.id)}
                className={`pressable flex size-8 shrink-0 items-center justify-center rounded-full transition-colors ${
                  emojiCategory === cat.id
                    ? "bg-black text-[#aeff00]"
                    : "bg-transparent text-black/60 hover:bg-black/[0.05] hover:text-black"
                }`}
              >
                <EmojiCategorySvgIcon id={cat.id} className="size-[16px]" />
              </button>
            ))}
          </div>

          <div className="max-h-[212px] overflow-y-auto p-2.5">
            {emojiCategory === "todas" && (
              <div className="space-y-2.5">
                {recentEmojis.length > 0 && (
                  <div className="grid grid-cols-8 gap-1">
                    {recentEmojis.map((emoji) => (
                      <button
                        key={`react-rec-${emoji}`}
                        type="button"
                        onClick={() => pickUnicode(emoji)}
                        className="pressable flex aspect-square items-center justify-center rounded-xl text-[22px] leading-none hover:bg-black/[0.06]"
                      >
                        {emoji}
                      </button>
                    ))}
                  </div>
                )}
                {EMOJI_CATEGORIES.map((cat, catIdx) => (
                  <div
                    key={`react-${cat.id}`}
                    className={
                      catIdx > 0 || recentEmojis.length > 0
                        ? "border-t border-black/[0.05] pt-2"
                        : undefined
                    }
                  >
                    <div className="grid grid-cols-8 gap-1">
                      {cat.emojis.map((emoji, idx) => (
                        <button
                          key={`react-${cat.id}-${idx}`}
                          type="button"
                          onClick={() => pickUnicode(emoji)}
                          className="pressable flex aspect-square items-center justify-center rounded-xl text-[22px] leading-none hover:bg-black/[0.06]"
                        >
                          {emoji}
                        </button>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {emojiCategory === "recentes" &&
              (recentEmojis.length === 0 ? (
                <p className="py-5 text-center text-[12px] text-black/50">
                  Os emojis que usares recentemente aparecem aqui.
                </p>
              ) : (
                <div className="grid grid-cols-8 gap-1">
                  {recentEmojis.map((emoji) => (
                    <button
                      key={`react-only-rec-${emoji}`}
                      type="button"
                      onClick={() => pickUnicode(emoji)}
                      className="pressable flex aspect-square items-center justify-center rounded-xl text-[22px] leading-none hover:bg-black/[0.06]"
                    >
                      {emoji}
                    </button>
                  ))}
                </div>
              ))}

            {activeCategorySpec && (
              <div className="grid grid-cols-8 gap-1">
                {activeCategorySpec.emojis.map((emoji, idx) => (
                  <button
                    key={`react-spec-${activeCategorySpec.id}-${idx}`}
                    type="button"
                    onClick={() => pickUnicode(emoji)}
                    className="pressable flex aspect-square items-center justify-center rounded-xl text-[22px] leading-none hover:bg-black/[0.06]"
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="max-h-[232px] overflow-y-auto p-2.5">
          <input
            ref={fileRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => void handleFile(e.target.files?.[0] ?? null)}
          />
          <button
            type="button"
            disabled={uploading}
            onClick={() => fileRef.current?.click()}
            className="pressable mb-2.5 flex w-full items-center justify-center gap-2 rounded-2xl bg-black px-3 py-2.5 text-[13px] font-bold text-[#aeff00] disabled:opacity-50"
          >
            <ImagePlus className="size-4" strokeWidth={2} />
            {uploading
              ? "A preparar imagem..."
              : mode === "react"
                ? "Adicionar figurinha da galeria"
                : "Criar figurinha da galeria"}
          </button>
          {uploadError && (
            <p className="mb-2 rounded-xl bg-red-50 px-3 py-1.5 text-[12px] font-medium text-red-600">
              {uploadError}
            </p>
          )}
          {customEmojis.length === 0 ? (
            <p className="py-5 text-center text-[12px] text-black/50">
              Ainda não tens figurinhas. Toca acima para adicionar da galeria.
            </p>
          ) : (
            <div className="grid grid-cols-4 gap-2">
              {customEmojis.map((item) => (
                <div key={item.id} className="group relative">
                  <button
                    type="button"
                    title={item.name}
                    onClick={() => onPickCustom(item)}
                    className="pressable flex aspect-square w-full items-center justify-center overflow-hidden rounded-none border-0 bg-transparent p-0 ring-0 shadow-none"
                  >
                    <img
                      src={item.src}
                      alt={item.name}
                      className="h-full w-full rounded-none object-cover"
                    />
                  </button>
                  <button
                    type="button"
                    aria-label={`Remover ${item.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onDeleteCustom(item.id);
                    }}
                    className="absolute right-1 top-1 flex size-5 items-center justify-center rounded-full bg-black/80 text-white"
                  >
                    <Trash2 className="size-2.5" strokeWidth={2.2} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </motion.div>
  );
}
