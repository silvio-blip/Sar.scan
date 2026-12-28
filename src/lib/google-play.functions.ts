import { useEffect, useState } from "react";
import { NativePurchases, PURCHASE_TYPE } from "@capgo/native-purchases";
import { getApiUrl } from "./utils";
import { isNativeApp } from "./native-app";

// Google Play Billing na app instalada: SÓ packs únicos (INAPP).
// Sem assinaturas, sem Stripe, sem preços web inventados: o preço é o
// que a Play Console devolve; se não devolver, a compra fica desativada.

export interface PlayProductDetails {
  productId: string;
  formattedPrice: string;
  price: number;
  currencyCode: string;
  currencySymbol: string;
  title?: string;
  description?: string;
}

export const PLAY_PRODUCT_IDS = {
  weekly: "semanal",
  monthly: "mensal",
  yearly: "anual",
  credits: "creditos",
} as const;

const ALL_IDS = Object.values(PLAY_PRODUCT_IDS);
export const isCapacitor = (): boolean => isNativeApp();

const CACHE_KEY = "sar_scan_play_pack_prices_v2";
let cached: Record<string, PlayProductDetails> = (() => {
  try {
    return JSON.parse(localStorage.getItem(CACHE_KEY) || "{}");
  } catch {
    return {};
  }
})();

export async function fetchGooglePlayPrices(): Promise<Record<string, PlayProductDetails>> {
  if (!isCapacitor()) return {};
  try {
    const response = await NativePurchases.getProducts({
      productIdentifiers: [...ALL_IDS],
      productType: PURCHASE_TYPE.INAPP,
    });
    const next: Record<string, PlayProductDetails> = {};
    for (const prod of response?.products ?? []) {
      if (!ALL_IDS.includes(prod.identifier as any)) continue;
      next[prod.identifier] = {
        productId: prod.identifier,
        formattedPrice:
          prod.priceString ||
          `${prod.currencySymbol ?? ""} ${prod.price} ${prod.currencyCode ?? ""}`.trim(),
        price: prod.price,
        currencyCode: prod.currencyCode ?? "",
        currencySymbol: prod.currencySymbol ?? "",
        title: (prod as any).title,
        description: (prod as any).description,
      };
    }
    cached = next;
    try {
      localStorage.setItem(CACHE_KEY, JSON.stringify(next));
    } catch {
      /* cache opcional */
    }
    return next;
  } catch (err) {
    console.warn("[Play] Preços indisponíveis:", err);
    return cached;
  }
}

export function useGooglePlayPrices() {
  const [prices, setPrices] = useState<Record<string, PlayProductDetails>>(cached);
  const [isScanning, setIsScanning] = useState(isCapacitor());
  useEffect(() => {
    if (!isCapacitor()) {
      setIsScanning(false);
      return;
    }
    let alive = true;
    fetchGooglePlayPrices()
      .then((p) => {
        if (alive) setPrices(p);
      })
      .finally(() => {
        if (alive) setIsScanning(false);
      });
    return () => {
      alive = false;
    };
  }, []);
  return { prices, isScanning };
}

export async function initializeGooglePlayIAP(): Promise<void> {
  if (isCapacitor()) await fetchGooglePlayPrices().catch(() => {});
}

export async function getObfuscatedAccountId(userId: string): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(userId));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("")
    .slice(0, 64);
}

function isCancellation(err: any): boolean {
  const text = `${err?.code ?? ""} ${err?.message ?? ""} ${err?.error ?? ""}`.toLowerCase();
  return text.includes("cancel") || String(err?.code) === "1";
}

async function verifyOnBackend(productId: string, purchaseToken: string, token: string) {
  const res = await fetch(getApiUrl("/api/play-billing/verify"), {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ productId, purchaseToken }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    return {
      success: false,
      error:
        data.error ||
        "Compra Play registada, mas o servidor não confirmou. Usa Restaurar compras; nenhum scan foi creditado ainda.",
    };
  }
  return { success: true, data, message: "Pack ativado pela Google Play." };
}

