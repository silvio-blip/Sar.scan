// Ponte unificada da galeria de fotos para Android (MediaStore nativo via
// CallServicePlugin) e Web (permissão explícita + cache IndexedDB local).
// As fotos só são carregadas depois do utilizador conceder permissão.
import { isNativeApp } from "./native-app";
import { nativeCallPlugin } from "./native-call";

export type GalleryPhotoItem = {
  id: string;
  name: string;
  thumbSrc: string;
  fullSrc?: string;
  fileBlob?: Blob;
  dateAdded?: number;
  source: "native" | "web";
};

export type GalleryPermissionStatus = "granted" | "prompt" | "denied";

const WEB_GALLERY_PERM_KEY = "sar_web_gallery_permitted_v1";
const IDB_NAME = "sar-gallery-cache";
const IDB_STORE = "photos";
const MAX_WEB_PHOTOS = 120;

type WebStoredPhoto = {
  id: string;
  name: string;
  thumbSrc: string;
  fullSrc: string;
  fileBlob?: Blob;
  addedAt: number;
};

function hasIndexedDb(): boolean {
  return typeof indexedDB !== "undefined";
}

function openGalleryDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(IDB_STORE)) {
        db.createObjectStore(IDB_STORE, { keyPath: "id" });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error("IndexedDB indisponível"));
  });
}

async function readAllWebPhotos(): Promise<WebStoredPhoto[]> {
  if (!hasIndexedDb()) return [];
  try {
    const db = await openGalleryDb();
    const rows = await new Promise<WebStoredPhoto[]>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readonly");
      const req = tx.objectStore(IDB_STORE).getAll();
      req.onsuccess = () => resolve((req.result as WebStoredPhoto[]) || []);
      req.onerror = () => reject(req.error);
    });
    return rows.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0)).slice(0, MAX_WEB_PHOTOS);
  } catch {
    return [];
  }
}

async function putWebPhotos(items: WebStoredPhoto[]): Promise<void> {
  if (!hasIndexedDb() || items.length === 0) return;
  try {
    const db = await openGalleryDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      const store = tx.objectStore(IDB_STORE);
      for (const item of items) {
        store.put(item);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    /* ignore storage errors */
  }
}

export async function clearWebGalleryCache(): Promise<void> {
  try {
    localStorage.removeItem(WEB_GALLERY_PERM_KEY);
  } catch {
    /* ignore */
  }
  if (!hasIndexedDb()) return;
  try {
    const db = await openGalleryDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(IDB_STORE, "readwrite");
      tx.objectStore(IDB_STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    /* ignore */
  }
}

function readFileAsDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error ?? new Error("Falha ao ler ficheiro"));
    reader.readAsDataURL(file);
  });
}

