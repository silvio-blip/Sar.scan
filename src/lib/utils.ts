import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { isNativeApp } from "./native-app";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export function getApiUrl(path: string): string {
  const cleanPath = path.startsWith("/") ? path : `/${path}`;

  if (typeof window === "undefined") {
    return cleanPath;
  }

  // 1. Variável de ambiente explícita VITE_API_BASE_URL (se configurada)
  let configuredBaseUrl = import.meta.env.VITE_API_BASE_URL;
  if (configuredBaseUrl && typeof configuredBaseUrl === "string" && configuredBaseUrl.trim()) {
    configuredBaseUrl = configuredBaseUrl.trim();
    if (configuredBaseUrl.endsWith("/")) {
      configuredBaseUrl = configuredBaseUrl.slice(0, -1);
    }
    return `${configuredBaseUrl}${cleanPath}`;
  }

  // 2. Detecção de ambiente Web vs Nativo (Capacitor / Android / iOS)
  const origin = window.location.origin;
  const isCapacitorLocal = isNativeApp();

  // Se estiver rodando na Web normal em um domínio público (ex: *.run.app, *.lovable.app, etc.)
  if (!isCapacitorLocal && origin) {
    let cleanOrigin = origin;
    if (cleanOrigin.endsWith("/")) {
      cleanOrigin = cleanOrigin.slice(0, -1);
    }
    return `${cleanOrigin}${cleanPath}`;
  }

  // 3. Fallback no aplicativo Android / APK Nativo:
  // Como o WebView local do celular não possui um servidor backend rodando na porta 80 do aparelho,
  // direcionamos as chamadas para o backend na nuvem onde as APIs (/api/*) e Webhooks estão disponíveis.
  const remoteProductionApi = "https://sar-scan.vercel.app";
  return `${remoteProductionApi}${cleanPath}`;
}

/** App nativa instalada (APK/iOS)? Deteção única em native-app.ts.
 *  PWA standalone é browser e já não conta como nativo. */
export function isInstalledApp(): boolean {
  return isNativeApp();
}

export { getFoodEmoji, FOOD_EMOJI_CATEGORIES, DEFAULT_FOOD_EMOJI } from "./food-emoji";
export { FoodIcon, type FoodIconProps } from "@/components/food-icon";

export async function dataURLtoFile(dataurl: string, filename: string): Promise<File> {
  const arr = dataurl.split(",");
  const mime = arr[0].match(/:(.*?);/)?.[1] || "image/jpeg";
  const bstr = atob(arr[1]);
  let n = bstr.length;
  const u8arr = new Uint8Array(n);
  while (n--) {
    u8arr[n] = bstr.charCodeAt(n);
  }
  return new File([u8arr], filename, { type: mime });
}
