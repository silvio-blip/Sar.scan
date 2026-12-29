import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import {
  ArrowLeft,
  Camera,
  Droplets,
  Flame,
  LayoutGrid,
  MessageCircle,
  Plus,
  Search,
  Sparkles,
  BookOpen,
  Smartphone,
} from "lucide-react";
import { useQueryClient } from "@tanstack/react-query";
import { useAuth } from "@/lib/auth-context";
import { supabase } from "@/integrations/supabase/client";
import { isNativeApp } from "@/lib/native-app";
import { useTranslation } from "@/lib/strings";
import { toast } from "@/lib/toast";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { GlassGrowModal, type GlassGrowOrigin } from "@/components/glass-grow-modal";
import {
  pinNativeWidget,
  readWidgetsSnapshot,
  syncWidgetsFromSupabase,
  writeWidgetsSnapshot,
  type WidgetKind,
  type WidgetsSnapshot,
} from "@/lib/widgets-sync";

export const Route = createFileRoute("/_app/perfil/widgets")({ component: WidgetsPage });

type GridSize = "1x1" | "2x1" | "2x2" | "4x1" | "4x2";

const GRID_SIZES: Array<{ id: GridSize; label: string; cols: number; rows: number; maxWidthPx: number; heightPx: number }> = [
  { id: "1x1", label: "1×1", cols: 1, rows: 1, maxWidthPx: 108, heightPx: 108 },
  { id: "2x1", label: "2×1", cols: 2, rows: 1, maxWidthPx: 196, heightPx: 92 },
  { id: "2x2", label: "2×2", cols: 2, rows: 2, maxWidthPx: 196, heightPx: 172 },
  { id: "4x1", label: "4×1", cols: 4, rows: 1, maxWidthPx: 360, heightPx: 92 },
  { id: "4x2", label: "4×2", cols: 4, rows: 2, maxWidthPx: 360, heightPx: 168 },
];

interface WidgetCatalogItem {
  kind: WidgetKind;
  title: string;
  subtitle: string;
  defaultSize: GridSize;
  supportedRange: string;
}

const CATALOG: WidgetCatalogItem[] = [
  {
    kind: "water",
    title: "Água e Hidratação",
    subtitle: "Controlo diário com botão rápido +250 ml",
    defaultSize: "4x2",
    supportedRange: "1×1 até 5×2",
  },
  {
    kind: "calories",
    title: "Calorias e Macros",
    subtitle: "Kcal consumidas hoje, meta e P · C · G",
    defaultSize: "4x2",
    supportedRange: "1×1 até 5×2",
  },
  {
    kind: "summary",
    title: "Resumo Compacto",
    subtitle: "Kcal restantes e água num bloco mínimo",
    defaultSize: "2x2",
    supportedRange: "1×1 até 4×2",
  },
  {
    kind: "actions",
    title: "Ações Rápidas",
    subtitle: "Atalhos diretos para Scanner, Buscar, IA e Diário",
    defaultSize: "4x1",
    supportedRange: "1×1 até 4×2",
  },
  {
    kind: "community",
    title: "Comunidade e Mensagens",
    subtitle: "Mensagens por ler e acesso direto ao chat",
    defaultSize: "4x2",
    supportedRange: "1×1 até 4×2",
  },
];

