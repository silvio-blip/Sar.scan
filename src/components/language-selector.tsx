import React from "react";
import { useTranslation, SUPPORTED_LANGUAGES, type Language } from "@/lib/strings";
import { GlassTabs } from "@/components/liquid-glass/glass-tabs";

interface LanguageSelectorProps {
  variant?: "compact" | "full" | "dropdown" | "pills";
  showGlobe?: boolean;
  className?: string;
}

export function LanguageSelector({
  variant = "pills",
  showGlobe = false,
  className = "",
}: LanguageSelectorProps) {
  const { lang, setLanguage } = useTranslation();

  if (variant === "compact" || variant === "pills") {
    return (
      <GlassTabs
        surface="liquid"
        aria-label="Idioma"
        size={variant === "compact" ? "sm" : "md"}
        className={className}
        value={lang}
        onValueChange={(value) => setLanguage(value as Language)}
        options={SUPPORTED_LANGUAGES.map((item) => {
          const langId = item.id || item.code;
          return { value: langId, label: (<span className="flex items-center gap-1.5" title={item.label}><span>{item.flag}</span><span>{variant === "compact" ? (langId || "").toUpperCase() : item.label}</span></span>) };
        })}
      />
    );
  }

  if (variant === "full") {
    return (
      <div className={`grid grid-cols-3 gap-2 w-full ${className}`}>
        {SUPPORTED_LANGUAGES.map((item) => {
          const langId = item.id || item.code;
          const active = lang === langId;
          return (
            <button
              key={langId}
              type="button"
              onClick={() => setLanguage(langId)}
              className={`flex flex-col items-center justify-center p-3 rounded-2xl border transition-all duration-200 ${
                active
                  ? "bg-primary/10 border-primary text-primary ring-2 ring-primary/20 shadow-sm"
                  : "bg-secondary/40 border-border/50 text-foreground hover:bg-secondary/70"
              }`}
            >
              <span className="text-xl mb-1">{item.flag}</span>
              <span className="text-xs font-black tracking-tight">{item.label}</span>
              <span className="text-[9px] uppercase font-bold text-muted-foreground mt-0.5">
                {(langId || "").toUpperCase()}
              </span>
            </button>
          );
        })}
      </div>
    );
  }

  return null;
}
