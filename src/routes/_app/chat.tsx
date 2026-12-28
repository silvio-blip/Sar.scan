import { createFileRoute, Link, useRouter, useNavigate } from "@tanstack/react-router";
import { useState, useEffect, useRef, useCallback, memo, useMemo, lazy, Suspense } from "react";

// react-markdown+remark fora do chunk do chat: abre instantâneo, markdown entra a seguir (fallback = texto).
const ChatMarkdown = lazy(() => import("@/components/chat-markdown"));
import { useAuth } from "@/lib/auth-context";
import { getApiUrl } from "@/lib/utils";
import { apiAuthHeaders } from "@/lib/api-auth";
import { supabase } from "@/integrations/supabase/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { GlassBadge } from "@/components/liquid-glass/glass-badge";
import { GlassButton } from "@/components/liquid-glass/glass-button";
import { GlassInput } from "@/components/liquid-glass/glass-input";
import {
  Crown,
  Gift,
  Lock,
  ArrowLeft,
  Sparkles,
  Send as SendIcon,
  Trash2,
  RotateCcw,
  CheckCheck,
  Zap,
  Flame,
  Salad,
  Apple,
  Dumbbell,
  Image as ImageIcon,
  X as XIcon,
} from "lucide-react";
import { SarAiAvatar } from "@/components/sar-ai-avatar";
import { motion } from "motion/react";
import { toast } from "@/lib/toast";
import { dissolveElement } from "@/lib/dissolve-particles";
import { optimizeImageForUpload } from "@/lib/image-optimizer";
import { safeFetchJson } from "@/lib/safe-fetch";
import { GlassGrowModal, type GlassGrowOrigin } from "@/components/glass-grow-modal";
import { useTranslation } from "@/lib/strings";

export const Route = createFileRoute("/_app/chat")({ component: ChatPage });

type Message = {
  id: string;
  user_id: string;
  role: "user" | "assistant" | "system";
  content: string;
  created_at: string;
  is_sending?: boolean;
};

interface ChatMessageItemProps {
  msg: Message;
  planStatus?: "accepted" | "rejected";
  onAcceptPlan: (
    msgId: string,
    msgContent: string,
    plan: { meta?: string; dieta?: string },
  ) => void;
  onRejectPlan: (msgId: string, msgContent: string) => void;
}

