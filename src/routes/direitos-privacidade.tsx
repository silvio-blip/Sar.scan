import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import {
  ShieldAlert,
  FileText,
  Shield,
  ArrowLeft,
  Copy,
  Check,
  Scale,
  Database,
  Lock,
  UserCheck,
  AlertOctagon,
  LifeBuoy,
} from "lucide-react";
import { motion, AnimatePresence } from "motion/react";
import { toast } from "@/lib/toast";
import { useAuth } from "@/lib/auth-context";
import { useTranslation } from "@/lib/strings";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { GlassTabs } from "@/components/liquid-glass/glass-tabs";

type Tab = "termos" | "privacidade";

export const Route = createFileRoute("/direitos-privacidade")({
  // ?tab=privacidade (ex.: vindo de /politica) abre logo na privacidade.
  validateSearch: (search: Record<string, unknown>): { tab?: Tab } => ({
    tab: search.tab === "privacidade" || search.tab === "termos" ? search.tab : undefined,
  }),
  component: DireitosPrivacidadePage,
});

/**
 * Termos e privacidade no mesmo design do resto da app: paleta 70/20/10
 * (creme dominante, moss nos títulos/ícones/ações, accent só em realces),
 * cada secção no seu glass-card, texto legível e zero scroll horizontal.
 */
