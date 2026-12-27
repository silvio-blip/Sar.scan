import { createFileRoute, Link } from "@tanstack/react-router";
import { useAuth } from "@/lib/auth-context";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useEffect, useState, type ReactNode } from "react";
import { AnimatePresence, motion } from "motion/react";
import {
  Flame,
  Languages,
  Shield,
  Gift,
  Crown,
  ShoppingBag,
  Target,
  Activity,
  Lock,
  LogOut,
  Trash2,
  ChevronRight,
  ChevronDown,
  History,
  Bell,
  Fingerprint,
  Ruler,
  Loader2,
} from "lucide-react";
import { GlassGrowModal, type GlassGrowOrigin } from "@/components/glass-grow-modal";
import { useRewardsRealtime } from "@/hooks/use-realtime-invalidate";
import { GlassBadge } from "@/components/liquid-glass/glass-badge";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { GlassTabs } from "@/components/liquid-glass/glass-tabs";
import { Switch } from "@/components/liquid-glass/controls/Switch";
import { WaterReminderScheduler } from "@/components/water-reminder-scheduler";
import { MetasEditor } from "./metas";
import { ObjetivoEditor } from "./objetivo";
import { DadosFisicosEditor } from "./dados-fisicos";
import { useTranslation, SUPPORTED_LANGUAGES } from "@/lib/strings";

export const Route = createFileRoute("/_app/perfil/")({ component: PerfilPage });

