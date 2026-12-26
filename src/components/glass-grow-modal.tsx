import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

export type GlassGrowOrigin = {
  left: number;
  top: number;
  width: number;
  height: number;
} | null;

const GlassGrowSettledContext = createContext(true);
export function useGlassGrowSettled(): boolean {
  return useContext(GlassGrowSettledContext);
}

type Props = {
  open: boolean;
  onClose: () => void;
  onRequestClose?: () => void;
  origin?: GlassGrowOrigin;
  ariaLabel: string;
  closeLabel: string;
  panelClassName?: string;
  contentClassName?: string;
  showClose?: boolean;
  closeOutside?: boolean;
  children: ReactNode | ((requestClose: () => void) => ReactNode);
};

/**
 * Modal líquido FLIP (sem snapshot WebGL):
 * CAUSA do defeito anterior (vídeo 2026-12-26): o GlassPopup morfava um
 * canvas-oval fotografado da página (seed->painel) enquanto o conteúdo DOM
 * já estava em tamanho final no centro. As duas camadas dessincronizavam:
 * oval cinzenta "atrás/por cima" dos cards, texto fantasma distorcido
 * dentro da lente e abertura travada a fotografar a página.
 * Agora o PRÓPRIO painel nasce exatamente sobre o retângulo do card
 * clicado (translate+scale inversos aplicados antes do 1.º paint, em
 * useLayoutEffect) e cresce para a frente até ao tamanho final, com o
 * conteúdo colado dentro dele desde o 1.º frame. Só transform/opacity
 * (compositor), zero fotografia da página, zero camada duplicada.
 * Superfície: gémeo CSS do Liquid Glass (.glass-grow-panel: blur 18px,
 * saturação 175%, refração SVG partilhada, luz especular) — mesma
 * aparência, custo zero por frame depois de assentar.
 */
