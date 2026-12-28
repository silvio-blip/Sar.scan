import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { AnimatePresence, motion } from "motion/react";
import { CalendarDays, Clock } from "lucide-react";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { GlassDateReel } from "@/components/liquid-glass/glass-date-reel";
import { useTranslation } from "@/lib/strings";
import { cn } from "@/lib/utils";

// Seletor próprio de data/hora em Liquid Glass — nunca o seletor nativo do
// navegador. O gatilho mostra o valor; tocar abre um painel de vidro animado
// com as rodas do GlassDateReel (arrastar, flick e toque giram a roda).
// O valor só muda ao confirmar; cancelar/fora/Esc descarta o rascunho.
// Formatos guardados iguais aos inputs nativos que substitui:
//   hora: "HH:MM"   data: "YYYY-MM-DD" ("" = sem data)

const LOCALES: Record<string, string> = { pt: "pt-PT", en: "en-US", fr: "fr-FR" };

function todayISO() {
  const now = new Date();
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

export function formatGlassDate(value: string, lang: string) {
  const [y, m, d] = value.split("-").map(Number);
  if (!y || !m || !d) return value;
  return new Intl.DateTimeFormat(LOCALES[lang] ?? lang, {
    day: "numeric",
    month: "short",
    year: "numeric",
  }).format(new Date(y, m - 1, d));
}

interface PickerSheetProps {
  open: boolean;
  mode: "date" | "time";
  title: string;
  draft: string;
  onDraftChange: (value: string) => void;
  onConfirm: () => void;
  onCancel: () => void;
  /** Só data opcional: mostra "Limpar" e confirma com "". */
  onClear?: () => void;
}

function PickerSheet({ open, mode, title, draft, onDraftChange, onConfirm, onCancel, onClear }: PickerSheetProps) {
  const { t, lang } = useTranslation();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onCancel();
    };
    document.addEventListener("keydown", onKey);
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prevOverflow;
    };
  }, [open, onCancel]);

  const year = new Date().getFullYear();
  // Prazo antigo guardado continua selecionável: a roda começa nele se for anterior.
  const minYear = Math.min(year - 1, Number(draft.slice(0, 4)) || year);
  const preview = mode === "date" ? formatGlassDate(draft, lang) : draft;

  return createPortal(
    <AnimatePresence>
      {open && (
        <motion.div
          className="fixed inset-0 z-[38] flex items-end justify-center p-4 pb-[calc(var(--main-padding-bottom,92px)+var(--safe-bottom,0px)+12px)] sm:items-center"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.18 }}
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <button
            type="button"
            aria-label={t("common.cancel")}
            onClick={onCancel}
            className="absolute inset-0 touch-none overscroll-none bg-black/25"
          />
          <motion.div
            initial={{ opacity: 0, y: 44, scale: 0.94 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 32, scale: 0.96 }}
            transition={{ type: "spring", stiffness: 540, damping: 38, mass: 0.9 }}
            className="glass-card modal-opaque-surface relative w-full max-w-sm overflow-hidden px-5 pb-5 pt-5 text-neutral-900"
          >
            <div className="text-center">
              <div className="section-label">{title}</div>
              <div className="mt-1 text-[28px] font-bold leading-tight tracking-tight tabular-nums">
                {preview}
              </div>
            </div>

            {/* Rodas de vidro: dia/mês/ano ou hora/minuto, sem WebGL pesado */}
            <div className="mt-2 flex justify-center overflow-hidden">
              <GlassDateReel
                mode={mode}
                value={draft}
                onValueChange={(next: unknown) => {
                  if (typeof next === "string" && next) onDraftChange(next);
                }}
                hourCycle={24}
                locale={LOCALES[lang] ?? lang}
                min={mode === "date" ? `${minYear}-01-01` : undefined}
                max={mode === "date" ? `${year + 10}-12-31` : undefined}
                aria-label={title}
              />
            </div>

            <div className="mt-4 flex items-center gap-2.5">
              {onClear && (
                <GlassButton
                  size="lg"
                  onClick={onClear}
                  className="flex-1 text-[15px] text-destructive"
                  style={{ height: 50 }}
                >
                  {t("common.delete")}
                </GlassButton>
              )}
              <GlassButton
                size="lg"
                onClick={onCancel}
                className="flex-1 text-[15px] text-black"
                style={{ height: 50 }}
              >
                {t("common.cancel")}
              </GlassButton>
              <GlassButton
                material="tinted"
                size="lg"
                onClick={onConfirm}
                className="flex-1 bg-primary text-[15px] text-primary-foreground"
                style={{ height: 50 }}
              >
                {t("common.confirm")}
              </GlassButton>
            </div>
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>,
    document.body,
  );
}

export interface GlassTimeFieldProps {
  /** "HH:MM" */
  value: string;
  onValueChange: (value: string) => void;
  label?: string;
  className?: string;
}

/** Gatilho de hora (ícone + HH:MM) que abre o painel de vidro. */
export function GlassTimeField({ value, onValueChange, label, className }: GlassTimeFieldProps) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const title = label ?? t("waterReminder.scheduledTimes");

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={`${title}: ${value}`}
        onClick={() => {
          setDraft(value || "10:00");
          setOpen(true);
        }}
        className={cn("pressable flex items-center gap-2.5 text-black", className)}
      >
        <Clock className="size-5 shrink-0 text-black/55" />
        <span className="text-base font-semibold tabular-nums">{value}</span>
      </button>
      <PickerSheet
        open={open}
        mode="time"
        title={title}
        draft={draft}
        onDraftChange={setDraft}
        onCancel={() => setOpen(false)}
        onConfirm={() => {
          onValueChange(draft);
          setOpen(false);
        }}
      />
    </>
  );
}

export interface GlassDateFieldProps {
  /** "YYYY-MM-DD" ou "" */
  value: string;
  onValueChange: (value: string) => void;
  label?: string;
  placeholder?: string;
  /** Mostra "Limpar" no painel para voltar a "" (data opcional). */
  clearable?: boolean;
  className?: string;
}

/** Campo de data com aspeto de input de vidro; abre o painel de rodas. */
export function GlassDateField({
  value,
  onValueChange,
  label,
  placeholder,
  clearable,
  className,
}: GlassDateFieldProps) {
  const { t, lang } = useTranslation();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value || todayISO());
  const title = label ?? placeholder ?? t("common.optional");

  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-label={value ? `${title}: ${formatGlassDate(value, lang)}` : title}
        onClick={() => {
          setDraft(value || todayISO());
          setOpen(true);
        }}
        className={cn(
          "pressable flex h-14 w-full items-center justify-between gap-3 rounded-2xl border border-black/[0.08] bg-white/70 px-4 text-left",
          className,
        )}
      >
        <span
          className={cn(
            "min-w-0 truncate text-base font-medium tabular-nums",
            value ? "text-black" : "text-black/40",
          )}
        >
          {value ? formatGlassDate(value, lang) : (placeholder ?? title)}
        </span>
        <CalendarDays className="size-5 shrink-0 text-black/45" />
      </button>
      <PickerSheet
        open={open}
        mode="date"
        title={title}
        draft={draft}
        onDraftChange={setDraft}
        onCancel={() => setOpen(false)}
        onClear={
          clearable && value
            ? () => {
                onValueChange("");
                setOpen(false);
              }
            : undefined
        }
        onConfirm={() => {
          onValueChange(draft);
          setOpen(false);
        }}
      />
    </>
  );
}
