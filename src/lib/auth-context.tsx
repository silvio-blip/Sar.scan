import {
  createContext,
  useContext,
  useEffect,
  useState,
  useMemo,
  useCallback,
  useRef,
  type ReactNode,
} from "react";
import type { Session, User } from "@supabase/supabase-js";
import { supabase } from "@/integrations/supabase/client";
// google-play.functions (38KB + plugin de compras) fora do bundle inicial:
// só entra por import dinâmico no nativo/quando sincroniza assinatura.
import { getApiUrl } from "./utils";
import { isNativeApp } from "@/lib/native-app";
import { App as CapacitorApp } from "@capacitor/app";
import { Browser } from "@capacitor/browser";
import { OAUTH_DEEP_LINK } from "./oauth";
import { saveLastLoginMethod } from "./last-login";

type Profile = {
  id: string;
  nome: string | null;
  email: string | null;
  avatar_url: string | null;
  peso: number | null;
  altura: number | null;
  idade: number | null;
  objetivo: "perder" | "manter" | "ganhar" | null;
  onboarding_done: boolean;
  meta_calorias: number | null;
  meta_agua: number | null;
  meta_prazo: string | null;
  fcm_token: string | null;
};

type Subscription = {
  status: "free" | "trialing" | "active" | "expired";
  trial_end: string | null;
  current_period_end: string | null;
  plan: "weekly" | "monthly" | "yearly" | null;
  pack_id?: "weekly" | "monthly" | "yearly" | null;
  pack_tier?: number;
  pack_lifetime?: boolean;
  stripe_customer_id?: string | null;
  scans_credits: number;
  ai_agent_enabled: boolean;
  campaign_applied?: boolean;
};

type AuthCtx = {
  user: User | null;
  session: Session | null;
  profile: Profile | null;
  subscription: Subscription | null;
  isAdmin: boolean;
  isPremium: boolean;
  isUnlimited: boolean;
  canAccessAI: boolean;
  isCampaignAiActive: boolean;
  campaignAiExpirationDate: Date | null;
  campaignSettings: {
    enabled: boolean;
    startDate: string;
    endDate: string;
    bonusScans: number;
    freeAiDays: number;
  };
  loading: boolean;
  profileLoading: boolean;
  refresh: () => Promise<void>;
  signOut: () => Promise<void>;
};

const Ctx = createContext<AuthCtx | null>(null);

const expiredUpdatesInProgress = new Set<string>();

// Código OAuth já trocado nesta página (evita dupla troca em remount).
let exchangedOauthCode: string | null = null;

const CAMPAIGN_STORAGE_KEY = "sar_scan_campaign_cache";

