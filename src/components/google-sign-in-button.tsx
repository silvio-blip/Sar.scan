import { useEffect, useRef, useState } from "react";
import { Loader2 } from "lucide-react";
import { googleWebAvailable, mountGoogleButton, signInWithProvider } from "@/lib/oauth";

/** Botão Google zero-redirect: web = botão oficial GIS (modal nativo na
 *  mesma página, pill branca como antes); APK = pill nossa que abre o
 *  seletor nativo Android. Tradeoff web: o botão é o oficial do Google
 *  (texto/altura dele, ~40px dentro da pill de 52px). */
export function GoogleSignInButton({ iconOnly = false, label, onError }: {
  iconOnly?: boolean; label: string; onError: (msg: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const web = googleWebAvailable();

  useEffect(() => {
    if (!web || !ref.current) return;
    mountGoogleButton(ref.current, { iconOnly }, (err) => {
      setBusy(false);
      if (err) onError(err.message);
    }).catch((e) => onError(e?.message || "Google indisponível."));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [web, iconOnly]);

  if (web) {
    return iconOnly ? (
      <div className="flex size-14 items-center justify-center rounded-full bg-white">
        <div ref={ref} aria-label={label} />
      </div>
    ) : (
      <div className="flex h-[52px] w-full items-center justify-center rounded-full bg-white px-2">
        <div ref={ref} aria-label={label} className="flex w-full justify-center [&>div]:w-full" />
      </div>
    );
  }
  return (
    <button type="button" aria-label={label} disabled={busy}
      onClick={async () => {
        setBusy(true);
        try { await signInWithProvider("google"); }
        catch (e: any) { onError(e?.message || "Não foi possível entrar com o Google."); }
        setBusy(false);
      }}
      className={iconOnly
        ? "flex size-14 items-center justify-center rounded-full bg-white transition active:scale-95 disabled:opacity-60"
        : "flex h-[52px] w-full items-center justify-center gap-2.5 rounded-full bg-white text-[15px] font-semibold text-black transition active:scale-[0.98] disabled:opacity-60"}>
      {busy ? <Loader2 className="size-5 animate-spin" /> : label}
    </button>
  );
}
