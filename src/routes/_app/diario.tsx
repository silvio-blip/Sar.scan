import { createFileRoute, Link } from "@tanstack/react-router";
import { motion } from "motion/react";
import React, { useState, useRef, useEffect } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useAuth } from "@/lib/auth-context";
import { Card } from "@/components/ui/card";
import { GlassButton } from "@/components/liquid-glass";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import {
  Trash2,
  Camera,
  Image as ImageIcon,
  ArrowLeft,
  Sparkles,
  Volume2,
  VolumeX,
  ChevronRight,
} from "lucide-react";
import { FoodImage } from "@/components/food-image";
import { PageSkeleton, SkeletonBlock } from "@/components/page-skeleton";
import { speakText, stopSpeech } from "@/lib/tts";
import { uploadFoodPhoto } from "@/lib/upload-food-photo";
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip } from "recharts";
import { format } from "date-fns";
import { ptBR, enUS, fr } from "date-fns/locale";
import { toast } from "sonner";
import { isInstalledApp, dataURLtoFile } from "@/lib/utils";
import { useTranslation } from "@/lib/strings";
import { translateFoodName } from "@/lib/food-translator";

export const Route = createFileRoute("/_app/diario")({ component: DiarioPage });

const today = () => new Date().toISOString().slice(0, 10);

type Entry = {
  id: string;
  nome: string;
  calorias: number;
  prot: number;
  carbs: number;
  gord: number;
  porcoes: number;
  foto_url: string | null;
};

interface DiarioEntryCardProps {
  entry: Entry;
  onOpen: (entry: Entry) => void;
  lang: string;
}

const DiarioEntryCard = React.memo(function DiarioEntryCard({
  entry,
  onOpen,
  lang,
}: DiarioEntryCardProps) {
  const handleClick = React.useCallback(() => {
    onOpen(entry);
  }, [entry, onOpen]);

  const displayName = translateFoodName(entry.nome, lang);

  return (
    <button
      onClick={handleClick}
      className="content-auto-card pressable group w-full text-left flex items-center gap-4 px-5 py-4 hover:bg-black/[0.03] active:bg-black/[0.05] transition-colors"
    >
      <div className="size-14 rounded-[18px] overflow-hidden ring-1 ring-black/[0.07] shrink-0 shadow-[0_8px_20px_rgba(0,0,0,0.10)] transition-transform duration-300 group-hover:scale-[1.04]">
        <FoodImage src={entry.foto_url} alt={displayName} className="w-full h-full object-cover" />
      </div>
      <div className="flex-1 min-w-0">
        <div className="font-semibold text-base text-black truncate">{displayName}</div>
        <div className="flex items-center gap-2 mt-0.5 text-sm">
          <span className="rounded-full px-2.5 py-0.5 font-semibold text-black border border-black/[0.06] bg-white/65 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]">
            {Math.round(Number(entry.calorias))} kcal
          </span>
          <span className="text-black/55">
            P{Math.round(Number(entry.prot))} · C{Math.round(Number(entry.carbs))}
          </span>
        </div>
      </div>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-black/[0.06] bg-white/65 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)] transition-transform duration-300 group-hover:translate-x-0.5"><ChevronRight className="size-4 text-black/45" /></span>
    </button>
  );
});

// Skeletons do diário (estrutura conhecida = forma da página, sem spin):
// cada um imita exatamente a secção que substitui enquanto a query carrega,
// para não piscar "0 kcal / sem refeições" antes de os dados chegarem.
// Em refetch com dados já no ecrã não aparecem — o conteúdo fica como está.

