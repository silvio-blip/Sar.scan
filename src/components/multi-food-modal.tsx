import { GlassGrowModal, ModalSlideConfirm } from "@/components/glass-grow-modal";
import { Button } from "@/components/ui/button";
import {
  Plus,
  Minus,
  X,
  Loader2,
  Flame,
  Wheat,
  Beef,
  Droplet,
  Sparkles,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useState, useEffect } from "react";
import { speakText, stopSpeech } from "@/lib/tts";
import { FoodImage } from "@/components/food-image";
import { useTranslation } from "@/lib/strings";
import { SarAiAvatar } from "@/components/sar-ai-avatar";

export type ScannedFood = {
  nome: string;
  quantidade: string;
  cal: number;
  carb: number;
  prot: number;
  gord: number;
  foto_url?: string | null;
};

type Props = {
  items: ScannedFood[] | null;
  photo?: string | null;
  feedbackMeta?: string | null;
  calibratedByHand?: boolean;
  onClose: () => void;
  onConfirm: (items: (ScannedFood & { porcoes: number })[]) => Promise<void> | void;
};

export function MultiFoodModal({
  items,
  photo,
  feedbackMeta,
  calibratedByHand,
  onClose,
  onConfirm,
}: Props) {
  const { t, lang, translateFoodName } = useTranslation();
  const [list, setList] = useState<(ScannedFood & { porcoes: number })[]>(() => items?.map((i) => ({ ...i, porcoes: 1 })) ?? []);
  const [busy, setBusy] = useState(false);
  const [isPlayingAudio, setIsPlayingAudio] = useState(false);

  const nutrientBlocks = [
    {
      key: "cal",
      label: t("home.calories"),
      unit: " kcal",
      Icon: Flame,
      color: "text-orange-400",
    },
    { key: "carb", label: t("home.carbs"), unit: "g", Icon: Wheat, color: "text-amber-400" },
    { key: "prot", label: t("home.protein"), unit: "g", Icon: Beef, color: "text-rose-400" },
    { key: "gord", label: t("home.fats"), unit: "g", Icon: Droplet, color: "text-sky-400" },
  ] as const;

  useEffect(() => {
    if (items) setList(items.map((i) => ({ ...i, porcoes: 1 })));
    return () => {
      stopSpeech();
      setIsPlayingAudio(false);
    };
  }, [items]);

  useEffect(() => {
    return () => {
      stopSpeech();
    };
  }, []);

  // Limpeza final, depois da animação de fechar do vidro.
  const handleClose = () => {
    stopSpeech();
    setIsPlayingAudio(false);
    onClose();
  };

  const speakFeedback = async () => {
    if (!feedbackMeta) return;

    if (isPlayingAudio) {
      await stopSpeech();
      setIsPlayingAudio(false);
      return;
    }

    setIsPlayingAudio(true);
    await speakText(feedbackMeta, () => setIsPlayingAudio(false));
  };

  const setPorc = (idx: number, v: number) => {
    setList((prev) => prev.map((it, i) => (i === idx ? { ...it, porcoes: Math.max(0.5, v) } : it)));
  };
  const remove = (idx: number) => setList((prev) => prev.filter((_, i) => i !== idx));

  const negativeFeedback =
    !!feedbackMeta &&
    /nenhum alimento|não foi detectado|nao foi detectado|no food|not detected|aucun aliment/i.test(
      feedbackMeta,
    );
  const shownFeedback =
    list.length > 0 && negativeFeedback
      ? `${t("scanner.recentScans")}: ${list.map((i) => translateFoodName(i.nome, lang)).join(", ")}.`
      : feedbackMeta;

  const total = list.reduce(
    (a, i) => ({
      cal: a.cal + i.cal * i.porcoes,
      carb: a.carb + i.carb * i.porcoes,
      prot: a.prot + i.prot * i.porcoes,
      gord: a.gord + i.gord * i.porcoes,
    }),
    { cal: 0, carb: 0, prot: 0, gord: 0 },
  );

  const handle = async () => {
    setBusy(true);
    try {
      await stopSpeech();
      await onConfirm(list);
    } finally {
      setBusy(false);
    }
  };

  // Abre em vidro líquido (grow da biblioteca, a partir do centro — vem do
  // scan, sem card clicado) e fecha encolhendo; assentado é vidro CSS.
  return (
    <GlassGrowModal
      variant="food"
      open={!!items}
      onClose={handleClose}
      onRequestClose={() => {
        stopSpeech();
        setIsPlayingAudio(false);
      }}
      ariaLabel={t("scanner.recentScans")}
      closeLabel={t("common.close")}
      showClose={false}
      panelClassName="max-w-sm rounded-[32px]"
      contentClassName="bg-white text-zinc-900 max-h-[min(88dvh,calc(100dvh-9rem))] overflow-x-hidden overflow-y-auto no-scrollbar rounded-[32px] shadow-[0_28px_70px_rgba(0,0,0,0.28)]"
    >
      {(requestClose) => (
        <div className="p-4 sm:p-5 space-y-4">
          {/* Arrastar para baixo fecha (tamanho antigo responsivo, topo
              sempre dentro da tela — nunca maior que o ecrã). */}
          <div
            aria-label="Arrastar para fechar"
            className="-mt-1 mb-1 flex h-6 w-full cursor-grab touch-none items-center justify-center active:cursor-grabbing"
            onPointerDown={(e) => {
              const startY = e.clientY;
              const move = (ev: PointerEvent) => {
                if (ev.clientY - startY > 70) {
                  window.removeEventListener("pointermove", move);
                  window.removeEventListener("pointerup", up);
                  requestClose();
                }
              };
              const up = () => {
                window.removeEventListener("pointermove", move);
                window.removeEventListener("pointerup", up);
              };
              window.addEventListener("pointermove", move);
              window.addEventListener("pointerup", up);
            }}
          >
            <span className="h-1.5 w-12 rounded-full bg-black/20" />
          </div>
          <div className="flex items-center justify-between pr-10">
            <h2 className="font-display text-lg sm:text-xl flex items-center gap-2">
              <span className="size-2 rounded-full bg-sage" /> {t("scanner.recentScans")}
            </h2>
            {calibratedByHand && (
              <span className="text-[10px] font-bold tracking-wider uppercase bg-[#aeff00]/25 text-[#2f4a00] border border-[#aeff00]/50 px-2.5 py-1 rounded-full flex items-center gap-1 shadow-sm">
                🖐️ {t("calibration.profileActive")}
              </span>
            )}
          </div>
          {items && items.length > 0 && (
            <div className="flex flex-wrap gap-1.5" aria-label={t("scanner.detected")}>
              {items.map((it, idx) => (
                <span key={idx} className="rounded-full bg-[#aeff00]/20 px-2.5 py-1 text-[11px] font-bold text-zinc-900">
                  {translateFoodName(it.nome, lang)}{it.quantidade ? ` · ${it.quantidade}` : ""}
                </span>
              ))}
            </div>
          )}
          <p className="sr-only">{t("scanner.calibrateHandDesc")}</p>

          {photo && (
            <div className="relative rounded-2xl overflow-hidden">
              <img src={photo} alt="scan" decoding="async" className="w-full h-36 object-cover" />
              <div className="absolute inset-0 bg-gradient-to-t from-background/85 to-transparent" />
            </div>
          )}

          {shownFeedback && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-xs font-bold text-primary tracking-wide uppercase">
                  <SarAiAvatar size={24} className="shrink-0" /> {t("scanner.detected")}
                </div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={speakFeedback}
                  className="glass-pill glass-refract pressable h-7 px-2.5 rounded-full border-0 text-xs gap-1.5 hover:bg-transparent text-primary"
                  title={isPlayingAudio ? t("diario.stopAudio") : t("diario.speakNutrients")}
                >
                  {isPlayingAudio ? (
                    <>
                      <VolumeX className="size-3.5 animate-pulse text-destructive" />{" "}
                      {t("diario.stopAudio")}
                    </>
                  ) : (
                    <>
                      <Volume2 className="size-3.5" /> {t("diario.speakNutrients")}
                    </>
                  )}
                </Button>
              </div>
              <p className="text-[13px] text-zinc-800 leading-relaxed font-medium">
                {shownFeedback}
              </p>
            </div>
          )}

          <div className="space-y-4">
            {list.map((it, idx) => (
              <div key={idx} className="space-y-3 border-t border-zinc-900/[0.07] pt-4 first:border-t-0 first:pt-0">
                <div className="flex gap-3 items-center">
                  <FoodImage
                    src={it.foto_url}
                    alt={it.nome}
                    eager
                    priority
                    className="size-14 sm:size-16 rounded-2xl shrink-0"
                  />
                  <div className="flex-1 min-w-0">
                    <div className="font-semibold text-sm leading-tight truncate">
                      {translateFoodName(it.nome, lang)}
                    </div>
                    <div className="text-[11px] text-muted-foreground">{it.quantidade}</div>
                  </div>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8 rounded-full"
                    onClick={() => remove(idx)}
                  >
                    <X className="size-4" />
                  </Button>
                </div>

                <div className="grid grid-cols-4 divide-x divide-zinc-900/[0.07]">
                  {nutrientBlocks.map(({ key, label, unit, Icon, color }) => {
                    const v = (it as Record<string, unknown>)[key] as number;
                    return (
                      <div
                        key={key}
                        className="px-1 py-1 text-center"
                      >
                        <Icon className={`size-3 mx-auto mb-0.5 ${color}`} />
                        <div className="text-xs sm:text-sm font-bold">
                          {Math.round(v * it.porcoes)}
                          {unit}
                        </div>
                        <div className="text-[9px] sm:text-[10px] text-zinc-500 uppercase tracking-tight whitespace-nowrap mt-0.5">
                          {label}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex items-center justify-between border-y border-zinc-900/[0.07] py-1">
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8 rounded-xl"
                    onClick={() => setPorc(idx, it.porcoes - 0.5)}
                  >
                    <Minus className="size-3" />
                  </Button>
                  <span className="text-xs font-semibold tracking-[0.16em] uppercase">
                    {it.porcoes}× {t("scanner.portion")}
                  </span>
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-8 rounded-xl"
                    onClick={() => setPorc(idx, it.porcoes + 0.5)}
                  >
                    <Plus className="size-3" />
                  </Button>
                </div>
              </div>
            ))}
          </div>

          <div className="border-t border-zinc-900/[0.08] pt-3">
            <div className="text-[10px] text-muted-foreground uppercase tracking-[0.22em] mb-2 text-center">
              {t("diario.mealDetails")}
            </div>
            <div className="grid grid-cols-4 divide-x divide-zinc-900/[0.07] text-center">
              {nutrientBlocks.map(({ key, label, unit, Icon, color }) => {
                const v = (total as Record<string, number>)[key];
                return (
                  <div key={key}>
                    <Icon className={`size-4 mx-auto mb-1 ${color}`} />
                    <div className="font-bold text-sm sm:text-base text-foreground">
                      {Math.round(v)}
                      {unit}
                    </div>
                    <div className="text-[9px] sm:text-[10px] text-zinc-500 uppercase tracking-tight whitespace-nowrap">
                      {label}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <ModalSlideConfirm label={t("scanner.adjust")} pendingLabel={t("common.loading")} successLabel={t("common.success")} disabled={busy || list.length === 0} onConfirm={handle} cancelLabel={t("common.cancel")} onCancel={requestClose} />
        </div>
      )}
    </GlassGrowModal>
  );
}
