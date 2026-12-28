import {
  createContext,
  memo,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";
import { GlassSlideToConfirm } from "@/components/liquid-glass/glass-slide-to-confirm";
import { GlassButton } from "@/components/liquid-glass/glass-button";

/** Retângulo do card/botão clicado (px no ecrã): o vidro nasce exatamente aí. */
export type GlassGrowOrigin = {
  left: number;
  top: number;
  width: number;
  height: number;
} | null;

const GlassGrowSettledContext = createContext(true);

/** True once the modal's opening Liquid Glass grow spring has landed (or outside GlassGrowModal). */
export function useGlassGrowSettled(): boolean {
  return useContext(GlassGrowSettledContext);
}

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
  /** Dois tipos de modal (Zerox): "food" = alimentos; "info" = informação
   *  rápida (sair, apagar, confirmar). Ambos com superfície 100% opaca
   *  sólida (branco do tema, .glass-grow-content) — a página nunca se vê
   *  através do modal, nem no scroll interior; só a animação é liquid. */
  variant?: "food" | "info";
  showClose?: boolean;
  /** X por cima/fora do topo do modal (mesma posição horizontal), não dentro. */
  closeOutside?: boolean;
  children: ReactNode | ((requestClose: () => void) => ReactNode);
};

/**
 * Modal que nasce de dentro do card clicado, estilo macOS (genie/zoom do
 * ícone): o líquido semeia-se numa pílula dentro do card, abre para cima
 * como um menu até ao painel — que fica ancorado na direção do card, não
 * solto no centro — e ao fechar encolhe de volta para dentro do card.
 * Mecanismo: GlassPopup da biblioteca, abertura "grow".
 *
 * O líquido é o próprio modal: âncora e superfície ficam montadas enquanto
 * ele existir (nunca desmontam para trocar por vidro CSS — era esse salto
 * que se via). Assentado, o motor da biblioteca dorme (só acorda com
 * interação/scroll), por isso manter a superfície não custa frames parados.
 * O conteúdo renderiza por baixo durante a abertura e só anima a aparecer
 * dentro do líquido já aberto. Uma só instância por modal.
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
  variant = "food",
  showClose = true,
  closeOutside = false,
  children,
}: Props) {
  const [flip, setFlip] = useState<string>("none");
  const [phase, setPhase] = useState<"closed" | "open" | "closing">(
    open ? "open" : "closed",
  );
  const [entered, setEntered] = useState(false);
  const [settled, setSettled] = useState(false);
  const [closeReady, setCloseReady] = useState(false);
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
    setSettled(false);
    setCloseReady(false);
    setPhase("closing");
  }, []);

  // Abrir/fechar vindos do pai. Fechar de fora também anima: o conteúdo fica
  // montado (snapshot) até o vidro voltar à origem.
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
      setCloseReady(false);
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
      const el = panelRef.current; const seed = anchorRect;
      if (el && seed) { const r = el.getBoundingClientRect();
        const dx = seed.left + seed.width/2 - (r.left + r.width/2);
        const dy = seed.top + seed.height/2 - (r.top + r.height/2);
        const sc = Math.max(0.12, Math.min(seed.width/r.width, seed.height/r.height));
        setFlip(`translate3d(${dx}px,${dy}px,0) scale(${sc * 0.84},${sc * 1.16}) skewX(-1.5deg)`); // gota: estreita e esticada ao sair do card
        requestAnimationFrame(()=>requestAnimationFrame(()=>setFlip("none")));
      }
      setEntered(true);
      panelRef.current?.focus({ preventScroll: true });
    });
    // Blur de fundo só depois do grow assentar: backdrop-blur de ecrã
    // inteiro durante a abertura era o maior custo e travava o líquido.
    // O botão X WebGL monta ~70ms depois para não disputar o mesmo frame.
    const settleTimer = window.setTimeout(() => setSettled(true), 225);
    const closeTimer = window.setTimeout(() => setCloseReady(true), 260);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(settleTimer);
      window.clearTimeout(closeTimer);
    };
  }, [phase]);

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
      const prev = previouslyFocusedRef.current;
      if (prev instanceof HTMLElement && prev.isConnected) {
        prev.focus({ preventScroll: true });
      }
      if (!externalCloseRef.current) onCloseRef.current();
    };
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const animations: Animation[] = [];
    const fallback = reduced ? 80 : 275;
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

  // Fase efetiva JÁ neste render (sem esperar pelo efeito): quando o pai
  // põe open=true, portal+âncora+painel+conteúdo montam no mesmo commit
  // do clique — o líquido nasce dentro do card clicado com o conteúdo
  // colado no 1.º frame, sem um frame vazio/branco pelo meio. Fecho
  // externo (open=false) também entra em "closing" já neste render.
  // O estado `phase` sincroniza logo a seguir pelo efeito acima e é ele
  // que conduz timers/foco/fecho; fecho interno (open=true + closing)
  // fica como está.
  const effectivePhase =
    open && phase === "closed"
      ? "open"
      : !open && phase === "open"
        ? "closing"
        : phase;
  if (effectivePhase === "closed") return null;
  const node = open ? liveNode : snapshotRef.current;
  const shown = entered && effectivePhase === "open";

  // Origem efetiva já neste render (sem esperar pelo efeito): o primeiro
  // frame do líquido já está dentro do card clicado, nunca no centro.
  // Ao fechar, fica a origem guardada da abertura.
  const effectiveOrigin = open && origin ? origin : anchorRect;

  // Semente do líquido: pílula dentro do card (não o card inteiro, que
  // morfava de forma esquisita), centrada nele — sai de dentro do card
  // como a janela sai do ícone no macOS, e volta para lá ao fechar.
  // Semente = o card inteiro: o modal nasce POR CIMA do card clicado
  // (mesmo retângulo, camada acima) e sobe de baixo para cima.
  const seed = effectiveOrigin;

  // Painel EXATAMENTE centrado (Zerox, igual à Busca): sem deslocamento
  // em direção ao card. Os cards de sugestão da inicial são quadrados
  // em 2 colunas, longe do centro, e o shift antigo (até 16px/30px)
  // deixava o modal encostado ao canto; na Busca a linha é largura
  // total/centrada, por isso lá parecia certo. O grow continua a nascer
  // do seed = card exato clicado e a fechar de volta para ele.
  const panelShift = { x: 0, y: 0 };
  // Conteúdo entra vindo do lado do card (de baixo se o card está em baixo).
  const contentFromY = seed && typeof window !== "undefined" ? Math.max(-160, Math.min(220, seed.top + seed.height / 2 - window.innerHeight / 2)) : 60;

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

  // REGRA (Zerox): o modal nasce POR CIMA da camada do card exato desde o
  // 1.º frame — nunca por baixo dos cards para depois saltar para a frente.
  // Portal em document.body, z-[38] isolado (acima dos cards da página e abaixo da barra de navegação z-40),
  // seed = retângulo exato do card clicado, grow só transform/opacity,
  // blur de fundo só depois de assentar, conteúdo colado desde o início.
  // Portal: fora de contentores com transform (prenderiam o fixed).
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      onKeyDown={onKeyDown}
      className="fixed inset-0 z-[38] isolate flex touch-manipulation items-center justify-center px-4 pb-[calc(var(--main-padding-bottom,92px)+var(--safe-bottom,0px)+8px)] pt-[max(4.5rem,var(--safe-top,env(safe-area-inset-top,0px)))]"
    >
      {/* Fundo: toque fora fecha. Fora da fotografia do vidro (data-glass-skip),
          como no GlassDialog da biblioteca: o vidro refrata a página, não o véu. */}
      <button
        type="button"
        data-glass-skip=""
        aria-label={closeLabel}
        onClick={requestClose}
        className={`absolute inset-0 z-0 touch-none overscroll-none ${variant === "info" ? "bg-black/25" : "bg-black/[0.45]"} transition-opacity duration-150 will-change-[opacity] motion-reduce:transition-none ${
          shown ? "opacity-100" : "opacity-0"
        }`}
      />
      <div
        ref={panelRef}
        tabIndex={-1}
        data-glass-popup=""
        data-glass-skip=""
        {...(effectivePhase === "open" ? { "data-open": "" } : { "data-ending-style": "" })}
        className={`relative z-20 flex max-h-[calc(100dvh-var(--main-padding-bottom,92px)-var(--safe-bottom,0px)-6rem)] w-full flex-col border-0 bg-transparent shadow-none outline-none ${panelClassName}`}
        style={
          {
            transform: effectivePhase === "closing" && anchorRect && panelRef.current ? (()=>{const r=panelRef.current!.getBoundingClientRect();const dx=anchorRect.left+anchorRect.width/2-(r.left+r.width/2);const dy=anchorRect.top+anchorRect.height/2-(r.top+r.height/2);const sc=Math.max(0.12,Math.min(anchorRect.width/r.width,anchorRect.height/r.height));return `translate3d(${dx}px,${dy}px,0) scale(${sc * 0.84},${sc * 1.16}) skewX(-1.5deg)`;})() : flip,
            transition: "transform 270ms cubic-bezier(.32,.72,0,1), opacity 175ms ease, border-radius 270ms cubic-bezier(.32,.72,0,1)",
            // Raio de gota enquanto nasce/volta ao card; assenta no raio do painel.
            borderRadius: shown ? undefined : "48% 48% 52% 52% / 62% 62% 38% 38%",
            opacity: shown || effectivePhase === "open" ? 1 : 0,
            willChange: settled && effectivePhase === "open" ? "auto" : "transform", // GPU só durante o grow/fecho
            background: "transparent",
            border: "none",
            boxShadow: "none",
            "--glass-grow-from-y": `${contentFromY}px`,
          } as CSSProperties
        }
      >
        <div
          data-glass-list-root=""
          data-glass-list=""
          data-variant={variant}
          className={`glass-grow-content no-scrollbar relative min-h-0 overflow-y-auto overscroll-contain border-0 bg-white shadow-[0_24px_70px_rgba(0,0,0,0.22)] ${contentClassName}`}
          style={{ borderRadius: "inherit" }}
        >
          <div className="glass-grow-inner" data-in="true" data-phase={effectivePhase}>
            <GlassGrowSettledContext.Provider value={settled}>
              {node}
            </GlassGrowSettledContext.Provider>
          </div>
          {showClose && !closeOutside && (
            <button
              type="button"
              aria-label={closeLabel}
              onClick={requestClose}
              className="absolute right-4 top-4 z-30 flex size-8 items-center justify-center rounded-full bg-white text-black/60 shadow-[0_6px_18px_rgba(0,0,0,0.06)] transition-colors hover:text-black"
            >
              <X className="size-4" />
            </button>
          )}
        </div>
        {showClose && closeOutside && closeReady && (
          <GlassButton
            pull={false}
            aria-label={closeLabel}
            onClick={requestClose}
            className={`absolute -top-16 right-3 z-40 text-black animate-in fade-in duration-200 motion-reduce:animate-none ${shown ? "" : "pointer-events-none opacity-0"}`}
            style={{ width: 44, height: 44, padding: 0 }}
          >
            <X className="size-5" />
          </GlassButton>
        )}
      </div>
    </div>,
    document.body,
  );
}

/** Confirmar a arrastar, partilhado por todos os modais (sem código duplicado por secção).
 *  Com onCancel: sem X no topo (Zerox) — "Cancelar" pequeno, centrado,
 *  texto clicável por baixo do botão principal, menor que ele. */
export const ModalSlideConfirm = memo(function ModalSlideConfirm({ label, pendingLabel, successLabel, disabled, onConfirm, cancelLabel, onCancel }: {
  label: string; pendingLabel: string; successLabel: string; disabled?: boolean; onConfirm: () => void | Promise<void>;
  cancelLabel?: string; onCancel?: () => void;
}) {
  return (
    <div className="pt-1">
      <GlassSlideToConfirm size="lg" disabled={disabled} onConfirm={onConfirm} pendingLabel={pendingLabel} successLabel={successLabel} resetAfter={0} fillClassName="bg-primary text-[#0e1600]" className="w-full">
        {label}
      </GlassSlideToConfirm>
      {onCancel && cancelLabel && (
        <button
          type="button"
          onClick={onCancel}
          className="mx-auto mt-2 block px-3 py-1 text-center text-xs font-medium text-black/45 transition-colors hover:text-black/75 active:scale-[0.98]"
        >
          {cancelLabel}
        </button>
      )}
    </div>
  );
});