function DireitosPrivacidadePage() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { t } = useTranslation();
  const { tab } = Route.useSearch();
  const activeTab: Tab = tab ?? "termos";
  const [copied, setCopied] = useState(false);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => () => {
    if (copyTimer.current) clearTimeout(copyTimer.current);
  }, []);

  const setActiveTab = (next: Tab) =>
    navigate({ to: "/direitos-privacidade", search: { tab: next }, replace: true });

  const copyLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
    } catch {
      return;
    }
    setCopied(true);
    toast.success(t("direitos.copied"));
    if (copyTimer.current) clearTimeout(copyTimer.current);
    copyTimer.current = setTimeout(() => setCopied(false), 2000);
  };

  const handleBack = () => navigate({ to: user ? "/perfil" : "/login" });

  const sections =
    activeTab === "termos"
      ? [
          { Icon: Scale, title: t("direitos.terms.introTitle"), text: t("direitos.terms.introText") },
          { Icon: Database, title: t("direitos.terms.serviceTitle"), text: t("direitos.terms.serviceText") },
          { Icon: AlertOctagon, title: t("direitos.terms.accountTitle"), text: t("direitos.terms.accountText") },
          { Icon: LifeBuoy, title: t("direitos.terms.ipTitle"), text: t("direitos.terms.ipText") },
        ]
      : [
          { Icon: Database, title: t("direitos.privacy.introTitle"), text: t("direitos.privacy.introText") },
          { Icon: Lock, title: t("direitos.privacy.processingTitle"), text: t("direitos.privacy.processingText") },
          { Icon: UserCheck, title: t("direitos.privacy.storageTitle"), text: t("direitos.privacy.storageText") },
          { Icon: Shield, title: t("direitos.privacy.communityTitle"), text: t("direitos.privacy.communityText") },
          { Icon: Shield, title: t("direitos.privacy.rightsTitle"), text: t("direitos.privacy.rightsText") },
        ];

  const tabs: { id: Tab; label: string; Icon: typeof FileText }[] = [
    { id: "termos", label: t("direitos.termsTab"), Icon: FileText },
    { id: "privacidade", label: t("direitos.privacyTab"), Icon: Shield },
  ];

  return (
    <div className="min-h-dvh w-full min-w-0 overflow-x-clip px-4 py-8 text-foreground md:py-12">
      <div className="mx-auto w-full min-w-0 max-w-2xl space-y-6">
        {/* Barra: voltar | marca | copiar link (ícone só, nunca transborda) */}
        <div className="flex min-w-0 items-center justify-between gap-3">
          <GlassButton
            aria-label={t("common.back")}
            onClick={handleBack}
            className="shrink-0 text-neutral-900"
            style={{ width: 44, height: 44, padding: 0 }}
          >
            <ArrowLeft className="size-5" />
          </GlassButton>
          <span className="min-w-0 truncate text-xs font-black uppercase tracking-[0.2em] text-primary">
            Sar scan
          </span>
          <GlassButton
            aria-label={t("direitos.copyLink")}
            onClick={copyLink}
            className="shrink-0 text-primary"
            style={{ width: 44, height: 44, padding: 0 }}
          >
            {copied ? <Check className="size-5" /> : <Copy className="size-5" />}
          </GlassButton>
        </div>

        <header className="space-y-2.5 pt-1 text-center">
          <h1 className="ios-large-title text-balance text-neutral-900">{t("direitos.title")}</h1>
          <p className="mx-auto max-w-xl text-[15px] font-medium leading-relaxed text-black/55">
            {activeTab === "termos" ? t("direitos.rightsTitle") : t("direitos.privacyTitle")}
          </p>
        </header>

        {/* Separadores líquidos: bolha GlassTabs — pressionar levanta,
            arrastar muda de separador, soltar encaixa */}
        <GlassTabs
          surface="liquid"
          aria-label={t("direitos.title")}
          size="lg"
          highlightClassName="bg-primary/15"
          className="w-full [&_[role=radio]]:min-w-0 [&_[role=radio]]:flex-1"
          value={activeTab}
          onValueChange={setActiveTab}
          options={tabs.map(({ id, label, Icon }) => ({
            value: id,
            icon: (
              <Icon className={`size-4 shrink-0 ${id === activeTab ? "text-primary" : "text-black/45"}`} />
            ),
            label: (
              <span className={`block truncate ${id === activeTab ? "text-primary" : "text-black/55"}`}>
                {label}
              </span>
            ),
          }))}
        />

        <AnimatePresence mode="wait" initial={false}>
          <motion.div
            key={activeTab}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ type: "spring", stiffness: 430, damping: 38 }}
            className="space-y-2.5"
          >
            {activeTab === "termos" && (
              <div className="glass-card flex min-w-0 items-start gap-3.5 overflow-hidden border-primary/25 p-5">
                <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/[0.08] text-primary">
                  <ShieldAlert className="size-5" />
                </div>
                <div className="min-w-0 space-y-1">
                  <h2 className="text-[13px] font-bold uppercase tracking-wider text-neutral-900">
                    {t("direitos.terms.disclaimerTitle")}
                  </h2>
                  <p className="text-sm font-medium leading-relaxed text-black/65 [overflow-wrap:anywhere]">
                    {t("direitos.terms.disclaimerText")}
                  </p>
                </div>
              </div>
            )}

            {/* Cada secção legal no seu próprio card */}
            {sections.map(({ Icon, title, text }) => (
              <article key={title} className="glass-card min-w-0 overflow-hidden p-5 sm:p-6">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex size-10 shrink-0 items-center justify-center rounded-xl bg-primary/[0.08] text-primary">
                    <Icon className="size-5" />
                  </div>
                  <h2 className="min-w-0 text-base font-bold leading-snug text-neutral-900">
                    {title}
                  </h2>
                </div>
                <p className="mt-3 text-[15px] font-medium leading-7 text-black/65 [overflow-wrap:anywhere]">
                  {text}
                </p>
              </article>
            ))}

            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-2 pt-2 text-xs font-semibold text-black/45">
              <span>{t("direitos.lastUpdated")}</span>
              <span className="font-black uppercase tracking-wider text-primary">
                {activeTab === "termos" ? "Sar Scan" : "Sar Scan Security"}
              </span>
            </div>
          </motion.div>
        </AnimatePresence>

        <GlassButton
          material="tinted"
          size="lg"
          onClick={handleBack}
          className="mx-auto flex w-full max-w-sm bg-primary text-[15px] text-primary-foreground"
          style={{ height: 52 }}
        >
          {t("direitos.backToProfile")}
        </GlassButton>
      </div>
    </div>
  );
}
