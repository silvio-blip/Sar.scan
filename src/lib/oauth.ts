import { Capacitor } from "@capacitor/core";
import { Browser } from "@capacitor/browser";
import { supabase } from "@/integrations/supabase/client";

// Login social: Google + Microsoft (azure).
//
// Google na WEB: direto no site via Google Identity Services (GIS),
// igual ao sistema da SART. O seletor de contas do Google abre na
// própria página (sar-scan.vercel.app) e devolve um id_token; o
// Supabase valida-o por trás com signInWithIdToken. Assim o ecrã do
// Google mostra o site/app, não o domínio supabase.co.
// Só precisa do Client ID PÚBLICO em VITE_GOOGLE_CLIENT_ID (aceita
// também o nome antigo VITE_GOOGLE_WEB_CLIENT_ID). O Client Secret
// fica apenas no Supabase (Auth → Providers → Google), nunca aqui.
// Sem Client ID, ou se o GIS falhar/não abrir, cai para o OAuth
// atual (redirect via Supabase).
//
// Microsoft na web e tudo no app Capacitor: fluxo atual —
// Supabase Auth; web com redirect para a origem, app com browser do
// sistema + retorno por deep link com.sarscan.new://auth-callback
// (tratado no AuthProvider). Requer provedores ativos no painel
// Supabase e redirect URLs autorizados. Sem chaves no código.

export type SocialProvider = "google" | "azure";

export const OAUTH_DEEP_LINK = "com.sarscan.new://auth-callback";

/** redirect = a página/browser vai sair; session = já entrou; cancelled = fechou o seletor. */
export type SocialSignInResult = "redirect" | "session" | "cancelled";

const GOOGLE_CLIENT_ID =
  (
    (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ||
    (import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID as string | undefined)
  )?.trim() || "";

type CredentialResponse = { credential?: string };
type PromptMoment = {
  isDisplayed: () => boolean;
  isNotDisplayed: () => boolean;
  isSkippedMoment: () => boolean;
  isDismissedMoment: () => boolean;
};

declare global {
  interface Window {
    google?: {
      accounts: {
        id: {
          initialize: (config: Record<string, unknown>) => void;
          prompt: (listener?: (moment: PromptMoment) => void) => void;
          cancel: () => void;
        };
      };
    };
  }
}

let gisScriptPromise: Promise<void> | null = null;

function loadGis(): Promise<void> {
  if (window.google?.accounts?.id) return Promise.resolve();
  if (!gisScriptPromise) {
    gisScriptPromise = new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.onload = () => resolve();
      script.onerror = () => {
        gisScriptPromise = null;
        reject(new Error("gis-load"));
      };
      document.head.appendChild(script);
    });
  }
  return gisScriptPromise;
}

async function sha256Hex(text: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(text),
  );
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

type GoogleCredentialResult =
  | { status: "ok"; token: string; nonce: string }
  | { status: "cancelled" }
  | { status: "unavailable" };

/**
 * Abre o seletor de contas do Google na própria página.
 * "unavailable" = GIS não carregou/abriu (origem não autorizada,
 * FedCM bloqueado, timeout...) — o chamador cai no OAuth atual.
 * "cancelled" = o utilizador fechou o seletor — não redirecionar.
 */
async function pedirContaGoogle(): Promise<GoogleCredentialResult> {
  try {
    // Se o script do GIS não carregar em 4s, devolve indisponível
    // para cair no fallback OAuth em vez de pendurar.
    await Promise.race([
      loadGis(),
      new Promise<never>((_, reject) =>
        setTimeout(() => reject(new Error("gis-timeout")), 4000),
      ),
    ]);
  } catch {
    return { status: "unavailable" };
  }
  const gis = window.google?.accounts?.id;
  if (!gis) return { status: "unavailable" };

  // Nonce: o Google recebe o hash SHA-256, o Supabase recebe o valor
  // original e confirma que o token foi emitido para este pedido.
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const hashedNonce = await sha256Hex(nonce);

  return new Promise((resolve) => {
    let settled = false;
    // Timeout de abertura: se o seletor não aparecer em 4s, devolve
    // indisponível para o fallback OAuth. O relógio pára assim que o
    // seletor é mostrado — escolher a conta pode demorar o que for.
    let abertura: ReturnType<typeof setTimeout> | null = setTimeout(() => {
      try {
        gis.cancel();
      } catch {
        /* GIS já fechado */
      }
      finish({ status: "unavailable" });
    }, 4000);
    const pararRelogio = () => {
      if (abertura) {
        clearTimeout(abertura);
        abertura = null;
      }
    };
    const finish = (result: GoogleCredentialResult) => {
      if (settled) return;
      settled = true;
      pararRelogio();
      resolve(result);
    };
    gis.initialize({
      client_id: GOOGLE_CLIENT_ID,
      nonce: hashedNonce,
      auto_select: false,
      cancel_on_tap_outside: true,
      use_fedcm_for_prompt: true,
      callback: (response: CredentialResponse) => {
        if (response.credential) {
          finish({ status: "ok", token: response.credential, nonce });
        } else {
          finish({ status: "unavailable" });
        }
      },
    });
    gis.prompt((moment) => {
      if (moment.isDisplayed()) {
        pararRelogio();
      } else if (moment.isNotDisplayed() || moment.isSkippedMoment()) {
        finish({ status: "unavailable" });
      } else if (moment.isDismissedMoment()) {
        // Fechou o seletor sem escolher (ou já escolheu e o callback trata).
        setTimeout(() => finish({ status: "cancelled" }), 300);
      }
    });
  });
}

async function signInWithGoogleDirect(): Promise<SocialSignInResult | null> {
  const result = await pedirContaGoogle();
  if (result.status === "cancelled") return "cancelled";
  if (result.status !== "ok") return null; // GIS indisponível → fallback OAuth

  const { error } = await supabase.auth.signInWithIdToken({
    provider: "google",
    token: result.token,
    nonce: result.nonce,
  });
  if (error) throw error;
  // Sessão criada; o AuthProvider atualiza o utilizador e as páginas
  // de login/signup navegam para "/" pelo efeito que já têm.
  return "session";
}

export async function signInWithProvider(
  provider: SocialProvider,
): Promise<SocialSignInResult> {
  const isNative = Capacitor.isNativePlatform();

  // Google na web com Client ID: direto no site (GIS). No Capacitor
  // mantém o browser do sistema + deep link, como até aqui.
  if (provider === "google" && !isNative && GOOGLE_CLIENT_ID) {
    const direct = await signInWithGoogleDirect();
    if (direct) return direct;
    // GIS falhou/indisponível → continua para o OAuth atual abaixo.
  }

  const redirectTo = isNative ? OAUTH_DEEP_LINK : `${window.location.origin}/`;

  const { data, error } = await supabase.auth.signInWithOAuth({
    provider,
    options: {
      redirectTo,
      // No app instalado abrimos nós o browser do sistema; na web o
      // Supabase redireciona a própria página.
      skipBrowserRedirect: isNative,
      // Microsoft: pedir email explicitamente (contas pessoais/trabalho).
      scopes: provider === "azure" ? "openid profile email" : undefined,
      queryParams:
        provider === "google" ? { prompt: "select_account" } : undefined,
    },
  });
  if (error) throw error;

  if (isNative) {
    if (!data?.url) throw new Error("Não foi possível iniciar o login social.");
    await Browser.open({ url: data.url });
  }
  return "redirect";
}