export async function requestGooglePlayPurchase(
  productId: string,
  token: string,
  options?: { userId?: string },
): Promise<{ success: boolean; data?: any; error?: string; isCancelled?: boolean; message?: string }> {
  if (!isCapacitor()) {
    return { success: false, error: "Google Play só está disponível na app Android instalada." };
  }
  if (!ALL_IDS.includes(productId as any)) {
    return { success: false, error: "Produto Play inválido. Só packs únicos são aceites." };
  }
  try {
    const prices = await fetchGooglePlayPrices();
    if (!prices[productId]?.formattedPrice) {
      return {
        success: false,
        error:
          "Este pack não está disponível na Google Play Console como produto único ativo com preço. Compra desativada até ser corrigido na Console.",
      };
    }
    const obfuscatedAccountId = options?.userId
      ? await getObfuscatedAccountId(options.userId)
      : undefined;
    const transaction: any = await NativePurchases.purchaseProduct({
      productIdentifier: productId,
      productType: PURCHASE_TYPE.INAPP,
      // Avulso consome no servidor depois de creditar; nível nunca consome.
      isConsumable: productId === PLAY_PRODUCT_IDS.credits,
      autoAcknowledgePurchases: false,
      ...(obfuscatedAccountId
        ? {
            obfuscatedAccountId,
            setObfuscatedAccountId: obfuscatedAccountId,
            obfuscatedProfileId: obfuscatedAccountId,
            setObfuscatedProfileId: obfuscatedAccountId,
          }
        : {}),
    } as any);
    if (!transaction?.purchaseToken) {
      return { success: false, error: "Google Play não devolveu token de compra." };
    }
    return verifyOnBackend(productId, transaction.purchaseToken, token);
  } catch (err: any) {
    if (isCancellation(err)) return { success: false, isCancelled: true, error: "Compra cancelada." };
    const message = String(err?.message || err?.error || err || "");
    if (/already owned|item_already_owned|já possui/i.test(message)) {
      return {
        success: false,
        error:
          "Este pack já está comprado nesta conta Google Play. Usa Restaurar compras para o ligar à tua conta Sar Scan.",
      };
    }
    return { success: false, error: message || "Erro na Google Play." };
  }
}

export async function restoreGooglePlayPurchases(
  token: string,
): Promise<{ success: boolean; message: string }> {
  if (!isCapacitor()) {
    return { success: false, message: "Restaurar compras só na app Android instalada." };
  }
  try {
    await NativePurchases.restorePurchases().catch(() => {});
    const { purchases } = await NativePurchases.getPurchases({
      productType: PURCHASE_TYPE.INAPP,
    });
    let restored = 0;
    let lastError = "";
    for (const purchase of purchases ?? []) {
      if (!purchase.purchaseToken || !ALL_IDS.includes(purchase.productIdentifier as any)) continue;
      const result = await verifyOnBackend(
        purchase.productIdentifier,
        purchase.purchaseToken,
        token,
      );
      if (result.success) restored += 1;
      else lastError = result.error || lastError;
    }
    if (typeof window !== "undefined") {
      window.dispatchEvent(new CustomEvent("auth:refresh"));
    }
    return {
      success: restored > 0 || !lastError,
      message:
        restored > 0
          ? `${restored} pack(s) Google Play sincronizado(s) com a tua conta Sar Scan.`
          : lastError || "Nenhuma compra Play por restaurar nesta conta.",
    };
  } catch (err: any) {
    return { success: false, message: err?.message || "Falha ao restaurar compras Play." };
  }
}

export async function syncSubscriptionStatusOnBackend(token: string) {
  try {
    const res = await fetch(getApiUrl("/api/subscriptions/sync-status"), {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) return { success: false, message: data.error || "Erro ao sincronizar." };
    return { success: true, data };
  } catch (err: any) {
    return { success: false, message: err?.message || "Falha na sincronização." };
  }
}
