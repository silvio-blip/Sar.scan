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
  getNotDisplayedReason?: () => string;
  isSkippedMoment: () => boolean;
  getSkippedReason?: () => string;
  isDismissedMoment: () => boolean;
  getDismissedReason?: () => string;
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
  | { status: "unavailable" }
  | { status: "failed" };

/**
 * Abre o seletor de contas do Google na própria página.
 * "unavailable" = GIS não carregou ou o prompt nunca foi mostrado
 * (notificação isNotDisplayed/isSkippedMoment) — só aí o chamador
 * pode cair no OAuth atual. Nunca há fallback por timeout com o
 * seletor aberto nem depois de credential recebida: era isso que
 * duplicava o login (modal no site + redirect segundos depois).
 * "cancelled" = o utilizador fechou o seletor — não redirecionar.
 * "failed" = credential/callback sem token — erro na página.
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
    let displayed = false;
    let credentialReceived = false;
    const finish = (result: GoogleCredentialResult) => {
      if (settled) return;
      settled = true;
      resolve(result);
    };
    gis.initialize({
      client_id: GOOGLE_CLIENT_ID,
      nonce: hashedNonce,
      auto_select: false,
      cancel_on_tap_outside: true,
      use_fedcm_for_prompt: true,
      callback: (response: CredentialResponse) => {
        // A partir daqui nunca há fallback OAuth, dê o que der.
        credentialReceived = true;
        if (response.credential) {
          finish({ status: "ok", token: response.credential, nonce });
        } else {
          finish({ status: "failed" });
        }
      },
    });
    // Sem timeout de abertura: com FedCM o modal do browser pode
    // estar visível sem a notificação isDisplayed disparar, e o
    // timeout antigo (4s) disparava o fallback OAuth por cima do
    // seletor aberto — login duplicado. Fallback só quando o GIS
    // diz explicitamente que o prompt não foi mostrado.
    gis.prompt((moment) => {
      if (credentialReceived || settled) return;
      if (moment.isDisplayed()) {
        displayed = true;
      } else if (moment.isNotDisplayed()) {
        // Nunca foi mostrado (origem não autorizada, FedCM
        // bloqueado, cooldown...): fallback OAuth permitido.
        if (!displayed) finish({ status: "unavailable" });
      } else if (moment.isSkippedMoment()) {
        const reason = moment.getSkippedReason?.() ?? "";
        if (displayed || reason === "user_cancel" || reason === "tap_outside") {
          // O utilizador viu/fechou o seletor: fica na página.
          finish({ status: "cancelled" });
        } else {
          // auto_cancel / issuing_failed sem nunca mostrar.
          finish({ status: "unavailable" });
        }
      } else if (moment.isDismissedMoment()) {
        const reason = moment.getDismissedReason?.() ?? "";
        if (reason === "credential_returned") {
          // Conta escolhida: o callback trata. Se o token nunca
          // chegar, erro na página — nunca redirect de fallback.
          setTimeout(() => finish({ status: "failed" }), 5000);
        } else if (reason !== "flow_restarted") {
          finish({ status: "cancelled" });
        }
      }
    });
  });
}

async function signInWithGoogleDirect(): Promise<SocialSignInResult | null> {
  const result = await pedirContaGoogle();
  if (result.status === "cancelled") return "cancelled";
  if (result.status === "failed") {
    // Credential recebida mas inválida/sem token: erro na página,
    // nunca redirect para o OAuth (duplicaria o login).
    throw new Error("Não foi possível entrar com o Google. Tenta outra vez.");
  }
  if (result.status !== "ok") return null; // GIS nunca mostrou → fallback OAuth

  const { error } = await supabase.auth.signInWithIdToken({
    provider: "google",
    token: result.token,
    nonce: result.nonce,
  });
  // Erro aqui propaga para a página mostrar e ficar — sem fallback.
  if (error) throw error;
  // Sessão criada; o AuthProvider atualiza o utilizador e as páginas
  // de login/signup navegam para "/" pelo efeito que já têm.
  return "session";
}

// Uma só chamada social de cada vez: cliques repetidos (ou Google +
// Microsoft ao mesmo tempo) devolvem a chamada já em curso em vez de
// abrir um segundo seletor/redirect por cima do primeiro.
let socialInFlight: Promise<SocialSignInResult> | null = null;

export function signInWithProvider(
  provider: SocialProvider,
): Promise<SocialSignInResult> {
  if (socialInFlight) return socialInFlight;
  socialInFlight = signInWithProviderOnce(provider).finally(() => {
    socialInFlight = null;
  });
  return socialInFlight;
}

async function signInWithProviderOnce(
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
