import { createFileRoute } from "@tanstack/react-router";
import { useState, useMemo, useEffect, useRef, useCallback } from "react";
import { useAuth } from "@/lib/auth-context";
import { createStripeCheckout, syncStripePlans } from "@/lib/stripe.functions";
import {
  initializeGooglePlayIAP,
  requestGooglePlayPurchase,
  fetchGooglePlayPrices,
  useGooglePlayPrices,
  restoreGooglePlayPurchases,
  PLAY_PRODUCT_IDS,
  type PlayProductDetails,
  isCapacitor,
  syncSubscriptionStatusOnBackend,
} from "@/lib/google-play.functions";
import { Browser } from "@capacitor/browser";

import { isInstalledApp, getApiUrl } from "@/lib/utils";
import { supabase } from "@/integrations/supabase/client";
import { GlassBadge } from "@/components/liquid-glass/glass-badge";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { PageSkeleton, SkeletonBlock } from "@/components/page-skeleton";
import {
  Crown,
  Sparkles,
  Target,
  Search,
  MessageSquare,
  Gift,
  Check,
  X,
  Bot,
  CircleAlert,
  Loader2,
  RefreshCw,
  CircleCheckBig,
  ArrowRight,
  Zap,
  ShieldQuestion,
  ShieldCheck,
  CreditCard,
  Globe,
} from "lucide-react";
import { toast } from "@/lib/toast";
import { useLocation, useNavigate } from "@tanstack/react-router";
import { motion, AnimatePresence } from "motion/react";
import { useTranslation } from "@/lib/strings";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";

export const Route = createFileRoute("/_app/premium")({ component: PremiumPage });

type PlanId = "weekly" | "monthly" | "yearly";

const PLAN_TIERS: Record<PlanId, number> = {
  weekly: 1,
  monthly: 2,
  yearly: 3,
};

type PlanDef = {
  id: PlanId;
  label: string;
  price: string;
  priceNum: number;
  cycle: string;
  scans: number;
  trialDays: number;
  badge?: string;
  hint: string;
  aiAgent: boolean;
  perks: string[];
  missing: string[];
};

// Skeletons do premium (estrutura conhecida = forma da página, sem spin):
// cartão de plano igual ao real para quando a página/sessão ainda carrega, e
// skeleton só no preço enquanto a Google Play varre preços sem cache — o
// resto do plano (nome, perks, botão) já se conhece e fica visível.
// Spin fica nas ações sem estrutura conhecida: checkout e compra de créditos.