export function PerfilPage() {
  const { user, profile, isAdmin, loading, signOut } = useAuth();
  const { t, lang, setLanguage } = useTranslation();
  useRewardsRealtime(user?.id);

  const [pushActive, setPushActive] = useState(
    () => localStorage.getItem("push_notifications_active") !== "false",
  );
  // Desbloqueio biométrico (só app instalada): interruptor em Segurança.
  const [biometricNative, setBiometricNative] = useState(false);
  const [biometricOn, setBiometricOn] = useState(false);
  useEffect(() => {
    void (async () => {
      const [{ isNativeApp, getNativeDeviceCapabilities }, unlock] = await Promise.all([
        import("@/lib/device-sync"),
        import("@/lib/biometric-unlock"),
      ]);
      if (!isNativeApp()) return;
      const caps = await getNativeDeviceCapabilities();
      if (!caps?.biometricAvailable) return;
      setBiometricNative(true);
      setBiometricOn(unlock.biometricUnlockEnabled());
    })();
  }, []);

  // Uma expansão de cada vez: abrir outra fecha a anterior com a mesma mola.
  const [open, setOpen] = useState<"metas" | "objetivo" | "dados" | null>(null);
  const toggle = (key: typeof open) => setOpen((cur) => (cur === key ? null : key));
  const [showSignOutDialog, setShowSignOutDialog] = useState(false);
  const [signOutOrigin, setSignOutOrigin] = useState<GlassGrowOrigin>(null);
  const [signingOut, setSigningOut] = useState(false);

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


  const novas = rewards?.filter((r) => !r.lida).length ?? 0;
  const initials = (profile?.nome || profile?.email || "U").slice(0, 2).toUpperCase();

  // Estrutura conhecida a carregar = skeleton com essa estrutura, nunca spin.
  if (loading && !profile) return <PerfilSkeleton />;


  return (
    <div className="space-y-7 select-none pb-8">
      <header className="pt-1">
        <h1 className="ios-large-title text-black">{t("profile.title")}</h1>
      </header>

      {/* Identidade — único sítio com nome/email; tocar abre Editar Perfil */}
      <div className="glass-card overflow-hidden">
        <Link
          to="/perfil/editar"
          aria-label={t("profile.editProfile")}
          className="pressable flex items-center gap-4 p-5"
        >
        <Avatar className="size-[68px] shrink-0 overflow-hidden shadow-[0_10px_28px_rgba(0,0,0,0.10)]">
          {profile?.avatar_url && (
            <AvatarImage
              src={profile.avatar_url}
              alt="avatar"
              className="object-cover w-full h-full"
            />
          )}
          <AvatarFallback className="bg-black/[0.12] text-black text-xl font-bold">
            {initials}
          </AvatarFallback>
        </Avatar>
        <div className="min-w-0 flex-1">
          <div className="ios-title truncate text-black">{profile?.nome ?? "—"}</div>
          <div className="mt-0.5 truncate text-sm text-black/55">{profile?.email}</div>
        </div>
          <ChevronRight className="size-5 shrink-0 text-black/35" />
        </Link>
      </div>

      {/* Assinatura, recompensas e histórico — detalhe só nas respetivas páginas */}
      <Section title={t("profile.sectionSubscription")}>
        <Row to="/premium" Icon={ShoppingBag} label={t("nav.shop")} />
        <Row to="/perfil/assinatura" Icon={Crown} label={t("profile.subscriptions")} />
        <Row
          to="/perfil/recompensas"
          Icon={Gift}
          label={t("profile.rewards")}
          badge={novas > 0 ? `${novas}` : undefined}
        />
        <Row to="/diario" Icon={History} label={t("profile.history")} />
      </Section>

      {/* Saúde — metas, objetivo e dados físicos expandem e editam aqui mesmo;
          só a calibração vai direta à sua página */}
      <Section title={t("profile.sectionGoals")}>
        <ExpandableRow
          Icon={Flame}
          label={t("profile.goals")}
          expanded={open === "metas"}
          onToggle={() => toggle("metas")}
        >
          <MetasEditor embedded onSaved={() => setOpen(null)} />
        </ExpandableRow>
        <ExpandableRow
          Icon={Target}
          label={t("profile.objective")}
          expanded={open === "objetivo"}
          onToggle={() => toggle("objetivo")}
        >
          <ObjetivoEditor embedded onSaved={() => setOpen(null)} />
        </ExpandableRow>
        <ExpandableRow
          Icon={Activity}
          label={t("profile.physicalData")}
          expanded={open === "dados"}
          onToggle={() => toggle("dados")}
        >
          <DadosFisicosEditor embedded onSaved={() => setOpen(null)} />
        </ExpandableRow>
        <Row to="/perfil/calibracao-mao" Icon={Ruler} label={t("profile.handCalibration")} />
      </Section>

      {/* Preferências — notificações, idioma e lembrete de água só aqui */}
      <Section title={t("profile.sectionPreferences")}>
        <div className="flat-row relative flex min-w-0 items-center gap-4 overflow-visible px-5 py-4">
          <RowIcon Icon={Bell} />
          <div className="flex-1 min-w-0 font-medium text-base text-black">
            {t("profile.notifications")}
          </div>
          <Switch
            label=""
            color="#2E4A3B"
            checked={pushActive}
            onChange={(checked) => {
              setPushActive(checked);
              localStorage.setItem("push_notifications_active", checked ? "true" : "false");
              if (user?.id) {
                void import("@/lib/push").then((m) =>
                  checked ? m.registerPush(user.id) : m.unregisterPush(user.id),
                );
              }
            }}
          />
        </div>

        <div className="flat-row flex min-w-0 flex-wrap items-center gap-x-4 gap-y-3 px-5 py-4">
          <RowIcon Icon={Languages} />
          <div className="flex-1 min-w-0 font-medium text-base text-black">
            {t("profile.language")}
          </div>
          <GlassTabs
            surface="liquid"
            aria-label={t("profile.language")}
            size="sm"
            className="max-w-full shrink-0"
            value={lang}
            onValueChange={(value) => setLanguage(value)}
            options={SUPPORTED_LANGUAGES.map((item) => {
              const langId = item.id || item.code;
              return {
                value: langId,
                label: (
                  <span className="flex items-center gap-1 uppercase" title={item.label}>
                    <span>{item.flag}</span>
                    <span>{(langId || "").toUpperCase()}</span>
                  </span>
                ),
              };
            })}
          />
        </div>

        <div className="flat-row min-w-0 overflow-visible px-5 py-4">
          <WaterReminderScheduler userId={user?.id} />
        </div>
      </Section>

      {/* Segurança e conta */}
      <Section title={t("profile.sectionSecurity")}>
        {biometricNative && (
          <div className="flat-row relative flex min-w-0 items-center gap-4 overflow-visible px-5 py-4">
            <RowIcon Icon={Fingerprint} />
            <div className="flex-1 min-w-0 font-medium text-base text-black">
              Desbloquear com biometria
            </div>
            <Switch
              label=""
              color="#2E4A3B"
              checked={biometricOn}
              onChange={(checked) => {
                void (async () => {
                  const unlock = await import("@/lib/biometric-unlock");
                  if (checked) {
                    // Só liga se o prompt nativo confirmar neste telemóvel.
                    if (!(await unlock.confirmBiometricUnlock())) return;
                  }
                  unlock.setBiometricUnlock(checked);
                  setBiometricOn(checked);
                })();
              }}
            />
          </div>
        )}
        {isAdmin && <Row to="/admin" Icon={Shield} label={t("profile.adminPanel")} />}
        <Row to="/perfil/alterar-senha" Icon={Lock} label={t("profile.changePassword")} />
        <Row to="/direitos-privacidade" Icon={Shield} label={t("profile.privacy")} />
        <Row to="/perfil/excluir-conta" Icon={Trash2} label={t("profile.deleteAccount")} danger />
      </Section>

      <GlassButton
        size="lg"
        icon={<LogOut className="size-5" />}
        iconPosition="start"
        className="w-full text-base text-destructive"
        style={{ height: 52 }}
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          setSignOutOrigin({ left: r.left, top: r.top, width: r.width, height: r.height });
          setShowSignOutDialog(true);
        }}
      >
        {t("profile.signOut")}
      </GlassButton>

      {/* Dialog Sair: nasce do botão Sair em vidro líquido (grow da
          biblioteca) e encolhe de volta ao fechar. */}
      <GlassGrowModal
        variant="info"
        open={showSignOutDialog}
        onClose={() => setShowSignOutDialog(false)}
        origin={signOutOrigin}
        ariaLabel={t("auth.logoutConfirmTitle")}
        closeLabel={t("common.close")}
        panelClassName="max-w-sm rounded-[28px]"
        contentClassName="rounded-[28px] p-6"
      >
        {(requestClose) => (
          <div className="space-y-4">
            <div className="space-y-3">
              <div className="size-12 rounded-2xl bg-destructive/10 flex items-center justify-center text-destructive mx-auto">
                <LogOut className="size-6" />
              </div>
              <h2 className="ios-title text-center text-black">
                {t("auth.logoutConfirmTitle")}
              </h2>
              <p className="text-center text-sm text-black/55">
                {t("auth.logoutConfirmDesc")}
              </p>
            </div>
            <div className="flex flex-row gap-3 pt-2 sm:justify-center">
              <GlassButton
                size="lg"
                disabled={signingOut}
                className="flex-1 text-[15px] text-black"
                onClick={requestClose}
              >
                {t("auth.logoutCancel")}
              </GlassButton>
              <GlassButton
                material="tinted"
                size="lg"
                disabled={signingOut}
                className="flex-1 bg-destructive text-[15px] text-white"
                onClick={async () => {
                  setSigningOut(true);
                  setShowSignOutDialog(false);
                  await signOut();
                }}
              >
                {signingOut ? <Loader2 className="size-4 animate-spin" /> : t("auth.logoutButton")}
              </GlassButton>
            </div>
          </div>
        )}
      </GlassGrowModal>
    </div>
  );
}