function DiarioSummarySkeleton() {
  return (
    <PageSkeleton label="A carregar o resumo de hoje…">
      <div className="glass-card p-6 text-center">
        <SkeletonBlock className="mx-auto h-3 w-24 rounded-full" tone="soft" />
        <SkeletonBlock className="mx-auto mt-3 h-16 w-36 rounded-2xl" />
        <SkeletonBlock className="mx-auto mt-2 h-3.5 w-28 rounded-full" tone="soft" />
        <div className="my-6 h-px bg-black/[0.07]" />
        <div className="grid w-full grid-cols-3">
          {[0, 1, 2].map((i) => (
            <div
              key={i}
              className="mx-1 flex flex-col items-center gap-1 rounded-[20px] border border-white/70 bg-white/55 px-2 py-3 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] backdrop-blur-md"
            >
              <SkeletonBlock className="h-3 w-10 rounded-full" tone="soft" />
              <SkeletonBlock
                className="h-6 w-12 rounded-lg"
                tone={i === 1 ? "green" : "dark"}
              />
            </div>
          ))}
        </div>
      </div>
    </PageSkeleton>
  );
}

function DiarioMealsSkeleton() {
  return (
    <PageSkeleton label="A carregar as refeições de hoje…">
      <div className="glass-card overflow-hidden">
        <div className="divide-y divide-black/[0.07]">
          {["w-3/5", "w-2/5", "w-1/2"].map((titleWidth, i) => (
            <div key={i} className="flex items-center gap-4 px-5 py-4">
              <SkeletonBlock className="size-14 rounded-[18px]" tone={i === 0 ? "green" : "dark"} />
              <div className="min-w-0 flex-1 space-y-2.5">
                <SkeletonBlock className={`h-4 ${titleWidth} rounded-full`} />
                <div className="flex items-center gap-2">
                  <SkeletonBlock className="h-5 w-20 rounded-full" tone="light" />
                  <SkeletonBlock className="h-3.5 w-16 rounded-full" tone="soft" />
                </div>
              </div>
              <SkeletonBlock className="size-8 rounded-full" tone="light" />
            </div>
          ))}
        </div>
      </div>
    </PageSkeleton>
  );
}

function DiarioChartSkeleton({ tone, label }: { tone: "green" | "black"; label: string }) {
  return (
    <PageSkeleton label={label}>
      <div className="flex h-48 items-end justify-between px-1">
        {[38, 62, 45, 78, 55, 88, 66].map((height, i) => (
          <div key={i} className="flex h-full flex-col items-center justify-end gap-2.5">
            {/* Altura em % da área do gráfico, como as barras reais. */}
            <SkeletonBlock
              className="w-[22px] rounded-[7px]"
              tone={tone}
              style={{ height: `${height}%` }}
            />
            <SkeletonBlock className="h-2.5 w-6 rounded-full" tone="soft" />
          </div>
        ))}
      </div>
    </PageSkeleton>
  );
}

