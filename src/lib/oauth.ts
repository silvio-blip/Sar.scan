import { Capacitor } from "@capacitor/core";
import { Browser } from "@capacitor/browser";
import { supabase } from "@/integrations/supabase/client";

// Login social via Supabase Auth: Google + Microsoft (azure).
// Web: redirect normal para a origem do site.
// App Capacitor: browser do sistema + retorno por deep link
// com.sarscan.new://auth-callback (tratado no AuthProvider).
// Requer provedores ativos no painel Supabase e redirect URLs
// autorizados (origem web + deep link). Sem chaves no código.

export type SocialProvider = "google" | "azure";

export const OAUTH_DEEP_LINK = "com.sarscan.new://auth-callback";

export async function signInWithProvider(provider: SocialProvider): Promise<void> {
  const isNative = Capacitor.isNativePlatform();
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
}
