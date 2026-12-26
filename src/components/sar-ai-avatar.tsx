import { memo } from "react";
import { MASCOTE_AVATAR } from "@/lib/brand-assets";

// Avatar dos agentes IA/chat: mascote oficial Sar Scan.
interface SarAiAvatarProps {
  size?: "xs" | "sm" | "md" | "lg" | "xl" | "2xl" | number;
  className?: string;
  isThinking?: boolean;
  withAura?: boolean;
  withGlow?: boolean;
}
export const SarAiAvatar = memo(function SarAiAvatar({ size="md", className="", isThinking=false, withAura=true }: SarAiAvatarProps) {
  const dim = typeof size==="number" ? size : size==="xs"?28:size==="sm"?36:size==="md"?48:size==="lg"?64:size==="xl"?88:120;
  return (
    <div className={`relative inline-flex shrink-0 select-none ${className}`} style={{width:dim,height:dim}} aria-label="Mascote Sar IA">
      {withAura && <div className={`absolute inset-0 -z-10 rounded-[30%] blur-md transition-transform duration-700 ${isThinking?"scale-125 animate-pulse bg-emerald-400/50":"scale-110 bg-emerald-400/25"}`} />}
      <img src={MASCOTE_AVATAR} alt="" draggable={false} className={`h-full w-full rounded-[30%] object-cover object-top ring-1 ring-emerald-300/50 ${isThinking?"animate-pulse":""}`} />
    </div>
  );
});
