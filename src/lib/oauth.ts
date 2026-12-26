import { Capacitor } from "@capacitor/core";
import { Browser } from "@capacitor/browser";
import { supabase } from "@/integrations/supabase/client";

// Google ZERO redirect (Zerox 2026-12-26): nunca sair da página/app.
// Web: pill NOSSA cujo clique chama GIS prompt() com FedCM
// (use_fedcm_for_prompt) -> modal nativo de contas DENTRO da página
// (Chrome Android) -> id_token -> signInWithIdToken. NÃO usar
// renderButton: o fluxo de botão oficial abre popup/página
// accounts.google.com no telemóvel (foi o que o Zerox viu). Sem
// fallback OAuth/popup/redirect: se o prompt não aparecer/for
// cancelado, erro na página e fica. APK: seletor nativo de contas
// Android (Credential Manager via @capgo/capacitor-social-login)
// dentro da app -> id_token. Microsoft mantém browser do sistema +
// deep link (sem picker nativo).

export type SocialProvider = "google" | "azure";
export const OAUTH_DEEP_LINK = "com.sarscan.new://auth-callback";
export type SocialSignInResult = "redirect" | "session" | "cancelled";

const GOOGLE_CLIENT_ID =
  ((import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ||
    (import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID as string | undefined))?.trim() || "";

export const googleWebAvailable = () => !Capacitor.isNativePlatform() && !!GOOGLE_CLIENT_ID;

type PromptNotification = {
  isNotDisplayed: () => boolean;
  isSkippedMoment: () => boolean;
  isDismissedMoment: () => boolean;
  getNotDisplayedReason: () => string;
  getSkippedReason: () => string;
  getDismissedReason: () => string;
};

declare global {
  interface Window {
    google?: { accounts: { id: {
      initialize: (c: Record<string, unknown>) => void;
      prompt: (cb: (n: PromptNotification) => void) => void;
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

/** Pré-carrega o GIS ao montar a pill, para o clique chamar prompt()
 *  ainda dentro do gesto do utilizador (FedCM exige ativação). */
export function preloadGoogleSignIn(): Promise<void> {
  return googleWebAvailable() ? loadGis() : Promise.resolve();
}

let googlePromptInFlight: Promise<void> | null = null;

/** Web: abre o modal nativo de contas Google DENTRO da página via
 *  GIS prompt() + FedCM. Resolve só depois de signInWithIdToken;
 *  rejeita (erro para mostrar na página) se o prompt não for
 *  mostrado, for saltado ou dispensado. Nunca popup/redirect. */
export function signInGoogleWebPrompt(): Promise<void> {
  // Um segundo prompt() cancelaria o primeiro (skipped/auto_cancel).
  googlePromptInFlight ??= googlePromptOnce()
    .finally(() => { googlePromptInFlight = null; });
  return googlePromptInFlight;
}

async function googlePromptOnce(): Promise<void> {
  await loadGis();
  const gis = window.google?.accounts?.id;
  if (!gis || !GOOGLE_CLIENT_ID) throw new Error("Google indisponível nesta página.");
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const hashedNonce = await sha256Hex(nonce);
  return new Promise<void>((resolve, reject) => {
    let settled = false;
    const fail = (msg: string) => {
      if (!settled) { settled = true; reject(new Error(msg)); }
    };
    gis.initialize({
      client_id: GOOGLE_CLIENT_ID,
      nonce: hashedNonce,
      auto_select: false,
      cancel_on_tap_outside: true,
      use_fedcm_for_prompt: true,
      itp_support: true,
      callback: async (res: { credential?: string }) => {
        try {
          if (!res.credential) throw new Error("Não foi possível entrar com o Google. Tenta outra vez.");
          await exchangeGoogleToken(res.credential, nonce);
          if (!settled) { settled = true; resolve(); }
        } catch (e: any) {
          fail(e?.message || "Não foi possível entrar com o Google. Tenta outra vez.");
        }
      },
    });
    gis.prompt((n) => {
      if (n.isNotDisplayed()) {
        const reason = n.getNotDisplayedReason();
        fail(reason === "suppressed_by_user" || reason === "opt_out_or_no_session"
          ? "O Google não mostrou o seletor de contas neste browser. Confirma que tens sessão Google ativa e tenta outra vez."
          : "Não foi possível abrir o seletor de contas do Google nesta página. Tenta outra vez.");
      } else if (n.isSkippedMoment()) {
        const reason = n.getSkippedReason();
        fail(reason === "user_cancel" || reason === "tap_outside"
          ? "Login com Google cancelado."
          : "Não foi possível abrir o seletor de contas do Google nesta página. Tenta outra vez.");
      } else if (n.isDismissedMoment()) {
        // credential_returned = sucesso: quem resolve é o callback
        // acima, depois do signInWithIdToken. O resto é cancelamento.
        if (n.getDismissedReason() !== "credential_returned") {
          fail("Login com Google cancelado.");
        }
      }
    });
  });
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
    // Web usa signInGoogleWebPrompt (modal FedCM na página). Aqui só
    // APK; na web, sem redirect de fallback — erro fica na página.
    if (isNative) return signInGoogleNative();
    throw new Error("Google indisponível nesta página.");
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
