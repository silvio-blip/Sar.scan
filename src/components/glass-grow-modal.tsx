import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { GlassPopupAnchor, GlassPopupSurface, useGlassPopup } from "@/components/liquid-glass/glass-popup";

/** Retângulo do card/botão clicado (px no ecrã): o vidro nasce exatamente aí. */
export type GlassGrowOrigin = {
  left: number;
  top: number;
  width: number;
  height: number;
} | null;

type Props = {
  open: boolean;
  /** Chamado DEPOIS da animação de fechar terminar (o pai desmonta aqui). */
  onClose: () => void;
  /** Chamado no instante em que fechar é pedido (ex.: parar a voz já). */
  onRequestClose?: () => void;
  /** Card/botão de origem; sem origem, nasce de uma pílula de vidro no centro. */
  origin?: GlassGrowOrigin;
  ariaLabel: string;
  closeLabel: string;
  /** Largura/raio do painel (ex.: "max-w-sm rounded-[32px]"). */
  panelClassName?: string;
  /** Superfície visível: fundo de vidro CSS, altura máxima e scroll. */
  contentClassName?: string;
  /** X de fechar do próprio modal (desligar se o conteúdo já traz o seu). */
  showClose?: boolean;
  children: ReactNode | ((requestClose: () => void) => ReactNode);
};