export function GlassGrowModal({
  open,
  onClose,
  onRequestClose,
  origin = null,
  ariaLabel,
  closeLabel,
  panelClassName = "max-w-sm rounded-[32px]",
  contentClassName = "",
  showClose = true,
  closeOutside = false,
  children,
}: Props) {
  const [phase, setPhase] = useState<"closed" | "open" | "closing">(
    open ? "open" : "closed",
  );
  const [entered, setEntered] = useState(false);
  const [settled, setSettled] = useState(false);
  const [anchorRect, setAnchorRect] = useState<GlassGrowOrigin>(origin);

  const panelRef = useRef<HTMLDivElement>(null);
  const snapshotRef = useRef<ReactNode>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onRequestCloseRef = useRef(onRequestClose);
  onRequestCloseRef.current = onRequestClose;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  const externalCloseRef = useRef(false);
  const previouslyFocusedRef = useRef<Element | null>(null);
  const animRef = useRef<Animation | null>(null);
  const finalRectRef = useRef<DOMRect | null>(null);
  const openedForRef = useRef(false);

  const requestClose = useCallback(() => {
    if (phaseRef.current !== "open") return;
    externalCloseRef.current = false;
    onRequestCloseRef.current?.();
    setEntered(false);
    setSettled(false);
    setPhase("closing");
  }, []);

  useEffect(() => {
    if (open) {
      if (origin) setAnchorRect(origin);
      if (phaseRef.current !== "open") {
        externalCloseRef.current = false;
        setPhase("open");
      }
    } else if (phaseRef.current === "open") {
      externalCloseRef.current = true;
      setEntered(false);
      setSettled(false);
      setPhase("closing");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  const effectivePhase =
    open && phase === "closed"
      ? "open"
      : !open && phase === "open"
        ? "closing"
        : phase;
  const effectiveOrigin = open && origin ? origin : anchorRect;
  const seed = effectiveOrigin;

  const flipTransform = useCallback(() => {
    const panel = panelRef.current;
    if (!panel) return null;
    const rect = finalRectRef.current ?? panel.getBoundingClientRect();
    finalRectRef.current = rect;
    const s = seed ?? {
      left: window.innerWidth / 2 - 74,
      top: window.innerHeight / 2 - 26,
      width: 148,
      height: 52,
    };
    const dx = s.left - rect.left;
    const dy = s.top - rect.top;
    const sx = Math.max(0.05, s.width / rect.width);
    const sy = Math.max(0.05, s.height / rect.height);
    return `translate3d(${dx}px, ${dy}px, 0) scale3d(${sx}, ${sy}, 1)`;
  }, [seed]);

  // Abrir: FLIP antes do 1.º paint — o painel já nasce sobre o card.
  useLayoutEffect(() => {
    if (effectivePhase !== "open" || openedForRef.current) return;
    const panel = panelRef.current;
    if (!panel) return;
    openedForRef.current = true;
    previouslyFocusedRef.current = document.activeElement;
    finalRectRef.current = null;
    const from = flipTransform();
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (from && !reduced) {
      animRef.current?.cancel();
      animRef.current = panel.animate(
        [
          { transform: from, opacity: 0.92, borderRadius: "24px" },
          { transform: "translate3d(0,0,0) scale3d(1.015,1.015,1)", opacity: 1, offset: 0.72 },
          { transform: "translate3d(0,0,0) scale3d(1,1,1)", opacity: 1 },
        ],
        { duration: 400, easing: "cubic-bezier(.22,1.18,.36,1)", fill: "both" },
      );
    }
    const raf = requestAnimationFrame(() => {
      setEntered(true);
      panel.focus({ preventScroll: true });
    });
    const settleTimer = window.setTimeout(() => setSettled(true), 400);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(settleTimer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectivePhase]);

  // Fechar: encolhe de volta para cima do mesmo card, depois desmonta.
  useEffect(() => {
    if (effectivePhase !== "closing") return;
    let cancelled = false;
    const finish = () => {
      if (cancelled) return;
      cancelled = true;
      openedForRef.current = false;
      finalRectRef.current = null;
      setPhase("closed");
      const prev = previouslyFocusedRef.current;
      if (prev instanceof HTMLElement && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
      if (!externalCloseRef.current) onCloseRef.current();
    };
    const panel = panelRef.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const to = panel && !reduced ? flipTransform() : null;
    if (panel && to) {
      animRef.current?.cancel();
      const anim = panel.animate(
        [
          { transform: "translate3d(0,0,0) scale3d(1,1,1)", opacity: 1 },
          { transform: to, opacity: 0.9, borderRadius: "24px" },
        ],
        { duration: 280, easing: "cubic-bezier(.32,.72,0,1)", fill: "both" },
      );
      animRef.current = anim;
      const timer = window.setTimeout(finish, 340);
      anim.finished
        .then(() => {
          window.clearTimeout(timer);
          finish();
        })
        .catch(() => undefined);
      return () => {
        cancelled = true;
        window.clearTimeout(timer);
      };
    }
    const timer = window.setTimeout(finish, reduced ? 60 : 200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [effectivePhase]);

  useEffect(() => {
    if (effectivePhase === "closed") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [effectivePhase]);

  const liveNode =
    typeof children === "function" ? children(requestClose) : children;
  useEffect(() => {
    if (open) snapshotRef.current = liveNode;
  });

  if (effectivePhase === "closed") return null;
  const node = open ? liveNode : snapshotRef.current;
  const shown = entered && effectivePhase === "open";

  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (e.key === "Escape") {
      e.stopPropagation();
      requestClose();
      return;
    }
    if (e.key !== "Tab" || !panelRef.current) return;
    const focusables = Array.from(
      panelRef.current.querySelectorAll<HTMLElement>(
        'button:not([disabled]), [href], input:not([type="file"]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ),
    ).filter((el) => el.offsetParent !== null || el === document.activeElement);
    if (!focusables.length) return;
    const first = focusables[0];
    const last = focusables[focusables.length - 1];
    if (e.shiftKey && document.activeElement === first) {
      e.preventDefault();
      last.focus();
    } else if (!e.shiftKey && document.activeElement === last) {
      e.preventDefault();
      first.focus();
    }
  };

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className="fixed inset-0 z-[200] isolate flex touch-manipulation items-center justify-center px-4 pb-4 pt-[max(5.5rem,env(safe-area-inset-top))]"
    >
      <button
        type="button"
        data-glass-skip=""
        aria-label={closeLabel}
        onClick={requestClose}
        className={`absolute inset-0 z-0 bg-black/[0.45] transition-opacity duration-200 motion-reduce:transition-none ${
          shown ? "opacity-100" : "opacity-0"
        }`}
      />
      {settled && effectivePhase === "open" && (
        <div
          aria-hidden="true"
          data-glass-skip=""
          className="pointer-events-none absolute inset-0 z-10 backdrop-blur-[14px] backdrop-saturate-125 animate-in fade-in duration-200 motion-reduce:animate-none"
        />
      )}
      <div
        ref={panelRef}
        tabIndex={-1}
        data-glass-skip=""
        className={`glass-grow-panel glass-refract relative z-40 flex max-h-[calc(100dvh-7rem)] w-full origin-top-left flex-col outline-none ${panelClassName}`}
        style={{
          willChange:
            settled && effectivePhase === "open" ? "auto" : "transform, opacity",
        }}
      >
        <div
          className={`relative min-h-0 overflow-y-auto overscroll-contain ${contentClassName}`}
          style={{ borderRadius: "inherit" }}
        >
          <GlassGrowSettledContext.Provider value={settled}>
            {node}
          </GlassGrowSettledContext.Provider>
          {showClose && !closeOutside && (
            <button
              type="button"
              aria-label={closeLabel}
              onClick={requestClose}
              className="modal-glass-btn absolute right-4 top-4 z-30 flex size-8 items-center justify-center rounded-full bg-white/70 text-black/60 shadow-[0_6px_18px_rgba(0,0,0,0.06)] backdrop-blur-sm transition-colors hover:text-black"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
        {showClose && closeOutside && (
          <button
            type="button"
            aria-label={closeLabel}
            onClick={requestClose}
            className={`modal-glass-btn glass-pill glass-refract absolute -top-16 right-3 z-40 flex items-center justify-center text-black transition-opacity duration-200 ${
              shown ? "opacity-100" : "pointer-events-none opacity-0"
            }`}
            style={{ width: 44, height: 44, padding: 0 }}
          >
            <X className="size-5" />
          </button>
        )}
      </div>
    </div>,
    document.body,
  );
}