function getCachedCampaignSettings() {
  if (typeof window === "undefined") {
    return {
      enabled: false,
      startDate: "",
      endDate: "",
      bonusScans: 0,
      freeAiDays: 0,
    };
  }
  try {
    const raw = localStorage.getItem(CAMPAIGN_STORAGE_KEY);
    if (raw) return JSON.parse(raw);
  } catch (e) {
    console.debug("[Auth] Erro ao ler cache de campanha:", e);
  }
  return {
    enabled: false,
    startDate: "",
    endDate: "",
    bonusScans: 0,
    freeAiDays: 0,
  };
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [subscription, setSubscription] = useState<Subscription | null>(null);
  const [isAdmin, setIsAdmin] = useState(false);
  const [campaignSettings, setCampaignSettings] = useState(getCachedCampaignSettings);
  const [loading, setLoading] = useState(true);
  const [profileReadyUid, setProfileReadyUid] = useState<string | null>(null);

  const lastSyncTimeRef = useRef<number>(0);
  const isSyncingRef = useRef<boolean>(false);
  const isExecutingRef = useRef<boolean>(false);
  const hasPendingRef = useRef<boolean>(false);
  const userSignOutRef = useRef<boolean>(false);
  // Identidade/token atuais fora do estado React: os eventos de auth
  // (TOKEN_REFRESHED incluído) não podem trocar a identidade de `user`
  // nem disparar loadUserData outra vez — era isso que fazia os canais
  // realtime (dep [user]) desmontar/remontar e as queries repetirem-se
  // em cascata (401 com token a rodar, pressão para React #185).
  const currentUidRef = useRef<string | null>(null);
  const accessTokenRef = useRef<string | null>(null);
  const lastLoadStartRef = useRef<number>(0);
  const lastLoadUidRef = useRef<string | null>(null);
  const campaignAttemptedForRef = useRef<Set<string>>(new Set());
  // Refresh próprio (autoRefreshToken desligado no cliente): token/
  // validade capturados para agendar antes de expirar, com lock entre
  // abas e backoff em 429 SEM deslogar. recoveryUntil bloqueia queries
  // com token morto (401 user_roles/subscriptions) durante a graça.
  const refreshTokenRef = useRef<string | null>(null);
  const expiresAtRef = useRef<number>(0);
  const recoveryUntilRef = useRef<number>(0);
  const refreshTimerRef = useRef<number | null>(null);
  const refreshAttemptsRef = useRef(0);
  const scheduleRefreshRef = useRef<(delayMs: number) => void>(() => {});

  const loadUserData = async (uid: string, opts?: { force?: boolean }) => {
    // Pedido para um utilizador que já não é o atual (logout/troca de
    // conta a meio): ignorar em vez de consultar com token de outro.
    if (currentUidRef.current && currentUidRef.current !== uid) return;
    // Token expirado/em recuperação de 429: consultar agora só gera
    // 401 na consola e estado falso. Refresh primeiro; o sucesso
    // (TOKEN_REFRESHED) volta a carregar.
    if (expiresAtRef.current && expiresAtRef.current * 1000 <= Date.now() + 10_000) {
      scheduleRefreshRef.current(0);
      return;
    }
    if (isExecutingRef.current) {
      hasPendingRef.current = true;
      return;
    }
    // Coalescing: o mesmo change chega por 2 canais realtime +
    // auth:refresh no mesmo instante. Sem isto cada um fazia um load
    // completo (5 queries + campanha) e o load podia gerar novo change
    // (sync/campanha escrevem subscriptions) -> loop de loads.
    const nowMs = Date.now();
    if (!opts?.force && lastLoadUidRef.current === uid && nowMs - lastLoadStartRef.current < 2500) return;
    lastLoadStartRef.current = nowMs;
    lastLoadUidRef.current = uid;
    isExecutingRef.current = true;

    try {
      // Carrega dados essenciais do usuário e configurações de campanha em paralelo com máxima velocidade
      // Verificação de utilizador novo em tempo real, desde o login e
      // ANTES de qualquer redirecionamento para a página inicial: a
      // query do perfil resolve primeiro (uma linha, indexada) e marca
      // o estado conhecido; o resto continua em paralelo/background.
      const profilePromise = supabase.from("profiles").select("*").eq("id", uid).maybeSingle();
      // Mínimo diário de 3 scans na BD (idempotente, 1x/dia Lisboa):
      // garante saldo certo antes de ler a subscription. O cron da
      // meia-noite já fez para todos; isto é a rede de segurança.
      const ensureScansPromise = (supabase as any)
        .rpc("ensure_daily_min_scans")
        .then(() => undefined)
        .catch(() => undefined);
      // Sem getSession() aqui: com o token perto de expirar ele dispara
      // um refresh próprio a competir com o autoRefreshToken (rotação
      // do refresh_token -> 429 / reuse). O token válido é o que o
      // evento de auth entregou, guardado em accessTokenRef.
      await ensureScansPromise;
      const restPromise = Promise.all([
        supabase.from("subscriptions").select("*").eq("user_id", uid).maybeSingle(),
        supabase.from("user_roles").select("role").eq("user_id", uid),
        supabase
          .from("app_settings")
          .select("key, value")
          .in("key", [
            "campaign_enabled",
            "campaign_start_date",
            "campaign_end_date",
            "campaign_bonus_scans",
            "campaign_free_ai_days",
          ]),
      ]);
      let profRes = await profilePromise;
      if (profRes.error || !profRes.data) {
        // Erro transitório (ex.: 401 com token a rodar) ou perfil de
        // utilizador novo ainda a ser criado pelo trigger: tenta outra
        // vez antes de marcar a verificação feita, senão um utilizador
        // antigo parecia novo (e vice-versa) e os guards faziam loop.
        await new Promise((r) => setTimeout(r, 600));
        profRes = await supabase.from("profiles").select("*").eq("id", uid).maybeSingle();
      }
      if (currentUidRef.current !== uid) return;
      if (profRes.error) {
        // Não marcar ready nem apagar o perfil conhecido com um erro:
        // profileLoading fica true e o próximo auth:refresh/realtime
        // volta a tentar, em vez de os guards decidirem com dados falsos.
        console.error("[Auth] Erro ao carregar perfil:", profRes.error);
        return;
      }
      setProfile(profRes.data as Profile | null);
      setProfileReadyUid(uid);
      if (isNativeApp() && profRes.data?.nome) {
        void import("@/lib/native-call")
          .then(({ nativeCallPlugin }) =>
            nativeCallPlugin()?.setSession?.({ userName: profRes.data!.nome }),
          )
          .catch(() => {});
      }
      const [subRes, rolesRes, settingsRes] = await restPromise;
      if (currentUidRef.current !== uid) return;
      if (subRes.error) console.error("[Auth] Erro ao carregar subscription:", subRes.error);
      if (rolesRes.error) console.error("[Auth] Erro ao carregar user_roles:", rolesRes.error);
      if (settingsRes.error)
        console.error("[Auth] Erro ao carregar app_settings:", settingsRes.error);

      const currentToken = accessTokenRef.current;
      const prof = profRes.data;
      const sub = subRes.data;
      const roles = rolesRes.data;
      const settings = settingsRes.data;

      // Executa sincronização de status em background se necessário sem bloquear a UI inicial
      const nowTime = Date.now();
      if (currentToken && !isSyncingRef.current && nowTime - lastSyncTimeRef.current > 30000) {
        isSyncingRef.current = true;
        // Marca já no arranque: o efeito [access_token] usa o mesmo
        // throttle e não pode lançar um segundo sync em paralelo
        // (escrevia subscriptions -> realtime -> novo load).
        lastSyncTimeRef.current = nowTime;
        import("./google-play.functions").then((m) => m.syncSubscriptionStatusOnBackend(currentToken))
          .then(() => {
            lastSyncTimeRef.current = Date.now();
          })
          .catch((syncErr) => {
            console.warn("[Auth] Falha ao sincronizar assinatura de forma ativa:", syncErr);
          })
          .finally(() => {
            isSyncingRef.current = false;
          });
      }

      let typedSub = sub as Subscription | null;

      // Buscar e persistir configurações da Campanha
      let campEnabled = false;
      let campStart = "";
      let campEnd = "";
      let campBonus = 0;
      let campAiDays = 0;

      if (settings) {
        settings.forEach((r) => {
          if (r.key === "campaign_enabled") campEnabled = r.value === "true";
          if (r.key === "campaign_start_date") campStart = r.value;
          if (r.key === "campaign_end_date") campEnd = r.value;
          if (r.key === "campaign_bonus_scans") campBonus = parseInt(r.value) || 0;
          if (r.key === "campaign_free_ai_days") campAiDays = parseInt(r.value) || 0;
        });

        const newCampSettings = {
          enabled: campEnabled,
          startDate: campStart,
          endDate: campEnd,
          bonusScans: campBonus,
          freeAiDays: campAiDays,
        };

        setCampaignSettings(newCampSettings);
        try {
          if (typeof window !== "undefined") {
            localStorage.setItem(CAMPAIGN_STORAGE_KEY, JSON.stringify(newCampSettings));
          }
        } catch (saveErr) {
          console.debug("[Auth] Erro ao salvar cache de campanha:", saveErr);
        }
      }

      // 1. Novo utilizador logado pela primeira vez: criar registro gratuito.
      // Só quando a query respondeu sem linha: com erro (401) fabricar
      // um free local escondia a falha e tratava premium/admin como novo.
      if (!typedSub && !subRes.error) {
        console.log(
          "[Auth] Novo utilizador detectado. Criando conta inicial gratuita (3 scans diários)...",
        );
        const initialFreeSub = {
          user_id: uid,
          status: "free",
          trial_end: null,
          plan: null,
          ai_agent_enabled: false,
          scans_credits: 3,
        };

        // Sem escrita do cliente em subscriptions (RLS fecha; o trigger de
        // signup e o servidor criam/gerem a subscrição). Estado local apenas.
        typedSub = initialFreeSub as Subscription;
      }

      // 1.7. Verificar e aplicar de forma atômica o bônus de campanha no servidor.
      // Uma vez por utilizador/sessão: o POST pode atualizar a linha de
      // subscriptions, o realtime disparava loadUserData, que voltava a
      // fazer o POST — loop load<->realtime sem fim.
      // Sempre 1x/sessão, campanha ativa ou não: o servidor garante
      // os +3 obrigatórios e soma o bónus só se a campanha estiver ativa.
      if (typedSub && currentToken && !campaignAttemptedForRef.current.has(uid)) {
        campaignAttemptedForRef.current.add(uid);
        try {
          const campRes = await fetch(getApiUrl("/api/campaign/apply"), {
            signal: AbortSignal.timeout(3000),
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: `Bearer ${currentToken}`,
            },
          });
          if (campRes.ok) {
            const campData = await campRes.json();
            if (campData.totalCredits !== undefined) {
              typedSub.scans_credits = campData.totalCredits;
            }
            if (campData.applied) {
              typedSub.campaign_applied = true;
            } else if (campData.alreadyApplied) {
              typedSub.campaign_applied = true;
            }
          } else {
            // Falhou: permitir nova tentativa num load futuro (não em loop).
            campaignAttemptedForRef.current.delete(uid);
            console.warn("[Auth] Bônus de campanha recusado:", campRes.status);
          }
        } catch (campErr) {
          campaignAttemptedForRef.current.delete(uid);
          console.warn("[Auth] Aviso ao sincronizar bônus de campanha:", campErr);
        }
      }

      // Packs de nível são vitalícios: nenhuma data antiga de período
      // ou teste derruba benefícios. Scans consomem, benefícios ficam.
      if (currentUidRef.current !== uid) return;
      setProfile(prof as Profile | null);
      // Com erro (ex.: 401) manter o estado conhecido em vez de o
      // substituir por free/não-admin: era o que fazia premium/admin
      // "cair" e os guards oscilarem até ao próximo load.
      if (!subRes.error) setSubscription(typedSub);
      if (!rolesRes.error) setIsAdmin(!!roles?.some((r) => r.role === "admin"));

    } catch (err) {
      console.error("[Auth] Error loading user data:", err);
    } finally {
      isExecutingRef.current = false;
      if (hasPendingRef.current) {
        hasPendingRef.current = false;
        // Rerun no máximo 1×/2,5s e só se o utilizador continuar a ser
        // o atual: antes era 150ms após cada load, o que transformava
        // qualquer realtime gerado pelo próprio load num loop contínuo.
        const wait = Math.max(150, 2500 - (Date.now() - lastLoadStartRef.current));
        setTimeout(() => {
          if (currentUidRef.current === uid) void loadUserData(uid);
        }, wait);
      }
    }
  };

  useEffect(() => {
    // Fonte única de refresh: o autoRefreshToken do cliente. NÃO chamar
    // refreshSession() manualmente aqui: o gotrue só emite SIGNED_OUT
    // depois de remover a sessão do storage (refresh definitivo falhou,
    // ex.: 429 do grant refresh_token, que não é retryable), por isso o
    // refresh manual anterior não recuperava nada — competia com a
    // rotação do token entre abas/app, gerava mais 429 e, ao falhar,
    // emitia novo SIGNED_OUT. Falha retryable (rede) não emite
    // SIGNED_OUT: o auto-refresh tenta outra vez sozinho.
    const params = new URLSearchParams(window.location.search);
    const oauthCode = params.get("code");
    const oauthError = params.get("error_description") || params.get("error");
    if (oauthError) {
      console.error("[Auth] OAuth error:", oauthError);
      window.history.replaceState({}, "", window.location.pathname);
    }

    let resolved = false;
    // Anti-spinner infinito: se a resolução inicial pendurar (rede/lock),
    // liberta o loading em 5s. Com o estado já resolvido, não faz nada
    // (antes libertava mesmo a meio de um login e os guards saltavam
    // /login <-> /scanner).
    const loadingGuard = setTimeout(() => {
      if (!resolved) setLoading(false);
    }, 5000);
    const finishLoading = () => {
      resolved = true;
      clearTimeout(loadingGuard);
      setLoading(false);
    };
    const clearAuthState = () => {
      currentUidRef.current = null;
      accessTokenRef.current = null;
      refreshTokenRef.current = null;
      expiresAtRef.current = 0;
      recoveryUntilRef.current = 0;
      setSession(null);
      setUser(null);
      setProfile(null);
      setProfileReadyUid(null);
      setSubscription(null);
      setIsAdmin(false);
    };

    const {
      data: { subscription: sub },
    } = supabase.auth.onAuthStateChange((event, s) => {
      if (s?.user) {
        const uidChanged = currentUidRef.current !== s.user.id;
        const tokenChanged = accessTokenRef.current !== s.access_token;
        currentUidRef.current = s.user.id;
        accessTokenRef.current = s.access_token;
        refreshTokenRef.current = s.refresh_token ?? refreshTokenRef.current;
        expiresAtRef.current = s.expires_at ?? expiresAtRef.current;
        const wasRecovery = recoveryUntilRef.current > 0;
        recoveryUntilRef.current = 0;
        refreshAttemptsRef.current = 0;
        userSignOutRef.current = false;
        if (uidChanged) {
          // Conta nova/trocada: limpar dados da anterior antes de
          // carregar, senão perfil/subscription do outro utilizador
          // ficavam visíveis e os guards decidiam com eles.
          setProfile(null);
          setProfileReadyUid(null);
          setSubscription(null);
          setIsAdmin(false);
          setUser(s.user);
        } else if (event === "USER_UPDATED") {
          setUser(s.user);
        }
        // TOKEN_REFRESHED só troca o token: sem setUser (identidade
        // nova remontava todos os efeitos [user]/canais realtime) e
        // sem loadUserData (queries em cascata a cada refresh).
        if (uidChanged || tokenChanged) setSession(s);
        if (event !== "TOKEN_REFRESHED" || uidChanged || wasRecovery) {
          const uid = s.user.id;
          setTimeout(() => void loadUserData(uid), 0);
        }
        finishLoading();
      } else if (event === "SIGNED_OUT") {
        if (!userSignOutRef.current && currentUidRef.current && refreshTokenRef.current) {
          // Logout não pedido (ex.: 429 no refresh): NÃO apagar a
          // sessão/UI de imediato — era o deslogar sozinho + guards a
          // oscilar /login<->/scanner (React #185) + scanner a remontar
          // (câmara a rearrancar). Graça com retry espaçado; só limpa
          // se a recuperação falhar definitivamente (scheduler).
          recoveryUntilRef.current = Date.now() + 65_000;
          scheduleRefreshRef.current(60_000);
          finishLoading();
          return;
        }
        clearAuthState();
        finishLoading();
      } else if (event === "INITIAL_SESSION" && !currentUidRef.current && !oauthCode) {
        // Sem sessão e sem retorno OAuth pendente: resolvido. Com
        // ?code= no URL, esperar pela troca do código (abaixo), senão
        // a página inicial mandava para /login antes de a sessão existir.
        clearAuthState();
        finishLoading();
      }
      // Outros null com sessão já entregue: evento atrasado, ignorar em
      // vez de deslogar quem acabou de entrar.
    });

    // Retorno OAuth na web: trocar o ?code= (PKCE) uma única vez por
    // código (remount/StrictMode não pode trocar o mesmo código outra
    // vez — a segunda troca falha e podia limpar a sessão nova).
    const ready =
      oauthCode && exchangedOauthCode !== oauthCode
        ? ((exchangedOauthCode = oauthCode),
          supabase.auth
            .exchangeCodeForSession(oauthCode)
            .then(({ error }) => {
              if (error) console.error("[Auth] OAuth code exchange error:", error);
              window.history.replaceState({}, "", window.location.pathname);
            })
            .catch((err) => console.error("[Auth] OAuth code exchange error:", err)))
        : Promise.resolve();

    ready.then(() =>
      supabase.auth
        .getSession()
        .then(({ data: { session: s } }) => {
          // Se um evento de auth já entregou o estado (ex.: SIGNED_IN do
          // Google enquanto isto resolvia), não sobrescrever com este
          // retrato inicial — era outra forma de apagar o login novo.
          if (resolved) return;
          if (s?.user) {
            currentUidRef.current = s.user.id;
            accessTokenRef.current = s.access_token;
            refreshTokenRef.current = s.refresh_token ?? null;
            expiresAtRef.current = s.expires_at ?? 0;
            setSession(s);
            setUser(s.user);
            void loadUserData(s.user.id);
          } else {
            clearAuthState();
          }
          finishLoading();
        })
        .catch((err) => {
          console.error("[Auth] Get session error:", err);
          finishLoading();
        }),
    );

    return () => { clearTimeout(loadingGuard); sub.unsubscribe(); };
  }, []);


  // Scheduler de refresh (substitui o autoRefreshToken): agenda 90s
  // antes de expirar, serializa entre abas com Web Lock (outra aba pode
  // já ter rodado o token — reler a sessão dentro do lock e adotá-la em
  // vez de reutilizar o refresh_token antigo, causa do 429/revogação),
  // e em 429/rede mantém a sessão e tenta outra vez espaçado em vez de
  // SIGNED_OUT definitivo. Só limpa após falhas repetidas não-429.
  useEffect(() => {
    let alive = true;
    const doRefresh = async () => {
      if (!alive || !currentUidRef.current || userSignOutRef.current) return;
      const run = async () => {
        // Outra aba já refrescou? Adotar a sessão guardada.
        const { data } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
        const stored = data.session;
        if (
          stored?.user &&
          stored.access_token !== accessTokenRef.current &&
          (stored.expires_at ?? 0) * 1000 > Date.now() + 120_000
        ) {
          currentUidRef.current = stored.user.id;
          accessTokenRef.current = stored.access_token;
          refreshTokenRef.current = stored.refresh_token ?? refreshTokenRef.current;
          expiresAtRef.current = stored.expires_at ?? expiresAtRef.current;
          recoveryUntilRef.current = 0;
          refreshAttemptsRef.current = 0;
          setSession(stored);
          setUser(stored.user);
          void loadUserData(stored.user.id, { force: true });
          return;
        }
        const rt = refreshTokenRef.current;
        if (!rt) return;
        const { data: refreshed, error } = await supabase.auth.refreshSession({ refresh_token: rt });
        if (!alive) return;
        if (!error && refreshed.session) {
          // onAuthStateChange (TOKEN_REFRESHED) atualiza refs/estado.
          recoveryUntilRef.current = 0;
          refreshAttemptsRef.current = 0;
          void loadUserData(refreshed.session.user.id, { force: true });
          return;
        }
        const status = (error as { status?: number } | null)?.status;
        refreshAttemptsRef.current += 1;
        if (status === 429 || status === 0 || status === undefined || status >= 500) {
          // Rate-limit/rede: sessão fica, retry espaçado (60s), sem
          // queries entretanto (token morto = 401).
          recoveryUntilRef.current = Date.now() + 65_000;
          schedule(60_000);
          return;
        }
        if (refreshAttemptsRef.current < 3) {
          recoveryUntilRef.current = Date.now() + 20_000;
          schedule(15_000);
          return;
        }
        // Outra aba pode ter rodado o token entretanto (PC com
        // várias abas): adotar a sessão guardada em vez de deslogar.
        const { data: again } = await supabase.auth.getSession().catch(() => ({ data: { session: null } }));
        if (again.session?.user && again.session.access_token !== accessTokenRef.current) {
          currentUidRef.current = again.session.user.id;
          accessTokenRef.current = again.session.access_token;
          refreshTokenRef.current = again.session.refresh_token ?? refreshTokenRef.current;
          expiresAtRef.current = again.session.expires_at ?? expiresAtRef.current;
          recoveryUntilRef.current = 0;
          refreshAttemptsRef.current = 0;
          setSession(again.session);
          setUser(again.session.user);
          void loadUserData(again.session.user.id, { force: true });
          return;
        }
        // Falha definitiva repetida: aí sim, sair.
        currentUidRef.current = null;
        accessTokenRef.current = null;
        refreshTokenRef.current = null;
        expiresAtRef.current = 0;
        recoveryUntilRef.current = 0;
        setSession(null);
        setUser(null);
        setProfile(null);
        setProfileReadyUid(null);
        setSubscription(null);
        setIsAdmin(false);
      };
      try {
        if (navigator.locks?.request) {
          await navigator.locks.request("sar-auth-refresh", run);
        } else {
          await run();
        }
      } catch {
        schedule(30_000);
      }
    };
    const schedule = (delayMs: number) => {
      if (refreshTimerRef.current) window.clearTimeout(refreshTimerRef.current);
      refreshTimerRef.current = window.setTimeout(() => void doRefresh(), Math.max(0, delayMs));
    };
    scheduleRefreshRef.current = schedule;
    const arm = () => {
      if (!currentUidRef.current || !expiresAtRef.current) return;
      const delay = expiresAtRef.current * 1000 - Date.now() - 90_000;
      // Já em recuperação: o retry espaçado manda, não armar por cima.
      if (Date.now() < recoveryUntilRef.current) return;
      schedule(Math.max(1_000, delay));
    };
    arm();
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      // Aba PC em segundo plano: timers estrangulados, token pode ter
      // expirado com a aba parada e nada atualizava ao voltar.
      // Refresh já + dados frescos, sem esperar pelo próximo ciclo.
      if (currentUidRef.current && expiresAtRef.current
          && expiresAtRef.current * 1000 <= Date.now() + 120_000
          && Date.now() >= recoveryUntilRef.current) {
        schedule(0);
      } else {
        arm();
        if (currentUidRef.current) void loadUserData(currentUidRef.current);
      }
    };
    const onFocus = () => onVisible();
    const onOnline = () => { if (currentUidRef.current) schedule(0); };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    return () => {
      alive = false;
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      if (refreshTimerRef.current) window.clearTimeout(refreshTimerRef.current);
    };
    // Re-arma a cada sessão nova (login/refresh): expires_at muda.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.expires_at, session?.user?.id]);

  // Sincronização entre abas (PC): login/logout/refresh noutra aba
  // reflete aqui sem recarregar — antes a aba ficava com sessão velha,
  // não atualizava e acabava deslogada com token rodado por outra aba.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (!e.key || !e.key.includes("-auth-token")) return;
      void supabase.auth.getSession().then(({ data }) => {
        const s = data.session;
        if (s?.user) {
          if (s.access_token === accessTokenRef.current) return;
          const uidChanged = currentUidRef.current !== s.user.id;
          currentUidRef.current = s.user.id;
          accessTokenRef.current = s.access_token;
          refreshTokenRef.current = s.refresh_token ?? refreshTokenRef.current;
          expiresAtRef.current = s.expires_at ?? expiresAtRef.current;
          recoveryUntilRef.current = 0;
          refreshAttemptsRef.current = 0;
          setSession(s);
          setUser(s.user);
          if (uidChanged) { setProfile(null); setProfileReadyUid(null); }
          void loadUserData(s.user.id, { force: true });
        } else if (currentUidRef.current && !refreshTokenRef.current) {
          setSession(null); setUser(null); setProfile(null);
          setProfileReadyUid(null); setSubscription(null); setIsAdmin(false);
          currentUidRef.current = null; accessTokenRef.current = null;
        }
        // Sessão removida mas ainda temos refresh_token: pode ser
        // rotação a meio noutra aba — o scheduler/recuperação decide,
        // nunca deslogar por um storage event transitório.
      }).catch(() => {});
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Retorno do login social no app instalado (deep link OAuth).
  // Web não precisa disto: o Supabase deteta a sessão no URL.
  useEffect(() => {
    if (!isNativeApp()) return;

    const handleUrl = async (url: string) => {
      if (!url.startsWith(OAUTH_DEEP_LINK)) return;
      try {
        await Browser.close().catch(() => {});
        const parsed = new URL(url);
        const code = parsed.searchParams.get("code");
        if (code && exchangedOauthCode !== code) {
          exchangedOauthCode = code;
          // Fluxo PKCE (flowType: "pkce" no cliente Supabase).
          const { error } = await supabase.auth.exchangeCodeForSession(code);
          if (error) console.error("[Auth] OAuth code exchange error:", error);
          else saveLastLoginMethod("google");
          return;
        }
        // Fallback implícito: tokens no fragmento do URL.
        const hash = new URLSearchParams(parsed.hash.replace(/^#/, ""));
        const accessToken = hash.get("access_token");
        const refreshToken = hash.get("refresh_token");
        if (accessToken && refreshToken) {
          const { error } = await supabase.auth.setSession({
            access_token: accessToken,
            refresh_token: refreshToken,
          });
          if (error) console.error("[Auth] OAuth setSession error:", error);
          else saveLastLoginMethod("google");
        }
      } catch (err) {
        console.error("[Auth] OAuth deep link error:", err);
      }
    };

    const listener = CapacitorApp.addListener("appUrlOpen", ({ url }) => {
      void handleUrl(url);
    });
    CapacitorApp.getLaunchUrl()
      .then((launch) => {
        if (launch?.url) void handleUrl(launch.url);
      })
      .catch(() => {});

    return () => {
      void listener.then((l) => l.remove());
    };
  }, []);

  // Automatic background price re-scanning (Google Play) & subscription status verification
  useEffect(() => {
    if (isNativeApp()) {
      import("./google-play.functions")
        .then((m) => m.syncGooglePlayPrices())
        .catch((e) => console.warn("[Auth] Background Play Store price scan:", e));
    }
    if (session?.access_token) {
      const nowMs = Date.now();
      if (isSyncingRef.current || nowMs - lastSyncTimeRef.current <= 30000) return;
      isSyncingRef.current = true;
      lastSyncTimeRef.current = nowMs;
      const token = session.access_token;
      import("./google-play.functions")
        .then((m) => m.syncSubscriptionStatusOnBackend(token))
        .catch((e) => console.warn("[Auth] Background subscription status check:", e))
        .finally(() => {
          isSyncingRef.current = false;
        });
    }
  }, [session?.access_token]);

  // Realtime auto-refresh when subscription or profile changes.
  // Dep só no id: o objeto user muda de identidade em eventos de auth
  // e remontava o canal a cada um. Nome único por montagem pelo mesmo
  // motivo (canal com o mesmo tópico ainda a remover = .on() inválido).
  const userId = user?.id;
  useEffect(() => {
    if (!userId) return;
    const ch = supabase
      .channel(`auth-sub-${userId}-${Math.random().toString(36).slice(2, 9)}`)
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "subscriptions", filter: `user_id=eq.${userId}` },
        () => void loadUserData(userId),
      )
      .on(
        "postgres_changes",
        { event: "*", schema: "public", table: "profiles", filter: `id=eq.${userId}` },
        () => void loadUserData(userId),
      )
      .subscribe((status, err) => {
        if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
          console.warn("[Auth] Canal realtime falhou:", status, err);
        }
      });
    const onRefresh = () => void loadUserData(userId, { force: true });
    window.addEventListener("auth:refresh", onRefresh);
    return () => {
      void supabase.removeChannel(ch);
      window.removeEventListener("auth:refresh", onRefresh);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userId]);

  const refresh = useCallback(async () => {
    const uid = currentUidRef.current;
    if (uid) await loadUserData(uid, { force: true });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const signOut = useCallback(async () => {
    userSignOutRef.current = true;
    // 1. Instantly unlock DOM and pointer events in case modal dialogs were open
    if (typeof document !== "undefined") {
      document.body.style.pointerEvents = "auto";
      document.body.removeAttribute("data-scroll-locked");
      const root = document.getElementById("root");
      if (root) {
        root.removeAttribute("aria-hidden");
        root.style.pointerEvents = "auto";
      }
    }

    // 2. Trigger Supabase server signout with an 800ms race timeout to prevent UI freezes
    try {
      await Promise.race([
        supabase.auth.signOut(),
        new Promise((resolve) => setTimeout(resolve, 800)),
      ]).catch((e) => {
        console.warn("[Auth] Background SignOut call error:", e);
      });
    } catch (e) {
      console.warn("[Auth] SignOut trigger error:", e);
    }

    // 3. Clear Supabase state in React context immediately
    currentUidRef.current = null;
    accessTokenRef.current = null;
    refreshTokenRef.current = null;
    expiresAtRef.current = 0;
    recoveryUntilRef.current = 0;
    campaignAttemptedForRef.current.clear();
    setSession(null);
    setUser(null);
    setProfile(null);
    setProfileReadyUid(null);
    setSubscription(null);
    setIsAdmin(false);

    // 4. Synchronously clear all Supabase auth keys from localStorage & sessionStorage
    try {
      if (typeof window !== "undefined") {
        if (window.localStorage) {
          for (let i = localStorage.length - 1; i >= 0; i--) {
            const key = localStorage.key(i);
            if (
              key &&
              (key.startsWith("sb-") || key.includes("supabase") || key.includes("auth"))
            ) {
              localStorage.removeItem(key);
            }
          }
        }
        if (window.sessionStorage) {
          for (let i = sessionStorage.length - 1; i >= 0; i--) {
            const key = sessionStorage.key(i);
            if (
              key &&
              (key.startsWith("sb-") || key.includes("supabase") || key.includes("auth"))
            ) {
              sessionStorage.removeItem(key);
            }
          }
        }
      }
    } catch (storageErr) {
      console.warn("[Auth] Error clearing storage on signOut:", storageErr);
    }

    // 5. Force clear any Supabase session cookies that might restore the session on reload
    try {
      if (typeof document !== "undefined") {
        const cookies = document.cookie.split(";");
        for (let i = 0; i < cookies.length; i++) {
          const cookie = cookies[i];
          const eqPos = cookie.indexOf("=");
          const name = eqPos > -1 ? cookie.substring(0, eqPos).trim() : cookie.trim();
          if (name.startsWith("sb-") || name.includes("supabase")) {
            document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/;`;
            document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; domain=${window.location.hostname};`;
            const domainParts = window.location.hostname.split(".");
            if (domainParts.length > 1) {
              const domain = "." + domainParts.slice(-2).join(".");
              document.cookie = `${name}=; expires=Thu, 01 Jan 1970 00:00:00 UTC; path=/; domain=${domain};`;
            }
          }
        }
      }
    } catch (cookieErr) {
      console.warn("[Auth] Error clearing cookies on signOut:", cookieErr);
    }

    // 5b. Clear native biometric lock state so the next account is not locked out
    try {
      const { setBiometricLockEnabled } = await import("@/lib/biometric-lock");
      await setBiometricLockEnabled(false, "");
    } catch {
      /* web ou plugin indisponível */
    }

    // 6. Force a full page reload to the /login page to clean memory and routing state
    if (typeof window !== "undefined") {
      window.location.href = "/login";
    }
  }, []);

  const isPremiumBase =
    !!subscription &&
    ((subscription.pack_tier ?? 0) > 0 ||
      subscription.pack_lifetime === true ||
      subscription.plan === "weekly" ||
      subscription.plan === "monthly" ||
      subscription.plan === "yearly");

  // Admin always premium and unlimited
  const isPremium = isAdmin || isPremiumBase;
  const isUnlimited = isAdmin;

  // Verify if campaign-based free AI is active for this user
  const isCampaignAiActive = useMemo(() => {
    if (!profile || !campaignSettings.enabled) return false;
    if (!campaignSettings.startDate || !campaignSettings.endDate) return false;

    const parseDateResilient = (dateStr: string | null | undefined): number => {
      if (!dateStr) return 0;
      if (
        dateStr.includes("T") &&
        !dateStr.endsWith("Z") &&
        !dateStr.includes("+") &&
        !dateStr.includes("-")
      ) {
        return new Date(dateStr + ":00Z").getTime();
      }
      return new Date(dateStr).getTime();
    };

    const regTime = parseDateResilient(profile.created_at);
    const startTime = parseDateResilient(campaignSettings.startDate);
    const endTime = parseDateResilient(campaignSettings.endDate);

    if (regTime >= startTime && regTime <= endTime) {
      const msSinceReg = Date.now() - regTime;
      const daysSinceReg = msSinceReg / (1000 * 60 * 60 * 24);
      return daysSinceReg <= (campaignSettings.freeAiDays || 7);
    }
    return false;
  }, [profile, campaignSettings]);

  // Calculate precise expiration date of campaign free AI access
  const campaignAiExpirationDate = useMemo(() => {
    if (!profile || !campaignSettings.enabled) return null;
    if (!campaignSettings.startDate || !campaignSettings.endDate) return null;

    const parseDateResilient = (dateStr: string | null | undefined): number => {
      if (!dateStr) return 0;
      if (
        dateStr.includes("T") &&
        !dateStr.endsWith("Z") &&
        !dateStr.includes("+") &&
        !dateStr.includes("-")
      ) {
        return new Date(dateStr + ":00Z").getTime();
      }
      return new Date(dateStr).getTime();
    };

    const regTime = parseDateResilient(profile.created_at);
    const startTime = parseDateResilient(campaignSettings.startDate);
    const endTime = parseDateResilient(campaignSettings.endDate);

    if (regTime >= startTime && regTime <= endTime) {
      const expiryTime = regTime + (campaignSettings.freeAiDays || 7) * 24 * 60 * 60 * 1000;
      return new Date(expiryTime);
    }
    return null;
  }, [profile, campaignSettings]);

  // AI Chat is gated for free users, UNLESS they are Admin, have an active Premium plan, or are in an active Campaign Free AI window
  const hasPlan = Boolean(
    subscription &&
      ((subscription.pack_tier ?? 0) > 0 ||
        subscription.pack_lifetime === true ||
        subscription.plan === "weekly" ||
        subscription.plan === "monthly" ||
        subscription.plan === "yearly"),
  );

  const canAccessAI = Boolean(isAdmin || hasPlan || isCampaignAiActive);

  const profileLoading = !!user && profileReadyUid !== user.id;

  const value = useMemo(
    () => ({
      user,
      session,
      profile,
      subscription,
      isAdmin,
      isPremium,
      isUnlimited,
      canAccessAI,
      isCampaignAiActive,
      campaignAiExpirationDate,
      campaignSettings,
      loading,
      profileLoading,
      refresh,
      signOut,
    }),
    [
      user,
      session,
      profile,
      subscription,
      isAdmin,
      isPremium,
      isUnlimited,
      canAccessAI,
      isCampaignAiActive,
      campaignAiExpirationDate,
      campaignSettings,
      loading,
      profileLoading,
      refresh,
      signOut,
    ],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useAuth() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useAuth must be inside AuthProvider");
  return v;
}