export function WidgetsPage() {
  const { user } = useAuth();
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();

  const [snapshot, setSnapshot] = useState<WidgetsSnapshot>(() => readWidgetsSnapshot());
  const [sizes, setSizes] = useState<Record<WidgetKind, GridSize>>({
    water: "4x2",
    calories: "4x2",
    summary: "2x2",
    actions: "4x1",
    community: "4x2",
  });
  const [addingWater, setAddingWater] = useState(false);
  const [pinningKind, setPinningKind] = useState<WidgetKind | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const [guideOrigin, setGuideOrigin] = useState<GlassGrowOrigin>(null);
  const [guideWidgetTitle, setGuideWidgetTitle] = useState("Sarscan");

  useEffect(() => {
    const onUpdate = (e: Event) => {
      const detail = (e as CustomEvent<WidgetsSnapshot>).detail;
      if (detail) setSnapshot(detail);
    };
    window.addEventListener("sar:widgets-updated", onUpdate);
    return () => window.removeEventListener("sar:widgets-updated", onUpdate);
  }, []);

  useEffect(() => {
    if (!user?.id) return;
    void syncWidgetsFromSupabase(user.id).then(setSnapshot).catch(() => undefined);
  }, [user?.id]);

  const applyAllSize = (size: GridSize) => {
    setSizes({
      water: size,
      calories: size,
      summary: size,
      actions: size,
      community: size,
    });
  };

  const handleQuickAddWater = async () => {
    if (addingWater) return;
    setAddingWater(true);
    try {
      const nextDrunk = snapshot.waterDrunkMl + 250;
      const updated = await writeWidgetsSnapshot({ waterDrunkMl: nextDrunk });
      setSnapshot(updated);
      if (user?.id) {
        const todayStr = new Date().toISOString().slice(0, 10);
        await supabase.from("water_intake").insert({
          user_id: user.id,
          data: todayStr,
          ml: 250,
        });
        void qc.invalidateQueries({ queryKey: ["water"] });
        void qc.invalidateQueries({ queryKey: ["water_history"] });
        void qc.invalidateQueries({ queryKey: ["weekly_water"] });
      }
      toast.success("+250 ml registados nos widgets!");
    } catch {
      toast.error("Não foi possível registar água.");
    } finally {
      setAddingWater(false);
    }
  };

  const handlePinWidget = async (item: WidgetCatalogItem, e: React.MouseEvent<HTMLButtonElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    setGuideOrigin({ left: rect.left, top: rect.top, width: rect.width, height: rect.height });
    setGuideWidgetTitle(item.title);
    setPinningKind(item.kind);
    try {
      if (isNativeApp()) {
        const res = await pinNativeWidget(item.kind);
        if (res.requested) {
          toast.success(`Pedido enviado para adicionar "${item.title}" ao ecrã principal.`);
          return;
        }
      }
      setGuideOpen(true);
    } finally {
      setPinningKind(null);
    }
  };

  const native = isNativeApp();

  return (
    <div className="space-y-6 pb-8 animate-in fade-in duration-[260ms]">
      <header className="space-y-4 pt-1">
        <div className="flex items-center justify-between gap-3">
          <GlassButton
            asChild
            aria-label={t("common.back")}
            className="text-neutral-900"
            style={{ width: 44, height: 44, padding: 0 }}
          >
            <Link to="/perfil">
              <ArrowLeft className="size-5" />
            </Link>
          </GlassButton>
          <span className="text-xs font-semibold uppercase tracking-[0.12em] text-black/45">
            5 layouts responsivos
          </span>
        </div>
        <div className="space-y-1.5">
          <h1 className="ios-large-title text-neutral-900">Widgets</h1>
          <p className="text-sm text-black/60 leading-relaxed">
            Escolhe um widget para o ecrã principal. Todos adaptam texto, botões e margens automaticamente de 1×1 até 5×2.
          </p>
        </div>
      </header>

      {/* Simulador global de redimensionamento — testa encolher e expandir antes de adicionar */}
      <section className="glass-card p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm font-semibold text-black">
            <LayoutGrid className="size-4 text-[#436800]" />
            <span>Testar tamanho no ecrã</span>
          </div>
          <span className="text-xs text-black/45">Pré-visualização responsiva</span>
        </div>
        <div className="grid grid-cols-5 gap-1.5">
          {GRID_SIZES.map((preset) => {
            const allMatch = Object.values(sizes).every((s) => s === preset.id);
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => applyAllSize(preset.id)}
                className={`rounded-xl py-2 text-xs font-bold tabular-nums transition-colors ${
                  allMatch
                    ? "bg-[#0e1600] text-[#aeff00]"
                    : "bg-black/[0.05] text-black/70 hover:bg-black/[0.09]"
                }`}
              >
                {preset.label}
              </button>
            );
          })}
        </div>
      </section>

      {/* Galeria dos 5 widgets */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {CATALOG.map((item) => {
          const activeSize = sizes[item.kind];
          const dim = GRID_SIZES.find((g) => g.id === activeSize) ?? GRID_SIZES[4];
          return (
            <article key={item.kind} className="glass-card flex flex-col justify-between gap-4 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-bold text-base text-black truncate">{item.title}</h2>
                  <p className="mt-0.5 text-xs text-black/55">
                    {item.subtitle} · {item.supportedRange}
                  </p>
                </div>
              </div>

              {/* Área simulada do launcher com largura/altura reais proporcionais */}
              <div className="flex min-h-[176px] items-center justify-center rounded-2xl bg-black/[0.05] p-3">
                <div
                  className="w-full transition-all duration-200 ease-out"
                  style={{ maxWidth: dim.maxWidthPx, height: dim.heightPx }}
                >
                  <LiveWidgetPreview
                    kind={item.kind}
                    gridSize={activeSize}
                    snapshot={snapshot}
                    addingWater={addingWater}
                    onAddWater={handleQuickAddWater}
                    onNavigate={(to) => void navigate({ to: to as never })}
                  />
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5 pt-1">
                <div className="flex items-center gap-1">
                  {GRID_SIZES.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => setSizes((cur) => ({ ...cur, [item.kind]: preset.id }))}
                      className={`rounded-lg px-2 py-1 text-[11px] font-bold tabular-nums transition-colors ${
                        activeSize === preset.id
                          ? "bg-black text-white"
                          : "bg-black/[0.06] text-black/60 hover:bg-black/[0.11]"
                      }`}
                    >
                      {preset.label}
                    </button>
                  ))}
                </div>

                <GlassButton
                  size="sm"
                  material="tinted"
                  disabled={pinningKind === item.kind}
                  onClick={(e) => void handlePinWidget(item, e)}
                  className="bg-[#0e1600] px-3.5 text-xs font-bold text-[#aeff00]"
                >
                  <Plus className="size-3.5 mr-1" />
                  {native ? "Adicionar ao ecrã" : "Como adicionar"}
                </GlassButton>
              </div>
            </article>
          );
        })}
      </div>

      <GlassGrowModal
        variant="info"
        open={guideOpen}
        onClose={() => setGuideOpen(false)}
        origin={guideOrigin}
        ariaLabel={guideWidgetTitle}
        closeLabel={t("common.close")}
        panelClassName="max-w-sm rounded-[28px]"
        contentClassName="rounded-[28px] p-6"
      >
        {(requestClose) => (
          <div className="space-y-4">
            <div className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-[#0e1600] text-[#aeff00]">
              <Smartphone className="size-6" />
            </div>
            <div className="space-y-1.5 text-center">
              <h3 className="ios-title text-black">{guideWidgetTitle}</h3>
              <p className="text-sm text-black/60">
                No teu telemóvel com a app instalada, adiciona e redimensiona livremente no ecrã principal:
              </p>
            </div>
            <ol className="space-y-2 rounded-2xl bg-black/[0.04] p-3.5 text-xs text-black/80 leading-relaxed">
              <li>1. Mantém o dedo pressionado num espaço vazio do ecrã principal.</li>
              <li>2. Toca em Widgets e procura por Sarscan (5 modelos disponíveis).</li>
              <li>3. Arrasta qualquer borda do widget adicionado para ajustar de 1×1 até 5×2.</li>
            </ol>
            <GlassButton
              size="lg"
              className="w-full bg-[#0e1600] text-sm font-bold text-[#aeff00]"
              onClick={requestClose}
            >
              Entendido
            </GlassButton>
          </div>
        )}
      </GlassGrowModal>
    </div>
  );
}

