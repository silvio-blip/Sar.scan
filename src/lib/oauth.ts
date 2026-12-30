import { isNativeApp } from "./native-app";
import { supabase } from "@/integrations/supabase/client";
import { saveLastLoginMethod } from "./last-login";

// Web ZERO redirect (Zerox 2026-12-26): nunca sair da página.
// APK (2026-12-30): Custom Tab segura + deep link (erro 16 Play).
// Web: pill NOSSA cujo clique chama GIS prompt() com FedCM
// (use_fedcm_for_prompt) -> modal nativo de contas DENTRO da página
// (Chrome Android) -> id_token -> signInWithIdToken. NÃO usar
// renderButton: o fluxo de botão oficial abre popup/página
// accounts.google.com no telemóvel (foi o que o Zerox viu). Sem
// fallback OAuth/popup/redirect: se o prompt não aparecer/for
// cancelado, erro na página e fica. APK: seletor nativo de contas
// Android (Credential Manager via @capgo/capacitor-social-login)
// dentro da app -> id_token.

export type SocialProvider = "google";
export const OAUTH_DEEP_LINK = "com.sarscan.new://auth-callback";
export type SocialSignInResult = "redirect" | "session" | "cancelled";

// Equivalente ao default_web_client_id gerado pelo google-services.json
// do projeto sar-scan (cliente Web, client_type 3). O ambiente pode
// substituir, mas a app nunca fica sem o ID correto do servidor.
const GOOGLE_CLIENT_ID =
  ((import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ||
    (import.meta.env.VITE_GOOGLE_WEB_CLIENT_ID as string | undefined))?.trim() ||
  "181086329740-sv5g9veth6qsitqistm84ltuve9a5d5m.apps.googleusercontent.com";

export const googleWebAvailable = () => !isNativeApp() && !!GOOGLE_CLIENT_ID;

/** Dispositivo REAL, nunca tamanho do ecrã (Zerox): PC só com prova
 *  positiva de desktop no UA (Windows/Mac/ChromeOS/Linux X11).
 *  Qualquer outro caso — Android/iOS, UA desconhecido, webview —
 *  cai no caminho mobile original (modal/popup nativo do browser),
 *  nunca no popup de janela do PC. APK mantém o seletor nativo. */
export function isDesktopBrowser(): boolean {
  if (isNativeApp() || typeof navigator === "undefined") return false;
  const ua = navigator.userAgent || "";
  const uaData = (navigator as any).userAgentData;
  if (uaData?.mobile === true) return false;
  if (/Android|iPhone|iPod|iPad|Mobile/i.test(ua)) return false;
  // iPadOS disfarçado de Mac: toque múltiplo + plataforma Mac.
  if (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1) return false;
  return /Windows NT|Macintosh|CrOS|X11/i.test(ua);
}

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
      renderButton: (el: HTMLElement, c: Record<string, unknown>) => void;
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
  saveLastLoginMethod("google");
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

/** APK (Zerox 2026-12-30): o modal nativo Google falha com erro 16
 *  na versão instalada da Play (assinatura Play não reconhecida),
 *  mesmo com filterByAuthorizedAccounts:false (testado na 26).
 *  Contorno: página web segura POR CIMA da app via Chrome Custom
 *  Tab (@capacitor/browser, NUNCA WebView incorporada, que a
 *  Google bloqueia). Supabase OAuth com redirectTo deep link;
 *  o retorno (appUrlOpen) é tratado no AuthProvider, que fecha a
 *  aba e troca o código PKCE (exchangeCodeForSession). Aqui só
 *  esperamos a sessão aparecer, o cancelamento (fechar a aba) ou
 *  um erro vindo no deep link. */
async function signInGoogleNative(): Promise<SocialSignInResult> {
  const { data, error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: OAUTH_DEEP_LINK,
      skipBrowserRedirect: true,
      queryParams: { prompt: "select_account" },
    },
  });
  if (error) throw error;
  if (!data?.url) throw new Error("Não foi possível abrir o login Google. Tenta outra vez.");

  const [{ Browser }, { App: CapacitorApp }] = await Promise.all([
    import("@capacitor/browser"),
    import("@capacitor/app"),
  ]);

  return new Promise<SocialSignInResult>((resolve, reject) => {
    let settled = false;
    let callbackReceived = false;
    let graceTimer: ReturnType<typeof setTimeout> | null = null;
    let sessionTimer: ReturnType<typeof setInterval> | null = null;
    let authSub: { unsubscribe: () => void } | null = null;
    const handles: Array<Promise<{ remove: () => Promise<void> }>> = [];

    const cleanup = () => {
      if (graceTimer) clearTimeout(graceTimer);
      if (sessionTimer) clearInterval(sessionTimer);
      authSub?.unsubscribe();
      for (const h of handles) void h.then((l) => l.remove()).catch(() => {});
    };
    const done = (fn: () => void) => {
      if (settled) return;
      settled = true;
      cleanup();
      fn();
    };
    const succeed = () => done(() => {
      saveLastLoginMethod("google");
      resolve("session");
    });

    // Sessão criada pelo AuthProvider ao trocar o código PKCE.
    const { data: sub } = supabase.auth.onAuthStateChange((_event, session) => {
      if (session?.user) succeed();
    });
    authSub = sub.subscription;

    handles.push(CapacitorApp.addListener("appUrlOpen", ({ url }) => {
      if (!url.startsWith(OAUTH_DEEP_LINK)) return;
      callbackReceived = true;
      const parsed = new URL(url);
      const hash = new URLSearchParams(parsed.hash.replace(/^#/, ""));
      const errDesc =
        parsed.searchParams.get("error_description") || hash.get("error_description");
      const err = parsed.searchParams.get("error") || hash.get("error");
      if (err) {
        void Browser.close().catch(() => {});
        done(() => reject(new Error(
          /access_denied|cancel/i.test(err)
            ? "Login com Google cancelado."
            : "Não foi possível entrar com o Google. Tenta outra vez.",
        )));
        return;
      }
      // Código/tokens: AuthProvider troca e cria a sessao; confirmar
      // por polling como rede de segurança ao onAuthStateChange.
      let tries = 0;
      sessionTimer = setInterval(() => {
        void supabase.auth.getSession().then(({ data: d }) => {
          if (d.session?.user) succeed();
          else if (++tries >= 40) {
            done(() => reject(new Error(
              "O login Google voltou à app mas a sessão não foi criada. Tenta outra vez.",
            )));
          }
        }).catch(() => {});
      }, 500);
    }));

    // Fechar a aba sem concluir = cancelamento, sem erro feio. A
    // margem cobre o fecho automático após o deep link de sucesso.
    handles.push(Browser.addListener("browserFinished", () => {
      graceTimer = setTimeout(() => {
        if (!callbackReceived) done(() => resolve("cancelled"));
      }, 1500);
    }));

    Browser.open({ url: data.url }).catch((e: any) => {
      done(() => reject(new Error(
        e?.message || "Não foi possível abrir o login Google. Tenta outra vez.",
      )));
    });
  });
}

let socialInFlight: Promise<SocialSignInResult> | null = null;
export function signInWithProvider(provider: SocialProvider): Promise<SocialSignInResult> {
  socialInFlight ??= signInOnce(provider).finally(() => { socialInFlight = null; });
  return socialInFlight;
}

async function signInOnce(_provider: SocialProvider): Promise<SocialSignInResult> {
  // Só Google: web usa signInGoogleWebPrompt (modal FedCM na página);
  // aqui só APK: Custom Tab segura + retorno por deep link.
  if (isNativeApp()) return signInGoogleNative();
  throw new Error("Google indisponível nesta página.");
}

/** PC (browser desktop): botão oficial Google em modo popup — clicar
 *  abre a janela do Google SOBRE a página para escolher a conta e
 *  reconectar, sem sair da página nem mensagem de "impossível abrir".
 *  O id_token volta no callback e entra no Supabase como no mobile. */
export async function renderGoogleDesktopButton(
  container: HTMLElement,
  onError: (msg: string) => void,
): Promise<void> {
  await loadGis();
  const gis = window.google?.accounts?.id;
  if (!gis || !GOOGLE_CLIENT_ID) throw new Error("gis-unavailable");
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const hashedNonce = await sha256Hex(nonce);
  gis.initialize({
    client_id: GOOGLE_CLIENT_ID,
    nonce: hashedNonce,
    auto_select: false,
    cancel_on_tap_outside: true,
    ux_mode: "popup",
    itp_support: true,
    callback: async (res: { credential?: string }) => {
      try {
        if (!res.credential) throw new Error("Não foi possível entrar com o Google. Tenta outra vez.");
        await exchangeGoogleToken(res.credential, nonce);
      } catch (e: any) {
        onError(e?.message || "Não foi possível entrar com o Google. Tenta outra vez.");
      }
    },
  });
  container.innerHTML = "";
  gis.renderButton(container, {
    type: "standard",
    theme: "outline",
    size: "large",
    shape: "pill",
    text: "continue_with",
    logo_alignment: "left",
    locale: "pt",
    width: Math.min(400, Math.max(240, container.clientWidth || 320)),
  });
}

/** Mobile browser: botão oficial GIS com FedCM button flow
 *  (use_fedcm_for_button) — clicar abre o seletor de contas bottom
 *  sheet do browser DENTRO da página (Chrome Android 128+), igual
 *  ao exemplo Figma, sem redirect. Ao contrário do One Tap
 *  prompt(), o button flow não sofre cooldown/supressão nem a
 *  definição "third-party sign-in" — é determinístico no clique.
 *  O botão oficial fica invisível sobre a pill NOSSA (sem
 *  foto/nome/email visíveis). Sem FedCM, GIS abre popup janela,
 *  nunca redireciona a página. */
export async function renderGoogleMobileButton(
  container: HTMLElement,
  onError: (msg: string) => void,
): Promise<void> {
  await loadGis();
  const gis = window.google?.accounts?.id;
  if (!gis || !GOOGLE_CLIENT_ID) throw new Error("gis-unavailable");
  const nonce = crypto.randomUUID().replace(/-/g, "");
  const hashedNonce = await sha256Hex(nonce);
  gis.initialize({
    client_id: GOOGLE_CLIENT_ID,
    nonce: hashedNonce,
    auto_select: false,
    cancel_on_tap_outside: true,
    ux_mode: "popup",
    use_fedcm_for_button: true,
    itp_support: true,
    callback: async (res: { credential?: string }) => {
      try {
        if (!res.credential) throw new Error("Não foi possível entrar com o Google. Tenta outra vez.");
        await exchangeGoogleToken(res.credential, nonce);
      } catch (e: any) {
        onError(e?.message || "Não foi possível entrar com o Google. Tenta outra vez.");
      }
    },
  });
  container.innerHTML = "";
  gis.renderButton(container, {
    type: "standard",
    theme: "outline",
    size: "large",
    shape: "pill",
    text: "continue_with",
    logo_alignment: "left",
    locale: "pt",
    width: Math.min(400, Math.max(240, container.clientWidth || 320)),
  });
}

/** Fallback seguro PC só se o popup GIS nem carregar: OAuth Supabase
 *  com seletor de conta, volta para /login e a sessão é trocada pelo
 *  código PKCE já tratado no AuthProvider. Nunca é o caminho normal. */
export async function signInGoogleDesktopFallback(): Promise<void> {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: {
      redirectTo: `${window.location.origin}/login`,
      queryParams: { prompt: "select_account" },
    },
  });
  if (error) throw error;
}