const ChatMessageItem = memo(function ChatMessageItem({
  msg,
  planStatus,
  onAcceptPlan,
  onRejectPlan,
}: ChatMessageItemProps) {
  const isUser = msg.role === "user";
  const { t } = useTranslation();

  const { cleanContent, plan, status } = useMemo(() => {
    if (isUser) return { cleanContent: msg.content, plan: null, status: null };

    const statusMatch = msg.content.match(/\[PLAN_STATUS:(accepted|rejected)\]/);
    const parsedStatus = statusMatch ? (statusMatch[1] as "accepted" | "rejected") : null;
    const finalStatus = planStatus || parsedStatus;

    const match = msg.content.match(/\[APLICAR_MELHORIAS:\s*(\{.*?\})\]/s);
    if (!match) {
      const clean = msg.content.replace(/\[PLAN_STATUS:[^\]]+\]/g, "").trim();
      return { cleanContent: clean, plan: null, status: finalStatus };
    }
    const clean = msg.content
      .replace(/\[APLICAR_MELHORIAS:\s*(\{.*?\})\]/s, "")
      .replace(/\[PLAN_STATUS:[^\]]+\]/g, "")
      .trim();
    try {
      const p = JSON.parse(match[1]);
      return { cleanContent: clean, plan: p, status: finalStatus };
    } catch {
      return { cleanContent: clean, plan: null, status: finalStatus };
    }
  }, [msg.content, isUser, planStatus]);

  return (
    <div
      data-chat-bubble="1"
      className={`content-auto-msg flex items-end gap-2.5 animate-in fade-in slide-in-from-bottom-2 duration-200 ${
        isUser ? "justify-end" : "justify-start"
      }`}
    >
      {!isUser && <SarAiAvatar size={32} className="shrink-0" />}

      <div
        className={`max-w-[82%] sm:max-w-[76%] px-4 py-2.5 text-[15px] leading-snug ${
          isUser
            ? "bg-[linear-gradient(160deg,#262626,#000000)] text-white rounded-[24px] rounded-br-[6px] shadow-[0_10px_28px_rgba(0,0,0,0.18)]"
            : "bg-[linear-gradient(160deg,rgba(255,255,255,0.94),rgba(255,255,255,0.68))] text-black shadow-[0_10px_28px_rgba(0,0,0,0.07)] rounded-[24px] rounded-bl-[6px]"
        }`}
      >
        {isUser ? (
          <div className="space-y-2">
            {(() => {
              const imgMatch = msg.content.match(/\[IMAGE:(data:image\/[^\]]+)\]/);
              const cleanText = msg.content
                .replace(/\[IMAGE:data:image\/[^\]]+\]/g, "")
                .replace("📷 [Imagem enviada]", "")
                .trim();
              return (
                <>
                  {imgMatch && (
                    <img
                      src={imgMatch[1]}
                      alt="Prato enviado"
                      className="rounded-[18px] max-h-52 w-full object-cover shadow-[0_6px_18px_rgba(0,0,0,0.08)] mb-1"
                      loading="lazy"
                    />
                  )}
                  {cleanText && <p className="whitespace-pre-wrap">{cleanText}</p>}
                </>
              );
            })()}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="prose prose-sm max-w-none prose-p:my-1 prose-p:leading-relaxed prose-headings:my-2 prose-headings:text-black prose-ul:my-1 prose-li:my-0.5 prose-strong:text-black prose-a:text-primary">
              <Suspense fallback={<p className="whitespace-pre-wrap">{cleanContent}</p>}>
                <ChatMarkdown>{cleanContent}</ChatMarkdown>
              </Suspense>
            </div>

            {plan && (
              <div className="mt-3 p-3.5 rounded-[20px] bg-white/60 shadow-[0_6px_18px_rgba(0,0,0,0.06)] space-y-2">
                <p className="text-[13px] font-semibold text-primary flex items-center gap-1.5">
                  <Sparkles className="size-3.5" /> {t("chat.planProposed")}
                </p>
                {plan.meta && (
                  <p className="text-xs text-black/90 leading-relaxed">
                    <span className="font-semibold">{t("chat.planGoal")}</span> {plan.meta}
                  </p>
                )}
                {plan.dieta && (
                  <p className="text-xs text-black/90 leading-relaxed">
                    <span className="font-semibold">{t("chat.planStrategy")}</span> {plan.dieta}
                  </p>
                )}

                {status === "accepted" ? (
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-primary bg-primary/15 shadow-[0_6px_18px_rgba(0,0,0,0.06)] shadow-[0_6px_18px_rgba(0,0,0,0.06)] px-3.5 py-2.5 rounded-full animate-in fade-in zoom-in-95 duration-200">
                    <span>{t("chat.planAcceptedBadge")}</span>
                  </div>
                ) : status === "rejected" ? (
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-destructive bg-destructive/15 border border-destructive/20 shadow-[0_6px_18px_rgba(0,0,0,0.06)] px-3.5 py-2.5 rounded-full animate-in fade-in zoom-in-95 duration-200">
                    <span>{t("chat.planRejectedBadge")}</span>
                  </div>
                ) : (
                  <div className="grid grid-cols-2 gap-2 pt-1.5">
                    <GlassButton
                      material="tinted"
                      size="md"
                      onClick={() => onAcceptPlan(msg.id, msg.content, plan)}
                      className="w-full bg-primary text-white text-[13px]"
                    >
                      {t("chat.acceptPlan")}
                    </GlassButton>
                    <GlassButton
                      size="md"
                      onClick={() => onRejectPlan(msg.id, msg.content)}
                      className="w-full text-[13px]"
                    >
                      {t("chat.rejectPlan")}
                    </GlassButton>
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        <div
          className={`flex items-center gap-1 mt-1.5 text-[10px] tabular-nums ${
            isUser ? "text-white/60 justify-end" : "text-black/45"
          }`}
        >
          <span>
            {new Date(msg.created_at).toLocaleTimeString([], {
              hour: "2-digit",
              minute: "2-digit",
            })}
          </span>
          {isUser && <CheckCheck className="size-3" />}
        </div>
      </div>
    </div>
  );
});

/**
 * Skeleton do histórico: a estrutura das mensagens já se conhece, por isso
 * skeleton com a mesma forma (avatar + bolhas alternadas), nunca spin.
 * O indicador de "a gerar" da IA mantém-se próprio: aí não se sabe o que
 * vem a seguir. Só opacity (skeleton-pulse), branco/preto/verde.
 */
function ChatHistorySkeleton() {
  return (
    <div aria-busy="true" className="skeleton-pulse space-y-4 motion-reduce:animate-none">
      <div className="flex items-end gap-2.5">
        <span className="size-8 shrink-0 rounded-full bg-primary/15" />
        <span className="h-16 w-[72%] rounded-[24px] rounded-bl-[6px] bg-black/[0.04]" />
      </div>
      <div className="flex justify-end">
        <span className="h-12 w-[55%] rounded-[24px] rounded-br-[6px] bg-black/[0.10]" />
      </div>
      <div className="flex items-end gap-2.5">
        <span className="size-8 shrink-0 rounded-full bg-primary/15" />
        <span className="h-24 w-[80%] rounded-[24px] rounded-bl-[6px] bg-black/[0.04]" />
      </div>
      <div className="flex justify-end">
        <span className="h-10 w-[42%] rounded-[24px] rounded-br-[6px] bg-black/[0.10]" />
      </div>
      <div className="flex items-end gap-2.5">
        <span className="size-8 shrink-0 rounded-full bg-primary/15" />
        <span className="h-12 w-[60%] rounded-[24px] rounded-bl-[6px] bg-black/[0.04]" />
      </div>
    </div>
  );
}

export function ChatPage() {
  const router = useRouter();
  const navigate = useNavigate();
  const { t } = useTranslation();
  const {
    user,
    profile,
    subscription,
    isAdmin,
    canAccessAI,
    isCampaignAiActive,
    campaignAiExpirationDate,
  } = useAuth();
  const qc = useQueryClient();

  const handleGoBack = () => {
    if (typeof window !== "undefined" && window.history.length > 1) {
      router.history.back();
    } else {
      navigate({ to: "/buscar" });
    }
  };

  const touchStartRef = useRef<{ x: number; y: number; time: number } | null>(null);

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length !== 1) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest("input, textarea, select, [role='dialog'], [data-no-swipe], .no-swipe")) {
      touchStartRef.current = null;
      return;
    }
    touchStartRef.current = {
      x: e.touches[0].clientX,
      y: e.touches[0].clientY,
      time: Date.now(),
    };
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (!touchStartRef.current) return;
    const touch = e.changedTouches[0];
    const deltaX = touch.clientX - touchStartRef.current.x;
    const deltaY = touch.clientY - touchStartRef.current.y;
    const elapsed = Date.now() - touchStartRef.current.time;
    touchStartRef.current = null;

    if (deltaX > 55 && Math.abs(deltaX) > Math.abs(deltaY) * 1.3 && elapsed < 500) {
      navigate({ to: "/perfil" });
    } else if (deltaX < -55 && Math.abs(deltaX) > Math.abs(deltaY) * 1.3 && elapsed < 500) {
      navigate({ to: "/scanner" });
    }
  };

  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [optimisticMessages, setOptimisticMessages] = useState<Message[]>([]);
  const [showClearConfirm, setShowClearConfirm] = useState(false);
  const [visibleMsgCount, setVisibleMsgCount] = useState(60); // janela: histórico longo não monta tudo (ANR)
  const [clearOrigin, setClearOrigin] = useState<GlassGrowOrigin>(null);
  const [showLimitModal, setShowLimitModal] = useState(false);
  const [usageLimit, setUsageLimit] = useState<{ count: number; limit: number }>({
    count: 0,
    limit: 0,
  });
  const [planStatuses, setPlanStatuses] = useState<Record<string, "accepted" | "rejected">>({});

  const handleAcceptPlan = useCallback(
    async (msgId: string, _msgContent: string, plan: { meta?: string; dieta?: string }) => {
      if (!user) return;
      try {
        setPlanStatuses((prev) => ({ ...prev, [msgId]: "accepted" }));

        let objetivoValue: "perder" | "manter" | "ganhar" | undefined;
        const metaLower = (plan.meta || "").toLowerCase();
        if (
          metaLower.includes("perder") ||
          metaLower.includes("emagrecer") ||
          metaLower.includes("secar") ||
          metaLower.includes("gordura")
        ) {
          objetivoValue = "perder";
        } else if (
          metaLower.includes("ganhar") ||
          metaLower.includes("massa") ||
          metaLower.includes("hipertrofia") ||
          metaLower.includes("superávit") ||
          metaLower.includes("superavit")
        ) {
          objetivoValue = "ganhar";
        } else if (metaLower.includes("manter") || metaLower.includes("manutenção")) {
          objetivoValue = "manter";
        }

        if (objetivoValue) {
          await supabase.from("profiles").update({ objetivo: objetivoValue }).eq("id", user.id);
        }

        const res = await fetch(getApiUrl("/api/edge"), {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(await apiAuthHeaders()) },
          body: JSON.stringify({
            name: "update-plan-status",
            body: { msg_id: msgId, status: "accepted", user_id: user.id },
          }),
        });
        const data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error || "Erro ao salvar status do plano");

        toast.success(t("chat.planAppliedToast"));
        await qc.invalidateQueries({ queryKey: ["ai_chat", user.id] });
        await qc.invalidateQueries({ queryKey: ["user_profile", user.id] });
      } catch (e: any) {
        toast.error(e?.message || "Erro ao aplicar plano.");
      }
    },
    [user, qc, t],
  );

  const handleRejectPlan = useCallback(
    async (msgId: string, _msgContent: string) => {
      if (!user) return;
      try {
        setPlanStatuses((prev) => ({ ...prev, [msgId]: "rejected" }));

        const res = await fetch(getApiUrl("/api/edge"), {
          method: "POST",
          headers: { "Content-Type": "application/json", ...(await apiAuthHeaders()) },
          body: JSON.stringify({
            name: "update-plan-status",
            body: { msg_id: msgId, status: "rejected", user_id: user.id },
          }),
        });
        const data = await res.json();
        if (!res.ok || data.error) throw new Error(data.error || "Erro ao salvar status do plano");

        toast.info(t("chat.planRejectedToast"));
        await qc.invalidateQueries({ queryKey: ["ai_chat", user.id] });
      } catch (e: any) {
        toast.error(e?.message || "Erro ao recusar plano.");
      }
    },
    [user, qc, t],
  );

  const listRef = useRef<HTMLDivElement>(null);
  const stickToBottomRef = useRef(true);

  // Teclado/viewport (causa do "sobe e não desce"): o contentor tinha
  // h-[100dvh] dentro de uma página com scroll próprio. Ao focar o input,
  // o browser fazia scroll à PÁGINA para o mostrar (o dvh não encolhe com
  // o teclado) e, ao fechar o teclado, ninguém repunha esse scroll — a
  // página ficava deslocada para cima, sem centralizar. Correção: chat
  // fixed exatamente ao visualViewport (altura + offsetTop), página atrás
  // sem scroll, e reposição do scroll da janela quando o teclado fecha.
  // Assim o composer fica sempre logo acima do teclado e, ao fechar, o
  // layout volta exatamente ao sítio (mesma altura, mesmo scroll interno).
  const [viewport, setViewport] = useState<{
    height: number;
    offsetTop: number;
    keyboardOpen: boolean;
  } | null>(null);
  const maxViewportHeightRef = useRef(0);
  const viewportWidthRef = useRef(0);

  useEffect(() => {
    const vv = window.visualViewport;
    let raf = 0;
    const update = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(() => {
        const height = vv?.height ?? window.innerHeight;
        const offsetTop = vv?.offsetTop ?? 0;
        const width = vv?.width ?? window.innerWidth;
        if (Math.abs(width - viewportWidthRef.current) > 2) {
          // Rotação/resize real: a altura máxima de referência recomeça.
          viewportWidthRef.current = width;
          maxViewportHeightRef.current = height;
        }
        maxViewportHeightRef.current = Math.max(maxViewportHeightRef.current, height);
        const keyboardOpen = maxViewportHeightRef.current - height > 120;
        // Teclado fechado mas página deslocada pelo foco: repõe já.
        if (!keyboardOpen && height >= window.innerHeight - 2 && window.scrollY !== 0) {
          window.scrollTo(0, 0);
        }
        setViewport((prev) =>
          prev &&
          Math.abs(prev.height - height) < 1 &&
          Math.abs(prev.offsetTop - offsetTop) < 1 &&
          prev.keyboardOpen === keyboardOpen
            ? prev
            : { height, offsetTop, keyboardOpen },
        );
      });
    };
    update();
    vv?.addEventListener("resize", update);
    vv?.addEventListener("scroll", update);
    window.addEventListener("resize", update);
    window.addEventListener("orientationchange", update);
    return () => {
      cancelAnimationFrame(raf);
      vv?.removeEventListener("resize", update);
      vv?.removeEventListener("scroll", update);
      window.removeEventListener("resize", update);
      window.removeEventListener("orientationchange", update);
    };
  }, []);

  // Página atrás do chat sem scroll próprio enquanto o chat está aberto
  // (repõe os estilos ao sair). O único scroll é o da lista de mensagens.
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    const prev = {
      htmlOverflow: html.style.overflow,
      bodyOverflow: body.style.overflow,
      htmlOverscroll: html.style.overscrollBehavior,
      bodyOverscroll: body.style.overscrollBehavior,
    };
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.overscrollBehavior = "none";
    if (window.scrollY !== 0) window.scrollTo(0, 0);
    // Pré-carrega o parser Markdown para a 1.ª resposta da IA aparecer já formatada
    import("@/components/chat-markdown").catch(() => {});
    return () => {
      html.style.overflow = prev.htmlOverflow;
      body.style.overflow = prev.bodyOverflow;
      html.style.overscrollBehavior = prev.htmlOverscroll;
      body.style.overscrollBehavior = prev.bodyOverscroll;
    };
  }, []);

  // Teclado abre/fecha: quem estava colado ao fundo volta a colar (última
  // mensagem visível, nada cortado); quem estava a ler acima mantém
  // exatamente a posição — sem scroll preso nem saltos.
  useEffect(() => {
    if (!viewport || !stickToBottomRef.current) return;
    const list = listRef.current;
    if (!list) return;
    const raf = requestAnimationFrame(() => {
      list.scrollTop = list.scrollHeight;
    });
    return () => cancelAnimationFrame(raf);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewport?.height]);

  // Query AI message history
  const { data: rawAiMsgs, isLoading: loadingMsgs } = useQuery({
    queryKey: ["ai_chat", user?.id],
    enabled: !!user,
    queryFn: async () => {
      const { data, error } = await supabase
        .from("chat_messages")
        .select("*")
        .eq("user_id", user!.id)
        .order("created_at", { ascending: true });
      if (error) throw error;
      return (data ?? []) as Message[];
    },
  });

  const planKey = (subscription?.plan || "free").replace("_cancelled", "").toLowerCase();

  // Query usage count for limited plans
  const { data: usageInfo, refetch: refetchUsage } = useQuery({
    queryKey: ["chat_usage", user?.id],
    enabled: !!user,
    queryFn: async () => {
      if (isAdmin) return { count: 0, limit: -1, plan: "admin" };

      let limit = 30;
      if (planKey === "yearly" || planKey === "annual") {
        limit = 100;
      } else if (planKey === "monthly") {
        limit = 50;
      } else if (planKey === "weekly") {
        limit = 30;
      } else {
        limit = 30;
      }

      const { data: usageData } = await supabase
        .from("chat_usage")
        .select("usage_count, last_message_at")
        .eq("user_id", user!.id)
        .maybeSingle();

      let currentUsage = usageData?.usage_count ?? 0;

      if (usageData?.last_message_at) {
        const lastDate = new Date(usageData.last_message_at).toDateString();
        if (lastDate !== new Date().toDateString()) {
          currentUsage = 0;
        }
      }

      return { count: currentUsage, limit, plan: planKey };
    },
  });

  const [selectedImage, setSelectedImage] = useState<string | null>(null);
  const [selectedImageMime, setSelectedImageMime] = useState<string>("image/jpeg");
  const fileInputRef = useRef<HTMLInputElement>(null);

  const handleImageSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (fileInputRef.current) fileInputRef.current.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast.error(t("chat.imageFormatError"));
      return;
    }
    // Comprime ANTES de enviar: foto crua da câmara (vários MB em base64)
    // rebentava o limite da plataforma (413 "Request Entity Too Large"
    // em texto, que depois falhava o parse JSON no cliente).
    try {
      const optimized = await optimizeImageForUpload(file, {
        maxWidth: 1024,
        maxHeight: 1024,
        quality: 0.7,
        mimeType: "image/jpeg",
      });
      if (!optimized) throw new Error("empty");
      setSelectedImage(optimized);
      setSelectedImageMime("image/jpeg");
    } catch {
      toast.error(t("chat.imageTooLarge"));
    }
  };

  const scrollToBottom = () => {
    // Só a lista interna. Nunca scrollIntoView: ele faz scroll a todos os
    // ancestrais com scroll, incluindo a janela — era parte da causa de a
    // página subir e não voltar ao sítio.
    const list = listRef.current;
    if (!list) return;
    list.scrollTo({ top: list.scrollHeight, behavior: "smooth" });
  };

  useEffect(() => {
    // Não arrastar para o fundo quem está a ler mensagens antigas.
    if (!stickToBottomRef.current && !sending) return;
    const timer = setTimeout(() => {
      scrollToBottom();
    }, 100);
    return () => clearTimeout(timer);
  }, [rawAiMsgs?.length, optimisticMessages.length, sending]);

  const sendMessage = async (messageText?: string) => {
    const text = (messageText ?? input).trim();
    if (!user || (!text && !selectedImage)) return;

    if (!canAccessAI) {
      toast.error(t("chat.exclusiveTitle"));
      return;
    }

    // Check plan limits
    if (!isAdmin && usageInfo && usageInfo.limit !== -1) {
      if (usageInfo.count >= usageInfo.limit) {
        setUsageLimit({ count: usageInfo.count, limit: usageInfo.limit });
        setShowLimitModal(true);
        return;
      }
    }

    const tempId = `temp-${Math.random().toString(36).substring(7)}`;

    const optimisticMsg: Message = {
      id: tempId,
      user_id: user.id,
      role: "user",
      content: text + (selectedImage ? `\n[IMAGE:${selectedImage}]` : ""),
      created_at: new Date().toISOString(),
      is_sending: true,
    };

    setOptimisticMessages((prev) => [...prev, optimisticMsg]);
    setInput("");
    const imgToSend = selectedImage;
    const mimeToSend = selectedImageMime;
    setSelectedImage(null);
    stickToBottomRef.current = true;
    setSending(true);

    try {
      const bodyPayload: any = {
        message: text || "Analisa esta imagem: descreve o que vês e, se for comida, estima calorias e macronutrientes.",
        user_id: user.id,
      };
      if (imgToSend) {
        bodyPayload.image = imgToSend;
        bodyPayload.imageMimeType = mimeToSend;
      }

      // safeFetchJson nunca rebenta com texto/HTML do servidor (ex. 413
      // da plataforma): devolve erro amigável em vez de "Unexpected token".
      const { ok, status, data, error } = await safeFetchJson<any>(getApiUrl("/api/edge"), {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await apiAuthHeaders()) },
        body: JSON.stringify({
          name: "nutrition-chat",
          body: bodyPayload,
        }),
      });

      if (!ok || data?.error) {
        throw new Error(
          status === 413 ? t("chat.imageTooLarge") : (data?.error ?? error ?? "Erro ao processar resposta da IA."),
        );
      }

      // Reply imediato: mostrar já o data.reply (antes era ignorado e o
      // utilizador esperava o refetch de TODAS as mensagens). User+reply
      // entram otimistas na cache; o invalidate corre em background e,
      // quando volta, substitui pelos registos reais sem duplicar.
      const replyText = typeof data?.reply === "string" ? data.reply : "";
      const nowIso = new Date().toISOString();
      qc.setQueryData<Message[]>(["ai_chat", user.id], (old) => [
        ...(old ?? []),
        { ...optimisticMsg, is_sending: false },
        ...(replyText
          ? [
              {
                id: `temp-reply-${tempId}`,
                user_id: user.id,
                role: "assistant" as const,
                content: replyText,
                created_at: nowIso,
              },
            ]
          : []),
      ]);
      setOptimisticMessages((prev) => prev.filter((m) => m.id !== tempId));
      setSending(false);
      if (!isAdmin) void refetchUsage();
      void qc.invalidateQueries({ queryKey: ["ai_chat", user.id] });
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : "Erro ao enviar mensagem.";
      toast.error(msg);
    } finally {
      setSending(false);
      setOptimisticMessages((prev) => prev.filter((m) => m.id !== tempId));
    }
  };

  const handleClearHistory = async () => {
    if (!user) return;
    try {
      setShowClearConfirm(false);
      await new Promise((r) => setTimeout(r, 280));
      const bubbles = Array.from(document.querySelectorAll<HTMLElement>("[data-chat-bubble]")).slice(-14);
      await Promise.all(bubbles.map((b, i) => new Promise<void>((res) => setTimeout(() => void dissolveElement(b, 560).then(res), i * 35))));
      const { error } = await supabase.from("chat_messages").delete().eq("user_id", user.id);
      if (error) throw error;
      toast.success(t("chat.historyClearedSuccess"));
      await qc.invalidateQueries({ queryKey: ["ai_chat", user.id] });
    } catch {
      toast.error("Erro ao limpar histórico.");
    }
  };

  const allMessages: Message[] = [...(rawAiMsgs ?? [])];
  optimisticMessages.forEach((om) => {
    if (!allMessages.some((m) => m.id === om.id)) {
      allMessages.push(om);
    }
  });

  // Respiro inferior do composer (única fonte para composer, desfoque e
  // espaçador da lista): teclado aberto = curto, logo acima dele; fechado =
  // safe-area normal. O composer flutua sobre as mensagens (sem fundo/card/
  // barra atrás — só campo, botão de imagem e botão de enviar), por isso a
  // lista ocupa a altura toda e passa por baixo dele.
  const composerClearance = viewport?.keyboardOpen
    ? "12px"
    : "max(16px, env(safe-area-inset-bottom, 16px))";

  const quickPrompts = [
    {
      icon: Flame,
      title: t("chat.promptCalcMacrosTitle"),
      prompt: t("chat.promptCalcMacrosText"),
    },
    {
      icon: Dumbbell,
      title: t("chat.promptWorkoutTitle"),
      prompt: t("chat.promptWorkoutText"),
    },
    {
      icon: Salad,
      title: t("chat.promptLunchTitle"),
      prompt: t("chat.promptLunchText"),
    },
    {
      icon: Apple,
      title: t("chat.promptFatLossTitle"),
      prompt: t("chat.promptFatLossText"),
    },
  ];

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      style={{
        height: viewport ? `${viewport.height}px` : "100dvh",
        transform:
          viewport && viewport.offsetTop > 0
            ? `translateY(${viewport.offsetTop}px)`
            : undefined,
      }}
      className="fixed inset-x-0 top-0 z-30 mx-auto flex w-full max-w-[500px] flex-col overflow-hidden bg-white text-black"
    >
      {/* Header sobre véu de blur (sem card/cor/linha) */}
      <header
        style={{
          paddingTop: "max(0.75rem, env(safe-area-inset-top, 24px))",
        }}
        className="relative isolate px-4 pb-3 flex items-center justify-between shrink-0 z-20 gap-2"
      >
        {/* Blur a cobrir o topo quase todo, igual ao de trás da barra de
            navegação: sem cor/linha, mascarado em gradiente a esvanecer
            de cima para baixo — estende-se 56px para lá do cabeçalho e as
            mensagens desfocam ao passar por baixo dessa faixa. */}
        <div
          aria-hidden="true"
          data-glass-skip=""
          className="top-blur-veil pointer-events-none absolute -inset-x-4 top-0 -bottom-16 z-0 transform-gpu"
        />
        <div className="relative z-10 flex items-center gap-3 min-w-0">
          <GlassButton
            size="md"
            onClick={handleGoBack}
            pull={false}
            icon={<ArrowLeft className="block size-5!" />}
            className="grid! size-10! shrink-0 place-items-center gap-0! p-0!"
            aria-label="Voltar para a tela anterior"
            title="Voltar"
          />

          <SarAiAvatar size={40} className="shrink-0" />
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h1 className="text-[17px] font-bold tracking-tight text-black truncate">
                {t("chat.title")}
              </h1>
              <GlassBadge tint={0.55} className="bg-primary! text-white w-14! text-[10px]">PRO</GlassBadge>
            </div>
            <p className="text-xs text-black/55 flex items-center gap-1.5 truncate mt-0.5">
              <span className="size-1.5 rounded-full bg-primary skeleton-pulse shrink-0" />
              {t("chat.statusOnline")}
            </p>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-2 shrink-0">
          {!usageInfo ? (
            <div
              aria-busy="true"
              className="glass-pill h-9 w-[76px] skeleton-pulse motion-reduce:animate-none"
            />
          ) : usageInfo.limit !== -1 ? (
            <div className="glass-pill px-3 py-1.5 flex flex-col items-center">
              <span className="text-[8px] font-semibold tracking-[0.14em] text-black/55 uppercase leading-none">
                {t("chat.dailyUsage")}
              </span>
              <span className="text-[11px] font-bold tabular-nums text-primary leading-none mt-1">
                {usageInfo.count} / {usageInfo.limit}
              </span>
            </div>
          ) : (
            <span className="glass-pill inline-flex items-center gap-1 px-3 py-1.5 text-[11px] font-semibold text-primary">
              <Zap className="size-3 fill-primary" /> {t("chat.unlimited")}
            </span>
          )}

          {allMessages.length > 0 && canAccessAI && (
            <GlassButton
              size="md"
              pull={false}
              className="grid! size-10! shrink-0 place-items-center gap-0! p-0!"
              onClick={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setClearOrigin({ left: r.left, top: r.top, width: r.width, height: r.height });
                setShowClearConfirm(true);
              }}
              title={t("chat.clearChat")}
              aria-label={t("chat.clearChat")}
              icon={<RotateCcw className="block size-[18px]!" />}
            />
          )}
        </div>
      </header>

      {/* Campaign Expiry Banner */}
      {isCampaignAiActive && campaignAiExpirationDate && (
        <div className="glass-card mx-4 mt-3 px-4 py-3 flex items-center justify-between gap-3 z-10 shrink-0 animate-in fade-in slide-in-from-top-2 duration-[260ms]">
          <div className="flex items-center gap-2.5 min-w-0">
            <Gift className="size-4 text-primary shrink-0" />
            <p className="text-xs text-black/55 truncate">
              {t("chat.campaignActive")}{" "}
              <strong className="text-black font-semibold">
                {campaignAiExpirationDate.toLocaleString("pt-PT", {
                  day: "2-digit",
                  month: "2-digit",
                  year: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </strong>
            </p>
          </div>
          <span className="bg-primary/15 shadow-[0_6px_18px_rgba(0,0,0,0.06)] text-primary text-[10px] font-bold rounded-full shrink-0 py-1 px-2.5">
            {t("chat.campaignBadge")}
          </span>
        </div>
      )}

      {/* Main Container */}
      {!canAccessAI ? (
        <div className="flex-1 flex flex-col items-center justify-center p-5">
          <div className="glass-card p-8 text-center space-y-6 max-w-sm w-full animate-in fade-in zoom-in-95 duration-[260ms] [animation-fill-mode:backwards]">
            <div className="size-[72px] rounded-full bg-[linear-gradient(160deg,#262626,#000000)] mx-auto flex items-center justify-center shadow-[0_16px_40px_rgba(0,0,0,0.20)] text-white animate-in zoom-in-75 duration-[260ms] [animation-delay:40ms] [animation-fill-mode:backwards]">
              <Lock className="size-8" />
            </div>
            <div className="space-y-2">
              <h2 className="ios-title text-black">{t("chat.exclusiveTitle")}</h2>
              <p className="text-[13px] text-black/55 leading-relaxed px-1">
                {t("chat.exclusiveDesc")}
              </p>
              <p className="text-[13px] font-semibold uppercase tracking-[0.02em] text-primary pt-1">{t("chat.exclusivePlans")}</p>
            </div>
            <GlassButton
              asChild
              material="tinted"
              size="lg"
              icon={<Crown className="size-5" />}
              iconPosition="start"
              className="w-full bg-primary text-white text-[15px]"
            >
              <Link to="/premium">{t("chat.unlockPremium")}</Link>
            </GlassButton>
          </div>
        </div>
      ) : (
        <div className="flex-1 flex flex-col min-h-0 overflow-hidden relative">
          {/* Message List */}
          <div
            ref={listRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              stickToBottomRef.current =
                el.scrollHeight - el.scrollTop - el.clientHeight < 80;
            }}
            data-elastic-scroller="1"
            className="absolute inset-0 overflow-y-auto overscroll-contain px-4 sm:px-5 pt-5 space-y-3 no-scrollbar"
          >
            {loadingMsgs && allMessages.length === 0 ? (
              <ChatHistorySkeleton />
            ) : allMessages.length === 0 ? (
              <div
                // Centrado acima do composer flutuante, nunca atrás dele.
                style={{ paddingBottom: `calc(72px + ${composerClearance})` }}
                className="flex flex-col items-center justify-center min-h-full text-center pt-6 space-y-6 animate-in fade-in duration-200"
              >
                <div className="space-y-4">
                  <SarAiAvatar size={84} withAura className="mx-auto animate-in fade-in zoom-in-90 duration-[260ms] [animation-fill-mode:backwards]" />
                  <div className="space-y-1.5 max-w-xs mx-auto">
                    <h3 className="ios-title text-black">
                      {t("chat.helloUser", { name: profile?.nome || "atleta" })}
                    </h3>
                    <p className="text-[13px] text-black/55 leading-relaxed">
                      {t("chat.welcomeIntro")}
                    </p>
                  </div>
                </div>

                {/* Quick Prompts */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 w-full max-w-md">
                  {quickPrompts.map((qp, idx) => {
                    const Icon = qp.icon;
                    return (
                      <div
                        key={idx}
                        role="button"
                        tabIndex={0}
                        onClick={() => sendMessage(qp.prompt)}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" || e.key === " ") {
                            e.preventDefault();
                            sendMessage(qp.prompt);
                          }
                        }}
                        style={{ animationDelay: `${120 + idx * 70}ms` }}
                        className="glass-card pressable group cursor-pointer p-4 text-left flex items-start gap-3 transition-[transform,opacity] duration-200 hover:-translate-y-0.5 animate-in fade-in slide-in-from-bottom-3 [animation-fill-mode:backwards]"
                      >
                        <div className="size-9 rounded-full bg-white/65 shadow-[0_6px_18px_rgba(0,0,0,0.06)] text-black flex items-center justify-center shrink-0 transition-transform duration-200 group-hover:scale-110">
                          <Icon className="size-4" />
                        </div>
                        <div className="min-w-0 pt-0.5">
                          <p className="text-[13px] font-semibold text-black truncate">
                            {qp.title}
                          </p>
                          <p className="text-xs text-black/55 line-clamp-2 mt-0.5 leading-relaxed">
                            {qp.prompt}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ) : (
              <>
              {allMessages.length > visibleMsgCount && (
                <button type="button" onClick={() => setVisibleMsgCount((c) => c + 60)} className="mx-auto block rounded-full bg-black/[0.05] px-4 py-2 text-xs font-semibold text-black/55">
                  Ver mensagens anteriores ({allMessages.length - visibleMsgCount})
                </button>
              )}
              {allMessages.slice(-visibleMsgCount).map((msg) => (
                <ChatMessageItem
                  key={msg.id}
                  msg={msg}
                  planStatus={planStatuses[msg.id]}
                  onAcceptPlan={handleAcceptPlan}
                  onRejectPlan={handleRejectPlan}
                />
              ))}
              </>
            )}

            {sending && (
              <motion.div
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                className="flex justify-start items-end gap-2.5"
              >
                <SarAiAvatar size={32} isThinking={true} className="shrink-0" />
                <div className="bg-[linear-gradient(160deg,rgba(255,255,255,0.94),rgba(255,255,255,0.68))] shadow-[0_10px_28px_rgba(0,0,0,0.07)] rounded-[24px] rounded-bl-[6px] px-4 py-3 flex items-center gap-1.5">
                  <span className="size-1.5 bg-primary rounded-full animate-bounce" />
                  <span className="size-1.5 bg-primary rounded-full animate-bounce [animation-delay:0.2s]" />
                  <span className="size-1.5 bg-primary rounded-full animate-bounce [animation-delay:0.4s]" />
                  <span className="text-xs text-black/55 ml-1.5">
                    {t("chat.analyzing")}
                  </span>
                </div>
              </motion.div>
            )}

            {/* Espaçador final: no fundo do scroll a última mensagem fica
                inteira acima do composer (pt-2 + campo 48px + respiro +
                16px de folga; +74px com a prévia da imagem). O space-y-3
                já dá 12px destes. Sem isto ela ficava escondida atrás. */}
            <div
              aria-hidden="true"
              style={{
                height: `calc(${selectedImage ? 134 : 60}px + ${composerClearance})`,
              }}
            />
          </div>

          {/* Desfoque subtil em gradiente na borda inferior: só leve (6px, sem fundo/cor/card), mascarado de
              transparente no topo a cheio junto ao composer — as mensagens
              desfocam ao passar por baixo do campo/botões. Altura = composer
              + ~48px de transição. pointer-events-none: nunca rouba toques
              nem trava o scroll da lista. */}
          <div
            aria-hidden="true"
            data-glass-skip=""
            style={{ height: `calc(104px + ${composerClearance})` }}
            className="bottom-blur-veil pointer-events-none absolute inset-x-0 bottom-0 z-[5] transform-gpu"
          />

          {/* Composer flutuante SEM fundo: só botão de imagem, campo de
              escrita e botão de enviar sobre as mensagens desfocadas. */}
          <div
            style={{
              // Com o teclado aberto a safe-area inferior está tapada por
              // ele: respiro curto e fixo logo acima do teclado. Fechado,
              // safe-area normal — volta exatamente ao sítio.
              paddingBottom: composerClearance,
            }}
            className="absolute inset-x-0 bottom-0 z-10 px-4 pt-2"
          >
            <div className="space-y-2.5">
              {selectedImage && (
                <div className="relative inline-block ml-1 animate-in fade-in zoom-in-90 duration-200">
                  <img
                    src={selectedImage}
                    alt="Preview"
                    className="size-16 rounded-[20px] object-cover shadow-[0_6px_18px_rgba(0,0,0,0.06)] shadow-[0_12px_28px_rgba(0,0,0,0.16)]"
                  />
                  <button
                    onClick={() => setSelectedImage(null)}
                    className="pressable absolute -top-2 -right-2 grid size-6 place-items-center rounded-full bg-destructive p-0 leading-none text-white shadow-md"
                  >
                    <XIcon className="block size-3.5" />
                  </button>
                </div>
              )}
              <div className="flex items-center gap-2">
                <input
                  type="file"
                  accept="image/*"
                  ref={fileInputRef}
                  className="hidden"
                  onChange={handleImageSelect}
                />
                <GlassButton
                  size="md"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={sending}
                  icon={<ImageIcon className="block size-5!" />}
                  pull={false}
                  className="grid! size-11! shrink-0 place-items-center gap-0! p-0!"
                  title="Enviar foto (PNG ou JPEG)"
                  aria-label="Enviar foto (PNG ou JPEG)"
                />

                <div className="flex-1 min-w-0">
                  <GlassInput
                    size="lg"
                    clearable={false}
                    value={input}
                    onValueChange={setInput}
                    placeholder={t("chat.placeholder")}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        sendMessage();
                      }
                    }}
                    disabled={sending}
                    className="w-full"
                  />
                </div>

                <GlassButton
                  material="tinted"
                  size="md"
                  onClick={() => sendMessage()}
                  disabled={sending || (!input.trim() && !selectedImage)}
                  icon={<SendIcon className="block size-5! translate-x-[1px]" />}
                  pull={false}
                  className="grid! size-11! shrink-0 place-items-center gap-0! p-0! bg-primary text-white"
                  aria-label={t("chat.send")}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Limpar Histórico: MESMO modal/classe do Sair da Conta (Perfil) —
          GlassGrowModal variant="info", nasce do botão em vidro líquido. */}
      <GlassGrowModal
        variant="info"
        open={showClearConfirm}
        onClose={() => setShowClearConfirm(false)}
        origin={clearOrigin}
        ariaLabel={t("chat.clearChatTitle")}
        closeLabel={t("common.close")}
        panelClassName="max-w-sm rounded-[28px]"
        contentClassName="rounded-[28px] p-6"
      >
        {(requestClose) => (
          <div className="space-y-4">
            <div className="space-y-3">
              <div className="size-12 rounded-2xl bg-destructive/10 flex items-center justify-center text-destructive mx-auto">
                <Trash2 className="size-6" />
              </div>
              <h2 className="ios-title text-center text-black">
                {t("chat.clearChatTitle")}
              </h2>
              <p className="text-center text-sm text-black/55">
                {t("chat.clearChatDesc")}
              </p>
            </div>
            <div className="flex flex-row gap-3 pt-2 sm:justify-center">
              <GlassButton
                size="lg"
                className="flex-1 text-[15px] text-black"
                onClick={requestClose}
              >
                {t("common.cancel")}
              </GlassButton>
              <GlassButton
                material="tinted"
                size="lg"
                className="flex-1 bg-destructive text-[15px] text-white"
                onClick={handleClearHistory}
              >
                {t("chat.clearConfirmBtn")}
              </GlassButton>
            </div>
          </div>
        )}
      </GlassGrowModal>

      {/* Limite atingido: mesmo GlassGrowModal variant="info" do Sair. */}
      <GlassGrowModal
        variant="info"
        open={showLimitModal}
        onClose={() => setShowLimitModal(false)}
        ariaLabel={t("chat.limitReachedTitle")}
        closeLabel={t("common.close")}
        panelClassName="max-w-sm rounded-[28px]"
        contentClassName="rounded-[28px] p-6"
      >
        {(requestClose) => (
          <div className="space-y-4">
            <div className="space-y-3">
              <div className="size-12 rounded-2xl bg-primary/10 flex items-center justify-center text-primary mx-auto">
                <Zap className="size-6" />
              </div>
              <h2 className="ios-title text-center text-black">
                {t("chat.limitReachedTitle")}
              </h2>
              <p className="text-center text-sm text-black/55">
                {t("chat.limitReachedDesc", { limit: usageLimit.limit })}
              </p>
            </div>
            <div className="flex flex-col gap-3 pt-2">
              <GlassButton
                asChild
                material="tinted"
                size="lg"
                icon={<Crown className="size-4" />}
                iconPosition="start"
                className="w-full bg-primary text-[15px] text-white"
              >
                <Link to="/premium">{t("chat.upgradeUnlimited")}</Link>
              </GlassButton>
              <GlassButton
                size="lg"
                className="w-full text-[15px] text-black"
                onClick={requestClose}
              >
                {t("chat.understood")}
              </GlassButton>
            </div>
          </div>
        )}
      </GlassGrowModal>
    </div>
  );
}
