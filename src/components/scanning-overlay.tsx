import { useEffect } from "react";
import { motion } from "motion/react";
import { DotMatrixLoader } from "@/components/dot-matrix-loader";

export function ScanningOverlay({ photo, onCancel }: { photo: string; onCancel?: () => void }) {
  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape" && onCancel) onCancel();
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [onCancel]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-[#060708]/94 px-6 backdrop-blur-xl animate-in fade-in duration-200">
      <div className="flex w-full max-w-sm flex-col items-center gap-7">
        <div className="relative aspect-square w-full overflow-hidden rounded-[38px] bg-[#0b0c0d] shadow-[0_32px_90px_rgba(0,0,0,0.72),inset_0_0_0_1px_rgba(255,255,255,0.12)]">
          <img
            src={photo}
            alt="scan"
            className="absolute inset-0 h-full w-full scale-[1.03] object-cover brightness-[0.72] contrast-[1.08]"
          />

          {/* Onda cromática de matriz de pontos a varrer diretamente sobre a foto */}
          <div className="absolute inset-0 z-10 mix-blend-screen">
            <DotMatrixLoader overlay speed={1.35} cols={46} />
          </div>

          {/* Vinheta suave escura nas bordas para profundidade de lente */}
          <div
            aria-hidden
            className="pointer-events-none absolute inset-0 z-20"
            style={{
              background:
                "radial-gradient(circle at 50% 50%, transparent 42%, rgba(0,0,0,0.62) 100%)",
            }}
          />

          {/* Cantos luminosos pulsando discretamente */}
          <motion.div
            aria-hidden
            animate={{ opacity: [0.55, 1, 0.55], scale: [1, 0.985, 1] }}
            transition={{ duration: 2.2, repeat: Infinity, ease: "easeInOut" }}
            className="pointer-events-none absolute inset-5 z-30"
          >
            <div className="absolute top-0 left-0 size-9 rounded-tl-[20px] border-t-2 border-l-2 border-white/90" />
            <div className="absolute top-0 right-0 size-9 rounded-tr-[20px] border-t-2 border-r-2 border-white/90" />
            <div className="absolute bottom-0 left-0 size-9 rounded-bl-[20px] border-b-2 border-l-2 border-white/90" />
            <div className="absolute bottom-0 right-0 size-9 rounded-br-[20px] border-b-2 border-r-2 border-white/90" />
          </motion.div>
        </div>

        <div className="flex flex-col items-center gap-2 text-center">
          <p className="text-[11px] font-bold tracking-[0.26em] text-white/70 uppercase">
            A identificar nutrientes
          </p>
          <div className="flex items-center gap-1.5">
            {[0, 1, 2].map((i) => (
              <motion.span
                key={i}
                className="size-1.5 rounded-full bg-white/80"
                animate={{ opacity: [0.25, 1, 0.25], scale: [0.85, 1.25, 0.85] }}
                transition={{ duration: 1.2, repeat: Infinity, delay: i * 0.18, ease: "easeInOut" }}
              />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
