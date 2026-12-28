import { useEffect, useRef, useState } from "react";
import { AnimatePresence, motion } from "motion/react";
import { Check, ChevronDown, ChevronLeft, ChevronRight, Minus, Plus } from "lucide-react";
import { CountUp } from "@/components/count-up";
import { useTranslation } from "@/lib/strings";

interface WaterTrackerProps {
  currentMl: number;
  targetMl: number;
  onAdd: (ml: number) => void;
}

const PRESETS_ML = [50, 100, 150, 200, 250, 300, 500, 700, 750, 1000, 1500, 2000, 2500, 3000];
const MIN_ML = 1;
const MAX_ML = 10000;

function clampMl(value: number) {
  return Math.max(MIN_ML, Math.min(MAX_ML, Math.round(value)));
}

function parseLocaleNumber(raw: string): number | null {
  const normalized = raw.trim().replace(",", ".");
  if (!normalized) return null;
  const parsed = Number(normalized);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return parsed;
}

export function WaterTracker({ currentMl, targetMl, onAdd }: WaterTrackerProps) {
  const { formatDecimal, locale } = useTranslation();
  const [amountMl, setAmountMl] = useState(250);
  const [editing, setEditing] = useState(false);
  const [editUnit, setEditUnit] = useState<"ml" | "L">("ml");
  const [unitMenuOpen, setUnitMenuOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const editorWrapRef = useRef<HTMLDivElement>(null);

  // Mantém os 8 segmentos de progresso da água em AZUL (cada segmento = 1000ml / 1L)
  const currentSegments = Math.floor(currentMl / 1000);

  const unitLabels =
    locale === "en"
      ? { ml: "Milliliters", L: "Liters" }
      : locale === "fr"
        ? { ml: "Millilitres", L: "Litres" }
        : { ml: "Mililitros", L: "Litros" };

  useEffect(() => {
    if (!editing) return;
    const id = window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
    const onOutside = (e: PointerEvent) => {
      if (!editorWrapRef.current) return;
      if (!editorWrapRef.current.contains(e.target as Node)) {
        // Confirma o valor ao tocar fora, sem fechar por blur acidental interno
        const parsed = parseLocaleNumber(draft);
        if (parsed != null) {
          setAmountMl(clampMl(editUnit === "L" ? parsed * 1000 : parsed));
        }
        setUnitMenuOpen(false);
        setEditing(false);
      }
    };
    document.addEventListener("pointerdown", onOutside, true);
    return () => {
      window.cancelAnimationFrame(id);
      document.removeEventListener("pointerdown", onOutside, true);
    };
  }, [editing, draft, editUnit]);

  const stepAmount = (dir: "left" | "right") => {
    setAmountMl((prev) => {
      if (dir === "left") {
        for (let i = PRESETS_ML.length - 1; i >= 0; i -= 1) {
          if (PRESETS_ML[i] < prev) return PRESETS_ML[i];
        }
        return PRESETS_ML[PRESETS_ML.length - 1];
      }
      for (let i = 0; i < PRESETS_ML.length; i += 1) {
        if (PRESETS_ML[i] > prev) return PRESETS_ML[i];
      }
      return PRESETS_ML[0];
    });
  };

  const openEditor = () => {
    if (amountMl >= 1000 && amountMl % 100 === 0) {
      setEditUnit("L");
      const liters = amountMl / 1000;
      setDraft(Number.isInteger(liters) ? String(liters) : formatDecimal(liters, 1));
    } else {
      setEditUnit("ml");
      setDraft(String(amountMl));
    }
    setUnitMenuOpen(false);
    setEditing(true);
  };

  const selectEditUnit = (nextUnit: "ml" | "L") => {
    setUnitMenuOpen(false);
    if (nextUnit === editUnit) {
      window.requestAnimationFrame(() => inputRef.current?.focus());
      return;
    }
    const parsed = parseLocaleNumber(draft);
    if (nextUnit === "L") {
      const ml = parsed != null ? parsed : amountMl;
      const liters = Math.max(0.05, ml / 1000);
      setEditUnit("L");
      setDraft(
        Number.isInteger(liters)
          ? String(liters)
          : formatDecimal(liters, liters < 1 ? 2 : 1).replace(/([.,]\d)0$/, "$1"),
      );
    } else {
      const ml = parsed != null ? Math.round(parsed * 1000) : amountMl;
      setEditUnit("ml");
      setDraft(String(clampMl(ml)));
    }
    window.requestAnimationFrame(() => {
      inputRef.current?.focus();
      inputRef.current?.select();
    });
  };

  const commitEditor = () => {
    const parsed = parseLocaleNumber(draft);
    if (parsed != null) {
      const nextMl = editUnit === "L" ? parsed * 1000 : parsed;
      setAmountMl(clampMl(nextMl));
    }
    setUnitMenuOpen(false);
    setEditing(false);
  };

  const cancelEditor = () => {
    setUnitMenuOpen(false);
    setEditing(false);
  };

  const displayAmount = () => {
    if (amountMl >= 1000) {
      const liters = amountMl / 1000;
      const isWhole = amountMl % 1000 === 0;
      const isTenth = amountMl % 100 === 0;
      const formatted = isWhole
        ? String(liters)
        : isTenth
          ? formatDecimal(liters, 1)
          : formatDecimal(liters, 2).replace(/0$/, "");
      return `${formatted} L`;
    }
    return `${amountMl} ml`;
  };

  return (
    <div className="flex flex-col items-center gap-3 py-2">
      {/* Seletor de quantidade: cabe sempre dentro da largura do semicírculo (<= 244px) */}
      <div
        ref={editorWrapRef}
        className="relative flex w-full max-w-[244px] items-center justify-center gap-2"
      >
        <AnimatePresence mode="wait" initial={false}>
          {editing ? (
            <motion.div
              key="water-editor"
              initial={{ opacity: 0, scaleX: 0.72 }}
              animate={{ opacity: 1, scaleX: 1 }}
              exit={{ opacity: 0, scaleX: 0.72 }}
              transition={{ duration: 0.2, ease: [0.22, 1, 0.36, 1] }}
              className="relative flex w-full items-center gap-1.5 rounded-full bg-primary px-2 py-1 text-[#0e1600] shadow-[0_6px_18px_rgba(174,255,0,0.38)] ring-2 ring-[#0e1600]/12"
            >
              {/* Campo 1: valor numérico */}
              <input
                ref={inputRef}
                type="text"
                inputMode="decimal"
                value={draft}
                onChange={(e) => setDraft(e.target.value.replace(/[^0-9.,]/g, ""))}
                onKeyDown={(e) => {
                  if (e.key === "Enter") {
                    e.preventDefault();
                    commitEditor();
                  } else if (e.key === "Escape") {
                    e.preventDefault();
                    cancelEditor();
                  }
                }}
                aria-label={editUnit === "L" ? "L" : "ml"}
                className="min-w-0 flex-1 rounded-full bg-white/90 px-3 py-1 text-center text-[12px] font-black tabular-nums text-[#0e1600] outline-none placeholder:text-[#0e1600]/40"
              />

              {/* Campo 2: seletor ml / L com menu nativo do app */}
              <div className="relative shrink-0">
                <button
                  type="button"
                  onClick={() => setUnitMenuOpen((v) => !v)}
                  aria-haspopup="listbox"
                  aria-expanded={unitMenuOpen}
                  className="flex items-center gap-0.5 rounded-full bg-[#0e1600]/12 px-2.5 py-1 text-[11px] font-black text-[#0e1600] transition hover:bg-[#0e1600]/20 active:scale-95"
                >
                  <span>{editUnit}</span>
                  <ChevronDown
                    className={`size-3 transition-transform duration-150 ${unitMenuOpen ? "rotate-180" : ""}`}
                    strokeWidth={3}
                  />
                </button>

                <AnimatePresence>
                  {unitMenuOpen && (
                    <motion.div
                      role="listbox"
                      initial={{ opacity: 0, y: -4, scale: 0.94 }}
                      animate={{ opacity: 1, y: 0, scale: 1 }}
                      exit={{ opacity: 0, y: -4, scale: 0.94 }}
                      transition={{ duration: 0.14, ease: [0.22, 1, 0.36, 1] }}
                      className="absolute right-0 top-[calc(100%+6px)] z-50 min-w-[116px] overflow-hidden rounded-2xl border border-black/[0.08] bg-white p-1 shadow-[0_14px_34px_rgba(0,0,0,0.16)]"
                    >
                      {(["ml", "L"] as const).map((unit) => {
                        const selected = editUnit === unit;
                        return (
                          <button
                            key={unit}
                            type="button"
                            role="option"
                            aria-selected={selected}
                            onClick={() => selectEditUnit(unit)}
                            className={`flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-[12px] font-bold transition ${
                              selected
                                ? "bg-primary text-[#0e1600]"
                                : "text-black/75 hover:bg-black/[0.05]"
                            }`}
                          >
                            <span>
                              {unit}
                              <span className="ml-1 text-[10px] font-semibold opacity-60">
                                {unitLabels[unit]}
                              </span>
                            </span>
                            {selected && <Check className="size-3.5 shrink-0" strokeWidth={3} />}
                          </button>
                        );
                      })}
                    </motion.div>
                  )}
                </AnimatePresence>
              </div>

              {/* Confirmar */}
              <button
                type="button"
                onClick={commitEditor}
                aria-label="OK"
                className="flex size-7 shrink-0 items-center justify-center rounded-full bg-[#0e1600] text-[#aeff00] transition active:scale-90"
              >
                <Check className="size-3.5" strokeWidth={3} />
              </button>
            </motion.div>
          ) : (
            <motion.div
              key="water-stepper"
              initial={{ opacity: 0, scaleX: 0.92 }}
              animate={{ opacity: 1, scaleX: 1 }}
              exit={{ opacity: 0, scaleX: 0.92 }}
              transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="flex items-center justify-center gap-2.5"
            >
              <button
                type="button"
                onClick={() => stepAmount("left")}
                aria-label="−"
                className="flex size-8 items-center justify-center rounded-full text-muted-foreground/55 transition hover:bg-black/[0.05] hover:text-foreground active:scale-90"
              >
                <ChevronLeft className="size-4" strokeWidth={3} />
              </button>

              <button
                type="button"
                onClick={openEditor}
                aria-label={displayAmount()}
                className="flex min-w-[104px] items-center justify-center rounded-full bg-primary px-5 py-1.5 text-[#0e1600] shadow-[0_6px_18px_rgba(174,255,0,0.34)] transition-transform hover:brightness-95 active:scale-95"
              >
                <span className="text-[11px] font-black tracking-wider tabular-nums">
                  {displayAmount()}
                </span>
              </button>

              <button
                type="button"
                onClick={() => stepAmount("right")}
                aria-label="+"
                className="flex size-8 items-center justify-center rounded-full text-muted-foreground/55 transition hover:bg-black/[0.05] hover:text-foreground active:scale-90"
              >
                <ChevronRight className="size-4" strokeWidth={3} />
              </button>
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      {/* Control Bar - Each segment = 1 Liter (BLUE water segments) */}
      <div className="flex w-full items-center gap-4 px-4">
        <button
          type="button"
          onClick={() => onAdd(-amountMl)}
          aria-label={`-${displayAmount()}`}
          className="p-1 text-muted-foreground/40 transition-[transform,color] hover:text-foreground active:scale-75"
        >
          <Minus className="size-5" strokeWidth={4} />
        </button>

        <div className="flex h-3 flex-1 items-center justify-center gap-1.5">
          {Array.from({ length: 8 }).map((_, i) => (
            <div
              key={i}
              className={`h-full w-2 rounded-full transition-[background-color,box-shadow] duration-700 ${
                i < currentSegments
                  ? "bg-water shadow-[0_2px_8px_var(--color-water-soft)]"
                  : "bg-secondary"
              }`}
            />
          ))}
        </div>

        <button
          type="button"
          onClick={() => onAdd(amountMl)}
          aria-label={`+${displayAmount()}`}
          className="p-1 text-muted-foreground/40 transition-[transform,color] hover:text-foreground active:scale-75"
        >
          <Plus className="size-5" strokeWidth={4} />
        </button>
      </div>

      <span className="text-[11px] font-semibold tabular-nums text-black/50">
        <CountUp value={currentMl / 1000} decimals={1} /> L / {formatDecimal(targetMl / 1000, 1)}{" "}
        L
      </span>
    </div>
  );
}
