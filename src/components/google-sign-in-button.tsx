import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import {
  googleWebAvailable,
  isDesktopBrowser,
  preloadGoogleSignIn,
  renderGoogleDesktopButton,
  signInGoogleDesktopFallback,
  signInGoogleWebPrompt,
  signInWithProvider,
} from "@/lib/oauth";

function GoogleIcon() {
  return (
    <svg viewBox="0 0 24 24" className="size-5 shrink-0" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.5 12.3c0-.9-.1-1.5-.3-2.2H12v4.3h6.5c-.1 1.1-.8 2.7-2.4 3.8l3.7 2.9c2.3-2.1 3.7-5.2 3.7-8.8z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.2 0 5.9-1.1 7.9-2.9l-3.7-2.9c-1 .7-2.4 1.2-4.2 1.2-3.2 0-5.9-2.1-6.8-5l-3.9 3C3.3 21.3 7.3 24 12 24z"
      />
      <path
        fill="#FBBC05"
        d="M5.2 14.4c-.2-.7-.4-1.5-.4-2.4s.1-1.7.4-2.4l-3.9-3C.5 8.2 0 10 0 12s.5 3.8 1.3 5.4l3.9-3z"
      />
      <path
        fill="#EA4335"
        d="M12 4.7c1.8 0 3 .8 3.7 1.4l3.3-3.2C17.9 1.1 15.2 0 12 0 7.3 0 3.3 2.7 1.3 6.6l3.9 3c.9-2.8 3.6-4.9 6.8-4.9z"
      />
    </svg>
  );
}

/** Botão Google zero-redirect: botão NOSSO (branco, 52px, um só
 *  elemento sem contorno interno/duplo, cantos pouco arredondados).
 *  Web: clique chama GIS prompt() FedCM -> modal nativo de contas
 *  dentro da página (nunca popup/página externa; o botão oficial
 *  renderButton abria accounts.google.com no telemóvel). Se o
 *  prompt não aparecer/for cancelado, erro via onError, sem
 *  fallback. APK: seletor nativo Android (Credential Manager). */
export function GoogleSignInButton({ iconOnly = false, label, onError }: {
  iconOnly?: boolean; label: string; onError: (msg: string) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [desktopReady, setDesktopReady] = useState(false);
  const desktopRef = useRef<HTMLDivElement>(null);
  // Mobile: se o Google suprimir o prompt nativo (cooldown/sem sessão
  // Google no browser), NÃO mostrar erro — trocar para o botão oficial
  // popup, cujo toque abre o seletor de contas do browser.
  const [mobilePopup, setMobilePopup] = useState(false);
  const [mobilePopupReady, setMobilePopupReady] = useState(false);
  const [mobilePopupFailed, setMobilePopupFailed] = useState(false);
  const mobilePopupRef = useRef<HTMLDivElement>(null);
  const web = googleWebAvailable();
  // PC real (não tamanho de ecrã): popup Google sobre a página.
  // Android/iOS browser e APK: modal padrão atual, sem mudanças.
  const desktop = web && !iconOnly && isDesktopBrowser();

  useEffect(() => {
    if (!desktop || !desktopRef.current) return;
    let alive = true;
    renderGoogleDesktopButton(desktopRef.current, onError)
      .then(() => { if (alive) setDesktopReady(true); })
      .catch(() => { if (alive) setDesktopReady(false); });
    return () => { alive = false; };
    // onError estável o suficiente; render 1x por montagem.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [desktop]);

  useEffect(() => {
    if (!mobilePopup || !mobilePopupRef.current) return;
    let alive = true;
    renderGoogleDesktopButton(mobilePopupRef.current, onError)
      .then(() => { if (alive) setMobilePopupReady(true); })
      .catch(() => { if (alive) setMobilePopupFailed(true); });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mobilePopup]);

  // GIS carregado antes do clique, para o prompt() FedCM sair ainda
  // dentro do gesto. Falha aqui não mostra erro: o clique tenta de
  // novo e aí sim reporta via onError.
  useEffect(() => {
    if (web) preloadGoogleSignIn().catch(() => {});
  }, [web]);

  if (desktop) {
    return (
      <div className="relative flex h-[52px] w-full items-center justify-center">
        <div ref={desktopRef} className={desktopReady ? "flex justify-center" : "hidden"} />
        {!desktopReady && (
          <button type="button" aria-label={label} disabled={busy}
            onClick={async () => {
              setBusy(true);
              try { await signInGoogleDesktopFallback(); }
              catch (e: any) { onError(e?.message || "Não foi possível entrar com o Google."); }
              finally { setBusy(false); }
            }}
            className="flex h-[52px] w-full items-center justify-center gap-2.5 rounded-2xl bg-white text-[15px] font-semibold text-black transition active:scale-[0.98] disabled:opacity-60">
            {busy ? <Loader2 className="size-5 animate-spin" /> : (<><GoogleIcon />{label}</>)}
          </button>
        )}
      </div>
    );
  }

  if (mobilePopup && web) {
    return (
      <div className="relative flex h-[52px] w-full items-center justify-center">
        <div ref={mobilePopupRef} className={mobilePopupReady ? "flex justify-center" : "hidden"} />
        {!mobilePopupReady && (
          <button type="button" aria-label={label} disabled={busy}
            onClick={async () => {
              // Só se nem o botão popup carregar: seletor OAuth com
              // escolha de conta, volta a /login. Nunca erro seco.
              if (!mobilePopupFailed) return;
              setBusy(true);
              try { await signInGoogleDesktopFallback(); }
              catch (e: any) { onError(e?.message || "Não foi possível entrar com o Google."); }
              finally { setBusy(false); }
            }}
            className="flex h-[52px] w-full items-center justify-center gap-2.5 rounded-2xl bg-white text-[15px] font-semibold text-black transition active:scale-[0.98] disabled:opacity-60">
            {busy || !mobilePopupFailed ? <Loader2 className="size-5 animate-spin" /> : (<><GoogleIcon />{label}</>)}
          </button>
        )}
      </div>
    );
  }

  return (
    <button type="button" aria-label={label} disabled={busy}
      onClick={async () => {
        setBusy(true);
        try {
          if (web) await signInGoogleWebPrompt();
          else await signInWithProvider("google");
        } catch (e: any) {
          const msg = String(e?.message || "");
          // Mobile browser: prompt suprimido/não mostrado pelo Google
          // não é erro para o utilizador — abre o seletor popup.
          // Cancelamento explícito mantém a mensagem de cancelado.
          if (web && !/cancelado/i.test(msg)) {
            setMobilePopup(true);
          } else {
            onError(msg || "Não foi possível entrar com o Google.");
          }
        } finally {
          setBusy(false);
        }
      }}
      className={iconOnly
        ? "flex size-14 items-center justify-center rounded-full bg-white transition active:scale-95 disabled:opacity-60"
        : "flex h-[52px] w-full items-center justify-center gap-2.5 rounded-2xl bg-white text-[15px] font-semibold text-black transition active:scale-[0.98] disabled:opacity-60"}>
      {busy ? <Loader2 className="size-5 animate-spin" /> : (
        <>
          <GoogleIcon />
          {!iconOnly && label}
        </>
      )}
    </button>
  );
}