/**
 * Modal que nasce do card clicado com a animação Liquid Glass da biblioteca
 * (GlassPopup, abertura "grow"): uma só forma de vidro incha do retângulo de
 * origem até ao painel, o conteúdo aparece recortado por essa forma e, ao
 * fechar, encolhe de volta para a origem.
 *
 * Otimização: o WebGL grande só vive durante abrir/fechar (~0,65 s). Assentado,
 * a âncora e a superfície desmontam e o painel fica só vidro CSS (sem canvas
 * grande a redesenhar no scroll); ao fechar, remontam com as molas onde
 * estavam (aberto) e a biblioteca faz o caminho inverso. Uma só instância por
 * modal — nunca uma por card da lista.
 *
 * Contrato da biblioteca cumprido à letra: âncora com GlassPopupAnchor,
 * conteúdo com data-glass-popup/data-glass-skip + data-open enquanto aberto e
 * data-ending-style enquanto fecha (montado até o vidro voltar à origem, o
 * que o elemento data-glass-hold assinala), conteúdo em data-glass-list.
 * Sem WebGL2 a biblioteca marca data-glass-off e fica um painel fosco com fade.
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
  children,
}: Props) {
  const popup = useGlassPopup({ opening: "grow" });
  const [phase, setPhase] = useState<"closed" | "open" | "closing">(
    open ? "open" : "closed",
  );
  const [glassLive, setGlassLive] = useState(open);
  const [entered, setEntered] = useState(false);
  const [anchorRect, setAnchorRect] = useState<GlassGrowOrigin>(origin);

  const panelRef = useRef<HTMLDivElement>(null);
  const snapshotRef = useRef<ReactNode>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const onRequestCloseRef = useRef(onRequestClose);
  onRequestCloseRef.current = onRequestClose;
  const phaseRef = useRef(phase);
  phaseRef.current = phase;
  /** Fecho vindo de fora (pai pôs open=false): não voltar a chamar onClose. */
  const externalCloseRef = useRef(false);
  const previouslyFocusedRef = useRef<Element | null>(null);

  const requestClose = useCallback(() => {
    if (phaseRef.current !== "open") return;
    externalCloseRef.current = false;
    onRequestCloseRef.current?.();
    setEntered(false);
    setGlassLive(true);
    setPhase("closing");
  }, []);

  // Abrir/fechar vindos do pai. Fechar de fora também anima: o conteúdo fica
  // montado (snapshot) até o vidro voltar à origem.
  useEffect(() => {
    if (open) {
      if (origin) setAnchorRect(origin);
      if (phaseRef.current !== "open") {
        externalCloseRef.current = false;
        setGlassLive(true);
        setPhase("open");
      }
    } else if (phaseRef.current === "open") {
      externalCloseRef.current = true;
      setEntered(false);
      setGlassLive(true);
      setPhase("closing");
    }
    // origin só interessa no momento de abrir
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  // Fundo entra em fade; foco entra no painel e volta a quem o abriu.
  useEffect(() => {
    if (phase !== "open") return;
    previouslyFocusedRef.current = document.activeElement;
    const raf = requestAnimationFrame(() => {
      setEntered(true);
      panelRef.current?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(raf);
  }, [phase]);

  // Assentado (~0,59 s de mola MENU da biblioteca): desliga o WebGL grande e
  // fica só o vidro CSS do conteúdo. As molas ficam onde estão para o fecho.
  useEffect(() => {
    if (phase !== "open" || !glassLive) return;
    const timer = window.setTimeout(() => setGlassLive(false), 680);
    return () => window.clearTimeout(timer);
  }, [phase, glassLive]);

  // Limpar as variáveis que a biblioteca escreveu, já sem os atributos dela.
  useEffect(() => {
    if (glassLive || phase !== "open") return;
    const panel = panelRef.current;
    if (!panel) return;
    // --glass-out fica a 1: ao remontar para fechar, o conteúdo não pode
    // piscar invisível antes do primeiro frame do motor.
    for (const name of ["--glass-items", "--glass-gap", "--glass-fade"]) {
      panel.style.removeProperty(name);
    }
    const list = panel.querySelector<HTMLElement>("[data-glass-list-root]");
    if (list) {
      for (const name of [
        "--glass-ride-x",
        "--glass-ride-y",
        "--glass-zoom",
        "--glass-clip",
        "--glass-soft",
        "--glass-list-lit",
      ]) {
        list.style.removeProperty(name);
      }
    }
  }, [glassLive, phase]);

  // Fechar: esperar o vidro voltar à origem. Quem avisa é o data-glass-hold
  // da biblioteca (a animação dele é terminada pelo motor ao aterrar); sem
  // WebGL/movimento reduzido, um prazo curto chega para o fade.
  useEffect(() => {
    if (phase !== "closing") return;
    let cancelled = false;
    const finish = () => {
      if (cancelled) return;
      cancelled = true;
      setPhase("closed");
      setGlassLive(false);
      const prev = previouslyFocusedRef.current;
      if (prev instanceof HTMLElement && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
      if (!externalCloseRef.current) onCloseRef.current();
    };
    const panel = panelRef.current;
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const off = panel?.hasAttribute("data-glass-off") ?? false;
    const hold = panel?.querySelector<HTMLElement>("[data-glass-hold]");
    const animations = hold?.getAnimations() ?? [];
    const fallback = reduced ? 80 : off ? 240 : animations.length ? 1000 : 560;
    const timer = window.setTimeout(finish, fallback);
    if (animations.length && !reduced) {
      Promise.all(animations.map((a) => a.finished.catch(() => undefined))).then(
        () => {
          window.clearTimeout(timer);
          finish();
        },
      );
    }
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [phase]);

  // Scroll da página preso enquanto o modal existe (aberto ou a fechar).
  useEffect(() => {
    if (phase === "closed") return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [phase]);

  const liveNode =
    typeof children === "function" ? children(requestClose) : children;
  useEffect(() => {
    if (open) snapshotRef.current = liveNode;
  });

  if (phase === "closed") return null;
  const node = open ? liveNode : snapshotRef.current;
  const shown = entered && phase === "open";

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

  // Portal: fora de contentores com transform (prenderiam o fixed).
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
    >
      {/* Fundo: toque fora fecha. Fora da fotografia do vidro (data-glass-skip),
          como no GlassDialog da biblioteca: o vidro refrata a página, não o véu. */}
      <button
        type="button"
        data-glass-skip=""
        aria-label={closeLabel}
        onClick={requestClose}
        className={`absolute inset-0 bg-black/25 backdrop-blur-[2px] transition-opacity duration-200 motion-reduce:transition-none ${
          shown ? "opacity-100" : "opacity-0"
        }`}
      />

      {/* Âncora invisível sobre o card clicado: só o canvas do vidro se vê,
          a inchar daqui até ao painel. Sem eventos — o card já foi clicado. */}
      {glassLive && (
        <div
          aria-hidden
          className="pointer-events-none fixed rounded-[28px]"
          style={
            anchorRect
              ? {
                  left: anchorRect.left,
                  top: anchorRect.top,
                  width: anchorRect.width,
                  height: anchorRect.height,
                }
              : {
                  left: "calc(50% - 74px)",
                  top: "calc(50% - 26px)",
                  width: 148,
                  height: 52,
                }
          }
        >
          <GlassPopupAnchor popup={popup} />
        </div>
      )}

      <div
        ref={panelRef}
        tabIndex={-1}
        {...(glassLive
          ? {
              "data-glass-popup": "",
              "data-glass-skip": "",
              ...(phase === "open"
                ? { "data-open": "" }
                : { "data-ending-style": "" }),
            }
          : {})}
        className={`relative w-full outline-none ${panelClassName}`}
      >
        {glassLive && <GlassPopupSurface popup={popup} />}
        <div
          data-glass-list-root=""
          {...(glassLive ? { "data-glass-list": "" } : {})}
          // Durante a animação o fundo é o vidro WebGL da biblioteca; o blur
          // CSS do conteúdo só entra quando ele assenta (nunca os dois).
          style={
            glassLive
              ? { backdropFilter: "none", WebkitBackdropFilter: "none" }
              : undefined
          }
          className={`relative ${contentClassName}`}
        >
          {node}
          {showClose && (
            <button
              type="button"
              aria-label={closeLabel}
              onClick={requestClose}
              className="absolute right-4 top-4 z-30 flex size-8 items-center justify-center rounded-full border border-black/[0.06] bg-white/70 text-black/60 shadow-[inset_0_1px_0_rgba(255,255,255,0.85)] backdrop-blur-sm transition-colors hover:text-black"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}