export function DiarioPage() {
  const { user, loading: authLoading } = useAuth();
  const { t, lang } = useTranslation();
  const qc = useQueryClient();
  const [open, setOpen] = useState<Entry | null>(null);
  const [uploadingPhoto, setUploadingPhoto] = useState(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);

  const dateLocale = lang === "fr" ? fr : lang === "en" ? enUS : ptBR;

  useEffect(() => {
    return () => {
      stopSpeech();
    };
  }, []);

  const getFeedbackForEntry = (id: string) => {
    try {
      const stored = JSON.parse(localStorage.getItem("sar_entry_feedbacks") || "{}");
      return stored[id] || null;
    } catch {
      return null;
    }
  };

  const speakFeedback = async (text: string) => {
    if (!text) return;

    if (isPlayingAudio) {
      await stopSpeech();
      setIsPlayingAudio(false);
      return;
    }

    setIsPlayingAudio(true);
    await speakText(text, () => setIsPlayingAudio(false));
  };

  const { data: entries, isLoading: entriesLoading } = useQuery({
    queryKey: ["entries", user?.id, today()],
    enabled: !!user,
    queryFn: async () => {
      const todayStr = today();
      const { data } = await supabase
        .from("food_entries")
        .select("*")
        .eq("user_id", user!.id)
        .or(`data.eq.${todayStr},created_at.gte.${todayStr}T00:00:00.000Z`)
        .order("created_at", { ascending: false });
      return (data ?? []) as Entry[];
    },
  });

  React.useEffect(() => {
    if (!user) return;
    const channel = supabase
      .channel(`realtime-diario-sync-${user.id}-${Math.random().toString(36).slice(2, 7)}`)
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "food_entries",
          filter: `user_id=eq.${user.id}`,
        },
        () => {
          qc.invalidateQueries({ queryKey: ["entries"] });
          qc.invalidateQueries({ queryKey: ["weekly"] });
          qc.invalidateQueries({ queryKey: ["consumption"] });
        },
      )
      .on(
        "postgres_changes",
        {
          event: "*",
          schema: "public",
          table: "water_intake",
          filter: `user_id=eq.${user.id}`,
        },
        () => {
          qc.invalidateQueries({ queryKey: ["water_history"] });
          qc.invalidateQueries({ queryKey: ["weekly_water"] });
          qc.invalidateQueries({ queryKey: ["water"] });
        },
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [user, qc]);

  const { data: weekly, isLoading: weeklyLoading } = useQuery({
    queryKey: ["weekly", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const start = new Date();
      start.setDate(start.getDate() - 6);
      const startStr = start.toISOString().slice(0, 10);
      const { data } = await supabase
        .from("food_entries")
        .select("data, calorias")
        .eq("user_id", user!.id)
        .gte("data", startStr);
      const days = Array.from({ length: 7 }, (_, i) => {
        const d = new Date();
        d.setDate(d.getDate() - (6 - i));
        const key = d.toISOString().slice(0, 10);
        const cal = (data ?? [])
          .filter((r) => r.data === key)
          .reduce((s, r) => s + Number(r.calorias), 0);
        return { dia: format(d, "EEE", { locale: dateLocale }).slice(0, 3), cal: Math.round(cal) };
      });
      return days;
    },
  });

  const { data: weeklyWater, isLoading: weeklyWaterLoading } = useQuery({
    queryKey: ["weekly_water", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const start = new Date();
      start.setDate(start.getDate() - 6);
      const startStr = start.toISOString().slice(0, 10);
      const { data } = await supabase
        .from("water_intake")
        .select("data, ml")
        .eq("user_id", user!.id)
        .gte("data", startStr);
      const days = Array.from({ length: 7 }, (_, i) => {
        const d = new Date();
        d.setDate(d.getDate() - (6 - i));
        const key = d.toISOString().slice(0, 10);
        const ml = (data ?? []).filter((r) => r.data === key).reduce((s, r) => s + Number(r.ml), 0);
        return { dia: format(d, "EEE", { locale: dateLocale }).slice(0, 3), ml: Math.round(ml) };
      });
      return days;
    },
  });

  const totalCal = (entries ?? []).reduce((s, e) => s + Number(e.calorias), 0);

  React.useEffect(() => {
    if (!open) {
      stopSpeech();
      setIsPlayingAudio(false);
    }
  }, [open]);

  const remover = async (id: string) => {
    stopSpeech();
    setIsPlayingAudio(false);
    await supabase.from("food_entries").delete().eq("id", id);
    qc.invalidateQueries();
    setOpen(null);
    toast.success(t("common.success"));
  };

  // Sessão ainda a carregar: a página inteira em skeleton (mesma estrutura),
  // nunca spin nem um diário vazio a piscar.
  if (authLoading) {
    return (
      <div className="space-y-6 select-none pb-8">
        <PageSkeleton label="A carregar o diário…">
          <div className="flex items-end justify-between gap-4 pt-1">
            <div className="min-w-0 space-y-2.5">
              <SkeletonBlock className="h-3 w-36 max-w-full rounded-full" tone="soft" />
              <SkeletonBlock className="h-9 w-32 rounded-xl" />
            </div>
            <SkeletonBlock className="h-10 w-24 rounded-full" tone="light" />
          </div>
        </PageSkeleton>
        <DiarioSummarySkeleton />
        <section className="space-y-3">
          <div className="flex items-center justify-between px-2">
            <SkeletonBlock className="h-3 w-32 rounded-full" tone="soft" />
            <SkeletonBlock className="h-6 w-16 rounded-full" tone="light" />
          </div>
          <DiarioMealsSkeleton />
        </section>
        <section className="space-y-3">
          <SkeletonBlock className="ml-2 h-3 w-28 rounded-full" tone="soft" />
          <div className="glass-card p-5">
            <DiarioChartSkeleton tone="green" label="A carregar o gráfico de calorias…" />
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="space-y-6 select-none pb-8">
      <header className="flex items-end justify-between gap-4 pt-1 animate-in fade-in slide-in-from-top-2 duration-500 [animation-fill-mode:backwards]">
        <div className="min-w-0">
          <p className="section-label capitalize">
            {format(new Date(), "EEEE, d MMMM", { locale: dateLocale })}
          </p>
          <h1 className="ios-large-title text-black mt-1">{t("nav.diary")}</h1>
        </div>
        <GlassButton
          asChild
          size="md"
          icon={<ArrowLeft className="size-4" />}
          iconPosition="start"
          className="shrink-0"
        >
          <Link to="/perfil">{t("profile.title")}</Link>
        </GlassButton>
      </header>

      {/* Main Focus: Daily Total — skeleton enquanto as entradas carregam */}
      {entriesLoading ? (
        <DiarioSummarySkeleton />
      ) : (
      <div className="glass-card p-6 text-center animate-in fade-in slide-in-from-bottom-3 duration-500 [animation-delay:60ms] [animation-fill-mode:backwards]">
        <p className="section-label">{t("home.todaySummary")}</p>
        <div className="text-[64px] leading-none font-extrabold tracking-tight text-black mt-3">
          {Math.round(totalCal)}
        </div>
        <p className="text-sm text-black/55 mt-2">
          {t("home.calories").toLowerCase()} (kcal)
        </p>

        <div className="h-px bg-black/[0.07] my-6" />

        <div className="grid grid-cols-3 w-full">
          {[
            {
              l: t("home.protein").slice(0, 4),
              v: entries?.reduce((s, e) => s + Number(e.prot), 0) ?? 0,
              color: "text-black",
            },
            {
              l: t("home.carbs").slice(0, 4),
              v: entries?.reduce((s, e) => s + Number(e.carbs), 0) ?? 0,
              color: "text-black",
            },
            {
              l: t("home.fats").slice(0, 4),
              v: entries?.reduce((s, e) => s + Number(e.gord), 0) ?? 0,
              color: "text-black",
            },
          ].map((m) => (
            <div key={m.l} className="mx-1 flex flex-col items-center gap-1 rounded-[20px] px-2 py-3 border border-white/70 bg-white/55 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] backdrop-blur-md transition-transform duration-300 hover:-translate-y-0.5">
              <div className="text-xs font-semibold uppercase tracking-wide text-black/55">
                {m.l}
              </div>
              <div className={`text-lg font-bold ${m.color}`}>{Math.round(m.v)}g</div>
            </div>
          ))}
        </div>
      </div>
      )}

      <section className="space-y-3 animate-in fade-in slide-in-from-bottom-3 duration-500 [animation-delay:120ms] [animation-fill-mode:backwards]">
        <div className="flex items-baseline justify-between px-2">
          <h2 className="section-label">{t("home.recentMeals")}</h2>
          {entriesLoading ? (
            <SkeletonBlock className="h-6 w-16 rounded-full" tone="light" />
          ) : (
            <span className="glass-pill px-3 py-1 text-xs font-semibold text-black/60">
              {entries?.length ?? 0} {entries?.length === 1 ? "ITEM" : "ITEMS"}
            </span>
          )}
        </div>

        {entriesLoading ? (
          <DiarioMealsSkeleton />
        ) : entries && entries.length > 0 ? (
          <div className="glass-card overflow-hidden">
            <div className="divide-y divide-black/[0.07]">
              {entries.map((e) => (
                <DiarioEntryCard key={e.id} entry={e} onOpen={setOpen} lang={lang} />
              ))}
            </div>
          </div>
        ) : (
          <div className="glass-card px-6 py-12 text-center flex flex-col items-center gap-3 animate-in fade-in zoom-in-95 duration-500">
            <div className="glass-pill flex size-12 items-center justify-center"><div className="size-2 rounded-full bg-primary/70 animate-pulse" /></div>
            <p className="text-sm text-black/55">{t("home.noMealsToday")}</p>
          </div>
        )}
      </section>

      <section className="space-y-3 animate-in fade-in slide-in-from-bottom-3 duration-500 [animation-delay:180ms] [animation-fill-mode:backwards]">
        <h2 className="section-label px-2">{t("home.calories")} (kcal)</h2>
        <div className="glass-card p-5">
          {weeklyLoading ? (
            <DiarioChartSkeleton tone="green" label="A carregar o gráfico de calorias…" />
          ) : (
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={weekly ?? []}>
                <CartesianGrid
                  strokeDasharray="4 4"
                  vertical={false}
                  stroke="rgba(0,0,0,0.08)"
                />
                <XAxis
                  dataKey="dia"
                  tick={{
                    fontSize: 11,
                    fill: "rgba(0,0,0,0.55)",
                    fontWeight: "600",
                  }}
                  axisLine={false}
                  tickLine={false}
                  dy={10}
                />
                <YAxis hide />
                <Tooltip
                  cursor={{ fill: "rgba(0,0,0,0.05)", radius: [8, 8, 8, 8] }}
                  contentStyle={{
                    backgroundColor: "rgba(255,255,255,0.82)",
                    backdropFilter: "blur(16px) saturate(150%)",
                    borderRadius: "16px",
                    border: "1px solid rgba(0,0,0,0.08)",
                    fontSize: "12px",
                    color: "#000000",
                    boxShadow: "0 12px 32px rgba(0,0,0,0.16)",
                  }}
                />
                <Bar
                  dataKey="cal"
                  animationDuration={700}
                  fill="var(--color-primary)"
                  radius={[7, 7, 7, 7]}
                  barSize={22}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          )}
        </div>
      </section>

      <section className="space-y-3 animate-in fade-in slide-in-from-bottom-3 duration-500 [animation-delay:240ms] [animation-fill-mode:backwards]">
        <h2 className="section-label px-2">{t("home.water")} (ml)</h2>
        <div className="glass-card p-5">
          {weeklyWaterLoading ? (
            <DiarioChartSkeleton tone="black" label="A carregar o gráfico de água…" />
          ) : (
          <div className="h-48">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={weeklyWater ?? []}>
                <CartesianGrid
                  strokeDasharray="4 4"
                  vertical={false}
                  stroke="rgba(0,0,0,0.08)"
                />
                <XAxis
                  dataKey="dia"
                  tick={{
                    fontSize: 11,
                    fill: "rgba(0,0,0,0.55)",
                    fontWeight: "600",
                  }}
                  axisLine={false}
                  tickLine={false}
                  dy={10}
                />
                <YAxis hide />
                <Tooltip
                  cursor={{ fill: "rgba(0,0,0,0.05)", radius: [8, 8, 8, 8] }}
                  contentStyle={{
                    backgroundColor: "rgba(255,255,255,0.82)",
                    backdropFilter: "blur(16px) saturate(150%)",
                    borderRadius: "16px",
                    border: "1px solid rgba(0,0,0,0.08)",
                    fontSize: "12px",
                    color: "#000000",
                    boxShadow: "0 12px 32px rgba(0,0,0,0.16)",
                  }}
                />
                <Bar
                  dataKey="ml"
                  animationDuration={700}
                  fill="#1a1a1a"
                  radius={[7, 7, 7, 7]}
                  barSize={22}
                />
              </BarChart>
            </ResponsiveContainer>
          </div>
          )}
        </div>
      </section>

      <Dialog
        open={!!open}
        onOpenChange={(v) => {
          if (!v) {
            stopSpeech();
            setIsPlayingAudio(false);
            setOpen(null);
          }
        }}
      >
        <DialogContent className="max-w-[calc(100vw-2rem)] sm:max-w-sm glass-strong shadow-[0_24px_64px_rgba(0,0,0,0.18)] rounded-[28px] p-6 text-black">
          <DialogTitle className="ios-title text-black pr-8">
            {open ? translateFoodName(open.nome, lang) : ""}
          </DialogTitle>
          <DialogDescription className="sr-only">{t("scanner.detectedFood")}</DialogDescription>
          {open && (
            <div className="space-y-5">
              <div className="overflow-hidden rounded-[20px] ring-1 ring-black/[0.07] shadow-[0_14px_32px_rgba(0,0,0,0.12)]">
                <FoodImage
                  src={open.foto_url}
                  alt={translateFoodName(open.nome, lang)}
                  className="w-full h-44 object-cover"
                />
              </div>

              {getFeedbackForEntry(open.id) && (
                <div className="rounded-[20px] border border-white/70 bg-white/55 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] backdrop-blur-md p-4 space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-sm font-semibold text-primary">
                      <Sparkles className="size-4 shrink-0" /> {t("home.tipOfDay")}
                    </div>
                    <GlassButton
                      size="sm"
                      onClick={() => speakFeedback(getFeedbackForEntry(open.id))}
                      icon={
                        isPlayingAudio ? (
                          <VolumeX className="size-3.5 animate-pulse text-destructive" />
                        ) : (
                          <Volume2 className="size-3.5" />
                        )
                      }
                      iconPosition="start"
                    >
                      {isPlayingAudio ? t("common.cancel") : "Audio"}
                    </GlassButton>
                  </div>
                  <p className="text-sm text-black/90 leading-relaxed">
                    {getFeedbackForEntry(open.id)}
                  </p>
                </div>
              )}

              <div className="flex items-center gap-3">
                <div className="h-px flex-1 bg-black/[0.07]" />
                <div className="section-label whitespace-nowrap">{t("home.todaySummary")}</div>
                <div className="h-px flex-1 bg-black/[0.07]" />
              </div>

              <div className="grid grid-cols-2 gap-3">
                {[
                  [t("home.calories"), Math.round(Number(open.calorias)), "kcal"],
                  [t("home.protein"), Math.round(Number(open.prot)), "g"],
                  [t("home.carbs"), Math.round(Number(open.carbs)), "g"],
                  [t("home.fats"), Math.round(Number(open.gord)), "g"],
                ].map(([k, v, u]) => (
                  <div
                    key={String(k)}
                    className="rounded-[20px] border border-white/70 bg-white/55 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] backdrop-blur-md p-4 text-center transition-transform duration-300 hover:-translate-y-0.5"
                  >
                    <div className="text-2xl font-bold text-black tracking-tight">
                      {v}
                      <span className="text-xs ml-1 font-medium text-black/55">{u}</span>
                    </div>
                    <div className="text-xs font-semibold uppercase tracking-wide text-black/55 mt-1">
                      {k}
                    </div>
                  </div>
                ))}
              </div>
              <div className="space-y-3">
                <p className="mx-auto w-fit rounded-full px-3.5 py-1.5 text-sm text-center text-black/60 border border-black/[0.06] bg-white/65 shadow-[inset_0_1px_0_rgba(255,255,255,0.8)]">
                  {open.porcoes} {t("scanner.portion")}
                </p>
                <GlassButton
                  material="tinted"
                  size="lg"
                  className="w-full bg-destructive text-white"
                  icon={<Trash2 className="size-4" />}
                  iconPosition="start"
                  onClick={() => remover(open.id)}
                >
                  {t("common.delete")}
                </GlassButton>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