function LiveWidgetPreview({
  kind,
  gridSize,
  snapshot,
  addingWater,
  onAddWater,
  onNavigate,
}: {
  kind: WidgetKind;
  gridSize: GridSize;
  snapshot: WidgetsSnapshot;
  addingWater: boolean;
  onAddWater: () => void;
  onNavigate: (to: string) => void;
}) {
  const isTinyW = gridSize === "1x1";
  const isCompactW = gridSize === "1x1" || gridSize === "2x1" || gridSize === "2x2";
  const isShort = gridSize === "1x1" || gridSize === "2x1" || gridSize === "4x1";
  const padClass = isTinyW || isShort ? "p-2.5" : "p-3.5";

  if (kind === "water") {
    const remaining = Math.max(0, snapshot.waterGoalMl - snapshot.waterDrunkMl);
    const pct = Math.min(100, Math.round((snapshot.waterDrunkMl * 100) / Math.max(1, snapshot.waterGoalMl)));
    return (
      <div
        onClick={() => onNavigate("/scanner")}
        className={`flex h-full w-full cursor-pointer flex-col justify-center rounded-[22px] border border-[#243600] bg-[#0e1600] text-white shadow-lg ${padClass}`}
      >
        <div className="flex items-center justify-between gap-1.5">
          <span className="flex items-center gap-1 truncate text-[11px] font-bold text-[#aeff00]">
            <Droplets className="size-3 shrink-0 text-[#38bdf8]" />
            {isTinyW ? "Água" : "Sarscan · Água"}
          </span>
          {!isTinyW && (
            <button
              type="button"
              disabled={addingWater}
              onClick={(e) => {
                e.stopPropagation();
                onAddWater();
              }}
              className="shrink-0 rounded-full bg-[#aeff00] px-2 py-0.5 text-[10px] font-extrabold text-[#0e1600] active:scale-95"
            >
              {isCompactW ? "+250" : "+250 ml"}
            </button>
          )}
        </div>
        <div
          className={`mt-1 truncate font-bold tabular-nums leading-tight ${
            isTinyW ? "text-xs" : isCompactW || isShort ? "text-sm" : "text-base"
          }`}
        >
          {remaining === 0
            ? isTinyW
              ? "100%"
              : "Meta cumprida!"
            : isTinyW
              ? `${remaining} ml`
              : isCompactW
                ? `Faltam ${remaining} ml`
                : `Faltam ${remaining} de ${snapshot.waterGoalMl} ml`}
        </div>
        {!(isTinyW && isShort) && (
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#1e2d00]">
            <div className="h-full rounded-full bg-[#38bdf8] transition-all" style={{ width: `${pct}%` }} />
          </div>
        )}
        {!isShort && !isTinyW && (
          <div className="mt-1.5 truncate text-[11px] text-[#b8e994]">
            {snapshot.waterNextTime
              ? `Próximo lembrete às ${snapshot.waterNextTime}`
              : `${snapshot.waterDrunkMl} ml registados hoje`}
          </div>
        )}
      </div>
    );
  }

  if (kind === "calories") {
    const pct = Math.min(100, Math.round((snapshot.calConsumed * 100) / Math.max(1, snapshot.calGoal)));
    return (
      <div
        onClick={() => onNavigate("/diario")}
        className={`flex h-full w-full cursor-pointer flex-col justify-center rounded-[22px] border border-[#2a3d00] bg-[#0e1600] text-white shadow-lg ${padClass}`}
      >
        <div className="flex items-center justify-between gap-2">
          <span className="flex items-center gap-1 truncate text-[11px] font-bold text-[#aeff00]">
            <Flame className="size-3 shrink-0" />
            {isTinyW ? "Kcal" : "Calorias hoje"}
          </span>
          {!isCompactW && (
            <span className="shrink-0 text-[10px] font-medium text-[#9db86e] tabular-nums">
              Meta {snapshot.calGoal}
            </span>
          )}
        </div>
        <div
          className={`mt-1 truncate font-bold tabular-nums leading-tight ${
            isTinyW ? "text-xs" : isCompactW || isShort ? "text-sm" : "text-base"
          }`}
        >
          {isTinyW
            ? `${snapshot.calConsumed} kcal`
            : isCompactW
              ? `${snapshot.calConsumed} / ${snapshot.calGoal}`
              : `${snapshot.calConsumed} / ${snapshot.calGoal} kcal`}
        </div>
        {!(isTinyW && isShort) && (
          <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-[#1e2d00]">
            <div className="h-full rounded-full bg-[#aeff00] transition-all" style={{ width: `${pct}%` }} />
          </div>
        )}
        {!isShort && !isTinyW && (
          <div className="mt-1.5 truncate text-[11px] text-[#c8d6b0] tabular-nums">
            P {snapshot.protG}g · C {snapshot.carbsG}g · G {snapshot.gordG}g
          </div>
        )}
      </div>
    );
  }

  if (kind === "summary") {
    const calRem = Math.max(0, snapshot.calGoal - snapshot.calConsumed);
    return (
      <div
        onClick={() => onNavigate("/scanner")}
        className={`flex h-full w-full cursor-pointer flex-col justify-center rounded-[22px] border border-[#2a3d00] bg-[#0e1600] text-white shadow-lg ${padClass}`}
      >
        {!(isTinyW && isShort) && (
          <div className="truncate text-[11px] font-bold text-[#aeff00]">
            {isTinyW ? "Sarscan" : "Resumo hoje"}
          </div>
        )}
        <div className={`mt-0.5 truncate font-bold tabular-nums ${isTinyW ? "text-[13px]" : "text-base"}`}>
          {isTinyW ? `${calRem} kcal` : `Faltam ${calRem} kcal`}
        </div>
        <div className={`mt-0.5 truncate font-bold text-[#7dd3fc] tabular-nums ${isTinyW ? "text-[10px]" : "text-xs"}`}>
          {isTinyW ? `${snapshot.waterDrunkMl} ml` : `Água ${snapshot.waterDrunkMl} / ${snapshot.waterGoalMl} ml`}
        </div>
        {!isTinyW && !isShort && (
          <div className="mt-1 truncate text-[10px] text-[#9db86e]">
            {snapshot.mealsCount === 1 ? "1 refeição registada" : `${snapshot.mealsCount} refeições registadas`}
          </div>
        )}
      </div>
    );
  }

  if (kind === "actions") {
    const showSearch = !isTinyW;
    const showAi = !isCompactW;
    const showDiary = gridSize === "4x1" || gridSize === "4x2";
    const shortcuts = [
      { id: "scan", label: "Scanner", to: "/scanner", Icon: Camera, primary: true, visible: true },
      { id: "search", label: "Buscar", to: "/buscar", Icon: Search, primary: false, visible: showSearch },
      { id: "ai", label: "IA", to: "/chat", Icon: Sparkles, primary: false, visible: showAi },
      { id: "diary", label: "Diário", to: "/diario", Icon: BookOpen, primary: false, visible: showDiary },
    ].filter((s) => s.visible);

    return (
      <div
        className={`flex h-full w-full flex-col justify-center rounded-[22px] border border-[#2a3d00] bg-[#0e1600] text-white shadow-lg ${
          isShort || isTinyW ? "p-2" : "p-3"
        }`}
      >
        {!isShort && !isTinyW && (
          <div className="mb-2 truncate text-[11px] font-bold text-[#aeff00]">Sarscan · Ações Rápidas</div>
        )}
        <div className="flex flex-1 items-center gap-1.5 min-h-0">
          {shortcuts.map(({ id, label, to, Icon, primary }) => (
            <button
              key={id}
              type="button"
              onClick={() => onNavigate(to)}
              className={`flex h-full flex-1 flex-col items-center justify-center gap-1 rounded-[14px] px-1.5 text-[11px] font-bold transition-transform active:scale-95 ${
                primary
                  ? "bg-[#aeff00] text-[#0e1600]"
                  : "border border-[#2f4600] bg-[#192600] text-white"
              }`}
            >
              <Icon className="size-3.5 shrink-0" />
              <span className="truncate max-w-full">{label}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return (
    <div
      onClick={() => onNavigate("/comunidade?seccao=mensagens")}
      className={`flex h-full w-full cursor-pointer flex-col justify-center rounded-[22px] border border-[#2a3d00] bg-[#0e1600] text-white shadow-lg ${padClass}`}
    >
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1 truncate text-[11px] font-bold text-[#aeff00]">
          <MessageCircle className="size-3 shrink-0" />
          {isTinyW ? "Chat" : "Comunidade"}
        </span>
        <span className="shrink-0 rounded-full bg-[#aeff00] px-2 py-0.5 text-[10px] font-extrabold text-[#0e1600] tabular-nums">
          {isTinyW
            ? snapshot.unreadMsgs
            : snapshot.unreadMsgs === 1
              ? "1 nova"
              : `${snapshot.unreadMsgs} novas`}
        </span>
      </div>
      <div className={`mt-1.5 truncate font-bold ${isTinyW ? "text-xs" : "text-sm"}`}>
        {snapshot.lastMsgSender
          ? snapshot.lastMsgSender
          : snapshot.unreadMsgs > 0
            ? `${snapshot.unreadMsgs} mensagens por ler`
            : "Mensagens em dia"}
      </div>
      {!isShort && !isTinyW && (
        <div className="mt-1 truncate text-[11px] text-[#b8c99d]">
          {snapshot.lastMsgPreview || "Toque para abrir as conversas"}
        </div>
      )}
    </div>
  );
}