function PremiumPlanSkeleton({ highlight = false }: { highlight?: boolean }) {
  return (
    <div
      className={`glass-card relative w-full overflow-hidden p-6 text-left ${
        highlight ? "shadow-[0_22px_48px_rgba(0,0,0,0.16)]" : ""
      }`}
    >
      <div className="mb-5 flex items-start justify-between gap-4">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <SkeletonBlock className="h-3.5 w-20 rounded-full" tone={highlight ? "green" : "soft"} />
            {highlight && <SkeletonBlock className="h-5 w-[92px] rounded-full" tone="green" />}
          </div>
          <div className="mt-2 flex items-baseline gap-1.5">
            <SkeletonBlock className="h-8 w-24 rounded-lg" />
            <SkeletonBlock className="h-3.5 w-14 rounded-full" tone="soft" />
          </div>
        </div>
        <SkeletonBlock className="size-7 rounded-full" tone={highlight ? "green" : "light"} />
      </div>
      <div className="mb-5 grid grid-cols-2 gap-x-4 gap-y-2.5">
        {["w-4/5", "w-3/5", "w-3/4", "w-1/2"].map((width, i) => (
          <div key={i} className="flex items-start gap-2">
            <SkeletonBlock
              className="mt-[3px] size-1.5 rounded-full"
              tone={highlight ? "green" : "soft"}
            />
            <SkeletonBlock className={`h-3.5 ${width} rounded-full`} tone="soft" />
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-black/[0.06] pt-4">
        <SkeletonBlock className="h-3.5 w-28 rounded-full" tone="soft" />
        <SkeletonBlock
          className="h-11 w-32 rounded-full"
          tone={highlight ? "green" : "black"}
        />
      </div>
    </div>
  );
}

function PremiumPageSkeleton() {
  return (
    <PageSkeleton label="A carregar os planos Premium…">
      <div className="space-y-9 pb-4 pt-2">
        <div className="flex flex-col items-center gap-6 pt-6 text-center">
          <SkeletonBlock className="size-[88px] rounded-[28px]" tone="light" />
          <div className="space-y-2.5">
            <SkeletonBlock className="mx-auto h-9 w-56 max-w-full rounded-xl" />
            <SkeletonBlock className="mx-auto h-3.5 w-64 max-w-full rounded-full" tone="soft" />
          </div>
        </div>
        <div className="flex flex-col gap-3.5">
          <SkeletonBlock className="ml-1 h-3 w-28 rounded-full" tone="soft" />
          <div className="grid grid-cols-1 gap-3">
            <PremiumPlanSkeleton />
            <PremiumPlanSkeleton highlight />
            <PremiumPlanSkeleton />
          </div>
        </div>
        <div className="flex flex-col gap-3.5">
          <SkeletonBlock className="ml-1 h-3 w-32 rounded-full" tone="soft" />
          <div className="glass-card overflow-hidden p-6 text-left">
            <div className="mb-5 flex items-start justify-between gap-4">
              <div>
                <SkeletonBlock className="h-3.5 w-24 rounded-full" tone="soft" />
                <div className="mt-2 flex items-baseline gap-1.5">
                  <SkeletonBlock className="h-8 w-24 rounded-lg" />
                  <SkeletonBlock className="h-3.5 w-16 rounded-full" tone="soft" />
                </div>
              </div>
              <SkeletonBlock className="size-11 rounded-full" tone="light" />
            </div>
            <SkeletonBlock className="mb-2 h-3.5 w-4/5 rounded-full" tone="soft" />
            <SkeletonBlock className="mb-5 h-3.5 w-3/5 rounded-full" tone="soft" />
            <div className="flex justify-end border-t border-black/[0.06] pt-4">
              <SkeletonBlock className="h-11 w-36 rounded-full" tone="green" />
            </div>
          </div>
        </div>
      </div>
    </PageSkeleton>
  );
}

export function PremiumPage() {
  const { user, session, isPremium, isAdmin, subscription, refresh, loading: authLoading } =
    useAuth();
  const { t, lang } = useTranslation();
  const [confirmedCredits, setConfirmedCredits] = useState<number | null>(null);
  const [selected, setSelected] = useState<PlanId>("monthly");
  const [loading, setLoading] = useState<PlanId | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [showSuccessModal, setShowSuccessModal] = useState(false);
  const [showCancelModal, setShowCancelModal] = useState(false);
  const [purchasedPlan, setPurchasedPlan] = useState<PlanDef | null>(null);
  const [confirmingPlan, setConfirmingPlan] = useState<PlanDef | null>(null);
  const [showExternalRedirectOverlay, setShowExternalRedirectOverlay] = useState(false);
  const [fragments, setFragments] = useState<number>(0);
  const [redeeming, setRedeeming] = useState(false);
  const [todayBonus, setTodayBonus] = useState(0);
  useEffect(() => {
    if (!user) return;
    const todayStr = new Date().toISOString().split("T")[0];
    void Promise.all([
      supabase
        .from("scan_wallets")
        .select("fragments")
        .eq("user_id", user.id)
        .maybeSingle()
        .then(({ data }) => setFragments(Number((data as { fragments?: number } | null)?.fragments ?? 0))),
      supabase
        .from("scan_usage")
        .select("bonus")
        .eq("user_id", user.id)
        .eq("data", todayStr)
        .maybeSingle()
        .then(({ data }) => setTodayBonus(Number(data?.bonus ?? 0))),
    ]);
  }, [user]);
  const redeemFragments = async (amount: number) => {
    if (redeeming || amount <= 0) return;
    setRedeeming(true);
    try {
      const { data, error } = await supabase.rpc("redeem_fragments", { p_amount: amount });
      if (error) throw error;
      const row = Array.isArray(data) ? data[0] : data;
      setFragments(Number((row as { fragments_left?: number })?.fragments_left ?? 0));
      setTodayBonus((prev) => prev + amount);
      toast.success(`+${amount} scans resgatados dos fragmentos — sem pagamento.`);
      void refresh?.();
    } catch {
      toast.error("Não deu para resgatar agora.");
    } finally {
      setRedeeming(false);
    }
  };
  const location = useLocation();
  const navigate = useNavigate();

  const PLANS: PlanDef[] = useMemo(
    () => [
      {
        id: "weekly",
        label: t("shop.weekly"),
        price: "€4,99",
        priceNum: 4.99,
        cycle: t("shop.cycleWeekly"),
        scans: 30,
        trialDays: 0,
        hint: t("shop.hintWeekly"),
        aiAgent: true,
        perks: [t("shop.pWeekly1"), t("shop.pWeekly2"), t("shop.pWeekly3"), t("shop.pWeekly4")],
        missing: [],
      },
      {
        id: "monthly",
        label: t("shop.monthly"),
        price: "€19,99",
        priceNum: 19.99,
        cycle: t("shop.cycleMonthly"),
        scans: 150,
        trialDays: 0,
        badge: t("shop.popularBadge"),
        hint: t("shop.hintMonthly"),
        aiAgent: true,
        perks: [
          t("shop.pMonthly1"),
          t("shop.pMonthly2"),
          t("shop.pMonthly3"),
          t("shop.pMonthly4"),
          t("shop.pMonthly5"),
        ],
        missing: [],
      },
      {
        id: "yearly",
        label: t("shop.yearly"),
        price: "€99,99",
        priceNum: 99.99,
        cycle: t("shop.cycleYearly"),
        scans: 1200,
        trialDays: 0,
        badge: t("shop.bestValueBadge"),
        hint: t("shop.hintYearly"),
        aiAgent: true,
        perks: [
          t("shop.pYearly1"),
          t("shop.pYearly2"),
          t("shop.pYearly3"),
          t("shop.pYearly4"),
          t("shop.pYearly5"),
        ],
        missing: [],
      },
    ],
    [t, lang],
  );

  // Preços dinâmicos da Google Play Store (atualizados em tempo real do Google Play Console)
  const { prices: playPrices, isScanning: isScanningPlayPrices } = useGooglePlayPrices();

  // Planos em tempo real com preços dinâmicos da Google Play (no APK) ou Stripe (na Web)
  const displayPlans = useMemo(() => {
    return PLANS.map((p) => {
      let playData: PlayProductDetails | undefined;

      if (p.id === "weekly") {
        playData =
          playPrices["weekly"] ||
          playPrices["semanal"] ||
          playPrices[PLAY_PRODUCT_IDS.weekly] ||
          playPrices["sar_scan_assinatura_semanal"] ||
          playPrices["sar_scan_semanal"];
      } else if (p.id === "yearly") {
        playData =
          playPrices["yearly"] ||
          playPrices["anual"] ||
          playPrices[PLAY_PRODUCT_IDS.yearly] ||
          playPrices["sar_scan_assinatura_anual"] ||
          playPrices["sar_scan_anual"];
      } else {
        playData =
          playPrices["monthly"] ||
          playPrices["mensal"] ||
          playPrices[PLAY_PRODUCT_IDS.monthly] ||
          playPrices["sar_scan_assinatura"] ||
          playPrices["sar_scan_assinatura_mensal"] ||
          playPrices["sar_scan_mensal"];
      }

      if (isCapacitor() && playData && playData.formattedPrice) {
        return {
          ...p,
          price: playData.formattedPrice,
          priceNum: playData.price || p.priceNum,
        };
      }
      return p;
    });
  }, [playPrices]);

  // Preço do pacote de 50 scans (consumível)
  const displayCreditsPrice = useMemo(() => {
    const creditsData =
      playPrices["credits"] ||
      playPrices[PLAY_PRODUCT_IDS.credits] ||
      playPrices["sar_scan_creditos"] ||
      playPrices["sar_scan_credits"] ||
      playPrices["creditos"] ||
      playPrices["sar_scan_50_creditos"];
    if (isCapacitor() && creditsData?.formattedPrice) {
      return creditsData.formattedPrice;
    }
    return "€9,99";
  }, [playPrices]);

  // Preço ainda por confirmar na Google Play (a varrer e sem cache): só o
  // preço vai a skeleton, sem bloquear o plano nem a compra. Com preço em
  // cache, ou na web (Stripe), mostra-se logo o preço — sem skeleton.
  const planPricePending = (planId: PlanId) => {
    if (!isCapacitor() || !isScanningPlayPrices) return false;
    const keys =
      planId === "weekly"
        ? ["weekly", "semanal", PLAY_PRODUCT_IDS.weekly, "sar_scan_assinatura_semanal", "sar_scan_semanal"]
        : planId === "yearly"
          ? ["yearly", "anual", PLAY_PRODUCT_IDS.yearly, "sar_scan_assinatura_anual", "sar_scan_anual"]
          : [
              "monthly",
              "mensal",
              PLAY_PRODUCT_IDS.monthly,
              "sar_scan_assinatura",
              "sar_scan_assinatura_mensal",
              "sar_scan_mensal",
            ];
    return !keys.some((key) => playPrices[key]?.formattedPrice);
  };
  const creditsPricePending =
    isCapacitor() &&
    isScanningPlayPrices &&
    ![
      "credits",
      PLAY_PRODUCT_IDS.credits,
      "sar_scan_creditos",
      "sar_scan_credits",
      "creditos",
      "sar_scan_50_creditos",
    ].some((key) => playPrices[key]?.formattedPrice);

  // Verifica se o usuário possui alguma assinatura ativa no momento e que esteja dentro do prazo de validade
  const hasActiveSubscription = useMemo(() => {
    if (!subscription) return false;
    const now = new Date();
    if (subscription.status === "trialing") {
      return Boolean(subscription.trial_end && new Date(subscription.trial_end) > now);
    }
    if (subscription.status === "active") {
      if (subscription.current_period_end) {
        return new Date(subscription.current_period_end) > now;
      }
      return true;
    }
    return false;
  }, [subscription]);

  // ID do plano atualmente ativo
  const activePlanId = useMemo(() => {
    if (!hasActiveSubscription || !subscription?.plan) return null;
    return subscription.plan as PlanId;
  }, [hasActiveSubscription, subscription?.plan]);

  // Verifica se o usuário já utilizou o teste grátis ou já fez alguma compra (na Stripe ou Google Play)
  const hasUsedTrial = useMemo(() => {
    if (!user || !subscription) return false;
    return Boolean(
      subscription.status === "active" ||
      subscription.status === "trialing" ||
      subscription.status === "expired" ||
      Boolean(subscription.trial_end) ||
      Boolean(subscription.stripe_subscription_id) ||
      Boolean(subscription.play_purchase_token) ||
      (subscription.plan !== null &&
        subscription.plan !== undefined &&
        subscription.plan !== "free"),
    );
  }, [user, subscription]);

  // Elegível para teste grátis desativado permanentemente
  const isEligibleForTrial = false;

  const triggerAppReturnDeepLinks = useCallback(() => {
    if (isInstalledApp() || isCapacitor()) {
      console.log("[DeepLink] Já em execução no aplicativo Android nativo. Ignorando deep links.");
      return;
    }

    console.log("[DeepLink] Iniciando redirecionamento para o App...");
    try {
      window.close();
    } catch (e) {
      console.log("window.close() ignorado pelo navegador:", e);
    }

    const planParam = purchasedPlan?.id || selected;
    const isTrial = location.search.includes("trial=1");

    // Lista de deep links com maior probabilidade de correspondência
    const customSchemes = [
      `sarscan://premium?success=1&plan=${planParam}${isTrial ? "&trial=1" : ""}`,
      `sar-scan://premium?success=1&plan=${planParam}${isTrial ? "&trial=1" : ""}`,
      `foodscanner://premium?success=1&plan=${planParam}${isTrial ? "&trial=1" : ""}`,
      `com.sarscan.new://premium?success=1&plan=${planParam}${isTrial ? "&trial=1" : ""}`,
    ];

    // Android Intent seguro que força abertura direta da aplicação com Package com.sarscan.new
    const androidIntent = `intent://premium?success=1&plan=${planParam}${isTrial ? "&trial=1" : ""}#Intent;scheme=sarscan;package=com.sarscan.new;S.browser_fallback_url=${encodeURIComponent(window.location.origin + "/premium?success=1")};end`;

    // Navegar de forma não obstrutiva através de frames ocultos nos esquemas customizados
    let idx = 0;
    const attemptNextOption = () => {
      if (idx < customSchemes.length) {
        const urlToTry = customSchemes[idx];
        console.log("[DeepLink] Tentando esquema customizado:", urlToTry);
        const iframe = document.createElement("iframe");
        iframe.style.display = "none";
        iframe.src = urlToTry;
        document.body.appendChild(iframe);
        setTimeout(() => {
          document.body.removeChild(iframe);
        }, 200);
        idx++;
        setTimeout(attemptNextOption, 250);
      } else {
        console.log("[DeepLink] Utilizando Intent do Android como recurso final:", androidIntent);
        window.location.href = androidIntent;
      }
    };

    attemptNextOption();
  }, [purchasedPlan, selected, location.search]);

  useEffect(() => {
    if (showExternalRedirectOverlay && !isInstalledApp() && !isCapacitor()) {
      const timer = setTimeout(() => {
        triggerAppReturnDeepLinks();
      }, 1000);
      return () => clearTimeout(timer);
    }
  }, [showExternalRedirectOverlay, triggerAppReturnDeepLinks]);

  useEffect(() => {
    const search = new URLSearchParams(location.search);
    const success = search.get("success");
    const canceled = search.get("canceled");
    const planFromUrl = search.get("plan") as PlanId | "credits" | null;
    const sessionId = search.get("session_id");

    if (success) {
      const likelyPlanId = planFromUrl || selected;
      const likelyPlan =
        displayPlans.find((p) => p.id === likelyPlanId) ||
        (planFromUrl === "credits"
          ? {
              id: "credits" as any,
              label: "Pacote de 50 Scans",
              price: "€9,99",
              cycle: "único",
              scans: 50,
              trialDays: 0,
              perks: [
                "50 Scans adicionais",
                "Sem expiração",
                "Scanner de alimentos",
                "Detecção por IA",
              ],
            }
          : displayPlans[1]);

      setPurchasedPlan(likelyPlan);

      const verifyAndActivate = async () => {
        try {
          if (sessionId) {
            console.log("[Stripe Return] Enviando sessionId para verificação:", sessionId);
            const headers: Record<string, string> = { "Content-Type": "application/json" };
            if (session?.access_token) {
              headers.Authorization = `Bearer ${session.access_token}`;
            }

            const res = await fetch(getApiUrl("/api/stripe/verify-session"), {
              method: "POST",
              headers,
              body: JSON.stringify({ sessionId }),
            });

            if (res.ok) {
              const data = await res.json();
              console.log("[Stripe Return] Sessão confirmada com sucesso:", data);
              if (data.credits !== undefined && data.credits !== null) {
                setConfirmedCredits(data.credits);
              }
              if (data.plan) {
                const foundPlan = displayPlans.find((p) => p.id === data.plan);
                if (foundPlan) setPurchasedPlan(foundPlan);
              }
              toast.success("Pagamento confirmado! Plano e créditos ativados.");
            } else {
              const errData = await res.json().catch(() => ({}));
              console.warn("[Stripe Return] Erro na resposta da verificação:", errData);
            }
          }

          if (session?.access_token) {
            await syncSubscriptionStatusOnBackend(session.access_token).catch(() => {});
          }

          if (refresh) {
            await refresh();
          }
        } catch (err) {
          console.warn("[Stripe Return] Exceção ao verificar sessão na volta:", err);
          if (refresh) await refresh();
        } finally {
          setShowSuccessModal(true);
          navigate({ to: "/premium", search: {}, replace: true });
        }
      };

      verifyAndActivate();
    }

    if (canceled) {
      setShowCancelModal(true);
      navigate({ to: "/premium", search: {}, replace: true });
    }
  }, [location.search, refresh, navigate, selected, displayPlans, session?.access_token]);

  // Sincroniza ativamente o status da assinatura de forma garantida e em tempo real ao entrar no ecrã Premium
  useEffect(() => {
    if (session?.access_token) {
      syncSubscriptionStatusOnBackend(session.access_token)
        .then(() => {
          if (refresh) refresh();
        })
        .catch((err) => {
          console.warn("[Premium] Falha ao sincronizar ativamente no carregamento:", err);
        });
    }
  }, [session?.access_token, refresh]);

  const current = displayPlans.find((p) => p.id === selected)!;
  const [buyingCredits, setBuyingCredits] = useState(false);

  const startCheckout = async (planId: PlanId, trial = false) => {
    if (!user || !session?.access_token) {
      toast.error("Por favor, faça autenticação antes de prosseguir com a compra.");
      return;
    }

    // REGRA ESTRITAMENTE AGRESSIVA: Bloqueia absolutamente compra do mesmo plano ou qualquer plano inferior
    if (hasActiveSubscription && activePlanId) {
      if (activePlanId === planId) {
        toast.error(
          `Ação Bloqueada: Você já possui o plano ${displayPlans.find((p) => p.id === planId)?.label || planId} ativo! Não é permitido comprar o mesmo plano novamente enquanto estiver em vigor.`,
        );
        return;
      }
      if (PLAN_TIERS[planId] <= PLAN_TIERS[activePlanId]) {
        const currentActiveLabel =
          displayPlans.find((p) => p.id === activePlanId)?.label || activePlanId;
        toast.error(
          `Ação Bloqueada: Você já possui o plano ${currentActiveLabel} ativo. Não é permitido adquirir o mesmo plano ou planos inferiores enquanto o seu plano atual estiver ativo.`,
        );
        return;
      }
    }

    setLoading(planId);
    try {
      if (isCapacitor()) {
        const playProductId =
          planId === "weekly"
            ? PLAY_PRODUCT_IDS.weekly
            : planId === "yearly"
              ? PLAY_PRODUCT_IDS.yearly
              : PLAY_PRODUCT_IDS.monthly;
        const basePlan = planId === "weekly" ? "semanal" : planId === "yearly" ? "anual" : "mensal";

        // Invoca a Bottom Sheet oficial nativa da Google Play Store no celular
        const res = await requestGooglePlayPurchase(playProductId, session.access_token, {
          isTrial: trial,
          customPlanId: basePlan,
          userId: user.id,
          obfuscatedAccountId: user.id,
          setObfuscatedAccountId: user.id,
        });

        if (res.success) {
          toast.success(
            res.message ||
              (trial
                ? "Teste gratuito de 7 dias ativado com sucesso pela Google Play!"
                : "Assinatura ativada com sucesso pela Google Play!"),
          );
          if (refresh) await refresh();
          const planDef = displayPlans.find((p) => p.id === planId) || displayPlans[1];
          setPurchasedPlan(planDef);
          setShowSuccessModal(true);
          return;
        } else if (res.isCancelled) {
          toast.info("O plano não foi concluído.");
        } else {
          toast.error(res.error || "Não foi possível concluir a transação na Google Play.");
        }
        return;
      }

      // No site Web (Navegador): Redireciona para o Stripe Checkout Real (incluindo trial se aplicável)
      const res = await createStripeCheckout({
        token: session.access_token,
        plan: planId,
        trial,
      });

      if (res && res.url) {
        window.location.href = res.url;
      } else {
        throw new Error("URL de checkout do Stripe inválida.");
      }
    } catch (e: any) {
      toast.error(e.message || "Erro ao iniciar o checkout.");
    } finally {
      setLoading(null);
    }
  };

  const startCreditsCheckout = async () => {
    if (!user || !session?.access_token) {
      toast.error("Por favor, faça autenticação antes de comprar créditos.");
      return;
    }

    setBuyingCredits(true);
    try {
      if (isCapacitor()) {
        // Invoca a Bottom Sheet oficial da Google Play Store para o pacote de 50 scans (consumível)
        const res = await requestGooglePlayPurchase(
          PLAY_PRODUCT_IDS.credits,
          session.access_token,
          {
            userId: user.id,
            obfuscatedAccountId: user.id,
            setObfuscatedAccountId: user.id,
          },
        );
        if (res.success) {
          toast.success("Pacote de 50 Scans creditado com sucesso via Google Play!");
          if (refresh) await refresh();
          setPurchasedPlan({
            id: "monthly",
            label: "50 Scans",
            price: displayCreditsPrice,
            priceNum: 9.99,
            cycle: "único",
            scans: 50,
            trialDays: 0,
            hint: "50 Scans",
            aiAgent: true,
            perks: ["50 Scans adicionados imediatamente"],
            missing: [],
          });
          setShowSuccessModal(true);
          return;
        } else if (res.isCancelled) {
          toast.info("A compra de créditos não foi concluída.");
        } else {
          toast.error(
            res.error || "Não foi possível concluir a compra de créditos na Google Play.",
          );
        }
        return;
      }

      // No site Web (Navegador): Redireciona para o Stripe Checkout
      const res = await createStripeCheckout({
        token: session.access_token,
        plan: "credits",
      });

      if (res && res.url) {
        window.location.href = res.url;
      } else {
        throw new Error("URL de checkout do Stripe inválida.");
      }
    } catch (e: any) {
      toast.error(e.message || "Erro ao comprar créditos.");
    } finally {
      setBuyingCredits(false);
    }
  };

  const syncPlans = async () => {
    if (!session?.access_token) return;
    setSyncing(true);
    try {
      const r = await syncStripePlans({ token: session.access_token });
      toast.success(`Planos sincronizados (${r.results?.length ?? 0})`);
    } catch (e: any) {
      toast.error(e?.message ?? "Erro ao sincronizar");
    } finally {
      setSyncing(false);
    }
  };

  const handlePlanAction = (p: PlanDef) => {
    if (loading) return;

    // Regra estritamente agressiva: Bloqueia absolutamente compra do mesmo plano ou planos anteriores
    if (hasActiveSubscription && activePlanId) {
      if (activePlanId === p.id) {
        const expirationDate = subscription?.current_period_end || subscription?.trial_end;
        const formattedDate = expirationDate
          ? new Date(expirationDate).toLocaleDateString("pt-PT")
          : "";
        toast.error(
          `Ação Bloqueada: Você já possui o plano ${p.label} ativo${formattedDate ? ` até ${formattedDate}` : ""}. Não é permitido assinar o mesmo plano novamente enquanto estiver ativo.`,
        );
        return;
      }
      if (PLAN_TIERS[p.id] <= PLAN_TIERS[activePlanId]) {
        const activeLabel =
          displayPlans.find((dp) => dp.id === activePlanId)?.label || activePlanId;
        toast.error(
          `Ação Bloqueada: Você já possui o plano superior (${activeLabel}) ativo. Não é permitido adquirir o mesmo plano ou planos inferiores enquanto sua assinatura atual estiver ativa.`,
        );
        return;
      }
    }

    // Só mostra o modal de 7 dias se o usuário for elegível (primeira vez absoluta)
    if (isEligibleForTrial && p.trialDays > 0) {
      setConfirmingPlan(p);
    } else {
      // Caso contrário (já comprou, já usou teste ou está alterando plano), abre o checkout direto
      startCheckout(p.id, false);
    }
  };

  // Sessão ainda a carregar: planos em skeleton com a forma da página,
  // nunca spin nem preços/estado de assinatura a piscar errados.
  if (authLoading) return <PremiumPageSkeleton />;

  return (
    <div className="space-y-9 pb-4 pt-2">
      <div className="flex flex-col items-center gap-6 pt-6 text-center animate-in fade-in slide-in-from-top-2 duration-[260ms] [animation-fill-mode:backwards]">
        <div className="glass-card relative size-[88px] animate-in zoom-in-95 duration-[260ms] [animation-fill-mode:backwards]">
          <div className="flex h-full items-center justify-center">
            <Crown className="size-10 text-primary" />
          </div>
          <div className="absolute -right-1.5 -top-1.5 flex size-8 items-center justify-center rounded-full bg-[linear-gradient(160deg,#262626,#000000)] text-white shadow-[0_10px_24px_rgba(0,0,0,0.22)] animate-pulse [animation-duration:2.4s]">
            <Sparkles className="size-4" />
          </div>
        </div>
        <div className="space-y-2">
          <h1 className="ios-large-title text-neutral-900">
            Sar scan Premium
          </h1>
          <p className="text-sm font-medium text-black/55">
            {t("shop.subtitle")}
          </p>
        </div>

        {isEligibleForTrial && (
          <motion.div
            initial={{ y: 20, opacity: 0 }}
            animate={{ y: 0, opacity: 1 }}
            className="w-full max-w-sm"
          >
            <GlassButton
              material="tinted"
              size="lg"
              onClick={() => {
                const weeklyPlan = displayPlans.find((p) => p.id === "weekly") || displayPlans[0];
                setConfirmingPlan(weeklyPlan);
              }}
              className="w-full bg-primary text-[15px] text-primary-foreground"
              style={{ height: 54 }}
            >
              {t("shop.startTrial")}
              <ArrowRight className="size-4" />
            </GlassButton>
          </motion.div>
        )}
      </div>

      {hasActiveSubscription && (
        <div className="glass-card p-5 animate-in fade-in slide-in-from-bottom-3 duration-[260ms] [animation-delay:30ms] [animation-fill-mode:backwards]">
          <div className="flex items-center gap-4">
          <div className="flex size-14 shrink-0 items-center justify-center rounded-[18px] bg-[linear-gradient(160deg,#262626,#000000)] text-white shadow-[0_12px_28px_rgba(0,0,0,0.20)]">
            <Crown className="size-7" strokeWidth={2.5} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
              {t("shop.subStatus")}
            </div>
            <div className="mt-0.5 flex items-center gap-2 text-[19px] font-bold tracking-tight text-neutral-900">
              {t("shop.statusActive")}{" "}
              <div className="size-2 rounded-full bg-primary animate-pulse" />
            </div>
            <div className="mt-1 text-[13px] font-medium text-black/55">
              {subscription?.plan
                ? displayPlans.find((p) => p.id === subscription.plan)?.label || subscription.plan
                : "Premium"}{" "}
              · {(subscription?.scans_credits ?? 0) + todayBonus} {t("shop.totalScansAvailable")}
              {subscription?.current_period_end && (
                <span className="mt-0.5 block text-xs text-black/45">
                  {t("shop.validUntil")}{" "}
                  {new Date(subscription.current_period_end).toLocaleDateString()}
                </span>
              )}
            </div>
          </div>
          </div>
        </div>
      )}

      {/* Fragmentos das corridas: resgatar por scans sem pagamento */}
      <div className="glass-card p-5">
        <div className="flex items-center gap-4">
          <div className="flex size-14 shrink-0 items-center justify-center rounded-[18px] bg-[#ecffbf] text-[#2f4a00]">
            <Gift className="size-7" strokeWidth={2} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-bold text-neutral-900">
              {String(fragments).replace(".", ",")} fragmentos
            </p>
            <p className="text-[13px] font-medium text-black/55">
              Ganhados a correr (0,1/km, máx. 1 scan grátis/dia). Resgata 1 fragmento = 1 scan, sem pagamento.
            </p>
          </div>
        </div>
        <div className="mt-3 flex gap-2">
          {[1, 5, 10].map((n) => (
            <button
              key={n}
              disabled={redeeming || fragments < n}
              onClick={() => void redeemFragments(n)}
              className="pressable flex-1 rounded-full bg-black py-2.5 text-sm font-bold text-white disabled:opacity-35"
            >
              Resgatar {n}
            </button>
          ))}
          <button
            disabled={redeeming || fragments < 1}
            onClick={() => void redeemFragments(Math.floor(fragments))}
            className="pressable flex-1 rounded-full bg-black/[0.06] py-2.5 text-sm font-bold text-black disabled:opacity-35"
          >
            Todos ({Math.floor(fragments)})
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-3.5">
        <div className="flex items-center justify-between px-1">
          <h2 className="text-[13px] font-semibold uppercase tracking-[0.02em] text-black/55">
            {t("shop.benefitsTitle")}
          </h2>
        </div>

        <div className="grid grid-cols-1 gap-3">
          {displayPlans.map((p, planIdx) => {
            const active = selected === p.id;
            const isCurrentActivePlan = hasActiveSubscription && activePlanId === p.id;
            const isDowngrade =
              hasActiveSubscription && activePlanId && PLAN_TIERS[p.id] < PLAN_TIERS[activePlanId];

            return (
              <div
                key={p.id}
                onClick={() => {
                  if (loading) return;
                  if (selected !== p.id) {
                    setSelected(p.id);
                  }
                }}
                style={{ animationDelay: `${120 + planIdx * 80}ms` }}
                className={`glass-card pressable relative w-full cursor-pointer overflow-hidden p-6 text-left transition-[transform,box-shadow] duration-200 hover:-translate-y-0.5 animate-in fade-in slide-in-from-bottom-3 [animation-fill-mode:backwards] ${
                  isCurrentActivePlan || active
                    ? "shadow-[0_22px_48px_rgba(0,0,0,0.16)] scale-[1.01]"
                    : ""
                }`}
              >
                <div className="mb-5 flex items-start justify-between gap-4">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`text-[13px] font-semibold uppercase tracking-wide ${
                          active || isCurrentActivePlan ? "text-primary" : "text-black/55"
                        }`}
                      >
                        {p.label}
                      </span>
                      {isCurrentActivePlan ? (
                        <GlassBadge className="!w-[92px] bg-neutral-900 text-[10px] uppercase text-white">
                          {t("shop.activePlan")}
                        </GlassBadge>
                      ) : p.badge ? (
                        <GlassBadge className="!w-[92px] bg-primary text-[10px] uppercase text-[#0e1600]">
                          {p.badge}
                        </GlassBadge>
                      ) : null}
                    </div>
                    {planPricePending(p.id) ? (
                      <PageSkeleton label="A carregar o preço…" className="mt-2">
                        <div className="flex items-baseline gap-1.5">
                          <SkeletonBlock className="h-8 w-24 rounded-lg" />
                          <span className="text-sm font-medium text-black/55">{p.cycle}</span>
                        </div>
                      </PageSkeleton>
                    ) : (
                      <div className="mt-2 flex items-baseline gap-1.5">
                        <span className="text-[32px] font-extrabold leading-none tracking-tight text-neutral-900">
                          {p.price}
                        </span>
                        <span className="text-sm font-medium text-black/55">{p.cycle}</span>
                      </div>
                    )}
                  </div>
                  {isCurrentActivePlan ? (
                    <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-[0_8px_20px_-6px_oklch(0.36_0.05_135/0.6)] animate-in zoom-in-50 duration-200">
                      <Check className="size-4" strokeWidth={3} />
                    </div>
                  ) : active ? (
                    <div className="flex size-7 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground shadow-[0_8px_20px_-6px_oklch(0.36_0.05_135/0.6)] animate-in zoom-in-50 duration-200">
                      <Check className="size-4" strokeWidth={3} />
                    </div>
                  ) : (
                    <div className="size-7 shrink-0 rounded-full border-2 border-black/15 bg-white/60 shadow-[0_6px_18px_rgba(0,0,0,0.06)] transition-[background-color,border-color] duration-200" />
                  )}
                </div>

                <div className="mb-5 grid grid-cols-2 gap-x-4 gap-y-2.5">
                  {p.perks.slice(0, 4).map((pk) => (
                    <div
                      key={pk}
                      className="flex items-start gap-2 text-[13px] font-medium leading-snug text-neutral-900/85"
                    >
                      <div
                        className={`mt-[7px] size-1.5 shrink-0 rounded-full transition-colors duration-200 ${isCurrentActivePlan || active ? "bg-primary" : "bg-black/20"}`}
                      />
                      <span>{pk}</span>
                    </div>
                  ))}
                </div>

                <div className="flex items-center justify-between gap-3 border-t border-black/[0.06] pt-4">
                  <span className="text-[13px] font-medium text-black/55">
                    {isCurrentActivePlan
                      ? subscription?.current_period_end
                        ? `${t("shop.validUntil")} ${new Date(subscription.current_period_end).toLocaleDateString()}`
                        : t("shop.statusActive")
                      : isEligibleForTrial && p.trialDays > 0
                        ? t("shop.trialCancelAnytime")
                        : t("shop.cancelAnytime")}
                  </span>

                  {isCurrentActivePlan ? (
                    <GlassButton
                      disabled
                      className="shrink-0 text-sm text-primary"
                      style={{ height: 44 }}
                    >
                      <Check className="size-4" strokeWidth={3} />
                      {t("shop.currentPlan")}
                    </GlassButton>
                  ) : isDowngrade ? (
                    <GlassButton
                      disabled
                      className="shrink-0 text-sm text-black/45"
                      style={{ height: 44 }}
                    >
                      {t("shop.higherPlanActive")}
                    </GlassButton>
                  ) : (
                    <GlassButton
                      material="tinted"
                      onClick={(e) => {
                        e.stopPropagation();
                        handlePlanAction(p);
                      }}
                      disabled={loading === p.id}
                      className={`shrink-0 text-sm ${
                        active
                          ? "bg-primary text-primary-foreground"
                          : "bg-neutral-900 text-white"
                      }`}
                      style={{ height: 44 }}
                    >
                      {loading === p.id ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : hasActiveSubscription ? (
                        t("shop.upgradePlan")
                      ) : isEligibleForTrial && p.trialDays > 0 ? (
                        t("shop.trialButton")
                      ) : (
                        t("shop.subscribeNow")
                      )}
                    </GlassButton>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>

      <div className="flex flex-col gap-3.5">
        <h2 className="px-1 text-[13px] font-semibold uppercase tracking-[0.02em] text-black/55">
          {t("shop.creditsPackTitle")}
        </h2>
        <div className="glass-card group relative overflow-hidden p-6 text-left animate-in fade-in slide-in-from-bottom-3 duration-[260ms] [animation-delay:85ms] [animation-fill-mode:backwards]">
          <div className="mb-5 flex items-start justify-between gap-4">
            <div>
              <div className="text-[13px] font-semibold uppercase tracking-wide text-black/55">
                {t("shop.credits50Title")}
              </div>
              {creditsPricePending ? (
                <PageSkeleton label="A carregar o preço…" className="mt-2">
                  <div className="flex items-baseline gap-1.5">
                    <SkeletonBlock className="h-8 w-24 rounded-lg" />
                    <span className="text-sm font-medium text-black/55">
                      {t("shop.oneTimePayment")}
                    </span>
                  </div>
                </PageSkeleton>
              ) : (
                <div className="mt-2 flex items-baseline gap-1.5">
                  <span className="text-[32px] font-extrabold leading-none tracking-tight text-neutral-900">
                    {displayCreditsPrice}
                  </span>
                  <span className="text-sm font-medium text-black/55">
                    {t("shop.oneTimePayment")}
                  </span>
                </div>
              )}
            </div>
            <div className="flex size-11 shrink-0 items-center justify-center rounded-full bg-white/65 shadow-[0_6px_18px_rgba(0,0,0,0.06)] text-neutral-900 transition-transform duration-200 group-hover:scale-110 group-hover:rotate-6">
              <Zap className="size-5" />
            </div>
          </div>
          <p className="mb-5 text-sm leading-relaxed text-black/55">{t("shop.credits50Desc")}</p>
          <div className="flex justify-end border-t border-black/[0.06] pt-4">
            <GlassButton
              material="tinted"
              onClick={startCreditsCheckout}
              disabled={buyingCredits}
              className="bg-primary text-sm text-primary-foreground"
              style={{ height: 44 }}
            >
              {buyingCredits ? <Loader2 className="size-4 animate-spin" /> : t("shop.buy50Scans")}
            </GlassButton>
          </div>
        </div>
      </div>

      <div className="space-y-3.5">
        <h2 className="px-1 text-[13px] font-semibold uppercase tracking-[0.02em] text-black/55">
          {t("shop.whyPremium")}
        </h2>
        <div className="glass-card overflow-hidden animate-in fade-in slide-in-from-bottom-3 duration-[260ms] [animation-delay:110ms] [animation-fill-mode:backwards]">
          <div className="divide-y divide-black/[0.06]">
          {[
            {
              Icon: Sparkles,
              t: t("shop.why1Title"),
              d: t("shop.why1Desc"),
            },
            {
              Icon: Bot,
              t: t("shop.why2Title"),
              d: t("shop.why2Desc"),
            },
            {
              Icon: MessageSquare,
              t: t("shop.why3Title"),
              d: t("shop.why3Desc"),
            },
            {
              Icon: Target,
              t: t("shop.why4Title"),
              d: t("shop.why4Desc"),
            },
          ].map(({ Icon, t, d }, whyIdx) => (
            <div
              key={t}
              style={{ animationDelay: `${300 + whyIdx * 70}ms` }}
              className="group flex items-center gap-4 p-4 transition-colors duration-200 hover:bg-black/[0.02] animate-in fade-in slide-in-from-bottom-2 [animation-fill-mode:backwards]"
            >
              <div className="flex size-11 shrink-0 items-center justify-center rounded-[14px] bg-white/65 shadow-[0_6px_18px_rgba(0,0,0,0.06)] transition-transform duration-200 group-hover:scale-105">
                <Icon className="size-5 text-neutral-900" />
              </div>
              <div className="min-w-0">
                <div className="text-[15px] font-semibold text-neutral-900">{t}</div>
                <div className="mt-0.5 text-[13px] leading-relaxed text-black/55">
                  {d}
                </div>
              </div>
            </div>
          ))}
          </div>
        </div>
      </div>

      <Dialog open={!!confirmingPlan} onOpenChange={(open) => !open && setConfirmingPlan(null)}>
        <DialogContent variant="info" className="w-[calc(100vw-2.5rem)] max-w-[400px] overflow-hidden rounded-[28px] p-0 text-neutral-900 shadow-2xl sm:rounded-[28px]">
          <DialogHeader className="sr-only">
            <DialogTitle>{t("shop.trialModalTitle")}</DialogTitle>
          </DialogHeader>

          <div className="relative flex flex-col items-center p-7 text-center">
            <motion.div
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              className="relative z-10 mb-6 flex size-[72px] items-center justify-center rounded-[22px] bg-primary text-primary-foreground shadow-[0_14px_30px_-12px_oklch(0.36_0.05_135/0.55)]"
            >
              <Gift className="size-10" />
            </motion.div>

            <h2 className="mb-2 text-[22px] font-bold tracking-tight text-neutral-900">
              {t("shop.trialModalTitle")}
            </h2>
            <p className="mb-6 text-sm leading-relaxed text-black/55">
              {t("shop.trialModalSub", {
                plan: confirmingPlan?.label || "",
                days: confirmingPlan?.trialDays || 7,
              })}
            </p>

            {/* List of perks for the plan */}
            <div className="mb-6 w-full space-y-2.5 rounded-[20px] bg-white/55 shadow-[0_6px_18px_rgba(0,0,0,0.06)] p-4 text-left">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                {t("shop.planPerksTitle")}
              </p>
              {confirmingPlan?.perks.map((pk) => (
                <div
                  key={pk}
                  className="flex items-center gap-2.5 text-sm font-medium text-neutral-900/90"
                >
                  <div className="size-1.5 shrink-0 rounded-full bg-primary" />
                  <span>{pk}</span>
                </div>
              ))}
            </div>

            <div className="mb-8 w-full">
              <div className="flex items-center justify-between rounded-[20px] bg-white/55 shadow-[0_6px_18px_rgba(0,0,0,0.06)] p-4">
                <div className="text-left">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                    {t("shop.totalToday")}
                  </p>
                  <p className="mt-0.5 text-lg font-bold tracking-tight text-neutral-900">€0,00</p>
                </div>
                <div className="text-right">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                    {t("shop.after7Days")}
                  </p>
                  <p className="mt-0.5 text-lg font-bold tracking-tight text-neutral-900">
                    {confirmingPlan?.price}
                  </p>
                </div>
              </div>
            </div>

            <div className="flex flex-col w-full gap-3">
              <GlassButton
                material="tinted"
                size="lg"
                onClick={() => {
                  const targetPlan = confirmingPlan?.id || "weekly";
                  setConfirmingPlan(null);
                  startCheckout(targetPlan, true);
                }}
                disabled={!!loading}
                className="w-full bg-primary text-[15px] text-primary-foreground"
                style={{ height: 54 }}
              >
                {loading ? <Loader2 className="size-4 animate-spin" /> : t("shop.activateTrialBtn")}
              </GlassButton>
              <GlassButton
                onClick={() => setConfirmingPlan(null)}
                className="w-full text-sm text-black/60"
                style={{ height: 44 }}
              >
                {t("shop.maybeLater")}
              </GlassButton>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showSuccessModal} onOpenChange={setShowSuccessModal}>
        <DialogContent variant="info" className="w-[calc(100vw-2.5rem)] max-w-[400px] overflow-hidden rounded-[28px] p-0 text-neutral-900 shadow-2xl sm:rounded-[28px]">
          <DialogHeader className="sr-only">
            <DialogTitle>{t("shop.successTitle")}</DialogTitle>
          </DialogHeader>
          <div className="relative flex flex-col items-center p-7 text-center">

            <motion.div
              initial={{ scale: 0, rotate: -20 }}
              animate={{ scale: 1, rotate: 0 }}
              transition={{ type: "spring", stiffness: 380, damping: 24, delay: 0.05 }}
              className="relative z-10 mb-6 flex size-[72px] items-center justify-center rounded-[22px] bg-primary text-2xl font-extrabold text-primary-foreground shadow-[0_14px_30px_-12px_oklch(0.36_0.05_135/0.55)]"
            >
              {purchasedPlan?.trialDays ? (
                "7"
              ) : (
                <CircleCheckBig className="size-10" strokeWidth={2.5} />
              )}
            </motion.div>

            <motion.div
              initial={{ y: 20, opacity: 0 }}
              animate={{ y: 0, opacity: 1 }}
              transition={{ delay: 0.3 }}
              className="relative z-10 w-full"
            >
              <h2 className="mb-2 text-[22px] font-bold tracking-tight text-neutral-900">
                {purchasedPlan?.trialDays
                  ? t("shop.successTrialTitle")
                  : purchasedPlan?.id === "credits"
                    ? t("shop.successCreditsTitle")
                    : t("shop.successTitle")}
              </h2>
              <p className="mb-6 text-sm leading-relaxed text-black/55">
                {purchasedPlan?.trialDays
                  ? t("shop.successTrialDesc")
                  : purchasedPlan?.id === "credits"
                    ? t("shop.successCreditsDesc")
                    : t("shop.successDesc")}
              </p>

              <div className="space-y-2.5 mb-8 text-left">
                <div className="mb-2 px-1 text-[11px] font-semibold uppercase tracking-[0.08em] text-black/55">
                  {t("shop.accountDetails")}
                </div>
                {[
                  {
                    icon: Sparkles,
                    text: `${confirmedCredits ?? subscription?.scans_credits ?? purchasedPlan?.scans ?? 50} ${t("shop.totalScansAvailable")}`,
                  },
                  {
                    icon: Bot,
                    text:
                      purchasedPlan?.id === "credits"
                        ? t("shop.noExpiryCredits")
                        : t("shop.aiUnlocked"),
                  },
                ].map((item, i) => (
                  <motion.div
                    key={item.text}
                    initial={{ x: -20, opacity: 0 }}
                    animate={{ x: 0, opacity: 1 }}
                    transition={{ delay: 0.5 + i * 0.1 }}
                    className="flex items-center gap-3 rounded-[20px] bg-white/55 shadow-[0_6px_18px_rgba(0,0,0,0.06)] p-3.5"
                  >
                    <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">
                      <item.icon className="size-4" />
                    </div>
                    <span className="text-sm font-medium text-neutral-900">{item.text}</span>
                  </motion.div>
                ))}
              </div>

              <div className="flex flex-col gap-3">
                <GlassButton
                  material="tinted"
                  size="lg"
                  onClick={() => {
                    setShowSuccessModal(false);
                    navigate({ to: "/scanner" });
                  }}
                  className="w-full bg-primary text-[15px] text-primary-foreground"
                  style={{ height: 54 }}
                >
                  {t("shop.startScanningNow")}
                  <ArrowRight className="size-4" />
                </GlassButton>

                {!isInstalledApp() && !isCapacitor() && (
                  <GlassButton
                    onClick={triggerAppReturnDeepLinks}
                    className="mx-auto text-sm text-primary"
                  >
                    {t("shop.openInApp")}
                  </GlassButton>
                )}

                <p className="text-xs leading-relaxed text-black/45">
                  {purchasedPlan?.trialDays ? t("shop.trialCancelNote") : t("shop.activePerksNote")}
                </p>
              </div>
            </motion.div>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog open={showCancelModal} onOpenChange={setShowCancelModal}>
        <DialogContent variant="info" className="w-[calc(100vw-2.5rem)] max-w-[400px] overflow-hidden rounded-[28px] p-0 text-neutral-900 shadow-2xl sm:rounded-[28px]">
          <DialogHeader className="sr-only">
            <DialogTitle>{t("shop.paymentIncomplete")}</DialogTitle>
          </DialogHeader>
          <div className="relative flex flex-col items-center p-7 text-center">
            <motion.div
              initial={{ scale: 0 }}
              animate={{ scale: 1 }}
              className="relative z-10 mb-6 flex size-[72px] items-center justify-center rounded-[22px] bg-neutral-100 text-black/45"
            >
              <CircleAlert className="size-10" />
            </motion.div>

            <h2 className="mb-2 text-[22px] font-bold tracking-tight text-neutral-900">
              {t("shop.paymentIncomplete")}
            </h2>
            <p className="mb-8 text-sm leading-relaxed text-black/55">
              {t("shop.paymentIncompleteDesc")}
            </p>

            <div className="mb-8 w-full">
              <div className="flex items-center gap-3.5 rounded-[20px] bg-white/55 shadow-[0_6px_18px_rgba(0,0,0,0.06)] p-4 text-left">
                <ShieldQuestion className="size-5 shrink-0 text-neutral-900" />
                <div className="text-xs">
                  <p className="mb-0.5 text-sm font-semibold text-neutral-900">{t("shop.planDoubt")}</p>
                  <p className="text-[13px] leading-relaxed text-black/55">{t("shop.planDoubtDesc")}</p>
                </div>
              </div>
              <div className="flex items-center gap-3.5 rounded-[20px] bg-white/55 shadow-[0_6px_18px_rgba(0,0,0,0.06)] p-4 text-left">
                <CreditCard className="size-5 shrink-0 text-neutral-900" />
                <div className="text-xs">
                  <p className="mb-0.5 text-sm font-semibold text-neutral-900">{t("shop.cardIssue")}</p>
                  <p className="text-[13px] leading-relaxed text-black/55">{t("shop.cardIssueDesc")}</p>
                </div>
              </div>
            </div>

            <div className="flex flex-col w-full gap-3">
              <GlassButton
                material="tinted"
                size="lg"
                onClick={() => {
                  setShowCancelModal(false);
                  toast.info(t("shop.tryAgainToast"));
                }}
                className="w-full bg-primary text-[15px] text-primary-foreground"
                style={{ height: 54 }}
              >
                {t("shop.tryAgain")}
                <ArrowRight className="size-4" />
              </GlassButton>
              <GlassButton
                onClick={() => {
                  setShowCancelModal(false);
                  navigate({ to: "/" });
                }}
                className="w-full text-sm text-black/60"
                style={{ height: 44 }}
              >
                {t("shop.backToHome")}
              </GlassButton>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
