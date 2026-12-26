import { Capacitor } from "@capacitor/core";
import { Browser } from "@capacitor/browser";
import { supabase } from "@/integrations/supabase/client";

// Google ZERO redirect (Zerox 2026-12-26): nunca sair da página/app.
// Web: botão oficial GIS renderButton na própria página -> modal nativo
// Google -> id_token -> signInWithIdToken. Sem prompt() (FedCM pode ser
// suprimido) e SEM fallback OAuth/Supabase: se o GIS falhar, erro na
// página e fica. APK: seletor nativo de contas Android (Credential
// Manager via @capgo/capacitor-social-login) dentro da app -> id_token.
// Microsoft mantém browser do sistema + deep link (sem picker nativo).

export type SocialProvider = "google" | "azure";
export const OAUTH_DEEP_LINK = "com.sarscan.new://auth-callback";
export type SocialSignInResult = "redirect" | "session" | "cancelled";

const GOOGLE_CLIENT_ID =
  ((import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ||
    (import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID as string | undefined))?.trim() || "";

export const googleWebAvailable = () => !Capacitor.isNativePlatform() && !!GOOGLE_CLIENT_ID;

declare global {
  interface Window {
    google?: { accounts: { id: {
      initialize: (c: Record<string, unknown>) => void;
      renderButton: (el: HTMLElement, o: Record<string, unknown>) => void;
      cancel: () => void;
    } } };
  }
}

let gisPromise: Promise<void> | null = null;
function loadGis(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  gisPromise ??= new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://accounts.google.com/gsi/client"; s.async = true; s.defer = true;
    s.onload = () => resolve();
    s.onerror = () => { gisPromise = null; reject(new Error("gis-load")); };
    document.head.appendChild(s);
  });
  return gisPromise;
}

async function sha256Hex(text: string) {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

async function exchangeGoogleToken(token: string, nonce: string) {
  const { error } = await supabase.auth.signInWithIdToken({ provider: "google", token, nonce });
  if (error) throw error;
}

/** Monta o botão OFICIAL do Google (pill) no elemento; clique abre o
 *  modal nativo de contas na mesma página. onDone recebe erro ou null. */
export async function mountGoogleButton(
  el: HTMLElement,
  opts: { iconOnly?: boolean },
  onDone: (err: Error | null) => void,
): Promise<void> {
  await loadGis();
  const gis = window.google?.accounts?.id;
  if (!gis || !GOOGLE_CLIENT_ID) throw new Error("Google indisponível nesta página.");
  const nonce = crypto.randomUUID().replace(/-/g, "");
  gis.initialize({
    client_id: GOOGLE_CLIENT_ID,
    nonce: await sha256Hex(nonce),
    auto_select: false,
    cancel_on_tap_outside: true,
    callback: async (res: { credential?: string }) => {
      try {
        if (!res.credential) throw new Error("Não foi possível entrar com o Google. Tenta outra vez.");
        await exchangeGoogleToken(res.credential, nonce);
        onDone(null);
      } catch (e) { onDone(e as Error); }
    },
  });
  el.innerHTML = "";
  gis.renderButton(el, opts.iconOnly
    ? { type: "icon", shape: "circle", theme: "outline", size: "large" }
    : { type: "standard", theme: "outline", size: "large", shape: "pill",
        text: "continue_with", logo_alignment: "left",
        width: Math.min(el.clientWidth || 320, 400) });
}

/** APK: picker nativo Android (Credential Manager), sem browser/página. */
async function signInGoogleNative(): Promise<SocialSignInResult> {
  if (!GOOGLE_CLIENT_ID) throw new Error("Google indisponível na app.");
  const { SocialLogin } = await import("@capgo/capacitor-social-login");
  await SocialLogin.initialize({ google: { webClientId: GOOGLE_CLIENT_ID, mode: "online" } });
  const nonce = crypto.randomUUID().replace(/-/g, "");
  let res;
  try {
    res = await SocialLogin.login({ provider: "google", options: { nonce: await sha256Hex(nonce) } });
  } catch (e: any) {
    if (/cancel/i.test(String(e?.message ?? e))) return "cancelled";
    throw e;
  }
  const token = (res as any)?.result?.idToken;
  if (!token) throw new Error("Não foi possível entrar com o Google. Tenta outra vez.");
  await exchangeGoogleToken(token, nonce);
  return "session";
}

let socialInFlight: Promise<SocialSignInResult> | null = null;
export function signInWithProvider(provider: SocialProvider): Promise<SocialSignInResult> {
  socialInFlight ??= signInOnce(provider).finally(() => { socialInFlight = null; });
  return socialInFlight;
}

async function signInOnce(provider: SocialProvider): Promise<SocialSignInResult> {
  const isNative = Capacitor.isNativePlatform();
  if (provider === "google") {
    // Web usa mountGoogleButton (botão oficial). Aqui só APK; na web,
    // sem redirect de fallback — erro fica na página.
    if (isNative) return signInGoogleNative();
    throw new Error("Usa o botão do Google na página para entrar.");
  }
  const redirectTo = isNative ? OAUTH_DEEP_LINK : `${window.location.origin}/`;
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: { redirectTo, skipBrowserRedirect: isNative, scopes: "openid profile email" },
  });
  if (error) throw error;
  if (isNative) {
    if (!data?.url) throw new Error("Não foi possível iniciar o login social.");
    await Browser.open({ url: data.url });
  }
  return "redirect";
}