async function fileToWebPhoto(file: File): Promise<WebStoredPhoto | null> {
  const looksImage =
    file.type.startsWith("image/") ||
    /\.(jpe?g|png|webp|gif|heic|heif|bmp|avif)$/i.test(file.name || "");
  if (!looksImage) return null;

  const isGif = file.type === "image/gif" || /\.gif$/i.test(file.name || "");
  if (isGif) {
    try {
      const rawGif = await readFileAsDataUrl(file);
      if (!rawGif.startsWith("data:image/gif")) return null;
      return {
        id: `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        name: file.name || `anim_${Date.now()}.gif`,
        thumbSrc: rawGif,
        fullSrc: rawGif,
        fileBlob: file,
        addedAt: file.lastModified || Date.now(),
      };
    } catch {
      return null;
    }
  }

  const objectUrl = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error("Imagem inválida"));
      el.src = objectUrl;
    });
    const sw = img.naturalWidth || img.width;
    const sh = img.naturalHeight || img.height;
    if (!sw || !sh) return null;

    const renderScaled = (maxSide: number, quality: number) => {
      const scale = Math.min(1, maxSide / Math.max(sw, sh));
      const w = Math.max(1, Math.round(sw * scale));
      const h = Math.max(1, Math.round(sh * scale));
      const canvas = document.createElement("canvas");
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext("2d");
      if (!ctx) return "";
      ctx.drawImage(img, 0, 0, w, h);
      const webp = canvas.toDataURL("image/webp", quality);
      if (webp.startsWith("data:image/webp")) return webp;
      return canvas.toDataURL("image/jpeg", quality);
    };

    const thumbSrc = renderScaled(260, 0.84);
    const fullSrc =
      file.size <= 2_200_000 && Math.max(sw, sh) <= 1920
        ? await readFileAsDataUrl(file).catch(() => renderScaled(1920, 0.92))
        : renderScaled(1920, 0.92) || thumbSrc;
    if (!thumbSrc) return null;
    const cleanName = file.name || `foto_${Date.now()}.jpg`;
    return {
      id: `web-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      name: cleanName,
      thumbSrc,
      fullSrc,
      fileBlob: file,
      addedAt: file.lastModified || Date.now(),
    };
  } catch {
    return null;
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

function dataUrlToFile(dataUrl: string, filename: string): File {
  const [header, b64] = dataUrl.split(",", 2);
  const mimeMatch = header?.match(/data:([^;]+);base64/i);
  const mime = mimeMatch?.[1] || "image/jpeg";
  const binStr = atob(b64 || "");
  const bytes = new Uint8Array(binStr.length);
  for (let i = 0; i < binStr.length; i++) {
    bytes[i] = binStr.charCodeAt(i);
  }
  return new File([bytes], filename || "foto.jpg", { type: mime });
}

export function isNativeGalleryAvailable(): boolean {
  const plugin = nativeCallPlugin();
  return Boolean(isNativeApp() && plugin?.hasGalleryPermission && plugin?.listGalleryPhotos);
}

export async function checkGalleryPermission(): Promise<GalleryPermissionStatus> {
  if (isNativeGalleryAvailable()) {
    try {
      const res = await nativeCallPlugin()?.hasGalleryPermission?.();
      return res?.granted ? "granted" : "prompt";
    } catch {
      return "prompt";
    }
  }
  try {
    if (localStorage.getItem(WEB_GALLERY_PERM_KEY) === "1") {
      return "granted";
    }
  } catch {
    /* ignore */
  }
  return "prompt";
}

export function markWebGalleryPermitted(): void {
  try {
    localStorage.setItem(WEB_GALLERY_PERM_KEY, "1");
  } catch {
    /* ignore */
  }
}

export type DirectoryHandleLike = {
  values: () => AsyncIterable<{ kind: string; name: string; getFile?: () => Promise<File> }>;
};

export function canUseDirectoryPicker(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const win = window as unknown as { showDirectoryPicker?: unknown };
    return window === window.top && typeof win.showDirectoryPicker === "function";
  } catch {
    return false;
  }
}

export async function requestGalleryAccess(): Promise<{
  status: GalleryPermissionStatus;
  needsFileInput?: boolean;
  addedCount?: number;
}> {
  if (isNativeGalleryAvailable()) {
    try {
      const res = await nativeCallPlugin()?.requestGalleryPermission?.();
      return { status: res?.granted ? "granted" : "denied" };
    } catch {
      return { status: "denied" };
    }
  }

  if (canUseDirectoryPicker()) {
    try {
      const picker = (
        window as unknown as {
          showDirectoryPicker: (o: { mode: "read" }) => Promise<DirectoryHandleLike>;
        }
      ).showDirectoryPicker;
      const dir = await picker({ mode: "read" });
      const files: File[] = [];
      const collect = async (handle: DirectoryHandleLike, depth: number) => {
        if (files.length >= 60 || depth > 2) return;
        for await (const entry of handle.values()) {
          if (files.length >= 60) break;
          if (entry.kind === "file" && entry.getFile && /\.(jpe?g|png|webp|gif)$/i.test(entry.name)) {
            try {
              const f = await entry.getFile();
              files.push(f);
            } catch {
              /* ignore unreadable entry */
            }
          } else if (entry.kind === "directory" && depth < 2) {
            await collect(entry as unknown as DirectoryHandleLike, depth + 1);
          }
        }
      };
      await collect(dir, 0);
      const saved = await addWebGalleryFiles(files);
      markWebGalleryPermitted();
      return { status: "granted", addedCount: saved.length };
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "AbortError") return { status: "prompt" };
    }
  }

  return { status: "prompt", needsFileInput: true };
}

export async function addWebGalleryFiles(files: FileList | File[]): Promise<GalleryPhotoItem[]> {
  const arr = Array.from(files).slice(0, 60);
  const converted: WebStoredPhoto[] = [];
  for (const f of arr) {
    const item = await fileToWebPhoto(f);
    if (item) converted.push(item);
  }
  if (converted.length > 0) {
    await putWebPhotos(converted);
    markWebGalleryPermitted();
  }
  return converted.map((p) => ({
    id: p.id,
    name: p.name,
    thumbSrc: p.thumbSrc,
    fullSrc: p.fullSrc,
    fileBlob: p.fileBlob,
    dateAdded: p.addedAt,
    source: "web" as const,
  }));
}

export async function loadGalleryPhotos(
  offset = 0,
  limit = 48,
): Promise<{ granted: boolean; hasMore: boolean; photos: GalleryPhotoItem[] }> {
  if (isNativeGalleryAvailable()) {
    try {
      const res = await nativeCallPlugin()?.listGalleryPhotos?.({ offset, limit });
      const photos: GalleryPhotoItem[] = (res?.photos || []).map((p) => ({
        id: String(p.id),
        name: p.name || `foto_${p.id}.jpg`,
        thumbSrc: p.thumbDataUrl,
        dateAdded: p.dateAdded,
        source: "native",
      }));
      return {
        granted: Boolean(res?.granted),
        hasMore: Boolean(res?.hasMore),
        photos,
      };
    } catch {
      return { granted: false, hasMore: false, photos: [] };
    }
  }

  const permitted = (await checkGalleryPermission()) === "granted";
  if (!permitted) return { granted: false, hasMore: false, photos: [] };
  const all = await readAllWebPhotos();
  const slice = all.slice(offset, offset + limit).map((p) => ({
    id: p.id,
    name: p.name,
    thumbSrc: p.thumbSrc,
    fullSrc: p.fullSrc,
    fileBlob: p.fileBlob,
    dateAdded: p.addedAt,
    source: "web" as const,
  }));
  return {
    granted: true,
    hasMore: offset + slice.length < all.length,
    photos: slice,
  };
}

export async function resolveGalleryPhotoFile(item: GalleryPhotoItem): Promise<File> {
  if (item.source === "native" && isNativeGalleryAvailable()) {
    try {
      const res = await nativeCallPlugin()?.readGalleryPhoto?.({ id: item.id });
      if (res?.dataUrl) {
        return dataUrlToFile(res.dataUrl, res.name || item.name);
      }
    } catch {
      /* cai para thumbnail se leitura falhar */
    }
  }
  if (item.fileBlob instanceof Blob && item.fileBlob.size > 0) {
    return new File([item.fileBlob], item.name, {
      type: item.fileBlob.type || "image/jpeg",
    });
  }
  const src = item.fullSrc || item.thumbSrc;
  return dataUrlToFile(src, item.name);
}