/** Skeleton do perfil com a estrutura real: título, identidade e secções de linhas. */
function PerfilSkeleton() {
  const bar = "skeleton-pulse rounded-full bg-black/[0.12]";
  const section = (rows: number) => (
    <section className="space-y-2.5">
      <div className={`${bar} ml-2 h-3 w-28`} />
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className="glass-card flex items-center gap-4 overflow-hidden px-5 py-4">
          <div className="size-10 shrink-0 skeleton-pulse rounded-xl bg-black/[0.12]" />
          <div className={`${bar} h-4 w-36 max-w-full`} />
        </div>
      ))}
    </section>
  );
  return (
    <div className="space-y-7 pb-8" aria-busy="true" aria-hidden="true">
      <div className="pt-1">
        <div className={`${bar} h-9 w-32`} />
      </div>
      <div className="glass-card overflow-hidden">
        <div className="flex items-center gap-4 p-5">
          <div className="size-[68px] shrink-0 skeleton-pulse rounded-full bg-black/[0.12]" />
          <div className="min-w-0 flex-1 space-y-2">
            <div className={`${bar} h-5 w-40 max-w-full`} />
            <div className={`${bar} h-3.5 w-52 max-w-full`} />
          </div>
        </div>
      </div>
      {section(3)}
      {section(4)}
      {section(3)}
    </div>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2.5">
      <h2 className="section-label px-2">{title}</h2>
      {/* Cada botão/controlo no seu próprio card, com respiro entre eles. */}
      <div className="space-y-2.5">{children}</div>
    </section>
  );
}

