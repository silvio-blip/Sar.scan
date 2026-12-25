import { createFileRoute, Link } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth-context";
import { Button } from "@/components/ui/button";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useState, useEffect } from "react";
import {
  Pencil,
  Shield,
  Gift,
  Crown,
  Target,
  Activity,
  Lock,
  LogOut,
  Trash2,
  ChevronRight,
  History,
  Bell,
  Ruler,
  Loader2,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { useRewardsRealtime } from "@/hooks/use-realtime-invalidate";
import { Switch } from "@/components/ui/switch";
import { WaterReminderScheduler } from "@/components/water-reminder-scheduler";
import { getSavedHandCalibration } from "@/lib/hand-calibration";
import { useTranslation, SUPPORTED_LANGUAGES } from "@/lib/strings";

export const Route = createFileRoute("/_app/perfil/")({ component: PerfilPage });

export function PerfilPage() {
  const { user, profile, subscription, isAdmin, isPremium, signOut } = useAuth();
  const { t, lang, setLanguage } = useTranslation();
  useRewardsRealtime(user?.id);

  const [pushActive, setPushActive] = useState(
    () => localStorage.getItem("push_notifications_active") !== "false",
  );

  const [showSignOutDialog, setShowSignOutDialog] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [handCalibration, setHandCalibration] = useState(() => getSavedHandCalibration());

  useEffect(() => {
    setHandCalibration(getSavedHandCalibration());
  }, []);

  const { data: rewards } = useQuery({
    queryKey: ["rewards", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase
        .from("rewards")
        .select("*")
        .eq("user_id", user!.id)
        .order("created_at", { ascending: false });
      return data ?? [];
    },
  });

  const { data: goals } = useQuery({
    queryKey: ["goals", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data } = await supabase
        .from("daily_goals")
        .select("*")
        .eq("user_id", user!.id)
        .maybeSingle();
      return data;
    },
  });

  const novas = rewards?.filter((r) => !r.lida).length ?? 0;
  const initials = (profile?.nome || profile?.email || "U").slice(0, 2).toUpperCase();

  const getSubDescription = () => {
    if (subscription?.plan && subscription.status === "active") {
      const planName =
        subscription.plan === "weekly"
          ? t("shop.weekly")
          : subscription.plan === "yearly"
            ? t("shop.yearly")
            : t("shop.monthly");
      return `${planName} · ${t("common.active")}`;
    }
    if (subscription?.status === "trialing") {
      return `${t("shop.freeTrialBadge")} · ${t("common.active")}`;
    }
    return t("subpages.subscriptions.upgrade");
  };

  const getObjectiveLabel = () => {
    if (profile?.objetivo === "perder") return t("subpages.objective.lose");
    if (profile?.objetivo === "ganhar") return t("subpages.objective.gain");
    return t("subpages.objective.maintain");
  };

  return (
    <div className="space-y-6 select-none pb-8">
      <header className="pt-1">
        <h1 className="ios-large-title text-black">{t("profile.title")}</h1>
      </header>

      {/* User Header Profile Card */}
      <section className="glass-card p-6 flex flex-col items-center text-center gap-4 relative overflow-hidden">
        <div
          aria-hidden
          className="absolute -top-24 left-1/2 -translate-x-1/2 size-56 rounded-full bg-black/[0.03] blur-3xl pointer-events-none"
        />

        <Avatar className="size-24 ring-2 ring-black/[0.08] overflow-hidden relative">
          {profile?.avatar_url && (
            <AvatarImage
              src={profile.avatar_url}
              alt="avatar"
              className="object-cover w-full h-full"
            />
          )}
          <AvatarFallback className="bg-black/[0.06] text-black text-2xl font-bold">
            {initials}
          </AvatarFallback>
        </Avatar>

        <div className="relative">
          <div className="ios-title text-black">{profile?.nome ?? "—"}</div>
          <div className="text-sm text-black/55 mt-1 break-all">{profile?.email}</div>
        </div>

        {(isPremium || isAdmin) && (
          <div className="flex items-center justify-center gap-2 flex-wrap relative">
            {isPremium && (
              <span className="glass-pill text-xs text-primary font-semibold px-3 py-1.5 flex items-center gap-1.5">
                <Crown className="size-3.5" /> Premium
              </span>
            )}
            {isAdmin && (
              <span className="glass-pill text-xs text-black font-semibold px-3 py-1.5 flex items-center gap-1.5">
                <Shield className="size-3.5" /> Admin
              </span>
            )}
          </div>
        )}

        <Link
          to="/perfil/editar"
          className="glass-pill pressable relative flex items-center gap-2 h-10 px-5 font-semibold text-sm text-black"
        >
          <Pencil className="size-4 text-black" /> {t("profile.editProfile")}
        </Link>
      </section>

      {isAdmin && (
        <Link
          to="/admin"
          className="pressable flex items-center justify-center gap-2 h-[52px] rounded-full bg-primary text-white font-semibold text-[15px]"
        >
          <Shield className="size-5" /> {t("profile.adminPanel")}
        </Link>
      )}

      {/* SEÇÃO 1: ASSINATURA & ATIVIDADE */}
      <section className="space-y-2.5">
        <h2 className="section-label px-2">
          {t("profile.sectionSubscription")}
        </h2>
        <div className="glass-card overflow-hidden divide-y divide-black/[0.07]">
          <Row
            to="/perfil/assinatura"
            Icon={Crown}
            label={t("profile.subscriptions")}
            sub={getSubDescription()}
            badge={
              isPremium ? (subscription?.plan ? subscription.plan.toUpperCase() : "PRO") : undefined
            }
          />
          <Row
            to="/perfil/recompensas"
            Icon={Gift}
            label={t("profile.rewards")}
            sub={t("subpages.rewards.subtitle")}
            badge={novas > 0 ? `${novas} nova(s)` : undefined}
            badgeColor="bg-primary text-white"
          />
          <Row
            to="/diario"
            Icon={History}
            label={t("profile.history")}
            sub={t("diario.subtitle")}
          />
        </div>
      </section>

      {/* SEÇÃO 2: METAS & SAÚDE */}
      <section className="space-y-2.5">
        <h2 className="section-label px-2">
          {t("profile.sectionGoals")}
        </h2>
        <div className="glass-card overflow-hidden divide-y divide-black/[0.07]">
          <Row
            to="/perfil/metas"
            Icon={Crown}
            label={t("profile.goals")}
            sub={
              goals
                ? `${goals.calorias} kcal · ${goals.proteina_g}g prot`
                : t("subpages.goals.title")
            }
            premium
          />
          <Row
            to="/perfil/objetivo"
            Icon={Target}
            label={t("profile.objective")}
            sub={getObjectiveLabel()}
          />
          <Row
            to="/perfil/dados-fisicos"
            Icon={Activity}
            label={t("profile.physicalData")}
            sub={`${profile?.peso ?? "?"}kg · ${profile?.altura ?? "?"}cm · ${profile?.idade ?? "?"} ${t("common.years")}`}
          />
          <Row
            to="/perfil/calibracao-mao"
            Icon={Ruler}
            label={t("profile.handCalibration")}
            sub={
              handCalibration
                ? `${t("scanner.handCalibratedBadge")}: ${handCalibration.comprimento_cm} cm · ${t("common.active")}`
                : t("scanner.calibrateHandPrompt")
            }
          />
        </div>
      </section>

      {/* SEÇÃO 3: PREFERÊNCIAS & NOTIFICAÇÕES */}
      <section className="space-y-2.5">
        <h2 className="section-label px-2">
          {t("profile.sectionPreferences")}
        </h2>
        <div className="glass-card overflow-hidden divide-y divide-black/[0.07]">
          <div className="flex items-center gap-4 px-5 py-4">
            <div className="size-10 rounded-xl bg-black/[0.05] flex items-center justify-center shrink-0">
              <Bell className="size-5 text-black" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-medium text-base text-black">
                {t("profile.notifications")}
              </div>
              <p className="text-[13px] text-black/55 mt-0.5">
                {t("profile.notificationsSub")}
              </p>
            </div>
            <Switch
              checked={pushActive}
              onCheckedChange={(checked) => {
                setPushActive(checked);
                localStorage.setItem("push_notifications_active", checked ? "true" : "false");
              }}
            />
          </div>

          <div className="flex items-center gap-4 px-5 py-4">
            <div className="size-10 rounded-xl bg-black/[0.05] flex items-center justify-center shrink-0">
              <span className="text-lg leading-none">🌐</span>
            </div>
            <div className="flex-1 min-w-0">
              <div className="font-medium text-base text-black">{t("profile.language")}</div>
              <p className="text-[13px] text-black/55 mt-0.5">
                {lang === "pt" ? "Português" : lang === "en" ? "English" : "Français"}
              </p>
            </div>
            <div className="glass-pill flex items-center gap-1 p-1 shrink-0">
              {SUPPORTED_LANGUAGES.map((item) => {
                const langId = item.id || item.code;
                return (
                  <button
                    key={langId}
                    onClick={() => setLanguage(langId)}
                    title={item.label}
                    className={`pressable px-2.5 py-1.5 rounded-full text-xs font-semibold uppercase transition-colors flex items-center gap-1 ${
                      lang === langId
                        ? "bg-primary text-white"
                        : "text-black/55 hover:text-black"
                    }`}
                  >
                    <span>{item.flag}</span>
                    <span>{(langId || "").toUpperCase()}</span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="px-5 py-4">
            <WaterReminderScheduler userId={user?.id} />
          </div>
        </div>
      </section>

      {/* SEÇÃO 4: SEGURANÇA & CONTA */}
      <section className="space-y-2.5">
        <h2 className="section-label px-2">
          {t("profile.sectionSecurity")}
        </h2>
        <div className="glass-card overflow-hidden divide-y divide-black/[0.07]">
          <Row
            to="/perfil/alterar-senha"
            Icon={Lock}
            label={t("profile.changePassword")}
            sub={t("subpages.changePassword.cardTitle")}
          />
          <Row
            to="/direitos-privacidade"
            Icon={Shield}
            label={t("profile.privacy")}
            sub={t("direitos.rightsTitle")}
          />
          <Row
            to="/perfil/excluir-conta"
            Icon={Trash2}
            label={t("profile.deleteAccount")}
            sub={t("subpages.deleteAccount.warning")}
            danger
          />
        </div>
      </section>

      {/* Botão Sair */}
      <button
        type="button"
        className="glass-card pressable w-full h-[52px] flex items-center justify-center gap-2 text-destructive font-semibold text-base"
        onClick={() => setShowSignOutDialog(true)}
      >
        <LogOut className="size-5" /> {t("profile.signOut")}
      </button>

      {/* Dialog Sair */}
      <Dialog open={showSignOutDialog} onOpenChange={setShowSignOutDialog}>
        <DialogContent className="bg-white backdrop-blur-xl border-black/[0.08] rounded-[28px] p-6 max-w-[calc(100vw-2rem)] sm:max-w-sm">
          <DialogHeader className="space-y-3">
            <div className="size-12 rounded-2xl bg-destructive/10 flex items-center justify-center text-destructive mx-auto">
              <LogOut className="size-6" />
            </div>
            <DialogTitle className="ios-title text-center text-black">
              {t("auth.logoutConfirmTitle")}
            </DialogTitle>
            <DialogDescription className="text-center text-sm text-black/55">
              {t("auth.logoutConfirmDesc")}
            </DialogDescription>
          </DialogHeader>
          <DialogFooter className="flex-row gap-3 pt-2 sm:justify-center">
            <Button
              variant="ghost"
              disabled={signingOut}
              className="glass-pill pressable flex-1 h-12 font-semibold text-[15px] text-black hover:bg-black/[0.05] hover:text-black"
              onClick={() => setShowSignOutDialog(false)}
            >
              {t("auth.logoutCancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={signingOut}
              className="pressable flex-1 h-12 rounded-full font-semibold text-[15px] flex items-center justify-center gap-2"
              onClick={async () => {
                setSigningOut(true);
                setShowSignOutDialog(false);
                await signOut();
              }}
            >
              {signingOut ? <Loader2 className="size-4 animate-spin" /> : t("auth.logoutButton")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Row({
  to,
  Icon,
  label,
  sub,
  premium,
  badge,
  badgeColor = "bg-primary text-white",
  danger,
}: {
  to: string;
  Icon: typeof Crown;
  label: string;
  sub: string;
  premium?: boolean;
  badge?: string;
  badgeColor?: string;
  danger?: boolean;
}) {
  return (
    <Link
      to={to}
      className="pressable block transition-colors hover:bg-black/[0.03] active:bg-black/[0.05]"
    >
      <div className="px-5 py-4 flex items-center gap-4">
        <div
          className={`size-10 rounded-xl flex items-center justify-center shrink-0 ${
            danger ? "bg-destructive/10 text-destructive" : "bg-black/[0.05] text-black"
          }`}
        >
          <Icon className="size-5" />
        </div>
        <div className="flex-1 min-w-0">
          <div
            className={`font-medium text-base flex items-center gap-2 ${
              danger ? "text-destructive" : "text-black"
            }`}
          >
            <span className="truncate">{label}</span>
            {premium && <Crown className="size-4 text-primary shrink-0" />}
            {badge && (
              <span
                className={`text-[11px] font-semibold rounded-full px-2 py-0.5 shrink-0 ${badgeColor}`}
              >
                {badge}
              </span>
            )}
          </div>
          <div className="text-[13px] text-black/55 truncate mt-0.5">{sub}</div>
        </div>
        <ChevronRight className="size-5 text-black/35 shrink-0" />
      </div>
    </Link>
  );
}
