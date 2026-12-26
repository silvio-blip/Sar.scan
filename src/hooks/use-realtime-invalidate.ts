import { useEffect } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "@/lib/toast";

// Um canal por (tipo, utilizador) para toda a app, com contagem de
// referências: o mesmo hook montado em várias páginas criava canais
// duplicados (nome aleatório por montagem), cada um a invalidar queries
// e a disparar auth:refresh pelo mesmo change — loads em cascata.
// O canal só é criado com userId (sessão presente); sem sessão não há
// subscrição, por isso nada consulta realtime sem token válido.
type ChannelEntry = { count: number; channel: ReturnType<typeof supabase.channel> };
const channels = new Map<string, ChannelEntry>();

function acquireChannel(
  key: string,
  create: () => ReturnType<typeof supabase.channel>,
): () => void {
  const existing = channels.get(key);
  if (existing) {
    existing.count += 1;
  } else {
    const channel = create();
    channels.set(key, { count: 1, channel });
    channel.subscribe((status, err) => {
      if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        // O realtime-js volta a juntar-se sozinho; só registar, sem
        // criar canais novos em loop a competir com o reconnect.
        console.warn(`[Realtime] Canal ${key} falhou:`, status, err);
      }
    });
  }
  return () => {
    const entry = channels.get(key);
    if (!entry) return;
    entry.count -= 1;
    if (entry.count <= 0) {
      channels.delete(key);
      void supabase.removeChannel(entry.channel);
    }
  };
}

export function useRewardsRealtime(userId?: string) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!userId) return;
    return acquireChannel(`rewards-${userId}`, () =>
      supabase
        .channel(`rewards-${userId}-${Math.random().toString(36).slice(2, 9)}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "rewards", filter: `user_id=eq.${userId}` },
          (payload) => {
            qc.invalidateQueries({ queryKey: ["rewards", userId] });
            qc.invalidateQueries({ queryKey: ["scan_usage", userId] });
            if (payload.eventType === "INSERT") {
              const r = payload.new as { titulo?: string; bonus_scans?: number };
              toast.success(`🎁 Nova recompensa: ${r.titulo ?? "Parabéns!"}`, {
                description: r.bonus_scans ? `+${r.bonus_scans} scans bônus` : undefined,
              });
            }
          },
        ),
    );
  }, [userId, qc]);
}

export function useSubscriptionRealtime(userId?: string) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!userId) return;
    return acquireChannel(`subs-${userId}`, () =>
      supabase
        .channel(`subs-${userId}-${Math.random().toString(36).slice(2, 9)}`)
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "subscriptions", filter: `user_id=eq.${userId}` },
          () => {
            qc.invalidateQueries({ queryKey: ["auth-subscription", userId] });
            window.dispatchEvent(new CustomEvent("auth:refresh"));
          },
        )
        .on(
          "postgres_changes",
          { event: "*", schema: "public", table: "scan_usage", filter: `user_id=eq.${userId}` },
          () => {
            qc.invalidateQueries({ queryKey: ["scan_usage"] });
          },
        ),
    );
  }, [userId, qc]);
}