function RowIcon({ Icon, danger }: { Icon: typeof Crown; danger?: boolean }) {
  return (
    <div
      className={`size-10 rounded-xl flex items-center justify-center shrink-0 ${
        danger ? "bg-destructive/10 text-destructive" : "bg-primary/[0.08] text-primary"
      }`}
    >
      <Icon className="size-5" />
    </div>
  );
}

/**
 * Linha que expande para baixo no sítio, no seu próprio card: altura e
 * opacidade com mola líquida, sem redirecionar. O editor só monta quando
 * aberto (e desmonta ao fechar), por isso fechado não custa nada.
 */
function ExpandableRow({
  Icon,
  label,
  expanded,
  onToggle,
  children,
}: {
  Icon: typeof Crown;
  label: string;
  expanded: boolean;
  onToggle: () => void;
  children: ReactNode;
}) {
  const [settled, setSettled] = useState(expanded);
  useEffect(() => {
    if (!expanded) setSettled(false);
  }, [expanded]);
  const clip = !(expanded && settled);

  return (
    <div className={`flat-row min-w-0 ${clip ? "overflow-hidden" : "overflow-visible"}`}>
      <button
        type="button"
        aria-expanded={expanded}
        onClick={onToggle}
        className="pressable flex w-full min-w-0 items-center gap-4 px-5 py-4 text-left"
      >
        <RowIcon Icon={Icon} />
        <span className="min-w-0 flex-1 truncate font-medium text-base text-black">{label}</span>
        <ChevronDown
          className={`size-5 shrink-0 text-black/35 transition-transform duration-200 ${
            expanded ? "rotate-180" : ""
          }`}
        />
      </button>
      <AnimatePresence initial={false}>
        {expanded && (
          <motion.div
            key="editor"
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ type: "spring", stiffness: 400, damping: 38, mass: 0.9 }}
            onAnimationComplete={() => {
              if (expanded) setSettled(true);
            }}
            className={clip ? "overflow-hidden" : "overflow-visible"}
          >
            <div className="min-w-0 px-5 pb-5 pt-1">{children}</div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

function Row({
  to,
  Icon,
  label,
  badge,
  danger,
}: {
  to: string;
  Icon: typeof Crown;
  label: string;
  badge?: string;
  danger?: boolean;
}) {
  return (
    <Link
      to={to}
      className="flat-row pressable flex min-w-0 items-center gap-4 overflow-hidden px-5 py-4"
    >
      <RowIcon Icon={Icon} danger={danger} />
      <span
        className={`flex-1 min-w-0 truncate font-medium text-base ${
          danger ? "text-destructive" : "text-black"
        }`}
      >
        {label}
      </span>
      {badge && (
        <GlassBadge className="!w-10 shrink-0 bg-accent text-[11px] text-white">{badge}</GlassBadge>
      )}
      <ChevronRight className="size-5 text-black/35 shrink-0" />
    </Link>
  );
}
